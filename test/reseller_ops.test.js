const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const rops = require('../src/routes/reseller-ops');

let admin, rt, rid, rUser, rt2, rid2;
const mk = async (name, doc) => {
  const email = `rev${Date.now()}${Math.random().toString(36).slice(2, 6)}@r.com`;
  const r = await api(admin, 'POST', '/api/master/resellers', { full_name: name, document: doc, email, pix_key: 'pix@' + name.split(' ')[0].toLowerCase() });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  let t = await h.login(email, r.data.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: r.data.temporary_password, new_password: 'RevendaSenha1' });
  t = await h.login(email, 'RevendaSenha1');
  return { t, id: r.data.reseller.id, user: (await api(t, 'GET', '/api/auth/me')).data.user.id };
};
before(async () => {
  await h.setup(); admin = await h.adminToken();
  ({ t: rt, id: rid, user: rUser } = await mk('Carla Souza Lima', '333.333.333-33'));
  ({ t: rt2, id: rid2 } = await mk('Bruno Alves', '444.444.444-44'));
});
after(async () => { await h.teardown(); });

async function client(token, planName = 'START') {
  const plans = (await api(token, 'GET', '/api/reseller/plans')).data;
  const c = await api(token, 'POST', '/api/reseller/clients', { company: { legal_name: `Cli ${Date.now()} LTDA`, trade_name: `Cliente ${Date.now()}`, whatsapp: '11955554444' }, owner: { name: 'Dono Cliente', email: `cli${Date.now()}${Math.random()}@m.com` }, subscription: { plan_id: plans.find((p) => p.name === planName).id } });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  return c.data.company.id;
}
const notes = async (userId, like) => (await db.query('SELECT * FROM notifications WHERE user_id=$1 AND title LIKE $2 ORDER BY id', [userId, like])).rows;

test('contatos e negociacoes: etapas, lembrete do proximo passo, motivo da perda e isolamento', async () => {
  const p = await api(rt, 'POST', '/api/reseller/prospects', { name: 'Mercado Bom Preço', contact_name: 'Seu Zé', phone: '11911112222', next_action: 'Ligar', next_action_at: new Date(Date.now() - 60000).toISOString() });
  assert.equal(p.status, 201);
  assert.ok(await rops.runAll() >= 1);
  assert.equal((await notes(rUser, '%Ligar: Mercado Bom Preço%')).length, 1, 'lembrete no celular');
  await rops.runAll();
  assert.equal((await notes(rUser, '%Ligar: Mercado Bom Preço%')).length, 1, 'uma vez só');
  const st = await api(rt, 'POST', `/api/reseller/prospects/${p.data.id}/stage`, { stage: 'demo', note: 'Gostou do PDV', next_action: 'Mandar proposta', next_action_at: new Date(Date.now() + 86400e3).toISOString() });
  assert.equal(st.data.stage, 'demo'); assert.equal(st.data.next_action, 'Mandar proposta'); assert.equal(st.data.reminded_at, null);
  assert.equal((await api(rt, 'POST', `/api/reseller/prospects/${p.data.id}/stage`, { stage: 'lost' })).status, 400, 'perda exige motivo');
  assert.equal((await api(rt, 'GET', `/api/reseller/prospects/${p.data.id}/events`)).data.length, 2);
  assert.equal((await api(rt2, 'PUT', `/api/reseller/prospects/${p.data.id}`, { name: 'X' })).status, 404, 'outro parceiro não mexe');
  assert.equal((await api(rt2, 'GET', '/api/reseller/prospects')).data.rows.length, 0);
});

test('avisos na hora: cliente novo, pagamento com comissao, fatura atrasada e saque', async () => {
  const cid = await client(rt);
  assert.equal((await notes(rUser, '🎉 Novo cliente%')).length >= 1, true);
  const pay = (await db.query("SELECT id FROM subscription_payments WHERE company_id=$1 AND status='pending' ORDER BY id LIMIT 1", [cid])).rows[0];
  await api(admin, 'POST', `/api/master/payments/${pay.id}/confirm`, { method: 'pix' });
  const paid = await notes(rUser, '💰 %pagou · comissão%');
  assert.equal(paid.length, 1); assert.match(paid[0].body, /primeira venda/);
  // fatura vencida ontem
  const sub = (await db.query('SELECT id FROM subscriptions WHERE company_id=$1', [cid])).rows[0];
  await db.query("INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date) VALUES ($1,$2,99,CURRENT_DATE - 2)", [sub.id, cid]);
  await rops.runAll();
  assert.equal((await notes(rUser, '⚠️ %atrasada%')).length, 1);
  await rops.runAll();
  assert.equal((await notes(rUser, '⚠️ %atrasada%')).length, 1, 'um aviso por fatura');
  const list = (await api(rt, 'GET', '/api/reseller/notifications')).data;
  assert.ok(list.length >= 3);
  assert.equal((await api(rt2, 'GET', '/api/reseller/notifications')).data.filter((n) => /Cliente/.test(n.title)).length, 0, 'isolamento');
  const adminFeed = (await api(admin, 'GET', '/api/master/notifications')).data;
  assert.ok(!adminFeed.some((n) => n.kind === 'reseller'), 'avisos do parceiro não aparecem no painel');
});

test('campanhas: ranking ao vivo, minimo, encerramento com vencedores e privacidade', async () => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  assert.equal((await api(rt, 'POST', '/api/master/reseller-campaigns', {})).status, 403);
  const cp = await api(admin, 'POST', '/api/master/reseller-campaigns', { title: 'Corrida de dezembro', metric: 'new_signups', starts_on: today, ends_on: today, prizes: [{ place: '1º', prize: 'R$ 500 em Pix' }, { place: '2º', prize: 'Fone' }], min_target: 1 });
  assert.equal(cp.status, 201, JSON.stringify(cp.data));
  assert.equal((await notes(rUser, '🏆 Nova campanha%')).length, 1, 'parceiros avisados');
  await client(rt); await client(rt); await client(rt2);
  const mine = (await api(rt, 'GET', '/api/reseller/campaigns')).data.find((c) => c.id === cp.data.id);
  assert.equal(mine.me.position, 1); assert.ok(mine.me.score >= 2); assert.equal(mine.me.reached, true);
  const other = (await api(rt2, 'GET', '/api/reseller/campaigns')).data.find((c) => c.id === cp.data.id);
  assert.equal(other.me.position, 2);
  assert.equal(other.top[0].name, 'Carla L.', 'nome dos outros abreviado');
  assert.equal((await api(admin, 'POST', `/api/master/reseller-campaigns/${cp.data.id}/close`)).status, 409, 'ainda não terminou');
  await db.query('UPDATE reseller_campaigns SET starts_on=CURRENT_DATE - 1, ends_on=CURRENT_DATE - 1 WHERE id=$1', [cp.data.id]);
  await db.query("UPDATE reseller_clients SET created_at=now() - interval '1 day' WHERE reseller_id IN ($1,$2)", [rid, rid2]);
  const cl = (await api(admin, 'POST', `/api/master/reseller-campaigns/${cp.data.id}/close`)).data;
  assert.equal(cl.winners[0].reseller_id, rid); assert.equal(cl.winners[1].reseller_id, rid2);
  assert.equal((await notes(rUser, '🏆 Você ganhou%')).length, 1);
  assert.equal((await api(admin, 'POST', `/api/master/reseller-campaigns/${cp.data.id}/close`)).status, 409);
});

test('agenda de implantacao com lembrete; nota fiscal no saque; informe anual', async () => {
  const cid = await client(rt);
  assert.equal((await api(rt2, 'POST', '/api/reseller/appointments', { title: 'X', starts_at: new Date().toISOString(), company_id: cid })).status, 400, 'cliente de outro parceiro');
  const a = await api(rt, 'POST', '/api/reseller/appointments', { kind: 'implantacao', title: 'Implantação do PDV', starts_at: new Date(Date.now() + 30 * 60000).toISOString(), company_id: cid, place: 'Na loja' });
  assert.equal(a.status, 201);
  const ag = (await api(rt, 'GET', '/api/reseller/appointments')).data;
  assert.ok(ag.rows.some((r) => r.id === a.data.id && r.company));
  await rops.runAll();
  assert.equal((await notes(rUser, '📅 Às %Implantação do PDV%')).length, 1);
  // saque com nota fiscal
  await api(rt, 'POST', '/api/reseller/contract/accept', { agree: true, version: require('../src/routes/reseller-pro').CONTRACT_VERSION });
  await db.query("INSERT INTO commissions (reseller_id, company_id, subscription_payment_id, kind, base_amount, pct, amount, status, release_at) SELECT $1, $2, sp.id, 'bonus', 500, 20, 100, 'available', CURRENT_DATE FROM subscription_payments sp WHERE sp.company_id=$2 LIMIT 1", [rid, cid]);
  const w = await api(rt, 'POST', '/api/reseller/withdrawals');
  assert.equal(w.status, 201, JSON.stringify(w.data));
  const bad = await fetch(`${h.base()}/api/reseller/withdrawals/${w.data.id}/invoice`, { method: 'POST', headers: { Authorization: 'Bearer ' + rt, 'Content-Type': 'application/octet-stream' }, body: Buffer.from('texto qualquer') });
  assert.equal(bad.status, 415);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 32)]);
  const up = await fetch(`${h.base()}/api/reseller/withdrawals/${w.data.id}/invoice?number=123`, { method: 'POST', headers: { Authorization: 'Bearer ' + rt, 'Content-Type': 'application/pdf' }, body: pdf });
  assert.equal(up.status, 200);
  const ws = (await api(admin, 'GET', '/api/master/withdrawals')).data.find((x) => x.id === w.data.id);
  assert.equal(ws.invoice_number, '123'); assert.equal(ws.invoice_data, undefined, 'lista não traz o arquivo');
  const dl = await api(admin, 'GET', `/api/master/withdrawals/${w.data.id}/invoice`);
  assert.equal(dl.status, 200); assert.equal(dl.data.slice(0, 4).toString(), '%PDF');
  assert.equal((await api(rt2, 'GET', `/api/reseller/withdrawals/${w.data.id}/invoice`)).status, 404);
  await api(admin, 'POST', `/api/master/withdrawals/${w.data.id}/decide`, { decision: 'approve' });
  await api(admin, 'POST', `/api/master/withdrawals/${w.data.id}/decide`, { decision: 'paid' });
  assert.equal((await notes(rUser, '💸 Saque pago%')).length, 1);
  const rep = (await api(rt, 'GET', `/api/reseller/annual-report?year=${new Date().getFullYear()}`)).data;
  assert.ok(rep.totals.gross >= 100); assert.ok(rep.totals.paid >= 100); assert.ok(rep.by_client.length >= 1);
  const xl = await api(rt, 'GET', `/api/reseller/annual-report?year=${new Date().getFullYear()}&format=xlsx`);
  assert.equal(xl.status, 200); assert.equal(xl.data.slice(0, 2).toString(), 'PK');
});
