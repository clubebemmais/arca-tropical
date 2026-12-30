/* Painel Master */
'use strict';
const M = { roles: ['admin'], auth: true };
const opts = (list, v = 'id', l = 'name') => list.map((x) => [x[v], x[l]]);

const ACTION_LABELS = {
  'company.created': ['Nova empresa cadastrada', '🏪'], 'subscription.payment_confirmed': ['Pagamento confirmado', '💰'], 'subscription.overdue': ['Assinatura em atraso', '⏰'],
  'subscription.suspended': ['Acesso suspenso', '⛔'], 'company.cancelled': ['Assinatura cancelada', '✖️'], 'company.blocked': ['Empresa bloqueada', '🔒'], 'company.active': ['Empresa ativada', '✅'],
  'reseller.created': ['Novo revendedor', '🤝'], 'withdrawal.requested': ['Saque solicitado', '🏦'], 'withdrawal.paid': ['Saque pago', '🏦'], 'backup.manual': ['Backup manual', '🗄️'],
  'plan.created': ['Plano criado', '📦'], 'plan.updated': ['Plano alterado', '📦'], 'integrations.updated': ['Integrações alteradas', '⚙️'], 'user.password_changed': ['Senha alterada', '🔑'],
  'sale.created': ['Venda registrada', '🧾'], 'sale.cancelled': ['Venda cancelada', '↩️'], 'sale.returned': ['Devolução registrada', '↩️'], 'cash.opened': ['Caixa aberto', '🔓'], 'cash.closed': ['Caixa fechado', '🔐'],
  'cash.withdrawal': ['Sangria de caixa', '💸'], 'cash.supply': ['Suprimento de caixa', '💵'], 'customer.created': ['Cliente cadastrado', '🙋'], 'stock.in': ['Entrada de estoque', '📥'], 'stock.out': ['Saída de estoque', '📤'],
  'stock.inventory': ['Inventário', '📋'], 'stock.transfer': ['Transferência de estoque', '🔀'], 'purchase.created': ['Compra registrada', '🛒'], 'purchase.received': ['Mercadoria recebida', '📦'],
  'subscription.renew': ['Renovação gerada', '🔁'], 'subscription.expiring': ['Assinatura a vencer', '📅'], 'backup.company': ['Backup de empresa', '🗄️'], 'backup.verified': ['Backup verificado', '🗄️'],
  'company.updated': ['Cadastro atualizado', '✏️'], 'company.business_type': ['Tipo de comércio alterado', '🏪'], 'store.business_type': ['Loja escolheu o tipo de comércio', '🏪'], 'companies.bulk_business_type': ['Tipo de comércio alterado em massa', '🏪'], 'company.suspended': ['Empresa suspensa', '⛔'], 'company.exported': ['Dados exportados', '📤'], 'subscription.plan_changed': ['Plano alterado', '🔄'],
  'user.2fa_enabled': ['2FA ativado', '🛡️'], 'user.password_reset': ['Senha redefinida', '🔑'], 'product.updated': ['Produto alterado', '✏️'], 'payable.paid': ['Conta paga', '💳'], 'receivable.received': ['Recebimento', '💰'], 'product.created': ['Produto cadastrado', '📦'], 'staff.created': ['Funcionário criado', '👤'], 'subscription.checkout_link': ['Link de pagamento gerado', '🔗'],
};
const actionLabel = (a) => ACTION_LABELS[a] || [a.split('.').pop().replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()), '•'];
const ago = (d) => { const s = Math.max(1, Math.round((Date.now() - new Date(d)) / 1000)); if (s < 60) return 'agora'; const m = Math.round(s / 60); if (m < 60) return `há ${m} min`; const h = Math.round(m / 60); if (h < 24) return `há ${h} h`; return fmt.date(d); };
function countUp(el, to, f) { const t0 = performance.now(); const run = (t) => { const k = Math.min(1, (t - t0) / 900); el.textContent = f(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(run); else el.textContent = f(to); }; requestAnimationFrame(run); }
function spark(canvas, data, color) {
  if (!window.Chart || !canvas) return;
  if (data.length < 2) data = [0, ...(data.length ? data : [0])];
  const g = canvas.getContext('2d').createLinearGradient(0, 0, 0, 60); g.addColorStop(0, color + '66'); g.addColorStop(1, color + '00');
  App.charts.push(new Chart(canvas, { type: 'line', data: { labels: data.map((_, i) => i), datasets: [{ data, borderColor: color, backgroundColor: g, fill: true, tension: .4, pointRadius: 0, borderWidth: 2 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { enabled: false } }, scales: { x: { display: false }, y: { display: false, beginAtZero: true } }, animation: { duration: 900 } } }));
}

route('/master', async (q) => {
  const page = layout('Dashboard administrativo');
  const presets = [['7d', 'Últimos 7 dias', 7], ['30d', '30 dias', 30], ['90d', '90 dias', 90], ['12m', '12 meses', 365]];
  const range = q.range || (q.from ? 'custom' : '12m');
  const days = (presets.find((p) => p[0] === range) || [])[2];
  const from = q.from || daysAgo(days || 365), to = q.to || today();
  const d = await GET('/master/dashboard' + qs({ from, to }));
  const c = d.counts, ch = d.charts, at = d.attention;
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const L = (a) => a.map((x) => { const [y, m] = x.month.split('-'); return ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][m - 1] + '/' + y.slice(2); });
  const V = (a, k = 'total') => a.map((x) => Number(x[k]));
  const growthTxt = d.growth.pct == null ? 'primeiro mês' : `${d.growth.pct >= 0 ? '▲' : '▼'} ${fmt.pct(Math.abs(d.growth.pct))} vs mês anterior`;

  const alerts = [
    at.payments_overdue > 0 && ['red', '⏰', `${at.payments_overdue} cobrança(s) vencida(s) sem pagamento`, '/master/pagamentos?status=pending', 'Ver cobranças'],
    at.withdrawals_open > 0 && ['amber', '🏦', `${at.withdrawals_open} saque(s) aguardando você · ${fmt.money(at.withdrawals_amount)}`, '/master/saques', 'Analisar'],
    c.subs_expiring > 0 && ['amber', '📅', `${c.subs_expiring} assinatura(s) próximas do vencimento`, '/master/assinaturas?status=expiring', 'Ver'],
    at.companies_pending > 0 && ['blue', '🕓', `${at.companies_pending} cliente(s) aguardando o 1º pagamento`, '/master/empresas?status=pending', 'Ver'],
    at.support_unread > 0 && ['blue', '💬', `${at.support_unread} mensagem(ns) de suporte não lida(s)`, '/master/suporte', 'Abrir'],
    at.backup_status === 'failed' ? ['red', '🗄️', 'O último backup falhou', '/master/backup', 'Verificar'] : !at.backup_at ? ['amber', '🗄️', 'Nenhum backup verificado ainda', '/master/backup', 'Fazer backup'] : null,
  ].filter(Boolean);

  mount(page, html`<div class="dash">
    <div class="dash-hero"><div><div class="dash-hello">${hello}, ${App.state.me.user.name.split(' ')[0]} 👋</div>
      <div class="dash-sub">${(() => { const t = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1); })()} · atualizado às <span id="upd">${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></div></div>
      <div class="dash-tools"><div class="seg">${presets.map(([k, l]) => html`<button data-r="${k}" class="${range === k ? 'on' : ''}">${l}</button>`)}<button data-r="custom" class="${range === 'custom' ? 'on' : ''}">Período…</button></div>
        <button class="btn green" id="newc">${icon('plus')} Novo cliente</button><button class="iconbtn dash-ref" id="ref" title="Atualizar">${icon('repeat')}</button></div></div>
    <div class="dash-custom ${range === 'custom' ? '' : 'hidden'}" id="custom"><input type="date" id="from" value="${from}"><span>até</span><input type="date" id="to" value="${to}"><button class="btn ghost sm" id="apply">Aplicar</button></div>

    <div class="dash-top">
      ${[['MRR · receita recorrente', d.mrr, 'money', `ARR ${fmt.money(d.arr)}`, 'g1', V(ch.revenue_by_month)],
        ['Faturamento do mês', d.revenue.month, 'money', `Hoje ${fmt.money(d.revenue.day)} · Semana ${fmt.money(d.revenue.week)}`, 'g2', V(ch.revenue_by_month)],
        ['Clientes ativos', c.active, 'int', `${c.companies} empresas · ${c.branches} lojas`, 'g3', V(ch.subscribers)],
        ['Novos clientes no mês', d.growth.this_month, 'int', growthTxt, 'g4', V(ch.new_companies)]].map(([k, v, t, sub, cls, data], i) => html`
        <div class="dash-big ${cls}"><div class="k">${k}</div><div class="v" data-v="${v}" data-t="${t}">0</div><div class="s">${sub}</div><div class="sp"><canvas id="sp${i}"></canvas></div></div>`)}
    </div>

    ${alerts.length ? html`<div class="dash-card dash-alerts"><div class="dash-h"><h3>Precisa da sua atenção</h3><span class="badge red">${alerts.length}</span></div>
      ${alerts.map(([col, ic, txt, href, cta]) => html`<a class="dash-alert ${col}" href="#${href}"><span class="ic">${ic}</span><span class="t">${txt}</span><span class="cta">${cta} →</span></a>`)}</div>`
      : html`<div class="dash-card dash-ok">✅ Tudo em dia: nenhuma pendência no momento.</div>`}

    <div class="dash-grid">
      <div class="dash-card dash-main"><div class="dash-h"><h3>Evolução</h3><div class="seg sm" id="tabs">
        ${[['rev', 'Faturamento'], ['sub', 'Assinantes'], ['new', 'Novas empresas'], ['can', 'Cancelamentos'], ['com', 'Comissões']].map(([k, l], i) => html`<button data-t="${k}" class="${i === 0 ? 'on' : ''}">${l}</button>`)}</div></div>
        <div class="dash-chart"><canvas id="main"></canvas></div></div>
      <div class="dash-card"><div class="dash-h"><h3>Clientes por situação</h3></div><div class="dash-donut"><canvas id="donut"></canvas><div class="center"><b>${c.companies}</b><span>empresas</span></div></div>
        <div class="dash-legend" id="legend"></div></div>
    </div>

    <div class="dash-mini">
      ${[['Lojas cadastradas', c.branches, 'blue', '/master/empresas', '🏬'], ['Pendentes', c.pending, 'amber', '/master/empresas?status=pending', '🕓'], ['Em atraso', c.overdue, 'red', '/master/empresas?status=overdue', '⏰'], ['Bloqueados/suspensos', c.blocked, 'red', '/master/empresas?status=suspended', '⛔'],
        ['Cancelados', c.cancelled, 'gray', '/master/empresas?status=cancelled', '✖️'], ['Assinaturas vigentes', c.subs_current, 'green', '/master/assinaturas?status=active', '🔁'], ['Próx. do vencimento', c.subs_expiring, 'amber', '/master/assinaturas?status=expiring', '📅'],
        ['Vencidas', c.subs_expired, 'red', '/master/assinaturas?status=overdue', '📉'], ['Usuários', c.users, 'blue', '/master/usuarios', '👥'], ['Revendedores ativos', `${c.resellers_active}/${c.resellers}`, 'blue', '/master/revendedores', '🤝'],
        ['Comissões pendentes', fmt.money(d.commissions.pending), 'amber', '/master/comissoes', '⏳'], ['Comissões pagas', fmt.money(d.commissions.paid), 'green', '/master/comissoes', '✔️'], ['Inadimplência', fmt.money(d.delinquency), 'red', '/master/pagamentos?status=pending', '⚠️'],
        ['Cancelamento 30 dias', fmt.pct(d.churn_rate), 'gray', '/master/auditoria?action=company.cancelled', '📊'], ['Faturamento no ano', fmt.money(d.revenue.year), 'green', '/master/pagamentos?status=confirmed', '🏆']]
        .map(([k, v, col, href, ic]) => html`<a class="dash-kpi ${col}" href="#${href}"><span class="ic">${ic}</span><div><div class="k">${k}</div><div class="v">${v}</div></div></a>`)}
    </div>

    <div class="dash-grid two">
      <div class="dash-card"><div class="dash-h"><h3>Desempenho dos revendedores</h3><a href="#/master/revendedores" class="small">ver todos</a></div><div id="rank"></div></div>
      <div class="dash-card"><div class="dash-h"><h3>Vendas por plano</h3></div><div class="dash-plans" id="plans"></div></div>
    </div>
    <div class="dash-card"><div class="dash-h"><h3>Atividade recente</h3><a href="#/master/auditoria" class="small">auditoria completa</a></div>
      <div class="dash-feed">${d.recent.length ? d.recent.map((r) => { const [t, ic] = actionLabel(r.action); return html`<div class="it"><span class="ic">${ic}</span><div><b>${t}</b>${r.company ? html` · ${r.company}` : ''}<div class="small muted">${r.user_name || 'Sistema'} · ${ago(r.created_at)}</div></div></div>`; }) : html`<div class="muted">Nenhuma atividade ainda.</div>`}</div></div>
  </div>`);

  // contadores e mini graficos
  $$('.dash-big .v').forEach((el) => countUp(el, Number(el.dataset.v), el.dataset.t === 'money' ? fmt.money : (x) => Math.round(x).toLocaleString('pt-BR')));
  [['#13a36e'], ['#5fb4e8'], ['#7fe0b8'], ['#ffd166']].forEach(([col], i) => spark($('#sp' + i), [V(ch.revenue_by_month), V(ch.revenue_by_month), V(ch.subscribers), V(ch.new_companies)][i], col));

  // grafico principal com abas
  let main;
  const series = { rev: ['Faturamento', ch.revenue_by_month, true, 'bar'], sub: ['Assinantes', ch.subscribers, false, 'line'], new: ['Novas empresas', ch.new_companies, false, 'bar'], can: ['Cancelamentos', ch.cancellations, false, 'bar'], com: ['Comissões', ch.commissions_by_month, true, 'line'] };
  const draw = (k) => {
    if (!window.Chart) return; if (main) main.destroy();
    const [label, data, money, type] = series[k];
    const ctx = $('#main').getContext('2d'); const g = ctx.createLinearGradient(0, 0, 0, 320); g.addColorStop(0, k === 'can' ? '#d64545' : '#13a36e'); g.addColorStop(1, k === 'can' ? '#d6454533' : '#1d437333');
    main = new Chart($('#main'), { type, data: { labels: L(data), datasets: [{ label, data: V(data), backgroundColor: type === 'line' ? (k === 'com' ? '#c98a0b22' : '#13a36e22') : g, borderColor: k === 'com' ? '#c98a0b' : k === 'can' ? '#d64545' : '#13a36e', borderWidth: type === 'line' ? 3 : 0, borderRadius: 8, fill: true, tension: .35, pointRadius: 4, pointBackgroundColor: '#fff', maxBarThickness: 46 }] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0b2545', padding: 12, cornerRadius: 10, callbacks: { label: (c2) => ' ' + (money ? fmt.money(c2.parsed.y) : c2.parsed.y.toLocaleString('pt-BR')) } } },
        scales: { y: { beginAtZero: true, grid: { color: '#eef2f7' }, border: { display: false }, ticks: { callback: (v) => (money ? 'R$ ' + Number(v).toLocaleString('pt-BR') : v), precision: 0 } }, x: { grid: { display: false }, border: { display: false } } } } });
    App.charts.push(main);
  };
  draw('rev');
  $$('#tabs button').forEach((b) => b.onclick = () => { $$('#tabs button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); draw(b.dataset.t); });

  // rosca clicavel
  const parts = [['Ativos', c.active, '#13a36e', 'active'], ['Pendentes', c.pending, '#f2b134', 'pending'], ['Em atraso', c.overdue, '#e8743b', 'overdue'], ['Bloq./suspensos', c.blocked, '#d64545', 'suspended'], ['Cancelados', c.cancelled, '#a0aec0', 'cancelled']];
  if (window.Chart) {
    const dn = new Chart($('#donut'), { type: 'doughnut', data: { labels: parts.map((p) => p[0]), datasets: [{ data: parts.map((p) => p[1]), backgroundColor: parts.map((p) => p[2]), borderColor: '#fff', borderWidth: 3, hoverOffset: 10 }] },
      options: { cutout: '72%', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0b2545', padding: 10, cornerRadius: 10 } }, onClick: (_e, els) => { if (els[0]) go('/master/empresas?status=' + parts[els[0].index][3]); }, onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; } } });
    App.charts.push(dn);
  }
  mount($('#legend'), parts.map(([l, v, col, st]) => html`<a href="#/master/empresas?status=${st}"><i style="background:${col}"></i>${l}<b>${v}</b></a>`));

  // ranking de revendedores
  const maxR = Math.max(1, ...ch.resellers.map((r) => Number(r.commissions)));
  mount($('#rank'), ch.resellers.length ? ch.resellers.slice(0, 6).map((r, i) => html`<div class="dash-bar"><span class="pos">${i + 1}</span><div class="grow"><div class="row space"><b>${r.name}</b><span class="small muted">${r.clients} cliente(s) · ${fmt.money(r.commissions)}</span></div><div class="track"><div class="fill" style="--w:${Math.max(4, (Number(r.commissions) / maxR) * 100)}%"></div></div></div></div>`) : html`<div class="muted">Nenhum revendedor ainda. <a href="#/master/revendedores">Cadastrar</a></div>`);
  const totP = Math.max(1, ch.sales_by_plan.reduce((t, p) => t + Number(p.total), 0));
  mount($('#plans'), ch.sales_by_plan.map((p, i) => html`<div class="dash-plan"><div class="row space"><b>${p.plan}</b><span>${p.total} assinatura(s) · ${fmt.pct(Number(p.total) / totP * 100)}</span></div><div class="track"><div class="fill c${i}" style="--w:${Math.max(3, Number(p.total) / totP * 100)}%"></div></div></div>`));
  setTimeout(() => $$('.dash .fill').forEach((f) => f.classList.add('go')), 50);

  // filtros e acoes
  $$('.dash-tools .seg button').forEach((b) => b.onclick = () => { if (b.dataset.r === 'custom') { $('#custom').classList.toggle('hidden'); return; } go('/master' + qs({ range: b.dataset.r })); });
  $('#apply').onclick = () => go('/master' + qs({ range: 'custom', from: $('#from').value, to: $('#to').value }));
  $('#ref').onclick = () => renderRoute();
  $('#newc').onclick = () => guard(newCompany);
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
  { name: 'business_type', label: 'Tipo de comércio (ajusta o menu e o painel da loja)', type: 'select', options: bizOpts(), empty: 'Deixar a loja escolher', col: 6 },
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
      if (v.business_type) await PUT(`/master/companies/${r.company.id}/business-type`, { type: v.business_type }).catch(() => toast('Empresa criada, mas o tipo de comércio não foi gravado. Ajuste no cadastro.', 'err'));
      toast('Empresa cadastrada', 'ok');
      if (r.temporary_password) showSecret('Senha temporária do proprietário', r.temporary_password);
      if (r.invite_delivered === false) toast('SMTP não configurado: convite não enviado por e-mail', 'err');
      go('/master/empresa?id=' + r.company.id);
    },
  });
}
route('/master/empresas', async (q) => {
  const page = layout('Empresas e clientes');
  const rows = await GET('/master/companies' + qs({ status: q.status, business_type: q.tipo }));
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  const picked = new Set();
  const bar = document.createElement('div'); bar.className = 'ax-bbar'; page.insertBefore(bar, box);
  const drawBar = () => { bar.hidden = !picked.size; mount(bar, html`<b>${picked.size} cliente(s) selecionado(s)</b><div class="grow"></div><button class="btn ghost sm" id="bclr">Limpar seleção</button><button class="btn green sm" id="bgo">⚡ Ações em massa</button>`);
    if (picked.size) { $('#bclr', bar).onclick = () => { picked.clear(); $$('input[data-ck]', box).forEach((i) => { i.checked = false; }); drawBar(); }; $('#bgo', bar).onclick = () => axBulk(picked, rows, () => renderRoute()); } };
  box.addEventListener('click', (e) => { const i = e.target.closest('input[data-ck], .ck-all'); if (!i) return; e.stopPropagation();
    if (i.classList.contains('ck-all')) { const vis = $$('input[data-ck]', box); const all = vis.every((x) => x.checked); vis.forEach((x) => { x.checked = !all; const id = Number(x.dataset.ck); if (!all) picked.add(id); else picked.delete(id); }); }
    else { const id = Number(i.dataset.ck); if (i.checked) picked.add(id); else picked.delete(id); } drawBar(); }, true);
  drawBar();
  dataTable(box, {
    rows, onRow: (r) => go('/master/empresa?id=' + r.id),
    toolbar: html`<button class="btn ghost ck-all" type="button">☑ Marcar todos da página</button><select id="st"><option value="">Todos os status</option>${Object.entries({ active: 'Ativos', pending: 'Pendentes', overdue: 'Em atraso', suspended: 'Suspensos', blocked: 'Bloqueados', cancelled: 'Cancelados' }).map(([k, l]) => html`<option value="${k}" ${q.status === k ? raw('selected') : ''}>${l}</option>`)}</select><select id="bt" aria-label="Tipo de comércio"><option value="">Todos os tipos de comércio</option>${[...bizOpts(), ['none', 'Tipo não escolhido']].map(([k, l]) => html`<option value="${k}" ${q.tipo === k ? raw('selected') : ''}>${l}</option>`)}</select><button class="btn green" id="new">${icon('plus')} Novo cliente</button>`,
    columns: [{ key: 'id', label: '', fmt: (v) => html`<input type="checkbox" data-ck="${v}" ${picked.has(v) ? raw('checked') : ''} aria-label="Selecionar">` }, { key: 'trade_name', label: 'Empresa' }, { key: 'business_type', label: 'Tipo de comércio', fmt: (v) => (BIZ[v] ? `${BIZ[v].icon} ${BIZ[v].label}` : html`<span class="muted">—</span>`) }, { key: 'cnpj', label: 'CNPJ' }, { key: 'city', label: 'Cidade', fmt: (v, r) => (v ? `${v}/${r.state || ''}` : '—') },
      { key: 'plan', label: 'Plano' }, { key: 'status', label: 'Status', fmt: badge }, { key: 'subscription_status', label: 'Assinatura', fmt: (v) => (v ? badge(v) : '—') },
      { key: 'current_period_end', label: 'Vencimento', fmt: fmt.date }, { key: 'reseller', label: 'Revendedor' }],
  });
  $('#st').onchange = (e) => go('/master/empresas' + qs({ status: e.target.value, tipo: q.tipo }));
  $('#bt').onchange = (e) => go('/master/empresas' + qs({ status: q.status, tipo: e.target.value }));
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
  mount(page, html`<div class="card"><div class="row space"><div><h1 style="margin:0">${c.trade_name} ${badge(c.status)}</h1><div class="muted">${c.legal_name} · CNPJ ${c.cnpj || '—'} · cadastrado em ${fmt.date(c.created_at)}</div>
      <div class="biz-line"><span class="badge ${c.business_type ? 'green' : 'gray'}">${bizLabel(c.business_type)}</span>${c.business_show_all ? html` <span class="small muted">· menu completo</span>` : ''} <button class="btn sm ghost" id="bizch">${c.business_type ? 'Mudar tipo de comércio' : 'Definir tipo de comércio'}</button></div></div>
    <div class="row"><button class="btn green" id="imp">👁️ Ver como cliente</button><button class="btn ghost" id="edit">Editar cadastro</button><button class="btn green" id="activate">Ativar</button><button class="btn ghost" id="suspend">Suspender</button>
    <button class="btn danger" id="block">Bloquear acesso</button><button class="btn ghost" id="renew">Renovar assinatura</button><button class="btn danger" id="cancel">Cancelar assinatura</button>
    <button class="btn ghost" id="export">${icon('download')} Exportar dados</button><button class="btn ghost" id="bkp">Backup da empresa</button><button class="btn danger" id="anon">Excluir (retenção)</button></div></div></div>
    <div class="grid2"><div class="card"><h3>Assinatura</h3>${sub ? html`<p>Plano <b>${sub.plan}</b> · ${CYCLES[sub.billing_cycle]} · ${fmt.money(sub.price - sub.discount)} ${badge(sub.status)}</p>
      <p class="muted small">Contratação ${fmt.date(sub.contracted_at)} · Ativação ${fmt.date(sub.activated_at)} · Vencimento ${fmt.date(sub.current_period_end)} · Tolerância ${sub.grace_days} dias</p>
      <button class="btn sm ghost" id="plan">Alterar plano</button>` : html`<p class="muted">Sem assinatura aberta.</p><button class="btn sm green" id="newsub">Nova assinatura</button>`}</div>
    <div class="card"><h3>Responsável</h3><p>${c.owner_name || '—'}<br><span class="muted">${c.owner_email || ''} · ${c.owner_whatsapp || c.owner_phone || ''}</span></p><p class="muted small">${[c.street, c.number, c.district, c.city, c.state].filter(Boolean).join(', ')}</p></div></div>
    <div id="hcard"></div>
    <div class="card" id="tabs"></div>`);
  GET(`/master/companies/${c.id}/health`).then((h) => { if (!h) return; const el = $('#hcard'); if (!el) return; mount(el, html`<div class="card ax-hcw">${axHealthCard(h)}<div class="ax-hact">${(c.owner_whatsapp || c.whatsapp || c.owner_phone || c.phone) ? html`<button class="btn wa sm" id="hwa">WhatsApp</button>` : ''}<button class="btn ghost sm" id="hct">📞 Registrar contato</button></div></div>`);
    const w = $('#hwa', el); if (w) w.onclick = () => waOpen(c.owner_whatsapp || c.whatsapp || c.owner_phone || c.phone, axHealthMsg({ ...h, owner_name: c.owner_name, trade_name: c.trade_name }));
    $('#hct', el).onclick = () => axContact(c, () => renderRoute()); }).catch(() => {});
  const on = (id, fn) => { const el = $('#' + id); if (el) el.onclick = () => guard(fn); };
  on('activate', act('activate', 'Ativar')); on('suspend', act('suspend', 'Suspender')); on('block', act('block', 'Bloquear o acesso de')); on('cancel', act('cancel', 'Cancelar a assinatura de'));
  on('export', () => download(`/master/companies/${c.id}/export`));
  on('bizch', () => bizAdminPick({ title: `Tipo de comércio · ${c.trade_name}`, cur: c.business_type, onPick: async (t) => {
    await PUT(`/master/companies/${c.id}/business-type`, { type: t }); toast(t ? `Ajustado para ${BIZ[t].label}. A loja foi avisada.` : 'A loja vai escolher o tipo no próximo acesso', 'ok'); renderRoute(); } }));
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
      const bt = v.business_type || null; delete v.business_type;
      await PUT('/master/companies/' + c.id, v);
      if (bt !== (c.business_type || null)) await PUT(`/master/companies/${c.id}/business-type`, { type: bt }); toast('Cadastro atualizado', 'ok'); renderRoute();
    } });
  });
  on('plan', async () => { const plans = await GET('/master/plans'); await openForm({ title: 'Alterar plano', size: 'sm', fields: [{ name: 'plan_id', label: 'Plano', type: 'select', options: opts(plans), required: true }], values: { plan_id: sub.plan_id }, onSubmit: async (v) => { await PUT(`/master/companies/${c.id}/plan`, v); toast('Plano alterado', 'ok'); renderRoute(); } }); });
  on('newsub', async () => { const plans = await GET('/master/plans'); await openForm({ title: 'Nova assinatura', size: 'sm', fields: [{ name: 'plan_id', label: 'Plano', type: 'select', options: opts(plans.filter((p) => p.active)), required: true }, { name: 'billing_cycle', label: 'Periodicidade', type: 'select', options: Object.entries(CYCLES), empty: false }, { name: 'payment_method', label: 'Forma de pagamento', type: 'select', options: [['pix', 'Pix'], ['boleto', 'Boleto'], ['credit', 'Cartão']] }], onSubmit: async (v) => { await POST(`/master/companies/${c.id}/subscriptions`, v); toast('Assinatura criada; confirme o pagamento para ativar', 'ok'); renderRoute(); } }); });
  tabs($('#tabs'), ['🕒 Linha do tempo', 'Pagamentos', 'Usuários', '💰 Histórico de crédito', 'Histórico'], (j, body) => { const i = [4, 0, 1, 2, 3][j];
    if (i === 4) return guard(() => axTimeline(body, c.id));
    if (i === 2) return guard(async () => {
      mount(body, html`<p class="muted">Carregando…</p>`);
      const h = await GET(`/master/companies/${c.id}/credit-history`);
      mount(body, crHistoryView(h));
      $$('[data-crh]', body).forEach((b) => b.onclick = () => guard(() => adminCredit(b.dataset.crh)));
    });
    if (i === 0) dataTable(body, { rows: d.payments, search: false, columns: [{ key: 'id', label: '#' }, { key: 'due_date', label: 'Vencimento', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'method', label: 'Forma' }, { key: 'status', label: 'Status', fmt: badge }, { key: 'paid_at', label: 'Pago em', fmt: fmt.dt }],
      actions: (p) => [{ label: 'Confirmar pagamento', cls: 'green', show: p.status === 'pending', onClick: () => guard(async () => { await POST(`/master/payments/${p.id}/confirm`, {}); toast('Pagamento confirmado', 'ok'); renderRoute(); }) }] });
    if (i === 1) dataTable(body, { rows: d.users, search: false, columns: [{ key: 'name', label: 'Nome' }, { key: 'email', label: 'E-mail' }, { key: 'role', label: 'Perfil', fmt: (v) => ROLE_NAMES[v] }, { key: 'status', label: 'Status', fmt: badge }, { key: 'last_login_at', label: 'Último login', fmt: fmt.dt }],
      actions: (u) => [{ label: 'Redefinir senha', onClick: () => guard(async () => { const r = await POST(`/master/users/${u.id}/reset-password`); showSecret('Nova senha temporária', r.temporary_password); }) }] });
    if (i === 3) dataTable(body, { rows: d.history, columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'action', label: 'Operação' }, { key: 'user_name', label: 'Usuário' }, { key: 'data', label: 'Detalhes', fmt: (v) => html`<span class="small muted">${v ? JSON.stringify(v).slice(0, 120) : ''}</span>` }] });
  }, q.tab === 'credito' ? 3 : 0);
  $('#imp').onclick = () => openForm({ title: 'Ver como cliente (modo suporte)', size: 'sm', intro: html`<p class="small muted">Você verá o painel de <b>${c.trade_name}</b> exatamente como o proprietário vê, <b>somente para leitura</b>, por até 30 minutos. O acesso e o motivo ficam registrados na auditoria e aparecem nas sessões do cliente.</p>`,
    fields: [{ name: 'reason', label: 'Motivo do acesso', required: true, placeholder: 'Ex.: chamado #12 – conferir fechamento de caixa' }], submitLabel: 'Entrar no modo suporte',
    onSubmit: async (v) => { await POST(`/master/companies/${c.id}/impersonate`, v); App.state.me = null; sessionStorage.setItem('arca_imp_back', '/master/empresa?id=' + c.id); go('/loja'); } });
}, M);

// ---------------- USUARIOS ----------------
const ADMIN_HELP = 'Suporte: clientes, chamados, sugestões e novidades. Financeiro: faturas, conciliação, cobrança, comissões, saques e crédito. Comercial: leads, revendedores, planos e cupons. Acesso total: tudo, inclusive configurações, backups e equipe.';
route('/master/usuarios', async (q) => {
  const page = layout('Gestão de usuários');
  const rows = await GET('/master/users' + qs({ role: q.role }));
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, {
    rows, toolbar: html`<select id="role"><option value="">Todos os perfis</option>${Object.entries(ROLE_NAMES).map(([k, l]) => html`<option value="${k}" ${q.role === k ? raw('selected') : ''}>${l}</option>`)}</select><button class="btn ghost" id="logs">Histórico de acessos</button><button class="btn green" id="newadm">${icon('plus')} Novo membro da equipe</button>`,
    columns: [{ key: 'name', label: 'Nome' }, { key: 'email', label: 'E-mail' }, { key: 'role', label: 'Perfil', fmt: (v, r) => (v === 'admin' ? html`${ROLE_NAMES[v]}<div><span class="badge ${r.admin_profile === 'full' ? 'green' : 'blue'}">${ADMIN_PROFILES[r.admin_profile] || 'Acesso total'}</span></div>` : ROLE_NAMES[v]) }, { key: 'company', label: 'Empresa' }, { key: 'status', label: 'Status', fmt: badge },
      { key: 'totp_enabled', label: '2FA', fmt: (v) => (v ? badge('active') : '—') }, { key: 'last_login_at', label: 'Último login', fmt: fmt.dt }, { key: 'active_sessions', label: 'Sessões', num: true }],
    actions: (u) => [
      { label: u.status === 'active' ? 'Suspender' : 'Ativar', onClick: () => guard(async () => { await POST(`/master/users/${u.id}/status`, { status: u.status === 'active' ? 'suspended' : 'active' }); renderRoute(); }) },
      { label: 'Bloquear', cls: 'danger', show: u.status !== 'blocked', onClick: () => guard(async () => { if (await confirmBox(`Bloquear ${u.name}?`)) { await POST(`/master/users/${u.id}/status`, { status: 'blocked' }); renderRoute(); } }) },
      { label: 'Senha', onClick: () => guard(async () => { if (await confirmBox(`Gerar nova senha temporária para ${u.name}?`, { danger: false })) { const r = await POST(`/master/users/${u.id}/reset-password`); showSecret('Senha temporária', r.temporary_password); } }) },
      { label: 'Sessões', onClick: () => guard(() => userSessions(u)) },
      { label: 'Área de acesso', show: u.role === 'admin' && App.state.me.user.admin_profile === 'full', onClick: () => openForm({ title: `Área de acesso · ${u.name}`, size: 'sm', intro: html`<p class="small muted">${ADMIN_HELP}</p>`, fields: [{ name: 'profile', label: 'Perfil da equipe', type: 'select', empty: false, options: Object.entries(ADMIN_PROFILES) }], values: { profile: u.admin_profile || 'full' }, onSubmit: async (v) => { await PUT(`/master/users/${u.id}/admin-profile`, v); toast('Perfil alterado', 'ok'); renderRoute(); } }) },
      { label: 'Excluir', cls: 'danger', onClick: () => guard(async () => { if (await confirmBox(`Exclusão controlada de ${u.name}: o acesso é removido e o histórico é mantido.`, { typed: 'EXCLUIR' })) { await POST(`/master/users/${u.id}/status`, { status: 'deleted' }); renderRoute(); } }) },
    ],
  });
  $('#role').onchange = (e) => go('/master/usuarios' + qs({ role: e.target.value }));
  $('#newadm').onclick = () => openForm({ title: 'Novo membro da equipe', size: 'sm', intro: html`<p class="small muted">${ADMIN_HELP}</p>`, fields: [{ name: 'name', label: 'Nome', required: true }, { name: 'email', label: 'E-mail', type: 'email', required: true }, { name: 'admin_profile', label: 'Perfil da equipe', type: 'select', empty: false, options: Object.entries(ADMIN_PROFILES) }], values: { admin_profile: 'support' },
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
  ...(isNew ? [{ name: 'kind', label: 'Tipo de parceiro', type: 'select', empty: false, options: [['reseller', 'Revendedor'], ['accountant', 'Contador parceiro']], col: 12 }] : []),
  { name: 'full_name', label: 'Nome completo', required: true, col: 8 }, { name: 'document', label: 'CPF/CNPJ', required: true, col: 4 },
  { name: 'email', label: 'E-mail (login)', type: 'email', required: true, col: 6 }, { name: 'phone', label: 'Telefone', col: 3 }, { name: 'whatsapp', label: 'WhatsApp', col: 3 },
  { name: 'address', label: 'Endereço' }, { name: 'pix_key', label: 'Chave Pix', col: 6 }, { name: 'bank_info', label: 'Dados bancários', col: 6 },
  { name: 'parent_reseller_id', label: 'Indicado por (revendedor)', type: 'select', options: opts(all, 'id', 'full_name'), empty: 'Nenhum', col: 6 },
  { name: 'white_label', label: 'Autorizar White Label (só revendedor)', type: 'checkbox', col: 6 },
  { name: 'firm_name', label: 'Escritório (contador)', col: 6 }, { name: 'crc', label: 'CRC (contador)', col: 6 },
  ...(isNew ? [{ name: 'password', label: 'Senha (vazio = temporária)', type: 'password', col: 6, autocomplete: 'new-password' }] : []),
];
route('/master/revendedores', async () => {
  const page = layout('Revendedores e contadores');
  const rows = (await GET('/master/resellers')).sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0));
  const pend = rows.filter((r) => r.status === 'pending').length;
  if (pend) { const bn = document.createElement('div'); bn.className = 'banner warn'; mount(bn, html`<b>${pend} candidatura(s)</b> de revendedor ou contador recebida(s) pelo site aguardando análise.`); page.appendChild(bn); }
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, {
    rows, toolbar: html`<a class="btn ghost" href="/seja-revendedor" target="_blank">Página de revendedor</a><a class="btn ghost" href="/seja-contador" target="_blank">Página de contador</a><button class="btn green" id="new">${icon('plus')} Novo parceiro</button>`,
    columns: [{ key: 'full_name', label: 'Nome', fmt: (v, r) => html`<b>${v}</b>${r.firm_name ? html`<div class="small muted">${r.firm_name}</div>` : ''}` }, { key: 'kind', label: 'Tipo', fmt: (v, r) => (v === 'accountant' ? html`<span class="badge blue">Contador</span>${r.crc ? html`<div class="small muted">CRC ${r.crc}</div>` : ''}` : 'Revendedor') }, { key: 'code', label: 'Código' }, { key: 'email', label: 'E-mail' }, { key: 'clients', label: 'Clientes', num: true },
      { key: 'commission_open', label: 'Comissão em aberto', num: true, fmt: fmt.money }, { key: 'white_label', label: 'White Label', fmt: (v) => (v ? badge('active') : '—') }, { key: 'status', label: 'Status', fmt: badge }, { key: 'created_at', label: 'Cadastro', fmt: fmt.date }],
    actions: (r) => r.status === 'pending' ? [
      { label: 'Ver', onClick: () => modal({ title: r.kind === 'accountant' ? 'Cadastro de contador parceiro' : 'Candidatura de revendedor', size: 'sm', body: html`<p><b>${r.full_name}</b>${r.firm_name ? html`<br>${r.firm_name}` : ''}${r.crc ? html`<br>CRC <b>${r.crc}</b> (confira no conselho regional antes de aprovar)` : ''}<br>${r.email} · ${r.whatsapp || ''}<br>CPF/CNPJ ${r.document} · ${r.city || ''}</p><p class="small" style="white-space:pre-wrap">${r.application_notes || 'Sem observações.'}</p>` }) },
      { label: 'Aprovar', cls: 'green', onClick: () => guard(async () => { if (!(await confirmBox(`Aprovar ${r.full_name} como ${r.kind === 'accountant' ? 'contador parceiro' : 'revendedor'}? A pessoa recebe um e-mail e já pode entrar com a senha que criou no cadastro.`, { danger: false, okLabel: 'Aprovar' }))) return; const x = await POST(`/master/resellers/${r.id}/approve`); toast(x.own_password ? `Aprovado – código ${x.code}. A pessoa já pode entrar com a senha que criou.` : `Aprovado – código ${x.code}`, 'ok'); if (x.temporary_password) showSecret('Senha temporária do parceiro', x.temporary_password); renderRoute(); }) },
      { label: 'Recusar', cls: 'danger', onClick: () => openForm({ title: `Recusar ${r.full_name}`, size: 'sm', intro: html`<p class="small">A pessoa recebe um e-mail avisando. O motivo aparece no e-mail e na tela de login.</p>`, fields: [{ name: 'reason', label: 'Motivo (opcional)', type: 'textarea' }], submitLabel: 'Recusar cadastro', onSubmit: async (v) => { await POST(`/master/resellers/${r.id}/reject`, { reason: v.reason || '' }); toast('Cadastro recusado', 'ok'); renderRoute(); } }) },
    ] : [
      { label: 'Editar', onClick: () => openForm({ title: 'Editar revendedor', fields: resellerFields(rows.filter((x) => x.id !== r.id), false), values: r, onSubmit: async (v) => { v.parent_reseller_id = v.parent_reseller_id ? Number(v.parent_reseller_id) : null; await PUT('/master/resellers/' + r.id, v); toast('Salvo', 'ok'); renderRoute(); } }) },
      { label: 'Marca', show: r.white_label, onClick: () => openForm({ title: 'White Label', size: 'sm', fields: [{ name: 'brand_name', label: 'Nome comercial', required: true }, { name: 'logo_url', label: 'URL do logotipo' }, { name: 'primary_color', label: 'Cor principal', type: 'color' }, { name: 'accent_color', label: 'Cor de destaque', type: 'color' }, { name: 'custom_domain', label: 'Domínio personalizado', help: 'Aponte o DNS (CNAME) do domínio para este servidor.' }], values: { brand_name: r.full_name, primary_color: '#0b2545', accent_color: '#13a36e' }, onSubmit: async (v) => { await PUT(`/master/resellers/${r.id}/brand`, v); toast('Marca salva', 'ok'); } }) },
      { label: r.status === 'active' ? 'Suspender' : 'Reativar', cls: r.status === 'active' ? 'danger' : 'green', onClick: () => guard(async () => { await POST(`/master/resellers/${r.id}/status`, { status: r.status === 'active' ? 'suspended' : 'active' }); renderRoute(); }) },
    ],
  });
  $('#new').onclick = () => openForm({ title: 'Novo parceiro', values: { kind: 'reseller' }, fields: resellerFields(rows, true), onSubmit: async (v) => {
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
async function masterInvoice(id) {
  const p = await GET('/master/payments/' + id);
  modal({ title: `Fatura nº ${p.id} · ${p.company}`, size: 'sm', body: html`<div class="row space"><div><b style="font-size:22px">${fmt.money(p.amount)}</b><div class="small muted">vencimento ${fmt.date(p.due_date)}${p.paid_at ? ` · paga em ${fmt.dt(p.paid_at)}` : ''}</div></div>${badge(p.status)}</div>
    <table class="inv-items">${p.items.map((i) => html`<tr><td>${i.description}</td><td>${fmt.money(i.amount)}</td></tr>`)}<tr class="tot"><td>Total</td><td>${fmt.money(p.amount)}</td></tr></table>
    ${p.commission_base != null ? html`<p class="small muted">Base de comissão (parte do plano): ${fmt.money(p.commission_base)}</p>` : ''}
    ${p.parts.length ? html`<h4>Parcelada em ${p.parts.length}x</h4>${p.parts.map((x) => html`<div class="row space small"><span>Parcela ${x.installment_no} · nº ${x.id} · ${fmt.date(x.due_date)}</span><span>${fmt.money(x.amount)} ${badge(x.status)}</span></div>`)}` : ''}` });
}
route('/master/pagamentos', async (q) => {
  if (q.id) setTimeout(() => guard(() => masterInvoice(q.id)), 0);
  const page = layout('Faturas');
  const rows = await GET('/master/payments' + qs({ status: q.status }));
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  mount(box, '');
  const gw = await GET('/master/gateway');
  const info = document.createElement('div'); info.className = 'banner ' + (gw.mercadopago ? 'ok' : 'warn');
  info.textContent = gw.mercadopago ? 'Mercado Pago ativo: faturas pagas são confirmadas automaticamente. A fatura reúne o plano e as parcelas do crédito para o negócio. Use "Link de pagamento" para enviar ao cliente.' : 'Mercado Pago não configurado: confirme as faturas manualmente após conferir o recebimento.';
  box.before(info);
  dataTable(box, {
    rows, toolbar: html`<select id="st"><option value="">Todos</option>${['pending', 'confirmed', 'split', 'refunded', 'failed', 'fraud'].map((s) => html`<option value="${s}" ${q.status === s ? raw('selected') : ''}>${STATUS[s][0]}</option>`)}</select>${gw.mercadopago ? html`<button class="btn ghost" id="rec">Verificar pagamentos no Mercado Pago</button>` : ''}`,
    onRow: (p) => guard(() => masterInvoice(p.id)),
    columns: [{ key: 'id', label: 'Fatura' }, { key: 'company', label: 'Empresa' }, { key: 'due_date', label: 'Vencimento', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'kind', label: 'Tipo', fmt: (v, p) => (v === 'split' ? `Parcela ${p.installment_no}/${p.installment_count} da nº ${p.parent_id}` : v === 'loan' ? 'Crédito' : p.commission_base != null && Number(p.commission_base) < Number(p.amount) ? 'Plano + crédito' : 'Plano') }, { key: 'method', label: 'Forma' }, { key: 'is_first', label: '1ª fatura', fmt: (v) => (v ? 'Sim' : '') }, { key: 'status', label: 'Status', fmt: badge }, { key: 'paid_at', label: 'Pago em', fmt: fmt.dt }],
    actions: (p) => [
      { label: 'Link de pagamento', show: gw.mercadopago && ['pending', 'failed'].includes(p.status), onClick: () => guard(async () => {
        const r = await POST(`/master/payments/${p.id}/checkout`);
        const msg = `Olá! Segue o link para pagamento da sua fatura nº ${p.id} ARCA TROPICAL (${fmt.money(p.amount)}): ${r.url}`;
        const m = modal({ title: `Link de pagamento – ${p.company}`, size: 'sm', body: html`<p class="small">Pix, boleto ou cartão. A confirmação é automática.</p><p><code class="secret">${r.url}</code></p><div class="row"><button class="btn ghost" id="cpl">Copiar</button><a class="btn green" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">Enviar por WhatsApp</a></div>` });
        $('#cpl', m.body).onclick = () => navigator.clipboard.writeText(r.url).then(() => toast('Link copiado', 'ok'));
      }) },
      { label: 'Confirmar', cls: 'green', show: ['pending', 'failed'].includes(p.status), onClick: () => openForm({ title: `Confirmar fatura nº ${p.id} – ${fmt.money(p.amount)}`, size: 'sm', fields: [{ name: 'method', label: 'Forma', type: 'select', options: [['pix', 'Pix'], ['boleto', 'Boleto'], ['credit', 'Cartão'], ['transfer', 'Transferência']] }, { name: 'gateway_ref', label: 'Identificador / comprovante' }], submitLabel: 'Confirmar recebimento', onSubmit: async (v) => { await POST(`/master/payments/${p.id}/confirm`, v); toast('Fatura confirmada', 'ok'); renderRoute(); } }) },
      { label: 'Estornar', cls: 'danger', show: p.status === 'confirmed', onClick: () => guard(async () => { if (await confirmBox('Estornar este pagamento? As comissões vinculadas serão revertidas.')) { await POST(`/master/payments/${p.id}/reverse`, { reason: 'refund' }); renderRoute(); } }) },
      { label: 'Fraude', cls: 'danger', show: p.status === 'confirmed', onClick: () => guard(async () => { if (await confirmBox('Marcar como fraude?')) { await POST(`/master/payments/${p.id}/reverse`, { reason: 'fraud' }); renderRoute(); } }) },
    ],
  });
  const cfgBox = document.createElement('div'); cfgBox.className = 'card'; page.appendChild(cfgBox);
  const st = await GET('/master/settings'); const iv = { split_enabled: true, split_max: 6, split_fee_pct: 0, split_min_part: 50, split_interest_month: 2, ...(st.invoice || {}) };
  mount(cfgBox, html`<h3>Parcelamento de faturas</h3><p class="small muted">As lojas podem parcelar uma fatura em aberto em parcelas mensais iguais (tabela Price; a 1ª vence na hora e não tem juros). A 1ª parcela renova o plano.</p><form class="form" id="ivcfg">
    <label class="f c3"><span><input type="checkbox" name="split_enabled" ${iv.split_enabled ? raw('checked') : ''}> Permitir parcelar</span></label>
    <label class="f c3">Máximo de parcelas<input name="split_max" type="number" min="2" max="12" value="${iv.split_max}"></label>
    <label class="f c3">Juros ao mês (%)<input name="split_interest_month" type="number" min="0" max="15" step="0.1" value="${iv.split_interest_month}"></label>
    <label class="f c3">Taxa fixa (%)<input name="split_fee_pct" type="number" min="0" max="20" step="0.1" value="${iv.split_fee_pct}"></label>
    <label class="f c3">Parcela mínima (R$)<input name="split_min_part" type="number" min="0" step="1" value="${iv.split_min_part}"></label>
    <div class="c12"><button class="btn green">Salvar</button></div></form>`);
  $('#ivcfg').onsubmit = (e) => { e.preventDefault(); guard(async () => { const f = e.target.elements;
    await PUT('/master/settings/invoice', { split_enabled: f.split_enabled.checked, split_max: Number(f.split_max.value), split_fee_pct: Number(f.split_fee_pct.value), split_min_part: Number(f.split_min_part.value), split_interest_month: Number(f.split_interest_month.value) }); toast('Configuração salva', 'ok'); }); };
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
  const lv = await GET('/master/settings').then((s) => (s.find ? s.find((x) => x.key === 'reseller_levels')?.value : s.reseller_levels)).catch(() => null) || { enabled: false, levels: [] };
  const lvBox = document.createElement('div'); lvBox.className = 'card'; page.insertBefore(lvBox, $('#list'));
  mount(lvBox, html`<div class="row space"><h2 style="margin:0">🏅 Níveis dos revendedores</h2><span class="badge ${lv.enabled ? 'green' : 'gray'}">${lv.enabled ? 'Ativo' : 'Desligado'}</span></div>
    <p class="small muted">Bônus somado à comissão recorrente conforme o número de clientes ativos do revendedor. Vale para os pagamentos confirmados depois de ativar.</p>
    <form class="form" id="lvf"><label class="f c12"><span><input type="checkbox" name="enabled" ${lv.enabled ? raw('checked') : ''}> Ativar níveis</span></label>
    ${(lv.levels || []).map((l, i) => html`<label class="f c4">Nome<input name="n${i}" value="${l.name}"></label><label class="f c4">A partir de (clientes ativos)<input type="number" name="m${i}" value="${l.min}" min="0"></label><label class="f c4">Bônus (pontos %)<input type="number" step="0.5" name="b${i}" value="${l.bonus}" min="0"></label>`)}
    <div class="c12"><button class="btn green">Salvar níveis</button></div></form>`);
  $('#lvf').onsubmit = (e) => { e.preventDefault(); const f = e.target; guard(async () => { await PUT('/master/settings/reseller_levels', { enabled: f.enabled.checked, levels: (lv.levels || []).map((l, i) => ({ name: f['n' + i].value, min: Number(f['m' + i].value), bonus: Number(f['b' + i].value) })) }); toast('Níveis salvos', 'ok'); renderRoute(); }); };
  mount($('#rules'), html`<div class="row space"><h2 style="margin:0">Regras de comissão</h2><button class="btn ghost" id="er">Editar regras</button></div>
    <p>${fmt.pct(rule.first_sale_pct)} na primeira venda · ${fmt.pct(rule.recurring_pct)} nas recorrentes · ${fmt.pct(rule.referral_pct)} por indicação de revendedor · fixo ${fmt.money(rule.fixed_amount)} · liberação em ${rule.release_days} dias · saque mínimo ${fmt.money(rule.min_withdrawal)}</p>
    <p class="muted small">Comissões só são geradas sobre pagamentos confirmados. Estornos e fraudes revertem comissões não pagas e geram débito sobre as já pagas.</p>`);
  $('#er').onclick = () => openForm({ title: 'Regras de comissão', fields: ruleFields, values: rule, onSubmit: async (v) => { await PUT('/master/commission-rules', v); toast('Regras atualizadas (valem para novos pagamentos)', 'ok'); renderRoute(); } });
  dataTable($('#list'), { rows, empty: 'Nenhuma comissão ainda. Elas aparecem aqui quando um cliente indicado por revendedor paga a fatura.', columns: [{ key: 'created_at', label: 'Data', fmt: fmt.date }, { key: 'reseller', label: 'Revendedor' }, { key: 'company', label: 'Cliente' }, { key: 'kind', label: 'Tipo', fmt: (v) => KIND[v] }, { key: 'base_amount', label: 'Base', num: true, fmt: fmt.money }, { key: 'pct', label: '%', num: true, fmt: fmt.pct }, { key: 'amount', label: 'Comissão', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'release_at', label: 'Liberação', fmt: fmt.date }] });
}, M);
route('/master/saques', async () => {
  const page = layout('Saques de revendedores');
  const rows = await GET('/master/withdrawals');
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-wnf]'); if (b) { e.stopPropagation(); guard(() => download(`/master/withdrawals/${b.dataset.wnf}/invoice`)); } });
  const decide = (w, decision, msg) => guard(async () => { if (await confirmBox(msg, { danger: decision === 'reject' })) { await POST(`/master/withdrawals/${w.id}/decide`, { decision }); toast('Saque atualizado', 'ok'); renderRoute(); } });
  dataTable(box, { empty: 'Nenhum pedido de saque. Quando um revendedor pedir o saque das comissões, ele aparece aqui para você aprovar e pagar.',
    rows, columns: [{ key: 'requested_at', label: 'Solicitado', fmt: fmt.dt }, { key: 'reseller', label: 'Revendedor' }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'pix_key', label: 'Pix' }, { key: 'bank_info', label: 'Banco' }, { key: 'status', label: 'Status', fmt: badge }, { key: 'decided_at', label: 'Decisão', fmt: fmt.dt }, { key: 'invoice_name', label: 'Nota fiscal', fmt: (v, w) => (v ? html`<button class="linkbtn" data-wnf="${w.id}">🧾 ${w.invoice_number ? 'NF ' + w.invoice_number : 'baixar'}</button>` : html`<span class="small muted">—</span>`) }],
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
    <div class="card"><h2>Site e vendas</h2><form class="form" id="fsite">
    <label class="f c6">WhatsApp de vendas (com DDD)<input name="sales_whatsapp" value="${(s.site || {}).sales_whatsapp || ''}" placeholder="(19) 99999-0000"></label>
    <label class="f c6">E-mail de vendas<input name="sales_email" type="email" value="${(s.site || {}).sales_email || ''}"></label>
    <label class="f c6">Duração da loja de demonstração (horas)<input name="demo_hours" type="number" min="1" max="168" value="${(s.site || {}).demo_hours ?? 24}"></label>
    <label class="f c6">Google Analytics (ID G-…)<input name="ga_id" value="${(s.site || {}).ga_id || ''}" placeholder="G-XXXXXXXXXX"></label>
    <label class="f c6">Pixel da Meta (Facebook/Instagram)<input name="meta_pixel_id" value="${(s.site || {}).meta_pixel_id || ''}" placeholder="só números"></label>
    <p class="small muted c12">Com Google Analytics ou Pixel preenchidos, o site mostra o aviso de cookies e só carrega a medição se o visitante aceitar (LGPD).</p>
    <p class="small muted c12">O WhatsApp aparece no botão flutuante do site. Sem número, o botão vira um formulário "quero que me chamem" e os contatos caem em Leads e funil.</p>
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
      <div class="sec">Assistente com IA das lojas (Claude, da Anthropic) ${st(cfg.anthropic_api_key)}</div>
      <label class="f c6">Chave da API da Anthropic<input name="anthropic_api_key" type="password" autocomplete="off" placeholder="${sec('anthropic_api_key') || 'sk-ant-...'}"></label>
      <div class="small muted c6">Crie a chave em platform.claude.com (Configurações → API keys). O custo de cada pergunta é cobrado na sua conta da Anthropic; cada loja tem um limite diário de perguntas. Sem a chave, o assistente responde só as perguntas prontas.</div>
      <div class="sec">iFood – pedidos na comanda e na cozinha ${st(cfg.ifood_client_id && cfg.ifood_client_secret)}</div>
      <label class="f c6">Client ID do aplicativo iFood<input name="ifood_client_id" value="${cfg.ifood_client_id || ''}"></label>
      <label class="f c6">Client Secret<input name="ifood_client_secret" type="password" autocomplete="off" placeholder="${sec('ifood_client_secret')}"></label>
      <div class="small muted c12">Credenciais do aplicativo ARCA cadastrado no Portal do Desenvolvedor iFood (developer.ifood.com.br), no modelo centralizado. Cada loja informa o ID da própria loja no iFood e autoriza o aplicativo ARCA no Portal do Parceiro.</div>
      <div class="sec">Mercado Livre – pedidos e estoque ${st(cfg.ml_client_id && cfg.ml_client_secret)}</div>
      <label class="f c6">App ID (Client ID)<input name="ml_client_id" value="${cfg.ml_client_id || ''}"></label>
      <label class="f c6">Secret Key<input name="ml_client_secret" type="password" autocomplete="off" placeholder="${sec('ml_client_secret')}"></label>
      <div class="small muted c12">Crie o aplicativo em developers.mercadolivre.com.br com a URL de retorno <b>${location.origin}/api/public/marketplace/ml/callback</b> e as permissões de pedidos e anúncios.</div>
      <div class="sec">Shopee – pedidos e estoque ${st(cfg.shopee_partner_id && cfg.shopee_partner_key)}</div>
      <label class="f c6">Partner ID<input name="shopee_partner_id" value="${cfg.shopee_partner_id || ''}"></label>
      <label class="f c6">Partner Key<input name="shopee_partner_key" type="password" autocomplete="off" placeholder="${sec('shopee_partner_key')}"></label>
      <div class="small muted c12">Credenciais do aplicativo ARCA na Shopee Open Platform (open.shopee.com), com a URL de retorno <b>${location.origin}/api/public/marketplace/shopee/callback</b>.</div>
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
  $('#fsite').onsubmit = (e) => guard(async () => { e.preventDefault(); const f = e.target.elements; await PUT('/master/settings/site', { sales_whatsapp: f.sales_whatsapp.value.trim(), sales_email: f.sales_email.value.trim(), demo_hours: Number(f.demo_hours.value) || 24, ga_id: f.ga_id.value.trim(), meta_pixel_id: f.meta_pixel_id.value.trim() }); toast('Salvo', 'ok'); });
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
// (Suporte: ver admin2.js)

// ---------------- LOJA DE APLICATIVOS (admin) ----------------
const APP_CAT_NAMES = { vendas: 'Vendas', cadastro: 'Cadastro', financeiro: 'Financeiro' };
const appFields = [
  { name: 'name', label: 'Nome', required: true, col: 6 }, { name: 'category', label: 'Categoria', type: 'select', options: Object.entries(APP_CAT_NAMES), empty: false, col: 3 },
  { name: 'status', label: 'Situação', type: 'select', options: [['request', 'Sob solicitação'], ['available', 'Disponível'], ['hidden', 'Oculto']], empty: false, col: 3 },
  { name: 'tags', label: 'Filtros (separados por vírgula)', help: 'Ex.: Loja Virtual, Ecommerce', col: 8 }, { name: 'sort', label: 'Ordem', type: 'number', col: 4 },
  { name: 'description', label: 'Descrição', type: 'textarea' }, { name: 'website', label: 'Site do parceiro', col: 8 }, { name: 'third_party_support', label: 'Suporte terceiro', type: 'checkbox', col: 4 },
];
route('/master/aplicativos', async (q) => {
  const page = layout('Loja de aplicativos');
  mount(page, html`<div class="card" id="t"></div>`);
  tabs($('#t'), ['Solicitações das lojas', 'Catálogo de aplicativos'], async (i, body) => {
    if (i === 0) {
      const rows = await GET('/master/app-requests');
      const setSt = (r, status, label) => openForm({ title: `${label}: ${r.app} – ${r.company}`, size: 'sm', fields: [{ name: 'admin_notes', label: 'Mensagem para a loja', type: 'textarea' }], values: { admin_notes: r.admin_notes }, submitLabel: label,
        onSubmit: async (v) => { await POST(`/master/app-requests/${r.id}/status`, { status, admin_notes: v.admin_notes || null }); toast('Solicitação atualizada; a loja foi notificada', 'ok'); renderRoute(); } });
      dataTable(body, { rows, empty: 'Nenhuma solicitação ainda.',
        columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'app', label: 'Aplicativo' }, { key: 'company', label: 'Loja' }, { key: 'contact_name', label: 'Contato', fmt: (v, r) => html`${v}<div class="small muted">${r.contact_phone || ''}</div>` },
          { key: 'notes', label: 'Observações', fmt: (v) => html`<span class="small">${v || ''}</span>` }, { key: 'status', label: 'Situação', fmt: badge }],
        actions: (r) => [
          { label: 'Em andamento', show: r.status === 'requested', onClick: () => setSt(r, 'in_progress', 'Em andamento') },
          { label: 'Ativar', cls: 'green', show: ['requested', 'in_progress'].includes(r.status), onClick: () => setSt(r, 'active', 'Ativar') },
          { label: 'Recusar', cls: 'danger', show: ['requested', 'in_progress'].includes(r.status), onClick: () => setSt(r, 'declined', 'Recusar') },
          { label: 'Desativar', cls: 'danger', show: r.status === 'active', onClick: () => setSt(r, 'declined', 'Desativar') },
        ] });
    } else {
      const rows = await GET('/master/apps');
      const save = (a) => openForm({ title: a ? `Editar ${a.name}` : 'Novo aplicativo', fields: appFields, values: a ? { ...a, tags: a.tags.join(', ') } : { category: 'vendas', status: 'request' },
        onSubmit: async (v) => { const body2 = { ...v, tags: (v.tags || '').split(',').map((t) => t.trim()).filter(Boolean) }; if (a) await PUT('/master/apps/' + a.id, body2); else await POST('/master/apps', body2); toast('Catálogo atualizado', 'ok'); renderRoute(); } });
      dataTable(body, { rows, toolbar: html`<button class="btn green" id="na">${icon('plus')} Novo aplicativo</button>`,
        columns: [{ key: 'name', label: 'Aplicativo' }, { key: 'category', label: 'Categoria', fmt: (v) => APP_CAT_NAMES[v] }, { key: 'tags', label: 'Filtros', fmt: (v, r) => html`<span class="small">${v.join(', ')}${r.third_party_support ? ' · Suporte terceiro' : ''}</span>` },
          { key: 'status', label: 'Situação', fmt: (v) => ({ request: html`<span class="badge amber">Sob solicitação</span>`, available: badge('active'), hidden: html`<span class="badge gray">Oculto</span>` }[v]) },
          { key: 'open_requests', label: 'Pedidos abertos', num: true }, { key: 'active_companies', label: 'Lojas ativas', num: true }],
        actions: (a) => [{ label: 'Editar', onClick: () => save(a) }] });
      $('#na', body).onclick = () => save();
    }
  }, q.tab === 'catalogo' ? 1 : 0);
}, M);
