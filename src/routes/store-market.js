// Mercado Livre e Shopee: a loja conecta a conta (autorizacao OAuth), os pedidos pagos entram no sistema
// baixando o estoque e o estoque do sistema e enviado para os anuncios vinculados (por SKU / codigo).
const { z } = require('zod');
const crypto = require('crypto');
const db = require('../db');
const sec = require('../lib/security');
const integ = require('../lib/integrations');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');

const ML_API = () => process.env.ML_API_URL || 'https://api.mercadolibre.com';
const ML_AUTH = () => process.env.ML_AUTH_URL || 'https://auth.mercadolivre.com.br';
const SHOPEE_API = () => process.env.SHOPEE_API_URL || 'https://partner.shopeemobile.com';
const APP_URL = () => (process.env.APP_URL || 'https://arcasistemas.online').replace(/\/$/, '');
const NAMES = { ml: 'Mercado Livre', shopee: 'Shopee' };
const manager = (req) => { if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente pode alterar os marketplaces'); };
const callbackUrl = (ch) => `${APP_URL()}/api/public/marketplace/${ch}/callback`;
const ready = (ch) => (ch === 'ml' ? Boolean(integ.get('ml_client_id') && integ.get('ml_client_secret')) : Boolean(integ.get('shopee_partner_id') && integ.get('shopee_partner_key')));
let helpers = {};

// ---------- estado assinado do OAuth (qual loja esta conectando) ----------
const KEY = () => process.env.APP_ENCRYPTION_KEY || process.env.SESSION_SECRET || 'arca-dev';
const signState = (companyId, userId, ch) => { const raw = `${ch}.${companyId}.${userId}.${Date.now()}`; return Buffer.from(raw).toString('base64url') + '.' + crypto.createHmac('sha256', KEY()).update(raw).digest('base64url').slice(0, 32); };
function readState(state, ch) {
  const [b, sig] = String(state || '').split('.');
  if (!b || !sig) return null;
  const raw = Buffer.from(b, 'base64url').toString();
  const ok = crypto.createHmac('sha256', KEY()).update(raw).digest('base64url').slice(0, 32);
  if (sig.length !== ok.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(ok))) return null;
  const [c, companyId, userId, ts] = raw.split('.');
  if (c !== ch || Date.now() - Number(ts) > 30 * 60 * 1000) return null;
  return { companyId: Number(companyId), userId: Number(userId) };
}

async function http(url, opts = {}) {
  let r;
  try { r = await fetch(url, opts); } catch (e) { throw new Error('sem conexão: ' + e.message); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) { const e = new Error(data.message || data.error_description || data.msg || (typeof data.error === 'string' ? data.error : '') || 'HTTP ' + r.status); e.status = r.status; throw e; }
  return data;
}

// ================= MERCADO LIVRE =================
const ML = {
  authUrl: (state) => `${ML_AUTH()}/authorization?response_type=code&client_id=${encodeURIComponent(integ.get('ml_client_id'))}&redirect_uri=${encodeURIComponent(callbackUrl('ml'))}&state=${encodeURIComponent(state)}`,
  token: (params) => http(ML_API() + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ client_id: integ.get('ml_client_id'), client_secret: integ.get('ml_client_secret'), ...params }) }),
  async exchange(q) {
    const t = await ML.token({ grant_type: 'authorization_code', code: q.code, redirect_uri: callbackUrl('ml') });
    const me = await http(`${ML_API()}/users/me`, { headers: { Authorization: 'Bearer ' + t.access_token } }).catch(() => ({}));
    return { seller_id: String(t.user_id || me.id), name: me.nickname || null, access: t.access_token, refresh: t.refresh_token, expires_in: t.expires_in };
  },
  async refresh(acc) { const t = await ML.token({ grant_type: 'refresh_token', refresh_token: sec.decrypt(acc.refresh_enc) }); return { access: t.access_token, refresh: t.refresh_token || sec.decrypt(acc.refresh_enc), expires_in: t.expires_in }; },
  get: (acc, path) => http(ML_API() + path, { headers: { Authorization: 'Bearer ' + acc.token } }),
  put: (acc, path, body) => http(ML_API() + path, { method: 'PUT', headers: { Authorization: 'Bearer ' + acc.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  async orders(acc, since) {
    const d = await ML.get(acc, `/orders/search?seller=${encodeURIComponent(acc.seller_id)}&order.date_created.from=${encodeURIComponent(since.toISOString().replace('Z', '-00:00'))}&sort=date_desc&limit=50`);
    return (d.results || []).map((o) => ({
      id: String(o.id), status: o.status === 'paid' ? 'paid' : o.status === 'cancelled' ? 'cancelled' : 'other', buyer: o.buyer?.nickname || o.buyer?.first_name || null, total: Number(o.total_amount || o.paid_amount || 0), at: o.date_created,
      items: (o.order_items || []).map((i) => ({ external_id: String(i.item?.id || ''), model_id: i.item?.variation_id ? String(i.item.variation_id) : '', sku: i.item?.seller_sku || i.item?.seller_custom_field || null, title: i.item?.title || '', qty: Number(i.quantity || 1), price: Number(i.unit_price || 0) })),
    }));
  },
  async listings(acc) {
    const ids = []; let offset = 0;
    for (let n = 0; n < 20; n++) { const d = await ML.get(acc, `/users/${encodeURIComponent(acc.seller_id)}/items/search?limit=100&offset=${offset}`); ids.push(...(d.results || [])); offset += 100; if (!d.paging || offset >= d.paging.total) break; }
    const out = [];
    const sku = (x) => x.seller_custom_field || (x.attributes || []).find((a) => a.id === 'SELLER_SKU')?.value_name || null;
    for (let i = 0; i < ids.length; i += 20) {
      const rows = await ML.get(acc, `/items?ids=${ids.slice(i, i + 20).join(',')}&attributes=id,title,seller_custom_field,attributes,variations,available_quantity`);
      for (const r of rows) { const it = r.body || r; if (!it?.id) continue;
        if (it.variations?.length) for (const v of it.variations) out.push({ external_id: it.id, model_id: String(v.id), title: `${it.title} · ${(v.attribute_combinations || []).map((a) => a.value_name).join(' / ')}`.replace(/ · $/, ''), sku: sku(v) });
        else out.push({ external_id: it.id, model_id: '', title: it.title, sku: sku(it) }); }
    }
    return out;
  },
  setStock: (acc, l, qty) => (l.model_id ? ML.put(acc, `/items/${encodeURIComponent(l.external_id)}/variations/${encodeURIComponent(l.model_id)}`, { available_quantity: qty }) : ML.put(acc, `/items/${encodeURIComponent(l.external_id)}`, { available_quantity: qty })),
};

// ================= SHOPEE =================
const SH = {
  sign(path, ts, access = '', shop = '') { return crypto.createHmac('sha256', integ.get('shopee_partner_key')).update(`${integ.get('shopee_partner_id')}${path}${ts}${access}${shop}`).digest('hex'); },
  url(path, acc, extra = {}) {
    const ts = Math.floor(Date.now() / 1000); const pid = integ.get('shopee_partner_id');
    const q = new URLSearchParams({ partner_id: pid, timestamp: String(ts), ...(acc ? { access_token: acc.token, shop_id: acc.seller_id } : {}), sign: SH.sign(path, ts, acc?.token || '', acc?.seller_id || ''), ...extra });
    return `${SHOPEE_API()}${path}?${q}`;
  },
  async call(path, acc, { query, body } = {}) {
    const d = await http(SH.url(path, acc, query), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    return d.response || d;
  },
  authUrl: (state) => SH.url('/api/v2/shop/auth_partner', null, { redirect: `${callbackUrl('shopee')}?state=${encodeURIComponent(state)}` }),
  async exchange(q) {
    const t = await SH.call('/api/v2/auth/token/get', null, { body: { code: q.code, shop_id: Number(q.shop_id), partner_id: Number(integ.get('shopee_partner_id')) } });
    return { seller_id: String(q.shop_id), name: null, access: t.access_token, refresh: t.refresh_token, expires_in: t.expire_in };
  },
  async refresh(acc) { const t = await SH.call('/api/v2/auth/access_token/get', null, { body: { refresh_token: sec.decrypt(acc.refresh_enc), shop_id: Number(acc.seller_id), partner_id: Number(integ.get('shopee_partner_id')) } }); return { access: t.access_token, refresh: t.refresh_token, expires_in: t.expire_in }; },
  async orders(acc, since) {
    const now = Math.floor(Date.now() / 1000); const from = Math.max(Math.floor(since.getTime() / 1000), now - 14 * 86400);
    const l = await SH.call('/api/v2/order/get_order_list', acc, { query: { time_range_field: 'create_time', time_from: String(from), time_to: String(now), page_size: '50' } });
    const sns = (l.order_list || []).map((o) => o.order_sn);
    if (!sns.length) return [];
    const d = await SH.call('/api/v2/order/get_order_detail', acc, { query: { order_sn_list: sns.join(','), response_optional_fields: 'item_list,total_amount,buyer_username' } });
    const PAID = ['READY_TO_SHIP', 'PROCESSED', 'SHIPPED', 'TO_CONFIRM_RECEIVE', 'COMPLETED', 'RETRY_SHIP'];
    return (d.order_list || []).map((o) => ({
      id: o.order_sn, status: PAID.includes(o.order_status) ? 'paid' : ['CANCELLED', 'IN_CANCEL'].includes(o.order_status) ? 'cancelled' : 'other', buyer: o.buyer_username || null, total: Number(o.total_amount || 0), at: o.create_time ? new Date(o.create_time * 1000).toISOString() : null,
      items: (o.item_list || []).map((i) => ({ external_id: String(i.item_id), model_id: i.model_id ? String(i.model_id) : '', sku: i.model_sku || i.item_sku || null, title: i.item_name || '', qty: Number(i.model_quantity_purchased || 1), price: Number(i.model_discounted_price || i.model_original_price || 0) })),
    }));
  },
  async listings(acc) {
    const ids = []; let offset = 0;
    for (let n = 0; n < 20; n++) { const d = await SH.call('/api/v2/product/get_item_list', acc, { query: { offset: String(offset), page_size: '100', item_status: 'NORMAL' } }); ids.push(...(d.item || []).map((i) => i.item_id)); if (!d.has_next_page) break; offset = d.next_offset || offset + 100; }
    const out = [];
    for (let i = 0; i < ids.length; i += 50) {
      const d = await SH.call('/api/v2/product/get_item_base_info', acc, { query: { item_id_list: ids.slice(i, i + 50).join(',') } });
      for (const it of d.item_list || []) {
        if (it.has_model) { const m = await SH.call('/api/v2/product/get_model_list', acc, { query: { item_id: String(it.item_id) } }); for (const md of m.model || []) out.push({ external_id: String(it.item_id), model_id: String(md.model_id), title: `${it.item_name} · ${md.model_name || md.model_sku || md.model_id}`, sku: md.model_sku || null }); }
        else out.push({ external_id: String(it.item_id), model_id: '', title: it.item_name, sku: it.item_sku || null });
      }
    }
    return out;
  },
  setStock: (acc, l, qty) => SH.call('/api/v2/product/update_stock', acc, { body: { item_id: Number(l.external_id), stock_list: [{ model_id: Number(l.model_id || 0), seller_stock: [{ stock: qty }] }] } }),
};
const API = { ml: ML, shopee: SH };

// ================= SINCRONIA =================
async function withToken(acc) {
  if (acc.expires_at && new Date(acc.expires_at).getTime() < Date.now() + 5 * 60 * 1000 && acc.refresh_enc) {
    const t = await API[acc.channel].refresh(acc);
    await db.query("UPDATE marketplace_accounts SET access_enc=$2, refresh_enc=$3, expires_at=now() + ($4 || ' seconds')::interval WHERE id=$1", [acc.id, sec.encrypt(t.access), t.refresh ? sec.encrypt(t.refresh) : acc.refresh_enc, String(t.expires_in || 21600)]);
    return { ...acc, token: t.access };
  }
  return { ...acc, token: sec.decrypt(acc.access_enc) };
}
const findProduct = async (companyId, sku) => (sku ? (await db.query('SELECT id FROM products WHERE company_id=$1 AND active AND (sku=$2 OR barcode=$2 OR internal_code=$2) ORDER BY (sku=$2) DESC LIMIT 1', [companyId, sku])).rows[0]?.id || null : null);

async function importOrder(acc, o) {
  const ex = (await db.query('SELECT * FROM marketplace_orders WHERE channel=$1 AND external_id=$2', [acc.channel, o.id])).rows[0];
  const label = `${NAMES[acc.channel]} #${o.id}`;
  if (ex) {
    if (o.status === 'cancelled' && ex.status !== 'cancelled') {
      await db.tx(async (t) => {
        await t.query("UPDATE marketplace_orders SET status='cancelled' WHERE id=$1", [ex.id]);
        if (ex.stock_done) {
          const branch = await helpers.defaultBranch(t, acc.company_id);
          for (const i of ex.items) if (i.product_id) await helpers.stockMove(t, { companyId: acc.company_id, branchId: branch, productId: i.product_id, kind: 'adjust', delta: i.qty, userId: null, reference: label + ' cancelado', allowNegative: true });
        }
      });
      await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'marketplace',$2,$3)", [acc.company_id, `❌ Pedido cancelado no ${NAMES[acc.channel]}`, `${label}: o estoque voltou.`]);
      return 'cancelled';
    }
    return null;
  }
  if (o.status !== 'paid') return null;
  const items = [];
  for (const i of o.items) {
    const link = (await db.query('SELECT product_id FROM marketplace_listings WHERE company_id=$1 AND channel=$2 AND external_id=$3 AND model_id=$4', [acc.company_id, acc.channel, i.external_id, i.model_id || ''])).rows[0];
    items.push({ ...i, product_id: link?.product_id || (await findProduct(acc.company_id, i.sku)) });
  }
  const done = await db.tx(async (t) => {
    const ins = await t.query(`INSERT INTO marketplace_orders (company_id, channel, external_id, status, buyer, total, items, stock_done, ordered_at) VALUES ($1,$2,$3,'paid',$4,$5,$6,true,$7) ON CONFLICT (channel, external_id) DO NOTHING RETURNING id`,
      [acc.company_id, acc.channel, o.id, o.buyer, round2(o.total), JSON.stringify(items), o.at || null]);
    if (!ins.rowCount) return false;
    const branch = await helpers.defaultBranch(t, acc.company_id);
    for (const i of items) if (i.product_id) await helpers.stockMove(t, { companyId: acc.company_id, branchId: branch, productId: i.product_id, kind: 'out', delta: -i.qty, userId: null, reference: label, allowNegative: true });
    return true;
  });
  if (!done) return null;
  const miss = items.filter((i) => !i.product_id).length;
  await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'marketplace',$2,$3)", [acc.company_id, `🛒 Venda no ${NAMES[acc.channel]} · R$ ${round2(o.total).toFixed(2).replace('.', ',')}`,
    items.map((i) => `${i.qty}× ${i.title}`).join(', ').slice(0, 250) + (miss ? ` · ${miss} item(ns) sem produto vinculado: o estoque desses não baixou.` : '')]);
  return 'imported';
}

async function pushStock(acc) {
  if (!acc.sync_stock) return 0;
  const rows = (await db.query(`SELECT l.*, (SELECT COALESCE(sum(quantity),0) FROM stock s WHERE s.product_id=l.product_id) AS qty FROM marketplace_listings l
    WHERE l.company_id=$1 AND l.channel=$2 AND l.product_id IS NOT NULL`, [acc.company_id, acc.channel])).rows;
  let n = 0;
  for (const l of rows) {
    const qty = Math.max(0, Math.floor(Number(l.qty)));
    if (l.last_qty != null && Number(l.last_qty) === qty) continue;
    try { await API[acc.channel].setStock(acc, l, qty); await db.query('UPDATE marketplace_listings SET last_qty=$2, updated_at=now() WHERE id=$1', [l.id, qty]); n++; } catch (e) { console.error('[marketplace] estoque', acc.channel, l.external_id, e.message); }
  }
  return n;
}

async function syncAccount(row) {
  const acc = await withToken(row);
  const since = new Date(Math.min(Date.now() - 2 * 3600 * 1000, (row.last_sync_at ? new Date(row.last_sync_at).getTime() : Date.now()) - 2 * 3600 * 1000));
  const firstSince = row.last_sync_at ? since : new Date(Date.now() - 3 * 86400 * 1000);
  const out = { imported: 0, cancelled: 0, stock: 0 };
  try {
    for (const o of await API[acc.channel].orders(acc, firstSince)) { const r = await importOrder(acc, o); if (r) out[r]++; }
    out.stock = await pushStock(acc);
    await db.query('UPDATE marketplace_accounts SET last_sync_at=now(), last_error=NULL WHERE id=$1', [row.id]);
  } catch (e) {
    await db.query('UPDATE marketplace_accounts SET last_error=$2 WHERE id=$1', [row.id, e.message.slice(0, 300)]);
    throw e;
  }
  return out;
}
let running = false;
async function syncAll() {
  if (running || !helpers.stockMove) return { skipped: true };
  running = true;
  try {
    await integ.load();
    const accs = (await db.query("SELECT a.* FROM marketplace_accounts a JOIN companies c ON c.id=a.company_id WHERE c.status NOT IN ('cancelled','deleted','suspended')")).rows;
    const out = { accounts: accs.length, imported: 0, stock: 0 };
    for (const a of accs) { if (!ready(a.channel)) continue; try { const r = await syncAccount(a); out.imported += r.imported; out.stock += r.stock; } catch (e) { console.error('[marketplace]', a.channel, a.company_id, e.message); } }
    return out;
  } finally { running = false; }
}

async function refreshListings(acc0) {
  const acc = await withToken(acc0);
  const list = await API[acc.channel].listings(acc);
  let linked = 0;
  for (const l of list) {
    const cur = (await db.query('SELECT id, product_id FROM marketplace_listings WHERE company_id=$1 AND channel=$2 AND external_id=$3 AND model_id=$4', [acc.company_id, acc.channel, l.external_id, l.model_id])).rows[0];
    const pid = cur?.product_id || (await findProduct(acc.company_id, l.sku));
    if (pid) linked++;
    await db.query(`INSERT INTO marketplace_listings (company_id, channel, external_id, model_id, title, sku, product_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (company_id, channel, external_id, model_id) DO UPDATE SET title=EXCLUDED.title, sku=EXCLUDED.sku, product_id=COALESCE(marketplace_listings.product_id, EXCLUDED.product_id), updated_at=now()`,
    [acc.company_id, acc.channel, l.external_id, l.model_id, (l.title || '').slice(0, 200), l.sku, pid]);
  }
  return { total: list.length, linked };
}

function storeRoutes(router, { cid, stockMove, defaultBranch }) {
  helpers = { stockMove, defaultBranch };
  const acct = async (req) => {
    const ch = req.params.ch;
    if (!NAMES[ch]) throw new HttpError(404, 'Marketplace inválido');
    const a = (await db.query('SELECT * FROM marketplace_accounts WHERE company_id=$1 AND channel=$2', [cid(req), ch])).rows[0];
    if (!a) throw new HttpError(400, `Conecte a conta do ${NAMES[ch]} primeiro`);
    return a;
  };
  router.get('/marketplaces', async (req, res) => {
    await integ.load();
    const accs = (await db.query(`SELECT a.channel, a.seller_id, a.name, a.sync_stock, a.last_sync_at, a.last_error, a.created_at,
      (SELECT count(*)::int FROM marketplace_listings l WHERE l.company_id=a.company_id AND l.channel=a.channel) AS listings,
      (SELECT count(*)::int FROM marketplace_listings l WHERE l.company_id=a.company_id AND l.channel=a.channel AND l.product_id IS NOT NULL) AS linked
      FROM marketplace_accounts a WHERE a.company_id=$1`, [cid(req)])).rows;
    const orders = (await db.query('SELECT id, channel, external_id, status, buyer, total, items, ordered_at, created_at FROM marketplace_orders WHERE company_id=$1 ORDER BY id DESC LIMIT 100', [cid(req)])).rows;
    const month = (await db.query("SELECT channel, count(*)::int AS n, COALESCE(sum(total),0) AS total FROM marketplace_orders WHERE company_id=$1 AND status='paid' AND created_at >= date_trunc('month', now()) GROUP BY 1", [cid(req)])).rows;
    res.json({ channels: Object.keys(NAMES).map((ch) => ({ channel: ch, name: NAMES[ch], ready: ready(ch), account: accs.find((a) => a.channel === ch) || null, month: month.find((m) => m.channel === ch) || { n: 0, total: 0 } })), orders, can_edit: ['owner', 'manager'].includes(req.user.role) });
  });
  router.get('/marketplaces/:ch/connect', async (req, res) => {
    manager(req);
    const ch = req.params.ch;
    if (!NAMES[ch]) throw new HttpError(404, 'Marketplace inválido');
    await integ.load();
    if (!ready(ch)) throw new HttpError(400, `A integração com o ${NAMES[ch]} ainda não foi liberada pelo ARCA. Fale com o suporte.`, { code: 'NOT_READY' });
    const st = signState(cid(req), req.user.id, ch);
    res.json({ url: API[ch].authUrl(st) });
  });
  router.put('/marketplaces/:ch', async (req, res) => {
    manager(req);
    const a = await acct(req);
    const d = parse(z.object({ sync_stock: z.boolean() }), req.body);
    await db.query('UPDATE marketplace_accounts SET sync_stock=$2 WHERE id=$1', [a.id, d.sync_stock]);
    res.json({ ok: true });
  });
  router.delete('/marketplaces/:ch', async (req, res) => {
    manager(req);
    const a = await acct(req);
    await db.query('DELETE FROM marketplace_accounts WHERE id=$1', [a.id]);
    await audit({ req, action: 'marketplace.disconnected', entity: 'companies', entityId: cid(req), data: { channel: a.channel } });
    res.json({ ok: true });
  });
  router.post('/marketplaces/:ch/sync', async (req, res) => {
    manager(req);
    const a = await acct(req);
    await integ.load();
    try { res.json(await syncAccount(a)); } catch (e) { throw new HttpError(502, `${NAMES[a.channel]}: ${e.message}`); }
  });
  router.post('/marketplaces/:ch/listings/refresh', async (req, res) => {
    manager(req);
    const a = await acct(req);
    await integ.load();
    try { res.json(await refreshListings(a)); } catch (e) { throw new HttpError(502, `${NAMES[a.channel]}: ${e.message}`); }
  });
  router.get('/marketplaces/:ch/listings', async (req, res) => {
    const ch = req.params.ch;
    if (!NAMES[ch]) throw new HttpError(404, 'Marketplace inválido');
    res.json((await db.query(`SELECT l.id, l.external_id, l.model_id, l.title, l.sku, l.product_id, l.last_qty, p.name AS product_name, (SELECT COALESCE(sum(quantity),0) FROM stock s WHERE s.product_id=l.product_id) AS stock
      FROM marketplace_listings l LEFT JOIN products p ON p.id=l.product_id WHERE l.company_id=$1 AND l.channel=$2 ORDER BY (l.product_id IS NULL) DESC, l.title LIMIT 2000`, [cid(req), ch])).rows);
  });
  router.put('/marketplaces/listings/:id', async (req, res) => {
    manager(req);
    const d = parse(z.object({ product_id: z.coerce.number().int().positive().nullable() }), req.body);
    if (d.product_id && !(await db.query('SELECT 1 FROM products WHERE id=$1 AND company_id=$2', [d.product_id, cid(req)])).rowCount) throw new HttpError(400, 'Produto inválido');
    const r = await db.query('UPDATE marketplace_listings SET product_id=$3, last_qty=NULL, updated_at=now() WHERE id=$1 AND company_id=$2', [req.params.id, cid(req), d.product_id]);
    if (!r.rowCount) throw new HttpError(404, 'Anúncio não encontrado');
    res.json({ ok: true });
  });
}

function publicRoutes(router) {
  // retorno da autorizacao (o vendedor e redirecionado de volta pelo marketplace)
  router.get('/marketplace/:ch/callback', async (req, res) => {
    const ch = req.params.ch;
    const back = (msg, ok) => res.redirect(`/#/loja/marketplaces?${ok ? 'ok' : 'erro'}=${encodeURIComponent(msg)}`);
    if (!NAMES[ch]) return res.status(404).send('Marketplace inválido');
    const st = readState(req.query.state, ch);
    if (!st) return back('Link de autorização expirado. Tente conectar de novo.', false);
    if (!req.query.code) return back('A autorização foi cancelada.', false);
    try {
      await integ.load();
      const t = await API[ch].exchange(req.query);
      await db.query(`INSERT INTO marketplace_accounts (company_id, channel, seller_id, name, access_enc, refresh_enc, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' seconds')::interval)
        ON CONFLICT (company_id, channel) DO UPDATE SET seller_id=EXCLUDED.seller_id, name=EXCLUDED.name, access_enc=EXCLUDED.access_enc, refresh_enc=EXCLUDED.refresh_enc, expires_at=EXCLUDED.expires_at, last_error=NULL`,
      [st.companyId, ch, t.seller_id, t.name, sec.encrypt(t.access), t.refresh ? sec.encrypt(t.refresh) : null, String(t.expires_in || 21600)]);
      await audit({ action: 'marketplace.connected', entity: 'companies', entityId: st.companyId, companyId: st.companyId, userId: st.userId, data: { channel: ch, seller: t.seller_id } }).catch(() => null);
      const acc = (await db.query('SELECT * FROM marketplace_accounts WHERE company_id=$1 AND channel=$2', [st.companyId, ch])).rows[0];
      refreshListings(acc).catch((e) => console.error('[marketplace] anúncios', e.message));
      back(`${NAMES[ch]} conectado!`, true);
    } catch (e) {
      if (e.code === '23505') return back(`Esta conta do ${NAMES[ch]} já está ligada a outra loja.`, false);
      console.error('[marketplace] callback', ch, e.message);
      back(`Não foi possível conectar ao ${NAMES[ch]}: ${e.message}`, false);
    }
  });
}

module.exports = { storeRoutes, publicRoutes, syncAll, syncAccount, refreshListings, _readState: readState, _signState: signState };
