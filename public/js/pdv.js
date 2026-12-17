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

route('/loja/pdv', async () => {
  const page = layout('PDV – Frente de caixa');
  PDV.badge(); PDV.sync();
  let products = [];
  try { products = await GET('/store/products'); localStorage.setItem(PDV.prodKey(), JSON.stringify(products)); }
  catch (e) { if (!e.network) throw e; products = JSON.parse(localStorage.getItem(PDV.prodKey()) || '[]'); toast('Sem conexão: usando catálogo salvo neste aparelho', 'err'); }
  let cash = null, customers = [], staff = [];
  try { cash = await GET('/store/cash/current'); customers = await GET('/store/customers'); staff = can('staff.manage') ? await GET('/store/staff') : []; } catch (e) { if (!e.network) throw e; }
  const cart = []; let pays = [{ method: 'cash', amount: '' }]; let discount = 0; let sel = 0;

  const render = () => {
    const sub = cart.reduce((t, i) => t + i.price * i.quantity, 0);
    const total = Math.max(0, Math.round((sub - discount) * 100) / 100);
    const paid = pays.reduce((t, p) => t + Number(p.amount || 0), 0);
    const cashPaid = pays.filter((p) => p.method === 'cash').reduce((t, p) => t + Number(p.amount || 0), 0);
    const change = Math.max(0, Math.round((paid - total) * 100) / 100);
    const q = PDV.queue().filter((x) => x.state === 'error');
    mount(page, html`${!writable() ? html`<div class="banner err">Assinatura inativa: o PDV está bloqueado (modo somente leitura).</div>` : ''}
    ${q.length ? html`<div class="banner err">${q.length} venda(s) da fila offline foram recusadas pelo servidor: ${q.map((x) => html`<div class="small">• ${fmt.dt(x.at)} – ${fmt.money(x.total)}: ${x.error} <button class="btn sm ghost" data-drop="${x.payload.client_uuid}">Descartar</button></div>`)}</div>` : ''}
    <div class="card row space"><div>${cash?.open ? html`${badge('open')} Caixa #${cash.register.id} aberto em ${fmt.dt(cash.register.opened_at)} · dinheiro esperado <b>${fmt.money(cash.expected_cash)}</b>` : cash ? html`${badge('closed')} Caixa fechado` : html`<span class="badge amber">Offline</span>`}</div>
      <div class="row">${cash && !cash.open ? html`<button class="btn green" id="open">Abrir caixa</button>` : ''}${cash?.open ? html`<button class="btn ghost" id="sup">Suprimento</button><button class="btn ghost" id="san">Sangria</button><button class="btn danger" id="close">Fechar caixa</button>` : ''}</div></div>
    <div class="pdv"><div class="card"><input class="scan" id="scan" placeholder="Código de barras, SKU ou nome do produto (Enter adiciona)" autocomplete="off" ${!writable() ? raw('disabled') : ''}>
      <div class="results hidden" id="res"></div>
      <div class="tablewrap cart" style="margin-top:14px"><table><thead><tr><th>Produto</th><th class="num">Preço</th><th class="num">Qtd</th><th class="num">Total</th><th></th></tr></thead><tbody>
      ${cart.length ? cart.map((i, k) => html`<tr><td>${i.name}</td><td class="num">${fmt.money(i.price)}</td><td class="num"><input type="number" step="any" min="0.001" value="${i.quantity}" data-q="${k}"></td><td class="num">${fmt.money(i.price * i.quantity)}</td><td><button class="iconbtn" data-rm="${k}" aria-label="Remover">${icon('x')}</button></td></tr>`) : html`<tr><td colspan="5" class="empty">Carrinho vazio. Leia um código de barras ou busque o produto.</td></tr>`}
      </tbody></table></div></div>
    <div><div class="sum"><div class="small" style="color:#c3d2e6">Total a pagar</div><div class="total">${fmt.money(total)}</div>
      <div class="small" style="color:#c3d2e6">${cart.length} item(ns) · subtotal ${fmt.money(sub)}${discount ? ` · desconto ${fmt.money(discount)}` : ''}</div></div>
      <div class="card" style="margin-top:12px"><form class="form" id="extra"><label class="f c6">Cliente<select name="customer"><option value="">Consumidor</option>${customers.map((c) => html`<option value="${c.id}">${c.name}</option>`)}</select></label>
        <label class="f c6">Vendedor<select name="seller"><option value="">${App.state.me.user.name}</option>${staff.filter((s) => s.id !== App.state.me.user.id && s.status === 'active').map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select></label>
        <label class="f c6">Desconto (R$)<input name="discount" type="number" step="0.01" min="0" value="${discount || ''}"></label></form>
      <div class="pays" style="margin-top:12px"><b class="small">Pagamento</b>${pays.map((p, k) => html`<div class="row"><select data-pm="${k}">${Object.entries(PAY_NAMES).map(([m, l]) => html`<option value="${m}" ${p.method === m ? raw('selected') : ''}>${l}</option>`)}</select>
        <input type="number" step="0.01" min="0" placeholder="Valor" value="${p.amount}" data-pa="${k}">${p.method === 'credit' || p.method === 'store_credit' ? html`<input type="number" min="1" max="24" style="width:70px" title="Parcelas" value="${p.installments || 1}" data-pi="${k}">` : ''}
        ${pays.length > 1 ? html`<button class="iconbtn" data-pr="${k}">${icon('x')}</button>` : ''}</div>`)}
        <button class="btn sm ghost" id="addpay">+ Pagamento misto</button></div>
      <div class="row space" style="margin:12px 0"><span>Pago: <b>${fmt.money(paid)}</b></span><span>Troco: <b style="color:var(--green-2)">${fmt.money(change > cashPaid ? 0 : change)}</b></span></div>
      <div class="row"><button class="btn ghost" id="clear">Limpar</button><button class="btn green lg grow" id="fin" style="justify-content:center" ${!cart.length || !writable() ? raw('disabled') : ''}>Finalizar venda (F2)</button></div></div></div></div>`);
    bind(total);
  };

  const add = (p) => { const i = cart.find((x) => x.product_id === p.id); if (i) i.quantity += 1; else cart.push({ product_id: p.id, name: p.name, price: Number(p.price), quantity: 1 }); if (pays.length === 1) pays[0].amount = ''; render(); $('#scan').focus(); };
  const bind = (total) => {
    const scan = $('#scan'), res = $('#res');
    const search = () => {
      const t = scan.value.trim().toLowerCase(); if (!t) { res.classList.add('hidden'); return []; }
      const list = products.filter((p) => p.active && (p.barcode === t || (p.sku || '').toLowerCase() === t || (p.internal_code || '').toLowerCase() === t || p.name.toLowerCase().includes(t))).slice(0, 30);
      sel = 0;
      mount(res, list.map((p, k) => html`<div data-p="${p.id}" class="${k === 0 ? 'sel' : ''}"><span>${p.name} <span class="muted small">${p.barcode || p.sku || ''}</span></span><b>${fmt.money(p.price)}</b></div>`));
      res.classList.toggle('hidden', !list.length);
      $$('[data-p]', res).forEach((d) => d.onclick = () => { scan.value = ''; res.classList.add('hidden'); add(products.find((p) => String(p.id) === d.dataset.p)); });
      return list;
    };
    scan.oninput = search;
    scan.onkeydown = (e) => {
      const items = $$('[data-p]', res);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(items.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); items.forEach((d, k) => d.classList.toggle('sel', k === sel)); }
      if (e.key === 'Enter') {
        e.preventDefault(); const t = scan.value.trim(); if (!t) return;
        const exact = products.find((p) => p.active && (p.barcode === t || p.sku === t || p.internal_code === t));
        const pick = exact || (items[sel] && products.find((p) => String(p.id) === items[sel].dataset.p));
        if (pick) { scan.value = ''; res.classList.add('hidden'); add(pick); } else toast('Produto não encontrado', 'err');
      }
    };
    $$('[data-q]').forEach((i) => i.onchange = () => { const v = Number(i.value); if (v > 0) cart[i.dataset.q].quantity = v; else cart.splice(i.dataset.q, 1); render(); });
    $$('[data-rm]').forEach((b) => b.onclick = () => { cart.splice(b.dataset.rm, 1); render(); });
    $$('[data-pm]').forEach((s) => s.onchange = () => { pays[s.dataset.pm].method = s.value; render(); });
    $$('[data-pa]').forEach((i) => i.onchange = () => { pays[i.dataset.pa].amount = i.value; render(); });
    $$('[data-pi]').forEach((i) => i.onchange = () => { pays[i.dataset.pi].installments = Number(i.value); });
    $$('[data-pr]').forEach((b) => b.onclick = () => { pays.splice(b.dataset.pr, 1); render(); });
    $$('[data-drop]').forEach((b) => b.onclick = () => { PDV.save(PDV.queue().filter((x) => x.payload.client_uuid !== b.dataset.drop)); render(); });
    $('#extra').discount.onchange = (e) => { discount = Math.max(0, Number(e.target.value) || 0); render(); };
    $('#addpay').onclick = () => { const paid = pays.reduce((t, p) => t + Number(p.amount || 0), 0); pays.push({ method: 'pix', amount: Math.max(0, total - paid).toFixed(2) }); render(); };
    $('#clear').onclick = () => { cart.length = 0; pays = [{ method: 'cash', amount: '' }]; discount = 0; render(); };
    $('#fin').onclick = () => finish(total);
    const o = $('#open'); if (o) o.onclick = () => openForm({ title: 'Abertura de caixa', size: 'sm', fields: [{ name: 'opening_amount', label: 'Fundo de troco (R$)', type: 'money' }], onSubmit: async (v) => { await POST('/store/cash/open', v); toast('Caixa aberto', 'ok'); renderRoute(); } });
    const mv = (kind) => () => {
      const fields = [{ name: 'amount', label: 'Valor (R$)', type: 'money', required: true }, { name: 'notes', label: 'Motivo' }];
      if (kind === 'withdrawal' && !can('finance.view')) fields.push({ type: 'section', label: 'Autorização do supervisor' }, { name: 'email', label: 'E-mail', type: 'email', required: true, col: 6 }, { name: 'password', label: 'Senha', type: 'password', required: true, col: 6 });
      openForm({ title: kind === 'withdrawal' ? 'Sangria' : 'Suprimento', size: 'sm', fields, onSubmit: async (v) => { await POST(`/store/cash/${cash.register.id}/movement`, { kind, amount: v.amount, notes: v.notes, authorization: v.email ? { email: v.email, password: v.password } : undefined }); toast('Registrado', 'ok'); renderRoute(); } });
    };
    const su = $('#sup'); if (su) { su.onclick = mv('supply'); $('#san').onclick = mv('withdrawal'); }
    const cl = $('#close'); if (cl) cl.onclick = () => openForm({ title: 'Fechamento de caixa', size: 'sm', intro: html`<p>Dinheiro esperado em caixa: <b>${fmt.money(cash.expected_cash)}</b></p>${cash.summary.length ? html`<table>${cash.summary.map((s) => html`<tr><td>${PAY_NAMES[s.method] || s.method} · ${s.kind}</td><td class="num">${fmt.money(s.total)}</td></tr>`)}</table>` : ''}`,
      fields: [{ name: 'closing_amount', label: 'Valor contado em dinheiro (R$)', type: 'money', required: true }], submitLabel: 'Fechar caixa',
      onSubmit: async (v) => { const r = await POST(`/store/cash/${cash.register.id}/close`, v); toast(`Caixa fechado. Diferença: ${fmt.money(r.difference)}`, r.difference === 0 ? 'ok' : 'err'); renderRoute(); } });
    document.onkeydown = (e) => { if (e.key === 'F2' && currentRoute().path === '/loja/pdv') { e.preventDefault(); finish(total); } };
    setTimeout(() => scan.focus(), 30);
  };

  const finish = async (total) => {
    if (!cart.length || !writable()) return;
    if (cash && !cash.open) return toast('Abra o caixa antes de vender', 'err');
    let payments = pays.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: Number(p.amount), installments: p.installments || 1 }));
    if (!payments.length) payments = [{ method: pays[0].method, amount: total, installments: pays[0].installments || 1 }];
    const paid = payments.reduce((t, p) => t + p.amount, 0);
    if (paid + 0.001 < total) return toast(`Falta receber ${fmt.money(total - paid)}`, 'err');
    const f = $('#extra');
    const payload = { client_uuid: crypto.randomUUID(), items: cart.map((i) => ({ product_id: i.product_id, quantity: i.quantity })), payments, discount: discount || undefined,
      customer_id: f.customer.value ? Number(f.customer.value) : null, seller_id: f.seller.value ? Number(f.seller.value) : null };
    if (payments.some((p) => p.method === 'store_credit') && !payload.customer_id) return toast('Credário exige selecionar o cliente', 'err');
    if (discount > 0 && !can('sales.discount')) {
      if (!navigator.onLine) return toast('Desconto com autorização exige conexão', 'err');
      const ok = await openForm({ title: 'Autorizar desconto', size: 'sm', fields: [{ name: 'email', label: 'E-mail do supervisor', type: 'email', required: true }, { name: 'password', label: 'Senha', type: 'password', required: true }], submitLabel: 'Autorizar e finalizar',
        onSubmit: async (v) => { payload.authorization = v; await send(payload, total); return true; } });
      return ok;
    }
    await guard(() => send(payload, total));
  };
  const send = async (payload, total) => {
    try {
      const s = await api('POST', '/store/sales', payload);
      done(); const m = modal({ title: 'Venda concluída', size: 'sm', footer: true, body: receiptHtml(s) });
      mount(m.footer, html`<button class="btn ghost" id="pr">Imprimir comprovante</button><button class="btn green" data-close>Nova venda</button>`);
      $('#pr', m.footer).onclick = () => window.print();
      cash = await GET('/store/cash/current').catch(() => cash); products = await GET('/store/products').catch(() => products); render();
    } catch (e) {
      if (!e.network) throw e;
      if (payload.authorization) throw new Error('Sem conexão para validar a autorização');
      const q = PDV.queue(); q.push({ payload, total, at: new Date().toISOString(), state: 'pending' }); PDV.save(q);
      done(); toast('Sem internet: venda salva na fila e será enviada automaticamente', 'err'); PDV.badge(); render();
    }
  };
  const done = () => { cart.length = 0; pays = [{ method: 'cash', amount: '' }]; discount = 0; };
  render();
}, { ...S, can: () => can('sales.create') });
