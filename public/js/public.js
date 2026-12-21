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

// ---------------- PAGINA INICIAL (landing) ----------------
const LP_FEATURES = [
  ['apps', 'Loja de aplicativos', 'Integre com lojas virtuais, marketplaces, CRM, crédito e assinatura eletrônica direto pelo painel.'],
  ['cart', 'PDV rápido', 'Leitor de código de barras, pagamento misto, troco automático e comprovante. Funciona mesmo quando a internet cai.'],
  ['boxes', 'Estoque inteligente', 'Entradas, inventário, lotes, validade, transferência entre lojas e alerta de estoque mínimo.'],
  ['money', 'Financeiro e relatórios', 'Contas a pagar e receber, fluxo de caixa, credário, DRE e relatórios em Excel prontos para o contador.'],
  ['users', 'Equipe sob controle', 'Cada funcionário vê só o que você liberar. Desconto e cancelamento com senha do gerente.'],
  ['shield', 'Seguro de verdade', 'Dados isolados por empresa, 2FA, auditoria de cada operação e backups criptografados.'],
];
const LP_SEGMENTS = ['Mercadinhos', 'Lojas de roupas', 'Farmácias', 'Padarias', 'Materiais de construção', 'Pet shops', 'Papelarias', 'Lojas de celular', 'Conveniências', 'Açougues'];
const LP_FAQ = [
  ['Preciso instalar alguma coisa?', 'Não. O sistema é 100% online: funciona no navegador do computador, tablet e celular. Se quiser, instale como aplicativo na tela inicial do celular, sem passar pela loja de apps.'],
  ['E se a internet cair no meio da venda?', 'O PDV guarda as vendas no próprio aparelho e envia tudo sozinho quando a conexão volta, sem duplicar nenhuma venda.'],
  ['Posso testar antes de pagar?', 'Sim. Todos os planos têm período de teste grátis. Você cria a conta em poucos minutos e já começa a vender.'],
  ['Como faço o pagamento da assinatura?', 'Pelo Mercado Pago, com Pix, boleto ou cartão. A confirmação é automática e o acesso é liberado na hora.'],
  ['Meus dados ficam seguros?', 'Sim. Cada empresa tem seus dados isolados, as senhas são criptografadas, há autenticação em dois fatores e backups diários verificados. Mesmo que a assinatura vença, nada é apagado.'],
  ['O sistema integra com outras plataformas?', 'Sim. No painel há uma loja de aplicativos com integrações para lojas virtuais e marketplaces (como Shopee, Mercado Livre, Nuvem Shop e WooCommerce), CRM, crédito, fidelidade e assinatura eletrônica. Você solicita pelo painel e nossa equipe acompanha a ativação.'],
  ['Tenho mais de uma loja. Funciona?', 'Sim. Os planos Profissional e Premium permitem várias lojas, com estoque por loja e transferência entre elas.'],
];
const LP_SEG_PAGES = [
  ['mercadinho', '🛒', 'Mercadinhos', 'Caixa rápido, fiado e validade'], ['loja-de-roupas', '👗', 'Lojas de roupas', 'Crediário, trocas e comissão'],
  ['farmacia', '💊', 'Farmácias', 'Lotes, validade e margem'], ['material-de-construcao', '🧱', 'Material de construção', 'Orçamentos que viram venda'],
  ['padaria', '🥖', 'Padarias', 'Venda por quilo e encomendas'], ['pet-shop', '🐾', 'Pet shops', 'Cashback e clientes fiéis'],
  ['loja-de-celulares', '📱', 'Lojas de celular', 'Serviços, peças e taxas'], ['conveniencia', '🥤', 'Conveniências', 'Caixa por turno sem diferença'],
  ['academia', '🏋️', 'Academias', 'Mensalidade no Pix e check-in'], ['oficina-mecanica', '🔧', 'Oficinas mecânicas', 'OS por placa e revisões'],
  ['assistencia-tecnica', '🛠️', 'Assistências técnicas', 'IMEI, checklist e garantia'], ['bar-e-restaurante', '🍽️', 'Bares e restaurantes', 'Comandas e tela da cozinha'],
  ['salao-e-barbearia', '💇', 'Salões e barbearias', 'Agendamento online e comissão'], ['prestacao-de-servicos', '🧰', 'Prestadores de serviço', 'Agenda, OS e contratos'],
];
const LP_DEMO = [['Café torrado 500g', 18.9], ['Arroz tipo 1 5kg', 27.5], ['Leite integral 1L', 5.29], ['Pão de forma', 8.49]];

route('/', async () => {
  const [plans, apps] = await Promise.all([GET('/public/plans'), GET('/public/apps').catch(() => [])]);
  const minPrice = plans.length ? Math.min(...plans.map((p) => Number(p.price_monthly))) : 0;
  mount($('#app'), html`<div class="lp">
  <nav class="lp-nav" id="lpnav"><a class="lp-logo" href="#/"><img src="${logo()}" alt="">${brandName()}</a>
    <div class="lp-links" id="lplinks"><a href="#" data-go="recursos">Recursos</a><a href="#" data-go="integracoes">Integrações</a><a href="#" data-go="como">Como funciona</a><a href="#" data-go="planos">Planos</a><a href="#" data-go="faq">Dúvidas</a><a href="/seja-revendedor">Seja revendedor</a><a href="#/login" class="lp-login">Entrar</a><button class="btn green" data-demo>Testar agora</button></div>
    <button class="iconbtn lp-burger" id="lpburger" aria-label="Menu">${icon('menu')}</button></nav>

  <header class="lp-hero"><div class="lp-blob b1"></div><div class="lp-blob b2"></div><div class="lp-blob b3"></div><div class="lp-grid"></div>
    <div class="lp-wrap lp-hero-in">
      <div class="lp-hero-text">
        <span class="lp-pill"><span class="dot"></span> Sistema online para lojas físicas</span>
        <h1>O sistema que faz <span class="lp-rot" id="rot">o seu mercadinho</span> vender mais.</h1>
        <p>PDV, estoque, financeiro, relatórios e equipe em um só lugar. No computador, no tablet e no celular, a partir de <b>${fmt.money(minPrice)}/mês</b>.</p>
        <div class="lp-cta"><button class="btn green lg lp-shine" data-demo>Testar agora, sem cadastro →</button><a class="btn lg lp-ghost" href="#/cadastro">Criar conta grátis</a></div>
        <p class="lp-demo-note">Abre uma loja de demonstração pronta, com produtos e vendas de exemplo. Sem cadastro e sem cartão.</p>
        <div class="lp-checks"><span>✓ Sem instalação</span><span>✓ Funciona offline no caixa</span><span>✓ Pix, boleto e cartão</span></div>
      </div>
      <div class="lp-mock" id="mock"><div class="lp-mock-top"><i></i><i></i><i></i><span>PDV · Caixa aberto</span><b class="lp-live">● ao vivo</b></div>
        <div class="lp-mock-body"><div class="lp-scan">▌ Leia o código de barras…</div><ul id="mockItems"></ul>
          <div class="lp-mock-total"><span>Total</span><b id="mockTotal">R$ 0,00</b></div>
          <div class="lp-mock-pay"><span class="pix">Pix</span><span>Dinheiro</span><span>Cartão</span></div>
          <div class="lp-mock-ok" id="mockOk">✓ Venda concluída</div></div>
        <div class="lp-float f1">📦 Estoque baixo: Óleo de soja</div><div class="lp-float f2">💰 Vendas hoje <b id="mockDay">R$ 0</b></div></div>
    </div></header>

  <section class="lp-marquee" aria-label="Segmentos atendidos"><div class="lp-track">${[...LP_SEGMENTS, ...LP_SEGMENTS].map((t) => html`<span>${t}</span>`)}</div></section>

  <section class="lp-wrap lp-stats reveal">
    ${[[3, '', 'painéis: dono, equipe e revendedor'], [8, '', 'formas de pagamento no PDV'], [9, '', 'permissões configuráveis por funcionário'], [100, '%', 'online, com backup diário']].map(([n, suf, t]) => html`<div><b class="lp-count" data-to="${n}" data-suf="${suf}">0</b><span>${t}</span></div>`)}
  </section>

  <section class="lp-wrap lp-sec" id="recursos"><div class="lp-head reveal"><span class="lp-kicker">Recursos</span><h2>Tudo o que a sua loja precisa, sem planilha e sem caderno.</h2></div>
    <div class="lp-feats">${LP_FEATURES.map(([ic, t, d], i) => html`<div class="lp-feat reveal" style="transition-delay:${i * 70}ms"><div class="lp-ico">${icon(ic)}</div><h3>${t}</h3><p>${d}</p></div>`)}</div></section>

  <section class="lp-wrap lp-sec" id="segmentos"><div class="lp-head reveal"><span class="lp-kicker">Para o seu tipo de loja</span><h2>Veja como o ARCA funciona no seu ramo</h2></div>
    <div class="lp-segs">${LP_SEG_PAGES.map(([slug, ic, name, txt], i) => html`<a class="lp-seg reveal" style="transition-delay:${i * 50}ms" href="/para/${slug}"><span class="ic">${ic}</span><b>${name}</b><span class="small muted">${txt}</span><span class="go">Ver recursos →</span></a>`)}</div></section>

  ${apps.length ? html`<section class="lp-wrap lp-sec" id="integracoes"><div class="lp-integ">
    <div class="reveal"><span class="lp-kicker">Loja de aplicativos</span><h2 style="font-size:clamp(1.6rem,3vw,2.3rem)">Integre o ARCA com as ferramentas que você já usa.</h2>
      <p class="muted" style="line-height:1.7">Venda também na internet e em marketplaces, ofereça crédito, fidelize clientes e assine contratos digitalmente, tudo conectado à sua loja física. São <b>${apps.length} aplicativos</b> parceiros na loja de aplicativos do painel.</p>
      <ul><li>Lojas virtuais e marketplaces: ${apps.filter((a) => a.tags.some((t) => /loja virtual|ecommerce|marketplace/i.test(t))).slice(0, 5).map((a) => a.name).join(', ')} e outros</li>
        <li>Financeiro: antecipação de recebíveis, crédito e soluções tributárias</li><li>Relacionamento: CRM, programas de fidelidade e assinatura eletrônica</li></ul>
      <p class="small muted">Escolha o aplicativo no painel e solicite a integração: nossa equipe acompanha a ativação com você.</p>
      <a class="btn green lg" href="#/cadastro">Quero integrar minha loja →</a></div>
    <div class="lp-integ-cloud reveal">${apps.map((a, i) => html`<span style="animation-delay:${-(i % 7) * 0.7}s"><i style="background:${appColor(a.name)}">${appInitials(a.name)}</i>${a.name}</span>`)}</div>
  </div></section>` : ''}

  <section class="lp-band" id="como"><div class="lp-wrap"><div class="lp-head reveal light"><span class="lp-kicker">Como funciona</span><h2>Do cadastro à primeira venda em minutos.</h2></div>
    <div class="lp-steps">${[['1', 'Crie sua conta', 'Escolha o plano e comece o teste grátis. Sem cartão, sem instalação.'], ['2', 'Cadastre seus produtos', 'Um a um ou importando sua planilha do Excel de uma vez.'], ['3', 'Abra o caixa e venda', 'Use o leitor de código de barras e acompanhe tudo no painel, em tempo real.']].map(([n, t, d], i) => html`<div class="lp-step reveal" style="transition-delay:${i * 120}ms"><span>${n}</span><h3>${t}</h3><p>${d}</p></div>`)}</div></div></section>

  <section class="lp-wrap lp-sec" id="planos"><div class="lp-head reveal"><span class="lp-kicker">Planos</span><h2>Encontre o plano certo para a sua loja.</h2></div>
    <div class="lp-calc reveal"><div><label>Quantas lojas? <b id="vLojas">1</b></label><input type="range" id="rLojas" min="1" max="10" value="1"></div>
      <div><label>Quantos usuários? <b id="vUsers">2</b></label><input type="range" id="rUsers" min="1" max="15" value="2"></div>
      <div class="lp-calc-res" id="calcRes"></div></div>
    <div class="lp-plans">${plans.map((p, i) => html`<div class="lp-plan reveal ${i === 1 ? 'hl' : ''}" data-plan="${p.id}" style="transition-delay:${i * 90}ms">${i === 1 ? html`<span class="lp-tag">Mais escolhido</span>` : ''}
      <h3>${p.name}</h3><p class="muted">${p.description || ''}</p><div class="lp-price"><small>R$</small>${Number(p.price_monthly).toFixed(2).replace('.', ',')}<small>/mês</small></div>
      <ul><li>${p.max_branches === 1 ? '1 loja' : `Até ${p.max_branches} lojas`}</li><li>${p.max_users} usuários</li>${(p.modules || []).slice(0, 8).map((m) => html`<li>${MODULE_NAMES[m] || m}</li>`)}</ul>
      ${p.trial_days ? html`<div class="small muted">${p.trial_days} dias grátis</div>` : ''}<a class="btn ${i === 1 ? 'green' : ''} lg" href="#/cadastro?plan=${p.id}">Começar agora</a></div>`)}</div></section>

  <section class="lp-wrap lp-sec" id="tour"><div class="lp-head reveal"><span class="lp-kicker">Tour</span><h2>Veja o sistema em 1 minuto</h2><p>Uma venda no PDV, o estoque, o financeiro e o catálogo online, gravados direto do sistema.</p></div>
    <div class="lp-video reveal"><video controls preload="none" playsinline data-poster="/video/tour-poster.webp"><source src="/video/tour.mp4" type="video/mp4"></video></div>
    <div class="lp-tools reveal"><a href="/calculadora">🧮 Quanto custa não controlar a loja?</a><a href="/comparar-planos">📊 Comparar planos e descobrir o ideal</a><a href="/ajuda">📚 Central de ajuda</a><a href="/blog">📝 Blog com dicas de gestão</a></div></section>
  <section class="lp-wrap lp-sec" id="depoimentos" hidden></section>

  <section class="lp-wrap lp-sec" id="faq"><div class="lp-head reveal"><span class="lp-kicker">Dúvidas</span><h2>Perguntas frequentes</h2></div>
    <div class="lp-faq">${LP_FAQ.map(([q, a]) => html`<details class="reveal"><summary>${q}<span>+</span></summary><p>${a}</p></details>`)}</div></section>

  <section class="lp-wrap"><div class="lp-final reveal"><div><h2>Pronto para organizar sua loja?</h2><p>Comece hoje o teste grátis. Se gostar, continua; se não, não paga nada.</p></div>
    <div class="row"><button class="btn lg lp-white" data-demo>Testar agora</button><a class="btn lg lp-ghost" href="#/cadastro">Criar minha conta grátis →</a></div></div></section>

  <footer class="lp-foot lp-wrap"><div class="lp-logo"><img src="${logo()}" alt="">${brandName()}</div>
    <div class="row">${LP_SEG_PAGES.map(([slug, , name]) => html`<a href="/para/${slug}">${name}</a>`)}</div>
    <div class="row"><a href="/comparar-planos">Planos</a><a href="/blog">Blog</a><a href="/ajuda">Ajuda</a><a href="/status">Status</a><a href="/seja-revendedor">Seja revendedor</a><a href="/seja-contador">Sou contador</a><a href="#/contato">Contato e suporte</a><a href="#/privacidade">Privacidade</a><a href="#/login">Entrar</a></div>
    <span class="muted small">© ${new Date().getFullYear()} ${brandName()}</span></footer></div>`);
  landingFx(plans);
  fetch('/api/public/testimonials').then((r) => r.json()).then((list) => {
    const el = $('#depoimentos'); if (!el || !Array.isArray(list) || !list.length) return;
    el.hidden = false;
    mount(el, html`<div class="lp-head"><span class="lp-kicker">Depoimentos</span><h2>Quem usa, recomenda</h2></div><div class="lp-tst">${list.map((t) => html`<figure><div class="st">${'★'.repeat(t.rating)}</div><blockquote>"${t.body}"</blockquote><figcaption><b>${t.author}</b>${t.role ? ` · ${t.role}` : ''}<span>${t.store}${t.city ? ` · ${t.city}` : ''}</span></figcaption></figure>`)}</div>`);
  }).catch(() => {});
});

function landingFx(plans) {
  // Navegacao suave e menu do celular
  $$('[data-go]').forEach((a) => a.onclick = (e) => { e.preventDefault(); $('#lplinks').classList.remove('open'); document.getElementById(a.dataset.go)?.scrollIntoView({ behavior: 'smooth' }); });
  $('#lpburger').onclick = () => $('#lplinks').classList.toggle('open');
  const nav = $('#lpnav');
  const onScroll = () => nav && nav.classList.toggle('solid', window.scrollY > 30);
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

  // Palavra que gira no titulo
  const words = ['o seu mercadinho', 'a sua loja de roupas', 'a sua farmácia', 'a sua padaria', 'o seu pet shop', 'o seu negócio'];
  let wi = 0; const rot = $('#rot');
  const tRot = setInterval(() => { if (!document.body.contains(rot)) return clearInterval(tRot); rot.classList.add('out'); setTimeout(() => { wi = (wi + 1) % words.length; rot.textContent = words[wi]; rot.classList.remove('out'); }, 350); }, 2200);

  // PDV de demonstracao animado
  const ul = $('#mockItems'), tot = $('#mockTotal'), ok = $('#mockOk'), day = $('#mockDay');
  let step = 0, sum = 0, dayTotal = 1847.3;
  const tick = () => {
    if (!document.body.contains(ul)) return clearInterval(tMock);
    if (step < LP_DEMO.length) {
      const [n, v] = LP_DEMO[step]; sum += v;
      const li = document.createElement('li'); li.innerHTML = toHtml(html`<span>${n}</span><b>${fmt.money(v)}</b>`); ul.appendChild(li);
      tot.textContent = fmt.money(sum); step++;
    } else if (step === LP_DEMO.length) { ok.classList.add('show'); dayTotal += sum; day.textContent = fmt.money(dayTotal); step++; }
    else { ul.innerHTML = ''; ok.classList.remove('show'); sum = 0; step = 0; tot.textContent = fmt.money(0); }
  };
  day.textContent = fmt.money(dayTotal);
  const tMock = setInterval(tick, 1100);

  // Revelar ao rolar + contadores
  const count = (el) => { const to = Number(el.dataset.to), suf = el.dataset.suf || ''; const t0 = performance.now(); const run = (t) => { const k = Math.min(1, (t - t0) / 1200); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))) + suf; if (k < 1) requestAnimationFrame(run); }; requestAnimationFrame(run); };
  // capa do video so carrega quando a pessoa chega perto dele
  const vid = $('video[data-poster]');
  if (vid) new IntersectionObserver((ents, ob) => { if (ents[0].isIntersecting) { vid.poster = vid.dataset.poster; ob.disconnect(); } }, { rootMargin: '400px' }).observe(vid);
  const io = new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('in'); $$('.lp-count', en.target).forEach(count); io.unobserve(en.target); } }), { threshold: 0.15 });
  $$('.reveal').forEach((el) => io.observe(el));

  // Efeito 3D no PDV ao mover o mouse
  const mock = $('#mock');
  if (mock && window.matchMedia('(pointer:fine)').matches) {
    $('.lp-hero').addEventListener('mousemove', (e) => { const r = mock.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5; mock.style.transform = `perspective(900px) rotateY(${x * 8}deg) rotateX(${-y * 8}deg)`; });
    $('.lp-hero').addEventListener('mouseleave', () => { mock.style.transform = ''; });
  }

  // Simulador de plano
  const rL = $('#rLojas'), rU = $('#rUsers');
  const calc = () => {
    const l = Number(rL.value), u = Number(rU.value);
    $('#vLojas').textContent = l; $('#vUsers').textContent = u;
    const fit = [...plans].sort((a, b) => a.price_monthly - b.price_monthly).find((p) => p.max_branches >= l && p.max_users >= u);
    $$('.lp-plan').forEach((c) => c.classList.toggle('pick', fit && c.dataset.plan === String(fit.id)));
    mount($('#calcRes'), fit ? html`Recomendado: <b>${fit.name}</b> por <b>${fmt.money(fit.price_monthly)}</b>/mês <a class="btn green sm" href="#/cadastro?plan=${fit.id}">Escolher</a>` : html`Para essa estrutura, <a href="#/contato">fale com a gente</a> sobre um plano personalizado.`);
  };
  rL.oninput = calc; rU.oninput = calc; calc();
}

route('/planos', async (q) => {
  const plans = await GET('/public/plans');
  mount($('#app'), html`${pubNav()}<section class="section"><h1>Planos e preços</h1><p class="muted">Sem fidelidade. Teste grátis antes de pagar.</p>${planCards(plans, q.ref)}</section>`);
});

route('/cadastro', async (q) => {
  const plans = await GET('/public/plans');
  if (q.ref) App.state.brand = await GET('/public/brand' + qs({ ref: q.ref }));
  mount($('#app'), html`${pubNav()}<section class="section" style="max-width:760px"><div class="card"><h1>Contratar ${brandName()}</h1>
    <p class="muted">Crie sua conta e comece o teste grátis, ou assine agora e pague por Pix ou cartão.</p>
    <form class="form" id="f">
      <div class="sec">Empresa</div>
      <label class="f c6">Razão social *<input name="legal_name" required></label><label class="f c6">Nome fantasia *<input name="trade_name" required></label>
      <label class="f c6">CNPJ<input name="cnpj"></label><label class="f c3">Telefone<input name="phone"></label><label class="f c3">UF<input name="state" maxlength="2"></label>
      <label class="f c6">Cidade<input name="city"></label>
      <label class="f c6">Tipo de comércio<select name="business_type"><option value="">Escolher depois</option>${typeof BIZ !== 'undefined' ? Object.entries(BIZ).map(([k, b]) => html`<option value="${k}" ${q.ramo === k ? raw('selected') : ''}>${b.icon} ${b.label}</option>`) : ''}</select></label>
      <div class="sec">Responsável e acesso</div>
      <label class="f c6">Nome completo *<input name="name" required></label><label class="f c6">E-mail *<input name="email" type="email" required autocomplete="email"></label>
      <label class="f c6">Senha *<input name="password" type="password" required autocomplete="new-password"><span class="muted small" style="font-weight:400">Mínimo 10 caracteres, com maiúscula, minúscula e número.</span></label>
      <label class="f c6">Confirmar senha *<input name="password2" type="password" required autocomplete="new-password"></label>
      <div class="sec">Plano</div>
      <label class="f c6">Plano *<select name="plan_id">${plans.map((p) => html`<option value="${p.id}" ${String(p.id) === q.plan ? raw('selected') : ''}>${p.name} – ${fmt.money(p.price_monthly)}/mês</option>`)}</select></label>
      <label class="f c3">Cupom<input name="coupon"></label><label class="f c3">Código do revendedor<input name="ref" value="${q.ref || ''}"></label>
      <label class="c12" style="display:flex;gap:8px;align-items:flex-start;font-size:.9rem"><input type="checkbox" name="accept"> Li e aceito os termos de uso e a <a href="#/privacidade" target="_blank">política de privacidade</a> (LGPD).</label>
      <div class="c12 su-pay"><label><input type="radio" name="mode" value="trial" ${q.pagar === '1' ? '' : raw('checked')}> <b>Começar o teste grátis</b><br><span class="small muted">Use tudo agora e pague só depois do teste.</span></label>
        <label><input type="radio" name="mode" value="pay" ${q.pagar === '1' ? raw('checked') : ''}> <b>Assinar agora</b> (Pix ou cartão)<br><span class="small muted">Os dias de teste entram de bônus no seu primeiro período.</span></label></div>
      <div><button class="btn green lg" id="sub">Criar conta e iniciar teste</button></div>
    </form></div></section>`);
  const syncBtn = () => { $('#sub').textContent = $('#f').elements.mode.value === 'pay' ? 'Criar conta e ir para o pagamento' : 'Criar conta e iniciar teste'; };
  $$('#f input[name=mode]').forEach((r) => r.onchange = syncBtn); syncBtn();
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault(); const f = e.target.elements;
    if (f.password.value !== f.password2.value) return toast('As senhas não conferem', 'err');
    if (!f.accept.checked) return toast('Aceite os termos para continuar', 'err');
    const out = await POST('/public/signup', {
      company: { legal_name: f.legal_name.value, trade_name: f.trade_name.value, cnpj: f.cnpj.value || null, phone: f.phone.value || null, city: f.city.value || null, state: f.state.value.toUpperCase() || null },
      owner: { name: f.name.value, email: f.email.value, password: f.password.value }, plan_id: Number(f.plan_id.value), coupon: f.coupon.value || null, ref: f.ref.value || null, accept_terms: true, pay_now: f.mode.value === 'pay',
      business_type: f.business_type.value || null,
    });
    const r = await POST('/auth/login', { email: f.email.value, password: f.password.value });
    App.state.me = null; toast('Conta criada! Bem-vindo.', 'ok'); void r;
    if (out.pay_now) return go('/loja/assinatura?pagar=1');
    go('/app');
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
    ${window.PublicKeyCredential ? html`<button type="button" class="btn ghost lg" id="pkl" style="justify-content:center">👆 Entrar com digital ou rosto</button>` : ''}
    <div class="row space small"><a href="#/esqueci-senha">Esqueci minha senha</a><a href="#/cadastro">Criar conta</a></div></form>
    <form id="mfa" class="form hidden"><p class="muted">Digite o código de 6 dígitos do seu aplicativo autenticador.</p>
    <label class="f">Código<input name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label><button class="btn green lg">Verificar</button></form>`);
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault();
    const r = await POST('/auth/login', { email: e.target.email.value, password: e.target.password.value });
    swClearApi();
    if (r.mfa_required) { $('#f').classList.add('hidden'); $('#mfa').classList.remove('hidden'); $('#mfa input').focus(); return; }
    App.state.me = null; go('/app');
  });
  const pk = $('#pkl'); if (pk) pk.onclick = () => guard(async () => { await apPasskeyLogin(); swClearApi(); App.state.me = null; go('/app'); });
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
  const me = App.state.me;
  authPage('Ative a verificação em duas etapas', html`<p class="muted">${me?.user.role === 'admin' ? 'Obrigatório para administradores.' : 'A administração do sistema tornou a verificação em duas etapas obrigatória para proteger os dados da sua empresa.'}</p><div id="tf"></div>
    ${me?.user.role !== 'admin' && window.PublicKeyCredential ? html`<p class="small" style="margin-top:14px">Prefere não usar aplicativo de código? <button class="linkbtn" id="tfpk">👆 Cadastrar a digital ou o rosto deste aparelho</button></p>` : ''}`);
  const pk = $('#tfpk'); if (pk) pk.onclick = () => guard(async () => { await apPasskeyRegister(); toast('Aparelho cadastrado', 'ok'); App.state.me = null; go('/app'); });
  await twoFactorSetup($('#tf'), () => { App.state.me = null; go('/app'); });
}, { auth: true });

route('/contato', () => {
  mount($('#app'), html`${pubNav()}<section class="section" style="max-width:640px"><div class="card"><h1>Contato e suporte</h1>
    <form class="form" id="f"><label class="f c6">Nome *<input name="name" required></label><label class="f c6">E-mail *<input name="email" type="email" required></label>
    <label class="f c6">Telefone / WhatsApp<input name="phone"></label><label class="f c6">Nome da loja<input name="company"></label><label class="f">Mensagem *<textarea name="message" rows="5" required></textarea></label><div><button class="btn green">Enviar</button></div></form></div></section>`);
  $('#f').onsubmit = (e) => guard(async () => {
    e.preventDefault(); const f = e.target.elements;
    await POST('/public/contact', { name: f.name.value, email: f.email.value, phone: f.phone.value || undefined, company: f.company.value || undefined, message: f.message.value, page: '/#/contato' });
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
