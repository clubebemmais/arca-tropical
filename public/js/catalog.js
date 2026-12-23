/* Catalogo online da loja: produtos, carrinho e pedido pelo WhatsApp. Pagina publica independente do painel. */
'use strict';
(function () {
  const slug = document.body.dataset.slug;
  const root = document.getElementById('cat');
  const KEY = 'arca_cat_' + slug;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const qtyTxt = (q, u) => (u === 'UN' ? String(q) : String(q).replace('.', ',') + ' ' + u.toLowerCase());
  const PAY = { pix: 'Pix', cash: 'Dinheiro', debit: 'Cartão de débito', credit: 'Cartão de crédito' };
  let D = null, cart = {}, cat = '', q = '';
  try { cart = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { cart = {}; }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch { /* navegador sem armazenamento */ } };
  const byId = (id) => D.products.find((p) => p.id === Number(id));
  const unitP = (p, qty) => (p.wholesale && qty >= p.wholesale.min && p.wholesale.price < p.price ? p.wholesale.price : p.price);
  const lines = () => Object.entries(cart).map(([id, qty]) => ({ p: byId(id), qty })).filter((l) => l.p && l.qty > 0);
  const subtotal = () => lines().reduce((t, l) => t + unitP(l.p, l.qty) * l.qty, 0);
  const step = (p) => (p.unit === 'UN' ? 1 : p.unit === 'KG' ? 0.5 : 1);

  async function load() {
    const r = await fetch('/api/public/catalog/' + encodeURIComponent(slug));
    if (!r.ok) { root.innerHTML = '<div class="ct-404"><h1>Catálogo não encontrado</h1><p>Confira o endereço com a loja.</p></div>'; return; }
    D = await r.json();
    document.documentElement.style.setProperty('--c', D.settings.color || '#13a36e');
    for (const id of Object.keys(cart)) if (!byId(id)) delete cart[id];
    render();
  }
  function card(p) {
    const qty = cart[p.id] || 0;
    return `<article class="ct-p ${p.featured ? 'feat' : ''}">
      <div class="ct-img">${p.photo ? `<img loading="lazy" decoding="async" src="/api/public/catalog/${esc(slug)}/photo/${p.id}?size=thumb&v=${p.photo}" alt="${esc(p.name)}">` : `<span>${esc(p.name.slice(0, 1).toUpperCase())}</span>`}${p.promo ? '<em class="ct-tag">Oferta</em>' : p.featured ? '<em class="ct-tag dest">Destaque</em>' : ''}</div>
      <div class="ct-b"><h3>${esc(p.name)}</h3>${p.description ? `<p class="ct-d">${esc(p.description.slice(0, 120))}</p>` : ''}
        <div class="ct-pr">${p.promo ? `<s>${brl(p.regular)}</s>` : ''}<b>${brl(p.price)}</b><small>${p.unit === 'UN' ? '' : '/' + esc(p.unit.toLowerCase())}</small></div>
        ${p.wholesale ? `<div class="ct-w">${brl(p.wholesale.price)} a partir de ${qtyTxt(p.wholesale.min, p.unit)}</div>` : ''}
        ${p.stock != null ? `<div class="ct-st">${p.stock > 0 ? `${qtyTxt(p.stock, p.unit)} em estoque` : 'Sob encomenda'}</div>` : ''}
        ${qty ? `<div class="ct-q"><button data-m="${p.id}" aria-label="Diminuir">−</button><span>${qtyTxt(qty, p.unit)}</span><button data-p="${p.id}" aria-label="Aumentar">+</button></div>` : `<button class="ct-add" data-p="${p.id}">Adicionar</button>`}</div></article>`;
  }
  function render() {
    const cats = [...new Set(D.products.map((p) => p.category))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const n = q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const list = D.products.filter((p) => (!cat || p.category === cat) && (!n || (p.name + ' ' + p.category).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(n)));
    const ls = lines(), count = ls.length, sub = subtotal();
    root.innerHTML = `<header class="ct-h"><div class="ct-wrap"><div class="ct-logo">${esc(D.store.name.slice(0, 1))}</div><div><h1>${esc(D.store.name)}</h1><p>${esc([D.store.address, D.store.city && `${D.store.city}/${D.store.state || ''}`].filter(Boolean).join(' · '))}</p></div></div>
        ${D.settings.message ? `<div class="ct-wrap ct-msg">${esc(D.settings.message)}</div>` : ''}
        <div class="ct-wrap ct-info">${[D.settings.pickup ? '🏪 Retirada na loja' : '', D.settings.delivery ? `🛵 Entrega${D.settings.zones && D.settings.zones.length ? ' (taxa por bairro)' : D.settings.delivery_fee ? ' ' + brl(D.settings.delivery_fee) : ' grátis'}${D.settings.delivery_area ? ' · ' + esc(D.settings.delivery_area) : ''}` : '', D.settings.min_order ? `Pedido mínimo ${brl(D.settings.min_order)}` : '', '💬 Pedido pelo WhatsApp'].filter(Boolean).map((x) => `<span>${x}</span>`).join('')}</div></header>
      ${D.store.demo ? '<div class="ct-wrap ct-demo">Este é um catálogo de demonstração com produtos fictícios.</div>' : ''}
      <div class="ct-bar"><div class="ct-wrap"><input type="search" id="cq" placeholder="Buscar produto…" value="${esc(q)}" aria-label="Buscar produto"><div class="ct-cats"><button data-c="" class="${cat ? '' : 'on'}">Todos</button>${cats.map((c) => `<button data-c="${esc(c)}" class="${cat === c ? 'on' : ''}">${esc(c)}</button>`).join('')}</div></div></div>
      <main class="ct-wrap">${list.length ? `<div class="ct-grid">${list.map(card).join('')}</div>` : '<div class="ct-empty">Nenhum produto encontrado.</div>'}</main>
      <footer class="ct-wrap ct-foot">Catálogo feito com <a href="/" target="_blank" rel="noopener">ARCA TROPICAL</a> · preços sujeitos a confirmação da loja</footer>
      ${count ? `<button class="ct-cartbar" id="cb"><span class="n">${count}</span><span>Ver pedido</span><b>${brl(sub)}</b></button>` : ''}`;
    bind();
  }
  function bind() {
    const cq = document.getElementById('cq');
    cq.oninput = () => { q = cq.value; const pos = cq.selectionStart; render(); const el = document.getElementById('cq'); el.focus(); el.setSelectionRange(pos, pos); };
    root.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => { cat = b.dataset.c; render(); }; });
    root.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { const p = byId(b.dataset.p); cart[p.id] = Math.round(((cart[p.id] || 0) + step(p)) * 1000) / 1000; save(); render(); }; });
    root.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { const p = byId(b.dataset.m); cart[p.id] = Math.round(((cart[p.id] || 0) - step(p)) * 1000) / 1000; if (cart[p.id] <= 0) delete cart[p.id]; save(); render(); }; });
    const cb = document.getElementById('cb'); if (cb) cb.onclick = openCart;
  }
  function sheet(html) {
    const bg = document.createElement('div'); bg.className = 'ct-sh-bg';
    bg.innerHTML = `<div class="ct-sh" role="dialog">${html}</div>`;
    document.body.appendChild(bg); document.body.style.overflow = 'hidden';
    const close = () => { bg.remove(); document.body.style.overflow = ''; };
    bg.onclick = (e) => { if (e.target === bg || e.target.closest('[data-x]')) close(); };
    return { el: bg, close };
  }
  function openCart() {
    const ls = lines(); const sub = subtotal(); const s = D.settings;
    const prev = JSON.parse(localStorage.getItem('arca_cat_me') || '{}');
    const sh = sheet(`<div class="ct-sh-h"><h2>Seu pedido</h2><button data-x aria-label="Fechar">✕</button></div>
      <div class="ct-lines">${ls.map((l) => `<div><span>${qtyTxt(l.qty, l.p.unit)} × ${esc(l.p.name)}</span><b>${brl(unitP(l.p, l.qty) * l.qty)}</b></div>`).join('')}</div>
      <form id="cf" class="ct-form">
        <label>Seu nome<input name="name" required maxlength="80" value="${esc(prev.name || '')}" autocomplete="name"></label>
        <label>WhatsApp com DDD<input name="phone" required inputmode="tel" maxlength="20" value="${esc(prev.phone || '')}" placeholder="(11) 99999-0000" autocomplete="tel"></label>
        <div class="ct-seg">${s.pickup ? '<label><input type="radio" name="delivery" value="retirada" checked> 🏪 Retirar na loja</label>' : ''}${s.delivery ? `<label><input type="radio" name="delivery" value="entrega" ${s.pickup ? '' : 'checked'}> 🛵 Entrega${s.zones && s.zones.length ? '' : s.delivery_fee ? ' (' + brl(s.delivery_fee) + ')' : ''}</label>` : ''}</div>
        ${s.zones && s.zones.length ? `<label class="ct-zone" hidden>Bairro<select name="zone"><option value="">Escolha o bairro</option>${s.zones.map((z) => `<option value="${esc(z.name)}" ${prev.zone === z.name ? 'selected' : ''}>${esc(z.name)} · ${z.fee ? brl(z.fee) : 'grátis'}</option>`).join('')}</select></label>` : ''}
        <label class="ct-addr" hidden>Endereço de entrega<input name="address" maxlength="300" value="${esc(prev.address || '')}" autocomplete="street-address"></label>
        <label>Como vai pagar<select name="payment">${s.payments.map((p) => `<option value="${p}">${PAY[p]}</option>`).join('')}</select></label>
        <label>Observações (opcional)<textarea name="notes" rows="2" maxlength="500"></textarea></label>
        <input name="website" class="ct-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
        <div class="ct-tot"><span>Total</span><b id="ctt">${brl(sub)}</b></div>
        ${s.min_order && sub < s.min_order ? `<p class="ct-err">Pedido mínimo de ${brl(s.min_order)}. Faltam ${brl(s.min_order - sub)}.</p>` : ''}
        <p class="ct-err" id="cerr" hidden></p>
        <button class="ct-send" ${s.min_order && sub < s.min_order ? 'disabled' : ''}>Enviar pedido pelo WhatsApp</button>
        <button type="button" class="ct-link" id="cclr">Esvaziar carrinho</button></form>`);
    const f = sh.el.querySelector('#cf');
    const zoneFee = () => { const z = (s.zones || []).find((x) => f.zone && x.name === f.zone.value); return s.zones && s.zones.length ? (z ? z.fee : 0) : s.delivery_fee; };
    const upd = () => { const ent = f.delivery && (f.querySelector('input[name=delivery]:checked') || {}).value === 'entrega'; sh.el.querySelector('.ct-addr').hidden = !ent; f.address.required = !!ent; const zl = sh.el.querySelector('.ct-zone'); if (zl) { zl.hidden = !ent; f.zone.required = !!ent; } sh.el.querySelector('#ctt').textContent = brl(sub + (ent ? zoneFee() : 0)); };
    f.querySelectorAll('input[name=delivery]').forEach((r) => { r.onchange = upd; }); if (f.zone) f.zone.onchange = upd; upd();
    sh.el.querySelector('#cclr').onclick = () => { cart = {}; save(); sh.close(); render(); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = sh.el.querySelector('#cerr'); err.hidden = true;
      const btn = f.querySelector('.ct-send'); btn.disabled = true; btn.textContent = 'Enviando…';
      const body = { name: f.name.value, phone: f.phone.value, delivery: (f.querySelector('input[name=delivery]:checked') || {}).value || 'retirada', address: f.address.value, zone: f.zone ? f.zone.value || null : null, payment: f.payment.value, notes: f.notes.value, website: f.website.value, items: lines().map((l) => ({ id: l.p.id, qty: l.qty })) };
      try {
        const r = await fetch(`/api/public/catalog/${encodeURIComponent(slug)}/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const d = await r.json();
        if (!r.ok) throw new Error((d.details && d.details[0] && d.details[0].message) || d.error || 'Não foi possível enviar');
        localStorage.setItem('arca_cat_me', JSON.stringify({ name: body.name, phone: body.phone, address: body.address, zone: body.zone }));
        cart = {}; save(); render();
        sh.el.querySelector('.ct-sh').innerHTML = `<div class="ct-ok"><div class="chk">✓</div><h2>Pedido ${esc(d.code)} registrado!</h2><p>Agora é só enviar a mensagem no WhatsApp para a loja confirmar o pedido e o pagamento.</p>
          <a class="ct-send" href="${esc(d.wa_url)}" target="_blank" rel="noopener">Abrir o WhatsApp e enviar</a><button class="ct-link" data-x>Voltar ao catálogo</button></div>`;
        window.open(d.wa_url, '_blank', 'noopener');
      } catch (e2) { err.textContent = e2.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Enviar pedido pelo WhatsApp'; }
    };
  }
  load().catch(() => { root.innerHTML = '<div class="ct-404"><h1>Não foi possível carregar</h1><p>Verifique a internet e tente de novo.</p></div>'; });
})();
