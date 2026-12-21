'use strict';
/* Pagina publica de agendamento online da loja (/agendar/:slug). */
(function () {
  const el = document.getElementById('bk'); const slug = el.dataset.slug;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (v) => 'R$ ' + Number(v).toFixed(2).replace('.', ',');
  const dmy = (s) => s.split('-').reverse().join('/');
  const WD = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const api = async (path, opts) => { const r = await fetch('/api/public/booking/' + encodeURIComponent(slug) + path, opts); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || (j.details || []).map((x) => x.message).join('; ') || 'Não foi possível carregar'); return j; };
  const st = { service: null, date: null, time: null, staff: null, slots: null, info: null, err: '' };
  const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const draw = () => {
    const i = st.info;
    const days = []; for (let k = 0; k <= Math.min(i.advance_days, 30); k++) { const d = addDays(i.today, k); if (i.days.includes(new Date(d + 'T12:00:00Z').getUTCDay())) days.push(d); }
    const slot = st.slots && st.slots.find((x) => x.time === st.time);
    el.innerHTML = '<h1>' + esc(i.store) + '</h1><p class="muted">Agende seu horário' + (i.city ? ' · ' + esc(i.city) : '') + '</p>' + (i.message ? '<p class="muted">' + esc(i.message) + '</p>' : '') +
      '<div class="step">1. Serviço</div><div class="svc">' + i.services.map((s, k) => '<button data-s="' + k + '" class="' + (st.service === k ? 'on' : '') + '">' + esc(s.name) + '<small>' + s.minutes + ' min' + (Number(s.price) > 0 ? ' · ' + brl(s.price) : '') + '</small></button>').join('') + '</div>' +
      (st.service != null ? '<div class="step">2. Dia</div><div class="who">' + days.map((d) => '<button data-d="' + d + '" class="' + (st.date === d ? 'on' : '') + '">' + (d === i.today ? 'Hoje' : WD[new Date(d + 'T12:00:00Z').getUTCDay()]) + ' ' + dmy(d).slice(0, 5) + '</button>').join('') + '</div>' : '') +
      (st.date ? '<div class="step">3. Horário</div>' + (st.slots == null ? '<p class="muted">Carregando horários…</p>' : st.slots.length ? '<div class="slots">' + st.slots.map((x) => '<button data-t="' + x.time + '" class="' + (st.time === x.time ? 'on' : '') + '">' + x.time + '</button>').join('') + '</div>' : '<p class="muted">Nenhum horário livre neste dia. Escolha outro.</p>') : '') +
      (slot && i.staff.length > 1 ? '<div class="step">Com quem? (opcional)</div><div class="who"><button data-w="" class="' + (!st.staff ? 'on' : '') + '">Tanto faz</button>' + i.staff.filter((p) => slot.staff.includes(p.id)).map((p) => '<button data-w="' + p.id + '" class="' + (Number(st.staff) === p.id ? 'on' : '') + '">' + esc(p.name) + '</button>').join('') + '</div>' : '') +
      (slot ? '<div class="step">4. Seus dados</div><form id="f"><label>Nome<input name="name" required autocomplete="name"></label><label>WhatsApp com DDD<input name="phone" required inputmode="tel" autocomplete="tel"></label><label>Observação (opcional)<input name="notes" maxlength="300"></label><input class="hp" name="website" tabindex="-1" autocomplete="off"><button>Confirmar agendamento</button></form>' : '') +
      (st.err ? '<p class="err">' + esc(st.err) + '</p>' : '');
    el.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => { st.service = Number(b.dataset.s); st.time = null; if (st.date) loadSlots(); else draw(); });
    el.querySelectorAll('[data-d]').forEach((b) => b.onclick = () => { st.date = b.dataset.d; st.time = null; loadSlots(); });
    el.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { st.time = b.dataset.t; st.staff = null; draw(); document.getElementById('f')?.scrollIntoView({ behavior: 'smooth' }); });
    el.querySelectorAll('[data-w]').forEach((b) => b.onclick = () => { st.staff = b.dataset.w || null; draw(); });
    const f = document.getElementById('f');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault(); const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Agendando…';
      try {
        const r = await api('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service: st.service, date: st.date, time: st.time, staff_id: st.staff ? Number(st.staff) : null, name: f.name.value, phone: f.phone.value, notes: f.notes.value, website: f.website.value }) });
        el.innerHTML = '<div class="big">✅</div><h1 style="text-align:center">Horário agendado!</h1><p class="muted" style="text-align:center">' + esc(r.service) + ' · ' + WD[new Date(st.date + 'T12:00:00Z').getUTCDay()] + ', ' + dmy(st.date) + ' às ' + esc(st.time) + (r.staff ? ' com ' + esc(r.staff) : '') + '</p><p class="muted" style="text-align:center">' + esc(i.store) + ' vai confirmar com você pelo WhatsApp.</p>' +
          (i.whatsapp ? '<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/55' + esc(String(i.whatsapp).replace(/\D/g, '').replace(/^55/, '')) + '">Falar com a loja</a>' : '');
      } catch (err) { st.err = err.message; if (/ocupado/.test(err.message)) { st.time = null; await loadSlots(); } else draw(); }
    };
  };
  const loadSlots = async () => { st.slots = null; st.err = ''; draw(); try { st.slots = (await api('?date=' + st.date + '&service=' + st.service)).slots || []; } catch (e) { st.slots = []; st.err = e.message; } draw(); };
  api('').then((i) => { st.info = i; draw(); }).catch((e) => { el.innerHTML = '<h1>Agendamento</h1><p class="muted">' + esc(e.message) + '</p>'; });
})();
