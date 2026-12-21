// Funcoes por ramo: veiculos/aparelhos/pets do cliente, retornos (revisao), pacotes de servicos, check-in de academia,
// tela da cozinha, comissao por servico e agendamento online pelo link da loja.
const { z } = require('zod');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const storeSettings = require('../lib/storeSettings');
const { localDay } = require('../lib/day');

const hasPerm = (u, p) => u.role === 'owner' || (u.permissions || []).includes(p);
const need = (req, p) => { if (!hasPerm(req.user, p)) throw new HttpError(403, 'Sem permissão para esta ação'); };
const manager = (req) => { if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente'); };
const opt = (n = 1000) => z.string().trim().max(n).optional().nullable().transform((v) => v || null);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ymd = (d) => (typeof d === 'string' ? d.slice(0, 10) : localDay(d));
const addDays = (s, n) => { const d = new Date(ymd(s) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const TZ = 'America/Sao_Paulo';

const ASSET_FIELDS = {
  vehicle: ['plate', 'brand', 'model', 'year', 'color', 'fuel'],
  device: ['brand', 'model', 'imei', 'serial', 'color', 'storage'],
  pet: ['species', 'breed', 'size', 'sex', 'birth', 'coat'],
};
const assetSchema = z.object({
  kind: z.enum(['vehicle', 'device', 'pet']),
  customer_id: z.coerce.number().int().positive().optional().nullable(),
  name: z.string().trim().min(1).max(120),
  ident: opt(60),
  data: z.record(z.string().max(30), z.string().max(120)).default({}),
  notes: opt(2000),
});
function cleanAsset(d) {
  const allowed = ASSET_FIELDS[d.kind];
  d.data = Object.fromEntries(Object.entries(d.data).filter(([k, v]) => allowed.includes(k) && String(v).trim()).map(([k, v]) => [k, String(v).trim()]));
  if (d.kind === 'vehicle' && d.data.plate) d.data.plate = d.data.plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (d.kind === 'device' && d.data.imei) {
    d.data.imei = d.data.imei.replace(/\D/g, '');
    if (d.data.imei.length !== 15) throw new HttpError(400, 'O IMEI tem 15 números (disque *#06# no aparelho)');
  }
  // o identificador e o que o balcao digita para achar: placa, IMEI/serie ou nome do pet
  d.ident = d.kind === 'vehicle' ? d.data.plate || d.ident : d.kind === 'device' ? d.data.imei || d.data.serial || d.ident : d.ident || d.name;
  return d;
}

/** Horarios livres de um dia para o agendamento online (por profissional). */
async function freeSlots(companyId, cfg, date, minutes, staffIds) {
  const wd = new Date(date + 'T12:00:00Z').getUTCDay();
  if (!cfg.days.includes(wd)) return [];
  const [sh, sm] = cfg.start.split(':').map(Number); const [eh, em] = cfg.end.split(':').map(Number);
  const busy = (await db.query(`SELECT assigned_to, scheduled_at, duration_min FROM service_orders
    WHERE company_id=$1 AND status NOT IN ('cancelled') AND scheduled_at IS NOT NULL AND (scheduled_at AT TIME ZONE '${TZ}')::date = $2::date`, [companyId, date])).rows;
  const now = Date.now() + cfg.min_notice_hours * 3600 * 1000;
  const out = [];
  for (let t = sh * 60 + sm; t + minutes <= eh * 60 + em; t += cfg.step) {
    const hh = String(Math.floor(t / 60)).padStart(2, '0'), mm = String(t % 60).padStart(2, '0');
    // horario de Brasilia (sem horario de verao desde 2019)
    const start = new Date(`${date}T${hh}:${mm}:00-03:00`); const end = new Date(start.getTime() + minutes * 60000);
    if (start.getTime() < now) continue;
    const freeStaff = staffIds.filter((sid) => !busy.some((b) => Number(b.assigned_to) === Number(sid) && new Date(b.scheduled_at) < end && new Date(new Date(b.scheduled_at).getTime() + b.duration_min * 60000) > start));
    if (freeStaff.length) out.push({ time: `${hh}:${mm}`, at: start.toISOString(), staff: freeStaff });
  }
  return out;
}

function storeRoutes(router, { cid }) {
  // ================= VEICULOS, APARELHOS E PETS =================
  router.get('/assets', async (req, res) => {
    const q = parse(z.object({ kind: z.enum(['vehicle', 'device', 'pet']).optional(), customer_id: z.coerce.number().int().optional(), q: z.string().max(80).optional() }), req.query);
    const w = ['a.company_id=$1', 'a.active']; const p = [cid(req)];
    if (q.kind) { p.push(q.kind); w.push(`a.kind=$${p.length}`); }
    if (q.customer_id) { p.push(q.customer_id); w.push(`a.customer_id=$${p.length}`); }
    if (q.q) { p.push('%' + q.q.toLowerCase().replace(/[^a-z0-9à-ú ]/gi, '') + '%'); w.push(`(lower(a.name) LIKE $${p.length} OR lower(COALESCE(a.ident,'')) LIKE $${p.length} OR lower(COALESCE(c.name,'')) LIKE $${p.length})`); }
    const rows = (await db.query(`SELECT a.*, c.name AS customer_name, c.whatsapp, c.phone,
        (SELECT max(created_at) FROM service_orders s WHERE s.asset_id=a.id) AS last_visit,
        (SELECT count(*)::int FROM service_orders s WHERE s.asset_id=a.id AND s.status<>'cancelled') AS visits
      FROM customer_assets a LEFT JOIN customers c ON c.id=a.customer_id WHERE ${w.join(' AND ')} ORDER BY a.updated_at DESC LIMIT 500`, p)).rows;
    res.json(rows);
  });
  router.get('/assets/:id', async (req, res) => {
    const a = (await db.query('SELECT a.*, c.name AS customer_name, c.whatsapp, c.phone FROM customer_assets a LEFT JOIN customers c ON c.id=a.customer_id WHERE a.id=$1 AND a.company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!a) throw new HttpError(404, 'Cadastro não encontrado');
    a.history = (await db.query(`SELECT s.id, s.number, s.kind, s.title, s.status, s.km, s.created_at, s.done_at, s.warranty_days, s.return_on,
        round(s.price + COALESCE((SELECT sum((i->>'quantity')::numeric * (i->>'unit_price')::numeric) FROM jsonb_array_elements(s.items) i),0), 2) AS total
      FROM service_orders s WHERE s.asset_id=$1 AND s.company_id=$2 ORDER BY s.id DESC LIMIT 200`, [a.id, cid(req)])).rows;
    a.packages = (await db.query('SELECT * FROM customer_packages WHERE company_id=$1 AND (asset_id=$2 OR (asset_id IS NULL AND customer_id=$3)) AND active ORDER BY id DESC', [cid(req), a.id, a.customer_id || 0])).rows;
    res.json(a);
  });
  const assetCustomer = async (req, id) => { if (id && !(await db.query('SELECT 1 FROM customers WHERE id=$1 AND company_id=$2', [id, cid(req)])).rowCount) throw new HttpError(400, 'Cliente inválido'); };
  router.post('/assets', async (req, res) => {
    need(req, 'sales.create');
    const d = cleanAsset(parse(assetSchema, req.body));
    await assetCustomer(req, d.customer_id);
    const a = (await db.query('INSERT INTO customer_assets (company_id, customer_id, kind, name, ident, data, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [cid(req), d.customer_id || null, d.kind, d.name, d.ident, JSON.stringify(d.data), d.notes, req.user.id])).rows[0];
    await audit({ req, action: 'asset.created', entity: 'customer_assets', entityId: a.id, data: { kind: d.kind, ident: d.ident } });
    res.status(201).json(a);
  });
  router.put('/assets/:id', async (req, res) => {
    need(req, 'sales.create');
    const cur = (await db.query('SELECT kind FROM customer_assets WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!cur) throw new HttpError(404, 'Cadastro não encontrado');
    const d = cleanAsset(parse(assetSchema, { ...req.body, kind: cur.kind }));
    await assetCustomer(req, d.customer_id);
    const a = (await db.query('UPDATE customer_assets SET customer_id=$3, name=$4, ident=$5, data=$6, notes=$7, updated_at=now() WHERE id=$1 AND company_id=$2 RETURNING *',
      [req.params.id, cid(req), d.customer_id || null, d.name, d.ident, JSON.stringify(d.data), d.notes])).rows[0];
    res.json(a);
  });
  router.delete('/assets/:id', async (req, res) => {
    manager(req);
    const r = await db.query('UPDATE customer_assets SET active=false, updated_at=now() WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)]);
    if (!r.rowCount) throw new HttpError(404, 'Cadastro não encontrado');
    await audit({ req, action: 'asset.archived', entity: 'customer_assets', entityId: Number(req.params.id) });
    res.json({ ok: true });
  });

  // senha/padrao do aparelho: guardada criptografada e so mostrada a quem atende, com registro
  router.get('/service-orders/:id/device-pass', async (req, res) => {
    need(req, 'sales.create');
    const o = (await db.query('SELECT id, number, device_pass_enc FROM service_orders WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!o) throw new HttpError(404, 'Ordem de serviço não encontrada');
    if (!o.device_pass_enc) throw new HttpError(404, 'Nenhuma senha registrada');
    await audit({ req, action: 'service_order.device_pass_viewed', entity: 'service_orders', entityId: o.id, data: { number: o.number } });
    res.json({ device_pass: sec.decrypt(o.device_pass_enc) });
  });

  // ================= RETORNOS (revisao, troca de oleo, vacina, banho) =================
  router.get('/returns', async (req, res) => {
    const q = parse(z.object({ days: z.coerce.number().int().min(0).max(90).default(7) }), req.query);
    const rows = (await db.query(`SELECT s.id, s.number, s.title, s.customer_id, s.customer_name, s.phone, s.return_on, s.km, a.kind AS asset_kind, a.name AS asset_name, a.ident AS asset_ident
      FROM service_orders s LEFT JOIN customer_assets a ON a.id=s.asset_id
      WHERE s.company_id=$1 AND s.return_on IS NOT NULL AND s.return_done_at IS NULL AND s.status <> 'cancelled' AND s.return_on <= $2::date
      ORDER BY s.return_on LIMIT 300`, [cid(req), addDays(localDay(), q.days)])).rows;
    res.json(rows);
  });
  router.post('/service-orders/:id/return', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ return_on: day.nullable().optional(), done: z.boolean().optional() }), req.body);
    const r = await db.query(`UPDATE service_orders SET return_on=CASE WHEN $3::boolean THEN $4::date ELSE return_on END, return_done_at=CASE WHEN $5::boolean THEN now() WHEN $3::boolean THEN NULL ELSE return_done_at END, updated_at=now()
      WHERE id=$1 AND company_id=$2`, [req.params.id, cid(req), d.return_on !== undefined, d.return_on || null, !!d.done]);
    if (!r.rowCount) throw new HttpError(404, 'Ordem de serviço não encontrada');
    res.json({ ok: true });
  });

  // ================= PACOTES DE SERVICOS (banhos, aulas, cortes) =================
  router.get('/packages', async (req, res) => {
    const q = parse(z.object({ customer_id: z.coerce.number().int().optional(), all: z.string().optional() }), req.query);
    const rows = (await db.query(`SELECT k.*, c.name AS customer_name, c.whatsapp, c.phone, a.name AS asset_name,
        (k.valid_until IS NOT NULL AND k.valid_until < CURRENT_DATE) AS expired
      FROM customer_packages k JOIN customers c ON c.id=k.customer_id LEFT JOIN customer_assets a ON a.id=k.asset_id
      WHERE k.company_id=$1 AND ($2::bigint IS NULL OR k.customer_id=$2) AND ($3::boolean OR (k.active AND k.used_uses < k.total_uses))
      ORDER BY k.id DESC LIMIT 500`, [cid(req), q.customer_id || null, q.all === '1'])).rows;
    res.json(rows);
  });
  router.post('/packages', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ customer_id: z.coerce.number().int().positive(), asset_id: z.coerce.number().int().positive().optional().nullable(), description: z.string().trim().min(2).max(120),
      total_uses: z.coerce.number().int().min(1).max(500), price: z.coerce.number().min(0).max(100000).default(0), valid_until: day.optional().nullable().or(z.literal('')).transform((v) => v || null) }), req.body);
    await assetCustomer(req, d.customer_id);
    if (d.asset_id && !(await db.query('SELECT 1 FROM customer_assets WHERE id=$1 AND company_id=$2', [d.asset_id, cid(req)])).rowCount) throw new HttpError(400, 'Pet ou item inválido');
    const k = (await db.query('INSERT INTO customer_packages (company_id, customer_id, asset_id, description, total_uses, price, valid_until, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [cid(req), d.customer_id, d.asset_id || null, d.description, d.total_uses, round2(d.price), d.valid_until, req.user.id])).rows[0];
    await audit({ req, action: 'package.created', entity: 'customer_packages', entityId: k.id, data: { uses: d.total_uses } });
    res.status(201).json(k);
  });
  router.post('/packages/:id/use', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ order_id: z.coerce.number().int().positive().optional().nullable(), note: opt(200) }), req.body || {});
    const out = await db.tx(async (c) => {
      const k = (await c.query('SELECT * FROM customer_packages WHERE id=$1 AND company_id=$2 FOR UPDATE', [req.params.id, cid(req)])).rows[0];
      if (!k || !k.active) throw new HttpError(404, 'Pacote não encontrado');
      if (k.used_uses >= k.total_uses) throw new HttpError(409, 'Este pacote já foi todo usado');
      if (k.valid_until && ymd(k.valid_until) < localDay()) throw new HttpError(409, 'Este pacote está vencido');
      if (d.order_id) {
        const o = (await c.query('SELECT id, sale_id, package_id FROM service_orders WHERE id=$1 AND company_id=$2', [d.order_id, cid(req)])).rows[0];
        if (!o) throw new HttpError(400, 'Ordem de serviço inválida');
        if (o.package_id) throw new HttpError(409, 'Este atendimento já usou um pacote');
        if (o.sale_id) throw new HttpError(409, 'Este atendimento já foi cobrado');
        await c.query('UPDATE service_orders SET package_id=$2, price=0, updated_at=now() WHERE id=$1', [o.id, k.id]);
        await c.query("INSERT INTO service_order_events (order_id, company_id, status, note, user_id) SELECT id, company_id, status, $2, $3 FROM service_orders WHERE id=$1", [o.id, `Usou o pacote "${k.description}" (${k.used_uses + 1}/${k.total_uses})`, req.user.id]);
      }
      await c.query('INSERT INTO package_uses (package_id, company_id, order_id, user_id, note) VALUES ($1,$2,$3,$4,$5)', [k.id, cid(req), d.order_id || null, req.user.id, d.note]);
      return (await c.query('UPDATE customer_packages SET used_uses=used_uses+1 WHERE id=$1 RETURNING *', [k.id])).rows[0];
    });
    await audit({ req, action: 'package.used', entity: 'customer_packages', entityId: out.id, data: { order_id: d.order_id, used: out.used_uses } });
    res.json(out);
  });
  router.post('/packages/:id/cancel', async (req, res) => {
    manager(req);
    const r = await db.query('UPDATE customer_packages SET active=false WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)]);
    if (!r.rowCount) throw new HttpError(404, 'Pacote não encontrado');
    await audit({ req, action: 'package.cancelled', entity: 'customer_packages', entityId: Number(req.params.id) });
    res.json({ ok: true });
  });

  // ================= ACADEMIA: CHECK-IN E FREQUENCIA =================
  const checkinSummary = async (companyId) => {
    const cfg = await storeSettings.get(companyId);
    const members = (await db.query(`SELECT c.id, c.name, c.whatsapp, c.phone, c.checkin_token IS NOT NULL AS has_link,
        (SELECT max(at) FROM gym_checkins g WHERE g.customer_id=c.id) AS last_at,
        (SELECT count(*)::int FROM gym_checkins g WHERE g.customer_id=c.id AND g.at >= date_trunc('month', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}') AS month_n
      FROM customers c WHERE c.company_id=$1 AND EXISTS (SELECT 1 FROM customer_plans p WHERE p.customer_id=c.id AND p.active) ORDER BY c.name`, [companyId])).rows;
    const limit = Date.now() - cfg.gym.absent_days * 86400000;
    return { members, absent: members.filter((m) => !m.last_at || new Date(m.last_at).getTime() < limit), absent_days: cfg.gym.absent_days };
  };
  router.get('/checkins', async (req, res) => {
    const q = parse(z.object({ date: day.optional() }), req.query);
    const d = q.date || localDay();
    const rows = (await db.query(`SELECT g.id, g.at, g.source, c.id AS customer_id, c.name, u.name AS user_name FROM gym_checkins g JOIN customers c ON c.id=g.customer_id LEFT JOIN users u ON u.id=g.user_id
      WHERE g.company_id=$1 AND (g.at AT TIME ZONE '${TZ}')::date = $2::date ORDER BY g.at DESC`, [cid(req), d])).rows;
    res.json({ date: d, rows, ...(await checkinSummary(cid(req))) });
  });
  const doCheckin = async (companyId, customerId, source, userId) => {
    const recent = (await db.query("SELECT at FROM gym_checkins WHERE customer_id=$1 AND at > now() - interval '60 minutes' ORDER BY at DESC LIMIT 1", [customerId])).rows[0];
    if (recent) return { duplicate: true, at: recent.at };
    const r = (await db.query('INSERT INTO gym_checkins (company_id, customer_id, source, user_id) VALUES ($1,$2,$3,$4) RETURNING at', [companyId, customerId, source, userId || null])).rows[0];
    return { duplicate: false, at: r.at };
  };
  router.post('/checkins', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ customer_id: z.coerce.number().int().positive() }), req.body);
    await assetCustomer(req, d.customer_id);
    res.status(201).json(await doCheckin(cid(req), d.customer_id, 'staff', req.user.id));
  });
  router.post('/customers/:id/checkin-link', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ renew: z.boolean().optional() }), req.body || {});
    const c = (await db.query('SELECT id, checkin_token FROM customers WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!c) throw new HttpError(404, 'Cliente não encontrado');
    let t = c.checkin_token;
    if (!t || d.renew) { t = sec.randomToken(18); await db.query('UPDATE customers SET checkin_token=$2 WHERE id=$1', [c.id, t]); }
    res.json({ url: `${process.env.APP_URL || ''}/checkin/${t}`, token: t });
  });

  // ================= TELA DA COZINHA =================
  router.get('/kitchen', async (req, res) => {
    const rows = (await db.query(`SELECT i.id, i.name, i.quantity, i.notes, i.prep_status, i.created_at, i.prep_at, t.id AS tab_id, t.label, u.name AS added_by_name
      FROM tab_items i JOIN tabs t ON t.id=i.tab_id LEFT JOIN users u ON u.id=i.added_by
      WHERE i.company_id=$1 AND i.status='ordered' AND t.status='open' AND i.prep_status IN ('new','preparing','ready') AND i.created_at > now() - interval '18 hours'
      ORDER BY i.created_at`, [cid(req)])).rows;
    res.json({ rows, now: new Date().toISOString() });
  });
  router.post('/kitchen/:itemId', async (req, res) => {
    need(req, 'sales.create');
    const d = parse(z.object({ status: z.enum(['new', 'preparing', 'ready', 'served']) }), req.body);
    const r = await db.query("UPDATE tab_items SET prep_status=$3, prep_at=now() WHERE id=$1 AND company_id=$2 AND status='ordered' RETURNING id", [req.params.itemId, cid(req), d.status]);
    if (!r.rowCount) throw new HttpError(404, 'Item não encontrado');
    res.json({ ok: true });
  });

  // ================= COMISSAO POR SERVICO =================
  router.get('/services/commissions', async (req, res) => {
    const q = parse(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }), req.query);
    const isMgr = ['owner', 'manager', 'finance'].includes(req.user.role);
    const month = q.month || localDay().slice(0, 7);
    const cfg = (await storeSettings.get(cid(req))).services;
    const rows = (await db.query(`SELECT s.assigned_to AS user_id, u.name, count(*)::int AS services,
        round(sum(s.price + COALESCE((SELECT sum((i->>'quantity')::numeric * (i->>'unit_price')::numeric) FROM jsonb_array_elements(s.items) i WHERE (i->>'product_id') IS NULL),0)), 2) AS revenue
      FROM service_orders s JOIN users u ON u.id=s.assigned_to
      WHERE s.company_id=$1 AND s.status IN ('done','delivered') AND to_char(COALESCE(s.done_at, s.scheduled_at, s.created_at) AT TIME ZONE '${TZ}', 'YYYY-MM') = $2
        AND ($3::bigint IS NULL OR s.assigned_to=$3)
      GROUP BY s.assigned_to, u.name ORDER BY revenue DESC`, [cid(req), month, isMgr ? null : req.user.id])).rows;
    for (const r of rows) {
      r.pct = Number(cfg.commission_by_user[String(r.user_id)] ?? cfg.commission_pct ?? 0);
      r.commission = round2(Number(r.revenue) * r.pct / 100);
    }
    res.json({ month, rows, default_pct: cfg.commission_pct, total: round2(rows.reduce((t, r) => t + r.commission, 0)) });
  });

  // ================= PDV: proxima validade de cada produto (alerta ao vender) =================
  router.get('/pdv/expiry', async (req, res) => {
    const lots = await require('./products').remainingLots(cid(req));
    const limit = addDays(localDay(), 7);
    const out = {};
    for (const [pid, l] of lots) { const first = l.map((x) => x.expires_on).sort()[0]; if (first && first <= limit) out[pid] = first; }
    res.json(out);
  });

  // ================= AGENDAMENTO ONLINE =================
  router.get('/booking', async (req, res) => {
    const co = (await db.query('SELECT booking_slug, trade_name FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const staff = (await db.query("SELECT id, name FROM users WHERE company_id=$1 AND status='active' ORDER BY name", [cid(req)])).rows;
    const cfg = (await storeSettings.get(cid(req))).booking;
    res.json({ slug: co.booking_slug, url: co.booking_slug ? `${process.env.APP_URL || ''}/agendar/${co.booking_slug}` : null, settings: cfg, staff });
  });
  router.put('/booking/slug', async (req, res) => {
    manager(req);
    const d = parse(z.object({ slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'Use de 3 a 40 letras minúsculas, números e hífen') }), req.body);
    await db.query('UPDATE companies SET booking_slug=$2 WHERE id=$1', [cid(req), d.slug]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Este endereço já está em uso. Escolha outro.'); throw e; });
    res.json({ slug: d.slug, url: `${process.env.APP_URL || ''}/agendar/${d.slug}` });
  });
}

function publicRoutes(router) {
  const { rateLimit } = require('express-rate-limit');
  const lim = rateLimit({ windowMs: 15 * 60 * 1000, limit: Number(process.env.BOOKING_RATE_LIMIT || 30), standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas. Aguarde alguns minutos.' } });

  // ---------- check-in do aluno pelo link/QR pessoal ----------
  const byToken = async (token) => {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw new HttpError(404, 'Link inválido');
    const c = (await db.query(`SELECT c.id, c.name, c.company_id, co.trade_name, co.status FROM customers c JOIN companies co ON co.id=c.company_id WHERE c.checkin_token=$1`, [token])).rows[0];
    if (!c) throw new HttpError(404, 'Link inválido ou trocado pela academia');
    return c;
  };
  router.get('/checkin/:token', async (req, res) => {
    const c = await byToken(req.params.token);
    const n = (await db.query(`SELECT count(*)::int AS n FROM gym_checkins WHERE customer_id=$1 AND at >= date_trunc('month', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}'`, [c.id])).rows[0].n;
    const last = (await db.query('SELECT max(at) AS at FROM gym_checkins WHERE customer_id=$1', [c.id])).rows[0].at;
    const plan = (await db.query("SELECT count(*)::int AS late FROM customer_plan_charges WHERE customer_id=$1 AND status='open' AND due_on < CURRENT_DATE", [c.id])).rows[0].late;
    res.json({ name: c.name.split(/\s+/)[0], store: c.trade_name, month_n: n, last_at: last, late: plan > 0 });
  });
  router.post('/checkin/:token', lim, async (req, res) => {
    const c = await byToken(req.params.token);
    if (c.status !== 'active' && c.status !== 'overdue') throw new HttpError(403, 'Check-in indisponível nesta academia');
    const recent = (await db.query("SELECT at FROM gym_checkins WHERE customer_id=$1 AND at > now() - interval '60 minutes' LIMIT 1", [c.id])).rows[0];
    if (recent) return res.json({ duplicate: true, at: recent.at });
    const r = (await db.query("INSERT INTO gym_checkins (company_id, customer_id, source) VALUES ($1,$2,'qr') RETURNING at", [c.company_id, c.id])).rows[0];
    res.status(201).json({ duplicate: false, at: r.at });
  });

  // ---------- agendamento online ----------
  const bySlug = async (slug) => {
    if (!/^[a-z0-9-]{3,40}$/.test(slug)) throw new HttpError(404, 'Agenda não encontrada');
    const co = (await db.query("SELECT id, trade_name, phone, whatsapp, city, status, is_demo FROM companies WHERE lower(booking_slug)=$1", [slug])).rows[0];
    if (!co || !['active', 'overdue'].includes(co.status)) throw new HttpError(404, 'Agenda não encontrada');
    const cfg = (await storeSettings.get(co.id)).booking;
    if (!cfg.enabled || !cfg.services.length) throw new HttpError(404, 'Esta loja não está recebendo agendamentos online no momento');
    const staff = (await db.query("SELECT id, name FROM users WHERE company_id=$1 AND status='active' AND id = ANY($2) ORDER BY name", [co.id, cfg.staff])).rows;
    if (!staff.length) throw new HttpError(404, 'Esta loja não está recebendo agendamentos online no momento');
    return { co, cfg, staff };
  };
  router.get('/booking/:slug', async (req, res) => {
    const { co, cfg, staff } = await bySlug(req.params.slug);
    const q = parse(z.object({ date: day.optional(), service: z.coerce.number().int().min(0).optional() }), req.query);
    const out = { store: co.trade_name, city: co.city, whatsapp: co.whatsapp || co.phone || null, message: cfg.message, services: cfg.services,
      staff: staff.map((s) => ({ id: s.id, name: s.name.split(/\s+/)[0] })), days: cfg.days, advance_days: cfg.advance_days, today: localDay() };
    if (q.date && q.service != null && cfg.services[q.service]) {
      if (q.date < localDay() || q.date > addDays(localDay(), cfg.advance_days)) out.slots = [];
      else out.slots = (await freeSlots(co.id, cfg, q.date, cfg.services[q.service].minutes, staff.map((s) => s.id))).map((s) => ({ time: s.time, at: s.at, staff: s.staff }));
    }
    res.json(out);
  });
  router.post('/booking/:slug', lim, async (req, res) => {
    const { co, cfg, staff } = await bySlug(req.params.slug);
    const d = parse(z.object({ service: z.coerce.number().int().min(0), date: day, time: z.string().regex(/^\d{2}:\d{2}$/), staff_id: z.coerce.number().int().optional().nullable(),
      name: z.string().trim().min(3, 'Informe seu nome').max(120), phone: z.string().trim().min(10, 'Informe seu WhatsApp com DDD').max(30), notes: opt(300), website: z.string().max(0).optional() }), req.body);
    const sv = cfg.services[d.service]; if (!sv) throw new HttpError(400, 'Serviço inválido');
    const slots = await freeSlots(co.id, cfg, d.date, sv.minutes, staff.map((s) => s.id));
    const slot = slots.find((s) => s.time === d.time);
    if (!slot || (d.staff_id && !slot.staff.includes(d.staff_id))) throw new HttpError(409, 'Este horário acabou de ser ocupado. Escolha outro.');
    const who = d.staff_id || slot.staff[0];
    const phone = d.phone.replace(/\D/g, '');
    const o = await db.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['so:' + co.id]);
      const clash = (await c.query(`SELECT 1 FROM service_orders WHERE company_id=$1 AND assigned_to=$2 AND status <> 'cancelled' AND scheduled_at IS NOT NULL
        AND tstzrange(scheduled_at, scheduled_at + make_interval(mins => duration_min)) && tstzrange($3::timestamptz, $3::timestamptz + make_interval(mins => $4::int))`, [co.id, who, slot.at, sv.minutes])).rowCount;
      if (clash) throw new HttpError(409, 'Este horário acabou de ser ocupado. Escolha outro.');
      const cu = (await c.query("SELECT id FROM customers WHERE company_id=$1 AND regexp_replace(COALESCE(whatsapp, phone, ''), '\\D', '', 'g') IN ($2, '55' || $2) LIMIT 1", [co.id, phone])).rows[0];
      const n = (await c.query('SELECT COALESCE(max(number),0)+1 AS n FROM service_orders WHERE company_id=$1', [co.id])).rows[0].n;
      const row = (await c.query(`INSERT INTO service_orders (company_id, number, kind, customer_id, customer_name, phone, title, description, scheduled_at, duration_min, assigned_to, status, price, source)
        VALUES ($1,$2,'agenda',$3,$4,$5,$6,$7,$8,$9,$10,'scheduled',$11,'online') RETURNING id, number`, [co.id, n, cu?.id || null, d.name, phone, sv.name, d.notes, slot.at, sv.minutes, who, round2(sv.price)])).rows[0];
      await c.query("INSERT INTO service_order_events (order_id, company_id, status, note) VALUES ($1,$2,'scheduled','Agendado pelo cliente no link online')", [row.id, co.id]);
      await c.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'service_order',$2,$3)",
        [co.id, `📅 Novo agendamento online: ${sv.name}`, `${d.name} marcou ${sv.name} para ${d.date.split('-').reverse().join('/')} às ${d.time} com ${staff.find((s) => Number(s.id) === Number(who))?.name || 'a equipe'}. WhatsApp: ${phone}.`]);
      return row;
    });
    res.status(201).json({ ok: true, number: o.number, at: slot.at, service: sv.name, staff: staff.find((s) => Number(s.id) === Number(who))?.name.split(/\s+/)[0] });
  });
}

module.exports = { storeRoutes, publicRoutes, freeSlots, ASSET_FIELDS };
