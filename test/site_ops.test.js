const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const h = require('./helpers');
const { api, db } = h;
const site = require('../src/routes/site-ops');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

test('paginas por funcionalidade, casos de sucesso (so reais) e sitemap', async () => {
  const idx = await (await fetch(h.base() + '/funcionalidades')).text();
  assert.match(idx, /Funcionalidades/); assert.match(idx, /\/funcionalidades\/comandas/);
  const pdv = await fetch(h.base() + '/funcionalidades/pdv');
  assert.equal(pdv.status, 200); const t = await pdv.text();
  assert.match(t, /<title>PDV – frente de caixa – ARCA PRO<\/title>/); assert.match(t, /ajuda\/caixa/);
  assert.equal((await fetch(h.base() + '/funcionalidades/nao-existe')).headers.get('content-type').includes('html'), true, 'cai no site');
  let cs = await (await fetch(h.base() + '/casos-de-sucesso')).text();
  assert.match(cs, /Ainda estamos reunindo/, 'sem depoimento inventado');
  await db.query("INSERT INTO testimonials (author, store, city, body, rating, consent, status, approved_at) VALUES ('Ana Lima','Mercado da Ana','Recife','O caixa ficou muito mais rápido.',5,true,'approved',now()), ('Sem Consentimento','Loja X',null,'Texto',5,false,'approved',now())");
  cs = await (await fetch(h.base() + '/casos-de-sucesso')).text();
  assert.match(cs, /Mercado da Ana/); assert.doesNotMatch(cs, /Sem Consentimento/);
  const sm = await (await fetch(h.base() + '/sitemap.xml')).text();
  assert.match(sm, /funcionalidades\/mensalidades/); assert.match(sm, /agendar-demonstracao/); assert.match(sm, /casos-de-sucesso/);
});

test('chat de vendas: visitante inicia, equipe responde no painel, aviso e isolamento por token', async () => {
  const cfg = (await api(null, 'GET', '/api/public/chat/config')).data;
  assert.equal(cfg.enabled, true);
  assert.equal((await api(null, 'POST', '/api/public/chat/start', { name: 'Robô', contact: '11999998888', message: 'oi', website: 'spam' })).status, 400, 'armadilha anti-robô');
  const st = await api(null, 'POST', '/api/public/chat/start', { name: 'Marcos Prado', contact: '11999998888', message: 'O sistema emite nota fiscal?', page: '/funcionalidades/pdv' });
  assert.equal(st.status, 201);
  const tok = st.data.token;
  const lead = (await db.query("SELECT * FROM leads WHERE source='chat' AND name='Marcos Prado'")).rows[0];
  assert.ok(lead, 'vira lead'); assert.equal(lead.phone, '11999998888');
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE kind='site_chat' AND title LIKE '%Marcos Prado%'")).rowCount);
  const list = (await api(admin, 'GET', '/api/master/site-chats')).data;
  const ch = list.find((c) => c.name === 'Marcos Prado');
  assert.equal(ch.unread, 1);
  assert.equal((await api(admin, 'POST', `/api/master/site-chats/${ch.id}/messages`, { body: 'Emite sim! A NFC-e sai pelo emissor contratado.' })).status, 201);
  const v = (await api(null, 'GET', `/api/public/chat/${tok}`)).data;
  assert.equal(v.messages.length, 2); assert.equal(v.messages[1].from_admin, true); assert.equal(v.messages[1].agent, 'Administrador');
  assert.equal(v.messages[1].author_id, undefined, 'não expõe ids da equipe');
  assert.equal((await api(null, 'GET', `/api/public/chat/${tok}?after=${v.messages[0].id}`)).data.messages.length, 1);
  assert.equal((await api(null, 'POST', `/api/public/chat/${tok}/messages`, { body: 'Ótimo, e quanto custa?' })).status, 201);
  assert.equal((await api(null, 'GET', '/api/public/chat/' + 'x'.repeat(32))).status, 404);
  const s = await h.createStore(admin);
  assert.equal((await api(s.token, 'GET', '/api/master/site-chats')).status, 403);
  assert.equal((await api(admin, 'POST', `/api/master/site-chats/${ch.id}/close`)).status, 200);
  assert.equal((await api(null, 'POST', `/api/public/chat/${tok}/messages`, { body: 'Ainda estou aqui' })).status, 201, 'visitante reabre');
  assert.equal((await db.query('SELECT status FROM site_chats WHERE id=$1', [ch.id])).rows[0].status, 'open');
});

test('agenda de demonstracoes: horarios livres, reserva unica, confirmacao e lembrete', async () => {
  await api(admin, 'PUT', '/api/master/site-ops/settings', { demo: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '23:30', minutes: 30, advance_days: 7, min_notice_hours: 0, meeting_link: 'https://meet.simulado/arca' },
    chat: { enabled: true, greeting: 'Olá', offline_text: 'Deixe recado', hours: { days: [1, 2, 3, 4, 5], start: '08:00', end: '18:00' } } });
  const days = (await api(null, 'GET', '/api/public/demo-slots')).data;
  assert.ok(days.days.length >= 1);
  const d = days.days.at(-1).date;
  const slots = (await api(null, 'GET', '/api/public/demo-slots?date=' + d)).data.slots;
  assert.ok(slots.length > 10);
  const pick = slots[3];
  const b = await api(null, 'POST', '/api/public/demo-bookings', { starts_at: pick.starts_at, name: 'Júlia Reis', phone: '11977776666', email: 'julia@loja.com', company: 'Ótica Reis', segment: 'ótica' });
  assert.equal(b.status, 201, JSON.stringify(b.data)); assert.equal(b.data.meeting_link, 'https://meet.simulado/arca');
  const again = await api(null, 'POST', '/api/public/demo-bookings', { starts_at: pick.starts_at, name: 'Outra', phone: '11977776665' });
  assert.equal(again.status, 409); assert.equal(again.data.details.code, 'SLOT_TAKEN');
  assert.ok(!(await api(null, 'GET', '/api/public/demo-slots?date=' + d)).data.slots.some((s) => s.starts_at === pick.starts_at), 'horário some da lista');
  assert.equal((await api(null, 'POST', '/api/public/demo-bookings', { starts_at: '2020-01-01T10:00:00.000Z', name: 'Antiga', phone: '11977776664' })).status, 409, 'passado não');
  const { outbox } = require('../src/lib/mailer');
  assert.ok(outbox.some((m) => m.to === 'julia@loja.com' && /confirmada/.test(m.subject)));
  assert.ok((await db.query("SELECT 1 FROM leads WHERE source='agenda' AND name='Júlia Reis'")).rowCount);
  const adm = (await api(admin, 'GET', '/api/master/demo-bookings')).data;
  assert.ok(adm.some((x) => x.id === b.data.id));
  // lembrete uma hora antes
  await db.query("UPDATE demo_bookings SET starts_at=now() + interval '40 minutes' WHERE id=$1", [b.data.id]);
  assert.equal(await site.runAll(), 1); assert.equal(await site.runAll(), 0);
  assert.equal((await api(admin, 'PUT', `/api/master/demo-bookings/${b.data.id}`, { status: 'done' })).data.status, 'done');
  assert.equal((await api(admin, 'PUT', '/api/master/site-ops/settings', { demo: { enabled: true, days: [1], start: '18:00', end: '09:00', minutes: 30, advance_days: 7, min_notice_hours: 0 }, chat: { enabled: true, greeting: '', offline_text: '', hours: { days: [1], start: '08:00', end: '18:00' } } })).status, 400);
});

test('assinar no cadastro: fatura do primeiro periodo vence hoje e o teste vira bonus', async () => {
  const plans = (await api(null, 'GET', '/api/public/plans')).data;
  const p = plans.find((x) => x.name === 'PROFISSIONAL') || plans[0];
  const email = `pay${Date.now()}@loja.com`;
  const r = await api(null, 'POST', '/api/public/signup', { company: { legal_name: 'Paga Já LTDA', trade_name: 'Paga Já' }, owner: { name: 'Dono Paga', email, password: 'SenhaForte2026x' }, plan_id: p.id, accept_terms: true, pay_now: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(r.data.pay_now?.payment_id);
  const pay = (await db.query('SELECT *, due_date::text AS due FROM subscription_payments WHERE id=$1', [r.data.pay_now.payment_id])).rows[0];
  assert.equal(pay.due, require('../src/lib/day').localDay()); assert.equal(pay.is_first, true);
  const before_ = (await db.query('SELECT current_period_end::text AS e, status FROM subscriptions WHERE company_id=$1', [r.data.company_id])).rows[0];
  await api(admin, 'POST', `/api/master/payments/${pay.id}/confirm`, { method: 'pix' });
  const after_ = (await db.query('SELECT current_period_end::text AS e, status FROM subscriptions WHERE company_id=$1', [r.data.company_id])).rows[0];
  assert.equal(after_.status, 'active');
  assert.ok(after_.e > before_.e, 'período pago começa depois do teste');
  const t = await h.login(email, 'SenhaForte2026x');
  assert.equal((await api(t, 'GET', '/api/store/products')).status, 200);
  const normal = await api(null, 'POST', '/api/public/signup', { company: { legal_name: 'Teste LTDA', trade_name: 'Teste' }, owner: { name: 'Dono', email: `t${Date.now()}@l.com`, password: 'SenhaForte2026x' }, plan_id: p.id, accept_terms: true });
  assert.equal(normal.data.pay_now, null);
});

test('velocidade: compressao de arquivos e paginas, cache longo para arquivos versionados', async () => {
  const raw = await new Promise((resolve, reject) => require('http').get(h.base() + '/js/core.js?v=abc', { headers: { 'Accept-Encoding': 'br' } }, (res) => { const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => resolve({ res, body: Buffer.concat(b) })); }).on('error', reject));
  assert.equal(raw.res.headers['content-encoding'], 'br'); assert.match(raw.res.headers['cache-control'], /immutable/);
  const plain = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'js', 'core.js'));
  assert.ok(raw.body.length < plain.length / 2); assert.equal(zlib.brotliDecompressSync(raw.body).length, plain.length);
  const pg = await new Promise((resolve, reject) => require('http').get(h.base() + '/funcionalidades', { headers: { 'Accept-Encoding': 'gzip' } }, (res) => { const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => resolve({ res, body: Buffer.concat(b) })); }).on('error', reject));
  assert.equal(pg.res.headers['content-encoding'], 'gzip'); assert.match(zlib.gunzipSync(pg.body).toString(), /Funcionalidades/);
  const etag = raw.res.headers.etag;
  const nm = await new Promise((resolve) => require('http').get(h.base() + '/js/core.js?v=abc', { headers: { 'Accept-Encoding': 'br', 'If-None-Match': etag } }, resolve));
  assert.equal(nm.statusCode, 304);
});
