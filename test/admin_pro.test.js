const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db, login } = h;
const sec = require('../src/lib/security');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

async function teamMember(profile) {
  const email = `equipe_${profile}_${Date.now()}@arca.com`;
  const r = await api(admin, 'POST', '/api/master/users', { name: 'Equipe ' + profile, email, role: 'admin', admin_profile: profile });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  let t = await login(email, r.data.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: r.data.temporary_password, new_password: 'EquipeArca2026x' });
  t = await login(email, 'EquipeArca2026x');
  const s = await api(t, 'POST', '/api/auth/2fa/setup');
  await api(t, 'POST', '/api/auth/2fa/enable', { code: sec.totpGenerate(s.data.secret) });
  t = await login(email, 'EquipeArca2026x');
  const secret = sec.decrypt((await db.query('SELECT totp_secret FROM users WHERE email=$1', [email])).rows[0].totp_secret);
  assert.equal((await api(t, 'POST', '/api/auth/mfa', { code: sec.totpGenerate(secret) })).status, 200);
  return { token: t, id: r.data.id };
}

test('busca geral, saude do cliente, linha do tempo e contatos', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  await db.query("UPDATE companies SET trade_name='Mercadinho Sol Nascente', owner_whatsapp='11988887777' WHERE id=$1", [s.companyId]);
  const r = await api(admin, 'GET', '/api/master/search?q=sol nasc');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.groups.find((g) => g.key === 'companies').items.some((i) => i.id === s.companyId));
  const byPhone = (await api(admin, 'GET', '/api/master/search?q=988887777')).data;
  assert.ok(byPhone.groups.find((g) => g.key === 'companies')?.items.some((i) => i.id === s.companyId), 'busca por telefone');
  const byInv = (await api(admin, 'GET', `/api/master/search?q=%23${s.paymentId}`)).data;
  assert.ok(byInv.groups.find((g) => g.key === 'payments')?.items.some((i) => i.id === s.paymentId), 'busca fatura pelo numero');
  assert.equal((await api(s.token, 'GET', '/api/master/search?q=sol')).status, 403);

  // saude: loja nova, sem vendas, com fatura vencida
  await db.query("UPDATE companies SET created_at = now() - interval '20 days' WHERE id=$1", [s.companyId]);
  const sub = (await db.query('SELECT id FROM subscriptions WHERE company_id=$1', [s.companyId])).rows[0];
  await db.query("INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date, status) VALUES ($1,$2,99,CURRENT_DATE - 5,'pending')", [sub.id, s.companyId]);
  const hl = await api(admin, 'GET', '/api/master/customer-health');
  assert.equal(hl.status, 200, JSON.stringify(hl.data));
  const me = hl.data.rows.find((x) => x.id === s.companyId);
  assert.ok(me.score < 70, 'loja sem vendas e com fatura vencida perde pontos: ' + me.score);
  assert.ok(me.reasons.some((x) => /fatura/.test(x.text)) && me.reasons.some((x) => /venda/.test(x.text)));
  const one = (await api(admin, 'GET', `/api/master/companies/${s.companyId}/health`)).data;
  assert.equal(one.score, me.score);

  const c = await api(admin, 'POST', `/api/master/companies/${s.companyId}/contacts`, { channel: 'whatsapp', outcome: 'Vai continuar', note: 'Combinou treinamento' });
  assert.equal(c.status, 201);
  const tl = (await api(admin, 'GET', `/api/master/companies/${s.companyId}/timeline`)).data;
  const types = new Set(tl.events.map((e) => e.type));
  for (const t of ['signup', 'invoice', 'paid', 'contact', 'login']) assert.ok(types.has(t), 'linha do tempo tem ' + t);
  assert.ok(new Date(tl.events[0].at) >= new Date(tl.events.at(-1).at), 'ordenada da mais recente');
});

test('acoes em massa: comunicado, cupom, adiar vencimento', async () => {
  const a = await h.createStore(admin); const b = await h.createStore(admin);
  const ids = [a.companyId, b.companyId];
  const m = await api(admin, 'POST', '/api/master/companies/bulk', { ids, action: 'message', title: 'Manutenção domingo', body: 'O sistema fica fora do ar das 2h às 3h.' });
  assert.equal(m.status, 200, JSON.stringify(m.data)); assert.equal(m.data.done, 2);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE kind='message' AND company_id = ANY($1)", [ids])).rows[0].n, 2);

  await api(admin, 'POST', '/api/master/coupons', { code: 'VOLTA10', percent_off: 10 });
  const cp = await api(admin, 'POST', '/api/master/companies/bulk', { ids, action: 'coupon', code: 'volta10' });
  assert.equal(cp.status, 200, JSON.stringify(cp.data)); assert.equal(cp.data.done, 2);
  const subs = (await db.query('SELECT price, discount FROM subscriptions WHERE company_id = ANY($1)', [ids])).rows;
  for (const x of subs) assert.equal(Number(x.discount), Math.round(Number(x.price) * 10) / 100);
  assert.equal((await db.query("SELECT used_count FROM coupons WHERE code='VOLTA10'")).rows[0].used_count, 2);
  assert.equal((await api(admin, 'POST', '/api/master/companies/bulk', { ids, action: 'coupon', code: 'NAOEXISTE' })).status, 404);

  const before = (await db.query('SELECT current_period_end::text AS d FROM subscriptions WHERE company_id=$1', [a.companyId])).rows[0].d;
  const pp = await api(admin, 'POST', '/api/master/companies/bulk', { ids: [a.companyId], action: 'postpone', days: 10, reason: 'Combinado por telefone' });
  assert.equal(pp.status, 200); assert.equal(pp.data.done, 1);
  const after_ = (await db.query('SELECT current_period_end::text AS d FROM subscriptions WHERE company_id=$1', [a.companyId])).rows[0].d;
  assert.equal(Math.round((new Date(after_) - new Date(before)) / 864e5), 10);
  assert.equal((await api(admin, 'POST', '/api/master/companies/bulk', { ids: [], action: 'message', title: 'x', body: 'yyy' })).status, 400);
});

test('perfis da equipe: suporte e financeiro so veem as suas areas', async () => {
  const sup = await teamMember('support');
  const fin = await teamMember('finance');
  const me = (await api(sup.token, 'GET', '/api/auth/me')).data;
  assert.equal(me.user.admin_profile, 'support');
  assert.equal((await api(sup.token, 'GET', '/api/master/tickets')).status, 200);
  assert.equal((await api(sup.token, 'GET', '/api/master/companies')).status, 200);
  assert.equal((await api(sup.token, 'GET', '/api/master/payments')).status, 403);
  assert.equal((await api(sup.token, 'GET', '/api/master/backups')).status, 403);
  assert.equal((await api(sup.token, 'GET', '/api/master/integrations')).status, 403);
  assert.equal((await api(sup.token, 'POST', '/api/master/users', { name: 'X', email: 'x@x.com', role: 'admin' })).status, 403);
  assert.equal((await api(fin.token, 'GET', '/api/master/payments')).status, 200);
  assert.equal((await api(fin.token, 'GET', '/api/master/reconciliation?month=2026-01')).status, 200);
  assert.equal((await api(fin.token, 'GET', '/api/master/tickets')).status, 403);
  // suporte manda comunicado em massa, mas nao adia vencimento
  const s = await h.createStore(admin);
  assert.equal((await api(sup.token, 'POST', '/api/master/companies/bulk', { ids: [s.companyId], action: 'message', title: 'Oi loja', body: 'Mensagem' })).status, 200);
  assert.equal((await api(sup.token, 'POST', '/api/master/companies/bulk', { ids: [s.companyId], action: 'postpone', days: 3 })).status, 403);
  // so acesso total muda perfil; nao pode ficar sem nenhum admin total
  assert.equal((await api(sup.token, 'PUT', `/api/master/users/${fin.id}/admin-profile`, { profile: 'full' })).status, 403);
  assert.equal((await api(admin, 'PUT', `/api/master/users/${fin.id}/admin-profile`, { profile: 'sales' })).status, 200);
  const myId = (await api(admin, 'GET', '/api/auth/me')).data.user.id;
  assert.equal((await api(admin, 'PUT', `/api/master/users/${myId}/admin-profile`, { profile: 'support' })).status, 400);
});

test('painel do credito e conciliacao (sem Mercado Pago configurado)', async () => {
  const d = await api(admin, 'GET', '/api/master/credit/dashboard');
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal(d.data.funnel.length, 5); assert.equal(d.data.months.length, 12);
  const s = await h.createStore(admin);
  const month = require('../src/lib/day').localDay().slice(0, 7);
  const r = await api(admin, 'GET', '/api/master/reconciliation?month=' + month);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.mp_enabled, false);
  assert.ok(r.data.rows.some((x) => x.id === s.paymentId && x.kind === 'manual'), 'baixa manual aparece para conferência');
  const x = await api(admin, 'GET', '/api/master/reconciliation.xlsx?month=' + month);
  assert.equal(x.status, 200); assert.equal(x.data.slice(0, 2).toString(), 'PK');
  assert.equal((await api(admin, 'GET', '/api/master/reconciliation?month=abc')).status, 400);
});

test('chamados com prazo, respostas prontas, responsavel e alerta de atraso', async () => {
  const s = await h.createStore(admin);
  const t = (await api(s.token, 'POST', '/api/store/support/tickets', { subject: 'Não imprime cupom', category: 'problema', priority: 'urgente', body: 'A impressora não imprime.' })).data;
  const row = (await db.query('SELECT due_at, created_at FROM support_tickets WHERE id=$1', [t.id])).rows[0];
  assert.equal(Math.round((row.due_at - row.created_at) / 36e5), 2, 'urgente = 2 horas');
  const canned = (await api(admin, 'GET', '/api/master/support-canned')).data;
  assert.ok(canned.length >= 3);
  const nc = await api(admin, 'POST', '/api/master/support-canned', { title: 'Impressora', body: 'Olá {nome}, confira o cabo USB.', category: 'problema' });
  assert.equal(nc.status, 201);
  // atrasa e roda a checagem
  await db.query("UPDATE support_tickets SET due_at = now() - interval '1 minute' WHERE id=$1", [t.id]);
  assert.equal(await require('../src/routes/master-pro').slaCheck(), 1);
  assert.equal(await require('../src/routes/master-pro').slaCheck(), 0, 'avisa uma vez só');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE kind='sla'")).rows[0].n, 1);
  const list = (await api(admin, 'GET', '/api/master/tickets')).data;
  assert.equal(list.find((x) => x.id === t.id).sla_late, true);
  const stats = (await api(admin, 'GET', '/api/master/support-stats')).data;
  assert.ok(stats.late_now >= 1);
  const myId = (await api(admin, 'GET', '/api/auth/me')).data.user.id;
  assert.equal((await api(admin, 'POST', `/api/master/tickets/${t.id}/assign`, { user_id: myId })).status, 200);
  await api(admin, 'POST', `/api/master/tickets/${t.id}/messages`, { body: 'Olá, confira o cabo USB.' });
  const after_ = (await db.query('SELECT first_response_at, assigned_to FROM support_tickets WHERE id=$1', [t.id])).rows[0];
  assert.ok(after_.first_response_at); assert.equal(Number(after_.assigned_to), myId);
  const sla = await api(admin, 'PUT', '/api/master/support-sla', { urgente: 1, alta: 4, normal: 12, baixa: 24 });
  assert.equal(sla.status, 200);
});

test('novidades: sugestao disponivel entra sozinha e avisa as lojas', async () => {
  const s = await h.createStore(admin);
  const sg = (await api(s.token, 'POST', '/api/store/suggestions', { title: 'Etiqueta com preço grande', body: 'Queria imprimir etiqueta com o preço em letra grande.', area: 'produtos' })).data;
  const u = await api(admin, 'PUT', `/api/master/suggestions/${sg.id}`, { status: 'done', admin_reply: 'Já dá para escolher o modelo de etiqueta grande.' });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  await api(admin, 'PUT', `/api/master/suggestions/${sg.id}`, { status: 'done', admin_reply: 'de novo' });
  const ch = (await api(admin, 'GET', '/api/master/changelog')).data;
  assert.equal(ch.filter((c) => c.suggestion_id === sg.id).length, 1, 'uma novidade por sugestão');
  const st = (await api(s.token, 'GET', '/api/store/changelog')).data;
  assert.equal(st.unread, 1); assert.equal(st.rows[0].title, 'Etiqueta com preço grande');
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE company_id=$1 AND kind='changelog'", [s.companyId])).rowCount);
  assert.equal((await api(s.token, 'POST', '/api/store/changelog/seen')).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/store/changelog')).data.unread, 0);
  const m = await api(admin, 'POST', '/api/master/changelog', { title: 'Novo relatório de margem', body: 'Agora em Relatórios.', area: 'relatorios', notify: false });
  assert.equal(m.status, 201);
  assert.equal((await api(s.token, 'GET', '/api/store/changelog')).data.unread, 1);
});

test('conciliacao com Mercado Pago: pago e em aberto, sem fatura, baixa manual e correcao', async () => {
  const prevTok = process.env.MP_ACCESS_TOKEN, prevUrl = process.env.MP_API_URL;
  process.env.MP_ACCESS_TOKEN = 'token-simulado-de-teste'; process.env.MP_API_URL = 'https://mp.conc';
  const realFetch = global.fetch;
  const a = await h.createStore(admin); const b = await h.createStore(admin);
  await api(admin, 'POST', `/api/master/companies/${a.companyId}/renew`, {});
  const open = (await db.query("SELECT id, amount FROM subscription_payments WHERE company_id=$1 AND status='pending'", [a.companyId])).rows[0];
  const now = new Date().toISOString();
  const pays = [
    { id: 7001, status: 'approved', external_reference: 'sp:' + open.id, transaction_amount: Number(open.amount), date_approved: now, date_created: now, payment_type_id: 'pix', fee_details: [{ amount: 0.99 }], transaction_details: { net_received_amount: Number(open.amount) - 0.99 } },
    { id: 7002, status: 'approved', external_reference: 'sp:999999', transaction_amount: 50, date_created: now, fee_details: [] },
  ];
  global.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://mp.conc')) return realFetch(url, opts);
    const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(url).includes('/v1/payments/search')) return json({ results: pays });
    return new Response('{}', { status: 404 });
  };
  try {
    const month = require('../src/lib/day').localDay().slice(0, 7);
    const r = (await api(admin, 'GET', '/api/master/reconciliation?month=' + month)).data;
    assert.equal(r.mp_enabled, true, JSON.stringify(r));
    assert.ok(r.rows.find((x) => x.kind === 'mp_paid_open' && x.id === open.id && x.fixable));
    assert.ok(r.rows.find((x) => x.kind === 'mp_unknown' && x.mp_id === 7002));
    assert.ok(r.rows.find((x) => x.kind === 'manual' && x.id === b.paymentId));
    assert.equal(r.totals.mp_fees, 0.99);
    const fx = await api(admin, 'POST', '/api/master/reconciliation/fix', { mp_id: 7001 });
    assert.equal(fx.status, 200, JSON.stringify(fx.data)); assert.equal(fx.data.confirmed, true);
    const r2 = (await api(admin, 'GET', '/api/master/reconciliation?month=' + month)).data;
    assert.ok(r2.rows.find((x) => x.kind === 'ok' && x.id === open.id), 'depois de aplicar fica conferido');
  } finally {
    global.fetch = realFetch;
    if (prevTok == null) delete process.env.MP_ACCESS_TOKEN; else process.env.MP_ACCESS_TOKEN = prevTok;
    if (prevUrl == null) delete process.env.MP_API_URL; else process.env.MP_API_URL = prevUrl;
  }
});
