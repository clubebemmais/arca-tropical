/* Inicializacao */
'use strict';
(async () => {
  try {
    const ref = new URLSearchParams(location.hash.split('?')[1] || '').get('ref');
    App.state.brand = await GET('/public/brand' + qs({ host: location.hostname, ref }));
    if (App.state.brand?.primary_color && App.state.brand.primary_color !== '#0b2545') {
      document.documentElement.style.setProperty('--navy', App.state.brand.primary_color);
      document.documentElement.style.setProperty('--green', App.state.brand.accent_color);
    }
  } catch { /* offline: usa marca padrao */ }
  window.addEventListener('hashchange', renderRoute);
  await renderRoute();
  if (typeof arcaDiag === 'function') arcaDiag('ready', location.hash || '/');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
