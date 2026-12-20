/* Area do cliente: visual moderno e interativo de Estoque, Vendas, Orcamentos, Funcionarios, Nota fiscal,
   Minha assinatura, Configuracoes e Suporte (mesma linguagem visual de Produtos e Credito). */
'use strict';
/** Cabecalho padrao: selo, titulo, texto, botoes e ate 4 indicadores. */
function pgHero({ pill, title, text, actions = '', stats = [], cls = '' }) {
  return html`<section class="pd-hero pg-hero ${cls}"><div class="pd-hero-l"><span class="cr-pill">${pill}</span><h1>${title}</h1>${text ? html`<p>${text}</p>` : ''}${actions ? html`<div class="pd-hero-a">${actions}</div>` : ''}</div>
    ${stats.length ? html`<div class="pd-hero-s">${stats.map(([k, v, em]) => html`<div><small>${k}</small><b>${v}</b>${em ? html`<em>${em}</em>` : ''}</div>`)}</div>` : ''}</section>`;
}
const pgChips = (id, list, on) => html`<div class="chips pg-chips" id="${id}">${list.map(([k, l, n]) => html`<button data-k="${k}" class="${k === on ? 'on' : ''}">${l}${n != null ? html` <span>${n}</span>` : ''}</button>`)}</div>`;
const pgBindChips = (id, fn) => $$(`#${id} button`).forEach((b) => b.onclick = () => { $$(`#${id} button`).forEach((x) => x.classList.toggle('on', x === b)); fn(b.dataset.k); });
const pgAv = (name) => html`<span class="pg-av" style="background:${appColor(name || '?')}">${(String(name || '?').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?').toUpperCase()}</span>`;
const pgMeter = (v, max, cls = '') => html`<div class="pd-meter ${cls}"><i style="width:${Math.max(0, Math.min(100, max > 0 ? (v / max) * 100 : 0)).toFixed(1)}%"></i></div>`;
const pgDays = (d) => Math.round((new Date(String(d).slice(0, 10) + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 864e5);

// ---------------- ESTOQUE ----------------
const MOVE_KINDS = { in: ['Entrada', 'green', '⬇️'], out: ['Saída', 'red', '⬆️'], adjust: ['Ajuste', 'amber', '⚖️'], sale: ['Venda', 'blue', '🛒'], sale_cancel: ['Venda cancelada', 'gray', '↩️'], return: ['Devolução', 'gray', '↩️'], transfer_in: ['Transf. recebida', 'blue', '🔁'], transfer_out: ['Transf. enviada', 'blue', '🔁'], inventory: ['Inventário', 'amber', '📋'] };
route('/loja/estoque', async (q) => {
  const page = layout('Estoque');
  const edit = can('products.edit') && writable();
  const [branches, products, stock, expiring] = await Promise.all([GET('/store/branches'), GET('/store/products'), GET('/store/stock'), GET('/store/stock/expiring')]);
  const simple = products.filter((p) => p.active && p.kind === 'simple');
  // por produto (somando as lojas)
  const byP = new Map();
  for (const r of stock) { const x = byP.get(r.product_id) || { ...r, quantity: 0 }; x.quantity += Number(r.quantity); byP.set(r.product_id, x); }
  const agg = [...byP.values()];
  const units = agg.reduce((t, r) => t + Math.max(0, r.quantity), 0);
  const value = agg.reduce((t, r) => t + Math.max(0, r.quantity) * Number(r.cost || 0), 0);
  const below = agg.filter((r) => Number(r.min_stock) > 0 && r.quantity <= Number(r.min_stock)).length;
  const zero = agg.filter((r) => r.quantity <= 0).length;
  const expSoon = expiring.filter((e) => pgDays(e.expires_on) <= 30).length;
  mount(page, html`<div class="pg">
    ${pgHero({ pill: '📦 Estoque', title: 'Controle de estoque', text: 'Entradas, saídas, inventário e transferências, com alerta de mínimo e de validade.',
      actions: html`<a class="btn pd-glass" href="#/loja/produtos">${icon('box')} Produtos</a>${can('products.edit') || can('stock.view') ? html`<a class="btn pd-glass" href="#/loja/sugestao-compra">🛒 Sugestão de compra</a>` : ''}`,
      stats: [['Unidades em estoque', fmt.num(units)], ['Valor a preço de custo', fmt.money(value)], ['Abaixo do mínimo', below, `${zero} zerado(s)`], ['Lotes vencendo (30 dias)', expSoon, expSoon ? 'confira a aba Validade' : 'nenhum']] })}
    ${edit ? html`<div class="pg-actions">
      <button class="pg-act green" data-k="in"><span>⬇️</span><b>Entrada</b><small>Chegou mercadoria</small></button>
      <button class="pg-act red" data-k="out"><span>⬆️</span><b>Saída</b><small>Perda, uso, avaria</small></button>
      <button class="pg-act amber" data-k="adjust"><span>⚖️</span><b>Ajuste</b><small>Corrigir para mais ou menos</small></button>
      <button class="pg-act blue" data-k="inventory"><span>📋</span><b>Inventário</b><small>Informar a contagem</small></button>
      ${branches.length > 1 ? html`<button class="pg-act purple" id="tr"><span>🔁</span><b>Transferir</b><small>Entre as suas lojas</small></button>` : ''}</div>` : ''}
    <div class="card pg-card" id="t"></div></div>`);
  const moveForm = (kind, productId) => openForm({ title: { in: '⬇️ Entrada de mercadorias', out: '⬆️ Saída de mercadorias', adjust: '⚖️ Ajuste de estoque (+/-)', inventory: '📋 Inventário (contagem)' }[kind], fields: [
    { name: 'product_id', label: 'Produto', type: 'select', options: opts(simple), required: true }, { name: 'branch_id', label: 'Loja', type: 'select', options: opts(branches), empty: false, col: 6 },
    { name: 'quantity', label: kind === 'inventory' ? 'Quantidade contada' : kind === 'adjust' ? 'Ajuste (use negativo para reduzir)' : 'Quantidade', type: 'number', required: true, col: 6 },
    ...(kind === 'in' ? [{ name: 'unit_cost', label: 'Custo unitário (atualiza o custo)', type: 'money', col: 4 }, { name: 'lot', label: 'Lote', col: 4 }, { name: 'expires_on', label: 'Validade', type: 'date', col: 4 }] : []),
    { name: 'reference', label: 'Observação / documento' }], values: { product_id: productId },
  onSubmit: async (v) => { v.product_id = Number(v.product_id); v.branch_id = Number(v.branch_id); const r = await POST('/store/stock/movements', { ...v, kind }); toast(`Saldo atual: ${fmt.num(r.balance)}`, 'ok'); renderRoute(); } });
  $$('.pg-act[data-k]').forEach((b) => b.onclick = () => moveForm(b.dataset.k));
  const tr = $('#tr'); if (tr) tr.onclick = () => openForm({ title: '🔁 Transferência entre lojas', fields: [{ name: 'product_id', label: 'Produto', type: 'select', options: opts(simple), required: true }, { name: 'from_branch_id', label: 'Origem', type: 'select', options: opts(branches), required: true, col: 6 }, { name: 'to_branch_id', label: 'Destino', type: 'select', options: opts(branches), required: true, col: 6 }, { name: 'quantity', label: 'Quantidade', type: 'number', required: true }],
    onSubmit: async (v) => { await POST('/store/stock/transfer', { product_id: Number(v.product_id), from_branch_id: Number(v.from_branch_id), to_branch_id: Number(v.to_branch_id), quantity: v.quantity }); toast('Transferência registrada', 'ok'); renderRoute(); } });

  tabs($('#t'), ['📊 Posição atual', '🔄 Movimentações', `⏳ Validade${expiring.length ? ` (${expiring.length})` : ''}`, '🐢 Produtos parados'], async (i, body) => {
    if (i === 0) {
      let f = q.f || 'all', br = '';
      const FL = [['all', 'Todos', stock.length], ['below', 'Abaixo do mínimo', stock.filter((r) => Number(r.min_stock) > 0 && Number(r.quantity) <= Number(r.min_stock)).length], ['zero', 'Zerados', stock.filter((r) => Number(r.quantity) <= 0).length], ['over', 'Acima do máximo', stock.filter((r) => r.max_stock != null && Number(r.max_stock) > 0 && Number(r.quantity) > Number(r.max_stock)).length]];
      mount(body, html`<div class="row space" style="gap:10px">${pgChips('stf', FL, f)}${edit ? html`<button class="btn ghost" id="stscan">📷 Ler código e contar</button><button class="btn ghost" id="stqc">🔁 Conferência rápida</button>` : ''}${branches.length > 1 ? html`<select id="stb"><option value="">Todas as lojas</option>${branches.map((b) => html`<option value="${b.id}">${b.name}</option>`)}</select>` : ''}</div><div id="stt"></div>`);
      const draw = () => {
        const rows = stock.filter((r) => (!br || String(r.branch_id) === br) && (f === 'all' || (f === 'below' ? Number(r.min_stock) > 0 && Number(r.quantity) <= Number(r.min_stock) : f === 'zero' ? Number(r.quantity) <= 0 : r.max_stock != null && Number(r.max_stock) > 0 && Number(r.quantity) > Number(r.max_stock))));
        dataTable($('#stt', body), { rows, empty: 'Nada neste filtro. 👍',
          columns: [{ key: 'name', label: 'Produto', fmt: (v, r) => html`<b>${v}</b><div class="small muted">${[r.barcode, r.sku].filter(Boolean).join(' · ')}</div>` }, ...(branches.length > 1 ? [{ key: 'branch', label: 'Loja' }] : []),
            { key: 'quantity', label: 'Quantidade', num: true, fmt: (v, r) => { const q2 = Number(v), mn = Number(r.min_stock), mx = Number(r.max_stock) > 0 ? Number(r.max_stock) : Math.max(mn * 3, q2, 1); const cls = q2 <= 0 ? 'red' : mn > 0 && q2 <= mn ? 'amber' : 'green'; return html`<b class="${cls === 'red' ? 'red-t' : cls === 'amber' ? 'amber-t' : ''}">${fmt.num(v)} ${r.unit || ''}</b>${pgMeter(q2, mx, cls)}`; } },
            { key: 'min_stock', label: 'Mínimo', num: true, fmt: fmt.num }, { key: 'max_stock', label: 'Máximo', num: true, fmt: fmt.num },
            { key: 'cost', label: 'Valor em estoque', num: true, fmt: (v, r) => fmt.money(Math.max(0, Number(r.quantity)) * Number(v || 0)) }],
          actions: edit ? (r) => [{ label: '⬇️ Entrada', cls: 'ghost sm', onClick: () => moveForm('in', r.product_id) }, { label: '📋 Contar', cls: 'ghost sm', onClick: () => moveForm('inventory', r.product_id) }] : null });
      };
      pgBindChips('stf', (k) => { f = k; draw(); });
      const qc = $('#stqc', body); if (qc) qc.onclick = () => apQuickCount(products.filter((x) => x.kind === 'simple' || !x.kind).map((x) => ({ ...x, stock: (stock.find((s) => s.product_id === x.id) || {}).quantity })), branches);
      const sc = $('#stscan', body); if (sc) sc.onclick = () => guard(async () => { const code = await scanBarcode('Aponte para o código de barras do produto'); if (!code) return; const p = products.find((x) => x.barcode === code || x.sku === code); if (!p) return toast(`Nenhum produto com o código ${code}`, 'err'); moveForm('inventory', p.id); });
      const sb = $('#stb', body); if (sb) sb.onchange = () => { br = sb.value; draw(); };
      draw();
    }
    if (i === 1) {
      const rows = await GET('/store/stock/movements');
      let k = 'all';
      const groups = { all: () => true, in: (r) => ['in', 'transfer_in', 'return', 'sale_cancel'].includes(r.kind), out: (r) => ['out', 'transfer_out'].includes(r.kind), sale: (r) => r.kind === 'sale', adjust: (r) => ['adjust', 'inventory'].includes(r.kind) };
      mount(body, html`${pgChips('mvf', [['all', 'Todas', rows.length], ['in', 'Entradas', rows.filter(groups.in).length], ['out', 'Saídas', rows.filter(groups.out).length], ['sale', 'Vendas', rows.filter(groups.sale).length], ['adjust', 'Ajustes e inventário', rows.filter(groups.adjust).length]], k)}<div id="mvt"></div>`);
      const draw = () => dataTable($('#mvt', body), { rows: rows.filter(groups[k]), columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'product', label: 'Produto', fmt: (v) => html`<b>${v}</b>` },
        { key: 'kind', label: 'Tipo', fmt: (v) => { const m = MOVE_KINDS[v] || [v, 'gray', '•']; return html`<span class="badge ${m[1]}">${m[2]} ${m[0]}</span>`; } },
        { key: 'quantity', label: 'Qtd', num: true, fmt: (v) => html`<b class="${Number(v) < 0 ? 'red-t' : 'green-t'}">${Number(v) > 0 ? '+' : ''}${fmt.num(v)}</b>` }, { key: 'balance_after', label: 'Saldo', num: true, fmt: fmt.num },
        ...(branches.length > 1 ? [{ key: 'branch', label: 'Loja' }] : []), { key: 'lot', label: 'Lote' }, { key: 'expires_on', label: 'Validade', fmt: fmt.date }, { key: 'reference', label: 'Referência' }, { key: 'user_name', label: 'Usuário' }] });
      pgBindChips('mvf', (x) => { k = x; draw(); }); draw();
    }
    if (i === 2) {
      mount(body, expiring.length ? html`<p class="small muted">Lotes que ainda estão no estoque (considerando que os mais antigos saem primeiro) e vencem em até 30 dias.</p><div class="pg-exp">${expiring.map((e) => { const d = pgDays(e.expires_on); return html`<div class="${d < 0 ? 'bad' : d <= 7 ? 'warn' : ''}"><div class="pg-expd"><b>${d < 0 ? -d : d}</b><small>${d < 0 ? 'dias vencido' : d === 0 ? 'vence hoje' : d === 1 ? 'dia' : 'dias'}</small></div>
        <div><b>${e.name}</b><div class="small muted">${e.lot ? `lote ${e.lot} · ` : ''}${e.branch} · validade ${fmt.date(e.expires_on)}</div></div><span class="pg-expq">${fmt.num(e.quantity)} un</span></div>`; })}</div>
        <p class="small">Dica: coloque os itens próximos do vencimento em promoção na tela de <a href="#/loja/produtos?f=expiring">Produtos</a>.</p>` : html`<div class="pd-empty"><div>✅</div><h3>Nenhum lote vencendo nos próximos 30 dias</h3><p>Ao dar entrada com lote e validade, os vencimentos aparecem aqui.</p></div>`);
    }
    if (i === 3) {
      const rows = await GET('/store/stock/stale?days=60');
      mount(body, html`<p class="small muted">Produtos com estoque e sem venda há mais de 60 dias: capital parado que pode virar promoção ou kit.</p><div id="stl"></div>`);
      dataTable($('#stl', body), { rows, empty: 'Nenhum produto parado há mais de 60 dias. 🎉', columns: [{ key: 'name', label: 'Produto', fmt: (v) => html`<b>${v}</b>` }, { key: 'quantity', label: 'Estoque', num: true, fmt: fmt.num }, { key: 'last_sale', label: 'Última venda', fmt: (v) => (v ? html`${fmt.date(v)} <span class="small muted">(${-pgDays(v)} dias)</span>` : html`<span class="badge amber">nunca vendido</span>`) }] });
    }
  }, q.tab ? Number(q.tab) : 0);
}, { ...S, can: () => can('stock.view') });

// ---------------- VENDAS ----------------
route('/loja/vendas', async (q) => {
  const page = layout('Vendas');
  const monthStart = today().slice(0, 8) + '01';
  const PER = [['today', 'Hoje', today(), today()], ['7', '7 dias', daysAgo(6), today()], ['30', '30 dias', daysAgo(29), today()], ['month', 'Este mês', monthStart, today()]];
  const from = q.from || daysAgo(29), to = q.to || today();
  const per = PER.find((p) => p[2] === from && p[3] === to)?.[0] || 'custom';
  const rows = await GET('/store/sales' + qs({ from, to }));
  const done = rows.filter((r) => r.status === 'completed');
  const total = done.reduce((t, r) => t + r.total, 0);
  let st = q.status || '';
  mount(page, html`<div class="pg">
    ${pgHero({ pill: '🧾 Vendas', title: 'Suas vendas', text: `De ${fmt.date(from)} a ${fmt.date(to)}. Clique numa venda para ver o comprovante, reenviar pelo WhatsApp, cancelar ou registrar devolução.`,
      actions: html`${can('sales.create') && writable() ? html`<a class="btn lg lp-white" href="#/loja/pdv">${icon('cart')} Nova venda</a>` : ''}${can('reports.view') ? html`<a class="btn pd-glass" href="#/loja/relatorios">${icon('chart')} Relatórios</a>` : ''}`,
      stats: [['Faturamento', fmt.money(total)], ['Vendas concluídas', done.length], ['Ticket médio', done.length ? fmt.money(total / done.length) : '—'], ['Descontos', fmt.money(done.reduce((t, r) => t + r.discount, 0)), `${rows.length - done.length} cancelada(s)/devolvida(s)`]] })}
    <div class="pg-filter card"><div class="pg-per">${PER.map(([k, l]) => html`<button data-p="${k}" class="${k === per ? 'on' : ''}">${l}</button>`)}</div>
      <div class="pg-range"><input type="date" id="from" value="${from}" aria-label="De"><span>até</span><input type="date" id="to" value="${to}" aria-label="Até"><button class="btn ghost sm" id="ap">Aplicar</button></div></div>
    ${done.length ? html`<div class="pg-charts"><div class="card"><h3>Faturamento por dia</h3><div class="chartbox"><canvas id="cday"></canvas></div></div><div class="card"><h3>Formas de pagamento</h3><div class="chartbox"><canvas id="cpay"></canvas></div><p class="small muted">Quantidade de vendas em que cada forma foi usada.</p></div></div>` : ''}
    ${pgChips('vst', [['', 'Todas', rows.length], ['completed', 'Concluídas', done.length], ['cancelled', 'Canceladas', rows.filter((r) => r.status === 'cancelled').length], ['returned', 'Devolvidas', rows.filter((r) => r.status === 'returned').length]], st)}
    <div class="card pg-card" id="t"></div></div>`);
  $$('.pg-per button').forEach((b) => b.onclick = () => { const p = PER.find((x) => x[0] === b.dataset.p); go('/loja/vendas' + qs({ from: p[2], to: p[3] })); });
  $('#ap').onclick = () => go('/loja/vendas' + qs({ from: $('#from').value, to: $('#to').value }));
  if (done.length) {
    const days = []; for (let d = new Date(from + 'T12:00:00'); d <= new Date(to + 'T12:00:00'); d.setDate(d.getDate() + 1)) days.push(localISO(d));
    const sum = Object.fromEntries(days.map((d) => [d, 0]));
    for (const r of done) { const k = localISO(new Date(r.created_at)); if (k in sum) sum[k] += r.total; }
    chart($('#cday'), days.length > 1 ? 'bar' : 'bar', days.map((d) => fmt.date(d).slice(0, 5)), [{ label: 'Faturamento', data: days.map((d) => Math.round(sum[d] * 100) / 100), borderRadius: 6 }], { money: true, options: { plugins: { legend: { display: false } } } });
    const pc = {}; for (const r of done) for (const m of String(r.methods || '').split(', ').filter(Boolean)) pc[m] = (pc[m] || 0) + 1;
    const ks = Object.keys(pc).sort((a, b) => pc[b] - pc[a]);
    chart($('#cpay'), 'doughnut', ks.map((k) => PAY_NAMES[k] || k), [{ data: ks.map((k) => pc[k]) }]);
  }
  const draw = () => dataTable($('#t'), {
    rows: rows.filter((r) => !st || r.status === st), onRow: (r) => guard(() => showSale(r.id)), empty: 'Nenhuma venda neste período.',
    columns: [{ key: 'id', label: '#', fmt: (v) => html`<b>#${v}</b>` }, { key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'customer', label: 'Cliente', fmt: (v) => (v ? html`<span class="row" style="gap:8px;flex-wrap:nowrap">${pgAv(v)}${v}</span>` : html`<span class="muted">Consumidor</span>`) },
      { key: 'seller', label: 'Vendedor' }, { key: 'methods', label: 'Pagamento', fmt: (v) => html`<span class="pg-pays">${String(v || '').split(', ').filter(Boolean).map((m) => html`<span class="pg-pay">${PAY_ICONS[m] || '💰'} ${PAY_NAMES[m] || m}</span>`)}</span>` },
      { key: 'discount', label: 'Desconto', num: true, fmt: (v) => (v ? fmt.money(v) : '—') }, { key: 'total', label: 'Total', num: true, fmt: (v) => html`<b>${fmt.money(v)}</b>` }, { key: 'status', label: 'Status', fmt: badge }],
  });
  pgBindChips('vst', (k) => { st = k; draw(); }); draw();
}, { ...S, can: () => can('sales.view') });

// ---------------- ORCAMENTOS ----------------
route('/loja/orcamentos', async () => {
  const page = layout('Orçamentos');
  const rows = await GET('/store/quotes');
  const grp = { open: rows.filter((r) => r.status === 'open' && !r.expired), expired: rows.filter((r) => r.status === 'open' && r.expired), converted: rows.filter((r) => r.status === 'converted'), cancelled: rows.filter((r) => r.status === 'cancelled') };
  const base = rows.length - grp.cancelled.length;
  const rate = base ? (grp.converted.length / base) * 100 : null;
  let f = '';
  const sumv = (l) => l.reduce((t, r) => t + r.total, 0);
  mount(page, html`<div class="pg">
    ${pgHero({ pill: '📝 Orçamentos', title: 'Orçamentos', text: 'Monte no PDV, envie pelo WhatsApp ou em PDF e converta em venda com um clique quando o cliente aprovar.',
      actions: writable() ? html`<a class="btn lg lp-white" href="#/loja/pdv?orcamento=1">${icon('plus')} Novo orçamento</a>` : '',
      stats: [['Em aberto', grp.open.length, fmt.money(sumv(grp.open))], ['Convertidos em venda', grp.converted.length, fmt.money(sumv(grp.converted))], ['Taxa de conversão', rate == null ? '—' : fmt.pct(rate.toFixed(1))], ['Expirados', grp.expired.length, grp.expired.length ? 'vale a pena ligar para o cliente' : '']] })}
    ${rows.length ? html`<div class="card pg-funnel"><h3>Funil dos orçamentos</h3><div class="pg-fbar">${[['open', 'Em aberto', 'amber'], ['expired', 'Expirados', 'red'], ['converted', 'Convertidos', 'green'], ['cancelled', 'Cancelados', 'gray']].map(([k, l, c]) => (grp[k].length ? html`<div class="${c}" style="flex:${grp[k].length}" title="${l}: ${grp[k].length}"><b>${grp[k].length}</b><span>${l}</span></div>` : ''))}</div></div>` : ''}
    ${pgChips('qf', [['', 'Todos', rows.length], ['open', 'Em aberto', grp.open.length], ['expired', 'Expirados', grp.expired.length], ['converted', 'Convertidos', grp.converted.length], ['cancelled', 'Cancelados', grp.cancelled.length]], f)}
    <div class="card pg-card" id="t"></div></div>`);
  const draw = () => dataTable($('#t'), {
    rows: f ? grp[f] : rows, onRow: (r) => guard(() => showQuote(r.id)), empty: rows.length ? 'Nenhum orçamento neste filtro.' : 'Nenhum orçamento ainda. Monte o carrinho no PDV e toque em "Orçamento".',
    columns: [{ key: 'id', label: 'Nº', fmt: (v) => html`<b>#${v}</b>` }, { key: 'created_at', label: 'Data', fmt: fmt.date }, { key: 'customer', label: 'Cliente', fmt: (v) => (v ? html`<span class="row" style="gap:8px;flex-wrap:nowrap">${pgAv(v)}${v}</span>` : '—') }, { key: 'items', label: 'Itens', num: true },
      { key: 'total', label: 'Total', num: true, fmt: (v) => html`<b>${fmt.money(v)}</b>` }, { key: 'valid_until', label: 'Validade', fmt: (v, r) => { if (r.status !== 'open') return fmt.date(v); const d = pgDays(v); return html`${fmt.date(v)} ${d < 0 ? html`<span class="badge red">expirado</span>` : d <= 2 ? html`<span class="badge amber">${d === 0 ? 'vence hoje' : `${d} dia(s)`}</span>` : ''}`; } },
      { key: 'status', label: 'Status', fmt: (v, r) => (v === 'converted' ? html`<span class="badge green">✓ Venda #${r.sale_id}</span>` : badge(v)) }, { key: 'seller', label: 'Vendedor' }],
    actions: (r) => [{ label: '💬 WhatsApp', cls: 'wa sm', show: Boolean(r.phone), onClick: () => guard(async () => { const qq = await GET('/store/quotes/' + r.id); openWa(qq.phone, quoteText(qq)); }) },
      { label: 'Converter →', cls: 'green sm', show: r.status === 'open' && writable() && can('sales.create'), onClick: () => guard(async () => convertQuote(await GET('/store/quotes/' + r.id))) }],
  });
  pgBindChips('qf', (k) => { f = k; draw(); }); draw();
}, { ...S, can: () => can('sales.create') });

// ---------------- FUNCIONARIOS ----------------
route('/loja/funcionarios', async () => {
  const page = layout('Funcionários e permissões');
  const rows = await GET('/store/staff');
  const w = writable();
  const roles = [['manager', 'Gerente'], ['cashier', 'Operador de caixa'], ['seller', 'Vendedor'], ['stockist', 'Estoquista'], ['finance', 'Financeiro']];
  const ROLE_IC = { owner: '👑', manager: '🧭', cashier: '💵', seller: '🛍️', stockist: '📦', finance: '📊' };
  const permOpts = Object.entries(PERM_NAMES).filter(([k]) => k !== 'staff.manage' || App.state.me.user.role === 'owner');
  const DEF = { manager: ['sales.view', 'sales.create', 'sales.discount', 'sales.cancel', 'products.edit', 'stock.view', 'reports.view', 'finance.view', 'hr.manage'], cashier: ['sales.create'], seller: ['sales.create', 'sales.view'], stockist: ['stock.view', 'products.edit'], finance: ['finance.view', 'reports.view', 'sales.view'] };
  const active = rows.filter((u) => u.status === 'active');
  const recent = rows.filter((u) => u.last_login_at && Date.now() - new Date(u.last_login_at) < 7 * 864e5).length;
  const max = App.state.me.company?.max_users;
  let f = '';
  const roleList = [...new Set(rows.map((u) => u.role))];
  mount(page, html`<div class="pg">
    ${pgHero({ pill: '👥 Equipe', title: 'Funcionários e permissões', text: 'Cada pessoa entra com o próprio login e vê só o que você liberar. Descontos e cancelamentos podem exigir a senha de um gerente.',
      actions: w ? html`<button class="btn lg lp-white" id="new">${icon('plus')} Novo funcionário</button>` : '',
      stats: [['Pessoas na equipe', rows.length, max ? `limite do plano: ${max}` : ''], ['Ativos', active.length], ['Acessaram nos últimos 7 dias', recent], ['Suspensos', rows.filter((u) => u.status !== 'active').length]] })}
    ${pgChips('sf', [['', 'Todos', rows.length], ...roleList.map((r) => [r, `${ROLE_IC[r] || ''} ${ROLE_NAMES[r] || r}`, rows.filter((u) => u.role === r).length])], f)}
    <div class="pg-staff" id="grid"></div></div>`);
  const draw = () => {
    const list = rows.filter((u) => !f || u.role === f);
    mount($('#grid'), list.map((u) => { const perms = u.role === 'owner' ? [] : (u.permissions || []);
      return html`<div class="pg-person ${u.status !== 'active' ? 'off' : ''}" data-id="${u.id}">
        <div class="row" style="gap:12px;flex-wrap:nowrap">${pgAv(u.name)}<div class="grow" style="min-width:0"><b>${u.name}</b>${u.id === App.state.me.user.id ? html` <span class="badge">você</span>` : ''}<div class="small muted pg-ell">${u.email}</div></div>
          <span class="pg-dot ${u.status === 'active' ? 'on' : ''}" title="${STATUS[u.status]?.[0] || u.status}"></span></div>
        <div class="pg-role">${ROLE_IC[u.role] || '👤'} ${ROLE_NAMES[u.role] || u.role}</div>
        <div class="pg-perms">${u.role === 'owner' ? html`<span class="badge green">Acesso total</span>` : perms.length ? perms.map((p) => html`<span>${PERM_NAMES[p] || p}</span>`) : html`<span class="muted">sem permissões extras</span>`}</div>
        <div class="small muted">Último acesso: ${u.last_login_at ? ago(u.last_login_at) : 'nunca entrou'}</div>
        ${w && u.role !== 'owner' ? html`<div class="pg-pa"><button class="btn ghost sm" data-a="perm">🔐 Permissões</button><button class="btn ghost sm" data-a="pwd">🔑 Nova senha</button>
          <button class="btn sm ${u.status === 'active' ? 'danger' : 'green'}" data-a="st">${u.status === 'active' ? 'Suspender' : 'Reativar'}</button></div>` : ''}</div>`; }));
    $$('.pg-person [data-a]').forEach((b) => b.onclick = () => {
      const u = rows.find((x) => String(x.id) === b.closest('[data-id]').dataset.id);
      if (b.dataset.a === 'perm') openForm({ title: `Permissões – ${u.name}`, fields: [{ name: 'role', label: 'Função', type: 'select', options: roles, empty: false }, { name: 'permissions', label: 'O que este funcionário pode fazer', type: 'checks', options: permOpts }], values: u, onSubmit: async (v) => { await PUT('/store/staff/' + u.id, v); toast('Permissões salvas', 'ok'); renderRoute(); } });
      if (b.dataset.a === 'st') guard(async () => { await PUT('/store/staff/' + u.id, { status: u.status === 'active' ? 'suspended' : 'active' }); toast(u.status === 'active' ? 'Acesso suspenso' : 'Acesso reativado', 'ok'); renderRoute(); });
      if (b.dataset.a === 'pwd') guard(async () => { if (await confirmBox(`Gerar senha temporária para ${u.name}?`, { danger: false })) { const r = await POST(`/store/staff/${u.id}/reset-password`); showSecret('Senha temporária', r.temporary_password); } });
    });
  };
  pgBindChips('sf', (k) => { f = k; draw(); }); draw();
  if (w) $('#new').onclick = () => {
    const p = openForm({ title: 'Novo funcionário', intro: html`<p class="muted small">Será gerada uma senha temporária; o funcionário troca no primeiro acesso.</p>`,
      fields: [{ name: 'name', label: 'Nome', required: true, col: 6 }, { name: 'email', label: 'E-mail (login)', type: 'email', required: true, col: 6 }, { name: 'role', label: 'Função', type: 'select', options: roles, required: true, col: 6 }, { name: 'permissions', label: 'Permissões', type: 'checks', options: permOpts }],
      values: { role: 'cashier', permissions: ['sales.create'] },
      onSubmit: async (v) => { const r = await POST('/store/staff', v); showSecret(`Senha temporária de ${r.name}`, r.temporary_password); renderRoute(); } });
    const fm = $('.modal-bg:last-child form'); fm.role.onchange = () => $$('input[name=permissions]', fm).forEach((c) => { c.checked = DEF[fm.role.value].includes(c.value); });
    return p;
  };
}, { ...S, can: () => can('staff.manage') });

// ---------------- NOTA FISCAL ----------------
route('/loja/fiscal', async () => {
  const page = layout('Nota fiscal');
  const f = await GET('/store/fiscal');
  const c = f.company;
  const done = f.checks.filter((x) => x.ok).length, tot = f.checks.length;
  const pct = tot ? Math.round((done / tot) * 100) : 0;
  const ro = App.state.me.user.role !== 'owner' || !writable();
  mount(page, html`<div class="pg">
    <section class="pd-hero pg-hero"><div class="pd-hero-l"><span class="cr-pill">🧾 Nota fiscal</span><h1>${f.ready ? 'Tudo pronto para emitir notas' : 'Prepare a emissão de NFC-e e NF-e'}</h1>
      <p>${f.ready ? 'Os requisitos estão completos.' : 'A emissão depende de um emissor homologado contratado, do certificado digital A1 da empresa e do CSC gerado na SEFAZ do seu estado. Enquanto isso, os comprovantes saem como "documento sem valor fiscal".'}</p>
      <div class="pd-hero-a">${f.app_status === 'active' ? html`<span class="badge green">Emissor ativo</span>` : f.app_status ? html`<span class="badge amber">Solicitação: ${STATUS[f.app_status]?.[0] || f.app_status}</span>` : App.state.me.user.role === 'owner' && writable() ? html`<button class="btn lg lp-white" id="req">Solicitar ativação do emissor</button>` : ''}
        ${f.products.missing_ncm > 0 ? html`<a class="btn pd-glass" href="#/loja/produtos?f=noncm">🧾 ${f.products.missing_ncm} produto(s) sem NCM</a>` : ''}</div></div>
      <div class="pg-ring" style="--p:${pct}"><div><b>${done}/${tot}</b><span>requisitos prontos</span></div></div></section>
    <div class="grid2"><div class="card"><h3>Checklist para emitir notas</h3><div class="pg-steps">${f.checks.map((x, i) => html`<div class="${x.ok ? 'ok' : ''}"><span>${x.ok ? '✓' : i + 1}</span><div>${x.label}</div></div>`)}</div>
      ${!f.app_status ? html`<p class="small muted" style="margin-top:12px">A equipe ARCA ajuda a contratar o emissor, instalar o certificado digital e configurar a SEFAZ. O emissor e o certificado são contratados em nome da sua empresa e têm custo à parte.</p>` : f.app_status !== 'active' ? html`<p class="small muted" style="margin-top:12px">A equipe ARCA entrará em contato para concluir a ativação.</p>` : ''}</div>
      <div class="card"><h3>Dados fiscais da empresa</h3><div id="ff"></div></div></div></div>`);
  const fields = [{ name: 'legal_name', label: 'Razão social', required: true, col: 8 }, { name: 'trade_name', label: 'Nome fantasia', required: true, col: 4 },
    { name: 'cnpj', label: 'CNPJ', col: 4 }, { name: 'state_registration', label: 'Inscrição estadual', col: 4 }, { name: 'city_registration', label: 'Inscrição municipal', col: 4 },
    { name: 'tax_regime', label: 'Regime tributário', type: 'select', options: [['Simples Nacional', 'Simples Nacional'], ['MEI', 'MEI'], ['Simples Nacional - excesso de sublimite', 'Simples – excesso de sublimite'], ['Lucro Presumido', 'Lucro Presumido'], ['Lucro Real', 'Lucro Real']], col: 6 }, { name: 'cnae', label: 'CNAE principal', col: 6 },
    { type: 'section', label: '📍 Endereço' }, { name: 'zip', label: 'CEP', col: 3 }, { name: 'street', label: 'Rua', col: 6 }, { name: 'number', label: 'Número', col: 3 }, { name: 'district', label: 'Bairro', col: 5 }, { name: 'city', label: 'Cidade', col: 5 }, { name: 'state', label: 'UF', col: 2 },
    { type: 'section', label: '⚙️ Configuração da NFC-e' }, { name: 'environment', label: 'Ambiente', type: 'select', options: [['homologacao', 'Homologação (testes)'], ['producao', 'Produção']], empty: false, col: 4 },
    { name: 'nfce_series', label: 'Série', col: 2 }, { name: 'csc_id', label: 'ID do CSC', col: 3 }, { name: 'default_cfop', label: 'CFOP padrão', col: 3 }];
  const form = document.createElement('form'); form.className = 'form';
  mount(form, html`${fields.map((x) => fieldHtml(x, { ...c, ...f.fiscal }[x.name]))}${ro ? html`<p class="small muted c12">Apenas o proprietário altera os dados fiscais.</p>` : html`<div class="c12"><button class="btn green" type="submit">Salvar dados fiscais</button></div>`}`);
  $('#ff').appendChild(form);
  if (ro) $$('input,select', form).forEach((i) => { i.disabled = true; });
  form.onsubmit = (e) => { e.preventDefault(); guard(async () => {
    const v = readForm(form, fields.map((x) => ({ ...x, keepEmpty: true })));
    const fiscal = { environment: v.environment, nfce_series: v.nfce_series || '1', csc_id: v.csc_id || '', ...(v.default_cfop ? { default_cfop: v.default_cfop } : {}) };
    ['environment', 'nfce_series', 'csc_id', 'default_cfop'].forEach((k) => delete v[k]);
    Object.keys(v).forEach((k) => { if (v[k] === '') v[k] = null; });
    await PUT('/store/fiscal', { ...v, fiscal }); toast('Dados fiscais salvos', 'ok'); renderRoute();
  }); };
  const rq = $('#req'); if (rq) rq.onclick = () => openForm({ title: 'Solicitar emissor de notas', size: 'sm', fields: [{ name: 'contact_name', label: 'Seu nome', required: true }, { name: 'contact_phone', label: 'WhatsApp para contato', required: true }, { name: 'notes', label: 'Observações (estado, volume de notas por mês…)', type: 'textarea' }],
    values: { contact_name: App.state.me.user.name }, submitLabel: 'Enviar solicitação', onSubmit: async (v) => { await POST(`/store/apps/${f.app_id}/request`, v); toast('Solicitação enviada! Entraremos em contato.', 'ok'); renderRoute(); } });
  { const fc = document.createElement('div'); page.appendChild(fc); guard(() => spFiscalCard(fc)); }
}, { ...S, roles: ['owner', 'manager', 'finance'] });

// ---------------- MINHA ASSINATURA ----------------
function invoiceModal(d, p, pay) {
  const dd = pgDays(p.due_date), open = ['pending', 'failed'].includes(p.status);
  const parts = d.payments.filter((x) => x.parent_id === p.id).sort((a, b) => a.installment_no - b.installment_no);
  const canSplit = open && d.split.enabled && p.kind !== 'split' && !['in_process', 'pending'].includes(p.gateway_status) && App.state.me.user.role === 'owner';
  const m = modal({ title: `Fatura nº ${p.id}`, size: 'sm', footer: true, body: html`
    <div class="row space"><div><b style="font-size:22px">${fmt.money(p.amount)}</b><div class="small muted">vencimento ${fmt.date(p.due_date)}${open && dd < 0 ? ` · vencida há ${-dd} dia(s)` : ''}</div></div>${badge(open && dd < 0 ? 'overdue' : p.status)}</div>
    ${p.kind === 'split' ? html`<div class="banner info small" style="margin:10px 0 0">Parcela ${p.installment_no} de ${p.installment_count} da fatura nº ${p.parent_id}.</div>` : ''}
    <table class="inv-items">${p.items.map((i) => html`<tr><td>${i.kind === 'loan' ? '💰 ' : i.kind === 'split_fee' ? '➕ ' : ''}${i.description}</td><td>${fmt.money(i.amount)}</td></tr>`)}
      <tr class="tot"><td>Total</td><td>${fmt.money(p.amount)}</td></tr></table>
    ${parts.length ? html`<h4 style="margin:4px 0 6px">Parcelamento</h4><div class="cr-insts">${parts.map((x) => html`<div class="cr-inst ${x.status === 'confirmed' ? 'paid' : ''}"><span class="n">${x.installment_no}</span><div class="grow"><b>${fmt.money(x.amount)}</b><small>vencimento ${fmt.date(x.due_date)}</small></div>${badge(x.status)}</div>`)}</div>` : ''}
    ${p.paid_at ? html`<p class="small muted">Paga em ${fmt.dt(p.paid_at)}${p.method ? ` · ${PAY_NAMES[p.method] || p.method}` : ''}</p>` : ''}
    <div id="splitbox"></div>` });
  mount(m.footer, html`<button class="btn ghost" id="ivp">🖨️ Imprimir</button><div class="grow"></div>${canSplit ? html`<button class="btn ghost" id="ivs">➗ Parcelar fatura</button>` : ''}${open && d.gateway_enabled ? html`<button class="btn ghost" id="ivg">💳 Cartão</button><button class="btn green" id="ivx">⚡ Pagar com Pix</button>` : ''}`);
  $('#ivp', m.footer).onclick = () => printHtml(raw(`<h2>Fatura nº ${p.id}</h2><p>${esc(App.state.me.company?.trade_name || '')}<br>Vencimento: ${fmt.date(p.due_date)} · Situação: ${(STATUS[p.status] || [p.status])[0]}</p>
    <table style="width:100%;border-collapse:collapse">${p.items.map((i) => `<tr><td style="padding:6px;border-bottom:1px solid #ddd">${esc(i.description)}</td><td style="padding:6px;border-bottom:1px solid #ddd;text-align:right">${fmt.money(i.amount)}</td></tr>`).join('')}
    <tr><td style="padding:6px"><b>Total</b></td><td style="padding:6px;text-align:right"><b>${fmt.money(p.amount)}</b></td></tr></table><p style="font-size:12px">ARCA TROPICAL SISTEMAS PRO</p>`), 'a4');
  const g = $('#ivg', m.footer); if (g) g.onclick = () => { m.close(); pay(p); };
  const gx = $('#ivx', m.footer); if (gx) gx.onclick = () => guard(async () => { m.close(); await invoicePix(p); });
  const sb = $('#ivs', m.footer); if (sb) sb.onclick = () => {
    const sp = d.split; let n = 2;
    const opts = []; for (let k = 2; k <= sp.max; k++) opts.push(k);
    const fee = Math.round(p.amount * sp.fee_pct) / 100;
    const render = () => {
      const pl = invSplitPlan(Number(p.amount), n, sp.interest_month, fee);
      const first = p.due_date > today() ? p.due_date : today();
      const dates = Array.from({ length: n }, (_, i) => { const [y, mo, da] = first.split('-').map(Number); const x = new Date(y, mo - 1 + i, 1); const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate(); x.setDate(Math.min(da, last)); return localISO(x); });
      mount($('#splitbox', m.body), html`<h4 style="margin:10px 0 4px">Em quantas vezes?</h4>
        <div class="inv-split">${opts.map((k) => { const q = invSplitPlan(Number(p.amount), k, sp.interest_month, fee); const ok = Math.min(...q.parts.map((x) => x.amount)) >= sp.min_part; return html`<button data-n="${k}" class="${k === n ? 'on' : ''}" ${ok ? '' : raw('disabled')}><small>${k}x de</small><b>${fmt.money(q.parts[1].amount)}</b><small>${ok ? `total ${fmt.money(q.total)}` : `mínimo ${fmt.money(sp.min_part)} por parcela`}</small></button>`; })}</div>
        <div class="inv-plan">${pl.parts.map((x, i) => html`<div><span>${i + 1}ª</span><b>${fmt.money(x.amount)}</b><small>${fmt.date(dates[i])}${x.interest ? ` · juros ${fmt.money(x.interest)}` : ' · sem juros'}</small></div>`)}</div>
        <div class="cr-lines"><div><span>Valor da fatura</span><b>${fmt.money(p.amount)}</b></div><div><span>Juros (${String(sp.interest_month).replace('.', ',')}% ao mês)</span><b>${fmt.money(pl.interest)}</b></div>${fee ? html`<div><span>Taxa</span><b>${fmt.money(fee)}</b></div>` : ''}<div><span>Total parcelado</span><b>${fmt.money(pl.total)}</b></div></div>
        <p class="small muted">A 1ª parcela vence ${first === today() ? 'hoje' : `em ${fmt.date(first)}`} e não tem juros; as demais vencem todo mês. Ao pagar a 1ª, o plano ${p.kind === 'subscription' ? 'é renovado normalmente' : 'continua em dia'}. A fatura original fica como "parcelada"${p.items.some((i) => i.kind === 'loan') ? ' e as parcelas do crédito incluídas nela são dadas como pagas quando a última parte for paga' : ''}.</p>
        <button class="btn green" id="ivsc">Confirmar parcelamento em ${n}x</button>`);
      $$('[data-n]', m.body).forEach((b) => b.onclick = () => { n = Number(b.dataset.n); render(); });
      $('#ivsc', m.body).onclick = () => guard(async () => { await POST(`/store/subscription/payments/${p.id}/split`, { parts: n }); m.close(); toast(`Fatura parcelada em ${n}x`, 'ok'); renderRoute(); });
    };
    const firstOk = opts.find((k) => Math.min(...invSplitPlan(Number(p.amount), k, sp.interest_month, fee).parts.map((x) => x.amount)) >= sp.min_part);
    if (!firstOk) { mount($('#splitbox', m.body), html`<div class="banner warn small">O valor desta fatura é pequeno demais para parcelar (cada parcela precisa ter pelo menos ${fmt.money(sp.min_part)}).</div>`); sb.remove(); return; }
    n = firstOk;
    sb.remove(); render();
  };
}
/** Mesma conta do servidor: parcelas iguais (Price), 1a parcela na hora e sem juros. */
function invSplitPlan(amount, n, ratePct, fee = 0) {
  const r2 = (v) => Math.round(v * 100) / 100, i = ratePct / 100;
  const each = r2(i > 0 ? amount * i / ((1 - Math.pow(1 + i, -n)) * (1 + i)) : amount / n);
  const parts = []; let bal = amount, accP = 0;
  for (let k = 1; k <= n; k++) {
    const interest = k === 1 ? 0 : r2(bal * i);
    const principal = k === n ? r2(amount - accP) : r2(each - interest);
    const value = k === n ? r2(principal + interest) : each;
    accP = r2(accP + principal); bal = r2(bal - principal);
    parts.push({ principal, interest, amount: r2(value + (k === 1 ? fee : 0)) });
  }
  return { parts, total: r2(parts.reduce((t, x) => t + x.amount, 0)), interest: r2(parts.reduce((t, x) => t + x.interest, 0)) };
}
/** Pix da fatura: QR Code e copia-e-cola, com baixa automatica (acompanha a confirmacao). */
async function invoicePix(p) {
  const r = await POST(`/store/subscription/payments/${p.id}/pix`);
  const m = modal({ title: `Pix · fatura nº ${p.id}`, size: 'sm', body: html`<div class="pix-box">
    <div class="pix-amt">${fmt.money(r.amount)}</div>${r.qr_code_base64 ? html`<img alt="QR Code Pix" src="data:image/png;base64,${r.qr_code_base64}">` : ''}
    <p class="small">Abra o app do seu banco, escolha <b>Pix → Pagar com QR Code</b> ou use o <b>Pix copia e cola</b>:</p>
    <textarea readonly rows="3" id="pixc">${r.qr_code}</textarea><button class="btn green" id="pixcp">📋 Copiar código Pix</button>
    <div class="pix-wait" id="pixw"><span class="spin"></span> Aguardando o pagamento… a confirmação é automática.</div>
    <p class="small muted">Código válido até ${fmt.dt(r.expires_at)}.</p></div>` });
  $('#pixcp', m.body).onclick = () => navigator.clipboard.writeText(r.qr_code).then(() => toast('Código Pix copiado', 'ok'));
  let alive = true; const close = m.close; m.close = () => { alive = false; close(); };
  const poll = async () => {
    if (!alive || !document.body.contains(m.body)) return;
    try {
      const st = await GET(`/store/subscription/payments/${p.id}/status`);
      if (st.status === 'confirmed') { mount($('#pixw', m.body), html`<b class="ptpos">✓ Pagamento confirmado! Obrigado.</b>`); toast('Fatura paga ✓', 'ok'); setTimeout(() => { m.close(); renderRoute(); }, 1800); return; }
    } catch { /* tenta de novo */ }
    setTimeout(poll, 5000);
  };
  setTimeout(poll, 5000);
}

route('/loja/assinatura', async (q) => {
  const page = layout('Minha assinatura');
  const d = await GET('/store/subscription');
  const s = d.subscription;
  const pending = d.payments.filter((p) => ['pending', 'failed'].includes(p.status)).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
  const next = pending[0];
  const due = s ? pgDays(s.current_period_end) : null;
  const pay = (p) => guard(async () => { toast('Abrindo o pagamento seguro do Mercado Pago…'); const r = await POST(`/store/subscription/payments/${p.id}/checkout`); window.location.href = r.url; });
  const mods = Object.keys(MODULE_NAMES);
  const owner0 = App.state.me.user.role === 'owner';
  mount(page, html`<div class="pg">
    ${s ? pgHero({ pill: '⭐ Minha assinatura', title: `Plano ${s.plan}`, text: html`${badge(s.status)} ${CYCLES[s.billing_cycle] || ''} · <b>${fmt.money(s.price - s.discount)}</b>${s.discount ? html` <span class="small">(desconto de ${fmt.money(s.discount)})</span>` : ''}`,
      actions: html`${next && d.gateway_enabled ? html`<button class="btn lg lp-white" id="paynow">⚡ Pagar ${fmt.money(next.amount)} com Pix</button><button class="btn pd-glass" id="paycard">💳 Pagar com cartão</button>` : ''}<a class="btn pd-glass" href="#/loja/suporte">💬 Mudar de plano ou tirar dúvidas</a>`,
      stats: [['Próximo vencimento', fmt.date(s.current_period_end), due == null ? '' : due < 0 ? `vencido há ${-due} dia(s)` : due === 0 ? 'vence hoje' : `em ${due} dia(s)`], ['Usuários', `${d.usage.users} de ${s.max_users}`], ['Lojas', `${d.usage.branches} de ${s.max_branches}`], ['Faturas em aberto', pending.length, pending.length ? fmt.money(pending.reduce((t, p) => t + Number(p.amount), 0)) : 'tudo em dia ✓']] })
      : App.state.me.company?.is_demo ? pgHero({ pill: '⭐ Minha assinatura', title: 'Loja de demonstração', text: 'Aqui você acompanha o plano, o uso e as faturas. Crie sua conta grátis para escolher um plano e testar 7 dias sem pagar nada.', actions: html`<a class="btn lg lp-white" href="#/cadastro">Criar minha conta grátis</a><a class="btn pd-glass" href="#/planos">Ver planos</a>` })
      : pgHero({ pill: '⭐ Minha assinatura', title: 'Nenhuma assinatura ativa', text: 'Fale com o suporte para escolher ou reativar um plano. Seus dados continuam guardados.', actions: html`<a class="btn lg lp-white" href="#/loja/suporte">Falar com o suporte</a>` })}
    ${d.gateway_enabled ? html`<div class="banner ok">Pague por <b>Pix</b> (QR Code aqui mesmo) ou <b>cartão de crédito</b> pelo Mercado Pago. A baixa é automática: a fatura fica paga e o acesso é liberado na hora.</div>`
      : html`<div class="banner warn">Pagamento online indisponível no momento. Pague pelos canais informados pelo suporte; a confirmação reativa o acesso automaticamente.</div>`}
    ${s ? html`<div class="grid2"><div class="card"><h3>Uso do plano</h3>
        <div class="pg-use"><div class="row space"><span>👤 Usuários</span><b>${d.usage.users} de ${s.max_users}</b></div>${pgMeter(d.usage.users, s.max_users, d.usage.users >= s.max_users ? 'amber' : 'green')}</div>
        <div class="pg-use"><div class="row space"><span>🏬 Lojas</span><b>${d.usage.branches} de ${s.max_branches}</b></div>${pgMeter(d.usage.branches, s.max_branches, d.usage.branches >= s.max_branches ? 'amber' : 'green')}</div>
        ${d.usage.users >= s.max_users || d.usage.branches >= s.max_branches ? html`<p class="small muted">Você chegou ao limite do plano. Para crescer, fale com o suporte sobre um plano maior.</p>` : ''}</div>
      <div class="card"><h3>O que está incluído</h3><div class="pg-mods">${mods.map((m) => html`<span class="${(s.modules || []).includes(m) ? 'on' : ''}">${(s.modules || []).includes(m) ? '✓' : '–'} ${MODULE_NAMES[m]}</span>`)}</div></div></div>` : ''}
    <div class="card"><div class="row space"><h3 style="margin:0">🧾 Faturas</h3>${d.split.enabled ? html`<span class="small muted">Toque numa fatura para ver o que está incluído${owner0 ? ' ou parcelar' : ''}</span>` : ''}</div>
      ${d.payments.length ? html`<div class="pg-bills" style="margin-top:10px">${d.payments.map((p) => { const dd = pgDays(p.due_date); const st = ['pending', 'failed'].includes(p.status) && dd < 0 ? 'overdue' : p.status; const loan = p.items.filter((i) => i.kind === 'loan'); return html`<div class="pg-bill ${st}" data-inv="${p.id}">
        <div class="pg-bd"><b>${fmt.date(p.due_date).slice(0, 5)}</b><small>${String(p.due_date).slice(0, 4)}</small></div>
        <div class="grow"><b>Fatura nº ${p.id} · ${fmt.money(p.amount)}</b><div class="small muted">${p.status === 'split' ? `parcelada em ${d.payments.filter((x) => x.parent_id === p.id).length}x` : p.paid_at ? `paga em ${fmt.dt(p.paid_at)}` : st === 'overdue' ? `vencida há ${-dd} dia(s)` : `vence em ${fmt.date(p.due_date)}`}${p.method ? ` · ${PAY_NAMES[p.method] || p.method}` : ''}${['in_process', 'pending'].includes(p.gateway_status) ? ' · aguardando compensação' : ''}</div>
          <div class="pg-tags">${p.kind === 'split' ? html`<span class="part">Parcela ${p.installment_no}/${p.installment_count} da fatura nº ${p.parent_id}</span>` : ''}${p.items.some((i) => i.kind === 'plan') ? html`<span>Plano</span>` : ''}${loan.length ? html`<span class="loan">💰 Crédito ${fmt.money(loan.reduce((t, i) => t + i.amount, 0))}</span>` : ''}</div></div>
        ${p.nfse?.pdf ? html`<a class="btn ghost sm" href="${p.nfse.pdf}" target="_blank" rel="noopener" data-nf="1">🧾 NFS-e ${p.nfse.number || ''}</a>` : ''}${badge(st === 'overdue' ? 'overdue' : p.status)}${d.gateway_enabled && ['pending', 'failed'].includes(p.status) ? html`<button class="btn green sm" data-pix="${p.id}">⚡ Pix</button><button class="btn ghost sm" data-pay="${p.id}">💳 Cartão</button>` : ''}</div>`; })}</div>` : html`<p class="muted">Nenhuma fatura ainda.</p>`}</div></div>`);
  const pn = $('#paynow'); if (pn) pn.onclick = () => guard(() => invoicePix(next));
  if (q?.pagar === '1' && next && d.gateway_enabled && App.state.me.user.role === 'owner') { history.replaceState(null, '', '#/loja/assinatura'); setTimeout(() => guard(() => invoicePix(next)), 300); }
  const pc = $('#paycard'); if (pc) pc.onclick = () => pay(next);
  $$('[data-pay]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); pay(d.payments.find((p) => String(p.id) === b.dataset.pay)); });
  $$('[data-nf]').forEach((a) => a.addEventListener('click', (e) => e.stopPropagation()));
  $$('[data-pix]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); guard(() => invoicePix(d.payments.find((p) => String(p.id) === b.dataset.pix))); });
  $$('[data-inv]').forEach((b) => b.onclick = () => invoiceModal(d, d.payments.find((p) => String(p.id) === b.dataset.inv), pay));
}, { ...S, roles: ['owner'] });

// ---------------- CONFIGURACOES ----------------
route('/loja/configuracoes', async () => {
  const page = layout('Configurações');
  const branches = await GET('/store/branches');
  const me = App.state.me.user, co = App.state.me.company || {};
  const owner = me.role === 'owner';
  const score = [me.totp_enabled, !me.must_change_password, true].filter(Boolean).length;
  mount(page, html`<div class="pg">
    <section class="pd-hero pg-hero"><div class="pd-hero-l"><span class="cr-pill">⚙️ Configurações</span><h1>${co.trade_name || 'Sua loja'}</h1>
      <p>Ajuste o cupom, o cashback, as taxas da maquininha, os avisos por e-mail, o Pix automático e as suas lojas.</p>
      <div class="pd-hero-a"><a class="btn pd-glass" href="#/trocar-senha">🔑 Alterar senha</a><button class="btn pd-glass" id="sess">💻 Sessões ativas</button>${me.totp_enabled ? '' : html`<button class="btn lg lp-white" id="tfa">🛡️ Ativar verificação em 2 etapas</button>`}</div></div>
      <div class="pg-acc"><div class="row" style="gap:12px;flex-wrap:nowrap">${pgAv(me.name)}<div style="min-width:0"><b>${me.name}</b><div class="small pg-ell">${me.email}</div><div class="small">${ROLE_NAMES[me.role] || me.role}</div></div></div>
        <div class="pg-sec"><div class="${me.totp_enabled ? 'ok' : ''}">${me.totp_enabled ? '✓' : '!'} Verificação em 2 etapas ${me.totp_enabled ? 'ativa' : 'desativada'}</div><div class="ok">✓ Senha pessoal definida</div><div class="ok">✓ Conexão segura (HTTPS)</div></div>
        <div class="small">Segurança da conta: <b>${score === 3 ? 'forte' : 'pode melhorar'}</b></div></div></section>
    <div class="pg-tiles">
      <button class="pg-tile" id="bizt"><span>${BIZ[co.business_type]?.icon || '🏪'}</span><b>Tipo de comércio</b><small>${BIZ[co.business_type]?.label || 'Escolha o seu ramo'}</small></button>
      ${['owner', 'manager', 'finance'].includes(me.role) ? html`<a class="pg-tile" href="#/loja/fiscal"><span>🧾</span><b>Dados da empresa e nota fiscal</b><small>CNPJ, endereço, regime tributário</small></a>` : ''}
      ${can('staff.manage') ? html`<a class="pg-tile" href="#/loja/funcionarios"><span>👥</span><b>Funcionários</b><small>Logins e permissões da equipe</small></a>` : ''}
      ${owner ? html`<a class="pg-tile" href="#/loja/assinatura"><span>⭐</span><b>Minha assinatura</b><small>Plano, uso e cobranças</small></a>` : ''}
      <a class="pg-tile" href="#/loja/aplicativos"><span>🧩</span><b>Integrações</b><small>Loja de aplicativos</small></a>
      ${owner ? html`<button class="pg-tile" id="exp"><span>📦</span><b>Exportar meus dados</b><small>Cópia completa (LGPD)</small></button>` : ''}
      <button class="pg-tile" id="inst"><span>📱</span><b>Instalar no celular</b><small>Use como aplicativo</small></button></div>
    <div id="sset"></div>
    <div class="card"><div class="row space"><h2 style="margin:0">🏬 Lojas (filiais)</h2>${can('staff.manage') && writable() ? html`<button class="btn green sm" id="nb">${icon('plus')} Nova loja</button>` : ''}</div>
      <div class="pg-branches">${branches.map((b) => html`<div class="${b.active ? '' : 'off'}"><span>🏬</span><div><b>${b.name}</b><div class="small muted">${b.address || 'Endereço não informado'}</div></div>${badge(b.active ? 'active' : 'cancelled')}</div>`)}</div></div></div>`);
  const nb = $('#nb'); if (nb) nb.onclick = () => openForm({ title: 'Nova loja', size: 'sm', fields: [{ name: 'name', label: 'Nome', required: true }, { name: 'address', label: 'Endereço' }], onSubmit: async (v) => { await POST('/store/branches', v); toast('Loja criada', 'ok'); renderRoute(); } });
  $('#sess').onclick = () => guard(mySessions);
  $('#bizt').onclick = () => (['owner', 'manager'].includes(me.role) ? bizPicker() : toast(`Tipo de comércio: ${bizLabel(co.business_type)}. Só o proprietário ou o gerente pode mudar.`));
  const tfa = $('#tfa'); if (tfa) tfa.onclick = () => guard(async () => { const m = modal({ title: 'Verificação em duas etapas', size: 'sm' }); await twoFactorSetup(m.body, () => { m.close(); App.state.me = null; renderRoute(); }); });
  const exp = $('#exp'); if (exp) exp.onclick = () => download('/store/export');
  $('#inst').onclick = () => modal({ title: '📱 Instalar no celular', size: 'sm', body: html`<div class="pg-steps"><div><span>1</span><div><b>Android (Chrome):</b> toque no menu ⋮ e em <b>Instalar app</b>.</div></div><div><span>2</span><div><b>iPhone (Safari):</b> toque em Compartilhar e em <b>Adicionar à Tela de Início</b>.</div></div><div><span>3</span><div>Pronto: o ARCA abre como aplicativo, em tela cheia, e o caixa continua funcionando se a internet cair.</div></div></div>` });
  storeSettingsPanel($('#sset')).catch(fail);
}, S);

// ---------------- SUPORTE ----------------
const SUP_TOPICS = [['duvida', '❓', 'Tirar uma dúvida', 'Como fazer algo no sistema'], ['problema', '🛠️', 'Relatar um problema', 'Algo não funcionou como esperado'], ['financeiro', '💳', 'Assinatura e pagamento', 'Cobranças, plano e notas'], ['sugestao', '💡', 'Dar uma sugestão', 'Ideias para melhorar o ARCA']];
const SUP_FAQ = [
  ['Como abro e fecho o caixa?', 'No PDV, toque em "Abrir caixa" e informe o fundo de troco. Para fechar, use "Fechar caixa" no topo do PDV e informe o valor contado: o sistema mostra a diferença.'],
  ['O que acontece se a internet cair durante uma venda?', 'O PDV continua vendendo e guarda as vendas no aparelho. Quando a conexão volta, elas são enviadas sozinhas, sem duplicar.'],
  ['Como cadastro vários produtos de uma vez?', 'Em Produtos, use "Exportar" para baixar o modelo do Excel, preencha e envie em "Importar". Você também pode cadastrar lendo o código de barras com a câmera.'],
  ['Como dou permissões diferentes para cada funcionário?', 'Em Funcionários, toque em "Permissões" no cartão da pessoa e marque o que ela pode fazer (vender, dar desconto, cancelar, ver relatórios…).'],
  ['Posso usar no celular?', 'Sim. Abra o site no navegador do celular e instale como aplicativo (Configurações → Instalar no celular).'],
  ['Como exporto meus dados?', 'O proprietário pode baixar uma cópia completa em Configurações → Exportar meus dados.'],
];
route('/loja/suporte', async (q) => {
  const page = layout('Suporte');
  const rows = await GET('/store/support/tickets');
  const demo = App.state.me.company?.is_demo;
  let f = '';
  const cnt = (s) => rows.filter((r) => r.status === s).length;
  mount(page, html`<div class="pg">
    ${pgHero({ pill: '💬 Suporte', title: 'Como podemos ajudar?', text: 'Abra um chamado e acompanhe a resposta por aqui. Você também recebe um aviso por e-mail quando respondermos.',
      actions: demo ? html`<span class="small">O suporte fica disponível depois de criar sua conta.</span>` : html`<button class="btn lg lp-white" id="nt">${icon('plus')} Abrir chamado</button>`,
      stats: [['Aguardando você', cnt('waiting'), cnt('waiting') ? 'responda para continuarmos' : ''], ['Aguardando o suporte', cnt('open')], ['Respondidos', cnt('answered')], ['Resolvidos', cnt('closed')]] })}
    ${!demo ? html`<div class="pg-tiles">${SUP_TOPICS.map(([k, ic, t, s]) => html`<button class="pg-tile" data-topic="${k}"><span>${ic}</span><b>${t}</b><small>${s}</small></button>`)}</div>` : ''}
    <div class="grid2 pg-sup"><div class="card"><div class="row space"><h3 style="margin:0">Seus chamados</h3></div>
      ${pgChips('tf', [['', 'Todos', rows.length], ['waiting', 'Aguardando você', cnt('waiting')], ['open', 'Com o suporte', cnt('open')], ['answered', 'Respondidos', cnt('answered')], ['closed', 'Fechados', cnt('closed')]], f)}<div id="tl"></div></div>
      <div class="card"><h3>Perguntas frequentes</h3><div class="pg-faq">${SUP_FAQ.map(([qq, a]) => html`<details><summary>${qq}</summary><p>${a}</p></details>`)}</div></div></div></div>`);
  const draw = () => {
    const list = rows.filter((r) => !f || r.status === f);
    mount($('#tl'), list.length ? html`<div class="pg-tks">${list.map((r) => html`<button class="pg-tk ${r.status}" data-id="${r.id}"><div class="row space" style="gap:8px"><b>#${r.id} · ${r.subject}</b><span class="badge ${TKS[r.status][1]}">${TKS[r.status][0]}</span></div>
      <div class="small muted">${r.messages} mensagem(ns) · aberto por ${r.opened_by_name || '—'} · atualizado ${ago(r.updated_at)}</div></button>`)}</div>`
      : html`<div class="pd-empty sm"><div>📭</div><p>${rows.length ? 'Nenhum chamado neste filtro.' : 'Nenhum chamado aberto até agora.'}</p></div>`);
    $$('.pg-tk').forEach((b) => b.onclick = () => guard(() => storeTicket(b.dataset.id)));
  };
  pgBindChips('tf', (k) => { f = k; draw(); }); draw();
  const open = (category = 'duvida') => openForm({ title: 'Abrir chamado', fields: [{ name: 'subject', label: 'Assunto', required: true, col: 12, placeholder: 'Ex.: Não consigo fechar o caixa' },
    { name: 'category', label: 'Tipo', type: 'select', empty: false, col: 6, options: [['duvida', 'Dúvida'], ['problema', 'Problema / erro'], ['financeiro', 'Financeiro / assinatura'], ['sugestao', 'Sugestão'], ['outro', 'Outro']] },
    { name: 'priority', label: 'Urgência', type: 'select', empty: false, col: 6, options: [['normal', 'Normal'], ['baixa', 'Baixa'], ['alta', 'Alta'], ['urgente', 'Urgente – loja parada']] },
    { name: 'body', label: 'Descreva o que aconteceu', type: 'textarea', required: true }], values: { category, priority: category === 'problema' ? 'alta' : 'normal' }, submitLabel: 'Enviar chamado',
    onSubmit: async (v) => { const t = await POST('/store/support/tickets', v); toast(`Chamado #${t.id} aberto. Responderemos em breve.`, 'ok'); renderRoute(); } });
  const helpHook = () => setTimeout(() => {
    const subj = $('.modal-bg:last-child input[name=subject]'); const body = $('.modal-bg:last-child textarea[name=body]'); if (!subj) return;
    const box = document.createElement('div'); box.className = 'c12 ax-help'; box.hidden = true; $('.modal-bg:last-child form').appendChild(box);
    let tm = 0; const run = () => { clearTimeout(tm); tm = setTimeout(async () => { const q = `${subj.value} ${body?.value || ''}`.trim(); if (q.length < 6) { box.hidden = true; return; }
      const list = await GET('/store/support/help-suggest?q=' + encodeURIComponent(q.slice(0, 300))).catch(() => []);
      box.hidden = !list.length; mount(box, html`💡 <b>Talvez isto resolva agora:</b> ${list.map((a) => html`<a href="${a.url}" target="_blank" rel="noopener">${a.title}</a>`)}`); }, 450); };
    subj.addEventListener('input', run); body?.addEventListener('input', run);
  }, 60);
  const nt = $('#nt'); if (nt) nt.onclick = () => { open(); helpHook(); };
  $$('[data-topic]').forEach((b) => b.onclick = () => { open(b.dataset.topic); helpHook(); });
  if (q.id) storeTicket(q.id).catch(fail);
}, S);
