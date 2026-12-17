const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const { outbox } = require('../src/lib/mailer');

let admin;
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

  const body = { amount: 15000, term_months: 12, purpose: 'capital_giro', contact_name: 'Dono da Loja', contact_phone: '11999990000', consent: true };
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', { ...body, consent: false })).status, 400, 'exige consentimento');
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
  // depois de encerrado, pode pedir de novo
  assert.equal((await api(s.token, 'POST', '/api/store/credit/requests', body)).status, 201);

  // configuração desliga os pedidos
  await api(admin, 'PUT', '/api/master/settings/credit', { enabled: false, min_amount: 1000, max_amount: 200000, terms: [12] });
  assert.equal((await api(o.token, 'POST', '/api/store/credit/requests', body)).status, 400);
  await api(admin, 'PUT', '/api/master/settings/credit', { enabled: true, min_amount: 1000, max_amount: 200000, terms: [6, 12, 18, 24, 36, 48] });
  const aud = (await db.query("SELECT count(*) AS n FROM audit_logs WHERE action LIKE 'credit.%'")).rows[0].n;
  assert.ok(aud >= 5);
});
