const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const { api, db } = h;

let admin;
const ext = { pre: {}, auth: [], ml: { orders: [], puts: [] }, sh: { orders: [], stock: [] }, wa: [] };
const realFetch = global.fetch;
const MP_TOKEN = 'TESTE-' + crypto.randomBytes(16).toString('hex');
const WA_TOKEN = 'EAAG' + crypto.randomBytes(20).toString('hex');
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } });
async function fakeFetch(url, opts = {}) {
  const u = String(url);
  const body = typeof opts.body === 'string' ? (() => { try { return JSON.parse(opts.body); } catch { return opts.body; } })() : opts.body;
  if (u.startsWith('https://mp.simulado')) {
    if (u.endsWith('/users/me')) return json({ id: 1 });
    if (u.endsWith('/preapproval') && opts.method === 'POST') { const id = 'PRE' + (Object.keys(ext.pre).length + 1); ext.pre[id] = { id, status: 'pending', init_point: 'https://mp.simulado/subs/' + id, body }; return json(ext.pre[id], 201); }
    let m = u.match(/\/preapproval\/(PRE\d+)$/); if (m) { if (opts.method === 'PUT') ext.pre[m[1]].status = body.status; return json(ext.pre[m[1]]); }
    m = u.match(/authorized_payments\/search\?preapproval_id=(PRE\d+)/); if (m) return json({ results: ext.auth.filter((a) => a.pre === m[1]) });
    return json({}, 404);
  }
  if (u.startsWith('https://wa.simulado')) { if (opts.method === 'POST') { ext.wa.push(body); return json({ messages: [{ id: 'w' }] }); } return json({ display_phone_number: '+55', verified_name: 'Loja' }); }
  if (u.startsWith('https://ml.simulado')) {
    if (u.endsWith('/oauth/token')) { const p = new URLSearchParams(String(opts.body)); return json({ access_token: p.get('grant_type') === 'refresh_token' ? 'ml-new' : 'ml-tok', refresh_token: 'ml-ref', user_id: 777, expires_in: 21600 }); }
    if (u.endsWith('/users/me')) return json({ id: 777, nickname: 'LOJA_ML' });
    if (u.includes('/items/search')) return json({ results: ['MLB1', 'MLB2'], paging: { total: 2 } });
    if (u.includes('/items?ids=')) return json([{ code: 200, body: { id: 'MLB1', title: 'Camiseta', seller_custom_field: 'CAM-1' } }, { code: 200, body: { id: 'MLB2', title: 'Boné', attributes: [{ id: 'SELLER_SKU', value_name: 'SEM-VINCULO' }] } }]);
    if (u.includes('/orders/search')) return json({ results: ext.ml.orders });
    const m = u.match(/\/items\/(MLB\d+)$/); if (m && opts.method === 'PUT') { ext.ml.puts.push({ id: m[1], qty: body.available_quantity }); return json({ id: m[1] }); }
    return json({}, 404);
  }
  if (u.startsWith('https://shopee.simulado')) {
    const q = new URL(u).searchParams;
    if (!q.get('sign') || !/^[a-f0-9]{64}$/.test(q.get('sign'))) return json({ error: 'error_sign', message: 'bad sign' }, 403);
    if (u.includes('/auth/token/get')) return json({ access_token: 'sh-tok', refresh_token: 'sh-ref', expire_in: 14400 });
    if (u.includes('/product/get_item_list')) return json({ response: { item: [{ item_id: 55 }], has_next_page: false } });
    if (u.includes('/product/get_item_base_info')) return json({ response: { item_list: [{ item_id: 55, item_name: 'Caneca', item_sku: 'CAN-1', has_model: false }] } });
    if (u.includes('/order/get_order_list')) return json({ response: { order_list: ext.sh.orders.map((o) => ({ order_sn: o.order_sn })) } });
    if (u.includes('/order/get_order_detail')) return json({ response: { order_list: ext.sh.orders } });
    if (u.includes('/product/update_stock')) { ext.sh.stock.push(body); return json({ response: {} }); }
    return json({}, 404);
  }
  return realFetch(url, opts);
}
before(async () => {
  Object.assign(process.env, { MP_API_URL: 'https://mp.simulado', WA_API_URL: 'https://wa.simulado', ML_API_URL: 'https://ml.simulado', ML_AUTH_URL: 'https://auth.ml.simulado', SHOPEE_API_URL: 'https://shopee.simulado', APP_URL: 'https://arca.teste',
    ML_CLIENT_ID: 'mlapp', ML_CLIENT_SECRET: 'mlsecret', SHOPEE_PARTNER_ID: '1001', SHOPEE_PARTNER_KEY: 'shkey' });
  global.fetch = fakeFetch;
  await h.setup(); admin = await h.adminToken();
});
after(async () => {
  global.fetch = realFetch;
  for (const k of ['MP_API_URL', 'WA_API_URL', 'ML_API_URL', 'ML_AUTH_URL', 'SHOPEE_API_URL', 'APP_URL', 'ML_CLIENT_ID', 'ML_CLIENT_SECRET', 'SHOPEE_PARTNER_ID', 'SHOPEE_PARTNER_KEY']) delete process.env[k];
  await h.teardown();
});
const stockOf = async (pid) => Number((await db.query('SELECT COALESCE(sum(quantity),0) AS q FROM stock WHERE product_id=$1', [pid])).rows[0].q);

test('balanço de estoque: leitura por código, correção, diferenças e aplicação com zerar não contados', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const a = (await api(s.token, 'POST', '/api/store/products', { name: 'Arroz', price: 20, cost: 12, barcode: '7890001', initial_stock: 10 })).data;
  const b = (await api(s.token, 'POST', '/api/store/products', { name: 'Feijão', price: 9, cost: 5, sku: 'FEI-1', initial_stock: 5 })).data;
  const c = (await api(s.token, 'POST', '/api/store/products', { name: 'Sal', price: 3, cost: 1, initial_stock: 7 })).data;
  const bc = (await api(s.token, 'POST', '/api/store/stock-counts', {})).data;
  assert.equal((await api(s.token, 'POST', '/api/store/stock-counts', {})).data.id, bc.id, 'continua o aberto');
  for (let i = 0; i < 3; i++) await api(s.token, 'POST', `/api/store/stock-counts/${bc.id}/scan`, { code: '7890001' });
  const r = (await api(s.token, 'POST', `/api/store/stock-counts/${bc.id}/scan`, { code: 'FEI-1', qty: 6 })).data;
  assert.equal(r.counted, 6); assert.equal(r.diff, 1);
  assert.equal((await api(s.token, 'POST', `/api/store/stock-counts/${bc.id}/scan`, { code: 'nao-existe' })).status, 404);
  await api(s.token, 'POST', `/api/store/stock-counts/${bc.id}/scan`, { product_id: a.id, qty: 8, mode: 'set' });
  const view = (await api(s.token, 'GET', `/api/store/stock-counts/${bc.id}`)).data;
  assert.equal(view.items.find((i) => Number(i.product_id) === a.id).diff, -2);
  assert.equal(view.not_counted.products, 1);
  const ap = (await api(s.token, 'POST', `/api/store/stock-counts/${bc.id}/apply`, { zero_missing: true })).data;
  assert.equal(ap.up, 1); assert.equal(ap.down, 1); assert.equal(ap.zeroed, 1); assert.equal(ap.value, -2 * 12 + 5 - 7);
  assert.equal(await stockOf(a.id), 8); assert.equal(await stockOf(b.id), 6); assert.equal(await stockOf(c.id), 0);
  assert.equal((await api(s.token, 'POST', `/api/store/stock-counts/${bc.id}/apply`, {})).status, 409);
  assert.equal((await api(s.token, 'POST', `/api/store/stock-counts/${bc.id}/scan`, { code: '7890001' })).status, 409);
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'GET', `/api/store/stock-counts/${bc.id}`)).status, 404);
});

test('entregas: taxa por bairro no catálogo, entregador pelo link, aviso no WhatsApp e entregue', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Pizza', price: 40, initial_stock: 20 })).data;
  const slug = 'pizza' + Date.now();
  const cfg = { enabled: true, whatsapp: '11999990000', pickup: true, delivery: true, delivery_fee: 3, zones: [{ name: 'Centro', fee: 5 }, { name: 'Vila Nova', fee: 9.5 }], payments: ['pix'] };
  assert.equal((await api(s.token, 'PUT', '/api/store/catalog', { slug, settings: cfg })).status, 200);
  const pub = (await api(null, 'GET', `/api/public/catalog/${slug}`)).data;
  assert.equal(pub.settings.zones.length, 2);
  const order = (body) => api(null, 'POST', `/api/public/catalog/${slug}/orders`, { name: 'Ana Paula', phone: '11988887777', items: [{ id: p.id, qty: 1 }], delivery: 'entrega', address: 'Rua das Flores, 10', payment: 'pix', ...body });
  assert.equal((await order({})).status, 400, 'bairro obrigatório');
  const r = await order({ zone: 'Vila Nova' });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.total, 49.5);
  const oid = (await db.query('SELECT id FROM catalog_orders WHERE code=$1', [r.data.code])).rows[0].id;
  // WhatsApp automatico do "saiu para entrega"
  const ev = { receipt: { on: false, template: '' }, ready: { on: false, template: '' }, plan: { on: false, template: '' }, credit: { on: false, template: '', days_before: 1 }, delivery: { on: true, template: 'pedido_saiu' }, monthly: { on: false, template: '' } };
  assert.equal((await api(s.token, 'PUT', '/api/store/connect/whatsapp', { enabled: true, phone_number_id: '1234567', token: WA_TOKEN, events: ev })).status, 200);
  const k = (await api(s.token, 'POST', '/api/store/couriers', { name: 'Carlos Moto', phone: '11977776666' })).data;
  assert.match(k.url, /^https:\/\/arca\.teste\/entregador\/[A-Za-z0-9_-]{28}$/);
  const tokn = k.url.split('/').pop();
  await api(s.token, 'POST', `/api/store/catalog/orders/${oid}/status`, { status: 'confirmed' });
  const list = (await api(null, 'GET', `/api/public/courier/${tokn}`)).data;
  assert.equal(list.orders.length, 1); assert.equal(list.orders[0].zone, 'Vila Nova');
  const out = await api(null, 'POST', `/api/public/courier/${tokn}/orders/${oid}`, { status: 'out' });
  assert.equal(out.status, 200);
  const msg = ext.wa.find((x) => x.template?.name === 'pedido_saiu');
  assert.ok(msg); assert.deepEqual(msg.template.components[0].parameters.map((x) => x.text), ['Ana', r.data.code, msg.template.components[0].parameters[2].text, 'Carlos Moto']);
  await api(null, 'POST', `/api/public/courier/${tokn}/orders/${oid}`, { status: 'delivered' });
  const row = (await db.query('SELECT status, delivery_status, courier_id FROM catalog_orders WHERE id=$1', [oid])).rows[0];
  assert.equal(row.status, 'done'); assert.equal(row.delivery_status, 'delivered'); assert.equal(Number(row.courier_id), k.id);
  // link trocado deixa de funcionar
  await api(s.token, 'PUT', `/api/store/couriers/${k.id}`, { name: 'Carlos Moto', active: true, new_link: true });
  assert.equal((await api(null, 'GET', `/api/public/courier/${tokn}`)).status, 404);
  const page = await realFetch(h.base() + '/entregador/' + 'x'.repeat(28)); assert.equal(page.status, 200);
});

test('mensalidade no cartão: link do Mercado Pago, autorização e baixa automática das cobranças', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  await api(s.token, 'PUT', '/api/store/settings/mercadopago', { access_token: MP_TOKEN });
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Bia Academia', whatsapp: '11966665555' })).data;
  const plan = (await api(s.token, 'POST', '/api/store/plans', { customer_id: cu.id, description: 'Musculação', amount: 99.9, due_day: 5 })).data;
  const noMail = await api(s.token, 'POST', `/api/store/plans/${plan.id}/card`, {});
  assert.equal(noMail.status, 400); assert.equal(noMail.data.details.code, 'EMAIL_REQUIRED');
  const c = (await api(s.token, 'POST', `/api/store/plans/${plan.id}/card`, { email: 'bia@cliente.com' })).data;
  assert.equal(c.card_status, 'pending'); assert.match(c.card_link, /subs\/PRE1/);
  const sent = ext.pre.PRE1.body;
  assert.equal(sent.payer_email, 'bia@cliente.com'); assert.equal(sent.auto_recurring.transaction_amount, 99.9); assert.equal(sent.auto_recurring.frequency_type, 'months');
  await db.query("INSERT INTO customer_plan_charges (company_id, plan_id, customer_id, reference, due_on, amount, pay_token) VALUES ($1,$2,$3,'2099-01','2099-01-05',99.9,$4) ON CONFLICT DO NOTHING", [s.companyId, plan.id, cu.id, 'tk' + Date.now()]).catch(() => null);
  const open0 = (await db.query("SELECT count(*)::int AS n FROM customer_plan_charges WHERE plan_id=$1 AND status='open'", [plan.id])).rows[0].n;
  assert.ok(open0 >= 1);
  ext.pre.PRE1.status = 'authorized';
  ext.auth.push({ id: 9001, pre: 'PRE1', status: 'processed', date_created: '2026-12-05T10:00:00Z' });
  const more = require('../src/routes/store-more');
  const r = await more.syncCards();
  assert.equal(r.paid, 1);
  assert.equal((await more.syncCards()).paid, 0, 'não paga duas vezes a mesma cobrança');
  const paid = (await db.query("SELECT paid_method, mp_auth_payment_id FROM customer_plan_charges WHERE plan_id=$1 AND status='paid'", [plan.id])).rows;
  assert.equal(paid.length, 1); assert.equal(paid[0].paid_method, 'credit'); assert.equal(paid[0].mp_auth_payment_id, '9001');
  assert.equal((await db.query('SELECT card_status FROM customer_plans WHERE id=$1', [plan.id])).rows[0].card_status, 'authorized');
  assert.equal((await api(s.token, 'DELETE', `/api/store/plans/${plan.id}/card`)).status, 200);
  assert.equal(ext.pre.PRE1.status, 'cancelled');
});

test('Mercado Livre: conectar pela autorização, vincular por SKU, venda baixa estoque, cancelamento devolve e estoque vai para o anúncio', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const cam = (await api(s.token, 'POST', '/api/store/products', { name: 'Camiseta', price: 50, sku: 'CAM-1', initial_stock: 10 })).data;
  const con = (await api(s.token, 'GET', '/api/store/marketplaces/ml/connect')).data;
  assert.match(con.url, /^https:\/\/auth\.ml\.simulado\/authorization\?response_type=code&client_id=mlapp/);
  const state = new URL(con.url).searchParams.get('state');
  const bad = await realFetch(h.base() + '/api/public/marketplace/ml/callback?code=X&state=falso', { redirect: 'manual' });
  assert.match(bad.headers.get('location'), /erro=/);
  const cb = await realFetch(h.base() + `/api/public/marketplace/ml/callback?code=ABC&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
  assert.equal(cb.status, 302); assert.match(cb.headers.get('location'), /ok=/);
  const acc = (await db.query("SELECT * FROM marketplace_accounts WHERE company_id=$1 AND channel='ml'", [s.companyId])).rows[0];
  assert.equal(acc.seller_id, '777'); assert.ok(!acc.access_enc.includes('ml-tok'), 'token cifrado');
  const lr = (await api(s.token, 'POST', '/api/store/marketplaces/ml/listings/refresh')).data;
  assert.deepEqual(lr, { total: 2, linked: 1 });
  ext.ml.orders = [{ id: 5001, status: 'paid', total_amount: 100, date_created: new Date().toISOString(), buyer: { nickname: 'COMPRADOR' }, order_items: [{ item: { id: 'MLB1', title: 'Camiseta', seller_sku: 'CAM-1' }, quantity: 2, unit_price: 50 }] }];
  const sy = (await api(s.token, 'POST', '/api/store/marketplaces/ml/sync')).data;
  assert.equal(sy.imported, 1);
  assert.equal(await stockOf(cam.id), 8);
  assert.deepEqual(ext.ml.puts.at(-1), { id: 'MLB1', qty: 8 }, 'estoque enviado ao anúncio');
  assert.equal((await api(s.token, 'POST', '/api/store/marketplaces/ml/sync')).data.imported, 0, 'não importa duas vezes');
  // venda no balcao muda o estoque -> anuncio atualizado
  await api(s.token, 'POST', '/api/store/cash/open', {});
  await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: cam.id, quantity: 1 }], payments: [{ method: 'cash', amount: 50 }] });
  await require('../src/routes/store-market').syncAll();
  assert.deepEqual(ext.ml.puts.at(-1), { id: 'MLB1', qty: 7 });
  // cancelado no ML: estoque volta
  ext.ml.orders[0].status = 'cancelled';
  await api(s.token, 'POST', '/api/store/marketplaces/ml/sync');
  assert.equal(await stockOf(cam.id), 9);
  const d = (await api(s.token, 'GET', '/api/store/marketplaces')).data;
  assert.equal(d.channels.find((c) => c.channel === 'ml').account.linked, 1); assert.equal(d.orders[0].status, 'cancelled');
  // vinculo manual
  const ls = (await api(s.token, 'GET', '/api/store/marketplaces/ml/listings')).data;
  const bone = ls.find((l) => l.external_id === 'MLB2');
  assert.equal(bone.product_id, null);
  assert.equal((await api(s.token, 'PUT', `/api/store/marketplaces/listings/${bone.id}`, { product_id: cam.id })).status, 200);
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'PUT', `/api/store/marketplaces/listings/${bone.id}`, { product_id: null })).status, 404);
});

test('Shopee: assinatura das chamadas, pedido pronto para envio baixa estoque e estoque vai para a Shopee', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const can = (await api(s.token, 'POST', '/api/store/products', { name: 'Caneca', price: 30, sku: 'CAN-1', initial_stock: 4 })).data;
  const con = (await api(s.token, 'GET', '/api/store/marketplaces/shopee/connect')).data;
  const u = new URL(con.url);
  assert.equal(u.pathname, '/api/v2/shop/auth_partner');
  const ts = u.searchParams.get('timestamp');
  assert.equal(u.searchParams.get('sign'), crypto.createHmac('sha256', 'shkey').update(`1001/api/v2/shop/auth_partner${ts}`).digest('hex'));
  const state = new URL(u.searchParams.get('redirect')).searchParams.get('state');
  const cb = await realFetch(h.base() + `/api/public/marketplace/shopee/callback?code=CODE&shop_id=8888&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
  assert.match(cb.headers.get('location'), /ok=/);
  await new Promise((r) => setTimeout(r, 200));
  ext.sh.orders = [{ order_sn: '2412ABC', order_status: 'READY_TO_SHIP', total_amount: 60, buyer_username: 'comprador', create_time: Math.floor(Date.now() / 1000), item_list: [{ item_id: 55, model_id: 0, item_sku: 'CAN-1', item_name: 'Caneca', model_quantity_purchased: 2, model_discounted_price: 30 }] }];
  const sy = (await api(s.token, 'POST', '/api/store/marketplaces/shopee/sync')).data;
  assert.equal(sy.imported, 1);
  assert.equal(await stockOf(can.id), 2);
  assert.deepEqual(ext.sh.stock.at(-1), { item_id: 55, stock_list: [{ model_id: 0, seller_stock: [{ stock: 2 }] }] });
});

test('resumo do mês também pelo WhatsApp do dono', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  await db.query("UPDATE companies SET owner_whatsapp='11955554444' WHERE id=$1", [s.companyId]);
  const ev = { receipt: { on: false, template: '' }, ready: { on: false, template: '' }, plan: { on: false, template: '' }, credit: { on: false, template: '', days_before: 1 }, delivery: { on: false, template: '' }, monthly: { on: true, template: 'resumo_mensal' } };
  assert.equal((await api(s.token, 'PUT', '/api/store/connect/whatsapp', { enabled: true, phone_number_id: '1234567', token: WA_TOKEN, events: ev })).status, 200);
  const r = (await api(s.token, 'POST', '/api/store/monthly-report/send', {})).data;
  assert.equal(r.whatsapp, 'sent');
  const m = ext.wa.find((x) => x.template?.name === 'resumo_mensal');
  assert.equal(m.to, '5511955554444'); assert.equal(m.template.components[0].parameters.length, 6);
});
