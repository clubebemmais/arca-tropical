// PDV testado de todas as formas: pesos, pagamentos, troco, crediario, saldo, descontos, permissao, caixa, estornos e ligacoes.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
let admin, s, cash, cafe, queijo;
const sale = (body, tok = s.token) => api(tok, 'POST', '/api/store/sales', { client_uuid: h.uuid(), ...body });
const expected = async () => Number((await api(s.token, 'GET', '/api/store/cash/current')).data.expected_cash);
async function cashierOf(tok) {
  const em = `cx${Date.now()}${Math.random().toString(36).slice(2, 6)}@l.com`;
  const op = (await api(tok, 'POST', '/api/store/staff', { name: 'Caixa', email: em, role: 'cashier' })).data;
  await h.login(em, op.temporary_password).then((t) => api(t, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'CaixaSenha2026' }));
  return { token: await h.login(em, 'CaixaSenha2026'), id: op.id };
}
const stockOf = async (id) => Number((await api(s.token, 'GET', `/api/store/products/${id}`)).data.stock[0].quantity);

before(async () => {
  await h.setup(); admin = await h.adminToken();
  s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  cafe = (await api(s.token, 'POST', '/api/store/products', { name: 'Café 500g', price: 18.5, cost: 11, initial_stock: 100 })).data;
  queijo = (await api(s.token, 'POST', '/api/store/products', { name: 'Queijo minas', price: 39.9, cost: 25, initial_stock: 10, unit: 'KG' })).data;
  cash = (await api(s.token, 'POST', '/api/store/cash/open', { opening_amount: 100 })).data;
});
after(async () => { await h.teardown(); });

test('venda por peso: quantidade com 3 casas, total arredondado e estoque fracionado', async () => {
  const r = await sale({ items: [{ product_id: queijo.id, quantity: 0.735 }], payments: [{ method: 'pix', amount: 29.33 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(Number(r.data.total), 29.33); // 0,735 x 39,90 = 29,3265
  assert.equal(await stockOf(queijo.id), 9.265);
  // quantidade com mais de 3 casas e arredondada antes de calcular (o que fica gravado e o que e cobrado)
  const r2 = await sale({ items: [{ product_id: queijo.id, quantity: 0.12349 }], payments: [{ method: 'pix', amount: 4.91 }] });
  assert.equal(r2.status, 201, JSON.stringify(r2.data));
  assert.equal(Number(r2.data.items[0].quantity), 0.123);
  assert.equal(Number(r2.data.total), 4.91);
  // quantidade que arredonda para zero e recusada
  assert.equal((await sale({ items: [{ product_id: queijo.id, quantity: 0.0001 }], payments: [{ method: 'pix', amount: 1 }] })).status, 400);
});

test('troco: dinheiro + Pix + cartao, troco so no dinheiro e duas linhas de dinheiro', async () => {
  const before0 = await expected();
  // total 37: Pix 10 + debito 10 + dinheiro 20 -> troco 3, entra 17 em dinheiro
  const r = await sale({ items: [{ product_id: cafe.id, quantity: 2 }], payments: [{ method: 'pix', amount: 10 }, { method: 'debit', amount: 10 }, { method: 'cash', amount: 20 }] });
  assert.equal(r.status, 201); assert.equal(Number(r.data.change), 3);
  assert.equal(await expected(), before0 + 17);
  // troco sobre cartao e recusado
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'credit', amount: 20 }] })).status, 400);
  // pagamento que falta e recusado
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'cash', amount: 10 }] })).status, 400);
  // duas notas em dinheiro (20 + 50) para 37: troco 33, o caixa recebe exatamente 37
  const b1 = await expected();
  const r2 = await sale({ items: [{ product_id: cafe.id, quantity: 2 }], payments: [{ method: 'cash', amount: 20 }, { method: 'cash', amount: 50 }] });
  assert.equal(r2.status, 201); assert.equal(Number(r2.data.change), 33);
  assert.equal(await expected(), b1 + 37);
  const pays = r2.data.payments.filter((p) => p.method === 'cash').reduce((t, p) => t + Number(p.amount), 0);
  assert.equal(pays, 37);
  // pagamento com valor zero, negativo ou texto e recusado
  for (const amount of [0, -5, 'abc']) assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'cash', amount }] })).status, 400);
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'cheque', amount: 18.5 }] })).status, 400);
});

test('crediario (fiado): exige cliente, respeita limite e gera parcelas que somam o total', async () => {
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Dona Maria', credit_limit: 100 })).data;
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'store_credit', amount: 18.5 }] })).status, 400);
  const r = await sale({ customer_id: cu.id, items: [{ product_id: cafe.id, quantity: 4 }], payments: [{ method: 'store_credit', amount: 74, installments: 3 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const rec = (await db.query('SELECT amount FROM accounts_receivable WHERE sale_id=$1 ORDER BY due_date', [r.data.id])).rows.map((x) => Number(x.amount));
  assert.equal(rec.length, 3); assert.equal(Math.round(rec.reduce((a, b) => a + b, 0) * 100) / 100, 74);
  // passa do limite (74 em aberto + 37 > 100)
  assert.equal((await sale({ customer_id: cu.id, items: [{ product_id: cafe.id, quantity: 2 }], payments: [{ method: 'store_credit', amount: 37 }] })).status, 400);
  // cancelar a venda cancela as parcelas e libera o limite
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${r.data.id}/cancel`, { reason: 'Lançada errada' })).status, 200);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM accounts_receivable WHERE sale_id=$1 AND status='open'", [r.data.id])).rows[0].n, 0);
  assert.equal((await sale({ customer_id: cu.id, items: [{ product_id: cafe.id, quantity: 2 }], payments: [{ method: 'store_credit', amount: 37 }] })).status, 201);
  // cliente de outra loja nao pode ser usado
  const s2 = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const other = (await api(s2.token, 'POST', '/api/store/customers', { name: 'Outro' })).data;
  assert.equal((await sale({ customer_id: other.id, items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'pix', amount: 18.5 }] })).status, 400);
});

test('descontos: no item e no total, maior que o total e recusado, operador precisa de autorizacao', async () => {
  const r = await sale({ items: [{ product_id: cafe.id, quantity: 2, discount: 2 }], discount: 5, payments: [{ method: 'pix', amount: 30 }] });
  assert.equal(r.status, 201); assert.equal(Number(r.data.total), 30); assert.equal(Number(r.data.discount), 7);
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1 }], discount: 50, payments: [{ method: 'pix', amount: 1 }] })).status, 400);
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1, discount: 19 }], payments: [{ method: 'pix', amount: 1 }] })).status, 400);
  // desconto de 100%: brinde, sem pagamento
  const free = await sale({ items: [{ product_id: cafe.id, quantity: 1 }], discount: 18.5, payments: [] });
  assert.equal(free.status, 201, JSON.stringify(free.data)); assert.equal(Number(free.data.total), 0);
  // operador de caixa sem permissao de desconto
  const op = await cashierOf(s.token);
  const d1 = await sale({ items: [{ product_id: cafe.id, quantity: 1 }], discount: 1, payments: [{ method: 'pix', amount: 17.5 }] }, op.token);
  assert.equal(d1.status, 403, JSON.stringify(d1.data));
  // venda normal do operador passa
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'pix', amount: 18.5 }] }, op.token)).status, 201);
});

test('itens invalidos, produto de outra loja, inativo e limite de estoque', async () => {
  const s2 = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const alheio = (await api(s2.token, 'POST', '/api/store/products', { name: 'Alheio', price: 5, initial_stock: 5 })).data;
  assert.equal((await sale({ items: [{ product_id: alheio.id, quantity: 1 }], payments: [{ method: 'pix', amount: 5 }] })).status, 400);
  assert.equal((await sale({ items: [], payments: [{ method: 'pix', amount: 5 }] })).status, 400);
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: -1 }], payments: [{ method: 'pix', amount: 5 }] })).status, 400);
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 'dois' }], payments: [{ method: 'pix', amount: 5 }] })).status, 400);
  const inat = (await api(s.token, 'POST', '/api/store/products', { name: 'Inativo', price: 3, initial_stock: 5 })).data;
  await api(s.token, 'PUT', `/api/store/products/${inat.id}`, { ...inat, active: false });
  assert.equal((await sale({ items: [{ product_id: inat.id, quantity: 1 }], payments: [{ method: 'pix', amount: 3 }] })).status, 400);
  // o mesmo produto em duas linhas soma no estoque
  const pouco = (await api(s.token, 'POST', '/api/store/products', { name: 'Pouco', price: 1, initial_stock: 3 })).data;
  assert.equal((await sale({ items: [{ product_id: pouco.id, quantity: 2 }, { product_id: pouco.id, quantity: 2 }], payments: [{ method: 'pix', amount: 4 }] })).status, 409);
  assert.equal(await stockOf(pouco.id), 3);
});

test('cancelamento devolve comanda, OS e orcamento para serem cobrados de novo', async () => {
  // comanda
  const t = (await api(s.token, 'POST', '/api/store/tabs', { label: 'Balcão 7' })).data;
  await api(s.token, 'POST', `/api/store/tabs/${t.id}/items`, { product_id: cafe.id, quantity: 1 });
  const v1 = await sale({ tab_id: t.id, items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'pix', amount: 18.5 }] });
  assert.equal(v1.status, 201, JSON.stringify(v1.data));
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${v1.data.id}/cancel`, { reason: 'Cobrou errado' })).status, 200);
  const tab = (await api(s.token, 'GET', `/api/store/tabs/${t.id}`)).data;
  assert.equal(tab.status, 'open');
  assert.equal((await sale({ tab_id: t.id, items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'cash', amount: 20 }] })).status, 201);
  // ordem de servico
  const o = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'os', customer_name: 'Zé', title: 'Conserto', price: 50 })).data;
  const v2 = await sale({ service_order_id: o.id, items: [{ description: 'Serviço: Conserto', unit_price: 50, quantity: 1 }], payments: [{ method: 'pix', amount: 50 }] });
  assert.equal(v2.status, 201, JSON.stringify(v2.data));
  await api(s.token, 'POST', `/api/store/sales/${v2.data.id}/cancel`, { reason: 'Cliente pagou depois' });
  const os2 = (await api(s.token, 'GET', `/api/store/service-orders/${o.id}`)).data;
  assert.equal(os2.sale_id, null);
  assert.equal((await sale({ service_order_id: o.id, items: [{ description: 'Serviço: Conserto', unit_price: 50, quantity: 1 }], payments: [{ method: 'pix', amount: 50 }] })).status, 201);
  // orcamento
  const q = (await api(s.token, 'POST', '/api/store/quotes', { items: [{ product_id: cafe.id, quantity: 1 }] })).data;
  const v3 = await sale({ quote_id: q.id, items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'pix', amount: 18.5 }] });
  assert.equal(v3.status, 201, JSON.stringify(v3.data));
  await api(s.token, 'POST', `/api/store/sales/${v3.data.id}/cancel`, { reason: 'Desistiu' });
  assert.equal((await db.query('SELECT status FROM quotes WHERE id=$1', [q.id])).rows[0].status, 'open');
});

test('devolucao parcial: devolve so os itens escolhidos, estoque e dinheiro proporcionais', async () => {
  const st0 = await stockOf(cafe.id);
  const v = await sale({ items: [{ product_id: cafe.id, quantity: 3 }, { description: 'Sacola', unit_price: 1, quantity: 1 }], payments: [{ method: 'cash', amount: 60 }] });
  assert.equal(v.status, 201, JSON.stringify(v.data)); // 56,50
  const cafeItem = v.data.items.find((i) => Number(i.product_id) === Number(cafe.id));
  const e0 = await expected();
  const r = await api(s.token, 'POST', `/api/store/sales/${v.data.id}/return-items`, { reason: 'Um pacote veio rasgado', items: [{ sale_item_id: cafeItem.id, quantity: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.refunded, 18.5);
  assert.equal(await stockOf(cafe.id), st0 - 2);
  assert.equal(await expected(), e0 - 18.5);
  // nao devolve mais do que foi vendido
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${v.data.id}/return-items`, { reason: 'De novo', items: [{ sale_item_id: cafeItem.id, quantity: 3 }] })).status, 400);
  const again = await api(s.token, 'POST', `/api/store/sales/${v.data.id}/return-items`, { reason: 'Mais um', items: [{ sale_item_id: cafeItem.id, quantity: 2 }] });
  assert.equal(again.status, 200);
  const sv = (await api(s.token, 'GET', `/api/store/sales/${v.data.id}`)).data;
  assert.equal(sv.status, 'completed'); // a sacola nao foi devolvida
  assert.equal(Number(sv.returned_total), 55.5);
  // venda toda devolvida aos poucos nao pode ser cancelada de novo pelo total
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${v.data.id}/cancel`, { reason: 'Cancelar' })).status, 400);
});

test('caixa: sangria maior que o dinheiro, operador sem permissao, fechamento com diferenca e venda com caixa fechado', async () => {
  const cur = (await api(s.token, 'GET', '/api/store/cash/current')).data;
  const exp = Number(cur.expected_cash);
  assert.equal((await api(s.token, 'POST', `/api/store/cash/${cash.id}/movement`, { kind: 'withdrawal', amount: exp + 1 })).status, 400);
  const op = await cashierOf(s.token);
  assert.equal((await api(op.token, 'POST', `/api/store/cash/${cash.id}/movement`, { kind: 'withdrawal', amount: 1 })).status, 403);
  assert.equal((await api(op.token, 'POST', `/api/store/cash/${cash.id}/movement`, { kind: 'supply', amount: 10 })).status, 201);
  const exp2 = await expected();
  const closed = (await api(s.token, 'POST', `/api/store/cash/${cash.id}/close`, { closing_amount: exp2 + 1.5 })).data;
  assert.equal(Number(closed.difference), 1.5);
  assert.equal((await sale({ items: [{ product_id: cafe.id, quantity: 1 }], payments: [{ method: 'pix', amount: 18.5 }] })).status, 409);
  assert.equal((await api(s.token, 'POST', `/api/store/cash/${cash.id}/close`, { closing_amount: 0 })).status, 404);
});

test('relatorios descontam a devolucao parcial (faturamento e lucro)', async () => {
  const cx = (await api(s.token, 'POST', '/api/store/cash/open', { opening_amount: 50 })).data;
  assert.ok(cx.id);
  const d0 = (await api(s.token, 'GET', '/api/store/dashboard')).data;
  const v = await sale({ items: [{ product_id: cafe.id, quantity: 2 }], payments: [{ method: 'pix', amount: 37 }] });
  const d1 = (await api(s.token, 'GET', '/api/store/dashboard')).data;
  assert.equal(Math.round((Number(d1.sales.today) - Number(d0.sales.today)) * 100) / 100, 37);
  await api(s.token, 'POST', `/api/store/sales/${v.data.id}/return-items`, { reason: 'Troca', refund: 'pix', items: [{ sale_item_id: v.data.items[0].id, quantity: 1 }] });
  const d2 = (await api(s.token, 'GET', '/api/store/dashboard')).data;
  assert.equal(Math.round((Number(d2.sales.today) - Number(d0.sales.today)) * 100) / 100, 18.5);
  const row = (await db.query('SELECT returned_total, returned_cost FROM sales WHERE id=$1', [v.data.id])).rows[0];
  assert.equal(Number(row.returned_total), 18.5); assert.equal(Number(row.returned_cost), 11);
});

test('troca no balcao: devolve um item e o valor paga a nova venda; sobra devolvida; cancelar a nova venda devolve o credito', async () => {
  const camisa = (await api(s.token, 'POST', '/api/store/products', { name: 'Camiseta M', price: 50, cost: 20, initial_stock: 10 })).data;
  const camisaG = (await api(s.token, 'POST', '/api/store/products', { name: 'Camiseta G', price: 50, cost: 20, initial_stock: 10 })).data;
  const v = (await sale({ items: [{ product_id: camisa.id, quantity: 2 }], payments: [{ method: 'pix', amount: 100 }] })).data;
  const e0 = await expected();
  const r = (await api(s.token, 'POST', `/api/store/sales/${v.id}/return-items`, { reason: 'Troca de tamanho', refund: 'exchange', items: [{ sale_item_id: v.items[0].id, quantity: 1 }] })).data;
  assert.ok(r.exchange_id); assert.equal(r.refunded, 50);
  assert.equal(await expected(), e0); // nao saiu dinheiro
  assert.ok((await api(s.token, 'GET', '/api/store/exchanges/open')).data.some((x) => x.id === r.exchange_id));
  // nova venda paga com o credito
  const n = await sale({ items: [{ product_id: camisaG.id, quantity: 1 }], payments: [{ method: 'exchange', amount: 50, exchange_id: r.exchange_id }] });
  assert.equal(n.status, 201, JSON.stringify(n.data));
  assert.equal(await stockOf(camisaG.id), 9); assert.equal(await stockOf(camisa.id), 9);
  // o credito nao pode ser usado de novo
  assert.equal((await sale({ items: [{ product_id: camisaG.id, quantity: 1 }], payments: [{ method: 'exchange', amount: 50, exchange_id: r.exchange_id }] })).status, 400);
  // cancelar a nova venda devolve o credito
  await api(s.token, 'POST', `/api/store/sales/${n.data.id}/cancel`, { reason: 'Errou' });
  assert.ok((await api(s.token, 'GET', '/api/store/exchanges/open')).data.some((x) => x.id === r.exchange_id && Number(x.remaining) === 50));
  // troca por produto mais barato: usa 30 e devolve 20 em dinheiro
  const meia = (await api(s.token, 'POST', '/api/store/products', { name: 'Meia', price: 30, initial_stock: 5 })).data;
  assert.equal((await sale({ items: [{ product_id: meia.id, quantity: 1 }], payments: [{ method: 'exchange', amount: 50, exchange_id: r.exchange_id }] })).status, 400);
  assert.equal((await sale({ items: [{ product_id: meia.id, quantity: 1 }], payments: [{ method: 'exchange', amount: 30, exchange_id: r.exchange_id }] })).status, 201);
  const e1 = await expected();
  const st = (await api(s.token, 'POST', `/api/store/exchanges/${r.exchange_id}/settle`, { refund: 'cash' })).data;
  assert.equal(st.amount, 20); assert.equal(await expected(), e1 - 20);
  assert.equal((await api(s.token, 'POST', `/api/store/exchanges/${r.exchange_id}/settle`, { refund: 'cash' })).status, 404);
  // troca por produto mais caro: credito + dinheiro
  const v2 = (await sale({ items: [{ product_id: camisa.id, quantity: 1 }], payments: [{ method: 'pix', amount: 50 }] })).data;
  const r2 = (await api(s.token, 'POST', `/api/store/sales/${v2.id}/return-items`, { reason: 'Troca', refund: 'exchange', items: [{ sale_item_id: v2.items[0].id, quantity: 1 }] })).data;
  const tenis = (await api(s.token, 'POST', '/api/store/products', { name: 'Tênis', price: 80, initial_stock: 5 })).data;
  const n2 = await sale({ items: [{ product_id: tenis.id, quantity: 1 }], payments: [{ method: 'exchange', amount: 50, exchange_id: r2.exchange_id }, { method: 'cash', amount: 50 }] });
  assert.equal(n2.status, 201); assert.equal(Number(n2.data.change), 20);
  // outra loja nao usa o credito
  const s2 = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  await api(s2.token, 'POST', '/api/store/cash/open', { opening_amount: 0 });
  const p2 = (await api(s2.token, 'POST', '/api/store/products', { name: 'X', price: 10, initial_stock: 5 })).data;
  assert.equal((await api(s2.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p2.id, quantity: 1 }], payments: [{ method: 'exchange', amount: 10, exchange_id: r.exchange_id }] })).status, 400);
});

test('fechamento cego: operador nao ve o esperado; gerente ve a diferenca e recebe aviso', async () => {
  await api(s.token, 'PUT', '/api/store/settings', { pdv: { blind_close: true } });
  const op = await cashierOf(s.token);
  const cur = (await api(op.token, 'GET', '/api/store/cash/current')).data;
  assert.equal(cur.blind, true); assert.equal(cur.expected_cash, null); assert.equal(cur.summary, null);
  const own = (await api(s.token, 'GET', '/api/store/cash/current')).data;
  assert.ok(own.expected_cash != null);
  const big = await api(op.token, 'POST', `/api/store/cash/${cur.register.id}/movement`, { kind: 'supply', amount: 5 });
  assert.equal(big.status, 201);
  const exp = await expected();
  const closed = (await api(op.token, 'POST', `/api/store/cash/${cur.register.id}/close`, { closing_amount: exp - 3 })).data;
  assert.equal(closed.blind, true); assert.equal(closed.difference, undefined); assert.equal(closed.expected_amount, undefined);
  const hist = (await api(op.token, 'GET', '/api/store/cash/history')).data;
  assert.equal(hist[0].difference, undefined);
  assert.equal(Number((await api(s.token, 'GET', '/api/store/cash/history')).data[0].difference), -3);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE company_id=$1 AND title LIKE '%fechado com falta de R$ 3,00'", [s.companyId])).rows[0].n, 1);
  await api(s.token, 'PUT', '/api/store/settings', { pdv: { blind_close: false } });
  // atalhos: nao pode repetir tecla
  assert.equal((await api(s.token, 'PUT', '/api/store/settings', { pdv: { shortcuts: { finish: 'F2', discount: 'F2' } } })).status, 400);
  const cfg = (await api(s.token, 'PUT', '/api/store/settings', { pdv: { shortcuts: { finish: 'F12' } } })).data.settings;
  assert.equal(cfg.pdv.shortcuts.finish, 'F12'); assert.equal(cfg.pdv.shortcuts.discount, 'F4');
});

test('relatorio de cancelamentos e devolucoes por operador', async () => {
  const r = (await api(s.token, 'GET', '/api/store/reports/returns_by_user?format=json')).data;
  const rows = Array.isArray(r) ? r : r.rows;
  assert.ok(rows.length >= 1);
  const me = rows.find((x) => Number(x.cancel_n) > 0);
  assert.ok(me, JSON.stringify(rows));
  assert.ok(Number(me.return_n) > 0); assert.ok(Number(me.exchange_n) > 0); assert.ok(Number(me.pct) > 0);
  assert.ok(rows.some((x) => Number(x.cash_diff_count) > 0));
});
