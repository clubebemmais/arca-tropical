/* Painel Master */
'use strict';
const M = { roles: ['admin'], auth: true };
const opts = (list, v = 'id', l = 'name') => list.map((x) => [x[v], x[l]]);

route('/master', async (q) => {
  const page = layout('Dashboard administrativo');
  const from = q.from || daysAgo(365), to = q.to || today();
  const d = await GET('/master/dashboard' + qs({ from, to }));
  const c = d.counts;
  mount(page, html`<div class="toolbar"><label class="f">De<input type="date" id="from" value="${from}"></label><label class="f">Até<input type="date" id="to" value="${to}"></label>
    <button class="btn ghost" id="apply" style="align-self:flex-end">Aplicar período</button></div>
    <h3>Clientes e plataforma</h3>${kpis([
    { k: 'Empresas cadastradas', v: c.companies }, { k: 'Lojas cadastradas', v: c.branches }, { k: 'Clientes ativos', v: c.active, cls: 'green' }, { k: 'Pendentes', v: c.pending, cls: 'amber' },
    { k: 'Em atraso', v: c.overdue, cls: 'red' }, { k: 'Bloqueados/suspensos', v: c.blocked, cls: 'red' }, { k: 'Cancelados', v: c.cancelled }, { k: 'Usuários', v: c.users },
    { k: 'Revendedores', v: `${c.resellers} (${c.resellers_active} ativos)` }, { k: 'Revendedores suspensos', v: c.resellers_suspended },
    { k: 'Assinaturas vigentes', v: c.subs_current, cls: 'green' }, { k: 'Próximas do vencimento', v: c.subs_expiring, cls: 'amber' }, { k: 'Vencidas', v: c.subs_expired, cls: 'red' }])}
    <h3>Receita</h3>${kpis([
    { k: 'Faturamento hoje', v: fmt.money(d.revenue.day), cls: 'green' }, { k: 'Semana', v: fmt.money(d.revenue.week) }, { k: 'Mês', v: fmt.money(d.revenue.month) }, { k: 'Ano', v: fmt.money(d.revenue.year) },
    { k: 'MRR', v: fmt.money(d.mrr), cls: 'green' }, { k: 'ARR', v: fmt.money(d.arr) }, { k: 'Comissões pendentes', v: fmt.money(d.commissions.pending), cls: 'amber' }, { k: 'Comissões pagas', v: fmt.money(d.commissions.paid) },
    { k: 'Inadimplência', v: fmt.money(d.delinquency), cls: 'red' }, { k: 'Cancelamento (30 dias)', v: fmt.pct(d.churn_rate) },
    { k: 'Novos clientes no mês', v: `${d.growth.this_month}${d.growth.pct != null ? ` (${d.growth.pct > 0 ? '+' : ''}${fmt.pct(d.growth.pct)})` : ''}` }])}
    <div class="grid2">${chartCard('c1', 'Crescimento de assinantes')}${chartCard('c2', 'Faturamento mensal')}${chartCard('c3', 'Novas empresas')}${chartCard('c4', 'Cancelamentos')}
    ${chartCard('c5', 'Assinaturas por plano')}${chartCard('c6', 'Desempenho dos revendedores')}${chartCard('c7', 'Evolução das comissões')}</div>`);
  $('#apply').onclick = () => go('/master' + qs({ from: $('#from').value, to: $('#to').value }));
  const ch = d.charts, L = (a) => a.map((x) => x.month), V = (a, k = 'total') => a.map((x) => Number(x[k]));
  chart($('#c1'), 'line', L(ch.subscribers), [{ label: 'Assinantes', data: V(ch.subscribers) }]);
  chart($('#c2'), 'bar', L(ch.revenue_by_month), [{ label: 'Faturamento', data: V(ch.revenue_by_month) }], { money: true });
  chart($('#c3'), 'bar', L(ch.new_companies), [{ label: 'Novas empresas', data: V(ch.new_companies) }]);
  chart($('#c4'), 'bar', L(ch.cancellations), [{ label: 'Cancelamentos', data: V(ch.cancellations), backgroundColor: '#d64545' }]);
  chart($('#c5'), 'doughnut', ch.sales_by_plan.map((x) => x.plan), [{ data: V(ch.sales_by_plan) }]);
  chart($('#c6'), 'bar', ch.resellers.map((x) => x.name), [{ label: 'Clientes', data: V(ch.resellers, 'clients') }, { label: 'Comissões (R$)', data: V(ch.resellers, 'commissions') }]);
  chart($('#c7'), 'line', L(ch.commissions_by_month), [{ label: 'Comissões', data: V(ch.commissions_by_month) }], { money: true });
}, M);

// ---------------- EMPRESAS ----------------
const companyFields = (plans, resellers, isNew) => [
  { type: 'section', label: 'Dados da empresa' },
  { name: 'legal_name', label: 'Razão social', required: true, col: 6 }, { name: 'trade_name', label: 'Nome fantasia', required: true, col: 6 },
  { name: 'cnpj', label: 'CNPJ', col: 4 }, { name: 'state_registration', label: 'Inscrição estadual', col: 4 }, { name: 'city_registration', label: 'Inscrição municipal', col: 4 },
  { name: 'tax_regime', label: 'Regime tributário', type: 'select', options: [['Simples Nacional', 'Simples Nacional'], ['MEI', 'MEI'], ['Lucro Presumido', 'Lucro Presumido'], ['Lucro Real', 'Lucro Real']], col: 4 },
  { name: 'cnae', label: 'CNAE', col: 4 }, { name: 'phone', label: 'Telefone', col: 4 }, { name: 'whatsapp', label: 'WhatsApp', col: 4 }, { name: 'email', label: 'E-mail comercial', type: 'email', col: 8 },
  { name: 'zip', label: 'CEP', col: 3 }, { name: 'street', label: 'Endereço', col: 6 }, { name: 'number', label: 'Número', col: 3 }, { name: 'complement', label: 'Complemento', col: 4 },
  { name: 'district', label: 'Bairro', col: 4 }, { name: 'city', label: 'Cidade', col: 3 }, { name: 'state', label: 'UF', col: 1 },
  { type: 'section', label: 'Responsável' },
  ...(isNew ? [{ name: 'owner_name', label: 'Nome completo', required: true, col: 6 }] : []),
  { name: 'owner_cpf', label: 'CPF', col: 3 }, { name: 'owner_birthdate', label: 'Data de nascimento', type: 'date', col: 3 },
  { name: 'owner_phone', label: 'Telefone', col: 3 }, { name: 'owner_whatsapp', label: 'WhatsApp', col: 3 },
  ...(isNew ? [
    { type: 'section', label: 'Dados de acesso' },
    { name: 'owner_email', label: 'E-mail de login (e-mail do responsável)', type: 'email', required: true, col: 6 }, { name: 'username', label: 'Nome de usuário', col: 6 },
    { name: 'password', label: 'Senha (deixe vazio para gerar senha temporária)', type: 'password', col: 6, autocomplete: 'new-password' }, { name: 'password2', label: 'Confirmação de senha', type: 'password', col: 6, autocomplete: 'new-password' },
    { name: 'send_invite', label: 'Enviar convite por e-mail com senha temporária', type: 'checkbox' },
    { type: 'section', label: 'Assinatura' },
    { name: 'plan_id', label: 'Plano contratado', type: 'select', options: opts(plans), required: true, col: 4 },
    { name: 'billing_cycle', label: 'Periodicidade', type: 'select', options: Object.entries(CYCLES), empty: false, col: 4 },
    { name: 'contracted_at', label: 'Data da contratação', type: 'date', col: 4 },
    { name: 'price', label: 'Valor da assinatura (vazio = tabela)', type: 'money', col: 4 }, { name: 'discount', label: 'Desconto (R$)', type: 'money', col: 4 }, { name: 'coupon', label: 'Cupom', col: 4 },
    { name: 'payment_method', label: 'Forma de pagamento', type: 'select', options: [['pix', 'Pix'], ['boleto', 'Boleto'], ['credit', 'Cartão de crédito'], ['transfer', 'Transferência']], col: 4 },
    { name: 'reseller_id', label: 'Revendedor responsável', type: 'select', options: opts(resellers, 'id', 'full_name'), empty: 'Venda direta', col: 4 },
    { name: 'start_trial', label: 'Iniciar com teste grátis', type: 'checkbox', col: 4 },
  ] : [{ name: 'reseller_id', label: 'Revendedor responsável', type: 'select', options: opts(resellers, 'id', 'full_name'), empty: 'Venda direta', col: 6 }]),
  { name: 'notes', label: 'Observações', type: 'textarea' },
];
async function newCompany() {
  const [plans, resellers] = await Promise.all([GET('/master/plans'), GET('/master/resellers')]);
  await openForm({
    title: 'Cadastro completo de cliente', fields: companyFields(plans.filter((p) => p.active), resellers.filter((r) => r.status === 'active'), true), values: { send_invite: true, billing_cycle: 'monthly', contracted_at: today() }, submitLabel: 'Salvar cadastro',
    onSubmit: async (v) => {
      if (v.password && v.password !== v.password2) throw new Error('As senhas não conferem');
      const companyKeys = ['legal_name', 'trade_name', 'cnpj', 'state_registration', 'city_registration', 'tax_regime', 'cnae', 'phone', 'whatsapp', 'email', 'zip', 'street', 'number', 'complement', 'district', 'city', 'state', 'owner_cpf', 'owner_phone', 'owner_whatsapp', 'owner_birthdate', 'notes'];
      const r = await POST('/master/companies', {
        company: Object.fromEntries(companyKeys.filter((k) => v[k] != null).map((k) => [k, k === 'state' ? v[k].toUpperCase() : v[k]])),
        owner: { name: v.owner_name, email: v.owner_email, username: v.username, password: v.password, send_invite: v.send_invite },
        subscription: { plan_id: v.plan_id, billing_cycle: v.billing_cycle, payment_method: v.payment_method, coupon: v.coupon, start_trial: v.start_trial, price: v.price, discount: v.discount, contracted_at: v.contracted_at, notes: v.notes },
        reseller_id: v.reseller_id ? Number(v.reseller_id) : null,
      });
      toast('Empresa cadastrada', 'ok');
      if (r.temporary_password) showSecret('Senha temporária do proprietário', r.temporary_password);
      if (r.invite_delivered === false) toast('SMTP não configurado: convite não enviado por e-mail', 'err');
      go('/master/empresa?id=' + r.company.id);
    },
  });
}
route('/master/empresas', async (q) => {
  const page = layout('Empresas e clientes');
  const rows = await GET('/master/companies' + qs({ status: q.status }));
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, {
    rows, onRow: (r) => go('/master/empresa?id=' + r.id),
    toolbar: html`<select id="st"><option value="">Todos os status</option>${Object.entries({ active: 'Ativos', pending: 'Pendentes', overdue: 'Em atraso', suspended: 'Suspensos', blocked: 'Bloqueados', cancelled: 'Cancelados' }).map(([k, l]) => html`<option value="${k}" ${q.status === k ? raw('selected') : ''}>${l}</option>`)}</select><button class="btn green" id="new">${icon('plus')} Novo cliente</button>`,
    columns: [{ key: 'trade_name', label: 'Empresa' }, { key: 'cnpj', label: 'CNPJ' }, { key: 'city', label: 'Cidade', fmt: (v, r) => (v ? `${v}/${r.state || ''}` : '—') },
      { key: 'plan', label: 'Plano' }, { key: 'status', label: 'Status', fmt: badge }, { key: 'subscription_status', label: 'Assinatura', fmt: (v) => (v ? badge(v) : '—') },
      { key: 'current_period_end', label: 'Vencimento', fmt: fmt.date }, { key: 'reseller', label: 'Revendedor' }],
  });
  $('#st').onchange = (e) => go('/master/empresas' + qs({ status: e.target.value }));
  $('#new').onclick = () => guard(newCompany);
}, M);

route('/master/empresa', async (q) => {
  const page = layout('Cliente');
  const d = await GET('/master/companies/' + q.id);
  const c = d.company, sub = d.subscriptions.find((s) => !['cancelled', 'ended'].includes(s.status));
  const act = (action, label) => async () => {
    const reason = action === 'activate' ? true : await confirmBox(`${label} "${c.trade_name}"? ${action === 'cancel' ? 'Os dados NÃO serão apagados.' : ''}`, action === 'cancel' ? { typed: 'CANCELAR' } : {});
    if (!reason) return;
    await guard(async () => { await POST(`/master/companies/${c.id}/status`, { action }); toast('Status atualizado', 'ok'); renderRoute(); });
  };
  mount(page, html`<div class="card"><div class="row space"><div><h1 style="margin:0">${c.trade_name} ${badge(c.status)}</h1><div class="muted">${c.legal_name} · CNPJ ${c.cnpj || '—'} · cadastrado em ${fmt.date(c.created_at)}</div></div>
    <div class="row"><button class="btn ghost" id="edit">Editar cadastro</button><button class="btn green" id="activate">Ativar</button><button class="btn ghost" id="suspend">Suspender</button>
    <button class="btn danger" id="block">Bloquear acesso</button><button class="btn ghost" id="renew">Renovar assinatura</button><button class="btn danger" id="cancel">Cancelar assinatura</button>
    <button class="btn ghost" id="export">${icon('download')} Exportar dados</button><button class="btn ghost" id="bkp">Backup da empresa</button><button class="btn danger" id="anon">Excluir (retenção)</button></div></div></div>
    <div class="grid2"><div class="card"><h3>Assinatura</h3>${sub ? html`<p>Plano <b>${sub.plan}</b> · ${CYCLES[sub.billing_cycle]} · ${fmt.money(sub.price - sub.discount)} ${badge(sub.status)}</p>
      <p class="muted small">Contratação ${fmt.date(sub.contracted_at)} · Ativação ${fmt.date(sub.activated_at)} · Vencimento ${fmt.date(sub.current_period_end)} · Tolerância ${sub.grace_days} dias</p>
      <button class="btn sm ghost" id="plan">Alterar plano</button>` : html`<p class="muted">Sem assinatura aberta.</p><button class="btn sm green" id="newsub">Nova assinatura</button>`}</div>
    <div class="card"><h3>Responsável</h3><p>${c.owner_name || '—'}<br><span class="muted">${c.owner_email || ''} · ${c.owner_whatsapp || c.owner_phone || ''}</span></p><p class="muted small">${[c.street, c.number, c.district, c.city, c.state].filter(Boolean).join(', ')}</p></div></div>
    <div class="card" id="tabs"></div>`);
  const on = (id, fn) => { const el = $('#' + id); if (el) el.onclick = () => guard(fn); };
  on('activate', act('activate', 'Ativar')); on('suspend', act('suspend', 'Suspender')); on('block', act('block', 'Bloquear o acesso de')); on('cancel', act('cancel', 'Cancelar a assinatura de'));
  on('export', () => download(`/master/companies/${c.id}/export`));
  on('bkp', async () => { const r = await POST('/master/backups', { kind: 'company', company_id: c.id }); toast(r.ok ? 'Backup verificado' : 'Falha: ' + r.error, r.ok ? 'ok' : 'err'); });
  on('anon', async () => { if (await confirmBox('Anonimizar dados pessoais desta empresa cancelada? Registros fiscais e financeiros são mantidos.', { typed: 'EXCLUIR' })) { await POST(`/master/companies/${c.id}/anonymize`, { confirm: 'EXCLUIR' }); toast('Dados anonimizados', 'ok'); renderRoute(); } });
  on('renew', async () => {
    const paid = await confirmBox('Gerar a cobrança do próximo período. Deseja já registrar como PAGA (confirmação manual de pagamento)?', { okLabel: 'Sim, já foi pago', danger: false });
    await POST(`/master/companies/${c.id}/renew`, { paid: !!paid }); toast(paid ? 'Renovada' : 'Cobrança gerada', 'ok'); renderRoute();
  });
  on('edit', async () => {
    const resellers = await GET('/master/resellers');
    await openForm({ title: 'Editar cadastro', fields: companyFields([], resellers, false), values: c, onSubmit: async (v) => {
      v.reseller_id = v.reseller_id ? Number(v.reseller_id) : null; if (v.state) v.state = v.state.toUpperCase();
      await PUT('/master/companies/' + c.id, v); toast('Cadastro atualizado', 'ok'); renderRoute();
    } });
  });
  on('plan', async () => { const plans = await GET('/master/plans'); await openForm({ title: 'Alterar plano', size: 'sm', fields: [{ name: 'plan_id', label: 'Plano', type: 'select', options: opts(plans), required: true }], values: { plan_id: sub.plan_id }, onSubmit: async (v) => { await PUT(`/master/companies/${c.id}/plan`, v); toast('Plano alterado', 'ok'); renderRoute(); } }); });
  on('newsub', async () => { const plans = await GET('/master/plans'); await openForm({ title: 'Nova assinatura', size: 'sm', fields: [{ name: 'plan_id', label: 'Plano', type: 'select', options: opts(plans.filter((p) => p.active)), required: true }, { name: 'billing_cycle', label: 'Periodicidade', type: 'select', options: Object.entries(CYCLES), empty: false }, { name: 'payment_method', label: 'Forma de pagamento', type: 'select', options: [['pix', 'Pix'], ['boleto', 'Boleto'], ['credit', 'Cartão']] }], onSubmit: async (v) => { await POST(`/master/companies/${c.id}/subscriptions`, v); toast('Assinatura criada; confirme o pagamento para ativar', 'ok'); renderRoute(); } }); });
  tabs($('#tabs'), ['Pagamentos', 'Usuários', 'Histórico'], (i, body) => {
    if (i === 0) dataTable(body, { rows: d.payments, search: false, columns: [{ key: 'id', label: '#' }, { key: 'due_date', label: 'Vencimento', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'method', label: 'Forma' }, { key: 'status', label: 'Status', fmt: badge }, { key: 'paid_at', label: 'Pago em', fmt: fmt.dt }],
      actions: (p) => [{ label: 'Confirmar pagamento', cls: 'green', show: p.status === 'pending', onClick: () => guard(async () => { await POST(`/master/payments/${p.id}/confirm`, {}); toast('Pagamento confirmado', 'ok'); renderRoute(); }) }] });
    if (i === 1) dataTable(body, { rows: d.users, search: false, columns: [{ key: 'name', label: 'Nome' }, { key: 'email', label: 'E-mail' }, { key: 'role', label: 'Perfil', fmt: (v) => ROLE_NAMES[v] }, { key: 'status', label: 'Status', fmt: badge }, { key: 'last_login_at', label: 'Último login', fmt: fmt.dt }],
      actions: (u) => [{ label: 'Redefinir senha', onClick: () => guard(async () => { const r = await POST(`/master/users/${u.id}/reset-password`); showSecret('Nova senha temporária', r.temporary_password); }) }] });
    if (i === 2) dataTable(body, { rows: d.history, columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'action', label: 'Operação' }, { key: 'user_name', label: 'Usuário' }, { key: 'data', label: 'Detalhes', fmt: (v) => html`<span class="small muted">${v ? JSON.stringify(v).slice(0, 120) : ''}</span>` }] });
  });
}, M);

// ---------------- USUARIOS ----------------
route('/master/usuarios', async (q) => {
  const page = layout('Gestão de usuários');
  const rows = await GET('/master/users' + qs({ role: q.role }));
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, {
    rows, toolbar: html`<select id="role"><option value="">Todos os perfis</option>${Object.entries(ROLE_NAMES).map(([k, l]) => html`<option value="${k}" ${q.role === k ? raw('selected') : ''}>${l}</option>`)}</select><button class="btn ghost" id="logs">Histórico de acessos</button><button class="btn green" id="newadm">${icon('plus')} Novo administrador</button>`,
    columns: [{ key: 'name', label: 'Nome' }, { key: 'email', label: 'E-mail' }, { key: 'role', label: 'Perfil', fmt: (v) => ROLE_NAMES[v] }, { key: 'company', label: 'Empresa' }, { key: 'status', label: 'Status', fmt: badge },
      { key: 'totp_enabled', label: '2FA', fmt: (v) => (v ? badge('active') : '—') }, { key: 'last_login_at', label: 'Último login', fmt: fmt.dt }, { key: 'active_sessions', label: 'Sessões', num: true }],
    actions: (u) => [
      { label: u.status === 'active' ? 'Suspender' : 'Ativar', onClick: () => guard(async () => { await POST(`/master/users/${u.id}/status`, { status: u.status === 'active' ? 'suspended' : 'active' }); renderRoute(); }) },
      { label: 'Bloquear', cls: 'danger', show: u.status !== 'blocked', onClick: () => guard(async () => { if (await confirmBox(`Bloquear ${u.name}?`)) { await POST(`/master/users/${u.id}/status`, { status: 'blocked' }); renderRoute(); } }) },
      { label: 'Senha', onClick: () => guard(async () => { if (await confirmBox(`Gerar nova senha temporária para ${u.name}?`, { danger: false })) { const r = await POST(`/master/users/${u.id}/reset-password`); showSecret('Senha temporária', r.temporary_password); } }) },
      { label: 'Sessões', onClick: () => guard(() => userSessions(u)) },
      { label: 'Excluir', cls: 'danger', onClick: () => guard(async () => { if (await confirmBox(`Exclusão controlada de ${u.name}: o acesso é removido e o histórico é mantido.`, { typed: 'EXCLUIR' })) { await POST(`/master/users/${u.id}/status`, { status: 'deleted' }); renderRoute(); } }) },
    ],
  });
  $('#role').onchange = (e) => go('/master/usuarios' + qs({ role: e.target.value }));
  $('#newadm').onclick = () => openForm({ title: 'Novo administrador', size: 'sm', fields: [{ name: 'name', label: 'Nome', required: true }, { name: 'email', label: 'E-mail', type: 'email', required: true }],
    onSubmit: async (v) => { const r = await POST('/master/users', { ...v, role: 'admin' }); showSecret('Senha temporária', r.temporary_password); renderRoute(); } });
  $('#logs').onclick = () => guard(async () => {
    const logs = await GET('/master/access-logs'); const m = modal({ title: 'Histórico de acessos' });
    dataTable(m.body, { rows: logs, columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'email', label: 'E-mail' }, { key: 'success', label: 'Resultado', fmt: (v) => (v ? badge('confirmed') : badge('failed')) }, { key: 'reason', label: 'Motivo' }, { key: 'ip', label: 'IP' }] });
  });
}, M);
async function userSessions(u) {
  const rows = await GET(`/master/users/${u.id}/sessions`);
  const m = modal({ title: `Sessões e dispositivos – ${u.name}` });
  dataTable(m.body, { rows, search: false, columns: [{ key: 'created_at', label: 'Início', fmt: fmt.dt }, { key: 'last_seen_at', label: 'Último uso', fmt: fmt.dt }, { key: 'ip', label: 'IP' }, { key: 'user_agent', label: 'Dispositivo', fmt: (v) => html`<span class="small">${(v || '').slice(0, 70)}</span>` }, { key: 'revoked_at', label: 'Situação', fmt: (v, r) => (v ? badge('cancelled') : new Date(r.expires_at) < new Date() ? badge('ended') : badge('active')) }],
    actions: (s) => [{ label: 'Revogar', cls: 'danger', show: !s.revoked_at && new Date(s.expires_at) > new Date(), onClick: () => guard(async () => { await DEL('/master/sessions/' + s.id); toast('Sessão revogada', 'ok'); m.close(); }) }] });
}

// ---------------- REVENDEDORES ----------------
const resellerFields = (all, isNew) => [
  { name: 'full_name', label: 'Nome completo', required: true, col: 8 }, { name: 'document', label: 'CPF/CNPJ', required: true, col: 4 },
  { name: 'email', label: 'E-mail (login)', type: 'email', required: true, col: 6 }, { name: 'phone', label: 'Telefone', col: 3 }, { name: 'whatsapp', label: 'WhatsApp', col: 3 },
  { name: 'address', label: 'Endereço' }, { name: 'pix_key', label: 'Chave Pix', col: 6 }, { name: 'bank_info', label: 'Dados bancários', col: 6 },
  { name: 'parent_reseller_id', label: 'Indicado por (revendedor)', type: 'select', options: opts(all, 'id', 'full_name'), empty: 'Nenhum', col: 6 },
  { name: 'white_label', label: 'Autorizar White Label', type: 'checkbox', col: 6 },
  ...(isNew ? [{ name: 'password', label: 'Senha (vazio = temporária)', type: 'password', col: 6, autocomplete: 'new-password' }] : []),
];
route('/master/revendedores', async () => {
  const page = layout('Revendedores');
  const rows = await GET('/master/resellers');
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, {
    rows, toolbar: html`<button class="btn green" id="new">${icon('plus')} Novo revendedor</button>`,
    columns: [{ key: 'full_name', label: 'Nome' }, { key: 'code', label: 'Código' }, { key: 'email', label: 'E-mail' }, { key: 'clients', label: 'Clientes', num: true },
      { key: 'commission_open', label: 'Comissão em aberto', num: true, fmt: fmt.money }, { key: 'white_label', label: 'White Label', fmt: (v) => (v ? badge('active') : '—') }, { key: 'status', label: 'Status', fmt: badge }, { key: 'created_at', label: 'Cadastro', fmt: fmt.date }],
    actions: (r) => [
      { label: 'Editar', onClick: () => openForm({ title: 'Editar revendedor', fields: resellerFields(rows.filter((x) => x.id !== r.id), false), values: r, onSubmit: async (v) => { v.parent_reseller_id = v.parent_reseller_id ? Number(v.parent_reseller_id) : null; await PUT('/master/resellers/' + r.id, v); toast('Salvo', 'ok'); renderRoute(); } }) },
      { label: 'Marca', show: r.white_label, onClick: () => openForm({ title: 'White Label', size: 'sm', fields: [{ name: 'brand_name', label: 'Nome comercial', required: true }, { name: 'logo_url', label: 'URL do logotipo' }, { name: 'primary_color', label: 'Cor principal', type: 'color' }, { name: 'accent_color', label: 'Cor de destaque', type: 'color' }, { name: 'custom_domain', label: 'Domínio personalizado', help: 'Aponte o DNS (CNAME) do domínio para este servidor.' }], values: { brand_name: r.full_name, primary_color: '#0b2545', accent_color: '#13a36e' }, onSubmit: async (v) => { await PUT(`/master/resellers/${r.id}/brand`, v); toast('Marca salva', 'ok'); } }) },
      { label: r.status === 'active' ? 'Suspender' : 'Reativar', cls: r.status === 'active' ? 'danger' : 'green', onClick: () => guard(async () => { await POST(`/master/resellers/${r.id}/status`, { status: r.status === 'active' ? 'suspended' : 'active' }); renderRoute(); }) },
    ],
  });
  $('#new').onclick = () => openForm({ title: 'Cadastro de revendedor', fields: resellerFields(rows, true), onSubmit: async (v) => {
    v.parent_reseller_id = v.parent_reseller_id ? Number(v.parent_reseller_id) : null;
    const r = await POST('/master/resellers', v); toast(`Revendedor criado – código ${r.reseller.code}`, 'ok');
    if (r.temporary_password) showSecret('Senha temporária do revendedor', r.temporary_password); renderRoute();
  } });
}, M);

// ---------------- PLANOS E CUPONS ----------------
const planFields = [
  { name: 'name', label: 'Nome', required: true, col: 6 }, { name: 'price_monthly', label: 'Preço mensal (R$)', type: 'money', required: true, col: 3 }, { name: 'setup_fee', label: 'Taxa de implantação', type: 'money', col: 3 },
  { name: 'description', label: 'Descrição' }, { name: 'max_branches', label: 'Limite de lojas', type: 'number', required: true, col: 4 }, { name: 'max_users', label: 'Limite de usuários', type: 'number', required: true, col: 4 },
  { name: 'trial_days', label: 'Dias de teste grátis', type: 'number', col: 4 }, { name: 'modules', label: 'Módulos incluídos', type: 'checks', options: Object.entries(MODULE_NAMES) },
  { name: 'is_custom', label: 'Plano personalizado (não aparece na página pública)', type: 'checkbox', col: 6 }, { name: 'active', label: 'Ativo', type: 'checkbox', col: 6 },
];
route('/master/planos', async () => {
  const page = layout('Planos e cupons');
  mount(page, html`<div class="card" id="p"></div><div class="card" id="c"></div>`);
  const [plans, coupons] = await Promise.all([GET('/master/plans'), GET('/master/coupons')]);
  dataTable($('#p'), {
    rows: plans, search: false, toolbar: html`<h2 style="margin:0">Planos</h2><div class="grow"></div><button class="btn green" id="np">${icon('plus')} Novo plano</button>`,
    columns: [{ key: 'name', label: 'Plano' }, { key: 'price_monthly', label: 'Mensal', num: true, fmt: fmt.money }, { key: 'setup_fee', label: 'Implantação', num: true, fmt: fmt.money }, { key: 'max_branches', label: 'Lojas', num: true }, { key: 'max_users', label: 'Usuários', num: true },
      { key: 'trial_days', label: 'Teste', num: true }, { key: 'modules', label: 'Módulos', fmt: (v) => html`<span class="small muted">${(v || []).length} módulos</span>` }, { key: 'subscriptions', label: 'Assinaturas', num: true }, { key: 'active', label: 'Status', fmt: (v) => badge(v ? 'active' : 'cancelled') }],
    actions: (p) => [
      { label: 'Editar', onClick: () => openForm({ title: 'Editar plano', fields: planFields, values: p, onSubmit: async (v) => { await PUT('/master/plans/' + p.id, v); toast('Plano salvo', 'ok'); renderRoute(); } }) },
      { label: 'Excluir', cls: 'danger', show: p.subscriptions === 0, onClick: () => guard(async () => { if (await confirmBox(`Excluir o plano ${p.name}?`)) { await DEL('/master/plans/' + p.id); renderRoute(); } }) },
    ],
  });
  $('#np').onclick = () => openForm({ title: 'Novo plano', fields: planFields, values: { active: true, trial_days: 7, modules: ['products', 'stock', 'sales', 'cash', 'customers'] }, onSubmit: async (v) => { await POST('/master/plans', v); toast('Plano criado', 'ok'); renderRoute(); } });
  dataTable($('#c'), {
    rows: coupons, search: false, toolbar: html`<h2 style="margin:0">Cupons promocionais</h2><div class="grow"></div><button class="btn green" id="nc">${icon('plus')} Novo cupom</button>`,
    columns: [{ key: 'code', label: 'Código' }, { key: 'percent_off', label: '% desc.', num: true, fmt: (v) => (v ? fmt.pct(v) : '—') }, { key: 'amount_off', label: 'R$ desc.', num: true, fmt: fmt.money }, { key: 'valid_until', label: 'Validade', fmt: fmt.date }, { key: 'used_count', label: 'Usos', num: true, fmt: (v, r) => `${v}${r.max_uses ? ' / ' + r.max_uses : ''}` }, { key: 'active', label: 'Status', fmt: (v) => badge(v ? 'active' : 'cancelled') }],
    actions: (c) => [{ label: c.active ? 'Desativar' : 'Ativar', onClick: () => guard(async () => { await POST(`/master/coupons/${c.id}/toggle`); renderRoute(); }) }],
  });
  $('#nc').onclick = () => openForm({ title: 'Novo cupom', size: 'sm', fields: [{ name: 'code', label: 'Código', required: true }, { name: 'percent_off', label: 'Desconto %', type: 'number', col: 6 }, { name: 'amount_off', label: 'Desconto R$', type: 'money', col: 6 }, { name: 'valid_until', label: 'Válido até', type: 'date', col: 6 }, { name: 'max_uses', label: 'Limite de usos', type: 'number', col: 6 }],
    onSubmit: async (v) => { await POST('/master/coupons', v); toast('Cupom criado', 'ok'); renderRoute(); } });
}, M);

// ---------------- ASSINATURAS / PAGAMENTOS ----------------
route('/master/assinaturas', async (q) => {
  const page = layout('Controle de assinaturas');
  const rows = await GET('/master/subscriptions' + qs({ status: q.status }));
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, {
    rows, onRow: (r) => go('/master/empresa?id=' + r.company_id),
    toolbar: html`<select id="st"><option value="">Todos</option>${['trial', 'pending', 'active', 'expiring', 'overdue', 'suspended', 'cancelled', 'ended'].map((s) => html`<option value="${s}" ${q.status === s ? raw('selected') : ''}>${STATUS[s][0]}</option>`)}</select><button class="btn ghost" id="job" title="Executa as regras automáticas de vencimento agora">Executar rotina diária</button>`,
    columns: [{ key: 'company', label: 'Empresa' }, { key: 'plan', label: 'Plano' }, { key: 'billing_cycle', label: 'Ciclo', fmt: (v) => CYCLES[v] }, { key: 'price', label: 'Valor', num: true, fmt: (v, r) => fmt.money(v - r.discount) },
      { key: 'status', label: 'Status', fmt: badge }, { key: 'current_period_end', label: 'Vencimento', fmt: fmt.date }, { key: 'reseller', label: 'Revendedor' }],
  });
  $('#st').onchange = (e) => go('/master/assinaturas' + qs({ status: e.target.value }));
  $('#job').onclick = () => guard(async () => { const s = await POST('/master/jobs/daily'); toast(`Rotina executada: ${s.expiring} a vencer, ${s.overdue} em atraso, ${s.suspended} suspensas, ${s.commissions_released} comissões liberadas`, 'ok'); renderRoute(); });
}, M);
route('/master/pagamentos', async (q) => {
  const page = layout('Pagamentos de assinaturas');
  const rows = await GET('/master/payments' + qs({ status: q.status }));
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  mount(box, '');
  const gw = await GET('/master/gateway');
  const info = document.createElement('div'); info.className = 'banner ' + (gw.mercadopago ? 'ok' : 'warn');
  info.textContent = gw.mercadopago ? 'Mercado Pago ativo: pagamentos aprovados são confirmados automaticamente. Use "Link de pagamento" para enviar a cobrança ao cliente.' : 'Mercado Pago não configurado: confirme os pagamentos manualmente após conferir o recebimento.';
  box.before(info);
  dataTable(box, {
    rows, toolbar: html`<select id="st"><option value="">Todos</option>${['pending', 'confirmed', 'refunded', 'failed', 'fraud'].map((s) => html`<option value="${s}" ${q.status === s ? raw('selected') : ''}>${STATUS[s][0]}</option>`)}</select>${gw.mercadopago ? html`<button class="btn ghost" id="rec">Verificar pagamentos no Mercado Pago</button>` : ''}`,
    columns: [{ key: 'id', label: '#' }, { key: 'company', label: 'Empresa' }, { key: 'due_date', label: 'Vencimento', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'method', label: 'Forma' }, { key: 'is_first', label: '1ª cobrança', fmt: (v) => (v ? 'Sim' : '') }, { key: 'status', label: 'Status', fmt: badge }, { key: 'paid_at', label: 'Pago em', fmt: fmt.dt }],
    actions: (p) => [
      { label: 'Link de pagamento', show: gw.mercadopago && ['pending', 'failed'].includes(p.status), onClick: () => guard(async () => {
        const r = await POST(`/master/payments/${p.id}/checkout`);
        const msg = `Olá! Segue o link para pagamento da sua assinatura ARCA TROPICAL (${fmt.money(p.amount)}): ${r.url}`;
        const m = modal({ title: `Link de pagamento – ${p.company}`, size: 'sm', body: html`<p class="small">Pix, boleto ou cartão. A confirmação é automática.</p><p><code class="secret">${r.url}</code></p><div class="row"><button class="btn ghost" id="cpl">Copiar</button><a class="btn green" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">Enviar por WhatsApp</a></div>` });
        $('#cpl', m.body).onclick = () => navigator.clipboard.writeText(r.url).then(() => toast('Link copiado', 'ok'));
      }) },
      { label: 'Confirmar', cls: 'green', show: ['pending', 'failed'].includes(p.status), onClick: () => openForm({ title: `Confirmar pagamento #${p.id} – ${fmt.money(p.amount)}`, size: 'sm', fields: [{ name: 'method', label: 'Forma', type: 'select', options: [['pix', 'Pix'], ['boleto', 'Boleto'], ['credit', 'Cartão'], ['transfer', 'Transferência']] }, { name: 'gateway_ref', label: 'Identificador / comprovante' }], submitLabel: 'Confirmar recebimento', onSubmit: async (v) => { await POST(`/master/payments/${p.id}/confirm`, v); toast('Pagamento confirmado; assinatura ativada', 'ok'); renderRoute(); } }) },
      { label: 'Estornar', cls: 'danger', show: p.status === 'confirmed', onClick: () => guard(async () => { if (await confirmBox('Estornar este pagamento? As comissões vinculadas serão revertidas.')) { await POST(`/master/payments/${p.id}/reverse`, { reason: 'refund' }); renderRoute(); } }) },
      { label: 'Fraude', cls: 'danger', show: p.status === 'confirmed', onClick: () => guard(async () => { if (await confirmBox('Marcar como fraude?')) { await POST(`/master/payments/${p.id}/reverse`, { reason: 'fraud' }); renderRoute(); } }) },
    ],
  });
  $('#st').onchange = (e) => go('/master/pagamentos' + qs({ status: e.target.value }));
  const rec = $('#rec'); if (rec) rec.onclick = () => guard(async () => { const r = await POST('/master/payments/reconcile'); toast(`${r.checked} cobrança(s) verificada(s), ${r.confirmed} confirmada(s)`, 'ok'); renderRoute(); });
}, M);

// ---------------- COMISSOES / SAQUES ----------------
const KIND = { first_sale: 'Primeira venda', recurring: 'Recorrente', referral: 'Indicação', bonus: 'Bônus', chargeback: 'Estorno' };
route('/master/comissoes', async () => {
  const page = layout('Comissões');
  mount(page, html`<div class="card" id="rules"></div><div class="card" id="list"></div>`);
  const [rule, rows] = await Promise.all([GET('/master/commission-rules'), GET('/master/commissions')]);
  const ruleFields = [{ name: 'first_sale_pct', label: '% primeira venda', type: 'number', col: 4 }, { name: 'recurring_pct', label: '% mensalidades recorrentes', type: 'number', col: 4 }, { name: 'referral_pct', label: '% indicação de revendedor', type: 'number', col: 4 },
    { name: 'fixed_amount', label: 'Comissão fixa por pagamento (R$)', type: 'money', col: 4 }, { name: 'release_days', label: 'Prazo de liberação (dias)', type: 'number', col: 4 }, { name: 'min_withdrawal', label: 'Saque mínimo (R$)', type: 'money', col: 4 }];
  mount($('#rules'), html`<div class="row space"><h2 style="margin:0">Regras de comissão</h2><button class="btn ghost" id="er">Editar regras</button></div>
    <p>${fmt.pct(rule.first_sale_pct)} na primeira venda · ${fmt.pct(rule.recurring_pct)} nas recorrentes · ${fmt.pct(rule.referral_pct)} por indicação de revendedor · fixo ${fmt.money(rule.fixed_amount)} · liberação em ${rule.release_days} dias · saque mínimo ${fmt.money(rule.min_withdrawal)}</p>
    <p class="muted small">Comissões só são geradas sobre pagamentos confirmados. Estornos e fraudes revertem comissões não pagas e geram débito sobre as já pagas.</p>`);
  $('#er').onclick = () => openForm({ title: 'Regras de comissão', fields: ruleFields, values: rule, onSubmit: async (v) => { await PUT('/master/commission-rules', v); toast('Regras atualizadas (valem para novos pagamentos)', 'ok'); renderRoute(); } });
  dataTable($('#list'), { rows, columns: [{ key: 'created_at', label: 'Data', fmt: fmt.date }, { key: 'reseller', label: 'Revendedor' }, { key: 'company', label: 'Cliente' }, { key: 'kind', label: 'Tipo', fmt: (v) => KIND[v] }, { key: 'base_amount', label: 'Base', num: true, fmt: fmt.money }, { key: 'pct', label: '%', num: true, fmt: fmt.pct }, { key: 'amount', label: 'Comissão', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'release_at', label: 'Liberação', fmt: fmt.date }] });
}, M);
route('/master/saques', async () => {
  const page = layout('Saques de revendedores');
  const rows = await GET('/master/withdrawals');
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  const decide = (w, decision, msg) => guard(async () => { if (await confirmBox(msg, { danger: decision === 'reject' })) { await POST(`/master/withdrawals/${w.id}/decide`, { decision }); toast('Saque atualizado', 'ok'); renderRoute(); } });
  dataTable(box, {
    rows, columns: [{ key: 'requested_at', label: 'Solicitado', fmt: fmt.dt }, { key: 'reseller', label: 'Revendedor' }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'pix_key', label: 'Pix' }, { key: 'bank_info', label: 'Banco' }, { key: 'status', label: 'Status', fmt: badge }, { key: 'decided_at', label: 'Decisão', fmt: fmt.dt }],
    actions: (w) => [
      { label: 'Aprovar', cls: 'green', show: w.status === 'requested', onClick: () => decide(w, 'approve', `Aprovar saque de ${fmt.money(w.amount)} para ${w.reseller}?`) },
      { label: 'Marcar como pago', cls: 'green', show: w.status === 'approved', onClick: () => decide(w, 'paid', `Confirmar que ${fmt.money(w.amount)} foi transferido para ${w.reseller}?`) },
      { label: 'Recusar', cls: 'danger', show: ['requested', 'approved'].includes(w.status), onClick: () => decide(w, 'reject', 'Recusar este saque? As comissões voltam ao saldo disponível.') },
    ],
  });
}, M);

// ---------------- RELATORIOS ----------------
route('/master/relatorios', async () => {
  const page = layout('Relatórios da plataforma');
  mount(page, html`<div class="card"><p>Exporte as listas da plataforma para Excel (CSV) ou imprima em PDF pelo navegador.</p><div class="row">
    ${[['companies', 'Empresas'], ['subscriptions', 'Assinaturas'], ['payments', 'Pagamentos'], ['commissions', 'Comissões'], ['resellers', 'Revendedores'], ['users', 'Usuários']].map(([k, l]) => html`<button class="btn ghost" data-k="${k}">${icon('download')} ${l}</button>`)}
    <button class="btn ghost" data-print>Imprimir / PDF</button></div></div><div class="card printable" id="prev"></div>`);
  $$('[data-k]', page).forEach((b) => b.onclick = () => guard(async () => {
    const rows = await GET('/master/' + b.dataset.k);
    const cols = rows.length ? Object.keys(rows[0]).filter((k) => typeof rows[0][k] !== 'object' || rows[0][k] === null) : [];
    const csv = [cols.join(';'), ...rows.map((r) => cols.map((c) => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(';'))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = `${b.dataset.k}-${today()}.csv`; a.click();
    dataTable($('#prev'), { rows, columns: cols.slice(0, 9).map((k) => ({ key: k, label: k })) });
  }));
}, M);

// ---------------- BACKUP ----------------
route('/master/backup', async () => {
  const page = layout('Central de Backup');
  const d = await GET('/master/backups');
  const companies = await GET('/master/companies');
  mount(page, html`${!d.encrypted ? html`<div class="banner warn">BACKUP_ENCRYPTION_KEY não configurada: os backups estão sendo gravados sem criptografia.</div>` : ''}
    ${!d.offsite_configured ? html`<div class="banner warn">Armazenamento externo não configurado (BACKUP_OFFSITE_COMMAND). Os arquivos estão apenas no servidor principal.</div>` : ''}
    ${kpis([{ k: 'Último backup', v: d.last ? fmt.dt(d.last.at) : 'Nenhum', cls: d.last ? 'green' : 'red' }, { k: 'Tamanho', v: d.last ? fmt.bytes(d.last.size_bytes) : '—' }, { k: 'Situação', v: d.last ? 'Verificado' : '—' },
      { k: 'Backups armazenados', v: d.stored_count }, { k: 'Espaço utilizado', v: fmt.bytes(d.used_bytes) }, { k: 'Próxima execução', v: fmt.dt(d.next_run) }])}
    <div class="card row"><button class="btn green" id="full">${icon('db')} Backup manual completo</button>
      <select id="co" style="max-width:280px"><option value="">Backup individual de empresa…</option>${companies.map((c) => html`<option value="${c.id}">${c.trade_name}</option>`)}</select><button class="btn ghost" id="cob">Gerar</button>
      <span class="muted small">Automático: diário, semanal (domingo) e mensal (dia 1). Retenção configurável em Configurações.</span></div>
    <div class="card" id="hist"></div>`);
  $('#full').onclick = () => guard(async () => { toast('Backup em andamento…'); const r = await POST('/master/backups', { kind: 'manual' }); toast(r.ok ? 'Backup concluído e verificado' : 'Falha: ' + r.error, r.ok ? 'ok' : 'err'); renderRoute(); });
  $('#cob').onclick = () => guard(async () => { if (!$('#co').value) return toast('Escolha a empresa', 'err'); const r = await POST('/master/backups', { kind: 'company', company_id: Number($('#co').value) }); toast(r.ok ? 'Backup da empresa verificado' : 'Falha', r.ok ? 'ok' : 'err'); renderRoute(); });
  dataTable($('#hist'), {
    rows: d.history, columns: [{ key: 'id', label: '#' }, { key: 'started_at', label: 'Início', fmt: fmt.dt }, { key: 'kind', label: 'Tipo' }, { key: 'company', label: 'Empresa' }, { key: 'size_bytes', label: 'Tamanho', num: true, fmt: fmt.bytes }, { key: 'status', label: 'Situação', fmt: badge }, { key: 'error', label: 'Observação', fmt: (v) => html`<span class="small muted">${v || ''}</span>` }],
    actions: (b) => [
      { label: 'Verificar', show: !!b.file_path, onClick: () => guard(async () => { const r = await POST(`/master/backups/${b.id}/verify`); toast(r.ok ? 'Integridade confirmada' : 'Falha: ' + r.error, r.ok ? 'ok' : 'err'); renderRoute(); }) },
      { label: 'Baixar', show: b.status === 'verified' && !!b.file_path, onClick: () => download(`/master/backups/${b.id}/download`) },
      { label: 'Restaurar empresa', cls: 'danger', show: b.kind === 'company' && b.status === 'verified' && !!b.file_path, onClick: () => guard(async () => {
        const ok = await confirmBox(`Restaurar os dados operacionais de "${b.company}" para o estado deste backup? Um backup de segurança do estado atual será criado antes.`, { typed: 'RESTAURAR' });
        if (ok) { const r = await POST(`/master/backups/${b.id}/restore-company`, { confirm: 'RESTAURAR' }); toast(`Restaurado. Backup de segurança #${r.safety_backup_id}`, 'ok'); renderRoute(); }
      }) },
    ],
  });
}, M);

// ---------------- CONFIGURACOES ----------------
route('/master/configuracoes', async () => {
  const page = layout('Configurações');
  const s = await GET('/master/settings');
  const sub = s.subscription || {}, ret = s.backup_retention || {};
  mount(page, html`<div class="grid2"><div class="card"><h2>Assinaturas</h2><form class="form" id="fs">
    <label class="f c6">Tolerância após vencimento (dias)<input name="grace_days" type="number" value="${sub.grace_days ?? 5}"></label>
    <label class="f c6">Avisos antes do vencimento (dias, separados por vírgula)<input name="warn" value="${(sub.warn_days_before || [7, 3, 1]).join(',')}"></label>
    <label class="f c6">Retenção após cancelamento (dias)<input name="retention_days" type="number" value="${sub.retention_days ?? 90}"></label>
    <div><button class="btn green">Salvar</button></div></form></div>
    <div class="card"><h2>Retenção de backups</h2><form class="form" id="fb">
    <label class="f c4">Diários<input name="daily" type="number" value="${ret.daily ?? 30}"></label><label class="f c4">Semanais<input name="weekly" type="number" value="${ret.weekly ?? 12}"></label>
    <label class="f c4">Mensais<input name="monthly" type="number" value="${ret.monthly ?? 12}"></label><label class="f c4">Manuais<input name="manual" type="number" value="${ret.manual ?? 30}"></label>
    <div><button class="btn green">Salvar</button></div></form></div>
    <div class="card"><h2>Minha conta</h2><button class="btn ghost" id="sess">Minhas sessões ativas</button></div>
    <div class="card" id="integ" style="grid-column:1/-1"><h2>Integrações</h2></div></div>`);
  const [gw, cfg] = await Promise.all([GET('/master/gateway'), GET('/master/integrations')]);
  const st = (ok) => (ok ? badge('active') : html`<span class="badge amber">Não configurado</span>`);
  const sec = (k) => (cfg[k] ? 'configurado – deixe vazio para manter' : '');
  mount($('#integ'), html`<h2>Integrações</h2>
    <p class="small muted">As chaves ficam criptografadas no banco e nunca são mostradas de volta. Campos de senha vazios mantêm o valor atual.</p>
    <form class="form" id="fi">
      <div class="sec">Mercado Pago ${st(gw.mercadopago)}</div>
      <label class="f c6">Access Token de produção<input name="mp_access_token" type="password" autocomplete="off" placeholder="${sec('mp_access_token') || 'APP_USR-...'}"></label>
      <label class="f c6">Assinatura secreta do webhook<input name="mp_webhook_secret" type="password" autocomplete="off" placeholder="${sec('mp_webhook_secret')}"></label>
      <div class="small muted c12">No painel do Mercado Pago → Suas integrações → Webhooks, cadastre a URL <code>${gw.webhook_url}</code> com o evento <b>Pagamentos</b> e copie a assinatura secreta.</div>
      <div class="sec">E-mail de envio (SMTP) ${st(gw.smtp)}</div>
      <label class="f c4">Servidor<input name="smtp_host" value="${cfg.smtp_host || 'smtp.hostinger.com'}"></label>
      <label class="f c2" style="grid-column:span 2">Porta<input name="smtp_port" value="${cfg.smtp_port || '465'}"></label>
      <label class="f c6">Usuário (e-mail)<input name="smtp_user" value="${cfg.smtp_user || ''}" placeholder="nao-responda@arcasistemas.online"></label>
      <label class="f c6">Senha<input name="smtp_pass" type="password" autocomplete="new-password" placeholder="${sec('smtp_pass')}"></label>
      <label class="f c6">Remetente<input name="smtp_from" value="${cfg.smtp_from || ''}" placeholder="ARCA TROPICAL &lt;nao-responda@arcasistemas.online&gt;"></label>
      <div class="sec">Cloudflare R2 – cópia externa dos backups ${st(gw.offsite_backup)}</div>
      <label class="f c6">Account ID<input name="r2_account_id" value="${cfg.r2_account_id || ''}"></label>
      <label class="f c6">Bucket<input name="r2_bucket" value="${cfg.r2_bucket || 'arca-backups'}"></label>
      <label class="f c6">Access Key ID<input name="r2_access_key_id" value="${cfg.r2_access_key_id || ''}"></label>
      <label class="f c6">Secret Access Key<input name="r2_secret_access_key" type="password" autocomplete="off" placeholder="${sec('r2_secret_access_key')}"></label>
      <div class="row c12"><button class="btn green">Salvar integrações</button><button type="button" class="btn ghost" data-test="mercadopago">Testar Mercado Pago</button><button type="button" class="btn ghost" data-test="smtp">Enviar e-mail de teste</button><button type="button" class="btn ghost" data-test="r2">Testar envio ao R2</button></div>
    </form>
    ${gw.events.length ? html`<h3 style="margin-top:18px">Últimos avisos do Mercado Pago</h3><div id="ev"></div>` : ''}`);
  if (gw.events.length) dataTable($('#ev'), { rows: gw.events, search: false, columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'resource_id', label: 'Pagamento MP' }, { key: 'status', label: 'Resultado' }, { key: 'error', label: 'Erro' }] });
  $('#fi').onsubmit = (e) => guard(async () => {
    e.preventDefault();
    const body = Object.fromEntries([...new FormData(e.target).entries()].map(([k, v]) => [k, String(v).trim()]));
    await PUT('/master/integrations', body); toast('Integrações salvas', 'ok'); renderRoute();
  });
  $$('[data-test]').forEach((b) => b.onclick = () => guard(async () => {
    b.disabled = true;
    try { const r = await POST('/master/integrations/test', { kind: b.dataset.test }); toast(b.dataset.test === 'mercadopago' ? `Mercado Pago OK – conta ${r.account}` : b.dataset.test === 'smtp' ? `E-mail de teste enviado para ${r.sent_to}` : `Arquivo de teste enviado para ${r.to}`, 'ok'); }
    finally { b.disabled = false; }
  }));
  $('#fs').onsubmit = (e) => guard(async () => { e.preventDefault(); const f = e.target.elements; await PUT('/master/settings/subscription', { grace_days: Number(f.grace_days.value), warn_days_before: f.warn.value.split(',').map(Number).filter(Boolean), retention_days: Number(f.retention_days.value) }); toast('Salvo', 'ok'); });
  $('#fb').onsubmit = (e) => guard(async () => { e.preventDefault(); const f = e.target.elements; await PUT('/master/settings/backup_retention', Object.fromEntries(['daily', 'weekly', 'monthly', 'manual'].map((k) => [k, Number(f[k].value)]))); toast('Salvo', 'ok'); });
  $('#sess').onclick = () => guard(mySessions);
}, M);
async function mySessions() {
  const rows = await GET('/auth/sessions'); const m = modal({ title: 'Sessões ativas' });
  dataTable(m.body, { rows, search: false, columns: [{ key: 'created_at', label: 'Início', fmt: fmt.dt }, { key: 'last_seen_at', label: 'Último uso', fmt: fmt.dt }, { key: 'ip', label: 'IP' }, { key: 'user_agent', label: 'Dispositivo', fmt: (v, r) => html`<span class="small">${(v || '').slice(0, 60)}</span> ${r.current ? badge('active') : ''}` }],
    actions: (s) => [{ label: 'Encerrar', cls: 'danger', show: !s.current, onClick: () => guard(async () => { await DEL('/auth/sessions/' + s.id); m.close(); toast('Sessão encerrada', 'ok'); }) }] });
}

route('/master/auditoria', async (q) => {
  const page = layout('Auditoria');
  const rows = await GET('/master/audit' + qs({ action: q.action }));
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, { rows, toolbar: html`<input id="act" placeholder="Filtrar por operação (ex.: subscription)" value="${q.action || ''}"><button class="btn ghost" id="go">Buscar</button>`,
    columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'action', label: 'Operação' }, { key: 'user_name', label: 'Usuário' }, { key: 'company', label: 'Empresa' }, { key: 'entity', label: 'Entidade', fmt: (v, r) => (v ? `${v} #${r.entity_id || ''}` : '—') }, { key: 'ip', label: 'IP' }, { key: 'data', label: 'Detalhes', fmt: (v) => html`<span class="small muted">${v ? JSON.stringify(v).slice(0, 100) : ''}</span>` }] });
  $('#go').onclick = () => go('/master/auditoria' + qs({ action: $('#act').value }));
}, M);
route('/master/suporte', async () => {
  const page = layout('Suporte');
  const rows = await GET('/master/notifications');
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, { rows, columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'kind', label: 'Tipo', fmt: (v) => ({ contact: 'Contato', backup_failed: 'Falha de backup' }[v] || v) }, { key: 'title', label: 'Assunto' }, { key: 'body', label: 'Mensagem', fmt: (v) => html`<span class="small" style="white-space:pre-wrap">${v}</span>` }, { key: 'read_at', label: 'Lida', fmt: (v) => (v ? 'Sim' : html`<b>Não</b>`) }],
    actions: (n) => [{ label: 'Marcar lida', show: !n.read_at, onClick: () => guard(async () => { await POST(`/master/notifications/${n.id}/read`); renderRoute(); }) }] });
}, M);
