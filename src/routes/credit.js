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
      (SELECT COALESCE(sum(total),0) FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= m AND created_at < m + interval '1 month') AS revenue,
      (SELECT COALESCE(sum(total - cost_total - fee_total),0) FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= m AND created_at < m + interval '1 month') AS gross_profit,
      (SELECT count(*) FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= m AND created_at < m + interval '1 month') AS sales,
      (SELECT COALESCE(sum(amount),0) FROM financial_transactions WHERE company_id=$1 AND kind='expense' AND occurred_on >= m::date AND occurred_on < (m + interval '1 month')::date) AS expenses
    FROM m ORDER BY m`);
  const [x] = await q(`SELECT
      (SELECT min(created_at) FROM sales WHERE company_id=$1 AND status='completed') AS first_sale,
      (SELECT COALESCE(sum(p.amount),0) FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.company_id=$1 AND s.status='completed' AND p.method IN ('debit','credit') AND s.created_at >= now() - interval '90 days') AS card_90,
      (SELECT COALESCE(sum(total),0) FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= now() - interval '90 days') AS revenue_90,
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

const publicReq = (r) => ({ ...r, status_text: STATUS_TXT[r.status], purpose_text: PURPOSES[r.purpose], snapshot: undefined, admin_notes: undefined, consent_ip: undefined });

function storeRoutes(router, { cid }) {
  const canSee = (req) => req.user.role === 'owner' || ['manager', 'finance'].includes(req.user.role) || hasPermission(req.user, 'finance.view');
  router.get('/credit', async (req, res) => {
    if (!canSee(req)) throw new HttpError(403, 'Acesso restrito ao proprietário, gerente ou financeiro');
    const s = await settings();
    const requests = (await db.query('SELECT * FROM credit_requests WHERE company_id=$1 ORDER BY id DESC', [cid(req)])).rows.map(publicReq);
    res.json({ settings: { enabled: s.enabled, partner_name: s.partner_name, partner_info: s.partner_info, min_amount: s.min_amount, max_amount: s.max_amount, terms: s.terms },
      profile: await profile(cid(req)), requests, purposes: PURPOSES, can_request: req.user.role === 'owner' });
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
    }), req.body);
    const open = (await db.query('SELECT id FROM credit_requests WHERE company_id=$1 AND status = ANY($2)', [cid(req), OPEN])).rows[0];
    if (open) throw new HttpError(409, `Você já tem um pedido em andamento (nº ${open.id}). Acompanhe por aqui.`);
    const co = (await db.query('SELECT trade_name, legal_name, cnpj, owner_cpf, city, state, created_at FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const snapshot = { company: co, profile: await profile(cid(req)), generated_at: new Date().toISOString() };
    const r = (await db.query(`INSERT INTO credit_requests (company_id, requested_by, amount, term_months, purpose, notes, contact_name, contact_phone, contact_email, snapshot, consent_at, consent_ip, history)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now(), $11, $12) RETURNING *`,
    [cid(req), req.user.id, round2(d.amount), d.term_months, d.purpose, d.notes || null, d.contact_name, d.contact_phone, d.contact_email || null, JSON.stringify(snapshot), req.ip,
      JSON.stringify([{ at: new Date().toISOString(), status: 'received', by: 'loja' }])])).rows[0];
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

function masterRoutes(router) {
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
    res.json(r);
  });
  router.post('/credit/requests/:id/status', async (req, res) => {
    const d = parse(z.object({
      status: z.enum(['analyzing', 'sent_partner', 'offer', 'contracted', 'rejected']), partner_name: z.string().trim().max(120).optional().nullable(),
      notes: z.string().trim().max(2000).optional().nullable(), message: z.string().trim().max(1000).optional().nullable(),
      offer: z.object({ amount: z.coerce.number().positive(), term_months: z.coerce.number().int().min(1).max(120), rate_month: z.coerce.number().min(0).max(30),
        installment: z.coerce.number().positive(), cet_year: z.coerce.number().min(0).max(1000).optional().nullable(), valid_until: z.string().optional().nullable(), conditions: z.string().max(1000).optional().nullable() }).optional().nullable(),
    }), req.body);
    if (d.status === 'offer' && !d.offer) throw new HttpError(400, 'Informe os dados da proposta recebida da instituição');
    const r = (await db.query('SELECT r.*, u.email FROM credit_requests r LEFT JOIN users u ON u.id=r.requested_by WHERE r.id=$1', [req.params.id])).rows[0];
    if (!r) throw new HttpError(404, 'Pedido não encontrado');
    if (['contracted', 'cancelled', 'declined', 'rejected'].includes(r.status)) throw new HttpError(400, 'Pedido já encerrado');
    if (d.status === 'contracted' && r.status !== 'accepted') throw new HttpError(400, 'Só é possível marcar como contratado depois que a loja aceitar a proposta');
    const hist = [...r.history, { at: new Date().toISOString(), status: d.status, by: 'ARCA', message: d.message || null }];
    const u = (await db.query(`UPDATE credit_requests SET status=$2, partner_name=COALESCE($3, partner_name), admin_notes=COALESCE($4, admin_notes), offer=COALESCE($5, offer), history=$6, updated_at=now()
      WHERE id=$1 RETURNING *`, [r.id, d.status, d.partner_name || null, d.notes || null, d.offer ? JSON.stringify(d.offer) : null, JSON.stringify(hist)])).rows[0];
    await db.query("INSERT INTO notifications (company_id, user_id, kind, title, body) VALUES ($1,$2,'credit',$3,$4)",
      [r.company_id, r.requested_by, `Crédito nº ${r.id}: ${STATUS_TXT[d.status]}`, d.message || '']);
    if (r.email) await sendMail({ to: r.email, subject: `Seu pedido de crédito nº ${r.id}: ${STATUS_TXT[d.status]}`, text: `${STATUS_TXT[d.status]}.${d.message ? '\n\n' + d.message : ''}\n\nAcompanhe em Crédito para o negócio, no painel da sua loja.` });
    await audit({ req, action: 'credit.status', entity: 'credit_requests', entityId: r.id, data: { status: d.status } });
    res.json(u);
  });
}

module.exports = { storeRoutes, masterRoutes, profile, settings, STATUS_TXT, PURPOSES };
