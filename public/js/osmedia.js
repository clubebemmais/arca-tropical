'use strict';
/* Pagina do cliente (/os/:token): fotos e videos de antes e depois do servico enviados pela loja. */
(function () {
  const el = document.getElementById('om'); const token = el.dataset.token;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ST = { open: 'Recebido', in_progress: 'Em andamento', waiting: 'Aguardando', done: 'Pronto para retirar', delivered: 'Entregue', cancelled: 'Cancelado', scheduled: 'Agendado' };
  const css = '.om-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;margin:8px 0 18px}'
    + '.om-g a{display:block;aspect-ratio:1;border-radius:12px;overflow:hidden;background:#e8eef6;position:relative}'
    + '.om-g img,.om-g video{width:100%;height:100%;object-fit:cover;display:block}'
    + '.om-g .pl{position:absolute;inset:0;display:grid;place-items:center;color:#fff;font-size:28px;text-shadow:0 2px 8px rgba(0,0,0,.6)}'
    + '.om-v{position:fixed;inset:0;background:rgba(5,12,24,.95);display:flex;align-items:center;justify-content:center;z-index:9;padding:12px}'
    + '.om-v img,.om-v video{max-width:100%;max-height:100%;border-radius:10px}.om-v b{position:absolute;top:10px;right:16px;color:#fff;font-size:28px;cursor:pointer}'
    + '.om-s{font-size:13px;color:#66758a;text-transform:uppercase;letter-spacing:.04em;margin:14px 0 0}';
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  fetch('/api/public/os-media/' + encodeURIComponent(token)).then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || 'Não foi possível carregar'); return j; })).then((d) => {
    const sec = (stage, title) => {
      const list = d.items.filter((m) => m.stage === stage);
      if (!list.length) return '';
      return '<p class="om-s">' + title + ' (' + list.length + ')</p><div class="om-g">' + list.map((m) => m.kind === 'video'
        ? '<a href="' + esc(m.url) + '" data-v="1"><video src="' + esc(m.url) + '#t=0.5" preload="metadata" muted playsinline></video><span class="pl">▶</span></a>'
        : '<a href="' + esc(m.url) + '"><img src="' + esc(m.url) + '" alt="" loading="lazy"></a>').join('') + '</div>';
    };
    el.innerHTML = '<h1>' + esc(d.store) + '</h1><p class="muted" style="margin-top:2px">Ordem de serviço nº ' + esc(d.number) + (d.item ? ' · ' + esc(d.item) : '') + '</p>'
      + '<p><span class="badge open">' + esc(ST[d.status] || d.status) + '</span> ' + esc(d.title || '') + '</p>'
      + (d.items.length ? sec('before', '📷 Antes do serviço') + sec('after', '✨ Depois do serviço') : '<div class="big">📷</div><p class="muted" style="text-align:center">A loja ainda não enviou fotos ou vídeos.</p>')
      + '<p class="muted" style="font-size:13px">Toque numa foto ou vídeo para ver em tela cheia.</p>';
    el.querySelectorAll('.om-g a').forEach((a) => a.onclick = (e) => {
      e.preventDefault();
      const v = document.createElement('div'); v.className = 'om-v';
      v.innerHTML = '<b>✕</b>' + (a.dataset.v ? '<video src="' + esc(a.getAttribute('href')) + '" controls autoplay playsinline></video>' : '<img src="' + esc(a.getAttribute('href')) + '" alt="">');
      v.onclick = (ev) => { if (ev.target === v || ev.target.tagName === 'B') v.remove(); };
      document.body.appendChild(v);
    });
  }).catch((e) => { el.innerHTML = '<div class="big">🔗</div><p style="text-align:center">' + esc(e.message) + '</p>'; });
})();
