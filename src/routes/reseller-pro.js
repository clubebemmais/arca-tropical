// Area do revendedor PRO: funil, extrato e previsao, alertas de carteira, niveis, demonstracao para o cliente,
// pagina propria, treinamento e contrato de parceria com aceite digital.
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const levels = require('../services/resellerLevels');
const health = require('../services/customerHealth');
const { localDay } = require('../lib/day');

const CONTRACT_VERSION = '2026-12';
const appUrl = () => (process.env.APP_URL || 'https://arcasistemas.online').replace(/\/$/, '');
const money = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');

async function contractText(r) {
  const rule = (await db.query('SELECT * FROM commission_rules WHERE active ORDER BY id DESC LIMIT 1')).rows[0];
  const lv = await levels.settings();
  const isAcc = r.kind === 'accountant';
  return [
    `TERMO DE PARCERIA COMERCIAL – ${isAcc ? 'CONTADOR PARCEIRO' : 'REVENDEDOR'} ARCA TROPICAL SISTEMAS PRO (versão ${CONTRACT_VERSION})`,
    '',
    `PARCEIRO: ${r.full_name}${r.firm_name ? ` (${r.firm_name})` : ''}, documento ${r.document}, e-mail ${r.email}. Código de parceiro: ${r.code}.`,
    '',
    '1. OBJETO. O PARCEIRO divulga e indica o sistema ARCA TROPICAL SISTEMAS PRO a lojistas, usando o seu link e código de parceiro, e recebe comissão sobre os pagamentos confirmados dos clientes indicados, nas condições abaixo.',
    `2. COMISSÃO. ${Number(rule.first_sale_pct)}% sobre a primeira fatura paga de cada cliente indicado e ${Number(rule.recurring_pct)}% sobre as faturas seguintes do plano, enquanto o cliente estiver ativo e pagando${Number(rule.fixed_amount) ? `, mais ${money(rule.fixed_amount)} fixos por pagamento` : ''}. A comissão incide apenas sobre o valor do plano (não sobre parcelas de crédito, juros de parcelamento ou serviços de terceiros).`,
    lv.enabled ? `3. NÍVEIS. A comissão recorrente recebe bônus conforme o número de clientes ativos: ${lv.levels.map((l) => `${l.name} (a partir de ${l.min} clientes: +${l.bonus} ponto(s) percentual(is))`).join('; ')}. O nível é calculado no momento de cada pagamento.` : '3. NÍVEIS. Quando houver programa de níveis ativo, as regras ficam publicadas no painel do parceiro e passam a valer para os pagamentos seguintes.',
    `4. LIBERAÇÃO E SAQUE. A comissão fica disponível ${rule.release_days} dias após a confirmação do pagamento. O saque mínimo é de ${money(rule.min_withdrawal)}, pago na chave Pix ou conta cadastrada pelo PARCEIRO, após aprovação.`,
    '5. ESTORNOS. Pagamentos estornados, contestados ou fraudulentos cancelam a comissão correspondente; se a comissão já tiver sido paga, o valor é descontado de comissões futuras.',
    '6. CONDUTA. O PARCEIRO não pode prometer funcionalidades inexistentes, preços diferentes dos publicados, nem usar a marca de forma enganosa. Os dados dos clientes são tratados conforme a LGPD e só podem ser usados para o atendimento do próprio cliente.',
    '7. INDEPENDÊNCIA. Esta parceria não cria vínculo de emprego, sociedade ou representação exclusiva entre as partes. Cada parte responde pelos próprios tributos.',
    '8. ALTERAÇÕES E ENCERRAMENTO. As regras de comissão podem ser alteradas com aviso no painel e valem para pagamentos futuros. Qualquer parte pode encerrar a parceria a qualquer momento; comissões já liberadas continuam devidas.',
    '9. ACEITE. O aceite digital neste painel, com data, hora e IP registrados, tem a mesma validade de uma assinatura.',
  ].join('\n');
}

const RTRAINING_IDS = ['r-sistema', 'r-abordagem', 'r-demo', 'r-cadastro', 'r-objecoes', 'r-pos-venda', 'r-comissao'];

module.exports = function resellerPro(router, { rid }) {
  // ================= R1 FUNIL =================
  router.get('/funnel', async (req, res) => {
    const days = Math.min(365, Math.max(7, Number(req.query.days) || 90));
    const one = async (sql) => (await db.query(sql, [rid(req), days])).rows[0];
    const visits = await one("SELECT count(*)::int AS n FROM referral_visits WHERE reseller_id=$1 AND created_at > now() - make_interval(days => $2)");
    const demos = await one("SELECT count(*)::int AS n, count(*) FILTER (WHERE opened_at IS NOT NULL)::int AS opened FROM demo_invites WHERE reseller_id=$1 AND created_at > now() - make_interval(days => $2)");
    const c = await one(`SELECT count(*)::int AS signups,
        count(*) FILTER (WHERE s.status='trial')::int AS trial,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM subscription_payments sp WHERE sp.company_id=co.id AND sp.status='confirmed'))::int AS paying,
        count(*) FILTER (WHERE co.status='cancelled' OR s.status IN ('cancelled','ended') OR (s.id IS NULL AND co.status <> 'active'))::int AS cancelled
      FROM reseller_clients rc JOIN companies co ON co.id=rc.company_id
      LEFT JOIN LATERAL (SELECT * FROM subscriptions x WHERE x.company_id=co.id ORDER BY (x.status NOT IN ('cancelled','ended')) DESC, x.id DESC LIMIT 1) s ON true
      WHERE rc.reseller_id=$1 AND NOT co.is_demo AND rc.created_at > now() - make_interval(days => $2)`);
    const steps = [['Visitas no seu link e página', visits.n], ['Demonstrações abertas', demos.opened], ['Cadastros', c.signups], ['Pagantes', c.paying]];
    const pct = (a, b) => (b ? Math.round(a / b * 1000) / 10 : null);
    res.json({ days, steps: steps.map(([label, n]) => ({ label, n })), trial: c.trial, cancelled: c.cancelled, demos_sent: demos.n,
      conversion: { visit_to_signup: pct(c.signups, visits.n), signup_to_paying: pct(c.paying, c.signups) } });
  });

  // ================= R5 ALERTAS DE CARTEIRA =================
  router.get('/alerts', async (req, res) => {
    const ids = (await db.query('SELECT company_id FROM reseller_clients WHERE reseller_id=$1', [rid(req)])).rows.map((r) => Number(r.company_id));
    if (!ids.length) return res.json([]);
    const list = (await health.list(ids)).filter((r) => r.level !== 'saudavel' || r.overdue_inv);
    // O revendedor ve so o necessario para agir (sem detalhes de suporte)
    res.json(list.map((r) => ({ id: r.id, trade_name: r.trade_name, owner_name: r.owner_name, phone: r.phone, plan: r.plan, score: r.score, level: r.level,
      reasons: r.reasons.filter((x) => x.area !== 'suporte').map((x) => x.text), overdue_amount: r.overdue_amount, days_no_sale: r.days_no_sale })));
  });

  // ================= R6 EXTRATO E PREVISAO =================
  router.get('/statement', async (req, res) => {
    const id = rid(req), t = localDay(), month = t.slice(0, 7);
    const byClient = (await db.query(`SELECT co.id, co.trade_name, count(c.id)::int AS n,
        COALESCE(sum(c.amount) FILTER (WHERE c.status <> 'reversed'),0) AS total, COALESCE(sum(c.amount) FILTER (WHERE c.status='paid'),0) AS paid,
        COALESCE(sum(c.amount) FILTER (WHERE c.status='available' AND c.withdrawal_id IS NULL),0) AS available, COALESCE(sum(c.amount) FILTER (WHERE c.status='pending'),0) AS pending,
        max(c.created_at) AS last_at
      FROM commissions c JOIN companies co ON co.id=c.company_id WHERE c.reseller_id=$1 GROUP BY co.id ORDER BY total DESC`, [id])).rows;
    const rule = (await db.query('SELECT * FROM commission_rules WHERE active ORDER BY id DESC LIMIT 1')).rows[0];
    const lv = await levels.levelOf(id);
    const open = (await db.query(`SELECT sp.id, sp.amount, sp.commission_base, sp.is_first, to_char(sp.due_date,'YYYY-MM-DD') AS due_date, co.trade_name
      FROM subscription_payments sp JOIN subscriptions s ON s.id=sp.subscription_id JOIN companies co ON co.id=sp.company_id
      WHERE s.reseller_id=$1 AND sp.status='pending' AND to_char(sp.due_date,'YYYY-MM') <= $2 ORDER BY sp.due_date`, [id, month])).rows;
    const forecastItems = open.map((p) => { const base = Number(p.commission_base ?? p.amount); const pct = p.is_first ? Number(rule.first_sale_pct) : Number(rule.recurring_pct) + lv.bonus; return { id: p.id, trade_name: p.trade_name, due_date: p.due_date, base: round2(base), pct, amount: round2(base * pct / 100 + Number(rule.fixed_amount || 0)) }; });
    const releasing = (await db.query(`SELECT COALESCE(sum(amount),0) AS v, count(*)::int AS n FROM commissions WHERE reseller_id=$1 AND status='pending' AND to_char(release_at,'YYYY-MM') = $2`, [id, month])).rows[0];
    const months = (await db.query(`SELECT to_char(created_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS m, sum(amount) AS v FROM commissions WHERE reseller_id=$1 AND status <> 'reversed' AND created_at > now() - interval '12 months' GROUP BY 1 ORDER BY 1`, [id])).rows.map((r) => ({ month: r.m, total: round2(r.v) }));
    res.json({ by_client: byClient.map((r) => ({ ...r, total: round2(r.total), paid: round2(r.paid), available: round2(r.available), pending: round2(r.pending) })),
      forecast: { month, items: forecastItems, total: round2(forecastItems.reduce((s, x) => s + x.amount, 0)), releasing: round2(releasing.v), releasing_count: releasing.n },
      months, level: lv, rule: { first_sale_pct: Number(rule.first_sale_pct), recurring_pct: Number(rule.recurring_pct), release_days: rule.release_days, min_withdrawal: Number(rule.min_withdrawal) } });
  });

  // ================= R4 NIVEIS =================
  router.get('/level', async (req, res) => res.json(await levels.levelOf(rid(req))));

  // ================= R7 DEMONSTRACAO PARA O CLIENTE =================
  router.get('/demos', async (req, res) => {
    res.json((await db.query(`SELECT d.id, d.code, d.prospect_name, d.prospect_phone, d.expires_at, d.opened_at, d.open_count, d.created_at, (d.expires_at > now()) AS valid
      FROM demo_invites d WHERE d.reseller_id=$1 ORDER BY d.id DESC LIMIT 100`, [rid(req)])).rows.map((d) => ({ ...d, url: `${appUrl()}/demo/${d.code}` })));
  });
  router.post('/demos', async (req, res) => {
    const d = parse(z.object({ prospect_name: z.string().trim().min(2, 'Informe o nome do cliente').max(80), prospect_phone: z.string().trim().max(30).optional().nullable(), hours: z.coerce.number().int().min(1).max(72).default(48) }), req.body);
    const today = (await db.query("SELECT count(*)::int AS n FROM demo_invites WHERE reseller_id=$1 AND created_at > now() - interval '1 day'", [rid(req)])).rows[0].n;
    if (today >= 20) throw new HttpError(429, 'Limite de 20 demonstrações por dia');
    const out = await require('../services/demo').createDemo({ ip: req.ip, hours: d.hours });
    await db.query("UPDATE companies SET demo_ref=$2, notes='Demonstração criada pelo revendedor' WHERE id=$1", [out.company_id, req.reseller.code]);
    const code = crypto.randomBytes(9).toString('base64url');
    const row = (await db.query(`INSERT INTO demo_invites (reseller_id, code, prospect_name, prospect_phone, company_id, token_enc, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, code, expires_at`,
      [rid(req), code, d.prospect_name, d.prospect_phone || null, out.company_id, sec.encrypt(out.token), out.expires_at])).rows[0];
    await audit({ req, action: 'reseller.demo_created', entity: 'demo_invites', entityId: row.id });
    res.status(201).json({ ...row, url: `${appUrl()}/demo/${code}` });
  });

  // ================= R3 PAGINA PROPRIA =================
  router.put('/page', async (req, res) => {
    const d = parse(z.object({ bio: z.string().trim().max(400).optional().nullable(), city: z.string().trim().max(80).optional().nullable() }), req.body);
    await db.query('UPDATE resellers SET bio=$2, city=$3 WHERE id=$1', [rid(req), d.bio || null, d.city || null]);
    res.json({ ok: true, url: `${appUrl()}/r/${req.reseller.code.toLowerCase()}` });
  });

  // ================= R8 TREINAMENTO E CONTRATO =================
  router.get('/training/progress', async (req, res) => {
    res.json((await db.query('SELECT lesson, done_at FROM training_progress WHERE user_id=$1 AND lesson = ANY($2) ORDER BY done_at', [req.user.id, RTRAINING_IDS])).rows);
  });
  router.post('/training/progress', async (req, res) => {
    const d = parse(z.object({ lesson: z.enum(RTRAINING_IDS), done: z.boolean() }), req.body);
    if (d.done) await db.query('INSERT INTO training_progress (user_id, lesson) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, d.lesson]);
    else await db.query('DELETE FROM training_progress WHERE user_id=$1 AND lesson=$2', [req.user.id, d.lesson]);
    res.json({ ok: true });
  });
  router.get('/contract', async (req, res) => {
    const r = req.reseller;
    res.json({ version: CONTRACT_VERSION, text: await contractText(r), accepted_at: r.contract_version === CONTRACT_VERSION ? r.contract_accepted_at : null, accepted_version: r.contract_version, accepted_ip: r.contract_ip });
  });
  router.post('/contract/accept', async (req, res) => {
    parse(z.object({ agree: z.literal(true, { message: 'Marque que leu e concorda' }), version: z.literal(CONTRACT_VERSION, { message: 'O contrato foi atualizado. Recarregue a página.' }) }), req.body);
    const text = await contractText(req.reseller);
    const hash = crypto.createHash('sha256').update(text).digest('hex');
    await db.query('UPDATE resellers SET contract_accepted_at=now(), contract_version=$2, contract_ip=$3 WHERE id=$1', [rid(req), CONTRACT_VERSION, req.ip]);
    await audit({ req, action: 'reseller.contract_accepted', entity: 'resellers', entityId: rid(req), data: { version: CONTRACT_VERSION, sha256: hash } });
    res.json({ ok: true, accepted_at: new Date().toISOString(), sha256: hash });
  });
};
module.exports.CONTRACT_VERSION = CONTRACT_VERSION;
module.exports.contractText = contractText;
