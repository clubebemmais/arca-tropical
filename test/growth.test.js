const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const { api, db } = h;
const { outbox } = require('../src/lib/mailer');
const alerts = require('../src/services/storeAlerts');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

async function cashier(s) {
  const em = `cx${Date.now()}${Math.random().toString(36).slice(2, 6)}@l.com`;
  const op = (await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa', email: em, role: 'cashier' })).data;
  let t = await h.login(em, op.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'CaixaSenha2026' });
  t = await h.login(em, 'CaixaSenha2026');
  return { token: t, id: op.id };
}
const sale = (t, body) => api(t, 'POST', '/api/store/sales', { client_uuid: h.uuid(), ...body });
const expectedCash = async (t) => (await api(t, 'GET', '/api/store/cash/current')).data.expected_cash;

test('configurações, cashback, taxas, saldo do cliente, vale-troca e estornos', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const cx = await cashier(s);
  assert.equal((await api(cx.token, 'PUT', '/api/store/settings', { cashback: { enabled: true, pct: 5 } })).status, 403, 'caixa não altera configurações');
  const put = await api(s.token, 'PUT', '/api/store/settings', { cashback: { enabled: true, pct: 5, max_use_pct: 50 }, fees: { debit: 2, credit: 3, credit_installment: 4, pix: 1 }, receipt: { width: '58', footer: 'Volte sempre!' } });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal(put.data.settings.receipt.width, '58');
  assert.equal((await api(s.token, 'PUT', '/api/store/settings', { naoexiste: 1 })).status, 400);

  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Camisa', price: 100, cost: 40, initial_stock: 20 })).data;
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Maria Cliente', whatsapp: '11999990000', birthdate: `1990-${String(new Date().getMonth() + 1).padStart(2, '0')}-10` })).data;
  await api(s.token, 'POST', '/api/store/cash/open', { opening_amount: 0 });

  // venda com cliente: cashback 5% e taxas (débito 2% + crédito parcelado 4%)
  const v1 = await sale(s.token, { customer_id: cu.id, items: [{ product_id: p.id, quantity: 2 }], payments: [{ method: 'debit', amount: 100 }, { method: 'credit', amount: 100, installments: 3 }] });
  assert.equal(v1.status, 201, JSON.stringify(v1.data));
  assert.equal(v1.data.cashback, 10);
  assert.equal(v1.data.fee_total, 6);
  assert.equal(v1.data.customer_balance, 10);
  let c = (await api(s.token, 'GET', `/api/store/customers/${cu.id}`)).data;
  assert.equal(c.balance, 10); assert.equal(c.purchases, 1); assert.equal(c.total_spent, 200); assert.equal(c.ticket_avg, 200);
  assert.equal(c.balance_moves[0].kind, 'cashback');

  // pagar com saldo: limite de 50% da venda e saldo disponível
  assert.equal((await sale(s.token, { customer_id: cu.id, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'balance', amount: 11 }, { method: 'pix', amount: 89 }] })).status, 400, 'mais que o saldo');
  assert.equal((await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'balance', amount: 5 }, { method: 'pix', amount: 95 }] })).status, 400, 'saldo sem cliente');
  const cash0 = await expectedCash(s.token);
  const v2 = await sale(s.token, { customer_id: cu.id, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'balance', amount: 10 }, { method: 'cash', amount: 90 }] });
  assert.equal(v2.status, 201, JSON.stringify(v2.data));
  assert.equal(v2.data.cashback, 4.5, 'cashback sobre a parte não paga com saldo');
  assert.equal(await expectedCash(s.token), cash0 + 90);
  c = (await api(s.token, 'GET', `/api/store/customers/${cu.id}`)).data;
  assert.equal(c.balance, 4.5);

  // cancelamento devolve o saldo usado e retira o cashback ganho
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${v2.data.id}/cancel`, { reason: 'teste' })).status, 200);
  c = (await api(s.token, 'GET', `/api/store/customers/${cu.id}`)).data;
  assert.equal(c.balance, 10);
  assert.equal(await expectedCash(s.token), cash0);

  // devolução com vale-troca: não sai dinheiro do caixa, vira saldo
  const v3 = await sale(s.token, { customer_id: cu.id, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 100 }] });
  const cash1 = await expectedCash(s.token);
  const dv = await api(s.token, 'POST', `/api/store/sales/${v3.data.id}/return`, { reason: 'troca de tamanho', refund: 'voucher' });
  assert.equal(dv.status, 200, JSON.stringify(dv.data));
  assert.equal(dv.data.voucher, 100);
  assert.equal(await expectedCash(s.token), cash1, 'caixa inalterado');
  c = (await api(s.token, 'GET', `/api/store/customers/${cu.id}`)).data;
  assert.equal(c.balance, 110, '10 de cashback + 100 de vale-troca (cashback da venda devolvida estornado)');
  const anon = await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 100 }] });
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${anon.data.id}/return`, { reason: 'sem cliente', refund: 'voucher' })).status, 400);

  // DRE e relatório consideram as taxas
  const dre = (await api(s.token, 'GET', '/api/store/finance/dre')).data;
  assert.ok(dre.operating_expenses.some((e) => e.category === 'Taxas de cartão e Pix' && e.total === 6));
  const rep = (await api(s.token, 'GET', '/api/store/reports/sales')).data;
  assert.ok(rep.columns.some((x) => x.key === 'fees'));

  // ajuste manual de saldo exige financeiro
  assert.equal((await api(cx.token, 'POST', `/api/store/customers/${cu.id}/balance`, { amount: 5, notes: 'brinde' })).status, 403);
  assert.equal((await api(s.token, 'POST', `/api/store/customers/${cu.id}/balance`, { amount: -500, notes: 'erro' })).status, 400);

  // insights: aniversariante do mês
  const ins = (await api(s.token, 'GET', '/api/store/customers-insights')).data;
  assert.ok(ins.birthdays.some((b) => b.id === cu.id));
});

test('orçamento: criar, converter em venda uma única vez e cancelar', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Tinta 18L', price: 250, initial_stock: 5 })).data;
  const q = await api(s.token, 'POST', '/api/store/quotes', { customer_name: 'João Obra', customer_phone: '11988887777', items: [{ product_id: p.id, quantity: 2 }, { description: 'Frete', unit_price: 30, quantity: 1 }], discount: 10, notes: 'Entrega na sexta' });
  assert.equal(q.status, 201, JSON.stringify(q.data));
  assert.equal(q.data.total, 520);
  assert.equal(q.data.items.length, 2);
  assert.equal(q.data.customer, 'João Obra');
  await api(s.token, 'POST', '/api/store/cash/open', {});
  const v = await sale(s.token, { quote_id: q.data.id, items: [{ product_id: p.id, quantity: 2 }, { description: 'Frete', unit_price: 30, quantity: 1 }], discount: 10, payments: [{ method: 'pix', amount: 520 }] });
  assert.equal(v.status, 201, JSON.stringify(v.data));
  const after2 = (await api(s.token, 'GET', `/api/store/quotes/${q.data.id}`)).data;
  assert.equal(after2.status, 'converted'); assert.equal(after2.sale_id, v.data.id);
  assert.equal((await sale(s.token, { quote_id: q.data.id, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'pix', amount: 250 }] })).status, 400, 'não converte duas vezes');
  const q2 = (await api(s.token, 'POST', '/api/store/quotes', { items: [{ product_id: p.id, quantity: 1 }] })).data;
  assert.equal((await api(s.token, 'POST', `/api/store/quotes/${q2.id}/cancel`)).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/store/quotes')).data.length, 2);
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'GET', `/api/store/quotes/${q.data.id}`)).status, 404, 'outra loja não vê');
});

test('metas e comissões, primeiros passos e avisos por e-mail', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const ob = (await api(s.token, 'GET', '/api/store/onboarding')).data;
  assert.equal(ob.steps.filter((x) => x.key !== 'company').every((x) => !x.done), true);
  assert.ok(ob.steps.length >= 5);
  const me = (await api(s.token, 'GET', '/api/auth/me')).data.user;
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Item', price: 50, min_stock: 10, initial_stock: 2 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 50 }] });
  const ob2 = (await api(s.token, 'GET', '/api/store/onboarding')).data;
  assert.ok(['products', 'cash', 'sale'].every((k) => ob2.steps.find((x) => x.key === k).done));
  assert.equal((await api(s.token, 'PUT', '/api/store/goals', { store: 1000, sellers: [{ user_id: me.id, goal: 200, commission_pct: 2 }] })).status, 200);
  const g = (await api(s.token, 'GET', '/api/store/goals')).data;
  assert.equal(g.store.goal, 1000); assert.equal(g.store.progress, 5);
  const mine = g.sellers.find((x) => x.id === me.id);
  assert.equal(mine.progress, 25); assert.equal(mine.commission, 1);
  assert.equal((await api(s.token, 'PUT', '/api/store/settings', { alerts: { enabled: true } })).status, 400, 'exige e-mail');
  await api(s.token, 'PUT', '/api/store/settings', { alerts: { enabled: true, email: 'dono@loja.com' } });
  const before2 = outbox.length;
  const r = await alerts.runForCompany(s.companyId);
  assert.equal(r.items, 1);
  assert.ok(outbox.length === before2 + 1 && outbox.at(-1).text.includes('ESTOQUE BAIXO'));
  assert.equal((await alerts.runForCompany(s.companyId)).reason, 'já enviado hoje');
});

test('Pix no PDV pelo Mercado Pago da loja: QR, confirmação e venda', async () => {
  process.env.MP_API_URL = 'https://mp.loja.simulado';
  const goodToken = 'TESTE-' + crypto.randomBytes(16).toString('hex');
  const realFetch = global.fetch;
  const pays = {}; let n = 900;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.startsWith('https://mp.loja.simulado')) return realFetch(url, opts);
    const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } });
    if (opts.headers?.Authorization !== ['Bearer', goodToken].join(' ')) return json({ message: 'invalid token' }, 401);
    if (u.endsWith('/users/me')) return json({ id: 1, nickname: 'LOJA' });
    if (u.endsWith('/v1/payments') && opts.method === 'POST') { const b = JSON.parse(opts.body); const id = String(++n); pays[id] = { id, status: 'pending', transaction_amount: b.transaction_amount }; return json({ ...pays[id], point_of_interaction: { transaction_data: { qr_code: '000201pix', qr_code_base64: 'iVBOR' } } }, 201); }
    const m = u.match(/\/v1\/payments\/(\d+)$/); if (m) return json(pays[m[1]]);
    return json({}, 404);
  };
  try {
    const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
    const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Bolo', price: 35, initial_stock: 3 })).data;
    await api(s.token, 'POST', '/api/store/cash/open', {});
    const uuid = h.uuid();
    assert.equal((await api(s.token, 'POST', '/api/store/pix/charges', { client_uuid: uuid, amount: 35 })).data.details.code, 'PIX_NOT_CONFIGURED');
    assert.equal((await api(s.token, 'PUT', '/api/store/settings/mercadopago', { access_token: 'TESTE-' + crypto.randomBytes(16).toString('hex') })).status, 502, 'token inválido recusado');
    assert.equal((await api(s.token, 'PUT', '/api/store/settings/mercadopago', { access_token: goodToken })).status, 200);
    const enc = (await db.query('SELECT mp_access_token_enc FROM companies WHERE id=$1', [s.companyId])).rows[0].mp_access_token_enc;
    assert.ok(enc && !enc.includes(goodToken), 'token cifrado');
    const ch = (await api(s.token, 'POST', '/api/store/pix/charges', { client_uuid: uuid, amount: 35 })).data;
    assert.equal(ch.qr_code, '000201pix'); assert.equal(ch.status, 'pending');
    assert.equal((await sale(s.token, { client_uuid: uuid, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'pix', amount: 35, pix_charge_id: ch.id }] })).status, 400, 'não confirmado');
    pays[ch.mp_payment_id].status = 'approved';
    assert.equal((await api(s.token, 'GET', `/api/store/pix/charges/${ch.id}`)).data.status, 'approved');
    const v = await sale(s.token, { client_uuid: uuid, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'pix', amount: 35, pix_charge_id: ch.id }] });
    assert.equal(v.status, 201, JSON.stringify(v.data));
    assert.equal((await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'pix', amount: 35, pix_charge_id: ch.id }] })).status, 409, 'cobrança não reutilizável');
    const o = await h.createStore(admin);
    assert.equal((await api(o.token, 'GET', `/api/store/pix/charges/${ch.id}`)).status, 404);
  } finally { global.fetch = realFetch; delete process.env.MP_API_URL; }
});

test('fiscal: checklist e dados da empresa', async () => {
  const s = await h.createStore(admin);
  const f = (await api(s.token, 'GET', '/api/store/fiscal')).data;
  assert.equal(f.ready, false); assert.ok(f.app_id);
  assert.equal((await api(s.token, 'PUT', '/api/store/fiscal', { legal_name: 'Loja Ltda', trade_name: 'Loja', cnpj: '123' })).status, 400);
  const ok = await api(s.token, 'PUT', '/api/store/fiscal', { legal_name: 'Loja Ltda', trade_name: 'Loja', cnpj: '11.222.333/0001-81', state_registration: '123', tax_regime: 'Simples Nacional', zip: '01000-000', street: 'Rua A', number: '1', district: 'Centro', city: 'São Paulo', state: 'sp', fiscal: { default_cfop: '5102' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const g = (await api(s.token, 'GET', '/api/store/fiscal')).data;
  assert.equal(g.company.state, 'SP');
  assert.ok(g.checks.find((c) => c.label.startsWith('CNPJ')).ok);
});

test('relatórios: formas de pagamento, horários de pico e categorias', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const cat = (await api(s.token, 'POST', '/api/store/categories', { name: 'Bebidas' })).data;
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Suco', price: 10, cost: 4, initial_stock: 50, category_id: cat.id })).data;
  await api(s.token, 'PUT', '/api/store/settings', { fees: { debit: 2 } });
  await api(s.token, 'POST', '/api/store/cash/open', {});
  await sale(s.token, { items: [{ product_id: p.id, quantity: 3 }], payments: [{ method: 'debit', amount: 30 }] });
  await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }, { description: 'Gelo', unit_price: 5, quantity: 1 }], payments: [{ method: 'pix', amount: 15 }] });
  const m = (await api(s.token, 'GET', '/api/store/reports/methods')).data;
  const deb = m.rows.find((r) => r.code === 'debit');
  assert.equal(deb.method, 'Débito'); assert.equal(deb.total, 30); assert.equal(deb.fees, 0.6); assert.equal(deb.net, 29.4);
  const hr = (await api(s.token, 'GET', '/api/store/reports/hours')).data;
  assert.equal(hr.rows.reduce((t, r) => t + r.count, 0), 2);
  assert.ok(hr.rows[0].weekday >= 1 && hr.rows[0].weekday <= 7 && hr.rows[0].weekday_name);
  const c = (await api(s.token, 'GET', '/api/store/reports/categories')).data;
  assert.equal(c.rows.find((r) => r.name === 'Bebidas').total, 40);
  assert.equal(c.rows.find((r) => r.name === 'Itens avulsos').total, 5);
  const xl = await fetch(h.base() + '/api/store/reports/methods?format=xlsx', { headers: { Authorization: 'Bearer ' + s.token } });
  assert.match(xl.headers.get('content-type'), /spreadsheet/);
  const st = await h.createStore(admin, { plan: 'START' });
  assert.equal((await api(st.token, 'GET', '/api/store/reports/hours')).status, 403, 'plano sem relatórios avançados');
});
