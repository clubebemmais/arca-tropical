'use strict';
/* Atendimento ao cliente da loja: conversas (robo + atendente) e configuracao das respostas automaticas. */

const HD_ST = { bot: ['🤖 Com o robô', 'gray'], waiting: ['⏳ Esperando atendente', 'red'], open: ['🟢 Em atendimento', 'green'], closed: ['Encerrada', 'gray'] };
const hdBadge = (s) => html`<span class="badge ${HD_ST[s]?.[1] || 'gray'}">${HD_ST[s]?.[0] || s}</span>`;
const hdTime = (d) => { const x = new Date(d); return x.toDateString() === new Date().toDateString() ? x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : fmt.dt(d); };

route('/loja/atendimento', async (q) => {
  const page = layout('Atendimento ao cliente');
  const d = await GET('/store/helpdesk');
  const isMgr = ['owner', 'manager'].includes(App.state.me.user.role);
  const url = d.url ? (d.url.startsWith('http') ? d.url : location.origin + d.url) : null;
  const on = d.settings.enabled && url;
  mount(page, html`${pgHero({ pill: '💬 Atendimento', title: 'Atendimento ao cliente', text: 'O cliente abre o link da loja e o robô responde sozinho: como está o conserto, horário, endereço, garantia e dúvidas frequentes. Quando não resolve, a conversa vem para cá e você responde.',
      actions: on ? html`<button class="btn green" id="hdwa">📤 Enviar o link pelo WhatsApp</button><button class="btn ghost" id="hdcp">🔗 Copiar link</button><a class="btn ghost" href="${url}" target="_blank" rel="noopener">👀 Ver como o cliente vê</a>` : isMgr ? html`<button class="btn green" id="hdset">⚙️ Ligar o atendimento</button>` : '',
      stats: [['Esperando atendente', d.counts.waiting], ['Em atendimento', d.counts.open], ['Conversas no mês', d.counts.month], ['Resolvidas só pelo robô', d.counts.month ? Math.round(d.counts.bot_only / d.counts.month * 100) + '%' : '—']] })}
    ${!on ? html`<div class="banner warn">O atendimento online está desligado. ${isMgr ? 'Configure as respostas e ligue na aba "Respostas automáticas".' : 'Peça ao gerente para ligar.'}</div>` : ''}
    <div id="hdtabs"></div>`);
  const cp = $('#hdcp'); if (cp) cp.onclick = () => sbCopy(url);
  const wa = $('#hdwa'); if (wa) wa.onclick = () => openWa('', `Olá! Agora você pode falar com a ${App.state.me.company?.trade_name || 'loja'} pelo nosso atendimento online: veja como está o seu conserto, horário e garantia a qualquer hora. ${url}`);
  const st = $('#hdset'); if (st) st.onclick = () => $$('#hdtabs .tabs button')[1]?.click();
  tabs($('#hdtabs'), ['Conversas', ...(isMgr ? ['Respostas automáticas'] : [])], (i, body) => (i === 0 ? hdChats(body, q.c) : hdConfig(body, d)), q.cfg && isMgr ? 1 : 0);
}, { auth: true, roles: ['owner', 'manager', 'seller', 'cashier', 'finance', 'stock'] });

async function hdChats(body, openId) {
  let cur = openId ? Number(openId) : null; let last = 0; let timer = null; let listTimer = null;
  mount(body, html`<div class="hd-wrap"><div class="hd-list" id="hdl"></div><div class="hd-chat" id="hdc"><div class="hd-empty">💬<p>Escolha uma conversa à esquerda.</p></div></div></div>`);
  const stop = () => { clearTimeout(timer); clearTimeout(listTimer); };
  const alive = () => document.body.contains(body);
  const loadList = async () => {
    if (!alive()) return stop();
    const rows = await GET('/store/helpdesk/chats').catch(() => null);
    if (rows) mount($('#hdl', body), rows.length ? html`${rows.map((r) => html`<button class="hd-it ${Number(r.id) === cur ? 'on' : ''} ${r.status}" data-id="${r.id}">
        <div class="row space"><b>${r.name}</b><small class="muted">${hdTime(r.last_msg_at)}</small></div>
        <div class="row space"><span class="small muted hd-last">${r.last_body || ''}</span>${r.unread && r.status !== 'bot' ? html`<span class="hd-n">${r.unread}</span>` : ''}</div>
        <div>${hdBadge(r.status)}${r.resolved_by_bot ? html` <span class="badge green">resolvido pelo robô</span>` : ''}</div></button>`)}`
      : html`<p class="muted small" style="padding:12px">Nenhuma conversa ainda. Envie o link do atendimento para os seus clientes.</p>`);
    $$('[data-id]', body).forEach((b) => b.onclick = () => openChat(Number(b.dataset.id)));
    listTimer = setTimeout(loadList, 8000);
  };
  const openChat = async (id) => {
    cur = id; last = 0; clearTimeout(timer);
    $$('.hd-it', body).forEach((b) => b.classList.toggle('on', Number(b.dataset.id) === id));
    const c = await GET('/store/helpdesk/chats/' + id);
    const box = $('#hdc', body);
    box.classList.add('show');
    mount(box, html`<div class="hd-head"><button class="iconbtn hd-back" title="Voltar">‹</button><div class="grow"><b>${c.name}</b><div class="small muted">📱 ${c.phone}${c.customer ? html` · cliente cadastrado` : ''}</div></div>
        <span id="hdbg">${hdBadge(c.status)}</span><button class="btn ghost sm" id="hdwa2">💬 WhatsApp</button>${c.status !== 'closed' ? html`<button class="btn ghost sm" id="hdclose">Encerrar</button>` : ''}</div>
      ${c.orders.length ? html`<div class="hd-os">${c.orders.map((o) => html`<button class="chip-btn" data-os="${o.id}">🛠️ OS nº ${o.number} · ${o.title} · ${SO_ST?.[o.status]?.[0] || o.status}</button>`)}</div>` : ''}
      <div class="hd-msgs" id="hdm"></div>
      <form class="hd-in" id="hdf"><input id="hdt" placeholder="${c.status === 'bot' ? 'Escreva para assumir a conversa do robô' : 'Escreva a resposta'}" autocomplete="off" maxlength="2000"><button class="btn green">Enviar</button></form>`);
    $('.hd-back', box).onclick = () => box.classList.remove('show');
    $('#hdwa2', box).onclick = () => openWa(c.phone, `Olá, ${firstName(c.name)}!`);
    const cl = $('#hdclose', box); if (cl) cl.onclick = () => guard(async () => { await POST(`/store/helpdesk/chats/${id}/close`, {}); toast('Atendimento encerrado', 'ok'); openChat(id); clearTimeout(listTimer); loadList(); });
    $$('[data-os]', box).forEach((b) => b.onclick = () => guard(async () => { const s = (await GET('/store/service-orders?kind=os&status=delivered')).staff; soOpen(b.dataset.os, s, () => {}); }));
    $('#hdf', box).onsubmit = (e) => { e.preventDefault(); const i = $('#hdt', box); const v = i.value.trim(); if (!v) return; i.value = ''; guard(async () => { await POST(`/store/helpdesk/chats/${id}/messages`, { body: v }); mount($('#hdbg', box), hdBadge('open')); $('#hdt', box).placeholder = 'Escreva a resposta'; await pull(); clearTimeout(listTimer); loadList(); }); };
    const pull = async () => {
      if (!alive() || cur !== id) return;
      const x = await GET(`/store/helpdesk/chats/${id}?after=${last}`).catch(() => null);
      if (!x) return;
      const m = $('#hdm', box); if (!m) return;
      x.messages.forEach((g) => { last = Math.max(last, g.id); const el = document.createElement('div'); el.className = 'hd-m ' + g.sender; el.innerHTML = toHtml(html`${g.sender === 'bot' ? html`<span class="who">🤖 Robô</span>` : g.sender === 'staff' ? html`<span class="who">${g.agent || 'Atendente'}</span>` : ''}${g.body}<small>${hdTime(g.created_at)}</small>`); m.appendChild(el); });
      if (x.messages.length) m.scrollTop = m.scrollHeight;
    };
    await pull();
    const loop = async () => { await pull(); if (alive() && cur === id) timer = setTimeout(loop, 4000); };
    timer = setTimeout(loop, 4000);
    $('#hdt', box).focus();
  };
  await loadList();
  if (cur) openChat(cur);
}

function hdConfig(body, d) {
  const s = d.settings;
  const faqText = (s.faq || []).map((f) => `${f.q}\n${f.a}`).join('\n\n');
  mount(body, html`<form class="card form" id="hdcf" style="max-width:860px">
    <label class="f c12 row" style="gap:8px"><input type="checkbox" name="enabled" ${s.enabled ? raw('checked') : ''}> <b>Atendimento online ligado</b></label>
    <label class="f c6">Endereço do link<input name="slug" required value="${d.slug || d.suggested_slug}"><span class="small muted">${location.origin}/atendimento/<b>${d.slug || d.suggested_slug}</b></span></label>
    <label class="f c6">Horário de atendimento<input name="hours" value="${s.hours}" placeholder="Seg a sex das 9h às 18h, sáb das 9h às 13h"></label>
    <label class="f c12">Endereço da loja<input name="address" value="${s.address}" placeholder="Rua, número, bairro, cidade"></label>
    <label class="f c12">Mensagem de boas-vindas<textarea name="greeting" rows="2" required>${s.greeting}</textarea></label>
    <label class="f c12">Texto da garantia<textarea name="warranty" rows="2">${s.warranty}</textarea></label>
    <label class="f c12">Mensagem ao chamar o atendente<textarea name="handoff" rows="2" required>${s.handoff}</textarea></label>
    <label class="f c12">Dúvidas frequentes<textarea name="faq" rows="10" placeholder="Pergunta na primeira linha&#10;Resposta na linha de baixo&#10;&#10;(deixe uma linha em branco entre uma dúvida e outra)">${faqText}</textarea>
      <span class="small muted">Uma pergunta por bloco: a pergunta na primeira linha e a resposta embaixo. Separe os blocos com uma linha em branco. O robô procura a dúvida mais parecida com o que o cliente escreveu.</span></label>
    <label class="f c12 row" style="gap:8px"><input type="checkbox" name="ai" ${s.ai ? raw('checked') : ''} ${d.ai_available ? '' : raw('disabled')}> Usar inteligência artificial para entender perguntas escritas de outro jeito ${d.ai_available ? '' : html`<span class="small muted">(precisa da chave da Anthropic nas integrações do administrador)</span>`}</label>
    <p class="c12 small muted">O robô também responde sozinho: <b>como está o conserto</b> (pelo WhatsApp do cliente), <b>horário e endereço</b> e <b>garantia</b>. Orçamentos, reclamações e o que ele não entender vão para um atendente, com aviso no celular da loja.</p>
    <div class="c12 row"><button class="btn green">Salvar</button></div></form>`);
  $('#hdcf', body).onsubmit = (e) => {
    e.preventDefault(); const f = e.target;
    const faq = f.faq.value.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean).map((b) => { const [q, ...a] = b.split('\n'); return { q: q.trim(), a: a.join('\n').trim() }; }).filter((x) => x.q && x.a);
    guard(async () => {
      const r = await PUT('/store/helpdesk', { slug: f.slug.value, settings: { enabled: f.enabled.checked, greeting: f.greeting.value, hours: f.hours.value, address: f.address.value, warranty: f.warranty.value, handoff: f.handoff.value, ai: f.ai.checked, faq } });
      toast(`Salvo. ${faq.length} dúvida(s) frequente(s).`, 'ok');
      go('/loja/atendimento?cfg=1&v=' + Date.now()); void r;
    });
  };
}
