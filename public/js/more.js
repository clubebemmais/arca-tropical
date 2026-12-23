'use strict';
/* Balanco de estoque pelo celular, Mercado Livre e Shopee, entregas do catalogo e mensalidade no cartao. */
const MX = { roles: ['owner', 'manager', 'cashier', 'stockist', 'finance', 'seller'], auth: true };

// ======================= BALANCO DE ESTOQUE =======================
route('/loja/balanco', async (q) => {
  const page = layout('Balanço de estoque');
  if (!q.id) {
    const list = await GET('/store/stock-counts');
    const open = list.find((c) => c.status === 'open');
    mount(page, html`${pgHero({ pill: '📋 Balanço', title: 'Conte o estoque pelo celular', text: 'Leia o código de barras com a câmera (ou com o leitor do caixa) e o sistema soma sozinho. No fim, você vê o que sobrou e o que faltou e ajusta o estoque com um toque.',
        actions: html`<button class="btn lg lp-white" id="bcn">${open ? '▶ Continuar balanço aberto' : '+ Começar balanço'}</button>` })}
      <div class="card"><h3 style="margin-top:0">Balanços anteriores</h3><div id="bcl"></div></div>`);
    $('#bcn').onclick = () => guard(async () => { const r = open || await POST('/store/stock-counts', {}); go('/loja/balanco?id=' + r.id); });
    const ST = { open: ['Em contagem', 'amber'], applied: ['Aplicado', 'green'], cancelled: ['Cancelado', 'gray'] };
    dataTable($('#bcl'), { rows: list, empty: 'Nenhum balanço ainda.', columns: [{ key: 'name', label: 'Balanço' }, { key: 'branch', label: 'Loja' }, { key: 'items', label: 'Produtos contados', num: true }, { key: 'status', label: 'Situação', fmt: (v) => html`<span class="badge ${ST[v][1]}">${ST[v][0]}</span>` },
      { key: 'summary', label: 'Resultado', fmt: (v) => (v ? html`<small>▲ ${v.up} · ▼ ${v.down} · = ${v.same}${v.zeroed ? ` · zerados ${v.zeroed}` : ''} · ${fmt.money(v.value)}</small>` : '') }, { key: 'user_name', label: 'Quem começou' }],
      actions: (r) => [{ label: r.status === 'open' ? 'Continuar' : 'Ver', onClick: () => go('/loja/balanco?id=' + r.id) }] });
    return;
  }
  let c = await GET('/store/stock-counts/' + q.id);
  const editable = c.status === 'open';
  mount(page, html`<div class="card"><div class="row space" style="flex-wrap:wrap;gap:8px"><div><h3 style="margin:0">${c.name}</h3><small class="muted">${c.branch} · ${editable ? 'em contagem' : c.status === 'applied' ? 'aplicado em ' + fmt.dt(c.applied_at) : 'cancelado'}</small></div><a class="btn ghost sm" href="#/loja/balanco">← Balanços</a></div>
    ${editable ? html`<div class="row" style="gap:6px;margin-top:12px;flex-wrap:wrap"><button class="btn green lg" id="bcam" style="flex:1;min-width:200px">📷 Ler com a câmera</button>
      <input id="bcode" placeholder="ou digite / bipe o código e Enter" style="flex:2;min-width:200px" autocomplete="off" inputmode="numeric">
      <label class="row small" style="gap:4px;align-items:center">Qtd <input id="bqty" type="number" value="1" step="any" style="width:80px"></label></div>
      <div id="blast" class="small" style="margin-top:8px;min-height:20px"></div>` : ''}</div>
    <div class="card"><div class="row space"><h3 style="margin:0">Contados <span class="muted" id="bcnt"></span></h3>${pgChips('bcf', [['all', 'Todos'], ['diff', 'Com diferença'], ['ok', 'Batendo']], 'all')}</div><div id="bct"></div></div>
    ${editable ? html`<div class="card" id="bend"></div>` : ''}`);
  let filter = 'all';
  const draw = () => {
    const rows = c.items.filter((r) => filter === 'all' || (filter === 'diff' ? r.diff !== 0 : r.diff === 0));
    $('#bcnt').textContent = `(${c.items.length})`;
    dataTable($('#bct'), { rows, search: true, empty: 'Nenhum produto contado ainda. Comece lendo os códigos.', columns: [{ key: 'name', label: 'Produto', fmt: (v, r) => html`<b>${v}</b><div class="small muted">${r.barcode || r.sku || ''}</div>` },
      { key: 'counted', label: 'Contado', num: true, fmt: (v) => fmt.num(v) }, { key: 'expected', label: 'No sistema', num: true, fmt: (v) => fmt.num(v) }, { key: 'diff', label: 'Diferença', num: true, fmt: (v) => (v === 0 ? html`<span class="badge green">ok</span>` : html`<b style="color:${v > 0 ? '#0b7a50' : '#b42318'}">${v > 0 ? '+' : ''}${fmt.num(v)}</b>`) }],
      actions: (r) => (editable ? [{ label: 'Corrigir', onClick: () => openForm({ title: r.name, size: 'sm', fields: [{ name: 'qty', label: 'Quantidade contada', type: 'number', required: true }], values: { qty: r.counted }, onSubmit: async (v) => { await POST(`/store/stock-counts/${c.id}/scan`, { product_id: r.product_id, qty: Number(v.qty), mode: 'set' }); await reload(); } }) },
        { label: '✕', onClick: () => guard(async () => { await DEL(`/store/stock-counts/${c.id}/items/${r.product_id}`); await reload(); }) }] : []) });
    if (editable) {
      const nc = c.not_counted;
      mount($('#bend'), html`<h3 style="margin-top:0">Encerrar o balanço</h3><p class="small muted">Os produtos contados ficam com a quantidade contada. ${nc && nc.products ? html`Há <b>${nc.products}</b> produto(s) com estoque que não foram contados.` : ''}</p>
        ${nc && nc.products ? html`<label class="row small" style="gap:6px;align-items:center"><input type="checkbox" id="bzero" style="width:auto"> Zerar o estoque dos produtos que não foram contados (use só se contou a loja inteira)</label>` : ''}
        <div class="row" style="gap:8px;margin-top:8px"><button class="btn green" id="bapp">✓ Aplicar ajustes no estoque</button><button class="btn ghost" id="bcan">Cancelar balanço</button></div>`);
      $('#bapp').onclick = () => guard(async () => {
        const diffs = c.items.filter((r) => r.diff !== 0).length; const zero = $('#bzero')?.checked;
        if (!(await confirmBox(`Aplicar o balanço? ${diffs} produto(s) com diferença terão o estoque ajustado${zero ? ' e os não contados serão zerados' : ''}.`, { okLabel: 'Aplicar', danger: false }))) return;
        const r = await POST(`/store/stock-counts/${c.id}/apply`, { zero_missing: !!zero });
        toast(`Balanço aplicado: ${r.up} a mais, ${r.down} a menos (${fmt.money(r.value)} a preço de custo)`, 'ok'); go('/loja/balanco');
      });
      $('#bcan').onclick = () => guard(async () => { if (!(await confirmBox('Cancelar este balanço? Nada muda no estoque.'))) return; await POST(`/store/stock-counts/${c.id}/cancel`); go('/loja/balanco'); });
    }
  };
  const reload = async () => { c = await GET('/store/stock-counts/' + c.id); draw(); };
  pgBindChips('bcf', (k) => { filter = k; draw(); });
  draw();
  if (!editable) return;
  const beepOk = () => { try { const a = new (window.AudioContext || window.webkitAudioContext)(); const o = a.createOscillator(); o.frequency.value = 1200; o.connect(a.destination); o.start(); setTimeout(() => { o.stop(); a.close(); }, 90); } catch { /* sem som */ } };
  const scan = async (code) => {
    code = String(code || '').trim(); if (!code) return false;
    try {
      const r = await POST(`/store/stock-counts/${c.id}/scan`, { code, qty: Number($('#bqty').value || 1) });
      beepOk(); mount($('#blast'), html`✅ <b>${r.name}</b>: contado <b>${fmt.num(r.counted)}</b> · no sistema ${fmt.num(r.expected)}`);
      await reload(); return true;
    } catch (e) { mount($('#blast'), html`<span style="color:#b42318">⚠ ${e.message}</span>`); if (navigator.vibrate) navigator.vibrate(200); return false; }
  };
  const inp = $('#bcode'); inp.focus();
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = inp.value; inp.value = ''; scan(v); } };
  $('#bcam').onclick = async () => { for (;;) { const code = await scanBarcode('Aponte para o código. Feche para parar.'); if (!code) break; await scan(code); } };
}, { ...MX, can: () => can('stock.view') });

// ======================= MERCADO LIVRE E SHOPEE =======================
route('/loja/marketplaces', async (q) => {
  const page = layout('Mercado Livre e Shopee');
  if (q.ok) { toast(q.ok, 'ok'); history.replaceState(null, '', '#/loja/marketplaces'); }
  if (q.erro) { toast(q.erro, 'err'); history.replaceState(null, '', '#/loja/marketplaces'); }
  const d = await GET('/store/marketplaces');
  const LOGO = { ml: '🟡', shopee: '🟠' };
  mount(page, html`${pgHero({ pill: '🛒 Marketplaces', title: 'Venda no Mercado Livre e na Shopee sem trabalho dobrado', text: 'As vendas dos marketplaces entram aqui e baixam o estoque. Quando o estoque muda no sistema (venda no balcão, compra, balanço), os anúncios são atualizados sozinhos.',
      stats: d.channels.map((c) => [c.name, c.account ? `${c.month.n} venda(s) no mês` : 'não conectado', c.account ? fmt.money(c.month.total) : '']) })}
    <div class="grid2">${d.channels.map((c) => html`<div class="card"><h3 style="margin-top:0">${LOGO[c.channel]} ${c.name} ${c.account ? html`<span class="badge green">Conectado</span>` : ''}</h3>
      ${c.account ? html`<p class="small muted">Conta: <b>${c.account.name || c.account.seller_id}</b> · última sincronização: ${c.account.last_sync_at ? fmt.dt(c.account.last_sync_at) : 'ainda não'}${c.account.last_error ? html`<br><span style="color:#b42318">⚠ ${c.account.last_error}</span>` : ''}</p>
        <p class="small">Anúncios vinculados a produtos: <b>${c.account.linked}</b> de ${c.account.listings}</p>
        ${d.can_edit ? html`<label class="row small" style="gap:6px;align-items:center"><input type="checkbox" data-ss="${c.channel}" ${c.account.sync_stock ? raw('checked') : ''} style="width:auto"> Atualizar o estoque dos anúncios automaticamente</label>
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px"><button class="btn green sm" data-sy="${c.channel}">↻ Sincronizar agora</button><button class="btn ghost sm" data-ls="${c.channel}">🔗 Vincular anúncios</button><button class="btn danger sm" data-dc="${c.channel}">Desconectar</button></div>` : ''}`
      : c.ready ? html`<p class="small muted">Entre com a sua conta do ${c.name} e autorize o ARCA. Depois, os anúncios com o mesmo SKU (ou código de barras) dos produtos daqui são vinculados sozinhos.</p>${d.can_edit ? html`<button class="btn green" data-cn="${c.channel}">Conectar ${c.name}</button>` : ''}`
      : html`<p class="small muted">A integração com o ${c.name} está sendo liberada pelo ARCA. Assim que estiver pronta, o botão de conectar aparece aqui.</p>`}</div>`)}</div>
    <div class="card"><h3 style="margin-top:0">Últimas vendas dos marketplaces</h3><div id="mko"></div></div>`);
  dataTable($('#mko'), { rows: d.orders, empty: 'Nenhuma venda ainda.', columns: [{ key: 'created_at', label: 'Quando', fmt: (v, r) => fmt.dt(r.ordered_at || v) }, { key: 'channel', label: 'Canal', fmt: (v) => (v === 'ml' ? 'Mercado Livre' : 'Shopee') }, { key: 'external_id', label: 'Pedido' }, { key: 'buyer', label: 'Comprador' },
    { key: 'items', label: 'Itens', fmt: (v) => html`<small>${v.map((i) => `${i.qty}× ${i.title}`).join(', ')}${v.some((i) => !i.product_id) ? html` <span class="badge amber" title="Sem produto vinculado: estoque não baixou">sem vínculo</span>` : ''}</small>` }, { key: 'total', label: 'Total', num: true, fmt: (v) => fmt.money(v) }, { key: 'status', label: 'Situação', fmt: (v) => (v === 'cancelled' ? html`<span class="badge gray">Cancelado</span>` : html`<span class="badge green">Pago</span>`) }] });
  $$('[data-cn]').forEach((b) => b.onclick = () => guard(async () => { const r = await GET(`/store/marketplaces/${b.dataset.cn}/connect`); location.href = r.url; }));
  $$('[data-sy]').forEach((b) => b.onclick = () => guard(async () => { b.disabled = true; const r = await POST(`/store/marketplaces/${b.dataset.sy}/sync`); toast(`${r.imported} venda(s) nova(s) · ${r.stock} anúncio(s) com estoque atualizado`, 'ok'); renderRoute(); }));
  $$('[data-ss]').forEach((i) => i.onchange = () => guard(async () => { await PUT(`/store/marketplaces/${i.dataset.ss}`, { sync_stock: i.checked }); toast('Salvo', 'ok'); }));
  $$('[data-dc]').forEach((b) => b.onclick = () => guard(async () => { if (!(await confirmBox('Desconectar? As vendas param de entrar e o estoque dos anúncios para de ser atualizado.'))) return; await DEL(`/store/marketplaces/${b.dataset.dc}`); renderRoute(); }));
  $$('[data-ls]').forEach((b) => b.onclick = () => guard(async () => {
    const ch = b.dataset.ls;
    toast('Buscando seus anúncios…');
    const r = await POST(`/store/marketplaces/${ch}/listings/refresh`);
    const [rows, prods] = await Promise.all([GET(`/store/marketplaces/${ch}/listings`), GET('/store/products').catch(() => [])]);
    const m = modal({ title: `Anúncios · ${r.linked} de ${r.total} vinculados`, size: 'lg', body: html`<p class="small muted">Vinculamos sozinhos os anúncios com o mesmo SKU ou código de barras. Escolha o produto dos que faltam (os sem vínculo aparecem primeiro).</p><datalist id="mkp">${prods.map((p) => html`<option value="${p.name} #${p.id}">`)}</datalist><div id="mkl"></div>` });
    dataTable($('#mkl', m.body), { rows, columns: [{ key: 'title', label: 'Anúncio', fmt: (v, x) => html`<b>${v}</b><div class="small muted">${x.external_id}${x.sku ? ' · SKU ' + x.sku : ''}</div>` },
      { key: 'product_name', label: 'Produto no sistema', fmt: (v, x) => html`<input list="mkp" data-lk="${x.id}" value="${v ? `${v} #${x.product_id}` : ''}" placeholder="Escolha o produto" style="min-width:220px">` }, { key: 'stock', label: 'Estoque', num: true, fmt: (v, x) => (x.product_id ? fmt.num(v) : '—') }] });
    $$('[data-lk]', m.body).forEach((i) => i.onchange = () => guard(async () => { const id = /#(\d+)$/.exec(i.value)?.[1]; if (i.value && !id) return toast('Escolha um produto da lista', 'err'); await PUT(`/store/marketplaces/listings/${i.dataset.lk}`, { product_id: id ? Number(id) : null }); toast(id ? 'Vinculado' : 'Vínculo removido', 'ok'); }));
  }));
}, { ...MX, roles: ['owner', 'manager'] });

// ======================= ENTREGAS (catalogo) =======================
function mxDelivery(o, couriers) {
  const act = couriers.filter((k) => k.active);
  openForm({ title: `Entrega do pedido ${o.code}`, size: 'sm', intro: html`<p class="small">${o.customer_name} · ${o.address || ''}${o.zone ? ' · ' + o.zone : ''}</p>${act.length ? '' : html`<p class="small muted">Cadastre os entregadores na aba 🛵 Entregadores.</p>`}`,
    fields: [{ name: 'courier_id', label: 'Entregador', type: 'select', options: act.map((k) => [k.id, k.name]) }, { name: 'status', label: 'Situação', type: 'select', empty: false, options: [['waiting', '📦 Aguardando saída'], ['out', '🛵 Saiu para entrega (avisa o cliente)'], ['delivered', '✅ Entregue']] }],
    values: { courier_id: o.courier_id || '', status: o.delivery_status || 'waiting' }, submitLabel: 'Salvar',
    onSubmit: async (v) => {
      const r = await POST(`/store/catalog/orders/${o.id}/delivery`, { courier_id: v.courier_id ? Number(v.courier_id) : null, status: v.status });
      if (v.status === 'out' && r.whatsapp !== 'sent') { if (await confirmBox('O WhatsApp automático não está ligado para este aviso. Abrir o WhatsApp para avisar o cliente?', { okLabel: 'Abrir WhatsApp', danger: false })) waOpen(o.customer_phone, `Olá, ${firstName(o.customer_name)}! Seu pedido ${o.code} da ${App.state.me.company.trade_name} saiu para entrega${r.courier_id ? ` com ${couriers.find((k) => Number(k.id) === Number(r.courier_id))?.name || 'nosso entregador'}` : ''}. Já já chega aí! 🛵`); }
      toast('Entrega atualizada', 'ok'); renderRoute();
    } });
}
function mxCouriers(body, couriers, edit) {
  mount(body, html`<p class="small muted">Cada entregador recebe um link pessoal. Pelo celular ele vê os pedidos para entregar, abre o mapa, avisa que saiu (o cliente recebe a mensagem) e marca como entregue.</p>
    ${edit ? html`<button class="btn green" id="kn">+ Novo entregador</button>` : ''}<div id="kl" style="margin-top:8px"></div>`);
  const store = App.state.me.company.trade_name;
  const abs = (u) => (u && u.startsWith('/') ? location.origin + u : u);
  couriers.forEach((k) => { k.url = abs(k.url); });
  const share = (k) => (k.url = abs(k.url), 0) || (k.phone ? waOpen(k.phone, `Olá, ${firstName(k.name)}! Este é o seu link de entregas da ${store}. Salve nos favoritos: ${k.url}`) : sbCopy(k.url));
  const form = (k) => openForm({ title: k ? k.name : 'Novo entregador', size: 'sm', fields: [{ name: 'name', label: 'Nome', required: true }, { name: 'phone', label: 'WhatsApp', placeholder: '(11) 99999-0000' }, ...(k ? [{ name: 'active', label: 'Ativo', type: 'checkbox' }, { name: 'new_link', label: 'Trocar o link (o antigo para de funcionar)', type: 'checkbox' }] : [])],
    values: k || { active: true }, onSubmit: async (v) => { const r = k ? await PUT('/store/couriers/' + k.id, { name: v.name, phone: v.phone || null, active: !!v.active, new_link: !!v.new_link }) : await POST('/store/couriers', { name: v.name, phone: v.phone || null }); toast('Entregador salvo', 'ok'); if (!k) share(r); renderRoute(); } });
  const kn = $('#kn', body); if (kn) kn.onclick = () => form(null);
  dataTable($('#kl', body), { rows: couriers, search: false, empty: 'Nenhum entregador cadastrado.', columns: [{ key: 'name', label: 'Entregador', fmt: (v, k) => html`<b>${v}</b>${k.active ? '' : html` <span class="badge gray">inativo</span>`}<div class="small muted">${k.phone || ''}</div>` }, { key: 'out_now', label: 'Em rota agora', num: true }, { key: 'delivered_30d', label: 'Entregas em 30 dias', num: true }],
    actions: (k) => [{ label: '🔗 Link', onClick: () => share(k) }, { label: 'Editar', show: edit, onClick: () => form(k) }] });
}

// ======================= MENSALIDADE NO CARTAO =======================
function mxCardBadge(v) {
  return v === 'authorized' ? html`<span class="badge green">💳 Ativo</span>` : v === 'pending' ? html`<span class="badge amber">Aguardando cliente</span>` : v === 'paused' ? html`<span class="badge gray">Pausado</span>` : v === 'cancelled' ? html`<span class="badge gray">Cancelado</span>` : html`<span class="muted small">—</span>`;
}
function mxCard(r, after) {
  const show = (x) => {
    const m = modal({ title: `Cartão recorrente · ${r.customer_name}`, size: 'sm', footer: true, body: html`<p>Situação: ${mxCardBadge(x.card_status)}</p>
      ${x.card_link && x.card_status === 'pending' ? html`<p class="small muted">Mande este link para o cliente cadastrar o cartão no Mercado Pago. Depois disso a mensalidade de <b>${fmt.money(r.amount)}</b> é cobrada todo mês sozinha e a baixa acontece aqui automaticamente.</p><p><code class="secret">${x.card_link}</code></p>` : ''}
      ${x.card_status === 'authorized' ? html`<p class="small muted">O cliente cadastrou o cartão. As cobranças aprovadas dão baixa sozinhas nas mensalidades em aberto (o sistema confere todo dia de manhã).</p>` : ''}` });
    mount(m.footer, html`${x.card_status && x.card_status !== 'cancelled' ? html`<button class="btn danger" id="cxc">Cancelar cartão</button>` : ''}<div class="grow"></div>${x.card_status ? html`<button class="btn ghost" id="cxr">↻ Conferir</button>` : ''}${x.card_link && x.card_status === 'pending' ? html`<button class="btn ghost" id="cxp">Copiar</button><button class="btn wa" id="cxw">Enviar no WhatsApp</button>` : ''}<button class="btn" id="cxn">${x.card_status ? 'Gerar novo link' : 'Gerar link do cartão'}</button>`);
    const b = (id, fn) => { const e = $('#' + id, m.footer); if (e) e.onclick = () => guard(fn); };
    b('cxp', async () => sbCopy(x.card_link));
    b('cxw', async () => openWa(r.whatsapp || r.phone || '', `Olá, ${firstName(r.customer_name)}! Para a sua mensalidade (${r.description}, ${fmt.money(r.amount)}) ser paga sozinha todo mês no cartão, cadastre o cartão neste link seguro do Mercado Pago: ${x.card_link}`));
    b('cxr', async () => { const s = await POST(`/store/plans/${r.id}/card/refresh`); toast(s.paid ? `${s.paid} mensalidade(s) paga(s) no cartão` : 'Conferido', 'ok'); m.close(); after(); });
    b('cxc', async () => { if (!(await confirmBox('Cancelar a cobrança no cartão? O cliente volta a receber o link de Pix.'))) return; await DEL(`/store/plans/${r.id}/card`); m.close(); after(); });
    b('cxn', async () => { m.close(); create(); });
  };
  const create = (email) => guard(async () => {
    try { const x = await POST(`/store/plans/${r.id}/card`, email ? { email } : {}); show(x); } catch (e) {
      if (e.data?.details?.code === 'EMAIL_REQUIRED' || /e-mail/i.test(e.message)) return openForm({ title: 'E-mail do cliente', size: 'sm', intro: html`<p class="small muted">O Mercado Pago pede o e-mail do cliente para a assinatura no cartão.</p>`, fields: [{ name: 'email', label: 'E-mail', type: 'email', required: true }], onSubmit: async (v) => { create(v.email); } });
      throw e;
    }
  });
  if (r.card_status) show(r); else create();
}
