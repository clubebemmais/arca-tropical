/* Menu da loja: no lateral e na barra do celular ficam so as telas do dia a dia; todas as outras ficam em "Mais funções", agrupadas e com busca. */
'use strict';

const MENU_MORE = '/loja/mais';
const MENU_DAILY_MAX = 6;
/** Completa o menu do dia a dia, nesta ordem, com o que a pessoa pode acessar (os primeiros itens vem do ramo da loja). */
const MENU_DAILY = ['/loja/pdv', '/loja/produtos', '/loja/vendas', '/loja/clientes', '/loja/financeiro', '/loja/estoque', '/loja/ponto', '/loja/equipe'];
const MENU_GROUPS = [
  ['Vender e atender', ['/loja/pdv', '/loja/vendas', '/loja/orcamentos', '/loja/comandas', '/loja/cozinha', '/loja/servicos', '/loja/fichas', '/loja/checkin', '/loja/atendimento', '/loja/catalogo', '/loja/marketplaces']],
  ['Produtos e estoque', ['/loja/produtos', '/loja/estoque', '/loja/balanco', '/loja/fornecedores', '/loja/compras']],
  ['Clientes', ['/loja/clientes', '/loja/mensalidades', '/loja/satisfacao']],
  ['Dinheiro e relatórios', ['/loja/financeiro', '/loja/contas', '/loja/relatorios', '/loja/resumo', '/loja/fiscal', '/loja/contabilidade', '/loja/credito']],
  ['Equipe', ['/loja/equipe', '/loja/ponto', '/loja/metas', '/loja/funcionarios', '/loja/dp']],
  ['Minha loja', ['/loja/configuracoes', '/loja/ramo', '/loja/conexoes', '/loja/aplicativos', '/loja/assinatura', '/minha-conta']],
  ['Ajuda e novidades', ['/loja/suporte', '/loja/assistente', '/loja/treinamentos', '/loja/novidades', '/loja/sugestoes']],
];

/** Menu curto: Início, as telas do dia a dia e "Mais funções". Recebe a lista completa, ja filtrada por permissao, plano e ramo. */
function dailyMenu(items) {
  const byHref = new Map(items.map((it) => [it[0], it]));
  const order = [...new Set([...(bizCur()?.first || []), ...MENU_DAILY])];
  const daily = order.map((h) => byHref.get(h)).filter(Boolean).slice(0, MENU_DAILY_MAX);
  return [byHref.get('/loja'), ...daily, [MENU_MORE, 'Mais funções', 'apps']].filter(Boolean);
}
/** Lista completa em grupos; uma tela nova que ainda nao esteja em nenhum grupo aparece em "Outras". */
function menuGroups(items) {
  const byHref = new Map(items.map((it) => [it[0], it]));
  const known = new Set(MENU_GROUPS.flatMap(([, hs]) => hs));
  return [...MENU_GROUPS.map(([name, hs]) => [name, hs.map((h) => byHref.get(h)).filter(Boolean)]),
    ['Outras', items.filter((it) => it[0] !== '/loja' && !known.has(it[0]))]].filter(([, list]) => list.length);
}

route(MENU_MORE, async () => {
  const page = layout('Mais funções');
  const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/-/g, '').toLowerCase().trim();
  const groups = menuGroups([...storeMenu(App.state.me), ['/minha-conta', 'Minha conta', 'user']]);
  mount(page, html`<label class="mn-search">${icon('search')}<input type="search" id="mnq" placeholder="Buscar função" aria-label="Buscar função" autocomplete="off"></label>
    ${groups.map(([name, list]) => html`<section class="mn-group"><h2>${name}</h2><div class="mn-grid">${list.map(([href, label, ic]) => html`<a class="mn-item" href="#${href}" data-s="${norm(label)}">${icon(ic)}<span>${label}</span></a>`)}</div></section>`)}
    <p class="muted" id="mnnone" hidden>Nenhuma função encontrada com esse nome.</p>`);
  const q = $('#mnq');
  q.oninput = () => {
    const t = norm(q.value); let any = false;
    $$('.mn-group', page).forEach((g) => {
      let n = 0;
      $$('.mn-item', g).forEach((a) => { a.hidden = !a.dataset.s.includes(t); if (!a.hidden) n++; });
      g.hidden = !n; if (n) any = true;
    });
    $('#mnnone').hidden = any;
  };
  q.onkeydown = (e) => { if (e.key !== 'Enter' || !norm(q.value)) return; const a = $$('.mn-item', page).find((x) => !x.hidden); if (a) go(a.getAttribute('href').slice(1)); };
  if (typeof TeamChatBadge !== 'undefined') TeamChatBadge.paint(TeamChatBadge.unread);
}, S);
