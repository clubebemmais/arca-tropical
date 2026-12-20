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
