'use strict';
// Interacoes do visual moderno: entrada suave das telas, numeros que sobem, efeito ao tocar nos botoes,
// brilho que segue o mouse nos cartoes coloridos e barra de atalhos no celular.
(function () {
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let enterUntil = Date.now() + 4000;
  let pageObs = null; let lastPage = null;

  window.addEventListener('hashchange', () => { enterUntil = Date.now() + 2500; });

  // ---------- Entrada suave e numeros animados ----------
  function animatePage(page) {
    if (reduce || !page) return;
    page.classList.remove('fx-enter'); void page.offsetWidth; page.classList.add('fx-enter');
    clearTimeout(page._fxT); page._fxT = setTimeout(() => page.classList.remove('fx-enter'), 900);
    countUp(page);
  }
  const NUM_SEL = '.pd-hero-s b, .kpi .v, .dash-kpi .v, .rp-kpis b, .ac-kpis b, .cr-kpi b, .fx-count';
  const NUM_RE = /^(R\$\s?|-\s?R\$\s?)?(-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|-?\d+(?:,\d+)?)(\s?%|\s?UN)?$/;
  function countUp(root) {
    root.querySelectorAll(NUM_SEL).forEach((el) => {
      if (el.dataset.fxDone || el.children.length) return;
      const txt = el.textContent.trim(); const m = txt.match(NUM_RE);
      if (!m) return;
      el.dataset.fxDone = '1';
      const numTxt = m[2]; const dec = (numTxt.split(',')[1] || '').length;
      const target = parseFloat(numTxt.replace(/\./g, '').replace(',', '.'));
      if (!isFinite(target) || target === 0) return;
      const pre = m[1] || ''; const suf = m[3] || '';
      const f = (v) => pre + v.toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf;
      const t0 = performance.now(); const dur = 750;
      const step = (now) => {
        if (!el.isConnected) return;
        const p = Math.min(1, (now - t0) / dur); const e = 1 - Math.pow(1 - p, 3);
        el.textContent = p < 1 ? f(target * e) : txt;
        if (p < 1) requestAnimationFrame(step);
      };
      el.textContent = f(0); requestAnimationFrame(step);
    });
  }
  function watchPage() {
    const page = document.getElementById('page');
    if (page === lastPage) return;
    lastPage = page;
    if (pageObs) pageObs.disconnect();
    if (!page) return;
    if (Date.now() < enterUntil) animatePage(page);
    pageObs = new MutationObserver(() => { if (Date.now() < enterUntil) { animatePage(page); } });
    pageObs.observe(page, { childList: true });
  }

  // ---------- Barra de atalhos no celular ----------
  const PREF = ['/master', '/master/empresas', '/master/pagamentos', '/master/suporte', '/revenda', '/revenda/clientes', '/revenda/indicacoes', '/revenda/comissoes', '/contador', '/revenda/indicacoes', '/revenda/comissoes'];
  const SHORT = { 'Vender (PDV)': 'Vender', 'Comandas e mesas': 'Comandas', 'Tela da cozinha': 'Cozinha', 'Check-in e frequência': 'Check-in', 'Mensalidades dos alunos': 'Mensalidades', 'Serviços e agenda': 'Serviços', 'Ordens de serviço e agenda': 'Serviços', 'Ordens de serviço': 'Serviços', 'Assistência e agenda': 'Assistência', 'Banho, tosa e agenda': 'Agenda', 'Cardápio e produtos': 'Cardápio', 'Peças e produtos': 'Peças', Dashboard: 'Início', 'Empresas e clientes': 'Clientes', 'Indicações e propostas': 'Indicar', 'Suporte e chamados': 'Suporte', 'Meus clientes': 'Clientes', 'Indicar lojas': 'Indicar' };
  const HIDE_ON = ['/loja/pdv', '/loja/cozinha', '/loja/comandas'];
  function mobileBar() {
    const shell = document.querySelector('.shell');
    let bar = document.querySelector('.fx-mbar');
    const path = (location.hash.slice(1) || '/').split('?')[0];
    if (!shell || HIDE_ON.includes(path)) { if (bar) bar.remove(); document.body.classList.remove('fx-has-mbar'); return; }
    const links = [...shell.querySelectorAll('.sidebar nav a')];
    if (links.length < 4) return;
    const byHref = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
    // na loja, os 4 primeiros do menu curto e "Mais" (abre todas as funções)
    const more = byHref.has('/loja/mais') ? '/loja/mais' : null;
    const pick = [];
    PREF.forEach((h) => { if (byHref.has(h) && !pick.includes(h) && pick.length < 4) pick.push(h); });
    links.forEach((a) => { const h = a.getAttribute('href').slice(1); if (pick.length < 4 && h !== more && !pick.includes(h)) pick.push(h); });
    if (more && byHref.has('/loja/pdv') && !pick.includes('/loja/pdv')) pick[3] = '/loja/pdv'; // vender fica sempre à mão no celular
    const key = pick.join('|');
    if (!bar || bar.dataset.k !== key) {
      if (bar) bar.remove();
      bar = document.createElement('nav'); bar.className = 'fx-mbar'; bar.dataset.k = key; bar.setAttribute('aria-label', 'Atalhos');
      bar.innerHTML = pick.map((h) => { const a = byHref.get(h); const lbl = a.querySelector('.label')?.textContent || ''; return `<a href="#${h}">${a.querySelector('svg')?.outerHTML || ''}<span>${SHORT[lbl] || lbl}</span></a>`; }).join('')
        + (more ? `<a href="#${more}">${byHref.get(more).querySelector('svg')?.outerHTML || ''}<span>Mais</span></a>` : '<button type="button" data-fx-menu><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg><span>Menu</span></button>');
      const mb = bar.querySelector('[data-fx-menu]'); if (mb) mb.onclick = () => { const s = document.querySelector('.shell'); if (s) s.classList.add('mobile-open'); };
      document.body.appendChild(bar);
    }
    bar.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.getAttribute('href').slice(1) === path));
    document.body.classList.add('fx-has-mbar');
  }

  // ---------- Observa o app (cada tela remonta o layout) ----------
  function onAppChange() { watchPage(); mobileBar(); }
  function start() {
    const app = document.getElementById('app');
    if (!app) return;
    new MutationObserver(onAppChange).observe(app, { childList: true });
    window.addEventListener('hashchange', () => setTimeout(onAppChange, 0));
    onAppChange();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  // ---------- Sombra na barra do topo ao rolar ----------
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => { document.documentElement.classList.toggle('fx-scrolled', window.scrollY > 6); ticking = false; });
  }, { passive: true });

  // ---------- Efeito ao tocar nos botoes ----------
  document.addEventListener('pointerdown', (e) => {
    if (reduce || e.button !== 0) return;
    const b = e.target.closest && e.target.closest('.btn');
    if (!b || b.disabled) return;
    const r = b.getBoundingClientRect(); const s = Math.max(r.width, r.height);
    const sp = document.createElement('span'); sp.className = 'fx-rp';
    sp.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
    b.appendChild(sp); setTimeout(() => sp.remove(), 600);
  }, { passive: true });

  // ---------- Brilho que segue o mouse ----------
  document.addEventListener('pointermove', (e) => {
    if (reduce || e.pointerType !== 'mouse') return;
    const c = e.target.closest && e.target.closest('.dash-big, .pd-hero');
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', `${e.clientX - r.left}px`); c.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });
})();
