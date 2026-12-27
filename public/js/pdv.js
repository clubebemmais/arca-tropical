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

const PAY_ICONS = { cash: '💵', pix: '⚡', debit: '💳', credit: '💳', transfer: '🏦', store_credit: '📒', balance: '🎁', exchange: '🔄' };
let pdvSound = (() => { try { return localStorage.getItem('arca_pdv_sound') !== '0'; } catch { return true; } })();
/** Bip do leitor: acerto = 1 bip curto e agudo; erro = 3 toques graves (e vibra no celular), bem diferente para o caixa perceber sem olhar. */
function beep(ok = true) {
  if (!ok) { try { navigator.vibrate?.([90, 50, 90, 50, 90]); } catch { /* sem vibracao */ } }
  if (!pdvSound) return;
  try {
    const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const tone = (f, at, dur, type) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; o.type = type; g.gain.value = ok ? 0.04 : 0.07; o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + dur); };
    if (ok) tone(1250, 0, 0.07, 'square');
    else { tone(220, 0, 0.12, 'sawtooth'); tone(180, 0.16, 0.12, 'sawtooth'); tone(150, 0.32, 0.2, 'sawtooth'); }
  } catch { /* sem audio */ }
}

route('/loja/pdv', async (rq) => {
  const quoteMode = rq.orcamento === '1';
  const page = layout(quoteMode ? 'Novo orçamento' : 'PDV – Frente de caixa');
  await Store.settings().catch(() => null);
  const mpOn = Boolean(Store.cache?.mp_configured);
  const pointOn = mpOn && Boolean(Store.cache?.settings?.point?.enabled && Store.cache?.settings?.point?.terminal_id);
  // teclas de atalho configuraveis (Configuracoes -> PDV)
  const SC = { finish: 'F2', customer: 'F3', discount: 'F4', free: 'F6', exchange: 'F7', clear: 'F8', quote: 'F9', max: 'F10', ...(Store.cfg().pdv?.shortcuts || {}) };
  const K = (n) => SC[n] || '';
  $('.content').classList.add('pdv-content');
  PDV.badge(); PDV.sync();
  let products = [];
  try { products = await GET('/store/products'); localStorage.setItem(PDV.prodKey(), JSON.stringify(products)); }
  catch (e) { if (!e.network) throw e; products = JSON.parse(localStorage.getItem(PDV.prodKey()) || '[]'); toast('Sem conexão: usando catálogo salvo neste aparelho', 'err'); }
  products = products.filter((p) => p.active && p.kind !== 'group');
  const pById = (id) => products.find((x) => Number(x.id) === Number(id));
  // validade proxima (alerta no caixa) e etiqueta de balanca
  let expiry = {}; GET('/store/pdv/expiry').then((r) => { expiry = r || {}; }).catch(() => {});
  const scaleCfg = Store.cfg().scale || {};
  /** Codigo de balanca (EAN-13 que comeca com 2): 2 + codigo do produto + preco ou peso + digito. */
  const scaleRead = (t) => {
    if (!scaleCfg.enabled || !/^2\d{12}$/.test(t)) return null;
    const n = Number(scaleCfg.code_digits) || 4;
    const code = t.slice(1, 1 + n).replace(/^0+/, '') || '0';
    const val = Number(t.slice(1 + n, 12));
    const p = products.find((x) => [x.internal_code, x.sku, x.barcode].some((c) => c && String(c).replace(/^0+/, '') === code));
    if (!p) return { missing: code };
    const qty = scaleCfg.mode === 'weight' ? val / 1000 : Number(p.price) > 0 ? val / 100 / Number(p.price) : 0;
    return qty > 0 ? { p, qty: Math.round(qty * 1000) / 1000 } : { missing: code };
  };
  // preco efetivo (promocao / atacado) recalculado conforme a quantidade
  const reprice = () => { for (const i of cart) { if (i.free) continue; const p = pById(i.product_id); if (p) { const r = productUnitPrice(p, i.quantity); i.price = r.price; i.rule = r.rule; } } };
  let cash = null, customers = [], staff = [];
  try { cash = await GET('/store/cash/current'); customers = await GET('/store/customers'); staff = can('staff.manage') ? await GET('/store/staff') : []; } catch (e) { if (!e.network) throw e; }
  const cats = [...new Set(products.map((p) => p.category).filter(Boolean))].sort();
  const cart = []; let pays = []; let discount = 0; let cat = ''; let term = ''; let customerId = ''; let sellerId = ''; let lastAdded = null;
  let quoteId = null, tabId = null, soId = null;
  // orcamento a converter (vindo da tela de Orcamentos)
  const toLoad = (() => { try { return JSON.parse(localStorage.getItem('arca_pdv_load') || 'null'); } catch { return null; } })();
  localStorage.removeItem('arca_pdv_load');
  const custBal = () => Number(customers.find((c) => String(c.id) === String(customerId))?.balance || 0);
  const money2 = (v) => Math.round(v * 100) / 100;
  const totals = () => {
    const sub = money2(cart.reduce((t, i) => t + i.price * i.quantity, 0));
    const total = Math.max(0, money2(sub - discount));
    // credito de troca: usa no maximo o valor da venda (a sobra e devolvida no fim)
    pays.filter((p) => p.method === 'exchange').forEach((p) => { p.amount = Math.min(Number(p.credit), total).toFixed(2); });
    const paid = money2(pays.reduce((t, p) => t + Number(p.amount || 0), 0));
    const cashPaid = money2(pays.filter((p) => p.method === 'cash').reduce((t, p) => t + Number(p.amount || 0), 0));
    const change = Math.max(0, money2(paid - total));
    return { sub, total, paid, cashPaid, change, missing: Math.max(0, money2(total - paid)) };
  };

  // ---------- estrutura fixa ----------
  const errQ = PDV.queue().filter((x) => x.state === 'error');
  mount(page, html`${!writable() ? html`<div class="banner err">Assinatura inativa: o PDV está bloqueado (modo somente leitura).</div>` : ''}
    ${errQ.length ? html`<div class="banner err">${errQ.length} venda(s) da fila offline foram recusadas pelo servidor: ${errQ.map((x) => html`<div class="small">• ${fmt.dt(x.at)} – ${fmt.money(x.total)}: ${x.error} <button class="btn sm ghost" data-drop="${x.payload.client_uuid}">Descartar</button></div>`)}</div>` : ''}
    ${quoteMode ? html`<div class="banner ok">Modo orçamento: monte os itens e toque em <b>Salvar orçamento</b>. O estoque e o caixa não são alterados.</div>` : ''}
  <div class="pos-bar">
      <div class="pos-status">${cash?.open ? html`<span class="cash-pill on"><span class="dot"></span>Caixa #${cash.register.id} aberto</span><span class="muted small">desde ${fmt.dt(cash.register.opened_at)}${cash.blind ? '' : html` · dinheiro na gaveta <b>${fmt.money(cash.expected_cash)}</b>`}</span>`
        : cash ? html`<span class="cash-pill off"><span class="dot"></span>Caixa fechado</span>` : html`<span class="cash-pill off"><span class="dot"></span>Offline</span>`}</div>
      <div class="pos-clock" id="clock"></div>
      <div class="row">${cash && !cash.open && writable() ? html`<button class="btn green" id="open">🔓 Abrir caixa</button>` : ''}
        ${cash?.open ? html`<button class="btn ghost sm" id="sup">＋ Suprimento</button><button class="btn ghost sm" id="san">－ Sangria</button><button class="btn danger sm" id="close">Fechar caixa</button>` : ''}
        <button class="iconbtn" id="tprn" title="Impressora térmica (Bluetooth/USB)">🖨️</button><button class="iconbtn" id="snd" title="Som do leitor">${pdvSound ? '🔊' : '🔇'}</button><button class="btn ghost sm pos-maxbtn" id="pmax" title="Ampliar a tela (${K('max') || 'sem atalho'})">⛶ <span>Tela cheia</span></button></div>
    </div>
    <div class="pos">
      <section class="pos-left">
        <div class="pos-scan"><span class="ic">${icon('cart')}</span><input id="scan" placeholder="Leia o código de barras ou digite o nome / SKU" autocomplete="off" ${!writable() ? raw('disabled') : ''}><kbd>Enter</kbd>
          <button class="btn ghost pos-cam" id="cam" title="Ler código de barras com a câmera" ${!writable() ? raw('disabled') : ''}>📷</button>
          <button class="btn ghost pos-free" id="free" title="Vender produto não cadastrado com valor livre" ${!writable() ? raw('disabled') : ''}>✍️ Item avulso ${K('free') ? html`<kbd>${K('free')}</kbd>` : ''}</button>
          ${!quoteMode ? html`<button class="btn ghost pos-free" id="xchg" title="Troca: devolver item de uma venda e usar o valor nesta compra" ${!writable() ? raw('disabled') : ''}>🔄 Troca ${K('exchange') ? html`<kbd>${K('exchange')}</kbd>` : ''}</button>` : ''}</div>
        <div class="pos-cats" id="cats"><button data-c="" class="on">Todos</button>${cats.map((c) => html`<button data-c="${c}">${c}</button>`)}</div>
        <div class="pos-tiles" id="tiles"></div>
        <div class="pos-cart-h"><h3>Carrinho <span class="badge" id="cnt">0</span></h3><div class="row"><button class="btn ghost sm" id="quote" title="Salvar o carrinho como orçamento">📝 Orçamento ${K('quote') ? html`<kbd>${K('quote')}</kbd>` : ''}</button><button class="btn ghost sm" id="disc">% Desconto ${K('discount') ? html`<kbd>${K('discount')}</kbd>` : ''}</button><button class="btn ghost sm" id="clear">Limpar ${K('clear') ? html`<kbd>${K('clear')}</kbd>` : ''}</button></div></div>
        <div class="pos-cart" id="cart"></div>
      </section>
      <aside class="pos-right">
        <div class="pos-total"><div class="lbl">Total a pagar</div><div class="val" id="tot">R$ 0,00</div><div class="sub" id="totsub"></div></div>
        <div class="pos-who"><label>👤 Cliente <span class="cbal" id="cbal"></span><select id="cust"><option value="">Consumidor final</option>${customers.filter((c) => c.active).map((c) => html`<option value="${c.id}">${c.name}${c.document ? ` · ${c.document}` : ''}</option>`)}</select></label>
          <label>🧑‍💼 Vendedor<select id="seller"><option value="">${App.state.me.user.name}</option>${staff.filter((s2) => s2.id !== App.state.me.user.id && s2.status === 'active').map((s2) => html`<option value="${s2.id}">${s2.name}</option>`)}</select></label></div>
        <div class="pos-methods" id="methods">${Object.entries(PAY_NAMES).filter(([m]) => m !== 'exchange').map(([m, l]) => html`<button data-m="${m}"><span>${PAY_ICONS[m]}</span>${l}</button>`)}</div>
        <div class="pos-pays" id="pays"></div>
        <div class="pos-change" id="chg"></div>
        ${quoteMode ? html`<button class="pos-finish" id="qsave">📝 Salvar orçamento</button>` : html`<button class="pos-finish" id="fin" disabled>Finalizar venda ${K('finish') ? html`<kbd>${K('finish')}</kbd>` : ''}</button>`}
      </aside>
    </div>
    <div class="pos-mbar"><div><span>Total</span><b id="mtot">R$ 0,00</b></div><button class="btn green lg" id="mpay">Pagar →</button></div>`);

  // ---------- renderizacao parcial ----------
  const drawTiles = () => {
    const n = term.trim().toLowerCase();
    const list = products.filter((p) => (!cat || p.category === cat) && (!n || p.name.toLowerCase().includes(n) || (p.barcode || '').includes(n) || (p.sku || '').toLowerCase().includes(n) || (p.internal_code || '').toLowerCase().includes(n))).slice(0, 40);
    mount($('#tiles'), list.length ? list.map((p, i) => html`<button class="pos-tile ${Number(p.stock) <= 0 ? 'out' : Number(p.stock) <= Number(p.min_stock) ? 'low' : ''} ${i === 0 && n ? 'first' : ''}" data-p="${p.id}">
        <span class="av" style="background:${appColor(p.name)}">${p.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}${/^(https:\/\/|\/api\/)/.test(p.photo_url || '') ? html`<img src="${p.photo_url}" alt="" loading="lazy">` : ''}</span>
        <span class="nm">${p.name}</span><span class="pr">${promoActive(p) ? html`<s>${fmt.money(p.price)}</s> ${fmt.money(p.promo_price)}` : fmt.money(p.price)}${p.kind === 'kit' ? html` <em class="pos-tag">kit</em>` : ''}</span><span class="st">${Number(p.stock) <= 0 ? 'sem estoque' : `${fmt.num(p.stock)} ${p.unit}`}</span></button>`)
      : html`<div class="empty">Nenhum produto encontrado.</div>`);
    $$('.pos-tile').forEach((b) => b.onclick = () => add(products.find((p) => String(p.id) === b.dataset.p)));
    $$('.pos-tile .av img').forEach((i) => { if (i.complete && !i.naturalWidth) i.remove(); else i.onerror = () => i.remove(); });
  };
  const drawCart = () => {
    $('#cnt').textContent = cart.reduce((t, i) => t + i.quantity, 0).toLocaleString('pt-BR');
    mount($('#cart'), cart.length ? cart.map((i, k) => html`<div class="pos-item ${lastAdded === (i.free ? i.key : i.product_id) ? 'flash' : ''} ${i.free ? 'free' : ''}">
        <span class="av" style="background:${i.free ? '#c98a0b' : appColor(i.name)}">${i.free ? '✍' : i.name[0]}</span>
        <div class="grow"><b>${i.name}</b> ${i.free ? html`<span class="badge amber">avulso</span>` : ''}
          ${i.free ? html`<div class="small muted">R$ <input class="pos-price" type="number" step="0.01" min="0.01" value="${i.price.toFixed(2)}" data-pp="${k}" title="Valor livre"> / un</div>` : html`<div class="small muted">${fmt.money(i.price)} / ${i.unit}${i.rule === 'promo' ? html` <span class="badge green">promoção</span>` : i.rule === 'wholesale' ? html` <span class="badge">preço de atacado</span>` : ''}</div>`}</div>
        <div class="qty"><button data-dec="${k}">−</button><input type="number" step="any" min="0" value="${i.quantity}" data-q="${k}"><button data-inc="${k}">+</button></div>
        <b class="lt">${fmt.money(i.price * i.quantity)}</b><button class="iconbtn rm" data-rm="${k}" title="Remover">${icon('x')}</button></div>`)
      : html`<div class="pos-empty"><div class="big">🛒</div>Carrinho vazio<div class="small muted">Leia um código de barras ou toque num produto acima.</div></div>`);
    $$('[data-inc]').forEach((b) => b.onclick = () => { cart[b.dataset.inc].quantity += 1; lastAdded = null; refresh(); });
    $$('[data-dec]').forEach((b) => b.onclick = () => { const it = cart[b.dataset.dec]; it.quantity -= 1; if (it.quantity <= 0) cart.splice(b.dataset.dec, 1); lastAdded = null; refresh(); });
    $$('[data-q]').forEach((inp) => inp.onchange = () => { const v = Math.round(Number(String(inp.value).replace(',', '.')) * 1000) / 1000; if (v > 0) cart[inp.dataset.q].quantity = v; else cart.splice(inp.dataset.q, 1); refresh(); });
    $$('[data-rm]').forEach((b) => b.onclick = () => { cart.splice(b.dataset.rm, 1); refresh(); });
    $$('[data-pp]').forEach((inp) => inp.onchange = () => { const v = money2(Number(inp.value)); if (v > 0) cart[inp.dataset.pp].price = v; else inp.value = cart[inp.dataset.pp].price.toFixed(2); if (pays.length === 1) pays[0].amount = ''; refresh(); });
  };
  const drawPay = () => {
    const t = totals();
    $('#tot').textContent = fmt.money(t.total); $('#mtot').textContent = fmt.money(t.total);
    mount($('#totsub'), html`${cart.length} item(ns) · subtotal ${fmt.money(t.sub)}${discount ? html` · <span class="disc">desconto −${fmt.money(discount)} <button id="rmdisc" title="Remover desconto">✕</button></span>` : ''}`);
    const rd = $('#rmdisc'); if (rd) rd.onclick = () => { discount = 0; refresh(); };
    $$('#methods button').forEach((b) => b.classList.toggle('on', pays.some((p) => p.method === b.dataset.m)));
    const bb = $('#methods [data-m="balance"]'); if (bb) bb.classList.toggle('hidden', !(custBal() > 0));
    const cb = $('#cbal'); if (cb) cb.textContent = custBal() > 0 ? `saldo ${fmt.money(custBal())}` : '';
    mount($('#pays'), pays.map((p, k) => html`<div class="pos-pay"><span class="ic">${PAY_ICONS[p.method]}</span><b>${PAY_NAMES[p.method]}</b>
        <input type="number" step="0.01" min="0" value="${p.amount}" data-pa="${k}" placeholder="0,00" ${p.pix_charge_id || p.point_order_id || p.method === 'exchange' ? raw('readonly') : ''}>
        ${p.method === 'exchange' ? html`<span class="small muted">venda #${p.sale_id} · crédito ${fmt.money(p.credit)}${Number(p.credit) > Number(p.amount) ? html` · sobra <b>${fmt.money(Number(p.credit) - Number(p.amount))}</b>` : ''}</span>` : ''}
      ${p.method === 'pix' && mpOn && !quoteMode ? (p.pix_charge_id ? html`<span class="badge green">✓ Pix confirmado</span>` : html`<button class="btn sm pixqr" data-qr="${k}">QR Pix</button>`) : ''}
      ${['debit', 'credit'].includes(p.method) && pointOn && !quoteMode ? (p.point_order_id ? html`<span class="badge green">✓ Cartão aprovado</span>` : html`<button class="btn sm pixqr" data-pt="${k}" title="Envia o valor para a maquininha">💳 Maquininha</button>`) : ''}
        ${['credit', 'store_credit'].includes(p.method) ? html`<select data-pi="${k}" title="Parcelas">${Array.from({ length: 12 }, (_, i) => i + 1).map((n) => html`<option value="${n}" ${Number(p.installments || 1) === n ? raw('selected') : ''}>${n}x</option>`)}</select>` : ''}
        <button class="iconbtn" data-pr="${k}">${icon('x')}</button>
        ${p.method === 'cash' ? html`<div class="quick"><small class="muted">Cliente entregou:</small>${['exato', 10, 20, 50, 100, 200].map((v) => html`<button data-qc="${v}" data-k="${k}">${v === 'exato' ? 'Valor exato' : 'R$ ' + v}</button>`)}</div>` : ''}</div>`));
    $$('[data-pa]').forEach((i) => i.oninput = () => { pays[i.dataset.pa].amount = i.value; pays[i.dataset.pa].auto = false; drawChange(); });
    $$('[data-pi]').forEach((i) => i.onchange = () => { pays[i.dataset.pi].installments = Number(i.value); });
    $$('[data-pr]').forEach((b) => b.onclick = () => guard(async () => { if ((pays[b.dataset.pr].pix_charge_id || pays[b.dataset.pr].point_order_id) && !(await confirmBox('Este pagamento já foi aprovado. Remover mesmo assim? O valor precisará ser devolvido pelo Mercado Pago.'))) return; pays.splice(b.dataset.pr, 1); drawPay(); }));
    $$('[data-qr]').forEach((b) => b.onclick = () => pixQr(Number(b.dataset.qr)));
    $$('[data-pt]').forEach((b) => b.onclick = () => pointPay(Number(b.dataset.pt)));
    $$('[data-qc]').forEach((b) => b.onclick = () => {
      const k = Number(b.dataset.k); const other = pays.filter((_, j) => j !== k).reduce((s2, p) => s2 + Number(p.amount || 0), 0);
      const rest = Math.max(0, money2(totals().total - other));
      // notas que o cliente entregou: a primeira nota substitui o valor preenchido automaticamente; as seguintes somam (ex.: 50 + 20)
      if (b.dataset.qc === 'exato') { pays[k].amount = rest.toFixed(2); pays[k].auto = true; }
      else { const base = pays[k].auto ? 0 : Number(pays[k].amount || 0); pays[k].amount = money2(base + Number(b.dataset.qc)).toFixed(2); pays[k].auto = false; }
      drawPay();
    });
    drawChange();
  };
  const drawChange = () => {
    const t = totals();
    const cashChange = t.change > t.cashPaid ? 0 : t.change;
    mount($('#chg'), !cart.length ? '' : t.missing > 0 ? html`<div class="miss"><span>Falta receber</span><b>${fmt.money(t.missing)}</b></div>`
      : html`<div class="ok"><span>Troco</span><b>${fmt.money(cashChange)}</b></div>`);
    const fb = $('#fin'); if (fb) fb.disabled = !cart.length || !writable() || (!pays.length && t.total > 0.001) || t.missing > 0;
  };
  const refresh = () => { reprice(); drawCart(); drawPay(); };

  const isWeight = (p) => ['KG', 'G', 'L'].includes(String(p.unit || '').toUpperCase());
  const add = (p, q = null) => {
    if (!p || !writable()) return;
    if (cash && !cash.open && !quoteMode) { beep(false); return toast('Abra o caixa antes de vender', 'err'); }
    // produto a granel sem etiqueta de balanca: pede o peso
    if (q == null && isWeight(p)) {
      return openForm({ title: `⚖️ ${p.name}`, size: 'sm', intro: html`<p class="small muted">Preço: ${fmt.money(p.price)} por ${String(p.unit).toUpperCase()}. Informe a quantidade pesada.</p>`,
        fields: [{ name: 'q', label: `Quantidade (${String(p.unit).toUpperCase()})`, type: 'number', required: true, step: 'any' }], submitLabel: 'Adicionar',
        onSubmit: async (v) => { const n = Number(String(v.q).replace(',', '.')); if (!(n > 0)) throw new Error('Quantidade inválida'); add(p, n); } });
    }
    const step = q == null ? 1 : q;
    const it = cart.find((x) => !x.free && x.product_id === p.id);
    const qtyAfter = (it ? it.quantity : 0) + step;
    if (Number(p.stock) < qtyAfter && !quoteMode) { beep(false); toast(`Estoque insuficiente: ${p.name} (${fmt.num(p.stock)} disponível)`, 'err'); return; }
    const ex = expiry[p.id];
    if (ex && !quoteMode) { const past = ex < today(); toast(past ? `⚠ ${p.name}: há lote VENCIDO (${fmt.date(ex)}). Confira a validade antes de vender.` : `⚠ ${p.name}: lote vence em ${fmt.date(ex)}.`, past ? 'err' : ''); }
    if (it) it.quantity = Math.round((it.quantity + step) * 1000) / 1000; else cart.unshift({ product_id: p.id, name: p.name, price: productUnitPrice(p, step).price, unit: p.unit, quantity: step });
    lastAdded = p.id; beep(true);
    if (pays.length === 1) pays[0].amount = '';
    refresh();
    const sc = $('#scan'); if (sc) { sc.value = ''; term = ''; drawTiles(); sc.focus(); }
  };

  const addFree = (desc = '') => {
    if (!writable()) return;
    if (cash && !cash.open && !quoteMode) { beep(false); return toast('Abra o caixa antes de vender', 'err'); }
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
    const sc = scaleRead(t);
    if (sc?.p) { add(sc.p, sc.qty); scan.value = ''; term = ''; drawTiles(); return; }
    if (sc?.missing) { beep(false); toast(`Etiqueta de balança: produto com código ${sc.missing} não encontrado. Cadastre o código interno igual ao da balança.`, 'err'); scan.value = ''; return; }
    const exact = products.find((p) => p.barcode === t || p.sku === t || p.internal_code === t);
    const first = exact || products.find((p) => (!cat || p.category === cat) && p.name.toLowerCase().includes(t.toLowerCase()));
    if (first) add(first);
    else { beep(false); confirmBox(`"${t}" não foi encontrado no cadastro. Deseja vender como item avulso, com valor livre?`, { okLabel: 'Vender como avulso', danger: false }).then((ok) => { if (ok) addFree(/^\d{6,}$/.test(t) ? '' : t); scan.value = ''; term = ''; drawTiles(); }); }
  };
  $('#cam').onclick = async () => { const code = await scanBarcode(); if (code) { scan.value = code; term = code; scan.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); } };
  $$('#cats button').forEach((b) => b.onclick = () => { cat = b.dataset.c; $$('#cats button').forEach((x) => x.classList.toggle('on', x === b)); drawTiles(); });
  $$('#methods button').forEach((b) => b.onclick = () => {
    if (quoteMode) return toast('No modo orçamento não há pagamento', 'err');
    if (!cart.length) return toast('Adicione produtos primeiro', 'err');
    const m = b.dataset.m; const ex = pays.find((p) => p.method === m);
    if (ex) { const i = pays.indexOf(ex); setTimeout(() => $(`[data-pa="${i}"]`)?.focus(), 0); return; }
    const t = totals(); let amt = t.missing;
    if (m === 'balance') { amt = Math.min(t.missing, custBal(), money2(t.total * Number(Store.cfg().cashback?.max_use_pct ?? 100) / 100)); if (!(amt > 0)) return toast('Cliente sem saldo disponível', 'err'); }
    pays.push({ method: m, amount: amt > 0 ? amt.toFixed(2) : '', installments: 1, auto: true });
    drawPay(); setTimeout(() => { const inp = $(`[data-pa="${pays.length - 1}"]`); inp?.focus(); inp?.select(); }, 0);
  });
  $('#cust').onchange = (e) => { customerId = e.target.value; pays = pays.filter((p) => p.method !== 'balance'); drawPay(); };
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
  const finB = $('#fin'); if (finB) finB.onclick = () => finish();
  const qs2 = $('#qsave'); if (qs2) qs2.onclick = () => saveQuote();
  $('#quote').onclick = () => saveQuote();
  $('#mpay').onclick = () => $('.pos-right').scrollIntoView({ behavior: 'smooth' });
  $('#tprn').onclick = () => thermalSetup();
  $('#snd').onclick = (e) => { pdvSound = !pdvSound; localStorage.setItem('arca_pdv_sound', pdvSound ? '1' : '0'); e.currentTarget.textContent = pdvSound ? '🔊' : '🔇'; };
  $$('[data-drop]').forEach((b) => b.onclick = () => { PDV.save(PDV.queue().filter((x) => x.payload.client_uuid !== b.dataset.drop)); renderRoute(); });
  // ---------- tela cheia (esconde menu e barra; usa a tela inteira do navegador quando permitido) ----------
  const setMax = async (on) => {
    document.body.classList.toggle('pdv-max', on);
    try { localStorage.setItem('arca_pdv_max', on ? '1' : '0'); } catch {}
    const b = $('#pmax'); if (b) mount(b, on ? html`🗗 <span>Sair da tela cheia</span>` : html`⛶ <span>Tela cheia</span>`);
    try {
      if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      if (!on && document.fullscreenElement) await document.exitFullscreen();
    } catch { /* navegador sem suporte: fica so o modo ampliado */ }
    setTimeout(() => scan?.focus(), 50);
  };
  $('#pmax').onclick = () => setMax(!document.body.classList.contains('pdv-max'));
  document.onfullscreenchange = () => { if (!document.fullscreenElement && document.body.classList.contains('pdv-max') && location.hash.startsWith('#/loja/pdv')) { document.body.classList.remove('pdv-max'); const b = $('#pmax'); if (b) mount(b, html`⛶ <span>Tela cheia</span>`); try { localStorage.setItem('arca_pdv_max', '0'); } catch {} } };
  const leaveMax = () => { if (!location.hash.startsWith('#/loja/pdv')) { document.body.classList.remove('pdv-max'); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); window.removeEventListener('hashchange', leaveMax); } };
  window.addEventListener('hashchange', leaveMax);
  if (localStorage.getItem('arca_pdv_max') === '1') { document.body.classList.add('pdv-max'); mount($('#pmax'), html`🗗 <span>Sair da tela cheia</span>`); }

  document.onkeydown = (e) => {
    if (currentRoute().path !== '/loja/pdv' || $('.modal-bg')) return;
    const act = Object.keys(SC).find((n) => SC[n] && SC[n] === e.key);
    if (!act) return;
    e.preventDefault();
    ({ finish: () => !quoteMode && finish(), max: () => setMax(!document.body.classList.contains('pdv-max')), discount: askDiscount, clear: () => $('#clear').click(), free: () => addFree(),
      quote: () => saveQuote(), customer: () => $('#cust')?.focus(), exchange: () => !quoteMode && $('#xchg')?.click() })[act]?.();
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
  const cl = $('#close'); if (cl) cl.onclick = () => openForm({ title: 'Fechamento de caixa', size: 'sm', intro: cash.blind ? html`<p>Conte o dinheiro da gaveta (notas e moedas) e digite o total. A conferência vai para o gerente.</p>` : html`<p>Dinheiro esperado em caixa: <b>${fmt.money(cash.expected_cash)}</b></p>${cash.summary.length ? html`<table>${cash.summary.map((x) => html`<tr><td>${PAY_NAMES[x.method] || x.method} · ${CASH_KINDS[x.kind] || x.kind}</td><td class="num">${fmt.money(x.total)}</td></tr>`)}</table>` : ''}`,
    fields: [{ name: 'closing_amount', label: 'Valor contado em dinheiro (R$)', type: 'money', required: true }], submitLabel: 'Fechar caixa',
    onSubmit: async (v) => { const r = await POST(`/store/cash/${cash.register.id}/close`, v); if (r.blind) toast('Caixa fechado. A conferência foi enviada ao gerente.', 'ok'); else toast(`Caixa fechado. Diferença: ${fmt.money(r.difference)}`, Number(r.difference) === 0 ? 'ok' : 'err'); renderRoute(); } });

  // ---------- Pix com QR Code (Mercado Pago da loja) ----------
  const pixQr = async (k) => {
    const p = pays[k]; const amount = money2(Number(p.amount));
    if (!(amount > 0)) return toast('Informe o valor do Pix', 'err');
    if (!navigator.onLine) return toast('Gerar QR Pix exige internet', 'err');
    let ch;
    try { ch = await POST('/store/pix/charges', { client_uuid: crypto.randomUUID(), amount }); } catch (e) { return fail(e); }
    let stop = false;
    const m = modal({ title: `Pix de ${fmt.money(amount)}`, size: 'sm', footer: true, body: html`<div class="pixbox">
      ${ch.qr_base64 ? html`<img alt="QR Code Pix" src="data:image/png;base64,${ch.qr_base64}">` : qrSvg(ch.qr_code || '', 5)}
      <p class="small muted">Peça para o cliente ler o QR Code no app do banco. A venda é confirmada sozinha.</p>
      <div class="pixcopy"><input readonly value="${ch.qr_code || ''}"><button class="btn ghost sm" id="cp">Copiar</button></div>
      <div class="pixst" id="pst"><span class="spin"></span> Aguardando pagamento…</div></div>` });
    mount(m.footer, html`<button class="btn ghost" id="pxc">Cancelar Pix</button>`);
    $('#cp', m.body).onclick = () => { navigator.clipboard?.writeText(ch.qr_code || ''); toast('Código Pix copiado', 'ok'); };
    const end = () => { stop = true; m.close(); };
    $('#pxc', m.footer).onclick = () => guard(async () => { await POST(`/store/pix/charges/${ch.id}/cancel`); end(); toast('Pix cancelado'); });
    m.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === m.el) stop = true; });
    const poll = async () => {
      if (stop || !document.body.contains(m.el)) return;
      try {
        const r = await GET(`/store/pix/charges/${ch.id}`);
        if (r.status === 'approved') {
          end(); beep(true); pays[k].pix_charge_id = r.id; pays[k].amount = Number(r.amount).toFixed(2);
          toast('Pix recebido! ✅', 'ok'); drawPay();
          if (totals().missing <= 0) finish();
          return;
        }
        if (r.status === 'cancelled') { $('#pst', m.body).textContent = 'Pix cancelado ou expirado. Gere um novo.'; return; }
      } catch { /* tenta de novo */ }
      setTimeout(poll, 3000);
    };
    setTimeout(poll, 3000);
  };

  // ---------- Maquininha Point (Mercado Pago da loja) ----------
  const pointPay = async (k) => {
    const p = pays[k]; const amount = money2(Number(p.amount));
    if (!(amount > 0)) return toast('Informe o valor do cartão', 'err');
    if (!navigator.onLine) return toast('A maquininha integrada exige internet', 'err');
    let po;
    try { po = await POST('/store/point/orders', { client_uuid: crypto.randomUUID(), amount, method: p.method, installments: p.method === 'credit' ? Number(p.installments || 1) : 1 }); } catch (e) { return fail(e); }
    let stop = false;
    const term = Store.cache?.settings?.point?.terminal_name || 'maquininha';
    const m = modal({ title: `${PAY_NAMES[p.method]} de ${fmt.money(amount)}`, size: 'sm', footer: true, body: html`<div class="pixbox">
      <div class="big" style="font-size:54px">💳</div>
      <p>O valor foi enviado para a <b>${term}</b>. Peça para o cliente passar ou aproximar o cartão.${p.method === 'credit' && Number(p.installments || 1) > 1 ? html` Parcelado em <b>${p.installments}x</b>.` : ''}</p>
      <div class="pixst" id="pst"><span class="spin"></span> Aguardando o cartão…</div></div>` });
    mount(m.footer, html`<button class="btn ghost" id="ptc">Cancelar na maquininha</button>`);
    const end = () => { stop = true; m.close(); };
    $('#ptc', m.footer).onclick = () => guard(async () => { const r = await POST(`/store/point/orders/${po.id}/cancel`); if (r.status === 'approved') { $('#pst', m.body).textContent = 'O cartão já foi aprovado.'; return; } end(); toast('Cobrança cancelada'); });
    m.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === m.el) stop = true; });
    const poll = async () => {
      if (stop || !document.body.contains(m.el)) return;
      try {
        const r = await GET(`/store/point/orders/${po.id}`);
        if (r.status === 'approved') {
          end(); beep(true); pays[k].point_order_id = r.id; pays[k].amount = Number(r.amount).toFixed(2);
          toast('Cartão aprovado! ✅', 'ok'); drawPay();
          if (totals().missing <= 0) finish();
          return;
        }
        if (r.status === 'cancelled') { beep(false); $('#pst', m.body).textContent = 'Pagamento recusado, cancelado ou expirado na maquininha. Tente de novo.'; return; }
      } catch { /* tenta de novo */ }
      setTimeout(poll, 2500);
    };
    setTimeout(poll, 2500);
  };

  // ---------- orcamento ----------
  const saveQuote = () => {
    if (!cart.length) return toast('Adicione itens ao orçamento', 'err');
    if ((discount > 0 || cart.some((i) => i.free)) && !can('sales.discount')) return toast('Desconto ou item avulso no orçamento exige permissão de desconto', 'err');
    const cu = customers.find((c) => String(c.id) === String(customerId));
    openForm({ title: '📝 Salvar orçamento', size: 'sm', fields: [
      ...(cu ? [] : [{ name: 'customer_name', label: 'Nome do cliente', col: 7 }, { name: 'customer_phone', label: 'WhatsApp', col: 5, placeholder: '(11) 99999-0000' }]),
      { name: 'valid_days', label: 'Validade (dias)', type: 'number', step: '1', col: 4 }, { name: 'notes', label: 'Observações (prazo de entrega, condições…)', type: 'textarea' }],
    values: { valid_days: Store.cfg().quotes?.valid_days || 7 }, intro: html`<p>Total: <b>${fmt.money(totals().total)}</b>${cu ? html` · Cliente: <b>${cu.name}</b>` : ''}</p>`, submitLabel: 'Salvar orçamento',
    onSubmit: async (v) => {
      const q = await POST('/store/quotes', { customer_id: cu ? cu.id : null, customer_name: v.customer_name, customer_phone: v.customer_phone, valid_days: v.valid_days, notes: v.notes, discount: discount || undefined,
        items: cart.map((i) => (i.free ? { description: i.name, unit_price: i.price, quantity: i.quantity } : { product_id: i.product_id, quantity: i.quantity })) });
      cart.length = 0; pays = []; discount = 0; refresh();
      toast(`Orçamento nº ${q.id} salvo`, 'ok');
      setTimeout(() => showQuote(q.id), 50);
    } });
  };
  if (toLoad?.items?.length) {
    const miss = [];
    for (const it of toLoad.items) {
      if (it.product_id) { const p = products.find((x) => Number(x.id) === Number(it.product_id)); if (p) cart.push({ product_id: p.id, name: p.name, price: productUnitPrice(p, Number(it.quantity)).price, unit: p.unit, quantity: Number(it.quantity) }); else miss.push(it.name); }
      else cart.push({ key: 'a' + Math.random(), product_id: null, free: true, name: it.name, price: Number(it.unit_price), unit: 'UN', quantity: Number(it.quantity) });
    }
    discount = Number(toLoad.discount || 0); quoteId = toLoad.quote_id; tabId = toLoad.tab_id || null; soId = toLoad.service_order_id || null;
    if (toLoad.customer_id) { customerId = String(toLoad.customer_id); $('#cust').value = customerId; }
    const changed = toLoad.items.some((it) => it.product_id && products.find((x) => Number(x.id) === Number(it.product_id) && productUnitPrice(x, Number(it.quantity)).price !== Number(it.unit_price)));
    const b = document.createElement('div'); b.className = 'banner ok'; b.id = 'qbanner';
    mount(b, html`Cobrando ${toLoad.label ? html`a <b>${toLoad.label}</b>` : html`o <b>orçamento nº ${quoteId}</b>`}.${changed ? ' Alguns preços mudaram desde o lançamento: valem os preços atuais.' : ''}${miss.length ? ` Itens indisponíveis: ${miss.join(', ')}.` : ''}`);
    $('.pos-bar').before(b);
  }

  // ---------- finalizacao ----------
  const finish = async () => {
    const t = totals();
    if (!cart.length || !writable()) return;
    if (cash && !cash.open) return toast('Abra o caixa antes de vender', 'err');
    if (!pays.length && t.total > 0.001) return toast('Escolha a forma de pagamento', 'err');
    const payments = pays.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: money2(Number(p.amount)), installments: p.installments || 1, ...(p.pix_charge_id ? { pix_charge_id: p.pix_charge_id } : {}), ...(p.point_order_id ? { point_order_id: p.point_order_id } : {}), ...(p.exchange_id ? { exchange_id: p.exchange_id } : {}) }));
    if (!navigator.onLine && pays.some((p) => p.method === 'exchange')) return toast('Troca exige internet', 'err');
    if (!navigator.onLine && payments.some((p) => p.method === 'balance')) return toast('Pagamento com saldo do cliente exige internet', 'err');
    if (t.missing > 0) return toast(`Falta receber ${fmt.money(t.missing)}`, 'err');
    if (t.change > t.cashPaid + 0.001) return toast('Troco só é possível sobre pagamento em dinheiro', 'err');
    const payload = { client_uuid: crypto.randomUUID(), items: cart.map((i) => (i.free ? { description: i.name, unit_price: i.price, quantity: i.quantity } : { product_id: i.product_id, quantity: i.quantity })), payments, discount: discount || undefined,
      customer_id: customerId ? Number(customerId) : null, seller_id: sellerId ? Number(sellerId) : null, quote_id: quoteId || undefined, tab_id: tabId || undefined, service_order_id: soId || undefined };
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
      const left = pays.filter((p) => p.method === 'exchange').map((p) => ({ id: p.exchange_id, rest: money2(Number(p.credit) - Number(p.amount)), customer_id: p.customer_id })).filter((x) => x.rest > 0.009);
      done(); successScreen(sale, t);
      for (const x of left) await settleExchange(x);
      cash = await GET('/store/cash/current').catch(() => cash);
      products = (await GET('/store/products').catch(() => products)).filter((p) => p.active && p.kind !== 'group');
      customers = await GET('/store/customers').catch(() => customers); drawTiles();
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
    if (sale) mount(saleActions(sale, m.footer), html`<button class="btn green" data-close id="nv">Nova venda (Enter)</button>`);
    if (sale && Thermal.cfg().auto && Thermal.cfg().type) thermalPrintSale(sale).catch((e) => toast('Impressora: ' + e.message, 'err'));
    else mount(m.footer, html`<button class="btn green" data-close id="nv">Nova venda (Enter)</button>`);
    setTimeout(() => $('#nv', m.footer)?.focus(), 50);
    m.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) setTimeout(() => $('#scan')?.focus(), 50); });
  };
  // ---------- Troca no balcao ----------
  const addExchangeCredit = (r, saleId) => {
    pays = pays.filter((p) => !(p.method === 'exchange' && p.exchange_id === r.exchange_id));
    pays.push({ method: 'exchange', exchange_id: r.exchange_id, credit: money2(r.refunded ?? r.remaining), amount: '0', sale_id: saleId, customer_id: r.customer_id || null });
    if (r.customer_id && !customerId && customers.some((c) => Number(c.id) === Number(r.customer_id))) { customerId = String(r.customer_id); $('#cust').value = customerId; }
    refresh(); toast(`Crédito de troca de ${fmt.money(r.refunded ?? r.remaining)} aplicado. Agora passe os produtos novos.`, 'ok'); $('#scan')?.focus();
  };
  const exchangeFlow = async () => {
    if (!navigator.onLine) return toast('Troca exige internet', 'err');
    if (cash && !cash.open) return toast('Abra o caixa antes', 'err');
    const open = await GET('/store/exchanges/open').catch(() => []);
    const m = modal({ title: '🔄 Troca no balcão', size: 'sm', footer: true, body: html`<p class="small muted">Digite o número da venda (está no comprovante). Escolha o que o cliente está devolvendo; o valor vira crédito para os produtos novos.</p>
      <form id="xf" class="row" style="gap:8px"><input id="xn" inputmode="numeric" placeholder="Nº da venda, ex.: 1234" style="flex:1" autocomplete="off"><button class="btn green">Buscar</button></form>
      ${open.length ? html`<div class="sec" style="margin-top:12px">Créditos de troca em aberto</div>${open.map((x) => html`<div class="row space" style="margin:4px 0"><span class="small">Venda #${x.sale_id} · ${fmt.money(x.remaining)}${x.customer ? ' · ' + x.customer : ''}</span><span><button class="btn sm green" data-use="${x.id}">Usar</button> <button class="btn sm ghost" data-set="${x.id}">Devolver</button></span></div>`)}` : ''}` });
    mount(m.footer, html`<button class="btn ghost" data-close>Fechar</button>`);
    $$('[data-use]', m.body).forEach((b) => b.onclick = () => { const x = open.find((y) => String(y.id) === b.dataset.use); m.close(); addExchangeCredit({ exchange_id: x.id, remaining: Number(x.remaining), customer_id: x.customer_id }, x.sale_id); });
    $$('[data-set]', m.body).forEach((b) => b.onclick = () => { const x = open.find((y) => String(y.id) === b.dataset.set); m.close(); settleExchange({ id: x.id, rest: Number(x.remaining), customer_id: x.customer_id }); });
    setTimeout(() => $('#xn', m.body)?.focus(), 50);
    $('#xf', m.body).onsubmit = (e) => { e.preventDefault(); guard(async () => {
      const sv = await GET('/store/exchanges/sale/' + encodeURIComponent($('#xn', m.body).value.trim()));
      if (sv.blocked) throw new Error(sv.blocked);
      if (!sv.items.length) throw new Error('Todos os itens desta venda já foram devolvidos');
      m.close();
      const fields = [{ type: 'section', label: `Venda #${sv.id} de ${fmt.dt(sv.created_at)}${sv.customer ? ' · ' + sv.customer : ''}` },
        ...sv.items.map((i) => ({ name: 'q' + i.id, label: `${i.name} — ${fmt.money(Number(i.total) / Number(i.quantity))} cada · pode devolver ${fmt.num(Number(i.quantity) - Number(i.returned_qty))}`, type: 'number', step: 'any', col: 12 })),
        { name: 'reason', label: 'Motivo', required: true, placeholder: 'Troca de tamanho, cor, defeito…' }];
      if (!can('sales.cancel')) fields.push({ type: 'section', label: 'Autorização do supervisor' }, { name: 'email', label: 'E-mail do supervisor', type: 'email', required: true, col: 6 }, { name: 'password', label: 'Senha', type: 'password', required: true, col: 6 });
      openForm({ title: '🔄 O que o cliente está devolvendo?', size: 'sm', fields, values: Object.fromEntries(sv.items.map((i) => ['q' + i.id, sv.items.length === 1 && Number(i.quantity) === 1 ? 1 : 0])), submitLabel: 'Gerar crédito da troca',
        onSubmit: async (v) => {
          const items = sv.items.map((i) => ({ sale_item_id: i.id, quantity: Number(String(v['q' + i.id] || 0).replace(',', '.')) })).filter((x) => x.quantity > 0);
          if (!items.length) throw new Error('Informe a quantidade de pelo menos um item');
          const r = await POST(`/store/sales/${sv.id}/return-items`, { items, reason: v.reason, refund: 'exchange', authorization: v.email ? { email: v.email, password: v.password } : undefined });
          beep(true); addExchangeCredit(r, sv.id);
        } });
    }); };
  };
  const settleExchange = (x) => new Promise((resolve) => {
    const mm = modal({ title: '🔄 Sobrou crédito da troca', size: 'sm', footer: true, body: html`<p>O cliente ainda tem <b>${fmt.money(x.rest)}</b> de crédito da troca. Como devolver?</p>` });
    const go2 = (refund) => guard(async () => {
      const body = { refund };
      if (refund === 'voucher') { body.customer_id = x.customer_id || (customerId ? Number(customerId) : null); if (!body.customer_id) throw new Error('Para vale-troca, a venda precisa ter cliente. Devolva em dinheiro ou Pix.'); }
      await POST(`/store/exchanges/${x.id}/settle`, body); mm.close();
      toast(refund === 'voucher' ? `${fmt.money(x.rest)} no saldo do cliente` : `Devolva ${fmt.money(x.rest)} ao cliente`, 'ok');
      cash = await GET('/store/cash/current').catch(() => cash); resolve();
    });
    mount(mm.footer, html`<button class="btn ghost" id="xl">Deixar em aberto</button><div class="grow"></div><button class="btn" id="xv">Vale-troca</button><button class="btn" id="xp">Pix</button><button class="btn green" id="xc">💵 Dinheiro</button>`);
    $('#xc', mm.footer).onclick = () => go2('cash'); $('#xp', mm.footer).onclick = () => go2('pix'); $('#xv', mm.footer).onclick = () => go2('voucher');
    $('#xl', mm.footer).onclick = () => { mm.close(); toast('O crédito fica em aberto: use depois no botão Troca'); resolve(); };
  });
  const xb = $('#xchg'); if (xb) xb.onclick = () => guard(exchangeFlow);

  const done = () => { cart.length = 0; pays = []; discount = 0; customerId = ''; sellerId = ''; quoteId = null; tabId = null; soId = null; $('#qbanner')?.remove(); $('#cust').value = ''; $('#seller').value = ''; refresh(); };

  drawTiles(); refresh();
  setTimeout(() => scan.focus(), 30);
}, { ...S, can: () => can('sales.create') });
