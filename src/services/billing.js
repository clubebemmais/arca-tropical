// Regras de negocio de empresas, assinaturas, pagamentos e comissoes.
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');

const CYCLE_MONTHS = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };

function addMonths(dateStr, months) {
  const d = new Date(dateStr + 'T12:00:00Z');
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() < day) d.setUTCDate(0); // ajusta fim de mes
  return d.toISOString().slice(0, 10);
}
function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const today = () => require('../lib/day').localDay();

async function applyCoupon(c, code, price) {
  if (!code) return { couponId: null, discount: 0 };
  const { rows } = await c.query(
    `SELECT * FROM coupons WHERE code = $1 AND active AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)
       AND (max_uses IS NULL OR used_count < max_uses) FOR UPDATE`, [code.toUpperCase()]);
  const cp = rows[0];
  if (!cp) throw new HttpError(400, 'Cupom inválido ou expirado');
  const discount = round2(Math.min(price, (cp.percent_off ? price * cp.percent_off / 100 : 0) + Number(cp.amount_off || 0)));
  await c.query('UPDATE coupons SET used_count = used_count + 1 WHERE id = $1', [cp.id]);
  return { couponId: cp.id, discount };
}

async function addItem(c, paymentId, companyId, kind, description, amount, refId = null) {
  await c.query('INSERT INTO invoice_items (payment_id, company_id, kind, description, amount, ref_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [paymentId, companyId, kind, description, round2(amount), refId]);
}

/** Fatura do proximo periodo da assinatura (uma por periodo). Retorna a fatura criada ou null. */
async function ensureRenewalInvoice(c, sub) {
  if (!sub.current_period_end) return null;
  const charge = round2(Number(sub.price) - Number(sub.discount));
  if (charge <= 0) return null;
  const exists = await c.query(`SELECT 1 FROM subscription_payments WHERE subscription_id=$1 AND kind='subscription'
      AND (status IN ('pending','failed') OR (status IN ('split','confirmed') AND due_date >= $2))`, [sub.id, sub.current_period_end]);
  if (exists.rows.length) return null;
  const plan = (await c.query('SELECT name FROM plans WHERE id=$1', [sub.plan_id])).rows[0];
  const p = (await c.query(`INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, method) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [sub.id, sub.company_id, charge, sub.current_period_end, sub.payment_method])).rows[0];
  await addItem(c, p.id, sub.company_id, 'plan', `Plano ${plan?.name || ''} – período a partir de ${sub.current_period_end.split('-').reverse().join('/')}`, charge);
  await attachLoanInstallments(c, { companyId: sub.company_id });
  return p;
}

const LOAN_WINDOW_DAYS = 10;
/**
 * Lanca nas faturas as parcelas do credito que vencem em breve. A parcela entra na fatura do sistema
 * com vencimento proximo (ate 10 dias de diferenca); se nao houver, gera uma fatura so com a parcela.
 */
async function attachLoanInstallments(c, { companyId = null, refDate = today(), window = LOAN_WINDOW_DAYS } = {}) {
  const insts = (await c.query(`SELECT i.*, r.id AS req_id FROM credit_installments i JOIN credit_requests r ON r.id=i.request_id
      WHERE i.status='scheduled' AND i.due_date <= ($1::date + $2::int) AND ($3::bigint IS NULL OR i.company_id=$3) ORDER BY i.due_date, i.id FOR UPDATE OF i`,
  [refDate, window, companyId])).rows;
  let n = 0;
  for (const it of insts) {
    const desc = `Crédito para o negócio nº ${it.req_id} – parcela ${it.number}/${it.total}`;
    let inv = (await c.query(`SELECT * FROM subscription_payments WHERE company_id=$1 AND status='pending' AND kind IN ('subscription','loan')
        AND abs(due_date - $2::date) <= ${LOAN_WINDOW_DAYS} AND COALESCE(gateway_status,'') NOT IN ('in_process','pending','authorized')
      ORDER BY abs(due_date - $2::date), id LIMIT 1 FOR UPDATE`, [it.company_id, it.due_date])).rows[0];
    if (inv) {
      await c.query(`UPDATE subscription_payments SET commission_base=COALESCE(commission_base, CASE WHEN kind='loan' THEN 0 ELSE amount END), amount=amount+$2,
        checkout_url=NULL, mp_preference_id=NULL, pix_qr=NULL, pix_qr_base64=NULL, pix_expires_at=NULL WHERE id=$1`, [inv.id, it.amount]);
    } else {
      const sub = (await c.query('SELECT id, payment_method FROM subscriptions WHERE company_id=$1 ORDER BY id DESC LIMIT 1', [it.company_id])).rows[0];
      if (!sub) continue;
      inv = (await c.query(`INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, method, kind, commission_base)
        VALUES ($1,$2,$3,$4,$5,'loan',0) RETURNING *`, [sub.id, it.company_id, it.amount, it.due_date, sub.payment_method])).rows[0];
    }
    await addItem(c, inv.id, it.company_id, 'loan', desc, it.amount, it.id);
    await c.query("UPDATE credit_installments SET status='billed', payment_id=$2 WHERE id=$1", [it.id, inv.id]);
    n++;
  }
  return n;
}

/**
 * Antecipar parcelas do credito: as proximas N parcelas ainda nao lancadas em fatura vao para uma
 * fatura nova com vencimento hoje. As que ja estao em fatura sao pagas pela propria fatura.
 */
async function anticipateLoanInstallments({ req, companyId, requestId, count }) {
  return db.tx(async (c) => {
    const insts = (await c.query(`SELECT * FROM credit_installments WHERE request_id=$1 AND company_id=$2 AND status='scheduled' ORDER BY number FOR UPDATE`, [requestId, companyId])).rows;
    if (!insts.length) throw new HttpError(400, 'Não há parcelas futuras para antecipar. As parcelas que já estão em fatura são pagas pela própria fatura.');
    const pick = insts.slice(0, count);
    const sub = (await c.query('SELECT id, payment_method FROM subscriptions WHERE company_id=$1 ORDER BY id DESC LIMIT 1', [companyId])).rows[0];
    if (!sub) throw new HttpError(400, 'Assinatura não encontrada');
    const total = round2(pick.reduce((t, i) => t + Number(i.amount), 0));
    const t = today();
    const inv = (await c.query(`INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, method, kind, commission_base) VALUES ($1,$2,$3,$4,$5,'loan',0) RETURNING *`,
      [sub.id, companyId, total, t, sub.payment_method])).rows[0];
    for (const i of pick) {
      await addItem(c, inv.id, companyId, 'loan', `Crédito para o negócio nº ${requestId} – parcela ${i.number}/${i.total} (antecipada, vencia em ${String(i.due_date).split('-').reverse().join('/')})`, i.amount, i.id);
      await c.query("UPDATE credit_installments SET status='billed', payment_id=$2, anticipated=true, original_due_date=due_date WHERE id=$1", [i.id, inv.id]);
    }
    await audit({ client: c, req, companyId, action: 'credit.anticipated', entity: 'credit_requests', entityId: requestId, data: { installments: pick.map((i) => i.number), total, invoice: inv.id } });
    return { invoice_id: inv.id, total, installments: pick.map((i) => i.number), remaining: insts.length - pick.length };
  });
}

/** Marca como pagas as parcelas de credito da fatura e encerra o contrato quando tudo foi quitado. */
async function settleLoanInstallments(c, paymentId, req) {
  const paid = (await c.query("UPDATE credit_installments SET status='paid', paid_at=now() WHERE payment_id=$1 AND status<>'paid' RETURNING request_id, company_id", [paymentId])).rows;
  for (const reqId of [...new Set(paid.map((p) => p.request_id))]) {
    const left = (await c.query("SELECT count(*)::int AS n FROM credit_installments WHERE request_id=$1 AND status<>'paid'", [reqId])).rows[0].n;
    if (left === 0) {
      const r = (await c.query('SELECT * FROM credit_requests WHERE id=$1 FOR UPDATE', [reqId])).rows[0];
      const contract = { ...(r.contract || {}), settled_at: new Date().toISOString() };
      const hist = [...r.history, { at: new Date().toISOString(), status: 'contracted', by: 'ARCA', message: 'Todas as parcelas foram pagas. Crédito quitado! 🎉' }];
      await c.query('UPDATE credit_requests SET contract=$2, history=$3, updated_at=now() WHERE id=$1', [reqId, JSON.stringify(contract), JSON.stringify(hist)]);
      await notify(c, r.company_id, 'credit', `Crédito nº ${reqId} quitado`, 'Todas as parcelas foram pagas. Você já pode pedir um novo crédito, se precisar.');
      await audit({ client: c, req, companyId: r.company_id, action: 'credit.settled', entity: 'credit_requests', entityId: reqId });
    }
  }
  return paid.length;
}

async function invoiceSettings(c = db) {
  const v = (await c.query("SELECT value FROM system_settings WHERE key='invoice'")).rows[0]?.value || {};
  return { split_enabled: true, split_max: 6, split_fee_pct: 0, split_min_part: 50, split_interest_month: 2, ...v };
}

/**
 * Parcelas iguais com juros ao mes (tabela Price com a 1a parcela na data do parcelamento, sem juros nela).
 * Retorna cada parte com principal, juros e taxa separados para mostrar na fatura.
 */
function splitPlan(amount, n, ratePct, fee = 0) {
  const i = ratePct / 100;
  const pmt = i > 0 ? amount * i / ((1 - Math.pow(1 + i, -n)) * (1 + i)) : amount / n;
  const each = Math.round(pmt * 100) / 100;
  const parts = []; let balance = amount, accP = 0;
  for (let k = 1; k <= n; k++) {
    const interest = k === 1 ? 0 : round2(balance * i);
    let principal = k === n ? round2(amount - accP) : round2(each - interest);
    const value = k === n ? round2(principal + interest) : each;
    accP = round2(accP + principal); balance = round2(balance - principal);
    parts.push({ n: k, principal, interest, fee: k === 1 ? round2(fee) : 0, amount: round2(value + (k === 1 ? fee : 0)) });
  }
  const total = round2(parts.reduce((t, x) => t + x.amount, 0));
  return { parts, total, interest: round2(parts.reduce((t, x) => t + x.interest, 0)), fee: round2(fee) };
}

/** Parcela uma fatura em aberto em 2 ou mais faturas mensais. A fatura original fica como "parcelada". */
async function splitInvoice({ req, paymentId, companyId, parts }) {
  const cfg = await invoiceSettings();
  if (!cfg.split_enabled) throw new HttpError(400, 'O parcelamento de faturas não está disponível no momento');
  parts = Number(parts);
  if (!Number.isInteger(parts) || parts < 2 || parts > Number(cfg.split_max)) throw new HttpError(400, `Escolha de 2 a ${cfg.split_max} parcelas`);
  return db.tx(async (c) => {
    const p = (await c.query('SELECT * FROM subscription_payments WHERE id=$1 AND company_id=$2 FOR UPDATE', [paymentId, companyId])).rows[0];
    if (!p) throw new HttpError(404, 'Fatura não encontrada');
    if (!['pending', 'failed'].includes(p.status)) throw new HttpError(400, 'Só é possível parcelar uma fatura em aberto');
    if (p.kind === 'split') throw new HttpError(400, 'Esta fatura já é uma parcela de outra fatura e não pode ser parcelada de novo');
    if (['in_process', 'pending', 'authorized'].includes(p.gateway_status)) throw new HttpError(400, 'Há um pagamento desta fatura em processamento. Aguarde a compensação.');
    const fee = round2(Number(p.amount) * Number(cfg.split_fee_pct || 0) / 100);
    const plan = splitPlan(Number(p.amount), parts, Number(cfg.split_interest_month || 0), fee);
    const total = plan.total;
    const each = plan.parts[0].amount;
    if (Math.min(...plan.parts.map((x) => x.amount)) < Number(cfg.split_min_part || 0)) throw new HttpError(400, `Cada parcela precisa ter pelo menos R$ ${Number(cfg.split_min_part).toFixed(2).replace('.', ',')}`);
    const base = p.commission_base != null ? Number(p.commission_base) : Number(p.amount);
    const t = today();
    const first = p.due_date > t ? p.due_date : t;
    const created = [];
    let acc = 0, accBase = 0;
    for (let i = 1; i <= parts; i++) {
      const pt = plan.parts[i - 1];
      const amt = pt.amount;
      const cb = i === parts ? round2(base - accBase) : round2(base / parts);
      acc = round2(acc + amt); accBase = round2(accBase + cb);
      const due = i === 1 ? first : addMonths(first, i - 1);
      const np = (await c.query(`INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, method, is_first, kind, parent_id, installment_no, installment_count, commission_base)
        VALUES ($1,$2,$3,$4,$5,$6,'split',$7,$8,$9,$10) RETURNING *`, [p.subscription_id, p.company_id, amt, due, p.method, p.is_first, p.id, i, parts, cb])).rows[0];
      await addItem(c, np.id, p.company_id, 'split_part', `Parcela ${i}/${parts} da fatura nº ${p.id} (vencimento original ${p.due_date.split('-').reverse().join('/')})`, pt.principal);
      if (pt.interest > 0) await addItem(c, np.id, p.company_id, 'split_interest', `Juros do parcelamento (${String(cfg.split_interest_month).replace('.', ',')}% ao mês)`, pt.interest);
      if (pt.fee > 0) await addItem(c, np.id, p.company_id, 'split_fee', `Taxa de parcelamento (${cfg.split_fee_pct}%)`, pt.fee);
      created.push(np);
    }
    await c.query("UPDATE subscription_payments SET status='split', checkout_url=NULL, mp_preference_id=NULL, pix_qr=NULL, pix_qr_base64=NULL, pix_expires_at=NULL WHERE id=$1", [p.id]);
    await audit({ client: c, req, companyId, action: 'invoice.split', entity: 'subscription_payments', entityId: p.id, data: { parts, fee, total } });
    return { original: { ...p, status: 'split' }, parts: created, fee, total, interest: plan.interest, rate_month: Number(cfg.split_interest_month || 0) };
  });
}

/**
 * Cria empresa + filial principal + proprietario + assinatura (+ primeira cobranca).
 * data: { company:{...}, owner:{name,email,password?,send_invite}, subscription:{plan_id,billing_cycle,payment_method,coupon,start_trial,notes, price?, discount?}, reseller_id }
 */
async function createCompany({ req, data, actorUserId }) {
  return db.tx(async (c) => {
    const plan = (await c.query('SELECT * FROM plans WHERE id = $1 AND active', [data.subscription.plan_id])).rows[0];
    if (!plan) throw new HttpError(400, 'Plano inválido');

    const emailTaken = await c.query('SELECT 1 FROM users WHERE email = $1', [data.owner.email.toLowerCase()]);
    if (emailTaken.rows.length) throw new HttpError(409, 'E-mail de login já cadastrado');

    let tenantId = 1;
    if (data.reseller_id) {
      const r = (await c.query('SELECT * FROM resellers WHERE id = $1', [data.reseller_id])).rows[0];
      if (!r || r.status !== 'active') throw new HttpError(400, 'Revendedor inválido ou suspenso');
      const t = (await c.query('SELECT id FROM tenants WHERE reseller_id = $1', [r.id])).rows[0];
      if (r.white_label && t) tenantId = t.id;
    }

    const co = data.company;
    const comp = (await c.query(
      `INSERT INTO companies (tenant_id, legal_name, trade_name, cnpj, state_registration, city_registration, tax_regime, cnae,
         phone, whatsapp, email, zip, street, number, complement, district, city, state,
         owner_name, owner_cpf, owner_phone, owner_whatsapp, owner_email, owner_birthdate, reseller_id, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,'pending',$26)
       RETURNING *`,
      [tenantId, co.legal_name, co.trade_name, co.cnpj || null, co.state_registration, co.city_registration, co.tax_regime, co.cnae,
        co.phone, co.whatsapp, co.email, co.zip, co.street, co.number, co.complement, co.district, co.city, co.state || null,
        data.owner.name, co.owner_cpf, co.owner_phone, co.owner_whatsapp, data.owner.email.toLowerCase(), co.owner_birthdate || null,
        data.reseller_id || null, co.notes || null]
    )).rows[0];

    await c.query('INSERT INTO branches (company_id, name, address) VALUES ($1,$2,$3)',
      [comp.id, 'Loja principal', [co.street, co.number, co.district, co.city].filter(Boolean).join(', ') || null]);

    if (data.reseller_id) {
      await c.query('INSERT INTO reseller_clients (reseller_id, company_id) VALUES ($1,$2)', [data.reseller_id, comp.id]);
      await require('../routes/reseller-ops').notify(c, data.reseller_id, `🎉 Novo cliente: ${data.company.trade_name}`, `Cadastro feito com o seu código${plan?.name ? ' no plano ' + plan.name : ''}. Acompanhe em Clientes.`);
    }

    // Proprietario
    const tempPassword = data.owner.password || sec.temporaryPassword();
    if (data.owner.password) {
      const p = sec.validatePasswordStrength(data.owner.password);
      if (p) throw new HttpError(400, 'Senha fraca: ' + p);
    }
    const owner = (await c.query(
      `INSERT INTO users (company_id, role, name, username, email, password_hash, must_change_password)
       VALUES ($1,'owner',$2,$3,$4,$5,$6) RETURNING id, email`,
      [comp.id, data.owner.name, data.owner.username || null, data.owner.email.toLowerCase(),
        await sec.hashPassword(tempPassword), !data.owner.password || !data.owner.self_signup]
    )).rows[0];

    // Assinatura
    const s = data.subscription;
    const cycle = s.billing_cycle || 'monthly';
    const basePrice = s.price != null ? Number(s.price) : round2(plan.price_monthly * CYCLE_MONTHS[cycle]);
    const { couponId, discount: couponDiscount } = await applyCoupon(c, s.coupon, basePrice);
    const discount = round2(Number(s.discount || 0) + couponDiscount);
    const charge = round2(basePrice - discount);
    const start = s.contracted_at || today();
    const trial = s.start_trial && plan.trial_days > 0;
    const status = trial ? 'trial' : charge === 0 ? 'active' : 'pending';
    const sub = (await c.query(
      `INSERT INTO subscriptions (company_id, plan_id, status, billing_cycle, price, discount, coupon_id, payment_method,
         contracted_at, activated_at, current_period_end, grace_days, reseller_id, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
         COALESCE((SELECT (value->>'grace_days')::int FROM system_settings WHERE key='subscription'),5),$12,$13)
       RETURNING *`,
      [comp.id, plan.id, status, cycle, basePrice, discount, couponId, s.payment_method || null, start,
        status === 'pending' ? null : start,
        trial ? addDays(start, plan.trial_days) : status === 'active' ? addMonths(start, CYCLE_MONTHS[cycle]) : null,
        data.reseller_id || null, s.notes || null]
    )).rows[0];

    if (charge > 0) {
      const fp = (await c.query(
        `INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, method, is_first)
         VALUES ($1,$2,$3,$4,$5,true) RETURNING id`,
        [sub.id, comp.id, round2(charge + Number(plan.setup_fee || 0)), trial ? addDays(start, plan.trial_days) : start, s.payment_method || null])).rows[0];
      await addItem(c, fp.id, comp.id, 'plan', `Plano ${plan.name}${discount ? ' (com desconto)' : ''}`, charge);
      if (Number(plan.setup_fee || 0) > 0) await addItem(c, fp.id, comp.id, 'setup', 'Taxa de implantação', plan.setup_fee);
    }
    if (status !== 'pending') await c.query("UPDATE companies SET status = 'active' WHERE id = $1", [comp.id]);

    await audit({ client: c, req, userId: actorUserId, companyId: comp.id, action: 'company.created', entity: 'companies', entityId: comp.id,
      data: { plan: plan.name, status, reseller_id: data.reseller_id || null } });

    // Convite / senha temporaria
    let mail = null;
    if (!data.owner.password && data.owner.send_invite !== false) {
      mail = await sendMail({
        to: owner.email,
        subject: 'Bem-vindo ao ARCA TROPICAL SISTEMAS PRO',
        text: `Sua loja "${comp.trade_name}" foi cadastrada.\nAcesse ${process.env.APP_URL || 'http://localhost:3000'} com o e-mail ${owner.email}\nSenha temporária: ${tempPassword}\nVocê deverá trocá-la no primeiro acesso.`,
      });
    }
    return {
      company: comp, subscription: sub, owner_user_id: owner.id,
      temporary_password: data.owner.password ? undefined : tempPassword,
      invite_delivered: mail ? mail.delivered : undefined,
    };
  });
}

async function commissionRule(c) {
  return (await c.query('SELECT * FROM commission_rules WHERE active ORDER BY id DESC LIMIT 1')).rows[0];
}

/** Confirma um pagamento de assinatura: ativa/renova a assinatura e gera comissoes. Idempotente. */
async function confirmPayment({ req, paymentId, gatewayRef, method }) {
  return db.tx(async (c) => {
    const pay = (await c.query('SELECT * FROM subscription_payments WHERE id = $1 FOR UPDATE', [paymentId])).rows[0];
    if (!pay) throw new HttpError(404, 'Pagamento não encontrado');
    if (pay.status === 'confirmed') return { already: true, payment: pay };
    if (pay.status !== 'pending' && pay.status !== 'failed') throw new HttpError(400, `Pagamento em situação "${pay.status}" não pode ser confirmado`);

    await c.query(`UPDATE subscription_payments SET status='confirmed', paid_at=now(), gateway_ref=COALESCE($2,gateway_ref), method=COALESCE($3,method) WHERE id=$1`,
      [pay.id, gatewayRef || null, method || null]);

    const sub = (await c.query('SELECT * FROM subscriptions WHERE id = $1 FOR UPDATE', [pay.subscription_id])).rows[0];
    const t = today();
    // Renova o periodo: fatura do plano, ou a 1a parcela de uma fatura do plano que foi parcelada
    let renews = pay.kind === 'subscription';
    let parent = null;
    if (pay.kind === 'split') {
      parent = (await c.query('SELECT * FROM subscription_payments WHERE id=$1', [pay.parent_id])).rows[0];
      renews = parent?.kind === 'subscription' && pay.installment_no === 1;
    }
    let newEnd = sub.current_period_end;
    if (renews) {
      if (['cancelled', 'ended'].includes(sub.status)) throw new HttpError(400, 'Assinatura encerrada; crie uma nova assinatura');
      const base = sub.current_period_end && sub.current_period_end > t && sub.status !== 'pending' ? sub.current_period_end : t;
      newEnd = sub.status === 'trial' && sub.current_period_end
        ? addMonths(sub.current_period_end, CYCLE_MONTHS[sub.billing_cycle])
        : addMonths(base, CYCLE_MONTHS[sub.billing_cycle]);
      await c.query(`UPDATE subscriptions SET status='active', activated_at=COALESCE(activated_at, CURRENT_DATE), current_period_end=$2, updated_at=now() WHERE id=$1`,
        [sub.id, newEnd]);
      await c.query(`UPDATE companies SET status='active', updated_at=now() WHERE id=$1 AND status <> 'blocked'`, [sub.company_id]);
    }

    // Parcelas do credito incluidas na fatura (na fatura parcelada: quando a ultima parte e paga)
    let loanPaid = await settleLoanInstallments(c, pay.id, req);
    if (pay.kind === 'split') {
      const open = (await c.query("SELECT count(*)::int AS n FROM subscription_payments WHERE parent_id=$1 AND status IN ('pending','failed')", [pay.parent_id])).rows[0].n;
      if (open === 0) loanPaid += await settleLoanInstallments(c, pay.parent_id, req);
    }

    // Comissoes (somente sobre a parte do plano de um pagamento confirmado)
    const created = [];
    const resellerId = sub.reseller_id;
    const commBase = round2(pay.commission_base != null ? Number(pay.commission_base) : Number(pay.amount));
    if (resellerId && commBase > 0) {
      const rule = await commissionRule(c);
      const r = (await c.query('SELECT * FROM resellers WHERE id = $1', [resellerId])).rows[0];
      const releaseAt = addDays(t, rule.release_days);
      const add = async (rid, kind, pct) => {
        const fixed = kind === 'referral' || (pay.kind === 'split' && pay.installment_no > 1) ? 0 : Number(rule.fixed_amount || 0);
        const amount = round2(commBase * pct / 100 + fixed);
        if (amount <= 0) return;
        const row = (await c.query(
          `INSERT INTO commissions (reseller_id, company_id, subscription_payment_id, kind, base_amount, pct, amount, release_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING *`,
          [rid, sub.company_id, pay.id, kind, commBase, pct, amount, releaseAt])).rows[0];
        if (row) created.push(row);
      };
      if (r && r.status === 'active') {
        const bonus = pay.is_first ? 0 : (await require('./resellerLevels').levelOf(r.id, c)).bonus;
        await add(r.id, pay.is_first ? 'first_sale' : 'recurring', pay.is_first ? rule.first_sale_pct : round2(Number(rule.recurring_pct) + bonus));
        if (r.parent_reseller_id) {
          const parent = (await c.query('SELECT status FROM resellers WHERE id=$1', [r.parent_reseller_id])).rows[0];
          if (parent?.status === 'active') await add(r.parent_reseller_id, 'referral', rule.referral_pct);
        }
      }
    }
    await audit({ client: c, req, companyId: sub.company_id, action: 'subscription.payment_confirmed', entity: 'subscription_payments', entityId: pay.id,
      data: { amount: pay.amount, kind: pay.kind, renews, new_period_end: newEnd, loan_installments_paid: loanPaid, commissions: created.map((x) => x.amount) } });
    if (created.length) {
      const tn = (await c.query('SELECT trade_name FROM companies WHERE id=$1', [sub.company_id])).rows[0]?.trade_name || '';
      const KN = { first_sale: 'primeira venda', recurring: 'recorrente', referral: 'indicação de parceiro', bonus: 'bônus' };
      for (const cm of created) await require('../routes/reseller-ops').notify(c, cm.reseller_id, `💰 ${tn} pagou · comissão R$ ${Number(cm.amount).toFixed(2).replace('.', ',')}`, `Comissão de ${KN[cm.kind] || cm.kind}, liberada para saque em ${String(cm.release_at instanceof Date ? cm.release_at.toISOString() : cm.release_at).slice(0, 10).split('-').reverse().join('/')}.`);
    }
    return { payment: { ...pay, status: 'confirmed' }, period_end: newEnd, renews, loan_installments_paid: loanPaid, commissions: created };
  });
}

/** Estorno / fraude: estorna comissoes ainda nao pagas e lanca debito para as ja pagas. */
async function reversePayment({ req, paymentId, reason }) {
  const status = reason === 'fraud' ? 'fraud' : 'refunded';
  return db.tx(async (c) => {
    const pay = (await c.query('SELECT * FROM subscription_payments WHERE id = $1 FOR UPDATE', [paymentId])).rows[0];
    if (!pay) throw new HttpError(404, 'Pagamento não encontrado');
    if (pay.status !== 'confirmed') throw new HttpError(400, 'Apenas pagamentos confirmados podem ser estornados');
    await c.query('UPDATE subscription_payments SET status=$2 WHERE id=$1', [pay.id, status]);
    await c.query("UPDATE credit_installments SET status='billed', paid_at=NULL WHERE payment_id = ANY($1::bigint[]) AND status='paid'", [[pay.id, pay.parent_id].filter(Boolean)]);
    const comms = (await c.query("SELECT * FROM commissions WHERE subscription_payment_id=$1 AND kind <> 'chargeback' FOR UPDATE", [pay.id])).rows;
    for (const cm of comms) {
      if (cm.status === 'paid') {
        await c.query(
          `INSERT INTO commissions (reseller_id, company_id, subscription_payment_id, kind, base_amount, pct, amount, status, release_at)
           VALUES ($1,$2,$3,'chargeback',$4,$5,$6,'available',CURRENT_DATE) ON CONFLICT DO NOTHING`,
          [cm.reseller_id, cm.company_id, pay.id, cm.base_amount, cm.pct, -cm.amount]);
      } else if (cm.status !== 'reversed') {
        await c.query("UPDATE commissions SET status='reversed', withdrawal_id=NULL WHERE id=$1", [cm.id]);
      }
    }
    await audit({ client: c, req, companyId: pay.company_id, action: 'subscription.payment_' + status, entity: 'subscription_payments', entityId: pay.id });
    return { ok: true, status };
  });
}

async function notify(c, companyId, kind, title, body) {
  await c.query('INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,$2,$3,$4)', [companyId, kind, title, body]);
}

/**
 * Rotina diaria (idempotente). Usa advisory lock para que apenas uma instancia execute.
 * Nunca apaga dados: apenas muda status e restringe a escrita.
 */
async function runDailyJob(refDate = today()) {
  const summary = { expiring: 0, overdue: 0, suspended: 0, trial_ended: 0, commissions_released: 0, invoices: 0 };
  await db.tx(async (c) => {
    const lock = await c.query('SELECT pg_try_advisory_xact_lock(424242) AS ok');
    if (!lock.rows[0].ok) return;
    const settings = (await c.query("SELECT value FROM system_settings WHERE key='subscription'")).rows[0]?.value || {};
    const warnDays = Math.max(...(settings.warn_days_before || [7]));

    // Libera comissoes cujo prazo venceu (pagamento ainda confirmado)
    const rel = await c.query(
      `UPDATE commissions cm SET status='available' FROM subscription_payments p
        WHERE cm.subscription_payment_id = p.id AND cm.status='pending' AND cm.release_at <= $1 AND p.status='confirmed'`, [refDate]);
    summary.commissions_released = rel.rowCount;

    // Fatura do proximo periodo gerada com antecedencia (para pagar antes do vencimento)
    const up = await c.query(`SELECT * FROM subscriptions WHERE status IN ('active','expiring') AND current_period_end IS NOT NULL AND current_period_end <= ($1::date + $2::int)`, [refDate, warnDays]);
    for (const s of up.rows) if (await ensureRenewalInvoice(c, s)) summary.invoices++;

    // Proximas do vencimento
    const exp = await c.query(
      `UPDATE subscriptions SET status='expiring', updated_at=now()
        WHERE status='active' AND current_period_end IS NOT NULL AND current_period_end >= $1 AND current_period_end <= ($1::date + $2::int)
        RETURNING id, company_id, current_period_end`, [refDate, warnDays]);
    for (const s of exp.rows) {
      await notify(c, s.company_id, 'subscription_expiring', 'Assinatura próxima do vencimento', `Sua assinatura vence em ${s.current_period_end}.`);
      const owner = (await c.query("SELECT email FROM users WHERE company_id=$1 AND role='owner' AND status='active' LIMIT 1", [s.company_id])).rows[0];
      if (owner) await sendMail({ to: owner.email, subject: 'Sua assinatura ARCA TROPICAL está próxima do vencimento', text: `Vencimento: ${s.current_period_end}.` });
    }
    summary.expiring = exp.rowCount;

    // Vencidas -> em atraso (gera cobranca do novo periodo se nao houver pendente)
    const od = await c.query(
      `UPDATE subscriptions SET status='overdue', updated_at=now()
        WHERE status IN ('active','expiring') AND current_period_end < $1 RETURNING *`, [refDate]);
    for (const s of od.rows) {
      await c.query("UPDATE companies SET status='overdue' WHERE id=$1 AND status='active'", [s.company_id]);
      if (await ensureRenewalInvoice(c, s)) summary.invoices++;
      await notify(c, s.company_id, 'subscription_overdue', 'Pagamento em atraso', `Regularize em até ${s.grace_days} dias para evitar a suspensão.`);
      await audit({ client: c, companyId: s.company_id, action: 'subscription.overdue', entity: 'subscriptions', entityId: s.id });
    }
    summary.overdue = od.rowCount;

    // Tolerancia esgotada -> suspensa (somente leitura, dados preservados)
    const sp = await c.query(
      `UPDATE subscriptions SET status='suspended', updated_at=now()
        WHERE status='overdue' AND (current_period_end + grace_days) < $1 RETURNING id, company_id`, [refDate]);
    for (const s of sp.rows) {
      await c.query("UPDATE companies SET status='suspended' WHERE id=$1 AND status IN ('active','overdue')", [s.company_id]);
      await notify(c, s.company_id, 'subscription_suspended', 'Acesso suspenso', 'Seus dados estão preservados. Após a confirmação do pagamento o acesso é reativado.');
      await audit({ client: c, companyId: s.company_id, action: 'subscription.suspended', entity: 'subscriptions', entityId: s.id });
    }
    summary.suspended = sp.rowCount;

    // Fim do teste gratis sem pagamento
    const tr = await c.query(
      `UPDATE subscriptions SET status='pending', updated_at=now() WHERE status='trial' AND current_period_end < $1 RETURNING id, company_id`, [refDate]);
    for (const s of tr.rows) {
      await c.query("UPDATE companies SET status='pending' WHERE id=$1 AND status='active'", [s.company_id]);
      await notify(c, s.company_id, 'trial_ended', 'Período de teste encerrado', 'Confirme o pagamento para continuar operando.');
    }
    summary.trial_ended = tr.rowCount;

    // Parcelas do credito para o negocio que vencem nos proximos dias entram na fatura
    summary.loan_installments = await attachLoanInstallments(c, { refDate });

    await c.query(`INSERT INTO system_settings (key, value) VALUES ('last_daily_run', $1)
                   ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()`, [JSON.stringify({ date: refDate, summary })]);
  });
  return summary;
}

module.exports = { createCompany, confirmPayment, reversePayment, runDailyJob, addMonths, addDays, today, CYCLE_MONTHS, addItem, ensureRenewalInvoice, attachLoanInstallments, splitInvoice, splitPlan, invoiceSettings, anticipateLoanInstallments };
