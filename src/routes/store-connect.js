// Integracoes automaticas da loja: WhatsApp (API oficial), maquininha Point do Mercado Pago, pedidos do iFood,
// pesquisa de satisfacao (comprovante com nota de 0 a 10), agenda no Google Agenda (.ics) e assistente com IA.
const { z } = require('zod');
const crypto = require('crypto');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const storeSettings = require('../lib/storeSettings');
const integ = require('../lib/integrations');
const wa = require('../services/whatsapp');
const { localDay } = require('../lib/day');

const MP_API = () => process.env.MP_API_URL || 'https://api.mercadopago.com';
const APP_URL = () => (process.env.APP_URL || '').replace(/\/$/, '');
const hasPerm = (u, p) => u.role === 'owner' || (u.permissions || []).includes(p);
const need = (req, p) => { if (!hasPerm(req.user, p)) throw new HttpError(403, 'Sem permissão para esta ação'); };
const manager = (req) => { if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente pode alterar as integrações'); };
const token = (n = 24) => crypto.randomBytes(n).toString('base64url').slice(0, n);
const receiptUrl = (t) => `${APP_URL()}/c/${t}`;
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// ---------------- Mercado Pago da loja (mesmo token do Pix automatico) ----------------
async function mp(companyId, method, path, body, extraHeaders = {}) {
  const enc = (await db.query('SELECT mp_access_token_enc FROM companies WHERE id=$1', [companyId])).rows[0]?.mp_access_token_enc;
  if (!enc) throw new HttpError(400, 'Cadastre o Access Token do Mercado Pago da loja em Configurações → Pix automático para usar a maquininha.', { code: 'MP_NOT_CONFIGURED' });
  let r;
  try {
    r = await fetch(MP_API() + path, { method, headers: { Authorization: 'Bearer ' + sec.decrypt(enc), 'Content-Type': 'application/json', ...extraHeaders }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw new HttpError(502, 'Não foi possível falar com o Mercado Pago: ' + e.message); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, 'Mercado Pago: ' + (data.message || data.errors?.[0]?.message || data.error || 'HTTP ' + r.status));
  return data;
}
// Status da order (Orders API) -> status interno
function pointStatus(o) {
  const pay = o.transactions?.payments?.[0] || {};
  if (o.status === 'processed' || ['processed', 'approved', 'accredited'].includes(pay.status)) return 'approved';
  if (['canceled', 'cancelled', 'expired', 'failed', 'refunded'].includes(o.status)) return 'cancelled';
  if (['rejected', 'canceled', 'cancelled', 'failed'].includes(pay.status)) return 'cancelled';
  return 'pending';
}

// ---------------- depois da venda ----------------
/** Comprovante com link da avaliacao pelo WhatsApp, se a loja ligou o aviso e o cliente tem celular. Nunca falha a venda. */
function afterSale(companyId, saleId) {
  setImmediate(async () => {
    try {
      const s = (await db.query(`SELECT s.id, s.total, s.survey_token, c.name, COALESCE(c.whatsapp, c.phone) AS phone, co.trade_name FROM sales s
        JOIN companies co ON co.id=s.company_id LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=$1 AND s.company_id=$2`, [saleId, companyId])).rows[0];
      if (!s?.phone || !s.survey_token) return;
      await wa.send(companyId, 'receipt', s.phone, [wa.first(s.name), s.trade_name, wa.brl(s.total), receiptUrl(s.survey_token)], `sale:${s.id}`);
    } catch (e) { console.error('[whatsapp] comprovante', e.message); }
  });
}
/** "Seu carro/aparelho/pet esta pronto" quando a OS passa para Pronto. */
function notifyReady(companyId, orderId) {
  setImmediate(async () => {
    try {
      const o = (await db.query(`SELECT o.id, o.title, o.equipment, COALESCE(o.customer_name, c.name) AS name, COALESCE(o.phone, c.whatsapp, c.phone) AS phone, a.name AS asset, co.trade_name
        FROM service_orders o JOIN companies co ON co.id=o.company_id LEFT JOIN customers c ON c.id=o.customer_id LEFT JOIN customer_assets a ON a.id=o.asset_id WHERE o.id=$1 AND o.company_id=$2`, [orderId, companyId])).rows[0];
      if (!o?.phone) return;
      const what = String(o.asset || o.equipment || o.title || 'Seu serviço').replace(/\s*\(exemplo\)/i, '');
      await wa.send(companyId, 'ready', o.phone, [wa.first(o.name), what, o.trade_name], `ready:${o.id}`);
    } catch (e) { console.error('[whatsapp] pronto', e.message); }
  });
}
/** Lembrete diario das parcelas do crediario (fiado) que vencem em N dias e no dia. */
async function creditReminders(day = localDay()) {
  const out = { sent: 0 };
  const stores = (await db.query("SELECT id FROM companies WHERE wa_token_enc IS NOT NULL AND (settings->'whatsapp'->>'enabled')::boolean IS TRUE AND (settings->'whatsapp'->'events'->'credit'->>'on')::boolean IS TRUE AND status NOT IN ('cancelled','deleted')")).rows;
  for (const st of stores) {
    const cfg = await storeSettings.get(st.id);
    const before = Math.min(Math.max(Number(cfg.whatsapp.events.credit.days_before) || 0, 0), 15);
    const rows = (await db.query(`SELECT ar.id, ar.amount, ar.due_date::text AS due, c.name, COALESCE(c.whatsapp, c.phone) AS phone, co.trade_name FROM accounts_receivable ar
      JOIN customers c ON c.id=ar.customer_id JOIN companies co ON co.id=ar.company_id
      WHERE ar.company_id=$1 AND ar.status='open' AND ar.due_date IN ($2::date, $3::date) LIMIT 300`, [st.id, day, addDays(day, before)])).rows;
    for (const r of rows) if ((await wa.send(st.id, 'credit', r.phone, [wa.first(r.name), r.trade_name, wa.brl(r.amount), wa.dmy(r.due)], `credit:${r.id}:${r.due === day ? 'today' : 'before'}`)).status === 'sent') out.sent++;
  }
  return out;
}

function storeRoutes(router, { cid }) {
  // ================= VISAO GERAL =================
  router.get('/connect/status', async (req, res) => {
    const s = await storeSettings.get(cid(req));
    const co = (await db.query('SELECT wa_token_enc IS NOT NULL AS wa, mp_access_token_enc IS NOT NULL AS mp, ifood_merchant_id, calendar_token, business_type FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const ai = require('../services/ai');
    await integ.load();
    res.json({
      whatsapp: { ...s.whatsapp, token_configured: co.wa, events_info: wa.EVENTS },
      point: { ...s.point, mp_configured: co.mp },
      ifood: { ...s.ifood, merchant_id: co.ifood_merchant_id || '', platform_ready: require('../services/ifood').configured() },
      survey: s.survey,
      calendar: { enabled: Boolean(s.calendar.enabled && co.calendar_token), url: co.calendar_token ? `${APP_URL()}/agenda/${co.calendar_token}.ics` : '' },
      ai: { enabled: ai.enabled(), used: await ai.usedToday(cid(req)), limit: ai.DAILY_LIMIT() },
      can_edit: ['owner', 'manager'].includes(req.user.role),
    });
  });

  // ================= WHATSAPP =================
  const evSchema = z.object({ on: z.boolean(), template: z.string().trim().max(512).regex(/^[a-z0-9_]*$/, 'Nome do modelo: só letras minúsculas, números e _').default('') });
  router.put('/connect/whatsapp', async (req, res) => {
    manager(req);
    const d = parse(z.object({
      enabled: z.boolean(), phone_number_id: z.string().trim().regex(/^\d{5,30}$/, 'ID do número inválido (só números)').or(z.literal('')),
      token: z.string().trim().min(20).max(1000).optional().nullable(), language: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default('pt_BR'),
      events: z.object({ receipt: evSchema, ready: evSchema, plan: evSchema, credit: evSchema.extend({ days_before: z.coerce.number().int().min(0).max(15).default(1) }), delivery: evSchema.default({ on: false, template: '' }), monthly: evSchema.default({ on: false, template: '' }) }),
    }), req.body);
    if (d.enabled && !d.phone_number_id) throw new HttpError(400, 'Informe o ID do número do WhatsApp');
    let phone = null;
    if (d.token) {
      if (!d.phone_number_id) throw new HttpError(400, 'Informe o ID do número junto com o token');
      try { phone = await wa.verify(d.token, d.phone_number_id); } catch (e) { throw new HttpError(400, e.message); }
      await db.query('UPDATE companies SET wa_token_enc=$2 WHERE id=$1', [cid(req), sec.encrypt(d.token)]);
    } else if (d.enabled && !(await db.query('SELECT wa_token_enc FROM companies WHERE id=$1', [cid(req)])).rows[0].wa_token_enc) throw new HttpError(400, 'Informe o token de acesso do WhatsApp');
    for (const [k, ev] of Object.entries(d.events)) if (ev.on && !ev.template) throw new HttpError(400, `Informe o nome do modelo aprovado para "${wa.EVENTS[k].label}"`);
    const s = await storeSettings.patch(cid(req), { whatsapp: { enabled: d.enabled, phone_number_id: d.phone_number_id, language: d.language, ...(phone ? { phone: phone.phone } : {}), events: d.events } });
    await audit({ req, action: 'store.whatsapp_configured', entity: 'companies', entityId: cid(req), data: { enabled: d.enabled, events: Object.keys(d.events).filter((k) => d.events[k].on) } });
    res.json({ whatsapp: s.whatsapp, verified: phone });
  });
  router.delete('/connect/whatsapp', async (req, res) => {
    manager(req);
    await db.query('UPDATE companies SET wa_token_enc=NULL WHERE id=$1', [cid(req)]);
    await storeSettings.patch(cid(req), { whatsapp: { enabled: false } });
    await audit({ req, action: 'store.whatsapp_removed', entity: 'companies', entityId: cid(req) });
    res.json({ ok: true });
  });
  router.post('/connect/whatsapp/test', async (req, res) => {
    manager(req);
    const d = parse(z.object({ phone: z.string().trim().min(10).max(20), template: z.string().trim().max(512).regex(/^[a-z0-9_]*$/).optional() }), req.body);
    try { res.json(await wa.test(cid(req), d.phone, d.template || undefined)); } catch (e) { throw new HttpError(400, e.message); }
  });
  router.get('/connect/whatsapp/log', async (req, res) => {
    manager(req);
    res.json((await db.query('SELECT id, event, to_phone, status, error, created_at FROM wa_messages WHERE company_id=$1 ORDER BY id DESC LIMIT 100', [cid(req)])).rows);
  });

  // ================= MAQUININHA POINT =================
  router.get('/point/terminals', async (req, res) => {
    manager(req);
    const d = await mp(cid(req), 'GET', '/terminals/v1/list?limit=50');
    const list = d.data?.terminals || d.terminals || d.results || [];
    res.json(list.map((t) => ({ id: t.id, operating_mode: t.operating_mode || '', pos_id: t.pos_id || null, store_id: t.store_id || null })));
  });
  router.put('/connect/point', async (req, res) => {
    manager(req);
    const d = parse(z.object({ enabled: z.boolean(), terminal_id: z.string().trim().max(120).default(''), terminal_name: z.string().trim().max(60).default(''), print: z.boolean().default(true) }), req.body);
    if (d.enabled && !d.terminal_id) throw new HttpError(400, 'Escolha a maquininha');
    const s = await storeSettings.patch(cid(req), { point: d });
    await audit({ req, action: 'store.point_configured', entity: 'companies', entityId: cid(req), data: { enabled: d.enabled, terminal: d.terminal_id } });
    res.json({ point: s.point });
  });
  const loadPoint = async (req, id) => {
    const po = (await db.query('SELECT * FROM point_orders WHERE id=$1 AND company_id=$2', [id, cid(req)])).rows[0];
    if (!po) throw new HttpError(404, 'Cobrança da maquininha não encontrada');
    return po;
  };
  router.post('/point/orders', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ client_uuid: z.string().uuid(), amount: z.coerce.number().positive().max(1000000), method: z.enum(['debit', 'credit']), installments: z.coerce.number().int().min(1).max(12).default(1) }), req.body);
    const cfg = (await storeSettings.get(cid(req))).point;
    if (!cfg.enabled || !cfg.terminal_id) throw new HttpError(400, 'Maquininha não configurada. Configure em Integrações.', { code: 'POINT_NOT_CONFIGURED' });
    const amount = round2(d.amount);
    const ex = (await db.query('SELECT * FROM point_orders WHERE company_id=$1 AND client_uuid=$2', [cid(req), d.client_uuid])).rows[0];
    if (ex) { if (round2(ex.amount) === amount && ex.method === d.method) return res.json(ex); throw new HttpError(409, 'Cobrança já enviada com outro valor; gere uma nova'); }
    const body = {
      type: 'point', external_reference: `pdv-${cid(req)}-${d.client_uuid.replace(/-/g, '').slice(0, 24)}`, expiration_time: 'PT10M',
      transactions: { payments: [{ amount: amount.toFixed(2) }] },
      config: { point: { terminal_id: cfg.terminal_id, print_on_terminal: cfg.print ? 'seller_ticket' : 'no_ticket' }, payment_method: { default_type: d.method === 'debit' ? 'debit_card' : 'credit_card', ...(d.method === 'credit' && d.installments > 1 ? { default_installments: d.installments, installments_cost: 'seller' } : {}) } },
      description: 'Venda no PDV',
    };
    const o = await mp(cid(req), 'POST', '/v1/orders', body, { 'X-Idempotency-Key': d.client_uuid });
    const row = (await db.query(`INSERT INTO point_orders (company_id, client_uuid, terminal_id, method, installments, amount, mp_order_id, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [cid(req), d.client_uuid, cfg.terminal_id, d.method, d.installments, amount, String(o.id), pointStatus(o), req.user.id])).rows[0];
    await audit({ req, action: 'point.order_created', entity: 'point_orders', entityId: row.id, data: { amount, method: d.method, mp: o.id } });
    res.status(201).json(row);
  });
  router.get('/point/orders/:id', async (req, res) => {
    need(req, 'sales.create');
    let po = await loadPoint(req, req.params.id);
    if (po.status === 'pending' && po.mp_order_id) {
      const o = await mp(cid(req), 'GET', `/v1/orders/${encodeURIComponent(po.mp_order_id)}`);
      const st = pointStatus(o);
      const paid = Number(o.transactions?.payments?.[0]?.paid_amount || o.transactions?.payments?.[0]?.amount || o.total_paid_amount || po.amount);
      if (st === 'approved' && round2(paid) !== round2(po.amount)) throw new HttpError(409, 'Valor aprovado diferente da cobrança');
      if (st !== po.status) po = (await db.query("UPDATE point_orders SET status=$2, detail=$3, approved_at=CASE WHEN $2='approved' THEN now() END WHERE id=$1 RETURNING *", [po.id, st, o.status_detail || o.status || null])).rows[0];
      else po.detail = o.status;
    }
    res.json(po);
  });
  router.post('/point/orders/:id/cancel', async (req, res) => {
    need(req, 'sales.create');
    const po = await loadPoint(req, req.params.id);
    if (po.status !== 'pending') return res.json(po);
    await mp(cid(req), 'POST', `/v1/orders/${encodeURIComponent(po.mp_order_id)}/cancel`, null, { 'X-Idempotency-Key': crypto.randomUUID(), 'x-allow-cancelable-status': 'at_terminal' }).catch(() => null);
    res.json((await db.query("UPDATE point_orders SET status='cancelled' WHERE id=$1 AND status='pending' RETURNING *", [po.id])).rows[0] || po);
  });

  // ================= IFOOD =================
  router.put('/connect/ifood', async (req, res) => {
    manager(req);
    const d = parse(z.object({ enabled: z.boolean(), merchant_id: z.string().trim().max(80).regex(/^[A-Za-z0-9-]*$/, 'ID da loja no iFood inválido').default(''), auto_confirm: z.boolean().default(true) }), req.body);
    const ifood = require('../services/ifood');
    await integ.load();
    let info = null;
    if (d.enabled) {
      if (!d.merchant_id) throw new HttpError(400, 'Informe o ID da loja no iFood');
      if (!ifood.configured()) throw new HttpError(400, 'A integração com o iFood ainda não foi liberada pelo ARCA. Fale com o suporte.');
      try { info = await ifood.checkMerchant(d.merchant_id); } catch (e) { throw new HttpError(400, `${e.message}. Confira o ID e se o aplicativo ARCA foi autorizado no Portal do Parceiro iFood.`); }
    }
    await db.query('UPDATE companies SET ifood_merchant_id=$2 WHERE id=$1', [cid(req), d.merchant_id || null]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Esta loja do iFood já está ligada a outra conta'); throw e; });
    const s = await storeSettings.patch(cid(req), { ifood: { enabled: d.enabled, auto_confirm: d.auto_confirm } });
    if (d.enabled && !s.tables.enabled) await storeSettings.patch(cid(req), { tables: { enabled: true, kitchen: true } });
    await audit({ req, action: 'store.ifood_configured', entity: 'companies', entityId: cid(req), data: { enabled: d.enabled, merchant: d.merchant_id } });
    res.json({ ifood: s.ifood, merchant: info });
  });
  router.get('/ifood/orders', async (req, res) => {
    need(req, 'sales.create');
    res.json((await db.query(`SELECT o.id, o.ifood_id, o.display_id, o.order_type, o.customer, o.total, o.status, o.tab_id, o.created_at, t.status AS tab_status
      FROM ifood_orders o LEFT JOIN tabs t ON t.id=o.tab_id WHERE o.company_id=$1 ORDER BY o.id DESC LIMIT 100`, [cid(req)])).rows);
  });
  router.post('/ifood/orders/:id/:action', async (req, res) => {
    need(req, 'sales.create');
    const map = { confirm: 'confirmed', start: 'preparing', ready: 'ready', dispatch: 'dispatched' };
    if (!map[req.params.action]) throw new HttpError(404, 'Ação inválida');
    const o = (await db.query('SELECT * FROM ifood_orders WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!o) throw new HttpError(404, 'Pedido não encontrado');
    try { await require('../services/ifood').action(o.ifood_id, req.params.action); } catch (e) { throw new HttpError(502, e.message); }
    res.json((await db.query('UPDATE ifood_orders SET status=$2, updated_at=now() WHERE id=$1 RETURNING *', [o.id, map[req.params.action]])).rows[0]);
  });

  // ================= PESQUISA DE SATISFACAO =================
  router.put('/connect/survey', async (req, res) => {
    manager(req);
    const d = parse(z.object({ enabled: z.boolean() }), req.body);
    res.json({ survey: (await storeSettings.patch(cid(req), { survey: d })).survey });
  });
  router.get('/sales/:id/receipt-link', async (req, res) => {
    need(req, 'sales.create');
    let s = (await db.query('SELECT id, survey_token FROM sales WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!s) throw new HttpError(404, 'Venda não encontrada');
    if (!s.survey_token) s = (await db.query('UPDATE sales SET survey_token=$2 WHERE id=$1 RETURNING id, survey_token', [s.id, token()])).rows[0];
    res.json({ url: receiptUrl(s.survey_token) });
  });
  router.get('/surveys', async (req, res) => {
    if (!['owner', 'manager', 'finance'].includes(req.user.role) && !hasPerm(req.user, 'reports.view')) throw new HttpError(403, 'Sem permissão');
    const today = localDay();
    const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : addDays(today, -29);
    const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : today;
    const where = "v.company_id=$1 AND (v.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN $2 AND $3";
    const t = (await db.query(`SELECT count(*)::int AS n, avg(score) AS avg, count(*) FILTER (WHERE score>=9)::int AS promoters, count(*) FILTER (WHERE score<=6)::int AS detractors FROM sale_surveys v WHERE ${where}`, [cid(req), from, to])).rows[0];
    const sales = (await db.query("SELECT count(*)::int AS n FROM sales WHERE company_id=$1 AND status='completed' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN $2 AND $3", [cid(req), from, to])).rows[0].n;
    const bySeller = (await db.query(`SELECT COALESCE(u.name,'Sem vendedor') AS seller, count(*)::int AS n, avg(score) AS avg, count(*) FILTER (WHERE score>=9)::int AS promoters, count(*) FILTER (WHERE score<=6)::int AS detractors
      FROM sale_surveys v LEFT JOIN users u ON u.id=v.seller_id WHERE ${where} GROUP BY 1 ORDER BY 2 DESC`, [cid(req), from, to])).rows;
    const byDay = (await db.query(`SELECT (v.created_at AT TIME ZONE 'America/Sao_Paulo')::date::text AS day, count(*)::int AS n, avg(score) AS avg FROM sale_surveys v WHERE ${where} GROUP BY 1 ORDER BY 1`, [cid(req), from, to])).rows;
    const latest = (await db.query(`SELECT v.score, v.comment, v.created_at, v.sale_id, c.name AS customer, u.name AS seller FROM sale_surveys v JOIN sales s ON s.id=v.sale_id LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=v.seller_id
      WHERE ${where} ORDER BY v.id DESC LIMIT 50`, [cid(req), from, to])).rows;
    const nps = (r) => (r.n ? Math.round(((r.promoters - r.detractors) / r.n) * 100) : null);
    res.json({ from, to, total: t.n, avg: t.avg != null ? Math.round(Number(t.avg) * 10) / 10 : null, nps: nps(t), promoters: t.promoters, detractors: t.detractors, passives: t.n - t.promoters - t.detractors,
      response_rate: sales ? Math.round((t.n / sales) * 1000) / 10 : 0, sales,
      by_seller: bySeller.map((r) => ({ ...r, avg: Math.round(Number(r.avg) * 10) / 10, nps: nps(r) })), by_day: byDay.map((r) => ({ ...r, avg: Math.round(Number(r.avg) * 10) / 10 })), latest });
  });

  // ================= GOOGLE AGENDA (.ics) =================
  router.put('/connect/calendar', async (req, res) => {
    manager(req);
    const d = parse(z.object({ enabled: z.boolean(), new_link: z.boolean().optional() }), req.body);
    const co = (await db.query('SELECT calendar_token FROM companies WHERE id=$1', [cid(req)])).rows[0];
    let t = co.calendar_token;
    if (d.enabled && (!t || d.new_link)) { t = token(32); await db.query('UPDATE companies SET calendar_token=$2 WHERE id=$1', [cid(req), t]); }
    if (!d.enabled && t) { t = null; await db.query('UPDATE companies SET calendar_token=NULL WHERE id=$1', [cid(req)]); }
    await storeSettings.patch(cid(req), { calendar: { enabled: d.enabled } });
    await audit({ req, action: 'store.calendar_configured', entity: 'companies', entityId: cid(req), data: { enabled: d.enabled, new_link: Boolean(d.new_link) } });
    res.json({ enabled: d.enabled, url: t ? `${APP_URL()}/agenda/${t}.ics` : '' });
  });

  // ================= ASSISTENTE COM IA =================
  const ai = require('../services/ai');
  const storeInfo = async (id) => {
    const co = (await db.query('SELECT trade_name, business_type FROM companies WHERE id=$1', [id])).rows[0];
    const T = require('../lib/businessTypes').TYPES;
    return { trade_name: co.trade_name, business: T[co.business_type]?.label || '' };
  };
  router.post('/ai/ask', async (req, res) => {
    if (!['owner', 'manager', 'finance'].includes(req.user.role) && !hasPerm(req.user, 'reports.view')) throw new HttpError(403, 'O assistente é para o proprietário, o gerente e quem vê relatórios');
    const d = parse(z.object({ quick: z.enum(Object.keys(ai.QUICK)).optional(), question: z.string().trim().min(3).max(600).optional(), history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(6000) })).max(12).default([]) }), req.body);
    if (d.quick) {
      const answer = await ai.quick(cid(req), d.quick);
      await db.query("INSERT INTO ai_questions (company_id, user_id, question, answer, mode) VALUES ($1,$2,$3,$4,'quick')", [cid(req), req.user.id, ai.QUICK[d.quick], answer.slice(0, 8000)]);
      return res.json({ answer, mode: 'quick' });
    }
    if (!d.question) throw new HttpError(400, 'Escreva a pergunta');
    await integ.load();
    if (!ai.enabled()) throw new HttpError(400, 'As perguntas livres ainda não foram liberadas pelo ARCA. Use as perguntas prontas.', { code: 'AI_OFF' });
    if (await ai.usedToday(cid(req)) >= ai.DAILY_LIMIT()) throw new HttpError(429, `Limite de ${ai.DAILY_LIMIT()} perguntas por dia atingido. Amanhã libera de novo; as perguntas prontas continuam funcionando.`);
    let answer;
    try { answer = await ai.ask(cid(req), await storeInfo(cid(req)), d.question, d.history); } catch (e) {
      console.error('[ia]', e.status || '', e.message);
      throw new HttpError(502, e.status === 429 ? 'O assistente está muito ocupado agora. Tente de novo em um minuto.' : 'O assistente não respondeu agora. Tente de novo em instantes.');
    }
    await db.query("INSERT INTO ai_questions (company_id, user_id, question, answer, mode) VALUES ($1,$2,$3,$4,'ai')", [cid(req), req.user.id, d.question, answer.slice(0, 8000)]);
    res.json({ answer, mode: 'ai' });
  });
  router.post('/ai/describe', async (req, res) => {
    need(req, 'products.edit');
    const d = parse(z.object({ product_id: z.coerce.number().int().positive().optional(), name: z.string().trim().min(2).max(200).optional() }), req.body);
    await integ.load();
    if (!ai.enabled()) throw new HttpError(400, 'A descrição com IA ainda não foi liberada pelo ARCA.', { code: 'AI_OFF' });
    if (await ai.usedToday(cid(req)) >= ai.DAILY_LIMIT()) throw new HttpError(429, `Limite de ${ai.DAILY_LIMIT()} usos da IA por dia atingido.`);
    let p = { name: d.name };
    if (d.product_id) {
      p = (await db.query('SELECT p.name, p.unit, p.description, b.name AS brand, c.name AS category FROM products p LEFT JOIN brands b ON b.id=p.brand_id LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=$1 AND p.company_id=$2', [d.product_id, cid(req)]).catch(() => db.query('SELECT name, unit, description FROM products WHERE id=$1 AND company_id=$2', [d.product_id, cid(req)]))).rows[0];
      if (!p) throw new HttpError(404, 'Produto não encontrado');
    }
    if (!p.name) throw new HttpError(400, 'Informe o nome do produto');
    let text;
    try { text = await ai.describe(await storeInfo(cid(req)), p); } catch (e) { console.error('[ia]', e.message); throw new HttpError(502, 'Não foi possível escrever a descrição agora. Tente de novo.'); }
    await db.query("INSERT INTO ai_questions (company_id, user_id, question, answer, mode) VALUES ($1,$2,$3,$4,'describe')", [cid(req), req.user.id, 'Descrição: ' + p.name, text]);
    res.json({ description: text });
  });
}

// ================= ROTAS PUBLICAS (comprovante com avaliacao) =================
function publicRoutes(router) {
  const { rateLimit } = require('express-rate-limit');
  const lim = rateLimit({ windowMs: 15 * 60 * 1000, limit: Number(process.env.SURVEY_RATE_LIMIT || 40), standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas. Aguarde alguns minutos.' } });
  const bySaleToken = async (t) => {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(t)) throw new HttpError(404, 'Comprovante não encontrado');
    const s = (await db.query(`SELECT s.id, s.company_id, s.total, s.discount, s.change, s.status, s.created_at, s.seller_id, co.trade_name, co.cnpj, COALESCE(co.whatsapp, co.phone) AS store_phone, co.settings->'survey' AS survey, c.name AS customer
      FROM sales s JOIN companies co ON co.id=s.company_id LEFT JOIN customers c ON c.id=s.customer_id WHERE s.survey_token=$1`, [t])).rows[0];
    if (!s) throw new HttpError(404, 'Comprovante não encontrado');
    return s;
  };
  router.get('/receipt/:token', lim, async (req, res) => {
    const s = await bySaleToken(req.params.token);
    const items = (await db.query("SELECT COALESCE(p.name, si.description) AS name, si.quantity, si.unit_price, si.total FROM sale_items si LEFT JOIN products p ON p.id=si.product_id WHERE si.sale_id=$1 ORDER BY si.id", [s.id])).rows;
    const pays = (await db.query('SELECT method, amount, installments FROM payments WHERE sale_id=$1 ORDER BY id', [s.id])).rows;
    const rated = (await db.query('SELECT score, comment FROM sale_surveys WHERE sale_id=$1', [s.id])).rows[0] || null;
    res.json({ store: s.trade_name, cnpj: s.cnpj, store_phone: s.store_phone, number: s.id, date: s.created_at, status: s.status, customer: s.customer ? String(s.customer).split(' ')[0] : null,
      total: Number(s.total), discount: Number(s.discount), change: Number(s.change || 0), items, payments: pays, survey_enabled: s.survey?.enabled !== false && s.status === 'completed', rated });
  });
  router.post('/receipt/:token/rate', lim, async (req, res) => {
    const s = await bySaleToken(req.params.token);
    if (s.survey?.enabled === false || s.status !== 'completed') throw new HttpError(400, 'Esta loja não está recebendo avaliações');
    const d = parse(z.object({ score: z.coerce.number().int().min(0).max(10), comment: z.string().trim().max(1000).optional().nullable() }), req.body);
    const r = await db.query('INSERT INTO sale_surveys (company_id, sale_id, seller_id, score, comment) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (sale_id) DO NOTHING RETURNING id', [s.company_id, s.id, s.seller_id, d.score, d.comment || null]);
    if (!r.rowCount) throw new HttpError(409, 'Esta compra já foi avaliada. Obrigado!');
    if (d.score <= 6) await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'survey',$2,$3)", [s.company_id, `😕 Nota ${d.score} na venda #${s.id}`, d.comment ? d.comment.slice(0, 300) : 'O cliente não deixou comentário.']);
    res.status(201).json({ ok: true });
  });
}

// ================= AGENDA .ICS (assinada pelo Google Agenda) =================
const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const fold = (line) => { const out = []; let s = line; while (Buffer.byteLength(s) > 74) { let n = 74; while (Buffer.byteLength(s.slice(0, n)) > 74) n--; out.push(s.slice(0, n)); s = ' ' + s.slice(n); } out.push(s); return out.join('\r\n'); };
async function calendarIcs(tok, staffId) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(tok)) return null;
  const co = (await db.query("SELECT id, trade_name FROM companies WHERE calendar_token=$1 AND status NOT IN ('cancelled','deleted')", [tok])).rows[0];
  if (!co) return null;
  const rows = (await db.query(`SELECT o.id, o.number, o.title, o.status, o.scheduled_at, COALESCE(o.duration_min, 60) AS dur, o.updated_at, COALESCE(o.customer_name, c.name) AS customer, COALESCE(o.phone, c.whatsapp, c.phone) AS phone, u.name AS staff, a.name AS asset, o.notes
    FROM service_orders o LEFT JOIN customers c ON c.id=o.customer_id LEFT JOIN users u ON u.id=o.assigned_to LEFT JOIN customer_assets a ON a.id=o.asset_id
    WHERE o.company_id=$1 AND o.scheduled_at IS NOT NULL AND o.status <> 'cancelled' AND o.scheduled_at BETWEEN now() - interval '30 days' AND now() + interval '120 days' AND ($2::bigint IS NULL OR o.assigned_to=$2)
    ORDER BY o.scheduled_at LIMIT 2000`, [co.id, staffId || null])).rows;
  const host = (APP_URL().replace(/^https?:\/\//, '') || 'arca');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ARCA PRO//Agenda//PT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsEsc('Agenda ' + co.trade_name)}`, 'X-WR-TIMEZONE:America/Sao_Paulo', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H'];
  for (const r of rows) {
    const start = new Date(r.scheduled_at); const end = new Date(start.getTime() + Number(r.dur) * 60000);
    const title = [r.title, r.customer].filter(Boolean).join(' – ');
    const desc = [r.customer && `Cliente: ${r.customer}`, r.phone && `Telefone: ${r.phone}`, r.asset && `Ficha: ${String(r.asset).replace(/\s*\(exemplo\)/i, '')}`, r.staff && `Profissional: ${r.staff}`, r.notes].filter(Boolean).join('\n');
    lines.push('BEGIN:VEVENT', `UID:arca-${r.id}@${host}`, `DTSTAMP:${icsDate(r.updated_at || new Date())}`, `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`, `SUMMARY:${icsEsc(title)}`, ...(desc ? [`DESCRIPTION:${icsEsc(desc)}`] : []),
      `STATUS:${['done', 'delivered'].includes(r.status) ? 'CONFIRMED' : 'TENTATIVE'}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { storeRoutes, publicRoutes, afterSale, notifyReady, creditReminders, calendarIcs, pointStatus };
