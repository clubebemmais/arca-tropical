/* Relatorios da loja: periodo com atalhos, indicadores com comparacao, graficos interativos, tabela e exportacao */
'use strict';
const RPT = [
  { k: 'sales', n: 'Vendas', ic: '📈', d: 'Faturamento, lucro e ticket por dia', perm: 'sales.view', grp: 'Vendas' },
  { k: 'products', n: 'Produtos', ic: '🏆', d: 'Mais vendidos e lucratividade', perm: 'reports.view', grp: 'Vendas' },
  { k: 'categories', n: 'Categorias', ic: '🗂️', d: 'Quanto cada categoria vende e lucra', perm: 'reports.view', grp: 'Vendas' },
  { k: 'methods', n: 'Formas de pagamento', ic: '💳', d: 'Pix, cartão, dinheiro e taxas', perm: 'reports.view', grp: 'Vendas' },
  { k: 'hours', n: 'Horários de pico', ic: '⏰', d: 'Dias e horas que mais vendem', perm: 'reports.view', grp: 'Vendas' },
  { k: 'sellers', n: 'Vendedores', ic: '👥', d: 'Ranking, vendas e ticket médio', perm: 'reports.view', grp: 'Equipe e clientes' },
  { k: 'customers', n: 'Clientes', ic: '🙋', d: 'Quem mais compra e quem deve', perm: 'reports.view', grp: 'Equipe e clientes' },
  { k: 'stock', n: 'Estoque', ic: '📦', d: 'Valor em estoque e itens abaixo do mínimo', perm: 'stock.view', grp: 'Estoque e compras' },
  { k: 'suppliers', n: 'Fornecedores', ic: '🚚', d: 'Compras por fornecedor', perm: 'reports.view', mod: 'suppliers', grp: 'Estoque e compras' },
  { k: 'finance', n: 'Financeiro', ic: '💰', d: 'Receitas, despesas e saldo', perm: 'finance.view', mod: 'finance', grp: 'Financeiro' },
  { k: 'cash', n: 'Caixa', ic: '🧮', d: 'Fechamentos e diferenças', perm: 'finance.view', grp: 'Financeiro' },
  { k: 'returns_by_user', n: 'Cancelamentos e devoluções', ic: '🕵️', d: 'Por operador: cancelamentos, devoluções, trocas, descontos e diferenças de caixa', perm: 'finance.view', grp: 'Equipe e clientes' },
];
const PRESETS = [['today', 'Hoje'], ['yesterday', 'Ontem'], ['7', '7 dias'], ['30', '30 dias'], ['month', 'Este mês'], ['lastmonth', 'Mês passado'], ['90', '90 dias'], ['year', 'Este ano']];
const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function presetRange(p) {
  const t = new Date(); t.setHours(12, 0, 0, 0);
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  if (p === 'today') return [iso(t), iso(t)];
  if (p === 'yesterday') return [iso(add(t, -1)), iso(add(t, -1))];
  if (p === 'month') return [iso(new Date(t.getFullYear(), t.getMonth(), 1, 12)), iso(t)];
  if (p === 'lastmonth') return [iso(new Date(t.getFullYear(), t.getMonth() - 1, 1, 12)), iso(new Date(t.getFullYear(), t.getMonth(), 0, 12))];
  if (p === 'year') return [iso(new Date(t.getFullYear(), 0, 1, 12)), iso(t)];
  return [iso(add(t, -(Number(p) - 1))), iso(t)];
}
function prevRange(from, to) {
  const a = new Date(from + 'T12:00:00'), b = new Date(to + 'T12:00:00');
  const days = Math.round((b - a) / 864e5) + 1;
  const pb = new Date(a); pb.setDate(pb.getDate() - 1); const pa = new Date(pb); pa.setDate(pa.getDate() - (days - 1));
  return [iso(pa), iso(pb), days];
}
const sum = (rows, k) => rows.reduce((t, r) => t + Number(r[k] || 0), 0);
const delta = (now, before) => (before > 0 ? ((now - before) / before) * 100 : null);
const MONEY_KEYS = /total|gross|discount|profit|value|amount|expected|closing|difference|ticket|open_balance|fees|net/;
const RCOL = ['#13a36e', '#1d4373', '#5fb4e8', '#7a5af8', '#e8743b', '#c98a0b', '#0f7f9a', '#d64545', '#3a2f7a', '#8fb339'];
const shortDay = (d) => { const [, m, dd] = d.split('-'); return `${dd}/${m}`; };
const tipMoney = { callbacks: { label: (c) => ` ${c.dataset.label ? c.dataset.label + ': ' : ''}${fmt.money(c.parsed.y ?? c.parsed.x ?? c.parsed)}` } };
const baseOpts = (extra = {}) => ({ responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
  plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0b2545', padding: 12, cornerRadius: 10, ...tipMoney } },
  scales: { y: { beginAtZero: true, grid: { color: '#eef2f7' }, border: { display: false }, ticks: { callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR') } }, x: { grid: { display: false }, border: { display: false } } }, ...extra });

route('/loja/relatorios', async (q) => {
  const page = layout('Relatórios');
  const avail = RPT.filter((r) => can(r.perm) && (r.k === 'sales' || hasModule('reports')) && (!r.mod || hasModule(r.mod)));
  const locked = RPT.filter((r) => can(r.perm) && !avail.includes(r));
  const cur = avail.find((r) => r.k === q.r) || avail[0];
  if (!cur) return mount(page, html`<div class="card empty">Nenhum relatório disponível para o seu perfil.</div>`);
  const preset = q.p || (q.from ? 'custom' : '30');
  const [from, to] = preset === 'custom' ? [q.from || daysAgo(30), q.to || today()] : presetRange(preset);
  const [pf, pt, days] = prevRange(from, to);
  const nav = (o) => go('/loja/relatorios' + qs({ r: cur.k, p: preset, from: preset === 'custom' ? from : '', to: preset === 'custom' ? to : '', ...o }));
  const groups = [...new Set(avail.map((r) => r.grp))];

  mount(page, html`<div class="rp">
    <div class="rp-head"><div><h1>${cur.ic} ${cur.n}</h1><div class="muted">${cur.d} · ${from === to ? fmt.date(from) : `${fmt.date(from)} a ${fmt.date(to)}`}${cur.k !== 'stock' ? html` <span class="small">(comparado com ${fmt.date(pf)} a ${fmt.date(pt)})</span>` : ''}</div></div>
      <div class="rp-exp"><button class="btn ghost" id="xl">${icon('download')} Excel</button><button class="btn ghost" id="csv">CSV</button><button class="btn ghost" id="pr">🖨️ Imprimir / PDF</button></div></div>
    <div class="rp-period">${cur.k === 'stock' ? html`<span class="muted small">O estoque mostra a posição atual.</span>` : html`<div class="seg">${PRESETS.map(([k, l]) => html`<button data-p="${k}" class="${preset === k ? 'on' : ''}">${l}</button>`)}<button data-p="custom" class="${preset === 'custom' ? 'on' : ''}">Personalizado</button></div>
      <div class="rp-custom ${preset === 'custom' ? '' : 'hidden'}"><input type="date" id="from" value="${from}"><span>até</span><input type="date" id="to" value="${to}"><button class="btn green sm" id="ap">Aplicar</button></div>`}</div>
    <div class="rp-layout">
      <aside class="rp-menu">${groups.map((g) => html`<div class="rp-grp">${g}</div>${avail.filter((r) => r.grp === g).map((r) => html`<button class="rp-item ${r.k === cur.k ? 'on' : ''}" data-r="${r.k}"><span class="ic">${r.ic}</span><span><b>${r.n}</b><small>${r.d}</small></span></button>`)}`)}
        ${locked.length ? html`<div class="rp-grp">Disponível em planos superiores</div>${locked.map((r) => html`<div class="rp-item locked"><span class="ic">🔒</span><span><b>${r.n}</b><small>${r.d}</small></span></div>`)}` : ''}</aside>
      <section class="rp-main"><div id="kp" class="rp-kpis"><div class="rp-skel"></div><div class="rp-skel"></div><div class="rp-skel"></div><div class="rp-skel"></div></div>
        <div class="card rp-chart-card"><div class="row space"><h3 id="ct"></h3><div class="seg sm" id="mt"></div></div><div id="cbox" class="rp-chart"><canvas id="ch"></canvas></div><div id="extra"></div></div>
        <div class="card"><div class="row space"><h3>Detalhamento</h3><span class="small muted" id="tot"></span></div><div id="tb"></div></div></section>
    </div></div>`);

  $$('.rp-item[data-r]').forEach((b) => b.onclick = () => nav({ r: b.dataset.r }));
  $$('[data-p]').forEach((b) => b.onclick = () => { if (b.dataset.p === 'custom') { $('.rp-custom').classList.remove('hidden'); $$('[data-p]').forEach((x) => x.classList.toggle('on', x === b)); return; } go('/loja/relatorios' + qs({ r: cur.k, p: b.dataset.p })); });
  const ap = $('#ap'); if (ap) ap.onclick = () => { const f = $('#from').value, t = $('#to').value; if (!f || !t || f > t) return toast('Período inválido', 'err'); go('/loja/relatorios' + qs({ r: cur.k, p: 'custom', from: f, to: t })); };

  const compare = !['stock', 'cash', 'finance'].includes(cur.k);
  const [d, prev] = await Promise.all([GET(`/store/reports/${cur.k}` + qs({ from, to })), compare ? GET(`/store/reports/${cur.k}` + qs({ from: pf, to: pt })).catch(() => null) : null]);
  if (currentRoute().path !== '/loja/relatorios' || !document.body.contains(page)) return; // usuario ja saiu da tela
  const rows = d.rows, prows = prev?.rows || [];

  // ---------- exportacao ----------
  $('#xl').onclick = () => download(`/store/reports/${cur.k}` + qs({ from, to, format: 'xlsx' }));
  $('#csv').onclick = () => {
    const lines = [d.columns.map((c) => `"${c.header}"`).join(';'), ...rows.map((r) => d.columns.map((c) => { const v = r[c.key]; return typeof v === 'number' ? String(v).replace('.', ',') : `"${String(v ?? '').replace(/"/g, '""')}"`; }).join(';'))];
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `relatorio-${cur.k}-${from}-a-${to}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // ---------- indicadores ----------
  const kpi = (label, now, before, f = fmt.money, opts = {}) => ({ label, v: f(now), p: before == null ? null : delta(now, before), inv: opts.inv, hint: opts.hint });
  let K = [];
  const R = (k) => sum(rows, k), P = (k) => (prev ? sum(prows, k) : null);
  if (cur.k === 'sales') {
    const t = R('total'), n = R('count'), pt2 = P('total'), pn = P('count');
    K = [kpi('Faturamento líquido', t, pt2), kpi('Vendas', n, pn, (v) => fmt.num(v, 0)), kpi('Ticket médio', n ? t / n : 0, pn ? pt2 / pn : null), kpi('Lucro após taxas', R('profit'), P('profit'), fmt.money, { hint: `taxas ${fmt.money(R('fees'))} · descontos ${fmt.money(R('discount'))}` })];
  } else if (cur.k === 'products') {
    const t = R('total');
    K = [kpi('Faturamento', t, P('total')), kpi('Itens vendidos', R('qty'), P('qty'), (v) => fmt.num(v)), kpi('Lucro bruto', R('profit'), P('profit')), kpi('Margem média', t ? R('profit') / t * 100 : 0, null, fmt.pct, { hint: `${rows.length} produto(s) vendido(s)` })];
  } else if (cur.k === 'categories') {
    const t = R('total'); const top = rows[0];
    K = [kpi('Faturamento', t, P('total')), kpi('Lucro bruto', R('profit'), P('profit')), kpi('Margem média', t ? R('profit') / t * 100 : 0, null, fmt.pct), { label: 'Categoria líder', v: top ? top.name : '—', hint: top ? `${fmt.pct(top.total / t * 100)} do faturamento` : '' }];
  } else if (cur.k === 'methods') {
    const t = R('total'); const top = rows[0];
    K = [kpi('Total recebido', t, P('total')), kpi('Taxas pagas', R('fees'), P('fees'), fmt.money, { inv: true }), kpi('Líquido', R('net'), P('net')), { label: 'Mais usada', v: top ? top.method : '—', hint: top ? `${fmt.pct(top.total / t * 100)} do total` : '' }];
  } else if (cur.k === 'hours') {
    const byH = {}; rows.forEach((r) => { byH[r.hour] = (byH[r.hour] || 0) + r.total; });
    const byD = {}; rows.forEach((r) => { byD[r.weekday_name] = (byD[r.weekday_name] || 0) + r.total; });
    const bh = Object.entries(byH).sort((a, b) => b[1] - a[1])[0], bd = Object.entries(byD).sort((a, b) => b[1] - a[1])[0];
    K = [kpi('Faturamento', R('total'), P('total')), kpi('Vendas', R('count'), P('count'), (v) => fmt.num(v, 0)), { label: 'Horário mais forte', v: bh ? `${bh[0]}h às ${Number(bh[0]) + 1}h` : '—', hint: bh ? fmt.money(bh[1]) : '' }, { label: 'Melhor dia da semana', v: bd ? bd[0] : '—', hint: bd ? fmt.money(bd[1]) : '' }];
  } else if (cur.k === 'sellers') {
    const top = rows[0];
    K = [kpi('Total vendido', R('total'), P('total')), kpi('Vendas', R('count'), P('count'), (v) => fmt.num(v, 0)), kpi('Ticket médio', R('count') ? R('total') / R('count') : 0, P('count') ? P('total') / P('count') : null), { label: 'Destaque', v: top ? top.name : '—', hint: top ? fmt.money(top.total) : '' }];
  } else if (cur.k === 'customers') {
    const buyers = rows.filter((r) => r.purchases > 0);
    K = [kpi('Comprado por clientes identificados', R('total'), P('total')), kpi('Clientes que compraram', buyers.length, prev ? prows.filter((r) => r.purchases > 0).length : null, (v) => fmt.num(v, 0)), kpi('Ticket médio', R('purchases') ? R('total') / R('purchases') : 0, null), kpi('Fiado em aberto', R('open_balance'), null, fmt.money, { inv: true })];
  } else if (cur.k === 'stock') {
    const low = rows.filter((r) => Number(r.quantity) <= Number(r.min_stock) && Number(r.min_stock) > 0), zero = rows.filter((r) => Number(r.quantity) <= 0);
    K = [{ label: 'Valor em estoque (custo)', v: fmt.money(R('cost_value')) }, { label: 'Valor em estoque (venda)', v: fmt.money(R('price_value')), hint: `lucro potencial ${fmt.money(R('price_value') - R('cost_value'))}` }, { label: 'Abaixo do mínimo', v: low.length, bad: low.length > 0 }, { label: 'Sem estoque', v: zero.length, bad: zero.length > 0 }];
  } else if (cur.k === 'suppliers') {
    K = [kpi('Total comprado', R('total'), P('total')), kpi('Compras recebidas', R('purchases'), P('purchases'), (v) => fmt.num(v, 0)), { label: 'Fornecedores ativos', v: rows.filter((r) => r.purchases > 0).length }, { label: 'Principal', v: rows[0]?.purchases ? rows[0].name : '—' }];
  } else if (cur.k === 'finance') {
    const inc = sum(rows.filter((r) => r.kind === 'Receita'), 'amount'), exp = sum(rows.filter((r) => r.kind === 'Despesa'), 'amount');
    K = [{ label: 'Receitas', v: fmt.money(inc) }, { label: 'Despesas', v: fmt.money(exp), bad: exp > inc }, { label: 'Saldo do período', v: fmt.money(inc - exp), bad: inc - exp < 0, good: inc - exp >= 0 }, { label: 'Lançamentos', v: rows.length }];
  } else if (cur.k === 'returns_by_user') {
    const lost = R('cancel_value') + R('return_value'), sold = R('sales_total'), worst = [...rows].sort((a, b) => Number(b.pct) - Number(a.pct))[0];
    K = [{ label: 'Cancelado + devolvido', v: fmt.money(lost), hint: `${fmt.num(R('cancel_n'), 0)} cancelamentos · ${fmt.num(R('return_n'), 0)} devoluções · ${fmt.num(R('exchange_n'), 0)} trocas` },
      { label: '% sobre o vendido', v: sold ? fmt.pct(lost / sold * 100) : '—', bad: sold && lost / sold > 0.05 }, { label: 'Maior % por operador', v: worst && Number(worst.pct) > 0 ? `${worst.name} (${fmt.num(worst.pct)}%)` : '—', bad: worst && Number(worst.pct) > 10 },
      { label: 'Diferenças de caixa', v: fmt.money(R('cash_difference')), bad: R('cash_difference') < 0, hint: `${fmt.num(R('cash_diff_count'), 0)} fechamento(s) com diferença` }];
  } else if (cur.k === 'cash') {
    const closed = rows.filter((r) => r.closed_at), diff = sum(closed, 'difference'), bad = closed.filter((r) => Number(r.difference) !== 0);
    K = [{ label: 'Caixas fechados', v: closed.length, hint: `${rows.length - closed.length} aberto(s)` }, { label: 'Diferença acumulada', v: fmt.money(diff), bad: diff < 0, good: diff === 0 }, { label: 'Fechamentos com diferença', v: bad.length, bad: bad.length > 0 }, { label: 'Dinheiro contado', v: fmt.money(sum(closed, 'closing_amount')) }];
  }
  mount($('#kp'), K.map((k, i) => html`<div class="rp-kpi ${k.bad ? 'bad' : ''} ${k.good ? 'good' : ''}" style="animation-delay:${i * 60}ms"><div class="k">${k.label}</div><div class="v">${k.v}</div>
    ${k.p != null ? html`<div class="d ${(k.p >= 0) !== Boolean(k.inv) ? 'up' : 'down'}">${k.p >= 0 ? '▲' : '▼'} ${fmt.pct(Math.abs(k.p))} <span>vs período anterior</span></div>` : ''}${k.hint ? html`<div class="h">${k.hint}</div>` : ''}</div>`));

  // ---------- graficos ----------
  let chartObj = null;
  const draw = (cfg) => { if (!window.Chart || !$('#ch')) return; if (chartObj) chartObj.destroy(); chartObj = new Chart($('#ch'), cfg); App.charts.push(chartObj); };
  const metrics = (list, start, render) => {
    mount($('#mt'), list.map(([k, l]) => html`<button data-m="${k}" class="${k === start ? 'on' : ''}">${l}</button>`));
    $$('#mt button').forEach((b) => b.onclick = () => { $$('#mt button').forEach((x) => x.classList.toggle('on', x === b)); render(b.dataset.m); });
    render(start);
  };
  const empty = !rows.length || (['sales', 'products', 'categories', 'methods', 'hours', 'sellers'].includes(cur.k) && !R(cur.k === 'methods' ? 'total' : cur.k === 'hours' ? 'count' : cur.k === 'sales' ? 'count' : 'total'));
  if (empty && cur.k !== 'stock') { $('#ct').textContent = 'Sem dados no período'; mount($('#cbox'), html`<div class="rp-empty"><div class="big">📭</div>Nenhum movimento entre ${fmt.date(from)} e ${fmt.date(to)}.<div class="small muted">Escolha outro período acima.</div></div>`); }
  else if (cur.k === 'sales') {
    $('#ct').textContent = 'Evolução diária';
    const g = $('#ch').getContext('2d').createLinearGradient(0, 0, 0, 320); g.addColorStop(0, '#13a36e'); g.addColorStop(1, '#13a36e22');
    // dias sem venda aparecem com zero
    const map = Object.fromEntries(rows.map((r) => [r.day, r])); const all = [];
    for (let x = new Date(from + 'T12:00:00'); iso(x) <= to; x.setDate(x.getDate() + 1)) all.push(map[iso(x)] || { day: iso(x), count: 0, total: 0, profit: 0 });
    const show = all.length > 120 ? all.slice(-120) : all;
    metrics([['total', 'Faturamento'], ['count', 'Nº de vendas'], ['ticket', 'Ticket médio'], ['profit', 'Lucro']], 'total', (m) => {
      const val = (r) => (m === 'ticket' ? (r.count ? r.total / r.count : 0) : Number(r[m] || 0));
      const isMoney = m !== 'count';
      draw({ type: show.length > 45 ? 'line' : 'bar', data: { labels: show.map((r) => shortDay(r.day)), datasets: [{ label: { total: 'Faturamento', count: 'Vendas', ticket: 'Ticket médio', profit: 'Lucro' }[m], data: show.map(val), backgroundColor: show.length > 45 ? '#13a36e22' : g, borderColor: '#13a36e', borderRadius: 7, maxBarThickness: 40, fill: true, tension: .35, pointRadius: 0 },
        ...(m === 'total' ? [{ type: 'line', label: 'Lucro', data: show.map((r) => Number(r.profit || 0)), borderColor: '#1d4373', backgroundColor: '#1d4373', borderWidth: 2, tension: .35, pointRadius: 2 }] : [])] },
      options: baseOpts({ plugins: { legend: { display: m === 'total', position: 'bottom' }, tooltip: { backgroundColor: '#0b2545', padding: 12, cornerRadius: 10, callbacks: { label: (c) => ` ${c.dataset.label}: ${isMoney ? fmt.money(c.parsed.y) : fmt.num(c.parsed.y, 0)}` } } },
        scales: { y: { beginAtZero: true, grid: { color: '#eef2f7' }, border: { display: false }, ticks: { callback: (v) => (isMoney ? 'R$ ' + Number(v).toLocaleString('pt-BR') : v), precision: 0 } }, x: { grid: { display: false }, border: { display: false } } },
        onClick: (_e, el) => { if (el[0]) go('/loja/vendas' + qs({ from: show[el[0].index].day, to: show[el[0].index].day })); } }) });
    });
    mount($('#extra'), html`<p class="small muted">Dica: clique em um dia do gráfico para ver as vendas daquele dia.</p>`);
  } else if (['products', 'categories', 'sellers', 'customers', 'suppliers'].includes(cur.k)) {
    const lbl = { products: 'Top 10 produtos', categories: 'Por categoria', sellers: 'Ranking de vendedores', customers: 'Top 10 clientes', suppliers: 'Top fornecedores' }[cur.k];
    $('#ct').textContent = lbl;
    const ms = { products: [['total', 'Faturamento'], ['qty', 'Quantidade'], ['profit', 'Lucro'], ['margin', 'Margem %']], categories: [['total', 'Faturamento'], ['profit', 'Lucro'], ['qty', 'Quantidade']],
      sellers: [['total', 'Total'], ['count', 'Vendas'], ['ticket', 'Ticket médio']], customers: [['total', 'Total comprado'], ['purchases', 'Compras'], ['open_balance', 'Fiado em aberto']], suppliers: [['total', 'Total'], ['purchases', 'Compras']] }[cur.k];
    metrics(ms, ms[0][0], (m) => {
      const top = [...rows].filter((r) => Number(r[m]) > 0).sort((a, b) => Number(b[m]) - Number(a[m])).slice(0, 10);
      const isMoney = MONEY_KEYS.test(m), isPct = m === 'margin';
      if (cur.k === 'categories' && m !== 'qty') {
        draw({ type: 'doughnut', data: { labels: top.map((r) => r.name), datasets: [{ data: top.map((r) => Number(r[m])), backgroundColor: RCOL, borderColor: '#fff', borderWidth: 3, hoverOffset: 12 }] },
          options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: (c) => ` ${c.label}: ${fmt.money(c.parsed)} (${fmt.pct(c.parsed / top.reduce((t, r) => t + Number(r[m]), 0) * 100)})` } } } } });
        return;
      }
      draw({ type: 'bar', data: { labels: top.map((r) => (r.name.length > 28 ? r.name.slice(0, 27) + '…' : r.name)), datasets: [{ label: ms.find((x) => x[0] === m)[1], data: top.map((r) => Number(r[m])), backgroundColor: top.map((_, i) => RCOL[i % RCOL.length]), borderRadius: 8, maxBarThickness: 30 }] },
        options: baseOpts({ indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0b2545', padding: 12, cornerRadius: 10, callbacks: { title: (c) => top[c[0].dataIndex].name, label: (c) => ' ' + (isPct ? fmt.pct(c.parsed.x) : isMoney ? fmt.money(c.parsed.x) : fmt.num(c.parsed.x)) } } },
          scales: { x: { beginAtZero: true, grid: { color: '#eef2f7' }, border: { display: false }, ticks: { callback: (v) => (isPct ? v + '%' : isMoney ? 'R$ ' + Number(v).toLocaleString('pt-BR') : v) } }, y: { grid: { display: false }, border: { display: false } } } }) });
    });
    if (cur.k === 'products' && rows.length) {
      const t = R('total'); let acc = 0; const a = rows.filter((r) => { acc += r.total; return acc - r.total < t * 0.8; }).length;
      mount($('#extra'), html`<div class="rp-insight">💡 <b>${a} produto(s)</b> (${fmt.pct(a / rows.length * 100)} do que foi vendido) respondem por <b>80% do faturamento</b>. Cuide para que eles nunca faltem.</div>`);
    }
  } else if (cur.k === 'methods') {
    $('#ct').textContent = 'Participação no recebido';
    const colorOf = (c) => PAY_COLORS[c] || '#999';
    draw({ type: 'doughnut', data: { labels: rows.map((r) => r.method), datasets: [{ data: rows.map((r) => r.total), backgroundColor: rows.map((r) => colorOf(r.code)), borderColor: '#fff', borderWidth: 3, hoverOffset: 12 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '64%', plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: (c) => ` ${c.label}: ${fmt.money(c.parsed)} (${fmt.pct(c.parsed / R('total') * 100)})` } } } } });
    mount($('#extra'), html`<div class="rp-pays">${rows.map((r) => html`<div><i style="background:${colorOf(r.code)}"></i><b>${r.method}</b><span>${fmt.money(r.total)}</span><small>${r.count} venda(s)${r.fees ? ` · taxas ${fmt.money(r.fees)}` : ''}</small></div>`)}</div>
      ${R('fees') ? '' : html`<p class="small muted">Cadastre as taxas da sua maquininha em Configurações → Taxas para ver o valor líquido de cada forma de pagamento.</p>`}`);
  } else if (cur.k === 'hours') {
    $('#ct').textContent = 'Mapa de calor: quando sua loja vende';
    const dn = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
    const hs = rows.map((r) => r.hour); const h0 = Math.min(...hs, 7), h1 = Math.max(...hs, 20);
    const cell = {}; rows.forEach((r) => { cell[`${r.weekday}-${r.hour}`] = r; });
    const max = Math.max(1, ...rows.map((r) => r.total));
    metrics([['total', 'Faturamento'], ['count', 'Nº de vendas']], 'total', (m) => {
      const mx = Math.max(1, ...rows.map((r) => r[m]));
      mount($('#cbox'), html`<div class="heat"><div class="heat-row head"><span></span>${Array.from({ length: h1 - h0 + 1 }, (_, i) => html`<span>${h0 + i}h</span>`)}</div>
        ${dn.map((n, di) => html`<div class="heat-row"><span class="dn">${n}</span>${Array.from({ length: h1 - h0 + 1 }, (_, i) => { const r = cell[`${di + 1}-${h0 + i}`]; const v = r ? r[m] : 0; const a = v / mx;
          return html`<span class="hc" style="--a:${a.toFixed(3)}" title="${n} ${h0 + i}h: ${r ? `${r.count} venda(s) · ${fmt.money(r.total)}` : 'sem vendas'}">${v ? (m === 'count' ? v : '') : ''}</span>`; })}</div>`)}
        <div class="heat-leg"><span>menos</span><i style="--a:.1"></i><i style="--a:.35"></i><i style="--a:.6"></i><i style="--a:.85"></i><i style="--a:1"></i><span>mais</span></div></div>`);
      void max;
    });
    mount($('#extra'), html`<p class="small muted">Passe o mouse (ou toque) em um quadrado para ver as vendas daquela hora. Use o mapa para planejar escalas da equipe e promoções nos horários fracos.</p>`);
  } else if (cur.k === 'stock') {
    $('#ct').textContent = 'Onde está o dinheiro parado (valor a custo)';
    const top = [...rows].sort((a, b) => b.cost_value - a.cost_value).slice(0, 10);
    draw({ type: 'bar', data: { labels: top.map((r) => r.name), datasets: [{ label: 'Valor a custo', data: top.map((r) => r.cost_value), backgroundColor: '#1d4373', borderRadius: 8, maxBarThickness: 30 }, { label: 'Valor de venda', data: top.map((r) => r.price_value), backgroundColor: '#13a36e', borderRadius: 8, maxBarThickness: 30 }] },
      options: baseOpts({ indexAxis: 'y', plugins: { legend: { display: true, position: 'bottom' }, tooltip: { backgroundColor: '#0b2545', callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt.money(c.parsed.x)}` } } }, scales: { x: { beginAtZero: true, ticks: { callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR') } }, y: { grid: { display: false } } } }) });
  } else if (cur.k === 'finance') {
    $('#ct').textContent = 'Receitas × despesas por dia';
    const byDay = {}; rows.forEach((r) => { const k = r.occurred_on; byDay[k] = byDay[k] || { inc: 0, exp: 0 }; if (r.kind === 'Receita') byDay[k].inc += r.amount; else if (r.kind === 'Despesa') byDay[k].exp += r.amount; });
    const ks = Object.keys(byDay).sort();
    draw({ type: 'bar', data: { labels: ks.map(shortDay), datasets: [{ label: 'Receitas', data: ks.map((k) => byDay[k].inc), backgroundColor: '#13a36e', borderRadius: 6 }, { label: 'Despesas', data: ks.map((k) => -byDay[k].exp), backgroundColor: '#d64545', borderRadius: 6 }] },
      options: baseOpts({ plugins: { legend: { display: true, position: 'bottom' }, tooltip: { backgroundColor: '#0b2545', callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt.money(Math.abs(c.parsed.y))}` } } }, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, ticks: { callback: (v) => 'R$ ' + Math.abs(v).toLocaleString('pt-BR') } } } }) });
    const cats = {}; rows.filter((r) => r.kind === 'Despesa').forEach((r) => { cats[r.category || 'Outras'] = (cats[r.category || 'Outras'] || 0) + r.amount; });
    const ce = Object.entries(cats).sort((a, b) => b[1] - a[1]); const ct = ce.reduce((t, x) => t + x[1], 0);
    if (ce.length) mount($('#extra'), html`<h4 style="margin:16px 0 8px">Para onde foi o dinheiro</h4>${ce.slice(0, 8).map(([k, v], i) => html`<div class="rp-bar"><span>${k}</span><div class="track"><div class="fill go" style="--w:${Math.max(3, v / ce[0][1] * 100)}%;background:${RCOL[i % RCOL.length]}"></div></div><b>${fmt.money(v)}</b><small>${fmt.pct(v / ct * 100)}</small></div>`)}`);
  } else if (cur.k === 'returns_by_user') {
    $('#ct').textContent = 'Cancelado e devolvido por operador';
    draw({ type: 'bar', data: { labels: rows.map((r) => r.name), datasets: [{ label: 'Cancelado', data: rows.map((r) => Number(r.cancel_value)), backgroundColor: '#d64545', borderRadius: 6 }, { label: 'Devolvido', data: rows.map((r) => Number(r.return_value)), backgroundColor: '#c98a0b', borderRadius: 6 }] },
      options: baseOpts({ plugins: { legend: { display: true }, tooltip: { backgroundColor: '#0b2545', ...tipMoney } }, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR') } } } }) });
    mount($('#extra'), html`<p class="small muted">Atenção a quem tem % alto, muitos cancelamentos logo depois da venda ou diferenças de caixa repetidas. Cada cancelamento e devolução fica registrado na auditoria, com motivo e horário.</p>`);
  } else if (cur.k === 'cash') {
    $('#ct').textContent = 'Diferença em cada fechamento';
    const closed = rows.filter((r) => r.closed_at).reverse();
    draw({ type: 'bar', data: { labels: closed.map((r) => `#${r.id}`), datasets: [{ label: 'Diferença', data: closed.map((r) => Number(r.difference || 0)), backgroundColor: closed.map((r) => (Number(r.difference) < 0 ? '#d64545' : Number(r.difference) > 0 ? '#c98a0b' : '#13a36e')), borderRadius: 6, maxBarThickness: 26 }] },
      options: baseOpts({ plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0b2545', callbacks: { title: (c) => `Caixa ${c[0].label} · ${closed[c[0].dataIndex].closed_at}`, label: (c) => ` Diferença: ${fmt.money(c.parsed.y)}` } } }, scales: { y: { ticks: { callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR') } }, x: { grid: { display: false } } } }) });
    mount($('#extra'), html`<p class="small muted">Verde: caixa sem diferença · Vermelho: faltou dinheiro · Amarelo: sobrou dinheiro.</p>`);
  }

  // ---------- tabela ----------
  const cols = d.columns.map((c) => ({ key: c.key, label: c.header, num: typeof rows[0]?.[c.key] === 'number',
    fmt: MONEY_KEYS.test(c.key) ? (v) => (c.key === 'difference' && Number(v) ? html`<b class="${v < 0 ? 'txt-red' : ''}">${fmt.money(v)}</b>` : fmt.money(v)) : c.key === 'margin' ? (v) => html`<span class="mg ${v >= 30 ? 'hi' : v < 10 ? 'lo' : ''}">${fmt.pct(v)}</span>` : c.key === 'day' || c.key === 'occurred_on' ? (v) => fmt.date(v) : c.key === 'quantity' && cur.k === 'stock' ? (v, r) => html`<span class="${Number(v) <= Number(r.min_stock) && Number(r.min_stock) > 0 ? 'txt-red' : ''}"><b>${fmt.num(v)}</b></span>` : undefined }));
  if (['products', 'categories', 'sellers', 'customers', 'methods'].includes(cur.k) && R('total')) cols.push({ key: '_share', label: '% do total', num: true, fmt: (_v, r) => html`<span class="share"><i style="width:${Math.min(100, r.total / R('total') * 100)}%"></i>${fmt.pct(r.total / R('total') * 100)}</span>` });
  dataTable($('#tb'), { rows, columns: cols, empty: 'Nenhum registro no período.', onRow: cur.k === 'sales' ? (r) => go('/loja/vendas' + qs({ from: r.day, to: r.day })) : undefined });
  const moneyCols = d.columns.filter((c) => MONEY_KEYS.test(c.key) && c.key !== 'ticket' && typeof rows[0]?.[c.key] === 'number');
  $('#tot').textContent = rows.length && moneyCols.length && cur.k !== 'cash' ? 'Totais: ' + moneyCols.map((c) => `${c.header} ${fmt.money(R(c.key))}`).join(' · ') : '';

  // ---------- impressao ----------
  $('#pr').onclick = () => {
    const img = $('#ch') && chartObj ? chartObj.toBase64Image() : null;
    printHtml(html`<div class="rp-print"><h2>${App.state.me.company.trade_name} — Relatório de ${cur.n}</h2><p>${fmt.date(from)} a ${fmt.date(to)} · emitido em ${fmt.dt(new Date())}</p>
      <div class="rp-print-k">${K.map((k) => html`<div><small>${k.label}</small><b>${k.v}</b></div>`)}</div>${img ? html`<img src="${img}" alt="">` : ''}
      <table><thead><tr>${d.columns.map((c) => html`<th>${c.header}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${d.columns.map((c) => html`<td>${typeof r[c.key] === 'number' && MONEY_KEYS.test(c.key) ? fmt.money(r[c.key]) : c.key === 'margin' ? fmt.pct(r[c.key]) : r[c.key] ?? ''}</td>`)}</tr>`)}</tbody></table></div>`, 'a4');
  };
  setTimeout(() => $$('.rp .fill').forEach((f) => f.classList.add('go')), 50);
}, S);
