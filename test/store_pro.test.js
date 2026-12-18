const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const { localDay } = require('../src/lib/day');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });
const sale = (t, body) => api(t, 'POST', '/api/store/sales', { client_uuid: h.uuid(), ...body });

test('sino de avisos: estoque baixo, contas vencidas, fatura e leitura', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  await api(s.token, 'POST', '/api/store/products', { name: 'Arroz', price: 25, min_stock: 10, initial_stock: 2 });
  await api(s.token, 'POST', '/api/store/finance/bills', { type: 'payable', description: 'Luz', amount: 200, due_date: '2025-01-10' });
  await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'message','Manutenção','Domingo')", [s.companyId]);
  const b = await api(s.token, 'GET', '/api/store/bell');
  assert.equal(b.status, 200, JSON.stringify(b.data));
  const keys = b.data.live.map((x) => x.key);
  assert.ok(keys.includes('low') && keys.includes('ap'), keys.join(','));
  assert.equal(b.data.unread, 1);
  assert.equal((await api(s.token, 'POST', '/api/store/bell/read')).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/store/bell')).data.unread, 0);
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'GET', '/api/store/bell')).data.items.length, 0, 'isolamento entre lojas');
});

test('catalogo online: configurar, pagina publica, pedido com preco do servidor e orcamento', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p1 = (await api(s.token, 'POST', '/api/store/products', { name: 'Café 500g', price: 20, initial_stock: 10, promo_price: 18, promo_start: localDay(), promo_end: localDay() })).data;
  const p2 = (await api(s.token, 'POST', '/api/store/products', { name: 'Açúcar', price: 5, initial_stock: 0 })).data;
  const p3 = (await api(s.token, 'POST', '/api/store/products', { name: 'Escondido', price: 9, initial_stock: 5 })).data;
  assert.equal((await api(null, 'GET', '/api/public/catalog/minha-loja')).status, 404);
  assert.equal((await api(s.token, 'PUT', '/api/store/catalog', { slug: 'Minha Loja!', settings: { enabled: true, whatsapp: '' } })).status, 400, 'exige WhatsApp');
  const c = await api(s.token, 'PUT', '/api/store/catalog', { slug: 'Minha Loja!', settings: { enabled: true, whatsapp: '(11) 98888-7777', delivery: true, delivery_fee: 7, min_order: 20 } });
  assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.slug, 'minha-loja');
  await api(s.token, 'PUT', `/api/store/catalog/products/${p3.id}`, { hidden: true });
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'PUT', '/api/store/catalog', { slug: 'minha-loja', settings: { enabled: true, whatsapp: '11977776666' } })).status, 409, 'endereço único');
  assert.equal((await api(o.token, 'PUT', `/api/store/catalog/products/${p1.id}`, { hidden: true })).status, 404, 'isolamento');

  const pub = await api(null, 'GET', '/api/public/catalog/minha-loja');
  assert.equal(pub.status, 200);
  const names = pub.data.products.map((p) => p.name);
  assert.ok(names.includes('Café 500g')); assert.ok(!names.includes('Açúcar'), 'sem estoque escondido'); assert.ok(!names.includes('Escondido'));
  const cafe = pub.data.products.find((p) => p.name === 'Café 500g');
  assert.equal(cafe.price, 18); assert.equal(cafe.promo, true);
  const page = await fetch(h.base() + '/catalogo/minha-loja'); assert.equal(page.status, 200); assert.match(await page.text(), /catalog\.js/);

  assert.equal((await api(null, 'POST', '/api/public/catalog/minha-loja/orders', { name: 'Ana', phone: '11999990000', items: [{ id: p1.id, qty: 1 }] })).status, 400, 'pedido mínimo');
  assert.equal((await api(null, 'POST', '/api/public/catalog/minha-loja/orders', { name: 'Ana', phone: '11999990000', items: [{ id: p3.id, qty: 1 }] })).status, 400, 'produto escondido');
  assert.equal((await api(null, 'POST', '/api/public/catalog/minha-loja/orders', { name: 'Ana', phone: '11999990000', delivery: 'entrega', items: [{ id: p1.id, qty: 2 }] })).status, 400, 'entrega sem endereço');
  const ord = await api(null, 'POST', '/api/public/catalog/minha-loja/orders', { name: 'Ana', phone: '(11) 99999-0000', delivery: 'entrega', address: 'Rua das Flores, 10', payment: 'pix', items: [{ id: p1.id, qty: 2, price: 0.01 }] });
  assert.equal(ord.status, 201, JSON.stringify(ord.data));
  assert.equal(ord.data.total, 43, '2 x 18 + entrega 7, preço vem do servidor');
  assert.match(ord.data.wa_url, /^https:\/\/wa\.me\/5511988887777\?text=/);
  const st = (await api(s.token, 'GET', '/api/store/catalog')).data;
  assert.equal(st.orders.length, 1); assert.equal(st.orders[0].status, 'new');
  assert.ok((await api(s.token, 'GET', '/api/store/bell')).data.live.some((x) => x.key === 'catalog'));
  const q = await api(s.token, 'POST', '/api/store/quotes', { customer_name: 'Ana', items: st.orders[0].items.map((i) => ({ product_id: i.id, quantity: i.qty, unit_price: i.price })) });
  assert.equal(q.status, 201, JSON.stringify(q.data));
  assert.equal((await api(s.token, 'POST', `/api/store/catalog/orders/${st.orders[0].id}/status`, { status: 'confirmed', quote_id: q.data.id })).status, 200);
  assert.equal((await api(o.token, 'POST', `/api/store/catalog/orders/${st.orders[0].id}/status`, { status: 'cancelled' })).status, 404);
  // desligado some do ar
  await api(s.token, 'PUT', '/api/store/catalog', { slug: 'minha-loja', settings: { enabled: false, whatsapp: '11988887777' } });
  assert.equal((await api(null, 'GET', '/api/public/catalog/minha-loja')).status, 404);
});

test('resumo mensal, fidelidade por pontos e primeiros passos', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Camisa', price: 100, cost: 40, initial_stock: 20 })).data;
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Bruno Lima', whatsapp: '11977770000' })).data;
  await api(s.token, 'POST', '/api/store/cash/open', { opening_amount: 0 });
  const r = await sale(s.token, { customer_id: cu.id, items: [{ product_id: p.id, quantity: 2 }], payments: [{ method: 'pix', amount: 200 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const month = localDay().slice(0, 7);
  const mres = await api(s.token, 'GET', '/api/store/monthly-report?month=' + month); assert.equal(mres.status, 200, JSON.stringify(mres.data)); const m = mres.data;
  assert.equal(m.sales.total, 200); assert.equal(m.profit.gross, 120); assert.equal(m.top[0].name, 'Camisa');
  assert.equal(m.payments[0].method, 'pix');
  const sent = await api(s.token, 'POST', '/api/store/monthly-report/send', { month });
  assert.equal(sent.status, 200); assert.equal(sent.data.sent, true);
  const mr = require('../src/services/monthlyReport');
  assert.match(mr.compose(m), /CAMPEÕES DE VENDA/);

  assert.equal((await api(s.token, 'POST', `/api/store/customers/${cu.id}/redeem-points`)).status, 400, 'programa desligado');
  await api(s.token, 'PUT', '/api/store/settings', { loyalty: { enabled: true, redeem_points: 50, redeem_value: 5 } });
  const red = await api(s.token, 'POST', `/api/store/customers/${cu.id}/redeem-points`);
  assert.equal(red.status, 200, JSON.stringify(red.data));
  assert.equal(red.data.points_used, 200); assert.equal(red.data.value, 20); assert.equal(red.data.points_left, 0);
  assert.equal((await api(s.token, 'GET', `/api/store/customers/${cu.id}`)).data.balance, 20);

  const ob = (await api(s.token, 'GET', '/api/store/onboarding')).data;
  const pay = ob.steps.find((x) => x.key === 'payments');
  assert.ok(pay && !pay.done && pay.lesson);
  await api(s.token, 'PUT', '/api/store/settings', { fees: { debit: 1.5 } });
  assert.equal((await api(s.token, 'GET', '/api/store/onboarding')).data.steps.find((x) => x.key === 'payments').done, true);
});

test('NFC-e pelo emissor (simulado): conecta, emite, bloqueia duplicada e cancela', async () => {
  process.env.FOCUS_API_URL = 'https://focus.simulado';
  const realFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    if (!String(url).startsWith('https://focus.simulado')) return realFetch(url, opts);
    const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } });
    calls.push({ url: String(url), method: opts.method, body: opts.body ? JSON.parse(opts.body) : null, auth: opts.headers?.Authorization });
    if (opts.headers?.Authorization !== 'Basic ' + Buffer.from('token-bom:').toString('base64')) return json({ codigo: 'nao_autorizado' }, 401);
    if (opts.method === 'GET') return json({ codigo: 'nao_encontrado' }, 404);
    if (opts.method === 'POST') return json({ status: 'autorizado', chave_nfe: 'NFe35260000000000000000650010000000011000000019', numero: '1', serie: '1', caminho_danfe: '/notas/danfe.html', caminho_xml_nota_fiscal: '/notas/x.xml', mensagem_sefaz: 'Autorizado o uso da NF-e' }, 201);
    if (opts.method === 'DELETE') return json({ status: 'cancelado', mensagem_sefaz: 'Cancelamento homologado' });
    return json({}, 404);
  };
  try {
    const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
    await db.query("UPDATE companies SET cnpj='11.222.333/0001-81', tax_regime='simples' WHERE id=$1", [s.companyId]);
    const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Caneta', price: 3, initial_stock: 50, ncm: '96081000' })).data;
    const pn = (await api(s.token, 'POST', '/api/store/products', { name: 'Sem NCM', price: 2, initial_stock: 50 })).data;
    await api(s.token, 'POST', '/api/store/cash/open', {});
    const v = (await sale(s.token, { items: [{ product_id: p.id, quantity: 10 }], discount: 2, payments: [{ method: 'cash', amount: 30 }] })).data;
    assert.ok(v.id, JSON.stringify(v));
    const notCfg = await api(s.token, 'POST', `/api/store/sales/${v.id}/nfce`);
    assert.equal(notCfg.status, 400); assert.equal(notCfg.data.details.code, 'FISCAL_NOT_CONFIGURED');
    assert.equal((await api(s.token, 'PUT', '/api/store/fiscal/provider', { provider: 'focusnfe', environment: 'homologacao', token: 'token-ruim' })).status, 400, 'token recusado');
    assert.equal((await api(s.token, 'PUT', '/api/store/fiscal/provider', { provider: 'focusnfe', environment: 'homologacao', token: 'token-bom' })).status, 200);
    const em = await api(s.token, 'POST', `/api/store/sales/${v.id}/nfce`);
    assert.equal(em.status, 200, JSON.stringify(em.data));
    assert.equal(em.data.status, 'authorized'); assert.equal(em.data.number, '1'); assert.equal(em.data.danfe_url, 'https://focus.simulado/notas/danfe.html');
    const post = calls.find((c) => c.method === 'POST');
    assert.equal(post.body.cnpj_emitente, '11222333000181');
    assert.equal(post.body.items[0].codigo_ncm, '96081000'); assert.equal(post.body.items[0].icms_situacao_tributaria, '102');
    assert.equal(post.body.items[0].valor_desconto, '2.00', 'desconto da venda vai para o item');
    assert.equal(post.body.formas_pagamento[0].forma_pagamento, '01');
    assert.equal((await api(s.token, 'POST', `/api/store/sales/${v.id}/nfce`)).status, 409, 'não emite duas vezes');
    const v2 = (await sale(s.token, { items: [{ product_id: pn.id, quantity: 1 }], payments: [{ method: 'cash', amount: 2 }] })).data;
    const bad = await api(s.token, 'POST', `/api/store/sales/${v2.id}/nfce`);
    assert.equal(bad.status, 400); assert.match(bad.data.error, /NCM/);
    const o = await h.createStore(admin);
    assert.equal((await api(o.token, 'POST', `/api/store/sales/${v.id}/nfce`)).status, 400, 'outra loja sem emissor');
    assert.equal((await api(s.token, 'POST', `/api/store/fiscal/documents/${em.data.id}/cancel`, { reason: 'curto' })).status, 400);
    const cn = await api(s.token, 'POST', `/api/store/fiscal/documents/${em.data.id}/cancel`, { reason: 'Venda digitada errada pelo caixa' });
    assert.equal(cn.status, 200, JSON.stringify(cn.data)); assert.equal(cn.data.status, 'cancelled');
    const f = (await api(s.token, 'GET', '/api/store/fiscal')).data;
    assert.ok(f.checks.find((x) => /Emissor/.test(x.label)).ok, 'checklist reconhece emissor conectado');
    const tok = (await db.query('SELECT fiscal_token_enc FROM companies WHERE id=$1', [s.companyId])).rows[0].fiscal_token_enc;
    assert.ok(tok && !tok.includes('token-bom'), 'token guardado cifrado');
  } finally { global.fetch = realFetch; delete process.env.FOCUS_API_URL; }
});
