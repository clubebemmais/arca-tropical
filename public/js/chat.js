/* Chat interno da equipe: equipe ARCA (/master/equipe) e equipe de cada loja (/loja/equipe). */
'use strict';

const TC = { base: () => (App.state.me?.user?.role === 'admin' ? '/master' : '/store'), path: () => (App.state.me?.user?.role === 'admin' ? '/master/equipe' : '/loja/equipe') };
const TC_ROLE = { owner: 'Proprietário', manager: 'Gerente', cashier: 'Caixa', stockist: 'Estoquista', finance: 'Financeiro', seller: 'Vendedor', admin: 'Equipe ARCA' };
const tcInitials = (n) => String(n || '?').split(' ').filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('');
const tcColor = (id) => ['#13a36e', '#1d4373', '#c98a0b', '#7a5af8', '#d64545', '#0e8a8a', '#a0522d'][Number(id) % 7];

// Contador de mensagens novas no menu (todas as telas)
const TeamChatBadge = {
  timer: null, last: 0, unread: 0,
  on() { const me = App.state.me; return me && !me.impersonation && (me.user.role === 'admin' || me.company); },
  start() { if (this.timer || !this.on()) return; this.tick(); this.timer = setInterval(() => this.tick(), 20000); },
  stop() { clearInterval(this.timer); this.timer = null; this.last = 0; this.unread = 0; },
  async tick() {
    if (!this.on()) return this.stop();
    let d; try { d = await api('GET', TC.base() + '/chat/unread', null, { noRedirect: true }); } catch { return; }
    this.paint(d.unread);
    const here = location.hash.startsWith('#' + TC.path());
    if (this.last && d.last_id > this.last && d.unread && !here) { toast(`💬 Nova mensagem no chat da equipe`); try { tcBeep(); } catch { /* sem audio */ } }
    this.last = Math.max(this.last, d.last_id);
  },
  paint(n) {
    this.unread = n;
    const chat = `[href="#${TC.path()}"]`;
    // na loja o chat pode estar fora do menu curto: o contador aparece tambem em "Mais funções"
    const links = [...$$(`.sidebar nav a${chat}, .mn-item${chat}`), ...($(`.sidebar nav a${chat}`) ? [] : $$(`.sidebar nav a[href="#${MENU_MORE}"], .fx-mbar a[href="#${MENU_MORE}"]`))];
    links.forEach((a) => {
      let em = $('.tc-mb', a);
      if (n) { if (!em) { em = document.createElement('em'); em.className = 'tc-mb'; a.appendChild(em); } em.textContent = n > 99 ? '99+' : n; } else if (em) em.remove();
    });
  },
};
function tcBeep() {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const o = ctx.createOscillator(), g = ctx.createGain(); o.connect(g); g.connect(ctx.destination);
  o.frequency.value = 660; g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
  o.start(); o.stop(ctx.currentTime + 0.26); setTimeout(() => ctx.close(), 400);
}

/** Texto da mensagem com links clicaveis e @mencoes destacadas (sem HTML do usuario). */
function tcBody(text, people) {
  const names = people.map((p) => p.name).filter(Boolean).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(https?://[^\\s<]+)${names.length ? `|(@(?:${names.join('|')}|todos))` : '|(@todos)'}`, 'gi');
  const out = []; let i = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > i) out.push(text.slice(i, m.index));
    out.push(m[1] ? html`<a href="${m[1]}" target="_blank" rel="noopener noreferrer">${m[1]}</a>` : html`<b class="tc-at">${m[2]}</b>`);
    i = m.index + m[0].length;
  }
  if (i < text.length) out.push(text.slice(i));
  return out;
}

function teamChatPage(q) {
  const page = layout('Chat da equipe');
  const base = TC.base();
  const S = { ov: null, ch: null, msgs: [], last: 0, reply: null, timer: null, ovTimer: null };
  mount(page, html`<div class="tc" id="tc"><aside class="tc-side"><div class="tc-sh"><b>Conversas</b><span id="tcnew"></span></div><input type="search" id="tcq" placeholder="Procurar pessoa ou canal…"><div id="tcl"></div></aside>
    <section class="tc-main" id="tcm"><div class="empty">Carregando…</div></section></div>`);
  const root = $('#tc');
  const alive = () => document.body.contains(root);
  const stop = () => { clearInterval(S.timer); clearInterval(S.ovTimer); };

  const drawList = () => {
    const o = S.ov, t = ($('#tcq').value || '').toLowerCase();
    const chans = o.channels.filter((c) => c.kind === 'channel' && (!t || c.name.toLowerCase().includes(t)));
    const dm = Object.fromEntries(o.channels.filter((c) => c.kind === 'direct').map((c) => [c.other_id, c]));
    const ppl = o.people.filter((p) => !p.me && (!t || p.name.toLowerCase().includes(t))).sort((a, b) => ((dm[b.id]?.last?.id || 0) - (dm[a.id]?.last?.id || 0)) || a.name.localeCompare(b.name));
    const item = (key, ic, name, sub, unread, active, muted) => html`<button class="tc-it ${active ? 'on' : ''}" data-k="${key}">${ic}<div class="grow"><b>${name}</b><small>${sub || ''}</small></div>${muted ? html`<span class="small muted" title="Silenciado">🔕</span>` : ''}${unread ? html`<em>${unread}</em>` : ''}</button>`;
    mount($('#tcl'), html`<div class="tc-gh">Canais</div>${chans.map((c) => item('c' + c.id, html`<span class="tc-hash">#</span>`, c.name, c.last ? `${c.last.user_name.split(' ')[0]}: ${c.last.body}` : c.topic, c.unread, S.ch?.id === c.id, c.muted))}
      <div class="tc-gh">Pessoas da equipe</div>${ppl.length ? ppl.map((p) => { const c = dm[p.id]; return item('p' + p.id, html`<span class="tc-av" style="background:${tcColor(p.id)}">${tcInitials(p.name)}</span>`, p.name, c?.last ? c.last.body : TC_ROLE[p.role] || '', c?.unread, S.ch && c && S.ch.id === c.id, c?.muted); }) : html`<div class="small muted" style="padding:8px">${t ? 'Ninguém encontrado.' : 'Ainda não há outras pessoas na equipe.'}${!t && App.state.me.user.role === 'owner' ? html` <a href="#/loja/funcionarios">Convidar funcionário</a>` : ''}</div>`}`);
    $$('#tcl [data-k]').forEach((b) => b.onclick = () => guard(async () => {
      const k = b.dataset.k;
      if (k[0] === 'c') return openCh(Number(k.slice(1)));
      const id = Number(k.slice(1)); const ex = dm[id];
      if (ex) return openCh(ex.id);
      const r = await POST(base + '/chat/direct', { user_id: id }); await refresh(); openCh(r.id);
    }));
    mount($('#tcnew'), o.can_manage ? html`<button class="btn ghost sm" id="tcadd" title="Novo canal">＋ Canal</button>` : '');
    const add = $('#tcadd'); if (add) add.onclick = () => openForm({ title: 'Novo canal', size: 'sm', fields: [{ name: 'name', label: 'Nome do canal', required: true, placeholder: 'Ex.: Caixa, Estoque, Vendas' }, { name: 'topic', label: 'Assunto (opcional)' }], submitLabel: 'Criar', onSubmit: async (v) => { const c = await POST(base + '/chat/channels', v); await refresh(); openCh(c.id); } });
    TeamChatBadge.paint(o.unread);
  };
  const refresh = async () => { S.ov = await GET(base + '/chat'); if (alive()) drawList(); };

  const msgHtml = (m, prev) => {
    const mine = Number(m.user_id) === S.ov.me;
    const group = prev && prev.user_id === m.user_id && new Date(m.created_at) - new Date(prev.created_at) < 5 * 60000 && !m.reply_to;
    const meName = (S.ov.people.find((p) => p.me) || {}).name || '';
    const mention = !mine && m.body && (m.body.includes('@' + meName) || /@todos/i.test(m.body));
    const canEdit = mine && !m.deleted && Date.now() - new Date(m.created_at) < 15 * 60000;
    const day = fmt.date(m.created_at), pday = prev ? fmt.date(prev.created_at) : '';
    return html`${day !== pday ? html`<div class="tc-day"><span>${day === fmt.date(new Date()) ? 'Hoje' : day}</span></div>` : ''}
      <div class="tc-msg ${group && day === pday ? 'grp' : ''} ${mine ? 'mine' : ''} ${mention ? 'ment' : ''}" data-id="${m.id}">
        ${group && day === pday ? html`<span class="tc-av sp"></span>` : html`<span class="tc-av" style="background:${tcColor(m.user_id)}">${tcInitials(m.user_name)}</span>`}
        <div class="grow">${group && day === pday ? '' : html`<div class="tc-mh"><b>${m.user_name}</b><small>${new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small></div>`}
          ${m.reply_to ? html`<div class="tc-rep">↪ <b>${m.reply_name || ''}</b> ${m.reply_body || 'mensagem apagada'}</div>` : ''}
          ${m.deleted ? html`<div class="tc-tx del">mensagem apagada</div>` : html`<div class="tc-tx">${tcBody(m.body, S.ov.people)}${m.edited_at ? html` <small class="muted">(editada)</small>` : ''}</div>`}</div>
        ${m.deleted ? '' : html`<div class="tc-act"><button data-a="reply" title="Responder">↩</button>${canEdit ? html`<button data-a="edit" title="Editar">✏️</button>` : ''}${mine || S.ov.can_manage ? html`<button data-a="del" title="Apagar">🗑</button>` : ''}</div>`}</div>`;
  };
  const drawMsgs = (keepScroll) => {
    const box = $('#tcmsg'); if (!box) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    mount(box, S.msgs.length ? html`${S.hasMore ? html`<button class="btn ghost sm tc-more" id="tcmore">Mensagens anteriores</button>` : ''}${S.msgs.map((m, i) => msgHtml(m, S.msgs[i - 1]))}` : html`<div class="empty">Nenhuma mensagem ainda. Comece a conversa! 👋</div>`);
    if (!keepScroll || atBottom) box.scrollTop = box.scrollHeight;
    const more = $('#tcmore'); if (more) more.onclick = () => guard(async () => { const h = box.scrollHeight; const d = await GET(`${base}/chat/channels/${S.ch.id}/messages?before=${S.msgs[0].id}`); S.msgs = [...d.messages, ...S.msgs]; S.hasMore = d.has_more; drawMsgs(true); box.scrollTop = box.scrollHeight - h; });
    $$('.tc-msg [data-a]', box).forEach((b) => b.onclick = () => {
      const m = S.msgs.find((x) => String(x.id) === b.closest('.tc-msg').dataset.id);
      if (b.dataset.a === 'reply') { S.reply = m; drawReply(); $('#tcin').focus(); }
      if (b.dataset.a === 'edit') openForm({ title: 'Editar mensagem', size: 'sm', fields: [{ name: 'body', label: 'Mensagem', type: 'textarea', required: true }], values: { body: m.body }, onSubmit: async (v) => { await PUT(`${base}/chat/messages/${m.id}`, v); m.body = v.body; m.edited_at = new Date().toISOString(); drawMsgs(true); } });
      if (b.dataset.a === 'del') guard(async () => { if (!(await confirmBox('Apagar esta mensagem?'))) return; await DEL(`${base}/chat/messages/${m.id}`); m.deleted = true; m.body = null; drawMsgs(true); });
    });
  };
  const drawReply = () => { const r = $('#tcrp'); if (!r) return; mount(r, S.reply ? html`<div class="tc-rpb">↪ Respondendo a <b>${S.reply.user_name}</b>: ${String(S.reply.body || '').slice(0, 80)} <button class="linkbtn" id="tcrx">cancelar</button></div>` : ''); const x = $('#tcrx'); if (x) x.onclick = () => { S.reply = null; drawReply(); }; };

  async function openCh(id) {
    const c = S.ov.channels.find((x) => x.id === id) || (await refresh(), S.ov.channels.find((x) => x.id === id));
    if (!c) return;
    S.ch = c; S.reply = null; root.classList.add('conv');
    history.replaceState(null, '', `#${TC.path()}?c=${id}`);
    const dmPerson = c.kind === 'direct' ? S.ov.people.find((p) => p.id === c.other_id) : null;
    mount($('#tcm'), html`<div class="tc-hd"><button class="btn ghost sm tc-back" id="tcbk">‹</button>${c.kind === 'channel' ? html`<span class="tc-hash big">#</span>` : html`<span class="tc-av" style="background:${tcColor(c.other_id)}">${tcInitials(c.name)}</span>`}
        <div class="grow"><b>${c.name}</b><small>${c.kind === 'channel' ? c.topic || (c.is_default ? 'Toda a equipe' : '') : TC_ROLE[dmPerson?.role] || 'Conversa direta'}</small></div>
        <button class="btn ghost sm" id="tcmute" title="${c.muted ? 'Voltar a avisar' : 'Silenciar avisos'}">${c.muted ? '🔕' : '🔔'}</button>${c.kind === 'channel' && S.ov.can_manage && !c.is_default ? html`<button class="btn ghost sm" id="tced">⚙</button>` : ''}</div>
      <div class="tc-msgs" id="tcmsg"><div class="empty">Carregando…</div></div>
      <div id="tcrp"></div><form class="tc-in" id="tcf"><textarea id="tcin" rows="1" maxlength="4000" placeholder="${c.kind === 'channel' ? `Mensagem em #${c.name}` : `Mensagem para ${c.name}`} (Enter envia, Shift+Enter quebra linha, @ menciona)"></textarea><button class="btn green" aria-label="Enviar">➤</button></form>`);
    $('#tcbk').onclick = () => { root.classList.remove('conv'); S.ch = null; drawList(); };
    $('#tcmute').onclick = () => guard(async () => { await POST(`${base}/chat/channels/${c.id}/mute`, { muted: !c.muted }); c.muted = !c.muted; toast(c.muted ? 'Conversa silenciada' : 'Avisos ligados', 'ok'); openCh(c.id); });
    const ed = $('#tced'); if (ed) ed.onclick = () => openForm({ title: `Canal #${c.name}`, size: 'sm', fields: [{ name: 'name', label: 'Nome', required: true }, { name: 'topic', label: 'Assunto' }, { name: 'archive', label: 'Arquivar este canal (some da lista de todos)', type: 'checkbox' }], values: { name: c.name, topic: c.topic },
      onSubmit: async (v) => { await PUT(`${base}/chat/channels/${c.id}`, { name: v.name, topic: v.topic || '', archive: !!v.archive }); await refresh(); if (v.archive) { S.ch = null; mount($('#tcm'), html`<div class="empty">Canal arquivado.</div>`); } else openCh(c.id); } });
    const ta = $('#tcin');
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; };
    ta.oninput = grow;
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#tcf').requestSubmit(); } };
    $('#tcf').onsubmit = (e) => { e.preventDefault(); const body = ta.value.trim(); if (!body) return; guard(async () => {
      const m = await POST(`${base}/chat/channels/${c.id}/messages`, { body, reply_to: S.reply?.id || null });
      ta.value = ''; grow(); S.reply = null; drawReply();
      if (!S.msgs.some((x) => x.id === m.id)) S.msgs.push(m); S.last = Math.max(S.last, Number(m.id)); drawMsgs(); }); };
    const d = await GET(`${base}/chat/channels/${c.id}/messages`);
    if (S.ch?.id !== c.id) return;
    S.msgs = d.messages; S.hasMore = d.has_more; S.last = S.msgs.length ? Number(S.msgs[S.msgs.length - 1].id) : 0;
    c.unread = 0; drawList(); drawMsgs(); if (window.innerWidth > 800) ta.focus();
  }
  const poll = async () => {
    if (!alive()) return stop();
    if (!S.ch || document.hidden) return;
    try {
      const d = await api('GET', `${base}/chat/channels/${S.ch.id}/messages?after=${S.last}`, null, { noRedirect: true });
      let changed = false;
      for (const m of d.messages) { const i = S.msgs.findIndex((x) => x.id === m.id); if (i >= 0) { S.msgs[i] = m; } else S.msgs.push(m); S.last = Math.max(S.last, Number(m.id)); changed = true; }
      if (changed) drawMsgs(true);
    } catch { /* tenta de novo */ }
  };
  guard(async () => {
    await refresh();
    const first = Number(q.c) && S.ov.channels.find((c) => c.id === Number(q.c)) ? Number(q.c) : window.innerWidth > 800 ? S.ov.channels.find((c) => c.is_default)?.id : null;
    if (first) await openCh(first); else mount($('#tcm'), html`<div class="empty">Escolha uma conversa.</div>`);
    $('#tcq').oninput = drawList;
    S.timer = setInterval(poll, 3000);
    S.ovTimer = setInterval(() => { if (!alive()) return stop(); if (!document.hidden) refresh().catch(() => {}); }, 12000);
  });
}
route('/master/equipe', teamChatPage, { roles: ['admin'], auth: true });
route('/loja/equipe', teamChatPage, { roles: ['owner', 'manager', 'cashier', 'stockist', 'finance', 'seller'], auth: true });
