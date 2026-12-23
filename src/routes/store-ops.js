// Operacao da loja: ordens de servico e agendamentos, comandas e mesas, mensalidades dos proprios clientes (Pix + lembretes)
// e o resumo do dia no celular.
const { z } = require('zod');
const crypto = require('crypto');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const storeSettings = require('../lib/storeSettings');
const { localDay } = require('../lib/day');

const hasPerm = (u, p) => u.role === 'owner' || (u.permissions || []).includes(p);
const need = (req, p) => { if (!hasPerm(req.user, p)) throw new HttpError(403, 'Sem permissão para esta ação'); };
const manager = (req) => { if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente'); };
const financeOk = (req) => { if (!(['owner', 'manager', 'finance'].includes(req.user.role) || hasPerm(req.user, 'finance.view'))) throw new HttpError(403, 'Sem permissão para mensalidades'); };
const opt = (n = 1000) => z.string().trim().max(n).optional().nullable().transform((v) => v || null);
const money = z.coerce.number().min(0).max(1000000);
const MP_API = () => process.env.MP_API_URL || 'https://api.mercadopago.com';
const ymd = (d) => (typeof d === 'string' ? d.slice(0, 10) : localDay(d));
const addDays = (s, n) => { const d = new Date(ymd(s) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const brl = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const dmy = (s) => ymd(s).split('-').reverse().join('/');

async function mpStore(companyId, method, path, body, idem) {
  const enc = (await db.query('SELECT mp_access_token_enc FROM companies WHERE id=$1', [companyId])).rows[0]?.mp_access_token_enc;
  if (!enc) throw new HttpError(400, 'Pix automático não configurado. Cadastre o Access Token do Mercado Pago da loja em Configurações.', { code: 'PIX_NOT_CONFIGURED' });
  let r;
  try {
    r = await fetch(MP_API() + path, { method, headers: { Authorization: 'Bearer ' + sec.decrypt(enc), 'Content-Type': 'application/json', ...(idem ? { 'X-Idempotency-Key': idem } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw new HttpError(502, 'Não foi possível falar com o Mercado Pago: ' + e.message); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, 'Mercado Pago: ' + (data.message || data.error || 'HTTP ' + r.status));
  return data;
}

const SO_STATUS = ['open', 'scheduled', 'in_progress', 'waiting', 'done', 'delivered', 'cancelled'];
const SO_LABEL = { open: 'Aberta', scheduled: 'Agendado', in_progress: 'Em andamento', waiting: 'Aguardando peça/cliente', done: 'Pronto', delivered: 'Entregue', cancelled: 'Cancelado' };
const soItem = z.object({ product_id: z.coerce.number().int().optional().nullable(), description: z.string().trim().min(1).max(160), quantity: z.coerce.number().positive().max(100000), unit_price: money });
const soSchema = z.object({
  kind: z.enum(['os', 'agenda']).default('os'),
  customer_id: z.coerce.number().int().optional().nullable(),
  customer_name: z.string().trim().max(160).optional().default(''),
  phone: opt(40), title: z.string().trim().min(2).max(160), equipment: opt(200), description: opt(4000),
  scheduled_at: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)).optional().nullable().or(z.literal('')).transform((v) => v || null),
  duration_min: z.coerce.number().int().min(5).max(24 * 60).default(60),
  assigned_to: z.coerce.number().int().optional().nullable(),
  price: money.default(0), items: z.array(soItem).max(100).default([]), notes: opt(2000), force: z.boolean().optional(),
  asset_id: z.coerce.number().int().positive().optional().nullable(),
  km: z.coerce.number().int().min(0).max(5000000).optional().nullable().or(z.literal('')).transform((v) => (v === '' || v == null ? null : v)),
  checklist: z.record(z.string().max(40), z.enum(['ok', 'bad', 'na'])).refine((o) => Object.keys(o).length <= 30, 'Checklist grande demais').default({}),
  device_pass: z.string().max(60).optional().nullable(),
  warranty_days: z.coerce.number().int().min(0).max(3650).optional().nullable().or(z.literal('')).transform((v) => (v === '' || v == null ? null : v)),
  return_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')).transform((v) => v || null),
});

/** Itens avulsos que vieram de uma comanda ou OS ja registradas (nao precisam de autorizacao de supervisor no PDV). */
async function trustedFreeItems(companyId, { tab_id, service_order_id }) {
  const out = [];
  if (tab_id) {
    const t = (await db.query("SELECT * FROM tabs WHERE id=$1 AND company_id=$2 AND status='open'", [tab_id, companyId])).rows[0];
    if (!t) throw new HttpError(400, 'Comanda inválida ou já fechada');
    const items = (await db.query("SELECT * FROM tab_items WHERE tab_id=$1 AND status='ordered'", [t.id])).rows;
    for (const i of items.filter((x) => !x.product_id)) out.push({ description: i.name, unit_price: round2(i.unit_price), quantity: Number(i.quantity) });
    const cfg = await storeSettings.get(companyId);
    const sub = items.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0);
    if (cfg.tables.service_pct > 0) out.push({ description: `Taxa de serviço (${cfg.tables.service_pct}%)`, unit_price: round2(sub * cfg.tables.service_pct / 100), quantity: 1 });
  }
  if (service_order_id) {
    const o = (await db.query("SELECT * FROM service_orders WHERE id=$1 AND company_id=$2 AND status <> 'cancelled' AND sale_id IS NULL", [service_order_id, companyId])).rows[0];
    if (!o) throw new HttpError(400, 'Ordem de serviço inválida ou já cobrada');
    for (const i of o.items.filter((x) => !x.product_id)) out.push({ description: i.description, unit_price: round2(i.unit_price), quantity: Number(i.quantity) });
    if (Number(o.price) > 0) out.push({ description: `Serviço: ${o.title}`.slice(0, 120), unit_price: round2(o.price), quantity: 1 });
  }
  return out;
}
/** Chamado pela venda (mesma transacao): fecha a comanda / liga a OS. */
async function linkSale(c, companyId, saleId, { tab_id, service_order_id }) {
  if (tab_id) {
    const t = (await c.query("UPDATE tabs SET status='closed', closed_at=now(), sale_id=$3 WHERE id=$1 AND company_id=$2 AND status='open' RETURNING id", [tab_id, companyId, saleId])).rows[0];
    if (!t) throw new HttpError(409, 'Esta comanda já foi fechada');
    await c.query('UPDATE sales SET tab_id=$2 WHERE id=$1', [saleId, tab_id]);
  }
  if (service_order_id) {
    const o = (await c.query(`UPDATE service_orders SET sale_id=$3, status=CASE WHEN status IN ('done','in_progress','waiting','open','scheduled') THEN 'delivered' ELSE status END, updated_at=now()
      WHERE id=$1 AND company_id=$2 AND sale_id IS NULL AND status <> 'cancelled' RETURNING id`, [service_order_id, companyId, saleId])).rows[0];
    if (!o) throw new HttpError(409, 'Esta ordem de serviço já foi cobrada');
    await c.query("INSERT INTO service_order_events (order_id, company_id, status, note) VALUES ($1,$2,'delivered',$3)", [service_order_id, companyId, `Cobrado na venda #${saleId}`]);
    await c.query('UPDATE sales SET service_order_id=$2 WHERE id=$1', [saleId, service_order_id]);
  }
}

function storeRoutes(router, { cid }) {
  // ================= U1 ORDENS DE SERVICO E AGENDAMENTOS =================
  const soLoad = async (req, id) => {
    const o = (await db.query(`SELECT s.*, u.name AS assigned_name, a.kind AS asset_kind, a.name AS asset_name, a.ident AS asset_ident, a.data AS asset_data
      FROM service_orders s LEFT JOIN users u ON u.id=s.assigned_to LEFT JOIN customer_assets a ON a.id=s.asset_id WHERE s.id=$1 AND s.company_id=$2`, [id, cid(req)])).rows[0];
    if (!o) throw new HttpError(404, 'Ordem de serviço não encontrada');
    o.has_device_pass = !!o.device_pass_enc; delete o.device_pass_enc;
    if (o.warranty_days && o.done_at) { const d = new Date(o.done_at); d.setDate(d.getDate() + o.warranty_days); o.warranty_until = localDay(d); }
    o.events = (await db.query('SELECT e.*, u.name AS user_name FROM service_order_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.order_id=$1 ORDER BY e.id', [o.id])).rows;
    return o;
  };
  const soCheck = async (req, d, selfId) => {
    if (d.customer_id) {
      const cu = (await db.query('SELECT name, whatsapp, phone FROM customers WHERE id=$1 AND company_id=$2', [d.customer_id, cid(req)])).rows[0];
      if (!cu) throw new HttpError(400, 'Cliente inválido');
      if (!d.customer_name) d.customer_name = cu.name;
      if (!d.phone) d.phone = cu.whatsapp || cu.phone || null;
    }
    if (d.asset_id) {
      const a = (await db.query('SELECT customer_id FROM customer_assets WHERE id=$1 AND company_id=$2', [d.asset_id, cid(req)])).rows[0];
      if (!a) throw new HttpError(400, 'Veículo, aparelho ou pet inválido');
      if (!d.customer_id && a.customer_id) d.customer_id = Number(a.customer_id);
      if (!d.customer_name && a.customer_id) d.customer_name = (await db.query('SELECT name FROM customers WHERE id=$1', [a.customer_id])).rows[0]?.name || '';
    }
    if (!d.customer_name) throw new HttpError(400, 'Informe o cliente');
    if (d.assigned_to && !(await db.query("SELECT 1 FROM users WHERE id=$1 AND company_id=$2 AND status='active'", [d.assigned_to, cid(req)])).rowCount) throw new HttpError(400, 'Responsável inválido');
    const pids = d.items.filter((i) => i.product_id).map((i) => i.product_id);
    if (pids.length && (await db.query('SELECT count(*)::int AS n FROM products WHERE company_id=$1 AND id = ANY($2)', [cid(req), pids])).rows[0].n !== new Set(pids).size) throw new HttpError(400, 'Produto inválido');
    if (d.kind === 'agenda' && !d.scheduled_at) throw new HttpError(400, 'Informe a data e a hora do agendamento');
    if (d.scheduled_at && d.assigned_to && !d.force) {
      const clash = (await db.query(`SELECT number, title, customer_name, scheduled_at FROM service_orders WHERE company_id=$1 AND assigned_to=$2 AND status NOT IN ('cancelled','delivered','done')
        AND scheduled_at IS NOT NULL AND id <> $5 AND tstzrange(scheduled_at, scheduled_at + make_interval(mins => duration_min)) && tstzrange($3::timestamptz, $3::timestamptz + make_interval(mins => $4::int)) LIMIT 1`,
      [cid(req), d.assigned_to, d.scheduled_at, d.duration_min, selfId || 0])).rows[0];
      if (clash) throw new HttpError(409, `Horário ocupado: nº ${clash.number} · ${clash.title} (${clash.customer_name})`, { code: 'SLOT_TAKEN' });
    }
  };
  router.get('/service-orders', async (req, res) => {
    const q = parse(z.object({ kind: z.enum(['os', 'agenda']).optional(), status: z.string().max(20).optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), q: z.string().max(80).optional() }), req.query);
    const w = ['s.company_id=$1']; const p = [cid(req)];
    if (q.kind) { p.push(q.kind); w.push(`s.kind=$${p.length}`); }
    if (q.status === 'active') w.push("s.status NOT IN ('delivered','cancelled')");
    else if (q.status && SO_STATUS.includes(q.status)) { p.push(q.status); w.push(`s.status=$${p.length}`); }
    if (q.from) { p.push(q.from); w.push(`s.scheduled_at >= $${p.length}::date`); }
    if (q.to) { p.push(q.to); w.push(`s.scheduled_at < $${p.length}::date + 1`); }
    if (q.q) { p.push('%' + q.q.toLowerCase() + '%'); const a = p.length; p.push(q.q.trim()); w.push(`(lower(s.customer_name) LIKE $${a} OR lower(s.title) LIKE $${a} OR lower(COALESCE(s.equipment,'')) LIKE $${a} OR lower(COALESCE(a.ident,'')) LIKE $${a} OR lower(COALESCE(a.name,'')) LIKE $${a} OR s.number::text = $${a + 1})`); }
    if (req.query.asset_id) { p.push(Number(req.query.asset_id) || 0); w.push(`s.asset_id=$${p.length}`); }
    const rows = (await db.query(`SELECT s.id, s.number, s.kind, s.customer_id, s.customer_name, s.phone, s.title, s.equipment, s.scheduled_at, s.duration_min, s.assigned_to, u.name AS assigned_name,
        s.status, s.price, s.items, s.sale_id, s.created_at, s.updated_at, s.done_at, s.asset_id, s.return_on, s.source, a.name AS asset_name, a.ident AS asset_ident,
        round(s.price + COALESCE((SELECT sum((i->>'quantity')::numeric * (i->>'unit_price')::numeric) FROM jsonb_array_elements(s.items) i),0), 2) AS total
      FROM service_orders s LEFT JOIN users u ON u.id=s.assigned_to LEFT JOIN customer_assets a ON a.id=s.asset_id WHERE ${w.join(' AND ')}
      ORDER BY CASE WHEN s.kind='agenda' THEN s.scheduled_at END ASC NULLS LAST, s.id DESC LIMIT 500`, p)).rows;
    const staff = (await db.query("SELECT id, name FROM users WHERE company_id=$1 AND status='active' ORDER BY name", [cid(req)])).rows;
    res.json({ rows, staff, labels: SO_LABEL });
  });
  router.get('/service-orders/:id', async (req, res) => res.json(await soLoad(req, req.params.id)));
  router.post('/service-orders', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(soSchema, req.body);
    await soCheck(req, d);
    const row = await db.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['so:' + cid(req)]);
      const n = (await c.query('SELECT COALESCE(max(number),0)+1 AS n FROM service_orders WHERE company_id=$1', [cid(req)])).rows[0].n;
      const st = d.kind === 'agenda' ? 'scheduled' : 'open';
      const o = (await c.query(`INSERT INTO service_orders (company_id, number, kind, customer_id, customer_name, phone, title, equipment, description, scheduled_at, duration_min, assigned_to, status, price, items, notes, created_by,
          asset_id, km, checklist, device_pass_enc, warranty_days, return_on)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,
      [cid(req), n, d.kind, d.customer_id || null, d.customer_name, d.phone, d.title, d.equipment, d.description, d.scheduled_at, d.duration_min, d.assigned_to || null, st, round2(d.price), JSON.stringify(d.items), d.notes, req.user.id,
        d.asset_id || null, d.km, JSON.stringify(d.checklist), d.device_pass ? sec.encrypt(d.device_pass) : null, d.warranty_days, d.return_on])).rows[0];
      await c.query('INSERT INTO service_order_events (order_id, company_id, status, note, user_id) VALUES ($1,$2,$3,$4,$5)', [o.id, cid(req), st, d.kind === 'agenda' ? 'Agendamento criado' : 'Ordem de serviço aberta', req.user.id]);
      return o;
    });
    await audit({ req, action: 'service_order.created', entity: 'service_orders', entityId: row.id, data: { number: row.number, kind: row.kind } });
    res.status(201).json(await soLoad(req, row.id));
  });
  router.put('/service-orders/:id', async (req, res) => {
    need(req, 'sales.create');
    const cur = await soLoad(req, req.params.id);
    if (cur.sale_id) throw new HttpError(409, 'Esta ordem já foi cobrada e não pode mais ser alterada');
    const d = parse(soSchema, { kind: cur.kind, ...req.body });
    await soCheck(req, d, cur.id);
    await db.query(`UPDATE service_orders SET customer_id=$3, customer_name=$4, phone=$5, title=$6, equipment=$7, description=$8, scheduled_at=$9, duration_min=$10, assigned_to=$11, price=$12, items=$13, notes=$14,
        asset_id=$15, km=$16, checklist=$17, warranty_days=$18, return_on=$19, device_pass_enc=CASE WHEN $20::boolean THEN $21 ELSE device_pass_enc END, updated_at=now()
      WHERE id=$1 AND company_id=$2`, [cur.id, cid(req), d.customer_id || null, d.customer_name, d.phone, d.title, d.equipment, d.description, d.scheduled_at, d.duration_min, d.assigned_to || null, round2(d.price), JSON.stringify(d.items), d.notes,
      d.asset_id || null, d.km, JSON.stringify(d.checklist), d.warranty_days, d.return_on, d.device_pass !== undefined, d.device_pass ? sec.encrypt(d.device_pass) : null]);
    await audit({ req, action: 'service_order.updated', entity: 'service_orders', entityId: cur.id });
    res.json(await soLoad(req, cur.id));
  });
  router.post('/service-orders/:id/status', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ status: z.enum(SO_STATUS), note: opt(500) }), req.body);
    const cur = await soLoad(req, req.params.id);
    if (cur.status === d.status && !d.note) return res.json(cur);
    if (['delivered', 'cancelled'].includes(cur.status) && d.status !== cur.status) manager(req);
    if (d.status === 'cancelled' && cur.sale_id) throw new HttpError(409, 'Já foi cobrada. Cancele a venda primeiro.');
    await db.tx(async (c) => {
      await c.query("UPDATE service_orders SET status=$3, updated_at=now(), done_at=CASE WHEN $3 IN ('done','delivered') THEN COALESCE(done_at, now()) ELSE done_at END WHERE id=$1 AND company_id=$2", [cur.id, cid(req), d.status]);
      await c.query('INSERT INTO service_order_events (order_id, company_id, status, note, user_id) VALUES ($1,$2,$3,$4,$5)', [cur.id, cid(req), d.status, d.note, req.user.id]);
    });
    await audit({ req, action: 'service_order.status', entity: 'service_orders', entityId: cur.id, data: { from: cur.status, to: d.status } });
    if (d.status === 'done' && cur.status !== 'done' && cur.kind === 'os') require('./store-connect').notifyReady(cid(req), cur.id); // "ficou pronto" pelo WhatsApp
    res.json(await soLoad(req, cur.id));
  });
  router.post('/service-orders/:id/to-pdv', async (req, res) => {
    need(req, 'sales.create');
    const o = await soLoad(req, req.params.id);
    if (o.sale_id) throw new HttpError(409, 'Esta ordem já foi cobrada');
    if (o.status === 'cancelled') throw new HttpError(409, 'Ordem cancelada');
    const items = o.items.map((i) => (i.product_id ? { product_id: i.product_id, name: i.description, quantity: Number(i.quantity), unit_price: Number(i.unit_price) } : { product_id: null, name: i.description, quantity: Number(i.quantity), unit_price: Number(i.unit_price) }));
    if (Number(o.price) > 0) items.push({ product_id: null, name: `Serviço: ${o.title}`.slice(0, 120), quantity: 1, unit_price: Number(o.price) });
    if (!items.length) throw new HttpError(400, 'Informe o valor do serviço ou os itens antes de cobrar');
    res.json({ service_order_id: o.id, label: `ordem de serviço nº ${o.number}`, customer_id: o.customer_id, items });
  });

  // ================= TIPO DE COMERCIO =================
  router.put('/business-type', async (req, res) => {
    if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente');
    const { KEYS } = require('../lib/businessTypes');
    const d = parse(z.object({ type: z.enum(KEYS).nullable().optional(), show_all: z.boolean().optional() }), req.body);
    await require('../lib/businessTypes').applyBusinessType(cid(req), d.type, d.show_all);
    await audit({ req, action: 'store.business_type', entity: 'companies', entityId: cid(req), data: d });
    res.json({ ok: true });
  });
  router.get('/business-panel', async (req, res) => {
    const co = (await db.query('SELECT business_type FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const { TYPES } = require('../lib/businessTypes');
    const t = TYPES[co.business_type]; if (!t) return res.json({ type: null });
    const id = cid(req), day = localDay(), q = async (sql, p = []) => (await db.query(sql, [id, ...p])).rows[0];
    const out = { type: co.business_type, focus: t.focus };
    if (['service', 'agenda', 'gym'].includes(t.focus)) {
      Object.assign(out, await q(`SELECT count(*) FILTER (WHERE kind='os' AND status IN ('open','in_progress','waiting'))::int AS os_open, count(*) FILTER (WHERE kind='os' AND status='done')::int AS os_ready,
          count(*) FILTER (WHERE kind='os' AND status='waiting')::int AS os_waiting,
          count(*) FILTER (WHERE kind='agenda' AND status IN ('scheduled','open','in_progress') AND scheduled_at >= $2::date AND scheduled_at < $2::date + 1)::int AS agenda_today,
          min(scheduled_at) FILTER (WHERE kind='agenda' AND status='scheduled' AND scheduled_at >= now()) AS next_at
        FROM service_orders WHERE company_id=$1`, [day]));
      const nx = out.next_at ? (await q("SELECT customer_name, title FROM service_orders WHERE company_id=$1 AND kind='agenda' AND status='scheduled' AND scheduled_at=$2 LIMIT 1", [out.next_at])) : null;
      out.next = nx ? { ...nx, at: out.next_at } : null;
      out.services_month = Number((await q("SELECT COALESCE(sum(total - returned_total),0) AS v FROM sales WHERE company_id=$1 AND status='completed' AND service_order_id IS NOT NULL AND created_at >= date_trunc('month', now())")).v);
      out.returns_due = (await q("SELECT count(*)::int AS n FROM service_orders WHERE company_id=$1 AND return_on IS NOT NULL AND return_done_at IS NULL AND status<>'cancelled' AND return_on <= $2::date + 7", [day])).n;
      out.online_week = (await q("SELECT count(*)::int AS n FROM service_orders WHERE company_id=$1 AND source='online' AND created_at >= now() - interval '7 days'")).n;
    }
    if (t.focus === 'gym') {
      const absent = (await storeSettings.get(id)).gym.absent_days;
      Object.assign(out, await q(`SELECT (SELECT count(*) FROM gym_checkins WHERE company_id=$1 AND (at AT TIME ZONE 'America/Sao_Paulo')::date = $2::date)::int AS checkins_today,
          (SELECT count(*) FROM customers c WHERE c.company_id=$1 AND EXISTS (SELECT 1 FROM customer_plans p WHERE p.customer_id=c.id AND p.active)
            AND NOT EXISTS (SELECT 1 FROM gym_checkins g WHERE g.customer_id=c.id AND g.at > now() - make_interval(days => $3::int)))::int AS absent_n`, [day, absent]));
      out.absent_days = absent;
    }
    if (t.focus === 'gym' || t.features.includes('plans')) {
      Object.assign(out, await q(`SELECT (SELECT count(*) FROM customer_plans WHERE company_id=$1 AND active)::int AS members,
          count(*) FILTER (WHERE status='open' AND due_on < $2)::int AS late_n, COALESCE(sum(amount) FILTER (WHERE status='open' AND due_on < $2),0) AS late_v,
          count(*) FILTER (WHERE status='open' AND due_on >= $2 AND due_on <= $2::date + 7)::int AS due_week,
          COALESCE(sum(amount) FILTER (WHERE status='paid' AND paid_at >= date_trunc('month', now())),0) AS paid_month
        FROM customer_plan_charges WHERE company_id=$1`, [day]));
    }
    if (t.focus === 'food') {
      Object.assign(out, await q(`SELECT (SELECT count(*) FROM dining_tables WHERE company_id=$1 AND active)::int AS tables,
          count(*) FILTER (WHERE table_id IS NOT NULL)::int AS tables_busy, count(*)::int AS tabs_open,
          COALESCE((SELECT sum(quantity*unit_price) FROM tab_items i JOIN tabs tb ON tb.id=i.tab_id WHERE tb.company_id=$1 AND tb.status='open' AND i.status='ordered'),0) AS tabs_total,
          min(opened_at) AS oldest FROM tabs WHERE company_id=$1 AND status='open'`));
      out.kitchen_waiting = (await q("SELECT count(*)::int AS n FROM tab_items i JOIN tabs t ON t.id=i.tab_id WHERE i.company_id=$1 AND i.status='ordered' AND t.status='open' AND i.prep_status IN ('new','preparing')")).n;
      out.top_today = (await db.query(`SELECT COALESCE(p.name, i.description) AS name, sum(i.quantity) AS q FROM sale_items i JOIN sales s ON s.id=i.sale_id LEFT JOIN products p ON p.id=i.product_id
        WHERE s.company_id=$1 AND s.status='completed' AND s.created_at >= $2::date GROUP BY 1 ORDER BY 2 DESC LIMIT 3`, [id, day])).rows;
    }
    if (['grocery', 'retail'].includes(t.focus)) {
      Object.assign(out, await q(`SELECT (SELECT count(*) FROM quotes WHERE company_id=$1 AND status='open')::int AS quotes_open,
          (SELECT COALESCE(sum(total),0) FROM quotes WHERE company_id=$1 AND status='open') AS quotes_v,
          (SELECT count(*) FROM catalog_orders WHERE company_id=$1 AND status IN ('new','confirmed'))::int AS catalog_new,
          (SELECT count(*) FROM customers WHERE company_id=$1 AND active AND birthdate IS NOT NULL AND to_char(birthdate,'MM')=to_char(now(),'MM'))::int AS birthdays`).catch(() => ({})));
    }
    res.json(out);
  });

  // Sugestao de artigos da Central de ajuda enquanto o cliente escreve o chamado
  router.get('/support/help-suggest', async (req, res) => res.json(require('../lib/helpSearch').suggest(String(req.query.q || '').slice(0, 400), 3)));

  // ================= U2 COMANDAS E MESAS =================
  router.get('/tables', async (req, res) => {
    const rows = (await db.query(`SELECT t.*, tb.id AS tab_id, tb.label AS tab_label, tb.opened_at, tb.people, tb.customer_name,
        (SELECT COALESCE(sum(quantity*unit_price),0) FROM tab_items i WHERE i.tab_id=tb.id AND i.status='ordered') AS tab_total
      FROM dining_tables t LEFT JOIN tabs tb ON tb.table_id=t.id AND tb.status='open' WHERE t.company_id=$1 AND t.active ORDER BY t.position, t.id`, [cid(req)])).rows;
    const loose = (await db.query(`SELECT tb.*, (SELECT COALESCE(sum(quantity*unit_price),0) FROM tab_items i WHERE i.tab_id=tb.id AND i.status='ordered') AS tab_total
      FROM tabs tb WHERE tb.company_id=$1 AND tb.status='open' AND tb.table_id IS NULL ORDER BY tb.id`, [cid(req)])).rows;
    res.json({ tables: rows, tabs: loose, service_pct: (await storeSettings.get(cid(req))).tables.service_pct });
  });
  router.post('/tables', async (req, res) => {
    manager(req);
    const d = parse(z.object({ names: z.array(z.string().trim().min(1).max(40)).min(1).max(200), seats: z.coerce.number().int().min(1).max(50).default(4) }), req.body);
    let made = 0;
    const pos = Number((await db.query('SELECT COALESCE(max(position),0) AS m FROM dining_tables WHERE company_id=$1', [cid(req)])).rows[0].m);
    for (const [i, n] of d.names.entries()) {
      const r = await db.query(`INSERT INTO dining_tables (company_id, name, seats, position) VALUES ($1,$2,$3,$4)
        ON CONFLICT (company_id, name) DO UPDATE SET active=true WHERE dining_tables.active=false RETURNING id`, [cid(req), n, d.seats, pos + i + 1]);
      made += r.rowCount;
    }
    await audit({ req, action: 'tables.created', entity: 'dining_tables', data: { count: made } });
    res.status(201).json({ created: made });
  });
  router.put('/tables/:id', async (req, res) => {
    manager(req);
    const d = parse(z.object({ name: z.string().trim().min(1).max(40), seats: z.coerce.number().int().min(1).max(50) }), req.body);
    const r = await db.query('UPDATE dining_tables SET name=$3, seats=$4 WHERE id=$1 AND company_id=$2', [req.params.id, cid(req), d.name, d.seats]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe uma mesa com este nome'); throw e; });
    if (!r.rowCount) throw new HttpError(404, 'Mesa não encontrada');
    res.json({ ok: true });
  });
  router.delete('/tables/:id', async (req, res) => {
    manager(req);
    if ((await db.query("SELECT 1 FROM tabs WHERE table_id=$1 AND status='open'", [req.params.id])).rowCount) throw new HttpError(409, 'A mesa tem uma comanda aberta');
    const r = await db.query('UPDATE dining_tables SET active=false WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)]);
    if (!r.rowCount) throw new HttpError(404, 'Mesa não encontrada');
    res.json({ ok: true });
  });
  const tabLoad = async (req, id) => {
    const t = (await db.query('SELECT tb.*, t.name AS table_name, u.name AS opened_by_name FROM tabs tb LEFT JOIN dining_tables t ON t.id=tb.table_id LEFT JOIN users u ON u.id=tb.opened_by WHERE tb.id=$1 AND tb.company_id=$2', [id, cid(req)])).rows[0];
    if (!t) throw new HttpError(404, 'Comanda não encontrada');
    t.items = (await db.query('SELECT i.*, u.name AS added_by_name FROM tab_items i LEFT JOIN users u ON u.id=i.added_by WHERE i.tab_id=$1 ORDER BY i.id', [t.id])).rows;
    t.subtotal = round2(t.items.filter((i) => i.status === 'ordered').reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0));
    const pct = (await storeSettings.get(cid(req))).tables.service_pct;
    t.service_pct = pct; t.service = round2(t.subtotal * pct / 100); t.total = round2(t.subtotal + t.service);
    return t;
  };
  router.get('/tabs/:id', async (req, res) => res.json(await tabLoad(req, req.params.id)));
  router.post('/tabs', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ table_id: z.coerce.number().int().optional().nullable(), label: opt(60), customer_name: opt(120), people: z.coerce.number().int().min(1).max(100).default(1) }), req.body);
    let label = d.label;
    if (d.table_id) {
      const t = (await db.query('SELECT name FROM dining_tables WHERE id=$1 AND company_id=$2 AND active', [d.table_id, cid(req)])).rows[0];
      if (!t) throw new HttpError(400, 'Mesa inválida');
      label = label || `Mesa ${t.name}`;
    }
    if (!label) label = `Comanda ${Number((await db.query('SELECT count(*) AS n FROM tabs WHERE company_id=$1', [cid(req)])).rows[0].n) + 1}`;
    const r = await db.query('INSERT INTO tabs (company_id, table_id, label, customer_name, people, opened_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [cid(req), d.table_id || null, label, d.customer_name, d.people, req.user.id])
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Esta mesa já tem uma comanda aberta'); throw e; });
    res.status(201).json(await tabLoad(req, r.rows[0].id));
  });
  const openTab = async (req) => {
    const t = await tabLoad(req, req.params.id);
    if (t.status !== 'open') throw new HttpError(409, 'Esta comanda já foi fechada');
    return t;
  };
  router.post('/tabs/:id/items', async (req, res) => {
    need(req, 'sales.create');
    const t = await openTab(req);
    const d = parse(z.object({ product_id: z.coerce.number().int().optional().nullable(), quantity: z.coerce.number().positive().max(10000).default(1), notes: opt(200),
      name: z.string().trim().max(120).optional(), unit_price: z.coerce.number().min(0.01, 'Informe o valor').max(100000).optional() }), req.body);
    // item avulso (nao cadastrado): descricao e valor digitados na hora
    if (!d.product_id) {
      if (!d.name || d.name.length < 2) throw new HttpError(400, 'Informe a descrição do item avulso');
      if (!d.unit_price) throw new HttpError(400, 'Informe o valor do item avulso');
      await db.query('INSERT INTO tab_items (tab_id, company_id, product_id, name, quantity, unit_price, notes, added_by) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7)', [t.id, cid(req), d.name, d.quantity, round2(d.unit_price), d.notes, req.user.id]);
      await audit({ req, action: 'tab.free_item', entity: 'tabs', entityId: t.id, data: { item: d.name, quantity: d.quantity, unit_price: round2(d.unit_price) } });
      return res.status(201).json(await tabLoad(req, t.id));
    }
    const p = (await db.query("SELECT id, name, price, kind FROM products WHERE id=$1 AND company_id=$2 AND active", [d.product_id, cid(req)])).rows[0];
    if (!p) throw new HttpError(400, 'Produto inválido');
    if (p.kind === 'group') throw new HttpError(400, `Escolha a variação de ${p.name}`);
    await db.query('INSERT INTO tab_items (tab_id, company_id, product_id, name, quantity, unit_price, notes, added_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [t.id, cid(req), p.id, p.name, d.quantity, p.price, d.notes, req.user.id]);
    res.status(201).json(await tabLoad(req, t.id));
  });
  router.delete('/tabs/:id/items/:itemId', async (req, res) => {
    const t = await openTab(req);
    const it = t.items.find((i) => Number(i.id) === Number(req.params.itemId) && i.status === 'ordered');
    if (!it) throw new HttpError(404, 'Item não encontrado');
    const mine = Number(it.added_by) === Number(req.user.id) && Date.now() - new Date(it.created_at).getTime() < 10 * 60 * 1000;
    if (!mine && !['owner', 'manager'].includes(req.user.role) && !hasPerm(req.user, 'sales.cancel')) throw new HttpError(403, 'Só o gerente pode tirar este item (ou quem lançou, em até 10 minutos)');
    await db.query("UPDATE tab_items SET status='cancelled' WHERE id=$1", [it.id]);
    await audit({ req, action: 'tab.item_cancelled', entity: 'tabs', entityId: t.id, data: { item: it.name, quantity: it.quantity } });
    res.json(await tabLoad(req, t.id));
  });
  router.put('/tabs/:id', async (req, res) => {
    need(req, 'sales.create');
    const t = await openTab(req);
    const d = parse(z.object({ table_id: z.coerce.number().int().optional().nullable(), label: z.string().trim().min(1).max(60).optional(), customer_name: opt(120), people: z.coerce.number().int().min(1).max(100).optional() }), req.body);
    let label = d.label || t.label;
    if (d.table_id !== undefined && Number(d.table_id || 0) !== Number(t.table_id || 0)) {
      if (d.table_id) {
        const tb = (await db.query('SELECT name FROM dining_tables WHERE id=$1 AND company_id=$2 AND active', [d.table_id, cid(req)])).rows[0];
        if (!tb) throw new HttpError(400, 'Mesa inválida');
        if (!d.label && /^Mesa /.test(t.label)) label = `Mesa ${tb.name}`;
      }
    }
    await db.query('UPDATE tabs SET table_id=$2, label=$3, customer_name=$4, people=$5 WHERE id=$1', [t.id, d.table_id !== undefined ? d.table_id || null : t.table_id, label, d.customer_name !== undefined ? d.customer_name : t.customer_name, d.people || t.people])
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'A mesa de destino já tem uma comanda aberta'); throw e; });
    res.json(await tabLoad(req, t.id));
  });
  router.post('/tabs/:id/cancel', async (req, res) => {
    manager(req);
    const t = await openTab(req);
    const d = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    await db.query("UPDATE tabs SET status='cancelled', closed_at=now() WHERE id=$1", [t.id]);
    await audit({ req, action: 'tab.cancelled', entity: 'tabs', entityId: t.id, data: { reason: d.reason, total: t.subtotal } });
    res.json({ ok: true });
  });
  router.post('/tabs/:id/to-pdv', async (req, res) => {
    need(req, 'sales.create');
    const t = await openTab(req);
    const live = t.items.filter((i) => i.status === 'ordered');
    if (!live.length) throw new HttpError(400, 'A comanda está vazia');
    const d = parse(z.object({ service: z.boolean().default(true) }), req.body || {});
    const agg = new Map();
    for (const i of live) { const k = i.product_id ? 'p' + i.product_id : 'f' + i.name + i.unit_price; const x = agg.get(k) || { product_id: i.product_id, name: i.name, quantity: 0, unit_price: Number(i.unit_price) }; x.quantity += Number(i.quantity); agg.set(k, x); }
    const items = [...agg.values()];
    if (d.service && t.service > 0) items.push({ product_id: null, name: `Taxa de serviço (${t.service_pct}%)`, quantity: 1, unit_price: t.service });
    res.json({ tab_id: t.id, label: `comanda ${t.label}`, items });
  });

  // ================= U3 MENSALIDADES DOS CLIENTES =================
  router.get('/plans', async (req, res) => {
    financeOk(req);
    const plans = (await db.query(`SELECT p.*, c.name AS customer_name, c.whatsapp, c.phone, c.email,
        (SELECT count(*) FROM customer_plan_charges x WHERE x.plan_id=p.id AND x.status='open' AND x.due_on < $2)::int AS late
      FROM customer_plans p JOIN customers c ON c.id=p.customer_id WHERE p.company_id=$1 ORDER BY p.active DESC, c.name`, [cid(req), localDay()])).rows;
    const mp = (await db.query('SELECT mp_access_token_enc IS NOT NULL AS on FROM companies WHERE id=$1', [cid(req)])).rows[0].on;
    res.json({ plans, pix_auto: mp, settings: (await storeSettings.get(cid(req))).plans });
  });
  const planSchema = z.object({ customer_id: z.coerce.number().int(), description: z.string().trim().min(2).max(120), amount: z.coerce.number().positive().max(1000000), due_day: z.coerce.number().int().min(1).max(28), starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
  router.post('/plans', async (req, res) => {
    financeOk(req);
    const d = parse(planSchema, req.body);
    if (!(await db.query('SELECT 1 FROM customers WHERE id=$1 AND company_id=$2 AND active', [d.customer_id, cid(req)])).rowCount) throw new HttpError(400, 'Cliente inválido');
    const p = (await db.query('INSERT INTO customer_plans (company_id, customer_id, description, amount, due_day, starts_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [cid(req), d.customer_id, d.description, round2(d.amount), d.due_day, d.starts_on || localDay(), req.user.id])).rows[0];
    await generateCharges(localDay(), cid(req));
    await audit({ req, action: 'customer_plan.created', entity: 'customer_plans', entityId: p.id, data: { amount: p.amount } });
    res.status(201).json(p);
  });
  router.put('/plans/:id', async (req, res) => {
    financeOk(req);
    const d = parse(planSchema.omit({ customer_id: true, starts_on: true }).extend({ active: z.boolean() }), req.body);
    const r = await db.query('UPDATE customer_plans SET description=$3, amount=$4, due_day=$5, active=$6 WHERE id=$1 AND company_id=$2 RETURNING *', [req.params.id, cid(req), d.description, round2(d.amount), d.due_day, d.active]);
    if (!r.rowCount) throw new HttpError(404, 'Mensalidade não encontrada');
    await audit({ req, action: 'customer_plan.updated', entity: 'customer_plans', entityId: r.rows[0].id, data: d });
    res.json(r.rows[0]);
  });
  router.get('/plan-charges', async (req, res) => {
    financeOk(req);
    const q = parse(z.object({ status: z.enum(['open', 'late', 'paid', 'cancelled', 'all']).default('open'), plan_id: z.coerce.number().int().optional() }), req.query);
    const t = localDay();
    const w = ['x.company_id=$1']; const p = [cid(req)];
    if (q.status === 'late') { p.push(t); w.push(`x.status='open' AND x.due_on < $${p.length}`); } else if (q.status !== 'all') { p.push(q.status); w.push(`x.status=$${p.length}`); }
    if (q.plan_id) { p.push(q.plan_id); w.push(`x.plan_id=$${p.length}`); }
    const rows = (await db.query(`SELECT x.id, x.plan_id, x.customer_id, x.reference, x.due_on::text, x.amount, x.status, x.pay_token, x.mp_payment_id IS NOT NULL AS has_pix, x.paid_at, x.paid_method, x.reminders, x.last_reminder_at,
        c.name AS customer_name, c.whatsapp, c.phone, c.email, pl.description
      FROM customer_plan_charges x JOIN customers c ON c.id=x.customer_id JOIN customer_plans pl ON pl.id=x.plan_id WHERE ${w.join(' AND ')} ORDER BY x.due_on DESC, c.name LIMIT 1000`, p)).rows;
    const sum = (await db.query(`SELECT COALESCE(sum(amount) FILTER (WHERE status='open' AND due_on < $2),0) AS late, count(*) FILTER (WHERE status='open' AND due_on < $2)::int AS late_n,
        COALESCE(sum(amount) FILTER (WHERE status='open' AND due_on >= $2),0) AS upcoming, COALESCE(sum(amount) FILTER (WHERE status='paid' AND paid_at >= date_trunc('month', now())),0) AS paid_month,
        (SELECT COALESCE(sum(amount),0) FROM customer_plans WHERE company_id=$1 AND active) AS mrr
      FROM customer_plan_charges WHERE company_id=$1`, [cid(req), t])).rows[0];
    res.json({ rows, summary: sum, today: t });
  });
  router.post('/plans/generate', async (req, res) => { financeOk(req); res.json({ created: await generateCharges(localDay(), cid(req)) }); });
  const chargeOf = async (req) => {
    const x = (await db.query('SELECT x.*, c.name AS customer_name, c.whatsapp, c.phone, c.email, pl.description FROM customer_plan_charges x JOIN customers c ON c.id=x.customer_id JOIN customer_plans pl ON pl.id=x.plan_id WHERE x.id=$1 AND x.company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!x) throw new HttpError(404, 'Cobrança não encontrada');
    return x;
  };
  router.post('/plan-charges/:id/pay', async (req, res) => {
    financeOk(req);
    const x = await chargeOf(req);
    if (x.status !== 'open') throw new HttpError(409, 'Esta cobrança não está em aberto');
    const d = parse(z.object({ method: z.enum(['cash', 'pix', 'debit', 'credit', 'transfer']), note: opt(300) }), req.body);
    await db.query("UPDATE customer_plan_charges SET status='paid', paid_at=now(), paid_method=$2 WHERE id=$1 AND status='open'", [x.id, d.method]);
    await audit({ req, action: 'plan_charge.paid_manual', entity: 'customer_plan_charges', entityId: x.id, data: { method: d.method, amount: x.amount, note: d.note } });
    res.json({ ok: true });
  });
  router.post('/plan-charges/:id/cancel', async (req, res) => {
    financeOk(req);
    const x = await chargeOf(req);
    if (x.status !== 'open') throw new HttpError(409, 'Esta cobrança não está em aberto');
    await db.query("UPDATE customer_plan_charges SET status='cancelled' WHERE id=$1", [x.id]);
    if (x.mp_payment_id) mpStore(cid(req), 'PUT', `/v1/payments/${encodeURIComponent(x.mp_payment_id)}`, { status: 'cancelled' }).catch(() => null);
    await audit({ req, action: 'plan_charge.cancelled', entity: 'customer_plan_charges', entityId: x.id });
    res.json({ ok: true });
  });
  router.post('/plan-charges/:id/refresh', async (req, res) => { financeOk(req); const x = await chargeOf(req); res.json({ status: await refreshCharge(x) }); });
  router.post('/plan-charges/:id/remind', async (req, res) => {
    financeOk(req);
    const x = await chargeOf(req);
    if (x.status !== 'open') throw new HttpError(409, 'Esta cobrança não está em aberto');
    await db.query('UPDATE customer_plan_charges SET reminders=reminders+1, last_reminder_at=now() WHERE id=$1', [x.id]);
    res.json({ ok: true });
  });
}

/** Cria as cobrancas do mes (e do proximo, quando o vencimento ja esta perto). Nunca bloqueia nada do cliente. */
async function generateCharges(day, companyId) {
  const plans = (await db.query(`SELECT p.*, co.settings FROM customer_plans p JOIN companies co ON co.id=p.company_id WHERE p.active ${companyId ? 'AND p.company_id=$1' : ''}`, companyId ? [companyId] : [])).rows;
  let n = 0;
  for (const p of plans) {
    const before = Number(p.settings?.plans?.remind_days_before ?? 3);
    const refs = new Set([day.slice(0, 7), addDays(day, before + 2).slice(0, 7)]);
    for (const ref of refs) {
      const due = `${ref}-${String(p.due_day).padStart(2, '0')}`;
      if (due < ymd(p.starts_on) || due > addDays(day, before + 2)) continue;
      const r = await db.query(`INSERT INTO customer_plan_charges (company_id, plan_id, customer_id, reference, due_on, amount, pay_token) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (plan_id, reference) DO NOTHING`, [p.company_id, p.id, p.customer_id, ref, due, p.amount, crypto.randomBytes(18).toString('base64url')]);
      n += r.rowCount;
    }
  }
  return n;
}

async function refreshCharge(x) {
  if (x.status !== 'open' || !x.mp_payment_id) return x.status;
  const p = await mpStore(x.company_id, 'GET', `/v1/payments/${encodeURIComponent(x.mp_payment_id)}`);
  if (p.status === 'approved') {
    if (round2(p.transaction_amount) !== round2(x.amount)) return x.status;
    const r = await db.query("UPDATE customer_plan_charges SET status='paid', paid_at=now(), paid_method='pix' WHERE id=$1 AND status='open'", [x.id]);
    if (r.rowCount) {
      const c = (await db.query('SELECT name FROM customers WHERE id=$1', [x.customer_id])).rows[0];
      await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'plan_charge',$2,$3)", [x.company_id, `💳 Mensalidade paga · ${c?.name || ''}`, `${brl(x.amount)} recebidos por Pix (${x.reference.split('-').reverse().join('/')})`]);
    }
    return 'paid';
  }
  if (['cancelled', 'rejected', 'refunded', 'charged_back', 'expired'].includes(p.status)) await db.query('UPDATE customer_plan_charges SET mp_payment_id=NULL, qr_code=NULL, qr_base64=NULL, qr_expires_at=NULL WHERE id=$1', [x.id]);
  return x.status;
}

/** Pix da mensalidade (gerado na hora em que o cliente abre o link, pelo Mercado Pago da loja). */
async function pixForCharge(x) {
  if (x.mp_payment_id && x.qr_code && new Date(x.qr_expires_at) > new Date(Date.now() + 5 * 60 * 1000)) return x;
  const co = (await db.query('SELECT trade_name, email, owner_email FROM companies WHERE id=$1', [x.company_id])).rows[0];
  const cu = (await db.query('SELECT email FROM customers WHERE id=$1', [x.customer_id])).rows[0];
  const expires = new Date(Date.now() + 3 * 24 * 3600 * 1000);
  const pay = await mpStore(x.company_id, 'POST', '/v1/payments', {
    transaction_amount: round2(x.amount), description: `${x.description} · ${co.trade_name}`.slice(0, 200), payment_method_id: 'pix',
    payer: { email: cu?.email || co.email || co.owner_email }, external_reference: `mens:${x.company_id}:${x.id}`, date_of_expiration: expires.toISOString().replace('Z', '-00:00'),
  }, `mens-${x.id}-${Date.now()}`);
  const td = pay.point_of_interaction?.transaction_data || {};
  return (await db.query('UPDATE customer_plan_charges SET mp_payment_id=$2, qr_code=$3, qr_base64=$4, qr_expires_at=$5 WHERE id=$1 RETURNING *', [x.id, String(pay.id), td.qr_code || null, td.qr_base64 || td.qr_code_base64 || null, expires])).rows[0];
}

function publicRoutes(router) {
  const byToken = async (token) => {
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) throw new HttpError(404, 'Cobrança não encontrada');
    const x = (await db.query(`SELECT x.*, pl.description, c.name AS customer_name, co.trade_name, co.mp_access_token_enc IS NOT NULL AS pix_auto, co.phone AS store_phone, co.whatsapp AS store_whatsapp
      FROM customer_plan_charges x JOIN customer_plans pl ON pl.id=x.plan_id JOIN customers c ON c.id=x.customer_id JOIN companies co ON co.id=x.company_id WHERE x.pay_token=$1`, [token])).rows[0];
    if (!x) throw new HttpError(404, 'Cobrança não encontrada');
    return x;
  };
  const view = (x) => ({ store: x.trade_name, customer: String(x.customer_name).split(' ')[0], description: x.description, reference: x.reference, due_on: ymd(x.due_on), amount: Number(x.amount), status: x.status,
    pix_auto: x.pix_auto, qr_code: x.status === 'open' ? x.qr_code : null, qr_base64: x.status === 'open' ? x.qr_base64 : null, store_whatsapp: (x.store_whatsapp || x.store_phone || '').replace(/\D/g, '') || null });
  router.get('/charge/:token', async (req, res) => {
    let x = await byToken(req.params.token);
    if (x.status === 'open' && x.mp_payment_id) { await refreshCharge(x).catch(() => null); x = await byToken(req.params.token); }
    res.set('Cache-Control', 'no-store').json(view(x));
  });
  const hits = new Map();
  router.post('/charge/:token/pix', async (req, res) => {
    const k = req.ip + req.params.token; const now = Date.now(); const h = (hits.get(k) || []).filter((t) => now - t < 3600e3);
    if (h.length >= 10) throw new HttpError(429, 'Muitas tentativas. Tente mais tarde.');
    hits.set(k, [...h, now]);
    const x = await byToken(req.params.token);
    if (x.status !== 'open') return res.json(view(x));
    if (!x.pix_auto) throw new HttpError(400, 'Esta loja ainda não recebe Pix automático. Fale com a loja.');
    const y = await pixForCharge(x);
    res.json(view({ ...x, ...y }));
  });
}

// ================= ROTINAS AUTOMATICAS =================
async function once(companyId, kind, day) {
  return (await db.query('INSERT INTO store_alert_log (company_id, kind, sent_on) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [companyId, kind, day])).rowCount === 1;
}
const hourNow = (now) => Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: process.env.APP_TIMEZONE || 'America/Sao_Paulo' }).format(now));

/** Resumo do dia: aviso no sino e no celular do dono e do gerente. */
async function dailySummary(companyId, day) {
  const s = (await db.query(`SELECT count(*)::int AS n, COALESCE(sum(total - returned_total),0) AS total, COALESCE(sum((total - returned_total) - (cost_total - returned_cost)),0) AS profit FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= $2::date AND created_at < $2::date + 1`, [companyId, day])).rows[0];
  const prev = (await db.query(`SELECT COALESCE(sum(total - returned_total),0) AS total FROM sales WHERE company_id=$1 AND status='completed' AND created_at >= $2::date - 7 AND created_at < $2::date - 6`, [companyId, day])).rows[0];
  const top = (await db.query(`SELECT COALESCE(p.name, i.description) AS name, sum(i.quantity) AS q FROM sale_items i JOIN sales s ON s.id=i.sale_id LEFT JOIN products p ON p.id=i.product_id
    WHERE s.company_id=$1 AND s.status='completed' AND s.created_at >= $2::date AND s.created_at < $2::date + 1 GROUP BY 1 ORDER BY 2 DESC LIMIT 1`, [companyId, day])).rows[0];
  const pay = (await db.query(`SELECT method, sum(amount) AS v FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.company_id=$1 AND s.status='completed' AND s.created_at >= $2::date AND s.created_at < $2::date + 1 GROUP BY 1 ORDER BY 2 DESC`, [companyId, day])).rows;
  const M = { cash: 'dinheiro', pix: 'Pix', debit: 'débito', credit: 'crédito', transfer: 'transferência', store_credit: 'crediário', balance: 'saldo' };
  const diff = Number(prev.total) > 0 ? Math.round((Number(s.total) / Number(prev.total) - 1) * 100) : null;
  const body = s.n
    ? [`${s.n} venda(s) · ticket médio ${brl(s.total / s.n)} · lucro ${brl(s.profit)}`, diff !== null ? `${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff)}% em relação ao mesmo dia da semana passada` : null,
      top ? `Mais vendido: ${top.name}` : null, pay.length ? 'Recebido: ' + pay.slice(0, 3).map((p) => `${M[p.method] || p.method} ${brl(p.v)}`).join(' · ') : null].filter(Boolean).join('\n')
    : 'Nenhuma venda registrada hoje.';
  await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'daily_summary',$2,$3)", [companyId, `📊 Hoje: ${brl(s.total)} em vendas`, body]);
  return s;
}

async function runAll(now = new Date()) {
  const day = localDay(now), hour = hourNow(now);
  const out = { charges: 0, paid: 0, reminders: 0, summaries: 0, agenda: 0 };
  out.charges = await generateCharges(day);
  // confere Pix gerados (ate 40 por rodada)
  for (const x of (await db.query("SELECT * FROM customer_plan_charges WHERE status='open' AND mp_payment_id IS NOT NULL AND qr_expires_at > now() - interval '1 day' ORDER BY id LIMIT 40")).rows) {
    if ((await refreshCharge(x).catch(() => 'open')) === 'paid') out.paid++;
  }
  if (hour >= 8) {
    const mailer = require('../lib/mailer');
    const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
    const comps = (await db.query("SELECT DISTINCT company_id FROM customer_plan_charges WHERE status='open'")).rows.map((r) => r.company_id);
    for (const companyId of comps) {
      const cfg = await storeSettings.get(companyId);
      const co = (await db.query('SELECT trade_name FROM companies WHERE id=$1', [companyId])).rows[0];
      const list = (await db.query(`SELECT x.*, c.name, c.email, COALESCE(c.whatsapp, c.phone) AS phone, pl.description FROM customer_plan_charges x JOIN customers c ON c.id=x.customer_id JOIN customer_plans pl ON pl.id=x.plan_id
        WHERE x.company_id=$1 AND x.status='open' AND COALESCE(pl.card_status,'') <> 'authorized' AND (x.last_reminder_at IS NULL OR x.last_reminder_at < $2::date)`, [companyId, day])).rows;
      let dueToday = 0, late = 0;
      for (const x of list) {
        const due = ymd(x.due_on);
        const stage = due === addDays(day, cfg.plans.remind_days_before) ? 'before' : due === day ? 'today' : due === addDays(day, -cfg.plans.remind_after_days) ? 'after' : null;
        if (due === day) dueToday++;
        if (due < day) late++;
        if (!stage) continue;
        const link = `${appUrl}/pagar/${x.pay_token}`;
        const head = stage === 'before' ? `vence em ${dmy(due)}` : stage === 'today' ? 'vence hoje' : `venceu em ${dmy(due)}`;
        const wa = require('../services/whatsapp');
        const viaWa = x.phone ? (await wa.send(companyId, 'plan', x.phone, [wa.first(x.name), x.description, wa.brl(x.amount), dmy(due), link], `plan:${x.id}:${stage}`)).status === 'sent' : false;
        if (!cfg.plans.email_reminders || !x.email || !mailer.smtpConfigured()) {
          if (viaWa) { await db.query('UPDATE customer_plan_charges SET reminders=reminders+1, last_reminder_at=now() WHERE id=$1', [x.id]); out.reminders++; }
          continue;
        }
        await mailer.sendMail({ to: x.email, subject: `${co.trade_name}: sua mensalidade ${head}`, text: `Olá, ${String(x.name).split(' ')[0]}!\n\n${x.description} (${x.reference.split('-').reverse().join('/')}): ${brl(x.amount)} – ${head}.\n\nPague por Pix neste link: ${link}\n\nSe já pagou, desconsidere esta mensagem.\n${co.trade_name}` }).catch(() => null);
        await db.query('UPDATE customer_plan_charges SET reminders=reminders+1, last_reminder_at=now() WHERE id=$1', [x.id]);
        out.reminders++;
      }
      if ((dueToday || late) && await once(companyId, 'plans', day)) {
        await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'plan_charge',$2,$3)", [companyId, `💳 Mensalidades: ${dueToday} vencem hoje${late ? ` · ${late} atrasada(s)` : ''}`, 'Abra Mensalidades para enviar o link de pagamento pelo WhatsApp.']);
      }
    }
    // agenda do dia
    for (const a of (await db.query(`SELECT company_id, count(*)::int AS n, min(scheduled_at) AS first FROM service_orders WHERE kind='agenda' AND status IN ('scheduled','open') AND scheduled_at >= $1::date AND scheduled_at < $1::date + 1 GROUP BY 1`, [day])).rows) {
      if (!(await once(a.company_id, 'agenda', day))) continue;
      const t = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: process.env.APP_TIMEZONE || 'America/Sao_Paulo' }).format(a.first);
      await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'service_order',$2,$3)", [a.company_id, `📅 Hoje: ${a.n} agendamento(s)`, `O primeiro é às ${t}. Confirme com os clientes pelo WhatsApp em Serviços e agenda.`]);
      out.agenda++;
    }
  }
  // resumo do dia, no horario escolhido pela loja
  const comps = (await db.query(`SELECT DISTINCT s.company_id FROM sales s WHERE s.created_at >= $1::date AND s.created_at < $1::date + 1`, [day])).rows.map((r) => r.company_id);
  for (const companyId of comps) {
    const cfg = await storeSettings.get(companyId);
    if (!cfg.daily_summary.enabled || hour < Number(cfg.daily_summary.hour || 20)) continue;
    if (!(await once(companyId, 'daily', day))) continue;
    await dailySummary(companyId, day); out.summaries++;
  }
  return out;
}

module.exports = { storeRoutes, publicRoutes, runAll, dailySummary, generateCharges, trustedFreeItems, linkSale, SO_LABEL };
