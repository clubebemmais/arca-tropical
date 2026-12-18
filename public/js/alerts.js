/* Painel administrativo: sino de avisos com alerta sonoro a cada mensagem recebida
   (chamados, sugestoes, pedidos de credito, contatos e cadastros do site, saques, falhas). */
'use strict';
const NT_KIND = {
  ticket: ['💬', 'Chamado de suporte', '/master/suporte'], suggestion: ['💡', 'Sugestão', '/master/sugestoes'], credit: ['💰', 'Crédito', '/master/credito'],
  lead: ['📨', 'Contato do site', '/master/leads'], contact: ['📨', 'Contato', '/master/leads'], signup: ['🏪', 'Nova loja', '/master/empresas'], withdrawal: ['🏦', 'Pedido de saque', '/master/saques'],
  app_request: ['🧩', 'Aplicativo', '/master/aplicativos'], backup_failed: ['⚠️', 'Falha de backup', '/master/backup'], health: ['🩺', 'Saúde do sistema', '/master/saude'], sla: ['⏰', 'Chamado fora do prazo', '/master/suporte'],
};
const NT_GROUPS = [['ticket', 'Chamados de suporte'], ['suggestion', 'Sugestões'], ['credit', 'Pedidos de crédito'], ['lead', 'Contatos e candidaturas do site'], ['signup', 'Novas lojas'], ['withdrawal', 'Pedidos de saque'], ['alert', 'Falhas e saúde do sistema']];
const ntGroup = (k) => (['backup_failed', 'health'].includes(k) ? 'alert' : k === 'contact' ? 'lead' : k === 'sla' ? 'ticket' : k);

const AdminAlerts = {
  timer: null, data: null, ctx: null, first: true,
  cfg() { try { return { sound: true, volume: 0.7, desktop: false, muted: [], tone: 'chime', ...JSON.parse(localStorage.getItem('arca_nt_cfg') || '{}') }; } catch { return { sound: true, volume: 0.7, desktop: false, muted: [], tone: 'chime' }; } },
  save(c) { localStorage.setItem('arca_nt_cfg', JSON.stringify(c)); },
  isAdmin() { return App.state.me?.user?.role === 'admin' && !App.state.me?.impersonation; },

  // Som gerado no navegador (sem arquivo de audio). O navegador so libera audio depois de um clique na pagina.
  unlock() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    this.ctx = new AC();
  },
  play(kind) {
    const c = this.cfg(); if (!c.sound) return;
    this.unlock(); const ctx = this.ctx; if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const urgent = ['ticket', 'withdrawal', 'backup_failed', 'health', 'sla'].includes(kind);
    const seq = c.tone === 'bell' ? [[1318.5, 0, 0.9], [1975.5, 0.02, 0.7]] : c.tone === 'beep' ? [[880, 0, 0.12], [880, 0.18, 0.12]] : urgent ? [[784, 0, 0.18], [1046.5, 0.16, 0.18], [1318.5, 0.32, 0.35]] : [[880, 0, 0.18], [1318.5, 0.15, 0.4]];
    const t0 = ctx.currentTime + 0.02;
    for (const [f, at, dur] of seq) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = c.tone === 'beep' ? 'square' : 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.35 * c.volume), t0 + at + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
      o.connect(g).connect(ctx.destination); o.start(t0 + at); o.stop(t0 + at + dur + 0.05);
    }
  },

  async poll() {
    if (!this.isAdmin()) { this.stop(); return; }
    let last = Number(localStorage.getItem('arca_nt_last') || 0);
    try {
      const d = await api('GET', `/master/notifications/feed?after=${last}`, null, { noRedirect: true });
      this.data = d;
      // evita tocar duas vezes quando duas consultas chegam juntas
      const seen = Math.max(last, Number(localStorage.getItem('arca_nt_last') || 0), this.rung || 0);
      const fresh = last ? d.items.filter((n) => n.id > seen) : [];
      this.rung = Math.max(seen, d.latest_id);
      if (!last || d.latest_id > last) localStorage.setItem('arca_nt_last', String(Math.max(d.latest_id, Number(localStorage.getItem('arca_nt_last') || 0))));
      const c = this.cfg();
      const loud = fresh.filter((n) => !c.muted.includes(ntGroup(n.kind)));
      if (loud.length) {
        this.play(loud[0].kind);
        const n = loud[0], [ic, label] = NT_KIND[n.kind] || ['🔔', 'Aviso'];
        toast(`${ic} ${loud.length > 1 ? `${loud.length} novas mensagens · ` : ''}${n.title}`, 'ok');
        if (c.desktop && 'Notification' in window && Notification.permission === 'granted' && document.hidden) {
          try { const dn = new Notification(`${label} · ARCA`, { body: `${n.title}${loud.length > 1 ? ` (+${loud.length - 1})` : ''}`, tag: 'arca-admin', renotify: true }); dn.onclick = () => { window.focus(); go((NT_KIND[n.kind] || [])[2] || '/master/suporte'); }; } catch { /* navegador sem suporte */ }
        }
        const b = $('#ntbell'); if (b) { b.classList.remove('ring'); void b.offsetWidth; b.classList.add('ring'); }
      }
      this.paint();
    } catch { /* sem rede: tenta no proximo ciclo */ }
  },
  start() {
    if (this.timer || !this.isAdmin()) return;
    const once = () => { this.unlock(); document.removeEventListener('pointerdown', once); document.removeEventListener('keydown', once); };
    document.addEventListener('pointerdown', once); document.addEventListener('keydown', once);
    this.poll(); this.timer = setInterval(() => this.poll(), 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.timer) this.poll(); });
  },
  stop() { clearInterval(this.timer); this.timer = null; document.title = document.title.replace(/^\(\d+\)\s*/, ''); },

  paint() {
    const d = this.data; if (!d) return;
    const b = $('#ntbell .nt-badge'); if (b) { b.textContent = d.unread > 99 ? '99+' : d.unread; b.hidden = !d.unread; }
    document.title = (d.unread ? `(${d.unread}) ` : '') + document.title.replace(/^\(\d+\)\s*/, '');
    // contadores no menu lateral
    const byPath = {};
    for (const [k, n] of Object.entries(d.counts || {})) { const p = (NT_KIND[k] || [])[2]; if (p) byPath[p] = (byPath[p] || 0) + n; }
    $$('.sidebar nav a').forEach((a) => { const p = a.getAttribute('href').slice(1); let em = $('.nt-mb', a); if (byPath[p]) { if (!em) { em = document.createElement('em'); em.className = 'nt-mb'; a.appendChild(em); } em.textContent = byPath[p]; } else if (em) em.remove(); });
  },
  // Abrir a tela de um tipo marca como lidos os avisos daquele tipo
  async seen(path) {
    const kinds = Object.entries(NT_KIND).filter(([, v]) => v[2] === path).map(([k]) => k);
    if (!kinds.length || !this.data?.counts || !kinds.some((k) => this.data.counts[k])) return;
    await api('POST', '/master/notifications/read-all', { kinds }, { noRedirect: true }).catch(() => {});
    this.poll();
  },
  mount(path) {
    if (!this.isAdmin()) return;
    this.start(); this.paint();
    const bell = $('#ntbell'); if (bell) bell.onclick = (e) => { e.stopPropagation(); this.unlock(); this.panel(); };
    this.seen(path);
  },
  panel() {
    const old = $('.nt-pop'); if (old) { old.remove(); return; }
    const d = this.data || { recent: [], unread: 0 };
    const pop = document.createElement('div'); pop.className = 'nt-pop';
    pop.innerHTML = toHtml(html`<div class="nt-head"><b>Avisos</b>${d.unread ? html`<span class="badge red">${d.unread} não lido(s)</span>` : ''}<div class="grow"></div><button class="iconbtn" id="ntcfg" title="Configurar alerta sonoro">⚙️</button></div>
      <div class="nt-list">${d.recent.length ? d.recent.map((n) => { const [ic, label, to] = NT_KIND[n.kind] || ['🔔', 'Aviso', '/master/suporte']; return html`<a class="nt-it ${n.read_at ? '' : 'unread'}" href="#${to}" data-nid="${n.id}"><span class="ic">${ic}</span><div class="grow"><small>${label} · ${ago(n.created_at)}</small><b>${n.title}</b>${n.body ? html`<p>${String(n.body).slice(0, 140)}</p>` : ''}</div></a>`; }) : html`<div class="empty">Nenhum aviso ainda.</div>`}</div>
      <div class="nt-foot"><button class="btn ghost sm" id="ntall" ${d.unread ? '' : raw('disabled')}>✓ Marcar todos como lidos</button><a class="btn ghost sm" href="#/master/suporte?t=avisos">Ver todos</a></div>`);
    document.body.appendChild(pop);
    const close = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', close); } };
    setTimeout(() => document.addEventListener('pointerdown', close));
    $$('[data-nid]', pop).forEach((a) => a.onclick = () => { api('POST', `/master/notifications/${a.dataset.nid}/read`, {}).catch(() => {}); pop.remove(); setTimeout(() => this.poll(), 300); });
    $('#ntall', pop).onclick = () => guard(async () => { await POST('/master/notifications/read-all', {}); pop.remove(); this.poll(); toast('Avisos marcados como lidos', 'ok'); });
    $('#ntcfg', pop).onclick = () => { pop.remove(); this.settings(); };
  },
  settings() {
    const c = this.cfg();
    const m = modal({ title: '🔔 Alerta sonoro do painel', size: 'sm', footer: true, body: html`<form class="form" id="ntf">
      <label class="f c12 nt-sw"><input type="checkbox" name="sound" ${c.sound ? raw('checked') : ''}> <span><b>Tocar um som a cada mensagem recebida</b><small>O painel confere as novidades a cada 15 segundos enquanto estiver aberto.</small></span></label>
      <label class="f c6">Som<select name="tone"><option value="chime" ${c.tone === 'chime' ? raw('selected') : ''}>Sininho (mais alto para chamados)</option><option value="bell" ${c.tone === 'bell' ? raw('selected') : ''}>Campainha</option><option value="beep" ${c.tone === 'beep' ? raw('selected') : ''}>Bipe</option></select></label>
      <label class="f c6">Volume<input type="range" name="volume" min="0.1" max="1" step="0.1" value="${c.volume}"></label>
      <div class="c12"><b class="small">Tocar para</b><div class="nt-kinds">${NT_GROUPS.map(([k, l]) => html`<label><input type="checkbox" name="k_${k}" ${c.muted.includes(k) ? '' : raw('checked')}> ${l}</label>`)}</div></div>
      <label class="f c12 nt-sw"><input type="checkbox" name="desktop" ${c.desktop ? raw('checked') : ''}> <span><b>Aviso na tela do computador</b><small>Mostra uma notificação do navegador quando o painel está em outra aba.${'Notification' in window && Notification.permission === 'denied' ? ' O navegador está bloqueando: libere nas configurações do site.' : ''}</small></span></label></form>
      <p class="small muted">Para o som funcionar, deixe o painel aberto em uma aba e clique uma vez na página depois de abrir (regra dos navegadores). Esta configuração vale para este computador.</p>` });
    mount(m.footer, html`<button class="btn ghost" id="nttest">🔊 Testar som</button><div class="grow"></div><button class="btn green" id="ntsave">Salvar</button>`);
    const read = () => { const f = $('#ntf', m.body).elements; return { sound: f.sound.checked, tone: f.tone.value, volume: Number(f.volume.value), desktop: f.desktop.checked, muted: NT_GROUPS.filter(([k]) => !f[`k_${k}`].checked).map(([k]) => k) }; };
    $('#nttest', m.footer).onclick = () => { const prev = this.cfg(); this.save({ ...read(), sound: true }); this.play('ticket'); this.save(prev); };
    $('#ntsave', m.footer).onclick = () => guard(async () => {
      const v = read();
      if (v.desktop && 'Notification' in window && Notification.permission === 'default') { const p = await Notification.requestPermission(); if (p !== 'granted') { v.desktop = false; toast('O navegador não permitiu as notificações', 'err'); } }
      this.save(v); m.close(); toast('Alerta sonoro configurado', 'ok');
    });
  },
};
window.AdminAlerts = AdminAlerts;
