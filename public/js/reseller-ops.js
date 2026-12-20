/* Revendedor: contatos e negociacoes (CRM), agenda de implantacao, campanhas com premios, avisos, nota fiscal no saque e informe anual.
   Administracao: campanhas de revenda. */
'use strict';

const RPO_ST = { lead: ['Novo contato', '#5fb4e8'], contacted: ['Conversando', '#1d4373'], demo: ['Demonstração', '#7a5af8'], proposal: ['Proposta', '#c98a0b'], won: ['Fechou', '#13a36e'], lost: ['Perdido', '#8a97a8'] };
const RPO_METRIC = { new_paying: ['Novos clientes pagantes', (v) => fmt.num(v)], new_signups: ['Novos cadastros', (v) => fmt.num(v)], revenue: ['Faturamento dos seus clientes', (v) => fmt.money(v)] };
const RPO_KIND = { implantacao: '🛠️ Implantação', treinamento: '🎓 Treinamento', visita: '🚗 Visita', demonstracao: '🖥️ Demonstração', suporte: '💬 Suporte' };

// ---------------- CONTATOS E NEGOCIACOES ----------------
function rpoProspectForm(p, after) {
  const fields = [{ name: 'name', label: 'Loja / empresa', required: true }, { name: 'contact_name', label: 'Pessoa de contato', col: 6 }, { name: 'phone', label: 'WhatsApp / telefone', col: 6 }, { name: 'email', label: 'E-mail', type: 'email', col: 6 }, { name: 'city', label: 'Cidade', col: 6 },
    { name: 'segment', label: 'Ramo', placeholder: 'mercadinho, loja de roupas, oficina…' }, { name: 'next_action', label: 'Próximo passo', col: 6, placeholder: 'Ligar para mostrar o PDV' }, { name: 'next_action_at', label: 'Quando', type: 'datetime-local', col: 6 }, { name: 'notes', label: 'Anotações', type: 'textarea' }];
  openForm({ title: p ? p.name : 'Novo contato', fields, values: p ? { ...p, next_action_at: p.next_action_at ? soLocal(p.next_action_at) : '' } : {}, onSubmit: async (v) => {
    const body = { ...v, next_action_at: v.next_action_at ? new Date(v.next_action_at).toISOString() : null };
    if (p) await PUT('/reseller/prospects/' + p.id, body); else await POST('/reseller/prospects', body);
    toast('Salvo', 'ok'); after();
  } });
}
async function rpoProspectOpen(p, after) {
  const ev = await GET(`/reseller/prospects/${p.id}/events`);
  const m = modal({ title: p.name, size: 'lg', footer: true, body: html`<p class="muted">${[p.contact_name, p.phone, p.email, p.city, p.segment].filter(Boolean).join(' · ')}</p>
    <p><span class="badge" style="background:${RPO_ST[p.stage][1]};color:#fff">${RPO_ST[p.stage][0]}</span> ${p.next_action ? html`<span class="badge gray">📌 ${p.next_action}${p.next_action_at ? ' · ' + fmt.dt(p.next_action_at) : ''}</span>` : ''}</p>
    ${p.notes ? html`<p>${p.notes}</p>` : ''}
    <div class="sec">Mover para</div><div class="row wrap" style="gap:6px">${Object.entries(RPO_ST).filter(([k]) => k !== p.stage).map(([k, [l]]) => html`<button class="btn ghost sm" data-st="${k}">${l}</button>`)}</div>
    <div class="sec">Histórico</div><ul class="so-ev">${ev.map((e) => html`<li><b>${RPO_ST[e.stage]?.[0] || ''}</b> · ${fmt.dt(e.created_at)}${e.note ? html`<br><span class="muted">${e.note}</span>` : ''}</li>`)}</ul>` });
  mount(m.footer, html`${p.phone ? html`<button class="btn wa" id="pwa">WhatsApp</button>` : ''}<button class="btn ghost" id="pdm">🖥️ Mandar demonstração</button><button class="btn ghost" id="pag">📅 Agendar</button><button class="btn ghost" id="ped">Editar</button><div class="grow"></div><button class="linkbtn" id="pdel">apagar</button>`);
  const wa = $('#pwa', m.footer); if (wa) wa.onclick = () => waOpen(p.phone, `Olá${p.contact_name ? ', ' + firstName(p.contact_name) : ''}! Tudo bem? Aqui é ${firstName(App.state.me.user.name)}, do sistema ARCA PRO para a ${p.name}.`);
  $('#pdm', m.footer).onclick = () => { m.close(); location.hash = '#/revenda/demonstracoes'; };
  $('#pag', m.footer).onclick = () => { m.close(); rpoApptForm(null, { prospect_id: p.id, kind: 'demonstracao', title: `Demonstração · ${p.name}` }, after); };
  $('#ped', m.footer).onclick = () => { m.close(); rpoProspectForm(p, after); };
  $('#pdel', m.footer).onclick = () => guard(async () => { if (await confirmBox('Apagar este contato e o histórico?')) { await DEL('/reseller/prospects/' + p.id); m.close(); after(); } });
  $$('[data-st]', m.body).forEach((b) => b.onclick = () => {
    const st = b.dataset.st;
    const fields = st === 'lost' ? [{ name: 'lost_reason', label: 'Por que não fechou?', required: true }] : st === 'won' ? [{ name: 'note', label: 'Observação' }] : [{ name: 'note', label: 'Observação' }, { name: 'next_action', label: 'Próximo passo', col: 6 }, { name: 'next_action_at', label: 'Quando', type: 'datetime-local', col: 6 }];
    openForm({ title: `Mover para ${RPO_ST[st][0]}`, size: 'sm', fields, intro: st === 'won' ? html`<p class="small muted">Cadastre a loja pelo seu link ou em Clientes para a comissão entrar na sua carteira.</p>` : '', onSubmit: async (v) => {
      await POST(`/reseller/prospects/${p.id}/stage`, { stage: st, ...v, next_action_at: v.next_action_at ? new Date(v.next_action_at).toISOString() : null }); m.close(); toast('Atualizado', 'ok'); after();
    } });
  });
}
route('/revenda/contatos', async () => {
  const page = layout('Contatos e negociações');
  const d = await GET('/reseller/prospects');
  const now = Date.now();
  const open = d.rows.filter((r) => !['won', 'lost'].includes(r.stage));
  const late = open.filter((r) => r.next_action_at && new Date(r.next_action_at).getTime() < now).length;
  mount(page, html`${pgHero({ pill: '🤝 Negociações', title: 'Seus contatos, do primeiro papo ao fechamento', text: 'Anote cada loja que você abordou, marque o próximo passo e receba o lembrete no celular na hora certa.', actions: html`<button class="btn green" id="pn">+ Novo contato</button>`,
      stats: [['Em negociação', open.length], ['Próximos passos atrasados', late], ['Fecharam', d.rows.filter((r) => r.stage === 'won').length]] })}
    <div class="rpo-board">${['lead', 'contacted', 'demo', 'proposal', 'won', 'lost'].map((k) => { const list = d.rows.filter((r) => r.stage === k);
      return html`<div class="rpo-col"><h4><i style="background:${RPO_ST[k][1]}"></i>${RPO_ST[k][0]} <span>${list.length}</span></h4>${list.slice(0, 100).map((r) => { const lt = r.next_action_at && new Date(r.next_action_at).getTime() < now && !['won', 'lost'].includes(k);
        return html`<button class="rpo-card ${lt ? 'late' : ''}" data-p="${r.id}"><b>${r.name}</b>${r.contact_name || r.city ? html`<small>${[r.contact_name, r.city].filter(Boolean).join(' · ')}</small>` : ''}${r.next_action ? html`<em>📌 ${r.next_action}${r.next_action_at ? ' · ' + fmt.dt(r.next_action_at) : ''}</em>` : ''}${k === 'lost' && r.lost_reason ? html`<em>${r.lost_reason}</em>` : ''}</button>`; })}</div>`; })}</div>`);
  const re = () => renderRoute();
  $('#pn').onclick = () => rpoProspectForm(null, re);
  $$('[data-p]').forEach((b) => b.onclick = () => guard(() => rpoProspectOpen(d.rows.find((x) => String(x.id) === b.dataset.p), re)));
}, R);

// ---------------- AGENDA DE IMPLANTACAO ----------------
async function rpoApptForm(a, preset = {}, after) {
  const d = await GET('/reseller/appointments?days=1');
  const fields = [{ name: 'kind', label: 'Tipo', type: 'select', empty: false, col: 6, options: Object.entries(RPO_KIND) }, { name: 'starts_at', label: 'Data e hora', type: 'datetime-local', required: true, col: 6 },
    { name: 'title', label: 'Título', required: true }, { name: 'company_id', label: 'Cliente', type: 'select', col: 6, empty: '—', options: d.clients.map((c) => [c.id, c.trade_name]) }, { name: 'prospect_id', label: 'ou contato em negociação', type: 'select', col: 6, empty: '—', options: d.prospects.map((c) => [c.id, c.name]) },
    { name: 'duration_min', label: 'Duração (min)', type: 'number', col: 6 }, { name: 'place', label: 'Local ou link da chamada', col: 6 }, { name: 'notes', label: 'Anotações', type: 'textarea' }, ...(a ? [{ name: 'status', label: 'Situação', type: 'select', empty: false, options: [['scheduled', 'Agendado'], ['done', 'Feito'], ['cancelled', 'Cancelado']] }] : [])];
  openForm({ title: a ? 'Compromisso' : 'Novo compromisso', fields, values: a ? { ...a, starts_at: soLocal(a.starts_at) } : { kind: 'implantacao', duration_min: 60, ...preset }, onSubmit: async (v) => {
    const body = { ...v, starts_at: new Date(v.starts_at).toISOString(), company_id: v.company_id ? Number(v.company_id) : null, prospect_id: v.prospect_id ? Number(v.prospect_id) : null, duration_min: v.duration_min || 60 };
    if (a) await PUT('/reseller/appointments/' + a.id, body); else await POST('/reseller/appointments', body);
    toast('Agenda atualizada', 'ok'); after?.();
  } });
}
route('/revenda/agenda', async (q) => {
  const page = layout('Agenda de implantação');
  const from = q.d || today();
  const d = await GET(`/reseller/appointments?from=${from}&days=14`);
  const days = Array.from({ length: 14 }, (_, i) => { const x = new Date(from + 'T12:00:00'); x.setDate(x.getDate() + i); return localISO(x); });
  const re = () => renderRoute();
  mount(page, html`${pgHero({ pill: '📅 Agenda', title: 'Implantações, treinamentos e visitas', text: 'Organize as próximas duas semanas. Uma hora antes de cada compromisso chega o lembrete no seu celular.', actions: html`<button class="btn green" id="an">+ Novo compromisso</button>`,
      stats: [['Nas próximas 2 semanas', d.rows.filter((r) => r.status === 'scheduled').length], ['Implantações', d.rows.filter((r) => r.kind === 'implantacao' && r.status === 'scheduled').length]] })}
    <div class="row space so-nav"><button class="btn ghost sm" id="ap">◀ Anteriores</button><input type="date" id="ad" value="${from}"><button class="btn ghost sm" id="anx">Próximas ▶</button></div>
    <div class="rpo-agenda">${days.map((dd) => { const list = d.rows.filter((r) => localISO(new Date(r.starts_at)) === dd); if (!list.length) return '';
      return html`<div class="rpo-day"><h4>${new Date(dd + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}</h4>${list.map((r) => html`<div class="rpo-ap ${r.status}"><b>${soTime(r.starts_at)}</b><div class="grow"><div>${RPO_KIND[r.kind]} · ${r.title}</div><small class="muted">${[r.company || r.prospect, r.place, `${r.duration_min} min`].filter(Boolean).join(' · ')}</small></div>
        ${(r.company_phone || r.prospect_phone) && r.status === 'scheduled' ? html`<button class="btn wa sm" data-wa="${r.id}">Confirmar</button>` : ''}<button class="btn ghost sm" data-ed="${r.id}">Abrir</button></div>`)}</div>`; })}
    ${d.rows.length ? '' : html`<div class="pd-empty sm"><div>🗓️</div><p>Nada marcado nestas duas semanas.</p></div>`}</div>`);
  const go = (n) => { const x = new Date(from + 'T12:00:00'); x.setDate(x.getDate() + n); location.hash = '#/revenda/agenda?d=' + localISO(x); };
  $('#ap').onclick = () => go(-14); $('#anx').onclick = () => go(14); $('#ad').onchange = (e) => { if (e.target.value) location.hash = '#/revenda/agenda?d=' + e.target.value; };
  $('#an').onclick = () => rpoApptForm(null, {}, re);
  $$('[data-ed]').forEach((b) => b.onclick = () => rpoApptForm(d.rows.find((x) => String(x.id) === b.dataset.ed), {}, re));
  $$('[data-wa]').forEach((b) => b.onclick = () => { const r = d.rows.find((x) => String(x.id) === b.dataset.wa); const who = firstName(r.owner_name || r.contact_name || '');
    waOpen(r.company_phone || r.prospect_phone, `Olá${who ? ', ' + who : ''}! Confirmando nosso compromisso (${RPO_KIND[r.kind].slice(2).trim().toLowerCase()}) em ${fmt.dt(r.starts_at)}${r.place ? ' · ' + r.place : ''}. Pode ser?`); });
}, R);

// ---------------- CAMPANHAS ----------------
route('/revenda/campanhas', async () => {
  const page = layout('Campanhas e prêmios');
  const list = await GET('/reseller/campaigns');
  const t = today();
  mount(page, html`${pgHero({ pill: '🏆 Campanhas', title: 'Campanhas com prêmios', text: 'Veja as campanhas ativas, sua posição e quanto falta. O ranking é atualizado a cada pagamento ou cadastro.' })}
    ${list.length ? list.map((c) => { const [ml, mf] = RPO_METRIC[c.metric]; const live = c.ends_on >= t && c.starts_on <= t; const days = pgDays(c.ends_on);
      return html`<div class="card rpo-cp"><div class="row space"><div><h3 style="margin:0">${c.title}</h3><p class="small muted" style="margin:4px 0">${fmt.date(c.starts_on)} a ${fmt.date(c.ends_on)} · conta: <b>${ml}</b>${c.min_target ? ` · mínimo ${mf(c.min_target)}` : ''}</p></div>
        <span class="badge ${live ? 'green' : c.starts_on > t ? 'blue' : 'gray'}">${live ? (days === 0 ? 'termina hoje' : `faltam ${days} dia(s)`) : c.starts_on > t ? 'em breve' : 'encerrada'}</span></div>
        ${c.description ? html`<p>${c.description}</p>` : ''}
        ${c.prizes.length ? html`<div class="rpo-prizes">${c.prizes.map((p) => html`<span><b>${p.place}</b> ${p.prize}</span>`)}</div>` : ''}
        <div class="rpo-me"><div><small>Sua posição</small><b>${c.me.position ? c.me.position + 'º' : '—'}</b></div><div><small>Seu resultado</small><b>${mf(c.me.score)}</b></div>${c.min_target ? html`<div><small>Meta mínima</small><b>${c.me.reached ? '✓ atingida' : 'faltam ' + mf(Math.max(0, c.min_target - c.me.score))}</b></div>` : ''}</div>
        ${c.top.length ? html`<table class="mini"><tbody>${c.top.map((r) => html`<tr class="${r.me ? 'rpo-mine' : ''}"><td>${r.position}º</td><td>${r.name}${r.me ? ' (você)' : ''}</td><td class="num">${mf(r.score)}</td></tr>`)}</tbody></table>` : html`<p class="small muted">Ninguém pontuou ainda. Saia na frente!</p>`}</div>`; })
      : html`<div class="pd-empty sm"><div>🏆</div><p>Nenhuma campanha no momento. Quando a equipe ARCA lançar uma, você recebe o aviso no celular.</p></div>`}`);
}, RA);

// ---------------- AVISOS NO DASHBOARD ----------------
async function rpoNotices(page) {
  const list = await GET('/reseller/notifications');
  if (!list.length) return;
  const unread = list.filter((n) => !n.read_at).length;
  const box = document.createElement('div'); box.className = 'card';
  mount(box, html`<div class="row space"><h3 style="margin:0">🔔 Avisos ${unread ? html`<span class="badge red">${unread} novo(s)</span>` : ''}</h3>${unread ? html`<button class="linkbtn" id="rnr">marcar como lidos</button>` : ''}</div>
    <ul class="ap-list">${list.slice(0, 8).map((n) => html`<li class="${n.read_at ? 'muted' : ''}"><b>${n.title}</b>${n.body ? html`<br><span class="small">${n.body}</span>` : ''}<br><span class="small muted">${fmt.dt(n.created_at)}</span></li>`)}</ul>`);
  const anchor = $('.rp-top', page); if (anchor) anchor.after(box); else page.prepend(box);
  const r = $('#rnr', box); if (r) r.onclick = () => guard(async () => { await POST('/reseller/notifications/read'); renderRoute(); });
}

// ---------------- SAQUES: NOTA FISCAL E INFORME ANUAL ----------------
function rpoWithdrawExtras(page) {
  const y = new Date().getFullYear();
  const bar = document.createElement('div'); bar.className = 'card';
  mount(bar, html`<div class="row space"><div><h3 style="margin:0">📄 Informe anual de comissões</h3><p class="small muted" style="margin:4px 0">Resumo do ano por mês e por cliente, para o seu contador e o imposto de renda.</p></div>
    <div class="row" style="gap:6px"><select id="ry">${[y, y - 1, y - 2].map((x) => html`<option>${x}</option>`)}</select><button class="btn ghost" id="rv">Ver</button><button class="btn green" id="rx">Baixar planilha</button></div></div><div id="rvb"></div>`);
  page.appendChild(bar);
  $('#rx', bar).onclick = () => download(`/reseller/annual-report?year=${$('#ry', bar).value}&format=xlsx`);
  $('#rv', bar).onclick = () => guard(async () => { const d = await GET('/reseller/annual-report?year=' + $('#ry', bar).value);
    mount($('#rvb', bar), html`<table class="mini" style="margin-top:10px"><tbody><tr><td><b>Mês</b></td><td class="num"><b>Geradas</b></td><td class="num"><b>Estornos</b></td><td class="num"><b>Líquidas</b></td><td class="num"><b>Saques pagos</b></td></tr>
      ${d.months.filter((m) => m.gross || m.paid || m.reversed).map((m) => html`<tr><td>${m.label}</td><td class="num">${fmt.money(m.gross)}</td><td class="num">${fmt.money(m.reversed)}</td><td class="num">${fmt.money(m.net)}</td><td class="num">${fmt.money(m.paid)}</td></tr>`)}
      <tr><td><b>Total</b></td><td class="num"><b>${fmt.money(d.totals.gross)}</b></td><td class="num">${fmt.money(d.totals.reversed)}</td><td class="num"><b>${fmt.money(d.totals.net)}</b></td><td class="num"><b>${fmt.money(d.totals.paid)}</b></td></tr></tbody></table>`); });
  page.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wnf]'); if (!b) return; e.stopPropagation();
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.pdf,.xml,image/jpeg,image/png';
    inp.onchange = () => guard(async () => { const f = inp.files[0]; if (!f) return; if (f.size > 5 * 1024 * 1024) throw new Error('Arquivo maior que 5 MB');
      const number = (prompt('Número da nota fiscal (opcional):') || '').trim();
      await api('POST', `/reseller/withdrawals/${b.dataset.wnf}/invoice?number=${encodeURIComponent(number)}`, f, { raw: true, type: f.type || 'application/octet-stream' }); toast('Nota anexada', 'ok'); renderRoute(); });
    inp.click();
  });
}

// ---------------- ADMINISTRACAO: CAMPANHAS DE REVENDA ----------------
function axCampaignForm(c, after) {
  const prizes = (c?.prizes || []).map((p) => `${p.place} ${p.prize}`).join('\n');
  openForm({ title: c ? 'Editar campanha' : 'Nova campanha', fields: [{ name: 'title', label: 'Nome da campanha', required: true }, { name: 'metric', label: 'O que conta', type: 'select', empty: false, options: Object.entries(RPO_METRIC).map(([k, [l]]) => [k, l]) },
    { name: 'starts_on', label: 'Início', type: 'date', required: true, col: 6 }, { name: 'ends_on', label: 'Fim', type: 'date', required: true, col: 6 }, { name: 'min_target', label: 'Mínimo para ganhar (0 = sem mínimo)', type: 'number', col: 6 },
    { name: 'audience', label: 'Quem participa', type: 'select', empty: false, col: 6, options: [['all', 'Revendedores e contadores'], ['reseller', 'Só revendedores'], ['accountant', 'Só contadores']] },
    { name: 'prizes', label: 'Prêmios (um por linha: "1º Viagem para…")', type: 'textarea', placeholder: '1º R$ 1.000 em Pix\n2º Celular\n3º R$ 300 em Pix' }, { name: 'description', label: 'Regras e descrição', type: 'textarea' }, { name: 'active', label: 'Ativa (visível para os parceiros)', type: 'checkbox' }],
  values: c ? { ...c, prizes } : { metric: 'new_paying', starts_on: today(), audience: 'all', active: true, min_target: 0 }, onSubmit: async (v) => {
    const body = { ...v, min_target: Number(v.min_target) || 0, description: v.description || null, prizes: String(v.prizes || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^(\S+)\s+(.+)$/); return m ? { place: m[1], prize: m[2] } : { place: '•', prize: l }; }) };
    if (c) await PUT('/master/reseller-campaigns/' + c.id, body); else await POST('/master/reseller-campaigns', body);
    toast(c ? 'Campanha salva' : 'Campanha lançada: os parceiros foram avisados', 'ok'); after();
  } });
}
route('/master/campanhas', async () => {
  const page = layout('Campanhas de revenda');
  const list = await GET('/master/reseller-campaigns');
  const t = today();
  mount(page, html`${pgHero({ pill: '🏆 Campanhas', title: 'Campanhas e prêmios para parceiros', text: 'Lance uma campanha e todos os parceiros recebem o aviso no celular. O ranking é calculado ao vivo pelos pagamentos e cadastros reais.', actions: html`<button class="btn green" id="cn">+ Nova campanha</button>` })}
    ${list.map((c) => html`<div class="card"><div class="row space"><div><h3 style="margin:0">${c.title} ${c.active ? '' : html`<span class="badge gray">inativa</span>`}</h3><p class="small muted" style="margin:4px 0">${fmt.date(c.starts_on)} a ${fmt.date(c.ends_on)} · ${RPO_METRIC[c.metric][0]}${Number(c.min_target) ? ` · mínimo ${RPO_METRIC[c.metric][1](c.min_target)}` : ''}</p></div>
      <div class="row" style="gap:6px"><button class="btn ghost sm" data-ce="${c.id}">Editar</button>${c.ends_on < t && !c.winners ? html`<button class="btn green sm" data-cc="${c.id}">Encerrar e premiar</button>` : ''}</div></div>
      ${c.prizes.length ? html`<div class="rpo-prizes">${c.prizes.map((p) => html`<span><b>${p.place}</b> ${p.prize}</span>`)}</div>` : ''}
      ${c.winners ? html`<p><b>Vencedores:</b> ${c.winners.length ? c.winners.map((w) => `${w.place} ${w.name} (${w.prize})`).join(' · ') : 'ninguém atingiu o mínimo'}</p>` : ''}
      ${c.ranking.length ? html`<table class="mini"><tbody>${c.ranking.map((r) => html`<tr><td>${r.position}º</td><td>${r.name}</td><td class="num">${RPO_METRIC[c.metric][1](r.score)}</td><td>${r.reached ? '' : html`<span class="small muted">abaixo do mínimo</span>`}</td></tr>`)}</tbody></table>` : html`<p class="small muted">Ninguém pontuou ainda.</p>`}</div>`)}
    ${list.length ? '' : html`<div class="pd-empty sm"><div>🏆</div><p>Nenhuma campanha criada.</p></div>`}`);
  const re = () => renderRoute();
  $('#cn').onclick = () => axCampaignForm(null, re);
  $$('[data-ce]').forEach((b) => b.onclick = () => axCampaignForm(list.find((x) => String(x.id) === b.dataset.ce), re));
  $$('[data-cc]').forEach((b) => b.onclick = () => guard(async () => { if (!(await confirmBox('Encerrar e registrar os vencedores? Eles serão avisados.', { danger: false }))) return; const r = await POST(`/master/reseller-campaigns/${b.dataset.cc}/close`); toast(`${r.winners.length} vencedor(es) avisado(s)`, 'ok'); re(); }));
}, M);
