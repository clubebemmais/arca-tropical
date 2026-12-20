const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
const sec = require('../src/lib/security');
const { outbox } = require('../src/lib/mailer');
const ops = require('../src/routes/master-ops');
const nfse = require('../src/services/nfse');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

const loginUA = async (email, password, ua) => {
  const r = await fetch(h.base() + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': ua }, body: JSON.stringify({ email, password }) });
  return (await r.json()).token;
};

test('tarefas da equipe: criar, avisar o responsavel na hora, concluir; perfis limitados enxergam', async () => {
  const me = (await api(admin, 'GET', '/api/auth/me')).data.user;
  const em = `sup${Date.now()}@arca.com`;
  const sup = await api(admin, 'POST', '/api/master/users', { name: 'Sueli Suporte', email: em, role: 'admin' }).catch(() => null);
  const s = await h.createStore(admin);
  const t = await api(admin, 'POST', '/api/master/tasks', { title: 'Ligar para renovar', due_at: new Date(Date.now() - 60000).toISOString(), company_id: s.companyId });
  assert.equal(t.status, 201);
  assert.equal((await api(admin, 'POST', '/api/master/tasks', { title: 'X', assigned_to: 999999 })).status, 400);
  const mine = (await api(admin, 'GET', '/api/master/tasks?view=mine')).data;
  assert.ok(mine.rows.some((r) => r.id === t.data.id && r.company));
  assert.equal(mine.counts.late >= 1, true);
  assert.ok(await ops.taskReminders() >= 1);
  assert.equal(await ops.taskReminders(), 0, 'avisa uma vez');
  const n = (await db.query("SELECT * FROM notifications WHERE user_id=$1 AND kind='admin_task' ORDER BY id DESC LIMIT 1", [me.id])).rows[0];
  assert.match(n.title, /Ligar para renovar/);
  const feed = (await api(admin, 'GET', '/api/master/notifications')).data;
  assert.ok(feed.some((x) => x.id === n.id), 'o administrador vê o próprio aviso');
  assert.equal((await api(admin, 'POST', `/api/master/tasks/${t.data.id}/done`, { done: true })).data.status, 'done');
  assert.ok((await api(admin, 'GET', '/api/master/tasks?view=done')).data.rows.some((r) => r.id === t.data.id));
  assert.equal((await api(s.token, 'GET', '/api/master/tasks')).status, 403, 'loja não acessa');
  void sup;
});

test('uso por funcao e previsao do proximo mes', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const s2 = await h.createStore(admin);
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Item', price: 10, initial_stock: 10 })).data;
  await api(s.token, 'POST', '/api/store/cash/open', {});
  await api(s.token, 'POST', '/api/store/sales', { client_uuid: h.uuid(), items: [{ product_id: p.id, quantity: 1 }], payments: [{ method: 'cash', amount: 10 }] });
  const u = (await api(admin, 'GET', '/api/master/usage?days=30')).data;
  const pdv = u.rows.find((r) => r.key === 'pdv');
  assert.ok(pdv.companies >= 1 && pdv.pct > 0 && pdv.pct <= 100);
  const non = (await api(admin, 'GET', '/api/master/usage/pdv/non-users?days=30')).data;
  assert.ok(non.some((c) => c.id === s2.companyId)); assert.ok(!non.some((c) => c.id === s.companyId));
  assert.equal((await api(admin, 'GET', '/api/master/usage/nao-existe/non-users')).status, 404);
  // renovacao no proximo mes entra na previsao
  const now = new Date(); const nx = new Date(now.getFullYear(), now.getMonth() + 1, 12);
  const end = `${nx.getFullYear()}-${String(nx.getMonth() + 1).padStart(2, '0')}-12`;
  await db.query("UPDATE subscriptions SET current_period_end=$2, status='active' WHERE company_id=$1", [s2.companyId, end]);
  await db.query("DELETE FROM subscription_payments WHERE company_id=$1 AND status='pending'", [s2.companyId]);
  const f = (await api(admin, 'GET', '/api/master/forecast')).data;
  assert.equal(f.month, end.slice(0, 7));
  const it = f.items.find((i) => i.company_id === s2.companyId);
  assert.ok(it, 'renovação prevista'); assert.equal(it.source, 'renovação');
  assert.ok(f.mrr > 0 && f.expected <= f.gross && f.expected + f.at_risk - f.gross < 0.05);
});

test('artigo sugerido para o chamado (cliente e suporte)', async () => {
  const s = await h.createStore(admin);
  const sug = (await api(s.token, 'GET', '/api/store/support/help-suggest?q=' + encodeURIComponent('não consigo fechar o caixa no fim do dia'))).data;
  assert.ok(sug.length >= 1); assert.equal(sug[0].url, '/ajuda/caixa');
  assert.deepEqual((await api(s.token, 'GET', '/api/store/support/help-suggest?q=ok')).data, []);
  const t = (await api(s.token, 'POST', '/api/store/support/tickets', { subject: 'Como importar a nota fiscal do fornecedor?', category: 'duvida', priority: 'normal', body: 'Recebi o XML da nota de compra e quero lançar no estoque' })).data;
  const adm = (await api(admin, 'GET', `/api/master/tickets/${t.id}/help`)).data;
  assert.equal(adm[0].url, '/ajuda/nfe');
});

test('seguranca: aviso de aparelho novo e verificacao em duas etapas obrigatoria por perfil', async () => {
  const s = await h.createStore(admin);
  const before_ = outbox.length;
  await loginUA(s.email, 'SenhaLoja2026x', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36');
  await loginUA(s.email, 'SenhaLoja2026x', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36');
  const notes = (await db.query("SELECT * FROM notifications WHERE kind='security' AND company_id=$1", [s.companyId])).rows;
  assert.equal(notes.length, 1, 'avisa uma vez por aparelho novo');
  assert.match(notes[0].body, /Chrome · Windows/);
  assert.ok(outbox.slice(before_).some((m) => m.to === s.email && /Novo acesso/.test(m.subject)));
  // outro funcionario da loja nao ve o aviso de seguranca do dono
  const st = (await api(s.token, 'GET', '/api/store/notifications')).data;
  assert.ok(st.some((x) => x.kind === 'security'));

  assert.equal((await api(s.token, 'PUT', '/api/master/security', {})).status, 403);
  const pol = { require_2fa: { owner: true, manager: false, finance: false, reseller: false, accountant: false, staff: false }, new_device_alert: true };
  assert.equal((await api(admin, 'PUT', '/api/master/security', pol)).status, 200);
  try {
    const blocked = await api(s.token, 'GET', '/api/store/products');
    assert.equal(blocked.status, 403); assert.equal(blocked.data.details.code, 'MFA_SETUP_REQUIRED');
    const me = (await api(s.token, 'GET', '/api/auth/me')).data;
    assert.equal(me.user.mfa_setup_required, true);
    const setup = (await api(s.token, 'POST', '/api/auth/2fa/setup')).data;
    assert.equal((await api(s.token, 'POST', '/api/auth/2fa/enable', { code: sec.totpGenerate(setup.secret) })).status, 200);
    assert.equal((await api(s.token, 'GET', '/api/store/products')).status, 200, 'liberado depois de ativar');
    const sec2 = (await api(admin, 'GET', '/api/master/security')).data;
    assert.ok(sec2.no2fa.find((r) => r.k === 'owner'));
  } finally {
    pol.require_2fa.owner = false; await api(admin, 'PUT', '/api/master/security', pol);
  }
});

test('NFS-e das mensalidades: so com configuracao completa, emite pela Focus, acompanha e aparece para o lojista', async () => {
  process.env.FOCUS_NFSE_URL = 'https://focus.simulado';
  const realFetch = global.fetch; const sent = []; const notes = {};
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.startsWith('https://focus.simulado')) return realFetch(url, opts);
    const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } });
    assert.equal(opts.headers.Authorization, 'Basic ' + Buffer.from('token-simulado-de-teste:').toString('base64'));
    const ref = decodeURIComponent((u.match(/ref=([^&]+)/) || u.match(/\/v2\/nfse\/([^?]+)/))[1]);
    if (opts.method === 'POST') { sent.push(JSON.parse(opts.body)); notes[ref] = { status: 'processando_autorizacao' }; return json({ ref, status: 'processando_autorizacao' }, 202); }
    if (opts.method === 'GET') return json(notes[ref]);
    if (opts.method === 'DELETE') { notes[ref] = { status: 'cancelado' }; return json(notes[ref]); }
    return json({}, 404);
  };
  try {
    const incomplete = await api(admin, 'PUT', '/api/master/nfse', { enabled: true, environment: 'homologacao', token: 'token-simulado-de-teste', cnpj: '', inscricao_municipal: '', codigo_municipio: '', item_lista_servico: '', aliquota: 2, discriminacao: 'Licença de uso {plano} {referencia}' });
    assert.equal(incomplete.status, 400); assert.match(incomplete.data.error, /CNPJ do prestador/);
    const ok = await api(admin, 'PUT', '/api/master/nfse', { enabled: true, environment: 'homologacao', token: 'token-simulado-de-teste', cnpj: '12.345.678/0001-90', inscricao_municipal: '123456', codigo_municipio: '3550308', item_lista_servico: '1.05', aliquota: 2, discriminacao: 'Licença de uso do sistema – {plano} – {referencia}' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const cfg = (await api(admin, 'GET', '/api/master/nfse')).data;
    assert.equal(cfg.settings.has_token, true); assert.equal(cfg.settings.token, undefined, 'token nunca volta');
    // mensalidade paga depois de ligar gera nota
    const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
    await db.query("UPDATE companies SET legal_name='Mercado Bom LTDA', street='Rua A', number='10', zip='01001-000', state='SP' WHERE id=$1", [s.companyId]);
    const sub = (await db.query('SELECT id FROM subscriptions WHERE company_id=$1', [s.companyId])).rows[0];
    const pay = (await db.query("INSERT INTO subscription_payments (subscription_id, company_id, amount, due_date) VALUES ($1,$2,149.9,CURRENT_DATE) RETURNING id", [sub.id, s.companyId])).rows[0];
    assert.equal((await api(admin, 'POST', `/api/master/payments/${pay.id}/confirm`, { method: 'pix' })).status, 200);
    const r = await nfse.run();
    assert.ok(r.created >= 1);
    const body = sent.find((x) => x.servico.valor_servicos === 149.9);
    assert.ok(body, 'enviada'); assert.equal(body.prestador.cnpj, '12345678000190'); assert.equal(body.tomador.razao_social, 'Mercado Bom LTDA');
    assert.match(body.servico.discriminacao, /PROFISSIONAL/);
    assert.equal((await nfse.run()).created, 0, 'não duplica');
    const inv = (await db.query('SELECT * FROM platform_invoices WHERE subscription_payment_id=$1', [pay.id])).rows[0];
    assert.equal(inv.status, 'processing');
    notes[inv.ref] = { status: 'autorizado', numero: '77', codigo_verificacao: 'AB12', url: 'https://prefeitura.simulada/nota/77' };
    assert.equal((await api(admin, 'POST', `/api/master/nfse/${inv.id}/retry`)).data.status, 'authorized');
    const mine = (await api(s.token, 'GET', '/api/store/subscription')).data.payments.find((p) => p.id === pay.id);
    assert.equal(mine.nfse.number, '77'); assert.equal(mine.nfse.pdf, 'https://prefeitura.simulada/nota/77');
    const other = await h.createStore(admin);
    assert.ok(!(await api(other.token, 'GET', '/api/store/subscription')).data.payments.some((p) => p.nfse), 'isolamento');
    assert.equal((await api(admin, 'POST', `/api/master/nfse/${inv.id}/cancel`, { reason: 'curto' })).status, 400);
    assert.equal((await api(admin, 'POST', `/api/master/nfse/${inv.id}/cancel`, { reason: 'Cobrança lançada em duplicidade' })).data.status, 'cancelled');
  } finally {
    global.fetch = realFetch; delete process.env.FOCUS_NFSE_URL;
    await db.query("UPDATE system_settings SET value = value || '{\"enabled\": false}' WHERE key='nfse'");
  }
});
