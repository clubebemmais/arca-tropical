/* Site publico: botao "Testar agora", captacao de contatos, candidatura de revendedor e WhatsApp flutuante.
   Funciona nas paginas do site (/para/..., /seja-revendedor) e na pagina inicial do aplicativo. */
'use strict';
(function () {
  const PUBLIC_HASHES = ['', '#', '#/', '#/planos', '#/contato'];
  const inApp = () => Boolean(document.getElementById('app'));
  const isPublicView = () => !inApp() || PUBLIC_HASHES.includes(location.hash.split('?')[0]);
  const say = (msg, type) => {
    if (window.toast) return window.toast(msg, type);
    let box = document.getElementById('toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
    const t = document.createElement('div'); t.className = 'toast ' + (type || ''); t.textContent = msg; box.appendChild(t); setTimeout(() => t.remove(), 5000);
  };
  async function post(path, body) {
    const r = await fetch('/api' + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const det = Array.isArray(d.details) ? ': ' + d.details.map((x) => x.message).join('; ') : ''; throw new Error((d.error || 'Não foi possível enviar') + det); }
    return d;
  }
  const waUrl = (num, text) => { let d = String(num || '').replace(/\D/g, ''); if (d.length === 10 || d.length === 11) d = '55' + d; return `https://wa.me/${d}?text=${encodeURIComponent(text)}`; };

  // ---------- Testar agora (loja de demonstracao) ----------
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-demo]');
    if (!b) return;
    e.preventDefault();
    if (b.disabled) return;
    const label = b.innerHTML; b.disabled = true; b.textContent = 'Preparando sua loja de demonstração…';
    try {
      const ramo = b.dataset.ramo || document.querySelector('[data-ramo]')?.dataset.ramo;
      await post('/public/demo', ramo ? { business_type: ramo } : {});
      try { App.state.me = null; } catch { /* fora do aplicativo */ }
      if (inApp() && location.hash === '#/loja' && window.renderRoute) window.renderRoute();
      else location.href = '/#/loja';
    } catch (err) { say(err.message, 'err'); b.disabled = false; b.innerHTML = label; }
  });

  // ---------- Formularios de contato e revendedor ----------
  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (!f.matches('[data-lead], [data-reseller], [data-accountant]')) return;
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f).entries());
    const btn = f.querySelector('button'); if (btn) btn.disabled = true;
    try {
      if ((f.matches('[data-reseller]') || f.matches('[data-accountant]')) && v.password !== v.password2) throw new Error('As senhas não conferem');
      if (f.matches('[data-accountant]')) {
        await post('/public/accountant-apply', { password: v.password, full_name: v.full_name, firm_name: v.firm_name || undefined, crc: v.crc, document: v.document, email: v.email, whatsapp: v.whatsapp, city: v.city, clients: v.clients || undefined, notes: v.notes || undefined, accept_terms: Boolean(v.accept), page: location.pathname });
        f.innerHTML = '<h3>Cadastro enviado! ✅</h3><p>Vamos conferir os seus dados (inclusive o CRC). Assim que for aprovado, você recebe um e-mail e entra no Portal do contador com o seu e-mail e a senha que criou.</p><a class="btn ghost" href="/#/login">Ir para o login</a>';
      } else if (f.matches('[data-reseller]')) {
        await post('/public/reseller-apply', { full_name: v.full_name, document: v.document, email: v.email, whatsapp: v.whatsapp, city: v.city, notes: v.notes || undefined, experience: v.experience || undefined, contacts: v.contacts || undefined, password: v.password, accept_terms: Boolean(v.accept), page: location.pathname });
        f.innerHTML = '<h3>Cadastro enviado! ✅</h3><p>Seu cadastro está em análise. Você recebe um e-mail assim que for aprovado e já pode entrar com o seu e-mail e a senha que criou.</p><a class="btn ghost" href="/#/login">Ir para o login</a>';
      } else {
        await post('/public/leads', { name: v.name, phone: v.phone, company: v.company || undefined, segment: f.dataset.segment || undefined, source: f.dataset.source || 'segment', accept: Boolean(v.accept), page: location.pathname + location.hash });
        f.innerHTML = '<h3>Recebemos seu contato! ✅</h3><p>Um especialista vai falar com você pelo WhatsApp. Enquanto isso, que tal ver o sistema funcionando?</p><button type="button" class="btn green" data-demo>Testar agora</button>';
      }
    } catch (err) { say(err.message, 'err'); if (btn) btn.disabled = false; }
  });

  // ---------- WhatsApp flutuante ----------
  let cfg = null;
  async function widget() {
    try { cfg = await (await fetch('/api/public/site')).json(); } catch { cfg = {}; }
    const w = document.createElement('div'); w.className = 'wa-widget'; w.id = 'wawidget';
    w.innerHTML = `<div class="wa-panel" hidden><div class="wa-head"><b>Fale com a gente</b><button type="button" class="wa-x" aria-label="Fechar">×</button></div>
      <p class="small">Tire suas dúvidas sobre o sistema${cfg.sales_whatsapp ? ' pelo WhatsApp' : '. Um especialista retorna pelo WhatsApp'}.</p>
      <form class="wa-form"><input name="name" placeholder="Seu nome" required maxlength="120"><input name="phone" placeholder="Seu WhatsApp com DDD" required maxlength="40" inputmode="tel">
      <label class="small"><input type="checkbox" name="accept" required> Autorizo o contato e li a <a href="/#/privacidade">política de privacidade</a>.</label>
      <button class="btn wa">${cfg.sales_whatsapp ? 'Iniciar conversa no WhatsApp' : 'Quero que me chamem'}</button></form>
      ${cfg.sales_whatsapp ? '<a class="small wa-skip" target="_blank" rel="noopener">Prefiro abrir o WhatsApp sem preencher</a>' : ''}</div>
      <button type="button" class="wa-fab" aria-label="Falar no WhatsApp"><svg viewBox="0 0 32 32" width="30" height="30" fill="#fff"><path d="M16 3C9 3 3.3 8.6 3.3 15.6c0 2.5.7 4.8 1.9 6.8L3 29l6.8-2.1a12.7 12.7 0 0 0 6.2 1.6c7 0 12.7-5.6 12.7-12.6S23 3 16 3zm0 23.2c-2 0-3.9-.6-5.5-1.6l-.4-.2-4 1.2 1.3-3.9-.3-.4a10.3 10.3 0 0 1-1.6-5.6C5.5 9.9 10.2 5.3 16 5.3s10.5 4.6 10.5 10.3S21.8 26.2 16 26.2zm5.8-7.7c-.3-.2-1.9-.9-2.2-1-.3-.1-.5-.2-.7.2l-1 1.2c-.2.2-.4.2-.7.1-.3-.2-1.3-.5-2.5-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.5-.6.3-.5c.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.8s1.2 3.2 1.4 3.5c.2.2 2.4 3.6 5.8 5 .8.3 1.4.5 1.9.7.8.2 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.3.2-1.5-.1-.1-.3-.2-.6-.3z"/></svg></button>`;
    document.body.appendChild(w);
    const panel = w.querySelector('.wa-panel');
    const msg = () => `Olá! Vim pelo site e quero saber mais sobre o ${'ARCA TROPICAL SISTEMAS PRO'}.`;
    w.querySelector('.wa-fab').onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) panel.querySelector('input').focus(); };
    w.querySelector('.wa-x').onclick = () => { panel.hidden = true; };
    const skip = w.querySelector('.wa-skip'); if (skip) skip.href = waUrl(cfg.sales_whatsapp, msg());
    w.querySelector('.wa-form').onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target).entries());
      const tab = cfg.sales_whatsapp ? window.open('about:blank', '_blank') : null;
      try {
        await post('/public/leads', { name: v.name, phone: v.phone, source: 'whatsapp', accept: Boolean(v.accept), page: location.pathname + location.hash });
        if (tab) { tab.location.href = waUrl(cfg.sales_whatsapp, `Olá! Sou ${v.name}. ${msg()}`); }
        e.target.innerHTML = cfg.sales_whatsapp ? '<p><b>Pronto!</b> Continue a conversa no WhatsApp que abrimos para você.</p>' : '<p><b>Recebemos!</b> Um especialista vai chamar você no WhatsApp em breve.</p>';
      } catch (err) { if (tab) tab.close(); say(err.message, 'err'); }
    };
    const sync = () => { w.style.display = isPublicView() ? '' : 'none'; if (!isPublicView()) panel.hidden = true; };
    window.addEventListener('hashchange', sync); sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', widget); else widget();

  // ---------- Calculadora "quanto custa nao controlar a loja" ----------
  const brlF = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  document.querySelectorAll('[data-calc]').forEach((box) => {
    const f = box.querySelector('form'); const out = (k) => box.querySelector(`[data-out="${k}"]`);
    const calc = () => {
      const v = Object.fromEntries([...f.elements].filter((x) => x.name).map((x) => [x.name, Number(x.value)]));
      out('rev').textContent = brlF(v.rev); out('loss').textContent = String(v.loss).replace('.', ',') + '% das vendas'; out('hours').textContent = v.hours + ' h'; out('hourv').textContent = brlF(v.hourv); out('miss').textContent = v.miss;
      const ticket = Math.max(20, v.rev / 600);
      const lines = [['Perdas de estoque', v.rev * v.loss / 100 * 0.6], ['Seu tempo com contas à mão', v.hours * 4.3 * v.hourv * 0.7], ['Vendas perdidas por falta de produto', v.miss * 4.3 * ticket * 0.3]];
      const total = lines.reduce((t, l) => t + l[1], 0);
      out('total').textContent = brlF(total) + ' /mês';
      out('lines').innerHTML = lines.map(([k, x]) => `<li><span>${k}</span><b>${brlF(x)}</b></li>`).join('') + `<li class="y"><span>Em um ano</span><b>${brlF(total * 12)}</b></li>`;
    };
    f.addEventListener('input', calc); calc();
  });

  // ---------- Qual plano e para mim? ----------
  document.querySelectorAll('[data-quiz]').forEach((box) => {
    let plans = []; try { plans = JSON.parse(box.dataset.quiz); } catch { return; }
    const res = box.querySelector('[data-quiz-res]');
    const pick = () => {
      const g = (n) => (box.querySelector(`input[name=${n}]:checked`) || {}).value;
      const lojas = Number(g('q1')), users = Number(g('q2')), need = g('q3');
      const want = need === 'advanced' ? ['advanced_reports'] : need === 'finance' ? ['finance', 'purchases'] : ['sales', 'stock'];
      const fit = plans.find((p) => p.branches >= lojas && p.users >= users && want.every((m) => p.modules.includes(m))) || plans[plans.length - 1];
      if (!fit) return;
      res.innerHTML = `<span>Indicado para você:</span><b>${fit.name}</b><a class="btn green" href="/#/cadastro">Testar grátis o ${fit.name}</a>`;
    };
    box.addEventListener('change', pick); pick();
  });

  // ---------- Medicao de visitas (Google e Meta) so com consentimento ----------
  (async () => {
    let cfg; try { cfg = await (await fetch('/api/public/site')).json(); } catch { return; }
    if (!cfg.ga_id && !cfg.meta_pixel_id) return;
    if (inApp() && !isPublicView()) return;
    const KEY = 'arca_consent';
    const load = () => {
      if (window.__arcaTags) return; window.__arcaTags = true;
      if (cfg.ga_id) { const s1 = document.createElement('script'); s1.async = true; s1.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(cfg.ga_id); document.head.appendChild(s1);
        window.dataLayer = window.dataLayer || []; window.gtag = function () { window.dataLayer.push(arguments); }; window.gtag('js', new Date()); window.gtag('config', cfg.ga_id, { anonymize_ip: true }); }
      if (cfg.meta_pixel_id) { const n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); }; n.queue = []; n.loaded = true; n.version = '2.0'; window._fbq = n;
        const s2 = document.createElement('script'); s2.async = true; s2.src = 'https://connect.facebook.net/en_US/fbevents.js'; document.head.appendChild(s2); window.fbq('init', cfg.meta_pixel_id); window.fbq('track', 'PageView'); }
    };
    const choice = localStorage.getItem(KEY);
    if (choice === 'yes') return load();
    if (choice === 'no') return;
    const bar = document.createElement('div'); bar.className = 'consent';
    bar.innerHTML = '<p>Usamos cookies de medição (Google e Meta) para entender as visitas e melhorar o site. Você escolhe. <a href="/#/privacidade">Saiba mais</a></p><div><button class="btn ghost sm" data-c="no">Recusar</button><button class="btn green sm" data-c="yes">Aceitar</button></div>';
    document.body.appendChild(bar);
    bar.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; localStorage.setItem(KEY, b.dataset.c); bar.remove(); if (b.dataset.c === 'yes') load(); });
  })();
})();

// Simulador de ganhos do revendedor
document.querySelectorAll('[data-sim]').forEach((box) => {
  const avg = Number(box.dataset.avg), first = Number(box.dataset.first) / 100, rec = Number(box.dataset.rec) / 100;
  const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const calc = () => {
    const n = Number(box.querySelector('[data-i="n"]').value), m = Number(box.querySelector('[data-i="m"]').value);
    let total = 0, month = 0;
    for (let k = 1; k <= m; k++) { month = n * avg * first + (k - 1) * n * avg * rec; total += month; }
    const o = (k) => box.querySelector(`[data-o="${k}"]`);
    o('n').textContent = n; o('m').textContent = m; o('m2').textContent = m;
    o('month').textContent = brl(month); o('total').textContent = brl(total); o('clients').textContent = n * m;
  };
  box.querySelectorAll('input').forEach((i) => { i.oninput = calc; });
  calc();
});

