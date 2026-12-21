const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

test('oficina e assistencia: veiculo/aparelho, historico, checklist, senha protegida, garantia e retorno', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Carlos Motorista', whatsapp: '11988887777' })).data;
  const v = await api(s.token, 'POST', '/api/store/assets', { kind: 'vehicle', customer_id: cu.id, name: 'Gol 1.6 prata', data: { plate: 'abc-1d23', brand: 'VW', year: '2015', hack: 'x' } });
  assert.equal(v.status, 201); assert.equal(v.data.ident, 'ABC1D23'); assert.equal(v.data.data.hack, undefined);
  assert.equal((await api(s.token, 'POST', '/api/store/assets', { kind: 'device', name: 'iPhone', data: { imei: '123' } })).status, 400);
  const dev = (await api(s.token, 'POST', '/api/store/assets', { kind: 'device', customer_id: cu.id, name: 'Galaxy A54', data: { imei: '35-209900-176148-1' } })).data;
  assert.equal(dev.ident, '352099001761481');
  // busca pela placa
  assert.equal((await api(s.token, 'GET', '/api/store/assets?q=abc1d')).data[0].id, v.data.id);
  // OS com o veiculo: cliente vem do cadastro, km, retorno
  const o = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'os', asset_id: v.data.id, title: 'Troca de óleo', price: 120, km: 85000, return_on: '2026-01-01', warranty_days: 90 })).data;
  assert.equal(o.customer_name, 'Carlos Motorista'); assert.equal(o.km, 85000); assert.equal(o.asset_ident, 'ABC1D23');
  assert.ok((await api(s.token, 'GET', '/api/store/returns')).data.some((r) => r.id === o.id));
  assert.equal((await api(s.token, 'POST', `/api/store/service-orders/${o.id}/return`, { done: true })).status, 200);
  assert.ok(!(await api(s.token, 'GET', '/api/store/returns')).data.some((r) => r.id === o.id));
  const hist = (await api(s.token, 'GET', '/api/store/assets/' + v.data.id)).data;
  assert.equal(hist.history.length, 1);
  // aparelho: checklist e senha criptografada
  const o2 = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'os', asset_id: dev.id, title: 'Troca de tela', checklist: { tela: 'bad', camera: 'ok' }, device_pass: '1234' })).data;
  assert.equal(o2.has_device_pass, true); assert.equal(o2.device_pass_enc, undefined); assert.deepEqual(o2.checklist, { tela: 'bad', camera: 'ok' });
  const raw = (await db.query('SELECT device_pass_enc FROM service_orders WHERE id=$1', [o2.id])).rows[0].device_pass_enc;
  assert.ok(raw && !raw.includes('1234'));
  assert.equal((await api(s.token, 'GET', `/api/store/service-orders/${o2.id}/device-pass`)).data.device_pass, '1234');
  // editar sem mandar a senha mantem
  await api(s.token, 'PUT', `/api/store/service-orders/${o2.id}`, { title: 'Troca de tela e bateria', asset_id: dev.id, customer_id: cu.id });
  assert.equal((await api(s.token, 'GET', `/api/store/service-orders/${o2.id}/device-pass`)).data.device_pass, '1234');
  await api(s.token, 'POST', `/api/store/service-orders/${o2.id}/status`, { status: 'done' });
  assert.ok((await api(s.token, 'GET', `/api/store/service-orders/${o2.id}`)).data.warranty_until === undefined);
  // outra loja nao enxerga
  const s2 = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  assert.equal((await api(s2.token, 'GET', '/api/store/assets/' + v.data.id)).status, 404);
  assert.equal((await api(s2.token, 'GET', `/api/store/service-orders/${o2.id}/device-pass`)).status, 404);
  assert.equal((await api(s2.token, 'POST', '/api/store/service-orders', { kind: 'os', asset_id: v.data.id, customer_name: 'X', title: 'Teste' })).status, 400);
});

test('pet shop: ficha do pet e pacote de banhos com saldo', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Dona Pet' })).data;
  const pet = (await api(s.token, 'POST', '/api/store/assets', { kind: 'pet', customer_id: cu.id, name: 'Thor', data: { species: 'Cão', breed: 'Shih-tzu', size: 'Pequeno' } })).data;
  const k = (await api(s.token, 'POST', '/api/store/packages', { customer_id: cu.id, asset_id: pet.id, description: 'Pacote 4 banhos', total_uses: 2, price: 150 })).data;
  const o = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'agenda', asset_id: pet.id, title: 'Banho', price: 45, scheduled_at: '2026-12-30T10:00' })).data;
  const used = (await api(s.token, 'POST', `/api/store/packages/${k.id}/use`, { order_id: o.id })).data;
  assert.equal(used.used_uses, 1);
  assert.equal(Number((await api(s.token, 'GET', `/api/store/service-orders/${o.id}`)).data.price), 0);
  assert.equal((await api(s.token, 'POST', `/api/store/packages/${k.id}/use`, { order_id: o.id })).status, 409);
  await api(s.token, 'POST', `/api/store/packages/${k.id}/use`, {});
  assert.equal((await api(s.token, 'POST', `/api/store/packages/${k.id}/use`, {})).status, 409);
  assert.equal((await api(s.token, 'GET', '/api/store/packages')).data.length, 0);
  assert.equal((await api(s.token, 'GET', '/api/store/packages?all=1')).data.length, 1);
});

test('academia: check-in pelo balcao e pelo link do aluno, faltosos', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const a1 = (await api(s.token, 'POST', '/api/store/customers', { name: 'Aluno Presente' })).data;
  const a2 = (await api(s.token, 'POST', '/api/store/customers', { name: 'Aluno Sumido' })).data;
  for (const a of [a1, a2]) await api(s.token, 'POST', '/api/store/plans', { customer_id: a.id, description: 'Musculação', amount: 90, due_day: 10, starts_on: '2026-01-01' });
  assert.equal((await api(s.token, 'POST', '/api/store/checkins', { customer_id: a1.id })).data.duplicate, false);
  assert.equal((await api(s.token, 'POST', '/api/store/checkins', { customer_id: a1.id })).data.duplicate, true);
  const link = (await api(s.token, 'POST', `/api/store/customers/${a2.id}/checkin-link`, {})).data;
  assert.match(link.url, /\/checkin\//);
  const info = (await api(null, 'GET', '/api/public/checkin/' + link.token)).data;
  assert.equal(info.name, 'Aluno'); assert.equal(info.month_n, 0);
  let d = (await api(s.token, 'GET', '/api/store/checkins')).data;
  assert.equal(d.rows.length, 1); assert.ok(d.absent.some((m) => m.id === a2.id)); assert.ok(!d.absent.some((m) => m.id === a1.id));
  assert.equal((await api(null, 'POST', '/api/public/checkin/' + link.token, {})).status, 201);
  d = (await api(s.token, 'GET', '/api/store/checkins')).data;
  assert.equal(d.rows.length, 2); assert.ok(!d.absent.some((m) => m.id === a2.id));
  // renovar o link invalida o antigo
  const l2 = (await api(s.token, 'POST', `/api/store/customers/${a2.id}/checkin-link`, { renew: true })).data;
  assert.notEqual(l2.token, link.token);
  assert.equal((await api(null, 'GET', '/api/public/checkin/' + link.token)).status, 404);
  await api(s.token, 'PUT', '/api/store/business-type', { type: 'academia' });
  const p = (await api(s.token, 'GET', '/api/store/business-panel')).data;
  assert.equal(p.checkins_today, 2); assert.equal(p.absent_n, 0);
});

test('bar: tela da cozinha e recados rapidos', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const prod = (await api(s.token, 'POST', '/api/store/products', { name: 'X-Burguer', price: 25, cost: 10, stock: 50 })).data;
  const t = (await api(s.token, 'POST', '/api/store/tabs', { label: 'Balcão 1' })).data;
  await api(s.token, 'POST', `/api/store/tabs/${t.id}/items`, { product_id: prod.id, quantity: 2, notes: 'Sem cebola' });
  let k = (await api(s.token, 'GET', '/api/store/kitchen')).data.rows;
  assert.equal(k.length, 1); assert.equal(k[0].prep_status, 'new'); assert.equal(k[0].notes, 'Sem cebola');
  assert.equal((await api(s.token, 'POST', `/api/store/kitchen/${k[0].id}`, { status: 'ready' })).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/store/kitchen')).data.rows[0].prep_status, 'ready');
  await api(s.token, 'POST', `/api/store/kitchen/${k[0].id}`, { status: 'served' });
  assert.equal((await api(s.token, 'GET', '/api/store/kitchen')).data.rows.length, 0);
  const s2 = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  assert.equal((await api(s2.token, 'POST', `/api/store/kitchen/${k[0].id}`, { status: 'ready' })).status, 404);
  const cfg = (await api(s.token, 'PUT', '/api/store/settings', { tables: { quick_notes: ['Sem gelo'] }, scale: { enabled: true, code_digits: 5, mode: 'weight' } })).data.settings;
  assert.deepEqual(cfg.tables.quick_notes, ['Sem gelo']); assert.equal(cfg.scale.code_digits, 5);
  assert.equal((await api(s.token, 'PUT', '/api/store/settings', { scale: { code_digits: 3 } })).status, 400);
});

test('salao: comissao por profissional e agendamento online pelo link', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const me = (await api(s.token, 'GET', '/api/auth/me')).data.user;
  await api(s.token, 'PUT', '/api/store/settings', { services: { commission_pct: 40, commission_by_user: { [me.id]: 50 } } });
  const o = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'agenda', customer_name: 'Bia', title: 'Corte', price: 80, assigned_to: me.id, scheduled_at: '2026-12-21T10:00' })).data;
  await api(s.token, 'POST', `/api/store/service-orders/${o.id}/status`, { status: 'done' });
  const month = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
  const c = (await api(s.token, 'GET', '/api/store/services/commissions?month=' + month)).data;
  assert.equal(c.rows[0].pct, 50); assert.equal(c.rows[0].commission, 40);
  // agendamento online
  assert.equal((await api(null, 'GET', '/api/public/booking/salao-teste-x')).status, 404);
  assert.equal((await api(s.token, 'PUT', '/api/store/booking/slug', { slug: 'Salão!' })).status, 400);
  const slug = 'salao-' + Date.now().toString(36);
  assert.equal((await api(s.token, 'PUT', '/api/store/booking/slug', { slug })).status, 200);
  assert.equal((await api(null, 'GET', '/api/public/booking/' + slug)).status, 404); // ainda desligado
  await api(s.token, 'PUT', '/api/store/settings', { booking: { enabled: true, services: [{ name: 'Corte feminino', minutes: 60, price: 80 }], staff: [me.id], days: [0, 1, 2, 3, 4, 5, 6], start: '08:00', end: '20:00', step: 60, min_notice_hours: 0, advance_days: 30 } });
  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const pub = (await api(null, 'GET', `/api/public/booking/${slug}?date=${tomorrow}&service=0`)).data;
  assert.equal(pub.services[0].name, 'Corte feminino'); assert.ok(pub.slots.length >= 10);
  assert.equal(pub.staff[0].id, me.id);
  const sl = pub.slots[2];
  const b = await api(null, 'POST', '/api/public/booking/' + slug, { service: 0, date: tomorrow, time: sl.time, name: 'Cliente Online', phone: '(11) 97777-6666' });
  assert.equal(b.status, 201);
  // mesmo horario de novo: ocupado
  assert.equal((await api(null, 'POST', '/api/public/booking/' + slug, { service: 0, date: tomorrow, time: sl.time, name: 'Outra Pessoa', phone: '11977776665' })).status, 409);
  const after2 = (await api(null, 'GET', `/api/public/booking/${slug}?date=${tomorrow}&service=0`)).data;
  assert.ok(!after2.slots.some((x) => x.time === sl.time));
  const row = (await db.query("SELECT source, kind, status, assigned_to FROM service_orders WHERE company_id=$1 AND customer_name='Cliente Online'", [s.companyId])).rows[0];
  assert.equal(row.source, 'online'); assert.equal(row.kind, 'agenda'); assert.equal(Number(row.assigned_to), me.id);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE company_id=$1 AND title LIKE '📅 Novo agendamento online%'", [s.companyId])).rows[0].n, 1);
  // robo (campo escondido) e bloqueado
  assert.equal((await api(null, 'POST', '/api/public/booking/' + slug, { service: 0, date: tomorrow, time: pub.slots[4].time, name: 'Robo', phone: '11977776600', website: 'spam' })).status, 400);
});

async function raw(method, path, { cookie, body } = {}) {
  const r = await fetch(h.base() + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, cookie: (r.headers.get('set-cookie') || '').split(';')[0], text };
}

test('vendas por ramo: demonstracao do ramo, cadastro com ramo, paginas e relatorio do administrador', async () => {
  for (const [ramo, check] of [['oficina', async (ck) => assert.ok((await raw('GET', '/api/store/assets?kind=vehicle', { cookie: ck })).data.length >= 2)],
    ['bar_restaurante', async (ck) => assert.ok((await raw('GET', '/api/store/kitchen', { cookie: ck })).data.rows.length >= 2)],
    ['academia', async (ck) => assert.ok((await raw('GET', '/api/store/checkins', { cookie: ck })).data.members.length >= 5)],
    ['salao', async (ck) => { const me = (await raw('GET', '/api/auth/me', { cookie: ck })).data; const pub = await raw('GET', '/api/public/booking/demo-' + me.company.id); assert.equal(pub.status, 200); }]]) {
    const r = await raw('POST', '/api/public/demo', { body: { business_type: ramo } });
    assert.equal(r.status, 201);
    const me = (await raw('GET', '/api/auth/me', { cookie: r.cookie })).data;
    assert.equal(me.company.business_type, ramo); assert.match(me.company.trade_name, /Demonstração/);
    await check(r.cookie);
  }
  // demonstracao sem ramo continua igual
  const plain = await raw('POST', '/api/public/demo');
  assert.equal((await raw('GET', '/api/auth/me', { cookie: plain.cookie })).data.company.business_type, null);
  // cadastro pelo site ja com o ramo
  const plans = (await api(null, 'GET', '/api/public/plans')).data;
  const email = `ramo_${Date.now()}@loja.com`;
  const su = await api(null, 'POST', '/api/public/signup', { company: { legal_name: 'Oficina do Zé LTDA', trade_name: 'Oficina do Zé' }, owner: { name: 'Zé', email, password: 'SenhaForte2026xy' }, plan_id: plans[0].id, accept_terms: true, business_type: 'oficina' });
  assert.equal(su.status, 201, JSON.stringify(su.data));
  const co = (await db.query('SELECT business_type FROM companies WHERE id=$1', [su.data.company_id || su.data.company?.id])).rows[0];
  assert.equal(co.business_type, 'oficina');
  // paginas publicas
  for (const p of ['/para/academia', '/para/oficina-mecanica', '/para/bar-e-restaurante', '/para/salao-e-barbearia', '/para/assistencia-tecnica', '/para/prestacao-de-servicos']) {
    const r = await raw('GET', p); assert.equal(r.status, 200, p); assert.match(r.text, /data-ramo="[a-z_]+"/);
  }
  assert.match((await raw('GET', '/sitemap.xml')).text, /\/para\/academia/);
  assert.match((await raw('GET', '/agendar/qualquer-loja')).text, /booking\.js/);
  assert.match((await raw('GET', '/checkin/abcdefghijklmnopqrst')).text, /checkin\.js/);
  // relatorio por ramo (administrador)
  const rep = (await api(admin, 'GET', '/api/master/business-report')).data;
  assert.ok(rep.rows.some((r) => r.type === 'oficina' && r.companies >= 1));
  assert.ok(rep.rows.some((r) => r.type === 'academia' && r.demos_30d >= 1));
  const s = await h.createStore(admin, { plan: 'START' });
  assert.equal((await api(s.token, 'GET', '/api/master/business-report')).status, 403);
});

test('comanda: item avulso digitado na hora vai para a cozinha e para o fechamento; ramo pode ser limpo', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const t = (await api(s.token, 'POST', '/api/store/tabs', { label: 'Mesa 9' })).data;
  assert.equal((await api(s.token, 'POST', `/api/store/tabs/${t.id}/items`, { name: 'Prato do dia' })).status, 400);
  assert.equal((await api(s.token, 'POST', `/api/store/tabs/${t.id}/items`, { unit_price: 10 })).status, 400);
  const r = await api(s.token, 'POST', `/api/store/tabs/${t.id}/items`, { name: 'Prato do dia', unit_price: 32.5, quantity: 2, notes: 'Sem feijão' });
  assert.equal(r.status, 201);
  const it = r.data.items.find((i) => i.name === 'Prato do dia');
  assert.equal(it.product_id, null); assert.equal(Number(it.unit_price), 32.5);
  assert.ok((await api(s.token, 'GET', '/api/store/kitchen')).data.rows.some((x) => x.name === 'Prato do dia'));
  const pdv = (await api(s.token, 'POST', `/api/store/tabs/${t.id}/to-pdv`, { service: false })).data;
  assert.deepEqual(pdv.items.map((i) => [i.product_id, i.name, i.quantity, i.unit_price]), [[null, 'Prato do dia', 2, 32.5]]);
  // ramo: escolher e depois voltar ao padrao
  await api(s.token, 'PUT', '/api/store/business-type', { type: 'bar_restaurante' });
  assert.equal((await api(s.token, 'GET', '/api/auth/me')).data.company.business_type, 'bar_restaurante');
  assert.equal((await api(s.token, 'PUT', '/api/store/business-type', { type: null })).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/auth/me')).data.company.business_type, null);
});
