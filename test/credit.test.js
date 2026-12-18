const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const { outbox } = require('../src/lib/mailer');

let admin;
const ANALYSIS = { owner_cpf: '529.982.247-25', birth_date: '1985-04-10', company_years: 5, declared_revenue: 30000, monthly_debts: 800, has_restrictions: 'nao', home: 'propria', guarantee: 'recebiveis' };
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

test('crédito: perfil com dados reais, pedido com consentimento, proposta, aceite e contratação', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Item', price: 100, cost: 40, initial_stock: 100 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  for (let i = 0; i < 3; i++) await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'debit', amount: 100 }] });
  // vendas em meses anteriores para formar media
  await db.query("UPDATE sales SET created_at = date_trunc('month', now()) - interval '20 days' WHERE company_id=$1", [s.companyId]);
  const g = await api(s.token, 'GET', '/api/store/credit');
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal(g.data.profile.months.length, 6);
  const prevMonth = g.data.profile.months.at(-2);
  assert.equal(prevMonth.revenue, 300); assert.equal(prevMonth.sales, 3);
  assert.equal(g.data.profile.card_share_pct, 100);
  assert.ok(g.data.can_request);

  const body = { amount: 15000, term_months: 12, purpose: 'capital_giro', contact_name: 'Dono da Loja', contact_phone: '11999990000', consent: true, analysis: ANALYSIS };
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', { ...body, consent: false })).status, 400, 'exige consentimento');
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', { ...body, analysis: undefined })).status, 400, 'exige dados da análise');
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', { ...body, analysis: { ...ANALYSIS, owner_cpf: '123' } })).status, 400, 'CPF inválido');
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', { ...body, amount: 10 })).status, 400, 'abaixo do mínimo');
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', { ...body, term_months: 7 })).status, 400, 'prazo fora da lista');
  const before2 = outbox.length;
  const r = await api(s.token, 'POST', '/api/store/credit/requests', body);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.snapshot, undefined, 'dados internos não voltam para a loja');
  assert.ok(outbox.length > before2, 'admin avisado');
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', body)).status, 409, 'um pedido por vez');

  // isolamento e permissões
  const o = await h.createStore(admin);
  assert.equal((await api(o.token, 'GET', '/api/store/credit')).data.requests.length, 0);
  assert.equal((await api(o.token, 'POST', `/api/store/credit/requests/${r.data.id}/cancel`)).status, 404);
  assert.equal((await api(s.token, 'GET', '/api/master/credit/requests')).status, 403);

  // admin
  const list = (await api(admin, 'GET', '/api/master/credit/requests')).data;
  assert.ok(list.rows.some((x) => x.id === r.data.id && x.avg_revenue === 0 || x.id === r.data.id));
  const det = (await api(admin, 'GET', `/api/master/credit/requests/${r.data.id}`)).data;
  assert.equal(det.snapshot.profile.months.length, 6);
  assert.ok(det.consent_at);
  assert.equal((await api(admin, 'POST', `/api/master/credit/requests/${r.data.id}/status`, { status: 'offer' })).status, 400, 'proposta exige dados');
  assert.equal((await api(admin, 'POST', `/api/master/credit/requests/${r.data.id}/status`, { status: 'contracted' })).status, 400, 'não contrata antes do aceite');
  await api(admin, 'POST', `/api/master/credit/requests/${r.data.id}/status`, { status: 'sent_partner', partner_name: 'Fintech Parceira', message: 'Enviamos para análise.' });
  const of = await api(admin, 'POST', `/api/master/credit/requests/${r.data.id}/status`, { status: 'offer', message: 'Proposta aprovada pela instituição.', offer: { amount: 12000, term_months: 12, rate_month: 2.9, installment: 1199.5, cet_year: 45.2, valid_until: '2027-01-15' } });
  assert.equal(of.status, 200, JSON.stringify(of.data));
  const mine = (await api(s.token, 'GET', '/api/store/credit')).data.requests[0];
  assert.equal(mine.status, 'offer'); assert.equal(mine.offer.amount, 12000); assert.equal(mine.partner_name, 'Fintech Parceira');
  assert.equal(mine.history.length, 3);
  assert.equal((await api(s.token, 'POST', `/api/store/credit/requests/${r.data.id}/cancel`)).status, 400, 'não cancela com proposta: aceita ou recusa');
  assert.equal((await api(s.token, 'POST', `/api/store/credit/requests/${r.data.id}/accept`)).data.status, 'accepted');
  assert.equal((await api(admin, 'POST', `/api/master/credit/requests/${r.data.id}/status`, { status: 'contracted' })).status, 200);
  assert.equal((await api(admin, 'POST', `/api/master/credit/requests/${r.data.id}/status`, { status: 'analyzing' })).status, 400, 'encerrado');
  // contratado: novo pedido só depois de quitar
  const blocked = await api(s.token, 'POST', '/api/store/credit/requests', body);
  assert.equal(blocked.status, 409); assert.equal(blocked.data.details.code, 'LOAN_OPEN');

  // configuração desliga os pedidos
  await api(admin, 'PUT', '/api/master/settings/credit', { enabled: false, min_amount: 1000, max_amount: 200000, terms: [12] });
  assert.equal((await api(o.token, 'POST', '/api/store/credit/requests', body)).status, 400);
  await api(admin, 'PUT', '/api/master/settings/credit', { enabled: true, min_amount: 1000, max_amount: 200000, terms: [6, 12, 18, 24, 36, 48] });
  const aud = (await db.query("SELECT count(*) AS n FROM audit_logs WHERE action LIKE 'credit.%'")).rows[0].n;
  assert.ok(aud >= 5);
});

test('crédito contratado: parcelas na fatura, parcelar fatura, quitação e bloqueio por atraso', async () => {
  const billing = require('../src/services/billing');
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const sub = (await db.query("SELECT *, to_char(current_period_end,'YYYY-MM-DD') AS end FROM subscriptions WHERE company_id=$1", [s.companyId])).rows[0];
  const planPrice = Number(sub.price) - Number(sub.discount);
  const body = { amount: 5000, term_months: 6, purpose: 'estoque', contact_name: 'Dono', contact_phone: '11999990000', consent: true, analysis: ANALYSIS };
  const r = (await api(s.token, 'POST', '/api/store/credit/requests', body)).data;
  await api(admin, 'POST', `/api/master/credit/requests/${r.id}/status`, { status: 'offer', offer: { amount: 5000, term_months: 6, rate_month: 2, installment: 900, valid_until: null } });
  await api(s.token, 'POST', `/api/store/credit/requests/${r.id}/accept`);
  const det = (await api(admin, 'GET', `/api/master/credit/requests/${r.id}`)).data;
  assert.equal(det.suggested_first_due, sub.end, 'sugere o vencimento da fatura mensal');
  assert.equal((await api(admin, 'POST', `/api/master/credit/requests/${r.id}/status`, { status: 'contracted', contract: { first_due: '2000-01-01' } })).status, 400, 'vencimento no passado');
  const ok = await api(admin, 'POST', `/api/master/credit/requests/${r.id}/status`, { status: 'contracted', contract: { first_due: sub.end, term_months: 6, installment: 900 } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  let g = (await api(s.token, 'GET', '/api/store/credit')).data;
  assert.equal(g.loans.length, 1); assert.equal(g.loans[0].total, 6); assert.equal(g.loans[0].open_amount, 5400);
  assert.equal(g.eligibility.ok, false);

  // rotina diária perto do vencimento: fatura do plano + parcela do crédito
  const ref = billing.addDays(sub.end, -5);
  await billing.runDailyJob(ref);
  const inv = (await db.query("SELECT * FROM subscription_payments WHERE company_id=$1 AND status='pending'", [s.companyId])).rows;
  assert.equal(inv.length, 1, 'uma única fatura com tudo junto');
  assert.equal(Number(inv[0].amount), planPrice + 900); assert.equal(Number(inv[0].commission_base), planPrice);
  await billing.runDailyJob(ref);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM subscription_payments WHERE company_id=$1 AND status='pending'", [s.companyId])).rows[0].n, 1, 'idempotente');
  const sd = (await api(s.token, 'GET', '/api/store/subscription')).data;
  const f = sd.payments.find((p) => p.id === inv[0].id);
  assert.deepEqual(f.items.map((i) => i.kind), ['plan', 'loan']);

  // parcelar em 2x
  assert.equal((await api(s.token, 'POST', `/api/store/subscription/payments/${f.id}/split`, { parts: 9 })).status, 400);
  const o2 = await h.createStore(admin);
  assert.equal((await api(o2.token, 'POST', `/api/store/subscription/payments/${f.id}/split`, { parts: 2 })).status, 404, 'isolamento');
  const sp = await api(s.token, 'POST', `/api/store/subscription/payments/${f.id}/split`, { parts: 2 });
  assert.equal(sp.status, 200, JSON.stringify(sp.data));
  assert.equal(sp.data.parts.length, 2);
  assert.equal(Math.round((Number(sp.data.parts[0].amount) + Number(sp.data.parts[1].amount)) * 100) / 100, sp.data.total);
  assert.ok(sp.data.total > planPrice + 900 && sp.data.interest > 0, 'juros de 2% ao mês');
  assert.equal((await api(s.token, 'POST', `/api/store/subscription/payments/${sp.data.parts[0].id}/split`, { parts: 2 })).status, 400, 'não reparcela');
  await api(admin, 'POST', `/api/master/payments/${sp.data.parts[0].id}/confirm`, { method: 'pix' });
  const sub2 = (await db.query("SELECT to_char(current_period_end,'YYYY-MM-DD') AS end FROM subscriptions WHERE id=$1", [sub.id])).rows[0];
  assert.equal(sub2.end, billing.addMonths(sub.end, 1), '1ª parcela renova o plano');
  assert.equal((await db.query('SELECT status FROM credit_installments WHERE request_id=$1 AND number=1', [r.id])).rows[0].status, 'billed');
  await api(admin, 'POST', `/api/master/payments/${sp.data.parts[1].id}/confirm`, { method: 'pix' });
  assert.equal((await db.query('SELECT status FROM credit_installments WHERE request_id=$1 AND number=1', [r.id])).rows[0].status, 'paid', 'última parte quita a parcela');
  assert.equal((await db.query('SELECT to_char(current_period_end,\'YYYY-MM-DD\') AS end FROM subscriptions WHERE id=$1', [sub.id])).rows[0].end, sub2.end, '2ª parte não renova de novo');

  // quita o restante (simulado) e cria fatura em atraso: continua bloqueado
  await db.query("UPDATE credit_installments SET status='paid', paid_at=now() WHERE request_id=$1", [r.id]);
  const late = (await db.query(`INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date) VALUES ($1,$2,50,CURRENT_DATE - 3) RETURNING id`, [sub.id, s.companyId])).rows[0];
  const b2 = await api(s.token, 'POST', '/api/store/credit/requests', body);
  assert.equal(b2.status, 409); assert.equal(b2.data.details.code, 'LATE_INVOICE');
  await api(admin, 'POST', `/api/master/payments/${late.id}/confirm`, { method: 'pix' });
  g = (await api(s.token, 'GET', '/api/store/credit')).data;
  assert.ok(g.eligibility.ok, JSON.stringify(g.eligibility));
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', body)).status, 201, 'liberado após quitar e sem atraso');
});

test('crédito: documentos com selfie, isolamento e antecipação de parcelas na fatura', async () => {
  const billing = require('../src/services/billing');
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const o = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const body = { amount: 3000, term_months: 6, purpose: 'estoque', contact_name: 'Dona', contact_phone: '11999990000', consent: true, analysis: ANALYSIS };
  const r = (await api(s.token, 'POST', '/api/store/credit/requests', body)).data;
  assert.equal(r.analysis.owner_cpf, '52998224725');
  const up = async (tok, id, kind, buf) => { const res = await fetch(`${h.base()}/api/store/credit/requests/${id}/documents?kind=${kind}`, { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'image/jpeg' }, body: buf }); return { status: res.status, data: await res.json() }; };
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
  const pdf = Buffer.from('%PDF-1.4 teste');
  assert.equal((await up(s.token, r.id, 'selfie', pdf)).status, 400, 'selfie precisa ser foto');
  assert.equal((await up(s.token, r.id, 'cnh', Buffer.from('MZ executavel'))).status, 415);
  assert.equal((await up(s.token, r.id, 'xyz', jpg)).status, 400);
  assert.equal((await up(o.token, r.id, 'cnh', jpg)).status, 404, 'outra loja não envia');
  assert.equal((await up(s.token, r.id, 'selfie', jpg)).status, 201);
  assert.equal((await up(s.token, r.id, 'selfie', jpg)).status, 201, 'refaz a selfie');
  const cnh = await up(s.token, r.id, 'cnh', pdf);
  assert.equal(cnh.status, 201);
  let g = (await api(s.token, 'GET', '/api/store/credit')).data;
  const mine = g.requests.find((x) => x.id === r.id);
  assert.equal(mine.documents.filter((x) => x.kind === 'selfie').length, 1, 'só uma selfie');
  assert.equal((await api(o.token, 'GET', `/api/store/credit/requests/${r.id}/documents/${cnh.data.id}/file`)).status, 404, 'isolamento');
  assert.equal((await api(s.token, 'GET', `/api/store/credit/requests/${r.id}/documents/${cnh.data.id}/file`)).status, 200);
  const det = (await api(admin, 'GET', `/api/master/credit/requests/${r.id}`)).data;
  assert.equal(det.documents.length, 2); assert.equal(det.analysis.company_years, 5);
  assert.equal((await api(admin, 'GET', `/api/master/credit/requests/${r.id}/documents/${cnh.data.id}/file`)).status, 200);
  assert.equal((await api(s.token, 'PUT', `/api/store/credit/requests/${r.id}/analysis`, { ...ANALYSIS, monthly_debts: 1200 })).status, 200);

  // contrata e antecipa
  await api(admin, 'POST', `/api/master/credit/requests/${r.id}/status`, { status: 'offer', offer: { amount: 3000, term_months: 6, rate_month: 2, installment: 540, valid_until: null } });
  await api(s.token, 'POST', `/api/store/credit/requests/${r.id}/accept`);
  const sub = (await db.query("SELECT to_char(current_period_end,'YYYY-MM-DD') AS end FROM subscriptions WHERE company_id=$1", [s.companyId])).rows[0];
  await api(admin, 'POST', `/api/master/credit/requests/${r.id}/status`, { status: 'contracted', contract: { first_due: sub.end, term_months: 6, installment: 540 } });
  assert.equal((await api(o.token, 'POST', `/api/store/credit/loans/${r.id}/anticipate`, { count: 2 })).status, 404);
  const an = await api(s.token, 'POST', `/api/store/credit/loans/${r.id}/anticipate`, { count: 2 });
  assert.equal(an.status, 201, JSON.stringify(an.data));
  assert.equal(an.data.total, 1080); assert.deepEqual(an.data.installments, [1, 2]);
  const inv = (await db.query('SELECT * FROM subscription_payments WHERE id=$1', [an.data.invoice_id])).rows[0];
  assert.equal(inv.kind, 'loan'); assert.equal(Number(inv.amount), 1080);
  await api(admin, 'POST', `/api/master/payments/${inv.id}/confirm`, { method: 'pix' });
  const st = (await db.query('SELECT number, status, anticipated FROM credit_installments WHERE request_id=$1 ORDER BY number', [r.id])).rows;
  assert.deepEqual(st.slice(0, 2).map((x) => x.status), ['paid', 'paid']); assert.equal(st[0].anticipated, true);
  assert.equal(st[2].status, 'scheduled');
  const all = await api(s.token, 'POST', `/api/store/credit/loans/${r.id}/anticipate`, { count: 99 });
  assert.equal(all.status, 201); assert.equal(all.data.remaining, 0);
  assert.equal((await api(s.token, 'POST', `/api/store/credit/loans/${r.id}/anticipate`, { count: 1 })).status, 400, 'nada mais a antecipar');
  // historico de credito no cadastro do cliente (admin)
  const hh = await api(admin, 'GET', `/api/master/companies/${s.companyId}/credit-history`);
  assert.equal(hh.status, 200, JSON.stringify(hh.data));
  assert.equal(hh.data.summary.requests, 1); assert.equal(hh.data.summary.contracted, 1); assert.equal(hh.data.summary.contracted_amount, 3000);
  assert.equal(hh.data.installments.total, 6); assert.equal(hh.data.installments.paid, 2); assert.equal(hh.data.installments.paid_on_time, 2); assert.equal(hh.data.installments.anticipated, 6);
  assert.ok(['excelente', 'bom'].includes(hh.data.rating), hh.data.rating);
  assert.equal(hh.data.requests[0].installments.length, 6);
  assert.equal((await api(s.token, 'GET', `/api/master/companies/${s.companyId}/credit-history`)).status, 403, 'só admin');
  assert.equal((await api(admin, 'GET', `/api/master/companies/${o.companyId}/credit-history`)).data.summary.requests, 0);
  assert.ok((await api(admin, 'GET', `/api/master/credit/requests/${r.id}`)).data.credit_history.summary);
  void billing;
});
