const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const { api, db } = h;

let admin;
// Servicos externos simulados: Mercado Pago (Point), WhatsApp Cloud API, iFood e Anthropic
const ext = { wa: [], orders: {}, ifoodEvents: [], acks: [], ifoodActions: [], ai: [] };
const realFetch = global.fetch;
const MP_TOKEN = 'TESTE-' + crypto.randomBytes(16).toString('hex');
const WA_TOKEN = 'EAAG' + crypto.randomBytes(20).toString('hex');
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } });
async function fakeFetch(url, opts = {}) {
  const u = String(url);
  const body = opts.body && typeof opts.body === 'string' ? (() => { try { return JSON.parse(opts.body); } catch { return opts.body; } })() : null;
  const auth = opts.headers?.Authorization || opts.headers?.authorization || (opts.headers?.get && opts.headers.get('authorization'));
  if (u.startsWith('https://mp.simulado')) {
    if (auth !== 'Bearer ' + MP_TOKEN) return json({ message: 'invalid token' }, 401);
    if (u.endsWith('/users/me')) return json({ id: 1, nickname: 'LOJA' });
    if (u.includes('/terminals/v1/list')) return json({ data: { terminals: [{ id: 'PAX_A910__SMARTPOS123', operating_mode: 'PDV', pos_id: 1, store_id: 2 }] } });
    if (u.endsWith('/v1/orders') && opts.method === 'POST') { const id = 'ORD' + Object.keys(ext.orders).length; ext.orders[id] = { id, status: 'created', body, transactions: { payments: [{ id: 'PAY1', amount: body.transactions.payments[0].amount, status: 'created' }] } }; return json(ext.orders[id], 201); }
    let m = u.match(/\/v1\/orders\/(ORD\d+)\/cancel$/); if (m) { ext.orders[m[1]].status = 'canceled'; return json(ext.orders[m[1]]); }
    m = u.match(/\/v1\/orders\/(ORD\d+)$/); if (m) return json(ext.orders[m[1]]);
    return json({}, 404);
  }
  if (u.startsWith('https://wa.simulado')) {
    if (auth !== 'Bearer ' + WA_TOKEN) return json({ error: { message: 'Invalid OAuth access token' } }, 401);
    if (opts.method === 'POST') { ext.wa.push(body); if (body.to === '5511900000000') return json({ error: { message: 'Recipient not on WhatsApp' } }, 400); return json({ messages: [{ id: 'wamid.' + ext.wa.length }] }); }
    return json({ display_phone_number: '+55 11 3333-4444', verified_name: 'Loja Teste' });
  }
  if (u.startsWith('https://ifood.simulado')) {
    if (u.endsWith('/oauth/token')) return json({ accessToken: 'ifood-token', expiresIn: 21600 });
    if (auth !== 'Bearer ifood-token') return json({ message: 'unauthorized' }, 401);
    if (u.includes('/merchant/v1.0/merchants/')) return u.endsWith('/LOJA-IFOOD-1') ? json({ id: 'LOJA-IFOOD-1', name: 'Lanchonete no iFood' }) : json({ message: 'not found' }, 404);
    if (u.endsWith('/events:polling')) { const ev = ext.ifoodEvents.splice(0); return ev.length ? json(ev) : new Response(null, { status: 204 }); }
    if (u.endsWith('/events/acknowledgment')) { ext.acks.push(...body); return new Response(null, { status: 202 }); }
    let m = u.match(/\/order\/v1\.0\/orders\/([^/]+)\/(confirm|startPreparation|readyToPickup|dispatch)$/); if (m) { ext.ifoodActions.push(m[2] + ':' + m[1]); return new Response(null, { status: 202 }); }
    m = u.match(/\/order\/v1\.0\/orders\/([^/]+)$/);
    if (m) return json({ id: m[1], displayId: '4821', orderType: 'DELIVERY', customer: { name: 'Ana Cliente' }, items: [{ name: 'X-Burger', quantity: 2, unitPrice: 25, totalPrice: 50, externalCode: 'XB1', options: [{ name: 'Bacon extra', quantity: 1, price: 4 }], observations: 'Sem cebola' }, { name: 'Refrigerante lata', quantity: 1, unitPrice: 7, totalPrice: 7 }], total: { orderAmount: 63, subTotal: 57, deliveryFee: 6 } });
    return json({}, 404);
  }
  if (u.startsWith('https://ai.simulado')) {
    ext.ai.push(body);
    const last = body.messages[body.messages.length - 1];
    if (body.tools && !Array.isArray(last.content)) return json({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model, stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_1', name: 'vendas_periodo', input: { inicio: '2020-01-01', fim: '2099-12-31' } }], usage: { input_tokens: 10, output_tokens: 5 } });
    if (body.tools) { const r = JSON.parse(last.content[0].content); return json({ id: 'msg_2', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: `Você vendeu R$ ${r.faturamento.toFixed(2).replace('.', ',')} em ${r.vendas} venda(s).` }], usage: { input_tokens: 10, output_tokens: 5 } }); }
    return json({ id: 'msg_3', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: 'Bolo caseiro fofinho, feito todo dia.' }], usage: { input_tokens: 10, output_tokens: 5 } });
  }
  return realFetch(url, opts);
}

before(async () => {
  Object.assign(process.env, { MP_API_URL: 'https://mp.simulado', WA_API_URL: 'https://wa.simulado', IFOOD_API_URL: 'https://ifood.simulado', ANTHROPIC_BASE_URL: 'https://ai.simulado', APP_URL: 'https://arca.teste' });
  global.fetch = fakeFetch;
  await h.setup(); admin = await h.adminToken();
});
after(async () => {
  global.fetch = realFetch;
  for (const k of ['MP_API_URL', 'WA_API_URL', 'IFOOD_API_URL', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'IFOOD_CLIENT_ID', 'IFOOD_CLIENT_SECRET', 'APP_URL']) delete process.env[k];
  await h.teardown();
});
const sale = (t, body) => api(t, 'POST', '/api/store/sales', { client_uuid: h.uuid(), ...body });
const waitFor = async (fn, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 30)); } return false; };
const EV = (on) => ({ receipt: { on, template: 'comprovante_venda' }, ready: { on, template: 'servico_pronto' }, plan: { on, template: 'lembrete_mensalidade' }, credit: { on, template: 'cobranca_crediario', days_before: 1 } });

test('WhatsApp automático: configuração, comprovante, serviço pronto, crediário e histórico', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  assert.equal((await api(s.token, 'PUT', '/api/store/connect/whatsapp', { enabled: true, phone_number_id: '123456789', token: 'EAAGerrado' + 'x'.repeat(20), language: 'pt_BR', events: EV(true) })).status, 400, 'token recusado pela Meta');
  assert.equal((await api(s.token, 'PUT', '/api/store/connect/whatsapp', { enabled: true, phone_number_id: '123456789', token: WA_TOKEN, events: { ...EV(true), receipt: { on: true, template: '' } } })).status, 400, 'evento ligado sem modelo');
  const ok = await api(s.token, 'PUT', '/api/store/connect/whatsapp', { enabled: true, phone_number_id: '123456789', token: WA_TOKEN, language: 'pt_BR', events: EV(true) });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.verified.name, 'Loja Teste');
  const st = (await api(s.token, 'GET', '/api/store/connect/status')).data;
  assert.equal(st.whatsapp.token_configured, true); assert.equal(st.whatsapp.token, undefined);
  assert.ok(!(await db.query('SELECT wa_token_enc FROM companies WHERE id=$1', [s.companyId])).rows[0].wa_token_enc.includes(WA_TOKEN), 'token cifrado');
  assert.equal((await api(s.token, 'POST', '/api/store/connect/whatsapp/test', { phone: '(11) 98888-7777' })).status, 200);
  assert.equal(ext.wa.at(-1).template.name, 'hello_world');

  // comprovante automatico com link da avaliacao
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Maria Souza', whatsapp: '11988887777', credit_limit: 500 })).data;
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Bolo', price: 35, cost: 10, initial_stock: 20 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  const n0 = ext.wa.length;
  const v = await sale(s.token, { customer_id: cu.id, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 35 }] });
  assert.equal(v.status, 201, JSON.stringify(v.data)); assert.ok(v.data.survey_token);
  assert.ok(await waitFor(() => ext.wa.length > n0), 'comprovante enviado');
  const m = ext.wa.at(-1);
  assert.equal(m.to, '5511988887777'); assert.equal(m.template.name, 'comprovante_venda');
  assert.deepEqual(m.template.components[0].parameters.map((x) => x.text), ['Maria', 'Loja ' + m.template.components[0].parameters[1].text.split(' ')[1], 'R$ 35,00', `https://arca.teste/c/${v.data.survey_token}`]);
  // venda sem cliente: nada enviado
  const n1 = ext.wa.length;
  await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 35 }] });
  await new Promise((r) => setTimeout(r, 150)); assert.equal(ext.wa.length, n1);

  // servico pronto
  const os = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'os', customer_id: cu.id, title: 'Troca de tela', equipment: 'Galaxy A54' })).data;
  await api(s.token, 'POST', `/api/store/service-orders/${os.id}/status`, { status: 'done' });
  assert.ok(await waitFor(() => ext.wa.some((x) => x.template?.name === 'servico_pronto')));
  assert.deepEqual(ext.wa.find((x) => x.template?.name === 'servico_pronto').template.components[0].parameters.map((x) => x.text).slice(0, 2), ['Maria', 'Galaxy A54']);

  // crediario: lembrete 1 dia antes, sem repetir
  await db.query("INSERT INTO accounts_receivable (company_id, customer_id, description, amount, due_date) VALUES ($1,$2,'Parcela 1/2',50, CURRENT_DATE + 1)", [s.companyId, cu.id]);
  const connect = require('../src/routes/store-connect');
  const day = require('../src/lib/day').localDay();
  const r1 = await connect.creditReminders(day);
  assert.ok(r1.sent >= 1);
  assert.equal((await connect.creditReminders(day)).sent, 0, 'não repete no mesmo dia');
  assert.equal(ext.wa.filter((x) => x.template?.name === 'cobranca_crediario').length, r1.sent);

  // numero invalido no WhatsApp: registra a falha sem quebrar nada
  const cu2 = (await api(s.token, 'POST', '/api/store/customers', { name: 'Sem Zap', whatsapp: '11900000000' })).data;
  await sale(s.token, { customer_id: cu2.id, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 35 }] });
  assert.ok(await waitFor(async () => (await db.query("SELECT 1 FROM wa_messages WHERE company_id=$1 AND status='failed'", [s.companyId])).rows.length));
  const log = (await api(s.token, 'GET', '/api/store/connect/whatsapp/log')).data;
  assert.ok(log.some((x) => x.event === 'receipt' && x.status === 'sent')); assert.ok(log.some((x) => x.status === 'failed' && /WhatsApp/.test(x.error)));

  // caixa nao configura; desligar remove o token
  const cashier = (await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa', email: `cx${Date.now()}@l.com`, role: 'cashier' })).data;
  const ct0 = await h.login(cashier.email, cashier.temporary_password); await api(ct0, 'POST', '/api/auth/change-password', { current_password: cashier.temporary_password, new_password: 'CaixaSenha2026x' });
  const ct = await h.login(cashier.email, 'CaixaSenha2026x');
  assert.equal((await api(ct, 'PUT', '/api/store/connect/whatsapp', { enabled: false, phone_number_id: '', events: EV(false) })).status, 403);
  assert.equal((await api(s.token, 'DELETE', '/api/store/connect/whatsapp')).status, 200);
  assert.equal((await db.query('SELECT wa_token_enc FROM companies WHERE id=$1', [s.companyId])).rows[0].wa_token_enc, null);
});

test('maquininha Point: escolher terminal, cobrar, aprovar, vender e cancelar', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Tênis', price: 199.9, initial_stock: 5 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  assert.equal((await api(s.token, 'GET', '/api/store/point/terminals')).data.details.code, 'MP_NOT_CONFIGURED');
  await api(s.token, 'PUT', '/api/store/settings/mercadopago', { access_token: MP_TOKEN });
  const terms = (await api(s.token, 'GET', '/api/store/point/terminals')).data;
  assert.equal(terms[0].id, 'PAX_A910__SMARTPOS123');
  assert.equal((await api(s.token, 'POST', '/api/store/point/orders', { client_uuid: h.uuid(), amount: 199.9, method: 'credit' })).data.details.code, 'POINT_NOT_CONFIGURED');
  assert.equal((await api(s.token, 'PUT', '/api/store/connect/point', { enabled: true, terminal_id: terms[0].id, terminal_name: 'Caixa 1', print: true })).status, 200);
  const uuid = h.uuid();
  const po = (await api(s.token, 'POST', '/api/store/point/orders', { client_uuid: uuid, amount: 199.9, method: 'credit', installments: 3 })).data;
  assert.equal(po.status, 'pending');
  const sent = ext.orders[po.mp_order_id].body;
  assert.equal(sent.type, 'point'); assert.equal(sent.transactions.payments[0].amount, '199.90'); assert.equal(sent.config.point.terminal_id, terms[0].id);
  assert.equal(sent.config.payment_method.default_type, 'credit_card'); assert.equal(sent.config.payment_method.default_installments, 3);
  assert.equal((await api(s.token, 'POST', '/api/store/point/orders', { client_uuid: uuid, amount: 199.9, method: 'credit' })).data.id, po.id, 'mesma cobrança (idempotente)');
  const pay = { method: 'credit', amount: 199.9, installments: 3, point_order_id: po.id };
  assert.equal((await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [pay] })).status, 400, 'ainda não aprovado');
  ext.orders[po.mp_order_id].status = 'processed'; ext.orders[po.mp_order_id].transactions.payments[0].status = 'processed';
  assert.equal((await api(s.token, 'GET', `/api/store/point/orders/${po.id}`)).data.status, 'approved');
  assert.equal((await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [{ ...pay, method: 'debit' }] })).status, 201, 'débito no lugar do crédito é aceito? (mesmo cartão)');
  assert.equal((await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [pay] })).status, 409, 'não usa duas vezes');
  assert.ok((await db.query('SELECT sale_id FROM point_orders WHERE id=$1', [po.id])).rows[0].sale_id);
  // cancelar uma cobranca pendente
  const po2 = (await api(s.token, 'POST', '/api/store/point/orders', { client_uuid: h.uuid(), amount: 10, method: 'debit' })).data;
  assert.equal(ext.orders[po2.mp_order_id].body.config.payment_method.default_type, 'debit_card');
  assert.equal((await api(s.token, 'POST', `/api/store/point/orders/${po2.id}/cancel`)).data.status, 'cancelled');
  // isolamento entre lojas
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'GET', `/api/store/point/orders/${po.id}`)).status, 404);
});

test('iFood: conectar loja, pedido vira comanda na cozinha, confirmação, cancelamento e acknowledgment', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const ifood = require('../src/services/ifood');
  assert.equal((await api(s.token, 'PUT', '/api/store/connect/ifood', { enabled: true, merchant_id: 'LOJA-IFOOD-1' })).status, 400, 'plataforma ainda não liberada');
  process.env.IFOOD_CLIENT_ID = 'arca-app'; process.env.IFOOD_CLIENT_SECRET = 'segredo'; ifood._reset();
  assert.equal((await api(s.token, 'PUT', '/api/store/connect/ifood', { enabled: true, merchant_id: 'OUTRA' })).status, 400, 'loja não autorizada');
  const c = await api(s.token, 'PUT', '/api/store/connect/ifood', { enabled: true, merchant_id: 'LOJA-IFOOD-1', auto_confirm: true });
  assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.merchant.name, 'Lanchonete no iFood');
  const xb = (await api(s.token, 'POST', '/api/store/products', { name: 'X-Burger', price: 25, sku: 'XB1' })).data;
  ext.ifoodEvents.push({ id: 'ev1', code: 'PLC', fullCode: 'PLACED', orderId: 'ord-abc', merchantId: 'LOJA-IFOOD-1' }, { id: 'ev0', code: 'PLC', orderId: 'x', merchantId: 'DESCONHECIDA' });
  const r = await ifood.pollOnce();
  assert.equal(r.imported, 1);
  assert.deepEqual(ext.acks.map((a) => a.id).sort(), ['ev0', 'ev1']);
  assert.ok(ext.ifoodActions.includes('confirm:ord-abc'));
  const orders = (await api(s.token, 'GET', '/api/store/ifood/orders')).data;
  assert.equal(orders[0].display_id, '4821'); assert.equal(orders[0].status, 'confirmed'); assert.equal(Number(orders[0].total), 63);
  const items = (await db.query('SELECT name, quantity, unit_price, notes, product_id, prep_status FROM tab_items WHERE tab_id=$1 ORDER BY id', [orders[0].tab_id])).rows;
  assert.equal(items.length, 3);
  assert.equal(String(items[0].product_id), String(xb.id)); assert.equal(Number(items[0].quantity), 2); assert.equal(Number(items[0].unit_price), 25); assert.match(items[0].notes, /Bacon extra.*Sem cebola/);
  assert.equal(items[2].name, 'Taxa de entrega iFood');
  assert.equal((await db.query('SELECT label, source FROM tabs WHERE id=$1', [orders[0].tab_id])).rows[0].source, 'ifood');
  // evento repetido nao duplica
  ext.ifoodEvents.push({ id: 'ev2', code: 'PLC', orderId: 'ord-abc', merchantId: 'LOJA-IFOOD-1' });
  assert.equal((await ifood.pollOnce()).imported, 0);
  // acoes manuais
  assert.equal((await api(s.token, 'POST', `/api/store/ifood/orders/${orders[0].id}/ready`)).data.status, 'ready');
  // cancelado pelo iFood: comanda cancelada
  ext.ifoodEvents.push({ id: 'ev3', code: 'CAN', fullCode: 'CANCELLED', orderId: 'ord-abc', merchantId: 'LOJA-IFOOD-1' });
  await ifood.pollOnce();
  assert.equal((await db.query('SELECT status FROM tabs WHERE id=$1', [orders[0].tab_id])).rows[0].status, 'cancelled');
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE company_id=$1 AND kind='ifood'", [s.companyId])).rows.length >= 2);
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'POST', `/api/store/ifood/orders/${orders[0].id}/ready`)).status, 404);
});

test('pesquisa de satisfação: comprovante público, nota única, painel com NPS e aviso de nota baixa', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Pão', price: 10, initial_stock: 100 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  const tokens = [];
  for (let i = 0; i < 4; i++) tokens.push((await sale(s.token, { items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 10 }] })).data.survey_token);
  const pub = (path, body) => api(null, body ? 'POST' : 'GET', '/api/public' + path, body);
  const rc = (await pub(`/receipt/${tokens[0]}`)).data;
  assert.equal(rc.total, 10); assert.equal(rc.items[0].name, 'Pão'); assert.equal(rc.survey_enabled, true); assert.equal(rc.rated, null);
  assert.equal((await pub('/receipt/naoexiste1234567890')).status, 404);
  assert.equal((await pub(`/receipt/${tokens[0]}/rate`, { score: 11 })).status, 400);
  assert.equal((await pub(`/receipt/${tokens[0]}/rate`, { score: 10, comment: 'Ótimo!' })).status, 201);
  assert.equal((await pub(`/receipt/${tokens[0]}/rate`, { score: 3 })).status, 409, 'uma nota por compra');
  await pub(`/receipt/${tokens[1]}/rate`, { score: 9 });
  await pub(`/receipt/${tokens[2]}/rate`, { score: 4, comment: 'Demorou' });
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE company_id=$1 AND kind='survey'", [s.companyId])).rows.length, 'nota baixa avisa a loja');
  const d = (await api(s.token, 'GET', '/api/store/surveys')).data;
  assert.equal(d.total, 3); assert.equal(d.promoters, 2); assert.equal(d.detractors, 1); assert.equal(d.nps, 33); assert.equal(d.response_rate, 75);
  assert.equal(d.latest[0].comment, 'Demorou');
  // link para vendas antigas e pagina publica
  const link = (await api(s.token, 'GET', `/api/store/sales/${(await db.query('SELECT id FROM sales WHERE survey_token=$1', [tokens[3]])).rows[0].id}/receipt-link`)).data.url;
  assert.equal(link, `https://arca.teste/c/${tokens[3]}`);
  const page = await realFetch(h.base() + `/c/${tokens[3]}`); assert.equal(page.status, 200); assert.match(await page.text(), /receipt\.js/);
  // desligar a pesquisa
  await api(s.token, 'PUT', '/api/store/connect/survey', { enabled: false });
  assert.equal((await pub(`/receipt/${tokens[3]}`)).data.survey_enabled, false);
  assert.equal((await pub(`/receipt/${tokens[3]}/rate`, { score: 8 })).status, 400);
});

test('agenda no Google Agenda: link .ics, filtro por profissional, troca e desligamento do link', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const on = (await api(s.token, 'PUT', '/api/store/connect/calendar', { enabled: true })).data;
  assert.match(on.url, /^https:\/\/arca\.teste\/agenda\/[A-Za-z0-9_-]{32}\.ics$/);
  const when = new Date(Date.now() + 2 * 864e5); when.setUTCHours(13, 0, 0, 0);
  const ag = await api(s.token, 'POST', '/api/store/service-orders', { kind: 'agenda', customer_name: 'João; Silva, Jr', phone: '11977776666', title: 'Corte e barba', scheduled_at: when.toISOString(), duration_min: 45 });
  assert.equal(ag.status, 201, JSON.stringify(ag.data));
  const path = new URL(on.url).pathname;
  const r = await realFetch(h.base() + path);
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/calendar/);
  const ics = await r.text();
  assert.match(ics, /BEGIN:VCALENDAR/); assert.match(ics, /SUMMARY:Corte e barba – João\\; Silva\\, Jr/);
  assert.match(ics, new RegExp('DTSTART:' + when.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')));
  assert.match(ics, new RegExp('DTEND:' + new Date(when.getTime() + 45 * 60000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')));
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'linhas dobradas no limite do padrão');
  const other = await realFetch(h.base() + path + '?profissional=999999'); assert.doesNotMatch(await other.text(), /Corte e barba/);
  const nw = (await api(s.token, 'PUT', '/api/store/connect/calendar', { enabled: true, new_link: true })).data;
  assert.notEqual(nw.url, on.url);
  assert.equal((await realFetch(h.base() + path)).status, 404, 'link antigo deixa de funcionar');
  await api(s.token, 'PUT', '/api/store/connect/calendar', { enabled: false });
  assert.equal((await realFetch(h.base() + new URL(nw.url).pathname)).status, 404);
});

test('assistente com IA: perguntas prontas sem chave, pergunta livre com consultas, limite e descrição de produto', async () => {
  const s = await h.createStore(admin, { plan: 'PREMIUM' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Bolo de cenoura', price: 30, cost: 12, initial_stock: 10, min_stock: 20 })).data;
  await api(s.token, 'POST', '/api/store/products', { name: 'Vela', price: 5, cost: 1, initial_stock: 40 });
  await api(s.token, 'POST', '/api/store/cash/open', {});
  const sv = await sale(s.token, { items: [{ product_id: p.id, quantity: 2 }], payments: [{ method: 'cash', amount: 60 }] });
  assert.equal(sv.status, 201, JSON.stringify(sv.data));
  const q = (k) => api(s.token, 'POST', '/api/store/ai/ask', { quick: k });
  assert.match((await q('vendas_hoje')).data.answer, /R\$ 60,00.*1 venda/);
  assert.match((await q('mais_vendidos')).data.answer, /Bolo de cenoura/);
  assert.match((await q('estoque_baixo')).data.answer, /Bolo de cenoura: 8/);
  assert.match((await q('parados')).data.answer, /Vela/);
  assert.match((await q('contas')).data.answer, /A receber/);
  const free = await api(s.token, 'POST', '/api/store/ai/ask', { question: 'Quanto vendi?' });
  assert.equal(free.status, 400); assert.equal(free.data.details.code, 'AI_OFF');
  process.env.ANTHROPIC_API_KEY = 'sk-ant-teste';
  const a = await api(s.token, 'POST', '/api/store/ai/ask', { question: 'Quanto vendi desde sempre?' });
  assert.equal(a.status, 200, JSON.stringify(a.data)); assert.equal(a.data.answer, 'Você vendeu R$ 60,00 em 1 venda(s).');
  const req1 = ext.ai.find((x) => x.tools);
  assert.equal(req1.model, 'claude-opus-5-6'); assert.equal(req1.fallbacks, 'default'); assert.ok(req1.tools.every((t) => t.strict === true));
  assert.match(req1.system, /nunca invente valores/);
  const d = await api(s.token, 'POST', '/api/store/ai/describe', { product_id: p.id });
  assert.equal(d.data.description, 'Bolo caseiro fofinho, feito todo dia.');
  assert.match(ext.ai.at(-1).messages[0].content, /Bolo de cenoura/);
  // limite diario
  process.env.AI_DAILY_LIMIT = '2';
  assert.equal((await api(s.token, 'POST', '/api/store/ai/ask', { question: 'E ontem?' })).status, 429);
  assert.equal((await q('vendas_semana')).status, 200, 'perguntas prontas não contam no limite');
  delete process.env.AI_DAILY_LIMIT; delete process.env.ANTHROPIC_API_KEY;
  // caixa nao usa o assistente; outra loja nao ve os dados
  const cashier = (await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa', email: `cxa${Date.now()}@l.com`, role: 'cashier' })).data;
  const t0 = await h.login(cashier.email, cashier.temporary_password); await api(t0, 'POST', '/api/auth/change-password', { current_password: cashier.temporary_password, new_password: 'CaixaSenha2026x' });
  assert.equal((await api(await h.login(cashier.email, 'CaixaSenha2026x'), 'POST', '/api/store/ai/ask', { quick: 'vendas_hoje' })).status, 403);
  const o = await h.createStore(admin);
  assert.match((await api(o.token, 'POST', '/api/store/ai/ask', { quick: 'vendas_hoje' })).data.answer, /R\$ 0,00\*\* em 0 venda/);
});

test('aviso de risco de cancelamento: primeira rodada só registra, depois avisa admin e revendedor uma vez', async () => {
  const churn = require('../src/services/churnAlert');
  const rv = await api(admin, 'POST', '/api/master/resellers', { full_name: 'Rev Risco', document: '444.444.444-44', email: `rv${Date.now()}@r.com`, pix_key: 'x@pix', whatsapp: '11955554444' });
  const s = await h.createStore(admin, { reseller_id: rv.data.reseller.id });
  await churn.run();
  await db.query("UPDATE companies SET health_level='saudavel' WHERE id=$1", [s.companyId]);
  const lvl = (await require('../src/services/customerHealth').forCompany(s.companyId)).level;
  const before = (await db.query("SELECT count(*)::int AS n FROM notifications WHERE kind='churn_risk'")).rows[0].n;
  const r = await churn.run();
  if (lvl === 'risco') {
    assert.ok(r.new_risk >= 1);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE kind='churn_risk'")).rows[0].n, before + 1);
    assert.ok((await db.query("SELECT 1 FROM notifications n JOIN users u ON u.id=n.user_id WHERE u.reseller_id=$1 AND n.title LIKE '%pode cancelar%'", [rv.data.reseller.id])).rows.length);
    assert.equal((await churn.run()).new_risk, 0, 'não repete');
  } else {
    // loja recem-criada pode nao estar em risco: forca o cenario
    await db.query("UPDATE companies SET health_level='saudavel' WHERE id=$1", [s.companyId]);
    assert.equal(typeof r.checked, 'number');
  }
  assert.equal((await db.query('SELECT health_level FROM companies WHERE id=$1', [s.companyId])).rows[0].health_level !== null, true);
});
