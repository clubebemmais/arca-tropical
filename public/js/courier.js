'use strict';
/* Tela do entregador (/entregador/:token): pedidos para entregar, mapa, "saiu para entrega" e "entregue". */
(function () {
  const el = document.getElementById('dl'); const token = el.dataset.token;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const PAY = { pix: 'Pix', cash: 'Dinheiro', debit: 'Cartão de débito', credit: 'Cartão de crédito' };
  const url = '/api/public/courier/' + encodeURIComponent(token);
  const call = async (path, body) => { const r = await fetch(url + (path || ''), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Não foi possível carregar'); return j; };
  const wa = (phone) => { let d = String(phone || '').replace(/\D/g, ''); if (d.length <= 11) d = '55' + d; return 'https://wa.me/' + d; };
  const card = (o) => {
    const st = o.delivery_status || 'waiting';
    const badge = st === 'out' ? '<span class="badge open">🛵 Em rota</span>' : st === 'delivered' ? '<span class="badge ok">✅ Entregue</span>' : '<span class="badge late">📦 Para sair</span>';
    return '<div style="border:1px solid #e3e9f1;border-radius:14px;padding:12px;margin:10px 0' + (st === 'delivered' ? ';opacity:.6' : '') + '">' +
      '<div style="display:flex;justify-content:space-between;align-items:center"><b>Pedido ' + esc(o.code) + '</b>' + badge + '</div>' +
      '<p style="margin:6px 0"><b>' + esc(o.customer_name) + '</b><br>' + esc(o.address || '') + (o.zone ? ' · ' + esc(o.zone) : '') + '</p>' +
      '<p class="muted" style="margin:4px 0;font-size:13px">' + (o.items || []).map((i) => esc(i.qty + '× ' + i.name)).join(', ') + '</p>' +
      '<p style="margin:4px 0">Cobrar: <b>' + brl(o.total) + '</b>' + (o.payment ? ' · ' + esc(PAY[o.payment] || o.payment) : '') + '</p>' + (o.notes ? '<p class="muted" style="font-size:13px">Obs.: ' + esc(o.notes) + '</p>' : '') +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">' +
      '<a class="btn" style="background:#eef2f6;color:#142033" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(o.address || '') + '">🗺️ Mapa</a>' +
      '<a class="btn" style="background:#25d366" target="_blank" rel="noopener" href="' + wa(o.customer_phone) + '">💬 Cliente</a></div>' +
      (st === 'waiting' ? '<button data-o="' + o.id + '" data-s="out">🛵 Saí para entregar</button>' : st === 'out' ? '<button data-o="' + o.id + '" data-s="delivered">✅ Entreguei</button>' : '') + '</div>';
  };
  const load = () => call().then((d) => {
    const open = d.orders.filter((o) => o.delivery_status !== 'delivered');
    el.innerHTML = '<h1 style="margin-bottom:0">' + esc(d.store) + '</h1><p class="muted" style="margin-top:2px">Entregas de ' + esc(d.name) + ' · ' + open.length + ' pendente(s)</p>' +
      (d.orders.length ? d.orders.map(card).join('') : '<div class="big">😴</div><p class="muted" style="text-align:center">Nenhuma entrega agora. A tela atualiza sozinha.</p>') +
      '<button id="rf" style="background:#eef2f6;color:#142033">↻ Atualizar</button>';
    document.getElementById('rf').onclick = load;
    el.querySelectorAll('[data-o]').forEach((b) => b.onclick = async () => {
      b.disabled = true; b.textContent = 'Salvando…';
      try { await call('/orders/' + b.dataset.o, { status: b.dataset.s }); load(); } catch (e) { b.disabled = false; alertBox(e.message); }
    });
  }).catch((e) => { el.innerHTML = '<h1>Entregas</h1><p class="muted">' + esc(e.message) + '</p>'; });
  const alertBox = (m) => el.insertAdjacentHTML('afterbegin', '<p class="err">' + esc(m) + '</p>');
  load();
  setInterval(() => { if (!document.hidden) load(); }, 30000);
})();
