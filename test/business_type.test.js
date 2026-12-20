const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

test('tipo de comercio: escolha, funcoes ligadas e painel por ramo', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  assert.equal((await api(s.token, 'GET', '/api/store/business-panel')).data.type, null);
  assert.equal((await api(s.token, 'PUT', '/api/store/business-type', { type: 'nao-existe' })).status, 400);
  assert.equal((await api(s.token, 'PUT', '/api/store/business-type', { type: 'bar_restaurante' })).status, 200);
  const me = (await api(s.token, 'GET', '/api/auth/me')).data;
  assert.equal(me.company.business_type, 'bar_restaurante'); assert.equal(me.company.business_show_all, false);
  assert.equal((await api(s.token, 'GET', '/api/store/settings')).data.settings?.tables?.enabled ?? (await db.query("SELECT settings->'tables'->>'enabled' AS e FROM companies WHERE id=$1", [s.companyId])).rows[0].e === 'true', true);
  await api(s.token, 'POST', '/api/store/tables', { names: ['1', '2'] });
  const t = (await api(s.token, 'GET', '/api/store/tables')).data.tables[0];
  await api(s.token, 'POST', '/api/store/tabs', { table_id: t.id });
  let p = (await api(s.token, 'GET', '/api/store/business-panel')).data;
  assert.equal(p.focus, 'food'); assert.equal(p.tables, 2); assert.equal(p.tables_busy, 1); assert.equal(p.tabs_open, 1);
  // academia
  await api(s.token, 'PUT', '/api/store/business-type', { type: 'academia', show_all: true });
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Aluno Um' })).data;
  await api(s.token, 'POST', '/api/store/plans', { customer_id: cu.id, description: 'Musculação', amount: 99, due_day: 5, starts_on: '2026-01-01' });
  p = (await api(s.token, 'GET', '/api/store/business-panel')).data;
  assert.equal(p.focus, 'gym'); assert.equal(p.members, 1); assert.ok(p.late_n >= 0);
  assert.equal((await api(s.token, 'GET', '/api/auth/me')).data.company.business_show_all, true);
  // oficina
  await api(s.token, 'PUT', '/api/store/business-type', { type: 'oficina' });
  await api(s.token, 'POST', '/api/store/service-orders', { kind: 'os', customer_name: 'João', title: 'Troca de óleo', price: 80 });
  p = (await api(s.token, 'GET', '/api/store/business-panel')).data;
  assert.equal(p.focus, 'service'); assert.equal(p.os_open, 1);
  // varejo
  await api(s.token, 'PUT', '/api/store/business-type', { type: 'farmacia' });
  p = (await api(s.token, 'GET', '/api/store/business-panel')).data;
  assert.equal(p.focus, 'grocery'); assert.equal(typeof p.quotes_open, 'number');
  // funcionario nao troca o tipo
  const em = `cx${Date.now()}@l.com`; const op = (await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa', email: em, role: 'cashier' })).data;
  let ct = await h.login(em, op.temporary_password); await api(ct, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'FuncSenha2026x' }); ct = await h.login(em, 'FuncSenha2026x');
  assert.equal((await api(ct, 'PUT', '/api/store/business-type', { type: 'varejo' })).status, 403);
});
