'use strict';
/* Check-in do aluno pelo link pessoal (/checkin/:token). */
(function () {
  const el = document.getElementById('ck'); const token = el.dataset.token;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const url = '/api/public/checkin/' + encodeURIComponent(token);
  const call = async (m) => { const r = await fetch(url, { method: m }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Não foi possível carregar'); return j; };
  const hm = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const draw = (i, done) => {
    el.innerHTML = '<h1>' + esc(i.store) + '</h1><p class="muted">Olá, ' + esc(i.name) + '!</p>' +
      (done ? '<div class="big">✅</div><h1 style="text-align:center">' + (done.duplicate ? 'Você já fez check-in às ' + hm(done.at) : 'Check-in feito às ' + hm(done.at)) + '</h1><p class="muted" style="text-align:center">Bom treino! 💪</p>'
        : '<div class="big">🏋️</div><button id="go">Fazer check-in</button>') +
      '<p class="muted" style="text-align:center">Treinos neste mês: <b>' + (i.month_n + (done && !done.duplicate ? 1 : 0)) + '</b></p>' +
      (i.late ? '<p class="badge late" style="display:block;text-align:center">Sua mensalidade está em aberto. Fale com a recepção.</p>' : '');
    const g = document.getElementById('go'); if (g) g.onclick = async () => { g.disabled = true; g.textContent = 'Registrando…'; try { draw(i, await call('POST')); } catch (e) { g.disabled = false; g.textContent = 'Fazer check-in'; el.insertAdjacentHTML('beforeend', '<p class="err">' + esc(e.message) + '</p>'); } };
  };
  call('GET').then((i) => draw(i)).catch((e) => { el.innerHTML = '<h1>Check-in</h1><p class="muted">' + esc(e.message) + '</p>'; });
})();
