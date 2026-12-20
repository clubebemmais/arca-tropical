// Service worker: app shell em cache para abrir sem internet (o PDV usa fila local de vendas).
// A API nunca e servida do cache.
const VERSION = 'arca-v25';
const SHELL = [
  '/', '/index.html', '/css/app.css', '/manifest.webmanifest', '/img/logo.svg', '/img/icon-192.png',
  '/vendor/chart.umd.min.js', '/vendor/qrcode.js',
  '/js/core.js', '/js/public.js', '/js/master.js', '/js/admin2.js', '/js/store.js', '/js/growth.js', '/js/reports.js', '/js/credit.js', '/js/products.js', '/js/products-edit.js', '/js/pages.js', '/js/hr.js', '/js/accounting.js', '/js/bills.js', '/js/nfe.js', '/js/community.js', '/js/alerts.js', '/js/admin3.js', '/js/store-pro.js', '/js/chat.js', '/js/pdv.js', '/js/reseller.js', '/js/reseller-pro.js', '/js/main.js', '/js/site.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/') || url.origin !== location.origin) return;
  // Rede primeiro (atualizacoes controladas), cache como reserva
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      if (res.ok) caches.open(VERSION).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('/index.html')))
  );
});
self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : { title: 'ARCA TROPICAL', body: '' };
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: '/img/icon-192.png' }));
});
