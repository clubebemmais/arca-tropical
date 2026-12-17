/* PDV - Frente de caixa com fila local para quedas de internet.
   Cada venda recebe um UUID no navegador; o servidor ignora reenvios do mesmo UUID (sem duplicidade). */
'use strict';
const PDV = {
  key: () => 'arca_pdv_queue_' + App.state.me.company.id,
  prodKey: () => 'arca_pdv_products_' + App.state.me.company.id,
  queue() { try { return JSON.parse(localStorage.getItem(this.key()) || '[]'); } catch { return []; } },
  save(q) { localStorage.setItem(this.key(), JSON.stringify(q)); },
  syncing: false,
  async sync() {
    if (this.syncing || !App.state.me?.company) return;
    this.syncing = true;
    try {
      let q = this.queue();
      for (const item of q.filter((x) => x.state === 'pending')) {
        try {
          await api('POST', '/store/sales', item.payload, { noRedirect: true });
          q = this.queue().filter((x) => x.payload.client_uuid !== item.payload.client_uuid);
        } catch (e) {
          if (e.network) break; // continua offline: tenta depois
          q = this.queue().map((x) => (x.payload.client_uuid === item.payload.client_uuid ? { ...x, state: 'error', error: e.message } : x));
        }
        this.save(q);
      }
    } finally { this.syncing = false; this.badge(); }
  },
  badge() {
    const el = $('#netstate'); if (!el || !App.state.me?.company) return;
    const q = this.queue(); const pend = q.filter((x) => x.state === 'pending').length; const err = q.filter((x) => x.state === 'error').length;
    el.classList.remove('hidden');
    el.className = 'sync ' + (navigator.onLine && !pend ? 'on' : 'off');
    el.textContent = !navigator.onLine ? `Offline · ${pend} venda(s) na fila` : pend ? `Sincronizando ${pend}…` : err ? `${err} venda(s) com erro` : 'Online';
  },
};
window.addEventListener('online', () => PDV.sync());
window.addEventListener('offline', () => PDV.badge());
setInterval(() => PDV.sync(), 30000);

const PAY_ICONS = { cash: '💵', pix: '⚡', debit: '💳', credit: '💳', transfer: '🏦', store_credit: '📒' };
let pdvSound = localStorage.getItem('arca_pdv_sound') !== '0';
function beep(ok = true) {
  if (!pdvSound) return;
  try {
    const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = ok ? 1250 : 320; o.type = 'square'; g.gain.value = 0.04;
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + (ok ? 0.07 : 0.25));
  } catch { /* sem audio */ }
}

route('/loja/pdv', async () => {
  const page = layout('PDV – Frente de caixa');
  $('.content').classList.add('pdv-content');
  PDV.badge(); PDV.sync();
  let products = [];
  try { products = await GET('/store/products'); localStorage.setItem(PDV.prodKey(), JSON.stringify(products)); }
  catch (e) { if (!e.network) throw e; products = JSON.parse(localStorage.getItem(PDV.prodKey()) || '[]'); toast('Sem conexão: usando catálogo salvo neste aparelho', 'err'); }
  products = products.filter((p) => p.active);
  let cash = null, customers = [], staff = [];
  try { cash = await GET('/store/cash/current'); customers = await GET('/store/customers'); staff = can('staff.manage') ? await GET('/store/staff') : []; } catch (e) { if (!e.network) throw e; }
  const cats = [...new Set(products.map((p) => p.category).filter(Boolean))].sort();
  const cart = []; let pays = []; let discount = 0; let cat = ''; let term = ''; let customerId = ''; let sellerId = ''; let lastAdded = null;
  const money2 = (v) => Math.round(v * 100) / 100;
  const totals = () => {
    const sub = money2(cart.reduce((t, i) => t + i.price * i.quantity, 0));
    const total = Math.max(0, money2(sub - discount));
    const paid = money2(pays.reduce((t, p) => t + Number(p.amount || 0), 0));
    const cashPaid = money2(pays.filter((p) => p.method === 'cash').reduce((t, p) => t + Number(p.amount || 0), 0));
    const change = Math.max(0, money2(paid - total));
    return { sub, total, paid, cashPaid, change, missing: Math.max(0, money2(total - paid)) };
  };

  // ---------- estrutura fixa ----------
  const errQ = PDV.queue().filter((x) => x.state === 'error');
  mount(page, html`${!writable() ? html`<div class="banner err">Assinatura inativa: o PDV está bloqueado (modo somente leitura).</div>` : ''}
    ${errQ.length ? html`<div class="banner err">${errQ.length} venda(s) da fila offline foram recusadas pelo servidor: ${errQ.map((x) => html`<div class="small">• ${fmt.dt(x.at)} – ${fmt.money(x.total)}: ${x.error} <button class="btn sm ghost" data-drop="${x.payload.client_uuid}">Descartar</button></div>`)}</div>` : ''}
    <div class="pos-bar">
      <div class="pos-status">${cash?.open ? html`<span class="cash-pill on"><span class="dot"></span>Caixa #${cash.register.id} aberto</span><span class="muted small">desde ${fmt.dt(cash.register.opened_at)} · dinheiro na gaveta <b>${fmt.money(cash.expected_cash)}</b></span>`
        : cash ? html`<span class="cash-pill off"><span class="dot"></span>Caixa fechado</span>` : html`<span class="cash-pill off"><span class="dot"></span>Offline</span>`}</div>
      <div class="pos-clock" id="clock"></div>
      <div class="row">${cash && !cash.open && writable() ? html`<button class="btn green" id="open">🔓 Abrir caixa</button>` : ''}
        ${cash?.open ? html`<button class="btn ghost sm" id="sup">＋ Suprimento</button><button class="btn ghost sm" id="san">－ Sangria</button><button class="btn danger sm" id="close">Fechar caixa</button>` : ''}
        <button class="iconbtn" id="snd" title="Som do leitor">${pdvSound ? '🔊' : '🔇'}</button></div>
    </div>
    <div class="pos">
      <section class="pos-left">
        <div class="pos-scan"><span class="ic">${icon('cart')}</span><input id="scan" placeholder="Leia o código de barras ou digite o nome / SKU" autocomplete="off" ${!writable() ? raw('disabled') : ''}><kbd>Enter</kbd>
          <button class="btn ghost pos-free" id="free" title="Vender produto não cadastrado com valor livre" ${!writable() ? raw('disabled') : ''}>✍️ Item avulso <kbd>F6</kbd></button></div>
        <div class="pos-cats" id="cats"><button data-c="" class="on">Todos</button>${cats.map((c) => html`<button data-c="${c}">${c}</button>`)}</div>
        <div class="pos-tiles" id="tiles"></div>
        <div class="pos-cart-h"><h3>Carrinho <span class="badge" id="cnt">0</span></h3><div class="row"><button class="btn ghost sm" id="disc">% Desconto <kbd>F4</kbd></button><button class="btn ghost sm" id="clear">Limpar <kbd>F8</kbd></button></div></div>
        <div class="pos-cart" id="cart"></div>
      </section>
      <aside class="pos-right">
        <div class="pos-total"><div class="lbl">Total a pagar</div><div class="val" id="tot">R$ 0,00</div><div class="sub" id="totsub"></div></div>
        <div class="pos-who"><label>👤 Cliente<select id="cust"><option value="">Consumidor final</option>${customers.filter((c) => c.active).map((c) => html`<option value="${c.id}">${c.name}${c.document ? ` · ${c.document}` : ''}</option>`)}</select></label>
          <label>🧑‍💼 Vendedor<select id="seller"><option value="">${App.state.me.user.name}</option>${staff.filter((s2) => s2.id !== App.state.me.user.id && s2.status === 'active').map((s2) => html`<option value="${s2.id}">${s2.name}</option>`)}</select></label></div>
        <div class="pos-methods" id="methods">${Object.entries(PAY_NAMES).map(([m, l]) => html`<button data-m="${m}"><span>${PAY_ICONS[m]}</span>${l}</button>`)}</div>
        <div class="pos-pays" id="pays"></div>
        <div class="pos-change" id="chg"></div>
        <button class="pos-finish" id="fin" disabled>Finalizar venda <kbd>F2</kbd></button>
      </aside>
    </div>
    <div class="pos-mbar"><div><span>Total</span><b id="mtot">R$ 0,00</b></div><button class="btn green lg" id="mpay">Pagar →</button></div>`);

  // ---------- renderizacao parcial ----------
  const drawTiles = () => {
    const n = term.trim().toLowerCase();
    const list = products.filter((p) => (!cat || p.category === cat) && (!n || p.name.toLowerCase().includes(n) || (p.barcode || '').includes(n) || (p.sku || '').toLowerCase().includes(n) || (p.internal_code || '').toLowerCase().includes(n))).slice(0, 40);
    mount($('#tiles'), list.length ? list.map((p, i) => html`<button class="pos-tile ${Number(p.stock) <= 0 ? 'out' : Number(p.stock) <= Number(p.min_stock) ? 'low' : ''} ${i === 0 && n ? 'first' : ''}" data-p="${p.id}">
        <span class="av" style="background:${appColor(p.name)}">${p.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
        <span class="nm">${p.name}</span><span class="pr">${fmt.money(p.price)}</span><span class="st">${Number(p.stock) <= 0 ? 'sem estoque' : `${fmt.num(p.stock)} ${p.unit}`}</span></button>`)
      : html`<div class="empty">Nenhum produto encontrado.</div>`);
    $$('.pos-tile').forEach((b) => b.onclick = () => add(products.find((p) => String(p.id) === b.dataset.p)));
  };
  const drawCart = () => {
    $('#cnt').textContent = cart.reduce((t, i) => t + i.quantity, 0).toLocaleString('pt-BR');
    mount($('#cart'), cart.length ? cart.map((i, k) => html`<div class="pos-item ${lastAdded === (i.free ? i.key : i.product_id) ? 'flash' : ''} ${i.free ? 'free' : ''}">
        <span class="av" style="background:${i.free ? '#c98a0b' : appColor(i.name)}">${i.free ? '✍' : i.name[0]}</span>
        <div class="grow"><b>${i.name}</b> ${i.free ? html`<span class="badge amber">avulso</span>` : ''}
          ${i.free ? html`<div class="small muted">R$ <input class="pos-price" type="number" step="0.01" min="0.01" value="${i.price.toFixed(2)}" data-pp="${k}" title="Valor livre"> / un</div>` : html`<div class="small muted">${fmt.money(i.price)} / ${i.unit}</div>`}</div>
        <div class="qty"><button data-dec="${k}">−</button><input type="number" step="any" min="0" value="${i.quantity}" data-q="${k}"><button data-inc="${k}">+</button></div>
        <b class="lt">${fmt.money(i.price * i.quantity)}</b><button class="iconbtn rm" data-rm="${k}" title="Remover">${icon('x')}</button></div>`)
      : html`<div class="pos-empty"><div class="big">🛒</div>Carrinho vazio<div class="small muted">Leia um código de barras ou toque num produto acima.</div></div>`);
    $$('[data-inc]').forEach((b) => b.onclick = () => { cart[b.dataset.inc].quantity += 1; lastAdded = null; refresh(); });
    $$('[data-dec]').forEach((b) => b.onclick = () => { const it = cart[b.dataset.dec]; it.quantity -= 1; if (it.quantity <= 0) cart.splice(b.dataset.dec, 1); lastAdded = null; refresh(); });
    $$('[data-q]').forEach((inp) => inp.onchange = () => { const v = Number(inp.value); if (v > 0) cart[inp.dataset.q].quantity = v; else cart.splice(inp.dataset.q, 1); refresh(); });
    $$('[data-rm]').forEach((b) => b.onclick = () => { cart.splice(b.dataset.rm, 1); refresh(); });
    $$('[data-pp]').forEach((inp) => inp.onchange = () => { const v = money2(Number(inp.value)); if (v > 0) cart[inp.dataset.pp].price = v; else inp.value = cart[inp.dataset.pp].price.toFixed(2); if (pays.length === 1) pays[0].amount = ''; refresh(); });
  };
  const drawPay = () => {
    const t = totals();
    $('#tot').textContent = fmt.money(t.total); $('#mtot').textContent = fmt.money(t.total);
    mount($('#totsub'), html`${cart.length} item(ns) · subtotal ${fmt.money(t.sub)}${discount ? html` · <span class="disc">desconto −${fmt.money(discount)} <button id="rmdisc" title="Remover desconto">✕</button></span>` : ''}`);
    const rd = $('#rmdisc'); if (rd) rd.onclick = () => { discount = 0; refresh(); };
    $$('#methods button').forEach((b) => b.classList.toggle('on', pays.some((p) => p.method === b.dataset.m)));
    mount($('#pays'), pays.map((p, k) => html`<div class="pos-pay"><span class="ic">${PAY_ICONS[p.method]}</span><b>${PAY_NAMES[p.method]}</b>
        <input type="number" step="0.01" min="0" value="${p.amount}" data-pa="${k}" placeholder="0,00">
        ${['credit', 'store_credit'].includes(p.method) ? html`<select data-pi="${k}" title="Parcelas">${Array.from({ length: 12 }, (_, i) => i + 1).map((n) => html`<option value="${n}" ${Number(p.installments || 1) === n ? raw('selected') : ''}>${n}x</option>`)}</select>` : ''}
        <button class="iconbtn" data-pr="${k}">${icon('x')}</button>
        ${p.method === 'cash' ? html`<div class="quick">${['exato', 10, 20, 50, 100, 200].map((v) => html`<button data-qc="${v}" data-k="${k}">${v === 'exato' ? 'Valor exato' : 'R$ ' + v}</button>`)}</div>` : ''}</div>`));
    $$('[data-pa]').forEach((i) => i.oninput = () => { pays[i.dataset.pa].amount = i.value; drawChange(); });
    $$('[data-pi]').forEach((i) => i.onchange = () => { pays[i.dataset.pi].installments = Number(i.value); });
    $$('[data-pr]').forEach((b) => b.onclick = () => { pays.splice(b.dataset.pr, 1); drawPay(); });
    $$('[data-qc]').forEach((b) => b.onclick = () => {
      const k = Number(b.dataset.k); const other = pays.filter((_, j) => j !== k).reduce((s2, p) => s2 + Number(p.amount || 0), 0);
      const rest = Math.max(0, money2(totals().total - other));
      pays[k].amount = b.dataset.qc === 'exato' ? rest.toFixed(2) : money2(Number(pays[k].amount || 0) + Number(b.dataset.qc)).toFixed(2);
      drawPay();
    });
    drawChange();
  };
  const drawChange = () => {
    const t = totals();
    const cashChange = t.change > t.cashPaid ? 0 : t.change;
    mount($('#chg'), !cart.length ? '' : t.missing > 0 ? html`<div class="miss"><span>Falta receber</span><b>${fmt.money(t.missing)}</b></div>`
      : html`<div class="ok"><span>Troco</span><b>${fmt.money(cashChange)}</b></div>`);
    $('#fin').disabled = !cart.length || !writable() || !pays.length || t.missing > 0;
  };
  const refresh = () => { drawCart(); drawPay(); };

  const add = (p) => {
    if (!p || !writable()) return;
    if (cash && !cash.open) { beep(false); return toast('Abra o caixa antes de vender', 'err'); }
    const it = cart.find((x) => !x.free && x.product_id === p.id);
    const qtyAfter = (it ? it.quantity : 0) + 1;
    if (Number(p.stock) < qtyAfter) { beep(false); toast(`Estoque insuficiente: ${p.name} (${fmt.num(p.stock)} disponível)`, 'err'); return; }
    if (it) it.quantity += 1; else cart.unshift({ product_id: p.id, name: p.name, price: Number(p.price), unit: p.unit, quantity: 1 });
    lastAdded = p.id; beep(true);
    if (pays.length === 1) pays[0].amount = '';
    refresh();
    const sc = $('#scan'); if (sc) { sc.value = ''; term = ''; drawTiles(); sc.focus(); }
  };

  const addFree = (desc = '') => {
    if (!writable()) return;
    if (cash && !cash.open) { beep(false); return toast('Abra o caixa antes de vender', 'err'); }
    openForm({ title: '✍️ Item avulso (não cadastrado)', size: 'sm',
      intro: html`<p class="small muted">Use para vender algo que não está no cadastro, com descrição e valor livres. Não movimenta o estoque.${can('sales.discount') ? '' : html` <b>Será pedida a senha do supervisor ao finalizar.</b>`}</p>`,
      fields: [{ name: 'description', label: 'Descrição do item', required: true, placeholder: 'Ex.: Serviço de embalagem, produto sem código…' },
        { name: 'price', label: 'Valor unitário (R$)', type: 'money', required: true, col: 6 }, { name: 'quantity', label: 'Quantidade', type: 'number', col: 6, step: 'any' }],
      values: { description: desc, quantity: 1 }, submitLabel: 'Adicionar ao carrinho',
      onSubmit: async (v) => {
        const price = money2(Number(v.price)), qtd = Number(v.quantity || 1);
        if (!(price > 0)) throw new Error('Informe um valor maior que zero');
        if (!(qtd > 0)) throw new Error('Quantidade inválida');
        const key = 'a' + Date.now();
        cart.unshift({ key, product_id: null, free: true, name: v.description.trim().slice(0, 120), price, unit: 'UN', quantity: qtd });
        lastAdded = key; beep(true); if (pays.length === 1) pays[0].amount = '';
        refresh(); setTimeout(() => $('#scan')?.focus(), 50);
      } });
  };

  // ---------- eventos ----------
  const scan = $('#scan');
  scan.oninput = () => { term = scan.value; drawTiles(); };
  scan.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); const t = scan.value.trim(); if (!t) return;
    const exact = products.find((p) => p.barcode === t || p.sku === t || p.internal_code === t);
    const first = exact || products.find((p) => (!cat || p.category === cat) && p.name.toLowerCase().includes(t.toLowerCase()));
    if (first) add(first);
    else { beep(false); confirmBox(`"${t}" não foi encontrado no cadastro. Deseja vender como item avulso, com valor livre?`, { okLabel: 'Vender como avulso', danger: false }).then((ok) => { if (ok) addFree(/^\d{6,}$/.test(t) ? '' : t); scan.value = ''; term = ''; drawTiles(); }); }
  };
  $$('#cats button').forEach((b) => b.onclick = () => { cat = b.dataset.c; $$('#cats button').forEach((x) => x.classList.toggle('on', x === b)); drawTiles(); });
  $$('#methods button').forEach((b) => b.onclick = () => {
    if (!cart.length) return toast('Adicione produtos primeiro', 'err');
    const m = b.dataset.m; const ex = pays.find((p) => p.method === m);
    if (ex) { const i = pays.indexOf(ex); setTimeout(() => $(`[data-pa="${i}"]`)?.focus(), 0); return; }
    const t = totals(); pays.push({ method: m, amount: t.missing > 0 ? t.missing.toFixed(2) : '', installments: 1 });
    drawPay(); setTimeout(() => { const inp = $(`[data-pa="${pays.length - 1}"]`); inp?.focus(); inp?.select(); }, 0);
  });
  $('#cust').onchange = (e) => { customerId = e.target.value; };
  $('#seller').onchange = (e) => { sellerId = e.target.value; };
  const askDiscount = () => {
    if (!cart.length) return;
    const t = totals();
    openForm({ title: 'Desconto na venda', size: 'sm', fields: [{ name: 'value', label: 'Valor (R$) ou percentual (ex.: 10%)', required: true, placeholder: '5,00 ou 10%' }], submitLabel: 'Aplicar',
      onSubmit: async (v) => {
        const raw2 = String(v.value).replace(',', '.').trim();
        const val = raw2.endsWith('%') ? money2(t.sub * Number(raw2.slice(0, -1)) / 100) : money2(Number(raw2));
        if (!(val > 0) || val > t.sub) throw new Error('Desconto inválido');
        discount = val; refresh();
      } });
  };
  $('#disc').onclick = askDiscount;
  $('#free').onclick = () => addFree();
  $('#clear').onclick = () => { cart.length = 0; pays = []; discount = 0; refresh(); };
  $('#fin').onclick = () => finish();
  $('#mpay').onclick = () => $('.pos-right').scrollIntoView({ behavior: 'smooth' });
  $('#snd').onclick = (e) => { pdvSound = !pdvSound; localStorage.setItem('arca_pdv_sound', pdvSound ? '1' : '0'); e.currentTarget.textContent = pdvSound ? '🔊' : '🔇'; };
  $$('[data-drop]').forEach((b) => b.onclick = () => { PDV.save(PDV.queue().filter((x) => x.payload.client_uuid !== b.dataset.drop)); renderRoute(); });
  document.onkeydown = (e) => {
    if (currentRoute().path !== '/loja/pdv' || $('.modal-bg')) return;
    if (e.key === 'F2') { e.preventDefault(); finish(); }
    if (e.key === 'F4') { e.preventDefault(); askDiscount(); }
    if (e.key === 'F8') { e.preventDefault(); $('#clear').click(); }
    if (e.key === 'F6') { e.preventDefault(); addFree(); }
  };
  const clock = () => { const el = $('#clock'); if (!el) return clearInterval(tClock); el.textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); };
  const tClock = setInterval(clock, 1000); clock();

  // caixa
  const o = $('#open'); if (o) o.onclick = () => openForm({ title: 'Abertura de caixa', size: 'sm', fields: [{ name: 'opening_amount', label: 'Fundo de troco (R$)', type: 'money' }], onSubmit: async (v) => { await POST('/store/cash/open', v); toast('Caixa aberto. Boas vendas!', 'ok'); renderRoute(); } });
  const mv = (kind) => () => {
    const fields = [{ name: 'amount', label: 'Valor (R$)', type: 'money', required: true }, { name: 'notes', label: 'Motivo' }];
    if (kind === 'withdrawal' && !can('finance.view')) fields.push({ type: 'section', label: 'Autorização do supervisor' }, { name: 'email', label: 'E-mail', type: 'email', required: true, col: 6 }, { name: 'password', label: 'Senha', type: 'password', required: true, col: 6 });
    openForm({ title: kind === 'withdrawal' ? 'Sangria' : 'Suprimento', size: 'sm', fields, onSubmit: async (v) => { await POST(`/store/cash/${cash.register.id}/movement`, { kind, amount: v.amount, notes: v.notes, authorization: v.email ? { email: v.email, password: v.password } : undefined }); toast('Registrado', 'ok'); renderRoute(); } });
  };
  const su = $('#sup'); if (su) { su.onclick = mv('supply'); $('#san').onclick = mv('withdrawal'); }
  const cl = $('#close'); if (cl) cl.onclick = () => openForm({ title: 'Fechamento de caixa', size: 'sm', intro: html`<p>Dinheiro esperado em caixa: <b>${fmt.money(cash.expected_cash)}</b></p>${cash.summary.length ? html`<table>${cash.summary.map((x) => html`<tr><td>${PAY_NAMES[x.method] || x.method} · ${x.kind}</td><td class="num">${fmt.money(x.total)}</td></tr>`)}</table>` : ''}`,
    fields: [{ name: 'closing_amount', label: 'Valor contado em dinheiro (R$)', type: 'money', required: true }], submitLabel: 'Fechar caixa',
    onSubmit: async (v) => { const r = await POST(`/store/cash/${cash.register.id}/close`, v); toast(`Caixa fechado. Diferença: ${fmt.money(r.difference)}`, r.difference === 0 ? 'ok' : 'err'); renderRoute(); } });

  // ---------- finalizacao ----------
  const finish = async () => {
    const t = totals();
    if (!cart.length || !writable()) return;
    if (cash && !cash.open) return toast('Abra o caixa antes de vender', 'err');
    if (!pays.length) return toast('Escolha a forma de pagamento', 'err');
    const payments = pays.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: money2(Number(p.amount)), installments: p.installments || 1 }));
    if (t.missing > 0) return toast(`Falta receber ${fmt.money(t.missing)}`, 'err');
    if (t.change > t.cashPaid + 0.001) return toast('Troco só é possível sobre pagamento em dinheiro', 'err');
    const payload = { client_uuid: crypto.randomUUID(), items: cart.map((i) => (i.free ? { description: i.name, unit_price: i.price, quantity: i.quantity } : { product_id: i.product_id, quantity: i.quantity })), payments, discount: discount || undefined,
      customer_id: customerId ? Number(customerId) : null, seller_id: sellerId ? Number(sellerId) : null };
    if (payments.some((p) => p.method === 'store_credit') && !payload.customer_id) return toast('Credário exige selecionar o cliente', 'err');
    if ((discount > 0 || cart.some((i) => i.free)) && !can('sales.discount')) {
      if (!navigator.onLine) return toast('Desconto com autorização exige conexão', 'err');
      return openForm({ title: cart.some((i) => i.free) ? 'Autorizar item avulso / desconto' : 'Autorizar desconto', size: 'sm', fields: [{ name: 'email', label: 'E-mail do supervisor', type: 'email', required: true }, { name: 'password', label: 'Senha', type: 'password', required: true }], submitLabel: 'Autorizar e finalizar',
        onSubmit: async (v) => { payload.authorization = v; await send(payload, t); } });
    }
    $('#fin').disabled = true;
    try { await send(payload, t); } catch (e) { fail(e); } finally { drawChange(); }
  };
  const send = async (payload, t) => {
    try {
      const sale = await api('POST', '/store/sales', payload);
      done(); successScreen(sale, t);
      cash = await GET('/store/cash/current').catch(() => cash);
      products = (await GET('/store/products').catch(() => products)).filter((p) => p.active); drawTiles();
    } catch (e) {
      if (!e.network) throw e;
      if (payload.authorization) throw new Error('Sem conexão para validar a autorização');
      const q = PDV.queue(); q.push({ payload, total: t.total, at: new Date().toISOString(), state: 'pending' }); PDV.save(q);
      done(); PDV.badge(); successScreen(null, t);
    }
  };
  const successScreen = (sale, t) => {
    beep(true);
    const m = modal({ title: sale ? `Venda #${sale.id} concluída` : 'Venda salva offline', size: 'sm', footer: true, body: html`<div class="pos-done"><div class="chk"><svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M14 27l8 8 16-17"/></svg></div>
      <div class="amt">${fmt.money(sale ? sale.total : t.total)}</div>
      ${(sale ? sale.change : t.change) > 0 ? html`<div class="troco">Troco: <b>${fmt.money(sale ? sale.change : t.change)}</b></div>` : ''}
      ${sale ? '' : html`<p class="small muted">Sem internet: a venda ficou na fila deste aparelho e será enviada automaticamente.</p>`}
      ${sale ? html`<details><summary>Ver comprovante</summary>${receiptHtml(sale)}</details>` : ''}</div>` });
    mount(m.footer, html`${sale ? html`<button class="btn ghost" id="pr">🖨️ Imprimir</button>` : ''}<button class="btn green" data-close id="nv">Nova venda (Enter)</button>`);
    const pr = $('#pr', m.footer); if (pr) pr.onclick = () => { $('details', m.body).open = true; window.print(); };
    setTimeout(() => $('#nv', m.footer)?.focus(), 50);
    m.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) setTimeout(() => $('#scan')?.focus(), 50); });
  };
  const done = () => { cart.length = 0; pays = []; discount = 0; customerId = ''; sellerId = ''; $('#cust').value = ''; $('#seller').value = ''; refresh(); };

  drawTiles(); refresh();
  setTimeout(() => scan.focus(), 30);
}, { ...S, can: () => can('sales.create') });
