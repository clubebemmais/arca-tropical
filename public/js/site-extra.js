/* Site: chat de vendas ao vivo (visitante <-> equipe ARCA) e agenda de demonstracoes. Sem dependencias. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const call = async (method, path, body) => {
    const r = await fetch('/api/public' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Não foi possível enviar'); e.code = j.details && j.details.code; throw e; }
    return j;
  };
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } } };

  // ---------------- CHAT ----------------
  const isPublicView = () => {
    if (document.body.classList.contains('site')) return true;
    const h = location.hash || '#/';
    return /^#\/?(\?.*)?$/.test(h) || /^#\/(cadastro|contato|privacidade|planos)(\?|$)/.test(h);
  };
  let cfg = null, box = null, token = store.get('arca_chat'), lastId = 0, timer = 0, open = false;
  const ui = () => {
    if (box) return box;
    box = document.createElement('div'); box.className = 'sc-wrap';
    box.innerHTML = `<button class="sc-btn" type="button" aria-label="Fale com a equipe">💬<span class="sc-dot" hidden></span></button>
      <div class="sc-panel" hidden><header><div><b>Fale com a equipe ARCA</b><small class="sc-st"></small></div><button type="button" class="sc-x" aria-label="Fechar">✕</button></header><div class="sc-body"></div><div class="sc-foot"></div></div>`;
    document.body.appendChild(box);
    box.querySelector('.sc-btn').onclick = () => toggle(!open);
    box.querySelector('.sc-x').onclick = () => toggle(false);
    return box;
  };
  const toggle = (v) => { open = v; ui().querySelector('.sc-panel').hidden = !v; box.querySelector('.sc-dot').hidden = true; if (v) render(); };
  const startForm = () => {
    const b = box.querySelector('.sc-body'), f = box.querySelector('.sc-foot');
    b.innerHTML = `<div class="sc-msg adm">${esc(cfg.online ? cfg.greeting || 'Olá! Como podemos ajudar?' : cfg.offline_text || 'Deixe sua mensagem que respondemos em breve.')}</div>`;
    f.innerHTML = `<form class="sc-start"><input name="name" placeholder="Seu nome" required maxlength="80"><input name="contact" placeholder="WhatsApp com DDD ou e-mail" required maxlength="120"><textarea name="message" rows="2" placeholder="Sua dúvida" required maxlength="2000"></textarea><input name="website" class="sc-hp" tabindex="-1" autocomplete="off"><button>Enviar</button><small>Ao enviar, você autoriza o contato. <a href="/#/privacidade" target="_blank">Privacidade</a></small></form>`;
    f.querySelector('form').onsubmit = async (e) => {
      e.preventDefault(); const t = e.target; t.querySelector('button').disabled = true;
      try { const r = await call('POST', '/chat/start', { name: t.name.value, contact: t.contact.value, message: t.message.value, page: location.pathname + location.hash, website: t.website.value }); token = r.token; store.set('arca_chat', token); render(); }
      catch (err) { alert(err.message); t.querySelector('button').disabled = false; }
    };
  };
  const chatForm = () => {
    const f = box.querySelector('.sc-foot');
    if (f.querySelector('.sc-send')) return;
    f.innerHTML = '<form class="sc-send"><input name="body" placeholder="Escreva…" maxlength="2000" autocomplete="off"><button>➤</button></form>';
    f.querySelector('form').onsubmit = async (e) => {
      e.preventDefault(); const v = e.target.body.value.trim(); if (!v) return;
      e.target.body.value = '';
      try { await call('POST', `/chat/${token}/messages`, { body: v }); poll(); } catch (err) { alert(err.message); }
    };
  };
  const add = (m) => {
    const b = box.querySelector('.sc-body');
    const d = document.createElement('div'); d.className = 'sc-msg ' + (m.from_admin ? 'adm' : 'me');
    d.innerHTML = `${m.from_admin && m.agent ? `<small>${esc(m.agent)}</small>` : ''}${esc(m.body).replace(/\n/g, '<br>')}`;
    b.appendChild(d); b.scrollTop = b.scrollHeight;
  };
  const poll = async () => {
    clearTimeout(timer);
    if (!token) return;
    try {
      const r = await call('GET', `/chat/${token}?after=${lastId}`);
      for (const m of r.messages) { add(m); lastId = m.id; if (m.from_admin && !open) box.querySelector('.sc-dot').hidden = false; }
    } catch (e) { if (/não encontrada/.test(e.message)) { token = null; store.set('arca_chat', ''); render(); return; } }
    timer = setTimeout(poll, open ? 4000 : 15000);
  };
  const render = () => {
    ui();
    box.querySelector('.sc-st').textContent = cfg.online ? '🟢 Online agora' : 'Respondemos assim que possível';
    if (!token) return startForm();
    if (!lastId) box.querySelector('.sc-body').innerHTML = '';
    chatForm(); poll();
  };
  const showChat = async () => {
    if (!isPublicView()) { if (box) box.hidden = true; return; }
    if (!cfg) { try { cfg = await call('GET', '/chat/config'); } catch { return; } }
    if (!cfg.enabled) return;
    ui().hidden = false;
    if (token && !lastId) poll();
  };
  window.addEventListener('hashchange', showChat);
  setTimeout(showChat, 1500);

  // ---------------- AGENDAR DEMONSTRACAO ----------------
  const el = document.getElementById('demo-book');
  if (el) {
    let chosen = null;
    const dayLabel = (d) => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
    const step1 = async () => {
      const d = await call('GET', '/demo-slots');
      if (!d.enabled || !d.days.length) { el.innerHTML = '<p>Não há horários livres nos próximos dias. <a href="/#/contato">Fale com a gente</a> que encontramos um horário.</p>'; return; }
      el.innerHTML = `<h3>1. Escolha o dia</h3><div class="dm-days">${d.days.map((x) => `<button type="button" data-d="${x.date}">${esc(dayLabel(x.date))}<small>${x.count} horário(s)</small></button>`).join('')}</div><div id="dm-slots"></div><div id="dm-form"></div>`;
      el.querySelectorAll('[data-d]').forEach((b) => b.onclick = async () => {
        el.querySelectorAll('[data-d]').forEach((x) => x.classList.toggle('on', x === b));
        const s = await call('GET', '/demo-slots?date=' + b.dataset.d);
        el.querySelector('#dm-form').innerHTML = '';
        el.querySelector('#dm-slots').innerHTML = `<h3>2. Escolha o horário <small class="muted">(horário de Brasília)</small></h3><div class="dm-times">${s.slots.map((x) => `<button type="button" data-t="${x.starts_at}">${x.label}</button>`).join('') || '<p class="muted">Sem horários livres neste dia.</p>'}</div>`;
        el.querySelectorAll('[data-t]').forEach((t) => t.onclick = () => { chosen = { at: t.dataset.t, label: `${dayLabel(b.dataset.d)} às ${t.textContent}` }; el.querySelectorAll('[data-t]').forEach((x) => x.classList.toggle('on', x === t)); form(); });
      });
    };
    const form = () => {
      el.querySelector('#dm-form').innerHTML = `<h3>3. Seus dados</h3><form class="site-form dm-f"><input name="name" placeholder="Seu nome" required maxlength="120"><input name="phone" placeholder="WhatsApp com DDD" required maxlength="40" inputmode="tel"><input name="email" type="email" placeholder="E-mail (para receber a confirmação)" maxlength="160">
        <input name="company" placeholder="Nome da loja" maxlength="120"><input name="segment" placeholder="Ramo (mercadinho, roupas, oficina…)" maxlength="80"><textarea name="notes" rows="2" placeholder="O que você quer ver na demonstração?" maxlength="1000"></textarea><input name="website" class="sc-hp" tabindex="-1" autocomplete="off">
        <label class="small"><input type="checkbox" name="accept" required> Autorizo o contato e li a <a href="/#/privacidade">política de privacidade</a>.</label><button class="btn green">Confirmar para ${esc(chosen.label)}</button></form>`;
      el.querySelector('.dm-f').onsubmit = async (e) => {
        e.preventDefault(); const f = e.target; f.querySelector('button').disabled = true;
        try {
          const r = await call('POST', '/demo-bookings', { starts_at: chosen.at, name: f.name.value, phone: f.phone.value, email: f.email.value, company: f.company.value, segment: f.segment.value, notes: f.notes.value, website: f.website.value });
          el.innerHTML = `<div class="dm-ok"><div>✅</div><h2>Demonstração marcada!</h2><p><b>${esc(r.label)}</b> (horário de Brasília).</p><p class="muted">${r.meeting_link ? `Link da chamada: <a href="${esc(r.meeting_link)}" target="_blank" rel="noopener">${esc(r.meeting_link)}</a>` : 'Vamos chamar você no WhatsApp com o link da chamada.'}${f.email.value ? ' Enviamos a confirmação para o seu e-mail.' : ''}</p></div>`;
        } catch (err) { alert(err.message); if (err.code === 'SLOT_TAKEN') step1(); else f.querySelector('button').disabled = false; }
      };
    };
    step1().catch((e) => { el.innerHTML = `<p>${esc(e.message)}</p>`; });
  }
})();
