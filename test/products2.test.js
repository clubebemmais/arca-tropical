const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const { localDay } = require('../src/lib/day');

let admin, s, o;
before(async () => {
  await h.setup(); admin = await h.adminToken();
  s = await h.createStore(admin, { plan: 'PREMIUM' });
  o = await h.createStore(admin);
  await api(s.token, 'POST', '/api/store/cash/open', {});
});
after(async () => { await h.teardown(); });
const P = (body) => api(s.token, 'POST', '/api/store/products', body);
const sell = (items, amount) => api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items, payments: [{ method: 'cash', amount }] });
const stockOf = async (id) => Number((await api(s.token, 'GET', `/api/store/products/${id}`)).data.stock.reduce((t, x) => t + Number(x.quantity), 0));

test('promoção com data e preço de atacado valem na venda', async () => {
  const day = localDay();
  const p = (await P({ name: 'Refri 2L', price: 10, cost: 5, initial_stock: 50, promo_price: 8, promo_start: day, promo_end: day, wholesale_price: 7, wholesale_min_qty: 6 })).data;
  assert.equal(p.promo_price, 8); assert.equal(p.wholesale_min_qty, 6);
  let r = await sell([{ product_id: p.id, quantity: 2 }], 16);
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.total, 16);
  r = await sell([{ product_id: p.id, quantity: 6 }], 42);
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.total, 42);
  // promoção vencida volta ao preço normal
  const prev = new Date(Date.now() - 3 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const put = await api(s.token, 'PUT', `/api/store/products/${p.id}`, { name: 'Refri 2L', price: 10, cost: 5, promo_price: 8, promo_start: prev, promo_end: prev });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal(put.data.wholesale_price, null, 'atacado removido quando não enviado');
  r = await sell([{ product_id: p.id, quantity: 1 }], 10);
  assert.equal(r.data.total, 10);
  assert.equal((await api(s.token, 'PUT', `/api/store/products/${p.id}`, { name: 'Refri 2L', price: 10, promo_price: 8, promo_start: day, promo_end: prev })).status, 400);
  assert.equal((await api(s.token, 'PUT', `/api/store/products/${p.id}`, { name: 'Refri 2L', price: 10, wholesale_price: 7 })).status, 400);
});

test('kit: estoque calculado, venda baixa componentes e cancelamento devolve', async () => {
  const a = (await P({ name: 'Arroz', price: 25, cost: 18, initial_stock: 10 })).data;
  const b = (await P({ name: 'Feijão', price: 9, cost: 6, initial_stock: 9 })).data;
  const kit = (await P({ name: 'Cesta', price: 50 })).data;
  let r = await api(s.token, 'PUT', `/api/store/products/${kit.id}/kit`, { items: [{ product_id: a.id, quantity: 1 }, { product_id: b.id, quantity: 3 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.kind, 'kit'); assert.equal(r.data.cost, 36);
  const list = (await api(s.token, 'GET', '/api/store/products')).data;
  assert.equal(list.find((p) => p.id === kit.id).stock, 3, 'feijão 9 / 3 = 3 kits');
  assert.equal((await api(s.token, 'PUT', `/api/store/products/${kit.id}/kit`, { items: [{ product_id: kit.id, quantity: 1 }] })).status, 400);
  assert.equal((await api(s.token, 'POST', '/api/store/stock/movements', { product_id: kit.id, kind: 'in', quantity: 5 })).status, 400);
  const sale = await sell([{ product_id: kit.id, quantity: 2 }], 100);
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.equal(await stockOf(a.id), 8); assert.equal(await stockOf(b.id), 3);
  const row = (await db.query('SELECT cost_total FROM sales WHERE id=$1', [sale.data.id])).rows[0];
  assert.equal(row.cost_total, 72);
  assert.equal((await sell([{ product_id: kit.id, quantity: 2 }], 100)).status, 409, 'sem componentes suficientes');
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${sale.data.id}/cancel`, { reason: 'teste kit' })).status, 200);
  assert.equal(await stockOf(a.id), 10); assert.equal(await stockOf(b.id), 9);
});

test('variações: cria a grade, produto-grade não é vendido e estoque é a soma', async () => {
  const g = (await P({ name: 'Camiseta', price: 40, cost: 20, barcode: '7890000000017' })).data;
  let r = await api(s.token, 'POST', `/api/store/products/${g.id}/variants`, { attributes: [{ name: 'Tamanho', values: ['P', 'M', 'G'] }, { name: 'Cor', values: ['Azul', 'Preto'] }] });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.created, 6);
  r = await api(s.token, 'POST', `/api/store/products/${g.id}/variants`, { attributes: [{ name: 'Tamanho', values: ['P', 'GG'] }, { name: 'Cor', values: ['Azul'] }] });
  assert.equal(r.data.created, 1, 'só a combinação nova'); assert.equal(r.data.skipped, 1);
  const ins = (await api(s.token, 'GET', `/api/store/products/${g.id}/insights`)).data;
  assert.equal(ins.variants.length, 7); assert.equal(ins.product.kind, 'group');
  const v = ins.variants.find((x) => x.variant_attrs.Tamanho === 'M' && x.variant_attrs.Cor === 'Azul');
  assert.equal(v.name, 'Camiseta M / Azul'); assert.equal(v.price, 40);
  await api(s.token, 'POST', '/api/store/stock/movements', { product_id: v.id, kind: 'in', quantity: 4 });
  const list = (await api(s.token, 'GET', '/api/store/products')).data;
  assert.equal(list.find((p) => p.id === g.id).stock, 4);
  assert.equal((await sell([{ product_id: g.id, quantity: 1 }], 40)).status, 400);
  assert.equal((await sell([{ product_id: v.id, quantity: 1 }], 40)).status, 201);
  const vv = ins.variants[0];
  assert.equal((await api(s.token, 'POST', `/api/store/products/${vv.id}/variants`, { attributes: [{ name: 'X', values: ['1'] }] })).status, 400);
  // produto com estoque não vira grade
  const st = (await P({ name: 'Calça', price: 80, initial_stock: 2 })).data;
  assert.equal((await api(s.token, 'POST', `/api/store/products/${st.id}/variants`, { attributes: [{ name: 'Tamanho', values: ['38'] }] })).status, 400);
  // desativar a grade desativa as variações
  await api(s.token, 'DELETE', `/api/store/products/${g.id}`);
  assert.equal((await api(s.token, 'GET', `/api/store/products/${v.id}`)).data.active, false);
});

test('histórico de preços registra quem e como alterou', async () => {
  const p = (await P({ name: 'Café', price: 18, cost: 12 })).data;
  await api(s.token, 'PATCH', `/api/store/products/${p.id}/quick`, { price: 19.9 });
  await api(s.token, 'POST', '/api/store/products/bulk', { ids: [p.id], action: 'price_pct', value: 10 });
  await api(s.token, 'POST', '/api/store/stock/movements', { product_id: p.id, kind: 'in', quantity: 10, unit_cost: 13 });
  const h2 = (await api(s.token, 'GET', `/api/store/products/${p.id}/price-history`)).data;
  assert.equal(h2.length, 4);
  assert.equal(h2[3].source, 'cadastro'); assert.equal(h2[3].new_price, 18);
  assert.equal(h2[2].source, 'edição rápida'); assert.equal(h2[2].old_price, 18); assert.equal(h2[2].new_price, 19.9); assert.ok(h2[2].user_name);
  assert.match(h2[1].source, /reajuste \+10%/); assert.equal(h2[1].new_price, 21.89);
  assert.equal(h2[0].source, 'entrada de estoque'); assert.equal(h2[0].new_cost, 13);
  assert.equal((await api(o.token, 'GET', `/api/store/products/${p.id}/price-history`)).data.length, 0);
});

test('foto: envio, leitura, isolamento e remoção', async () => {
  const p = (await P({ name: 'Sabonete', price: 3 })).data;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
  assert.equal((await api(s.token, 'POST', `/api/store/products/${p.id}/photo`, Buffer.from('nao e imagem'.repeat(20)), true)).status, 400);
  const up = await api(s.token, 'POST', `/api/store/products/${p.id}/photo`, png, true);
  assert.equal(up.status, 200, JSON.stringify(up.data)); assert.match(up.data.photo_url, /^\/api\/store\/products\/\d+\/photo\?v=/);
  const g = await api(s.token, 'GET', `/api/store/products/${p.id}/photo`);
  assert.equal(g.status, 200); assert.equal(g.data.length, png.length);
  assert.equal((await api(o.token, 'GET', `/api/store/products/${p.id}/photo`)).status, 404);
  assert.equal((await api(o.token, 'POST', `/api/store/products/${p.id}/photo`, png, true)).status, 404);
  assert.equal((await api(s.token, 'DELETE', `/api/store/products/${p.id}/photo`)).status, 200);
  assert.equal((await api(s.token, 'GET', `/api/store/products/${p.id}/photo`)).status, 404);
});

test('código de barras: produto da loja, base pública e NCM', async () => {
  const bl = require('../src/services/barcodeLookup');
  bl.setFetcher(async (url) => ({ ok: true, status: 200, json: async () => (url.includes('7891234567895') ? { status: 1, product: { product_name_pt: 'Feijão Preto Tipo 1', brands: 'Marca X,Outra', quantity: '1 kg', image_front_url: 'https://images.example/f.jpg' } } : { status: 0 }) }));
  let r = await api(s.token, 'GET', '/api/store/barcode-lookup/7891234567895');
  assert.equal(r.status, 200);
  assert.equal(r.data.found.name, 'Feijão Preto Tipo 1 1 kg'); assert.equal(r.data.found.brand, 'Marca X');
  assert.equal(r.data.ncm.ncm, '07133319');
  r = await api(s.token, 'GET', '/api/store/barcode-lookup/7890000000000');
  assert.equal(r.data.found, null);
  await P({ name: 'Já existe', price: 1, barcode: '7891111111111' });
  r = await api(s.token, 'GET', '/api/store/barcode-lookup/7891111111111');
  assert.equal(r.data.exists.name, 'Já existe');
  assert.equal((await api(s.token, 'GET', '/api/store/barcode-lookup/12')).status, 400);
  bl.setFetcher(async () => { throw new Error('offline'); });
  assert.equal((await api(s.token, 'GET', '/api/store/barcode-lookup/7899999999999')).data.found, null);

  const a = (await P({ name: 'Leite integral 1L', price: 5 })).data;
  const b = (await P({ name: 'Suco de uva 1L', price: 9 })).data;
  const sug = (await api(s.token, 'POST', '/api/store/products/ncm-suggest', { ids: [a.id, b.id] })).data;
  assert.equal(sug.find((x) => x.id === a.id).suggestion.ncm, '04012010');
  assert.equal(sug.find((x) => x.id === b.id).suggestion, null);
  assert.equal((await api(s.token, 'POST', '/api/store/products/ncm-apply', { items: [{ id: a.id, ncm: '123' }] })).status, 400);
  r = await api(s.token, 'POST', '/api/store/products/ncm-apply', { items: [{ id: a.id, ncm: '0401.20.10' }] });
  assert.equal(r.data.updated, 1);
  assert.equal((await api(s.token, 'GET', `/api/store/products/${a.id}`)).data.ncm, '04012010');
  assert.equal((await api(o.token, 'POST', '/api/store/products/ncm-apply', { items: [{ id: b.id, ncm: '04012010' }] })).data.updated, 0);
  assert.ok((await api(s.token, 'GET', '/api/store/ncm/search?q=arroz')).data.length >= 1);
});

test('sugestão de compra e validade por lote (FIFO)', async () => {
  const sup = (await api(s.token, 'POST', '/api/store/suppliers', { name: 'Distribuidora Teste' })).data;
  const p = (await P({ name: 'Iogurte', price: 4, cost: 2, initial_stock: 20, min_stock: 5, supplier_id: sup.id })).data;
  await sell([{ product_id: p.id, quantity: 15 }], 60);
  const sg = (await api(s.token, 'GET', '/api/store/purchase-suggestions?coverage=30&lead=7')).data;
  const row = sg.rows.find((x) => x.id === p.id);
  assert.ok(row, 'produto aparece na sugestão');
  assert.equal(row.used_30d, 15); assert.equal(row.daily, 0.5); assert.equal(row.days_left, 10);
  assert.equal(row.suggested, Math.ceil(0.5 * 37) - 5); assert.equal(row.supplier, 'Distribuidora Teste');
  // validade: entrada antiga vencendo e nova; FIFO considera que restou a nova
  const q = (await P({ name: 'Queijo', price: 10 })).data;
  const soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), later = new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10);
  await api(s.token, 'POST', '/api/store/stock/movements', { product_id: q.id, kind: 'in', quantity: 5, lot: 'L1', expires_on: soon });
  await api(s.token, 'POST', '/api/store/stock/movements', { product_id: q.id, kind: 'in', quantity: 5, lot: 'L2', expires_on: later });
  let ov = (await api(s.token, 'GET', '/api/store/products-overview')).data.products.find((x) => x.id === q.id);
  assert.equal(ov.next_expiry, soon); assert.equal(ov.next_expiry_qty, 5);
  assert.equal((await api(s.token, 'GET', '/api/store/stock/expiring')).data.filter((x) => x.product_id === q.id).length, 1);
  await sell([{ product_id: q.id, quantity: 6 }], 60);
  ov = (await api(s.token, 'GET', '/api/store/products-overview')).data.products.find((x) => x.id === q.id);
  assert.equal(ov.next_expiry, later, 'lote antigo já foi vendido'); assert.equal(ov.next_expiry_qty, 4);
  assert.equal((await api(s.token, 'GET', '/api/store/stock/expiring')).data.filter((x) => x.product_id === q.id).length, 0);
});
