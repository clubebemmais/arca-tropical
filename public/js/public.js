/* Paginas publicas e fluxo de autenticacao */
'use strict';
const MODULE_NAMES = {
  products: 'Controle de produtos', stock: 'Estoque', sales: 'Vendas', cash: 'Caixa', customers: 'Cadastro de clientes', finance: 'Controle financeiro', reports: 'Relatórios',
  purchases: 'Compras', suppliers: 'Fornecedores', commissions: 'Comissões', advanced_dashboard: 'Dashboard avançado', multi_company: 'Gestão multiempresa',
  advanced_reports: 'Relatórios avançados', integrations: 'Integrações', priority_support: 'Suporte prioritário',
};
const brandName = () => App.state.brand?.brand_name || 'ARCA TROPICAL SISTEMAS PRO';
const logo = () => App.state.brand?.logo_url || '/img/logo.svg';

function pubNav() {
  return html`<nav class="pub-nav"><a class="logo" href="#/"><img src="${logo()}" alt="">${brandName()}</a>
    <a href="#/">Início</a><a href="#/planos">Planos</a><a href="#/contato">Contato</a><a class="btn green sm" href="#/login">Entrar</a></nav>`;
}
function planCards(plans, ref) {
  return html`<div class="plans">${plans.map((p, i) => html`<div class="plan ${i === 1 ? 'hl' : ''}">
    <div class="row space"><h2 style="margin:0">${p.name}</h2>${i === 1 ? html`<span class="badge green">Mais escolhido</span>` : ''}</div>
    <div class="muted">${p.description || ''}</div>
    <div class="price">${fmt.money(p.price_monthly)}<span class="muted small" style="font-weight:500"> /mês</span></div>
    <ul><li>${p.max_branches === 1 ? '1 loja' : `Até ${p.max_branches} lojas`}</li><li>${p.max_users} usuários</li>${(p.modules || []).map((m) => html`<li>${MODULE_NAMES[m] || m}</li>`)}</ul>
    ${p.trial_days ? html`<div class="small muted">${p.trial_days} dias grátis para testar</div>` : ''}
    <a class="btn ${i === 1 ? 'green' : ''}" href="#/cadastro?plan=${p.id}${ref ? '&ref=' + ref : ''}">Começar agora</a></div>`)}</div>`;
}

route('/', async () => {
  const plans = await GET('/public/plans');
  mount($('#app'), html`${pubNav()}
  <section class="hero"><div class="in"><span class="badge green">PDV · Estoque · Financeiro · Revenda</span>
    <h1>Gestão completa para a sua loja física, de qualquer lugar.</h1>
    <p>Frente de caixa rápida, controle de estoque, financeiro, relatórios e equipe com permissões. 100% online, instalável no celular e preparado para crescer com você.</p>
    <div class="row" style="margin-top:20px"><a class="btn green lg" href="#/cadastro">Testar grátis</a><a class="btn ghost lg" href="#/planos">Ver planos</a></div></div></section>
  <section class="section"><h2>Tudo o que a loja precisa</h2><div class="features">
    ${[['PDV moderno', 'Leitor de código de barras, pagamento misto, troco, comprovante e funcionamento com internet instável.'],
      ['Estoque sob controle', 'Entradas, saídas, inventário, transferência entre lojas, lotes, validade e alerta de estoque mínimo.'],
      ['Financeiro e DRE', 'Contas a pagar e receber, fluxo de caixa, centro de custos, credário e DRE gerencial.'],
      ['Equipe com permissões', 'Cada funcionário acessa somente o que você liberar. Descontos e cancelamentos com autorização.'],
      ['Relatórios em Excel', 'Vendas, produtos, estoque, caixa, clientes e lucratividade, com exportação.'],
      ['Seguro e com backup', 'Dados isolados por empresa, senhas protegidas, 2FA, auditoria e backups verificados.']].map(([t, d]) => html`<div class="feature"><b>${t}</b><span class="muted">${d}</span></div>`)}
  </div></section>
  <section class="section" id="planos"><h2>Planos e preços</h2>${planCards(plans)}</section>
  <footer class="section muted small">© ${new Date().getFullYear()} ${brandName()} · <a href="#/privacidade">Política de privacidade</a> · <a href="#/contato">Contato e suporte</a></footer>`);
});

route('/planos', async (q) => {
  const plans = await GET('/public/plans');
  mount($('#app'), html`${pubNav()}<section class="section"><h1>Planos e preços</h1><p class="muted">Sem fidelidade. Teste grátis antes de pagar.</p>${planCards(plans, q.ref)}</section>`);
});

route('/cadastro', async (q) => {
  const plans = await GET('/public/plans');
  if (q.ref) App.state.brand = await GET('/public/brand' + qs({ ref: q.ref }));
  mount($('#app'), html`${pubNav()}<section class="section" style="max-width:760px"><div class="card"><h1>Contratar ${brandName()}</h1>
    <p class="muted">Crie sua conta e comece o teste grátis. Nenhum pagamento é cobrado agora.</p>
    <form class="form" id="f">
      <div class="sec">Empresa</div>
      <label class="f c6">Razão social *<input name="legal_name" required></label><label class="f c6">Nome fantasia *<input name="trade_name" required></label>
      <label class="f c6">CNPJ<input name="cnpj"></label><label class="f c3">Telefone<input name="phone"></label><label class="f c3">UF<input name="state" maxlength="2"></label>
      <label class="f c6">Cidade<input name="city"></label>
      <div class="sec">Responsável e acesso</div>
      <label class="f c6">Nome completo *<input name="name" required></label><label class="f c6">E-mail *<input name="email" type="email" required autocomplete="email"></label>
      <label class="f c6">Senha *<input name="password" type="password" required autocomplete="new-password"><span class="muted small" style="font-weight:400">Mínimo 10 caracteres, com maiúscula, minúscula e número.</span></label>
      <label class="f c6">Confirmar senha *<input name="password2" type="password" required autocomplete="new-password"></label>
      <div class="sec">Plano</div>
      <label class="f c6">Plano *<select name="plan_id">${plans.map((p) => html`<option value="${p.id}" ${String(p.id) === q.plan ? raw('selected') : ''}>${p.name} – ${fmt.money(p.price_monthly)}/mês</option>`)}</select></label>
      <label class="f c3">Cupom<input name="coupon"></label><label class="f c3">Código do revendedor<input name="ref" value="${q.ref || ''}"></label>
      <label class="c12" style="display:flex;gap:8px;align-items:flex-start;font-size:.9rem"><input type="checkbox" name="accept"> Li e aceito os termos de uso e a <a href="#/privacidade" target="_blank">política de privacidade</a> (LGPD).</label>
      <div><button class="btn green lg">Criar conta e iniciar teste</button></div>
    </form></div></section>`);
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault(); const f = e.target.elements;
    if (f.password.value !== f.password2.value) return toast('As senhas não conferem', 'err');
    if (!f.accept.checked) return toast('Aceite os termos para continuar', 'err');
    await POST('/public/signup', {
      company: { legal_name: f.legal_name.value, trade_name: f.trade_name.value, cnpj: f.cnpj.value || null, phone: f.phone.value || null, city: f.city.value || null, state: f.state.value.toUpperCase() || null },
      owner: { name: f.name.value, email: f.email.value, password: f.password.value }, plan_id: Number(f.plan_id.value), coupon: f.coupon.value || null, ref: f.ref.value || null, accept_terms: true,
    });
    const r = await POST('/auth/login', { email: f.email.value, password: f.password.value });
    App.state.me = null; toast('Conta criada! Bem-vindo.', 'ok'); void r; go('/app');
  });
});

function authPage(title, body) {
  mount($('#app'), html`<div class="auth"><div class="side"><div class="logo"><img src="${logo()}" alt="">${brandName()}</div>
    <div><h1>Sua loja organizada, do caixa ao financeiro.</h1><p>Painel online para lojas físicas e revendedores. Seguro, rápido e disponível no computador, tablet e celular.</p></div>
    <div class="small" style="color:#9fb4cf">Conexão protegida · Autenticação em dois fatores · Backups verificados</div></div>
    <div class="panel"><div class="box"><h2>${title}</h2>${body}</div></div></div>`);
}

route('/login', async () => {
  const me = App.state.me || (await loadMe());
  if (me) return go('/app');
  authPage('Entrar', html`<form id="f" class="form"><label class="f">E-mail<input name="email" type="email" required autocomplete="username"></label>
    <label class="f">Senha<input name="password" type="password" required autocomplete="current-password"></label>
    <button class="btn green lg" style="justify-content:center">Entrar</button>
    <div class="row space small"><a href="#/esqueci-senha">Esqueci minha senha</a><a href="#/cadastro">Criar conta</a></div></form>
    <form id="mfa" class="form hidden"><p class="muted">Digite o código de 6 dígitos do seu aplicativo autenticador.</p>
    <label class="f">Código<input name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label><button class="btn green lg">Verificar</button></form>`);
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault();
    const r = await POST('/auth/login', { email: e.target.email.value, password: e.target.password.value });
    if (r.mfa_required) { $('#f').classList.add('hidden'); $('#mfa').classList.remove('hidden'); $('#mfa input').focus(); return; }
    App.state.me = null; go('/app');
  });
  $('#mfa').onsubmit = (e) => guard(async () => { e.preventDefault(); await POST('/auth/mfa', { code: e.target.code.value.trim() }); App.state.me = null; go('/app'); });
});

route('/esqueci-senha', () => {
  authPage('Recuperar senha', html`<form id="f" class="form"><p class="muted">Enviaremos um link de redefinição para o seu e-mail.</p>
    <label class="f">E-mail<input name="email" type="email" required></label><button class="btn green">Enviar link</button><a href="#/login" class="small">Voltar ao login</a></form>`);
  $('#f').onsubmit = (e) => guard(async () => { e.preventDefault(); const r = await POST('/auth/forgot-password', { email: e.target.email.value }); toast(r.message, 'ok'); });
});
route('/redefinir-senha', (q) => {
  authPage('Nova senha', html`<form id="f" class="form"><label class="f">Nova senha<input name="p1" type="password" required autocomplete="new-password"></label>
    <label class="f">Confirmar<input name="p2" type="password" required autocomplete="new-password"></label><button class="btn green">Salvar nova senha</button></form>`);
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault(); if (e.target.p1.value !== e.target.p2.value) return toast('As senhas não conferem', 'err');
    await POST('/auth/reset-password', { token: q.token, new_password: e.target.p1.value }); toast('Senha alterada. Faça login.', 'ok'); go('/login');
  });
});
route('/trocar-senha', async () => {
  authPage('Troque sua senha', html`<form id="f" class="form"><p class="muted">Por segurança, defina uma nova senha antes de continuar.</p>
    <label class="f">Senha atual (ou temporária)<input name="cur" type="password" required autocomplete="current-password"></label>
    <label class="f">Nova senha<input name="p1" type="password" required autocomplete="new-password"><span class="muted small" style="font-weight:400">Mínimo 10 caracteres, com maiúscula, minúscula e número.</span></label>
    <label class="f">Confirmar nova senha<input name="p2" type="password" required autocomplete="new-password"></label><button class="btn green">Salvar e continuar</button></form>`);
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault(); if (e.target.p1.value !== e.target.p2.value) return toast('As senhas não conferem', 'err');
    await POST('/auth/change-password', { current_password: e.target.cur.value, new_password: e.target.p1.value });
    App.state.me = null; toast('Senha alterada', 'ok'); go('/app');
  });
}, { auth: true });

async function twoFactorSetup(container, done) {
  const s = await POST('/auth/2fa/setup');
  mount(container, html`<ol class="small" style="line-height:1.7"><li>Instale um aplicativo autenticador (Google Authenticator, Microsoft Authenticator, Authy).</li><li>Escaneie o QR Code ou digite a chave manualmente.</li><li>Informe o código gerado para confirmar.</li></ol>
    <div class="qr">${qrSvg(s.otpauth_url)}</div><p>Chave: <code class="secret">${s.secret}</code></p>
    <form class="form" id="f2"><label class="f">Código de 6 dígitos<input name="code" inputmode="numeric" maxlength="6" required autocomplete="one-time-code"></label><button class="btn green">Ativar 2FA</button></form>`);
  $('#f2', container).onsubmit = (e) => guard(async () => { e.preventDefault(); await POST('/auth/2fa/enable', { code: e.target.code.value.trim() }); toast('Autenticação em dois fatores ativada', 'ok'); done(); });
}
route('/ativar-2fa', async () => {
  authPage('Ative a autenticação em dois fatores', html`<p class="muted">Obrigatório para administradores.</p><div id="tf"></div>`);
  await twoFactorSetup($('#tf'), () => { App.state.me = null; go('/app'); });
}, { auth: true });

route('/contato', () => {
  mount($('#app'), html`${pubNav()}<section class="section" style="max-width:640px"><div class="card"><h1>Contato e suporte</h1>
    <form class="form" id="f"><label class="f c6">Nome *<input name="name" required></label><label class="f c6">E-mail *<input name="email" type="email" required></label>
    <label class="f">Telefone / WhatsApp<input name="phone"></label><label class="f">Mensagem *<textarea name="message" rows="5" required></textarea></label><div><button class="btn green">Enviar</button></div></form></div></section>`);
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault(); const f = e.target.elements;
    await POST('/public/contact', { name: f.name.value, email: f.email.value, phone: f.phone.value || undefined, message: f.message.value });
    toast('Mensagem enviada. Retornaremos em breve.', 'ok'); e.target.reset();
  });
});
route('/privacidade', () => {
  mount($('#app'), html`${pubNav()}<section class="section" style="max-width:820px"><div class="card"><h1>Política de privacidade</h1>
  <p class="muted small">Modelo base – revise com sua assessoria jurídica antes da publicação.</p>
  <h3>Dados tratados</h3><p>Dados cadastrais da empresa e do responsável, dados de acesso dos usuários e os dados operacionais inseridos pela loja (produtos, vendas, clientes, financeiro).</p>
  <h3>Finalidade</h3><p>Prestação do serviço de gestão comercial, cobrança da assinatura, segurança da plataforma e cumprimento de obrigações legais.</p>
  <h3>Segurança</h3><p>Isolamento de dados por empresa, senhas armazenadas com hash, autenticação em dois fatores, trilha de auditoria e backups criptografados.</p>
  <h3>Retenção</h3><p>Dados não são apagados automaticamente por inadimplência ou cancelamento. Após o cancelamento, a exclusão segue o prazo de retenção informado em contrato, respeitadas as obrigações fiscais.</p>
  <h3>Direitos do titular</h3><p>Acesso, correção, portabilidade (exportação dos dados) e eliminação podem ser solicitados pelo canal de contato.</p></div></section>`);
});
