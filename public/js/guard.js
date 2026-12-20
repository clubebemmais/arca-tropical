/* Protecao da abertura: registra erros do aparelho para a equipe e, se a tela nao abrir, oferece recarregar do zero. */
(function () {
  'use strict';
  var sent = 0;
  function report(kind, msg, src, line) {
    if (sent >= 8) return; sent++;
    try {
      var body = JSON.stringify({ kind: kind, message: String(msg || '').slice(0, 500), source: String(src || '').slice(0, 300), line: line || 0, page: location.pathname + location.hash, ua: navigator.userAgent.slice(0, 300) });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/public/client-error', new Blob([body], { type: 'application/json' }));
      else { var x = new XMLHttpRequest(); x.open('POST', '/api/public/client-error'); x.setRequestHeader('Content-Type', 'application/json'); x.send(body); }
    } catch (e) { /* sem rede */ }
  }
  // Diagnostico de abertura em celulares: marca o inicio, o fim e o que demorou
  var t0 = Date.now(), mobile = /Android|iPhone|iPad/.test(navigator.userAgent), ready = false;
  window.arcaDiag = function (kind, info) {
    if (kind === 'ready') ready = true;
    if (!mobile && kind !== 'timeout') return;
    report(kind, (info || '') + ' em ' + (Date.now() - t0) + ' ms' + (navigator.serviceWorker && navigator.serviceWorker.controller ? ' (com service worker)' : ''), '', 0);
  };
  if (mobile) setTimeout(function () { if (!ready) window.arcaDiag('lento', 'ainda abrindo ' + (location.hash || '/')); }, 15000);
  window.addEventListener('error', function (e) { report('error', e.message || (e.target && e.target.src ? 'falha ao carregar ' + e.target.src : 'erro'), e.filename || (e.target && e.target.src), e.lineno); }, true);
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; if (r && r.status) return; report('promise', r && (r.stack || r.message) || r, '', 0); });
  // Se em 12 segundos nada apareceu, mostra um botao para limpar a copia guardada e abrir de novo
  setTimeout(function () {
    var app = document.getElementById('app');
    if (!app || app.children.length) return;
    report('blank', 'tela em branco apos 12s', '', 0);
    app.innerHTML = '<div style="font-family:system-ui,sans-serif;max-width:420px;margin:60px auto;padding:24px;text-align:center"><h2 style="margin:0 0 10px">A página não abriu</h2><p style="color:#556">Pode ser uma cópia antiga guardada no aparelho ou a internet lenta.</p><a href="/limpar" style="display:inline-block;margin-top:12px;background:#13a36e;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:700">Limpar e abrir de novo</a></div>';
  }, 12000);
})();
