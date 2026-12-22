const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const { outbox } = require('../src/lib/mailer');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

async function raw(method, path, { cookie, body } = {}) {
  const r = await fetch(h.base() + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, setCookie: r.headers.get('set-cookie') || '', text };
}
const cookieFrom = (sc) => sc.split(';')[0];

test('demonstração: cria loja com dados de exemplo, bloqueia o que envia mensagens, fica fora das métricas e é apagada', async () => {
  const r = await raw('POST', '/api/public/demo');
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const cookie = cookieFrom(r.setCookie);
  assert.match(cookie, /^arca_session=/);
  const me = await raw('GET', '/api/auth/me', { cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.company.is_demo, true);
  assert.ok(me.data.company.modules.length > 3, 'recursos do plano mais completo');
  const dash = await raw('GET', '/api/store/dashboard', { cookie });
  assert.equal(dash.status, 200);
  assert.ok(dash.data.sales.month > 0, 'vendas de exemplo');
  const prods = (await raw('GET', '/api/store/products', { cookie })).data;
  assert.ok(prods.length >= 15);
  // pode vender na demonstracao
  await raw('POST', '/api/store/cash/open', { cookie, body: {} });
  const sale = await raw('POST', '/api/store/sales', { cookie, body: { client_uuid: h.uuid(), items: [{ product_id: prods[0].id, quantity: 1 }], payments: [{ method: 'pix', amount: prods[0].price }] } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  // bloqueios
  assert.equal((await raw('POST', '/api/store/staff', { cookie, body: { name: 'X', email: 'x@x.com', role: 'cashier' } })).data.details.code, 'DEMO_LIMIT');
  assert.equal((await raw('POST', '/api/store/support/tickets', { cookie, body: { subject: 'teste', body: 'teste teste' } })).status, 403);
  assert.equal((await raw('PUT', '/api/store/settings', { cookie, body: { alerts: { enabled: true, email: 'a@a.com' } } })).status, 403);
  // fora das listas e metricas do admin
  const cid = me.data.company.id;
  assert.ok(!(await api(admin, 'GET', '/api/master/companies')).data.some((c) => c.id === cid));
  const m = (await api(admin, 'GET', '/api/master/metrics')).data;
  assert.ok(m.demos.live >= 1);
  // apagada por completo
  await db.query("UPDATE companies SET demo_expires_at = now() - interval '1 minute' WHERE id=$1", [cid]);
  assert.ok((await require('../src/services/demo').purgeExpired()) >= 1);
  assert.equal((await db.query('SELECT count(*) AS n FROM companies WHERE id=$1', [cid])).rows[0].n, 0);
  assert.equal((await db.query('SELECT count(*) AS n FROM sales WHERE company_id=$1', [cid])).rows[0].n, 0);
  assert.equal((await raw('GET', '/api/auth/me', { cookie })).status, 401);
  // empresa real nunca e apagada pelo mesmo mecanismo
  const real = await h.createStore(admin);
  await assert.rejects(require('../src/services/demo').purgeCompany(real.companyId));
});

test('demonstração com comanda e ordem de serviço já cobradas também é apagada', async () => {
  const demo = require('../src/services/demo');
  for (const ramo of ['bar_restaurante', 'oficina']) {
    const d = await demo.createDemo({ ip: '10.9.9.' + ramo.length, hours: 1 });
    await demo.seedBusiness(d.company_id, ramo);
    const cid = d.company_id;
    const sale = (await db.query('SELECT id FROM sales WHERE company_id=$1 ORDER BY id LIMIT 1', [cid])).rows[0].id;
    // referencias nos dois sentidos, como acontece quando a comanda ou a OS e fechada no PDV
    const tab = (await db.query('SELECT id FROM tabs WHERE company_id=$1 LIMIT 1', [cid])).rows[0];
    if (tab) { await db.query('UPDATE tabs SET sale_id=$2 WHERE id=$1', [tab.id, sale]); await db.query('UPDATE sales SET tab_id=$2 WHERE id=$1', [sale, tab.id]); }
    const os = (await db.query('SELECT id FROM service_orders WHERE company_id=$1 LIMIT 1', [cid])).rows[0];
    if (os) { await db.query('UPDATE service_orders SET sale_id=$2 WHERE id=$1', [os.id, sale]); await db.query('UPDATE sales SET service_order_id=$2 WHERE id=$1', [sale, os.id]); }
    assert.ok(tab || os, 'demo do ramo tem comanda ou OS');
    assert.equal(await demo.purgeCompany(cid), true);
    assert.equal((await db.query('SELECT count(*) AS n FROM companies WHERE id=$1', [cid])).rows[0].n, 0);
  }
});

test('leads do site, candidatura de revendedor e aprovação', async () => {
  assert.equal((await raw('POST', '/api/public/leads', { body: { name: 'Zé', phone: '119', accept: true } })).status, 400);
  assert.equal((await raw('POST', '/api/public/leads', { body: { name: 'Zé da Silva', phone: '(11) 98888-7777', accept: true, source: 'whatsapp' } })).status, 201);
  assert.equal((await raw('POST', '/api/public/contact', { body: { name: 'Maria', email: 'm@ex.com', message: 'Quero saber os preços', company: 'Loja M' } })).status, 200);
  const leads = (await api(admin, 'GET', '/api/master/leads')).data;
  assert.ok(leads.some((l) => l.source === 'whatsapp' && l.status === 'new'));
  assert.ok(leads.some((l) => l.source === 'contact' && l.company === 'Loja M'));
  const l = leads[0];
  assert.equal((await api(admin, 'PUT', `/api/master/leads/${l.id}`, { status: 'contacted', notes: 'liguei' })).data.status, 'contacted');

  const email = `rev${Date.now()}@ex.com`;
  assert.equal((await raw('POST', '/api/public/reseller-apply', { body: { full_name: 'Revendedor Novo', document: '123', email, whatsapp: '11999990000', city: 'Campinas', accept_terms: true } })).status, 400);
  assert.equal((await raw('POST', '/api/public/reseller-apply', { body: { full_name: 'Revendedor Novo', document: '529.982.247-25', email, whatsapp: '11999990000', city: 'Campinas/SP', password: 'fraca', accept_terms: true } })).status, 400, 'senha fraca');
  const ap = await raw('POST', '/api/public/reseller-apply', { body: { full_name: 'Revendedor Novo', document: '529.982.247-25', email, whatsapp: '11999990000', city: 'Campinas/SP', password: 'MinhaSenhaRev2026', experience: 'Nunca vendi', accept_terms: true } });
  assert.equal(ap.status, 201, JSON.stringify(ap.data));
  assert.equal((await raw('POST', '/api/public/reseller-apply', { body: { full_name: 'Outro', document: '52998224725', email, whatsapp: '11999990000', city: 'Rio', password: 'MinhaSenhaRev2026', accept_terms: true } })).status, 409);
  const rs = (await api(admin, 'GET', '/api/master/resellers')).data.find((r) => r.email === email);
  assert.equal(rs.status, 'pending');
  const pend = await raw('POST', '/api/auth/login', { body: { email, password: 'MinhaSenhaRev2026' } });
  assert.equal(pend.status, 403); assert.match(pend.data.error, /em análise/);
  assert.equal((await raw('POST', '/api/auth/login', { body: { email, password: 'SenhaErrada2026x' } })).status, 401, 'senha errada não revela a candidatura');
  const ok = await api(admin, 'POST', `/api/master/resellers/${rs.id}/approve`);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.temporary_password, null); assert.equal(ok.data.own_password, true);
  const t = await h.login(email, 'MinhaSenhaRev2026');
  assert.ok(t);
  assert.equal((await api(t, 'GET', '/api/auth/me')).data.user.must_change_password, false);
  // recusa com motivo
  const email2 = `rev2${Date.now()}@ex.com`;
  await raw('POST', '/api/public/reseller-apply', { body: { full_name: 'Candidato Dois', document: '11144477735', email: email2, whatsapp: '11999990001', city: 'Santos/SP', password: 'OutraSenha2026x', accept_terms: true } });
  const rs2 = (await api(admin, 'GET', '/api/master/resellers')).data.find((r) => r.email === email2);
  assert.equal((await api(admin, 'POST', `/api/master/resellers/${rs2.id}/reject`, { reason: 'Região já atendida' })).status, 200);
  const rej = await raw('POST', '/api/auth/login', { body: { email: email2, password: 'OutraSenha2026x' } });
  assert.equal(rej.status, 403); assert.match(rej.data.error, /Região já atendida/);
  assert.equal((await api(admin, 'POST', `/api/master/resellers/${rs2.id}/approve`)).status, 400, 'recusado não é aprovado depois');
  assert.equal((await api(admin, 'POST', `/api/master/resellers/${rs.id}/approve`)).status, 400, 'não aprova duas vezes');
});

test('modo suporte: admin vê a loja somente leitura, tudo auditado, e volta à própria sessão', async () => {
  const s = await h.createStore(admin);
  await api(s.token, 'POST', '/api/store/products', { name: 'Produto do cliente', price: 10 });
  // login do admin por cookie para simular o navegador
  const adm = await raw('POST', '/api/auth/login', { body: { email: h.ADMIN_EMAIL, password: h.ADMIN_PASSWORD } });
  const admCookie = cookieFrom(adm.setCookie);
  const secret = require('../src/lib/security').decrypt((await db.query('SELECT totp_secret FROM users WHERE email=$1', [h.ADMIN_EMAIL])).rows[0].totp_secret);
  await raw('POST', '/api/auth/mfa', { cookie: admCookie, body: { code: require('../src/lib/security').totpGenerate(secret) } });
  assert.equal((await raw('POST', `/api/master/companies/${s.companyId}/impersonate`, { cookie: admCookie, body: {} })).status, 400, 'exige motivo');
  const imp = await raw('POST', `/api/master/companies/${s.companyId}/impersonate`, { cookie: admCookie, body: { reason: 'chamado de teste' } });
  assert.equal(imp.status, 200, JSON.stringify(imp.data));
  const both = `${admCookie}; ${cookieFrom(imp.setCookie)}`;
  const me = await raw('GET', '/api/auth/me', { cookie: both });
  assert.equal(me.data.user.role, 'owner');
  assert.equal(me.data.impersonation.read_only, true);
  assert.ok((await raw('GET', '/api/store/products', { cookie: both })).data.some((p) => p.name === 'Produto do cliente'));
  const w = await raw('POST', '/api/store/products', { cookie: both, body: { name: 'X', price: 1 } });
  assert.equal(w.status, 403); assert.equal(w.data.details.code, 'SUPPORT_READ_ONLY');
  assert.equal((await raw('GET', '/api/store/chat', { cookie: both })).status, 403, 'chat interno da loja fica fechado no modo suporte');
  assert.equal((await raw('GET', '/api/master/dashboard', { cookie: both })).status, 403, 'no modo suporte não usa o painel admin');
  const end = await raw('POST', '/api/auth/impersonation/end', { cookie: both });
  assert.equal(end.status, 200);
  assert.equal((await raw('GET', '/api/auth/me', { cookie: admCookie })).data.user.role, 'admin', 'sessão do admin preservada');
  assert.equal((await raw('GET', '/api/store/products', { cookie: both })).status !== 200 || (await raw('GET', '/api/auth/me', { cookie: both })).data.user.role === 'admin', true);
  const aud = (await db.query("SELECT action FROM audit_logs WHERE company_id=$1 AND action LIKE 'support.%' ORDER BY id", [s.companyId])).rows.map((r) => r.action);
  assert.deepEqual(aud, ['support.impersonation_started', 'support.impersonation_ended']);
});

test('chamados de suporte e comunicados por plano', async () => {
  const s = await h.createStore(admin, { plan: 'START' });
  const o = await h.createStore(admin, { plan: 'PREMIUM' });
  const t = await api(s.token, 'POST', '/api/store/support/tickets', { subject: 'Caixa não fecha', body: 'Aparece diferença de R$ 2', priority: 'alta' });
  assert.equal(t.status, 201);
  assert.equal((await api(o.token, 'GET', `/api/store/support/tickets/${t.data.id}`)).status, 404, 'isolamento');
  const list = (await api(admin, 'GET', '/api/master/tickets')).data;
  assert.ok(list.some((x) => x.id === t.data.id && x.status === 'open'));
  const before2 = outbox.length;
  assert.equal((await api(admin, 'POST', `/api/master/tickets/${t.data.id}/messages`, { body: 'Verificamos: era uma sangria sem registro.' })).status, 200);
  assert.ok(outbox.length > before2, 'cliente avisado por e-mail');
  const st = (await api(s.token, 'GET', `/api/store/support/tickets/${t.data.id}`)).data;
  assert.equal(st.status, 'answered'); assert.equal(st.messages.length, 2); assert.equal(st.messages[1].author, 'Suporte ARCA');
  await api(s.token, 'POST', `/api/store/support/tickets/${t.data.id}/messages`, { body: 'Obrigado!' });
  assert.equal((await api(admin, 'GET', `/api/master/tickets/${t.data.id}`)).data.status, 'open');
  assert.equal((await api(s.token, 'POST', `/api/store/support/tickets/${t.data.id}/close`)).status, 200);

  const plans = (await api(admin, 'GET', '/api/master/plans')).data;
  const premium = plans.find((p) => p.name === 'PREMIUM').id;
  await api(admin, 'POST', '/api/master/announcements', { title: 'Manutenção domingo', body: 'O sistema ficará fora do ar das 2h às 3h.', level: 'warning' });
  await api(admin, 'POST', '/api/master/announcements', { title: 'Novidade Premium', body: 'Novo relatório disponível.', plan_ids: [premium] });
  await api(admin, 'POST', '/api/master/announcements', { title: 'Futuro', body: 'Ainda não.', starts_at: new Date(Date.now() + 864e5).toISOString() });
  const a1 = (await api(s.token, 'GET', '/api/store/announcements')).data.map((a) => a.title);
  const a2 = (await api(o.token, 'GET', '/api/store/announcements')).data.map((a) => a.title);
  assert.ok(a1.includes('Manutenção domingo') && !a1.includes('Novidade Premium') && !a1.includes('Futuro'));
  assert.ok(a2.includes('Novidade Premium'));
});

test('cobrança automática, métricas, funil e saúde do sistema', async () => {
  const s = await h.createStore(admin);
  await api(admin, 'POST', `/api/master/companies/${s.companyId}/renew`, {});
  const pay = (await db.query("SELECT id, due_date FROM subscription_payments WHERE company_id=$1 AND status='pending' ORDER BY id DESC LIMIT 1", [s.companyId])).rows[0];
  await db.query("UPDATE subscription_payments SET due_date = CURRENT_DATE - 3 WHERE id=$1", [pay.id]);
  const dunning = require('../src/services/dunning');
  const before2 = outbox.length;
  const r1 = await dunning.run(require('../src/lib/day').localDay());
  assert.ok(r1.sent >= 1);
  assert.ok(outbox.slice(before2).some((m) => m.subject.includes('atraso') && m.text.includes('/#/loja/assinatura')));
  assert.equal((await dunning.run(require('../src/lib/day').localDay())).sent, 0, 'não repete a mesma etapa');
  const d = (await api(admin, 'GET', '/api/master/dunning')).data;
  const row = d.rows.find((x) => x.id === pay.id);
  assert.equal(row.days_late, 3); assert.ok(row.reminders.length >= 1);
  const wa = (await api(admin, 'GET', `/api/master/dunning/${pay.id}/whatsapp`)).data;
  assert.match(wa.text, /em aberto/);
  assert.equal((await api(admin, 'POST', `/api/master/dunning/${pay.id}/send`)).data.sent, true);

  const m = (await api(admin, 'GET', '/api/master/metrics')).data;
  assert.equal(m.months.length, 12); assert.ok(m.by_plan.length >= 3); assert.ok(m.mrr >= 0);
  const f = (await api(admin, 'GET', '/api/master/funnel?days=30')).data;
  assert.ok(f.companies.some((c) => c.id === s.companyId)); assert.ok(f.steps.signed >= 1);
  const hc = (await api(admin, 'GET', '/api/master/health')).data;
  assert.ok(hc.items.find((i) => i.key === 'db').status === 'ok');
  assert.ok(['ok', 'warn', 'error', 'pending'].includes(hc.status));
  assert.equal((await api(s.token, 'GET', '/api/master/health')).status, 403);
});

test('site: páginas por segmento, revendedor, sitemap, robots e metatags', async () => {
  const p = await raw('GET', '/para/mercadinho');
  assert.equal(p.status, 200);
  assert.match(p.text, /<title>Sistema para mercadinho/);
  assert.match(p.text, /application\/ld\+json/);
  assert.match(p.text, /"@type":"FAQPage"/);
  assert.match(p.text, /og:image/);
  assert.equal((await raw('GET', '/para/nao-existe')).status, 404, 'mostra o site, mas responde 404');
  const rv = await raw('GET', '/seja-revendedor');
  assert.match(rv.text, /data-reseller/);
  const sm = await raw('GET', '/sitemap.xml');
  assert.match(sm.text, /\/para\/farmacia/);
  assert.match((await raw('GET', '/robots.txt')).text, /Sitemap:/);
  const home = await raw('GET', '/');
  assert.match(home.text, /og:title/); assert.match(home.text, /SoftwareApplication/); assert.match(home.text, /lowPrice/);
});
