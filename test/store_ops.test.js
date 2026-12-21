const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const { api, db } = h;
const ops = require('../src/routes/store-ops');
const { localDay } = require('../src/lib/day');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

const cashier = async (s) => {
  const em = `cx${Date.now()}${Math.random().toString(36).slice(2, 6)}@l.com`;
  const op = (await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa Ops', email: em, role: 'cashier' })).data;
  let t = await h.login(em, op.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'FuncSenha2026x' });
  t = await h.login(em, 'FuncSenha2026x');
  return t;
};

test('ordens de servico e agenda: numero, conflito de horario, situacao, cobrar no PDV e isolamento', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const other = await h.createStore(admin);
  const tela = (await api(s.token, 'POST', '/api/store/products', { name: 'Tela A54', price: 200, cost: 120, initial_stock: 5 })).data;
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Paulo Silva', whatsapp: '11977776666' })).data;
  const staff = (await api(s.token, 'GET', '/api/store/service-orders')).data.staff;
  const owner = staff[0].id;
  const a1 = await api(s.token, 'POST', '/api/store/service-orders', { kind: 'agenda', customer_name: 'Ana', title: 'Corte', scheduled_at: '2030-05-10T10:00', duration_min: 60, assigned_to: owner });
  assert.equal(a1.status, 201); assert.equal(a1.data.status, 'scheduled'); assert.equal(a1.data.number, 1);
  const clash = await api(s.token, 'POST', '/api/store/service-orders', { kind: 'agenda', customer_name: 'Bia', title: 'Escova', scheduled_at: '2030-05-10T10:30', duration_min: 30, assigned_to: owner });
  assert.equal(clash.status, 409); assert.equal(clash.data.details.code, 'SLOT_TAKEN');
  assert.equal((await api(s.token, 'POST', '/api/store/service-orders', { kind: 'agenda', customer_name: 'Bia', title: 'Escova', scheduled_at: '2030-05-10T11:00', duration_min: 30, assigned_to: owner })).status, 201, 'logo depois pode');
  assert.equal((await api(s.token, 'POST', '/api/store/service-orders', { kind: 'agenda', customer_name: 'Bia', title: 'Escova' })).status, 400, 'agenda exige data');
  const os = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'os', customer_id: cu.id, title: 'Troca de tela', equipment: 'Samsung A54', price: 80, items: [{ product_id: tela.id, description: 'Tela A54', quantity: 1, unit_price: 200 }, { description: 'Película', quantity: 1, unit_price: 25 }] })).data;
  assert.equal(os.number, 3); assert.equal(os.customer_name, 'Paulo Silva'); assert.equal(os.phone, '11977776666');
  const week = (await api(s.token, 'GET', '/api/store/service-orders?kind=agenda&from=2030-05-10&to=2030-05-16')).data.rows;
  assert.equal(week.length, 2);
  assert.equal((await api(other.token, 'GET', `/api/store/service-orders/${os.id}`)).status, 404, 'outra loja não vê');
  assert.equal((await api(s.token, 'GET', '/api/store/service-orders?q=samsung')).data.rows.length, 1);
  const st = (await api(s.token, 'POST', `/api/store/service-orders/${os.id}/status`, { status: 'done' })).data;
  assert.equal(st.status, 'done'); assert.ok(st.done_at); assert.equal(st.events.length, 2);

  // cobrar no PDV: o caixa nao precisa de autorizacao para os itens avulsos da OS
  const ct = await cashier(s);
  await api(ct, 'POST', '/api/store/cash/open', {});
  const load = (await api(ct, 'POST', `/api/store/service-orders/${os.id}/to-pdv`)).data;
  assert.equal(load.items.length, 3);
  const items = load.items.map((i) => (i.product_id ? { product_id: i.product_id, quantity: i.quantity } : { description: i.name, unit_price: i.unit_price, quantity: i.quantity }));
  const tampered = await api(ct, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: items.map((i) => (i.description === 'Película' ? { ...i, unit_price: 1 } : i)), payments: [{ method: 'cash', amount: 400 }], service_order_id: os.id });
  assert.equal(tampered.status, 403, 'preço avulso alterado exige autorização');
  const sale = await api(ct, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items, payments: [{ method: 'pix', amount: 305 }], service_order_id: os.id });
  assert.equal(sale.status, 201, JSON.stringify(sale.data)); assert.equal(Number(sale.data.total), 305);
  const after_ = (await api(s.token, 'GET', `/api/store/service-orders/${os.id}`)).data;
  assert.equal(after_.status, 'delivered'); assert.equal(Number(after_.sale_id), Number(sale.data.id));
  assert.equal((await api(ct, 'POST', `/api/store/service-orders/${os.id}/to-pdv`)).status, 409, 'não cobra duas vezes');
  assert.equal((await api(s.token, 'PUT', `/api/store/service-orders/${os.id}`, { title: 'X' })).status, 409);
});

test('comandas e mesas: abrir, lançar, mesa unica, fechar no PDV com taxa de servico', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const ct = await cashier(s);
  await api(s.token, 'PUT', '/api/store/settings', { tables: { enabled: true, service_pct: 10 } });
  assert.equal((await api(ct, 'POST', '/api/store/tables', { names: ['1'] })).status, 403, 'caixa não cria mesa');
  assert.equal((await api(s.token, 'POST', '/api/store/tables', { names: ['1', '2', '3'], seats: 4 })).data.created, 3);
  const tables = (await api(ct, 'GET', '/api/store/tables')).data.tables;
  assert.equal(tables.length, 3);
  const cerveja = (await api(s.token, 'POST', '/api/store/products', { name: 'Cerveja', price: 12, initial_stock: 50 })).data;
  const porcao = (await api(s.token, 'POST', '/api/store/products', { name: 'Porção fritas', price: 38, initial_stock: 50 })).data;
  const tab = (await api(ct, 'POST', '/api/store/tabs', { table_id: tables[0].id, people: 2 })).data;
  assert.equal(tab.label, 'Mesa 1');
  assert.equal((await api(ct, 'POST', '/api/store/tabs', { table_id: tables[0].id })).status, 409, 'uma comanda aberta por mesa');
  await api(ct, 'POST', `/api/store/tabs/${tab.id}/items`, { product_id: cerveja.id, quantity: 3 });
  let t = (await api(ct, 'POST', `/api/store/tabs/${tab.id}/items`, { product_id: porcao.id, quantity: 1, notes: 'sem sal' })).data;
  assert.equal(t.subtotal, 74); assert.equal(t.service, 7.4); assert.equal(t.total, 81.4);
  t = (await api(ct, 'DELETE', `/api/store/tabs/${tab.id}/items/${t.items[0].id}`)).data;
  assert.equal(t.subtotal, 38, 'quem lançou pode tirar logo depois');
  await api(ct, 'POST', `/api/store/tabs/${tab.id}/items`, { product_id: cerveja.id, quantity: 2 });
  t = (await api(ct, 'PUT', `/api/store/tabs/${tab.id}`, { table_id: tables[1].id })).data;
  assert.equal(t.label, 'Mesa 2');
  const load = (await api(ct, 'POST', `/api/store/tabs/${tab.id}/to-pdv`, { service: true })).data;
  assert.equal(load.items.at(-1).name, 'Taxa de serviço (10%)'); assert.equal(load.items.at(-1).unit_price, 6.2);
  await api(ct, 'POST', '/api/store/cash/open', {});
  const items = load.items.map((i) => (i.product_id ? { product_id: i.product_id, quantity: i.quantity } : { description: i.name, unit_price: i.unit_price, quantity: i.quantity }));
  const big = await api(ct, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: items.map((i) => (i.description ? { ...i, unit_price: 50 } : i)), payments: [{ method: 'cash', amount: 200 }], tab_id: tab.id });
  assert.equal(big.status, 403, 'taxa maior que a devida exige autorização');
  const sale = await api(ct, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items, payments: [{ method: 'cash', amount: 100 }], tab_id: tab.id });
  assert.equal(sale.status, 201, JSON.stringify(sale.data)); assert.equal(Number(sale.data.total), 68.2);
  assert.equal((await api(ct, 'GET', `/api/store/tabs/${tab.id}`)).data.status, 'closed');
  assert.equal((await api(ct, 'POST', `/api/store/tabs/${tab.id}/items`, { product_id: cerveja.id })).status, 409);
  assert.equal((await api(ct, 'POST', '/api/store/tabs', { table_id: tables[1].id })).status, 201, 'mesa liberada');
  const avulsa = (await api(ct, 'POST', '/api/store/tabs', { label: 'Balcão' })).data;
  assert.equal((await api(ct, 'POST', `/api/store/tabs/${avulsa.id}/cancel`, { reason: 'desistiu' })).status, 403);
  assert.equal((await api(s.token, 'POST', `/api/store/tabs/${avulsa.id}/cancel`, { reason: 'desistiu' })).status, 200);
});

test('mensalidades: cobranca do mes, link publico, Pix pelo Mercado Pago da loja, baixa automatica, lembrete e nada bloqueado', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const ct = await cashier(s);
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Carla Souza', whatsapp: '11966665555', email: 'carla@cliente.com' })).data;
  const day = localDay(); const dd = Number(day.slice(8, 10));
  assert.equal((await api(ct, 'GET', '/api/store/plans')).status, 403, 'caixa não vê mensalidades');
  const plan = await api(s.token, 'POST', '/api/store/plans', { customer_id: cu.id, description: 'Plano academia', amount: 120, due_day: Math.min(28, dd), starts_on: day.slice(0, 8) + '01' });
  assert.equal(plan.status, 201);
  let ch = (await api(s.token, 'GET', '/api/store/plan-charges?status=all')).data;
  assert.ok(ch.rows.length >= 1);
  const c0 = ch.rows.find((r) => r.reference === day.slice(0, 7));
  assert.ok(c0, 'cobrança do mês criada'); assert.equal(Number(c0.amount), 120);
  assert.equal(await ops.generateCharges(day, s.companyId), 0, 'não duplica');
  // pagina publica
  const pub = await api(null, 'GET', `/api/public/charge/${c0.pay_token}`);
  assert.equal(pub.data.customer, 'Carla'); assert.equal(pub.data.amount, 120); assert.equal(pub.data.pix_auto, false);
  assert.equal(pub.data.email, undefined, 'não expõe dados do cliente');
  assert.equal((await api(null, 'GET', '/api/public/charge/token-inexistente-123456789')).status, 404);
  assert.equal((await api(null, 'POST', `/api/public/charge/${c0.pay_token}/pix`)).status, 400, 'sem Pix automático');
  const page = await fetch(h.base() + '/pagar/' + c0.pay_token); assert.equal(page.status, 200);

  // Pix automatico pela conta Mercado Pago da loja (simulada)
  process.env.MP_API_URL = 'https://mp.mens.simulado';
  const goodToken = 'TESTE-' + crypto.randomBytes(16).toString('hex');
  const realFetch = global.fetch; const pays = {}; let n = 500;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.startsWith('https://mp.mens.simulado')) return realFetch(url, opts);
    const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } });
    if (u.endsWith('/users/me')) return json({ id: 1 });
    if (u.endsWith('/v1/payments') && opts.method === 'POST') { const b = JSON.parse(opts.body); const id = String(++n); pays[id] = { id, status: 'pending', transaction_amount: b.transaction_amount, ref: b.external_reference }; return json({ ...pays[id], point_of_interaction: { transaction_data: { qr_code: '000201mens', qr_code_base64: 'iVBOR' } } }, 201); }
    const m = u.match(/\/v1\/payments\/(\d+)$/); if (m) return json(pays[m[1]]);
    return json({}, 404);
  };
  try {
    assert.equal((await api(s.token, 'PUT', '/api/store/settings/mercadopago', { access_token: goodToken })).status, 200);
    const px = (await api(null, 'POST', `/api/public/charge/${c0.pay_token}/pix`)).data;
    assert.equal(px.qr_code, '000201mens');
    const id = Object.keys(pays).at(-1);
    assert.equal(pays[id].ref, `mens:${s.companyId}:${c0.id}`); assert.equal(pays[id].transaction_amount, 120);
    assert.equal((await api(null, 'POST', `/api/public/charge/${c0.pay_token}/pix`)).data.qr_code, '000201mens', 'reaproveita o mesmo Pix');
    assert.equal(Object.keys(pays).length, 1);
    pays[id].status = 'approved';
    const r = await ops.runAll();
    assert.ok(r.paid >= 1);
    assert.equal((await api(null, 'GET', `/api/public/charge/${c0.pay_token}`)).data.status, 'paid');
    const note = (await db.query("SELECT title FROM notifications WHERE company_id=$1 AND kind='plan_charge' ORDER BY id DESC LIMIT 1", [s.companyId])).rows[0];
    assert.match(note.title, /Mensalidade paga · Carla Souza/);
  } finally { global.fetch = realFetch; delete process.env.MP_API_URL; }

  // atrasada: nao bloqueia nada, so avisa
  await db.query("INSERT INTO customer_plan_charges (company_id, plan_id, customer_id, reference, due_on, amount, pay_token) VALUES ($1,$2,$3,'2020-01','2020-01-10',120,$4)", [s.companyId, plan.data.id, cu.id, crypto.randomBytes(18).toString('base64url')]);
  ch = (await api(s.token, 'GET', '/api/store/plan-charges?status=late')).data;
  assert.equal(ch.rows.length, 1); assert.equal(ch.summary.late_n, 1);
  assert.equal((await api(s.token, 'POST', `/api/store/plan-charges/${ch.rows[0].id}/pay`, { method: 'cash' })).status, 200);
  assert.equal((await api(s.token, 'POST', `/api/store/plan-charges/${ch.rows[0].id}/pay`, { method: 'cash' })).status, 409);
  const other = await h.createStore(admin);
  assert.equal((await api(other.token, 'POST', `/api/store/plan-charges/${ch.rows[0].id}/cancel`)).status, 404, 'isolamento');
  assert.equal((await api(s.token, 'GET', '/api/store/customers')).status, 200);
});

test('resumo do dia: aviso com total, lucro e mais vendido, uma vez por dia', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Pão de queijo', price: 10, cost: 4, initial_stock: 100 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 3 }], payments: [{ method: 'pix', amount: 30 }] });
  await api(s.token, 'PUT', '/api/store/settings', { daily_summary: { enabled: true, hour: 12 } });
  const late = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) + 'T20:50:00-03:00'); // 20h50 de hoje em Sao Paulo
  await ops.runAll(late);
  const n = (await db.query("SELECT * FROM notifications WHERE company_id=$1 AND kind='daily_summary'", [s.companyId])).rows;
  assert.equal(n.length, 1);
  assert.match(n[0].title, /R\$ 30,00/); assert.match(n[0].body, /lucro R\$ 18,00/); assert.match(n[0].body, /Pão de queijo/);
  await ops.runAll(late);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE company_id=$1 AND kind='daily_summary'", [s.companyId])).rows[0].n, 1);
});
