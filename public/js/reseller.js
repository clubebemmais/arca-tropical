/* Painel do Revendedor */
'use strict';
const R = { roles: ['reseller'], auth: true };
const RA = { roles: ['reseller', 'accountant'], auth: true }; // contador parceiro tambem indica lojas e recebe comissao

route('/revenda', async () => {
  const page = layout('Dashboard do revendedor');
  const d = await GET('/reseller/dashboard');
  mount(page, html`${kpis([
    { k: 'Clientes indicados', v: d.clients.total }, { k: 'Clientes ativos', v: d.clients.active, cls: 'green' }, { k: 'Pendentes', v: d.clients.pending, cls: 'amber' }, { k: 'Inadimplentes', v: d.clients.delinquent, cls: 'red' },
    { k: 'Assinaturas vendidas', v: d.subscriptions_sold }, { k: 'Faturamento gerado', v: fmt.money(d.revenue) }, { k: 'Comissão acumulada', v: fmt.money(d.commissions.total) },
    { k: 'Disponível para saque', v: fmt.money(d.commissions.available), cls: 'green' }, { k: 'Comissão pendente', v: fmt.money(d.commissions.pending), cls: 'amber' }, { k: 'Comissão paga', v: fmt.money(d.commissions.paid) }])}
    <div class="grid2"><div class="card"><h3>Histórico de saques</h3><div id="w"></div></div><div class="card"><h3>Ranking do mês</h3><div id="rk"></div></div></div>`);
  dataTable($('#w'), { rows: d.withdrawals, search: false, empty: 'Nenhum saque solicitado.', columns: [{ key: 'requested_at', label: 'Data', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }] });
  rankingTable($('#rk'), d.ranking);
  if (typeof rpDashExtras === 'function') guard(() => rpDashExtras(page));
  if (typeof rpoNotices === 'function') guard(() => rpoNotices(page));
}, R);
function rankingTable(el, rows) {
  dataTable(el, { rows, search: false, columns: [{ key: 'position', label: '#', fmt: (v) => (v <= 3 ? ['🥇', '🥈', '🥉'][v - 1] : v) }, { key: 'name', label: 'Revendedor', fmt: (v, r) => (r.me ? html`<b>${v} (você)</b>` : v) }, { key: 'clients', label: 'Clientes', num: true }, { key: 'month_revenue', label: 'Faturamento no mês', num: true, fmt: fmt.money }] });
}

route('/revenda/cadastro', async () => {
  const page = layout('Meu cadastro');
  const d = await GET('/reseller/me'); const r = d.reseller;
  mount(page, html`<div class="card"><h2>${r.full_name}</h2><p class="muted">Código exclusivo <b>${r.code}</b> · ${r.document} · ${r.email} · desde ${fmt.date(r.created_at)} ${badge(r.status)}</p>
    <form class="form" id="f"><label class="f c6">Telefone<input name="phone" value="${r.phone || ''}"></label><label class="f c6">WhatsApp<input name="whatsapp" value="${r.whatsapp || ''}"></label>
    <label class="f">Endereço<input name="address" value="${r.address || ''}"></label><label class="f c6">Chave Pix<input name="pix_key" value="${r.pix_key || ''}"></label><label class="f c6">Dados bancários<input name="bank_info" value="${r.bank_info || ''}"></label>
    <div><button class="btn green">Salvar</button></div></form><p class="muted small">Nome, documento e e-mail são alterados pelo administrador.</p></div>`);
  $('#f').onsubmit = (e) => guard(async () => { e.preventDefault(); const f = e.target.elements; await PUT('/reseller/me', { phone: f.phone.value, whatsapp: f.whatsapp.value, address: f.address.value, pix_key: f.pix_key.value, bank_info: f.bank_info.value }); toast('Cadastro atualizado', 'ok'); });
}, R);

route('/revenda/clientes', async () => {
  const page = layout('Meus clientes');
  const rows = await GET('/reseller/clients');
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, { rows, toolbar: html`<button class="btn green" id="new">${icon('plus')} Cadastrar cliente</button>`,
    columns: [{ key: 'trade_name', label: 'Empresa' }, { key: 'business_type', label: 'Tipo de comércio', fmt: (v) => (BIZ[v] ? `${BIZ[v].icon} ${BIZ[v].label}` : '—') }, { key: 'owner_name', label: 'Responsável' }, { key: 'owner_email', label: 'E-mail' }, { key: 'city', label: 'Cidade' }, { key: 'plan', label: 'Plano' }, { key: 'status', label: 'Status', fmt: badge }, { key: 'current_period_end', label: 'Vencimento', fmt: fmt.date }] });
  $('#new').onclick = () => guard(async () => {
    const plans = await GET('/reseller/plans');
    await openForm({ title: 'Cadastrar cliente', intro: html`<p class="muted small">O cliente recebe a senha temporária por e-mail. O acesso é liberado após a confirmação do pagamento (ou no teste grátis).</p>`, fields: [
      { type: 'section', label: 'Empresa' }, { name: 'legal_name', label: 'Razão social', required: true, col: 6 }, { name: 'trade_name', label: 'Nome fantasia', required: true, col: 6 }, { name: 'cnpj', label: 'CNPJ', col: 4 }, { name: 'phone', label: 'Telefone', col: 4 }, { name: 'whatsapp', label: 'WhatsApp', col: 4 },
      { name: 'city', label: 'Cidade', col: 8 }, { name: 'state', label: 'UF', col: 4 },
      { type: 'section', label: 'Responsável' }, { name: 'owner_name', label: 'Nome', required: true, col: 6 }, { name: 'owner_email', label: 'E-mail de login', type: 'email', required: true, col: 6 },
      { type: 'section', label: 'Assinatura' }, { name: 'plan_id', label: 'Plano', type: 'select', options: plans.map((p) => [p.id, `${p.name} – ${fmt.money(p.price_monthly)}/mês`]), required: true, col: 6 },
      { name: 'billing_cycle', label: 'Periodicidade', type: 'select', options: Object.entries(CYCLES), empty: false, col: 6 }, { name: 'coupon', label: 'Cupom', col: 6 }, { name: 'start_trial', label: 'Iniciar com teste grátis', type: 'checkbox', col: 6 }],
    values: { billing_cycle: 'monthly', start_trial: true },
    onSubmit: async (v) => {
      const r = await POST('/reseller/clients', { company: { legal_name: v.legal_name, trade_name: v.trade_name, cnpj: v.cnpj, phone: v.phone, whatsapp: v.whatsapp, city: v.city, state: v.state?.toUpperCase() }, owner: { name: v.owner_name, email: v.owner_email }, subscription: { plan_id: Number(v.plan_id), billing_cycle: v.billing_cycle, coupon: v.coupon, start_trial: v.start_trial } });
      toast('Cliente cadastrado', 'ok'); if (r.temporary_password) showSecret('Senha temporária do cliente', r.temporary_password); renderRoute();
    } });
  });
}, R);

route('/revenda/indicacoes', async () => {
  const page = layout('Indicações e propostas');
  const [me, plans] = await Promise.all([GET('/reseller/me'), GET('/reseller/plans')]);
  const msg = `Conheça o ${App.state.brand?.brand_name || 'ARCA TROPICAL SISTEMAS PRO'}: PDV, estoque e financeiro para sua loja, direto no celular e no computador. Teste grátis: ${me.referral_link}`;
  mount(page, html`<div class="grid2"><div class="card"><h2>Seu link de indicação</h2><p><code class="secret">${me.referral_link}</code></p><div class="qr">${qrSvg(me.referral_link, 5)}</div>
    <div class="row" style="margin-top:12px"><button class="btn ghost" id="cp">Copiar link</button><a class="btn green" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">Enviar por WhatsApp</a></div></div>
    <div class="card"><h2>Gerar proposta</h2><form class="form" id="f"><label class="f">Nome do cliente<input name="client_name" required></label>
    <label class="f c6">Plano<select name="plan_id">${plans.map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></label><label class="f c6">Periodicidade<select name="billing_cycle">${Object.entries(CYCLES).map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select></label>
    <div><button class="btn green">Gerar proposta</button></div></form></div></div><div id="prop"></div>`);
  $('#cp').onclick = () => navigator.clipboard.writeText(me.referral_link).then(() => toast('Link copiado', 'ok'));
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault(); const f = e.target.elements;
    const p = await POST('/reseller/proposals', { client_name: f.client_name.value, plan_id: Number(f.plan_id.value), billing_cycle: f.billing_cycle.value });
    mount($('#prop'), html`<div class="card printable"><h1>Proposta comercial</h1><p>Para: <b>${p.client_name}</b> · Válida até ${fmt.date(p.valid_until)}</p>
      <h2>Plano ${p.plan}</h2><p>${p.description || ''}</p><ul>${p.modules.map((m) => html`<li>${MODULE_NAMES[m] || m}</li>`)}<li>Até ${p.max_branches} loja(s) e ${p.max_users} usuários</li></ul>
      <p style="font-size:1.3rem">Investimento: <b>${fmt.money(p.price_period)}</b> (${CYCLES[p.billing_cycle].toLowerCase()})${p.setup_fee ? ` + implantação ${fmt.money(p.setup_fee)}` : ''}</p>
      ${p.trial_days ? html`<p>Teste grátis de ${p.trial_days} dias.</p>` : ''}<p>Contratar: ${p.signup_link}</p><div class="qr">${qrSvg(p.signup_link, 3)}</div>
      <p class="muted">Consultor: ${[p.reseller.name, p.reseller.phone, p.reseller.email].filter(Boolean).join(' · ')}</p><button class="btn ghost" data-print>Imprimir / salvar PDF</button></div>`);
  });
}, RA);

route('/revenda/assinaturas', async () => {
  const page = layout('Assinaturas dos clientes');
  const [subs, pays] = await Promise.all([GET('/reseller/subscriptions'), GET('/reseller/payments')]);
  mount(page, html`<div class="card"><h3>Assinaturas</h3><div id="s"></div></div><div class="card"><h3>Pagamentos</h3><div id="p"></div></div>`);
  dataTable($('#s'), { rows: subs, columns: [{ key: 'company', label: 'Cliente' }, { key: 'plan', label: 'Plano' }, { key: 'billing_cycle', label: 'Ciclo', fmt: (v) => CYCLES[v] }, { key: 'price', label: 'Valor', num: true, fmt: (v, r) => fmt.money(v - r.discount) }, { key: 'status', label: 'Status', fmt: badge }, { key: 'current_period_end', label: 'Vencimento', fmt: fmt.date }] });
  dataTable($('#p'), { rows: pays, columns: [{ key: 'company', label: 'Cliente' }, { key: 'due_date', label: 'Vencimento', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'paid_at', label: 'Pago em', fmt: fmt.dt }] });
}, R);

route('/revenda/comissoes', async () => {
  const page = layout('Comissões');
  const rows = await GET('/reseller/commissions');
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  dataTable(box, { rows, empty: 'Você ainda não tem comissões. Indique uma loja pelo seu link: quando ela assinar e pagar a fatura, a comissão aparece aqui.', columns: [{ key: 'created_at', label: 'Data', fmt: fmt.date }, { key: 'company', label: 'Cliente' }, { key: 'kind', label: 'Tipo', fmt: (v) => KIND[v] }, { key: 'base_amount', label: 'Base', num: true, fmt: fmt.money }, { key: 'pct', label: '%', num: true, fmt: fmt.pct }, { key: 'amount', label: 'Comissão', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'release_at', label: 'Liberação', fmt: fmt.date }] });
}, RA);

route('/revenda/saques', async () => {
  const page = layout('Saques');
  const [d, rows] = await Promise.all([GET('/reseller/dashboard'), GET('/reseller/withdrawals')]);
  mount(page, html`${kpis([{ k: 'Disponível para saque', v: fmt.money(d.commissions.available), cls: 'green' }, { k: 'Aguardando liberação', v: fmt.money(d.commissions.pending), cls: 'amber' }])}
    <div class="card"><div class="row space"><p class="muted" style="margin:0">O saque solicita todo o saldo disponível e é pago após aprovação do administrador.</p><button class="btn green" id="req">Solicitar saque</button></div></div><div class="card" id="t"></div>`);
  dataTable($('#t'), { rows, empty: 'Nenhum saque pedido ainda. Quando tiver comissão liberada, peça o saque por aqui e receba no Pix.', search: false, columns: [{ key: 'requested_at', label: 'Solicitado', fmt: fmt.dt }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'decided_at', label: 'Decisão', fmt: fmt.dt }, { key: 'notes', label: 'Observação' }, { key: 'invoice_name', label: 'Nota fiscal', fmt: (v, w) => (v ? html`<span class="badge green">anexada${w.invoice_number ? ' · ' + w.invoice_number : ''}</span>` : w.status === 'rejected' ? '—' : html`<button class="btn ghost sm" data-wnf="${w.id}">📎 Anexar NF</button>`) }] });
  if (typeof rpoWithdrawExtras === 'function') rpoWithdrawExtras(page);
  $('#req').onclick = () => guard(async () => { if (await confirmBox(`Solicitar saque de ${fmt.money(d.commissions.available)}?`, { danger: false })) { await POST('/reseller/withdrawals'); toast('Saque solicitado', 'ok'); renderRoute(); } });
}, RA);


route('/revenda/ranking', async () => {
  const page = layout('Ranking de revendedores');
  const rows = await GET('/reseller/ranking');
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  rankingTable(box, rows);
}, R);

route('/revenda/configuracoes', async () => {
  const page = layout('Configurações');
  const me = await GET('/reseller/me');
  mount(page, html`<div class="grid2"><div class="card"><h2>Minha conta</h2><div class="row"><a class="btn ghost" href="#/trocar-senha">Alterar senha</a><button class="btn ghost" id="sess">Sessões ativas</button>
    ${App.state.me.user.totp_enabled ? html`<span class="badge green">2FA ativo</span>` : html`<button class="btn green" id="tfa">Ativar 2FA</button>`}</div></div>
    <div class="card"><h2>White Label</h2>${me.reseller.white_label && me.brand ? html`<form class="form" id="wl"><label class="f">Nome comercial<input name="brand_name" value="${me.brand.brand_name}" required></label>
      <label class="f">URL do logotipo<input name="logo_url" value="${me.brand.logo_url || ''}"></label><label class="f c6">Cor principal<input type="color" name="primary_color" value="${me.brand.primary_color}"></label><label class="f c6">Cor de destaque<input type="color" name="accent_color" value="${me.brand.accent_color}"></label>
      <p class="muted small">Domínio personalizado: ${me.brand.custom_domain || 'solicite ao administrador'}. Página de vendas com sua marca: ${me.referral_link}</p><div><button class="btn green">Salvar marca</button></div></form>` : html`<p class="muted">Sua conta não possui White Label. Solicite ao administrador.</p>`}</div></div>`);
  $('#sess').onclick = () => guard(mySessions);
  const tfa = $('#tfa'); if (tfa) tfa.onclick = () => guard(async () => { const m = modal({ title: 'Autenticação em dois fatores', size: 'sm' }); await twoFactorSetup(m.body, () => { m.close(); App.state.me = null; renderRoute(); }); });
  const wl = $('#wl'); if (wl) wl.onsubmit = (e) => guard(async () => { e.preventDefault(); const f = e.target.elements; await PUT('/reseller/brand', { brand_name: f.brand_name.value, logo_url: f.logo_url.value || null, primary_color: f.primary_color.value, accent_color: f.accent_color.value }); toast('Marca salva', 'ok'); });
}, R);
