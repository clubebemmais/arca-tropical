'use strict';
(function () {
  const el = document.getElementById('pay'); const token = el.dataset.token;
  const brl = (v) => 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dmy = (s) => s.split('-').reverse().join('/');
  let timer = 0;
  const call = async (m) => { const r = await fetch('/api/public/charge/' + encodeURIComponent(token) + (m === 'POST' ? '/pix' : ''), { method: m }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Não foi possível carregar'); return j; };
  const draw = (c, err) => {
    const today = new Date().toISOString().slice(0, 10);
    const st = c.status === 'paid' ? '<span class="badge ok">✓ Pago. Obrigado!</span>' : c.status === 'cancelled' ? '<span class="badge open">Cobrança cancelada</span>' : c.due_on < today ? '<span class="badge late">Vencida em ' + dmy(c.due_on) + '</span>' : '<span class="badge open">Vence em ' + dmy(c.due_on) + '</span>';
    let pix = '';
    if (c.status === 'open') {
      if (c.qr_code) pix = (c.qr_base64 ? '<img class="qr" alt="QR Code Pix" src="data:image/png;base64,' + esc(c.qr_base64) + '">' : '') + '<p class="muted">Pix copia e cola:</p><textarea readonly id="cc">' + esc(c.qr_code) + '</textarea><button id="copy">Copiar código Pix</button><p class="muted">Depois de pagar, esta página confirma sozinha.</p>';
      else if (c.pix_auto) pix = '<button id="gen">Pagar com Pix</button>';
      else pix = '<p class="muted">Para pagar, fale com a loja.</p>';
      if (c.store_whatsapp) pix += '<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/55' + esc(c.store_whatsapp.replace(/^55/, '')) + '">Falar com a loja no WhatsApp</a>';
    }
    el.innerHTML = '<h1>' + esc(c.store) + '</h1><p class="muted">Olá, ' + esc(c.customer) + ' · ' + esc(c.description) + ' (' + esc(c.reference.split('-').reverse().join('/')) + ')</p><div class="amt">' + brl(c.amount) + '</div>' + st + (err ? '<p class="badge late">' + esc(err) + '</p>' : '') + pix;
    const g = document.getElementById('gen'); if (g) g.onclick = async () => { g.disabled = true; g.textContent = 'Gerando Pix…'; try { draw(await call('POST')); } catch (e) { draw(c, e.message); } };
    const cp = document.getElementById('copy'); if (cp) cp.onclick = async () => { const t = document.getElementById('cc'); try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); } cp.textContent = 'Copiado ✓'; };
    clearTimeout(timer); if (c.status === 'open' && c.qr_code) timer = setTimeout(() => load(), 8000);
  };
  const load = async () => { try { draw(await call('GET')); } catch (e) { el.innerHTML = '<h1>Cobrança</h1><p class="muted">' + esc(e.message) + '</p>'; } };
  load();
})();
