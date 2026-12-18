const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api } = h;

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

test('produtos: visão geral, detalhe, edição rápida, ações em lote e isolamento', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const a = (await api(s.token, 'POST', '/api/store/products', { name: 'Arroz 5kg', price: 30, cost: 20, initial_stock: 10, min_stock: 2 })).data;
  const b = (await api(s.token, 'POST', '/api/store/products', { name: 'Feijão 1kg', price: 9, cost: 6, initial_stock: 1, min_stock: 5 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  const sale = await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: a.id, quantity: 2 }], payments: [{ method: 'cash', amount: 60 }] });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));

  const ov = await api(s.token, 'GET', '/api/store/products-overview');
  assert.equal(ov.status, 200);
  const pa = ov.data.products.find((p) => p.id === a.id);
  assert.equal(pa.sold_30d, 2); assert.equal(pa.revenue_30d, 60); assert.equal(pa.profit_30d, 20); assert.equal(pa.stock, 8);
  assert.ok(pa.last_sale);

  const ins = await api(s.token, 'GET', `/api/store/products/${a.id}/insights`);
  assert.equal(ins.status, 200);
  assert.equal(ins.data.weeks.length, 12);
  assert.equal(ins.data.totals.qty, 2);
  assert.equal(ins.data.stock[0].quantity, 8);
  assert.ok(Array.isArray(ins.data.movements));

  const q = await api(s.token, 'PATCH', `/api/store/products/${b.id}/quick`, { price: 9.5 });
  assert.equal(q.status, 200); assert.equal(q.data.price, 9.5);
  assert.equal((await api(s.token, 'PATCH', `/api/store/products/${b.id}/quick`, {})).status, 400);

  let r = await api(s.token, 'POST', '/api/store/products/bulk', { ids: [a.id, b.id], action: 'price_pct', value: 10, rounding: '90' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.updated, 2);
  let list = (await api(s.token, 'GET', '/api/store/products-overview')).data.products;
  assert.equal(list.find((p) => p.id === a.id).price, 32.9); // 33,00 -> 32,90 (mais próximo)
  assert.equal(list.find((p) => p.id === b.id).price, 10.9); // 10,45 -> 10,90

  r = await api(s.token, 'POST', '/api/store/products/bulk', { ids: [a.id], action: 'margin', value: 50 });
  assert.equal(r.data.updated, 1);
  assert.equal((await api(s.token, 'GET', `/api/store/products/${a.id}`)).data.price, 40);
  assert.equal((await api(s.token, 'POST', '/api/store/products/bulk', { ids: [a.id], action: 'margin', value: 99 })).status, 400);

  const cat = (await api(s.token, 'POST', '/api/store/categories', { name: 'Mercearia' })).data;
  r = await api(s.token, 'POST', '/api/store/products/bulk', { ids: [a.id, b.id], action: 'category', value: cat.id });
  assert.equal(r.data.updated, 2);
  r = await api(s.token, 'POST', '/api/store/products/bulk', { ids: [b.id], action: 'deactivate' });
  assert.equal(r.data.updated, 1);
  assert.equal((await api(s.token, 'GET', `/api/store/products/${b.id}`)).data.active, false);

  // outra empresa não enxerga nem altera
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'GET', `/api/store/products/${a.id}/insights`)).status, 404);
  assert.equal((await api(o.token, 'PATCH', `/api/store/products/${a.id}/quick`, { price: 1 })).status, 404);
  r = await api(o.token, 'POST', '/api/store/products/bulk', { ids: [a.id], action: 'deactivate' });
  assert.equal(r.data.updated, 0); assert.equal(r.data.not_found, 1);
  assert.equal((await api(o.token, 'GET', '/api/store/products-overview')).data.products.length, 0);
  assert.equal((await api(o.token, 'POST', '/api/store/products/bulk', { ids: [a.id], action: 'category', value: cat.id })).status, 400);
});
