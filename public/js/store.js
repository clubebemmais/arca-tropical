/* Painel do Cliente (loja) */
'use strict';
const S = { roles: ['owner', 'manager', 'cashier', 'stockist', 'finance', 'seller'], auth: true };
const writable = () => !['suspended', 'pending', 'cancelled', 'ended'].includes(App.state.me?.company?.subscription_status) && App.state.me?.company?.status !== 'suspended' && !App.state.me?.impersonation;
const card = (page) => { const b = document.createElement('div'); b.className = 'card'; page.appendChild(b); return b; };

const PAY_COLORS = { cash: '#13a36e', pix: '#5fb4e8', debit: '#1d4373', credit: '#7a5af8', transfer: '#c98a0b', store_credit: '#e8743b' };
const pctChange = (now, before) => (before > 0 ? ((now - before) / before) * 100 : null);
const trend = (p, label) => (p == null ? html`<span class="tr">sem base de comparação</span>` : html`<span class="tr ${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${fmt.pct(Math.abs(p))} ${label}</span>`);

route('/loja', async () => {
  const page = layout('Dashboard da loja');
  const d = await GET('/store/dashboard');
  if (currentRoute().path !== '/loja' || !document.body.contains(page)) return; // usuario ja saiu da tela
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
  if (typeof bizDashboard === 'function') bizDashboard(page).catch(() => {});
  $$('.dash-big .v').forEach((el) => countUp(el, Number(el.dataset.v), el.dataset.t === 'money' ? fmt.money : (x) => Math.round(x).toLocaleString('pt-BR')));
  ['#7fe0b8', '#13a36e', '#5fb4e8', '#ffd166'].forEach((col, i) => spark($('#sp' + i), big[i][5].map(Number), col));

  // grafico principal
  let main;
  const draw = (k) => {
    if (!window.Chart || !$('#main')) return; if (main) main.destroy();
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
  goalCard($('.dash')); onboardingCard($('.dash'));
}, S);

// ---------------- PRODUTOS ----------------
// O cadastro de produto (productForm) fica em products.js
// A tela de Produtos fica em products.js

// ---------------- ESTOQUE ----------------
// /loja/estoque: ver pages.js

// ---------------- VENDAS ----------------
function receiptHtml(s) {
  const cfg = (typeof Store !== 'undefined' && Store.cfg()) || {};
  const ci = s.company_info || {};
  return html`<div class="receipt"><div style="text-align:center"><b class="rc-name">${s.company}</b>${ci.legal_name && ci.legal_name !== s.company ? html`<br>${ci.legal_name}` : ''}${ci.cnpj ? html`<br>CNPJ ${ci.cnpj}` : ''}${ci.address ? html`<br>${ci.address}` : ''}${ci.phone ? html`<br>Tel. ${ci.phone}` : ''}<br>${s.branch}<br>Comprovante de venda nº ${s.id}<br>${fmt.dt(s.created_at)}</div><hr>
    ${s.items.map((i) => html`<div>${i.name}</div><div class="row space"><span>${fmt.num(i.quantity)} x ${fmt.money(i.unit_price)}${i.discount ? ` (-${fmt.money(i.discount)})` : ''}</span><span>${fmt.money(i.total)}</span></div>${Number(i.returned_qty) > 0 ? html`<div class="small">↩ devolvido: ${fmt.num(i.returned_qty)}</div>` : ''}`)}<hr>
    <div class="row space"><span>Subtotal</span><span>${fmt.money(s.subtotal)}</span></div>${s.discount ? html`<div class="row space"><span>Descontos</span><span>-${fmt.money(s.discount)}</span></div>` : ''}
    <div class="row space"><b>TOTAL</b><b>${fmt.money(s.total)}</b></div>${s.payments.map((p) => html`<div class="row space"><span>${PAY_NAMES[p.method]}${p.installments > 1 ? ` ${p.installments}x` : ''}</span><span>${fmt.money(p.amount)}</span></div>`)}
    ${s.change ? html`<div class="row space"><span>Troco</span><span>${fmt.money(s.change)}</span></div>` : ''}
    ${Number(s.returned_total) > 0 ? html`<div class="row space"><span>Devolvido</span><span>-${fmt.money(s.returned_total)}</span></div>` : ''}<hr>
    ${s.customer ? html`<div>Cliente: ${s.customer}</div>` : ''}<div>Vendedor: ${s.seller || '—'}</div>${s.status !== 'completed' ? html`<div><b>${STATUS[s.status][0].toUpperCase()}</b></div>` : ''}
    ${s.cashback > 0 && cfg.receipt?.show_cashback !== false ? html`<hr><div style="text-align:center">🎁 Cashback ganho: <b>${fmt.money(s.cashback)}</b>${s.customer_balance != null ? html`<br>Saldo para a próxima compra: ${fmt.money(s.customer_balance)}` : ''}</div>` : ''}
    ${cfg.receipt?.footer ? html`<div style="text-align:center;margin-top:8px;white-space:pre-line">${cfg.receipt.footer}</div>` : ''}
    <div style="text-align:center;margin-top:8px">Documento sem valor fiscal</div></div>`;
}
async function showSale(id) {
  const [s] = await Promise.all([GET('/store/sales/' + id), Store.settings().catch(() => null)]);
  const m = modal({ title: `Venda #${s.id}`, size: 'sm', footer: true, body: receiptHtml(s) });
  const extra = saleActions(s, m.footer);
  const partial = Number(s.returned_total) > 0;
  const onlyFree = (s.payments || []).some((p) => ['store_credit', 'balance'].includes(p.method));
  if (s.status === 'completed' && writable()) mount(extra, html`${partial ? '' : html`<button class="btn danger sm" id="cn">Cancelar</button> <button class="btn danger sm" id="dv">Devolver tudo</button> `}${onlyFree ? '' : html`<button class="btn sm" id="dvi">↩ Devolver itens</button>`}`);
  const dvi = $('#dvi', m.footer); if (dvi) dvi.onclick = () => { m.close(); returnItemsForm(s); };
  const rev = (kind) => async () => {
    const fields = [{ name: 'reason', label: 'Motivo', required: true }];
    if (kind === 'return') fields.push(s.customer_id ? { name: 'refund', label: 'Como devolver o valor', type: 'select', empty: false, options: [['cash', 'Estornar (dinheiro / cartão / Pix)'], ['voucher', `Vale-troca: crédito no saldo de ${s.customer}`]] }
      : { type: 'section', label: 'Vale-troca disponível apenas para vendas com cliente identificado' });
    if (!can('sales.cancel')) fields.push({ type: 'section', label: 'Autorização do supervisor' }, { name: 'email', label: 'E-mail do supervisor', type: 'email', required: true, col: 6 }, { name: 'password', label: 'Senha', type: 'password', required: true, col: 6 });
    m.close();
    await openForm({ title: kind === 'cancel' ? 'Cancelar venda' : 'Registrar devolução', size: 'sm', fields, submitLabel: 'Confirmar', onSubmit: async (v) => {
      const r = await POST(`/store/sales/${id}/${kind}`, { reason: v.reason, refund: v.refund, authorization: v.email ? { email: v.email, password: v.password } : undefined });
      toast(kind === 'cancel' ? 'Venda cancelada; estoque e caixa estornados' : r.voucher ? `Devolução registrada: ${fmt.money(r.voucher)} de vale-troca no saldo do cliente` : 'Devolução registrada', 'ok'); renderRoute();
    } });
  };
  const cn = $('#cn', m.footer); if (cn) { cn.onclick = rev('cancel'); $('#dv', m.footer).onclick = rev('return'); }
  if (s.returns?.length) m.body.insertAdjacentHTML('beforeend', toHtml(html`<div class="card" style="margin-top:8px"><b>Devoluções</b>${s.returns.map((r) => html`<div class="small" style="margin-top:4px">${fmt.dt(r.created_at)} · ${fmt.money(r.amount)} · ${{ cash: 'dinheiro', pix: 'Pix', voucher: 'vale-troca' }[r.refund] || r.refund}${r.user_name ? ' · ' + r.user_name : ''}<br><span class="muted">${r.items.map((i) => `${fmt.num(i.quantity)}× ${s.items.find((x) => Number(x.id) === Number(i.sale_item_id))?.name || i.description || 'item'}`).join(', ')} — ${r.reason}</span></div>`)}</div>`));
  if (typeof spNfce === 'function') spNfce(s, m.footer).catch(() => {});
  return s;
}
/** Devolucao de alguns itens da venda (troca de um produto, item com defeito). */
function returnItemsForm(s) {
  const left = s.items.map((i) => ({ ...i, left: Math.round((Number(i.quantity) - Number(i.returned_qty || 0)) * 1000) / 1000 })).filter((i) => i.left > 0);
  const fields = [{ type: 'section', label: 'Quanto devolver de cada item (deixe 0 nos que ficam com o cliente)' },
    ...left.map((i) => ({ name: 'q' + i.id, label: `${i.name} — vendido ${fmt.num(i.quantity)}${Number(i.returned_qty) ? `, já devolvido ${fmt.num(i.returned_qty)}` : ''}`, type: 'number', step: 'any', col: 12 })),
    { name: 'reason', label: 'Motivo', required: true, placeholder: 'Produto com defeito, troca de tamanho…' },
    { name: 'refund', label: 'Como devolver o valor', type: 'select', empty: false, options: [['cash', 'Dinheiro do caixa'], ['pix', 'Pix'], ...(s.customer_id ? [['voucher', `Vale-troca no saldo de ${s.customer}`]] : [])] }];
  if (!can('sales.cancel')) fields.push({ type: 'section', label: 'Autorização do supervisor' }, { name: 'email', label: 'E-mail do supervisor', type: 'email', required: true, col: 6 }, { name: 'password', label: 'Senha', type: 'password', required: true, col: 6 });
  return openForm({ title: `↩ Devolver itens da venda #${s.id}`, size: 'sm', fields, values: Object.fromEntries(left.map((i) => ['q' + i.id, 0])), submitLabel: 'Registrar devolução',
    intro: html`<p class="small muted">O valor devolvido é proporcional ao que o cliente pagou (já com os descontos). O estoque volta na hora.</p>`,
    onSubmit: async (v) => {
      const items = left.map((i) => ({ sale_item_id: i.id, quantity: Number(String(v['q' + i.id] || 0).replace(',', '.')) })).filter((x) => x.quantity > 0);
      if (!items.length) throw new Error('Informe a quantidade de pelo menos um item');
      for (const x of items) { const i = left.find((y) => y.id === x.sale_item_id); if (x.quantity > i.left) throw new Error(`${i.name}: só restam ${fmt.num(i.left)} para devolver`); }
      const r = await POST(`/store/sales/${s.id}/return-items`, { items, reason: v.reason, refund: v.refund, authorization: v.email ? { email: v.email, password: v.password } : undefined });
      toast(r.refund === 'voucher' ? `${fmt.money(r.refunded)} de vale-troca no saldo do cliente` : `Devolução registrada: devolver ${fmt.money(r.refunded)} ao cliente`, 'ok'); renderRoute();
    } });
}
// /loja/vendas: ver pages.js

// (Clientes: ver growth.js)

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
    rows, toolbar: w ? html`<button class="btn ghost" id="nfe">📄 Importar nota fiscal (XML)</button><a class="btn ghost" href="#/loja/sugestao-compra">🛒 Sugestão de compra</a><button class="btn green" id="new">${icon('plus')} Cotação / ordem de compra</button>` : '',
    columns: [{ key: 'id', label: '#' }, { key: 'created_at', label: 'Data', fmt: fmt.date }, { key: 'supplier', label: 'Fornecedor' }, { key: 'nfe_number', label: 'NF-e', fmt: (v) => (v ? `nº ${v}` : '') }, { key: 'branch', label: 'Loja' }, { key: 'total', label: 'Total', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'received_at', label: 'Recebida em', fmt: fmt.date }],
    actions: w ? (p) => [
      { label: 'Receber mercadoria', cls: 'green', show: ['ordered', 'quote'].includes(p.status), onClick: () => openForm({ title: `Entrada da compra #${p.id}`, size: 'sm', intro: html`<p class="muted small">Lança o estoque, atualiza o custo dos produtos e gera as contas a pagar.</p>`, fields: [{ name: 'due_date', label: '1º vencimento', type: 'date', required: true }, { name: 'installments', label: 'Parcelas', type: 'number', min: 1 }], values: { due_date: today(), installments: 1 }, onSubmit: async (v) => { await POST(`/store/purchases/${p.id}/receive`, v); toast('Mercadoria recebida', 'ok'); renderRoute(); } }) },
      { label: 'Cancelar', cls: 'danger', show: ['ordered', 'quote'].includes(p.status), onClick: () => guard(async () => { if (await confirmBox('Cancelar esta compra?')) { await POST(`/store/purchases/${p.id}/cancel`); renderRoute(); } }) },
    ] : null,
  });
  if (w) $('#nfe').onclick = () => guard(nfeImport);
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
    if (i === 1 || i === 2) { mount(body, html`<div class="banner info">As contas agora têm uma tela própria, com parcelamento, contas que se repetem todo mês, baixa em lote e cobrança pelo WhatsApp.</div><a class="btn green" href="#/loja/contas?t=${i === 1 ? 'payable' : 'receivable'}">Abrir Contas a ${i === 1 ? 'pagar' : 'receber'} →</a>`); return; }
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
// (Relatórios: ver reports.js)

// ---------------- FUNCIONARIOS ----------------
// /loja/funcionarios: ver pages.js

// ---------------- CONFIGURACOES / ASSINATURA ----------------
// /loja/configuracoes: ver pages.js

// /loja/assinatura: ver pages.js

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
    ${pgHero({ pill: '🧩 Integrações', title: 'Loja de aplicativos', text: 'Conecte o ARCA às plataformas que você já usa: lojas virtuais, marketplaces, CRM, crédito, assinatura eletrônica e mais. Escolha um aplicativo e solicite a integração: nossa equipe entra em contato para ativar.',
      stats: [['Aplicativos disponíveis', apps.length], ['Ativos na sua loja', mine.filter((a) => a.request_status === 'active').length], ['Solicitações em andamento', mine.filter((a) => a.request_status !== 'active').length], ['Categorias', APP_CATS.length - 1]] })}
    ${mine.length ? html`<div class="pg-mine"><b>Suas integrações</b>${mine.map((a) => html`<button class="pg-mi" data-mine="${a.id}">${appAvatar(a.name)}<span>${a.name}</span>${badge(a.request_status)}</button>`)}</div>` : ''}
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
  $$('[data-mine]').forEach((b) => b.onclick = () => openApp(apps.find((a) => String(a.id) === b.dataset.mine)));
  $$('#cats button').forEach((b) => b.onclick = () => { cat = b.dataset.c; $$('#cats button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  $$('#tags button').forEach((b) => b.onclick = () => { tag = b.dataset.t; $$('#tags button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  $('#q').oninput = (e) => { term = e.target.value; draw(); };
  $('#mine').onchange = (e) => { onlyMine = e.target.checked; draw(); };
  draw();
}, S);
