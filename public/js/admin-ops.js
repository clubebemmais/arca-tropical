/* Painel administrativo: tarefas, uso por funcao, previsao, seguranca e NFS-e. */
'use strict';

const axFull = () => (App.state.me.user.admin_profile || 'full') === 'full';

// ---------------- TAREFAS ----------------
async function axTaskForm(t, team, after, preset = {}) {
  const companies = await GET('/master/companies').catch(() => []);
  const fields = [{ name: 'title', label: 'Tarefa', required: true, placeholder: 'Ligar para o cliente sobre a renovação' }, { name: 'due_at', label: 'Quando', type: 'datetime-local', col: 6 },
    { name: 'assigned_to', label: 'Responsável', type: 'select', col: 6, empty: '— eu mesmo —', options: team.map((u) => [u.id, u.name]) },
    { name: 'company_id', label: 'Cliente (opcional)', type: 'select', empty: '— nenhum —', options: (companies.rows || companies).map((c) => [c.id, c.trade_name]) }, { name: 'notes', label: 'Detalhes', type: 'textarea' }];
  const v = t ? { ...t, due_at: t.due_at ? soLocal(t.due_at) : '' } : { assigned_to: '', ...preset };
  openForm({ title: t ? 'Editar tarefa' : 'Nova tarefa', fields, values: v, onSubmit: async (x) => {
    const body = { title: x.title, notes: x.notes || null, due_at: x.due_at ? new Date(x.due_at).toISOString() : null, assigned_to: x.assigned_to ? Number(x.assigned_to) : null, company_id: x.company_id ? Number(x.company_id) : null };
    if (t) await PUT('/master/tasks/' + t.id, body); else await POST('/master/tasks', body);
    toast('Tarefa salva', 'ok'); after?.();
  } });
}
route('/master/tarefas', async (q) => {
  const page = layout('Tarefas da equipe');
  const view = q.v || 'mine';
  const d = await GET('/master/tasks?view=' + view);
  const now = Date.now();
  mount(page, html`${pgHero({ pill: '✅ Tarefas', title: 'Tarefas e lembretes da equipe', text: 'Combine quem faz o quê. No horário marcado, o responsável recebe o aviso no painel e no celular.', actions: html`<button class="btn green" id="tkn">+ Nova tarefa</button>`,
      stats: [['Minhas abertas', d.counts.mine], ['Todas abertas', d.counts.all], ['Atrasadas', d.counts.late]] })}
    ${pgChips('tkv', [['mine', 'Minhas'], ['all', 'Toda a equipe'], ['done', 'Concluídas']], view)}<div class="ax-tasks" id="tkl"></div>`);
  pgBindChips('tkv', (k) => { location.hash = '#/master/tarefas?v=' + k; });
  $('#tkn').onclick = () => axTaskForm(null, d.team, renderRoute);
  mount($('#tkl'), d.rows.length ? html`${d.rows.map((t) => { const late = t.status === 'open' && t.due_at && new Date(t.due_at).getTime() < now;
    return html`<div class="ax-task ${t.status} ${late ? 'late' : ''}"><input type="checkbox" data-done="${t.id}" ${t.status === 'done' ? raw('checked') : ''} aria-label="Concluída">
      <div class="grow"><b>${t.title}</b>${t.notes ? html`<p class="small muted">${t.notes}</p>` : ''}<div class="small muted">${t.due_at ? html`<span class="${late ? 'ptneg' : ''}">⏰ ${fmt.dt(t.due_at)}</span> · ` : ''}👤 ${t.assigned_name || t.created_by_name}${t.company ? html` · <a href="#/master/empresa?id=${t.company_id}">🏪 ${t.company}</a>` : ''}</div></div>
      <button class="linkbtn" data-ed="${t.id}">editar</button><button class="linkbtn" data-del="${t.id}">apagar</button></div>`; })}`
    : html`<div class="pd-empty sm"><div>🎉</div><p>Nenhuma tarefa aqui.</p></div>`);
  $$('[data-done]').forEach((c) => c.onchange = () => guard(async () => { await POST(`/master/tasks/${c.dataset.done}/done`, { done: c.checked }); toast(c.checked ? 'Concluída' : 'Reaberta', 'ok'); renderRoute(); }));
  $$('[data-ed]').forEach((b) => b.onclick = () => axTaskForm(d.rows.find((x) => String(x.id) === b.dataset.ed), d.team, renderRoute));
  $$('[data-del]').forEach((b) => b.onclick = () => guard(async () => { if (await confirmBox('Apagar esta tarefa?')) { await DEL('/master/tasks/' + b.dataset.del); renderRoute(); } }));
}, M);

// ---------------- USO POR FUNCAO ----------------
route('/master/uso', async (q) => {
  const page = layout('Uso por função');
  const days = Number(q.d || 30);
  const d = await GET('/master/usage?days=' + days);
  mount(page, html`${pgHero({ pill: '📊 Uso', title: 'O que os clientes realmente usam', text: `Clientes ativos (sem contas de demonstração) que usaram cada função nos últimos ${days} dias. Clique numa função para ver quem ainda não usa e oferecer ajuda.`, stats: [['Clientes ativos', d.active_companies]] })}
    ${pgChips('uvd', [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias']], String(days))}
    <div class="card"><div class="ax-usage">${d.rows.map((r) => html`<button class="ax-urow" data-uk="${r.key}"><span class="grow">${r.label}</span><span class="ax-ubar"><i style="width:${Math.min(100, r.pct)}%"></i></span><b>${fmt.num(r.pct)}%</b><small class="muted">${r.companies} cliente(s) · ${fmt.num(r.events)} registro(s)</small></button>`)}</div></div>`);
  pgBindChips('uvd', (k) => { location.hash = '#/master/uso?d=' + k; });
  $$('[data-uk]').forEach((b) => b.onclick = () => guard(async () => {
    const r = d.rows.find((x) => x.key === b.dataset.uk);
    const list = await GET(`/master/usage/${r.key}/non-users?days=${days}`);
    const m = modal({ title: `Ainda não usam: ${r.label} (${list.length})`, size: 'lg' });
    dataTable(m.body, { rows: list, empty: 'Todos os clientes ativos já usam. 🎉', columns: [{ key: 'trade_name', label: 'Cliente', fmt: (v, x) => html`<a href="#/master/empresa?id=${x.id}">${v}</a>` }, { key: 'plan', label: 'Plano' }, { key: 'email', label: 'E-mail' }],
      actions: (x) => [{ label: 'WhatsApp', cls: 'wa sm', show: !!x.phone, onClick: () => waOpen(x.phone, `Olá! Aqui é da equipe ARCA PRO. Vimos que vocês ainda não usam ${r.label.toLowerCase()} no sistema. Podemos mostrar em 5 minutos como funciona?`) }] });
  }));
}, M);

// ---------------- PREVISAO ----------------
route('/master/previsao', async () => {
  const page = layout('Previsão do próximo mês');
  const d = await GET('/master/forecast');
  mount(page, html`${pgHero({ pill: '🔮 Previsão', title: `Previsão de ${ptMonthLabel(d.month)}`, text: d.note,
      stats: [['Receita recorrente (MRR)', fmt.money(d.mrr)], ['Faturas previstas', fmt.money(d.gross)], ['Recebimento esperado', fmt.money(d.expected)], ['Em risco', fmt.money(d.at_risk)]] })}
    <div class="kpis">${[['Comissões novas (estimativa)', fmt.money(d.commissions_new)], ['Comissões a liberar até o fim do mês', fmt.money(d.commissions_to_pay)], ['Resultado esperado (após comissões novas)', fmt.money(d.net)], ['Testes grátis terminando', d.trials_ending]].map(([k, v]) => html`<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`)}</div>
    <div class="card"><h3>Faturas do mês, por risco</h3><div id="fct"></div></div>`);
  dataTable($('#fct'), { rows: d.items, empty: 'Nenhuma fatura prevista para o próximo mês.', columns: [{ key: 'trade_name', label: 'Cliente', fmt: (v, r) => html`<a href="#/master/empresa?id=${r.company_id}">${v}</a><br><small class="muted">${r.plan}</small>` },
    { key: 'source', label: 'Origem' }, { key: 'due', label: 'Vencimento', fmt: fmt.date }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money },
    { key: 'risk', label: 'Risco de não pagar', num: true, fmt: (v) => html`<span class="badge ${v >= 50 ? 'red' : v >= 20 ? 'amber' : 'green'}">${v}%</span>` }] });
}, M);

// ---------------- SEGURANCA ----------------
route('/master/seguranca', async () => {
  const page = layout('Segurança');
  if (!axFull()) { mount(page, html`<div class="empty">Apenas administradores com acesso total.</div>`); return; }
  const d = await GET('/master/security');
  const ROLES = [['owner', 'Proprietários das lojas'], ['manager', 'Gerentes'], ['finance', 'Financeiro das lojas'], ['staff', 'Caixas, vendedores e estoquistas'], ['reseller', 'Revendedores'], ['accountant', 'Contadores']];
  const no = Object.fromEntries(d.no2fa.map((r) => [r.k, r]));
  mount(page, html`${pgHero({ pill: '🛡️ Segurança', title: 'Proteção das contas', text: 'Exija a verificação em duas etapas por perfil e avise cada pessoa quando a conta dela for acessada de um aparelho novo. Administradores sempre precisam da verificação.' })}
    <div class="grid2"><div class="card"><h3>Verificação em duas etapas obrigatória</h3><p class="small muted">Quem ainda não tem é levado para ativar no próximo acesso: pelo aplicativo de código ou cadastrando a digital/rosto do aparelho. Nenhum dado é bloqueado ou apagado.</p>
      <form id="secf">${ROLES.map(([k, l]) => html`<label class="ax-sw"><input type="checkbox" name="${k}" ${d.policy.require_2fa[k] ? raw('checked') : ''}> <span class="grow">${l}</span><small class="muted">${no[k] ? `${no[k].without} de ${no[k].total} ainda sem verificação` : 'nenhum usuário'}</small></label>`)}
      <label class="ax-sw"><input type="checkbox" name="new_device_alert" ${d.policy.new_device_alert ? raw('checked') : ''}> <span class="grow">Avisar por e-mail, no sino e no celular quando houver acesso de aparelho novo</span></label>
      <button class="btn green" style="margin-top:10px">Salvar</button></form></div>
      <div class="card"><h3>Tentativas suspeitas (24h)</h3>${d.fails.length ? html`<table class="mini"><tbody>${d.fails.map((f) => html`<tr><td>${f.ip}</td><td class="num">${f.n} falha(s)</td><td class="small muted">${fmt.dt(f.last)}</td></tr>`)}</tbody></table>` : html`<p class="small muted">Nenhum IP com 5 ou mais falhas nas últimas 24 horas.</p>`}
        <h3 style="margin-top:16px">Aparelhos novos (7 dias)</h3>${d.devices.length ? html`<table class="mini"><tbody>${d.devices.map((x) => html`<tr><td>${x.email}</td><td>${x.label}</td><td class="small muted">${x.ip} · ${fmt.dt(x.first_seen)}</td></tr>`)}</tbody></table>` : html`<p class="small muted">Nenhum.</p>`}</div></div>
    <div class="card"><h3>Acessos recusados e eventos (7 dias)</h3><div id="secl"></div></div>`);
  dataTable($('#secl'), { rows: d.recent, columns: [{ key: 'created_at', label: 'Quando', fmt: fmt.dt }, { key: 'email', label: 'E-mail' }, { key: 'success', label: 'Resultado', fmt: (v) => (v ? html`<span class="badge green">ok</span>` : html`<span class="badge red">recusado</span>`) }, { key: 'reason', label: 'Motivo' }, { key: 'ip', label: 'IP' }] });
  $('#secf').onsubmit = (e) => { e.preventDefault(); guard(async () => { const f = e.target; await PUT('/master/security', { require_2fa: Object.fromEntries(ROLES.map(([k]) => [k, f[k].checked])), new_device_alert: f.new_device_alert.checked }); toast('Política de segurança salva', 'ok'); }); };
}, M);

// ---------------- NFS-e ----------------
const NF_ST = { pending: ['Na fila', 'gray'], processing: ['Na prefeitura', 'amber'], authorized: ['Autorizada', 'green'], error: ['Erro', 'red'], cancelled: ['Cancelada', 'gray'] };
route('/master/nfse', async () => {
  const page = layout('NFS-e das mensalidades');
  const d = await GET('/master/nfse');
  const s = d.settings;
  mount(page, html`${pgHero({ pill: '🧾 NFS-e', title: 'Nota fiscal de serviço das mensalidades', text: 'Com a emissão ligada, cada mensalidade paga gera a NFS-e para o lojista pelo emissor Focus NFe. O lojista vê a nota em Minha assinatura.',
      stats: [['Situação', s.enabled ? (d.missing.length ? 'Incompleta' : 'Ligada') : 'Desligada'], ['Ambiente', s.environment === 'producao' ? 'Produção' : 'Homologação (teste)'], ['Autorizadas', d.invoices.filter((x) => x.status === 'authorized').length], ['Com erro', d.invoices.filter((x) => x.status === 'error').length]] })}
    ${d.missing.length ? html`<div class="banner warn">Para ligar a emissão, falta: <b>${d.missing.join(', ')}</b>. Contrate o emissor em focusnfe.com.br e confira os códigos da prefeitura com o seu contador.</div>` : ''}
    <div class="grid2"><div class="card"><h3>Configuração</h3><form class="form" id="nff">
      <label class="ax-sw c12"><input type="checkbox" name="enabled" ${s.enabled ? raw('checked') : ''}> <span class="grow"><b>Emitir NFS-e automaticamente</b> para mensalidades pagas a partir de agora</span></label>
      <label class="f c6">Ambiente<select name="environment"><option value="homologacao">Homologação (teste, sem valor fiscal)</option><option value="producao" ${s.environment === 'producao' ? raw('selected') : ''}>Produção</option></select></label>
      <label class="f c6">Token do emissor ${s.has_token ? html`<span class="badge green">salvo</span>` : ''}<input name="token" type="password" autocomplete="off" placeholder="${s.has_token ? 'deixe em branco para manter' : 'token da Focus NFe'}"></label>
      <label class="f c6">CNPJ do prestador (sua empresa)<input name="cnpj" value="${s.cnpj || ''}"></label><label class="f c6">Inscrição municipal<input name="inscricao_municipal" value="${s.inscricao_municipal || ''}"></label>
      <label class="f c4">Código IBGE do município<input name="codigo_municipio" value="${s.codigo_municipio || ''}" placeholder="7 dígitos"></label><label class="f c4">Item da lista de serviço<input name="item_lista_servico" value="${s.item_lista_servico || ''}" placeholder="ex.: 1.05"></label><label class="f c4">Alíquota do ISS (%)<input name="aliquota" type="number" step="0.01" value="${s.aliquota ?? 0}"></label>
      <label class="f c12">Código tributário do município (se a prefeitura exigir)<input name="codigo_tributario_municipio" value="${s.codigo_tributario_municipio || ''}"></label>
      <label class="f c12">Descrição do serviço<textarea name="discriminacao" rows="2">${s.discriminacao || ''}</textarea><span class="small muted">Use {plano}, {referencia} e {cliente}.</span></label>
      <div class="c12"><button class="btn green">Salvar</button> ${s.enabled ? html`<button type="button" class="btn ghost" id="nfrun">Emitir pendentes agora</button>` : ''}</div></form></div>
      <div class="card"><h3>Como funciona</h3><ol class="small"><li>Contrate o emissor Focus NFe e cadastre sua empresa lá (certificado digital A1 e login da prefeitura).</li><li>Peça ao contador o item da lista de serviço, a alíquota do ISS e o código tributário do município.</li><li>Teste em <b>Homologação</b>: as notas saem sem valor fiscal.</li><li>Passe para <b>Produção</b>. Só mensalidades pagas depois de ligar geram nota. O valor é só a parte do plano (parcelas de crédito não entram).</li></ol></div></div>
    <div class="card"><h3>Notas emitidas</h3><div id="nfl"></div></div>`);
  dataTable($('#nfl'), { rows: d.invoices, empty: 'Nenhuma nota ainda.', columns: [{ key: 'created_at', label: 'Data', fmt: fmt.date }, { key: 'trade_name', label: 'Cliente' }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'number', label: 'Número' },
    { key: 'status', label: 'Situação', fmt: (v, r) => html`<span class="badge ${NF_ST[v][1]}">${NF_ST[v][0]}</span>${r.error ? html`<br><small class="ptneg">${r.error}</small>` : ''}${r.environment === 'homologacao' ? html` <small class="muted">teste</small>` : ''}` }],
    actions: (r) => [{ label: 'PDF', show: !!r.pdf_url, onClick: () => window.open(r.pdf_url, '_blank', 'noopener') }, { label: r.status === 'processing' ? 'Consultar' : 'Reenviar', show: ['error', 'processing'].includes(r.status), onClick: () => guard(async () => { const x = await POST(`/master/nfse/${r.id}/retry`); toast(NF_ST[x.status][0], x.status === 'error' ? 'err' : 'ok'); renderRoute(); }) },
      { label: 'Cancelar', cls: 'danger', show: r.status === 'authorized' && axFull(), onClick: () => openForm({ title: 'Cancelar NFS-e', size: 'sm', fields: [{ name: 'reason', label: 'Justificativa (mín. 15 caracteres)', type: 'textarea', required: true }], submitLabel: 'Cancelar nota', onSubmit: async (v) => { await POST(`/master/nfse/${r.id}/cancel`, v); toast('Pedido de cancelamento enviado', 'ok'); renderRoute(); } }) }] });
  $('#nff').onsubmit = (e) => { e.preventDefault(); guard(async () => { const f = e.target; await PUT('/master/nfse', { enabled: f.enabled.checked, environment: f.environment.value, token: f.token.value.trim(), cnpj: f.cnpj.value.trim(), inscricao_municipal: f.inscricao_municipal.value.trim(), codigo_municipio: f.codigo_municipio.value.trim(), item_lista_servico: f.item_lista_servico.value.trim(), codigo_tributario_municipio: f.codigo_tributario_municipio.value.trim(), aliquota: Number(f.aliquota.value) || 0, discriminacao: f.discriminacao.value.trim() }); toast('Salvo', 'ok'); renderRoute(); }); };
  const run = $('#nfrun'); if (run) run.onclick = () => guard(async () => { const r = await POST('/master/nfse/run'); toast(`${r.created} nota(s) enviada(s)`, 'ok'); renderRoute(); });
}, M);

// ---------------- Sugestao de artigos no chamado (admin) ----------------
async function axHelpSuggest(ticketId, container, textarea) {
  const list = await GET(`/master/tickets/${ticketId}/help`).catch(() => []);
  if (!list.length) return;
  mount(container, html`<div class="ax-help">💡 <b>Artigos que podem resolver:</b> ${list.map((a) => html`<span class="ax-hl"><a href="${a.url}" target="_blank" rel="noopener">${a.title}</a> <button type="button" class="linkbtn" data-ins="${a.url}" data-t="${a.title}">inserir na resposta</button></span>`)}</div>`);
  $$('[data-ins]', container).forEach((b) => b.onclick = () => { textarea.value = `${textarea.value ? textarea.value.trim() + '\n\n' : ''}Este passo a passo explica: ${b.dataset.t} – ${location.origin}${b.dataset.ins}`; textarea.focus(); });
}

// ---------------- ATENDIMENTO DO SITE: chat ao vivo e demonstracoes ----------------
const DB_ST = { scheduled: ['Agendada', 'blue'], done: ['Feita', 'green'], cancelled: ['Cancelada', 'gray'], no_show: ['Não compareceu', 'red'] };
route('/master/atendimento', async (q) => {
  const page = layout('Atendimento do site');
  const tab = Number(q.t || 0);
  mount(page, html`${pgHero({ pill: '💬 Atendimento', title: 'Chat do site e demonstrações', text: 'Converse ao vivo com quem está no site e acompanhe as demonstrações agendadas. Cada nova mensagem ou agendamento avisa a equipe no painel e no celular.' })}<div id="atb"></div>`);
  let stop = false; new MutationObserver((_, ob) => { if (!document.body.contains(page)) { stop = true; ob.disconnect(); } }).observe(document.body, { childList: true, subtree: true });
  tabs($('#atb'), ['💬 Conversas', '📅 Demonstrações', '⚙ Configurações'], async (i, body) => {
    history.replaceState(null, '', '#/master/atendimento?t=' + i);
    if (i === 0) {
      let st = 'open', cur = null, lastLen = -1;
      mount(body, html`<div class="at-wrap"><div class="at-list"><div class="row" style="gap:6px;margin-bottom:8px"><button class="btn sm on" data-s="open">Abertas</button><button class="btn ghost sm" data-s="closed">Encerradas</button></div><div id="atl"></div></div><div class="at-conv" id="atc"><div class="empty">Escolha uma conversa.</div></div></div>`);
      const list = async () => {
        const rows = await GET('/master/site-chats?status=' + st);
        mount($('#atl', body), rows.length ? html`${rows.map((r) => html`<button class="at-item ${cur === r.id ? 'on' : ''}" data-c="${r.id}"><b>${r.name}</b>${r.unread ? html` <span class="badge red">${r.unread}</span>` : ''}<small>${(r.last_body || '').slice(0, 70)}</small><em>${fmt.dt(r.last_msg_at)}</em></button>`)}` : html`<div class="empty small">Nenhuma conversa.</div>`);
        $$('[data-c]', body).forEach((b) => b.onclick = () => { cur = Number(b.dataset.c); lastLen = -1; conv(); list(); });
      };
      const conv = async () => {
        if (!cur) return;
        const c = await GET('/master/site-chats/' + cur);
        if (c.messages.length === lastLen) return; lastLen = c.messages.length;
        const phone = /@/.test(c.contact || '') ? null : c.contact;
        mount($('#atc', body), html`<div class="row space"><div><b>${c.name}</b> <span class="small muted">${c.contact || ''}${c.page ? ' · veio de ' + c.page : ''}</span></div><div class="row" style="gap:6px">${phone ? html`<button class="btn wa sm" id="atwa">WhatsApp</button>` : ''}${c.status === 'open' ? html`<button class="btn ghost sm" id="atx">Encerrar</button>` : ''}</div></div>
          <div class="at-msgs">${c.messages.map((m) => html`<div class="tk-msg ${m.from_admin ? 'adm' : 'cli'}"><div class="tk-meta"><b>${m.from_admin ? m.author || 'Equipe' : c.name}</b> · ${fmt.dt(m.created_at)}</div><div class="tk-body">${m.body}</div></div>`)}</div>
          <form class="row" id="atf" style="gap:6px"><input name="b" placeholder="Responder…" style="flex:1" autocomplete="off"><button class="btn green">Enviar</button></form>`);
        const ms = $('.at-msgs', body); ms.scrollTop = ms.scrollHeight;
        const wa = $('#atwa', body); if (wa) wa.onclick = () => waOpen(phone, `Olá, ${firstName(c.name)}! Aqui é ${firstName(App.state.me.user.name)}, da equipe ARCA PRO. Vi sua mensagem no site.`);
        const x = $('#atx', body); if (x) x.onclick = () => guard(async () => { await POST(`/master/site-chats/${c.id}/close`); cur = null; mount($('#atc', body), html`<div class="empty">Conversa encerrada.</div>`); list(); });
        $('#atf', body).onsubmit = (e) => { e.preventDefault(); const v = e.target.b.value.trim(); if (!v) return; guard(async () => { await POST(`/master/site-chats/${c.id}/messages`, { body: v }); e.target.b.value = ''; lastLen = -1; await conv(); list(); setTimeout(() => $('#atf input', body)?.focus(), 30); }); };
      };
      $$('[data-s]', body).forEach((b) => b.onclick = () => { st = b.dataset.s; $$('[data-s]', body).forEach((x) => { x.classList.toggle('on', x === b); x.classList.toggle('ghost', x !== b); }); list(); });
      await list();
      const tick = async () => { if (stop || !$('#atl', body)) return; await list().catch(() => {}); await conv().catch(() => {}); setTimeout(tick, 5000); };
      setTimeout(tick, 5000);
    }
    if (i === 1) {
      const [up, past] = await Promise.all([GET('/master/demo-bookings'), GET('/master/demo-bookings?past=1')]);
      mount(body, html`<h3>Próximas</h3><div id="dbu"></div><h3 style="margin-top:18px">Anteriores</h3><div id="dbp"></div>`);
      const cols = [{ key: 'starts_at', label: 'Quando', fmt: fmt.dt }, { key: 'name', label: 'Pessoa', fmt: (v, r) => html`<b>${v}</b><br><small class="muted">${[r.company, r.segment].filter(Boolean).join(' · ')}</small>` }, { key: 'phone', label: 'Contato', fmt: (v, r) => html`${v}${r.email ? html`<br><small>${r.email}</small>` : ''}` },
        { key: 'notes', label: 'Quer ver' }, { key: 'status', label: 'Situação', fmt: (v) => html`<span class="badge ${DB_ST[v][1]}">${DB_ST[v][0]}</span>` }];
      const acts = (r) => [{ label: 'WhatsApp', cls: 'wa sm', onClick: () => waOpen(r.phone, `Olá, ${firstName(r.name)}! Aqui é ${firstName(App.state.me.user.name)}, da equipe ARCA PRO. Confirmando nossa demonstração em ${fmt.dt(r.starts_at)}.${r.meeting_link ? ' Link: ' + r.meeting_link : ''}`) },
        { label: 'Atualizar', onClick: () => openForm({ title: 'Demonstração com ' + r.name, size: 'sm', fields: [{ name: 'status', label: 'Situação', type: 'select', empty: false, options: Object.entries(DB_ST).map(([k, [l]]) => [k, l]) }, { name: 'meeting_link', label: 'Link da chamada' }, { name: 'notes', label: 'Anotações', type: 'textarea' }], values: r, onSubmit: async (v) => { await PUT('/master/demo-bookings/' + r.id, v); toast('Salvo', 'ok'); renderRoute(); } }) }];
      dataTable($('#dbu', body), { rows: up, columns: cols, actions: acts, empty: 'Nenhuma demonstração agendada.' });
      dataTable($('#dbp', body), { rows: past, columns: cols, actions: acts, empty: 'Nenhuma ainda.' });
    }
    if (i === 2) {
      const s = await GET('/master/site-ops/settings');
      const WDN = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
      const daysBox = (name, sel) => html`<div class="row wrap" style="gap:8px">${WDN.map((n, k) => html`<label class="row" style="gap:4px"><input type="checkbox" name="${name}" value="${k}" ${sel.includes(k) ? raw('checked') : ''}>${n}</label>`)}</div>`;
      mount(body, html`<form class="grid2" id="aso"><div class="card"><h3>Agenda de demonstrações</h3><label class="ax-sw"><input type="checkbox" name="d_en" ${s.demo.enabled ? raw('checked') : ''}> <span class="grow">Agenda aberta no site (<a href="/agendar-demonstracao" target="_blank">ver página</a>)</span></label>
          <p class="small muted">Dias de atendimento</p>${daysBox('d_days', s.demo.days)}
          <div class="form" style="margin-top:8px"><label class="f c4">Das<input type="time" name="d_start" value="${s.demo.start}"></label><label class="f c4">Até<input type="time" name="d_end" value="${s.demo.end}"></label><label class="f c4">Duração<select name="d_min">${[15, 20, 30, 45, 60].map((m) => html`<option value="${m}" ${Number(s.demo.minutes) === m ? raw('selected') : ''}>${m} min</option>`)}</select></label>
          <label class="f c6">Antecedência mínima (horas)<input type="number" name="d_notice" value="${s.demo.min_notice_hours}"></label><label class="f c6">Agenda aberta por (dias)<input type="number" name="d_adv" value="${s.demo.advance_days}"></label>
          <label class="f c12">Link fixo da chamada (Meet, Zoom… opcional)<input name="d_link" value="${s.demo.meeting_link || ''}"></label></div></div>
        <div class="card"><h3>Chat do site</h3><label class="ax-sw"><input type="checkbox" name="c_en" ${s.chat.enabled ? raw('checked') : ''}> <span class="grow">Mostrar o botão de chat no site</span></label>
          <p class="small muted">Horário de atendimento (fora dele o chat recebe recados)</p>${daysBox('c_days', s.chat.hours.days)}
          <div class="form" style="margin-top:8px"><label class="f c6">Das<input type="time" name="c_start" value="${s.chat.hours.start}"></label><label class="f c6">Até<input type="time" name="c_end" value="${s.chat.hours.end}"></label>
          <label class="f c12">Saudação<input name="c_greet" value="${s.chat.greeting}"></label><label class="f c12">Mensagem fora do horário<input name="c_off" value="${s.chat.offline_text}"></label></div>
          <button class="btn green">Salvar</button></div></form>`);
      $('#aso', body).onsubmit = (e) => { e.preventDefault(); const f = e.target; const days = (n) => $$(`input[name=${n}]:checked`, f).map((x) => Number(x.value));
        guard(async () => { await PUT('/master/site-ops/settings', { demo: { enabled: f.d_en.checked, days: days('d_days'), start: f.d_start.value, end: f.d_end.value, minutes: Number(f.d_min.value), min_notice_hours: Number(f.d_notice.value), advance_days: Number(f.d_adv.value), meeting_link: f.d_link.value.trim() },
          chat: { enabled: f.c_en.checked, greeting: f.c_greet.value.trim(), offline_text: f.c_off.value.trim(), hours: { days: days('c_days'), start: f.c_start.value, end: f.c_end.value } } }); toast('Salvo', 'ok'); }); };
    }
  }, tab);
}, M);

// ---------------- CLIENTES POR RAMO ----------------
route('/master/ramos', async () => {
  const page = layout('Clientes por ramo');
  const d = await GET('/master/business-report');
  const top = [...d.rows].filter((r) => r.type !== 'none').sort((a, b) => b.mrr - a.mrr)[0];
  const best = [...d.rows].filter((r) => r.type !== 'none' && r.paying >= 3).sort((a, b) => a.churn_pct - b.churn_pct)[0];
  const max = Math.max(1, ...d.rows.map((r) => Number(r.mrr)));
  mount(page, html`${pgHero({ pill: '🏪 Ramos', title: 'Clientes por tipo de comércio', text: 'Quantos clientes cada ramo tem, quanto paga por mês, quantos cancelam e quanto usam o sistema. Use para decidir onde anunciar e o que melhorar primeiro.',
      stats: [['Receita mensal (MRR)', fmt.money(d.total_mrr)], ['Ramo que mais fatura', top ? `${top.icon} ${top.label}` : '—'], ['Menor cancelamento', best ? `${best.icon} ${best.label}` : '—']] })}
    <div class="card"><div class="biz-bars">${d.rows.filter((r) => Number(r.mrr) > 0).map((r) => html`<div><span>${r.icon} ${r.label}</span><div class="bar"><i style="width:${Math.max(2, Number(r.mrr) / max * 100)}%"></i></div><b>${fmt.money(r.mrr)}</b></div>`)}</div></div>
    <div class="card" id="rmt"></div>`);
  dataTable($('#rmt'), { rows: d.rows, search: false, onRow: (r) => go('/master/empresas' + qs({ tipo: r.type })),
    columns: [{ key: 'label', label: 'Ramo', fmt: (v, r) => `${r.icon} ${v}` }, { key: 'companies', label: 'Clientes', num: true }, { key: 'paying', label: 'Pagantes', num: true }, { key: 'trial', label: 'Em teste', num: true },
      { key: 'overdue', label: 'Em atraso', num: true }, { key: 'mrr', label: 'MRR', num: true, fmt: (v) => fmt.money(v) }, { key: 'new_30d', label: 'Novos (30 dias)', num: true }, { key: 'demos_30d', label: 'Demonstrações (30 dias)', num: true },
      { key: 'churn_pct', label: 'Cancelamento 90 dias', num: true, fmt: (v) => `${fmt.num(v)}%` }, { key: 'sales_30d_avg', label: 'Vendas/mês por loja', num: true, fmt: (v) => fmt.num(v) }] });
}, M);
