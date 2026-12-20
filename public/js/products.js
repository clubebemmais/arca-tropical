/* Produtos: catalogo moderno e interativo (cards/lista, filtros inteligentes, detalhe, edicao rapida, acoes em lote,
   promocao, atacado, kits, variacoes, validade, historico de precos) + Sugestao de compra */
'use strict';
const PD_FILTERS = [
  ['all', 'Todos', ''], ['out', 'Sem estoque', 'red'], ['low', 'Estoque baixo', 'amber'], ['expiring', 'Vencendo em 30 dias', 'red'], ['belowcost', 'Preço abaixo do custo', 'red'],
  ['lowmargin', 'Margem abaixo de 20%', 'amber'], ['stale', 'Parados há 60 dias', 'amber'], ['promo', 'Em promoção', 'green'], ['top', 'Curva A (mais faturam)', 'green'],
  ['kit', 'Kits e combos', ''], ['group', 'Com variações (grade)', ''], ['nobarcode', 'Sem código de barras', ''], ['noncm', 'Sem NCM', ''], ['nophoto', 'Sem foto', ''], ['inactive', 'Inativos', ''],
];
const PD_SORTS = [['name', 'Nome (A–Z)'], ['sold', 'Mais vendidos (30 dias)'], ['revenue', 'Maior faturamento (30 dias)'], ['profit', 'Maior lucro (30 dias)'],
  ['margin_asc', 'Menor margem'], ['margin_desc', 'Maior margem'], ['stock_asc', 'Menor estoque'], ['expiry', 'Vencimento mais próximo'], ['price_desc', 'Maior preço'], ['newest', 'Cadastrados por último']];
const pdStore = { get: (k, d) => { try { return localStorage.getItem('arca.pd.' + k) || d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('arca.pd.' + k, v); } catch { /* sem storage */ } } };
const pdHue = (s) => { let h = 0; for (const ch of String(s || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const pdInitials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const pdImgs = (root) => $$('.pd-av img', root).forEach((i) => { const kill = () => i.remove(); if (i.complete && !i.naturalWidth) kill(); else i.onerror = kill; });
const pdSafeUrl = (u) => (/^(https:\/\/|\/api\/store\/products\/\d+\/photo)/i.test(u || '') ? u : '');
const pdDays = (d) => Math.round((new Date(d + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 864e5);
function pdAvatar(p, size = '') {
  let url = pdSafeUrl(p.photo_url);
  if (url.startsWith('/api/') && size !== 'xl') url += (url.includes('?') ? '&' : '?') + 'size=thumb';
  return html`<div class="pd-av ${size}" style="--h:${pdHue(p.category || p.name)}">${url ? html`<img src="${url}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<span>${pdInitials(p.name)}</span></div>`;
}

function pdEnrich(list) {
  const now = Date.now();
  for (const p of list) {
    for (const k of ['stock', 'min_stock', 'price', 'cost', 'sold_30d', 'sold_prev_30d', 'revenue_30d', 'profit_30d', 'revenue_90d', 'margin_pct']) p[k] = Number(p[k] || 0);
    p.variants = Number(p.variants || 0); p.kit_items = Number(p.kit_items || 0);
  }
  // a grade soma o desempenho das variacoes
  const kids = new Map();
  for (const p of list) if (p.parent_id) { if (!kids.has(p.parent_id)) kids.set(p.parent_id, []); kids.get(p.parent_id).push(p); }
  for (const p of list) {
    if (p.kind !== 'group') continue;
    const ch = (kids.get(p.id) || []).filter((c) => c.active);
    for (const k of ['sold_30d', 'sold_prev_30d', 'revenue_30d', 'profit_30d', 'revenue_90d']) p[k] = ch.reduce((t, c) => t + c[k], 0);
    p.last_sale = ch.map((c) => c.last_sale).filter(Boolean).sort().pop() || null;
    p.low_children = ch.filter((c) => c.stock <= c.min_stock).length;
    const ex = ch.map((c) => c.next_expiry).filter(Boolean).sort();
    if (ex.length) p.next_expiry = ex[0];
  }
  const active = list.filter((p) => p.active && !p.parent_id);
  const total90 = active.reduce((t, p) => t + p.revenue_90d, 0);
  let acc = 0;
  [...active].sort((a, b) => b.revenue_90d - a.revenue_90d).forEach((p) => {
    if (!(p.revenue_90d > 0)) return;
    acc += p.revenue_90d;
    const share = total90 ? (acc - p.revenue_90d) / total90 : 1;
    p.abc = share < 0.8 ? 'A' : share < 0.95 ? 'B' : 'C';
  });
  for (const p of list) {
    p.out = p.stock <= 0;
    p.low = !p.out && (p.kind === 'group' ? p.low_children > 0 : p.stock <= p.min_stock);
    p.belowcost = p.cost > 0 && p.price < p.cost;
    p.lowmargin = p.cost > 0 && p.price > 0 && !p.belowcost && p.margin_pct < 20;
    const oldEnough = now - new Date(p.created_at).getTime() > 30 * 864e5;
    p.stale = p.stock > 0 && oldEnough && (!p.last_sale || now - new Date(p.last_sale).getTime() > 60 * 864e5);
    p.trend = p.sold_prev_30d > 0 ? ((p.sold_30d - p.sold_prev_30d) / p.sold_prev_30d) * 100 : p.sold_30d > 0 ? null : 0;
    p.promoOn = promoActive(p);
    p.promoSoon = !p.promoOn && p.promo_price != null && p.promo_start && pdDays(p.promo_start) > 0;
    p.expDays = p.next_expiry ? pdDays(p.next_expiry) : null;
  }
  return list;
}
const sellable = (p) => p.kind !== 'group';
const pdMatch = {
  all: (p) => p.active && !p.parent_id, out: (p) => p.active && p.out, low: (p) => p.active && p.low,
  expiring: (p) => p.active && p.expDays != null && p.expDays <= 30 && p.kind !== 'group', belowcost: (p) => p.active && p.belowcost, lowmargin: (p) => p.active && p.lowmargin,
  stale: (p) => p.active && p.stale, promo: (p) => p.active && (p.promoOn || p.promoSoon), top: (p) => p.active && p.abc === 'A', kit: (p) => p.active && p.kind === 'kit',
  group: (p) => p.active && p.kind === 'group', nobarcode: (p) => p.active && sellable(p) && !p.barcode, noncm: (p) => p.active && sellable(p) && !p.ncm,
  nophoto: (p) => p.active && !p.parent_id && !pdSafeUrl(p.photo_url), inactive: (p) => !p.active,
};
const pdSorters = {
  name: (a, b) => a.name.localeCompare(b.name, 'pt-BR'), sold: (a, b) => b.sold_30d - a.sold_30d, revenue: (a, b) => b.revenue_30d - a.revenue_30d,
  profit: (a, b) => b.profit_30d - a.profit_30d, margin_asc: (a, b) => a.margin_pct - b.margin_pct, margin_desc: (a, b) => b.margin_pct - a.margin_pct,
  stock_asc: (a, b) => a.stock - b.stock, expiry: (a, b) => (a.expDays ?? 1e9) - (b.expDays ?? 1e9), price_desc: (a, b) => b.price - a.price, newest: (a, b) => new Date(b.created_at) - new Date(a.created_at),
};
const pdNorm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function pdStockMeter(p) {
  const max = Number(p.max_stock) > 0 ? Number(p.max_stock) : Math.max(p.min_stock * 3, p.stock, 1);
  const w = Math.max(0, Math.min(100, (p.stock / max) * 100));
  const cls = p.out ? 'red' : p.low ? 'amber' : 'green';
  return html`<div class="pd-meter ${cls}" title="Mínimo ${fmt.num(p.min_stock)}${Number(p.max_stock) > 0 ? ` · máximo ${fmt.num(p.max_stock)}` : ''}"><i style="width:${w.toFixed(1)}%"></i>${p.min_stock > 0 && p.kind === 'simple' ? html`<b style="left:${Math.min(100, (p.min_stock / max) * 100).toFixed(1)}%"></b>` : ''}</div>`;
}
function pdTrend(p) {
  if (!p.sold_30d && !p.sold_prev_30d) return html`<span class="muted">sem vendas em 30 dias</span>`;
  const t = p.trend == null ? html`<span class="pd-up">novo</span>` : p.trend > 0.5 ? html`<span class="pd-up">▲ ${fmt.num(p.trend, 0)}%</span>` : p.trend < -0.5 ? html`<span class="pd-down">▼ ${fmt.num(Math.abs(p.trend), 0)}%</span>` : '';
  return html`<span><b>${fmt.num(p.sold_30d)}</b> vendidos em 30 dias ${t}</span>`;
}
function pdExpBadge(p) {
  if (p.expDays == null || p.expDays > 30) return '';
  return html`<span class="badge red" title="Lote com validade em ${fmt.date(p.next_expiry)}">${p.expDays < 0 ? 'vencido' : p.expDays === 0 ? 'vence hoje' : `vence em ${p.expDays}d`}</span>`;
}
function pdBadges(p) {
  return html`${p.abc ? html`<span class="pd-abc ${p.abc}" title="Curva ABC (faturamento 90 dias): ${p.abc === 'A' ? 'produtos que somam 80% do faturamento' : p.abc === 'B' ? 'próximos 15% do faturamento' : 'últimos 5% do faturamento'}">${p.abc}</span>` : ''}
    ${p.kind === 'kit' ? html`<span class="badge pd-kind">🎁 kit · ${p.kit_items} itens</span>` : p.kind === 'group' ? html`<span class="badge pd-kind">🎨 ${p.variants} variações</span>` : ''}
    ${p.promoOn ? html`<span class="badge green">promoção${p.promo_end ? ` até ${fmt.date(p.promo_end).slice(0, 5)}` : ''}</span>` : p.promoSoon ? html`<span class="badge">promo em ${fmt.date(p.promo_start).slice(0, 5)}</span>` : ''}
    ${!p.active ? html`<span class="badge gray">inativo</span>` : p.out ? html`<span class="badge red">sem estoque</span>` : p.low ? html`<span class="badge amber">${p.kind === 'group' ? `${p.low_children} com estoque baixo` : 'estoque baixo'}</span>` : ''}
    ${pdExpBadge(p)}${p.belowcost ? html`<span class="badge red">abaixo do custo</span>` : ''}${p.stale ? html`<span class="badge amber">parado</span>` : ''}`;
}
const pdPrice = (p, edit, sm = '') => html`<button class="pd-pv ${sm}" data-qp="${p.id}" ${edit && p.kind !== 'group' ? '' : raw('disabled')} title="${edit && p.kind !== 'group' ? 'Clique para alterar o preço' : ''}">${p.promoOn ? html`<s>${fmt.money(p.price)}</s>${fmt.money(p.promo_price)}` : fmt.money(p.price)}</button>`;

/** Gera, em segundo plano, miniaturas das fotos antigas (listas e catalogo ficam mais leves). Uma vez por sessao. */
let pdThumbsDone = false;
async function pdThumbBackfill() {
  if (pdThumbsDone || !can('products.edit') || !writable() || App.state.me.impersonation) return;
  pdThumbsDone = true;
  const ids = await GET('/store/products-photos/missing-thumbs').catch(() => []);
  for (const id of ids) {
    try {
      const r = await fetch(`/api/store/products/${id}/photo`, { credentials: 'same-origin', headers: App.state.token ? { Authorization: 'Bearer ' + App.state.token } : {} });
      if (!r.ok) continue;
      const blob = await r.blob();
      await api('POST', `/store/products/${id}/photo?kind=thumb`, await resizeImage(new File([blob], 'f', { type: blob.type || 'image/jpeg' }), 240, 0.8), { raw: true });
    } catch { /* tenta de novo na proxima sessao */ }
    await new Promise((ok) => setTimeout(ok, 150));
  }
}
route('/loja/produtos', async (q) => {
  const page = layout('Produtos');
  const edit = can('products.edit') && writable();
  setTimeout(() => pdThumbBackfill(), 3000);
  const data = await GET('/store/products-overview');
  const list = pdEnrich(data.products);
  const st = { q: '', filter: q.low ? 'low' : q.inactive ? 'inactive' : q.f && pdMatch[q.f] ? q.f : 'all', cat: '', sort: pdStore.get('sort', 'name'), view: pdStore.get('view', 'grid'), shown: 48, sel: new Set() };
  const count = (k) => list.filter(pdMatch[k]).length;
  const top = () => {
    const active = list.filter((p) => p.active && p.kind === 'simple');
    const stockCost = active.reduce((t, p) => t + Math.max(0, p.stock) * p.cost, 0);
    const stockPrice = active.reduce((t, p) => t + Math.max(0, p.stock) * p.price, 0);
    const withPrice = list.filter((p) => p.active && p.kind !== 'group' && p.price > 0 && p.cost > 0);
    const avgMargin = withPrice.length ? withPrice.reduce((t, p) => t + p.margin_pct, 0) / withPrice.length : null;
    const sold30 = list.filter((p) => p.active && p.kind !== 'group').reduce((t, p) => t + p.revenue_30d, 0);
    return { n: list.filter((p) => p.active && !p.parent_id).length, stockCost, stockPrice, avgMargin, sold30 };
  };
  const T = top();
  const ALERTS = [['out', '🚫', 'sem estoque'], ['expiring', '⏳', 'com lote vencendo em 30 dias'], ['low', '📉', 'com estoque baixo'], ['belowcost', '⚠️', 'vendidos abaixo do custo'], ['lowmargin', '💸', 'com margem abaixo de 20%'], ['stale', '🐢', 'parados há 60 dias'], ['promo', '🏷️', 'em promoção'], ['nobarcode', '🔢', 'sem código de barras'], ['noncm', '🧾', 'sem NCM (nota fiscal)']];

  mount(page, html`<div class="pd">
    <section class="pd-hero"><div class="pd-hero-l"><span class="cr-pill">📦 Catálogo</span><h1>Seus produtos</h1>
      <p>${T.n} produto(s) ativo(s) em ${data.categories.length} categoria(s). Clique em um produto para ver vendas, estoque, histórico de preço e simular preço.</p>
      <div class="pd-hero-a">${edit ? html`<button class="btn lg lp-white" id="new">${icon('plus')} Novo produto</button><button class="btn pd-glass" id="scannew" title="Cadastrar lendo o código de barras">📷 Cadastrar pela câmera</button>` : ''}
        ${can('products.edit') || can('stock.view') ? html`<a class="btn pd-glass" href="#/loja/sugestao-compra">🛒 Sugestão de compra</a>` : ''}
        ${edit ? html`<button class="btn pd-glass" id="imp">${icon('upload')} Importar</button>` : ''}<button class="btn pd-glass" id="exp">${icon('download')} Exportar</button><button class="btn pd-glass" id="lbl">${icon('tag')} Etiquetas</button></div></div>
      <div class="pd-hero-s">
        <div><small>Estoque a preço de custo</small><b>${fmt.money(T.stockCost)}</b></div>
        <div><small>Estoque a preço de venda</small><b>${fmt.money(T.stockPrice)}</b><em>lucro potencial ${fmt.money(T.stockPrice - T.stockCost)}</em></div>
        <div><small>Margem média</small><b>${T.avgMargin == null ? '—' : fmt.pct(T.avgMargin)}</b><em>produtos com custo informado</em></div>
        <div><small>Vendido em 30 dias</small><b>${fmt.money(T.sold30)}</b><em>produtos cadastrados</em></div>
      </div></section>
    <div class="pd-alerts" id="alerts"></div>
    <div class="pd-bar">
      <div class="pd-search">${icon('funnel')}<input type="search" id="pq" placeholder="Buscar por nome, código, código de barras, marca…  ( / )" aria-label="Buscar produtos"><button class="pd-scanbtn" id="pqcam" title="Buscar lendo o código de barras">📷</button></div>
      <select id="pf" aria-label="Filtro"></select>
      <select id="ps" aria-label="Ordenar">${PD_SORTS.map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select>
      <div class="pd-view" role="group" aria-label="Modo de exibição"><button data-v="grid" title="Cartões">▦</button><button data-v="list" title="Lista">☰</button></div>
    </div>
    <div class="pd-cats" id="cats"></div>
    <div id="pbody"></div>
    <div class="pd-bulk" id="bulk" hidden></div>
  </div>`);

  const drawFilters = () => {
    mount($('#pf'), PD_FILTERS.map(([k, l]) => html`<option value="${k}">${l} (${count(k)})</option>`)); $('#pf').value = st.filter;
    const chips = ALERTS.map(([k, ic, t]) => { const n = count(k); return n ? html`<button class="pd-alert ${PD_FILTERS.find((f) => f[0] === k)[2]} ${st.filter === k ? 'on' : ''}" data-f="${k}"><span>${ic}</span><b>${n}</b> ${t}</button>` : ''; });
    const problems = ['out', 'expiring', 'low', 'belowcost', 'lowmargin', 'stale', 'nobarcode', 'noncm'].some((k) => count(k));
    mount($('#alerts'), html`${chips}${!problems && T.n ? html`<div class="pd-alert green"><span>✅</span> Catálogo em ordem: nenhum alerta agora.</div>` : ''}`);
    $$('[data-f]', $('#alerts')).forEach((b) => b.onclick = () => { st.filter = st.filter === b.dataset.f ? 'all' : b.dataset.f; st.cat = ''; st.shown = 48; drawFilters(); cats(); render(); });
  };

  const cats = () => {
    const base = list.filter(pdMatch[st.filter]);
    const n = (id) => base.filter((p) => String(p.category_id || '') === id).length;
    const items = [['', 'Todas', base.length], ...data.categories.map((c) => [String(c.id), c.name, n(String(c.id))]).filter((c) => c[2] > 0)];
    if (base.some((p) => !p.category_id)) items.push(['none', 'Sem categoria', base.filter((p) => !p.category_id).length]);
    mount($('#cats'), items.length > 2 ? items.map(([id, name, c]) => html`<button class="pd-chip ${st.cat === id ? 'on' : ''}" data-c="${id}" style="--h:${pdHue(name)}">${name} <span>${c}</span></button>`) : '');
    $$('[data-c]', $('#cats')).forEach((b) => b.onclick = () => { st.cat = b.dataset.c; st.shown = 48; cats(); render(); });
  };

  const filtered = () => {
    const raw0 = st.q.trim(), n = pdNorm(raw0);
    // busca e filtros mostram tambem as variacoes; a lista padrao mostra so o modelo da grade
    let r = n ? list.filter((p) => (st.filter === 'all' ? p.active : pdMatch[st.filter](p))) : list.filter(pdMatch[st.filter]);
    if (st.cat) r = r.filter((p) => (st.cat === 'none' ? !p.category_id : String(p.category_id) === st.cat));
    if (n) r = r.filter((p) => (p.barcode && p.barcode === raw0) || pdNorm([p.name, p.internal_code, p.barcode, p.sku, p.brand, p.category].join(' ')).includes(n));
    return r.sort(pdSorters[st.sort] || pdSorters.name);
  };

  const card = (p) => html`<article class="pd-card ${st.sel.has(p.id) ? 'sel' : ''} ${p.active ? '' : 'off'} ${p.kind}" data-id="${p.id}" tabindex="0">
    ${edit ? html`<label class="pd-ck" title="Selecionar"><input type="checkbox" data-ck="${p.id}" ${st.sel.has(p.id) ? raw('checked') : ''}></label>` : ''}
    <div class="pd-top">${pdAvatar(p)}<div class="pd-bd">${pdBadges(p)}</div></div>
    <h4 title="${p.name}">${p.name}</h4>
    <div class="pd-meta">${[p.category, p.brand].filter(Boolean).join(' · ') || 'Sem categoria'}</div>
    <div class="pd-codes">${[p.barcode, p.internal_code, p.sku].filter(Boolean).join(' · ') || '\u00a0'}</div>
    <div class="pd-price">${pdPrice(p, edit)}
      <span class="pd-mg ${p.belowcost ? 'red' : p.lowmargin ? 'amber' : 'green'}" title="Custo ${fmt.money(p.cost)}">${p.cost > 0 ? html`margem ${fmt.pct(p.margin_pct)}` : 'sem custo'}</span></div>
    ${p.wholesale_price != null ? html`<div class="pd-whole small">📦 ${fmt.money(p.wholesale_price)} a partir de ${fmt.num(p.wholesale_min_qty)} ${p.unit}</div>` : ''}
    <div class="pd-stock"><div class="row space small"><span>${p.kind === 'kit' ? 'Kits possíveis' : p.kind === 'group' ? 'Estoque (todas as variações)' : 'Estoque'}</span><b>${fmt.num(p.stock)} ${p.unit}</b></div>${pdStockMeter(p)}</div>
    <div class="pd-foot small">${pdTrend(p)}</div>
  </article>`;

  const row = (p) => html`<tr class="${st.sel.has(p.id) ? 'sel' : ''} ${p.active ? '' : 'off'}" data-id="${p.id}">
    ${edit ? html`<td class="pd-cktd"><input type="checkbox" data-ck="${p.id}" ${st.sel.has(p.id) ? raw('checked') : ''} aria-label="Selecionar"></td>` : ''}
    <td><div class="pd-lrow">${pdAvatar(p, 'sm')}<div><b>${p.name}</b> ${pdBadges(p)}<div class="small muted">${[p.category, p.barcode || p.internal_code || p.sku].filter(Boolean).join(' · ')}</div></div></div></td>
    <td class="num">${fmt.money(p.cost)}</td><td class="num">${pdPrice(p, edit, 'sm')}</td>
    <td class="num"><span class="pd-mg ${p.belowcost ? 'red' : p.lowmargin ? 'amber' : 'green'}">${p.cost > 0 ? fmt.pct(p.margin_pct) : '—'}</span></td>
    <td class="num" style="min-width:120px"><b class="${p.out ? 'red-t' : p.low ? 'amber-t' : ''}">${fmt.num(p.stock)} ${p.unit}</b>${pdStockMeter(p)}</td>
    <td class="num">${fmt.num(p.sold_30d)}</td><td class="num">${fmt.money(p.revenue_30d)}</td></tr>`;

  const render = () => {
    const r = filtered();
    const shown = r.slice(0, st.shown);
    const body = $('#pbody');
    if (!list.length) {
      mount(body, html`<div class="pd-empty"><div>📦</div><h3>Nenhum produto cadastrado ainda</h3><p>Cadastre um por um, pela câmera do celular, ou importe sua planilha do Excel de uma vez.</p>
        ${edit ? html`<button class="btn green" id="new2">${icon('plus')} Cadastrar primeiro produto</button>` : ''}</div>`);
      const n2 = $('#new2'); if (n2) n2.onclick = () => guard(() => productForm(null, { onSaved: reload }));
      return;
    }
    if (!r.length) { mount(body, html`<div class="pd-empty"><div>🔎</div><h3>Nenhum produto encontrado</h3><p>Tente outra busca ou limpe os filtros.</p><button class="btn ghost" id="clr">Limpar filtros</button></div>`); $('#clr').onclick = () => { st.q = ''; st.filter = 'all'; st.cat = ''; $('#pq').value = ''; drawFilters(); cats(); render(); }; return; }
    const allSel = r.length && r.every((p) => st.sel.has(p.id));
    mount(body, html`<div class="pd-count small muted">${r.length} produto(s)${edit ? html` · <a href="#" id="selall">${allSel ? 'desmarcar todos' : `selecionar os ${r.length}`}</a>` : ''}</div>
      ${st.view === 'grid' ? html`<div class="pd-grid">${shown.map(card)}</div>`
        : html`<div class="card pd-list"><div class="tablewrap"><table><thead><tr>${edit ? html`<th></th>` : ''}<th>Produto</th><th class="num">Custo</th><th class="num">Preço</th><th class="num">Margem</th><th class="num">Estoque</th><th class="num">Vend. 30d</th><th class="num">Fat. 30d</th></tr></thead><tbody>${shown.map(row)}</tbody></table></div></div>`}
      ${r.length > shown.length ? html`<div class="pd-more"><button class="btn ghost" id="more">Mostrar mais ${Math.min(48, r.length - shown.length)} de ${r.length - shown.length} restantes</button></div>` : ''}`);
    const more = $('#more'); if (more) more.onclick = () => { st.shown += 48; render(); };
    const sa = $('#selall'); if (sa) sa.onclick = (e) => { e.preventDefault(); if (allSel) r.forEach((p) => st.sel.delete(p.id)); else r.forEach((p) => st.sel.add(p.id)); render(); };
    $$('[data-ck]', body).forEach((c) => { c.onclick = (e) => e.stopPropagation(); c.onchange = () => { const id = Number(c.dataset.ck); if (c.checked) st.sel.add(id); else st.sel.delete(id); c.closest('[data-id]').classList.toggle('sel', c.checked); bulk(); }; });
    $$('.pd-ck', body).forEach((l) => l.onclick = (e) => e.stopPropagation());
    $$('[data-qp]', body).forEach((b) => b.onclick = (e) => { e.stopPropagation(); quickPrice(b, list.find((p) => p.id === Number(b.dataset.qp))); });
    $$('[data-id]', body).forEach((el) => {
      const open = () => openDetail(Number(el.dataset.id));
      el.onclick = open; el.onkeydown = (e) => { if (e.key === 'Enter') open(); };
    });
    pdImgs(body); bulk();
  };
  const openDetail = (id) => guard(() => pdDetail(list.find((p) => p.id === id), { edit, list, onChange: reload, open: openDetail }));

  const reload = async () => {
    const fresh = await GET('/store/products-overview');
    list.splice(0, list.length, ...pdEnrich(fresh.products));
    data.categories = fresh.categories; data.suppliers = fresh.suppliers;
    for (const id of [...st.sel]) if (!list.some((p) => p.id === id)) st.sel.delete(id);
    drawFilters(); cats(); render();
  };

  const quickPrice = (btn, p) => {
    if (!edit || btn.querySelector('input') || p.kind === 'group') return;
    const old = btn.innerHTML;
    btn.innerHTML = `<input type="number" step="0.01" min="0" value="${p.price.toFixed(2)}" aria-label="Novo preço">`;
    const inp = btn.querySelector('input'); inp.focus(); inp.select();
    inp.onclick = (e) => e.stopPropagation();
    let done = false;
    const finish = async (save) => {
      if (done) return; done = true;
      const v = Number(inp.value);
      if (!save || !(v >= 0) || v === p.price) { btn.innerHTML = old; return; }
      if (p.cost > 0 && v < p.cost && !(await confirmBox(`O novo preço (${fmt.money(v)}) fica abaixo do custo (${fmt.money(p.cost)}). Salvar mesmo assim?`, { danger: false }))) { btn.innerHTML = old; return; }
      await guard(async () => { await api('PATCH', `/store/products/${p.id}/quick`, { price: v }); toast(`${p.name}: preço alterado para ${fmt.money(v)}`, 'ok'); await reload(); });
    };
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
    inp.onblur = () => finish(true);
  };

  const bulk = () => {
    const el = $('#bulk');
    if (!edit || !st.sel.size) { el.hidden = true; return; }
    el.hidden = false;
    const ids = [...st.sel];
    const anyInactive = ids.some((id) => !list.find((p) => p.id === id)?.active);
    mount(el, html`<b>${ids.length} selecionado(s)</b>
      <button class="btn sm" data-b="price_pct">💲 Reajustar preço</button><button class="btn sm" data-b="margin">🎯 Definir margem</button>
      <button class="btn sm" data-b="category">🗂️ Categoria</button><button class="btn sm" data-b="min_stock">📉 Estoque mínimo</button>
      <button class="btn sm" data-b="ncm">🧾 NCM</button><button class="btn sm" data-b="labels">🏷️ Etiquetas</button>
      ${anyInactive ? html`<button class="btn sm" data-b="activate">Reativar</button>` : html`<button class="btn sm danger" data-b="deactivate">Desativar</button>`}
      <button class="btn sm ghost" data-b="clear">Limpar</button>`);
    $$('[data-b]', el).forEach((b) => b.onclick = () => guard(() => bulkAction(b.dataset.b, ids)));
  };

  const run = async (body, msg) => {
    const r = await POST('/store/products/bulk', body);
    toast(`${msg}: ${r.updated} produto(s)${r.skipped ? ` · ${r.skipped} sem custo informado foram ignorados` : ''}`, 'ok');
    st.sel.clear(); await reload();
  };
  const roundOpt = { name: 'rounding', label: 'Arredondar preço', type: 'select', empty: false, options: [['none', 'Não arredondar'], ['90', 'Terminar em ,90 (mais próximo)'], ['99', 'Terminar em ,99 (mais próximo)'], ['int', 'Valor inteiro']], col: 6 };
  const bulkAction = async (a, ids) => {
    const sel = list.filter((p) => ids.includes(p.id));
    const notGroup = ids.filter((id) => list.find((p) => p.id === id)?.kind !== 'group');
    if (a === 'clear') { st.sel.clear(); render(); return; }
    if (a === 'labels') return labelsDialog(notGroup);
    if (a === 'ncm') { if (!notGroup.length) throw new Error('Selecione produtos vendáveis (as variações, não o modelo da grade)'); return ncmDialog(notGroup, async () => { st.sel.clear(); await reload(); }); }
    if (a === 'activate' || a === 'deactivate') {
      if (await confirmBox(`${a === 'activate' ? 'Reativar' : 'Desativar'} ${ids.length} produto(s)?${a === 'deactivate' ? ' Eles saem do PDV, mas o histórico de vendas é mantido.' : ''}`, { danger: a === 'deactivate' })) await run({ ids, action: a }, a === 'activate' ? 'Reativados' : 'Desativados');
      return;
    }
    if (a === 'category') {
      return openForm({ title: `Categoria de ${ids.length} produto(s)`, size: 'sm', fields: [{ name: 'category_id', label: 'Nova categoria', type: 'select', options: [['', 'Sem categoria'], ...pfOpts(data.categories)], empty: false }, { name: 'new_category', label: 'ou criar nova categoria' }],
        onSubmit: async (v) => { let id = v.category_id ? Number(v.category_id) : null; if (v.new_category) id = (await POST('/store/categories', { name: v.new_category })).id; await run({ ids, action: 'category', value: id }, 'Categoria alterada'); } });
    }
    if (a === 'min_stock') return openForm({ title: `Estoque mínimo de ${ids.length} produto(s)`, size: 'sm', fields: [{ name: 'value', label: 'Estoque mínimo', type: 'number', required: true }], onSubmit: (v) => run({ ids, action: 'min_stock', value: Number(v.value) }, 'Estoque mínimo alterado') });
    const isPct = a === 'price_pct';
    const p = openForm({ title: isPct ? `Reajustar preço de ${ids.length} produto(s)` : `Definir margem de ${ids.length} produto(s)`, submitLabel: 'Aplicar',
      intro: isPct ? 'Use um número negativo para baixar o preço (ex.: -10 para 10% de desconto).' : 'O preço passa a ser calculado sobre o custo para atingir a margem escolhida. Produtos sem custo informado não mudam.',
      fields: [{ name: 'value', label: isPct ? 'Percentual (%)' : 'Margem desejada (%)', type: 'number', step: '0.1', required: true, col: 6 }, roundOpt, { type: 'section', label: 'Prévia' }],
      onSubmit: (v) => run({ ids, action: a, value: Number(v.value), rounding: v.rounding }, isPct ? 'Preços reajustados' : 'Margem aplicada') });
    const f = $('.modal-bg:last-child form');
    const prev = document.createElement('div'); prev.className = 'pd-prev'; f.querySelector('.sec').after(prev);
    const rp = (x, r) => { if (r === 'int') return Math.round(x); if (r === '90' || r === '99') { const c = r === '90' ? 0.9 : 0.99, b = Math.floor(x); return [b - 1 + c, b + c, b + 1 + c].filter((y) => y > 0).sort((p1, p2) => Math.abs(p1 - x) - Math.abs(p2 - x) || p2 - p1)[0]; } return Math.round(x * 100) / 100; };
    const upd = () => {
      const v = Number(f.value.value), r = f.rounding.value;
      if (!f.value.value) { mount(prev, html`<p class="small muted">Digite um valor para ver como ficam os preços.</p>`); return; }
      mount(prev, html`<table class="small"><tbody>${sel.slice(0, 6).map((x) => { const np = isPct ? rp(x.price * (1 + v / 100), r) : x.cost > 0 && v > 0 && v < 95 ? rp(x.cost / (1 - v / 100), r) : null; const m = np > 0 && x.cost > 0 ? ((np - x.cost) / np) * 100 : null;
        return html`<tr><td>${x.name}</td><td class="num muted">${fmt.money(x.price)}</td><td class="num">→ <b>${np == null ? 'sem custo' : fmt.money(np)}</b></td><td class="num ${m != null && m < 0 ? 'red-t' : ''}">${m == null ? '' : fmt.pct(m.toFixed(1))}</td></tr>`; })}</tbody></table>${sel.length > 6 ? html`<p class="small muted">e mais ${sel.length - 6} produto(s)…</p>` : ''}`);
    };
    f.value.oninput = upd; f.rounding.onchange = upd; upd();
    return p;
  };

  // eventos da barra
  $('#ps').value = st.sort;
  const setView = () => $$('.pd-view button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.view));
  setView();
  $$('.pd-view button').forEach((b) => b.onclick = () => { st.view = b.dataset.v; pdStore.set('view', st.view); setView(); render(); });
  let t; $('#pq').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; st.shown = 48; render(); }, 120); };
  const newWith = (code) => guard(async () => {
    return productForm(code ? { barcode: code } : null, { onSaved: reload, fresh: true });
  });
  $('#pqcam').onclick = async () => {
    const code = await scanBarcode(); if (!code) return;
    const hit = list.find((p) => p.barcode === code);
    if (hit) return openDetail(hit.id);
    if (edit && await confirmBox(`O código ${code} não está cadastrado. Cadastrar um produto novo com ele?`, { okLabel: 'Cadastrar', danger: false })) newWith(code);
    else { $('#pq').value = code; st.q = code; render(); }
  };
  $('#pf').onchange = (e) => { st.filter = e.target.value; st.cat = ''; st.shown = 48; drawFilters(); cats(); render(); };
  $('#ps').onchange = (e) => { st.sort = e.target.value; pdStore.set('sort', st.sort); render(); };
  $('#exp').onclick = () => download('/store/products-export.xlsx');
  $('#lbl').onclick = () => guard(() => labelsDialog(st.sel.size ? [...st.sel] : undefined));
  if (edit) {
    $('#new').onclick = () => newWith(null);
    $('#scannew').onclick = async () => { const code = await scanBarcode('Leia o código de barras do produto novo'); if (!code) return; const hit = list.find((p) => p.barcode === code); if (hit) { toast(`Já cadastrado: ${hit.name}`, ''); openDetail(hit.id); } else newWith(code); };
    $('#imp').onclick = () => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx';
      i.onchange = () => guard(async () => {
        const r = await api('POST', '/store/products-import', await i.files[0].arrayBuffer(), { raw: true });
        toast(`Importação: ${r.created} criados, ${r.updated} atualizados, ${r.errors.length} erros`, r.errors.length ? 'err' : 'ok');
        if (r.errors.length) modal({ title: 'Linhas com erro', body: html`<ul>${r.errors.map((e) => html`<li>Linha ${e.line}: ${e.error}</li>`)}</ul>` });
        await reload();
      });
      i.click();
    };
  }
  const keys = (e) => {
    if (!document.body.contains($('#pq'))) { document.removeEventListener('keydown', keys); return; }
    if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName) && !$('.modal-bg') && !$('.pd-drawer-bg')) { e.preventDefault(); $('#pq').focus(); }
  };
  document.addEventListener('keydown', keys);
  drawFilters(); cats(); render();
}, S);

// ---------- Detalhe do produto (painel lateral) ----------
const PD_KINDS = { in: 'Entrada', out: 'Saída', adjust: 'Ajuste', sale: 'Venda', sale_cancel: 'Venda cancelada', return: 'Devolução', transfer_in: 'Transferência recebida', transfer_out: 'Transferência enviada', inventory: 'Inventário' };
async function pdDetail(p, { edit, list, onChange, open }) {
  if (!p) return;
  const d = await GET(`/store/products/${p.id}/insights`);
  const t = d.totals;
  const parent = p.parent_id ? list.find((x) => x.id === p.parent_id) : null;
  $$('.pd-drawer-bg').forEach((x) => x.remove());
  const bg = document.createElement('div'); bg.className = 'pd-drawer-bg';
  const hist = d.price_history;
  const grp = p.kind === 'group';
  bg.innerHTML = toHtml(html`<aside class="pd-drawer" role="dialog" aria-modal="true" aria-label="${p.name}">
    <header>${pdAvatar(p, 'lg')}<div class="pd-dh"><div>${pdBadges(p)}</div><h2>${p.name}</h2><div class="small muted">${[p.category, p.brand].filter(Boolean).join(' · ') || 'Sem categoria'}${p.barcode ? ` · ${p.barcode}` : ''}</div>
      ${parent ? html`<a href="#" class="small" id="toparent">← variação de ${parent.name}</a>` : ''}</div>
      <button class="iconbtn" data-close aria-label="Fechar">${icon('x')}</button></header>
    <div class="pd-dbody">
      <div class="pd-dk">
        <div><small>Preço</small><b>${p.promoOn ? html`<s class="muted">${fmt.money(p.price)}</s> ${fmt.money(p.promo_price)}` : fmt.money(p.price)}</b></div><div><small>Custo${p.kind === 'kit' ? ' (soma do kit)' : ''}</small><b>${fmt.money(p.cost)}</b></div>
        <div><small>Margem</small><b class="${p.belowcost ? 'red-t' : p.lowmargin ? 'amber-t' : 'green-t'}">${p.cost > 0 ? fmt.pct(p.margin_pct) : '—'}</b></div>
        <div><small>${p.kind === 'kit' ? 'Kits possíveis' : 'Estoque total'}</small><b class="${p.out ? 'red-t' : p.low ? 'amber-t' : ''}">${fmt.num(p.stock)} ${p.unit}</b></div>
      </div>
      ${p.promo_price != null || p.wholesale_price != null ? html`<div class="pd-rules">
        ${p.promo_price != null ? html`<div class="${p.promoOn ? 'on' : ''}">🏷️ <b>Promoção ${fmt.money(p.promo_price)}</b> <span class="muted">${p.promo_start ? `de ${fmt.date(p.promo_start)} ` : ''}${p.promo_end ? `até ${fmt.date(p.promo_end)}` : '(sem data de fim)'}</span> ${p.promoOn ? html`<span class="badge green">valendo agora</span>` : p.promoSoon ? html`<span class="badge">agendada</span>` : html`<span class="badge gray">encerrada</span>`}</div>` : ''}
        ${p.wholesale_price != null ? html`<div class="on">📦 <b>Atacado ${fmt.money(p.wholesale_price)}</b> <span class="muted">a partir de ${fmt.num(p.wholesale_min_qty)} ${p.unit} na mesma venda</span></div>` : ''}</div>` : ''}

      ${grp ? html`<h3>Variações (${d.variants.length})</h3>
        ${d.variants.length ? html`<div class="pd-vars">${d.variants.map((v) => html`<button class="pd-var ${v.active ? '' : 'off'}" data-var="${v.id}"><span class="pd-vn">${v.name.startsWith(p.name) ? v.name.slice(p.name.length).trim() || v.name : v.name}</span>
          <span class="pd-vs ${Number(v.stock) <= 0 ? 'red-t' : Number(v.stock) <= Number(v.min_stock) ? 'amber-t' : ''}">${fmt.num(v.stock)} un</span><span class="pd-vp">${fmt.money(v.price)}</span>${v.barcode ? '' : html`<span class="badge amber" title="Sem código de barras">sem código</span>`}</button>`)}</div>` : html`<p class="small muted">Nenhuma variação criada ainda.</p>`}
        ${edit ? html`<button class="btn ghost sm" id="addvar">${icon('plus')} Adicionar variações</button>` : ''}` : ''}

      ${p.kind === 'kit' ? html`<h3>Composição do kit</h3><div class="pd-mov">${d.kit.map((k) => html`<div><span class="pd-mk">${fmt.num(k.quantity)}×</span><div><b>${k.name}</b><div class="small muted">custo ${fmt.money(Number(k.cost) * Number(k.quantity))} · estoque ${fmt.num(k.stock)} ${k.unit}</div></div></div>`)}</div>
        ${edit ? html`<button class="btn ghost sm" id="editkit">🎁 Editar composição</button>` : ''}` : ''}

      <h3>Vendas${grp ? ' (todas as variações, 30 dias)' : ' nos últimos 90 dias'}</h3>
      <div class="pd-dk">
        <div><small>Unidades</small><b>${fmt.num(grp ? p.sold_30d : t.qty)}</b></div><div><small>Faturamento</small><b>${fmt.money(grp ? p.revenue_30d : t.revenue)}</b></div>
        <div><small>Lucro bruto</small><b>${fmt.money(grp ? p.profit_30d : t.profit)}</b></div><div><small>Última venda</small><b>${(grp ? p.last_sale : t.last_sale) ? ago(grp ? p.last_sale : t.last_sale) : 'nenhuma'}</b></div>
      </div>
      ${!grp ? html`<div class="pd-chart"><canvas id="pdch"></canvas></div>
      ${p.stock > 0 && t.qty > 0 ? html`<p class="small muted">No ritmo dos últimos 90 dias, o estoque atual dura cerca de <b>${fmt.num(Math.round(p.stock / (t.qty / 90)), 0)} dia(s)</b>.</p>` : ''}` : ''}

      ${p.kind === 'simple' ? html`<h3>Estoque por loja</h3>
      <div class="pd-br">${d.stock.map((s) => { const mx = Math.max(...d.stock.map((x) => Number(x.quantity)), 1); return html`<div><span>${s.branch}</span><div class="pd-meter ${Number(s.quantity) <= 0 ? 'red' : Number(s.quantity) <= p.min_stock ? 'amber' : 'green'}"><i style="width:${Math.max(0, (Number(s.quantity) / mx) * 100).toFixed(1)}%"></i></div><b>${fmt.num(s.quantity)}</b></div>`; })}</div>
      ${d.lots.length ? html`<h3>Lotes em estoque</h3><div class="pd-lots">${d.lots.map((l) => { const dd = pdDays(l.expires_on); return html`<div class="${dd < 0 ? 'bad' : dd <= 30 ? 'warn' : ''}"><b>${fmt.date(l.expires_on)}</b><span>${l.lot ? `lote ${l.lot}` : 'sem nº de lote'} · ${l.branch}</span><span>${fmt.num(l.quantity)} ${p.unit}</span><em>${dd < 0 ? `vencido há ${-dd} dia(s)` : dd === 0 ? 'vence hoje' : `vence em ${dd} dia(s)`}</em></div>`; })}</div>
        <p class="small muted">Considera que os lotes mais antigos saem primeiro.</p>` : ''}` : ''}

      ${!grp ? html`<h3>Simular preço</h3>
      <div class="pd-sim">
        <label>Preço de venda <input type="number" id="sp" step="0.01" min="0" value="${p.price.toFixed(2)}"></label>
        <div class="pd-simr" id="simr"></div>
        ${p.cost > 0 ? html`<div class="pd-sugg">${[30, 40, 50].map((m) => html`<button class="btn sm ghost" data-m="${m}">Margem ${m}% → ${fmt.money(Math.round((p.cost / (1 - m / 100)) * 100) / 100)}</button>`)}</div>` : html`<p class="small muted">Informe o custo do produto para ver margem e sugestões de preço.</p>`}
        ${edit ? html`<button class="btn green" id="ap" disabled>Aplicar novo preço</button>` : ''}
      </div>` : ''}

      <h3>Histórico de preço e custo</h3>
      ${hist.length > 1 ? html`<div class="pd-chart sm"><canvas id="pdhist"></canvas></div>` : ''}
      ${hist.length ? html`<div class="pd-hist">${hist.slice(0, 12).map((h) => html`<div><span class="muted small">${fmt.dt(h.created_at)}</span>
        <span>${h.old_price == null ? html`preço <b>${fmt.money(h.new_price)}</b> · custo ${fmt.money(h.new_cost)}` : html`${Number(h.old_price) !== Number(h.new_price) ? html`preço <s>${fmt.money(h.old_price)}</s> → <b>${fmt.money(h.new_price)}</b> ` : ''}${Number(h.old_cost) !== Number(h.new_cost) ? html`custo <s>${fmt.money(h.old_cost)}</s> → <b>${fmt.money(h.new_cost)}</b>` : ''}`}</span>
        <span class="small muted">${h.source || ''}${h.user_name ? ` · ${h.user_name}` : ''}</span></div>`)}</div>` : html`<p class="small muted">Sem alterações registradas.</p>`}

      ${d.movements ? html`<h3>Últimas movimentações de estoque</h3>${d.movements.length ? html`<div class="pd-mov">${d.movements.map((m) => html`<div><span class="pd-mk ${Number(m.quantity) < 0 ? 'neg' : ''}">${Number(m.quantity) > 0 ? '+' : ''}${fmt.num(m.quantity)}</span><div><b>${PD_KINDS[m.kind] || m.kind}</b> <span class="muted">· ${m.branch}${m.user_name ? ` · ${m.user_name}` : ''}</span><div class="small muted">${fmt.dt(m.created_at)}${m.reference ? ` · ${m.reference}` : ''} · saldo ${fmt.num(m.balance_after)}</div></div></div>`)}</div>` : html`<p class="small muted">${p.kind === 'kit' ? 'O estoque do kit sai dos produtos que o compõem.' : grp ? 'O estoque fica em cada variação.' : 'Nenhuma movimentação registrada.'}</p>`}` : ''}
      ${p.description ? html`<h3>Descrição</h3><p class="small" style="white-space:pre-wrap">${p.description}</p>` : ''}
      <div class="pd-fiscal small muted">NCM ${p.ncm || '—'}${!p.ncm && edit && !grp ? html` <a href="#" id="ncmsug">💡 sugerir</a>` : ''} · CEST ${p.cest || '—'} · CFOP ${p.cfop || '—'}${p.supplier ? ` · fornecedor ${p.supplier}` : ''} · cadastrado em ${fmt.date(p.created_at)}</div>
    </div>
    <footer>${edit ? html`<button class="btn green" id="ed">${icon('gear')} Editar</button><button class="btn ghost" id="dup" title="Criar um produto parecido">⧉ Duplicar</button>` : ''}
      ${!grp ? html`<button class="btn ghost" id="lb">${icon('tag')} Etiqueta</button>` : ''}
      ${edit && p.kind === 'simple' && !p.parent_id ? html`<button class="btn ghost" id="more2">⋯ Mais</button>` : ''}
      ${edit ? (p.active ? html`<button class="btn ghost danger-t" id="off">Desativar</button>` : html`<button class="btn ghost" id="on">Reativar</button>`) : ''}</footer>
  </aside>`);
  document.body.appendChild(bg); pdImgs(bg);
  requestAnimationFrame(() => bg.classList.add('open'));
  const close = () => { bg.classList.remove('open'); setTimeout(() => bg.remove(), 200); document.removeEventListener('keydown', esc); window.removeEventListener('hashchange', close); };
  const esc = (e) => { if (e.key === 'Escape' && !$('.modal-bg')) close(); };
  document.addEventListener('keydown', esc); window.addEventListener('hashchange', close);
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  const after = async () => { close(); await onChange(); };
  if (!grp) chart($('#pdch', bg), 'bar', d.weeks.map((w) => fmt.date(w.week).slice(0, 5)), [{ label: 'Unidades vendidas por semana', data: d.weeks.map((w) => Number(w.qty)), borderRadius: 6, backgroundColor: '#13a36e' }],
    { options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${fmt.num(c.raw)} un · ${fmt.money(d.weeks[c.dataIndex].revenue)}` } } } } });
  if (hist.length > 1) {
    const hh = [...hist].reverse();
    chart($('#pdhist', bg), 'line', hh.map((h) => fmt.date(h.created_at).slice(0, 5)), [{ label: 'Preço', data: hh.map((h) => Number(h.new_price)), stepped: true, tension: 0, fill: false }, { label: 'Custo', data: hh.map((h) => Number(h.new_cost)), stepped: true, tension: 0, fill: false }], { money: true });
  }
  const sp = $('#sp', bg);
  if (sp) {
    const simr = $('#simr', bg), ap = $('#ap', bg);
    const sim = () => {
      const v = Number(sp.value) || 0;
      const m = v > 0 && p.cost > 0 ? ((v - p.cost) / v) * 100 : null;
      const mk = p.cost > 0 ? ((v - p.cost) / p.cost) * 100 : null;
      const est = t.qty > 0 ? (v - p.cost) * (t.qty / 3) : null;
      mount(simr, html`<div><small>Lucro por unidade</small><b class="${v - p.cost < 0 ? 'red-t' : ''}">${fmt.money(v - p.cost)}</b></div>
        <div><small>Margem</small><b class="${m != null && m < 0 ? 'red-t' : m != null && m < 20 ? 'amber-t' : 'green-t'}">${m == null ? '—' : fmt.pct(m.toFixed(1))}</b></div>
        <div><small>Markup</small><b>${mk == null ? '—' : fmt.pct(mk.toFixed(1))}</b></div>
        <div><small>Lucro/mês no ritmo atual</small><b>${est == null ? '—' : fmt.money(est)}</b></div>`);
      if (ap) ap.disabled = !(v >= 0) || Math.abs(v - p.price) < 0.005;
    };
    sp.oninput = sim; sim();
    $$('[data-m]', bg).forEach((b) => b.onclick = () => { sp.value = (Math.round((p.cost / (1 - Number(b.dataset.m) / 100)) * 100) / 100).toFixed(2); sim(); });
    if (ap) ap.onclick = () => guard(async () => {
      const v = Number(sp.value);
      if (p.cost > 0 && v < p.cost && !(await confirmBox(`O preço ${fmt.money(v)} fica abaixo do custo. Salvar mesmo assim?`, { danger: false }))) return;
      await api('PATCH', `/store/products/${p.id}/quick`, { price: v }); toast('Preço atualizado', 'ok'); await after();
    });
  }
  const on = (id, fn) => { const b = $('#' + id, bg); if (b) b.onclick = (e) => { e.preventDefault(); guard(fn); }; };
  on('toparent', () => open(parent.id));
  $$('[data-var]', bg).forEach((b) => b.onclick = () => open(Number(b.dataset.var)));
  on('addvar', () => variantsDialog(p, after));
  on('editkit', () => kitDialog(p, list, after));
  on('ncmsug', () => ncmDialog([p.id], after));
  on('lb', () => labelsDialog([p.id]));
  on('ed', () => { close(); return productForm(d.product, { onSaved: onChange }); });
  on('dup', () => { close(); return productForm(d.product, { dup: true, onSaved: onChange }); });
  on('more2', () => {
    const m = modal({ title: 'Transformar este produto', size: 'sm', body: html`<div class="pd-moreopts">
      <button class="btn ghost" id="mvar"><b>🎨 Criar variações (grade)</b><span>Tamanho, cor, numeração… cada combinação com estoque e código próprios.</span></button>
      <button class="btn ghost" id="mkit"><b>🎁 Transformar em kit / combo</b><span>Ex.: cesta básica. Ao vender, o estoque sai de cada item do kit.</span></button></div>
      ${p.stock !== 0 ? html`<p class="small muted">Para isso o estoque deste produto precisa estar zerado (hoje: ${fmt.num(p.stock)} ${p.unit}). Se preferir, crie a grade ou o kit em um produto novo.</p>` : ''}` });
    $('#mvar', m.body).onclick = () => { m.close(); variantsDialog(p, after); };
    $('#mkit', m.body).onclick = () => { m.close(); guard(() => kitDialog(p, list, after)); };
  });
  on('off', async () => { if (await confirmBox(`Desativar ${p.name}?${grp ? ' Todas as variações também serão desativadas.' : ''} Ele sai do PDV, mas o histórico é mantido.`)) { await DEL('/store/products/' + p.id); toast('Produto desativado', 'ok'); await after(); } });
  on('on', async () => { await POST('/store/products/bulk', { ids: [p.id], action: 'activate' }); toast('Produto reativado', 'ok'); await after(); });
}

// ---------------- SUGESTAO DE COMPRA ----------------
route('/loja/sugestao-compra', async (q) => {
  const page = layout('Sugestão de compra');
  const coverage = Number(q.coverage) || Number(pdStore.get('cov', 30)), lead = q.lead != null ? Number(q.lead) : Number(pdStore.get('lead', 7));
  const d = await GET('/store/purchase-suggestions' + qs({ coverage, lead }));
  const w = writable() && can('products.edit');
  const rows = d.rows.map((r) => ({ ...r, qty: r.suggested, on: true }));
  const m0 = new Map();
  for (const r of rows) { const k = r.supplier_id || 0; if (!m0.has(k)) m0.set(k, { supplier_id: r.supplier_id, supplier: r.supplier || 'Sem fornecedor definido', rows: [], pick: '' }); m0.get(k).rows.push(r); }
  const G = [...m0.values()].sort((a, b) => (a.supplier_id ? 0 : 1) - (b.supplier_id ? 0 : 1) || a.supplier.localeCompare(b.supplier, 'pt-BR'));
  mount(page, html`<div class="sg">
    <section class="pd-hero sg-hero"><div class="pd-hero-l"><span class="cr-pill">🛒 Compras inteligentes</span><h1>Sugestão de compra</h1>
      <p>Calculada pelo que cada produto vendeu nos últimos 30 dias, pelo estoque atual, pelo que já está pedido e pelos estoques mínimo e máximo.</p>
      <div class="sg-par"><label><span>Comprar para <b id="covv">${coverage}</b> dias</span><input type="range" id="cov" min="7" max="90" step="1" value="${coverage}"></label>
        <label><span>Prazo de entrega do fornecedor: <b id="leadv">${lead}</b> dias</span><input type="range" id="lead" min="0" max="30" step="1" value="${lead}"></label>
        <button class="btn lp-white" id="recalc">Recalcular</button></div></div>
      <div class="pd-hero-s">
        <div><small>Produtos a comprar</small><b>${rows.length}</b></div>
        <div><small>Urgentes</small><b>${rows.filter((r) => r.urgent).length}</b><em>no mínimo ou acabam antes da entrega</em></div>
        <div><small>Valor estimado</small><b id="sgtot">—</b><em>pelo custo atual</em></div>
        <div><small>Fornecedores</small><b>${G.filter((g) => g.supplier_id).length}</b></div>
      </div></section>
    ${!d.purchases_enabled ? html`<div class="banner warn">Seu plano não inclui o módulo de Compras: copie a lista e envie ao fornecedor. Para gerar pedidos de compra no sistema, faça upgrade do plano.</div>` : ''}
    ${!rows.length ? html`<div class="pd-empty"><div>✅</div><h3>Nada para comprar agora</h3><p>Pelo ritmo de vendas e pelos estoques mínimos, o estoque atual atende o período escolhido.</p></div>`
      : G.map((g, gi) => html`<div class="card sg-g" data-g="${gi}"><div class="sg-gh"><h3>${g.supplier_id ? html`🚚 ${g.supplier}` : html`❔ ${g.supplier}`}</h3>
        ${!g.supplier_id && d.suppliers.length && d.purchases_enabled ? html`<select data-sup="${gi}" aria-label="Fornecedor"><option value="">Escolha o fornecedor…</option>${d.suppliers.map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select>` : ''}</div>
        <div class="tablewrap"><table><thead><tr><th></th><th>Produto</th><th class="num">Estoque</th><th class="num">Vende/dia</th><th class="num">Dura</th><th class="num">Já pedido</th><th class="num">Comprar</th><th class="num">Custo un.</th><th class="num">Subtotal</th></tr></thead><tbody>
        ${g.rows.map((r) => { const k = rows.indexOf(r); return html`<tr class="${r.urgent ? 'urg' : ''}"><td><input type="checkbox" data-on="${k}" checked aria-label="Incluir"></td><td><b>${r.name}</b>${r.category ? html`<div class="small muted">${r.category}</div>` : ''}</td>
          <td class="num ${Number(r.stock) <= Number(r.min_stock) ? 'red-t' : ''}">${fmt.num(r.stock)} ${r.unit}</td><td class="num">${fmt.num(r.daily, 2)}</td>
          <td class="num">${r.days_left == null ? '—' : html`<span class="sg-days ${r.days_left <= lead ? 'red' : r.days_left <= lead + 7 ? 'amber' : ''}">${r.days_left} d</span>`}</td><td class="num">${Number(r.on_order) ? fmt.num(r.on_order) : '—'}</td>
          <td class="num"><input type="number" min="0" step="any" value="${r.qty}" data-q="${k}" class="sg-q" aria-label="Quantidade a comprar"></td><td class="num">${fmt.money(r.unit_cost)}</td><td class="num" data-sub="${k}"></td></tr>`; })}
        </tbody></table></div>
        <div class="sg-gf"><span>Total: <b data-gt="${gi}"></b></span><button class="btn ghost sm" data-copy="${gi}">📋 Copiar lista</button>${d.purchases_enabled && w ? html`<button class="btn green sm" data-po="${gi}">Gerar pedido de compra</button>` : ''}</div></div>`)}
  </div>`);
  const sums = () => {
    let all = 0;
    rows.forEach((r, k) => { const c = $(`[data-sub="${k}"]`); if (c) c.textContent = r.on ? fmt.money(r.qty * r.unit_cost) : '—'; });
    G.forEach((g, gi) => { const v = g.rows.filter((r) => r.on).reduce((t2, r) => t2 + r.qty * r.unit_cost, 0); all += v; const e = $(`[data-gt="${gi}"]`); if (e) e.textContent = fmt.money(v); });
    $('#sgtot').textContent = fmt.money(all);
  };
  sums();
  $$('[data-q]').forEach((i) => i.oninput = () => { rows[i.dataset.q].qty = Math.max(0, Number(i.value) || 0); sums(); });
  $$('[data-on]').forEach((i) => i.onchange = () => { rows[i.dataset.on].on = i.checked; i.closest('tr').classList.toggle('offrow', !i.checked); sums(); });
  $$('[data-sup]').forEach((s) => s.onchange = () => { G[s.dataset.sup].pick = s.value; });
  const cov = $('#cov'), ld = $('#lead');
  cov.oninput = () => { $('#covv').textContent = cov.value; }; ld.oninput = () => { $('#leadv').textContent = ld.value; };
  $('#recalc').onclick = () => { pdStore.set('cov', cov.value); pdStore.set('lead', ld.value); go('/loja/sugestao-compra' + qs({ coverage: cov.value, lead: ld.value })); };
  $$('[data-copy]').forEach((b) => b.onclick = () => guard(async () => {
    const g = G[b.dataset.copy];
    const txt = `Pedido de compra${App.state.me.company?.trade_name ? ` - ${App.state.me.company.trade_name}` : ''}\n${g.rows.filter((r) => r.on && r.qty > 0).map((r) => `• ${fmt.num(r.qty)} ${r.unit} - ${r.name}`).join('\n')}`;
    try { await navigator.clipboard.writeText(txt); toast('Lista copiada: cole no WhatsApp ou no e-mail do fornecedor', 'ok'); }
    catch { modal({ title: 'Lista para o fornecedor', body: html`<textarea rows="12" style="width:100%">${txt}</textarea>` }); }
  }));
  $$('[data-po]').forEach((b) => b.onclick = () => guard(async () => {
    const g = G[b.dataset.po];
    const sup = g.supplier_id || Number(g.pick);
    if (!sup) throw new Error('Escolha o fornecedor deste grupo');
    const items = g.rows.filter((r) => r.on && r.qty > 0).map((r) => ({ product_id: r.id, quantity: r.qty, unit_cost: r.unit_cost }));
    if (!items.length) throw new Error('Nenhum item marcado');
    if (!(await confirmBox(`Gerar pedido de compra com ${items.length} item(ns) para ${g.supplier_id ? g.supplier : d.suppliers.find((s) => s.id === sup)?.name}?`, { okLabel: 'Gerar pedido', danger: false }))) return;
    const r = await POST('/store/purchases', { supplier_id: sup, status: 'ordered', items });
    toast(`Pedido de compra nº ${r.id} criado. Ao receber a mercadoria, dê entrada em Compras.`, 'ok');
    go('/loja/compras');
  }));
}, { ...S, can: () => can('products.edit') || can('stock.view') });
