// Paginas do site geradas no servidor (indexaveis pelo Google): segmentos, revendedor, sitemap, robots
// e as metatags da pagina inicial (titulo, descricao, Open Graph e dados estruturados).
const fs = require('fs');
const path = require('path');
const db = require('../db');

const appUrl = () => (process.env.APP_URL || 'https://arcasistemas.online').replace(/\/$/, '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const BRAND = 'ARCA TROPICAL SISTEMAS PRO';
const BUILD = Date.now().toString(36);

const SEGMENTS = {
  mercadinho: {
    name: 'Mercadinhos e mercearias', short: 'mercadinho', icon: '🛒',
    title: 'Sistema para mercadinho com PDV, estoque e fiado',
    desc: 'Sistema online para mercadinho e mercearia: PDV com leitor de código de barras, controle de estoque e validade, fiado no credário, Pix e relatórios. Teste grátis.',
    h1: 'O sistema para mercadinho que agiliza o caixa e controla o fiado.',
    intro: 'Fila no caixa, produto vencendo na prateleira e caderno de fiado são os maiores ladrões de lucro de um mercadinho. O ARCA resolve os três em um só lugar, no computador ou no celular.',
    pains: [['Caixa lento', 'Leitor de código de barras, busca por nome, pagamento misto e troco automático. Funciona mesmo quando a internet cai.'],
      ['Fiado sem controle', 'Credário com limite por cliente, parcelas e cobrança pelo WhatsApp com a mensagem pronta.'],
      ['Produto vencendo', 'Lotes com validade, alerta dos próximos 30 dias e lista de produtos parados.']],
    features: ['PDV com atalhos de teclado e venda de item avulso', 'Estoque mínimo com alerta e inventário', 'Etiquetas de gôndola com código de barras', 'Cashback para o cliente voltar', 'Pix com QR Code que confirma a venda sozinho', 'Contas a pagar e DRE simples'],
    faq: [['Funciona com leitor de código de barras?', 'Sim. Qualquer leitor USB que funcione como teclado já serve; basta ler o código no campo de busca do PDV.'],
      ['Consigo vender a granel?', 'Sim. O produto pode ser vendido em KG, G, L ou UN, com quantidade fracionada.'],
      ['Emite nota fiscal?', 'A emissão de NFC-e depende de um emissor homologado e do certificado digital da loja. O cadastro fiscal já está no sistema e a ativação é feita sob solicitação; até lá, o cupom sai como comprovante sem valor fiscal.']],
  },
  'loja-de-roupas': {
    name: 'Lojas de roupas e calçados', short: 'loja de roupas', icon: '👗',
    title: 'Sistema para loja de roupas com crediário e trocas',
    desc: 'Sistema online para loja de roupas e calçados: crediário, vale-troca, cashback, metas e comissão de vendedoras, etiquetas e WhatsApp. Teste grátis.',
    h1: 'O sistema para loja de roupas que fideliza clientes e motiva a equipe.',
    intro: 'Em moda, a venda acontece no relacionamento: lembrar do aniversário, chamar quem sumiu, facilitar a troca. O ARCA cuida disso enquanto você cuida da loja.',
    pains: [['Trocas que viram prejuízo', 'Devolução com vale-troca: o valor vira saldo do cliente em vez de sair do caixa.'],
      ['Cliente que não volta', 'Cashback automático, aniversariantes do mês e lista de clientes sumidos com mensagem pronta no WhatsApp.'],
      ['Equipe sem meta', 'Meta da loja e por vendedora, ranking e comissão calculada sozinha.']],
    features: ['Crediário com parcelas e limite por cliente', 'Orçamento e pré-venda enviados pelo WhatsApp', 'Etiquetas com código de barras', 'Ficha do cliente com histórico e ticket médio', 'Taxas das maquininhas no cálculo do lucro', 'Vendas em várias lojas com estoque separado'],
    faq: [['Dá para controlar tamanho e cor?', 'Cada variação pode ser cadastrada como um produto próprio, com código de barras e estoque separados.'],
      ['Como funciona o vale-troca?', 'Na devolução, você escolhe estornar o dinheiro ou gerar crédito no saldo do cliente, que ele usa na próxima compra.'],
      ['As vendedoras veem o faturamento da loja?', 'Não, a menos que você libere. Cada funcionário tem permissões próprias.']],
  },
  farmacia: {
    name: 'Farmácias e drogarias', short: 'farmácia', icon: '💊',
    title: 'Sistema para farmácia com controle de lote e validade',
    desc: 'Sistema online para farmácia e drogaria: PDV rápido, controle de lotes e validade, estoque mínimo, crediário de convênio e relatórios. Teste grátis.',
    h1: 'O sistema para farmácia que controla lote, validade e caixa.',
    intro: 'Na farmácia, perder um produto por validade ou deixar faltar um item de giro custa caro. O ARCA mostra o que vence, o que está acabando e quanto cada venda realmente deixou de lucro.',
    pains: [['Validade vencendo', 'Entrada de mercadorias com lote e validade e lista do que vence nos próximos 30 dias.'],
      ['Ruptura de estoque', 'Estoque mínimo por produto, alerta diário e relatório de produtos parados.'],
      ['Margem apertada', 'Custo, margem por produto e taxas de cartão descontadas no lucro.']],
    features: ['PDV com leitor de código de barras e pagamento misto', 'Crediário para clientes de convênio', 'Avisos diários por e-mail do que vence e do que acabou', 'Relatórios em Excel para o contador', 'Permissões por funcionário e senha do gerente para desconto', 'Backups diários criptografados'],
    faq: [['Atende a escrituração de controlados (SNGPC)?', 'Não. A escrituração de medicamentos controlados no SNGPC da Anvisa continua sendo feita no sistema próprio para isso. O ARCA cuida da gestão comercial da farmácia.'],
      ['Consigo ver o que vence este mês?', 'Sim. No Estoque há a aba Validade com os lotes dos próximos 30 dias, e você pode receber esse resumo por e-mail.'],
      ['Funciona em mais de um caixa?', 'Sim. Vários usuários podem vender ao mesmo tempo, cada um com o seu acesso.']],
  },
  'material-de-construcao': {
    name: 'Materiais de construção', short: 'loja de material de construção', icon: '🧱',
    title: 'Sistema para material de construção com orçamento',
    desc: 'Sistema online para loja de material de construção: orçamentos pelo WhatsApp, crediário, estoque por unidade, metro e quilo, compras e contas a pagar. Teste grátis.',
    h1: 'O sistema para material de construção que transforma orçamento em venda.',
    intro: 'Quem compra para obra pede orçamento, compara e volta dias depois. Com o ARCA, o orçamento sai em segundos, vai pelo WhatsApp e vira venda com um clique quando o cliente confirma.',
    pains: [['Orçamento que se perde', 'Orçamentos numerados, com validade, enviados pelo WhatsApp e convertidos em venda com os preços atualizados.'],
      ['Venda fracionada', 'Produtos em UN, M, KG, CX e L, com quantidade decimal.'],
      ['Contas da obra a prazo', 'Crediário com parcelas, limite por cliente e cobrança pronta no WhatsApp.']],
    features: ['Orçamento / pré-venda com taxa de conversão', 'Compras de fornecedores com entrada no estoque', 'Contas a pagar e a receber, fluxo de caixa e DRE', 'Item avulso para frete e serviços', 'Metas e comissão dos vendedores', 'Várias lojas e transferência de estoque'],
    faq: [['O orçamento baixa o estoque?', 'Não. O estoque só é baixado quando o orçamento vira venda.'],
      ['Posso cobrar frete?', 'Sim. Use o item avulso para lançar frete, corte ou serviço com valor livre.'],
      ['Tem controle de compras?', 'Sim, no plano Profissional ou superior: pedido ao fornecedor, recebimento e atualização do custo.']],
  },
  padaria: {
    name: 'Padarias e confeitarias', short: 'padaria', icon: '🥖',
    title: 'Sistema para padaria com PDV rápido e venda por peso',
    desc: 'Sistema online para padaria e confeitaria: PDV rápido com venda por quilo, encomendas por orçamento, controle de caixa, fiado e relatórios. Teste grátis.',
    h1: 'O sistema para padaria que acompanha o ritmo do balcão.',
    intro: 'Pão quente às 7h, fila no caixa e encomenda de bolo para sábado. O ARCA foi feito para vender rápido e não perder nenhum pedido.',
    pains: [['Pico de movimento', 'PDV com atalhos, botões por categoria e venda por peso em KG.'],
      ['Encomendas no caderno', 'Orçamento com observações (sabor, data, retirada) enviado pelo WhatsApp e convertido em venda.'],
      ['Caixa que não fecha', 'Abertura, sangria, suprimento e fechamento com diferença calculada.']],
    features: ['Venda por quilo e unidade', 'Item avulso para produtos do dia', 'Fiado com limite por cliente', 'Relatório de produtos mais vendidos por período', 'Cashback para clientes frequentes', 'Funciona no tablet do balcão'],
    faq: [['Integra com balança?', 'A quantidade em quilos é digitada no PDV. Integração direta com balança não está disponível no momento.'],
      ['Dá para registrar encomenda?', 'Sim, como orçamento com observações e validade; no dia, ele é convertido em venda.'],
      ['E se a internet cair às 7h da manhã?', 'O PDV continua vendendo e envia as vendas quando a conexão volta, sem duplicar nada.']],
  },
  'pet-shop': {
    name: 'Pet shops', short: 'pet shop', icon: '🐾',
    title: 'Sistema para pet shop com cashback e clientes',
    desc: 'Sistema online para pet shop: PDV, estoque de rações e acessórios, serviços como item avulso, cashback, aniversário e lembretes no WhatsApp. Teste grátis.',
    h1: 'O sistema para pet shop que faz o cliente voltar.',
    intro: 'O tutor compra ração todo mês. Com cashback, mensagem de "sentimos sua falta" e histórico de compras, o ARCA ajuda a garantir que ele volte para a sua loja.',
    pains: [['Cliente comprando no concorrente', 'Cashback automático e lista de clientes sumidos com mensagem pronta no WhatsApp.'],
      ['Ração vencendo', 'Lote e validade na entrada e avisos do que vence.'],
      ['Serviços misturados com produtos', 'Banho, tosa e consultas como item avulso, sem mexer no estoque.']],
    features: ['Ficha do cliente com total gasto e última compra', 'Venda em KG para ração a granel', 'Etiquetas com código de barras', 'Metas e comissão da equipe', 'Pix com QR Code no caixa', 'Relatórios de vendas e lucro'],
    faq: [['Tem agenda de banho e tosa?', 'Agenda de serviços não faz parte do sistema hoje. Os serviços são vendidos no PDV como item avulso.'],
      ['Posso vender ração a granel?', 'Sim, cadastrando o produto em KG e informando o peso na venda.'],
      ['Como funciona o cashback?', 'Você define a porcentagem; o cliente acumula saldo a cada compra e usa como pagamento no PDV.']],
  },
  'loja-de-celulares': {
    name: 'Lojas de celulares e acessórios', short: 'loja de celulares', icon: '📱',
    title: 'Sistema para loja de celular e assistência',
    desc: 'Sistema online para loja de celulares e acessórios: PDV, estoque, orçamento de serviços pelo WhatsApp, crediário, taxas de cartão e relatórios. Teste grátis.',
    h1: 'O sistema para loja de celular que separa produto, serviço e lucro.',
    intro: 'Capinha, película, carregador e conserto na mesma loja. O ARCA organiza tudo e mostra o lucro real depois das taxas da maquininha.',
    pains: [['Parcelamento que corrói a margem', 'Taxas de débito, crédito e parcelado cadastradas e descontadas do lucro.'],
      ['Orçamento de conserto', 'Orçamento enviado pelo WhatsApp e convertido em venda quando o cliente aprova.'],
      ['Acessórios sem controle', 'Estoque com código de barras, etiquetas e estoque mínimo.']],
    features: ['Crédito parcelado até 12x no PDV', 'Item avulso para serviços e peças', 'Comprovante pelo WhatsApp', 'Metas e comissão dos vendedores', 'Relatórios em Excel', 'Várias lojas com transferência de estoque'],
    faq: [['Controla número de série / IMEI?', 'Não há campo específico de IMEI. Você pode registrar o número na descrição do item avulso ou nas observações do orçamento.'],
      ['O lucro considera a taxa do cartão?', 'Sim. As taxas cadastradas são descontadas no dashboard, no relatório de vendas e na DRE.'],
      ['Tem ordem de serviço?', 'O fluxo de serviço é feito por orçamento e venda. Uma ordem de serviço dedicada não faz parte do sistema hoje.']],
  },
  conveniencia: {
    name: 'Conveniências e adegas', short: 'conveniência', icon: '🥤',
    title: 'Sistema para conveniência e adega com caixa rápido',
    desc: 'Sistema online para loja de conveniência e adega: caixa rápido, Pix com QR Code, controle de estoque, sangria, fechamento de caixa e relatórios. Teste grátis.',
    h1: 'O sistema para conveniência que fecha o caixa sem diferença.',
    intro: 'Muito movimento, ticket baixo e vários turnos. O ARCA deixa o caixa rápido e mostra exatamente quanto dinheiro deveria estar na gaveta em cada fechamento.',
    pains: [['Diferença no caixa', 'Abertura, sangria, suprimento e fechamento com valor esperado e diferença por operador.'],
      ['Fila no horário de pico', 'Leitor de código de barras, Pix com QR Code e atalhos de teclado.'],
      ['Estoque de bebidas', 'Estoque mínimo, inventário e alerta diário do que está acabando.']],
    features: ['Pix com QR Code que confirma a venda sozinho', 'Operadores com permissões e senha do gerente para desconto', 'Histórico de caixas por turno', 'Produtos mais vendidos por período', 'Funciona offline', 'Etiquetas de preço'],
    faq: [['Cada operador tem seu login?', 'Sim. Cada funcionário entra com o próprio acesso e as vendas ficam registradas no nome dele.'],
      ['Posso ver as vendas de casa?', 'Sim. O painel é online: acompanhe vendas e caixa pelo celular.'],
      ['O Pix cai na minha conta?', 'Sim. O Pix com QR Code usa a conta Mercado Pago da sua própria loja.']],
  },
};

let indexTpl = null;
const readIndex = () => { if (!indexTpl || process.env.NODE_ENV !== 'production') indexTpl = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8'); return indexTpl; };
let plansCache = { at: 0, rows: [] };
async function plans() {
  if (Date.now() - plansCache.at > 300000) plansCache = { at: Date.now(), rows: (await db.query('SELECT name, price_monthly, trial_days FROM plans WHERE active AND NOT is_custom ORDER BY price_monthly')).rows };
  return plansCache.rows;
}
function softwareLd(ps) {
  return {
    '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: BRAND, applicationCategory: 'BusinessApplication', operatingSystem: 'Web, Android, iOS, Windows',
    url: appUrl() + '/', description: 'Sistema online de gestão para lojas físicas: PDV, estoque, financeiro, clientes e relatórios.',
    offers: ps.length ? { '@type': 'AggregateOffer', priceCurrency: 'BRL', lowPrice: Math.min(...ps.map((p) => Number(p.price_monthly))).toFixed(2), highPrice: Math.max(...ps.map((p) => Number(p.price_monthly))).toFixed(2), offerCount: ps.length } : undefined,
  };
}
function headTags({ title, desc, url, ld = [] }) {
  return [
    `<title>${esc(title)}</title>`, `<meta name="description" content="${esc(desc)}">`, `<link rel="canonical" href="${esc(url)}">`,
    '<meta property="og:type" content="website">', `<meta property="og:site_name" content="${BRAND}">`, `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`, `<meta property="og:url" content="${esc(url)}">`, `<meta property="og:image" content="${appUrl()}/img/og.png">`,
    '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:locale" content="pt_BR">',
    '<meta name="twitter:card" content="summary_large_image">', `<meta name="twitter:title" content="${esc(title)}">`, `<meta name="twitter:description" content="${esc(desc)}">`, `<meta name="twitter:image" content="${appUrl()}/img/og.png">`,
    ...ld.map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`),
  ].join('\n  ');
}
async function renderIndex() {
  const ps = await plans().catch(() => []);
  const min = ps.length ? brl(Math.min(...ps.map((p) => Number(p.price_monthly)))) : '';
  const title = `${BRAND} – Sistema online para lojas: PDV, estoque e financeiro`;
  const desc = `Sistema de gestão para lojas físicas: PDV que funciona offline, estoque, financeiro, clientes, orçamentos e Pix com QR Code. Teste grátis${min ? `, planos a partir de ${min}/mês` : ''}.`;
  const tags = headTags({ title, desc, url: appUrl() + '/', ld: [softwareLd(ps), { '@context': 'https://schema.org', '@type': 'Organization', name: BRAND, url: appUrl() + '/', logo: appUrl() + '/img/icon-512.png' }] });
  // cada inicializacao do servidor (= cada publicacao) gera novos enderecos para JS/CSS: o navegador nunca usa versao antiga
  return readIndex().replace(/<title>[^<]*<\/title>\s*<meta name="description"[^>]*>/, tags).replace(/(src|href)="(\/(?:js|css|vendor)\/[^"?]+)"/g, `$1="$2?v=${BUILD}"`);
}

function page({ title, desc, url, ld, body }) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${headTags({ title, desc, url, ld })}
  <meta name="theme-color" content="#0b2545">
  <link rel="icon" href="/img/logo.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/css/app.css?v=${BUILD}">
</head>
<body class="site">
  <nav class="lp-nav site-nav"><a class="lp-logo" href="/"><img src="/img/logo.svg" alt="">${BRAND}</a>
    <div class="lp-links"><a href="/#/">Início</a><a href="/#/planos">Planos</a><a href="/seja-revendedor">Seja revendedor</a><a class="btn ghost sm" href="/#/login">Entrar</a><button class="btn green sm" data-demo>Testar agora</button></div></nav>
  ${body}
  <footer class="lp-foot lp-wrap"><div class="lp-logo"><img src="/img/logo.svg" alt="">${BRAND}</div>
    <div class="row">${Object.entries(SEGMENTS).map(([k, s]) => `<a href="/para/${k}">${esc(s.short[0].toUpperCase() + s.short.slice(1))}</a>`).join('')}</div>
    <div class="row"><a href="/#/planos">Planos</a><a href="/seja-revendedor">Seja revendedor</a><a href="/seja-contador">Sou contador</a><a href="/#/contato">Contato</a><a href="/#/privacidade">Privacidade</a></div>
    <span class="muted small">© ${new Date().getFullYear()} ${BRAND}</span></footer>
  <div id="toasts"></div>
  <script src="/js/site.js?v=${BUILD}" defer></script>
</body>
</html>`;
}

const leadForm = (segment, source = 'segment') => `<form class="site-form" data-lead data-source="${source}" data-segment="${esc(segment)}">
  <h3>Quer ajuda para começar?</h3><p class="muted small">Deixe seu WhatsApp e um especialista fala com você.</p>
  <input name="name" placeholder="Seu nome" required maxlength="120"><input name="company" placeholder="Nome da loja" maxlength="120"><input name="phone" placeholder="WhatsApp com DDD" required maxlength="40" inputmode="tel">
  <label class="small"><input type="checkbox" name="accept" required> Autorizo o contato e li a <a href="/#/privacidade">política de privacidade</a>.</label>
  <button class="btn green">Quero falar com um especialista</button></form>`;

async function segmentPage(slug) {
  const s = SEGMENTS[slug];
  const ps = await plans().catch(() => []);
  const url = `${appUrl()}/para/${slug}`;
  const min = ps.length ? brl(Math.min(...ps.map((p) => Number(p.price_monthly)))) : null;
  const body = `<header class="site-hero"><div class="lp-wrap site-hero-in"><div>
      <span class="lp-pill"><span class="dot"></span> ${s.icon} Para ${esc(s.name.toLowerCase())}</span><h1>${esc(s.h1)}</h1><p>${esc(s.intro)}</p>
      <div class="lp-cta"><button class="btn green lg lp-shine" data-demo>Testar agora, sem cadastro →</button><a class="btn lg lp-ghost" href="/#/cadastro">Criar conta grátis</a></div>
      <div class="lp-checks"><span>✓ Sem instalação</span><span>✓ Funciona no celular</span>${min ? `<span>✓ A partir de ${min}/mês</span>` : ''}</div></div>
      ${leadForm(s.name)}</div></header>
    <section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">Os problemas que o ARCA resolve</span><h2>Feito para a rotina de ${esc(s.short === 'conveniência' ? 'uma conveniência' : 'quem tem ' + s.short)}</h2></div>
      <div class="lp-feats">${s.pains.map(([t, d]) => `<div class="lp-feat"><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div></section>
    <section class="lp-band"><div class="lp-wrap"><div class="lp-head light"><span class="lp-kicker">Recursos mais usados</span><h2>O que ${esc(s.name.toLowerCase())} mais usam no ARCA</h2></div>
      <ul class="site-list">${s.features.map((f) => `<li>✓ ${esc(f)}</li>`).join('')}</ul></div></section>
    <section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">Dúvidas</span><h2>Perguntas frequentes</h2></div>
      <div class="lp-faq">${s.faq.map(([q, a]) => `<details><summary>${esc(q)}<span>+</span></summary><p>${esc(a)}</p></details>`).join('')}</div></section>
    <section class="lp-wrap"><div class="lp-final"><div><h2>Veja funcionando agora</h2><p>Abra uma loja de demonstração com produtos e vendas de exemplo. Sem cadastro e sem cartão.</p></div>
      <button class="btn lg lp-white" data-demo>Testar agora →</button></div></section>
    <section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">Outros segmentos</span></div><div class="site-segs">${Object.entries(SEGMENTS).filter(([k]) => k !== slug).map(([k, o]) => `<a href="/para/${k}">${o.icon} ${esc(o.name)}</a>`).join('')}</div></section>`;
  return page({ title: `${s.title} | ${BRAND}`, desc: s.desc, url, body, ld: [softwareLd(ps),
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: s.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Início', item: appUrl() + '/' }, { '@type': 'ListItem', position: 2, name: s.name, item: url }] }] });
}

async function resellerPage() {
  const rules = (await db.query('SELECT * FROM commission_rules WHERE active ORDER BY id DESC LIMIT 1').catch(() => ({ rows: [] }))).rows[0] || {};
  const plans = (await db.query('SELECT name, price_monthly FROM plans WHERE active AND NOT is_custom AND price_monthly > 0 ORDER BY price_monthly').catch(() => ({ rows: [] }))).rows;
  const pct = (v) => (v != null && Number(v) > 0 ? `${Number(v).toLocaleString('pt-BR')}%` : null);
  const items = [
    pct(rules.first_sale_pct) && ['💰', 'Primeira fatura', `${pct(rules.first_sale_pct)} da primeira fatura de cada cliente que você trouxer.`],
    pct(rules.recurring_pct) && ['🔁', 'Comissão recorrente', `${pct(rules.recurring_pct)} de cada fatura paga do plano, todo mês, enquanto o cliente continuar ativo.`],
    pct(rules.referral_pct) && ['🤝', 'Indicação de revendedores', `${pct(rules.referral_pct)} sobre as vendas dos revendedores que você indicar.`],
    rules.min_withdrawal != null && ['⚡', 'Saque por Pix', `Saque a partir de ${brl(rules.min_withdrawal)}, pedido direto pelo seu painel.`],
  ].filter(Boolean);
  const avg = plans.length ? plans.reduce((t, p) => t + Number(p.price_monthly), 0) / plans.length : 0;
  const url = `${appUrl()}/seja-revendedor`;
  const faq = [
    ['Preciso pagar alguma coisa para ser revendedor?', 'Não. O cadastro é gratuito e você não precisa comprar licenças nem ter estoque.'],
    ['Preciso ter CNPJ?', 'Não. Você pode se cadastrar com CPF. Se tiver CNPJ, pode usar.'],
    ['Como o cliente fica ligado a mim?', 'Pelo seu link ou código de indicação. Quando a loja se cadastra por ele, fica ligada a você automaticamente e as comissões aparecem no seu painel.'],
    ['Quando recebo?', 'A comissão é gerada quando a fatura do cliente é paga e fica disponível para saque depois do prazo de liberação. Você pede o saque por Pix no painel.'],
    ['Quem dá suporte ao cliente?', 'A equipe ARCA atende o lojista. Você acompanha tudo pelo painel e pode ajudar no relacionamento.'],
    ['Posso vender com a minha marca?', 'Revendedores aprovados para White Label podem oferecer o sistema com marca própria. Fale com a gente depois da aprovação.'],
    ['Quanto tempo leva a análise?', 'Analisamos cada cadastro e respondemos por e-mail. Enquanto isso, se tentar entrar, a tela de login mostra que o cadastro está em análise.'],
  ];
  const body = `<header class="site-hero rs-hero"><div class="lp-wrap site-hero-in"><div>
      <span class="lp-pill"><span class="dot"></span> Programa de revendedores</span><h1>Ganhe uma renda recorrente levando o ARCA para os lojistas da sua região.</h1>
      <p>Você apresenta o sistema, o lojista testa de graça e assina. Você recebe comissão na primeira fatura e todo mês enquanto ele continuar cliente. Tudo acompanhado pelo seu painel.</p>
      <div class="lp-checks"><span>✓ Cadastro gratuito</span><span>✓ Sem estoque e sem meta mínima</span><span>✓ Painel com clientes, comissões e saques</span><span>✓ Demonstração pronta para mostrar</span></div>
      ${plans.length ? `<div class="rs-plans">${plans.map((p) => `<span><b>${esc(p.name)}</b>${brl(p.price_monthly)}/mês</span>`).join('')}</div>` : ''}</div>
      <form class="site-form" data-reseller id="cadastro"><h3>Quero ser revendedor</h3>
        <input name="full_name" placeholder="Nome completo" required maxlength="120"><input name="document" placeholder="CPF ou CNPJ" required maxlength="20">
        <input name="email" type="email" placeholder="E-mail (será o seu login)" required autocomplete="email"><input name="whatsapp" placeholder="WhatsApp com DDD" required maxlength="30" inputmode="tel">
        <input name="city" placeholder="Cidade / UF" required maxlength="80">
        <select name="experience"><option value="">Experiência com vendas (opcional)</option><option>Nunca vendi</option><option>Já vendo produtos ou serviços</option><option>Já vendo sistemas ou tecnologia</option><option>Sou consultor / contador</option></select>
        <select name="contacts"><option value="">Quantos lojistas você conhece? (opcional)</option><option>Até 10</option><option>De 10 a 50</option><option>Mais de 50</option></select>
        <input name="password" type="password" placeholder="Crie uma senha" required autocomplete="new-password" minlength="10"><input name="password2" type="password" placeholder="Repita a senha" required autocomplete="new-password">
        <small class="rs-pwh">Mínimo de 10 caracteres, com letras maiúsculas, minúsculas e número.</small>
        <textarea name="notes" placeholder="Conte um pouco sobre você (opcional)" rows="2" maxlength="1000"></textarea>
        <label class="small"><input type="checkbox" name="accept" required> Li e aceito a <a href="/#/privacidade">política de privacidade</a>.</label>
        <button class="btn green">Enviar cadastro</button><p class="small muted">Analisamos cada cadastro. Depois da aprovação, você entra com este e-mail e a senha que criou.</p></form></div></header>
    ${avg && pct(rules.recurring_pct) ? `<section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">Simulador</span><h2>Quanto você pode ganhar</h2><p>Arraste para simular. Valores estimados com o preço médio dos planos (${brl(avg)}/mês) e as regras atuais do programa.</p></div>
      <div class="rs-sim" data-sim data-avg="${avg}" data-first="${Number(rules.first_sale_pct || 0)}" data-rec="${Number(rules.recurring_pct || 0)}">
        <div><label>Clientes novos por mês <b data-o="n">3</b></label><input type="range" min="1" max="30" value="3" data-i="n"><label>Meses vendendo <b data-o="m">12</b></label><input type="range" min="1" max="36" value="12" data-i="m"></div>
        <div class="rs-out"><div><small>Comissão no mês <span data-o="m2">12</span></small><b data-o="month">—</b></div><div><small>Total acumulado</small><b data-o="total">—</b></div><div><small>Clientes na carteira</small><b data-o="clients">—</b></div></div>
        <p class="small muted">Simulação ilustrativa: considera que todos os clientes continuam ativos e pagam em dia. Não é promessa de ganho.</p></div></section>` : ''}
    <section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">Como funciona</span><h2>Do cadastro à primeira comissão</h2></div>
      <div class="rs-steps">${[['1', 'Cadastre-se', 'Preencha o formulário e crie a sua senha. Nossa equipe analisa e aprova o seu cadastro.'], ['2', 'Receba seu link', 'Seu link e seu código ligam cada loja a você automaticamente.'],
        ['3', 'Apresente o ARCA', 'Mostre a demonstração no celular: PDV, estoque, crediário, Pix e relatórios em minutos.'], ['4', 'Receba todo mês', 'Acompanhe clientes, faturas e comissões no painel e peça o saque por Pix.']].map(([n, t, d]) => `<div><span>${n}</span><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div></section>
    ${items.length ? `<section class="lp-band"><div class="lp-wrap"><div class="lp-head light"><span class="lp-kicker">Comissões</span><h2>Regras atuais do programa</h2></div>
      <div class="lp-feats">${items.map(([i, t, d]) => `<div class="lp-feat"><h3>${i} ${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div>
      <p class="small" style="color:#cfd9e8;margin-top:16px">As regras podem ser atualizadas; os valores vigentes ficam sempre visíveis no seu painel de revendedor.</p></div></section>` : ''}
    <section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">Por que o lojista compra</span><h2>Um sistema fácil de vender</h2></div>
      <div class="lp-feats">${[['🧾 PDV rápido', 'Leitor de código de barras, Pix com QR Code e funciona mesmo sem internet.'], ['📦 Estoque sob controle', 'Validade por lote, alerta de mínimo, importação de nota fiscal e sugestão de compra.'],
        ['💳 Crediário e cobrança', 'Fiado com limite, parcelas e cobrança pelo WhatsApp.'], ['📊 Relatórios e DRE', 'O dono vê quanto vendeu, quanto lucrou e o que falta pagar, até no celular.'],
        ['🧮 Contador conectado', 'Fechamento do mês e documentos direto para o contador.'], ['🆓 Teste grátis', 'O lojista experimenta antes de pagar. Você só apresenta.']].map(([t, d]) => `<div class="lp-feat"><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div></section>
    <section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">Dúvidas</span><h2>Perguntas frequentes</h2></div>
      <div class="lp-faq">${faq.map(([q, a]) => `<details><summary>${esc(q)}<span>+</span></summary><p>${esc(a)}</p></details>`).join('')}</div>
      <p style="text-align:center;margin-top:24px"><a class="btn green" href="#cadastro">Quero me cadastrar</a></p></section>`;
  return page({ title: `Seja revendedor | ${BRAND}`, desc: 'Programa de revendedores do ARCA TROPICAL SISTEMAS PRO: indique o sistema para lojistas e receba comissão recorrente. Cadastro gratuito.', url, body,
    ld: [{ '@context': 'https://schema.org', '@type': 'WebPage', name: 'Seja revendedor', url }, { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }] });
}

async function accountantPage() {
  const rules = (await db.query('SELECT * FROM commission_rules WHERE active ORDER BY id DESC LIMIT 1').catch(() => ({ rows: [] }))).rows[0] || {};
  const pct = (v) => (v != null && Number(v) > 0 ? `${Number(v).toLocaleString('pt-BR')}%` : null);
  const url = `${appUrl()}/seja-contador`;
  const body = `<header class="site-hero"><div class="lp-wrap site-hero-in"><div>
      <span class="lp-pill"><span class="dot"></span> Para escritórios de contabilidade</span><h1>Portal do contador: os dados dos seus clientes prontos todo mês.</h1>
      <p>Seus clientes que usam o ARCA liberam o acesso e você recebe o fechamento do mês, a folha de ponto e os documentos num só lugar. Sem correr atrás de planilha, nota e comprovante por WhatsApp.</p>
      <div class="lp-checks"><span>✓ Gratuito para o contador</span><span>✓ Um login para todos os clientes</span><span>✓ Comissão pelas lojas que você indicar</span></div></div>
      <form class="site-form" data-accountant><h3>Quero ser contador parceiro</h3>
        <input name="full_name" placeholder="Nome completo" required maxlength="120"><input name="firm_name" placeholder="Escritório de contabilidade (opcional)" maxlength="160">
        <input name="crc" placeholder="CRC (ex.: SP-123456/O-0)" required maxlength="30"><input name="document" placeholder="CPF ou CNPJ" required maxlength="20">
        <input name="email" type="email" placeholder="E-mail" required><input name="whatsapp" placeholder="WhatsApp com DDD" required maxlength="30" inputmode="tel">
        <input name="city" placeholder="Cidade / UF" required maxlength="80"><input name="clients" placeholder="Quantas empresas você atende? (opcional)" maxlength="40">
        <input name="password" type="password" placeholder="Crie uma senha" required autocomplete="new-password" minlength="10"><input name="password2" type="password" placeholder="Repita a senha" required autocomplete="new-password">
        <small class="rs-pwh">Mínimo de 10 caracteres, com letras maiúsculas, minúsculas e número.</small>
        <label class="small"><input type="checkbox" name="accept" required> Li e aceito a <a href="/#/privacidade">política de privacidade</a>.</label>
        <button class="btn green">Enviar cadastro</button><p class="small muted">Conferimos cada cadastro (inclusive o CRC). Depois da aprovação, você entra com este e-mail e a senha que criou.</p></form></div></header>
    <section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">O que você recebe</span><h2>Tudo que você pede ao cliente, organizado por competência</h2></div>
      <div class="lp-feats">${[['📊 Fechamento do mês', 'Vendas, formas de pagamento, vendas por NCM, compras, contas pagas e recebidas e DRE gerencial, com download em Excel.'],
        ['📁 Troca de documentos', 'Envie guias (DAS, FGTS, INSS), holerites e balanços. O cliente envia notas, extratos e comprovantes. Tudo separado por cliente e competência.'],
        ['👥 Departamento pessoal', 'Funcionários, cargos, admissão e a folha de ponto do mês com horas extras, faltas e atrasos, pronta para a folha de pagamento.'],
        ['✅ Pendências', 'Peça um documento ao cliente e acompanhe a resposta. O cliente recebe aviso e você vê o que já chegou.']].map(([t, d]) => `<div class="lp-feat"><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div></section>
    <section class="lp-band"><div class="lp-wrap"><div class="lp-head light"><span class="lp-kicker">Parceria</span><h2>Indique o ARCA e ganhe comissão</h2></div>
      <div class="lp-feats">${[['Seu código de indicação', 'Os clientes que se cadastram pelo seu link já ficam ligados a você, com o acesso de consulta liberado.'],
        pct(rules.first_sale_pct) && ['Primeira fatura', `${pct(rules.first_sale_pct)} da primeira fatura de cada cliente indicado.`],
        pct(rules.recurring_pct) && ['Comissão recorrente', `${pct(rules.recurring_pct)} de cada fatura paga do plano, enquanto o cliente continuar ativo.`],
        ['Você no controle', 'O cliente decide o que você vê e pode retirar o acesso quando quiser. Tudo fica registrado.']].filter(Boolean).map(([t, d]) => `<div class="lp-feat"><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div></div></section>`;
  return page({ title: `Contador parceiro | ${BRAND}`, desc: 'Portal do contador ARCA: fechamento do mês, folha de ponto e documentos dos seus clientes num só lugar, e comissão pelas indicações. Cadastro gratuito.', url, body,
    ld: [{ '@context': 'https://schema.org', '@type': 'WebPage', name: 'Contador parceiro', url }] });
}

// Pagina propria do revendedor: /r/<codigo>
const visitHash = (ip) => require('crypto').createHash('sha256').update(String(ip) + (process.env.APP_ENCRYPTION_KEY || '')).digest('hex').slice(0, 32);
async function trackVisit(resellerId, ip, source) {
  const db = require('../db');
  await db.query('INSERT INTO referral_visits (reseller_id, ip_hash, source) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [resellerId, visitHash(ip), source]).catch(() => {});
}
async function resellerOwnPage(code, ip) {
  const db = require('../db');
  const r = (await db.query("SELECT id, full_name, firm_name, kind, code, whatsapp, phone, email, bio, city FROM resellers WHERE lower(code)=lower($1) AND status='active'", [code])).rows[0];
  if (!r) return null;
  await trackVisit(r.id, ip, 'page');
  const ps = await plans().catch(() => []);
  const name = r.firm_name || r.full_name;
  const first = name.split(' ')[0];
  const wa = String(r.whatsapp || r.phone || '').replace(/\D/g, '');
  const signup = `/#/cadastro?ref=${encodeURIComponent(r.code)}`;
  const url = `${appUrl()}/r/${r.code.toLowerCase()}`;
  const waLink = wa ? `https://wa.me/${wa.length <= 11 ? '55' + wa : wa}?text=${encodeURIComponent(`Olá, ${first}! Vi sua página e quero conhecer o sistema ARCA para a minha loja.`)}` : '';
  const body = `<header class="site-hero"><div class="lp-wrap site-hero-in"><div>
      <span class="lp-pill"><span class="dot"></span> ${r.kind === 'accountant' ? 'Contador parceiro' : 'Consultor'} ARCA${r.city ? ` · ${esc(r.city)}` : ''}</span>
      <h1>Sistema para a sua loja, com atendimento de ${esc(first)}</h1>
      <p>${esc(r.bio || `Sou ${name} e ajudo lojistas a organizar vendas, estoque e financeiro com o ARCA TROPICAL: PDV no computador e no celular, controle de estoque, contas a pagar e receber, relatórios e muito mais. Eu cuido da implantação e tiro suas dúvidas.`)}</p>
      <div class="lp-cta"><a class="btn green lg lp-shine" href="${signup}">Criar conta grátis →</a>${waLink ? `<a class="btn lg lp-ghost" href="${waLink}" target="_blank" rel="noopener">💬 Falar com ${esc(first)}</a>` : ''}</div>
      <div class="lp-checks"><span>✓ Teste grátis</span><span>✓ Sem instalação</span><span>✓ Ajuda na implantação</span></div></div>
      <div class="rp-card"><div class="rp-av">${esc(first.slice(0, 1).toUpperCase())}</div><b>${esc(name)}</b><span>${r.kind === 'accountant' ? 'Contador parceiro' : 'Consultor credenciado'}</span>${r.city ? `<span>📍 ${esc(r.city)}</span>` : ''}<span class="muted small">Código ${esc(r.code)}</span></div></div></header>
    ${ps.length ? `<section class="lp-wrap lp-sec"><div class="lp-head"><span class="lp-kicker">Planos</span><h2>Escolha o plano da sua loja</h2></div>
      <div class="site-plans">${ps.map((p) => `<div class="site-plan"><h3>${esc(p.name)}</h3><div class="pr">${brl(p.price_monthly)}<small>/mês</small></div><p>${esc(p.description || '')}</p><a class="btn green" href="${signup}">Começar</a></div>`).join('')}</div></section>` : ''}
    <section class="lp-wrap"><div class="lp-final"><div><h2>Quer ver funcionando?</h2><p>${waLink ? `Fale com ${esc(first)} pelo WhatsApp e peça uma demonstração, ou crie a conta e teste grátis.` : 'Crie a conta e teste grátis.'}</p></div>
      <div class="row">${waLink ? `<a class="btn lg lp-white" href="${waLink}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}<a class="btn lg lp-ghost" href="${signup}">Criar conta grátis</a></div></div></section>`;
  return page({ title: `${name} · Consultor ARCA TROPICAL`, desc: `Sistema de gestão para lojas com atendimento de ${name}${r.city ? ` em ${r.city}` : ''}. PDV, estoque e financeiro. Teste grátis.`, url, body,
    ld: [{ '@context': 'https://schema.org', '@type': 'WebPage', name: `${name} · Consultor ARCA`, url }] });
}

// Catalogo online da loja (pagina publica, pedidos pelo WhatsApp)
async function catalogPage(slug) {
  const db = require('../db');
  const co = (await db.query("SELECT trade_name, city, state, settings FROM companies WHERE lower(catalog_slug)=lower($1) AND status='active'", [slug])).rows[0];
  const on = co && co.settings?.catalog?.enabled;
  const name = on ? co.trade_name : 'Catálogo';
  const desc = on ? `Veja os produtos e preços da ${co.trade_name}${co.city ? ` em ${co.city}` : ''} e faça seu pedido pelo WhatsApp.` : 'Catálogo não encontrado.';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(name)} · Catálogo</title><meta name="description" content="${esc(desc)}"><meta property="og:title" content="${esc(name)}"><meta property="og:description" content="${esc(desc)}">
${on ? '' : '<meta name="robots" content="noindex">'}<meta name="theme-color" content="${esc(on && /^#[0-9a-f]{6}$/i.test(co.settings.catalog.color || '') ? co.settings.catalog.color : '#13a36e')}">
<link rel="icon" href="/img/logo.svg"><link rel="stylesheet" href="/css/catalog.css"><script src="/js/catalog.js" defer></script></head>
<body data-slug="${esc(slug)}"><div id="cat"><div class="ct-load">Carregando catálogo…</div></div><noscript>Ative o JavaScript para ver o catálogo.</noscript></body></html>`;
}

module.exports = function register(app) {
  app.get('/r/:code', async (req, res, next) => {
    if (!/^[a-z0-9-]{3,30}$/i.test(req.params.code)) return next();
    const h = await resellerOwnPage(req.params.code, req.ip);
    if (!h) return next();
    res.type('html').set('Cache-Control', 'no-cache').send(h);
  });
  // Link de demonstracao criado pelo revendedor: abre a loja de demonstracao no aparelho do cliente
  app.get('/demo/:code', async (req, res) => {
    const db = require('../db');
    const d = (await db.query('SELECT * FROM demo_invites WHERE code=$1', [String(req.params.code)])).rows[0];
    if (!d || new Date(d.expires_at) < new Date()) return res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font-family:sans-serif;text-align:center;padding:60px"><h1>Demonstração expirada</h1><p>Peça um novo link ao seu consultor ou <a href="/">teste agora pelo site</a>.</p></body>');
    await db.query('UPDATE demo_invites SET opened_at=COALESCE(opened_at, now()), open_count=open_count+1 WHERE id=$1', [d.id]);
    await trackVisit(d.reseller_id, req.ip, 'demo');
    const token = require('../lib/security').decrypt(d.token_enc);
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    const age = Math.max(60, Math.floor((new Date(d.expires_at) - Date.now()) / 1000));
    res.setHeader('Set-Cookie', `arca_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure}`);
    res.redirect(302, '/#/loja');
  });
  app.get('/catalogo/:slug', async (req, res) => {
    if (!/^[a-z0-9-]{3,40}$/i.test(req.params.slug)) return res.status(404).type('html').send('Catálogo não encontrado');
    res.type('html').set('Cache-Control', 'no-cache').send(await catalogPage(req.params.slug));
  });
  app.get('/para/:slug', async (req, res, next) => {
    if (!SEGMENTS[req.params.slug]) return next();
    res.type('html').set('Cache-Control', 'public, max-age=600').send(await segmentPage(req.params.slug));
  });
  app.get('/para', (_req, res) => res.redirect(301, '/para/mercadinho'));
  app.get('/seja-revendedor', async (_req, res) => res.type('html').set('Cache-Control', 'public, max-age=600').send(await resellerPage()));
  app.get('/seja-contador', async (_req, res) => res.type('html').set('Cache-Control', 'public, max-age=600').send(await accountantPage()));
  app.get('/robots.txt', (_req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${appUrl()}/sitemap.xml\n`));
  app.get('/sitemap.xml', (_req, res) => {
    const urls = ['/', '/seja-revendedor', '/seja-contador', ...Object.keys(SEGMENTS).map((k) => `/para/${k}`)];
    const today = require('../lib/day').localDay();
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${appUrl()}${u}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>${u === '/' ? '1.0' : '0.8'}</priority></url>`).join('\n')}\n</urlset>\n`);
  });
  app.get(['/', '/index.html'], async (_req, res) => res.type('html').set('Cache-Control', 'no-cache').send(await renderIndex()));
};
module.exports.SEGMENTS = SEGMENTS;
module.exports.renderIndex = renderIndex;
