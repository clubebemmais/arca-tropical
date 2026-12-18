const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { api, db } = h;

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });
const today = () => require('../src/lib/day').localDay();

test('contas a pagar e receber: parcelado, recorrente, baixa com juros, lote, estorno, cancelamento e isolamento', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const o = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const sup = (await api(s.token, 'POST', '/api/store/suppliers', { name: 'Fornecedor X', document: '11222333000181' })).data;
  const p = await api(s.token, 'POST', '/api/store/finance/bills', { type: 'payable', description: 'Geladeira', amount: 1000, due_date: today(), category: 'Manutenção', party_id: sup.id, repeat: { mode: 'installments', count: 3 } });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  assert.deepEqual(p.data.map((x) => Number(x.amount)), [333.33, 333.33, 333.34]);
  assert.equal(p.data[2].description, 'Geladeira (3/3)');
  const rent = (await api(s.token, 'POST', '/api/store/finance/bills', { type: 'payable', description: 'Aluguel', amount: 2500, due_date: '2027-01-31', repeat: { mode: 'monthly', count: 3 } })).data;
  assert.deepEqual(rent.map((x) => x.due_date.slice(0, 10)), ['2027-01-31', '2027-02-28', '2027-03-31'], 'fim de mês respeitado');
  assert.equal((await api(o.token, 'POST', '/api/store/finance/bills', { type: 'payable', description: 'x', amount: 10, due_date: today(), party_id: sup.id })).status, 400, 'fornecedor de outra loja');

  const gr = await api(s.token, 'GET', '/api/store/finance/bills?type=payable'); assert.equal(gr.status, 200, JSON.stringify(gr.data));
  let g = gr.data;
  assert.equal(g.rows.length, 6); assert.equal(g.summary.today_n, 1);
  assert.equal((await api(o.token, 'GET', '/api/store/finance/bills?type=payable')).data.rows.length, 0, 'isolamento');

  // baixa com juros
  assert.equal((await api(s.token, 'POST', `/api/store/finance/bills/payable/${p.data[0].id}/settle`, { paid_on: '2099-01-01' })).status, 400, 'data futura');
  assert.equal((await api(o.token, 'POST', `/api/store/finance/bills/payable/${p.data[0].id}/settle`, {})).status, 404);
  assert.equal((await api(s.token, 'POST', `/api/store/finance/bills/payable/${p.data[0].id}/settle`, { paid_amount: 340, method: 'pix' })).status, 200);
  const tx = (await db.query("SELECT * FROM financial_transactions WHERE company_id=$1 AND source='payable' AND source_id=$2", [s.companyId, p.data[0].id])).rows;
  assert.equal(tx.length, 1); assert.equal(Number(tx[0].amount), 340); assert.equal(tx[0].category, 'Manutenção');
  // estorno
  assert.equal((await api(s.token, 'POST', `/api/store/finance/bills/payable/${p.data[0].id}/reopen`)).status, 200);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM financial_transactions WHERE source='payable' AND source_id=$1", [p.data[0].id])).rows[0].n, 0);
  // lote
  const many = await api(s.token, 'POST', '/api/store/finance/bills/settle-many', { type: 'payable', ids: [p.data[0].id, p.data[1].id], method: 'transfer' });
  assert.equal(many.data.settled, 2);
  assert.equal((await api(s.token, 'POST', '/api/store/finance/bills/settle-many', { type: 'payable', ids: [p.data[1].id] })).status, 404, 'já paga');
  // editar / cancelar
  assert.equal((await api(s.token, 'PUT', `/api/store/finance/bills/payable/${p.data[2].id}`, { description: 'Geladeira 3/3', amount: 350, due_date: today() })).status, 200);
  assert.equal((await api(s.token, 'PUT', `/api/store/finance/bills/payable/${p.data[0].id}`, { description: 'xx', amount: 1, due_date: today() })).status, 404, 'paga não edita');
  assert.equal((await api(s.token, 'POST', `/api/store/finance/bills/payable/${rent[2].id}/cancel`)).status, 200);
  // receber
  const cus = (await api(s.token, 'POST', '/api/store/customers', { name: 'Maria', whatsapp: '11988887777' })).data;
  const r = (await api(s.token, 'POST', '/api/store/finance/bills', { type: 'receivable', description: 'Venda a prazo', amount: 200, due_date: '2026-01-10', party_id: cus.id })).data;
  g = (await api(s.token, 'GET', '/api/store/finance/bills?type=receivable')).data;
  assert.equal(g.rows[0].party, 'Maria'); assert.equal(g.rows[0].overdue, true); assert.equal(g.rows[0].party_whatsapp, '11988887777');
  await api(s.token, 'POST', `/api/store/finance/bills/receivable/${r[0].id}/settle`, { method: 'cash' });
  assert.equal((await db.query("SELECT kind FROM financial_transactions WHERE source='receivable' AND source_id=$1", [r[0].id])).rows[0].kind, 'income');
});

test('importar NF-e: conferência, cadastro de produtos, estoque com lote, custo, contas a pagar e não duplica', async () => {
  const xml = fs.readFileSync(path.join(__dirname, 'fixtures', 'nfe-exemplo.xml'), 'utf8');
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const o = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const pre = async (tok, body) => { const r = await fetch(`${h.base()}/api/store/purchases/nfe/preview`, { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'text/xml' }, body }); return { status: r.status, data: await r.json() }; };
  assert.equal((await pre(s.token, '<html>não é nota</html>')).status, 400);
  assert.equal((await pre(s.token, '<!DOCTYPE x [<!ENTITY a "b">]><x/>')).status, 400, 'sem entidades externas');
  // produto ja cadastrado com o mesmo codigo de barras
  const arroz = (await api(s.token, 'POST', '/api/store/products', { name: 'Arroz 5kg', price: 30, cost: 20, barcode: '7891000100103' })).data;
  const pv = await pre(s.token, xml);
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  assert.equal(pv.data.nfe.number, '12345'); assert.equal(pv.data.items.length, 2);
  assert.equal(pv.data.items[0].match.product_id, arroz.id); assert.equal(pv.data.items[0].match.by, 'barcode');
  assert.equal(pv.data.items[1].match, null);
  assert.equal(pv.data.items[0].cost_total, 240);
  const body = { xml, items: [{ n: 1, product_id: arroz.id, factor: 6, update_cost: true }, { n: 2, create: { name: 'Feijão carioca 1kg', price: 12 } }] };
  const imp = await api(s.token, 'POST', '/api/store/purchases/nfe/import', body);
  assert.equal(imp.status, 201, JSON.stringify(imp.data));
  assert.equal(imp.data.created, 1); assert.equal(imp.data.linked, 1); assert.equal(imp.data.payables, 2);
  const st = (await db.query('SELECT p.name, s.quantity, p.cost FROM stock s JOIN products p ON p.id=s.product_id WHERE s.company_id=$1 ORDER BY p.name', [s.companyId])).rows;
  const a = st.find((x) => x.name === 'Arroz 5kg'), f = st.find((x) => x.name === 'Feijão carioca 1kg');
  assert.equal(Number(a.quantity), 12, '2 fardos x 6'); assert.equal(Number(a.cost), 20, 'custo 240/12');
  assert.equal(Number(f.quantity), 10); assert.equal(Number(f.cost), 7.5);
  const lot = (await db.query("SELECT lot, to_char(expires_on,'YYYY-MM-DD') AS exp FROM stock_movements WHERE company_id=$1 AND lot IS NOT NULL", [s.companyId])).rows[0];
  assert.deepEqual(lot, { lot: 'L2026-11', exp: '2027-06-30' });
  const ap = (await db.query("SELECT amount, to_char(due_date,'YYYY-MM-DD') AS d, doc_number FROM accounts_payable WHERE company_id=$1 ORDER BY due_date", [s.companyId])).rows;
  assert.deepEqual(ap.map((x) => [Number(x.amount), x.d]), [[157.5, '2027-01-10'], [157.5, '2027-02-10']]);
  const sup = (await db.query('SELECT name, document FROM suppliers WHERE company_id=$1', [s.companyId])).rows[0];
  assert.equal(sup.document, '12345678000195');
  // nao importa duas vezes
  assert.equal((await api(s.token, 'POST', '/api/store/purchases/nfe/import', body)).status, 409);
  assert.equal((await pre(s.token, xml)).data.already_imported, imp.data.purchase_id);
  // outra loja: nada casa com produtos alheios
  const pv2 = await pre(o.token, xml);
  assert.equal(pv2.data.items[0].match, null, 'isolamento');
  assert.equal((await api(o.token, 'POST', '/api/store/purchases/nfe/import', { xml, items: [{ n: 1, product_id: arroz.id }, { n: 2, skip: true }] })).status, 400, 'produto de outra loja');
});

test('sugestões (votos e resposta do admin) e progresso de treinamento', async () => {
  const s = await h.createStore(admin);
  const o = await h.createStore(admin);
  assert.equal((await api(s.token, 'POST', '/api/store/suggestions', { title: 'oi', body: 'curto' })).status, 400);
  const sg = await api(s.token, 'POST', '/api/store/suggestions', { title: 'Etiqueta direto do PDV', body: 'Queria imprimir a etiqueta de preço sem sair do caixa.', area: 'pdv' });
  assert.equal(sg.status, 201);
  assert.equal((await api(o.token, 'POST', `/api/store/suggestions/${sg.data.id}/vote`)).status, 404, 'privada até ser planejada');
  assert.equal((await api(o.token, 'GET', '/api/store/suggestions')).data.roadmap.length, 0);
  const up = await api(admin, 'PUT', `/api/master/suggestions/${sg.data.id}`, { status: 'planned', admin_reply: 'Boa ideia! Entrou no planejamento.' });
  assert.equal(up.status, 200);
  const rd = (await api(o.token, 'GET', '/api/store/suggestions')).data.roadmap;
  assert.equal(rd.length, 1); assert.equal(rd[0].company_id, undefined, 'não mostra a loja');
  assert.equal((await api(o.token, 'POST', `/api/store/suggestions/${sg.data.id}/vote`)).data.votes, 1);
  assert.equal((await api(s.token, 'POST', `/api/store/suggestions/${sg.data.id}/vote`)).data.votes, 2);
  assert.equal((await api(o.token, 'POST', `/api/store/suggestions/${sg.data.id}/vote`)).data.votes, 1, 'segundo clique tira o voto');
  const mine = (await api(s.token, 'GET', '/api/store/suggestions')).data.mine[0];
  assert.equal(mine.admin_reply, 'Boa ideia! Entrou no planejamento.');
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE company_id=$1 AND kind='suggestion'", [s.companyId])).rows.length);
  // alerta do painel administrativo
  const feed = (await api(admin, 'GET', '/api/master/notifications/feed?after=0')).data;
  assert.ok(feed.counts.suggestion >= 1 && feed.unread >= 1 && feed.latest_id > 0);
  const after = (await api(admin, 'GET', `/api/master/notifications/feed?after=${feed.latest_id}`)).data;
  assert.equal(after.items.length, 0, 'nada novo depois do último id');
  await api(s.token, 'POST', '/api/store/suggestions', { title: 'Outra ideia boa', body: 'Relatório de vendas por hora do dia.' });
  const nw = (await api(admin, 'GET', `/api/master/notifications/feed?after=${feed.latest_id}`)).data;
  assert.equal(nw.items.length, 1); assert.equal(nw.items[0].kind, 'suggestion');
  assert.equal((await api(s.token, 'GET', '/api/master/notifications/feed')).status, 403, 'só admin');
  await api(admin, 'POST', '/api/master/notifications/read-all', { kinds: ['suggestion'] });
  assert.equal((await api(admin, 'GET', '/api/master/notifications/feed?after=0')).data.counts.suggestion, undefined);

  assert.equal((await api(s.token, 'POST', '/api/store/training/progress', { lesson: 'empresa', done: true })).status, 200);
  assert.equal((await api(s.token, 'POST', '/api/store/training/progress', { lesson: '../x', done: true })).status, 400);
  assert.deepEqual((await api(s.token, 'GET', '/api/store/training/progress')).data.map((x) => x.lesson), ['empresa']);
  assert.equal((await api(o.token, 'GET', '/api/store/training/progress')).data.length, 0);
  await api(s.token, 'POST', '/api/store/training/progress', { lesson: 'empresa', done: false });
  assert.equal((await api(s.token, 'GET', '/api/store/training/progress')).data.length, 0);
});
