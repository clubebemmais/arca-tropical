/* Painel do Cliente (loja) */
'use strict';
const S = { roles: ['owner', 'manager', 'cashier', 'stockist', 'finance', 'seller'], auth: true };
const writable = () => !['suspended', 'pending', 'cancelled', 'ended'].includes(App.state.me?.company?.subscription_status) && App.state.me?.company?.status !== 'suspended';
const card = (page) => { const b = document.createElement('div'); b.className = 'card'; page.appendChild(b); return b; };

const PAY_COLORS = { cash: '#13a36e', pix: '#5fb4e8', debit: '#1d4373', credit: '#7a5af8', transfer: '#c98a0b', store_credit: '#e8743b' };
const pctChange = (now, before) => (before > 0 ? ((now - before) / before) * 100 : null);
const trend = (p, label) => (p == null ? html`<span class="tr">sem base de comparação</span>` : html`<span class="tr ${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${fmt.pct(Math.abs(p))} ${label}</span>`);

route('/loja', async () => {
  const page = layout('Dashboard da loja');
  const d = await GET('/store/dashboard');
  const s = d.sales, me = App.state.me;
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const dayTxt = (() => { const t = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }); return t[0].toUpperCase() + t.slice(1); })();
  const cashOpen = d.open_cash.length > 0;
  const fin = d.finance;
  const alerts = [
    !writable() && ['red', '⛔', 'Assinatura inativa: o sistema está em modo somente leitura', '/loja/assinatura', 'Regularizar', me.user.role === 'owner'],
    can('sales.create') && !cashOpen && writable() && ['amber', '🔐', 'O caixa está fechado', '/loja/pdv', 'Abrir caixa', true],
    d.low_stock.length > 0 && ['red', '📦', `${d.low_stock.length} produto(s) com estoque baixo`, '/loja/produtos?low=true', 'Ver produtos', true],
    d.overdue?.payables > 0 && ['red', '💳', `${d.overdue.payables} conta(s) a pagar vencida(s)`, '/loja/financeiro', 'Ver contas', true],
    d.overdue?.receivables > 0 && ['amber', '🧾', `${d.overdue.receivables} recebimento(s) de clientes em atraso`, '/loja/financeiro', 'Cobrar', true],
    d.overdue?.payables_due_soon > 0 && ['blue', '📅', `${fmt.money(d.overdue.payables_due_soon)} em contas vencendo nos próximos 3 dias`, '/loja/financeiro', 'Ver', true],
  ].filter((a) => a && a[5] !== false);

  const big = [
    ['Vendas hoje', s.today, 'money', trend(pctChange(s.today, d.compare.yesterday), 'vs ontem'), 'g2', d.hourly.map((x) => x.total)],
    ['Vendas do mês', s.month, 'money', trend(pctChange(s.month, d.compare.last_month_to_date), 'vs mês passado'), 'g1', d.daily.map((x) => x.total)],
    ['Ticket médio', d.ticket_avg, 'money', html`<span class="tr">${s.month_count} venda(s) no mês</span>`, 'g3', d.daily.map((x) => x.total)],
    fin ? ['Lucro estimado do mês', d.estimated_profit_month, 'money', html`<span class="tr">despesas ${fmt.money(fin.expenses_month)}</span>`, 'g4', d.daily.map((x) => x.total)]
      : ['Itens vendidos no mês', d.items_sold_month, 'int', html`<span class="tr">${s.today_count} venda(s) hoje</span>`, 'g4', d.daily.map((x) => x.total)],
  ];

  mount(page, html`<div class="dash">
    <div class="dash-hero"><div><div class="dash-hello">${hello}, ${me.user.name.split(' ')[0]} 👋</div>
      <div class="dash-sub">${dayTxt} · ${d.company.name} · plano ${d.company.plan || '—'}</div></div>
      <div class="dash-tools">
        <span class="cash-pill ${cashOpen ? 'on' : 'off'}"><span class="dot"></span>${cashOpen ? `Caixa aberto${d.open_cash.length > 1 ? ` (${d.open_cash.length})` : ''}` : 'Caixa fechado'}</span>
        ${can('products.edit') && writable() ? html`<button class="btn ghost" id="qprod">${icon('plus')} Produto</button>` : ''}
        ${can('sales.create') && writable() ? html`<a class="btn green lg" href="#/loja/pdv">${icon('cart')} Abrir PDV</a>` : ''}
        <button class="iconbtn dash-ref" id="ref" title="Atualizar">${icon('repeat')}</button></div></div>

    <div class="dash-top">${big.map(([k, v, t, sub, cls], i) => html`<div class="dash-big ${cls}"><div class="k">${k}</div><div class="v" data-v="${v ?? 0}" data-t="${t}">0</div><div class="s">${sub}</div><div class="sp"><canvas id="sp${i}"></canvas></div></div>`)}</div>

    ${alerts.length ? html`<div class="dash-card dash-alerts"><div class="dash-h"><h3>Precisa da sua atenção</h3><span class="badge red">${alerts.length}</span></div>
      ${alerts.map(([col, ic, txt, href, cta]) => html`<a class="dash-alert ${col}" href="#${href}"><span class="ic">${ic}</span><span class="t">${txt}</span><span class="cta">${cta} →</span></a>`)}</div>`
      : html`<div class="dash-card dash-ok">✅ Tudo em dia na loja. Boas vendas!</div>`}

    <div class="dash-grid">
      <div class="dash-card"><div class="dash-h"><h3>Vendas</h3><div class="seg sm" id="tabs"><button data-t="h" class="on">Hoje por hora</button><button data-t="7">7 dias</button><button data-t="30">30 dias</button></div></div>
        <div class="dash-chart"><canvas id="main"></canvas></div></div>
      <div class="dash-card"><div class="dash-h"><h3>Formas de pagamento</h3><span class="small muted">no mês</span></div>
        ${d.methods.length ? html`<div class="dash-donut"><canvas id="donut"></canvas><div class="center"><b id="donutTot">${fmt.money(d.methods.reduce((t, m) => t + Number(m.total), 0))}</b><span>recebido</span></div></div><div class="dash-legend">${d.methods.map((m) => html`<a><i style="background:${PAY_COLORS[m.method] || '#999'}"></i>${PAY_NAMES[m.method] || m.method}<b>${fmt.money(m.total)}</b></a>`)}</div>`
          : html`<div class="empty">Nenhuma venda no mês ainda.</div>`}</div>
    </div>

    ${fin ? html`<div class="dash-mini">
      ${[['Faturamento do mês', fmt.money(s.month), 'green', '/loja/relatorios?r=sales', '💰'], ['Contas a pagar', fmt.money(fin.payable), 'red', '/loja/financeiro', '💳'], ['Contas a receber', fmt.money(fin.receivable), 'blue', '/loja/financeiro', '🧾'],
        ['Despesas do mês', fmt.money(fin.expenses_month), 'amber', '/loja/financeiro', '📉'], ['Itens vendidos no mês', fmt.num(d.items_sold_month), 'blue', '/loja/relatorios?r=products', '📦']]
        .map(([k, v, col, href, ic]) => html`<a class="dash-kpi ${col}" href="#${href}"><span class="ic">${ic}</span><div><div class="k">${k}</div><div class="v">${v}</div></div></a>`)}</div>` : ''}

    <div class="dash-grid two">
      <div class="dash-card"><div class="dash-h"><h3>🏆 Produtos mais vendidos</h3><span class="small muted">no mês</span></div><div id="top"></div></div>
      <div class="dash-card"><div class="dash-h"><h3>👥 Desempenho dos vendedores</h3><span class="small muted">no mês</span></div><div id="sel"></div></div>
    </div>
    <div class="dash-grid two">
      <div class="dash-card"><div class="dash-h"><h3>⚠️ Estoque baixo</h3>${d.low_stock.length ? html`<a href="#/loja/estoque" class="small">ir para o estoque</a>` : ''}</div><div id="low"></div></div>
      <div class="dash-card"><div class="dash-h"><h3>🧾 Últimas vendas</h3>${can('sales.view') ? html`<a href="#/loja/vendas" class="small">ver todas</a>` : ''}</div><div class="dash-feed one" id="recent"></div></div>
    </div>
  </div>`);

  // contadores e mini graficos
  $$('.dash-big .v').forEach((el) => countUp(el, Number(el.dataset.v), el.dataset.t === 'money' ? fmt.money : (x) => Math.round(x).toLocaleString('pt-BR')));
  ['#7fe0b8', '#13a36e', '#5fb4e8', '#ffd166'].forEach((col, i) => spark($('#sp' + i), big[i][5].map(Number), col));

  // grafico principal
  let main;
  const draw = (k) => {
    if (!window.Chart) return; if (main) main.destroy();
    let labels, data;
    if (k === 'h') { labels = d.hourly.map((x) => `${x.hour}h`); data = d.hourly.map((x) => Number(x.total)); }
    else { const arr = d.daily.slice(-Number(k)); labels = arr.map((x) => fmt.date(x.day).slice(0, 5)); data = arr.map((x) => Number(x.total)); }
    const g = $('#main').getContext('2d').createLinearGradient(0, 0, 0, 320); g.addColorStop(0, '#13a36e'); g.addColorStop(1, '#1d437333');
    main = new Chart($('#main'), { type: 'bar', data: { labels, datasets: [{ label: 'Vendas', data, backgroundColor: g, borderRadius: 7, maxBarThickness: 38 }] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0b2545', padding: 12, cornerRadius: 10, callbacks: { label: (c) => ' ' + fmt.money(c.parsed.y) } } },
        scales: { y: { beginAtZero: true, grid: { color: '#eef2f7' }, border: { display: false }, ticks: { callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR') } }, x: { grid: { display: false }, border: { display: false } } } } });
    App.charts.push(main);
  };
  draw('h');
  $$('#tabs button').forEach((b) => b.onclick = () => { $$('#tabs button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); draw(b.dataset.t); });

  // formas de pagamento
  if (window.Chart && d.methods.length) {
    App.charts.push(new Chart($('#donut'), { type: 'doughnut', data: { labels: d.methods.map((m) => PAY_NAMES[m.method] || m.method), datasets: [{ data: d.methods.map((m) => Number(m.total)), backgroundColor: d.methods.map((m) => PAY_COLORS[m.method] || '#999'), borderColor: '#fff', borderWidth: 3, hoverOffset: 10 }] },
      options: { cutout: '72%', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0b2545', padding: 10, cornerRadius: 10, callbacks: { label: (c) => ' ' + fmt.money(c.parsed) } } } } }));
  }

  // rankings
  const bars = (el, rows, nameK, valK, sub, empty) => {
    const max = Math.max(1, ...rows.map((r) => Number(r[valK])));
    mount(el, rows.length ? rows.slice(0, 6).map((r, i) => html`<div class="dash-bar"><span class="pos">${i + 1}</span><div class="grow"><div class="row space"><b>${r[nameK]}</b><span class="small muted">${sub(r)}</span></div><div class="track"><div class="fill" style="--w:${Math.max(4, Number(r[valK]) / max * 100)}%"></div></div></div></div>`) : html`<div class="empty">${empty}</div>`);
  };
  bars($('#top'), d.top_products, 'name', 'total', (r) => `${fmt.num(r.qty)} un · ${fmt.money(r.total)}`, 'As vendas do mês aparecerão aqui.');
  bars($('#sel'), d.sellers, 'name', 'total', (r) => `${r.sales} venda(s) · ${fmt.money(r.total)}`, 'Nenhuma venda no mês ainda.');

  // estoque baixo
  mount($('#low'), d.low_stock.length ? d.low_stock.map((p) => { const pct = p.min_stock > 0 ? Math.min(100, (Number(p.quantity) / Number(p.min_stock)) * 100) : 0; return html`<div class="dash-stock"><div class="row space"><b>${p.name}</b><span class="small ${Number(p.quantity) <= 0 ? 'zero' : ''}">${fmt.num(p.quantity)} de mín. ${fmt.num(p.min_stock)}</span></div><div class="track"><div class="fill low" style="--w:${Math.max(3, pct)}%"></div></div></div>`; })
    : html`<div class="dash-ok-in">✅ Nenhum produto abaixo do mínimo.</div>`);

  // ultimas vendas
  mount($('#recent'), d.recent.length ? d.recent.map((v) => html`<div class="it click" data-sale="${v.id}"><span class="ic">${v.status === 'completed' ? '🧾' : '↩️'}</span><div class="grow"><div class="row space"><b>Venda #${v.id}</b><b>${fmt.money(v.total)}</b></div><div class="small muted">${v.items} item(ns) · ${v.customer || 'Consumidor'} · ${v.seller || '—'} · ${ago(v.created_at)}${v.status !== 'completed' ? ' · ' + STATUS[v.status][0] : ''}</div></div></div>`)
    : html`<div class="empty">${can('sales.view') ? 'Nenhuma venda ainda. Abra o PDV para começar!' : 'Sem permissão para ver vendas.'}</div>`);
  $$('[data-sale]').forEach((el) => el.onclick = () => guard(() => showSale(el.dataset.sale)));

  setTimeout(() => $$('.dash .fill').forEach((f) => f.classList.add('go')), 50);
  $('#ref').onclick = () => renderRoute();
  const qp = $('#qprod'); if (qp) qp.onclick = () => guard(() => productForm());
}, S);

// ---------------- PRODUTOS ----------------
async function productForm(p) {
  const [cats, brands] = await Promise.all([GET('/store/categories'), GET('/store/brands')]);
  const fields = [
    { name: 'name', label: 'Nome', required: true, col: 8 }, { name: 'unit', label: 'Unidade', type: 'select', options: [['UN', 'UN'], ['KG', 'KG'], ['G', 'G'], ['L', 'L'], ['ML', 'ML'], ['CX', 'CX'], ['PC', 'PC'], ['M', 'M']], empty: false, col: 4 },
    { name: 'internal_code', label: 'Código interno', col: 4 }, { name: 'barcode', label: 'Código de barras', col: 4 }, { name: 'sku', label: 'SKU', col: 4 },
    { name: 'category_id', label: 'Categoria', type: 'select', options: opts(cats), col: 4 }, { name: 'new_category', label: 'ou nova categoria', col: 4 },
    { name: 'brand_id', label: 'Marca', type: 'select', options: opts(brands), col: 4 }, { name: 'new_brand', label: 'ou nova marca', col: 4 },
    { name: 'photo_url', label: 'Foto (URL)', col: 8 }, { name: 'description', label: 'Descrição', type: 'textarea' },
    { type: 'section', label: 'Preço e estoque' },
    { name: 'cost', label: 'Custo (R$)', type: 'money', col: 3 }, { name: 'price', label: 'Preço de venda (R$)', type: 'money', required: true, col: 3 }, { name: 'margin', label: 'Margem de lucro (%)', readonly: true, col: 3 },
    ...(p ? [] : [{ name: 'initial_stock', label: 'Estoque inicial', type: 'number', col: 3 }]),
    { name: 'min_stock', label: 'Estoque mínimo', type: 'number', col: 3 }, { name: 'max_stock', label: 'Estoque máximo', type: 'number', col: 3 },
    { type: 'section', label: 'Fiscal' },
    { name: 'ncm', label: 'NCM', col: 3 }, { name: 'cest', label: 'CEST (quando aplicável)', col: 3 },
    { name: 'fiscal_origin', label: 'Origem fiscal', type: 'select', options: [['0', '0 – Nacional'], ['1', '1 – Estrangeira (importação direta)'], ['2', '2 – Estrangeira (mercado interno)']], col: 6 },
    { name: 'active', label: 'Produto ativo', type: 'checkbox' },
  ];
  const promise = openForm({ title: p ? 'Editar produto' : 'Novo produto', fields, values: p || { active: true, unit: 'UN', fiscal_origin: '0' }, onSubmit: async (v) => {
    if (v.new_category) v.category_id = (await POST('/store/categories', { name: v.new_category })).id;
    if (v.new_brand) v.brand_id = (await POST('/store/brands', { name: v.new_brand })).id;
    delete v.new_category; delete v.new_brand; delete v.margin;
    v.category_id = v.category_id ? Number(v.category_id) : null; v.brand_id = v.brand_id ? Number(v.brand_id) : null;
    if (p) await PUT('/store/products/' + p.id, v); else await POST('/store/products', v);
    toast('Produto salvo', 'ok'); renderRoute();
  } });
  const f = $('.modal form');
  const upd = () => { const c = Number(f.cost.value), pr = Number(f.price.value); f.margin.value = pr > 0 ? ((pr - c) / pr * 100).toFixed(2) : ''; };
  f.cost.oninput = upd; f.price.oninput = upd; upd();
  return promise;
}
route('/loja/produtos', async (q) => {
  const page = layout('Produtos');
  const rows = await GET('/store/products' + qs({ low: q.low, inactive: q.inactive }));
  const edit = can('products.edit') && writable();
  dataTable(card(page), {
    rows, toolbar: html`<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="low" ${q.low ? raw('checked') : ''}> Só estoque baixo</label>
      <label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ina" ${q.inactive ? raw('checked') : ''}> Incluir inativos</label>
      <button class="btn ghost" id="exp">${icon('download')} Exportar Excel</button>${edit ? html`<button class="btn ghost" id="imp">${icon('upload')} Importar Excel</button><button class="btn green" id="new">${icon('plus')} Novo produto</button>` : ''}`,
    columns: [{ key: 'name', label: 'Produto', fmt: (v, r) => html`${v}${r.active ? '' : html` <span class="badge gray">inativo</span>`}<div class="small muted">${[r.internal_code, r.barcode, r.sku].filter(Boolean).join(' · ')}</div>` },
      { key: 'category', label: 'Categoria' }, { key: 'brand', label: 'Marca' }, { key: 'cost', label: 'Custo', num: true, fmt: fmt.money }, { key: 'price', label: 'Preço', num: true, fmt: fmt.money },
      { key: 'margin_pct', label: 'Margem', num: true, fmt: fmt.pct }, { key: 'stock', label: 'Estoque', num: true, fmt: (v, r) => html`<span style="${Number(v) <= Number(r.min_stock) ? 'color:var(--red);font-weight:700' : ''}">${fmt.num(v)} ${r.unit}</span>` }],
    actions: edit ? (p) => [{ label: 'Editar', onClick: () => guard(() => productForm(p)) }, { label: 'Desativar', cls: 'danger', show: p.active, onClick: () => guard(async () => { if (await confirmBox(`Desativar ${p.name}? O histórico é mantido.`)) { await DEL('/store/products/' + p.id); renderRoute(); } }) }] : null,
  });
  $('#low').onchange = (e) => go('/loja/produtos' + qs({ low: e.target.checked ? 'true' : '', inactive: q.inactive }));
  $('#ina').onchange = (e) => go('/loja/produtos' + qs({ inactive: e.target.checked ? 'true' : '', low: q.low }));
  $('#exp').onclick = () => download('/store/products-export.xlsx');
  if (edit) {
    $('#new').onclick = () => guard(() => productForm());
    $('#imp').onclick = () => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx';
      i.onchange = () => guard(async () => {
        const r = await api('POST', '/store/products-import', await i.files[0].arrayBuffer(), { raw: true });
        toast(`Importação: ${r.created} criados, ${r.updated} atualizados, ${r.errors.length} erros`, r.errors.length ? 'err' : 'ok');
        if (r.errors.length) modal({ title: 'Linhas com erro', body: html`<ul>${r.errors.map((e) => html`<li>Linha ${e.line}: ${e.error}</li>`)}</ul>` });
        renderRoute();
      });
      i.click();
    };
  }
}, S);

// ---------------- ESTOQUE ----------------
route('/loja/estoque', async () => {
  const page = layout('Estoque');
  const edit = can('products.edit') && writable();
  mount(page, html`<div class="card" id="t"></div>`);
  const [branches, products] = await Promise.all([GET('/store/branches'), GET('/store/products')]);
  const moveForm = (kind) => openForm({ title: { in: 'Entrada de mercadorias', out: 'Saída de mercadorias', adjust: 'Ajuste de estoque (+/-)', inventory: 'Inventário (contagem)' }[kind], fields: [
    { name: 'product_id', label: 'Produto', type: 'select', options: opts(products), required: true }, { name: 'branch_id', label: 'Loja', type: 'select', options: opts(branches), empty: false, col: 6 },
    { name: 'quantity', label: kind === 'inventory' ? 'Quantidade contada' : kind === 'adjust' ? 'Ajuste (use negativo para reduzir)' : 'Quantidade', type: 'number', required: true, col: 6 },
    ...(kind === 'in' ? [{ name: 'unit_cost', label: 'Custo unitário (atualiza o custo)', type: 'money', col: 4 }, { name: 'lot', label: 'Lote', col: 4 }, { name: 'expires_on', label: 'Validade', type: 'date', col: 4 }] : []),
    { name: 'reference', label: 'Observação / documento' }],
  onSubmit: async (v) => { v.product_id = Number(v.product_id); v.branch_id = Number(v.branch_id); const r = await POST('/store/stock/movements', { ...v, kind }); toast(`Saldo atual: ${fmt.num(r.balance)}`, 'ok'); renderRoute(); } });
  tabs($('#t'), ['Posição atual', 'Movimentações', 'Validade (30 dias)', 'Produtos parados'], async (i, body) => {
    if (i === 0) {
      const rows = await GET('/store/stock');
      dataTable(body, { rows, toolbar: edit ? html`<button class="btn green" data-k="in">Entrada</button><button class="btn ghost" data-k="out">Saída</button><button class="btn ghost" data-k="adjust">Ajuste</button><button class="btn ghost" data-k="inventory">Inventário</button>${branches.length > 1 ? html`<button class="btn ghost" id="tr">Transferir entre lojas</button>` : ''}` : '',
        columns: [{ key: 'name', label: 'Produto' }, { key: 'sku', label: 'SKU' }, { key: 'branch', label: 'Loja' }, { key: 'quantity', label: 'Quantidade', num: true, fmt: (v, r) => html`<span style="${Number(v) <= Number(r.min_stock) ? 'color:var(--red);font-weight:700' : ''}">${fmt.num(v)}</span>` }, { key: 'min_stock', label: 'Mínimo', num: true, fmt: fmt.num }, { key: 'max_stock', label: 'Máximo', num: true, fmt: fmt.num }] });
      $$('[data-k]', body).forEach((b) => b.onclick = () => moveForm(b.dataset.k));
      const tr = $('#tr', body);
      if (tr) tr.onclick = () => openForm({ title: 'Transferência entre lojas', fields: [{ name: 'product_id', label: 'Produto', type: 'select', options: opts(products), required: true }, { name: 'from_branch_id', label: 'Origem', type: 'select', options: opts(branches), required: true, col: 6 }, { name: 'to_branch_id', label: 'Destino', type: 'select', options: opts(branches), required: true, col: 6 }, { name: 'quantity', label: 'Quantidade', type: 'number', required: true }],
        onSubmit: async (v) => { await POST('/store/stock/transfer', { product_id: Number(v.product_id), from_branch_id: Number(v.from_branch_id), to_branch_id: Number(v.to_branch_id), quantity: v.quantity }); toast('Transferência registrada', 'ok'); renderRoute(); } });
    }
    if (i === 1) dataTable(body, { rows: await GET('/store/stock/movements'), columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'product', label: 'Produto' }, { key: 'branch', label: 'Loja' }, { key: 'kind', label: 'Tipo', fmt: (v) => ({ in: 'Entrada', out: 'Saída', adjust: 'Ajuste', sale: 'Venda', sale_cancel: 'Cancelamento', return: 'Devolução', transfer_in: 'Transf. entrada', transfer_out: 'Transf. saída', inventory: 'Inventário' }[v]) }, { key: 'quantity', label: 'Qtd', num: true, fmt: fmt.num }, { key: 'balance_after', label: 'Saldo', num: true, fmt: fmt.num }, { key: 'lot', label: 'Lote' }, { key: 'expires_on', label: 'Validade', fmt: fmt.date }, { key: 'reference', label: 'Referência' }, { key: 'user_name', label: 'Usuário' }] });
    if (i === 2) dataTable(body, { rows: await GET('/store/stock/expiring'), empty: 'Nenhum lote vencendo nos próximos 30 dias.', columns: [{ key: 'name', label: 'Produto' }, { key: 'lot', label: 'Lote' }, { key: 'expires_on', label: 'Validade', fmt: fmt.date }, { key: 'branch', label: 'Loja' }, { key: 'quantity', label: 'Qtd', num: true, fmt: fmt.num }] });
    if (i === 3) dataTable(body, { rows: await GET('/store/stock/stale?days=60'), empty: 'Nenhum produto parado há mais de 60 dias.', columns: [{ key: 'name', label: 'Produto' }, { key: 'quantity', label: 'Estoque', num: true, fmt: fmt.num }, { key: 'last_sale', label: 'Última venda', fmt: (v) => (v ? fmt.date(v) : 'Nunca vendido') }] });
  });
}, { ...S, can: () => can('stock.view') });

// ---------------- VENDAS ----------------
function receiptHtml(s) {
  return html`<div class="receipt printable"><div style="text-align:center"><b>${s.company}</b><br>${s.branch}<br>Comprovante de venda nº ${s.id}<br>${fmt.dt(s.created_at)}</div><hr>
    ${s.items.map((i) => html`<div>${i.name}</div><div class="row space"><span>${fmt.num(i.quantity)} x ${fmt.money(i.unit_price)}${i.discount ? ` (-${fmt.money(i.discount)})` : ''}</span><span>${fmt.money(i.total)}</span></div>`)}<hr>
    <div class="row space"><span>Subtotal</span><span>${fmt.money(s.subtotal)}</span></div>${s.discount ? html`<div class="row space"><span>Descontos</span><span>-${fmt.money(s.discount)}</span></div>` : ''}
    <div class="row space"><b>TOTAL</b><b>${fmt.money(s.total)}</b></div>${s.payments.map((p) => html`<div class="row space"><span>${PAY_NAMES[p.method]}${p.installments > 1 ? ` ${p.installments}x` : ''}</span><span>${fmt.money(p.amount)}</span></div>`)}
    ${s.change ? html`<div class="row space"><span>Troco</span><span>${fmt.money(s.change)}</span></div>` : ''}<hr>
    ${s.customer ? html`<div>Cliente: ${s.customer}</div>` : ''}<div>Vendedor: ${s.seller || '—'}</div>${s.status !== 'completed' ? html`<div><b>${STATUS[s.status][0].toUpperCase()}</b></div>` : ''}
    <div style="text-align:center;margin-top:8px">Documento sem valor fiscal</div></div>`;
}
async function showSale(id) {
  const s = await GET('/store/sales/' + id);
  const m = modal({ title: `Venda #${s.id}`, size: 'sm', footer: true, body: receiptHtml(s) });
  mount(m.footer, html`<button class="btn ghost" id="pr">Imprimir</button>${s.status === 'completed' && writable() ? html`<button class="btn danger" id="cn">Cancelar venda</button><button class="btn danger" id="dv">Devolução</button>` : ''}`);
  $('#pr', m.footer).onclick = () => window.print();
  const rev = (kind) => async () => {
    const fields = [{ name: 'reason', label: 'Motivo', required: true }];
    if (!can('sales.cancel')) fields.push({ type: 'section', label: 'Autorização do supervisor' }, { name: 'email', label: 'E-mail do supervisor', type: 'email', required: true, col: 6 }, { name: 'password', label: 'Senha', type: 'password', required: true, col: 6 });
    m.close();
    await openForm({ title: kind === 'cancel' ? 'Cancelar venda' : 'Registrar devolução', size: 'sm', fields, submitLabel: 'Confirmar', onSubmit: async (v) => {
      await POST(`/store/sales/${id}/${kind}`, { reason: v.reason, authorization: v.email ? { email: v.email, password: v.password } : undefined });
      toast(kind === 'cancel' ? 'Venda cancelada; estoque e caixa estornados' : 'Devolução registrada', 'ok'); renderRoute();
    } });
  };
  const cn = $('#cn', m.footer); if (cn) { cn.onclick = rev('cancel'); $('#dv', m.footer).onclick = rev('return'); }
}
route('/loja/vendas', async (q) => {
  const page = layout('Vendas');
  const from = q.from || daysAgo(30), to = q.to || today();
  const rows = await GET('/store/sales' + qs({ from, to, status: q.status }));
  const done = rows.filter((r) => r.status === 'completed');
  mount(page, html`${kpis([{ k: 'Vendas no período', v: done.length }, { k: 'Total', v: fmt.money(done.reduce((t, r) => t + r.total, 0)), cls: 'green' }, { k: 'Descontos', v: fmt.money(done.reduce((t, r) => t + r.discount, 0)) }, { k: 'Canceladas/devolvidas', v: rows.length - done.length, cls: 'red' }])}<div class="card" id="t"></div>`);
  dataTable($('#t'), {
    rows, onRow: (r) => guard(() => showSale(r.id)),
    toolbar: html`<input type="date" id="from" value="${from}"><input type="date" id="to" value="${to}"><select id="st"><option value="">Todas</option><option value="completed">Concluídas</option><option value="cancelled">Canceladas</option><option value="returned">Devolvidas</option></select><button class="btn ghost" id="ap">Filtrar</button>`,
    columns: [{ key: 'id', label: '#' }, { key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'customer', label: 'Cliente' }, { key: 'seller', label: 'Vendedor' }, { key: 'branch', label: 'Loja' }, { key: 'methods', label: 'Pagamento', fmt: (v) => (v || '').split(', ').map((m) => PAY_NAMES[m] || m).join(', ') }, { key: 'discount', label: 'Desconto', num: true, fmt: fmt.money }, { key: 'total', label: 'Total', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }],
  });
  if (q.status) $('#st').value = q.status;
  $('#ap').onclick = () => go('/loja/vendas' + qs({ from: $('#from').value, to: $('#to').value, status: $('#st').value }));
}, { ...S, can: () => can('sales.view') });

// ---------------- CLIENTES ----------------
const customerFields = [{ name: 'name', label: 'Nome / Razão social', required: true, col: 8 }, { name: 'document', label: 'CPF/CNPJ', col: 4 }, { name: 'email', label: 'E-mail', type: 'email', col: 6 }, { name: 'phone', label: 'Telefone', col: 3 }, { name: 'whatsapp', label: 'WhatsApp', col: 3 }, { name: 'address', label: 'Endereço' }, { name: 'credit_limit', label: 'Limite de crédito (credário)', type: 'money', col: 6 }, { name: 'active', label: 'Ativo', type: 'checkbox', col: 6 }];
route('/loja/clientes', async () => {
  const page = layout('Clientes');
  const rows = await GET('/store/customers');
  const w = writable();
  dataTable(card(page), {
    rows, onRow: (c) => guard(async () => {
      const d = await GET('/store/customers/' + c.id);
      const m = modal({ title: d.name, body: html`<p class="muted">${[d.document, d.email, d.whatsapp || d.phone].filter(Boolean).join(' · ')}</p>${kpis([{ k: 'Limite de crédito', v: fmt.money(d.credit_limit) }, { k: 'Pontos de fidelidade', v: d.loyalty_points, cls: 'green' }, { k: 'Compras', v: d.sales.length }])}<h3>Histórico de compras</h3><div id="hs"></div><h3>Contas a receber / pagamentos</h3><div id="hr"></div>` });
      dataTable($('#hs', m.body), { rows: d.sales, search: false, onRow: (s) => { m.close(); guard(() => showSale(s.id)); }, columns: [{ key: 'id', label: '#' }, { key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'total', label: 'Total', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }] });
      dataTable($('#hr', m.body), { rows: d.receivables, search: false, columns: [{ key: 'description', label: 'Descrição' }, { key: 'due_date', label: 'Vencimento', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'received_at', label: 'Recebido em', fmt: fmt.date }] });
    }),
    toolbar: w ? html`<button class="btn green" id="new">${icon('plus')} Novo cliente</button>` : '',
    columns: [{ key: 'name', label: 'Nome' }, { key: 'document', label: 'CPF/CNPJ' }, { key: 'whatsapp', label: 'WhatsApp', fmt: (v, r) => v || r.phone || '—' }, { key: 'credit_limit', label: 'Limite', num: true, fmt: fmt.money }, { key: 'open_balance', label: 'Em aberto', num: true, fmt: fmt.money }, { key: 'loyalty_points', label: 'Pontos', num: true }, { key: 'active', label: 'Status', fmt: (v) => badge(v ? 'active' : 'cancelled') }],
    actions: w ? (c) => [{ label: 'Editar', onClick: () => openForm({ title: 'Editar cliente', fields: customerFields, values: c, onSubmit: async (v) => { await PUT('/store/customers/' + c.id, v); toast('Salvo', 'ok'); renderRoute(); } }) }] : null,
  });
  if (w) $('#new').onclick = () => openForm({ title: 'Novo cliente', fields: customerFields, values: { active: true }, onSubmit: async (v) => { await POST('/store/customers', v); toast('Cliente cadastrado', 'ok'); renderRoute(); } });
}, S);

// ---------------- FORNECEDORES / COMPRAS ----------------
const supplierFields = [{ name: 'name', label: 'Nome / Razão social', required: true, col: 8 }, { name: 'document', label: 'CNPJ/CPF', col: 4 }, { name: 'email', label: 'E-mail', col: 6 }, { name: 'phone', label: 'Telefone', col: 6 }, { name: 'address', label: 'Endereço' }];
route('/loja/fornecedores', async () => {
  const page = layout('Fornecedores');
  const rows = await GET('/store/suppliers');
  const w = writable() && can('products.edit');
  dataTable(card(page), { rows, toolbar: w ? html`<button class="btn green" id="new">${icon('plus')} Novo fornecedor</button>` : '',
    columns: [{ key: 'name', label: 'Fornecedor' }, { key: 'document', label: 'Documento' }, { key: 'email', label: 'E-mail' }, { key: 'phone', label: 'Telefone' }],
    actions: w ? (s) => [{ label: 'Editar', onClick: () => openForm({ title: 'Editar fornecedor', fields: supplierFields, values: s, onSubmit: async (v) => { await PUT('/store/suppliers/' + s.id, v); renderRoute(); } }) }] : null });
  if (w) $('#new').onclick = () => openForm({ title: 'Novo fornecedor', fields: supplierFields, onSubmit: async (v) => { await POST('/store/suppliers', v); toast('Fornecedor cadastrado', 'ok'); renderRoute(); } });
}, { ...S, can: () => hasModule('suppliers') });

route('/loja/compras', async () => {
  const page = layout('Compras');
  const rows = await GET('/store/purchases');
  const w = writable() && can('products.edit');
  dataTable(card(page), {
    rows, toolbar: w ? html`<button class="btn green" id="new">${icon('plus')} Cotação / ordem de compra</button>` : '',
    columns: [{ key: 'id', label: '#' }, { key: 'created_at', label: 'Data', fmt: fmt.date }, { key: 'supplier', label: 'Fornecedor' }, { key: 'branch', label: 'Loja' }, { key: 'total', label: 'Total', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'received_at', label: 'Recebida em', fmt: fmt.date }],
    actions: w ? (p) => [
      { label: 'Receber mercadoria', cls: 'green', show: ['ordered', 'quote'].includes(p.status), onClick: () => openForm({ title: `Entrada da compra #${p.id}`, size: 'sm', intro: html`<p class="muted small">Lança o estoque, atualiza o custo dos produtos e gera as contas a pagar.</p>`, fields: [{ name: 'due_date', label: '1º vencimento', type: 'date', required: true }, { name: 'installments', label: 'Parcelas', type: 'number', min: 1 }], values: { due_date: today(), installments: 1 }, onSubmit: async (v) => { await POST(`/store/purchases/${p.id}/receive`, v); toast('Mercadoria recebida', 'ok'); renderRoute(); } }) },
      { label: 'Cancelar', cls: 'danger', show: ['ordered', 'quote'].includes(p.status), onClick: () => guard(async () => { if (await confirmBox('Cancelar esta compra?')) { await POST(`/store/purchases/${p.id}/cancel`); renderRoute(); } }) },
    ] : null,
  });
  if (w) $('#new').onclick = () => guard(async () => {
    const [sups, prods, branches] = await Promise.all([GET('/store/suppliers'), GET('/store/products'), GET('/store/branches')]);
    if (!sups.length) return toast('Cadastre um fornecedor primeiro', 'err');
    const items = [];
    const m = modal({ title: 'Nova compra', footer: true, body: html`<form class="form"><label class="f c4">Fornecedor<select name="supplier_id">${sups.map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select></label>
      <label class="f c4">Loja<select name="branch_id">${branches.map((b) => html`<option value="${b.id}">${b.name}</option>`)}</select></label><label class="f c4">Tipo<select name="status"><option value="ordered">Ordem de compra</option><option value="quote">Cotação</option></select></label>
      <div class="sec">Itens</div><label class="f c6">Produto<select name="p">${prods.map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></label><label class="f c3">Qtd<input name="q" type="number" step="any"></label><label class="f c3">Custo unit.<input name="c" type="number" step="0.01"></label>
      <div><button type="button" class="btn ghost sm" id="add">Adicionar item</button></div><div id="items" class="c12"></div></form>` });
    const f = $('form', m.body);
    const draw = () => mount($('#items', m.body), items.length ? html`<table><tr><th>Produto</th><th class="num">Qtd</th><th class="num">Custo</th><th class="num">Total</th></tr>${items.map((i) => html`<tr><td>${i.name}</td><td class="num">${i.quantity}</td><td class="num">${fmt.money(i.unit_cost)}</td><td class="num">${fmt.money(i.quantity * i.unit_cost)}</td></tr>`)}<tr><td colspan="3"><b>Total</b></td><td class="num"><b>${fmt.money(items.reduce((t, i) => t + i.quantity * i.unit_cost, 0))}</b></td></tr></table>` : html`<p class="muted">Nenhum item.</p>`);
    f.p.onchange = () => { const p = prods.find((x) => String(x.id) === f.p.value); f.c.value = p?.cost || ''; };
    f.p.onchange();
    $('#add', m.body).onclick = () => { const q = Number(f.q.value), c = Number(f.c.value); if (!(q > 0) || !(c >= 0)) return toast('Informe quantidade e custo', 'err'); items.push({ product_id: Number(f.p.value), name: f.p.selectedOptions[0].text, quantity: q, unit_cost: c }); f.q.value = ''; draw(); };
    draw();
    mount(m.footer, html`<button class="btn ghost" data-close>Cancelar</button><button class="btn green" id="sv">Salvar compra</button>`);
    $('#sv', m.footer).onclick = () => guard(async () => { if (!items.length) return toast('Adicione itens', 'err'); await POST('/store/purchases', { supplier_id: Number(f.supplier_id.value), branch_id: Number(f.branch_id.value), status: f.status.value, items: items.map(({ name, ...i }) => i) }); m.close(); toast('Compra registrada', 'ok'); renderRoute(); });
  });
}, { ...S, can: () => hasModule('purchases') });

// ---------------- FINANCEIRO ----------------
route('/loja/financeiro', async () => {
  const page = layout('Financeiro');
  const w = writable();
  mount(page, html`<div class="card" id="t"></div>`);
  tabs($('#t'), ['Fluxo de caixa', 'Contas a pagar', 'Contas a receber', 'Lançamentos', 'DRE gerencial'], async (i, body) => {
    if (i === 0) {
      const d = await GET('/store/finance/cashflow');
      mount(body, html`${kpis([{ k: 'A receber (30 dias)', v: fmt.money(d.projected.in_30), cls: 'green' }, { k: 'A pagar (30 dias)', v: fmt.money(d.projected.out_30), cls: 'red' }, { k: 'Saldo projetado', v: fmt.money(d.projected.in_30 - d.projected.out_30) }])}<div class="chartbox"><canvas id="cf"></canvas></div><div id="cft" style="margin-top:16px"></div>`);
      chart($('#cf', body), 'bar', d.months.map((m) => m.month), [{ label: 'Receitas', data: d.months.map((m) => m.income) }, { label: 'Despesas', data: d.months.map((m) => m.expense), backgroundColor: '#d64545' }], { money: true });
      dataTable($('#cft', body), { rows: d.months, search: false, columns: [{ key: 'month', label: 'Mês' }, { key: 'income', label: 'Receitas', num: true, fmt: fmt.money }, { key: 'expense', label: 'Despesas', num: true, fmt: fmt.money }, { key: 'balance', label: 'Saldo', num: true, fmt: fmt.money }] });
    }
    if (i === 1) {
      dataTable(body, { rows: await GET('/store/finance/payables'), toolbar: w ? html`<button class="btn green" id="np">${icon('plus')} Nova conta a pagar</button>` : '',
        columns: [{ key: 'description', label: 'Descrição' }, { key: 'supplier', label: 'Fornecedor' }, { key: 'cost_center', label: 'Centro de custo' }, { key: 'due_date', label: 'Vencimento', fmt: (v, r) => html`<span style="${r.status === 'open' && v < today() ? 'color:var(--red);font-weight:700' : ''}">${fmt.date(v)}</span>` }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'paid_at', label: 'Pago em', fmt: fmt.date }],
        actions: w ? (a) => [{ label: 'Pagar', cls: 'green', show: a.status === 'open', onClick: () => guard(async () => { if (await confirmBox(`Baixar ${a.description} (${fmt.money(a.amount)}) como paga?`, { danger: false })) { await POST(`/store/finance/payables/${a.id}/pay`); renderRoute(); } }) }] : null });
      const np = $('#np', body);
      if (np) np.onclick = () => openForm({ title: 'Nova conta a pagar', size: 'sm', fields: [{ name: 'description', label: 'Descrição', required: true }, { name: 'amount', label: 'Valor', type: 'money', required: true, col: 6 }, { name: 'due_date', label: 'Vencimento', type: 'date', required: true, col: 6 }, { name: 'cost_center', label: 'Centro de custo', help: 'Ex.: Aluguel, Folha, Energia, Marketing' }], onSubmit: async (v) => { await POST('/store/finance/payables', v); toast('Conta lançada', 'ok'); renderRoute(); } });
    }
    if (i === 2) {
      const rows = await GET('/store/finance/receivables');
      const overdue = rows.filter((r) => r.overdue);
      mount(body, html`${kpis([{ k: 'Em aberto', v: fmt.money(rows.filter((r) => r.status === 'open').reduce((t, r) => t + r.amount, 0)) }, { k: 'Inadimplência (vencidas)', v: fmt.money(overdue.reduce((t, r) => t + r.amount, 0)), cls: 'red' }, { k: 'Clientes inadimplentes', v: new Set(overdue.map((r) => r.customer_id)).size, cls: 'red' }])}<div id="rt"></div>`);
      dataTable($('#rt', body), { rows, toolbar: w ? html`<button class="btn green" id="nr">${icon('plus')} Nova conta a receber</button>` : '',
        columns: [{ key: 'description', label: 'Descrição' }, { key: 'customer', label: 'Cliente' }, { key: 'due_date', label: 'Vencimento', fmt: (v, r) => html`<span style="${r.overdue ? 'color:var(--red);font-weight:700' : ''}">${fmt.date(v)}</span>` }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'received_at', label: 'Recebido em', fmt: fmt.date }],
        actions: w ? (a) => [{ label: 'Receber', cls: 'green', show: a.status === 'open', onClick: () => guard(async () => { if (await confirmBox(`Confirmar recebimento de ${fmt.money(a.amount)}?`, { danger: false })) { await POST(`/store/finance/receivables/${a.id}/receive`); renderRoute(); } }) }] : null });
      const nr = $('#nr', body);
      if (nr) nr.onclick = async () => { const cs = await GET('/store/customers'); openForm({ title: 'Nova conta a receber', size: 'sm', fields: [{ name: 'description', label: 'Descrição', required: true }, { name: 'customer_id', label: 'Cliente', type: 'select', options: opts(cs) }, { name: 'amount', label: 'Valor', type: 'money', required: true, col: 6 }, { name: 'due_date', label: 'Vencimento', type: 'date', required: true, col: 6 }], onSubmit: async (v) => { if (v.customer_id) v.customer_id = Number(v.customer_id); await POST('/store/finance/receivables', v); renderRoute(); } }); };
    }
    if (i === 3) {
      dataTable(body, { rows: await GET('/store/finance/transactions'), toolbar: w ? html`<button class="btn green" id="nt">${icon('plus')} Novo lançamento</button>` : '',
        columns: [{ key: 'occurred_on', label: 'Data', fmt: fmt.date }, { key: 'kind', label: 'Tipo', fmt: (v) => ({ income: badge('confirmed'), expense: html`<span class="badge red">Despesa</span>`, transfer: html`<span class="badge">Transferência</span>` }[v]) }, { key: 'category', label: 'Categoria' }, { key: 'cost_center', label: 'Centro de custo' }, { key: 'description', label: 'Descrição' }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }] });
      const nt = $('#nt', body);
      if (nt) nt.onclick = () => openForm({ title: 'Novo lançamento', size: 'sm', fields: [{ name: 'kind', label: 'Tipo', type: 'select', options: [['income', 'Receita'], ['expense', 'Despesa'], ['transfer', 'Transferência entre contas']], required: true }, { name: 'description', label: 'Descrição', required: true }, { name: 'amount', label: 'Valor', type: 'money', required: true, col: 6 }, { name: 'occurred_on', label: 'Data', type: 'date', col: 6 }, { name: 'category', label: 'Categoria', col: 6 }, { name: 'cost_center', label: 'Centro de custo', col: 6 }], values: { occurred_on: today() }, onSubmit: async (v) => { await POST('/store/finance/transactions', v); renderRoute(); } });
    }
    if (i === 4) {
      const draw = async (from, to) => {
        const d = await GET('/store/finance/dre' + qs({ from, to }));
        const line = (l, v, b) => html`<tr><td>${b ? html`<b>${l}</b>` : l}</td><td class="num">${b ? html`<b>${fmt.money(v)}</b>` : fmt.money(v)}</td></tr>`;
        mount(body, html`<div class="toolbar"><input type="date" id="df" value="${d.period.from}"><input type="date" id="dt" value="${d.period.to}"><button class="btn ghost" id="dg">Atualizar</button><button class="btn ghost" data-print>Imprimir / PDF</button></div>
          <div class="printable" style="max-width:620px"><h3>DRE gerencial · ${fmt.date(d.period.from)} a ${fmt.date(d.period.to)}</h3><table>
          ${line('Receita bruta de vendas', d.gross_revenue)}${line('(-) Descontos', -d.discounts)}${line('= Receita líquida', d.net_revenue, true)}${line('(-) Custo das mercadorias vendidas', -d.cogs)}
          ${line('= Lucro bruto', d.gross_profit, true)}<tr><td class="muted small">Margem bruta</td><td class="num muted small">${fmt.pct(d.gross_margin_pct)}</td></tr>
          ${d.operating_expenses.map((e) => line(`(-) ${e.category}`, -e.total))}${line('(+) Outras receitas', d.other_income)}${line('= Resultado líquido', d.net_result, true)}</table></div>`);
        $('#dg', body).onclick = () => guard(() => draw($('#df', body).value, $('#dt', body).value));
      };
      await draw();
    }
  });
}, { ...S, can: () => hasModule('finance') && can('finance.view') });

// ---------------- RELATORIOS ----------------
const REPORTS = [['sales', 'Vendas', 'sales.view'], ['products', 'Produtos / lucratividade', 'reports.view'], ['stock', 'Estoque', 'stock.view'], ['finance', 'Financeiro', 'finance.view', 'finance'], ['customers', 'Clientes', 'reports.view'],
  ['suppliers', 'Fornecedores', 'reports.view', 'suppliers'], ['cash', 'Caixa', 'finance.view'], ['sellers', 'Comissões / vendedores', 'reports.view']];
route('/loja/relatorios', async (q) => {
  const page = layout('Relatórios');
  const avail = REPORTS.filter(([k, , p, mod]) => can(p) && (k === 'sales' || hasModule('reports')) && (!mod || hasModule(mod)));
  const cur = q.r && avail.find((a) => a[0] === q.r) ? q.r : avail[0]?.[0];
  const from = q.from || daysAgo(30), to = q.to || today();
  if (!cur) return mount(page, html`<div class="card empty">Nenhum relatório disponível para o seu perfil.</div>`);
  mount(page, html`${!hasModule('reports') ? html`<div class="banner warn">Seu plano inclui apenas o relatório de vendas. Faça upgrade para liberar os demais relatórios.</div>` : ''}
    <div class="card"><div class="toolbar"><select id="r">${avail.map(([k, l]) => html`<option value="${k}" ${k === cur ? raw('selected') : ''}>${l}</option>`)}</select>
    <input type="date" id="from" value="${from}"><input type="date" id="to" value="${to}"><button class="btn ghost" id="ap">Gerar</button><div class="grow"></div>
    <button class="btn ghost" id="xl">${icon('download')} Excel</button><button class="btn ghost" data-print>PDF / Imprimir</button></div><div id="out" class="printable"></div></div>`);
  const d = await GET(`/store/reports/${cur}` + qs({ from, to }));
  const out = $('#out');
  mount(out, html`<h3>Relatório: ${avail.find((a) => a[0] === cur)[1]} · ${fmt.date(from)} a ${fmt.date(to)}</h3><div id="tb"></div>`);
  const money = /total|gross|discount|profit|value|amount|expected|closing|difference|ticket|open_balance/;
  dataTable($('#tb', out), { rows: d.rows, columns: d.columns.map((c) => ({ key: c.key, label: c.header, num: typeof d.rows[0]?.[c.key] === 'number', fmt: money.test(c.key) ? fmt.money : c.key === 'margin' ? fmt.pct : undefined })) });
  $('#ap').onclick = () => go('/loja/relatorios' + qs({ r: $('#r').value, from: $('#from').value, to: $('#to').value }));
  $('#r').onchange = $('#ap').onclick;
  $('#xl').onclick = () => download(`/store/reports/${cur}` + qs({ from, to, format: 'xlsx' }));
}, S);

// ---------------- FUNCIONARIOS ----------------
route('/loja/funcionarios', async () => {
  const page = layout('Funcionários e permissões');
  const rows = await GET('/store/staff');
  const w = writable();
  const roles = [['manager', 'Gerente'], ['cashier', 'Operador de caixa'], ['seller', 'Vendedor'], ['stockist', 'Estoquista'], ['finance', 'Financeiro']];
  const permOpts = Object.entries(PERM_NAMES).filter(([k]) => k !== 'staff.manage' || App.state.me.user.role === 'owner');
  dataTable(card(page), {
    rows, toolbar: w ? html`<button class="btn green" id="new">${icon('plus')} Novo funcionário</button>` : '',
    columns: [{ key: 'name', label: 'Nome' }, { key: 'email', label: 'E-mail' }, { key: 'role', label: 'Função', fmt: (v) => ROLE_NAMES[v] }, { key: 'permissions', label: 'Permissões', fmt: (v, r) => (r.role === 'owner' ? html`<span class="badge green">Acesso total</span>` : html`<span class="small muted">${(v || []).map((p) => PERM_NAMES[p]).join(', ') || '—'}</span>`) }, { key: 'status', label: 'Status', fmt: badge }, { key: 'last_login_at', label: 'Último acesso', fmt: fmt.dt }],
    actions: w ? (u) => (u.role === 'owner' ? [] : [
      { label: 'Permissões', onClick: () => openForm({ title: `Permissões – ${u.name}`, fields: [{ name: 'role', label: 'Função', type: 'select', options: roles, empty: false }, { name: 'permissions', label: 'O que este funcionário pode fazer', type: 'checks', options: permOpts }], values: u, onSubmit: async (v) => { await PUT('/store/staff/' + u.id, v); toast('Permissões salvas', 'ok'); renderRoute(); } }) },
      { label: u.status === 'active' ? 'Suspender' : 'Reativar', cls: u.status === 'active' ? 'danger' : 'green', onClick: () => guard(async () => { await PUT('/store/staff/' + u.id, { status: u.status === 'active' ? 'suspended' : 'active' }); renderRoute(); }) },
      { label: 'Nova senha', onClick: () => guard(async () => { if (await confirmBox(`Gerar senha temporária para ${u.name}?`, { danger: false })) { const r = await POST(`/store/staff/${u.id}/reset-password`); showSecret('Senha temporária', r.temporary_password); } }) },
    ]) : null,
  });
  if (w) $('#new').onclick = () => {
    const p = openForm({ title: 'Novo funcionário', intro: html`<p class="muted small">Será gerada uma senha temporária; o funcionário troca no primeiro acesso.</p>`,
      fields: [{ name: 'name', label: 'Nome', required: true, col: 6 }, { name: 'email', label: 'E-mail (login)', type: 'email', required: true, col: 6 }, { name: 'role', label: 'Função', type: 'select', options: roles, required: true, col: 6 }, { name: 'permissions', label: 'Permissões', type: 'checks', options: permOpts }],
      values: { role: 'cashier', permissions: ['sales.create'] },
      onSubmit: async (v) => { const r = await POST('/store/staff', v); showSecret(`Senha temporária de ${r.name}`, r.temporary_password); renderRoute(); } });
    const DEF = { manager: ['sales.view', 'sales.create', 'sales.discount', 'sales.cancel', 'products.edit', 'stock.view', 'reports.view', 'finance.view'], cashier: ['sales.create'], seller: ['sales.create', 'sales.view'], stockist: ['stock.view', 'products.edit'], finance: ['finance.view', 'reports.view', 'sales.view'] };
    const f = $('.modal form'); f.role.onchange = () => $$('input[name=permissions]', f).forEach((c) => { c.checked = DEF[f.role.value].includes(c.value); });
    return p;
  };
}, { ...S, can: () => can('staff.manage') });

// ---------------- CONFIGURACOES / ASSINATURA ----------------
route('/loja/configuracoes', async () => {
  const page = layout('Configurações');
  const branches = await GET('/store/branches');
  mount(page, html`<div class="grid2"><div class="card"><h2>Lojas (filiais)</h2><div id="br"></div></div>
    <div class="card"><h2>Minha conta</h2><p>${App.state.me.user.name} · ${App.state.me.user.email}</p>
      <div class="row"><a class="btn ghost" href="#/trocar-senha">Alterar senha</a><button class="btn ghost" id="sess">Sessões ativas</button>
      ${App.state.me.user.totp_enabled ? html`<span class="badge green">2FA ativo</span>` : html`<button class="btn green" id="tfa">Ativar 2FA</button>`}</div>
      ${App.state.me.user.role === 'owner' ? html`<h3 style="margin-top:20px">Seus dados (LGPD)</h3><p class="muted small">Baixe uma cópia completa dos dados da sua empresa.</p><button class="btn ghost" id="exp">${icon('download')} Exportar meus dados</button>` : ''}
      <h3 style="margin-top:20px">Instalar no celular</h3><p class="muted small">No Android (Chrome): menu ⋮ → "Instalar app". No iPhone (Safari): Compartilhar → "Adicionar à Tela de Início".</p></div></div>`);
  dataTable($('#br'), { rows: branches, search: false, toolbar: can('staff.manage') && writable() ? html`<button class="btn green sm" id="nb">${icon('plus')} Nova loja</button>` : '', columns: [{ key: 'name', label: 'Loja' }, { key: 'address', label: 'Endereço' }, { key: 'active', label: 'Status', fmt: (v) => badge(v ? 'active' : 'cancelled') }] });
  const nb = $('#nb'); if (nb) nb.onclick = () => openForm({ title: 'Nova loja', size: 'sm', fields: [{ name: 'name', label: 'Nome', required: true }, { name: 'address', label: 'Endereço' }], onSubmit: async (v) => { await POST('/store/branches', v); toast('Loja criada', 'ok'); renderRoute(); } });
  $('#sess').onclick = () => guard(mySessions);
  const tfa = $('#tfa'); if (tfa) tfa.onclick = () => guard(async () => { const m = modal({ title: 'Autenticação em dois fatores', size: 'sm' }); await twoFactorSetup(m.body, () => { m.close(); App.state.me = null; renderRoute(); }); });
  const exp = $('#exp'); if (exp) exp.onclick = () => download('/store/export');
}, S);

route('/loja/assinatura', async () => {
  const page = layout('Minha assinatura');
  const d = await GET('/store/subscription');
  const s = d.subscription;
  mount(page, html`${s ? html`<div class="card"><div class="row space"><div><h2 style="margin:0">Plano ${s.plan} ${badge(s.status)}</h2><p class="muted">${CYCLES[s.billing_cycle]} · ${fmt.money(s.price - s.discount)} · vencimento ${fmt.date(s.current_period_end)}</p></div></div>
    ${kpis([{ k: 'Usuários', v: `${d.usage.users} de ${s.max_users}` }, { k: 'Lojas', v: `${d.usage.branches} de ${s.max_branches}` }])}
    <p class="small muted">Módulos: ${(s.modules || []).map((m) => MODULE_NAMES[m] || m).join(', ')}</p></div>` : html`<div class="card">Sem assinatura.</div>`}
    ${d.gateway_enabled ? html`<div class="banner ok">Pague pelo botão <b>Pagar agora</b>: Pix, boleto ou cartão pelo Mercado Pago. A confirmação é automática e reativa o acesso na hora (boleto pode levar até 2 dias úteis).</div>`
      : html`<div class="banner warn">Pagamento online indisponível no momento. Pague pelos canais informados pelo suporte; a confirmação reativa o acesso automaticamente.</div>`}
    <div class="card"><h3>Cobranças</h3><div id="p"></div></div>`);
  dataTable($('#p'), { rows: d.payments, search: false, columns: [{ key: 'due_date', label: 'Vencimento', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'method', label: 'Forma' }, { key: 'status', label: 'Status', fmt: (v, r) => html`${badge(v)}${r.gateway_status === 'in_process' || r.gateway_status === 'pending' ? html` <span class="small muted">aguardando compensação</span>` : ''}` }, { key: 'paid_at', label: 'Pago em', fmt: fmt.dt }],
    actions: d.gateway_enabled ? (p) => [{ label: 'Pagar agora', cls: 'green', show: ['pending', 'failed'].includes(p.status), onClick: () => guard(async () => { toast('Abrindo o pagamento seguro do Mercado Pago…'); const r = await POST(`/store/subscription/payments/${p.id}/checkout`); window.location.href = r.url; }) }] : null });
}, { ...S, roles: ['owner'] });

// ---------------- LOJA DE APLICATIVOS ----------------
const APP_CATS = [['todos', 'Todos os Aplicativos'], ['vendas', 'Vendas'], ['cadastro', 'Cadastro'], ['financeiro', 'Financeiro']];
const appColor = (name) => { const pal = ['#13a36e', '#1d4373', '#5fb4e8', '#7a5af8', '#e8743b', '#c98a0b', '#0f7f9a', '#d64545', '#3a2f7a']; let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return pal[h % pal.length]; };
const appInitials = (name) => name.replace(/integração/i, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const appAvatar = (name, big) => html`<span class="app-av ${big ? 'big' : ''}" style="background:${appColor(name)}">${appInitials(name)}</span>`;

route('/loja/aplicativos', async (q) => {
  const page = layout('Loja de aplicativos');
  const apps = await GET('/store/apps');
  let cat = q.c || 'todos', tag = q.t || '', term = '', onlyMine = false;
  const tags = [...new Set(apps.flatMap((a) => a.tags))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const mine = apps.filter((a) => ['requested', 'in_progress', 'active'].includes(a.request_status));
  const canRequest = App.state.me.user.role === 'owner' || can('staff.manage');
  mount(page, html`<div class="apps">
    <div class="apps-hero"><div><h1>Loja de aplicativos</h1><p>Conecte o ARCA às plataformas que você já usa: lojas virtuais, marketplaces, CRM, crédito, assinatura eletrônica e mais.
      Escolha um aplicativo e solicite a integração: nossa equipe entra em contato para ativar.</p></div>
      <div class="apps-stats"><div><b>${apps.length}</b><span>aplicativos</span></div><div><b>${mine.filter((a) => a.request_status === 'active').length}</b><span>ativos na sua loja</span></div><div><b>${mine.filter((a) => a.request_status !== 'active').length}</b><span>solicitações em aberto</span></div></div></div>
    <div class="apps-bar"><div class="seg" id="cats">${APP_CATS.map(([k, l]) => html`<button data-c="${k}" class="${k === cat ? 'on' : ''}">${l} <span class="cnt">${k === 'todos' ? apps.length : apps.filter((a) => a.category === k).length}</span></button>`)}</div>
      <input type="search" id="q" placeholder="Buscar aplicativo…"><label class="small mine"><input type="checkbox" id="mine"> Meus aplicativos</label></div>
    <div class="apps-tags" id="tags"><button data-t="" class="${!tag ? 'on' : ''}">Todos os filtros</button>${tags.map((t) => html`<button data-t="${t}" class="${t === tag ? 'on' : ''}">${t}</button>`)}<button data-t="__third" class="${tag === '__third' ? 'on' : ''}">Suporte terceiro</button></div>
    <div class="apps-grid" id="grid"></div></div>`);

  const draw = () => {
    const n = term.toLowerCase();
    const list = apps.filter((a) => (cat === 'todos' || a.category === cat)
      && (!tag || (tag === '__third' ? a.third_party_support : a.tags.includes(tag)))
      && (!n || a.name.toLowerCase().includes(n) || a.tags.some((t) => t.toLowerCase().includes(n)))
      && (!onlyMine || ['requested', 'in_progress', 'active'].includes(a.request_status)));
    mount($('#grid'), list.length ? list.map((a) => html`<div class="app-card" data-id="${a.id}">
      <div class="row" style="gap:12px;flex-wrap:nowrap">${appAvatar(a.name)}<div class="grow"><b>${a.name}</b><div class="small muted">${APP_CATS.find((c) => c[0] === a.category)[1]}</div></div>
        ${a.request_status && a.request_status !== 'cancelled' ? badge(a.request_status) : ''}</div>
      <p>${a.description || ''}</p>
      <div class="app-tags">${a.tags.map((t) => html`<span>${t}</span>`)}${a.third_party_support ? html`<span class="third">Suporte terceiro</span>` : ''}</div>
      <button class="btn ${a.request_status === 'active' ? 'ghost' : 'green'} sm">${a.request_status === 'active' ? 'Ver detalhes' : ['requested', 'in_progress'].includes(a.request_status) ? 'Acompanhar' : 'Solicitar integração'}</button></div>`)
      : html`<div class="empty" style="grid-column:1/-1">Nenhum aplicativo encontrado com esses filtros.</div>`);
    $$('.app-card').forEach((el) => el.onclick = () => openApp(apps.find((a) => String(a.id) === el.dataset.id)));
  };
  const openApp = (a) => {
    const open = ['requested', 'in_progress', 'active'].includes(a.request_status);
    const m = modal({ title: a.name, size: 'sm', body: html`<div class="row" style="gap:14px;margin-bottom:12px">${appAvatar(a.name, true)}<div><b style="font-size:1.1rem">${a.name}</b><div class="app-tags" style="margin-top:6px">${a.tags.map((t) => html`<span>${t}</span>`)}${a.third_party_support ? html`<span class="third">Suporte terceiro</span>` : ''}</div></div></div>
      <p>${a.description || ''}</p>
      ${a.third_party_support ? html`<p class="small muted">Suporte terceiro: o atendimento desta ferramenta é feito pela própria empresa parceira; nossa equipe ajuda na conexão com o ARCA.</p>` : ''}
      ${a.website ? html`<p class="small"><a href="${a.website}" target="_blank" rel="noopener">Site do parceiro ↗</a></p>` : ''}
      ${open ? html`<div class="banner ${a.request_status === 'active' ? 'ok' : 'warn'}">Situação: <b>${STATUS[a.request_status][0]}</b> desde ${fmt.date(a.requested_at)}${a.admin_notes ? html`<br>${a.admin_notes}` : ''}</div>`
        : a.request_status === 'declined' ? html`<div class="banner err">A última solicitação não pôde ser atendida${a.admin_notes ? html`: ${a.admin_notes}` : ''}. Você pode solicitar novamente.</div>` : ''}
      ${!open && canRequest && writable() ? html`<form class="form" id="rq"><div class="sec">Solicitar integração</div>
        <label class="f c6">Seu nome *<input name="contact_name" required value="${App.state.me.user.name}"></label><label class="f c6">WhatsApp / telefone *<input name="contact_phone" required></label>
        <label class="f">Observações<textarea name="notes" rows="2" placeholder="Ex.: já tenho conta na plataforma, quero sincronizar o estoque"></textarea></label>
        <button class="btn green">Enviar solicitação</button></form>` : ''}
      ${!open && !canRequest ? html`<p class="small muted">Peça ao proprietário da loja para solicitar esta integração.</p>` : ''}
      ${['requested', 'in_progress'].includes(a.request_status) && canRequest ? html`<button class="btn danger sm" id="cx">Cancelar solicitação</button>` : ''}` });
    const f = $('#rq', m.body);
    if (f) f.onsubmit = (e) => guard(async () => { e.preventDefault(); await POST(`/store/apps/${a.id}/request`, { contact_name: f.contact_name.value, contact_phone: f.contact_phone.value, notes: f.notes.value || null }); m.close(); toast(`Solicitação de ${a.name} enviada! Entraremos em contato.`, 'ok'); renderRoute(); });
    const cx = $('#cx', m.body);
    if (cx) cx.onclick = () => guard(async () => { await POST(`/store/apps/requests/${a.request_id}/cancel`); m.close(); toast('Solicitação cancelada', 'ok'); renderRoute(); });
  };
  $$('#cats button').forEach((b) => b.onclick = () => { cat = b.dataset.c; $$('#cats button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  $$('#tags button').forEach((b) => b.onclick = () => { tag = b.dataset.t; $$('#tags button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  $('#q').oninput = (e) => { term = e.target.value; draw(); };
  $('#mine').onchange = (e) => { onlyMine = e.target.checked; draw(); };
  draw();
}, S);
