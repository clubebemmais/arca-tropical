/* Painel administrativo: metricas do SaaS, leads e funil, cobranca, suporte, comunicados e saude do sistema */
'use strict';
const waOpen = (phone, text) => { let d = String(phone || '').replace(/\D/g, ''); if (d.length === 10 || d.length === 11) d = '55' + d; const w = window.open(`https://wa.me/${d}?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); if (!w) toast('Permita pop-ups para abrir o WhatsApp', 'err'); };
const monthLabel = (m) => { const [y, mo] = m.split('-'); return new Date(Number(y), Number(mo) - 1, 15).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('.', ''); };

// ---------------- METRICAS DO SAAS ----------------
route('/master/metricas', async () => {
  const page = layout('Métricas do SaaS');
  const d = await GET('/master/metrics');
  const last = d.months[d.months.length - 1] || {}, prev = d.months[d.months.length - 2] || {};
  mount(page, html`<div class="dash">
    <div class="dash-top">${[['Receita recorrente (MRR)', fmt.money(d.mrr), `ARR ${fmt.money(d.arr)}`, 'g1'], ['Assinantes pagantes', d.paying, `${d.trials} em teste grátis`, 'g2'],
      ['Ticket médio (ARPU)', fmt.money(d.arpu), 'por assinante / mês', 'g3'], ['Conversão do teste', fmt.pct(d.trial_conversion.pct), `${d.trial_conversion.converted} de ${d.trial_conversion.trials} (90 dias)`, 'g4']]
      .map(([k, v, s, c]) => html`<div class="dash-big ${c}"><div class="k">${k}</div><div class="v">${v}</div><div class="s"><span class="tr">${s}</span></div></div>`)}</div>
    <div class="dash-mini">${[['Cancelamento mensal', fmt.pct(d.churn_monthly_pct), 'média dos últimos 90 dias', 'red', '📉'], ['Valor do cliente (LTV)', d.ltv != null ? fmt.money(d.ltv) : '—', 'ARPU ÷ cancelamento', 'green', '💎'],
      ['Cancelamentos no mês', d.month_cancelled, '', 'amber', '🚪'], ['Inadimplência', fmt.money(d.overdue.amount), `${d.overdue.n} cobrança(s) vencida(s)`, 'red', '⏰'], ['Demonstrações (30 dias)', d.demos.d30, `${d.demos.live} ativa(s) agora`, 'blue', '🎈']]
      .map(([k, v, s, col, ic]) => html`<div class="dash-kpi ${col}"><span class="ic">${ic}</span><div><div class="k">${k}</div><div class="v">${v}</div>${s ? html`<div class="small muted">${s}</div>` : ''}</div></div>`)}</div>
    <div class="dash-grid"><div class="dash-card"><div class="dash-h"><h3>Receita confirmada por mês</h3><span class="small muted">${prev.revenue ? `${last.revenue >= prev.revenue ? '▲' : '▼'} ${fmt.pct(Math.abs((last.revenue - prev.revenue) / prev.revenue * 100))} vs mês anterior` : ''}</span></div><div class="dash-chart"><canvas id="rev"></canvas></div></div>
      <div class="dash-card"><div class="dash-h"><h3>Por plano</h3></div><div id="plans"></div></div></div>
    <div class="dash-grid"><div class="dash-card"><div class="dash-h"><h3>Novos clientes × cancelamentos</h3></div><div class="dash-chart"><canvas id="mov"></canvas></div></div>
      <div class="dash-card"><div class="dash-h"><h3>Clientes pagantes</h3><span class="small muted">com pagamento confirmado no mês ou no anterior</span></div><div class="dash-chart"><canvas id="pay"></canvas></div></div></div>
    <p class="small muted">Lojas de demonstração não entram nas métricas. MRR considera assinaturas ativas, em vencimento ou em atraso, com o valor normalizado por mês (trimestral ÷ 3, anual ÷ 12…).</p></div>`);
  const labels = d.months.map((m) => monthLabel(m.month));
  if (window.Chart) {
    App.charts.push(new Chart($('#rev'), { type: 'bar', data: { labels, datasets: [{ label: 'Receita', data: d.months.map((m) => Number(m.revenue)), backgroundColor: '#13a36e', borderRadius: 7 }] }, options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ' ' + fmt.money(c.parsed.y) } } }, scales: { y: { beginAtZero: true, ticks: { callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR') } }, x: { grid: { display: false } } } } }));
    App.charts.push(new Chart($('#mov'), { type: 'bar', data: { labels, datasets: [{ label: 'Novos', data: d.months.map((m) => m.signups), backgroundColor: '#1d4373', borderRadius: 6 }, { label: 'Cancelamentos', data: d.months.map((m) => m.cancellations), backgroundColor: '#d64545', borderRadius: 6 }] }, options: { maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false } } } } }));
    App.charts.push(new Chart($('#pay'), { type: 'line', data: { labels, datasets: [{ label: 'Pagantes', data: d.months.map((m) => m.payers), borderColor: '#13a36e', backgroundColor: '#13a36e22', fill: true, tension: .35 }] }, options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false } } } } }));
  }
  const maxMrr = Math.max(1, ...d.by_plan.map((p) => Number(p.mrr)));
  mount($('#plans'), d.by_plan.map((p) => html`<div class="dash-bar"><div class="grow"><div class="row space"><b>${p.plan}</b><span class="small muted">${p.subscribers} assinante(s) · ticket ${fmt.money(p.ticket)}</span></div>
    <div class="track"><div class="fill go" style="--w:${Math.max(3, Number(p.mrr) / maxMrr * 100)}%"></div></div><div class="small muted">MRR ${fmt.money(p.mrr)}</div></div></div>`));
}, M);

// ---------------- LEADS E FUNIL ----------------
const LEAD_ST = { new: ['Novo', 'amber'], contacted: ['Contatado', ''], negotiating: ['Negociando', 'amber'], won: ['Ganho', 'green'], lost: ['Perdido', 'gray'] };
const LEAD_SRC = { contact: 'Formulário de contato', whatsapp: 'WhatsApp do site', reseller: 'Candidato a revendedor', segment: 'Página de segmento', demo: 'Demonstração' };
const STAGE = { signed: ['Só cadastrou', 'gray'], using: ['Cadastrou produtos', 'amber'], selling: ['Já vende', ''], paid: ['Pagante', 'green'] };
const funnelMsg = (r) => {
  const n = (r.owner_name || r.trade_name).split(' ')[0];
  if (r.stage === 'signed') return `Olá, ${n}! Aqui é da ARCA TROPICAL. Vi que você criou sua conta para a ${r.trade_name}. Posso te ajudar a cadastrar os produtos e fazer a primeira venda? Leva poucos minutos.`;
  if (r.stage === 'using') return `Olá, ${n}! Vi que você já cadastrou produtos na ${r.trade_name}. Quer ajuda para abrir o caixa e fazer a primeira venda no PDV?`;
  if (r.stage === 'selling') return `Olá, ${n}! Que bom ver a ${r.trade_name} vendendo pelo ARCA! ${r.trial_days_left != null ? `Seu teste termina em ${Math.max(0, r.trial_days_left)} dia(s).` : ''} Quer ajuda para escolher o plano e manter tudo funcionando?`;
  return `Olá, ${n}! Tudo certo com a ${r.trade_name}? Estamos à disposição.`;
};
route('/master/leads', async (q) => {
  const page = layout('Leads e funil');
  const days = Number(q.d) || 60;
  const [f, leads] = await Promise.all([GET('/master/funnel?days=' + days), GET('/master/leads')]);
  const st = f.steps;
  const steps = [['Demonstrações', st.demos], ['Contatos (leads)', st.leads], ['Cadastraram', st.signed], ['Cadastraram produtos', st.using], ['Fizeram vendas', st.selling], ['Pagaram', st.paid]];
  const max = Math.max(1, ...steps.map((s) => s[1]));
  mount(page, html`<div class="row space" style="margin-bottom:12px"><div class="seg" id="per">${[30, 60, 90, 180].map((x) => html`<button data-d="${x}" class="${x === days ? 'on' : ''}">${x} dias</button>`)}</div></div>
    <div class="card"><h3>Funil dos últimos ${days} dias</h3><div class="funnel">${steps.map(([k, v], i) => html`<div class="fstep"><div class="fbar" style="--w:${Math.max(4, v / max * 100)}%"><span>${v}</span></div><div class="flabel">${k}${i >= 3 && steps[2][1] ? html` <span class="muted small">(${fmt.pct(v / steps[2][1] * 100)} dos cadastros)</span>` : ''}</div></div>`)}</div></div>
    <div class="card" id="tb"></div>`);
  $$('#per button').forEach((b) => b.onclick = () => go('/master/leads' + qs({ d: b.dataset.d })));
  const newCount = leads.filter((l) => l.status === 'new').length;
  tabs($('#tb'), [`Testes e cadastros (${f.companies.length})`, `Leads do site (${newCount} novo${newCount === 1 ? '' : 's'})`], (i, body) => {
    if (i === 0) dataTable(body, { rows: f.companies, empty: 'Nenhum cadastro no período.',
      columns: [{ key: 'trade_name', label: 'Empresa', fmt: (v, r) => html`<a href="#/master/empresa?id=${r.id}"><b>${v}</b></a><div class="small muted">${r.owner_name || ''} · ${r.phone || r.email || ''}</div>` },
        { key: 'created_at', label: 'Cadastro', fmt: fmt.date }, { key: 'stage', label: 'Etapa', fmt: (v) => html`<span class="badge ${STAGE[v][1]}">${STAGE[v][0]}</span>` },
        { key: 'products', label: 'Produtos', num: true }, { key: 'sales', label: 'Vendas', num: true },
        { key: 'trial_days_left', label: 'Teste', fmt: (v, r) => (r.subscription_status === 'trial' ? html`<span class="${v <= 3 ? 'txt-red' : ''}">${v > 0 ? `${v} dia(s)` : 'termina hoje'}</span>` : badge(r.subscription_status || '—')) },
        { key: 'last_seen', label: 'Último acesso', fmt: (v, r) => html`${v ? ago(v) : 'nunca'}${r.stalled ? html` <span class="badge red">parado</span>` : ''}` }],
      actions: (r) => [{ label: 'WhatsApp', cls: 'wa sm', show: Boolean(r.phone), onClick: () => waOpen(r.phone, funnelMsg(r)) }] });
    if (i === 1) dataTable(body, { rows: leads, empty: 'Nenhum lead ainda. Eles chegam pelo WhatsApp do site, pelas páginas de segmento e pelo formulário de contato.',
      columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'name', label: 'Contato', fmt: (v, r) => html`<b>${v}</b><div class="small muted">${[r.phone, r.email, r.company].filter(Boolean).join(' · ')}</div>` },
        { key: 'source', label: 'Origem', fmt: (v, r) => html`${LEAD_SRC[v] || v}${r.segment ? html`<div class="small muted">${r.segment}</div>` : ''}` }, { key: 'message', label: 'Mensagem', fmt: (v) => html`<span class="small">${(v || '').slice(0, 120)}</span>` },
        { key: 'status', label: 'Situação', fmt: (v) => html`<span class="badge ${LEAD_ST[v][1]}">${LEAD_ST[v][0]}</span>` }],
      actions: (l) => [{ label: 'WhatsApp', cls: 'wa sm', show: Boolean(l.phone), onClick: () => guard(async () => { waOpen(l.phone, `Olá, ${l.name.split(' ')[0]}! Aqui é da ARCA TROPICAL SISTEMAS PRO. Recebemos seu contato pelo site — como posso te ajudar?`); if (l.status === 'new') { await PUT('/master/leads/' + l.id, { status: 'contacted' }); l.status = 'contacted'; } }) },
        { label: 'Atualizar', onClick: () => openForm({ title: l.name, size: 'sm', fields: [{ name: 'status', label: 'Situação', type: 'select', empty: false, options: Object.entries(LEAD_ST).map(([k, v]) => [k, v[0]]) }, { name: 'notes', label: 'Anotações', type: 'textarea' }], values: l,
          onSubmit: async (v) => { await PUT('/master/leads/' + l.id, v); toast('Lead atualizado', 'ok'); renderRoute(); } }) }] });
  }, q.t === 'leads' ? 1 : 0);
}, M);

// ---------------- COBRANCA ----------------
const STAGE_NAMES = { before3: '3 dias antes', due: 'no vencimento', late1: '1 dia de atraso', late3: '3 dias de atraso', late7: '7 dias de atraso', manual: 'manual' };
route('/master/cobranca', async () => {
  const page = layout('Cobrança automática');
  const d = await GET('/master/dunning');
  const late = d.rows.filter((r) => r.days_late > 0), soon = d.rows.filter((r) => r.days_late <= 0);
  mount(page, html`${d.smtp ? '' : html`<div class="banner warn">O e-mail de envio ainda não está configurado: os lembretes automáticos ficam registrados, mas só serão entregues depois que o SMTP for configurado em Configurações → Integrações. Enquanto isso, use o botão de WhatsApp.</div>`}
    <div class="card"><h3>Como funciona</h3><p class="small muted">Todos os dias o sistema envia por e-mail ao proprietário um lembrete com o link de pagamento (Pix, boleto ou cartão pelo Mercado Pago, quando configurado) nestas etapas: ${d.stages.map((s) => STAGE_NAMES[s.key]).join(' · ')}. Cada etapa é enviada uma única vez. Após ${d.grace_days} dias de atraso a loja passa para somente leitura, sem perder dados. O WhatsApp abre com a mensagem e o link prontos para você enviar.</p></div>
    ${kpis([{ k: 'Em atraso', v: fmt.money(late.reduce((t, r) => t + r.amount, 0)), cls: 'red' }, { k: 'Cobranças em atraso', v: late.length, cls: 'red' }, { k: 'Vencem em até 7 dias', v: fmt.money(soon.reduce((t, r) => t + r.amount, 0)), cls: 'amber' }, { k: 'Lembretes enviados', v: d.rows.reduce((t, r) => t + r.reminders.length, 0) }])}
    <div class="card" id="t"></div>`);
  dataTable($('#t'), { rows: d.rows, empty: 'Nenhuma cobrança em atraso ou vencendo nos próximos 7 dias. 🎉',
    columns: [{ key: 'trade_name', label: 'Cliente', fmt: (v, r) => html`<a href="#/master/empresa?id=${r.company_id}"><b>${v}</b></a><div class="small muted">${r.plan} · ${r.email || 'sem e-mail'}${r.phone ? ' · ' + r.phone : ''}</div>` },
      { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'due_date', label: 'Vencimento', fmt: fmt.date },
      { key: 'days_late', label: 'Situação', fmt: (v) => (v > 0 ? html`<span class="badge red">${v} dia(s) de atraso</span>` : v === 0 ? html`<span class="badge amber">vence hoje</span>` : html`<span class="badge">em ${-v} dia(s)</span>`) },
      { key: 'reminders', label: 'Lembretes', fmt: (v) => (v.length ? html`<span class="small">${v.slice(0, 3).map((x) => `${x.channel === 'whatsapp' ? 'WhatsApp' : 'e-mail'} ${STAGE_NAMES[x.stage] || x.stage} (${fmt.date(x.sent_at)})${x.channel === 'email' && !x.delivered ? ' – pendente' : ''}`).join(' · ')}</span>` : html`<span class="muted small">nenhum</span>`) }],
    actions: (r) => [{ label: 'WhatsApp', cls: 'wa sm', show: Boolean(r.phone), onClick: () => guard(async () => { const x = await GET(`/master/dunning/${r.id}/whatsapp`); waOpen(x.phone, x.text); }) },
      { label: 'Enviar e-mail', onClick: () => guard(async () => { const x = await POST(`/master/dunning/${r.id}/send`); toast(x.sent ? (x.delivered ? `Lembrete enviado para ${x.to}` : 'Lembrete registrado; entrega aguarda o SMTP') : x.reason, x.sent ? 'ok' : 'err'); renderRoute(); }) }] });
}, M);

// ---------------- SUPORTE E CHAMADOS ----------------
const TK_ST = { open: ['Aguardando suporte', 'red'], answered: ['Respondido', 'green'], waiting: ['Aguardando cliente', 'amber'], closed: ['Fechado', 'gray'] };
const TK_CAT = { duvida: 'Dúvida', problema: 'Problema', financeiro: 'Financeiro', sugestao: 'Sugestão', outro: 'Outro' };
const TK_PRI = { baixa: ['Baixa', 'gray'], normal: ['Normal', ''], alta: ['Alta', 'amber'], urgente: ['Urgente', 'red'] };
function ticketThread(t, { admin }) {
  return html`<div class="tk-thread">${t.messages.map((m) => html`<div class="tk-msg ${m.from_admin ? 'adm' : 'cli'}"><div class="tk-meta"><b>${m.from_admin ? (admin ? `Suporte · ${m.author || ''}` : 'Suporte ARCA') : m.author || 'Cliente'}</b> · ${fmt.dt(m.created_at)}</div><div class="tk-body">${m.body}</div></div>`)}</div>`;
}
async function adminTicket(id) {
  const t = await GET('/master/tickets/' + id);
  const m = modal({ title: `Chamado #${t.id} · ${t.subject}`, size: 'lg', footer: true, body: html`<div class="row space small muted" style="margin-bottom:10px"><span><a href="#/master/empresa?id=${t.company_id}">${t.company}</a> · ${t.opened_by_name || ''} ${t.opened_by_email ? '· ' + t.opened_by_email : ''}</span>
      <span>${TK_CAT[t.category]} · <span class="badge ${TK_PRI[t.priority][1]}">${TK_PRI[t.priority][0]}</span> · <span class="badge ${TK_ST[t.status][1]}">${TK_ST[t.status][0]}</span></span></div>
    <div class="row" style="gap:8px;margin-bottom:8px;flex-wrap:wrap">${axSla(t)}<span class="small muted">Responsável:</span><select id="tas"><option value="">— ninguém —</option></select></div>
    ${ticketThread(t, { admin: true })}<form class="form" id="rp"><label class="f c12"><span class="row space">Resposta <button type="button" class="linkbtn" id="tcan">⚡ Respostas prontas</button></span><textarea name="body" rows="4" required placeholder="Escreva a resposta para o cliente…"></textarea></label></form>` });
  $('#tcan', m.body).onclick = () => guard(() => axCannedPicker($('#rp textarea', m.body), t));
  { const hb = document.createElement('div'); $('#rp', m.body).before(hb); if (typeof axHelpSuggest === 'function') axHelpSuggest(t.id, hb, $('#rp textarea', m.body)); }
  GET('/master/team').then((team) => { const sel = $('#tas', m.body); if (!sel) return; mount(sel, html`<option value="">— ninguém —</option>${team.map((u) => html`<option value="${u.id}" ${String(u.id) === String(t.assigned_to) ? raw('selected') : ''}>${u.name}</option>`)}`);
    sel.onchange = () => guard(async () => { await POST(`/master/tickets/${t.id}/assign`, { user_id: sel.value ? Number(sel.value) : null }); toast('Responsável atualizado', 'ok'); }); }).catch(() => {});
  mount(m.footer, html`${t.phone ? html`<button class="btn wa" id="tw">WhatsApp</button>` : ''}<button class="btn ghost" id="tv">👁️ Ver como cliente</button><div class="grow"></div>
    ${t.status !== 'closed' ? html`<button class="btn ghost" id="tc">Fechar sem responder</button>` : ''}<button class="btn ghost" id="sendc">Responder e fechar</button><button class="btn green" id="send">Responder</button>`);
  const send = (close) => guard(async () => { const b = $('#rp textarea', m.body).value.trim(); if (!b) return toast('Escreva a resposta', 'err'); await POST(`/master/tickets/${t.id}/messages`, { body: b, close }); m.close(); toast('Resposta enviada', 'ok'); renderRoute(); });
  $('#send', m.footer).onclick = () => send(false); $('#sendc', m.footer).onclick = () => send(true);
  const tc = $('#tc', m.footer); if (tc) tc.onclick = () => guard(async () => { await POST(`/master/tickets/${t.id}/status`, { status: 'closed' }); m.close(); renderRoute(); });
  const tw = $('#tw', m.footer); if (tw) tw.onclick = () => waOpen(t.phone, `Olá! Aqui é do suporte ARCA, sobre o chamado #${t.id} (${t.subject}).`);
  $('#tv', m.footer).onclick = () => guard(async () => { await POST(`/master/companies/${t.company_id}/impersonate`, { reason: `Chamado #${t.id}` }); App.state.me = null; sessionStorage.setItem('arca_imp_back', '/master/suporte'); m.close(); go('/loja'); });
}
route('/master/suporte', async (q) => {
  const page = layout('Suporte e chamados');
  const [tickets, notes, st] = await Promise.all([GET('/master/tickets'), GET('/master/notifications'), GET('/master/support-stats')]);
  const open = tickets.filter((t) => t.status === 'open').length;
  const mine = App.state.me.user.id;
  mount(page, html`${kpis([{ k: 'Aguardando suporte', v: open, cls: open ? 'red' : 'green' }, { k: 'Fora do prazo agora', v: st.late_now, cls: st.late_now ? 'red' : 'green' }, { k: 'Vencem em 2 horas', v: st.due_soon, cls: st.due_soon ? 'amber' : '' }, { k: '1ª resposta (média 30 dias)', v: st.avg_first_h != null ? `${String(st.avg_first_h).replace('.', ',')} h` : '—' }, { k: 'Respondidos no prazo', v: st.within_sla_pct != null ? `${st.within_sla_pct}%` : '—', cls: st.within_sla_pct != null && st.within_sla_pct < 80 ? 'amber' : 'green' }, { k: 'Aguardando cliente', v: tickets.filter((t) => ['answered', 'waiting'].includes(t.status)).length }])}<div class="card" id="tb"></div>`);
  if (q.id) guard(() => adminTicket(q.id));
  tabs($('#tb'), ['Chamados das lojas', 'Avisos e contatos'], (i, body) => {
    let tbl; if (i === 0) tbl = dataTable(body, { rows: tickets, onRow: (t) => guard(() => adminTicket(t.id)), empty: 'Nenhum chamado ainda.',
      toolbar: html`<button class="btn ghost sm" id="tmine">👤 Só os meus</button><button class="btn ghost sm" id="tcanm">⚡ Respostas prontas</button><button class="btn ghost sm" id="tslas">⏱ Prazos</button>`,
      columns: [{ key: 'id', label: '#' }, { key: 'subject', label: 'Assunto', fmt: (v, r) => html`<b>${v}</b><div class="small muted">${r.company} · ${r.opened_by_name || ''}${r.assigned_name ? ` · 👤 ${r.assigned_name}` : ''}</div>` }, { key: 'due_at', label: 'Prazo', fmt: (v, r) => axSla(r) }, { key: 'category', label: 'Tipo', fmt: (v) => TK_CAT[v] },
        { key: 'priority', label: 'Prioridade', fmt: (v) => html`<span class="badge ${TK_PRI[v][1]}">${TK_PRI[v][0]}</span>` }, { key: 'status', label: 'Situação', fmt: (v) => html`<span class="badge ${TK_ST[v][1]}">${TK_ST[v][0]}</span>` },
        { key: 'messages', label: 'Mensagens', num: true }, { key: 'updated_at', label: 'Atualizado', fmt: (v) => ago(v) }] });
    if (i === 0) {
      $('#tslas', body).onclick = () => guard(axSlaSettings);
      $('#tcanm', body).onclick = () => guard(() => axCannedPicker(document.createElement('textarea'), { id: '', company: '', opened_by_name: '' }));
      let onlyMine = false; $('#tmine', body).onclick = (e) => { onlyMine = !onlyMine; e.target.classList.toggle('green', onlyMine); const rows = onlyMine ? tickets.filter((t) => String(t.assigned_to) === String(mine)) : tickets; tbl.rows = rows; };
    }
    if (i === 1) dataTable(body, { rows: notes, columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'kind', label: 'Tipo', fmt: (v) => ({ contact: 'Contato', lead: 'Lead do site', ticket: 'Chamado', backup_failed: 'Falha de backup', health: 'Saúde do sistema', app_request: 'Aplicativo' }[v] || v) }, { key: 'title', label: 'Assunto' }, { key: 'body', label: 'Mensagem', fmt: (v) => html`<span class="small" style="white-space:pre-wrap">${v}</span>` }, { key: 'read_at', label: 'Lida', fmt: (v) => (v ? 'Sim' : html`<b>Não</b>`) }],
      actions: (n) => [{ label: 'Marcar lida', show: !n.read_at, onClick: () => guard(async () => { await POST(`/master/notifications/${n.id}/read`); renderRoute(); }) }] });
  }, q.t === 'avisos' ? 1 : 0);
}, M);

// ---------------- COMUNICADOS ----------------
route('/master/comunicados', async () => {
  const page = layout('Comunicados para as lojas');
  const [rows, plans] = await Promise.all([GET('/master/announcements'), GET('/master/plans')]);
  const now = Date.now();
  const live = (a) => a.active && new Date(a.starts_at) <= now && (!a.ends_at || new Date(a.ends_at) > now);
  const box = document.createElement('div'); box.className = 'card'; page.appendChild(box);
  const fields = [{ name: 'title', label: 'Título', required: true, col: 8 }, { name: 'level', label: 'Tipo', type: 'select', empty: false, options: [['info', '📣 Informativo'], ['success', '🎉 Novidade'], ['warning', '⚠️ Atenção / manutenção']], col: 4 },
    { name: 'body', label: 'Mensagem', type: 'textarea', required: true }, { name: 'link_url', label: 'Link "Saiba mais" (opcional)', col: 12 },
    { name: 'starts_at', label: 'Mostrar a partir de', type: 'datetime-local', col: 6 }, { name: 'ends_at', label: 'Mostrar até (opcional)', type: 'datetime-local', col: 6 },
    { name: 'plan_ids', label: 'Somente para os planos (nenhum marcado = todas as lojas)', type: 'checks', options: plans.map((p) => [String(p.id), p.name]) }, { name: 'active', label: 'Ativo', type: 'checkbox' }];
  const toLocal = (v) => (v ? new Date(new Date(v).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
  const body = (v) => ({ ...v, plan_ids: (v.plan_ids || []).map(Number), starts_at: v.starts_at ? new Date(v.starts_at).toISOString() : null, ends_at: v.ends_at ? new Date(v.ends_at).toISOString() : null, link_url: v.link_url || null });
  dataTable(box, { rows, empty: 'Nenhum comunicado. Use para avisar novidades, manutenções programadas ou mudanças de preço.',
    toolbar: html`<button class="btn green" id="new">${icon('plus')} Novo comunicado</button>`,
    columns: [{ key: 'title', label: 'Comunicado', fmt: (v, r) => html`<b>${v}</b><div class="small muted">${r.body.slice(0, 110)}</div>` }, { key: 'plan_names', label: 'Público', fmt: (v) => (v ? v.join(', ') : 'Todas as lojas') },
      { key: 'starts_at', label: 'Período', fmt: (v, r) => `${fmt.dt(v)}${r.ends_at ? ' até ' + fmt.dt(r.ends_at) : ''}` }, { key: 'active', label: 'Situação', fmt: (v, r) => (live(r) ? badge('active') : !v ? html`<span class="badge gray">Desativado</span>` : new Date(r.starts_at) > now ? html`<span class="badge amber">Agendado</span>` : html`<span class="badge gray">Encerrado</span>`) }],
    actions: (a) => [{ label: 'Editar', onClick: () => openForm({ title: 'Editar comunicado', fields, values: { ...a, plan_ids: a.plan_ids.map(String), starts_at: toLocal(a.starts_at), ends_at: toLocal(a.ends_at) }, onSubmit: async (v) => { await PUT('/master/announcements/' + a.id, body(v)); toast('Salvo', 'ok'); renderRoute(); } }) },
      { label: a.active ? 'Desativar' : 'Ativar', cls: a.active ? 'danger' : 'green', onClick: () => guard(async () => { await PUT('/master/announcements/' + a.id, { ...a, link_url: a.link_url || null, active: !a.active, starts_at: a.starts_at, ends_at: a.ends_at }); renderRoute(); }) }] });
  $('#new').onclick = () => openForm({ title: 'Novo comunicado', fields, values: { active: true, level: 'info' }, onSubmit: async (v) => { await POST('/master/announcements', body(v)); toast('Comunicado publicado', 'ok'); renderRoute(); } });
}, M);

// ---------------- SAUDE DO SISTEMA ----------------
const H_ST = { ok: ['Funcionando', 'green', '✓'], warn: ['Atenção', 'amber', '!'], error: ['Problema', 'red', '✕'], pending: ['Não configurado', 'gray', '–'] };
route('/master/saude', async (q) => {
  const page = layout('Saúde do sistema');
  mount(page, html`<div class="card"><div class="row space"><div><h2 style="margin:0" id="hs">Verificando…</h2><div class="small muted" id="ht"></div></div>
    <div class="row"><button class="btn ghost" id="deep">Testar e-mail e Mercado Pago agora</button><button class="btn green" id="rf">${icon('repeat')} Atualizar</button></div></div></div><div class="health" id="hl"></div>
    <p class="small muted">A verificação roda automaticamente a cada 10 minutos. Quando algo para, você recebe um aviso aqui no painel (Suporte → Avisos) e por e-mail, uma vez por dia por problema.</p>`);
  const d = await GET('/master/health' + (q.deep ? '?deep=1' : ''));
  $('#hs').textContent = d.status === 'ok' ? '✅ Tudo funcionando' : d.status === 'error' ? '⛔ Há problemas que precisam de atenção' : d.status === 'warn' ? '⚠️ Funcionando, com pontos de atenção' : 'ℹ️ Funcionando, com integrações pendentes';
  $('#ht').textContent = `Verificado em ${fmt.dt(d.checked_at)}${q.deep ? ' (teste completo)' : ''}`;
  mount($('#hl'), d.items.map((i) => html`<div class="hitem ${i.status}"><span class="hdot">${H_ST[i.status][2]}</span><div class="grow"><b>${i.name}</b><div class="small muted">${i.detail}</div></div><span class="badge ${H_ST[i.status][1]}">${H_ST[i.status][0]}</span></div>`));
  $('#rf').onclick = () => renderRoute();
  $('#deep').onclick = () => go('/master/saude?deep=1&t=' + Date.now());
}, M);
