const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api } = h;
let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

test('boas-vindas: aparece no primeiro acesso e some depois de vista', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  assert.equal((await api(s.token, 'GET', '/api/auth/me')).data.user.welcome_pending, true);
  assert.equal((await api(s.token, 'POST', '/api/auth/welcome', {})).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/auth/me')).data.user.welcome_pending, false);
  assert.equal((await api(null, 'POST', '/api/auth/welcome', {})).status, 401);
});
