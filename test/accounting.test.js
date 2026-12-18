const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

async function upload(token, path, buf, mime) {
  const res = await fetch(h.base() + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': mime }, body: buf });
  return { status: res.status, data: await res.json() };
}
async function newAccountant(email) {
  const c = await api(admin, 'POST', '/api/master/resellers', { kind: 'accountant', full_name: 'Contadora Teste', document: '12345678901' + email.length, email, crc: 'SP-123456/O-0', firm_name: 'Escritório Teste', password: 'ContadorForte2026x' });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  assert.equal(c.data.reseller.kind, 'accountant'); assert.ok(c.data.reseller.code.startsWith('C'));
  const t = await h.login(email, 'ContadorForte2026x');
  await api(t, 'POST', '/api/auth/change-password', { current_password: 'ContadorForte2026x', new_password: 'ContadorNova2026x' });
  return { token: await h.login(email, 'ContadorNova2026x'), id: c.data.reseller.id, code: c.data.reseller.code };
}

test('contador: convite, fechamento, documentos, pendências, permissões, isolamento e revogação', async () => {
  const acc = await newAccountant(`contadora_${Date.now()}@escritorio.com`);
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const o = await h.createStore(admin, { plan: 'PROFISSIONAL' });

  // ainda sem acesso
  assert.equal((await api(acc.token, 'GET', '/api/accountant/clients')).data.clients.length, 0);
  assert.equal((await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/closing`)).status, 404);
  assert.equal((await api(s.token, 'GET', '/api/accountant/clients')).status, 403, 'loja não usa o portal do contador');
  assert.equal((await api(acc.token, 'GET', '/api/store/products')).status, 403, 'contador não usa a API da loja');

  // convite
  const unk = await api(s.token, 'POST', '/api/store/accounting/invite', { contact: 'naoexiste@contab.com' });
  assert.equal(unk.status, 202); assert.ok(unk.data.invited);
  const inv = await api(s.token, 'POST', '/api/store/accounting/invite', { contact: acc.code.toLowerCase(), perms: { closing: true, documents: true, hr: true, hr_salary: false } });
  assert.equal(inv.status, 201, JSON.stringify(inv.data));
  assert.equal((await api(s.token, 'POST', '/api/store/accounting/invite', { contact: acc.code })).status, 409);

  // dados do mes
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Arroz', price: 30, cost: 20, initial_stock: 50, ncm: '10063021' })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 2 }], payments: [{ method: 'pix', amount: 60 }] });
  const cl = (await api(acc.token, 'GET', '/api/accountant/clients')).data;
  assert.equal(cl.clients.length, 1); assert.equal(cl.clients[0].month_revenue, 60);
  const fc = (await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/closing`)).data;
  assert.equal(fc.sales.net, 60); assert.equal(fc.dre.cogs, 40); assert.equal(fc.methods[0].method, 'pix'); assert.equal(fc.ncm[0].ncm, '10063021');
  const x = await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/closing.xlsx`);
  assert.equal(x.status, 200); assert.ok(x.data.length > 1000);
  assert.equal((await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/timesheet.xlsx`)).status, 200);

  // DP: salario so se liberado
  const owner = (await db.query("SELECT id FROM users WHERE company_id=$1 AND role='owner'", [s.companyId])).rows[0].id;
  await api(s.token, 'PUT', `/api/store/hr/employees/${owner}`, { salary: 3500, job_title: 'Sócio' });
  let hr = (await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/hr`)).data;
  assert.equal(hr.salary_visible, false); assert.equal(hr.employees[0].salary, undefined); assert.equal(hr.employees[0].job_title, 'Sócio');
  await api(s.token, 'PUT', `/api/store/accounting/links/${inv.data.id}`, { closing: false, documents: true, hr: true, hr_salary: true });
  hr = (await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/hr`)).data;
  assert.equal(hr.employees.find((e) => e.id === Number(owner)).salary, 3500);
  assert.equal((await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/closing`)).status, 403, 'fechamento retirado');

  // documentos: contador -> loja (guia)
  const pdf = Buffer.from('%PDF-1.4\n% guia de teste\n');
  assert.equal((await upload(acc.token, `/api/accountant/clients/${s.companyId}/documents?category=das&title=DAS`, Buffer.from('MZ...'), 'application/x-msdownload')).status, 415);
  assert.equal((await upload(acc.token, `/api/accountant/clients/${s.companyId}/documents?category=das`, Buffer.from('nao e pdf'), 'application/pdf')).status, 400);
  assert.equal((await upload(acc.token, `/api/accountant/clients/${o.companyId}/documents?category=das`, pdf, 'application/pdf')).status, 404, 'loja sem vínculo');
  const g = await upload(acc.token, `/api/accountant/clients/${s.companyId}/documents?category=das&title=DAS%2011%2F2026&competence=2026-11&due_date=2026-12-20&amount=312.45&file_name=das.pdf`, pdf, 'application/pdf');
  assert.equal(g.status, 201, JSON.stringify(g.data)); assert.equal(g.data.is_guide, true);
  let st = (await api(s.token, 'GET', '/api/store/accounting')).data;
  assert.equal(st.documents[0].status, 'new'); assert.equal(st.links[0].perms.hr_salary, true);
  const dl = await api(s.token, 'GET', `/api/store/accounting/documents/${g.data.id}/file`);
  assert.equal(dl.status, 200); assert.equal(dl.data.toString().slice(0, 4), '%PDF');
  assert.equal((await api(o.token, 'GET', `/api/store/accounting/documents/${g.data.id}/file`)).status, 404, 'isolamento entre lojas');
  assert.equal((await api(s.token, 'POST', `/api/store/accounting/documents/${g.data.id}/paid`)).status, 200);
  st = (await api(s.token, 'GET', '/api/store/accounting')).data;
  assert.equal(st.documents[0].status, 'paid');

  // loja -> contador
  const xml = await upload(s.token, '/api/store/accounting/documents?category=nota_compra&title=Notas%20de%20compra&file_name=nfe.xml', Buffer.from('<nfeProc/>'), 'text/xml');
  assert.equal(xml.status, 201, JSON.stringify(xml.data));
  assert.equal((await api(acc.token, 'GET', '/api/accountant/clients')).data.clients[0].new_docs, 1);
  assert.equal((await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/documents/${xml.data.id}/file`)).status, 200);
  assert.equal((await api(acc.token, 'GET', '/api/accountant/clients')).data.clients[0].new_docs, 0, 'visto ao baixar');
  assert.equal((await api(s.token, 'POST', `/api/store/accounting/documents/${xml.data.id}/paid`)).status, 400, 'só guias');

  // pendencias
  const rq = await api(acc.token, 'POST', `/api/accountant/clients/${s.companyId}/requests`, { title: 'Extrato de novembro', body: 'Envie o extrato do banco, por favor.', due_date: '2026-12-22' });
  assert.equal(rq.status, 201);
  st = (await api(s.token, 'GET', '/api/store/accounting')).data;
  assert.equal(st.requests[0].status, 'open'); assert.equal(st.requests[0].messages.length, 1);
  await api(s.token, 'POST', `/api/store/accounting/requests/${rq.data.id}/messages`, { body: 'Segue o extrato.', document_id: xml.data.id });
  const ar = (await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/requests`)).data;
  assert.equal(ar[0].status, 'answered'); assert.equal(ar[0].messages[1].document_name, 'nfe.xml');
  assert.equal((await api(acc.token, 'POST', `/api/accountant/requests/${rq.data.id}/status`, { status: 'done' })).status, 200);
  assert.equal((await api(s.token, 'POST', `/api/store/accounting/requests/${rq.data.id}/messages`, { body: 'mais uma' })).status, 400);
  const sr = await api(s.token, 'POST', '/api/store/accounting/requests', { title: 'Dúvida sobre o DAS', body: 'O valor subiu, por quê?' });
  assert.equal(sr.status, 201);
  assert.equal((await api(acc.token, 'GET', '/api/accountant/clients')).data.inbox.some((i) => i.kind === 'answer'), true);

  // aviso de vencimento da guia (rotina diaria)
  const g2 = await upload(acc.token, `/api/accountant/clients/${s.companyId}/documents?category=fgts&title=FGTS&due_date=2026-12-23`, pdf, 'application/pdf');
  assert.equal(g2.status, 201);
  assert.ok(await require('../src/services/accounting').dailyReminders('2026-12-20') >= 1);

  // revogar
  assert.equal((await api(o.token, 'POST', `/api/store/accounting/links/${inv.data.id}/revoke`)).status, 404, 'outra loja não revoga');
  assert.equal((await api(s.token, 'POST', `/api/store/accounting/links/${inv.data.id}/revoke`)).status, 200);
  assert.equal((await api(acc.token, 'GET', `/api/accountant/clients/${s.companyId}/documents`)).status, 404);
  assert.equal((await api(acc.token, 'GET', '/api/accountant/clients')).data.clients.length, 0);
  assert.ok(Number((await db.query("SELECT count(*) AS n FROM audit_logs WHERE action LIKE 'accounting.%' OR action LIKE 'accountant.%'")).rows[0].n) >= 6);
});

test('contador parceiro: cadastro pelo site, aprovação, indicação liga a loja e gera comissão', async () => {
  const email = `cand_${Date.now()}@contab.com`;
  const ap = await api(null, 'POST', '/api/public/accountant-apply', { full_name: 'Carlos Contador', firm_name: 'CC Contabilidade', crc: 'MG-99999/O-1', document: '98765432100', email, whatsapp: '31999990000', city: 'BH/MG', accept_terms: true });
  assert.equal(ap.status, 201, JSON.stringify(ap.data));
  const r = (await db.query('SELECT * FROM resellers WHERE email=$1', [email])).rows[0];
  assert.equal(r.kind, 'accountant'); assert.equal(r.status, 'pending');
  const ok = await api(admin, 'POST', `/api/master/resellers/${r.id}/approve`);
  assert.equal(ok.status, 200);
  assert.equal((await db.query('SELECT role FROM users WHERE email=$1', [email])).rows[0].role, 'accountant');
  const t = await h.login(email, ok.data.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: ok.data.temporary_password, new_password: 'ContadorNova2026x' });
  const tok = await h.login(email, 'ContadorNova2026x');
  assert.equal((await api(tok, 'GET', '/api/accountant/me')).data.accountant.code, r.code);
  assert.equal((await api(tok, 'GET', '/api/reseller/dashboard')).status, 200, 'usa o painel de comissões');
  assert.equal((await api(null, 'GET', `/api/public/ref/${r.code}`)).data.kind, 'accountant');

  const plans = (await api(admin, 'GET', '/api/master/plans')).data;
  const su = await api(null, 'POST', '/api/public/signup', { company: { legal_name: 'Loja Indicada LTDA', trade_name: 'Loja Indicada' }, owner: { name: 'Dona', email: `dona_${Date.now()}@loja.com`, password: 'SenhaForte2026xy' },
    plan_id: plans.find((p) => p.name === 'START').id, ref: r.code, accept_terms: true });
  assert.equal(su.status, 201, JSON.stringify(su.data));
  const cl = (await api(tok, 'GET', '/api/accountant/clients')).data.clients;
  assert.equal(cl.length, 1); assert.equal(cl[0].source, 'referral');
  const pay = (await db.query("SELECT id FROM subscription_payments WHERE company_id=$1 AND status='pending'", [su.data.company_id])).rows[0];
  await api(admin, 'POST', `/api/master/payments/${pay.id}/confirm`, { method: 'pix' });
  assert.ok(Number((await db.query('SELECT count(*) AS n FROM commissions WHERE reseller_id=$1', [r.id])).rows[0].n) >= 1, 'comissão do contador');
});
