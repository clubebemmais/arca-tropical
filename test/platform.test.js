const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const crypto = require('crypto');
const h = require('./helpers');
const { api, db } = h;
const { outbox } = require('../src/lib/mailer');
const billing = require('../src/services/billing');

let admin;
before(async () => { await h.setup(); });
after(async () => { await h.teardown(); });

// ---------------- AUTENTICACAO ----------------
test('admin: senha inicial vem do ambiente, é hash e exige troca + 2FA', async () => {
  const row = (await db.query('SELECT password_hash, must_change_password FROM users WHERE email=$1', [h.ADMIN_EMAIL])).rows[0];
  assert.ok(row.password_hash.startsWith('$2'), 'senha com bcrypt');
  assert.notEqual(row.password_hash, process.env.ADMIN_INITIAL_PASSWORD);
  assert.equal(row.must_change_password, true);

  const t = await h.login(h.ADMIN_EMAIL, process.env.ADMIN_INITIAL_PASSWORD);
  let r = await api(t, 'GET', '/api/master/dashboard');
  assert.equal(r.status, 403);
  assert.equal(r.data.details.code, 'PASSWORD_CHANGE_REQUIRED');

  admin = await h.adminToken();
  r = await api(admin, 'GET', '/api/master/dashboard');
  assert.equal(r.status, 200);
  assert.ok('mrr' in r.data && 'counts' in r.data);
});

test('login: senha errada é registrada e bloqueia após 5 tentativas', async () => {
  const { email } = await h.createStore(admin);
  for (let i = 0; i < 5; i++) assert.equal((await api(null, 'POST', '/api/auth/login', { email, password: 'errada' })).status, 401);
  const r = await api(null, 'POST', '/api/auth/login', { email, password: 'SenhaLoja2026x' });
  assert.equal(r.status, 429);
  const logs = (await db.query('SELECT count(*) AS n FROM access_logs WHERE email=$1 AND NOT success', [email])).rows[0].n;
  assert.ok(logs >= 6);
});

test('2FA: sem código a sessão não acessa nada', async () => {
  const t = await h.login(h.ADMIN_EMAIL, h.ADMIN_PASSWORD);
  assert.equal((await api(t, 'GET', '/api/master/companies')).status, 401);
  assert.equal((await api(t, 'POST', '/api/auth/mfa', { code: '000000' })).status, 401);
});

test('recuperação de senha por token de uso único e revogação de sessões', async () => {
  const { email, token } = await h.createStore(admin);
  outbox.length = 0;
  const r = await api(null, 'POST', '/api/auth/forgot-password', { email });
  assert.equal(r.status, 200);
  const tok = outbox.at(-1).text.match(/token=([\w-]+)/)[1];
  assert.equal((await api(null, 'POST', '/api/auth/reset-password', { token: tok, new_password: 'RecuperadaSenha9' })).status, 200);
  assert.equal((await api(null, 'POST', '/api/auth/reset-password', { token: tok, new_password: 'OutraSenha99X' })).status, 400, 'token não reutilizável');
  assert.equal((await api(token, 'GET', '/api/store/dashboard')).status, 401, 'sessão antiga revogada');
  await h.login(email, 'RecuperadaSenha9');
  // e-mail inexistente responde igual (sem enumeração)
  assert.equal((await api(null, 'POST', '/api/auth/forgot-password', { email: 'naoexiste@x.com' })).status, 200);
});

// ---------------- PLANOS ----------------
test('planos: criar, editar, impedir exclusão com assinaturas', async () => {
  const p = await api(admin, 'POST', '/api/master/plans', { name: 'MINI', price_monthly: 19.9, max_branches: 1, max_users: 1, modules: ['sales'] });
  assert.equal(p.status, 201);
  const start = (await api(admin, 'GET', '/api/master/plans')).data.find((x) => x.name === 'START');
  assert.equal((await api(admin, 'DELETE', `/api/master/plans/${start.id}`)).status, 400);
  assert.equal((await api(admin, 'DELETE', `/api/master/plans/${p.data.id}`)).status, 200);
});

// ---------------- ISOLAMENTO ----------------
test('isolamento: uma empresa nunca acessa dados de outra', async () => {
  const a = await h.createStore(admin);
  const b = await h.createStore(admin);
  const pb = await api(b.token, 'POST', '/api/store/products', { name: 'Produto B', price: 10, barcode: '789000' });
  assert.equal(pb.status, 201);
  assert.equal((await api(a.token, 'GET', `/api/store/products/${pb.data.id}`)).status, 404);
  assert.equal((await api(a.token, 'PUT', `/api/store/products/${pb.data.id}`, { name: 'hack', price: 1 })).status, 404);
  const listA = (await api(a.token, 'GET', '/api/store/products')).data;
  assert.ok(!listA.some((p) => p.id === pb.data.id));
  // mesmo código de barras permitido em empresas diferentes
  assert.equal((await api(a.token, 'POST', '/api/store/products', { name: 'Produto A', price: 5, barcode: '789000' })).status, 201);
  // venda usando produto de outra empresa é recusada
  await api(a.token, 'POST', '/api/store/cash/open', { opening_amount: 0 });
  const s = await api(a.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: pb.data.id, quantity: 1 }], payments: [{ method: 'cash', amount: 10 }] });
  assert.equal(s.status, 400);
  // loja não acessa painel master nem revendedor
  assert.equal((await api(a.token, 'GET', '/api/master/companies')).status, 403);
  assert.equal((await api(a.token, 'GET', '/api/reseller/dashboard')).status, 403);
});

// ---------------- LIMITES DE PLANO ----------------
test('limites do plano START: 2 usuários e 1 loja; módulos bloqueados', async () => {
  const s = await h.createStore(admin, { plan: 'START' });
  const u1 = await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa 1', email: `cx1${Date.now()}@l.com`, role: 'cashier' });
  assert.equal(u1.status, 201);
  const u2 = await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa 2', email: `cx2${Date.now()}@l.com`, role: 'cashier' });
  assert.equal(u2.status, 403);
  assert.equal(u2.data.details.code, 'PLAN_LIMIT');
  assert.equal((await api(s.token, 'POST', '/api/store/branches', { name: 'Filial 2' })).status, 403);
  assert.equal((await api(s.token, 'GET', '/api/store/finance/payables')).status, 403);
  // upgrade libera
  const pro = (await api(admin, 'GET', '/api/master/plans')).data.find((p) => p.name === 'PROFISSIONAL');
  assert.equal((await api(admin, 'PUT', `/api/master/companies/${s.companyId}/plan`, { plan_id: pro.id })).status, 200);
  assert.equal((await api(s.token, 'POST', '/api/store/branches', { name: 'Filial 2' })).status, 201);
  assert.equal((await api(s.token, 'GET', '/api/store/finance/payables')).status, 200);
});

// ---------------- PDV / CAIXA / ESTOQUE ----------------
test('PDV: venda, troco, idempotência, estoque, cancelamento e fechamento do caixa', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Café 500g', price: 18.5, cost: 11, initial_stock: 10, barcode: '7891' })).data;
  const sale0 = await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 20 }] });
  assert.equal(sale0.status, 409, JSON.stringify(sale0.data));

  const cash = (await api(s.token, 'POST', '/api/store/cash/open', { opening_amount: 100 })).data;
  const id = h.uuid();
  const body = { client_uuid: id, items: [{ product_id: p.id, quantity: 2 }], payments: [{ method: 'cash', amount: 50 }] };
  const sale = await api(s.token, 'POST', '/api/store/sales', body);
  assert.equal(sale.status, 201);
  assert.equal(sale.data.total, 37);
  assert.equal(sale.data.change, 13);
  // reenvio da fila offline nao duplica
  const again = await api(s.token, 'POST', '/api/store/sales', body);
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.id, sale.data.id);
  // envio simultaneo tambem nao duplica
  const par = { ...body, client_uuid: h.uuid() };
  const [x, y] = await Promise.all([api(s.token, 'POST', '/api/store/sales', par), api(s.token, 'POST', '/api/store/sales', par)]);
  assert.equal(x.data.id, y.data.id);
  assert.equal((await db.query('SELECT count(*) AS n FROM sales WHERE company_id=$1', [s.companyId])).rows[0].n, 2);

  let prod = (await api(s.token, 'GET', `/api/store/products/${p.id}`)).data;
  assert.equal(prod.stock[0].quantity, 6);
  // preço vem do banco, não do cliente
  assert.equal((await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'pix', amount: 1 }] })).status, 400);
  // estoque insuficiente
  assert.equal((await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 99 }], payments: [{ method: 'pix', amount: 1831.5 }] })).status, 409);
  // pagamento misto
  const mixed = await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'pix', amount: 10 }, { method: 'credit', amount: 8.5, installments: 2 }] });
  assert.equal(mixed.status, 201);

  // cancelamento devolve estoque e estorna caixa
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${sale.data.id}/cancel`, { reason: 'Cliente desistiu' })).status, 200);
  prod = (await api(s.token, 'GET', `/api/store/products/${p.id}`)).data;
  assert.equal(prod.stock[0].quantity, 7); // 10 - 2 - 2 - 1 + 2 devolvidos
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${sale.data.id}/cancel`, { reason: 'de novo' })).status, 400);

  // sangria e suprimento
  assert.equal((await api(s.token, 'POST', `/api/store/cash/${cash.id}/movement`, { kind: 'supply', amount: 20 })).status, 201);
  assert.equal((await api(s.token, 'POST', `/api/store/cash/${cash.id}/movement`, { kind: 'withdrawal', amount: 30 })).status, 201);
  const cur = (await api(s.token, 'GET', '/api/store/cash/current')).data;
  // 100 abertura + 37 venda(cash 50-13) + 37 (venda paralela) - 37 cancelada + 20 - 30
  assert.equal(cur.expected_cash, 127);
  const closed = await api(s.token, 'POST', `/api/store/cash/${cash.id}/close`, { closing_amount: 125 });
  assert.equal(closed.data.difference, -2);
});

test('permissões: operador de caixa precisa de autorização para desconto e cancelamento', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Arroz', price: 25, initial_stock: 50 })).data;
  const em = `op${Date.now()}@l.com`;
  const op = (await api(s.token, 'POST', '/api/store/staff', { name: 'Operador', email: em, role: 'cashier' })).data;
  let t = await h.login(em, op.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'OperadorSenha1' });
  t = await h.login(em, 'OperadorSenha1');

  assert.equal((await api(t, 'POST', '/api/store/cash/open', { opening_amount: 0 })).status, 201);
  const noAuth = await api(t, 'POST', '/api/store/sales', { client_uuid: h.uuid(), discount: 5, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'pix', amount: 20 }] });
  assert.equal(noAuth.status, 403);
  assert.equal(noAuth.data.details.code, 'AUTH_REQUIRED');
  const withAuth = await api(t, 'POST', '/api/store/sales', { client_uuid: h.uuid(), discount: 5, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'pix', amount: 20 }], authorization: { email: s.email, password: 'SenhaLoja2026x' } });
  assert.equal(withAuth.status, 201);
  assert.equal(withAuth.data.total, 20);
  assert.equal((await api(t, 'POST', `/api/store/sales/${withAuth.data.id}/cancel`, { reason: 'erro' })).status, 403);
  assert.equal((await api(t, 'GET', '/api/store/dashboard')).data.finance, null, 'sem acesso ao financeiro');
  assert.equal((await api(t, 'GET', '/api/store/staff')).status, 403);
  assert.equal((await api(t, 'POST', '/api/store/products', { name: 'x', price: 1 })).status, 403);
});

test('credário respeita limite e gera contas a receber; compras geram contas a pagar; DRE', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Tênis', price: 200, cost: 120, initial_stock: 5 })).data;
  const c = (await api(s.token, 'POST', '/api/store/customers', { name: 'Maria', document: '123.456.789-00', credit_limit: 300 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  const ok = await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), customer_id: c.id, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'store_credit', amount: 200, installments: 3 }] });
  assert.equal(ok.status, 201);
  const rec = (await api(s.token, 'GET', '/api/store/finance/receivables')).data;
  assert.equal(rec.length, 3);
  assert.equal(Math.round(rec.reduce((t, r) => t + r.amount, 0) * 100) / 100, 200);
  const over = await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), customer_id: c.id, items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'store_credit', amount: 200 }] });
  assert.equal(over.status, 400, 'limite de crédito');

  const sup = (await api(s.token, 'POST', '/api/store/suppliers', { name: 'Distribuidora X', document: '11.111.111/0001-11' })).data;
  const pur = (await api(s.token, 'POST', '/api/store/purchases', { supplier_id: sup.id, items: [{ product_id: p.id, quantity: 10, unit_cost: 110 }] })).data;
  assert.equal((await api(s.token, 'POST', `/api/store/purchases/${pur.id}/receive`, { due_date: '2027-01-10', installments: 2 })).status, 200);
  const pay = (await api(s.token, 'GET', '/api/store/finance/payables')).data;
  assert.equal(pay.length, 2);
  const prod = (await api(s.token, 'GET', `/api/store/products/${p.id}`)).data;
  assert.equal(prod.stock[0].quantity, 14);
  assert.equal(prod.cost, 110);
  await api(s.token, 'POST', `/api/store/finance/receivables/${rec[0].id}/receive`);
  await api(s.token, 'POST', '/api/store/finance/transactions', { kind: 'expense', category: 'Aluguel', description: 'Aluguel loja', amount: 50 });
  const dre = (await api(s.token, 'GET', '/api/store/finance/dre')).data;
  assert.equal(dre.net_revenue, 200);
  assert.equal(dre.cogs, 120);
  assert.equal(dre.net_result, 30);
  const xlsx = await api(s.token, 'GET', '/api/store/reports/products?format=xlsx');
  assert.equal(xlsx.status, 200);
  assert.ok(xlsx.data.subarray(0, 2).toString() === 'PK', 'arquivo xlsx');
});

test('importação e exportação de produtos por Excel', async () => {
  const s = await h.createStore(admin);
  await api(s.token, 'POST', '/api/store/products', { name: 'Original', price: 10, sku: 'SKU-1' });
  const exp = await api(s.token, 'GET', '/api/store/products-export.xlsx');
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(exp.data);
  const ws = wb.worksheets[0];
  ws.getRow(2).getCell(7).value = 12.5; // preço
  ws.addRow(['Novo Produto', 'C2', '7899', 'SKU-2', 'UN', 3, 7.9, 1, null, null, null, null, 15]);
  const buf = await wb.xlsx.writeBuffer();
  const imp = await api(s.token, 'POST', '/api/store/products-import', Buffer.from(buf), true);
  assert.equal(imp.status, 200, JSON.stringify(imp.data));
  assert.deepEqual([imp.data.created, imp.data.updated, imp.data.errors.length], [1, 1, 0]);
  const list = (await api(s.token, 'GET', '/api/store/products')).data;
  assert.equal(list.find((p) => p.sku === 'SKU-1').price, 12.5);
  assert.equal(list.find((p) => p.sku === 'SKU-2').stock, 15);
});

// ---------------- ASSINATURAS ----------------
test('assinatura: atraso, tolerância, suspensão em modo leitura, exportação e reativação sem perda de dados', async () => {
  const s = await h.createStore(admin);
  await api(s.token, 'POST', '/api/store/products', { name: 'Produto preservado', price: 9 });
  const end = (await db.query("SELECT current_period_end FROM subscriptions WHERE company_id=$1 AND status='active'", [s.companyId])).rows[0].current_period_end;

  let sum = await billing.runDailyJob(billing.addDays(end, -3));
  assert.ok(sum.expiring >= 1);
  sum = await billing.runDailyJob(billing.addDays(end, 1));
  assert.equal((await db.query('SELECT status FROM companies WHERE id=$1', [s.companyId])).rows[0].status, 'overdue');
  assert.equal((await api(s.token, 'POST', '/api/store/products', { name: 'ainda opera na tolerância', price: 1 })).status, 201);

  await billing.runDailyJob(billing.addDays(end, 7)); // tolerancia padrao 5 dias
  assert.equal((await db.query('SELECT status FROM companies WHERE id=$1', [s.companyId])).rows[0].status, 'suspended');
  const w = await api(s.token, 'POST', '/api/store/products', { name: 'bloqueado', price: 1 });
  assert.equal(w.status, 402);
  const list = await api(s.token, 'GET', '/api/store/products');
  assert.equal(list.status, 200);
  assert.ok(list.data.some((p) => p.name === 'Produto preservado'), 'dados preservados');
  const ex = await api(s.token, 'GET', '/api/store/export');
  assert.equal(ex.status, 200);
  assert.ok(ex.data.tables.products.length >= 2);

  const pend = (await db.query("SELECT id FROM subscription_payments WHERE company_id=$1 AND status='pending'", [s.companyId])).rows[0];
  assert.ok(pend, 'cobrança do novo período gerada');
  assert.equal((await api(admin, 'POST', `/api/master/payments/${pend.id}/confirm`, { method: 'pix' })).status, 200);
  assert.equal((await api(s.token, 'POST', '/api/store/products', { name: 'voltou', price: 1 })).status, 201);
  const audits = (await db.query("SELECT action FROM audit_logs WHERE company_id=$1", [s.companyId])).rows.map((r) => r.action);
  assert.ok(audits.includes('subscription.suspended') && audits.includes('subscription.payment_confirmed'));
});

test('admin: bloquear empresa revoga sessões; cancelar não apaga dados', async () => {
  const s = await h.createStore(admin);
  await api(s.token, 'POST', '/api/store/customers', { name: 'Cliente fiel' });
  assert.equal((await api(admin, 'POST', `/api/master/companies/${s.companyId}/status`, { action: 'block' })).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/store/dashboard')).status, 401);
  assert.equal((await api(null, 'POST', '/api/auth/login', { email: s.email, password: 'SenhaLoja2026x' })).status, 403);
  await api(admin, 'POST', `/api/master/companies/${s.companyId}/status`, { action: 'cancel' });
  const n = (await db.query('SELECT count(*) AS n FROM customers WHERE company_id=$1', [s.companyId])).rows[0].n;
  assert.equal(n, 1);
  assert.equal((await api(admin, 'POST', `/api/master/companies/${s.companyId}/anonymize`, { confirm: 'EXCLUIR' })).status, 400, 'retenção de 90 dias');
});

// ---------------- REVENDEDORES E COMISSOES ----------------
test('revenda: comissões automáticas, liberação, saque aprovado e estorno', async () => {
  const parent = (await api(admin, 'POST', '/api/master/resellers', { full_name: 'Ana Líder', document: '111.111.111-11', email: `ana${Date.now()}@r.com`, pix_key: 'ana@pix' })).data;
  const remail = `bruno${Date.now()}@r.com`;
  const r = await api(admin, 'POST', '/api/master/resellers', { full_name: 'Bruno Vendedor', document: '222.222.222-22', email: remail, pix_key: 'bruno@pix', parent_reseller_id: parent.reseller.id });
  assert.equal(r.status, 201);
  let rt = await h.login(remail, r.data.temporary_password);
  await api(rt, 'POST', '/api/auth/change-password', { current_password: r.data.temporary_password, new_password: 'RevendaSenha1' });
  rt = await h.login(remail, 'RevendaSenha1');

  const plans = (await api(rt, 'GET', '/api/reseller/plans')).data;
  const premium = plans.find((p) => p.name === 'PREMIUM');
  const c = await api(rt, 'POST', '/api/reseller/clients', {
    company: { legal_name: 'Mercado Bom LTDA', trade_name: 'Mercado Bom' }, owner: { name: 'Carlos', email: `carlos${Date.now()}@m.com` }, subscription: { plan_id: premium.id },
  });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const pay = (await db.query("SELECT id, amount FROM subscription_payments WHERE company_id=$1", [c.data.company.id])).rows[0];

  // sem confirmação, sem comissão
  assert.equal((await api(rt, 'GET', '/api/reseller/commissions')).data.length, 0);
  const conf = await api(admin, 'POST', `/api/master/payments/${pay.id}/confirm`, { method: 'pix' });
  assert.equal(conf.status, 200);
  assert.equal((await api(admin, 'POST', `/api/master/payments/${pay.id}/confirm`, {})).data.already, true, 'confirmação idempotente');
  const comm = (await api(rt, 'GET', '/api/reseller/commissions')).data;
  assert.equal(comm.length, 1);
  assert.equal(comm[0].kind, 'first_sale');
  assert.equal(comm[0].amount, Math.round(149.9 * 30) / 100);
  const ref = (await db.query("SELECT amount FROM commissions WHERE reseller_id=$1 AND kind='referral'", [parent.reseller.id])).rows[0];
  assert.equal(ref.amount, Math.round(149.9 * 5) / 100, '5% de indicação para o revendedor pai');

  // isolamento entre revendedores
  const other = await h.createStore(admin);
  const myClients = (await api(rt, 'GET', '/api/reseller/clients')).data;
  assert.ok(!myClients.some((x) => x.id === other.companyId));

  // regra configurável: saque mínimo de R$ 10
  const rules = (await api(admin, 'GET', '/api/master/commission-rules')).data;
  assert.equal((await api(admin, 'PUT', '/api/master/commission-rules', { ...rules, min_withdrawal: 10 })).status, 200);
  // saque antes da liberação: saldo zero
  assert.equal((await api(rt, 'POST', '/api/reseller/withdrawals')).status, 400);
  await billing.runDailyJob(billing.addDays(billing.today(), 31));
  const ctr = await api(rt, 'POST', '/api/reseller/withdrawals');
  assert.equal(ctr.status, 400); assert.equal(ctr.data.details.code, 'CONTRACT_REQUIRED', 'saque exige o termo de parceria aceito');
  const ctx = (await api(rt, 'GET', '/api/reseller/contract')).data;
  assert.equal((await api(rt, 'POST', '/api/reseller/contract/accept', { agree: true, version: ctx.version })).status, 200);
  const dash = (await api(rt, 'GET', '/api/reseller/dashboard')).data;
  assert.equal(dash.commissions.available, comm[0].amount);
  const wd = await api(rt, 'POST', '/api/reseller/withdrawals');
  assert.equal(wd.status, 201);
  assert.equal((await api(rt, 'POST', '/api/reseller/withdrawals')).status, 409, 'um saque por vez');
  assert.equal((await api(admin, 'POST', `/api/master/withdrawals/${wd.data.id}/decide`, { decision: 'approve' })).status, 200);
  assert.equal((await api(admin, 'POST', `/api/master/withdrawals/${wd.data.id}/decide`, { decision: 'paid' })).status, 200);

  // estorno após pagamento gera débito; comissão do pai (não paga) é revertida
  assert.equal((await api(admin, 'POST', `/api/master/payments/${pay.id}/reverse`, { reason: 'refund' })).status, 200);
  const cb = (await db.query("SELECT amount FROM commissions WHERE subscription_payment_id=$1 AND kind='chargeback'", [pay.id])).rows[0];
  assert.equal(cb.amount, -comm[0].amount);
  assert.equal((await db.query("SELECT status FROM commissions WHERE reseller_id=$1 AND kind='referral'", [parent.reseller.id])).rows[0].status, 'reversed');
});

// ---------------- BACKUP ----------------
test('backup: completo verificado, detecção de adulteração, backup e restauração por empresa', async () => {
  fs.rmSync(process.env.BACKUP_DIR, { recursive: true, force: true });
  const full = await api(admin, 'POST', '/api/master/backups', { kind: 'manual' });
  assert.equal(full.status, 201, JSON.stringify(full.data));
  assert.equal(full.data.status, 'verified');
  const row = (await db.query('SELECT * FROM backups WHERE id=$1', [full.data.id])).rows[0];
  assert.ok(fs.readFileSync(row.file_path).subarray(0, 8).toString() === 'ARCAENC1', 'criptografado');

  // adulteração detectada
  const tampered = (await api(admin, 'POST', '/api/master/backups', { kind: 'manual' })).data;
  const trow = (await db.query('SELECT * FROM backups WHERE id=$1', [tampered.id])).rows[0];
  const buf = fs.readFileSync(trow.file_path); buf[buf.length - 5] ^= 0xff; fs.writeFileSync(trow.file_path, buf);
  const v = await api(admin, 'POST', `/api/master/backups/${tampered.id}/verify`);
  assert.equal(v.data.ok, false);

  // empresa: backup, alteração, restauração com confirmação
  const s = await h.createStore(admin);
  await api(s.token, 'POST', '/api/store/products', { name: 'Antes do backup', price: 5 });
  const cb = (await api(admin, 'POST', '/api/master/backups', { kind: 'company', company_id: s.companyId })).data;
  assert.equal(cb.status, 'verified');
  await api(s.token, 'POST', '/api/store/products', { name: 'Depois do backup', price: 6 });
  assert.equal((await api(admin, 'POST', `/api/master/backups/${cb.id}/restore-company`, { confirm: 'sim' })).status, 400, 'exige confirmação');
  const rest = await api(admin, 'POST', `/api/master/backups/${cb.id}/restore-company`, { confirm: 'RESTAURAR' });
  assert.equal(rest.status, 200, JSON.stringify(rest.data));
  assert.ok(rest.data.safety_backup_id, 'backup de segurança antes de sobrescrever');
  const names = (await api(s.token, 'GET', '/api/store/products')).data.map((p) => p.name);
  assert.deepEqual(names, ['Antes do backup']);
  const dash = (await api(admin, 'GET', '/api/master/backups')).data;
  assert.ok(dash.last && dash.stored_count >= 2);
});

// ---------------- PUBLICO ----------------
test('contratação pública com teste grátis, indicação e consentimento', async () => {
  const plans = (await api(null, 'GET', '/api/public/plans')).data;
  assert.equal(plans.length, 3);
  const email = `auto${Date.now()}@loja.com`;
  const bad = await api(null, 'POST', '/api/public/signup', { company: { legal_name: 'Auto LTDA', trade_name: 'Auto' }, owner: { name: 'Zé', email, password: 'SenhaForte123' }, plan_id: plans[0].id });
  assert.equal(bad.status, 400, 'aceite dos termos obrigatório');
  const r = await api(null, 'POST', '/api/public/signup', { company: { legal_name: 'Auto LTDA', trade_name: 'Auto' }, owner: { name: 'Zé', email, password: 'SenhaForte123' }, plan_id: plans[0].id, accept_terms: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.subscription_status, 'trial');
  const t = await h.login(email, 'SenhaForte123');
  assert.equal((await api(t, 'GET', '/api/store/dashboard')).status, 200);
  assert.equal((await api(t, 'POST', '/api/store/products', { name: 'Em teste', price: 3 })).status, 201);
});

test('webhook de pagamento exige assinatura HMAC', async () => {
  process.env.PAYMENT_WEBHOOK_SECRET = 'whsec';
  const s = await h.createStore(admin);
  await api(admin, 'POST', `/api/master/companies/${s.companyId}/renew`, {});
  const pend = (await db.query("SELECT id FROM subscription_payments WHERE company_id=$1 AND status='pending'", [s.companyId])).rows[0];
  const body = JSON.stringify({ payment_id: pend.id, status: 'confirmed', gateway_ref: 'gw-1' });
  const no = await h.signedPost('/api/webhooks/payments', body, 'x'.repeat(64));
  assert.equal(no.status, 401);
  const ok = await h.signedPost('/api/webhooks/payments', body, crypto.createHmac('sha256', 'whsec').update(body).digest('hex'));
  assert.equal(ok.status, 200);
  assert.equal((await db.query('SELECT status FROM subscription_payments WHERE id=$1', [pend.id])).rows[0].status, 'confirmed');
});

// ---------------- MERCADO PAGO ----------------
test('Mercado Pago: link de pagamento, webhook assinado, confirmação automática e idempotência', async () => {
  process.env.MP_ACCESS_TOKEN = 'APP_USR-teste';
  process.env.MP_WEBHOOK_SECRET = 'mp-segredo';
  process.env.MP_API_URL = 'https://mp.simulado';
  const realFetch = global.fetch;
  const mpPayments = {};
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    if (!String(url).startsWith('https://mp.simulado')) return realFetch(url, opts);
    calls.push({ url: String(url), method: opts.method, body: opts.body && JSON.parse(opts.body), idem: opts.headers?.['X-Idempotency-Key'] });
    const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(url).endsWith('/checkout/preferences')) return json({ id: 'pref-1', init_point: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' });
    const m = String(url).match(/\/v1\/payments\/(\w+)$/);
    if (m) return json(mpPayments[m[1]]);
    return new Response('{}', { status: 404 });
  };
  try {
    const s = await h.createStore(admin);
    await api(admin, 'POST', `/api/master/companies/${s.companyId}/renew`, {});
    const pend = (await db.query("SELECT id, amount FROM subscription_payments WHERE company_id=$1 AND status='pending'", [s.companyId])).rows[0];

    const ck = await api(s.token, 'POST', `/api/store/subscription/payments/${pend.id}/checkout`);
    assert.equal(ck.status, 200, JSON.stringify(ck.data));
    assert.match(ck.data.url, /mercadopago/);
    const prefCall = calls.find((c) => c.url.endsWith('/checkout/preferences'));
    assert.equal(prefCall.body.external_reference, `sp:${pend.id}`);
    assert.equal(prefCall.body.items[0].unit_price, pend.amount);
    assert.ok(prefCall.idem, 'chave de idempotência enviada');
    // outra empresa não gera link da cobrança alheia
    const other = await h.createStore(admin);
    assert.equal((await api(other.token, 'POST', `/api/store/subscription/payments/${pend.id}/checkout`)).status, 404);

    mpPayments['9001'] = { id: 9001, status: 'approved', external_reference: `sp:${pend.id}`, transaction_amount: pend.amount, currency_id: 'BRL', payment_type_id: 'bank_transfer' };
    const body = JSON.stringify({ type: 'payment', data: { id: '9001' } });
    const send = (sig) => fetch(`${h.base()}/api/webhooks/mercadopago?data.id=9001&type=payment`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-1', 'x-signature': sig }, body });
    const ts = String(Date.now());
    const v1 = crypto.createHmac('sha256', 'mp-segredo').update(`id:9001;request-id:req-1;ts:${ts};`).digest('hex');
    assert.equal((await send(`ts=${ts},v1=${'0'.repeat(64)}`)).status, 401, 'assinatura inválida recusada');
    assert.equal((await send(`ts=${ts},v1=${v1}`)).status, 200);
    assert.equal((await send(`ts=${ts},v1=${v1}`)).status, 200, 'aviso repetido');
    let st;
    for (let i = 0; i < 40; i++) { st = (await db.query('SELECT status, gateway_ref FROM subscription_payments WHERE id=$1', [pend.id])).rows[0]; if (st.status === 'confirmed') break; await new Promise((r) => setTimeout(r, 50)); }
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(st.status, 'confirmed');
    assert.equal(st.gateway_ref, 'mp:9001');
    const n = (await db.query("SELECT count(*) AS n FROM audit_logs WHERE action='subscription.payment_confirmed' AND entity_id=$1", [String(pend.id)])).rows[0].n;
    assert.equal(n, 1, 'confirmado uma única vez');

    // valor menor que a cobrança é ignorado
    await api(admin, 'POST', `/api/master/companies/${s.companyId}/renew`, {});
    const p2 = (await db.query("SELECT id, amount FROM subscription_payments WHERE company_id=$1 AND status='pending'", [s.companyId])).rows[0];
    const mp = require('../src/services/mercadopago');
    const r = await mp.applyMpPayment({ id: 9002, status: 'approved', external_reference: `sp:${p2.id}`, transaction_amount: 1, currency_id: 'BRL' });
    assert.ok(r.ignored);

    // Pix direto na fatura: QR Code, consulta de status e baixa automatica
    const pixCalls = [];
    const prevFetch = global.fetch;
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u === 'https://mp.simulado/v1/payments' && opts.method === 'POST') { pixCalls.push(JSON.parse(opts.body)); return new Response(JSON.stringify({ id: 9100, status: 'pending', point_of_interaction: { transaction_data: { qr_code: '00020126PIXCOPIAECOLA', qr_code_base64: 'iVBORw0KGgo=' } } }), { status: 201, headers: { 'content-type': 'application/json' } }); }
      if (u.startsWith('https://mp.simulado/v1/payments/search')) return new Response(JSON.stringify({ results: pixCalls.length ? [{ id: 9100, status: 'approved', external_reference: `sp:${p2.id}`, transaction_amount: p2.amount, currency_id: 'BRL', payment_type_id: 'bank_transfer' }] : [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return prevFetch(url, opts);
    };
    const px = await api(s.token, 'POST', `/api/store/subscription/payments/${p2.id}/pix`);
    assert.equal(px.status, 200, JSON.stringify(px.data));
    assert.equal(px.data.qr_code, '00020126PIXCOPIAECOLA');
    assert.equal(pixCalls[0].payment_method_id, 'pix'); assert.equal(pixCalls[0].external_reference, `sp:${p2.id}`); assert.equal(pixCalls[0].transaction_amount, p2.amount);
    assert.equal((await api(s.token, 'POST', `/api/store/subscription/payments/${p2.id}/pix`)).data.qr_code, '00020126PIXCOPIAECOLA');
    assert.equal(pixCalls.length, 1, 'reaproveita o QR válido');
    assert.equal((await api(other.token, 'POST', `/api/store/subscription/payments/${p2.id}/pix`)).status, 404, 'isolamento');
    const stt = await api(s.token, 'GET', `/api/store/subscription/payments/${p2.id}/status`);
    assert.equal(stt.data.status, 'confirmed', 'baixa automática ao consultar o status');
  } finally {
    global.fetch = realFetch;
    delete process.env.MP_ACCESS_TOKEN; delete process.env.MP_WEBHOOK_SECRET;
  }
});

test('integrações: chaves salvas criptografadas e nunca devolvidas', async () => {
  const r = await api(admin, 'PUT', '/api/master/integrations', { mp_access_token: 'APP_USR-123-abc', smtp_host: 'smtp.hostinger.com', smtp_pass: 'SenhaSmtp#1', r2_bucket: 'arca-backups' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.mp_access_token, true);
  assert.equal(r.data.smtp_pass, true);
  assert.equal(r.data.smtp_host, 'smtp.hostinger.com');
  const raw = (await db.query("SELECT value::text AS v FROM system_settings WHERE key='integrations'")).rows[0].v;
  assert.ok(!raw.includes('APP_USR-123') && !raw.includes('SenhaSmtp'), 'segredos não ficam em texto puro');
  // salvar de novo com campo secreto vazio mantém o valor
  await api(admin, 'PUT', '/api/master/integrations', { mp_access_token: '', smtp_port: '465' });
  assert.equal((await api(admin, 'GET', '/api/master/integrations')).data.mp_access_token, true);
  assert.equal((await api(admin, 'PUT', '/api/master/integrations', { mp_access_token: 'token-errado' })).status, 400);
  const lojista = await h.createStore(admin);
  assert.equal((await api(lojista.token, 'GET', '/api/master/integrations')).status, 403);
  await db.query("DELETE FROM system_settings WHERE key='integrations'");
  await require('../src/lib/integrations').load(true);
});

test('loja de aplicativos: catálogo, solicitação, isolamento e ativação pelo admin', async () => {
  const s = await h.createStore(admin);
  const apps = (await api(s.token, 'GET', '/api/store/apps')).data;
  assert.equal(apps.length, 29);
  assert.deepEqual([...new Set(apps.map((a) => a.category))].sort(), ['cadastro', 'financeiro', 'vendas']);
  const shopee = apps.find((a) => a.name === 'Shopee');
  assert.ok(shopee.third_party_support && shopee.tags.includes('Loja Virtual'));
  const r = await api(s.token, 'POST', `/api/store/apps/${shopee.id}/request`, { contact_name: 'Dono', contact_phone: '11999990000', notes: 'sincronizar estoque' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await api(s.token, 'POST', `/api/store/apps/${shopee.id}/request`, { contact_name: 'Dono', contact_phone: '11999990000' })).status, 409, 'sem duplicar');
  const other = await h.createStore(admin);
  assert.equal((await api(other.token, 'GET', '/api/store/apps')).data.find((a) => a.id === shopee.id).request_status, null, 'outra loja não vê o pedido');
  assert.equal((await api(other.token, 'POST', `/api/store/apps/requests/${r.data.id}/cancel`)).status, 400);
  const reqs = (await api(admin, 'GET', '/api/master/app-requests')).data;
  const mine = reqs.find((x) => x.id === r.data.id);
  assert.equal(mine.app, 'Shopee');
  assert.equal((await api(admin, 'POST', `/api/master/app-requests/${mine.id}/status`, { status: 'active', admin_notes: 'Conectado' })).status, 200);
  assert.equal((await api(s.token, 'GET', '/api/store/apps')).data.find((a) => a.id === shopee.id).request_status, 'active');
  const notes = (await api(s.token, 'GET', '/api/store/notifications')).data;
  assert.ok(notes.some((n) => n.title.includes('Shopee')));
  assert.equal((await api(null, 'GET', '/api/public/apps')).data.length, 29);
});

test('PDV: item avulso com descrição e valor livre (autorização, estoque, comprovante, cancelamento)', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Refri', price: 8, initial_stock: 10 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  // dono pode lancar direto
  const sale = await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 1 }, { description: 'Serviço de embalagem', unit_price: 3.5, quantity: 2 }], payments: [{ method: 'cash', amount: 20 }] });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.equal(sale.data.total, 15);
  assert.equal(sale.data.change, 5);
  assert.ok(sale.data.items.some((i) => i.name === 'Serviço de embalagem (avulso)' && i.product_id === null));
  assert.equal((await api(s.token, 'GET', `/api/store/products/${p.id}`)).data.stock[0].quantity, 9, 'avulso não mexe no estoque');
  // operador de caixa precisa de autorizacao
  const em = `cx${Date.now()}@l.com`;
  const op = (await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa', email: em, role: 'cashier' })).data;
  let t = await h.login(em, op.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'CaixaSenha2026' });
  t = await h.login(em, 'CaixaSenha2026');
  const body = { client_uuid: h.uuid(), items: [{ description: 'Peça sem código', unit_price: 12, quantity: 1 }], payments: [{ method: 'pix', amount: 12 }] };
  const no = await api(t, 'POST', '/api/store/sales', body);
  assert.equal(no.status, 403); assert.equal(no.data.details.code, 'AUTH_REQUIRED');
  const yes = await api(t, 'POST', '/api/store/sales', { ...body, authorization: { email: s.email, password: 'SenhaLoja2026x' } });
  assert.equal(yes.status, 201);
  // validacoes
  assert.equal((await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ description: '', unit_price: 5, quantity: 1 }], payments: [{ method: 'pix', amount: 5 }] })).status, 400);
  assert.equal((await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ description: 'X', unit_price: 0, quantity: 1 }], payments: [{ method: 'pix', amount: 1 }] })).status, 400);
  // cancelamento com item avulso devolve so o estoque cadastrado
  assert.equal((await api(s.token, 'POST', `/api/store/sales/${sale.data.id}/cancel`, { reason: 'teste' })).status, 200);
  assert.equal((await api(s.token, 'GET', `/api/store/products/${p.id}`)).data.stock[0].quantity, 10);
  const rep = (await api(s.token, 'GET', '/api/store/reports/products')).data;
  assert.ok(rep.rows.some((r) => r.name === 'Avulso: Peça sem código'));
});
