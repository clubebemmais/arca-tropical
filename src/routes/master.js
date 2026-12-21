// Painel Master - administrador geral da plataforma
const express = require('express');
const fs = require('fs');
const { z } = require('zod');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');
const { requireAuth, requireRole } = require('../middleware/auth');
const billing = require('../services/billing');
const backup = require('../services/backup');

const router = express.Router();
router.use(requireAuth(), requireRole('admin'));
// Perfis da equipe (Suporte, Financeiro, Comercial): cada um acessa so as suas areas
router.use((req, _res, next) => {
  if (!require('../lib/adminAccess').allowed(req.user.admin_profile || 'full', req.method, req.path)) throw new HttpError(403, 'Seu perfil não tem acesso a esta área', { code: 'PROFILE_DENIED' });
  next();
});

const opt = z.string().trim().max(500).optional().nullable();
const companySchema = z.object({
  legal_name: z.string().trim().min(2), trade_name: z.string().trim().min(2),
  cnpj: opt, state_registration: opt, city_registration: opt, tax_regime: opt, cnae: opt,
  phone: opt, whatsapp: opt, email: z.string().email().optional().nullable().or(z.literal('')), zip: opt, street: opt, number: opt,
  complement: opt, district: opt, city: opt, state: z.string().length(2).optional().nullable().or(z.literal('')),
  owner_cpf: opt, owner_phone: opt, owner_whatsapp: opt, owner_birthdate: opt, notes: opt,
});
const createCompanySchema = z.object({
  company: companySchema,
  owner: z.object({ name: z.string().min(2), email: z.string().email(), username: opt, password: z.string().optional(), send_invite: z.boolean().optional() }),
  subscription: z.object({
    plan_id: z.coerce.number().int(), billing_cycle: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']).optional(),
    payment_method: opt, coupon: opt, start_trial: z.boolean().optional(), notes: opt,
    price: z.coerce.number().nonnegative().optional(), discount: z.coerce.number().nonnegative().optional(), contracted_at: opt,
  }),
  reseller_id: z.coerce.number().int().optional().nullable(),
});

// ================= DASHBOARD =================
router.get('/dashboard', async (req, res) => {
  const from = req.query.from || billing.addDays(billing.today(), -365);
  const to = req.query.to || billing.today();
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const counts = await one(`SELECT
      (SELECT count(*) FROM companies WHERE NOT is_demo) AS companies,
      (SELECT count(*) FROM branches WHERE company_id NOT IN (SELECT id FROM companies WHERE is_demo)) AS branches,
      (SELECT count(*) FROM companies WHERE status='active' AND NOT is_demo) AS active,
      (SELECT count(*) FROM companies WHERE status='pending') AS pending,
      (SELECT count(*) FROM companies WHERE status='overdue') AS overdue,
      (SELECT count(*) FROM companies WHERE status IN ('blocked','suspended')) AS blocked,
      (SELECT count(*) FROM companies WHERE status='cancelled') AS cancelled,
      (SELECT count(*) FROM resellers) AS resellers,
      (SELECT count(*) FROM resellers WHERE status='active') AS resellers_active,
      (SELECT count(*) FROM resellers WHERE status='suspended') AS resellers_suspended,
      (SELECT count(*) FROM users WHERE status <> 'deleted' AND (company_id IS NULL OR company_id NOT IN (SELECT id FROM companies WHERE is_demo))) AS users,
      (SELECT count(*) FROM subscriptions WHERE status IN ('trial','active','expiring')) AS subs_current,
      (SELECT count(*) FROM subscriptions WHERE status='expiring') AS subs_expiring,
      (SELECT count(*) FROM subscriptions WHERE status IN ('overdue','suspended')) AS subs_expired`);
  const revenue = await one(`SELECT
      COALESCE(sum(amount) FILTER (WHERE paid_at::date = CURRENT_DATE),0) AS day,
      COALESCE(sum(amount) FILTER (WHERE paid_at >= date_trunc('week', now())),0) AS week,
      COALESCE(sum(amount) FILTER (WHERE paid_at >= date_trunc('month', now())),0) AS month,
      COALESCE(sum(amount) FILTER (WHERE paid_at >= date_trunc('year', now())),0) AS year
      FROM subscription_payments WHERE status='confirmed'`);
  const mrrRow = await one(`SELECT COALESCE(sum((price - discount) / CASE billing_cycle WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'semiannual' THEN 6 ELSE 12 END),0) AS mrr
      FROM subscriptions WHERE status IN ('active','expiring','overdue')`);
  const comm = await one(`SELECT COALESCE(sum(amount) FILTER (WHERE status IN ('pending','available')),0) AS pending,
      COALESCE(sum(amount) FILTER (WHERE status='paid'),0) AS paid FROM commissions`);
  const delinquency = await one(`SELECT COALESCE(sum(amount),0) AS total FROM subscription_payments WHERE status='pending' AND due_date < CURRENT_DATE`);
  const churn = await one(`SELECT
      (SELECT count(*) FROM audit_logs WHERE action='company.cancelled' AND created_at >= now() - interval '30 days') AS cancelled_30,
      (SELECT count(*) FROM companies WHERE created_at < now() - interval '30 days' AND status <> 'cancelled' AND NOT is_demo) AS base`);
  const growth = await one(`SELECT
      (SELECT count(*) FROM companies WHERE created_at >= date_trunc('month', now()) AND NOT is_demo) AS this_month,
      (SELECT count(*) FROM companies WHERE NOT is_demo AND created_at >= date_trunc('month', now()) - interval '1 month' AND created_at < date_trunc('month', now())) AS last_month`);

  const series = async (sql) => (await db.query(sql, [from, to])).rows;
  const charts = {
    revenue_by_month: await series(`SELECT to_char(date_trunc('month', paid_at),'YYYY-MM') AS month, sum(amount) AS total
        FROM subscription_payments WHERE status='confirmed' AND paid_at::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`),
    new_companies: await series(`SELECT to_char(date_trunc('month', created_at),'YYYY-MM') AS month, count(*) AS total
        FROM companies WHERE NOT is_demo AND created_at::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`),
    cancellations: await series(`SELECT to_char(date_trunc('month', created_at),'YYYY-MM') AS month, count(*) AS total
        FROM audit_logs WHERE action='company.cancelled' AND created_at::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`),
    subscribers: await series(`SELECT to_char(m,'YYYY-MM') AS month,
        (SELECT count(*) FROM subscriptions s WHERE s.activated_at <= (m + interval '1 month - 1 day')::date) AS total
        FROM generate_series(date_trunc('month',$1::date), date_trunc('month',$2::date), interval '1 month') m ORDER BY 1`),
    sales_by_plan: (await db.query(`SELECT p.name AS plan, count(s.id) AS total FROM plans p
        LEFT JOIN subscriptions s ON s.plan_id = p.id AND s.status NOT IN ('cancelled','ended') GROUP BY p.name ORDER BY p.name`)).rows,
    resellers: (await db.query(`SELECT r.full_name AS name, count(DISTINCT rc.company_id) AS clients, COALESCE(sum(cm.amount),0) AS commissions
        FROM resellers r LEFT JOIN reseller_clients rc ON rc.reseller_id = r.id LEFT JOIN commissions cm ON cm.reseller_id = r.id
        GROUP BY r.id ORDER BY commissions DESC LIMIT 10`)).rows,
    commissions_by_month: await series(`SELECT to_char(date_trunc('month', created_at),'YYYY-MM') AS month, sum(amount) AS total
        FROM commissions WHERE created_at::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`),
  };
  const attention = await one(`SELECT
      (SELECT count(*) FROM subscription_payments WHERE status='pending' AND due_date < CURRENT_DATE) AS payments_overdue,
      (SELECT count(*) FROM subscription_payments WHERE status='pending') AS payments_pending,
      (SELECT count(*) FROM withdrawals WHERE status IN ('requested','approved')) AS withdrawals_open,
      (SELECT COALESCE(sum(amount),0) FROM withdrawals WHERE status IN ('requested','approved')) AS withdrawals_amount,
      (SELECT count(*) FROM notifications WHERE company_id IS NULL AND read_at IS NULL) AS support_unread,
      (SELECT status FROM backups WHERE kind <> 'company' ORDER BY id DESC LIMIT 1) AS backup_status,
      (SELECT finished_at FROM backups WHERE kind <> 'company' AND status='verified' ORDER BY id DESC LIMIT 1) AS backup_at,
      (SELECT count(*) FROM companies WHERE status='pending') AS companies_pending`);
  const recent = (await db.query(`SELECT a.action, a.created_at, u.name AS user_name, c.trade_name AS company FROM audit_logs a
      LEFT JOIN users u ON u.id=a.user_id LEFT JOIN companies c ON c.id=a.company_id WHERE NOT COALESCE(c.is_demo, false) AND a.action <> 'demo.created' ORDER BY a.id DESC LIMIT 10`)).rows;
  const mrr = round2(mrrRow.mrr);
  res.json({
    counts, revenue, mrr, arr: round2(mrr * 12), commissions: comm, delinquency: delinquency.total,
    churn_rate: churn.base ? round2((churn.cancelled_30 / churn.base) * 100) : 0,
    growth: { ...growth, pct: growth.last_month ? round2(((growth.this_month - growth.last_month) / growth.last_month) * 100) : null },
    charts, attention, recent, period: { from, to },
  });
});

// ================= EMPRESAS / CLIENTES =================
router.get('/companies', async (req, res) => {
  const { status, q, reseller_id, business_type } = req.query;
  const { rows } = await db.query(
    `SELECT c.id, c.trade_name, c.legal_name, c.cnpj, c.city, c.state, c.status, c.created_at, c.owner_name, c.owner_email,
            p.name AS plan, s.status AS subscription_status, s.current_period_end, r.full_name AS reseller, c.business_type
       FROM companies c
       LEFT JOIN subscriptions s ON s.company_id = c.id AND s.status NOT IN ('cancelled','ended')
       LEFT JOIN plans p ON p.id = s.plan_id
       LEFT JOIN resellers r ON r.id = c.reseller_id
      WHERE ($1::text IS NULL OR c.status = $1) AND NOT c.is_demo
        AND ($2::text IS NULL OR c.trade_name ILIKE '%'||$2||'%' OR c.legal_name ILIKE '%'||$2||'%' OR c.cnpj ILIKE '%'||$2||'%')
        AND ($3::bigint IS NULL OR c.reseller_id = $3)
        AND ($4::text IS NULL OR COALESCE(c.business_type,'none') = $4)
      ORDER BY c.created_at DESC LIMIT 500`,
    [status || null, q || null, reseller_id || null, business_type || null]);
  res.json(rows);
});

router.get('/companies/:id', async (req, res) => {
  const c = (await db.query('SELECT * FROM companies WHERE id = $1', [req.params.id])).rows[0];
  if (!c) throw new HttpError(404, 'Empresa não encontrada');
  const subs = (await db.query('SELECT s.*, p.name AS plan FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE company_id=$1 ORDER BY s.id DESC', [c.id])).rows;
  const payments = (await db.query('SELECT * FROM subscription_payments WHERE company_id=$1 ORDER BY id DESC', [c.id])).rows;
  const users = (await db.query('SELECT id, name, email, role, status, last_login_at FROM users WHERE company_id=$1 ORDER BY id', [c.id])).rows;
  const history = (await db.query('SELECT a.*, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE a.company_id=$1 ORDER BY a.id DESC LIMIT 100', [c.id])).rows;
  res.json({ company: c, subscriptions: subs, payments, users, history });
});

router.post('/companies', async (req, res) => {
  const data = parse(createCompanySchema, req.body);
  const r = await billing.createCompany({ req, data, actorUserId: req.user.id });
  res.status(201).json(r);
});

router.put('/companies/:id', async (req, res) => {
  const d = parse(companySchema.partial().extend({ reseller_id: z.coerce.number().int().nullable().optional() }), req.body);
  delete d.kind;
  const keys = Object.keys(d);
  if (!keys.length) throw new HttpError(400, 'Nada para atualizar');
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const { rows } = await db.query(`UPDATE companies SET ${sets}, updated_at = now() WHERE id = $1 RETURNING *`,
    [req.params.id, ...keys.map((k) => (d[k] === '' ? null : d[k]))]);
  if (!rows[0]) throw new HttpError(404, 'Empresa não encontrada');
  if ('reseller_id' in d) {
    await db.query('DELETE FROM reseller_clients WHERE company_id = $1', [req.params.id]);
    if (d.reseller_id) await db.query('INSERT INTO reseller_clients (reseller_id, company_id) VALUES ($1,$2)', [d.reseller_id, req.params.id]);
    if (d.reseller_id) await require('./reseller-ops').notify(null, d.reseller_id, '🎉 Novo cliente vinculado à sua carteira', 'A equipe ARCA vinculou um cliente a você. Veja em Clientes.');
    await db.query("UPDATE subscriptions SET reseller_id = $2 WHERE company_id = $1 AND status NOT IN ('cancelled','ended')", [req.params.id, d.reseller_id || null]);
  }
  await audit({ req, companyId: rows[0].id, action: 'company.updated', entity: 'companies', entityId: rows[0].id, data: d });
  res.json(rows[0]);
});

// Tipo de comercio do cliente (muda menu e painel da loja; nenhum dado e apagado).
router.put('/companies/:id/business-type', async (req, res) => {
  const { KEYS, TYPES, applyBusinessType } = require('../lib/businessTypes');
  const d = parse(z.object({ type: z.enum(KEYS).nullable(), show_all: z.boolean().optional() }), req.body);
  const co = (await db.query('SELECT id, business_type FROM companies WHERE id=$1', [req.params.id])).rows[0];
  if (!co) throw new HttpError(404, 'Empresa não encontrada');
  await applyBusinessType(co.id, d.type, d.show_all);
  await audit({ req, companyId: co.id, action: 'company.business_type', entity: 'companies', entityId: co.id, data: { from: co.business_type, to: d.type, show_all: d.show_all } });
  if (d.type && d.type !== co.business_type) await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'message',$2,$3)",
    [co.id, `Painel ajustado para ${TYPES[d.type].label}`, 'A equipe ARCA ajustou o tipo de comércio da sua loja. O menu e o painel inicial mostram primeiro as funções do seu ramo. Você pode trocar no Dashboard.']);
  res.json({ ok: true, business_type: d.type });
});

// Clientes por ramo: quantos, quanto pagam, quanto cancelam e quanto usam (para decidir onde anunciar)
router.get('/business-report', async (_req, res) => {
  const { TYPES } = require('../lib/businessTypes');
  const M = `(s.price - s.discount) / CASE s.billing_cycle WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'semiannual' THEN 6 ELSE 12 END`;
  const rows = (await db.query(`SELECT COALESCE(c.business_type,'none') AS type,
      count(*) FILTER (WHERE c.status NOT IN ('cancelled'))::int AS companies,
      count(*) FILTER (WHERE s.status IN ('active','expiring','overdue'))::int AS paying,
      count(*) FILTER (WHERE s.status = 'trial')::int AS trial,
      count(*) FILTER (WHERE s.status = 'overdue')::int AS overdue,
      round(COALESCE(sum(${M}) FILTER (WHERE s.status IN ('active','expiring','overdue')),0), 2) AS mrr,
      count(*) FILTER (WHERE c.created_at > now() - interval '30 days')::int AS new_30d,
      count(*) FILTER (WHERE c.status='cancelled' AND c.updated_at > now() - interval '90 days')::int AS cancelled_90d,
      round(COALESCE(avg(v.n) FILTER (WHERE c.status NOT IN ('cancelled')),0), 1) AS sales_30d_avg
    FROM companies c LEFT JOIN subscriptions s ON s.company_id=c.id AND s.status NOT IN ('cancelled','ended')
      LEFT JOIN LATERAL (SELECT count(*) AS n FROM sales v WHERE v.company_id=c.id AND v.created_at > now() - interval '30 days' AND v.status='completed') v ON true
    WHERE NOT c.is_demo GROUP BY 1 ORDER BY mrr DESC, companies DESC`)).rows;
  const demos = (await db.query("SELECT COALESCE(business_type,'none') AS type, count(*)::int AS n FROM companies WHERE is_demo AND created_at > now() - interval '30 days' GROUP BY 1")).rows;
  for (const r of rows) {
    r.label = TYPES[r.type]?.label || 'Não escolhido'; r.icon = TYPES[r.type]?.icon || '❔';
    r.demos_30d = demos.find((d) => d.type === r.type)?.n || 0;
    r.churn_pct = r.paying + r.cancelled_90d ? Math.round(r.cancelled_90d / (r.paying + r.cancelled_90d) * 1000) / 10 : 0;
  }
  for (const d of demos) if (!rows.some((r) => r.type === d.type)) rows.push({ type: d.type, label: TYPES[d.type]?.label || 'Não escolhido', icon: TYPES[d.type]?.icon || '❔', companies: 0, paying: 0, trial: 0, overdue: 0, mrr: 0, new_30d: 0, cancelled_90d: 0, sales_30d_avg: 0, churn_pct: 0, demos_30d: d.n });
  res.json({ rows, total_mrr: Math.round(rows.reduce((t, r) => t + Number(r.mrr), 0) * 100) / 100 });
});

// Acoes de status: ativar, suspender, bloquear, cancelar. Nunca apagam dados.
router.post('/companies/:id/status', async (req, res) => {
  const { action, reason } = parse(z.object({ action: z.enum(['activate', 'suspend', 'block', 'cancel']), reason: opt }), req.body);
  const map = { activate: 'active', suspend: 'suspended', block: 'blocked', cancel: 'cancelled' };
  await db.tx(async (c) => {
    const co = (await c.query('SELECT * FROM companies WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    if (!co) throw new HttpError(404, 'Empresa não encontrada');
    await c.query('UPDATE companies SET status=$2, updated_at=now() WHERE id=$1', [co.id, map[action]]);
    if (action === 'cancel') {
      await c.query("UPDATE subscriptions SET status='cancelled', updated_at=now() WHERE company_id=$1 AND status NOT IN ('cancelled','ended')", [co.id]);
    } else if (action === 'suspend') {
      await c.query("UPDATE subscriptions SET status='suspended', updated_at=now() WHERE company_id=$1 AND status NOT IN ('cancelled','ended')", [co.id]);
    } else if (action === 'activate') {
      await c.query("UPDATE subscriptions SET status='active', activated_at=COALESCE(activated_at,CURRENT_DATE), current_period_end=GREATEST(COALESCE(current_period_end,CURRENT_DATE), CURRENT_DATE), updated_at=now() WHERE company_id=$1 AND status NOT IN ('cancelled','ended')", [co.id]);
    }
    if (action === 'block' || action === 'cancel') {
      await c.query(`UPDATE user_sessions SET revoked_at=now() WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE company_id=$1)`, [co.id]);
    }
    await audit({ client: c, req, companyId: co.id, action: action === 'cancel' ? 'company.cancelled' : `company.${map[action]}`, entity: 'companies', entityId: co.id, data: { reason, from: co.status } });
  });
  res.json({ ok: true, status: map[action] });
});

// Renovacao manual: gera cobranca do proximo periodo (ou confirma de imediato se paid=true)
router.post('/companies/:id/renew', async (req, res) => {
  const { paid, method } = parse(z.object({ paid: z.boolean().optional(), method: opt }), req.body);
  const sub = (await db.query("SELECT * FROM subscriptions WHERE company_id=$1 AND status NOT IN ('cancelled','ended')", [req.params.id])).rows[0];
  if (!sub) throw new HttpError(400, 'Empresa sem assinatura ativa. Crie uma nova assinatura.');
  let pay = (await db.query("SELECT * FROM subscription_payments WHERE subscription_id=$1 AND status='pending' AND kind='subscription' ORDER BY id LIMIT 1", [sub.id])).rows[0];
  if (!pay) {
    pay = await db.tx(async (c) => {
      const np = (await c.query(`INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, method)
        VALUES ($1,$2,$3,COALESCE($4,CURRENT_DATE),$5) RETURNING *`, [sub.id, sub.company_id, round2(sub.price - sub.discount), sub.current_period_end, method || sub.payment_method])).rows[0];
      const pl = (await c.query('SELECT name FROM plans WHERE id=$1', [sub.plan_id])).rows[0];
      await billing.addItem(c, np.id, sub.company_id, 'plan', `Plano ${pl.name} – renovação`, np.amount);
      await billing.attachLoanInstallments(c, { companyId: sub.company_id });
      return (await c.query('SELECT * FROM subscription_payments WHERE id=$1', [np.id])).rows[0];
    });
  }
  const out = paid ? await billing.confirmPayment({ req, paymentId: pay.id, method }) : { payment: pay };
  await audit({ req, companyId: sub.company_id, action: 'subscription.renew', entity: 'subscriptions', entityId: sub.id, data: { paid: !!paid } });
  res.json(out);
});

// Nova assinatura para empresa cancelada/encerrada
router.post('/companies/:id/subscriptions', async (req, res) => {
  const d = parse(createCompanySchema.shape.subscription, req.body);
  const plan = (await db.query('SELECT * FROM plans WHERE id=$1 AND active', [d.plan_id])).rows[0];
  if (!plan) throw new HttpError(400, 'Plano inválido');
  const co = (await db.query('SELECT * FROM companies WHERE id=$1', [req.params.id])).rows[0];
  if (!co) throw new HttpError(404, 'Empresa não encontrada');
  const cycle = d.billing_cycle || 'monthly';
  const price = d.price ?? round2(plan.price_monthly * billing.CYCLE_MONTHS[cycle]);
  const out = await db.tx(async (c) => {
    const open = await c.query("SELECT 1 FROM subscriptions WHERE company_id=$1 AND status NOT IN ('cancelled','ended')", [co.id]);
    if (open.rows.length) throw new HttpError(409, 'A empresa já possui assinatura em aberto');
    const sub = (await c.query(`INSERT INTO subscriptions (company_id, plan_id, status, billing_cycle, price, discount, payment_method, reseller_id, notes)
      VALUES ($1,$2,'pending',$3,$4,$5,$6,$7,$8) RETURNING *`, [co.id, plan.id, cycle, price, d.discount || 0, d.payment_method, co.reseller_id, d.notes])).rows[0];
    const pay = (await c.query(`INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, method, is_first)
      VALUES ($1,$2,$3,CURRENT_DATE,$4,false) RETURNING *`, [sub.id, co.id, round2(price - (d.discount || 0)), d.payment_method])).rows[0];
    await billing.addItem(c, pay.id, co.id, 'plan', `Plano ${plan.name}`, pay.amount);
    await c.query("UPDATE companies SET status='pending' WHERE id=$1 AND status='cancelled'", [co.id]);
    await audit({ client: c, req, companyId: co.id, action: 'subscription.created', entity: 'subscriptions', entityId: sub.id });
    return { subscription: sub, payment: pay };
  });
  res.status(201).json(out);
});

// Alterar plano da assinatura aberta (respeitando limites ja em uso)
router.put('/companies/:id/plan', async (req, res) => {
  const { plan_id } = parse(z.object({ plan_id: z.coerce.number().int() }), req.body);
  const plan = (await db.query('SELECT * FROM plans WHERE id=$1', [plan_id])).rows[0];
  if (!plan) throw new HttpError(400, 'Plano inválido');
  const u = (await db.query("SELECT count(*) AS n FROM users WHERE company_id=$1 AND status IN ('active','suspended')", [req.params.id])).rows[0].n;
  const b = (await db.query('SELECT count(*) AS n FROM branches WHERE company_id=$1 AND active', [req.params.id])).rows[0].n;
  if (u > plan.max_users || b > plan.max_branches)
    throw new HttpError(400, `A empresa usa ${u} usuários e ${b} lojas; o plano ${plan.name} permite ${plan.max_users} e ${plan.max_branches}.`);
  const r = await db.query("UPDATE subscriptions SET plan_id=$2, updated_at=now() WHERE company_id=$1 AND status NOT IN ('cancelled','ended') RETURNING id", [req.params.id, plan_id]);
  if (!r.rows[0]) throw new HttpError(400, 'Empresa sem assinatura aberta');
  await audit({ req, companyId: Number(req.params.id), action: 'subscription.plan_changed', entity: 'subscriptions', entityId: r.rows[0].id, data: { plan: plan.name } });
  res.json({ ok: true });
});

// Exportacao completa dos dados da empresa (LGPD / antes do encerramento)
router.get('/companies/:id/export', async (req, res) => {
  const data = await backup.exportCompany(Number(req.params.id));
  await audit({ req, companyId: Number(req.params.id), action: 'company.exported', entity: 'companies', entityId: req.params.id });
  res.setHeader('Content-Disposition', `attachment; filename="empresa-${req.params.id}.json"`);
  res.json(data);
});

// Exclusao conforme politica de retencao: somente canceladas ha mais de N dias. Anonimiza (nao apaga registros fiscais/financeiros).
router.post('/companies/:id/anonymize', async (req, res) => {
  const { confirm } = parse(z.object({ confirm: z.literal('EXCLUIR') }), req.body);
  void confirm;
  const days = (await db.query("SELECT COALESCE((value->>'retention_days')::int, 90) AS d FROM system_settings WHERE key='subscription'")).rows[0]?.d ?? 90;
  await db.tx(async (c) => {
    const co = (await c.query('SELECT * FROM companies WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    if (!co) throw new HttpError(404, 'Empresa não encontrada');
    if (co.status !== 'cancelled') throw new HttpError(400, 'Apenas empresas canceladas podem ser excluídas');
    const last = (await c.query("SELECT max(created_at) AS at FROM audit_logs WHERE company_id=$1 AND action='company.cancelled'", [co.id])).rows[0].at;
    if (!last || (Date.now() - new Date(last).getTime()) < days * 86400000)
      throw new HttpError(400, `Política de retenção: aguarde ${days} dias após o cancelamento.`);
    await c.query(`UPDATE companies SET legal_name='[excluído]', trade_name='[excluído]', phone=NULL, whatsapp=NULL, email=NULL,
      owner_name=NULL, owner_cpf=NULL, owner_phone=NULL, owner_whatsapp=NULL, owner_email=NULL, owner_birthdate=NULL, street=NULL, number=NULL, complement=NULL WHERE id=$1`, [co.id]);
    await c.query(`UPDATE customers SET name='[excluído]', document=NULL, email=NULL, phone=NULL, whatsapp=NULL, address=NULL, active=false WHERE company_id=$1`, [co.id]);
    await c.query(`UPDATE users SET status='deleted', name='[excluído]', email='deleted-'||id||'@invalid', username=NULL WHERE company_id=$1`, [co.id]);
    await audit({ client: c, req, companyId: co.id, action: 'company.anonymized', entity: 'companies', entityId: co.id });
  });
  res.json({ ok: true });
});

// ================= USUARIOS =================
router.get('/users', async (req, res) => {
  const { role, q, company_id } = req.query;
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, u.role, u.admin_profile, u.status, u.last_login_at, u.totp_enabled, u.company_id, c.trade_name AS company,
            (SELECT count(*) FROM user_sessions s WHERE s.user_id=u.id AND s.revoked_at IS NULL AND s.expires_at > now()) AS active_sessions
       FROM users u LEFT JOIN companies c ON c.id = u.company_id
      WHERE u.status <> 'deleted' AND ($1::text IS NULL OR u.role=$1) AND ($2::text IS NULL OR u.name ILIKE '%'||$2||'%' OR u.email ILIKE '%'||$2||'%')
        AND ($3::bigint IS NULL OR u.company_id=$3)
      ORDER BY u.id DESC LIMIT 500`, [role || null, q || null, company_id || null]);
  res.json(rows);
});

router.post('/users', async (req, res) => {
  const d = parse(z.object({ name: z.string().min(2), email: z.string().email(), role: z.literal('admin'), admin_profile: z.enum(['full', 'support', 'finance', 'sales']).default('full') }), req.body);
  const temp = sec.temporaryPassword();
  const { rows } = await db.query(
    `INSERT INTO users (role, name, email, password_hash, must_change_password, admin_profile) VALUES ('admin',$1,$2,$3,true,$4) RETURNING id`,
    [d.name, d.email.toLowerCase(), await sec.hashPassword(temp), d.admin_profile]).catch((e) => {
    if (e.code === '23505') throw new HttpError(409, 'E-mail já cadastrado'); throw e;
  });
  await sendMail({ to: d.email, subject: 'Acesso administrativo ARCA TROPICAL', text: `Senha temporária: ${temp}` });
  await audit({ req, action: 'user.admin_created', entity: 'users', entityId: rows[0].id });
  res.status(201).json({ id: rows[0].id, temporary_password: temp });
});

router.post('/users/:id/status', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['active', 'suspended', 'blocked', 'deleted']) }), req.body);
  if (Number(req.params.id) === req.user.id) throw new HttpError(400, 'Você não pode alterar o próprio status');
  const { rows } = await db.query('UPDATE users SET status=$2, updated_at=now() WHERE id=$1 RETURNING id, company_id', [req.params.id, status]);
  if (!rows[0]) throw new HttpError(404, 'Usuário não encontrado');
  if (status !== 'active') await db.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.params.id]);
  await audit({ req, companyId: rows[0].company_id, action: 'user.status_' + status, entity: 'users', entityId: req.params.id });
  res.json({ ok: true });
});

router.post('/users/:id/reset-password', async (req, res) => {
  const temp = sec.temporaryPassword();
  const { rows } = await db.query(
    'UPDATE users SET password_hash=$2, must_change_password=true, failed_logins=0, locked_until=NULL WHERE id=$1 RETURNING email, company_id',
    [req.params.id, await sec.hashPassword(temp)]);
  if (!rows[0]) throw new HttpError(404, 'Usuário não encontrado');
  await db.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.params.id]);
  await sendMail({ to: rows[0].email, subject: 'Senha redefinida - ARCA TROPICAL', text: `Sua nova senha temporária: ${temp}` });
  await audit({ req, companyId: rows[0].company_id, action: 'user.password_reset_by_admin', entity: 'users', entityId: req.params.id });
  res.json({ ok: true, temporary_password: temp });
});

router.get('/users/:id/sessions', async (req, res) => {
  const { rows } = await db.query(`SELECT id, ip, user_agent, created_at, last_seen_at, expires_at, revoked_at FROM user_sessions
    WHERE user_id=$1 ORDER BY id DESC LIMIT 50`, [req.params.id]);
  res.json(rows);
});
router.delete('/sessions/:sid', async (req, res) => {
  await db.query('UPDATE user_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [req.params.sid]);
  await audit({ req, action: 'session.revoked', entity: 'user_sessions', entityId: req.params.sid });
  res.json({ ok: true });
});
router.get('/access-logs', async (req, res) => {
  const { rows } = await db.query(`SELECT a.*, u.name FROM access_logs a LEFT JOIN users u ON u.id=a.user_id
    WHERE ($1::bigint IS NULL OR a.user_id=$1) ORDER BY a.id DESC LIMIT 300`, [req.query.user_id || null]);
  res.json(rows);
});

// ================= PLANOS E CUPONS =================
const planSchema = z.object({
  name: z.string().trim().min(2), description: opt, price_monthly: z.coerce.number().nonnegative(),
  setup_fee: z.coerce.number().nonnegative().optional(), trial_days: z.coerce.number().int().min(0).optional(),
  max_branches: z.coerce.number().int().positive(), max_users: z.coerce.number().int().positive(),
  modules: z.array(z.string()).optional(), is_custom: z.boolean().optional(), active: z.boolean().optional(),
});
router.get('/plans', async (_req, res) => {
  res.json((await db.query(`SELECT p.*, (SELECT count(*) FROM subscriptions s WHERE s.plan_id=p.id) AS subscriptions FROM plans p ORDER BY price_monthly`)).rows);
});
router.post('/plans', async (req, res) => {
  const d = parse(planSchema, req.body);
  const { rows } = await db.query(`INSERT INTO plans (name, description, price_monthly, setup_fee, trial_days, max_branches, max_users, modules, is_custom, active)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
  [d.name, d.description, d.price_monthly, d.setup_fee || 0, d.trial_days || 0, d.max_branches, d.max_users, d.modules || [], !!d.is_custom, d.active !== false])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe plano com esse nome'); throw e; });
  await audit({ req, action: 'plan.created', entity: 'plans', entityId: rows[0].id, data: d });
  res.status(201).json(rows[0]);
});
router.put('/plans/:id', async (req, res) => {
  const d = parse(planSchema, req.body);
  const { rows } = await db.query(`UPDATE plans SET name=$2, description=$3, price_monthly=$4, setup_fee=$5, trial_days=$6, max_branches=$7, max_users=$8,
    modules=$9, is_custom=$10, active=$11, updated_at=now() WHERE id=$1 RETURNING *`,
  [req.params.id, d.name, d.description, d.price_monthly, d.setup_fee || 0, d.trial_days || 0, d.max_branches, d.max_users, d.modules || [], !!d.is_custom, d.active !== false]);
  if (!rows[0]) throw new HttpError(404, 'Plano não encontrado');
  await audit({ req, action: 'plan.updated', entity: 'plans', entityId: rows[0].id, data: d });
  res.json(rows[0]);
});
router.delete('/plans/:id', async (req, res) => {
  const n = (await db.query('SELECT count(*) AS n FROM subscriptions WHERE plan_id=$1', [req.params.id])).rows[0].n;
  if (n > 0) throw new HttpError(400, 'Plano possui assinaturas vinculadas. Desative-o em vez de excluir.');
  await db.query('DELETE FROM plans WHERE id=$1', [req.params.id]);
  await audit({ req, action: 'plan.deleted', entity: 'plans', entityId: req.params.id });
  res.json({ ok: true });
});

const couponSchema = z.object({
  code: z.string().trim().min(3).transform((s) => s.toUpperCase()), percent_off: z.coerce.number().min(0).max(100).optional().nullable(),
  amount_off: z.coerce.number().min(0).optional().nullable(), valid_until: opt, max_uses: z.coerce.number().int().positive().optional().nullable(),
  active: z.boolean().optional(),
});
router.get('/coupons', async (_req, res) => res.json((await db.query('SELECT * FROM coupons ORDER BY id DESC')).rows));
router.post('/coupons', async (req, res) => {
  const d = parse(couponSchema, req.body);
  const { rows } = await db.query(`INSERT INTO coupons (code, percent_off, amount_off, valid_until, max_uses, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [d.code, d.percent_off || null, d.amount_off || null, d.valid_until || null, d.max_uses || null, d.active !== false])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Cupom já existe'); throw e; });
  await audit({ req, action: 'coupon.created', entity: 'coupons', entityId: rows[0].id });
  res.status(201).json(rows[0]);
});
router.post('/coupons/:id/toggle', async (req, res) => {
  const { rows } = await db.query('UPDATE coupons SET active = NOT active WHERE id=$1 RETURNING *', [req.params.id]);
  res.json(rows[0]);
});

// ================= ASSINATURAS E PAGAMENTOS =================
router.get('/subscriptions', async (req, res) => {
  const { rows } = await db.query(`SELECT s.*, c.trade_name AS company, p.name AS plan, r.full_name AS reseller
    FROM subscriptions s JOIN companies c ON c.id=s.company_id JOIN plans p ON p.id=s.plan_id LEFT JOIN resellers r ON r.id=s.reseller_id
    WHERE ($1::text IS NULL OR s.status=$1) ORDER BY s.id DESC LIMIT 500`, [req.query.status || null]);
  res.json(rows);
});
router.get('/payments', async (req, res) => {
  const { rows } = await db.query(`SELECT sp.*, c.trade_name AS company FROM subscription_payments sp JOIN companies c ON c.id=sp.company_id
    WHERE ($1::text IS NULL OR sp.status=$1) ORDER BY sp.id DESC LIMIT 500`, [req.query.status || null]);
  res.json(rows);
});
router.get('/payments/:id', async (req, res) => {
  const p = (await db.query(`SELECT sp.*, c.trade_name AS company FROM subscription_payments sp JOIN companies c ON c.id=sp.company_id WHERE sp.id=$1`, [req.params.id])).rows[0];
  if (!p) throw new HttpError(404, 'Fatura não encontrada');
  p.items = (await db.query('SELECT kind, description, amount FROM invoice_items WHERE payment_id=$1 ORDER BY id', [p.id])).rows;
  p.parts = (await db.query('SELECT id, amount, due_date, status, installment_no, installment_count FROM subscription_payments WHERE parent_id=$1 ORDER BY installment_no', [p.id])).rows;
  res.json(p);
});
router.post('/payments/:id/confirm', async (req, res) => {
  const d = parse(z.object({ method: opt, gateway_ref: opt }), req.body);
  res.json(await billing.confirmPayment({ req, paymentId: req.params.id, method: d.method, gatewayRef: d.gateway_ref }));
});
router.post('/payments/:id/checkout', async (req, res) => {
  const r = await require('../services/mercadopago').checkoutFor(Number(req.params.id));
  await audit({ req, action: 'subscription.checkout_link', entity: 'subscription_payments', entityId: req.params.id });
  res.json(r);
});
router.post('/payments/reconcile', async (req, res) => {
  const r = await require('../services/mercadopago').reconcilePending();
  await audit({ req, action: 'gateway.reconcile', data: r });
  res.json(r);
});
router.get('/gateway', async (_req, res) => {
  const mp = require('../services/mercadopago');
  const events = (await db.query("SELECT id, topic, resource_id, status, error, created_at FROM gateway_events ORDER BY id DESC LIMIT 50")).rows;
  const integ = require('../lib/integrations');
  await integ.load();
  res.json({ ...integ.status(), mercadopago: mp.enabled(), webhook_url: (process.env.APP_URL || '') + '/api/webhooks/mercadopago', events });
});

// Integracoes: o administrador cadastra as chaves pelo painel (criptografadas no banco)
router.get('/integrations', async (_req, res) => res.json(await require('../lib/integrations').publicView()));
router.put('/integrations', async (req, res) => {
  const integ = require('../lib/integrations');
  const s = z.string().trim().max(500).optional().nullable();
  const d = parse(z.object(Object.fromEntries(integ.FIELDS.map((k) => [k, s]))), req.body);
  if (d.mp_access_token && !/^(APP_USR|TEST)-/.test(d.mp_access_token)) throw new HttpError(400, 'Access Token do Mercado Pago deve começar com APP_USR-');
  await integ.save(d);
  await audit({ req, action: 'integrations.updated', data: { fields: Object.keys(d).filter((k) => d[k]) } });
  res.json(await integ.publicView());
});
router.post('/integrations/test', async (req, res) => {
  const { kind } = parse(z.object({ kind: z.enum(['mercadopago', 'smtp', 'r2']) }), req.body);
  try {
    if (kind === 'mercadopago') return res.json(await require('../services/mercadopago').testToken());
    if (kind === 'smtp') {
      const mailer = require('../lib/mailer');
      const t = await mailer.getTransport();
      if (!t) throw new Error('SMTP não configurado');
      await t.verify();
      const r = await mailer.sendMail({ to: req.user.email, subject: 'Teste de e-mail – ARCA TROPICAL', text: 'O envio de e-mails do sistema está funcionando.' });
      if (!r.delivered) throw new Error(r.error || 'não enviado');
      return res.json({ ok: true, sent_to: req.user.email });
    }
    const fs = require('fs'); const os = require('os'); const path = require('path');
    const f = path.join(os.tmpdir(), `arca-teste-${Date.now()}.txt`);
    fs.writeFileSync(f, 'teste de envio externo ARCA TROPICAL ' + new Date().toISOString());
    const r = await require('../services/backup').offsite(f);
    fs.unlinkSync(f);
    if (!r.sent) throw new Error(r.reason);
    return res.json({ ok: true, to: r.to });
  } catch (e) {
    return res.status(400).json({ error: 'Falha no teste: ' + e.message });
  }
});
router.post('/payments/:id/reverse', async (req, res) => {
  const d = parse(z.object({ reason: z.enum(['refund', 'fraud']) }), req.body);
  res.json(await billing.reversePayment({ req, paymentId: req.params.id, reason: d.reason }));
});

// ================= REVENDEDORES =================
const resellerSchema = z.object({
  full_name: z.string().min(2), document: z.string().min(11), phone: opt, whatsapp: opt, email: z.string().email(),
  address: opt, pix_key: opt, bank_info: opt, parent_reseller_id: z.coerce.number().int().optional().nullable(),
  white_label: z.boolean().optional(), password: z.string().optional(),
  kind: z.enum(['reseller', 'accountant']).optional(), crc: opt, firm_name: opt,
});
router.get('/resellers', async (_req, res) => {
  const { rows } = await db.query(`SELECT r.*, (SELECT count(*) FROM reseller_clients rc WHERE rc.reseller_id=r.id) AS clients,
    (SELECT COALESCE(sum(amount),0) FROM commissions cm WHERE cm.reseller_id=r.id AND cm.status IN ('pending','available')) AS commission_open
    FROM resellers r ORDER BY r.id DESC`);
  res.json(rows);
});
router.post('/resellers', async (req, res) => {
  const d = parse(resellerSchema, req.body);
  const temp = d.password || sec.temporaryPassword();
  if (d.password) { const p = sec.validatePasswordStrength(d.password); if (p) throw new HttpError(400, 'Senha fraca: ' + p); }
  const out = await db.tx(async (c) => {
    const exists = await c.query('SELECT 1 FROM users WHERE email=$1', [d.email.toLowerCase()]);
    if (exists.rows.length) throw new HttpError(409, 'E-mail já cadastrado');
    const code = 'R' + sec.randomToken(4).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    const kind = d.kind || 'reseller';
    const r = (await c.query(`INSERT INTO resellers (full_name, document, phone, whatsapp, email, address, pix_key, bank_info, code, parent_reseller_id, white_label, kind, crc, firm_name)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [d.full_name, d.document, d.phone, d.whatsapp, d.email.toLowerCase(), d.address, d.pix_key, d.bank_info, (kind === 'accountant' ? 'C' : 'R') + code.slice(1), d.parent_reseller_id || null, !!d.white_label && kind === 'reseller', kind, d.crc || null, d.firm_name || null])
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Documento ou e-mail já cadastrado'); throw e; })).rows[0];
    await c.query(`INSERT INTO users (reseller_id, role, name, email, password_hash, must_change_password) VALUES ($1,$5,$2,$3,$4,true)`,
      [r.id, d.full_name, d.email.toLowerCase(), await sec.hashPassword(temp), kind]);
    if (d.white_label) await c.query('INSERT INTO tenants (name, brand_name, reseller_id) VALUES ($1,$1,$2)', [d.full_name, r.id]);
    await audit({ client: c, req, action: 'reseller.created', entity: 'resellers', entityId: r.id });
    return r;
  });
  await sendMail({ to: d.email, subject: out.kind === 'accountant' ? 'Acesso ao Portal do contador ARCA TROPICAL' : 'Acesso de revendedor ARCA TROPICAL', text: `Seu código: ${out.code}\nSenha temporária: ${temp}` });
  res.status(201).json({ reseller: out, temporary_password: d.password ? undefined : temp });
});
router.put('/resellers/:id', async (req, res) => {
  const d = parse(resellerSchema.omit({ password: true }).partial(), req.body);
  const keys = Object.keys(d);
  if (!keys.length) throw new HttpError(400, 'Nada para atualizar');
  const { rows } = await db.query(`UPDATE resellers SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1 RETURNING *`,
    [req.params.id, ...keys.map((k) => d[k])]);
  if (!rows[0]) throw new HttpError(404, 'Revendedor não encontrado');
  if (d.white_label) await db.query('INSERT INTO tenants (name, brand_name, reseller_id) SELECT $1,$1,$2 WHERE NOT EXISTS (SELECT 1 FROM tenants WHERE reseller_id=$2)', [rows[0].full_name, rows[0].id]);
  await audit({ req, action: 'reseller.updated', entity: 'resellers', entityId: rows[0].id, data: d });
  res.json(rows[0]);
});
router.post('/resellers/:id/status', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['active', 'suspended', 'cancelled']) }), req.body);
  await db.query('UPDATE resellers SET status=$2 WHERE id=$1', [req.params.id, status]);
  if (status !== 'active') await db.query(`UPDATE user_sessions SET revoked_at=now() WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE reseller_id=$1)`, [req.params.id]);
  await audit({ req, action: 'reseller.status_' + status, entity: 'resellers', entityId: req.params.id });
  res.json({ ok: true });
});

// White label (marca do revendedor)
router.put('/resellers/:id/brand', async (req, res) => {
  const d = parse(z.object({ brand_name: z.string().min(2), logo_url: opt, primary_color: opt, accent_color: opt, custom_domain: opt }), req.body);
  const { rows } = await db.query(`UPDATE tenants SET brand_name=$2, logo_url=$3, primary_color=COALESCE($4,primary_color), accent_color=COALESCE($5,accent_color), custom_domain=$6
    WHERE reseller_id=$1 RETURNING *`, [req.params.id, d.brand_name, d.logo_url, d.primary_color, d.accent_color, d.custom_domain || null]);
  if (!rows[0]) throw new HttpError(400, 'Revendedor sem White Label habilitado');
  await audit({ req, action: 'tenant.brand_updated', entity: 'tenants', entityId: rows[0].id, data: d });
  res.json(rows[0]);
});

// ================= COMISSOES E SAQUES =================
router.get('/commission-rules', async (_req, res) => res.json((await db.query('SELECT * FROM commission_rules WHERE active ORDER BY id DESC LIMIT 1')).rows[0]));
router.put('/commission-rules', async (req, res) => {
  const d = parse(z.object({
    first_sale_pct: z.coerce.number().min(0).max(100), recurring_pct: z.coerce.number().min(0).max(100), referral_pct: z.coerce.number().min(0).max(100),
    fixed_amount: z.coerce.number().min(0), release_days: z.coerce.number().int().min(0), min_withdrawal: z.coerce.number().min(0),
  }), req.body);
  const out = await db.tx(async (c) => {
    await c.query('UPDATE commission_rules SET active=false WHERE active');
    const r = (await c.query(`INSERT INTO commission_rules (first_sale_pct, recurring_pct, referral_pct, fixed_amount, release_days, min_withdrawal)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [d.first_sale_pct, d.recurring_pct, d.referral_pct, d.fixed_amount, d.release_days, d.min_withdrawal])).rows[0];
    await audit({ client: c, req, action: 'commission_rules.updated', entity: 'commission_rules', entityId: r.id, data: d });
    return r;
  });
  res.json(out);
});
router.get('/commissions', async (req, res) => {
  const { rows } = await db.query(`SELECT cm.*, r.full_name AS reseller, c.trade_name AS company FROM commissions cm
    JOIN resellers r ON r.id=cm.reseller_id JOIN companies c ON c.id=cm.company_id
    WHERE ($1::text IS NULL OR cm.status=$1) ORDER BY cm.id DESC LIMIT 500`, [req.query.status || null]);
  res.json(rows);
});
router.get('/withdrawals', async (_req, res) => {
  res.json((await db.query(`SELECT w.id, w.reseller_id, w.amount, w.status, w.requested_at, w.decided_at, w.decided_by, w.notes, w.invoice_name, w.invoice_number, w.invoice_at, r.full_name AS reseller, r.pix_key, r.bank_info FROM withdrawals w JOIN resellers r ON r.id=w.reseller_id ORDER BY w.id DESC`)).rows);
});
router.post('/withdrawals/:id/decide', async (req, res) => {
  const { decision, notes } = parse(z.object({ decision: z.enum(['approve', 'reject', 'paid']), notes: opt }), req.body);
  await db.tx(async (c) => {
    const w = (await c.query('SELECT * FROM withdrawals WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    if (!w) throw new HttpError(404, 'Saque não encontrado');
    const allowed = { approve: ['requested'], reject: ['requested', 'approved'], paid: ['approved'] };
    if (!allowed[decision].includes(w.status)) throw new HttpError(400, `Saque em situação "${w.status}"`);
    const st = { approve: 'approved', reject: 'rejected', paid: 'paid' }[decision];
    await c.query('UPDATE withdrawals SET status=$2, decided_at=now(), decided_by=$3, notes=COALESCE($4,notes) WHERE id=$1', [w.id, st, req.user.id, notes]);
    if (decision === 'reject') await c.query("UPDATE commissions SET withdrawal_id=NULL WHERE withdrawal_id=$1 AND status='available'", [w.id]);
    if (decision === 'paid') await c.query("UPDATE commissions SET status='paid' WHERE withdrawal_id=$1 AND status='available'", [w.id]);
    await audit({ client: c, req, action: 'withdrawal.' + st, entity: 'withdrawals', entityId: w.id, data: { amount: w.amount } });
    await require('./reseller-ops').notify(c, w.reseller_id, { approved: '✅ Saque aprovado', rejected: '❌ Saque recusado', paid: '💸 Saque pago' }[st] + ` · R$ ${Number(w.amount).toFixed(2).replace('.', ',')}`, st === 'paid' ? 'O valor foi enviado para a sua chave Pix ou conta cadastrada.' : notes || null);
  });
  res.json({ ok: true });
});

// ================= LOJA DE APLICATIVOS =================
const appSchema = z.object({
  name: z.string().trim().min(2), slug: z.string().trim().regex(/^[a-z0-9-]+$/).optional(), category: z.enum(['vendas', 'cadastro', 'financeiro']),
  tags: z.array(z.string().trim().min(1)).default([]), third_party_support: z.boolean().optional(), description: opt, website: opt,
  status: z.enum(['request', 'available', 'hidden']).default('request'), sort: z.coerce.number().int().optional(),
});
router.get('/apps', async (_req, res) => {
  res.json((await db.query(`SELECT a.*, (SELECT count(*) FROM integration_requests r WHERE r.app_id=a.id AND r.status IN ('requested','in_progress')) AS open_requests,
    (SELECT count(*) FROM integration_requests r WHERE r.app_id=a.id AND r.status='active') AS active_companies FROM integration_apps a ORDER BY a.sort, a.name`)).rows);
});
router.post('/apps', async (req, res) => {
  const d = parse(appSchema, req.body);
  const slug = d.slug || d.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const { rows } = await db.query(`INSERT INTO integration_apps (slug, name, category, tags, third_party_support, description, website, status, sort)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [slug, d.name, d.category, d.tags, !!d.third_party_support, d.description, d.website, d.status, d.sort ?? 500])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe um aplicativo com esse nome'); throw e; });
  await audit({ req, action: 'app.created', entity: 'integration_apps', entityId: rows[0].id });
  res.status(201).json(rows[0]);
});
router.put('/apps/:id', async (req, res) => {
  const d = parse(appSchema, req.body);
  const { rows } = await db.query(`UPDATE integration_apps SET name=$2, category=$3, tags=$4, third_party_support=$5, description=$6, website=$7, status=$8, sort=COALESCE($9,sort), updated_at=now()
    WHERE id=$1 RETURNING *`, [req.params.id, d.name, d.category, d.tags, !!d.third_party_support, d.description, d.website, d.status, d.sort ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Aplicativo não encontrado');
  await audit({ req, action: 'app.updated', entity: 'integration_apps', entityId: rows[0].id });
  res.json(rows[0]);
});
router.get('/app-requests', async (req, res) => {
  res.json((await db.query(`SELECT r.*, a.name AS app, c.trade_name AS company, u.name AS requested_by_name FROM integration_requests r
    JOIN integration_apps a ON a.id=r.app_id JOIN companies c ON c.id=r.company_id LEFT JOIN users u ON u.id=r.requested_by
    WHERE ($1::text IS NULL OR r.status=$1) ORDER BY r.id DESC LIMIT 500`, [req.query.status || null])).rows);
});
router.post('/app-requests/:id/status', async (req, res) => {
  const d = parse(z.object({ status: z.enum(['requested', 'in_progress', 'active', 'declined']), admin_notes: opt }), req.body);
  const { rows } = await db.query(`UPDATE integration_requests SET status=$2, admin_notes=COALESCE($3, admin_notes), updated_at=now() WHERE id=$1 RETURNING *`, [req.params.id, d.status, d.admin_notes]);
  if (!rows[0]) throw new HttpError(404, 'Solicitação não encontrada');
  const app = (await db.query('SELECT name FROM integration_apps WHERE id=$1', [rows[0].app_id])).rows[0];
  const msg = { in_progress: 'está em andamento', active: 'foi ativada', declined: 'não pôde ser atendida', requested: 'voltou para análise' }[d.status];
  await db.query('INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,$2,$3,$4)',
    [rows[0].company_id, 'app_request', `Integração ${app.name} ${msg}`, d.admin_notes || null]);
  await audit({ req, companyId: rows[0].company_id, action: 'app.request_' + d.status, entity: 'integration_requests', entityId: rows[0].id });
  res.json(rows[0]);
});

// ================= AUDITORIA, CONFIGURACOES, ROTINAS =================
router.get('/audit', async (req, res) => {
  const { rows } = await db.query(`SELECT a.*, u.name AS user_name, c.trade_name AS company FROM audit_logs a
    LEFT JOIN users u ON u.id=a.user_id LEFT JOIN companies c ON c.id=a.company_id
    WHERE ($1::text IS NULL OR a.action ILIKE $1||'%') AND ($2::bigint IS NULL OR a.company_id=$2)
    ORDER BY a.id DESC LIMIT 500`, [req.query.action || null, req.query.company_id || null]);
  res.json(rows);
});
router.get('/settings', async (_req, res) => {
  const rows = (await db.query('SELECT key, value FROM system_settings')).rows;
  res.json(Object.fromEntries(rows.map((r) => [r.key, r.value])));
});
router.put('/settings/:key', async (req, res) => {
  if (!['subscription', 'backup_retention', 'site', 'credit', 'invoice', 'reseller_levels', 'app_stores'].includes(req.params.key)) throw new HttpError(400, 'Chave não editável');
  const value = req.params.key === 'app_stores'
    ? parse(z.object({ android_package: z.string().trim().regex(/^([a-z][a-z0-9_]*\.)+[a-z][a-z0-9_]*$/, 'Nome do pacote inválido (ex.: online.arcasistemas.app)').or(z.literal('')), android_sha256: z.string().trim().max(2000).optional().default(''), play_url: z.string().url().or(z.literal('')).optional(), appstore_url: z.string().url().or(z.literal('')).optional() }), req.body)
    : req.params.key === 'reseller_levels'
    ? parse(z.object({ enabled: z.boolean(), levels: z.array(z.object({ name: z.string().trim().min(2).max(20), min: z.coerce.number().int().min(0).max(100000), bonus: z.coerce.number().min(0).max(30) })).min(1).max(6) }), req.body)
    : req.params.key === 'invoice'
    ? parse(z.object({ split_enabled: z.boolean(), split_max: z.coerce.number().int().min(2).max(12), split_fee_pct: z.coerce.number().min(0).max(20), split_min_part: z.coerce.number().min(0).max(100000), split_interest_month: z.coerce.number().min(0).max(15).default(0) }), req.body)
    : req.params.key === 'credit'
    ? parse(z.object({ enabled: z.boolean(), partner_name: z.string().trim().max(120).optional(), partner_info: z.string().trim().max(1000).optional(),
      min_amount: z.coerce.number().positive(), max_amount: z.coerce.number().positive(), terms: z.array(z.coerce.number().int().min(1).max(120)).min(1).max(12) })
      .refine((v) => v.max_amount >= v.min_amount, 'Valor máximo deve ser maior que o mínimo'), req.body)
    : req.params.key === 'site'
    ? parse(z.object({ sales_whatsapp: z.string().trim().max(30).optional(), sales_email: z.string().email().optional().or(z.literal('')), demo_hours: z.coerce.number().int().min(1).max(168).optional(), ga_id: z.string().trim().regex(/^(G-[A-Z0-9]{4,20})?$/, 'ID do Google Analytics começa com G-').optional(), meta_pixel_id: z.string().trim().regex(/^(\d{6,20})?$/, 'ID do Pixel da Meta tem só números').optional() }), req.body)
    : parse(z.record(z.string(), z.any()), req.body);
  await db.query(`INSERT INTO system_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()`, [req.params.key, JSON.stringify(value)]);
  await audit({ req, action: 'settings.updated', entity: 'system_settings', entityId: req.params.key, data: value });
  res.json({ ok: true });
});
// Suporte: contatos recebidos e alertas da plataforma (falhas de backup etc.)
// avisos do painel: gerais da administracao e os enviados para este administrador
const admN = (req) => `company_id IS NULL AND (user_id IS NULL OR user_id = ${Number(req.user.id)})`;
router.get('/notifications', async (req, res) => {
  res.json((await db.query(`SELECT * FROM notifications WHERE ${admN(req)} ORDER BY id DESC LIMIT 200`)).rows);
});
// Feed leve para o alerta sonoro do painel: novidades depois de um id + contagem de nao lidas por tipo
router.get('/notifications/feed', async (req, res) => {
  const after = Number(req.query.after) || 0;
  const items = (await db.query(`SELECT id, kind, title, body, created_at FROM notifications WHERE ${admN(req)} AND read_at IS NULL AND id > $1 ORDER BY id DESC LIMIT 20`, [after])).rows;
  const recent = (await db.query(`SELECT id, kind, title, body, created_at, read_at FROM notifications WHERE ${admN(req)} ORDER BY id DESC LIMIT 15`)).rows;
  const counts = Object.fromEntries((await db.query(`SELECT kind, count(*)::int AS n FROM notifications WHERE ${admN(req)} AND read_at IS NULL GROUP BY kind`)).rows.map((r) => [r.kind, r.n]));
  const latest = (await db.query(`SELECT COALESCE(max(id),0)::bigint AS id FROM notifications WHERE ${admN(req)}`)).rows[0].id;
  res.json({ latest_id: Number(latest), items, recent, counts, unread: Object.values(counts).reduce((t, n) => t + n, 0) });
});
router.post('/notifications/read-all', async (req, res) => {
  const kinds = Array.isArray(req.body?.kinds) && req.body.kinds.length ? req.body.kinds.map(String) : null;
  const r = await db.query(`UPDATE notifications SET read_at=now() WHERE ${admN(req)} AND read_at IS NULL AND ($1::text[] IS NULL OR kind = ANY($1))`, [kinds]);
  res.json({ ok: true, read: r.rowCount });
});
router.post('/notifications/:id/read', async (req, res) => {
  await db.query(`UPDATE notifications SET read_at=now() WHERE id=$1 AND ${admN(req)}`, [req.params.id]);
  res.json({ ok: true });
});
router.post('/jobs/daily', async (req, res) => {
  const summary = await billing.runDailyJob(req.body?.date);
  await audit({ req, action: 'job.daily_manual', data: summary });
  res.json(summary);
});

// ================= CENTRAL DE BACKUP =================
router.get('/backups', async (_req, res) => res.json(await backup.dashboard()));
router.post('/backups', async (req, res) => {
  const { kind, company_id } = parse(z.object({ kind: z.enum(['manual', 'company']).default('manual'), company_id: z.coerce.number().int().optional() }), req.body);
  const r = kind === 'company' ? await backup.companyBackup(company_id, req.user.id) : await backup.fullBackup('manual', req.user.id);
  await audit({ req, action: 'backup.' + kind, entity: 'backups', entityId: r.id, data: { status: r.status } });
  res.status(201).json(r);
});
router.post('/backups/:id/verify', async (req, res) => {
  const r = await backup.verify(Number(req.params.id));
  await audit({ req, action: 'backup.verified', entity: 'backups', entityId: req.params.id, data: { ok: r.ok } });
  res.json(r);
});
router.get('/backups/:id/download', async (req, res) => {
  const b = (await db.query("SELECT * FROM backups WHERE id=$1 AND status='verified'", [req.params.id])).rows[0];
  if (!b || !fs.existsSync(b.file_path)) throw new HttpError(404, 'Backup indisponível');
  await audit({ req, action: 'backup.downloaded', entity: 'backups', entityId: b.id });
  res.download(b.file_path);
});
// Restauracao individual de empresa a partir de backup "company" verificado (exige confirmacao digitada)
router.post('/backups/:id/restore-company', async (req, res) => {
  const { confirm } = parse(z.object({ confirm: z.string() }), req.body);
  if (confirm !== 'RESTAURAR') throw new HttpError(400, 'Digite RESTAURAR para confirmar');
  const r = await backup.restoreCompany(Number(req.params.id), req.user.id);
  await audit({ req, action: 'backup.company_restored', entity: 'backups', entityId: req.params.id, data: r });
  res.json(r);
});

require('./master-growth')(router);
require('./master-pro')(router);
require('./master-ops')(router);
require('./reseller-ops').adminRoutes(router);
require('./site-ops').adminRoutes(router);
require('./team-chat')(router, (req) => ({ scope: 'admin', companyId: null, canManage: (req.user.admin_profile || 'full') === 'full' }));
require('./credit').masterRoutes(router);
require('./store-community').masterRoutes(router);

module.exports = router;
