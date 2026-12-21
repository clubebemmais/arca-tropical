const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const billing = require('../src/services/billing');

let admin, rt, rid, code;
before(async () => {
  await h.setup(); admin = await h.adminToken();
  const email = `rev${Date.now()}@r.com`;
  const r = await api(admin, 'POST', '/api/master/resellers', { full_name: 'Carla Souza', document: '333.333.333-33', email, pix_key: 'carla@pix', whatsapp: '11966665555' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  rid = r.data.reseller.id; code = r.data.reseller.code;
  rt = await h.login(email, r.data.temporary_password);
  await api(rt, 'POST', '/api/auth/change-password', { current_password: r.data.temporary_password, new_password: 'RevendaSenha1' });
  rt = await h.login(email, 'RevendaSenha1');
});
after(async () => { await h.teardown(); });

async function client(planName = 'START') {
  const plans = (await api(rt, 'GET', '/api/reseller/plans')).data;
  const c = await api(rt, 'POST', '/api/reseller/clients', { company: { legal_name: `Cli ${Date.now()} LTDA`, trade_name: `Cliente ${Date.now()}`, whatsapp: '11955554444' }, owner: { name: 'Dono Cliente', email: `cli${Date.now()}${Math.random()}@m.com` }, subscription: { plan_id: plans.find((p) => p.name === planName).id } });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  return c.data.company.id;
}

test('funil com visitas, pagina propria, demonstracao pelo link e cadastro com ref', async () => {
  assert.equal((await api(null, 'GET', `/api/public/ref/${code}`)).status, 200);
  const pg = await fetch(`${h.base()}/r/${code.toLowerCase()}`);
  assert.equal(pg.status, 200); const html = await pg.text();
  assert.match(html, /Carla/); assert.match(html, new RegExp(`cadastro\\?ref=${code}`));
  assert.equal((await fetch(`${h.base()}/r/naoexiste`)).status, 404, 'mostra o site, mas responde 404');

  const dm = await api(rt, 'POST', '/api/reseller/demos', { prospect_name: 'Padaria Pão Quente', prospect_phone: '11944443333', hours: 24 });
  assert.equal(dm.status, 201, JSON.stringify(dm.data));
  const open = await fetch(`${h.base()}/demo/${dm.data.code}`, { redirect: 'manual' });
  assert.equal(open.status, 302); assert.match(open.headers.get('set-cookie'), /arca_session=/);
  const tok = open.headers.get('set-cookie').match(/arca_session=([^;]+)/)[1];
  const me = await api(tok, 'GET', '/api/auth/me');
  assert.equal(me.data.company.is_demo, true); assert.equal(me.data.company.demo_ref, code);
  assert.equal((await fetch(`${h.base()}/demo/codigo-invalido`, { redirect: 'manual' })).status, 404);
  const list = (await api(rt, 'GET', '/api/reseller/demos')).data;
  assert.equal(list[0].open_count, 1);

  await client();
  const f = (await api(rt, 'GET', '/api/reseller/funnel')).data;
  const n = Object.fromEntries(f.steps.map((s) => [s.label, s.n]));
  assert.ok(n['Visitas no seu link e página'] >= 2, JSON.stringify(f));
  assert.equal(n['Demonstrações abertas'], 1); assert.equal(n.Cadastros, 1);
  assert.equal((await api(rt, 'PUT', '/api/reseller/page', { bio: 'Atendo a zona sul', city: 'São Paulo' })).status, 200);
  assert.match(await (await fetch(`${h.base()}/r/${code}`)).text(), /Atendo a zona sul/);
});

test('niveis: bonus na recorrente so quando ativo, extrato, previsao e alertas', async () => {
  const lv0 = (await api(rt, 'GET', '/api/reseller/level')).data;
  assert.equal(lv0.enabled, false); assert.equal(lv0.bonus, 0);
  const cid = await client();
  const first = (await db.query("SELECT id FROM subscription_payments WHERE company_id=$1 AND status='pending'", [cid])).rows[0];
  await api(admin, 'POST', `/api/master/payments/${first.id}/confirm`, { method: 'pix' });
  assert.equal((await api(admin, 'PUT', '/api/master/settings/reseller_levels', { enabled: true, levels: [{ name: 'Bronze', min: 0, bonus: 1 }, { name: 'Prata', min: 50, bonus: 3 }] })).status, 200);
  const lv = (await api(rt, 'GET', '/api/reseller/level')).data;
  assert.equal(lv.enabled, true); assert.equal(lv.level.name, 'Bronze'); assert.equal(lv.bonus, 1); assert.equal(lv.next.name, 'Prata');
  await api(admin, 'POST', `/api/master/companies/${cid}/renew`, {});
  const rec = (await db.query("SELECT id FROM subscription_payments WHERE company_id=$1 AND status='pending' ORDER BY id DESC", [cid])).rows[0];
  const st = (await api(rt, 'GET', '/api/reseller/statement')).data;
  assert.ok(st.by_client.length >= 1);
  await api(admin, 'POST', `/api/master/payments/${rec.id}/confirm`, { method: 'pix' });
  const cm = (await db.query("SELECT pct FROM commissions WHERE subscription_payment_id=$1 AND kind='recurring'", [rec.id])).rows[0];
  const rule = (await api(admin, 'GET', '/api/master/commission-rules')).data;
  assert.equal(Number(cm.pct), Number(rule.recurring_pct) + 1, 'recorrente com bônus do nível');
  await api(admin, 'PUT', '/api/master/settings/reseller_levels', { enabled: false, levels: [{ name: 'Bronze', min: 0, bonus: 1 }] });

  // alerta de carteira: fatura vencida
  const sub = (await db.query('SELECT id FROM subscriptions WHERE company_id=$1', [cid])).rows[0];
  await db.query("INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, status) VALUES ($1,$2,49.9,CURRENT_DATE - 4,'pending')", [sub.id, cid]);
  const al = (await api(rt, 'GET', '/api/reseller/alerts')).data;
  const a = al.find((x) => x.id === cid);
  assert.ok(a && a.reasons.some((r) => /fatura/.test(r)), JSON.stringify(al));
  const st2 = (await api(rt, 'GET', '/api/reseller/statement')).data;
  assert.ok(st2.forecast.items.some((x) => x.trade_name && x.amount > 0), 'previsão inclui fatura vencida do cliente');
  // isolamento: outro revendedor nao ve
  const email = `rev2${Date.now()}@r.com`;
  const r2 = (await api(admin, 'POST', '/api/master/resellers', { full_name: 'Outro Rev', document: '444.444.444-44', email })).data;
  let t2 = await h.login(email, r2.temporary_password); await api(t2, 'POST', '/api/auth/change-password', { current_password: r2.temporary_password, new_password: 'RevendaSenha2' }); t2 = await h.login(email, 'RevendaSenha2');
  assert.equal((await api(t2, 'GET', '/api/reseller/alerts')).data.length, 0);
  assert.equal((await api(t2, 'GET', '/api/reseller/statement')).data.by_client.length, 0);
});

test('treinamento e termo de parceria com aceite registrado', async () => {
  assert.equal((await api(rt, 'POST', '/api/reseller/training/progress', { lesson: 'r-sistema', done: true })).status, 200);
  assert.equal((await api(rt, 'POST', '/api/reseller/training/progress', { lesson: 'qualquer', done: true })).status, 400);
  assert.equal((await api(rt, 'GET', '/api/reseller/training/progress')).data.length, 1);
  const c = (await api(rt, 'GET', '/api/reseller/contract')).data;
  assert.match(c.text, /TERMO DE PARCERIA/); assert.match(c.text, /Carla Souza/); assert.equal(c.accepted_at, null);
  assert.equal((await api(rt, 'POST', '/api/reseller/contract/accept', { agree: false, version: c.version })).status, 400);
  assert.equal((await api(rt, 'POST', '/api/reseller/contract/accept', { agree: true, version: 'velha' })).status, 400);
  const ok = await api(rt, 'POST', '/api/reseller/contract/accept', { agree: true, version: c.version });
  assert.equal(ok.status, 200); assert.equal(ok.data.sha256.length, 64);
  assert.ok((await api(rt, 'GET', '/api/reseller/contract')).data.accepted_at);
  const aud = (await db.query("SELECT data FROM audit_logs WHERE action='reseller.contract_accepted' AND entity_id=$1", [String(rid)])).rows[0];
  assert.equal(aud.data.sha256, ok.data.sha256);
  void billing;
});
