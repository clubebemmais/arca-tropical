/* Produtos: catalogo moderno e interativo (cards/lista, filtros inteligentes, detalhe, edicao rapida e acoes em lote) */
'use strict';
const PD_FILTERS = [
  ['all', 'Todos', ''], ['out', 'Sem estoque', 'red'], ['low', 'Estoque baixo', 'amber'], ['belowcost', 'Preço abaixo do custo', 'red'],
  ['lowmargin', 'Margem abaixo de 20%', 'amber'], ['stale', 'Parados há 60 dias', 'amber'], ['top', 'Curva A (mais faturam)', 'green'],
  ['nobarcode', 'Sem código de barras', ''], ['noncm', 'Sem NCM', ''], ['nophoto', 'Sem foto', ''], ['inactive', 'Inativos', ''],
];
const PD_SORTS = [['name', 'Nome (A–Z)'], ['sold', 'Mais vendidos (30 dias)'], ['revenue', 'Maior faturamento (30 dias)'], ['profit', 'Maior lucro (30 dias)'],
  ['margin_asc', 'Menor margem'], ['margin_desc', 'Maior margem'], ['stock_asc', 'Menor estoque'], ['price_desc', 'Maior preço'], ['newest', 'Cadastrados por último']];
const pdStore = { get: (k, d) => { try { return localStorage.getItem('arca.pd.' + k) || d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('arca.pd.' + k, v); } catch { /* sem storage */ } } };
const pdHue = (s) => { let h = 0; for (const ch of String(s || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const pdInitials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const pdImgs = (root) => $$('.pd-av img', root).forEach((i) => { const kill = () => i.remove(); if (i.complete && !i.naturalWidth) kill(); else i.onerror = kill; });
const pdSafeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : '');
function pdAvatar(p, size = '') {
  const url = pdSafeUrl(p.photo_url);
  const h = pdHue(p.category || p.name);
  return url ? html`<div class="pd-av ${size}"><img src="${url}" alt="" loading="lazy" referrerpolicy="no-referrer"><span>${pdInitials(p.name)}</span></div>`
    : html`<div class="pd-av ${size}" style="--h:${h}"><span>${pdInitials(p.name)}</span></div>`;
}

function pdEnrich(list) {
  const now = Date.now();
  const active = list.filter((p) => p.active);
  const total90 = active.reduce((t, p) => t + Number(p.revenue_90d), 0);
  let acc = 0;
  [...active].sort((a, b) => b.revenue_90d - a.revenue_90d).forEach((p) => {
    if (!(p.revenue_90d > 0)) return;
    acc += Number(p.revenue_90d);
    const share = total90 ? (acc - p.revenue_90d) / total90 : 1;
    p.abc = share < 0.8 ? 'A' : share < 0.95 ? 'B' : 'C';
  });
  for (const p of list) {
    p.stock = Number(p.stock); p.min_stock = Number(p.min_stock); p.price = Number(p.price); p.cost = Number(p.cost);
    p.out = p.stock <= 0;
    p.low = !p.out && p.stock <= p.min_stock;
    p.belowcost = p.cost > 0 && p.price < p.cost;
    p.lowmargin = p.cost > 0 && p.price > 0 && !p.belowcost && p.margin_pct < 20;
    const oldEnough = now - new Date(p.created_at).getTime() > 30 * 864e5;
    p.stale = p.stock > 0 && oldEnough && (!p.last_sale || now - new Date(p.last_sale).getTime() > 60 * 864e5);
    p.trend = p.sold_prev_30d > 0 ? ((p.sold_30d - p.sold_prev_30d) / p.sold_prev_30d) * 100 : p.sold_30d > 0 ? null : 0;
  }
  return list;
}
const pdMatch = {
  all: (p) => p.active, out: (p) => p.active && p.out, low: (p) => p.active && p.low, belowcost: (p) => p.active && p.belowcost, lowmargin: (p) => p.active && p.lowmargin,
  stale: (p) => p.active && p.stale, top: (p) => p.active && p.abc === 'A', nobarcode: (p) => p.active && !p.barcode, noncm: (p) => p.active && !p.ncm,
  nophoto: (p) => p.active && !pdSafeUrl(p.photo_url), inactive: (p) => !p.active,
};
const pdSorters = {
  name: (a, b) => a.name.localeCompare(b.name, 'pt-BR'), sold: (a, b) => b.sold_30d - a.sold_30d, revenue: (a, b) => b.revenue_30d - a.revenue_30d,
  profit: (a, b) => b.profit_30d - a.profit_30d, margin_asc: (a, b) => a.margin_pct - b.margin_pct, margin_desc: (a, b) => b.margin_pct - a.margin_pct,
  stock_asc: (a, b) => a.stock - b.stock, price_desc: (a, b) => b.price - a.price, newest: (a, b) => new Date(b.created_at) - new Date(a.created_at),
};
const pdNorm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function pdStockMeter(p) {
  const max = Number(p.max_stock) > 0 ? Number(p.max_stock) : Math.max(p.min_stock * 3, p.stock, 1);
  const w = Math.max(0, Math.min(100, (p.stock / max) * 100));
  const cls = p.out ? 'red' : p.low ? 'amber' : 'green';
  return html`<div class="pd-meter ${cls}" title="Mínimo ${fmt.num(p.min_stock)}${Number(p.max_stock) > 0 ? ` · máximo ${fmt.num(p.max_stock)}` : ''}"><i style="width:${w.toFixed(1)}%"></i>${p.min_stock > 0 ? html`<b style="left:${Math.min(100, (p.min_stock / max) * 100).toFixed(1)}%"></b>` : ''}</div>`;
}
function pdTrend(p) {
  if (!p.sold_30d && !p.sold_prev_30d) return html`<span class="muted">sem vendas em 30 dias</span>`;
  const t = p.trend == null ? html`<span class="pd-up">novo</span>` : p.trend > 0.5 ? html`<span class="pd-up">▲ ${fmt.num(p.trend, 0)}%</span>` : p.trend < -0.5 ? html`<span class="pd-down">▼ ${fmt.num(Math.abs(p.trend), 0)}%</span>` : '';
  return html`<span><b>${fmt.num(p.sold_30d)}</b> vendidos em 30 dias ${t}</span>`;
}
function pdBadges(p) {
  return html`${p.abc ? html`<span class="pd-abc ${p.abc}" title="Curva ABC (faturamento 90 dias): ${p.abc === 'A' ? 'produtos que somam 80% do faturamento' : p.abc === 'B' ? 'próximos 15% do faturamento' : 'últimos 5% do faturamento'}">${p.abc}</span>` : ''}
    ${!p.active ? html`<span class="badge gray">inativo</span>` : p.out ? html`<span class="badge red">sem estoque</span>` : p.low ? html`<span class="badge amber">estoque baixo</span>` : ''}
    ${p.belowcost ? html`<span class="badge red">abaixo do custo</span>` : ''}${p.stale ? html`<span class="badge amber">parado</span>` : ''}`;
}

route('/loja/produtos', async (q) => {
  const page = layout('Produtos');
  const edit = can('products.edit') && writable();
  const data = await GET('/store/products-overview');
  const list = pdEnrich(data.products);
  const st = { q: '', filter: q.low ? 'low' : q.inactive ? 'inactive' : 'all', cat: '', sort: pdStore.get('sort', 'name'), view: pdStore.get('view', 'grid'), shown: 48, sel: new Set() };
  const active = list.filter((p) => p.active);
  const stockCost = active.reduce((t, p) => t + Math.max(0, p.stock) * p.cost, 0);
  const stockPrice = active.reduce((t, p) => t + Math.max(0, p.stock) * p.price, 0);
  const withPrice = active.filter((p) => p.price > 0 && p.cost > 0);
  const avgMargin = withPrice.length ? withPrice.reduce((t, p) => t + Number(p.margin_pct), 0) / withPrice.length : null;
  const sold30 = active.reduce((t, p) => t + Number(p.revenue_30d), 0);
  const count = (k) => list.filter(pdMatch[k]).length;

  mount(page, html`<div class="pd">
    <section class="pd-hero"><div class="pd-hero-l"><span class="cr-pill">📦 Catálogo</span><h1>Seus produtos</h1>
      <p>${active.length} produto(s) ativo(s) em ${data.categories.length} categoria(s). Clique em um produto para ver vendas, estoque e simular preço.</p>
      <div class="pd-hero-a">${edit ? html`<button class="btn lg lp-white" id="new">${icon('plus')} Novo produto</button><button class="btn pd-glass" id="imp">${icon('upload')} Importar Excel</button>` : ''}
        <button class="btn pd-glass" id="exp">${icon('download')} Exportar</button><button class="btn pd-glass" id="lbl">${icon('tag')} Etiquetas</button></div></div>
      <div class="pd-hero-s">
        <div><small>Estoque a preço de custo</small><b>${fmt.money(stockCost)}</b></div>
        <div><small>Estoque a preço de venda</small><b>${fmt.money(stockPrice)}</b><em>lucro potencial ${fmt.money(stockPrice - stockCost)}</em></div>
        <div><small>Margem média</small><b>${avgMargin == null ? '—' : fmt.pct(avgMargin)}</b><em>produtos com custo informado</em></div>
        <div><small>Vendido em 30 dias</small><b>${fmt.money(sold30)}</b><em>produtos cadastrados</em></div>
      </div></section>
    <div class="pd-alerts">${[['out', '🚫', 'sem estoque'], ['low', '📉', 'com estoque baixo'], ['belowcost', '⚠️', 'vendidos abaixo do custo'], ['lowmargin', '💸', 'com margem abaixo de 20%'], ['stale', '🐢', 'parados há 60 dias'], ['nobarcode', '🏷️', 'sem código de barras'], ['noncm', '🧾', 'sem NCM (nota fiscal)']]
      .map(([k, ic, t]) => { const n = count(k); return n ? html`<button class="pd-alert ${PD_FILTERS.find((f) => f[0] === k)[2]}" data-f="${k}"><span>${ic}</span><b>${n}</b> ${t}</button>` : ''; })}
      ${!['out', 'low', 'belowcost', 'lowmargin', 'stale', 'nobarcode', 'noncm'].some((k) => count(k)) && active.length ? html`<div class="pd-alert green"><span>✅</span> Catálogo em ordem: nenhum alerta agora.</div>` : ''}</div>
    <div class="pd-bar">
      <div class="pd-search">${icon('funnel')}<input type="search" id="pq" placeholder="Buscar por nome, código, código de barras, marca…  ( / )" aria-label="Buscar produtos"></div>
      <select id="pf" aria-label="Filtro">${PD_FILTERS.map(([k, l]) => html`<option value="${k}">${l} (${count(k)})</option>`)}</select>
      <select id="ps" aria-label="Ordenar">${PD_SORTS.map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select>
      <div class="pd-view" role="group" aria-label="Modo de exibição"><button data-v="grid" title="Cartões">▦</button><button data-v="list" title="Lista">☰</button></div>
    </div>
    <div class="pd-cats" id="cats"></div>
    <div id="pbody"></div>
    <div class="pd-bulk" id="bulk" hidden></div>
  </div>`);

  const cats = () => {
    const base = list.filter(pdMatch[st.filter]);
    const n = (id) => base.filter((p) => String(p.category_id || '') === id).length;
    const items = [['', 'Todas', base.length], ...data.categories.map((c) => [String(c.id), c.name, n(String(c.id))]).filter((c) => c[2] > 0)];
    if (base.some((p) => !p.category_id)) items.push(['none', 'Sem categoria', base.filter((p) => !p.category_id).length]);
    mount($('#cats'), items.length > 2 ? items.map(([id, name, c]) => html`<button class="pd-chip ${st.cat === id ? 'on' : ''}" data-c="${id}" style="--h:${pdHue(name)}">${name} <span>${c}</span></button>`) : '');
    $$('[data-c]', $('#cats')).forEach((b) => b.onclick = () => { st.cat = b.dataset.c; st.shown = 48; cats(); render(); });
  };

  const filtered = () => {
    const n = pdNorm(st.q.trim());
    let r = list.filter(pdMatch[st.filter]);
    if (st.cat) r = r.filter((p) => (st.cat === 'none' ? !p.category_id : String(p.category_id) === st.cat));
    if (n) r = r.filter((p) => (p.barcode && p.barcode === st.q.trim()) || pdNorm([p.name, p.internal_code, p.barcode, p.sku, p.brand, p.category].join(' ')).includes(n));
    return r.sort(pdSorters[st.sort] || pdSorters.name);
  };

  const card = (p) => html`<article class="pd-card ${st.sel.has(p.id) ? 'sel' : ''} ${p.active ? '' : 'off'}" data-id="${p.id}" tabindex="0">
    ${edit ? html`<label class="pd-ck" title="Selecionar"><input type="checkbox" data-ck="${p.id}" ${st.sel.has(p.id) ? raw('checked') : ''}></label>` : ''}
    <div class="pd-top">${pdAvatar(p)}<div class="pd-bd">${pdBadges(p)}</div></div>
    <h4 title="${p.name}">${p.name}</h4>
    <div class="pd-meta">${[p.category, p.brand].filter(Boolean).join(' · ') || 'Sem categoria'}</div>
    <div class="pd-codes">${[p.barcode, p.internal_code, p.sku].filter(Boolean).join(' · ') || '\u00a0'}</div>
    <div class="pd-price"><button class="pd-pv" data-qp="${p.id}" ${edit ? '' : raw('disabled')} title="${edit ? 'Clique para alterar o preço' : ''}">${fmt.money(p.price)}</button>
      <span class="pd-mg ${p.belowcost ? 'red' : p.lowmargin ? 'amber' : 'green'}" title="Custo ${fmt.money(p.cost)}">${p.cost > 0 ? html`margem ${fmt.pct(p.margin_pct)}` : 'sem custo'}</span></div>
    <div class="pd-stock"><div class="row space small"><span>Estoque</span><b>${fmt.num(p.stock)} ${p.unit}</b></div>${pdStockMeter(p)}</div>
    <div class="pd-foot small">${pdTrend(p)}</div>
  </article>`;

  const row = (p) => html`<tr class="${st.sel.has(p.id) ? 'sel' : ''} ${p.active ? '' : 'off'}" data-id="${p.id}">
    ${edit ? html`<td class="pd-cktd"><input type="checkbox" data-ck="${p.id}" ${st.sel.has(p.id) ? raw('checked') : ''} aria-label="Selecionar"></td>` : ''}
    <td><div class="pd-lrow">${pdAvatar(p, 'sm')}<div><b>${p.name}</b> ${pdBadges(p)}<div class="small muted">${[p.category, p.barcode || p.internal_code || p.sku].filter(Boolean).join(' · ')}</div></div></div></td>
    <td class="num">${fmt.money(p.cost)}</td><td class="num"><button class="pd-pv sm" data-qp="${p.id}" ${edit ? '' : raw('disabled')}>${fmt.money(p.price)}</button></td>
    <td class="num"><span class="pd-mg ${p.belowcost ? 'red' : p.lowmargin ? 'amber' : 'green'}">${p.cost > 0 ? fmt.pct(p.margin_pct) : '—'}</span></td>
    <td class="num" style="min-width:120px"><b class="${p.out ? 'red-t' : p.low ? 'amber-t' : ''}">${fmt.num(p.stock)} ${p.unit}</b>${pdStockMeter(p)}</td>
    <td class="num">${fmt.num(p.sold_30d)}</td><td class="num">${fmt.money(p.revenue_30d)}</td></tr>`;

  const render = () => {
    const r = filtered();
    const shown = r.slice(0, st.shown);
    const body = $('#pbody');
    if (!list.length) {
      mount(body, html`<div class="pd-empty"><div>📦</div><h3>Nenhum produto cadastrado ainda</h3><p>Cadastre um por um ou importe sua planilha do Excel de uma vez.</p>
        ${edit ? html`<button class="btn green" id="new2">${icon('plus')} Cadastrar primeiro produto</button>` : ''}</div>`);
      const n2 = $('#new2'); if (n2) n2.onclick = () => guard(() => productForm());
      return;
    }
    if (!r.length) { mount(body, html`<div class="pd-empty"><div>🔎</div><h3>Nenhum produto encontrado</h3><p>Tente outra busca ou limpe os filtros.</p><button class="btn ghost" id="clr">Limpar filtros</button></div>`); $('#clr').onclick = () => { st.q = ''; st.filter = 'all'; st.cat = ''; $('#pq').value = ''; $('#pf').value = 'all'; cats(); render(); }; return; }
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
      const open = () => guard(() => pdDetail(list.find((p) => p.id === Number(el.dataset.id)), { edit, onChange: reload }));
      el.onclick = open; el.onkeydown = (e) => { if (e.key === 'Enter') open(); };
    });
    pdImgs(body); bulk();
  };

  const reload = async () => {
    const fresh = pdEnrich((await GET('/store/products-overview')).products);
    list.splice(0, list.length, ...fresh);
    for (const id of [...st.sel]) if (!list.some((p) => p.id === id)) st.sel.delete(id);
    $$('#pf option').forEach((o) => { o.textContent = `${PD_FILTERS.find((f) => f[0] === o.value)[1]} (${count(o.value)})`; });
    cats(); render();
  };

  const quickPrice = (btn, p) => {
    if (!edit || btn.querySelector('input')) return;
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
      <button class="btn sm" data-b="labels">🏷️ Etiquetas</button>
      ${anyInactive ? html`<button class="btn sm" data-b="activate">Reativar</button>` : html`<button class="btn sm danger" data-b="deactivate">Desativar</button>`}
      <button class="btn sm ghost" data-b="clear">Limpar</button>`);
    $$('[data-b]', el).forEach((b) => b.onclick = () => guard(() => bulkAction(b.dataset.b, ids)));
  };

  const run = async (body, msg) => {
    const r = await POST('/store/products/bulk', body);
    toast(`${msg}: ${r.updated} produto(s)${r.skipped ? ` · ${r.skipped} sem custo informado foram ignorados` : ''}`, 'ok');
    st.sel.clear(); await reload();
  };
  const roundOpt = { name: 'rounding', label: 'Arredondar preço', type: 'select', empty: false, options: [['none', 'Não arredondar'], ['90', 'Terminar em ,90'], ['99', 'Terminar em ,99'], ['int', 'Valor inteiro']], col: 6 };
  const bulkAction = async (a, ids) => {
    const sel = list.filter((p) => ids.includes(p.id));
    if (a === 'clear') { st.sel.clear(); render(); return; }
    if (a === 'labels') return labelsDialog(ids);
    if (a === 'activate' || a === 'deactivate') {
      if (await confirmBox(`${a === 'activate' ? 'Reativar' : 'Desativar'} ${ids.length} produto(s)?${a === 'deactivate' ? ' Eles saem do PDV, mas o histórico de vendas é mantido.' : ''}`, { danger: a === 'deactivate' })) await run({ ids, action: a }, a === 'activate' ? 'Reativados' : 'Desativados');
      return;
    }
    if (a === 'category') {
      return openForm({ title: `Categoria de ${ids.length} produto(s)`, size: 'sm', fields: [{ name: 'category_id', label: 'Nova categoria', type: 'select', options: [['', 'Sem categoria'], ...opts(data.categories)], empty: false }, { name: 'new_category', label: 'ou criar nova categoria' }],
        onSubmit: async (v) => { let id = v.category_id ? Number(v.category_id) : null; if (v.new_category) { id = (await POST('/store/categories', { name: v.new_category })).id; data.categories.push({ id, name: v.new_category }); } await run({ ids, action: 'category', value: id }, 'Categoria alterada'); } });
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
  $('#pf').value = st.filter; $('#ps').value = st.sort;
  const setView = () => $$('.pd-view button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.view));
  setView();
  $$('.pd-view button').forEach((b) => b.onclick = () => { st.view = b.dataset.v; pdStore.set('view', st.view); setView(); render(); });
  let t; $('#pq').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value; st.shown = 48; render(); }, 120); };
  $('#pf').onchange = (e) => { st.filter = e.target.value; st.cat = ''; st.shown = 48; cats(); render(); };
  $('#ps').onchange = (e) => { st.sort = e.target.value; pdStore.set('sort', st.sort); render(); };
  $$('[data-f]').forEach((b) => b.onclick = () => { st.filter = b.dataset.f; $('#pf').value = st.filter; st.cat = ''; cats(); render(); $('#pf').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  $('#exp').onclick = () => download('/store/products-export.xlsx');
  $('#lbl').onclick = () => guard(() => labelsDialog(st.sel.size ? [...st.sel] : undefined));
  if (edit) {
    $('#new').onclick = () => guard(() => productForm());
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
    if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName) && !$('.modal-bg')) { e.preventDefault(); $('#pq').focus(); }
  };
  document.addEventListener('keydown', keys);
  cats(); render();
}, S);

// ---------- Detalhe do produto (painel lateral) ----------
async function pdDetail(p, { edit, onChange }) {
  if (!p) return;
  const d = await GET(`/store/products/${p.id}/insights`);
  const t = d.totals;
  const bg = document.createElement('div'); bg.className = 'pd-drawer-bg';
  bg.innerHTML = toHtml(html`<aside class="pd-drawer" role="dialog" aria-modal="true" aria-label="${p.name}">
    <header>${pdAvatar(p, 'lg')}<div class="pd-dh"><div>${pdBadges(p)}</div><h2>${p.name}</h2><div class="small muted">${[p.category, p.brand].filter(Boolean).join(' · ') || 'Sem categoria'}${p.barcode ? ` · ${p.barcode}` : ''}</div></div>
      <button class="iconbtn" data-close aria-label="Fechar">${icon('x')}</button></header>
    <div class="pd-dbody">
      <div class="pd-dk">
        <div><small>Preço</small><b>${fmt.money(p.price)}</b></div><div><small>Custo</small><b>${fmt.money(p.cost)}</b></div>
        <div><small>Margem</small><b class="${p.belowcost ? 'red-t' : p.lowmargin ? 'amber-t' : 'green-t'}">${p.cost > 0 ? fmt.pct(p.margin_pct) : '—'}</b></div>
        <div><small>Estoque total</small><b class="${p.out ? 'red-t' : p.low ? 'amber-t' : ''}">${fmt.num(p.stock)} ${p.unit}</b></div>
      </div>
      <h3>Vendas nos últimos 90 dias</h3>
      <div class="pd-dk">
        <div><small>Unidades</small><b>${fmt.num(t.qty)}</b></div><div><small>Faturamento</small><b>${fmt.money(t.revenue)}</b></div>
        <div><small>Lucro bruto</small><b>${fmt.money(t.profit)}</b></div><div><small>Última venda</small><b>${t.last_sale ? ago(t.last_sale) : 'nenhuma'}</b></div>
      </div>
      <div class="pd-chart"><canvas id="pdch"></canvas></div>
      ${p.stock > 0 && t.qty > 0 ? html`<p class="small muted">No ritmo dos últimos 90 dias, o estoque atual dura cerca de <b>${fmt.num(Math.round(p.stock / (t.qty / 90)), 0)} dia(s)</b>.</p>` : ''}
      <h3>Estoque por loja</h3>
      <div class="pd-br">${d.stock.map((s) => { const mx = Math.max(...d.stock.map((x) => Number(x.quantity)), 1); return html`<div><span>${s.branch}</span><div class="pd-meter ${Number(s.quantity) <= 0 ? 'red' : Number(s.quantity) <= p.min_stock ? 'amber' : 'green'}"><i style="width:${Math.max(0, (Number(s.quantity) / mx) * 100).toFixed(1)}%"></i></div><b>${fmt.num(s.quantity)}</b></div>`; })}</div>
      <h3>Simular preço</h3>
      <div class="pd-sim">
        <label>Preço de venda <input type="number" id="sp" step="0.01" min="0" value="${p.price.toFixed(2)}"></label>
        <div class="pd-simr" id="simr"></div>
        ${p.cost > 0 ? html`<div class="pd-sugg">${[30, 40, 50].map((m) => html`<button class="btn sm ghost" data-m="${m}">Margem ${m}% → ${fmt.money(Math.round((p.cost / (1 - m / 100)) * 100) / 100)}</button>`)}</div>` : html`<p class="small muted">Informe o custo do produto para ver margem e sugestões de preço.</p>`}
        ${edit ? html`<button class="btn green" id="ap" disabled>Aplicar novo preço</button>` : ''}
      </div>
      ${d.movements ? html`<h3>Últimas movimentações de estoque</h3>${d.movements.length ? html`<div class="pd-mov">${d.movements.map((m) => html`<div><span class="pd-mk ${Number(m.quantity) < 0 ? 'neg' : ''}">${Number(m.quantity) > 0 ? '+' : ''}${fmt.num(m.quantity)}</span><div><b>${{ in: 'Entrada', out: 'Saída', adjust: 'Ajuste', sale: 'Venda', sale_cancel: 'Venda cancelada', return: 'Devolução', transfer_in: 'Transferência recebida', transfer_out: 'Transferência enviada', inventory: 'Inventário' }[m.kind] || m.kind}</b> <span class="muted">· ${m.branch}${m.user_name ? ` · ${m.user_name}` : ''}</span><div class="small muted">${fmt.dt(m.created_at)}${m.reference ? ` · ${m.reference}` : ''} · saldo ${fmt.num(m.balance_after)}</div></div></div>`)}</div>` : html`<p class="small muted">Nenhuma movimentação registrada.</p>`}` : ''}
      ${p.description ? html`<h3>Descrição</h3><p class="small" style="white-space:pre-wrap">${p.description}</p>` : ''}
      <div class="pd-fiscal small muted">NCM ${p.ncm || '—'} · CEST ${p.cest || '—'} · CFOP ${p.cfop || '—'} · cadastrado em ${fmt.date(p.created_at)}</div>
    </div>
    <footer>${edit ? html`<button class="btn green" id="ed">${icon('gear')} Editar cadastro</button>` : ''}
      <button class="btn ghost" id="lb">${icon('tag')} Etiqueta</button>
      ${can('stock.view') ? html`<a class="btn ghost" href="#/loja/estoque">${icon('boxes')} Estoque</a>` : ''}
      ${edit ? (p.active ? html`<button class="btn ghost danger-t" id="off">Desativar</button>` : html`<button class="btn ghost" id="on">Reativar</button>`) : ''}</footer>
  </aside>`);
  document.body.appendChild(bg); pdImgs(bg);
  requestAnimationFrame(() => bg.classList.add('open'));
  const close = () => { bg.classList.remove('open'); setTimeout(() => bg.remove(), 200); document.removeEventListener('keydown', esc); window.removeEventListener('hashchange', close); };
  const esc = (e) => { if (e.key === 'Escape' && !$('.modal-bg')) close(); };
  document.addEventListener('keydown', esc); window.addEventListener('hashchange', close);
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  chart($('#pdch', bg), 'bar', d.weeks.map((w) => fmt.date(w.week).slice(0, 5)), [{ label: 'Unidades vendidas por semana', data: d.weeks.map((w) => Number(w.qty)), borderRadius: 6, backgroundColor: '#13a36e' }],
    { options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${fmt.num(c.raw)} un · ${fmt.money(d.weeks[c.dataIndex].revenue)}` } } } } });
  const sp = $('#sp', bg), simr = $('#simr', bg), ap = $('#ap', bg);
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
    await api('PATCH', `/store/products/${p.id}/quick`, { price: v }); toast('Preço atualizado', 'ok'); close(); await onChange();
  });
  $('#lb', bg).onclick = () => guard(() => labelsDialog([p.id]));
  const ed = $('#ed', bg); if (ed) ed.onclick = () => { close(); guard(() => productForm(d.product)); };
  const off = $('#off', bg); if (off) off.onclick = () => guard(async () => { if (await confirmBox(`Desativar ${p.name}? Ele sai do PDV, mas o histórico é mantido.`)) { await DEL('/store/products/' + p.id); toast('Produto desativado', 'ok'); close(); await onChange(); } });
  const on = $('#on', bg); if (on) on.onclick = () => guard(async () => { await POST('/store/products/bulk', { ids: [p.id], action: 'activate' }); toast('Produto reativado', 'ok'); close(); await onChange(); });
}
