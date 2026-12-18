// Painel Master: metricas do SaaS, leads e funil, cobranca automatica, modo suporte,
// chamados, comunicados, saude do sistema e candidaturas de revendedores.
const { z } = require('zod');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');
const { IMP_COOKIE } = require('../middleware/auth');
const dunning = require('../services/dunning');
const health = require('../services/health');

const MONTHLY = `(price - discount) / CASE billing_cycle WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'semiannual' THEN 6 ELSE 12 END`;
const NOT_DEMO = 'company_id NOT IN (SELECT id FROM companies WHERE is_demo)';

module.exports = function register(router) {
  // ================= METRICAS DO SAAS =================
  router.get('/metrics', async (_req, res) => {
    const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
    const now = await one(`SELECT
        COALESCE(sum(${MONTHLY}) FILTER (WHERE status IN ('active','expiring','overdue')),0) AS mrr,
        count(*) FILTER (WHERE status IN ('active','expiring','overdue')) AS paying,
        count(*) FILTER (WHERE status='trial') AS trials,
        count(*) FILTER (WHERE status IN ('suspended','pending')) AS inactive
      FROM subscriptions WHERE ${NOT_DEMO}`);
    const mrr = round2(now.mrr);
    const arpu = now.paying ? round2(mrr / now.paying) : 0;
    // serie de 12 meses: receita confirmada, novos clientes, cancelamentos e assinantes pagantes no fim do mes
    const months = (await db.query(`WITH m AS (SELECT generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') AS m)
      SELECT to_char(m,'YYYY-MM') AS month,
        (SELECT COALESCE(sum(amount),0) FROM subscription_payments WHERE status='confirmed' AND ${NOT_DEMO} AND paid_at >= m AND paid_at < m + interval '1 month') AS revenue,
        (SELECT count(*) FROM companies WHERE NOT is_demo AND created_at >= m AND created_at < m + interval '1 month') AS signups,
        (SELECT count(*) FROM audit_logs WHERE action='company.cancelled' AND created_at >= m AND created_at < m + interval '1 month') AS cancellations,
        (SELECT count(DISTINCT company_id) FROM subscription_payments WHERE status='confirmed' AND ${NOT_DEMO} AND paid_at < m + interval '1 month' AND paid_at >= m - interval '1 month') AS payers
      FROM m ORDER BY m`)).rows;
    const cohort = await one(`SELECT count(*) AS trials,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM subscription_payments sp WHERE sp.company_id=c.id AND sp.status='confirmed')) AS converted
      FROM companies c WHERE NOT c.is_demo AND c.created_at >= now() - interval '90 days'
        AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.company_id=c.id)`);
    const byPlan = (await db.query(`SELECT p.name AS plan, count(s.id) AS subscribers, COALESCE(round(avg(${MONTHLY.replace(/price|discount|billing_cycle/g, (x) => 's.' + x)}),2),0) AS ticket,
        COALESCE(sum(${MONTHLY.replace(/price|discount|billing_cycle/g, (x) => 's.' + x)}),0) AS mrr
      FROM plans p LEFT JOIN subscriptions s ON s.plan_id=p.id AND s.status IN ('active','expiring','overdue') AND s.company_id NOT IN (SELECT id FROM companies WHERE is_demo)
      GROUP BY p.id ORDER BY p.price_monthly`)).rows;
    const churn = await one(`SELECT
        (SELECT count(*) FROM audit_logs WHERE action='company.cancelled' AND created_at >= date_trunc('month', now())) AS month_cancelled,
        (SELECT count(*) FROM audit_logs WHERE action='company.cancelled' AND created_at >= now() - interval '90 days') AS cancelled_90,
        (SELECT count(DISTINCT company_id) FROM subscription_payments WHERE status='confirmed' AND ${NOT_DEMO} AND paid_at >= now() - interval '120 days') AS base_90`);
    const churnMonthly = churn.base_90 ? round2(churn.cancelled_90 / 3 / churn.base_90 * 100) : 0;
    const overdue = await one(`SELECT COALESCE(sum(amount),0) AS amount, count(*) AS n FROM subscription_payments WHERE status='pending' AND due_date < CURRENT_DATE AND ${NOT_DEMO}`);
    const demos = await one(`SELECT (SELECT count(*) FROM audit_logs WHERE action='demo.created' AND created_at >= now() - interval '30 days') AS d30,
      (SELECT count(*) FROM companies WHERE is_demo) AS live`);
    res.json({
      mrr, arr: round2(mrr * 12), paying: now.paying, trials: now.trials, inactive: now.inactive, arpu,
      churn_monthly_pct: churnMonthly, ltv: churnMonthly > 0 ? round2(arpu / (churnMonthly / 100)) : null,
      trial_conversion: { trials: cohort.trials, converted: cohort.converted, pct: cohort.trials ? round2(cohort.converted / cohort.trials * 100) : 0 },
      by_plan: byPlan, months, month_cancelled: churn.month_cancelled, overdue, demos,
    });
  });

  // ================= LEADS E FUNIL =================
  router.get('/leads', async (req, res) => {
    res.json((await db.query(`SELECT * FROM leads WHERE ($1::text IS NULL OR status=$1) ORDER BY id DESC LIMIT 1000`, [req.query.status || null])).rows);
  });
  router.put('/leads/:id', async (req, res) => {
    const d = parse(z.object({ status: z.enum(['new', 'contacted', 'negotiating', 'won', 'lost']).optional(), notes: z.string().max(2000).optional().nullable() }), req.body);
    const { rows } = await db.query('UPDATE leads SET status=COALESCE($2,status), notes=COALESCE($3,notes), updated_at=now() WHERE id=$1 RETURNING *', [req.params.id, d.status || null, d.notes ?? null]);
    if (!rows[0]) throw new HttpError(404, 'Lead não encontrado');
    await audit({ req, action: 'lead.updated', entity: 'leads', entityId: rows[0].id, data: d });
    res.json(rows[0]);
  });
  router.get('/funnel', async (req, res) => {
    const days = Math.min(365, Math.max(7, Number(req.query.days) || 60));
    const rows = (await db.query(`SELECT c.id, c.trade_name, c.owner_name, c.created_at, c.status,
        COALESCE(c.owner_whatsapp, c.whatsapp, c.owner_phone, c.phone) AS phone,
        COALESCE(c.owner_email, (SELECT email FROM users WHERE company_id=c.id AND role='owner' ORDER BY id LIMIT 1)) AS email,
        s.status AS subscription_status, to_char(s.current_period_end,'YYYY-MM-DD') AS period_end, p.name AS plan,
        (SELECT count(*) FROM products WHERE company_id=c.id) AS products,
        (SELECT count(*) FROM sales WHERE company_id=c.id) AS sales,
        (SELECT max(last_seen_at) FROM user_sessions us JOIN users u ON u.id=us.user_id WHERE u.company_id=c.id AND NOT us.read_only) AS last_seen,
        EXISTS (SELECT 1 FROM subscription_payments sp WHERE sp.company_id=c.id AND sp.status='confirmed') AS paid
      FROM companies c LEFT JOIN subscriptions s ON s.company_id=c.id AND s.status NOT IN ('cancelled','ended') LEFT JOIN plans p ON p.id=s.plan_id
      WHERE NOT c.is_demo AND c.created_at >= now() - ($1 || ' days')::interval ORDER BY c.created_at DESC`, [String(days)])).rows;
    for (const r of rows) {
      r.stage = r.paid ? 'paid' : r.sales > 0 ? 'selling' : r.products > 0 ? 'using' : 'signed';
      r.trial_days_left = r.subscription_status === 'trial' && r.period_end ? dunning.daysBetween(require('../lib/day').localDay(), r.period_end) : null;
      r.stalled = !r.paid && (!r.last_seen || Date.now() - new Date(r.last_seen) > 3 * 864e5);
    }
    const count = (k) => rows.filter((r) => ({ signed: true, using: r.products > 0, selling: r.sales > 0, paid: r.paid })[k]).length;
    const leads = (await db.query(`SELECT status, count(*) AS n FROM leads WHERE created_at >= now() - ($1 || ' days')::interval GROUP BY status`, [String(days)])).rows;
    const demos = (await db.query(`SELECT count(*) AS n FROM audit_logs WHERE action='demo.created' AND created_at >= now() - ($1 || ' days')::interval`, [String(days)])).rows[0].n;
    res.json({ days, steps: { demos, leads: leads.reduce((t, l) => t + l.n, 0), signed: count('signed'), using: count('using'), selling: count('selling'), paid: count('paid') }, leads_by_status: leads, companies: rows });
  });

  // ================= COBRANCA AUTOMATICA =================
  router.get('/dunning', async (_req, res) => {
    const today = require('../lib/day').localDay();
    const rows = await dunning.pending("AND sp.due_date <= CURRENT_DATE + 7");
    const logs = (await db.query('SELECT payment_id, stage, delivered, sent_at FROM dunning_log WHERE payment_id = ANY($1) ORDER BY sent_at DESC', [rows.map((r) => r.id)])).rows;
    for (const r of rows) {
      r.days_late = dunning.daysBetween(r.due_date, today);
      r.reminders = logs.filter((l) => String(l.payment_id) === String(r.id));
    }
    const cfg = (await db.query("SELECT value FROM system_settings WHERE key='subscription'")).rows[0]?.value || {};
    res.json({ stages: dunning.STAGES.map((s) => ({ key: s.key, offset: s.offset })), grace_days: cfg.grace_days ?? 5, rows, smtp: require('../lib/mailer').smtpConfigured() });
  });
  router.post('/dunning/:id/send', async (req, res) => {
    const r = await dunning.sendNow(Number(req.params.id));
    await audit({ req, action: 'dunning.manual', entity: 'subscription_payments', entityId: req.params.id, data: r });
    res.json(r);
  });
  router.get('/dunning/:id/whatsapp', async (req, res) => {
    const p = (await dunning.pending('AND sp.id=$1', [Number(req.params.id)]))[0];
    if (!p) throw new HttpError(404, 'Cobrança não está em aberto');
    const link = await dunning.payLink(p.id);
    await db.query(`INSERT INTO dunning_log (payment_id, company_id, stage, channel, delivered) VALUES ($1,$2,'manual','whatsapp',true)
      ON CONFLICT (payment_id, stage, channel) DO UPDATE SET sent_at=now()`, [p.id, p.company_id]);
    res.json({ phone: p.phone, text: dunning.whatsappText(p, link) });
  });

  // ================= MODO SUPORTE (ver como cliente, somente leitura) =================
  router.post('/companies/:id/impersonate', async (req, res) => {
    const d = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const owner = (await db.query(`SELECT u.id, c.trade_name FROM users u JOIN companies c ON c.id=u.company_id
      WHERE u.company_id=$1 AND u.role='owner' AND u.status='active' ORDER BY u.id LIMIT 1`, [req.params.id])).rows[0];
    if (!owner) throw new HttpError(404, 'Empresa sem proprietário ativo');
    const token = sec.randomToken(32);
    const minutes = 30;
    await db.query(`INSERT INTO user_sessions (user_id, token_hash, ip, user_agent, mfa_passed, expires_at, impersonator_id, read_only)
      VALUES ($1,$2,$3,'Suporte ARCA (somente leitura)',true, now() + ($4 || ' minutes')::interval, $5, true)`, [owner.id, sec.sha256(token), req.ip, String(minutes), req.user.id]);
    await db.query(`INSERT INTO audit_logs (company_id, user_id, action, entity, entity_id, data, ip) VALUES ($1,$2,'support.impersonation_started','companies',$3,$4,$5)`,
      [Number(req.params.id), req.user.id, String(req.params.id), JSON.stringify({ reason: d.reason, minutes }), req.ip]);
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${IMP_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${minutes * 60}${secure}`);
    res.json({ ok: true, company: owner.trade_name, minutes });
  });

  // ================= CHAMADOS DE SUPORTE =================
  router.get('/tickets', async (req, res) => {
    res.json((await db.query(`SELECT t.*, c.trade_name AS company, u.name AS opened_by_name, au.name AS assigned_name, (t.status='open' AND t.first_response_at IS NULL AND t.due_at < now()) AS sla_late,
        (SELECT count(*) FROM support_messages m WHERE m.ticket_id=t.id) AS messages,
        (SELECT from_admin FROM support_messages m WHERE m.ticket_id=t.id ORDER BY id DESC LIMIT 1) AS last_from_admin
      FROM support_tickets t JOIN companies c ON c.id=t.company_id LEFT JOIN users u ON u.id=t.opened_by LEFT JOIN users au ON au.id=t.assigned_to
      WHERE ($1::text IS NULL OR t.status=$1) ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'waiting' THEN 1 WHEN 'answered' THEN 2 ELSE 3 END, t.updated_at DESC LIMIT 500`, [req.query.status || null])).rows);
  });
  router.get('/tickets/:id', async (req, res) => {
    const t = (await db.query(`SELECT t.*, c.trade_name AS company, COALESCE(c.owner_whatsapp, c.whatsapp, c.phone) AS phone, u.name AS opened_by_name, u.email AS opened_by_email
      FROM support_tickets t JOIN companies c ON c.id=t.company_id LEFT JOIN users u ON u.id=t.opened_by WHERE t.id=$1`, [req.params.id])).rows[0];
    if (!t) throw new HttpError(404, 'Chamado não encontrado');
    t.messages = (await db.query('SELECT m.*, u.name AS author FROM support_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.ticket_id=$1 ORDER BY m.id', [t.id])).rows;
    res.json(t);
  });
  router.post('/tickets/:id/messages', async (req, res) => {
    const d = parse(z.object({ body: z.string().trim().min(1).max(5000), close: z.boolean().optional() }), req.body);
    const t = (await db.query('SELECT t.*, u.email FROM support_tickets t LEFT JOIN users u ON u.id=t.opened_by WHERE t.id=$1', [req.params.id])).rows[0];
    if (!t) throw new HttpError(404, 'Chamado não encontrado');
    await db.query('INSERT INTO support_messages (ticket_id, company_id, author_id, from_admin, body) VALUES ($1,$2,$3,true,$4)', [t.id, t.company_id, req.user.id, d.body]);
    await db.query(`UPDATE support_tickets SET status=$2, updated_at=now(), closed_at=CASE WHEN $2='closed' THEN now() END, first_response_at=COALESCE(first_response_at, now()), assigned_to=COALESCE(assigned_to, $3) WHERE id=$1`, [t.id, d.close ? 'closed' : 'answered', req.user.id]);
    await db.query("INSERT INTO notifications (company_id, user_id, kind, title, body) VALUES ($1,$2,'support_reply',$3,$4)", [t.company_id, t.opened_by, `Resposta no chamado #${t.id}`, d.body.slice(0, 300)]);
    if (t.email) await sendMail({ to: t.email, subject: `Resposta do suporte – chamado #${t.id}: ${t.subject}`, text: `${d.body}\n\nResponda pelo painel em Suporte.` });
    await audit({ req, action: 'ticket.replied', entity: 'support_tickets', entityId: t.id, data: { close: !!d.close } });
    res.json({ ok: true });
  });
  router.post('/tickets/:id/status', async (req, res) => {
    const { status } = parse(z.object({ status: z.enum(['open', 'answered', 'waiting', 'closed']) }), req.body);
    const r = await db.query(`UPDATE support_tickets SET status=$2, updated_at=now(), closed_at=CASE WHEN $2='closed' THEN now() END WHERE id=$1`, [req.params.id, status]);
    if (!r.rowCount) throw new HttpError(404, 'Chamado não encontrado');
    res.json({ ok: true });
  });

  // ================= COMUNICADOS =================
  const annSchema = z.object({
    title: z.string().trim().min(3).max(120), body: z.string().trim().min(3).max(1000), level: z.enum(['info', 'success', 'warning']).optional(),
    plan_ids: z.array(z.coerce.number().int()).max(50).optional(), starts_at: z.string().optional().nullable(), ends_at: z.string().optional().nullable(),
    link_url: z.string().url().max(300).optional().nullable().or(z.literal('')), active: z.boolean().optional(),
  });
  router.get('/announcements', async (_req, res) => {
    res.json((await db.query(`SELECT a.*, (SELECT array_agg(name) FROM plans WHERE id = ANY(a.plan_ids)) AS plan_names FROM announcements a ORDER BY a.id DESC`)).rows);
  });
  router.post('/announcements', async (req, res) => {
    const d = parse(annSchema, req.body);
    const { rows } = await db.query(`INSERT INTO announcements (title, body, level, plan_ids, starts_at, ends_at, link_url, active, created_by)
      VALUES ($1,$2,$3,$4,COALESCE($5::timestamptz, now()),$6,$7,COALESCE($8,true),$9) RETURNING *`,
    [d.title, d.body, d.level || 'info', d.plan_ids || [], d.starts_at || null, d.ends_at || null, d.link_url || null, d.active ?? null, req.user.id]);
    await audit({ req, action: 'announcement.created', entity: 'announcements', entityId: rows[0].id });
    res.status(201).json(rows[0]);
  });
  router.put('/announcements/:id', async (req, res) => {
    const d = parse(annSchema, req.body);
    const { rows } = await db.query(`UPDATE announcements SET title=$2, body=$3, level=$4, plan_ids=$5, starts_at=COALESCE($6::timestamptz, starts_at), ends_at=$7, link_url=$8, active=COALESCE($9, active)
      WHERE id=$1 RETURNING *`, [req.params.id, d.title, d.body, d.level || 'info', d.plan_ids || [], d.starts_at || null, d.ends_at || null, d.link_url || null, d.active ?? null]);
    if (!rows[0]) throw new HttpError(404, 'Comunicado não encontrado');
    await audit({ req, action: 'announcement.updated', entity: 'announcements', entityId: rows[0].id });
    res.json(rows[0]);
  });

  // ================= SAUDE DO SISTEMA =================
  router.get('/health', async (req, res) => res.json(await health.check({ deep: req.query.deep === '1' })));

  // ================= CANDIDATURAS DE REVENDEDORES =================
  router.post('/resellers/:id/approve', async (req, res) => {
    const temp = sec.temporaryPassword();
    const r = await db.tx(async (c) => {
      const r = (await c.query("SELECT * FROM resellers WHERE id=$1 AND status='pending' FOR UPDATE", [req.params.id])).rows[0];
      if (!r) throw new HttpError(400, 'Candidatura não encontrada ou já analisada');
      if ((await c.query('SELECT 1 FROM users WHERE email=$1', [r.email])).rows.length) throw new HttpError(409, 'Já existe um usuário com este e-mail');
      await c.query("UPDATE resellers SET status='active', reviewed_at=now(), pending_password_hash=NULL WHERE id=$1", [r.id]);
      // o candidato ja criou a propria senha no cadastro; so cadastros antigos recebem senha temporaria
      const own = Boolean(r.pending_password_hash);
      await c.query(`INSERT INTO users (reseller_id, role, name, email, password_hash, must_change_password) VALUES ($1,$5,$2,$3,$4,$6)`,
        [r.id, r.full_name, r.email, own ? r.pending_password_hash : await sec.hashPassword(temp), r.kind === 'accountant' ? 'accountant' : 'reseller', !own]);
      r.own = own;
      await c.query("UPDATE leads SET status='won', updated_at=now() WHERE source='reseller' AND lower(email)=lower($1)", [r.email]);
      await audit({ client: c, req, action: 'reseller.approved', entity: 'resellers', entityId: r.id });
      return r;
    });
    const url = (process.env.APP_URL || 'https://arcasistemas.online').replace(/\/$/, '');
    const who = r.kind === 'accountant' ? 'contador parceiro' : 'revendedor';
    await sendMail({ to: r.email, subject: `Sua candidatura de ${who} foi aprovada`, text: r.own
      ? `Olá, ${r.full_name}!\n\nSeu cadastro de ${who} ARCA TROPICAL foi aprovado. 🎉\nCódigo de indicação: ${r.code}\nAcesse: ${url}/#/login\nEntre com o e-mail ${r.email} e a senha que você criou no cadastro.`
      : `Olá, ${r.full_name}!\n\nSeu cadastro de ${who} ARCA TROPICAL foi aprovado.\nCódigo de indicação: ${r.code}\nAcesse: ${url}/#/login\nE-mail: ${r.email}\nSenha temporária: ${temp}\n\nNo primeiro acesso você vai definir uma nova senha.` });
    res.json({ ok: true, code: r.code, temporary_password: r.own ? null : temp, own_password: r.own });
  });
  router.post('/resellers/:id/reject', async (req, res) => {
    const reason = String(req.body?.reason || '').trim().slice(0, 500) || null;
    const r = await db.query("UPDATE resellers SET status='rejected', rejected_reason=$2, reviewed_at=now() WHERE id=$1 AND status='pending' RETURNING id, full_name, email, kind", [req.params.id, reason]);
    if (!r.rowCount) throw new HttpError(400, 'Candidatura não encontrada ou já analisada');
    await audit({ req, action: 'reseller.rejected', entity: 'resellers', entityId: req.params.id, data: { reason } });
    const x = r.rows[0], who = x.kind === 'accountant' ? 'contador parceiro' : 'revendedor';
    await sendMail({ to: x.email, subject: `Sobre o seu cadastro de ${who} ARCA TROPICAL`, text: `Olá, ${x.full_name}.\n\nAnalisamos o seu cadastro de ${who} e, por enquanto, ele não foi aprovado.${reason ? `\nMotivo: ${reason}` : ''}\n\nSe quiser conversar, responda este e-mail ou fale com a gente pelo site.\n\nEquipe ARCA TROPICAL SISTEMAS PRO` });
    res.json({ ok: true });
  });
};
