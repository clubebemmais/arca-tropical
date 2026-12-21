// Credito para o negocio: perfil financeiro calculado com os dados reais da loja, simulacao e pedidos
// de proposta. A analise e a concessao sao feitas por instituicao financeira parceira (fora do sistema);
// o administrador registra o andamento e a proposta recebida.
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');
const { hasPermission } = require('../middleware/auth');

const OPEN = ['received', 'analyzing', 'sent_partner', 'offer', 'accepted'];
const STATUS_TXT = {
  received: 'Pedido recebido', analyzing: 'Em análise pela equipe ARCA', sent_partner: 'Enviado à instituição parceira', offer: 'Proposta disponível',
  accepted: 'Proposta aceita — aguardando contratação', declined: 'Proposta recusada por você', contracted: 'Crédito contratado', rejected: 'Não aprovado', cancelled: 'Cancelado',
};
const PURPOSES = { capital_giro: 'Capital de giro', estoque: 'Compra de estoque', equipamentos: 'Máquinas e equipamentos', reforma: 'Reforma ou ampliação', dividas: 'Reorganizar dívidas', outro: 'Outro' };

async function settings() {
  const v = (await db.query("SELECT value FROM system_settings WHERE key='credit'")).rows[0]?.value || {};
  return { enabled: true, partner_name: '', partner_info: '', min_amount: 1000, max_amount: 200000, terms: [6, 12, 18, 24, 36, 48], ...v };
}

/** Indicadores financeiros da loja nos ultimos 6 meses (somente dados registrados no sistema). */
async function profile(companyId) {
  const q = async (sql) => (await db.query(sql, [companyId])).rows;
  const months = await q(`WITH m AS (SELECT generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') AS m)
    SELECT to_char(m,'YYYY-MM') AS month, m = date_trunc('month', now()) AS current,
      (SELECT COALESCE(sum(total - returned_total),0) FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= m AND created_at < m + interval '1 month') AS revenue,
      (SELECT COALESCE(sum((total - returned_total) - (cost_total - returned_cost) - fee_total),0) FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= m AND created_at < m + interval '1 month') AS gross_profit,
      (SELECT count(*) FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= m AND created_at < m + interval '1 month') AS sales,
      (SELECT COALESCE(sum(amount),0) FROM financial_transactions WHERE company_id=$1 AND kind='expense' AND occurred_on >= m::date AND occurred_on < (m + interval '1 month')::date) AS expenses
    FROM m ORDER BY m`);
  const [x] = await q(`SELECT
      (SELECT min(created_at) FROM sales WHERE company_id=$1 AND status='completed') AS first_sale,
      (SELECT COALESCE(sum(p.amount),0) FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.company_id=$1 AND s.status='completed' AND p.method IN ('debit','credit') AND s.created_at >= now() - interval '90 days') AS card_90,
      (SELECT COALESCE(sum(total - returned_total),0) FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= now() - interval '90 days') AS revenue_90,
      (SELECT COALESCE(sum(amount),0) FROM accounts_receivable WHERE company_id=$1 AND status='open') AS receivables_open,
      (SELECT COALESCE(sum(amount),0) FROM accounts_payable WHERE company_id=$1 AND status='open' AND due_date <= CURRENT_DATE + 30) AS payables_30,
      (SELECT COALESCE(sum(amount),0) FROM accounts_payable WHERE company_id=$1 AND status='open' AND due_date < CURRENT_DATE) AS payables_overdue,
      (SELECT COALESCE(sum(quantity * p.cost),0) FROM stock st JOIN products p ON p.id=st.product_id WHERE st.company_id=$1 AND st.quantity > 0) AS stock_value`);
  const full = months.filter((m) => !m.current);
  const last3 = full.slice(-3);
  const avg = (arr, k) => (arr.length ? round2(arr.reduce((t, m) => t + Number(m[k]), 0) / arr.length) : 0);
  const avgRevenue = avg(last3, 'revenue');
  const avgNet = round2(avg(last3, 'gross_profit') - avg(last3, 'expenses'));
  const active = x.first_sale ? Math.max(0, Math.floor((Date.now() - new Date(x.first_sale)) / (30.44 * 864e5))) : 0;
  const prev3 = full.slice(-6, -3);
  const growth = prev3.length === 3 && avg(prev3, 'revenue') > 0 ? round2((avgRevenue / avg(prev3, 'revenue') - 1) * 100) : null;
  return {
    months, avg_monthly_revenue: avgRevenue, avg_monthly_gross_profit: avg(last3, 'gross_profit'), avg_monthly_expenses: avg(last3, 'expenses'), avg_monthly_result: avgNet,
    // referencia conservadora: ate 30% do resultado medio mensal; nao e decisao de credito
    installment_reference: avgNet > 0 ? round2(avgNet * 0.3) : 0,
    months_active: active, first_sale: x.first_sale, growth_pct: growth,
    card_share_pct: x.revenue_90 > 0 ? round2(x.card_90 / x.revenue_90 * 100) : 0,
    receivables_open: x.receivables_open, payables_30: x.payables_30, payables_overdue: x.payables_overdue, stock_value: round2(x.stock_value),
    data_quality: active < 3 ? 'poucos_dados' : 'ok',
  };
}

/** Situacao das parcelas de um credito contratado. */
function loanSummary(r, insts) {
  const mine = insts.filter((i) => String(i.request_id) === String(r.id));
  const paid = mine.filter((i) => i.status === 'paid');
  const open = mine.filter((i) => i.status !== 'paid');
  const t = require('../lib/day').localDay();
  return {
    id: r.id, partner_name: r.partner_name, contract: r.contract, offer: r.offer, purpose_text: PURPOSES[r.purpose],
    installments: mine.map((i) => ({ ...i, late: i.status !== 'paid' && i.due_date < t })),
    total: mine.length, paid_count: paid.length, paid_amount: round2(paid.reduce((a, i) => a + Number(i.amount), 0)),
    open_amount: round2(open.reduce((a, i) => a + Number(i.amount), 0)), next: open[0] || null, settled: mine.length > 0 && open.length === 0,
  };
}

/** Pode pedir novo credito? So sem pedido em andamento, sem credito em aberto e sem faturas em atraso. */
async function eligibility(companyId) {
  const reasons = [];
  const open = (await db.query('SELECT id, status FROM credit_requests WHERE company_id=$1 AND status = ANY($2) ORDER BY id LIMIT 1', [companyId, OPEN])).rows[0];
  if (open) reasons.push({ code: 'OPEN_REQUEST', text: `Você já tem um pedido em andamento (nº ${open.id}).` });
  const debt = (await db.query(`SELECT count(*)::int AS n, COALESCE(sum(amount),0) AS v, min(request_id) AS req FROM credit_installments WHERE company_id=$1 AND status<>'paid'`, [companyId])).rows[0];
  if (debt.n > 0) reasons.push({ code: 'LOAN_OPEN', text: `O crédito nº ${debt.req} ainda tem ${debt.n} parcela(s) a pagar (R$ ${round2(debt.v).toFixed(2).replace('.', ',')}). Um novo pedido fica liberado depois da quitação total.`, amount: round2(debt.v) });
  const late = (await db.query(`SELECT count(*)::int AS n, COALESCE(sum(amount),0) AS v FROM subscription_payments WHERE company_id=$1 AND status IN ('pending','failed') AND due_date < $2`,
    [companyId, require('../lib/day').localDay()])).rows[0];
  if (late.n > 0) reasons.push({ code: 'LATE_INVOICE', text: `Há ${late.n} fatura(s) em atraso (R$ ${round2(late.v).toFixed(2).replace('.', ',')}). Regularize em Minha assinatura para liberar um novo pedido.`, amount: round2(late.v) });
  return { ok: reasons.length === 0, reasons };
}

// Dados extras para a analise de credito (informados pelo proprietario)
const DOC_KINDS = { cpf: 'CPF', rg: 'RG (frente e verso)', cnh: 'CNH', address: 'Comprovante de endereço', selfie: 'Foto do rosto (selfie)', cnpj_card: 'Cartão CNPJ / contrato social', income: 'Comprovante de renda / extrato', other: 'Outro documento' };
const DOC_MIMES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const num = z.coerce.number().min(0).max(1e9);
const analysisSchema = z.object({
  owner_cpf: z.string().transform((v) => v.replace(/\D/g, '')).refine((v) => v.length === 11, 'CPF do responsável deve ter 11 dígitos'),
  birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de nascimento inválida'),
  marital_status: z.enum(['solteiro', 'casado', 'uniao_estavel', 'divorciado', 'viuvo']).optional().nullable(),
  personal_income: num.optional().nullable(), home: z.enum(['propria', 'alugada', 'familia', 'outro']).optional().nullable(), residence_years: num.max(100).optional().nullable(),
  zip: z.string().max(12).optional().nullable(), address: z.string().max(300).optional().nullable(),
  company_years: num.max(200), employees: z.coerce.number().int().min(0).max(100000).optional().nullable(), declared_revenue: num,
  monthly_debts: num, has_restrictions: z.enum(['nao', 'sim', 'nao_sei']), main_bank: z.string().max(80).optional().nullable(),
  premises: z.enum(['proprio', 'alugado', 'online']).optional().nullable(), rent_value: num.optional().nullable(),
  guarantee: z.enum(['nenhuma', 'recebiveis', 'veiculo', 'imovel', 'avalista']).optional().nullable(),
});
const sniff = (buf) => (buf.slice(0, 4).toString() === '%PDF' ? 'application/pdf' : buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf.slice(1, 4).toString() === 'PNG' ? 'image/png' : buf.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : null);

const publicReq = (r) => ({ ...r, status_text: STATUS_TXT[r.status], purpose_text: PURPOSES[r.purpose], snapshot: undefined, admin_notes: undefined, consent_ip: undefined });

function storeRoutes(router, { cid }) {
  const canSee = (req) => req.user.role === 'owner' || ['manager', 'finance'].includes(req.user.role) || hasPermission(req.user, 'finance.view');
  router.get('/credit', async (req, res) => {
    if (!canSee(req)) throw new HttpError(403, 'Acesso restrito ao proprietário, gerente ou financeiro');
    const s = await settings();
    const all = (await db.query('SELECT * FROM credit_requests WHERE company_id=$1 ORDER BY id DESC', [cid(req)])).rows;
    const insts = (await db.query(`SELECT i.id, i.request_id, i.number, i.total, i.amount, to_char(i.due_date,'YYYY-MM-DD') AS due_date, i.status, i.payment_id, i.paid_at, i.anticipated, to_char(i.original_due_date,'YYYY-MM-DD') AS original_due_date,
        sp.status AS invoice_status, to_char(sp.due_date,'YYYY-MM-DD') AS invoice_due
      FROM credit_installments i LEFT JOIN subscription_payments sp ON sp.id=i.payment_id WHERE i.company_id=$1 ORDER BY i.request_id DESC, i.number`, [cid(req)])).rows;
    const loans = all.filter((r) => r.status === 'contracted').map((r) => loanSummary(r, insts)).filter((l) => l.total > 0);
    const docs = (await db.query('SELECT id, request_id, kind, file_name, mime, size, created_at FROM credit_documents WHERE company_id=$1 ORDER BY id', [cid(req)])).rows;
    all.forEach((r) => { r.documents = docs.filter((x) => String(x.request_id) === String(r.id)); });
    res.json({ settings: { enabled: s.enabled, partner_name: s.partner_name, partner_info: s.partner_info, min_amount: s.min_amount, max_amount: s.max_amount, terms: s.terms },
      profile: await profile(cid(req)), requests: all.map(publicReq), loans, eligibility: await eligibility(cid(req)), purposes: PURPOSES, doc_kinds: DOC_KINDS, can_request: req.user.role === 'owner' });
  });
  router.post('/credit/requests', async (req, res) => {
    if (req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário pode pedir crédito em nome da empresa');
    const s = await settings();
    if (!s.enabled) throw new HttpError(400, 'Pedidos de crédito estão temporariamente indisponíveis');
    const d = parse(z.object({
      amount: z.coerce.number().min(Number(s.min_amount), `Valor mínimo R$ ${s.min_amount}`).max(Number(s.max_amount), `Valor máximo R$ ${s.max_amount}`),
      term_months: z.coerce.number().int().refine((v) => s.terms.map(Number).includes(v), 'Prazo indisponível'),
      purpose: z.enum(Object.keys(PURPOSES)), notes: z.string().trim().max(1000).optional().nullable(),
      contact_name: z.string().trim().min(3).max(120), contact_phone: z.string().trim().min(10).max(30), contact_email: z.string().email().optional().or(z.literal('')),
      consent: z.literal(true, { message: 'É preciso autorizar o compartilhamento dos dados para análise' }),
      analysis: analysisSchema,
    }), req.body);
    const el = await eligibility(cid(req));
    if (!el.ok) throw new HttpError(409, el.reasons[0].text, { code: el.reasons[0].code, reasons: el.reasons });
    const co = (await db.query('SELECT trade_name, legal_name, cnpj, owner_cpf, city, state, created_at FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const snapshot = { company: co, profile: await profile(cid(req)), generated_at: new Date().toISOString() };
    const r = (await db.query(`INSERT INTO credit_requests (company_id, requested_by, amount, term_months, purpose, notes, contact_name, contact_phone, contact_email, snapshot, consent_at, consent_ip, history, analysis)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now(), $11, $12, $13) RETURNING *`,
    [cid(req), req.user.id, round2(d.amount), d.term_months, d.purpose, d.notes || null, d.contact_name, d.contact_phone, d.contact_email || null, JSON.stringify(snapshot), req.ip,
      JSON.stringify([{ at: new Date().toISOString(), status: 'received', by: 'loja' }]), JSON.stringify(d.analysis)])).rows[0];
    await db.query("INSERT INTO notifications (kind, title, body) VALUES ('credit', $1, $2)",
      [`Pedido de crédito nº ${r.id} – ${co.trade_name}`, `${PURPOSES[d.purpose]}: R$ ${round2(d.amount).toFixed(2)} em ${d.term_months}x · ${d.contact_name} ${d.contact_phone}`]);
    await audit({ req, action: 'credit.requested', entity: 'credit_requests', entityId: r.id, data: { amount: d.amount, term: d.term_months, consent: true } });
    const admins = (await db.query("SELECT email FROM users WHERE role='admin' AND status='active'")).rows;
    for (const a of admins) await sendMail({ to: a.email, subject: `[ARCA] Novo pedido de crédito – ${co.trade_name}`, text: `Pedido nº ${r.id}\n${PURPOSES[d.purpose]}: R$ ${round2(d.amount).toFixed(2)} em ${d.term_months} meses\nContato: ${d.contact_name} ${d.contact_phone}\n\nVeja em Crédito no painel administrativo.` });
    res.status(201).json(publicReq(r));
  });
  const storeAction = (to, allowedFrom, action) => router.post(`/credit/requests/:id/${action}`, async (req, res) => {
    if (req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário pode responder');
    const r = (await db.query('SELECT * FROM credit_requests WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!r) throw new HttpError(404, 'Pedido não encontrado');
    if (!allowedFrom.includes(r.status)) throw new HttpError(400, 'Esta ação não está disponível neste momento');
    const hist = [...r.history, { at: new Date().toISOString(), status: to, by: 'loja' }];
    const u = (await db.query('UPDATE credit_requests SET status=$2, history=$3, updated_at=now() WHERE id=$1 RETURNING *', [r.id, to, JSON.stringify(hist)])).rows[0];
    await db.query("INSERT INTO notifications (kind, title, body) VALUES ('credit', $1, $2)", [`Crédito nº ${r.id}: ${STATUS_TXT[to]}`, req.company.trade_name]);
    await audit({ req, action: `credit.${action}`, entity: 'credit_requests', entityId: r.id });
    res.json(publicReq(u));
  });
  storeAction('cancelled', ['received', 'analyzing', 'sent_partner'], 'cancel');
  storeAction('accepted', ['offer'], 'accept');
  storeAction('declined', ['offer'], 'decline');
}

function storeDocRoutes(router, { cid }) {
  const canSee = (req) => req.user.role === 'owner' || ['manager', 'finance'].includes(req.user.role) || hasPermission(req.user, 'finance.view');
  const own = async (req, statuses) => {
    if (req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário');
    const r = (await db.query('SELECT * FROM credit_requests WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!r) throw new HttpError(404, 'Pedido não encontrado');
    if (statuses && !statuses.includes(r.status)) throw new HttpError(400, 'Este pedido não aceita mais alterações');
    return r;
  };
  // Atualizar os dados de analise (para pedidos em andamento)
  router.put('/credit/requests/:id/analysis', async (req, res) => {
    const r = await own(req, OPEN);
    const a = parse(analysisSchema, req.body);
    await db.query('UPDATE credit_requests SET analysis=$2, updated_at=now() WHERE id=$1', [r.id, JSON.stringify(a)]);
    await audit({ req, action: 'credit.analysis_updated', entity: 'credit_requests', entityId: r.id });
    res.json({ ok: true });
  });
  // Documentos: CPF, RG, CNH, comprovante de endereco, selfie...
  router.post('/credit/requests/:id/documents', require('express').raw({ type: '*/*', limit: '8mb' }), async (req, res) => {
    const r = await own(req, OPEN);
    const kind = String(req.query.kind || '');
    if (!DOC_KINDS[kind]) throw new HttpError(400, 'Tipo de documento inválido');
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'Envie o arquivo');
    if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'Arquivo maior que 8 MB');
    const mime = sniff(buf);
    if (!mime) throw new HttpError(415, 'Envie uma foto (JPG, PNG, WEBP) ou um PDF');
    if (kind === 'selfie' && mime === 'application/pdf') throw new HttpError(400, 'A selfie precisa ser uma foto');
    const count = (await db.query('SELECT count(*)::int AS n FROM credit_documents WHERE request_id=$1', [r.id])).rows[0].n;
    if (count >= 20) throw new HttpError(400, 'Limite de 20 arquivos por pedido');
    const name = `${kind}-${Date.now()}.${DOC_MIMES[mime]}`;
    const d = await db.tx(async (c) => {
      if (kind === 'selfie') await c.query("DELETE FROM credit_documents WHERE request_id=$1 AND kind='selfie'", [r.id]);
      return (await c.query(`INSERT INTO credit_documents (request_id, company_id, kind, file_name, mime, size, sha256, data, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        RETURNING id, request_id, kind, file_name, mime, size, created_at`, [r.id, cid(req), kind, name, mime, buf.length, require('crypto').createHash('sha256').update(buf).digest('hex'), buf, req.user.id])).rows[0];
    });
    await audit({ req, action: 'credit.document_added', entity: 'credit_documents', entityId: d.id, data: { request: r.id, kind, size: buf.length } });
    res.status(201).json(d);
  });
  router.delete('/credit/requests/:id/documents/:docId', async (req, res) => {
    const r = await own(req, ['received', 'analyzing']);
    const x = await db.query('DELETE FROM credit_documents WHERE id=$1 AND request_id=$2 RETURNING id, kind', [req.params.docId, r.id]);
    if (!x.rowCount) throw new HttpError(404, 'Documento não encontrado');
    await audit({ req, action: 'credit.document_removed', entity: 'credit_documents', entityId: req.params.docId, data: { kind: x.rows[0].kind } });
    res.json({ ok: true });
  });
  router.get('/credit/requests/:id/documents/:docId/file', async (req, res) => {
    if (!canSee(req)) throw new HttpError(403, 'Sem permissão');
    const d = (await db.query('SELECT * FROM credit_documents WHERE id=$1 AND request_id=$2 AND company_id=$3', [req.params.docId, req.params.id, cid(req)])).rows[0];
    if (!d) throw new HttpError(404, 'Documento não encontrado');
    res.setHeader('Content-Type', d.mime); res.setHeader('Content-Disposition', `inline; filename="${d.file_name}"`); res.setHeader('Cache-Control', 'private, no-store');
    res.end(d.data);
  });
  // Antecipar parcelas do credito contratado: gera uma fatura hoje com as proximas parcelas
  router.post('/credit/loans/:id/anticipate', async (req, res) => {
    const r = await own(req, ['contracted']);
    const { count } = parse(z.object({ count: z.coerce.number().int().min(1).max(120) }), req.body);
    const out = await require('../services/billing').anticipateLoanInstallments({ req, companyId: cid(req), requestId: r.id, count });
    res.status(201).json(out);
  });
}

/** 1o vencimento sugerido: o proximo vencimento da fatura mensal do sistema, para as parcelas virem juntas. */
async function suggestedFirstDue(companyId) {
  const { addMonths, addDays, today } = require('../services/billing');
  const t = today();
  const sub = (await db.query("SELECT to_char(current_period_end,'YYYY-MM-DD') AS end, billing_cycle FROM subscriptions WHERE company_id=$1 AND status NOT IN ('cancelled','ended') ORDER BY id DESC LIMIT 1", [companyId])).rows[0];
  if (sub?.end && sub.billing_cycle === 'monthly') {
    let d = sub.end;
    while (d < addDays(t, 15)) d = addMonths(d, 1); // pelo menos ~15 dias para a loja receber o dinheiro
    return d;
  }
  return addDays(t, 30);
}

/** Historico de credito de uma loja: pedidos, contratos, pontualidade das parcelas e das faturas. */
async function creditHistory(companyId) {
  const reqs = (await db.query(`SELECT r.id, r.created_at, r.updated_at, r.amount, r.term_months, r.purpose, r.status, r.partner_name, r.offer, r.contract, r.history,
      (SELECT count(*)::int FROM credit_documents d WHERE d.request_id=r.id) AS documents
    FROM credit_requests r WHERE r.company_id=$1 ORDER BY r.id DESC`, [companyId])).rows;
  const inst = (await db.query(`SELECT i.request_id, i.number, i.total, i.amount, to_char(i.due_date,'YYYY-MM-DD') AS due_date, to_char(COALESCE(i.original_due_date, i.due_date),'YYYY-MM-DD') AS orig_due,
      i.status, i.anticipated, to_char(i.paid_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS paid_on
    FROM credit_installments i WHERE i.company_id=$1 ORDER BY i.request_id, i.number`, [companyId])).rows;
  const t = require('../lib/day').localDay();
  const days = (a, b) => Math.round((new Date(a + 'T12:00:00') - new Date(b + 'T12:00:00')) / 864e5);
  const stat = (list) => {
    const paid = list.filter((i) => i.status === 'paid');
    const late = paid.filter((i) => i.paid_on > i.due_date);
    const overdue = list.filter((i) => i.status !== 'paid' && i.due_date < t);
    return { total: list.length, paid: paid.length, paid_on_time: paid.length - late.length, paid_late: late.length, anticipated: list.filter((i) => i.anticipated).length,
      avg_delay_days: late.length ? Math.round(late.reduce((s, i) => s + days(i.paid_on, i.due_date), 0) / late.length) : 0,
      max_delay_days: late.length ? Math.max(...late.map((i) => days(i.paid_on, i.due_date))) : 0,
      overdue: overdue.length, overdue_amount: round2(overdue.reduce((s, i) => s + Number(i.amount), 0)),
      open_amount: round2(list.filter((i) => i.status !== 'paid').reduce((s, i) => s + Number(i.amount), 0)), paid_amount: round2(paid.reduce((s, i) => s + Number(i.amount), 0)) };
  };
  const requests = reqs.map((r) => {
    const list = inst.filter((i) => String(i.request_id) === String(r.id));
    return { ...r, status_text: STATUS_TXT[r.status], purpose_text: PURPOSES[r.purpose], installments: list, stats: stat(list) };
  });
  const all = stat(inst);
  const inv = (await db.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE status='confirmed')::int AS paid,
      count(*) FILTER (WHERE status='confirmed' AND (paid_at AT TIME ZONE 'America/Sao_Paulo')::date > due_date)::int AS paid_late,
      COALESCE(round(avg(((paid_at AT TIME ZONE 'America/Sao_Paulo')::date - due_date)) FILTER (WHERE status='confirmed' AND (paid_at AT TIME ZONE 'America/Sao_Paulo')::date > due_date)),0)::int AS avg_delay_days,
      count(*) FILTER (WHERE status IN ('pending','failed') AND due_date < $2)::int AS overdue,
      COALESCE(sum(amount) FILTER (WHERE status IN ('pending','failed') AND due_date < $2),0) AS overdue_amount,
      count(*) FILTER (WHERE status='split')::int AS split
    FROM subscription_payments WHERE company_id=$1`, [companyId, t])).rows[0];
  const contracted = requests.filter((r) => r.status === 'contracted');
  // Classificacao simples para leitura rapida (nao e score de bureau)
  let rating = 'sem_historico';
  if (all.paid || inv.paid) {
    const lateShare = (all.paid_late + inv.paid_late) / Math.max(1, all.paid + inv.paid);
    rating = all.overdue || inv.overdue ? 'em_atraso' : lateShare === 0 ? 'excelente' : lateShare <= 0.15 && all.max_delay_days <= 10 ? 'bom' : lateShare <= 0.35 ? 'atencao' : 'ruim';
  }
  return {
    rating, requests,
    summary: { requests: requests.length, contracted: contracted.length, settled: contracted.filter((r) => r.contract?.settled_at).length,
      rejected: requests.filter((r) => r.status === 'rejected').length, declined: requests.filter((r) => ['declined', 'cancelled'].includes(r.status)).length,
      open_request: requests.find((r) => OPEN.includes(r.status))?.id || null,
      contracted_amount: round2(contracted.reduce((s, r) => s + Number(r.contract?.amount || r.offer?.amount || r.amount), 0)) },
    installments: all, invoices: { ...inv, overdue_amount: round2(inv.overdue_amount) },
  };
}

function masterRoutes(router) {
  router.get('/companies/:id/credit-history', async (req, res) => {
    if (!(await db.query('SELECT 1 FROM companies WHERE id=$1', [req.params.id])).rows.length) throw new HttpError(404, 'Empresa não encontrada');
    res.json(await creditHistory(Number(req.params.id)));
  });
  router.get('/credit/requests', async (req, res) => {
    const rows = (await db.query(`SELECT r.id, r.company_id, r.amount, r.term_months, r.purpose, r.status, r.partner_name, r.offer, r.created_at, r.updated_at, r.contact_name, r.contact_phone,
        c.trade_name AS company, (r.snapshot->'profile'->>'avg_monthly_revenue')::numeric AS avg_revenue, (r.snapshot->'profile'->>'months_active')::int AS months_active
      FROM credit_requests r JOIN companies c ON c.id=r.company_id WHERE ($1::text IS NULL OR r.status=$1) ORDER BY r.id DESC LIMIT 500`, [req.query.status || null])).rows;
    rows.forEach((r) => { r.status_text = STATUS_TXT[r.status]; r.purpose_text = PURPOSES[r.purpose]; });
    res.json({ rows, settings: await settings(), statuses: STATUS_TXT });
  });
  router.get('/credit/requests/:id', async (req, res) => {
    const r = (await db.query(`SELECT r.*, c.trade_name AS company, u.name AS requested_by_name, u.email AS requested_by_email FROM credit_requests r JOIN companies c ON c.id=r.company_id
      LEFT JOIN users u ON u.id=r.requested_by WHERE r.id=$1`, [req.params.id])).rows[0];
    if (!r) throw new HttpError(404, 'Pedido não encontrado');
    r.status_text = STATUS_TXT[r.status]; r.purpose_text = PURPOSES[r.purpose];
    r.current_profile = await profile(r.company_id);
    r.installments = (await db.query(`SELECT i.*, to_char(i.due_date,'YYYY-MM-DD') AS due_date FROM credit_installments i WHERE request_id=$1 ORDER BY number`, [r.id])).rows;
    r.suggested_first_due = await suggestedFirstDue(r.company_id);
    r.eligibility = await eligibility(r.company_id);
    r.documents = (await db.query('SELECT id, kind, file_name, mime, size, created_at FROM credit_documents WHERE request_id=$1 ORDER BY id', [r.id])).rows;
    r.credit_history = await creditHistory(r.company_id);
    r.doc_kinds = DOC_KINDS;
    res.json(r);
  });
  router.get('/credit/requests/:id/documents/:docId/file', async (req, res) => {
    const d = (await db.query('SELECT * FROM credit_documents WHERE id=$1 AND request_id=$2', [req.params.docId, req.params.id])).rows[0];
    if (!d) throw new HttpError(404, 'Documento não encontrado');
    await audit({ req, companyId: d.company_id, action: 'credit.document_viewed', entity: 'credit_documents', entityId: d.id });
    res.setHeader('Content-Type', d.mime); res.setHeader('Content-Disposition', `inline; filename="${d.file_name}"`); res.setHeader('Cache-Control', 'private, no-store');
    res.end(d.data);
  });
  router.post('/credit/requests/:id/status', async (req, res) => {
    const d = parse(z.object({
      status: z.enum(['analyzing', 'sent_partner', 'offer', 'contracted', 'rejected']), partner_name: z.string().trim().max(120).optional().nullable(),
      notes: z.string().trim().max(2000).optional().nullable(), message: z.string().trim().max(1000).optional().nullable(),
      offer: z.object({ amount: z.coerce.number().positive(), term_months: z.coerce.number().int().min(1).max(120), rate_month: z.coerce.number().min(0).max(30),
        installment: z.coerce.number().positive(), cet_year: z.coerce.number().min(0).max(1000).optional().nullable(), valid_until: z.string().optional().nullable(), conditions: z.string().max(1000).optional().nullable() }).optional().nullable(),
      contract: z.object({ first_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data do 1º vencimento inválida'), term_months: z.coerce.number().int().min(1).max(120).optional(),
        installment: z.coerce.number().positive().optional(), amount: z.coerce.number().positive().optional() }).optional().nullable(),
    }), req.body);
    if (d.status === 'offer' && !d.offer) throw new HttpError(400, 'Informe os dados da proposta recebida da instituição');
    const r = (await db.query('SELECT r.*, u.email FROM credit_requests r LEFT JOIN users u ON u.id=r.requested_by WHERE r.id=$1', [req.params.id])).rows[0];
    if (!r) throw new HttpError(404, 'Pedido não encontrado');
    if (['contracted', 'cancelled', 'declined', 'rejected'].includes(r.status)) throw new HttpError(400, 'Pedido já encerrado');
    if (d.status === 'contracted' && r.status !== 'accepted') throw new HttpError(400, 'Só é possível marcar como contratado depois que a loja aceitar a proposta');
    const hist = [...r.history, { at: new Date().toISOString(), status: d.status, by: 'ARCA', message: d.message || null }];
    const billing = require('../services/billing');
    const u = await db.tx(async (c) => {
      let contract = null;
      if (d.status === 'contracted') {
        const o = r.offer || {};
        const term = d.contract?.term_months || o.term_months || r.term_months;
        const inst = round2(d.contract?.installment || o.installment || 0);
        if (!inst) throw new HttpError(400, 'Informe o valor da parcela do contrato');
        const first = d.contract?.first_due || await suggestedFirstDue(r.company_id);
        if (first < billing.today()) throw new HttpError(400, 'O 1º vencimento não pode estar no passado');
        contract = { amount: round2(d.contract?.amount || o.amount || r.amount), term_months: term, installment: inst, first_due: first, total: round2(inst * term), contracted_at: new Date().toISOString() };
        for (let i = 1; i <= term; i++) {
          await c.query('INSERT INTO credit_installments (request_id, company_id, number, total, amount, due_date) VALUES ($1,$2,$3,$4,$5,$6)',
            [r.id, r.company_id, i, term, inst, billing.addMonths(first, i - 1)]);
        }
      }
      const row = (await c.query(`UPDATE credit_requests SET status=$2, partner_name=COALESCE($3, partner_name), admin_notes=COALESCE($4, admin_notes), offer=COALESCE($5, offer), history=$6,
          contract=COALESCE($7, contract), updated_at=now() WHERE id=$1 RETURNING *`,
      [r.id, d.status, d.partner_name || null, d.notes || null, d.offer ? JSON.stringify(d.offer) : null, JSON.stringify(hist), contract ? JSON.stringify(contract) : null])).rows[0];
      if (contract) await billing.attachLoanInstallments(c, { companyId: r.company_id });
      return row;
    });
    await db.query("INSERT INTO notifications (company_id, user_id, kind, title, body) VALUES ($1,$2,'credit',$3,$4)",
      [r.company_id, r.requested_by, `Crédito nº ${r.id}: ${STATUS_TXT[d.status]}`, d.message || '']);
    if (r.email) await sendMail({ to: r.email, subject: `Seu pedido de crédito nº ${r.id}: ${STATUS_TXT[d.status]}`, text: `${STATUS_TXT[d.status]}.${d.message ? '\n\n' + d.message : ''}\n\nAcompanhe em Crédito para o negócio, no painel da sua loja.` });
    await audit({ req, action: 'credit.status', entity: 'credit_requests', entityId: r.id, data: { status: d.status } });
    res.json(u);
  });
}

module.exports = { creditHistory, storeDocRoutes, DOC_KINDS, storeRoutes, masterRoutes, profile, settings, eligibility, STATUS_TXT, PURPOSES };
