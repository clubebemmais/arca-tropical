/* Area das lojas PRO: sino de avisos, catalogo online, resumo mensal, fidelidade por pontos,
   mensagens do WhatsApp personalizadas, emissao de NFC-e, modo TV das metas e leitor no estoque. */
'use strict';

// ---------------- U2 SINO DE AVISOS ----------------
const SP_KIND = { support_reply: ['💬', 'Suporte', '/loja/suporte'], suggestion: ['💡', 'Sugestão', '/loja/sugestoes'], changelog: ['✨', 'Novidade', '/loja/novidades'], message: ['📣', 'Recado da equipe ARCA', ''], invoice: ['🧾', 'Fatura', '/loja/assinatura'], catalog_order: ['🛍️', 'Pedido do catálogo', '/loja/catalogo'], credit: ['💰', 'Crédito', '/loja/credito'], accounting: ['📚', 'Contabilidade', '/loja/contabilidade'] };
const StoreBell = {
  timer: null, data: null, seen: 0,
  on() { const me = App.state.me; return me?.company && !me.impersonation && me.user.role !== 'admin'; },
  mount() {
    const b = $('#spbell'); if (!b) return;
    b.onclick = (e) => { e.stopPropagation(); this.toggle(); };
    if (this.data) this.paint();
    if (!this.timer) { this.poll(); this.timer = setInterval(() => this.poll(), 60000); }
    spStatusNotice();
  },
  stop() { clearInterval(this.timer); this.timer = null; this.data = null; this.seen = 0; },
  async poll() {
    if (!this.on()) return this.stop();
    try {
      const d = await api('GET', '/store/bell', null, { noRedirect: true });
      const fresh = this.seen ? d.items.filter((n) => n.id > this.seen && !n.read_at) : [];
      this.seen = Math.max(this.seen, d.latest_id || 0);
      this.data = d; this.paint();
      if (fresh.length) { const [ic, l] = SP_KIND[fresh[0].kind] || ['🔔', 'Aviso']; toast(`${ic} ${l}: ${fresh[0].title}`); }
    } catch { /* sem conexao: tenta no proximo ciclo */ }
  },
  count() { const d = this.data; return d ? d.unread + d.live.filter((x) => x.level === 'red').length : 0; },
  paint() {
    const b = $('#spbell'); if (!b) return;
    const n = this.count(), badge = $('.nt-badge', b);
    if (badge) { badge.hidden = !n; badge.textContent = n > 9 ? '9+' : n; }
    b.classList.toggle('has', !!(this.data && (this.data.unread || this.data.live.length)));
  },
  toggle() {
    const old = $('.nt-pop'); if (old) { old.remove(); return; }
    const d = this.data || { live: [], items: [] };
    const pop = document.createElement('div'); pop.className = 'nt-pop sp-pop';
    mount(pop, html`<div class="nt-head"><b>Avisos</b>${d.unread ? html`<button class="linkbtn" id="sprd">Marcar tudo como lido</button>` : ''}</div>
      ${d.live.length ? html`<div class="sp-live">${d.live.map((x) => html`<a class="sp-lv ${x.level}" href="#${x.href}"><span>${x.icon}</span><div><b>${x.title}</b><small>${x.text}</small></div></a>`)}</div>` : ''}
      <div class="nt-list">${d.items.length ? d.items.map((n) => { const [ic, label, to] = SP_KIND[n.kind] || ['🔔', 'Aviso', '']; return html`<a class="nt-it ${n.read_at ? '' : 'unread'}" href="${to ? '#' + to : '#'}" data-nid="${n.id}"><span class="ic">${ic}</span><div class="grow"><small>${label} · ${fmt.dt(n.created_at)}</small><b>${n.title}</b>${n.body ? html`<p>${String(n.body).slice(0, 220)}</p>` : ''}</div></a>`; }) : !d.live.length ? html`<div class="empty">Nenhum aviso por aqui. 🎉</div>` : ''}</div>`);
    document.body.appendChild(pop);
    const close = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('click', close); } };
    setTimeout(() => document.addEventListener('click', close), 0);
    $$('a', pop).forEach((a) => a.addEventListener('click', (e) => { const id = a.dataset.nid; if (a.getAttribute('href') === '#') e.preventDefault(); if (id) api('POST', '/store/bell/read', { ids: [Number(id)] }, { noRedirect: true }).then(() => this.poll()).catch(() => {}); pop.remove(); }));
    const rd = $('#sprd', pop); if (rd) rd.onclick = () => guard(async () => { await POST('/store/bell/read'); pop.remove(); this.poll(); });
  },
};

// ---------------- U3 MENSAGENS DO WHATSAPP PERSONALIZADAS ----------------
function spTpl(key, vars) {
  const t = (Store.cfg().wa_templates || {})[key];
  if (!t || !t.trim()) return null;
  return t.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}
(function wrapMsg() {
  if (typeof MSG === 'undefined') return;
  const base = { ...MSG };
  const loja = () => App.state.me?.company?.trade_name || '';
  MSG.birthday = (c) => spTpl('birthday', { nome: firstName(c.name), loja: loja() }) || base.birthday(c);
  MSG.missing = (c) => spTpl('missing', { nome: firstName(c.name), loja: loja() }) || base.missing(c);
  MSG.collect = (c) => spTpl('collect', { nome: firstName(c.name), loja: loja(), total: brl(c.items.reduce((t, i) => t + i.amount, 0)), parcelas: c.items.map((i) => `• ${fmt.date(i.due_date)} — ${brl(i.amount)}${i.due_date < today() ? ' (vencida)' : ''}`).join('\n') }) || base.collect(c);
})();

// ---------------- U4 CATALOGO ONLINE ----------------
const SP_OST = { new: ['Novo', 'amber'], confirmed: ['Confirmado', 'blue'], done: ['Entregue', 'green'], cancelled: ['Cancelado', 'gray'] };
route('/loja/catalogo', async (q) => {
  const page = layout('Catálogo online');
  const [d, couriers] = await Promise.all([GET('/store/catalog'), GET('/store/couriers').catch(() => [])]);
  const s = d.settings, edit = ['owner', 'manager'].includes(App.state.me.user.role) && writable();
  const newOrders = d.orders.filter((o) => o.status === 'new').length;
  mount(page, html`<div class="pg">${pgHero({ pill: '🛍️ Catálogo online', title: s.enabled && d.url ? 'Seu catálogo está no ar' : 'Venda pelo WhatsApp com um link',
      text: 'Seus clientes veem os produtos e preços pelo celular, montam o carrinho e mandam o pedido pronto no WhatsApp da loja. Os preços e o estoque vêm direto do sistema.',
      actions: d.url && s.enabled ? html`<a class="btn lg lp-white" href="${d.url}" target="_blank" rel="noopener">Abrir catálogo ↗</a><button class="btn ghost" id="cpl">Copiar link</button><button class="btn wa" id="shw">Divulgar no WhatsApp</button>` : '',
      stats: [['Situação', s.enabled ? 'No ar' : 'Desligado', d.url || 'configure abaixo'], ['Produtos no catálogo', d.products.filter((p) => !p.catalog_hidden).length, `de ${d.products.length} ativos`], ['Pedidos novos', newOrders, `${d.orders.length} no total`]] })}
    <div class="card" id="cttabs"></div></div>`);
  const cpl = $('#cpl'); if (cpl) cpl.onclick = () => { navigator.clipboard?.writeText(d.url); toast('Link copiado', 'ok'); };
  const shw = $('#shw'); if (shw) shw.onclick = () => waOpen('', `Confira nossos produtos e faça seu pedido por aqui: ${d.url}`);
  tabs($('#cttabs'), [`📦 Pedidos${newOrders ? ` (${newOrders})` : ''}`, '⚙️ Configurar', '🏷️ Produtos', '📱 Divulgar', `🛵 Entregadores (${couriers.filter((k) => k.active).length})`], (i, body) => {
    if (i === 0) {
      if (!d.orders.length) return mount(body, html`<div class="empty">Nenhum pedido ainda. Quando um cliente enviar um pedido pelo catálogo, ele aparece aqui e no sino de avisos.</div>`);
      mount(body, html`<div class="sp-orders">${d.orders.map((o) => html`<div class="sp-o ${o.status}"><div class="row space" style="gap:8px"><div><b>Pedido ${o.code}</b> <span class="badge ${SP_OST[o.status][1]}">${SP_OST[o.status][0]}</span><div class="small muted">${fmt.dt(o.created_at)} · ${o.customer_name} · ${o.customer_phone}</div></div><b class="sp-ot">${fmt.money(o.total)}</b></div>
        <div class="small">${o.items.map((i) => `${fmt.num(i.qty)} × ${i.name}`).join(' · ')}</div>
        <div class="small muted">${o.delivery === 'entrega' ? `🛵 Entrega: ${o.address}` : '🏪 Retira na loja'}${o.payment ? ` · ${({ pix: 'Pix', cash: 'Dinheiro', debit: 'Débito', credit: 'Crédito' })[o.payment]}` : ''}${o.notes ? ` · Obs.: ${o.notes}` : ''}${o.quote_id ? ` · orçamento nº ${o.quote_id}` : ''}</div>
        ${o.delivery === 'entrega' && o.status !== 'cancelled' ? html`<div class="small" style="margin-top:4px">${{ waiting: '📦 Aguardando saída', out: '🛵 Saiu para entrega', delivered: '✅ Entregue' }[o.delivery_status || 'waiting']}${o.zone ? ` · ${o.zone}` : ''}${o.courier_id ? ` · ${couriers.find((k) => Number(k.id) === Number(o.courier_id))?.name || 'entregador'}` : ''}</div>` : ''}
        <div class="row" style="gap:6px;margin-top:8px"><button class="btn wa sm" data-ow="${o.id}">WhatsApp</button>${o.delivery === 'entrega' && o.status !== 'cancelled' && o.delivery_status !== 'delivered' && edit ? html`<button class="btn ghost sm" data-od="${o.id}">🛵 Entrega</button>` : ''}${edit && o.status === 'new' ? html`<button class="btn green sm" data-os="${o.id}:confirmed">Confirmar</button>` : ''}${edit && !o.quote_id && ['new', 'confirmed'].includes(o.status) && can('sales.create') ? html`<button class="btn ghost sm" data-oq="${o.id}">Gerar orçamento → PDV</button>` : ''}${edit && o.status === 'confirmed' ? html`<button class="btn ghost sm" data-os="${o.id}:done">Marcar entregue</button>` : ''}${edit && ['new', 'confirmed'].includes(o.status) ? html`<button class="btn ghost sm" data-os="${o.id}:cancelled">Cancelar</button>` : ''}</div></div>`)}</div>`);
      $$('[data-ow]', body).forEach((b) => b.onclick = () => { const o = d.orders.find((x) => String(x.id) === b.dataset.ow); waOpen(o.customer_phone, `Olá, ${firstName(o.customer_name)}! Aqui é da ${App.state.me.company.trade_name}. Recebemos seu pedido ${o.code} (${fmt.money(o.total)}).`); });
      $$('[data-od]', body).forEach((b) => b.onclick = () => { const o = d.orders.find((x) => String(x.id) === b.dataset.od); mxDelivery(o, couriers); });
      $$('[data-os]', body).forEach((b) => b.onclick = () => guard(async () => { const [id, st] = b.dataset.os.split(':'); await POST(`/store/catalog/orders/${id}/status`, { status: st }); toast('Pedido atualizado', 'ok'); renderRoute(); }));
      $$('[data-oq]', body).forEach((b) => b.onclick = () => guard(async () => {
        const o = d.orders.find((x) => String(x.id) === b.dataset.oq);
        const qq = await POST('/store/quotes', { customer_name: o.customer_name, customer_phone: o.customer_phone, items: o.items.map((i) => ({ product_id: i.id, quantity: i.qty, unit_price: i.price })), notes: `Pedido ${o.code} do catálogo online${o.delivery === 'entrega' ? ` · entrega: ${o.address} (taxa ${fmt.money(o.delivery_fee)})` : ''}` });
        await POST(`/store/catalog/orders/${o.id}/status`, { status: 'confirmed', quote_id: qq.id }); toast(`Orçamento nº ${qq.id} criado. Abra em Orçamentos para levar ao PDV.`, 'ok'); go('/loja/orcamentos');
      }));
    }
    if (i === 1) {
      const fields = [{ type: 'section', label: 'Endereço e contato' }, { name: 'slug', label: 'Endereço do catálogo', required: true, col: 6, help: `Fica: ${location.origin}/catalogo/<endereço>` }, { name: 'whatsapp', label: 'WhatsApp que recebe os pedidos', required: true, col: 6, placeholder: '(11) 99999-0000' },
        { name: 'enabled', label: 'Catálogo no ar (visível para os clientes)', type: 'checkbox', col: 12 }, { name: 'message', label: 'Recado no topo do catálogo', type: 'textarea', placeholder: 'Ex.: Pedidos até as 18h são entregues no mesmo dia!' },
        { type: 'section', label: 'Entrega e pedido' }, { name: 'pickup', label: 'Retirada na loja', type: 'checkbox', col: 4 }, { name: 'delivery', label: 'Faço entrega', type: 'checkbox', col: 4 }, { name: 'delivery_fee', label: 'Taxa de entrega', type: 'money', col: 4 },
        { name: 'delivery_area', label: 'Onde entrega', col: 8, placeholder: 'Ex.: Centro e bairros vizinhos' }, { name: 'min_order', label: 'Pedido mínimo', type: 'money', col: 4 },
        { name: 'zones_text', label: 'Taxa por bairro (opcional, um por linha)', type: 'textarea', placeholder: 'Centro = 5\nJardim América = 8\nVila Nova = 10', help: 'Preenchido, o cliente escolhe o bairro e a taxa muda sozinha. Vazio, vale a taxa de entrega única acima.' },
        { type: 'section', label: 'Produtos e aparência' }, { name: 'only_in_stock', label: 'Esconder produtos sem estoque', type: 'checkbox', col: 6 }, { name: 'show_stock', label: 'Mostrar quantidade em estoque', type: 'checkbox', col: 6 },
        { name: 'color', label: 'Cor do catálogo', type: 'select', empty: false, col: 6, options: [['#13a36e', 'Verde'], ['#1d4373', 'Azul'], ['#d64545', 'Vermelho'], ['#c98a0b', 'Laranja'], ['#7a5af8', 'Roxo'], ['#142033', 'Preto']] }];
      const form = document.createElement('form'); form.className = 'form';
      const vals = { ...s, slug: d.slug || d.suggested_slug, whatsapp: s.whatsapp || d.whatsapp || '', zones_text: (s.zones || []).map((z) => `${z.name} = ${String(z.fee).replace('.', ',')}`).join('\n') };
      mount(form, html`${fields.map((x) => fieldHtml(x, vals[x.name]))}<div class="c12"><b class="small">Formas de pagamento aceitas</b><div class="row" style="gap:14px;margin-top:6px">${[['pix', 'Pix'], ['cash', 'Dinheiro'], ['debit', 'Débito'], ['credit', 'Crédito']].map(([k, l]) => html`<label><input type="checkbox" name="pay_${k}" ${(s.payments || []).includes(k) ? raw('checked') : ''}> ${l}</label>`)}</div></div>
        ${edit ? html`<div class="c12"><button class="btn green">Salvar catálogo</button></div>` : html`<p class="small muted c12">Somente o proprietário ou o gerente altera o catálogo.</p>`}`);
      body.appendChild(form);
      if (!edit) $$('input,select,textarea,button', form).forEach((x) => { x.disabled = true; });
      form.onsubmit = (e) => { e.preventDefault(); guard(async () => {
        const v = readForm(form, fields);
        const payments = ['pix', 'cash', 'debit', 'credit'].filter((k) => form[`pay_${k}`].checked);
        if (!payments.length) throw new Error('Marque pelo menos uma forma de pagamento');
        if (!v.pickup && !v.delivery) throw new Error('Marque retirada na loja ou entrega');
        const zones = String(v.zones_text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^(.+?)\s*[=:;-]\s*(?:R\$\s*)?([\d.,]+)$/); if (!m) throw new Error(`Bairro sem taxa: "${l}". Use o formato Bairro = 5`); return { name: m[1].trim(), fee: Number(m[2].replace(/\./g, '').replace(',', '.')) || 0 }; });
        await PUT('/store/catalog', { slug: v.slug, settings: { enabled: !!v.enabled, whatsapp: v.whatsapp, message: v.message || '', pickup: !!v.pickup, delivery: !!v.delivery, delivery_fee: Number(v.delivery_fee || 0), delivery_area: v.delivery_area || '', min_order: Number(v.min_order || 0), zones, only_in_stock: !!v.only_in_stock, show_stock: !!v.show_stock, color: v.color, payments } });
        toast('Catálogo salvo', 'ok'); renderRoute();
      }); };
    }
    if (i === 2) {
      mount(body, html`<p class="small muted">Os produtos ativos com preço aparecem no catálogo. Esconda os que não quer vender pela internet e destaque os carros-chefe (aparecem primeiro). A foto vem do cadastro do produto.</p><div id="ctp"></div>`);
      dataTable($('#ctp', body), { rows: d.products, columns: [{ key: 'name', label: 'Produto', fmt: (v, r) => html`${r.has_photo ? '🖼️ ' : ''}<b>${v}</b><div class="small muted">${r.category || 'Sem categoria'}</div>` }, { key: 'price', label: 'Preço', num: true, fmt: (v, r) => (promoActive(r) ? html`<s class="muted small">${fmt.money(v)}</s> ${fmt.money(r.promo_price)}` : fmt.money(v)) }, { key: 'stock', label: 'Estoque', num: true, fmt: (v, r) => (r.kind === 'kit' ? 'kit' : fmt.num(v)) },
        { key: 'catalog_hidden', label: 'No catálogo', fmt: (v, r) => (v ? html`<span class="badge gray">Escondido</span>` : s.only_in_stock && r.kind !== 'kit' && Number(r.stock) <= 0 ? html`<span class="badge amber">Sem estoque</span>` : html`<span class="badge green">Aparece</span>`) }, { key: 'catalog_featured', label: 'Destaque', fmt: (v) => (v ? '⭐' : '') }],
        actions: (r) => (edit ? [{ label: r.catalog_hidden ? 'Mostrar' : 'Esconder', onClick: () => guard(async () => { await PUT(`/store/catalog/products/${r.id}`, { hidden: !r.catalog_hidden }); r.catalog_hidden = !r.catalog_hidden; renderRoute(); }) }, { label: r.catalog_featured ? 'Tirar destaque' : '⭐ Destacar', onClick: () => guard(async () => { await PUT(`/store/catalog/products/${r.id}`, { featured: !r.catalog_featured }); renderRoute(); }) }] : []) });
    }
    if (i === 4) return mxCouriers(body, couriers, edit);
    if (i === 3) {
      if (!d.url || !s.enabled) return mount(body, html`<div class="empty">Ative o catálogo na aba Configurar para gerar o link e o QR Code.</div>`);
      mount(body, html`<div class="sp-share"><div class="sp-qr">${qrSvg(d.url, 6)}</div><div><h3>Seu link</h3><p><a href="${d.url}" target="_blank" rel="noopener">${d.url}</a></p>
        <p class="small muted">Coloque o link na bio do Instagram, no status do WhatsApp e no Google Meu Negócio. Imprima o QR Code e cole no balcão ou na vitrine.</p>
        <div class="row" style="gap:8px"><button class="btn ghost" id="cpl2">Copiar link</button><button class="btn wa" id="shw2">Enviar no WhatsApp</button><button class="btn ghost" id="prq">🖨️ Imprimir cartaz</button></div></div></div>`);
      $('#cpl2', body).onclick = () => { navigator.clipboard?.writeText(d.url); toast('Link copiado', 'ok'); };
      $('#shw2', body).onclick = () => waOpen('', `Confira nossos produtos e faça seu pedido por aqui: ${d.url}`);
      $('#prq', body).onclick = () => printHtml(raw(`<div style="text-align:center;font-family:sans-serif;padding:30px"><h1 style="font-size:34px;margin:0">${toHtml(App.state.me.company.trade_name)}</h1><p style="font-size:22px">Faça seu pedido pelo celular</p><div style="width:320px;margin:20px auto">${toHtml(qrSvg(d.url, 8))}</div><p style="font-size:18px">Aponte a câmera do celular para o código</p><p style="font-size:14px;color:#555">${toHtml(d.url)}</p></div>`), 'a4');
    }
  }, q.t === 'config' ? 1 : 0);
}, { ...S, roles: ['owner', 'manager', 'cashier', 'seller', 'finance'] });

// ---------------- U9 RESUMO DO MES ----------------
route('/loja/resumo', async (q) => {
  const page = layout('Resumo do mês');
  const month = q.mes || monthShift(today().slice(0, 7), -1);
  const r = await GET('/store/monthly-report?month=' + month);
  const arrow = (v) => (v == null ? '' : html`<span class="${v >= 0 ? 'ptpos' : 'ptneg'}">${v >= 0 ? '▲' : '▼'} ${fmt.pct(Math.abs(v))}</span>`);
  mount(page, html`<div class="pg">${pgHero({ pill: '📊 Resumo do mês', title: `${ptMonthLabel(month)}`, text: 'O mesmo resumo que chega por e-mail no começo de cada mês: vendas, lucro, campeões de venda e as contas do mês seguinte.',
      actions: html`<button class="btn ghost" id="rmp">‹ Mês anterior</button><button class="btn ghost" id="rmn">Próximo mês ›</button>${['owner', 'manager'].includes(App.state.me.user.role) ? html`<button class="btn lp-white" id="rms">📧 Enviar por e-mail agora</button>` : ''}`,
      stats: [['Vendas', fmt.money(r.sales.total), html`${r.sales.count} venda(s) ${arrow(r.sales.vs_prev_pct)}`], ['Lucro bruto', fmt.money(r.profit.gross), r.profit.margin_pct != null ? `margem ${fmt.pct(r.profit.margin_pct)}` : ''], ['Resultado', fmt.money(r.profit.result), `despesas ${fmt.money(r.profit.expenses)}`]] })}
    <div class="grid2"><div class="card"><h3>🏆 Campeões de venda</h3>${r.top.length ? html`<ol class="sp-top">${r.top.map((t) => html`<li><b>${t.name}</b><span>${fmt.money(t.total)}</span><small>${fmt.num(t.qty)} vendido(s) · lucro ${fmt.money(t.profit)}</small></li>`)}</ol>` : html`<div class="empty">Sem vendas no mês.</div>`}</div>
      <div class="card"><h3>📌 Destaques</h3><div class="sp-hl">
        <div><small>Ticket médio</small><b>${fmt.money(r.sales.ticket)}</b></div>
        <div><small>Comparado ao mesmo mês do ano passado</small><b>${r.sales.vs_last_year_pct != null ? arrow(r.sales.vs_last_year_pct) : '—'}</b></div>
        ${r.goal ? html`<div><small>Meta do mês</small><b>${fmt.pct(r.goal.pct)} ${r.goal.hit ? '🎉' : ''}</b><em>${fmt.money(r.goal.goal)}</em></div>` : ''}
        <div><small>Melhor dia</small><b>${r.best_day ? fmt.date(r.best_day.day) : '—'}</b><em>${r.best_day ? fmt.money(r.best_day.total) : ''}</em></div>
        <div><small>Clientes novos</small><b>${r.new_customers}</b></div>
        <div><small>Descontos dados</small><b>${fmt.money(r.sales.discount)}</b></div></div>
        ${r.payments.length ? html`<h4 style="margin:14px 0 6px">Formas de pagamento</h4><div class="sp-pays">${r.payments.map((p) => html`<div><span>${PAY_NAMES[p.method] || p.method}</span><div class="bar"><i style="width:${r.sales.total ? p.total / r.sales.total * 100 : 0}%"></i></div><b>${fmt.money(p.total)}</b></div>`)}</div>` : ''}</div></div>
    <div class="card"><h3>📅 Para ${r.next.month_label}</h3><div class="sp-hl"><div><small>Contas a pagar até o fim do mês</small><b class="ptneg">${fmt.money(r.next.payables)}</b></div><div><small>Contas a receber até o fim do mês</small><b class="ptpos">${fmt.money(r.next.receivables)}</b></div></div>
      <p class="small muted">Para receber ou parar de receber este resumo por e-mail, vá em Configurações → 📊 Resumo mensal.</p></div></div>`);
  $('#rmp').onclick = () => go('/loja/resumo?mes=' + monthShift(month, -1));
  $('#rmn').onclick = () => go('/loja/resumo?mes=' + monthShift(month, 1));
  const rs = $('#rms'); if (rs) rs.onclick = () => guard(async () => { const x = await POST('/store/monthly-report/send', { month }); toast(x.sent ? `Resumo enviado para ${x.to}${x.delivered === false ? ' (o envio de e-mails ainda está sendo configurado)' : ''}` : x.reason, x.sent ? 'ok' : 'err'); });
}, { ...S, roles: ['owner', 'manager', 'finance'] });

// ---------------- U10 NFC-e ----------------
const SP_FST = { processing: ['Processando', 'amber'], authorized: ['Autorizada', 'green'], rejected: ['Rejeitada', 'red'], cancelled: ['Cancelada', 'gray'], error: ['Erro', 'red'] };
async function spFiscalCard(el) {
  const f = await GET('/store/fiscal/provider');
  const owner = App.state.me.user.role === 'owner' && writable();
  mount(el, html`<div class="card"><div class="row space" style="flex-wrap:wrap;gap:8px"><h3 style="margin:0">🔌 Emissor de notas (NFC-e)</h3>${f.provider && f.token_set ? html`<span class="badge green">Conectado · ${f.providers[f.provider]?.name} · ${f.environment === 'producao' ? 'Produção' : 'Homologação (teste)'}</span>` : html`<span class="badge gray">Não conectado</span>`}</div>
    <p class="small muted">Para emitir NFC-e é preciso contratar um emissor de notas (hoje o sistema está pronto para a <b>Focus NFe</b>) e ter o certificado digital A1 e o CSC da SEFAZ cadastrados lá. Depois é só colar o token aqui: o botão <b>Emitir NFC-e</b> aparece em cada venda. Comece em <b>homologação</b> (notas de teste, sem valor fiscal) e só passe para produção depois de testar com o seu contador.</p>
    ${owner ? html`<form class="form" id="fpf"><label class="f c4">Emissor<select name="provider"><option value="">— nenhum —</option>${Object.entries(f.providers).map(([k, p]) => html`<option value="${k}" ${f.provider === k ? raw('selected') : ''}>${p.name}</option>`)}</select></label>
      <label class="f c4">Ambiente<select name="environment"><option value="homologacao" ${f.environment !== 'producao' ? raw('selected') : ''}>Homologação (teste)</option><option value="producao" ${f.environment === 'producao' ? raw('selected') : ''}>Produção (vale como nota)</option></select></label>
      <label class="f c4">CSOSN/CST do ICMS<input name="icms_csosn" value="${f.icms_csosn}" maxlength="3"><small class="muted">Simples Nacional: 102 (confirme com o contador)</small></label>
      <label class="f c12">Token do emissor<input name="token" type="password" autocomplete="off" placeholder="${f.token_set ? '•••••••• (deixe em branco para manter)' : 'Cole o token do ambiente escolhido'}"></label>
      <div class="c12"><button class="btn green">Salvar e testar conexão</button></div></form>` : html`<p class="small muted">Somente o proprietário conecta o emissor de notas.</p>`}
    ${f.documents.length ? html`<h4 style="margin:16px 0 6px">Notas emitidas</h4><div id="fdl"></div>` : ''}</div>`);
  const form = $('#fpf', el);
  if (form) form.onsubmit = (e) => { e.preventDefault(); guard(async () => { await PUT('/store/fiscal/provider', { provider: form.provider.value, environment: form.environment.value, token: form.token.value.trim() || undefined, icms_csosn: form.icms_csosn.value.trim() || undefined }); toast('Emissor salvo e conexão testada', 'ok'); renderRoute(); }); };
  if (f.documents.length) dataTable($('#fdl', el), { rows: f.documents, columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'sale_id', label: 'Venda', fmt: (v) => `#${v}` }, { key: 'total', label: 'Valor', num: true, fmt: fmt.money }, { key: 'number', label: 'Nº', fmt: (v, r) => (v ? `${v}/${r.series || ''}` : '—') },
    { key: 'status', label: 'Situação', fmt: (v, r) => html`<span class="badge ${SP_FST[v][1]}">${SP_FST[v][0]}</span>${r.environment !== 'producao' ? html` <span class="small muted">teste</span>` : ''}${v !== 'authorized' && r.message ? html`<div class="small muted" style="white-space:normal;max-width:320px">${r.message}</div>` : ''}` }],
  actions: (r) => [{ label: 'DANFE', show: !!r.danfe_url, onClick: () => window.open(r.danfe_url, '_blank', 'noopener') }, { label: 'Atualizar', show: r.status === 'processing', onClick: () => guard(async () => { await POST(`/store/fiscal/documents/${r.id}/refresh`); renderRoute(); }) },
    { label: 'Cancelar nota', cls: 'danger', show: r.status === 'authorized' && ['owner', 'manager'].includes(App.state.me.user.role), onClick: () => openForm({ title: 'Cancelar NFC-e', size: 'sm', intro: html`<p class="small muted">A SEFAZ só aceita cancelamento dentro do prazo do seu estado (em geral 30 minutos a 24 horas depois da emissão).</p>`, fields: [{ name: 'reason', label: 'Justificativa (mínimo 15 letras)', type: 'textarea', required: true }], onSubmit: async (v) => { await POST(`/store/fiscal/documents/${r.id}/cancel`, v); toast('Nota cancelada', 'ok'); renderRoute(); } }) }] });
}
async function spNfce(s, footer) {
  if (s.status !== 'completed' || !writable()) return;
  let docs = []; try { docs = await GET(`/store/sales/${s.id}/nfce`); } catch { return; }
  const ok = docs.find((x) => x.status === 'authorized');
  const b = document.createElement('span');
  mount(b, ok ? html`<a class="btn ghost sm" href="${ok.danfe_url || '#'}" target="_blank" rel="noopener">🧾 NFC-e nº ${ok.number || ''}</a>` : html`<button class="btn ghost sm" id="nfce">🧾 Emitir NFC-e</button>`);
  footer.prepend(b);
  const bt = $('#nfce', b); if (bt) bt.onclick = () => guard(async () => {
    bt.disabled = true; bt.textContent = 'Emitindo…';
    try { const r = await POST(`/store/sales/${s.id}/nfce`); toast(r.status === 'authorized' ? `NFC-e autorizada nº ${r.number}` : `NFC-e ${SP_FST[r.status][0].toLowerCase()}: ${r.message || ''}`, r.status === 'authorized' ? 'ok' : 'err'); if (r.danfe_url) window.open(r.danfe_url, '_blank', 'noopener'); mount(b, r.status === 'authorized' ? html`<a class="btn ghost sm" href="${r.danfe_url || '#'}" target="_blank" rel="noopener">🧾 NFC-e nº ${r.number || ''}</a>` : ''); }
    catch (e) { bt.disabled = false; bt.textContent = '🧾 Emitir NFC-e'; if (e.details?.code === 'FISCAL_NOT_CONFIGURED' && confirm('O emissor de notas ainda não está conectado. Abrir a configuração?')) go('/loja/fiscal'); else throw e; }
  });
}

// ---------------- U6 MODO TV DAS METAS ----------------
async function spGoalsTv() {
  const wrap = document.createElement('div'); wrap.className = 'sp-tv';
  document.body.appendChild(wrap);
  let timer;
  const close = () => { clearInterval(timer); wrap.remove(); document.removeEventListener('keydown', esc); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  const draw = async () => {
    let g; try { g = await api('GET', '/store/goals', null, { noRedirect: true }); } catch { return; }
    const sellers = (g.sellers || []).filter((x) => Number(x.total) > 0 || Number(x.goal) > 0).slice(0, 8);
    const p = Math.min(100, g.store.progress || 0);
    mount(wrap, html`<button class="sp-tvx" aria-label="Fechar">✕</button><div class="sp-tvh"><h1>${App.state.me.company.trade_name}</h1><span>${new Date().toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' })}</span></div>
      <div class="sp-tvg"><div class="sp-tvs"><small>Vendas do mês</small><b>${brl(g.store.total)}</b>${g.store.goal ? html`<div class="sp-tvbar"><i style="width:${p}%"></i></div><span>${fmt.pct(g.store.progress || 0)} da meta de ${brl(g.store.goal)} · projeção ${brl(g.store.projection)}</span>` : ''}</div>
      <div class="sp-tvr">${sellers.length ? sellers.map((x, i) => html`<div class="${i < 3 ? 'top' + (i + 1) : ''}"><span class="pos">${['🥇', '🥈', '🥉'][i] || i + 1 + 'º'}</span><b>${x.name}</b><span class="v">${brl(x.total)}</span>${Number(x.goal) ? html`<div class="sp-tvbar sm"><i style="width:${Math.min(100, x.total / x.goal * 100)}%"></i></div>` : ''}</div>`) : html`<p>Nenhuma venda de vendedor no mês ainda.</p>`}</div></div>
      <p class="sp-tvf">Atualiza sozinho a cada minuto · Esc para sair</p>`);
    $('.sp-tvx', wrap).onclick = close;
  };
  await draw(); timer = setInterval(draw, 60000);
  wrap.requestFullscreen?.().catch(() => {});
}

// ---------------- U5 FIDELIDADE ----------------
async function spLoyalty(d, m) {
  const s = Store.cfg().loyalty || {};
  if (!s.enabled) return;
  const box = document.createElement('div'); box.className = 'sp-loy';
  const packs = Math.floor((d.loyalty_points || 0) / s.redeem_points);
  mount(box, html`<span>⭐ <b>${fmt.num(d.loyalty_points || 0)}</b> ponto(s) de fidelidade</span><span class="small muted">${packs ? `vale ${brl(packs * s.redeem_value)} de saldo` : `faltam ${s.redeem_points - (d.loyalty_points % s.redeem_points)} para ganhar ${brl(s.redeem_value)}`}</span>
    ${packs && writable() ? html`<button class="btn green sm" id="lred">Trocar por ${brl(packs * s.redeem_value)} de saldo</button>` : ''}${(d.whatsapp || d.phone) ? html`<button class="btn wa sm" id="lwa">Avisar pontos</button>` : ''}`);
  const kp = $('.kpis', m.body); if (kp) kp.after(box); else m.body.prepend(box);
  const r = $('#lred', box); if (r) r.onclick = () => guard(async () => { const x = await POST(`/store/customers/${d.id}/redeem-points`); toast(`${x.points_used} pontos trocados por ${brl(x.value)} de saldo`, 'ok'); m.close(); customerCard(d.id); });
  const w = $('#lwa', box); if (w) w.onclick = () => openWa(d.whatsapp || d.phone, `Olá, ${firstName(d.name)}! Você tem ${fmt.num(d.loyalty_points)} pontos na ${App.state.me.company.trade_name}. ${packs ? `Já dá para trocar por ${brl(packs * s.redeem_value)} de desconto na próxima compra!` : `Com ${s.redeem_points} pontos você ganha ${brl(s.redeem_value)} de desconto. Cada R$ 1 em compras vale 1 ponto.`}`);
}

// ---------------- DEPOIMENTO DA LOJA (vai para o site depois de aprovado) ----------------
async function spTestimonialCard(el) {
  const t = await GET('/store/testimonial');
  const ST = { pending: ['Aguardando aprovação', 'amber'], approved: ['Publicado no site', 'green'], hidden: ['Não publicado', 'gray'] };
  mount(el, html`<div class="card"><div class="row space"><h3 style="margin:0">⭐ Gostou do ARCA? Deixe seu depoimento</h3>${t ? html`<span class="badge ${ST[t.status][1]}">${ST[t.status][0]}</span>` : ''}</div>
    <p class="small muted">Seu depoimento pode aparecer no site do ARCA com o nome da loja, se você autorizar. A equipe revisa antes de publicar.</p>
    <form class="form" id="tsf"><label class="f c6">Seu nome<input name="author" required maxlength="80" value="${t?.author || App.state.me.user.name}"></label><label class="f c6">Cargo (opcional)<input name="role" maxlength="60" value="${t?.role || 'Proprietário(a)'}"></label>
      <label class="f c6">Cidade<input name="city" maxlength="80" value="${t?.city || ''}"></label><label class="f c6">Nota<select name="rating">${[5, 4, 3, 2, 1].map((n) => html`<option value="${n}" ${Number(t?.rating || 5) === n ? raw('selected') : ''}>${'★'.repeat(n)}</option>`)}</select></label>
      <label class="f c12">O que mudou na sua loja com o ARCA?<textarea name="body" rows="3" maxlength="600" required>${t?.body || ''}</textarea></label>
      <label class="f c12"><span><input type="checkbox" name="consent"> Autorizo publicar este depoimento no site com meu nome, o nome e a cidade da loja</span></label>
      <div class="c12"><button class="btn green">${t ? 'Enviar de novo' : 'Enviar depoimento'}</button></div></form></div>`);
  $('#tsf', el).onsubmit = (e) => { e.preventDefault(); const f = e.target; guard(async () => { if (!f.consent.checked) throw new Error('Marque a autorização para publicar'); await POST('/store/testimonial', { author: f.author.value, role: f.role.value, city: f.city.value, body: f.body.value, rating: Number(f.rating.value), consent: true }); toast('Obrigado! A equipe vai revisar seu depoimento.', 'ok'); spTestimonialCard(el); }); };
}

// Aviso de manutencao/instabilidade publicado pela equipe (pagina de status)
let spNoticeCache = null;
async function spStatusNotice() {
  try { if (!spNoticeCache || spNoticeCache.at < Date.now() - 300000) spNoticeCache = { at: Date.now(), d: await (await fetch('/api/public/status')).json() }; } catch { return; }
  const n = spNoticeCache.d.notice, c = $('.content'); if (!n || !c || $('.sp-notice', c)) return;
  if (sessionStorage.getItem('arca_notice_x') === n.message) return;
  const b = document.createElement('div'); b.className = `banner ${n.level === 'warning' ? 'warn' : 'info'} sp-notice`;
  mount(b, html`${n.level === 'warning' ? '🛠️' : 'ℹ️'} ${n.message}${n.until ? ` (até ${fmt.dt(n.until)})` : ''} <a href="/status" target="_blank" rel="noopener">Ver status</a> <button class="linkbtn" aria-label="Fechar">✕</button>`);
  $('button', b).onclick = () => { sessionStorage.setItem('arca_notice_x', n.message); b.remove(); };
  c.prepend(b);
}
