const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const sec = require('../src/lib/security');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

async function teamMember(profile) {
  const email = `chat_${profile}_${Date.now()}${Math.random().toString(36).slice(2, 5)}@arca.com`;
  const r = await api(admin, 'POST', '/api/master/users', { name: 'Equipe ' + profile, email, role: 'admin', admin_profile: profile });
  let t = await h.login(email, r.data.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: r.data.temporary_password, new_password: 'EquipeArca2026x' });
  t = await h.login(email, 'EquipeArca2026x');
  const s = await api(t, 'POST', '/api/auth/2fa/setup');
  await api(t, 'POST', '/api/auth/2fa/enable', { code: sec.totpGenerate(s.data.secret) });
  t = await h.login(email, 'EquipeArca2026x');
  const secret = sec.decrypt((await db.query('SELECT totp_secret FROM users WHERE email=$1', [email])).rows[0].totp_secret);
  await api(t, 'POST', '/api/auth/mfa', { code: sec.totpGenerate(secret) });
  return { token: t, id: r.data.id };
}
async function staff(s, role) {
  const em = `chat${Date.now()}${Math.random().toString(36).slice(2, 6)}@l.com`;
  const op = (await api(s.token, 'POST', '/api/store/staff', { name: 'Func ' + role, email: em, role })).data;
  let t = await h.login(em, op.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'FuncSenha2026x' });
  return { token: await h.login(em, 'FuncSenha2026x'), id: op.id };
}

test('chat da equipe ARCA: canal Geral, nao lidas, conversa direta privada e perfis', async () => {
  const sup = await teamMember('support'); const fin = await teamMember('finance');
  const o = await api(admin, 'GET', '/api/master/chat');
  assert.equal(o.status, 200, JSON.stringify(o.data));
  const geral = o.data.channels.find((c) => c.is_default);
  assert.equal(geral.name, 'Geral'); assert.ok(o.data.can_manage);
  const m = await api(admin, 'POST', `/api/master/chat/channels/${geral.id}/messages`, { body: 'Bom dia, @todos! Reunião às 10h.' });
  assert.equal(m.status, 201);
  assert.equal((await api(sup.token, 'GET', '/api/master/chat/unread')).data.unread, 1);
  const msgs = (await api(sup.token, 'GET', `/api/master/chat/channels/${geral.id}/messages`)).data.messages;
  assert.equal(msgs.at(-1).body, 'Bom dia, @todos! Reunião às 10h.');
  assert.equal((await api(sup.token, 'GET', '/api/master/chat/unread')).data.unread, 0, 'abrir marca como lida');
  assert.equal((await api(sup.token, 'POST', '/api/master/chat/channels', { name: 'Suporte' })).status, 403, 'só acesso total cria canal');
  assert.equal((await api(admin, 'POST', '/api/master/chat/channels', { name: 'Suporte', topic: 'Chamados do dia' })).status, 201);

  const dm = (await api(sup.token, 'POST', '/api/master/chat/direct', { user_id: fin.id })).data;
  assert.equal((await api(fin.token, 'POST', '/api/master/chat/direct', { user_id: sup.id })).data.id, dm.id, 'mesma conversa para os dois');
  await api(sup.token, 'POST', `/api/master/chat/channels/${dm.id}/messages`, { body: 'Pode conferir a fatura 123?' });
  assert.equal((await api(admin, 'GET', `/api/master/chat/channels/${dm.id}/messages`)).status, 404, 'conversa direta é privada');
  assert.ok(!(await api(admin, 'GET', '/api/master/chat')).data.channels.some((c) => c.id === dm.id));
  assert.equal((await api(fin.token, 'GET', '/api/master/chat/unread')).data.unread >= 1, true);
  const s = await h.createStore(admin);
  assert.equal((await api(s.token, 'GET', `/api/store/chat/channels/${geral.id}/messages`)).status, 404, 'loja não vê o chat da equipe ARCA');
  assert.equal((await api(s.token, 'GET', '/api/master/chat')).status, 403);
});

test('chat da equipe da loja: isolamento entre lojas, edicao, apagar e silenciar', async () => {
  const a = await h.createStore(admin, { plan: 'PROFISSIONAL' }); const b = await h.createStore(admin);
  const cx = await staff(a, 'cashier'); const ge = await staff(a, 'manager');
  const ov = (await api(a.token, 'GET', '/api/store/chat')).data;
  const geral = ov.channels.find((c) => c.is_default);
  assert.equal(ov.people.length, 3);
  const m = (await api(cx.token, 'POST', `/api/store/chat/channels/${geral.id}/messages`, { body: 'Acabou o troco no caixa 1' })).data;
  assert.equal((await api(a.token, 'GET', '/api/store/chat/unread')).data.unread, 1);
  const bo = (await api(b.token, 'GET', '/api/store/chat')).data;
  assert.notEqual(bo.channels.find((c) => c.is_default).id, geral.id, 'cada loja tem o seu Geral');
  assert.equal((await api(b.token, 'GET', `/api/store/chat/channels/${geral.id}/messages`)).status, 404);
  assert.equal((await api(b.token, 'POST', '/api/store/chat/direct', { user_id: cx.id })).status, 404, 'não fala com funcionário de outra loja');
  assert.equal((await api(b.token, 'DELETE', `/api/store/chat/messages/${m.id}`)).status, 404);

  assert.equal((await api(cx.token, 'POST', '/api/store/chat/channels', { name: 'Caixa' })).status, 403);
  assert.equal((await api(ge.token, 'POST', '/api/store/chat/channels', { name: 'Caixa' })).status, 201);
  assert.equal((await api(ge.token, 'PUT', `/api/store/chat/messages/${m.id}`, { body: 'x' })).status, 403, 'só o autor edita');
  assert.equal((await api(cx.token, 'PUT', `/api/store/chat/messages/${m.id}`, { body: 'Acabou o troco no caixa 2' })).status, 200);
  await db.query("UPDATE chat_messages SET created_at = now() - interval '20 minutes' WHERE id=$1", [m.id]);
  assert.equal((await api(cx.token, 'PUT', `/api/store/chat/messages/${m.id}`, { body: 'tarde' })).status, 400);
  const r = await api(a.token, 'POST', `/api/store/chat/channels/${geral.id}/messages`, { body: 'Já levo', reply_to: m.id });
  assert.equal(r.data.reply_body, 'Acabou o troco no caixa 2');
  assert.equal((await api(ge.token, 'DELETE', `/api/store/chat/messages/${m.id}`)).status, 200, 'gerente apaga');
  const list = (await api(cx.token, 'GET', `/api/store/chat/channels/${geral.id}/messages`)).data.messages;
  assert.equal(list.find((x) => x.id === m.id).body, null); assert.equal(list.find((x) => x.id === m.id).deleted, true);
  await api(cx.token, 'POST', `/api/store/chat/channels/${geral.id}/mute`, { muted: true });
  await api(a.token, 'POST', `/api/store/chat/channels/${geral.id}/messages`, { body: 'Outra' });
  assert.equal((await api(cx.token, 'GET', '/api/store/chat/unread')).data.unread, 0, 'silenciado não conta');
  assert.equal((await api(a.token, 'PUT', `/api/store/chat/channels/${geral.id}`, { archive: true })).status, 400, 'Geral não arquiva');
  assert.equal((await api(a.token, 'POST', `/api/store/chat/channels/${geral.id}/messages`, { body: '' })).status, 400);
});
