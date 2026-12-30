'use strict';
/* Pagina do cliente (/atendimento/:slug): conversa com o robo da loja e, se precisar, com um atendente. */
(function () {
  const el = document.getElementById('hc'); const slug = el.dataset.slug;
  const KEY = 'arca_help_' + slug;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const linkify = (s) => esc(s).replace(/(https?:\/\/[^\s<]+)/g, (u) => '<a href="' + u + '" target="_blank" rel="noopener">' + (u.includes('google.com/maps') ? '🗺️ Abrir no mapa' : u.includes('/os/') ? '📷 Ver fotos do conserto' : u) + '</a>').replace(/\n/g, '<br>');
  const time = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const css = 'main.hc{max-width:560px;padding:0;overflow:hidden;display:flex;flex-direction:column;height:calc(100vh - 70px);margin:12px auto}'
    + '.hc-top{background:linear-gradient(135deg,#17b67b,#0b2545);color:#fff;padding:16px 18px;display:flex;gap:12px;align-items:center}.hc-top b{font-size:17px;display:block}.hc-top small{opacity:.85}'
    + '.hc-av{width:42px;height:42px;border-radius:14px;background:rgba(255,255,255,.2);display:grid;place-items:center;font-size:22px;flex:none}'
    + '.hc-list{flex:1;overflow-y:auto;padding:14px;background:#f4f7fb;display:flex;flex-direction:column;gap:8px}'
    + '.hc-m{max-width:82%;padding:9px 12px;border-radius:16px;font-size:15px;line-height:1.45;animation:hcIn .25s ease-out both;word-wrap:break-word}'
    + '.hc-m.customer{align-self:flex-end;background:#13a36e;color:#fff;border-bottom-right-radius:4px}.hc-m.customer a{color:#fff}'
    + '.hc-m.bot,.hc-m.staff{align-self:flex-start;background:#fff;border:1px solid #e3e9f1;border-bottom-left-radius:4px}'
    + '.hc-m small{display:block;font-size:11px;opacity:.65;margin-top:3px}.hc-m .who{font-size:12px;font-weight:700;color:#0e8a5c;display:block;margin-bottom:2px}'
    + '.hc-opts{display:flex;flex-wrap:wrap;gap:6px;align-self:flex-start;max-width:92%}.hc-opts button{width:auto;margin:0;padding:8px 12px;font-size:14px;background:#fff;color:#0e8a5c;border:1.5px solid #13a36e;box-shadow:none;border-radius:999px;font-weight:600}'
    + '.hc-opts button:hover{background:#e3f6ee;transform:none;box-shadow:none}'
    + '.hc-in{display:flex;gap:8px;padding:10px;border-top:1px solid #e3e9f1;background:#fff}.hc-in input{margin:0;flex:1}.hc-in button{width:auto;margin:0;padding:0 18px}'
    + '.hc-st{font-size:12.5px;text-align:center;color:#66758a;padding:6px;background:#fff4dc}.hc-st.on{background:#e3f6ee;color:#0b7a50}'
    + '.hc-typing{align-self:flex-start;background:#fff;border:1px solid #e3e9f1;border-radius:16px;padding:10px 14px}.hc-typing i{display:inline-block;width:7px;height:7px;margin:0 2px;border-radius:50%;background:#9fb0c6;animation:hcDot 1s infinite}.hc-typing i:nth-child(2){animation-delay:.15s}.hc-typing i:nth-child(3){animation-delay:.3s}'
    + '@keyframes hcIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}@keyframes hcDot{50%{transform:translateY(-4px);opacity:.5}}'
    + '.hc-start{padding:20px}.hc-start h1{margin-top:0}';
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const api = async (path, body) => {
    const r = await fetch('/api/public/help' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Não foi possível carregar'); e.status = r.status; throw e; }
    return j;
  };
  let token = localStorage.getItem(KEY); let last = 0; let timer = null; let busy = false; let store = '';

  function startForm(info) {
    el.innerHTML = '<div class="hc-top"><div class="hc-av">💬</div><div><b>' + esc(info.store) + '</b><small>Atendimento online</small></div></div>'
      + '<div class="hc-start"><h1>Olá! 👋</h1><p class="muted">' + esc(info.greeting) + '</p>' + (info.hours ? '<p class="muted">🕒 ' + esc(info.hours) + '</p>' : '')
      + '<form id="hcf"><label>Seu nome<input name="name" required maxlength="80" autocomplete="name"></label><label>Seu WhatsApp com DDD<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="(11) 98888-7777"></label>'
      + '<input name="website" class="hp" tabindex="-1" autocomplete="off"><p class="err" id="hce"></p><button>Começar atendimento</button></form>'
      + '<p class="muted" style="font-size:12px">Usamos o seu WhatsApp para encontrar os seus consertos e responder você.</p></div>';
    document.getElementById('hcf').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const b = f.querySelector('button'); b.disabled = true;
      try { const r = await api('/' + slug + '/start', { name: f.name.value, phone: f.phone.value, website: f.website.value }); token = r.token; localStorage.setItem(KEY, token); chat(); }
      catch (err) { document.getElementById('hce').textContent = err.message; b.disabled = false; }
    };
  }
  function chat() {
    el.innerHTML = '<div class="hc-top"><div class="hc-av">💬</div><div><b id="hcs">' + esc(store) + '</b><small id="hcw">Atendimento online</small></div></div>'
      + '<div class="hc-st" id="hcst" hidden></div><div class="hc-list" id="hcl"></div>'
      + '<form class="hc-in" id="hci"><input id="hct" placeholder="Escreva sua mensagem" autocomplete="off" maxlength="1000"><button aria-label="Enviar">➤</button></form>';
    last = 0;
    document.getElementById('hci').onsubmit = (e) => { e.preventDefault(); const i = document.getElementById('hct'); const v = i.value.trim(); if (!v) return; i.value = ''; send({ body: v }, v); };
    poll();
  }
  const list = () => document.getElementById('hcl');
  function addBubble(m) {
    const l = list(); if (!l) return;
    l.querySelectorAll('.hc-opts').forEach((o) => o.remove());
    const d = document.createElement('div'); d.className = 'hc-m ' + m.sender;
    d.innerHTML = (m.sender === 'staff' && m.agent ? '<span class="who">' + esc(m.agent) + ' · atendente</span>' : '') + linkify(m.body) + '<small>' + time(m.created_at) + '</small>';
    l.appendChild(d);
    if (m.options && m.options.length) {
      const o = document.createElement('div'); o.className = 'hc-opts';
      o.innerHTML = m.options.map(([k, lbl]) => '<button type="button" data-a="' + esc(k) + '">' + esc(lbl) + '</button>').join('');
      o.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => send({ action: b.dataset.a }, b.textContent));
      l.appendChild(o);
    }
    l.scrollTop = l.scrollHeight;
  }
  function status(s) {
    const b = document.getElementById('hcst'); const w = document.getElementById('hcw'); if (!b) return;
    if (s === 'waiting') { b.hidden = false; b.className = 'hc-st'; b.textContent = '⏳ Aguardando um atendente da loja. Você pode continuar escrevendo.'; }
    else if (s === 'open') { b.hidden = false; b.className = 'hc-st on'; b.textContent = '🟢 Você está falando com um atendente.'; }
    else b.hidden = true;
    if (w) w.textContent = s === 'open' ? 'Atendente online' : 'Atendimento online';
  }
  async function poll() {
    clearTimeout(timer);
    try {
      const d = await api('/chat/' + encodeURIComponent(token) + '?after=' + last);
      store = d.store; const s = document.getElementById('hcs'); if (s) s.textContent = d.store;
      d.messages.forEach((m) => { if (m.id > last) { addBubble(m); last = m.id; } });
      status(d.status);
    } catch (e) {
      if (e.status === 404) { localStorage.removeItem(KEY); token = null; return boot(); }
    }
    timer = setTimeout(poll, document.hidden ? 15000 : 4000);
  }
  async function send(body, shown) {
    if (busy) return; busy = true;
    const l = list(); l.querySelectorAll('.hc-opts').forEach((o) => o.remove());
    const mine = document.createElement('div'); mine.className = 'hc-m customer'; mine.innerHTML = linkify(shown) + '<small>agora</small>'; l.appendChild(mine);
    const ty = document.createElement('div'); ty.className = 'hc-typing'; ty.innerHTML = '<i></i><i></i><i></i>'; l.appendChild(ty); l.scrollTop = l.scrollHeight;
    try { await api('/chat/' + encodeURIComponent(token) + '/messages', body); }
    catch (e) { ty.remove(); mine.remove(); alert(e.message); busy = false; return; }
    setTimeout(async () => { mine.remove(); ty.remove(); busy = false; await poll(); }, 500);
  }
  async function boot() {
    try {
      const info = await api('/' + slug); store = info.store;
      if (token) chat(); else startForm(info);
    } catch (e) { el.innerHTML = '<div class="big">💬</div><p style="text-align:center">' + esc(e.message) + '</p>'; }
  }
  boot();
})();
