// Service worker: app shell em cache para abrir sem internet (o PDV usa fila local de vendas).
// Da API, so algumas leituras ficam guardadas para consulta sem internet (veja API_OFFLINE).
const VERSION = 'arca-v38';
const SHELL = [
  '/', '/index.html', '/css/app.css', '/manifest.webmanifest', '/img/logo.svg', '/img/icon-192.png',
  '/vendor/chart.umd.min.js', '/vendor/qrcode.js', '/js/app.bundle.js', '/js/guard.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Consulta sem internet: algumas leituras da API ficam guardadas neste aparelho (rede primeiro).
// O cache e apagado ao sair da conta e ao entrar com outro usuario.
const API_CACHE = 'arca-api-v1';
const API_OFFLINE = [/^\/api\/auth\/me$/, /^\/api\/store\/products(\?|$)/, /^\/api\/store\/customers(\?|$)/, /^\/api\/store\/stock(\/|\?|$)/, /^\/api\/store\/categories(\?|$)/, /^\/api\/store\/settings$/, /^\/api\/store\/sales(\?|$)/];
// Rede com prazo: se a internet travar, usa a copia guardada em vez de ficar carregando para sempre
const timed = (req, ms) => Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('tempo esgotado')), ms))]);
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('.pdf')) return; // download grande: direto da rede, sem ocupar o cache do app
  if (url.pathname.startsWith('/api/')) {
    const key = url.pathname + url.search;
    if (!API_OFFLINE.some((r) => r.test(key))) return;
    e.respondWith(timed(e.request, 20000).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(API_CACHE).then((c) => c.put(e.request, new Response(copy.body, { status: 200, headers: { 'Content-Type': 'application/json', 'X-Arca-Cached-At': new Date().toISOString() } }))); }
      return res;
    }).catch(() => caches.open(API_CACHE).then((c) => c.match(e.request)).then((r) => {
      if (!r) return new Response(JSON.stringify({ error: 'Sem internet e sem cópia guardada neste aparelho' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      const h = new Headers(r.headers); h.set('X-Arca-Offline', r.headers.get('X-Arca-Cached-At') || '1');
      return r.blob().then((b) => new Response(b, { status: 200, headers: h }));
    })));
    return;
  }
  // Rede primeiro (atualizacoes controladas), cache como reserva
  e.respondWith(
    timed(e.request, e.request.mode === 'navigate' ? 10000 : 20000).then((res) => {
      // servidor reiniciando ou fora do ar (502/503/504): usa a copia guardada em vez de uma pagina de erro
      if (res.status >= 500) throw new Error('servidor indisponível');
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || (e.request.mode === 'navigate' ? caches.match('/') : undefined)).then((r) => r || caches.match('/index.html')).then((r) => r || Response.error()))
  );
});
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'clear-api') e.waitUntil(caches.delete(API_CACHE));
});
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'ARCA TROPICAL', { body: d.body || '', icon: '/img/icon-192.png', badge: '/img/icon-192.png', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || '/', location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(location.origin)) { c.navigate(target).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
