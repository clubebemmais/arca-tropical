const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

const pub = (method, path, body) => api(null, method, '/api/public/help' + path, body);
const lastBot = async (token) => { const m = (await pub('GET', `/chat/${token}`)).data.messages.filter((x) => x.sender === 'bot'); return m[m.length - 1]; };

test('atendimento: robo responde status do conserto, horario, garantia e duvidas; transfere para atendente e a loja responde', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  // desligado: link nao abre
  const cfg0 = (await api(s.token, 'GET', '/api/store/helpdesk')).data;
  assert.equal(cfg0.settings.enabled, false); assert.ok(cfg0.suggested_slug.length >= 3);
  const save = (extra = {}) => api(s.token, 'PUT', '/api/store/helpdesk', { slug: 'Minha Assistência', settings: { ...cfg0.settings, enabled: true, hours: 'Seg a sex 9h às 18h', address: 'Rua A, 10, Centro', faq: [{ q: 'Vocês trocam tela de iPhone?', a: 'Sim, trocamos telas de iPhone e Android.' }, { q: 'Aceitam cartão?', a: 'Aceitamos Pix e cartão em até 10x.' }], ...extra } });
  const sv = await save();
  assert.equal(sv.status, 200); assert.equal(sv.data.slug, 'minha-assistencia');
  assert.equal((await pub('GET', '/minha-assistencia')).status, 200);
  // outra loja nao pode usar o mesmo endereco
  const s2 = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const c2 = (await api(s2.token, 'GET', '/api/store/helpdesk')).data;
  assert.equal((await api(s2.token, 'PUT', '/api/store/helpdesk', { slug: 'minha-assistencia', settings: { ...c2.settings, enabled: true } })).status, 409);

  // conserto em andamento para o cliente
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Bruno Cliente', whatsapp: '(11) 97777-1234' })).data;
  const o = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'os', customer_id: cu.id, title: 'Troca de bateria' })).data;
  await db.query("UPDATE service_orders SET status='done' WHERE id=$1", [o.id]);

  // cliente comeca: nome e WhatsApp obrigatorios, robo da as boas-vindas com opcoes
  assert.equal((await pub('POST', '/minha-assistencia/start', { name: 'Bruno', phone: '123' })).status, 400);
  const st = await pub('POST', '/minha-assistencia/start', { name: 'Bruno Silva', phone: '11 97777-1234' });
  assert.equal(st.status, 201);
  const tk = st.data.token;
  const hello = await lastBot(tk);
  assert.match(hello.body, /Olá, Bruno!/); assert.ok(hello.options.some(([k]) => k === 'os'));

  // status do conserto pelo WhatsApp
  await pub('POST', `/chat/${tk}/messages`, { action: 'os' });
  let b = await lastBot(tk);
  assert.match(b.body, new RegExp(`nº ${o.number}`)); assert.match(b.body, /Pronto|pronto/);
  // horario e endereco
  await pub('POST', `/chat/${tk}/messages`, { action: 'hours' });
  b = await lastBot(tk); assert.match(b.body, /Seg a sex/); assert.match(b.body, /Rua A/);
  // duvida escrita parecida com a cadastrada
  await pub('POST', `/chat/${tk}/messages`, { body: 'aceita cartao de credito?' });
  b = await lastBot(tk); assert.match(b.body, /Pix e cartão/);
  // resolveu
  await pub('POST', `/chat/${tk}/messages`, { action: 'yes' });
  const chatId = (await db.query('SELECT id, resolved_by_bot, status FROM helpdesk_chats WHERE token=$1', [tk])).rows[0];
  assert.equal(chatId.resolved_by_bot, true); assert.equal(chatId.status, 'bot');

  // nao entende duas vezes: transfere e avisa a loja
  await pub('POST', `/chat/${tk}/messages`, { body: 'xpto blablabla' });
  await pub('POST', `/chat/${tk}/messages`, { body: 'zzz qqq www' });
  let ch = (await pub('GET', `/chat/${tk}`)).data;
  assert.equal(ch.status, 'waiting');
  const notif = (await db.query("SELECT count(*)::int AS n FROM notifications WHERE company_id=$1 AND kind='helpdesk'", [s.companyId])).rows[0];
  assert.ok(notif.n >= 1);
  assert.equal((await api(s.token, 'GET', '/api/store/helpdesk/pending')).data.waiting, 1);

  // loja ve a conversa, o conserto do cliente e responde
  const list = (await api(s.token, 'GET', '/api/store/helpdesk/chats')).data;
  assert.equal(list[0].status, 'waiting'); assert.ok(list[0].unread >= 0);
  const det = (await api(s.token, 'GET', `/api/store/helpdesk/chats/${chatId.id}`)).data;
  assert.equal(det.orders[0].number, o.number); assert.equal(det.customer.id, cu.id); assert.equal(det.token, undefined);
  assert.equal((await api(s.token, 'POST', `/api/store/helpdesk/chats/${chatId.id}/messages`, { body: 'Oi Bruno, já pode buscar!' })).status, 201);
  ch = (await pub('GET', `/chat/${tk}`)).data;
  assert.equal(ch.status, 'open');
  const staffMsg = ch.messages.find((m) => m.sender === 'staff');
  assert.equal(staffMsg.body, 'Oi Bruno, já pode buscar!'); assert.ok(staffMsg.agent);
  // com atendente, o robo fica quieto
  const nBefore = ch.messages.length;
  await pub('POST', `/chat/${tk}/messages`, { body: 'obrigado, passo aí às 17h' });
  ch = (await pub('GET', `/chat/${tk}`)).data;
  assert.equal(ch.messages.length, nBefore + 1);

  // encerrar; se o cliente voltar a escrever, o robo volta
  assert.equal((await api(s.token, 'POST', `/api/store/helpdesk/chats/${chatId.id}/close`, {})).status, 200);
  assert.equal((await pub('GET', `/chat/${tk}`)).data.status, 'closed');
  await pub('POST', `/chat/${tk}/messages`, { action: 'warranty' });
  ch = (await pub('GET', `/chat/${tk}`)).data;
  assert.equal(ch.status, 'bot');

  // outra loja nao enxerga a conversa
  assert.equal((await api(s2.token, 'GET', `/api/store/helpdesk/chats/${chatId.id}`)).status, 404);
  // pedido de orcamento vai direto para atendente
  const t2 = (await pub('POST', '/minha-assistencia/start', { name: 'Carla', phone: '11988887777' })).data.token;
  await pub('POST', `/chat/${t2}/messages`, { body: 'quanto custa trocar a tela do meu celular?' });
  assert.equal((await pub('GET', `/chat/${t2}`)).data.status, 'waiting');
  // token invalido
  assert.equal((await pub('GET', '/chat/abc')).status, 404);
  // desligar fecha o link
  await save({ enabled: false });
  assert.equal((await pub('GET', '/minha-assistencia')).status, 404);
});
