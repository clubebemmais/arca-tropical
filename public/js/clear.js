/* /limpar: remove a copia guardada do site neste aparelho (service worker e cache) e abre de novo. O login continua. */
(function () {
  var done = function () { location.replace('/?r=' + Date.now()); };
  var jobs = [];
  try { if (navigator.serviceWorker) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); })); } catch (e) { /* ok */ }
  try { if (window.caches) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); })); } catch (e) { /* ok */ }
  Promise.all(jobs).then(done, done);
  setTimeout(done, 4000);
})();
