// Balanco de estoque pelo celular, entregas do catalogo (entregadores, "saiu para entrega") e
// mensalidade no cartao recorrente (assinatura do Mercado Pago).
const { z } = require('zod');
const crypto = require('crypto');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const storeSettings = require('../lib/storeSettings');
const { localDay } = require('../lib/day');

const MP_API = () => process.env.MP_API_URL || 'https://api.mercadopago.com';
const APP_URL = () => (process.env.APP_URL || '').replace(/\/$/, '');
const hasPerm = (u, p) => u.role === 'owner' || (u.permissions || []).includes(p);
const need = (req, p) => { if (!hasPerm(req.user, p)) throw new HttpError(403, 'Sem permissão para esta ação'); };
const manager = (req) => { if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente pode fazer isso'); };
const financeOk = (req) => { if (!(['owner', 'manager', 'finance'].includes(req.user.role) || hasPerm(req.user, 'finance.view'))) throw new HttpError(403, 'Sem permissão para mensalidades'); };
const tok = (n = 24) => crypto.randomBytes(n).toString('base64url').slice(0, n);
const q3 = (v) => Math.round(Number(v) * 1000) / 1000;

async function mp(companyId, method, path, body) {
  const enc = (await db.query('SELECT mp_access_token_enc FROM companies WHERE id=$1', [companyId])).rows[0]?.mp_access_token_enc;
  if (!enc) throw new HttpError(400, 'Cadastre o Access Token do Mercado Pago da loja em Configurações → Pix automático para cobrar no cartão.', { code: 'MP_NOT_CONFIGURED' });
  let r;
  try { r = await fetch(MP_API() + path, { method, headers: { Authorization: 'Bearer ' + sec.decrypt(enc), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); } catch (e) { throw new HttpError(502, 'Não foi possível falar com o Mercado Pago: ' + e.message); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, 'Mercado Pago: ' + (data.message || data.error || 'HTTP ' + r.status));
  return data;
}

/** Confere as cobrancas aprovadas no cartao e da baixa nas mensalidades em aberto (mais antigas primeiro). */
async function syncCardPlan(plan) {
  const out = { paid: 0, status: plan.card_status };
  const pre = await mp(plan.company_id, 'GET', `/preapproval/${encodeURIComponent(plan.mp_preapproval_id)}`);
  const status = pre.status || plan.card_status;
  if (status !== plan.card_status) await db.query('UPDATE customer_plans SET card_status=$2 WHERE id=$1', [plan.id, status]);
  out.status = status;
  const list = await mp(plan.company_id, 'GET', `/authorized_payments/search?preapproval_id=${encodeURIComponent(plan.mp_preapproval_id)}&limit=50`).catch(() => ({ results: [] }));
  const approved = (list.results || []).filter((p) => ['processed', 'approved', 'accredited'].includes(p.status) || ['approved', 'accredited'].includes(p.payment?.status))
    .sort((a, b) => String(a.date_created || a.debit_date || '').localeCompare(String(b.date_created || b.debit_date || '')));
  for (const p of approved) {
    const pid = String(p.id);
    if ((await db.query('SELECT 1 FROM customer_plan_charges WHERE mp_auth_payment_id=$1', [pid])).rowCount) continue;
    const ch = (await db.query("SELECT id FROM customer_plan_charges WHERE plan_id=$1 AND status='open' ORDER BY due_on LIMIT 1", [plan.id])).rows[0];
    if (!ch) break;
    await db.query("UPDATE customer_plan_charges SET status='paid', paid_at=now(), paid_method='credit', mp_auth_payment_id=$2 WHERE id=$1 AND status='open'", [ch.id, pid]);
    out.paid++;
  }
  return out;
}
async function syncCards() {
  const plans = (await db.query("SELECT * FROM customer_plans WHERE mp_preapproval_id IS NOT NULL AND active AND card_status IN ('authorized','pending') LIMIT 2000")).rows;
  let paid = 0;
  for (const p of plans) { try { paid += (await syncCardPlan(p)).paid; } catch (e) { console.error('[cartão recorrente]', p.id, e.message); } }
  return { plans: plans.length, paid };
}

function storeRoutes(router, { cid, stockMove, defaultBranch }) {
  // ================= BALANCO DE ESTOQUE =================
  const loadCount = async (req, id) => {
    const c = (await db.query('SELECT sc.*, b.name AS branch FROM stock_counts sc JOIN branches b ON b.id=sc.branch_id WHERE sc.id=$1 AND sc.company_id=$2', [id, cid(req)])).rows[0];
    if (!c) throw new HttpError(404, 'Balanço não encontrado');
    return c;
  };
  const items = async (count) => (await db.query(`SELECT i.product_id, i.counted, p.name, p.barcode, p.sku, p.unit, COALESCE(i.expected, st.quantity, 0) AS expected, i.updated_at
    FROM stock_count_items i JOIN products p ON p.id=i.product_id LEFT JOIN stock st ON st.product_id=i.product_id AND st.branch_id=$2 WHERE i.count_id=$1 ORDER BY i.updated_at DESC`, [count.id, count.branch_id])).rows
    .map((r) => ({ ...r, counted: Number(r.counted), expected: Number(r.expected), diff: q3(Number(r.counted) - Number(r.expected)) }));
  router.get('/stock-counts', async (req, res) => {
    need(req, 'stock.view');
    res.json((await db.query(`SELECT sc.id, sc.name, sc.status, sc.created_at, sc.applied_at, sc.summary, b.name AS branch, u.name AS user_name, (SELECT count(*)::int FROM stock_count_items i WHERE i.count_id=sc.id) AS items
      FROM stock_counts sc JOIN branches b ON b.id=sc.branch_id LEFT JOIN users u ON u.id=sc.created_by WHERE sc.company_id=$1 ORDER BY sc.id DESC LIMIT 100`, [cid(req)])).rows);
  });
  router.post('/stock-counts', async (req, res) => {
    need(req, 'stock.view');
    const d = parse(z.object({ name: z.string().trim().max(80).optional(), branch_id: z.coerce.number().int().optional() }), req.body || {});
    const branch = await defaultBranch(db, cid(req), d.branch_id);
    const open = (await db.query("SELECT id FROM stock_counts WHERE company_id=$1 AND branch_id=$2 AND status='open'", [cid(req), branch])).rows[0];
    if (open) return res.json({ id: open.id, existing: true });
    const c = (await db.query('INSERT INTO stock_counts (company_id, branch_id, name, created_by) VALUES ($1,$2,$3,$4) RETURNING id', [cid(req), branch, d.name || `Balanço de ${localDay().split('-').reverse().join('/')}`, req.user.id])).rows[0];
    res.status(201).json(c);
  });
  router.get('/stock-counts/:id', async (req, res) => {
    need(req, 'stock.view');
    const c = await loadCount(req, req.params.id);
    const its = await items(c);
    const notCounted = c.status === 'open' ? (await db.query(`SELECT count(*)::int AS n, COALESCE(sum(st.quantity),0) AS q FROM stock st JOIN products p ON p.id=st.product_id
      WHERE st.branch_id=$1 AND st.company_id=$2 AND st.quantity <> 0 AND p.active AND NOT EXISTS (SELECT 1 FROM stock_count_items i WHERE i.count_id=$3 AND i.product_id=st.product_id)`, [c.branch_id, cid(req), c.id])).rows[0] : null;
    res.json({ ...c, items: its, not_counted: notCounted ? { products: notCounted.n, quantity: Number(notCounted.q) } : null });
  });
  const findProduct = async (req, code) => (await db.query(`SELECT id, name, unit FROM products WHERE company_id=$1 AND active AND kind <> 'group' AND (barcode=$2 OR sku=$2 OR internal_code=$2) ORDER BY (barcode=$2) DESC LIMIT 1`, [cid(req), code])).rows[0];
  router.post('/stock-counts/:id/scan', async (req, res) => {
    need(req, 'stock.view');
    const c = await loadCount(req, req.params.id);
    if (c.status !== 'open') throw new HttpError(409, 'Este balanço já foi encerrado');
    const d = parse(z.object({ code: z.string().trim().max(60).optional(), product_id: z.coerce.number().int().positive().optional(), qty: z.coerce.number().min(-99999).max(99999).default(1), mode: z.enum(['add', 'set']).default('add') }), req.body);
    let p;
    if (d.product_id) p = (await db.query("SELECT id, name, unit FROM products WHERE id=$1 AND company_id=$2 AND active AND kind <> 'group'", [d.product_id, cid(req)])).rows[0];
    else if (d.code) p = await findProduct(req, d.code);
    if (!p) throw new HttpError(404, d.code ? `Código ${d.code} não encontrado nos produtos` : 'Produto não encontrado', { code: 'NOT_FOUND' });
    const r = (await db.query(`INSERT INTO stock_count_items (count_id, company_id, product_id, counted, updated_by) VALUES ($1,$2,$3,GREATEST($4::numeric,0),$5)
      ON CONFLICT (count_id, product_id) DO UPDATE SET counted=GREATEST(CASE WHEN $6 THEN $4::numeric ELSE stock_count_items.counted + $4::numeric END, 0), updated_by=$5, updated_at=now() RETURNING counted`,
      [c.id, cid(req), p.id, q3(d.qty), req.user.id, d.mode === 'set'])).rows[0];
    const st = Number((await db.query('SELECT quantity FROM stock WHERE branch_id=$1 AND product_id=$2', [c.branch_id, p.id])).rows[0]?.quantity || 0);
    res.json({ product_id: p.id, name: p.name, unit: p.unit, counted: Number(r.counted), expected: st, diff: q3(Number(r.counted) - st) });
  });
  router.delete('/stock-counts/:id/items/:pid', async (req, res) => {
    need(req, 'stock.view');
    const c = await loadCount(req, req.params.id);
    if (c.status !== 'open') throw new HttpError(409, 'Este balanço já foi encerrado');
    await db.query('DELETE FROM stock_count_items WHERE count_id=$1 AND product_id=$2', [c.id, req.params.pid]);
    res.json({ ok: true });
  });
  router.post('/stock-counts/:id/cancel', async (req, res) => {
    need(req, 'products.edit');
    const c = await loadCount(req, req.params.id);
    if (c.status !== 'open') throw new HttpError(409, 'Este balanço já foi encerrado');
    await db.query("UPDATE stock_counts SET status='cancelled' WHERE id=$1", [c.id]);
    res.json({ ok: true });
  });
  router.post('/stock-counts/:id/apply', async (req, res) => {
    need(req, 'products.edit');
    const d = parse(z.object({ zero_missing: z.boolean().default(false) }), req.body || {});
    const c = await loadCount(req, req.params.id);
    if (c.status !== 'open') throw new HttpError(409, 'Este balanço já foi encerrado');
    const summary = await db.tx(async (t) => {
      if (!(await t.query("UPDATE stock_counts SET status='applied' WHERE id=$1 AND status='open'", [c.id])).rowCount) throw new HttpError(409, 'Este balanço já foi encerrado');
      const ref = `Balanço #${c.id}`;
      let up = 0, down = 0, same = 0, value = 0;
      const rows = (await t.query('SELECT i.product_id, i.counted, p.cost FROM stock_count_items i JOIN products p ON p.id=i.product_id WHERE i.count_id=$1', [c.id])).rows;
      for (const r of rows) {
        await t.query(`INSERT INTO stock (company_id, branch_id, product_id, quantity) VALUES ($1,$2,$3,0) ON CONFLICT (branch_id, product_id) DO NOTHING`, [cid(req), c.branch_id, r.product_id]);
        const cur = Number((await t.query('SELECT quantity FROM stock WHERE branch_id=$1 AND product_id=$2 FOR UPDATE', [c.branch_id, r.product_id])).rows[0].quantity);
        const delta = q3(Number(r.counted) - cur);
        await t.query('UPDATE stock_count_items SET expected=$3 WHERE count_id=$1 AND product_id=$2', [c.id, r.product_id, cur]);
        if (!delta) { same++; continue; }
        await stockMove(t, { companyId: cid(req), branchId: c.branch_id, productId: r.product_id, kind: 'inventory', delta, userId: req.user.id, reference: ref, allowNegative: true });
        if (delta > 0) up++; else down++;
        value += delta * Number(r.cost || 0);
      }
      let zeroed = 0;
      if (d.zero_missing) {
        const miss = (await t.query(`SELECT st.product_id, st.quantity, p.cost FROM stock st JOIN products p ON p.id=st.product_id WHERE st.branch_id=$1 AND st.company_id=$2 AND st.quantity <> 0 AND p.active
          AND NOT EXISTS (SELECT 1 FROM stock_count_items i WHERE i.count_id=$3 AND i.product_id=st.product_id)`, [c.branch_id, cid(req), c.id])).rows;
        for (const m of miss) { await stockMove(t, { companyId: cid(req), branchId: c.branch_id, productId: m.product_id, kind: 'inventory', delta: -Number(m.quantity), userId: req.user.id, reference: ref + ' (não contado)', allowNegative: true }); zeroed++; value -= Number(m.quantity) * Number(m.cost || 0); }
      }
      const sm = { counted: rows.length, up, down, same, zeroed, value: round2(value) };
      await t.query('UPDATE stock_counts SET applied_by=$2, applied_at=now(), zero_missing=$3, summary=$4 WHERE id=$1', [c.id, req.user.id, d.zero_missing, JSON.stringify(sm)]);
      return sm;
    });
    await audit({ req, action: 'stock_count.applied', entity: 'stock_counts', entityId: c.id, data: summary });
    res.json(summary);
  });

  // ================= ENTREGAS =================
  router.get('/couriers', async (req, res) => {
    res.json((await db.query(`SELECT k.id, k.name, k.phone, k.active, k.token, (SELECT count(*)::int FROM catalog_orders o WHERE o.courier_id=k.id AND o.delivery_status='out') AS out_now,
      (SELECT count(*)::int FROM catalog_orders o WHERE o.courier_id=k.id AND o.delivery_status='delivered' AND o.delivered_at > now() - interval '30 days') AS delivered_30d
      FROM couriers k WHERE k.company_id=$1 ORDER BY k.active DESC, k.name`, [cid(req)])).rows.map((k) => ({ ...k, url: `${APP_URL()}/entregador/${k.token}` })));
  });
  router.post('/couriers', async (req, res) => {
    manager(req);
    const d = parse(z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().max(30).optional().nullable() }), req.body);
    const k = (await db.query('INSERT INTO couriers (company_id, name, phone, token) VALUES ($1,$2,$3,$4) RETURNING *', [cid(req), d.name, d.phone || null, tok(28)])).rows[0];
    res.status(201).json({ ...k, url: `${APP_URL()}/entregador/${k.token}` });
  });
  router.put('/couriers/:id', async (req, res) => {
    manager(req);
    const d = parse(z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().max(30).optional().nullable(), active: z.boolean(), new_link: z.boolean().optional() }), req.body);
    const k = (await db.query(`UPDATE couriers SET name=$3, phone=$4, active=$5, token=CASE WHEN $6 THEN $7 ELSE token END WHERE id=$1 AND company_id=$2 RETURNING *`, [req.params.id, cid(req), d.name, d.phone || null, d.active, Boolean(d.new_link), tok(28)])).rows[0];
    if (!k) throw new HttpError(404, 'Entregador não encontrado');
    res.json({ ...k, url: `${APP_URL()}/entregador/${k.token}` });
  });
  router.post('/catalog/orders/:id/delivery', async (req, res) => {
    const d = parse(z.object({ courier_id: z.coerce.number().int().positive().nullable().optional(), status: z.enum(['waiting', 'out', 'delivered']).optional() }), req.body);
    const o = (await db.query('SELECT * FROM catalog_orders WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!o) throw new HttpError(404, 'Pedido não encontrado');
    if (o.delivery !== 'entrega') throw new HttpError(400, 'Este pedido é para retirar na loja');
    if (d.courier_id && !(await db.query('SELECT 1 FROM couriers WHERE id=$1 AND company_id=$2 AND active', [d.courier_id, cid(req)])).rowCount) throw new HttpError(400, 'Entregador inválido');
    res.json(await setDelivery(o, { courier_id: d.courier_id === undefined ? o.courier_id : d.courier_id, status: d.status }));
  });
}

/** Atualiza a entrega e avisa o cliente pelo WhatsApp automatico quando sai. */
async function setDelivery(o, { courier_id, status }) {
  const st = status || o.delivery_status || 'waiting';
  const r = (await db.query(`UPDATE catalog_orders SET courier_id=$2, delivery_status=$3, out_at=CASE WHEN $3='out' AND out_at IS NULL THEN now() ELSE out_at END,
    delivered_at=CASE WHEN $3='delivered' THEN COALESCE(delivered_at, now()) ELSE delivered_at END, status=CASE WHEN $3='delivered' THEN 'done' WHEN status='new' THEN 'confirmed' ELSE status END, updated_at=now()
    WHERE id=$1 RETURNING *`, [o.id, courier_id || null, st])).rows[0];
  let whatsapp = null;
  if (st === 'out' && o.delivery_status !== 'out') {
    const k = courier_id ? (await db.query('SELECT name FROM couriers WHERE id=$1', [courier_id])).rows[0] : null;
    const co = (await db.query('SELECT trade_name FROM companies WHERE id=$1', [o.company_id])).rows[0];
    const wa = require('../services/whatsapp');
    whatsapp = (await wa.send(o.company_id, 'delivery', o.customer_phone, [wa.first(o.customer_name), o.code, co.trade_name, k?.name || 'nosso entregador'], `delivery:${o.id}`)).status;
  }
  return { ...r, whatsapp };
}

function publicRoutes(router) {
  const { rateLimit } = require('express-rate-limit');
  const lim = rateLimit({ windowMs: 5 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas. Aguarde um pouco.' } });
  const courier = async (t) => {
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(t)) throw new HttpError(404, 'Link de entregador inválido');
    const k = (await db.query('SELECT k.*, co.trade_name FROM couriers k JOIN companies co ON co.id=k.company_id WHERE k.token=$1 AND k.active', [t])).rows[0];
    if (!k) throw new HttpError(404, 'Link de entregador inválido ou desativado pela loja');
    return k;
  };
  router.get('/courier/:token', lim, async (req, res) => {
    const k = await courier(req.params.token);
    const orders = (await db.query(`SELECT id, code, customer_name, customer_phone, address, zone, total, payment, notes, items, delivery_status, out_at, delivered_at FROM catalog_orders
      WHERE company_id=$1 AND delivery='entrega' AND status <> 'cancelled' AND ((courier_id=$2 AND (delivery_status <> 'delivered' OR delivered_at > now() - interval '12 hours')) OR (courier_id IS NULL AND status='confirmed' AND COALESCE(delivery_status,'waiting')='waiting'))
      ORDER BY (courier_id IS NULL), id LIMIT 50`, [k.company_id, k.id])).rows;
    res.set('Cache-Control', 'no-store').json({ store: k.trade_name, name: k.name, orders: orders.map((o) => ({ ...o, mine: true })) });
  });
  router.post('/courier/:token/orders/:id', lim, async (req, res) => {
    const k = await courier(req.params.token);
    const d = parse(z.object({ status: z.enum(['out', 'delivered']) }), req.body);
    const o = (await db.query("SELECT * FROM catalog_orders WHERE id=$1 AND company_id=$2 AND delivery='entrega' AND status <> 'cancelled' AND (courier_id=$3 OR courier_id IS NULL)", [req.params.id, k.company_id, k.id])).rows[0];
    if (!o) throw new HttpError(404, 'Pedido não encontrado');
    const r = await setDelivery(o, { courier_id: k.id, status: d.status });
    if (d.status === 'delivered') await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'delivery',$2,$3)", [k.company_id, `✅ Pedido ${o.code} entregue`, `${k.name} entregou para ${o.customer_name}.`]);
    res.json({ ok: true, delivery_status: r.delivery_status });
  });
}

// ================= MENSALIDADE NO CARTAO =================
function planRoutes(router, { cid }) {
  const loadPlan = async (req) => {
    const p = (await db.query('SELECT p.*, c.name AS customer_name, c.email AS customer_email FROM customer_plans p JOIN customers c ON c.id=p.customer_id WHERE p.id=$1 AND p.company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!p) throw new HttpError(404, 'Mensalidade não encontrada');
    return p;
  };
  router.post('/plans/:id/card', async (req, res) => {
    financeOk(req);
    const p = await loadPlan(req);
    if (!p.active) throw new HttpError(400, 'Esta mensalidade está desativada');
    const d = parse(z.object({ email: z.string().trim().email('E-mail inválido').max(120).optional() }), req.body || {});
    const email = d.email || p.customer_email;
    if (!email) throw new HttpError(400, 'Informe o e-mail do cliente: o Mercado Pago exige para a assinatura no cartão', { code: 'EMAIL_REQUIRED' });
    if (p.mp_preapproval_id && ['pending', 'authorized'].includes(p.card_status)) await mp(cid(req), 'PUT', `/preapproval/${encodeURIComponent(p.mp_preapproval_id)}`, { status: 'cancelled' }).catch(() => null);
    const co = (await db.query('SELECT trade_name FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const today = localDay();
    const [y, m] = today.split('-').map(Number);
    let start = new Date(Date.UTC(y, m - 1, p.due_day, 12));
    if (start.toISOString().slice(0, 10) < today) start = new Date(Date.UTC(y, m, p.due_day, 12));
    const pre = await mp(cid(req), 'POST', '/preapproval', {
      reason: `${p.description} · ${co.trade_name}`.slice(0, 120), external_reference: `plan-${p.id}`, payer_email: email, back_url: APP_URL() || 'https://arcasistemas.online',
      auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: round2(p.amount), currency_id: 'BRL', start_date: start.toISOString() }, status: 'pending',
    });
    const r = (await db.query('UPDATE customer_plans SET mp_preapproval_id=$2, card_status=$3, card_link=$4, card_email=$5 WHERE id=$1 RETURNING id, card_status, card_link', [p.id, String(pre.id), pre.status || 'pending', pre.init_point || pre.sandbox_init_point || null, email])).rows[0];
    await audit({ req, action: 'customer_plan.card_link', entity: 'customer_plans', entityId: p.id, data: { mp: pre.id } });
    res.status(201).json({ ...r, customer_name: p.customer_name });
  });
  router.post('/plans/:id/card/refresh', async (req, res) => {
    financeOk(req);
    const p = await loadPlan(req);
    if (!p.mp_preapproval_id) throw new HttpError(400, 'Esta mensalidade não tem cartão');
    res.json(await syncCardPlan(p));
  });
  router.delete('/plans/:id/card', async (req, res) => {
    financeOk(req);
    const p = await loadPlan(req);
    if (p.mp_preapproval_id) await mp(cid(req), 'PUT', `/preapproval/${encodeURIComponent(p.mp_preapproval_id)}`, { status: 'cancelled' }).catch(() => null);
    await db.query("UPDATE customer_plans SET card_status='cancelled' WHERE id=$1", [p.id]);
    await audit({ req, action: 'customer_plan.card_cancelled', entity: 'customer_plans', entityId: p.id });
    res.json({ ok: true });
  });
}

module.exports = { storeRoutes, publicRoutes, planRoutes, syncCards, syncCardPlan, setDelivery };
