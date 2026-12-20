// Painel administrativo: tarefas da equipe, uso por funcao, previsao do proximo mes, sugestao de artigos no chamado,
// politica de seguranca e NFS-e das mensalidades.
const { z } = require('zod');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { localDay } = require('../lib/day');
const help = require('../lib/helpSearch');
const policy = require('../lib/securityPolicy');
const nfse = require('../services/nfse');

const opt = (n = 2000) => z.string().trim().max(n).optional().nullable().transform((v) => v || null);
const fullOnly = (req) => { if ((req.user.admin_profile || 'full') !== 'full') throw new HttpError(403, 'Apenas administradores com acesso total'); };

// Funcoes do sistema e como saber se a loja usou no periodo (tabela, coluna de data, filtro extra)
const FEATURES = [
  ['pdv', 'PDV / vendas', 'sales', 'created_at', ''],
  ['quotes', 'Orçamentos', 'quotes', 'created_at', ''],
  ['pix', 'Pix automático no caixa', 'pix_charges', 'created_at', ''],
  ['catalog', 'Catálogo online (pedidos)', 'catalog_orders', 'created_at', ''],
  ['nfce', 'NFC-e (cupom fiscal)', 'fiscal_documents', 'created_at', ''],
  ['purchases', 'Compras / importar nota', 'purchases', 'created_at', ''],
  ['payables', 'Contas a pagar', 'accounts_payable', 'created_at', ''],
  ['receivables', 'Crediário / contas a receber', 'accounts_receivable', 'created_at', ''],
  ['stock', 'Movimentos de estoque', 'stock_movements', 'created_at', "AND t.kind NOT IN ('sale','sale_cancel')"],
  ['hr', 'Ponto e departamento pessoal', 'time_entries', 'created_at', ''],
  ['services', 'Ordens de serviço e agenda', 'service_orders', 'created_at', ''],
  ['tabs', 'Comandas e mesas', 'tabs', 'opened_at', ''],
  ['plans', 'Mensalidades dos clientes', 'customer_plan_charges', 'created_at', ''],
  ['chat', 'Chat da equipe', 'chat_messages', 'created_at', '', 'SELECT c.company_id, m.created_at FROM chat_messages m JOIN chat_channels c ON c.id=m.channel_id WHERE c.scope=\'company\''],
  ['accounting', 'Área do contador', 'acc_documents', 'created_at', ''],
  ['support', 'Chamados de suporte', 'support_tickets', 'created_at', ''],
];

module.exports = function register(router) {
  // ================= A1 TAREFAS DA EQUIPE =================
  router.get('/tasks', async (req, res) => {
    const q = parse(z.object({ view: z.enum(['mine', 'all', 'done']).default('mine'), company_id: z.coerce.number().int().optional() }), req.query);
    const w = []; const p = [];
    if (q.view === 'done') w.push("t.status='done' AND t.done_at > now() - interval '60 days'"); else w.push("t.status='open'");
    if (q.view === 'mine') { p.push(req.user.id); w.push(`(t.assigned_to=$${p.length} OR (t.assigned_to IS NULL AND t.created_by=$${p.length}))`); }
    if (q.company_id) { p.push(q.company_id); w.push(`t.company_id=$${p.length}`); }
    const rows = (await db.query(`SELECT t.*, a.name AS assigned_name, cb.name AS created_by_name, c.trade_name AS company FROM admin_tasks t
      LEFT JOIN users a ON a.id=t.assigned_to LEFT JOIN users cb ON cb.id=t.created_by LEFT JOIN companies c ON c.id=t.company_id
      WHERE ${w.join(' AND ')} ORDER BY t.status, t.due_at ASC NULLS LAST, t.id DESC LIMIT 500`, p)).rows;
    const team = (await db.query("SELECT id, name FROM users WHERE role='admin' AND status='active' ORDER BY name")).rows;
    const counts = (await db.query(`SELECT count(*) FILTER (WHERE assigned_to=$1 OR (assigned_to IS NULL AND created_by=$1))::int AS mine, count(*)::int AS all,
      count(*) FILTER (WHERE due_at < now())::int AS late FROM admin_tasks WHERE status='open'`, [req.user.id])).rows[0];
    res.json({ rows, team, counts });
  });
  const taskSchema = z.object({ title: z.string().trim().min(2).max(200), notes: opt(), due_at: z.string().max(40).optional().nullable().transform((v) => v || null), assigned_to: z.coerce.number().int().optional().nullable(), company_id: z.coerce.number().int().optional().nullable() });
  const taskCheck = async (d) => {
    if (d.assigned_to && !(await db.query("SELECT 1 FROM users WHERE id=$1 AND role='admin' AND status='active'", [d.assigned_to])).rowCount) throw new HttpError(400, 'Responsável inválido');
    if (d.company_id && !(await db.query('SELECT 1 FROM companies WHERE id=$1', [d.company_id])).rowCount) throw new HttpError(400, 'Cliente inválido');
    if (d.due_at && Number.isNaN(Date.parse(d.due_at))) throw new HttpError(400, 'Data inválida');
  };
  router.post('/tasks', async (req, res) => {
    const d = parse(taskSchema, req.body); await taskCheck(d);
    const t = (await db.query('INSERT INTO admin_tasks (title, notes, due_at, assigned_to, company_id, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [d.title, d.notes, d.due_at, d.assigned_to || null, d.company_id || null, req.user.id])).rows[0];
    if (t.assigned_to && Number(t.assigned_to) !== Number(req.user.id)) await db.query("INSERT INTO notifications (user_id, kind, title, body) VALUES ($1,'admin_task',$2,$3)", [t.assigned_to, `✅ Nova tarefa: ${t.title}`.slice(0, 200), `${req.user.name} passou esta tarefa para você${t.due_at ? '' : '.'}`]);
    await audit({ req, action: 'admin_task.created', entity: 'admin_tasks', entityId: t.id });
    res.status(201).json(t);
  });
  router.put('/tasks/:id', async (req, res) => {
    const d = parse(taskSchema, req.body); await taskCheck(d);
    const cur = (await db.query('SELECT * FROM admin_tasks WHERE id=$1', [req.params.id])).rows[0];
    if (!cur) throw new HttpError(404, 'Tarefa não encontrada');
    const t = (await db.query('UPDATE admin_tasks SET title=$2, notes=$3, due_at=$4, assigned_to=$5, company_id=$6, reminded_at=CASE WHEN $4::timestamptz IS DISTINCT FROM due_at THEN NULL ELSE reminded_at END WHERE id=$1 RETURNING *', [cur.id, d.title, d.notes, d.due_at, d.assigned_to || null, d.company_id || null])).rows[0];
    if (t.assigned_to && Number(t.assigned_to) !== Number(cur.assigned_to || 0) && Number(t.assigned_to) !== Number(req.user.id)) await db.query("INSERT INTO notifications (user_id, kind, title, body) VALUES ($1,'admin_task',$2,$3)", [t.assigned_to, `✅ Tarefa para você: ${t.title}`.slice(0, 200), `Passada por ${req.user.name}.`]);
    res.json(t);
  });
  router.post('/tasks/:id/done', async (req, res) => {
    const d = parse(z.object({ done: z.boolean().default(true) }), req.body || {});
    const r = await db.query(`UPDATE admin_tasks SET status=$2, done_at=CASE WHEN $2='done' THEN now() END, done_by=CASE WHEN $2='done' THEN $3::bigint END WHERE id=$1 RETURNING *`, [req.params.id, d.done ? 'done' : 'open', req.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'Tarefa não encontrada');
    res.json(r.rows[0]);
  });
  router.delete('/tasks/:id', async (req, res) => {
    const t = (await db.query('SELECT * FROM admin_tasks WHERE id=$1', [req.params.id])).rows[0];
    if (!t) throw new HttpError(404, 'Tarefa não encontrada');
    if (Number(t.created_by) !== Number(req.user.id) && (req.user.admin_profile || 'full') !== 'full') throw new HttpError(403, 'Só quem criou pode apagar');
    await db.query('DELETE FROM admin_tasks WHERE id=$1', [t.id]);
    await audit({ req, action: 'admin_task.deleted', entity: 'admin_tasks', entityId: t.id, data: { title: t.title } });
    res.json({ ok: true });
  });

  // ================= A2 USO POR FUNCAO =================
  const activeCompanies = `SELECT c.id FROM companies c JOIN subscriptions s ON s.company_id=c.id AND s.status IN ('trial','active','expiring','overdue') WHERE NOT c.is_demo`;
  const featSql = (f) => {
    const [, , table, col, extra, custom] = f;
    return custom ? `(${custom}) t WHERE t.created_at >= now() - make_interval(days => $1)` : `${table} t WHERE t.${col} >= now() - make_interval(days => $1) ${extra}`;
  };
  const existing = async () => {
    const r = (await db.query('SELECT relname FROM pg_class WHERE relkind=\'r\' AND relname = ANY($1)', [FEATURES.map((f) => f[2])])).rows.map((x) => x.relname);
    return FEATURES.filter((f) => r.includes(f[2]));
  };
  router.get('/usage', async (req, res) => {
    const days = parse(z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }), req.query).days;
    const total = Number((await db.query(`SELECT count(*) AS n FROM (${activeCompanies}) a`)).rows[0].n);
    const rows = [];
    for (const f of await existing()) {
      const r = (await db.query(`SELECT count(DISTINCT t.company_id)::int AS companies, count(*)::int AS events FROM ${featSql(f)} AND t.company_id IN (${activeCompanies})`, [days])).rows[0];
      rows.push({ key: f[0], label: f[1], companies: r.companies, events: r.events, pct: total ? round2(r.companies / total * 100) : 0 });
    }
    rows.sort((a, b) => b.companies - a.companies);
    res.json({ days, active_companies: total, rows });
  });
  router.get('/usage/:key/non-users', async (req, res) => {
    const f = (await existing()).find((x) => x[0] === req.params.key);
    if (!f) throw new HttpError(404, 'Função não encontrada');
    const days = parse(z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }), req.query).days;
    res.json((await db.query(`SELECT c.id, c.trade_name, COALESCE(c.owner_whatsapp, c.whatsapp, c.phone) AS phone, c.owner_email AS email, p.name AS plan
      FROM companies c JOIN subscriptions s ON s.company_id=c.id AND s.status IN ('trial','active','expiring','overdue') JOIN plans p ON p.id=s.plan_id
      WHERE NOT c.is_demo AND c.id NOT IN (SELECT DISTINCT t.company_id FROM ${featSql(f)}) ORDER BY c.trade_name LIMIT 1000`, [days])).rows);
  });

  // ================= A3 PREVISAO DO PROXIMO MES =================
  router.get('/forecast', async (_req, res) => {
    const t = localDay();
    const [y, m] = t.split('-').map(Number);
    const from = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`;
    const months = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
    const subs = (await db.query(`SELECT s.id, s.company_id, s.price, s.discount, s.billing_cycle, s.status, s.current_period_end::text AS end, s.reseller_id, c.trade_name, p.name AS plan
      FROM subscriptions s JOIN companies c ON c.id=s.company_id JOIN plans p ON p.id=s.plan_id WHERE s.status IN ('trial','active','expiring','overdue') AND NOT c.is_demo`)).rows;
    const mrr = round2(subs.filter((s) => s.status !== 'trial').reduce((a, s) => a + (Number(s.price) - Number(s.discount)) / months[s.billing_cycle], 0));
    // historico de pontualidade (ultimos 6 meses)
    const hist = new Map((await db.query(`SELECT company_id, count(*)::int AS n, count(*) FILTER (WHERE status='confirmed' AND paid_at::date > due_date + 5)::int AS late,
        count(*) FILTER (WHERE status IN ('pending','failed') AND due_date < $1)::int AS open_late
      FROM subscription_payments WHERE due_date >= $1::date - 180 AND kind IN ('subscription','split') GROUP BY 1`, [t])).rows.map((r) => [Number(r.company_id), r]));
    const risk = (cid) => { const h = hist.get(Number(cid)); if (!h) return 0.1; return Math.min(0.9, (h.open_late ? 0.5 : 0) + (h.n ? (h.late / h.n) * 0.4 : 0) + 0.03); };
    const pending = (await db.query(`SELECT sp.id, sp.company_id, sp.amount, sp.due_date::text AS due, COALESCE(sp.commission_base, sp.amount) AS base, sp.subscription_id FROM subscription_payments sp JOIN companies c ON c.id=sp.company_id
      WHERE sp.status IN ('pending','failed') AND sp.due_date >= $1 AND sp.due_date < $1::date + interval '1 month' AND NOT c.is_demo`, [from])).rows;
    const withInvoice = new Set(pending.map((p) => Number(p.subscription_id)));
    const items = pending.map((p) => ({ company_id: p.company_id, amount: Number(p.amount), base: Number(p.base), source: 'fatura gerada', due: p.due }));
    const nextTo = (() => { const [a, b] = from.split('-').map(Number); return `${b === 12 ? a + 1 : a}-${String(b === 12 ? 1 : b + 1).padStart(2, '0')}-01`; })();
    for (const s of subs) if (s.end >= from && s.end < nextTo && !withInvoice.has(Number(s.id))) items.push({ company_id: s.company_id, amount: round2(Number(s.price) - Number(s.discount)), base: round2(Number(s.price) - Number(s.discount)), source: s.status === 'trial' ? 'fim do teste' : 'renovação', due: s.end });
    const byCo = new Map(subs.map((s) => [Number(s.company_id), s]));
    const rule = (await db.query('SELECT * FROM commission_rules WHERE active ORDER BY id DESC LIMIT 1')).rows[0] || { recurring_pct: 20 };
    let expected = 0, atRisk = 0, commissions = 0;
    const detailed = items.map((i) => {
      const s = byCo.get(Number(i.company_id)); const r = i.source === 'fim do teste' ? 0.6 : risk(i.company_id);
      expected += i.amount * (1 - r); atRisk += i.amount * r;
      if (s?.reseller_id) commissions += i.base * (1 - r) * Number(rule.recurring_pct) / 100;
      return { ...i, trade_name: s?.trade_name || '', plan: s?.plan || '', risk: Math.round(r * 100) };
    }).sort((a, b) => b.risk * b.amount - a.risk * a.amount);
    const toPay = (await db.query(`SELECT COALESCE(sum(amount),0) AS v FROM commissions WHERE status IN ('pending','available') AND release_at < $1::date + interval '1 month'`, [from])).rows[0].v;
    const gross = round2(items.reduce((a, i) => a + i.amount, 0));
    res.json({ month: from.slice(0, 7), mrr, gross, expected: round2(expected), at_risk: round2(atRisk), commissions_new: round2(commissions), commissions_to_pay: round2(toPay),
      net: round2(expected - commissions), trials_ending: items.filter((i) => i.source === 'fim do teste').length, items: detailed.slice(0, 300),
      note: 'Estimativa: risco calculado pelo histórico de pagamentos dos últimos 6 meses (atrasos e faturas em aberto). Testes grátis consideram 40% de conversão.' });
  });

  // ================= A4 ARTIGO SUGERIDO NO CHAMADO =================
  router.get('/tickets/:id/help', async (req, res) => {
    const t = (await db.query('SELECT subject FROM support_tickets WHERE id=$1', [req.params.id])).rows[0];
    if (!t) throw new HttpError(404, 'Chamado não encontrado');
    const msgs = (await db.query('SELECT body FROM support_messages WHERE ticket_id=$1 AND NOT from_admin ORDER BY id LIMIT 5', [req.params.id])).rows.map((x) => x.body).join(' ');
    res.json(help.suggest(`${t.subject} ${t.subject} ${msgs}`, 3));
  });

  // ================= A5 SEGURANCA =================
  router.get('/security', async (req, res) => {
    fullOnly(req);
    const p = await policy.get();
    const no2fa = (await db.query(`SELECT CASE WHEN u.role IN ('owner','manager','finance','reseller','accountant','admin') THEN u.role ELSE 'staff' END AS k, count(*)::int AS total,
        count(*) FILTER (WHERE NOT u.totp_enabled AND NOT EXISTS (SELECT 1 FROM webauthn_credentials w WHERE w.user_id=u.id))::int AS without
      FROM users u WHERE u.status='active' GROUP BY 1`)).rows;
    const recent = (await db.query(`SELECT a.created_at, a.email, a.success, a.reason, a.ip, a.user_agent FROM access_logs a WHERE a.created_at > now() - interval '7 days' AND (NOT a.success OR a.reason IS NOT NULL) ORDER BY a.id DESC LIMIT 100`)).rows;
    const fails = (await db.query(`SELECT ip, count(*)::int AS n, max(created_at) AS last FROM access_logs WHERE NOT success AND created_at > now() - interval '24 hours' GROUP BY ip HAVING count(*) >= 5 ORDER BY n DESC LIMIT 20`)).rows;
    const devices = (await db.query(`SELECT d.label, d.ip, d.first_seen, u.email FROM user_known_devices d JOIN users u ON u.id=d.user_id WHERE d.first_seen > now() - interval '7 days' ORDER BY d.first_seen DESC LIMIT 50`)).rows;
    res.json({ policy: p, no2fa, recent, fails, devices });
  });
  router.put('/security', async (req, res) => {
    fullOnly(req);
    const b = z.boolean();
    const d = parse(z.object({ require_2fa: z.object({ owner: b, manager: b, finance: b, reseller: b, accountant: b, staff: b }), new_device_alert: b }), req.body);
    await db.query("INSERT INTO system_settings (key, value) VALUES ('security',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify(d)]);
    policy.reset();
    await audit({ req, action: 'security.policy_updated', entity: 'system_settings', entityId: 'security', data: d });
    res.json({ ok: true });
  });

  // ================= A6 NFS-e DAS MENSALIDADES =================
  router.get('/nfse', async (_req, res) => {
    const s = await nfse.settings();
    const list = (await db.query(`SELECT i.*, c.trade_name FROM platform_invoices i JOIN companies c ON c.id=i.company_id ORDER BY i.id DESC LIMIT 300`)).rows;
    const { token, ...rest } = s;
    res.json({ settings: { ...rest, has_token: Boolean(token) }, missing: nfse.ready(s), invoices: list });
  });
  router.put('/nfse', async (req, res) => {
    fullOnly(req);
    const d = parse(z.object({
      enabled: z.boolean(), environment: z.enum(['homologacao', 'producao']), token: z.string().trim().min(10).max(200).optional().or(z.literal('')),
      cnpj: z.string().trim().max(20), inscricao_municipal: z.string().trim().max(30), codigo_municipio: z.string().trim().regex(/^\d{7}$/, 'Código IBGE com 7 dígitos').or(z.literal('')),
      item_lista_servico: z.string().trim().max(10), codigo_tributario_municipio: z.string().trim().max(20).optional().default(''), aliquota: z.coerce.number().min(0).max(10), discriminacao: z.string().trim().min(10).max(1000),
    }), req.body);
    const cur = await nfse.settings();
    if (d.token) await db.query("INSERT INTO system_settings (key, value) VALUES ('nfse_token',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify({ enc: sec.encrypt(d.token) })]);
    const next = { ...d, token: undefined, enabled_at: d.enabled ? (cur.enabled && cur.enabled_at ? cur.enabled_at : new Date().toISOString()) : null };
    delete next.token;
    if (d.enabled) { const miss = nfse.ready({ ...next, token: d.token || cur.token }); if (miss.length) throw new HttpError(400, 'Para ligar a emissão, preencha: ' + miss.join(', ')); }
    await db.query("INSERT INTO system_settings (key, value) VALUES ('nfse',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify(next)]);
    await audit({ req, action: 'nfse.settings_updated', entity: 'system_settings', entityId: 'nfse', data: { enabled: d.enabled, environment: d.environment, token_changed: Boolean(d.token) } });
    res.json({ ok: true });
  });
  router.post('/nfse/run', async (_req, res) => res.json(await nfse.run()));
  router.post('/nfse/:id/retry', async (req, res) => {
    const inv = (await db.query('SELECT * FROM platform_invoices WHERE id=$1', [req.params.id])).rows[0];
    if (!inv) throw new HttpError(404, 'Nota não encontrada');
    if (!['error', 'processing'].includes(inv.status)) throw new HttpError(409, 'Esta nota não precisa ser reenviada');
    res.json(inv.status === 'processing' ? await nfse.refresh(inv) : await nfse.emit(inv));
  });
  router.post('/nfse/:id/cancel', async (req, res) => {
    fullOnly(req);
    const d = parse(z.object({ reason: z.string().trim().min(15, 'A justificativa precisa ter ao menos 15 caracteres').max(255) }), req.body);
    const inv = (await db.query('SELECT * FROM platform_invoices WHERE id=$1', [req.params.id])).rows[0];
    if (!inv) throw new HttpError(404, 'Nota não encontrada');
    if (inv.status !== 'authorized') throw new HttpError(409, 'Só é possível cancelar nota autorizada');
    try { res.json(await nfse.cancel(inv, d.reason)); } catch (e) { throw new HttpError(502, e.message); }
    await audit({ req, action: 'nfse.cancelled', entity: 'platform_invoices', entityId: inv.id, data: { reason: d.reason } });
  });
};

/** Lembra o responsavel quando a tarefa vence (sino e celular). */
async function taskReminders() {
  const due = (await db.query(`UPDATE admin_tasks SET reminded_at=now() WHERE status='open' AND due_at IS NOT NULL AND due_at <= now() + interval '10 minutes' AND reminded_at IS NULL RETURNING *`)).rows;
  for (const t of due) await db.query("INSERT INTO notifications (user_id, kind, title, body) VALUES ($1,'admin_task',$2,$3)", [t.assigned_to || t.created_by, `⏰ Tarefa: ${t.title}`.slice(0, 200), t.notes ? t.notes.slice(0, 200) : 'Chegou a hora desta tarefa.']);
  return due.length;
}
module.exports.taskReminders = taskReminders;
module.exports.FEATURES = FEATURES;
