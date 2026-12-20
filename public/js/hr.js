/* Ponto eletronico (Meu ponto) e Departamento pessoal */
'use strict';
const hmFmt = (m) => { m = Math.round(Number(m) || 0); const s = m < 0 ? '-' : ''; m = Math.abs(m); return `${s}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const hmTxt = (m) => { m = Math.round(Math.abs(Number(m) || 0)); const h = Math.floor(m / 60), mm = m % 60; return h ? `${h}h${mm ? String(mm).padStart(2, '0') : ''}` : `${mm} min`; };
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WDL = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DAY_ST = { ok: ['No horário', 'green'], extra: ['Hora extra', 'blue'], debt: ['Horas a menos', 'amber'], absent: ['Falta', 'red'], incomplete: ['Marcação incompleta', 'red'], off: ['Folga semanal', 'gray'], note: ['', 'gray'], working: ['Em andamento', 'green'], pending: ['Aguardando', 'gray'], future: ['', ''] };
const NOTE_KINDS = [['abono', 'Abono (falta justificada)'], ['atestado', 'Atestado'], ['folga', 'Folga'], ['ferias', 'Férias'], ['feriado', 'Feriado']];
const REQ_ST = { pending: ['Aguardando análise', 'amber'], approved: ['Aprovado', 'green'], rejected: ['Recusado', 'red'], cancelled: ['Cancelado', 'gray'] };
const ptMonthLabel = (m) => new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const monthShift = (m, k) => { const d = new Date(`${m}-15T12:00:00`); d.setMonth(d.getMonth() + k); return localISO(d).slice(0, 7); };

function receiptHtmlPonto(r) {
  return html`<div class="pt-rec"><div class="pt-rec-h"><b>${r.legal_name || r.company}</b>${r.cnpj ? html`<br>CNPJ ${r.cnpj}` : ''}</div>
    <div class="pt-rec-t">COMPROVANTE DE REGISTRO DE PONTO</div>
    <div class="row space"><span>Colaborador</span><b>${r.employee}</b></div>${r.cpf ? html`<div class="row space"><span>CPF</span><b>${r.cpf}</b></div>` : ''}
    <div class="row space"><span>Data</span><b>${fmt.date(r.local.day)}</b></div><div class="row space"><span>Hora</span><b class="pt-rec-big">${r.local.hhmm}</b></div>
    <div class="row space"><span>NSR</span><b>${String(r.nsr).padStart(9, '0')}</b></div><div class="row space"><span>Origem</span><b>${{ self: 'Registro pelo colaborador', manual: 'Incluído pelo departamento pessoal', request: 'Pedido de ajuste aprovado' }[r.source]}</b></div>
    <div class="pt-rec-hash">Código de autenticidade<br>${r.hash.slice(0, 32)}<br>${r.hash.slice(32)}</div>
    ${r.voided ? html`<div class="banner err">Registro anulado: ${r.void_reason}</div>` : ''}
    <div class="small muted" style="text-align:center;margin-top:8px">Horário oficial do servidor (Brasília)</div></div>`;
}
async function showPontoReceipt(id) {
  const r = await GET(`/store/me/clock/${id}/receipt`);
  const m = modal({ title: '🧾 Comprovante de ponto', size: 'sm', footer: true, body: receiptHtmlPonto(r) });
  mount(m.footer, html`<button class="btn ghost" data-close>Fechar</button><button class="btn green" id="prc">🖨️ Imprimir</button>`);
  $('#prc', m.footer).onclick = () => printHtml(receiptHtmlPonto(r), '80');
}

function sheetTable(s, { edit = false } = {}) {
  const t = s.totals;
  const rows = s.days.filter((d) => d.status !== 'future');
  return html`<div class="pt-tot">
      <div><small>Horas trabalhadas</small><b>${hmTxt(t.worked)}</b></div><div><small>Horas previstas</small><b>${hmTxt(t.expected)}</b></div>
      <div class="${t.balance > 0 ? 'ptpos' : t.balance < 0 ? 'ptneg' : ''}"><small>Saldo do mês</small><b>${t.balance > 0 ? '+' : t.balance < 0 ? '−' : ''}${hmTxt(t.balance)}</b></div>
      <div><small>Dias trabalhados</small><b>${t.worked_days}</b></div><div class="${t.absences ? 'ptneg' : ''}"><small>Faltas</small><b>${t.absences}</b></div>
      <div class="${t.incomplete ? 'ptneg' : ''}"><small>Dias incompletos</small><b>${t.incomplete}</b></div><div><small>Atrasos</small><b>${t.late_days}${t.late_min ? html` <em>(${hmTxt(t.late_min)})</em>` : ''}</b></div></div>
    <div class="tablewrap"><table class="pt-sheet"><thead><tr><th>Dia</th><th>Marcações</th><th class="num">Trabalhadas</th><th class="num">Previstas</th><th class="num">Saldo</th><th>Situação</th>${edit ? html`<th></th>` : ''}</tr></thead><tbody>
    ${[...rows].reverse().map((d) => { const st = DAY_ST[d.status] || ['', '']; return html`<tr class="pt-${d.status}" data-day="${d.day}">
      <td class="nowrap"><b>${d.day.slice(8)}/${d.day.slice(5, 7)}</b> <span class="muted small">${WD[d.weekday]}</span></td>
      <td><div class="pt-marks">${d.marks.length ? d.marks.map((x) => html`<span class="pt-mk ${x.source !== 'self' ? 'man' : ''}" title="${x.label}${x.source !== 'self' ? ` · ${x.source === 'manual' ? 'incluída pelo DP' : 'pedido aprovado'}${x.note ? ': ' + x.note : ''}` : ''}" ${edit ? raw(`data-entry="${x.id}" data-hh="${x.hhmm}"`) : ''}>${x.hhmm}${x.source !== 'self' ? '*' : ''}</span>${x.lat != null && edit ? html`<a class="pt-loc" href="https://www.google.com/maps?q=${x.lat},${x.lng}" target="_blank" rel="noopener" title="Onde o ponto foi batido${x.acc ? ` (precisão de ${x.acc} m)` : ''}">📍</a>` : ''}`) : html`<span class="muted">—</span>`}</div></td>
      <td class="num">${d.marks.length ? hmFmt(d.worked) : '—'}</td><td class="num muted">${d.expected ? hmFmt(d.expected) : '—'}</td>
      <td class="num"><b class="${d.balance > 0 ? 'green-t' : d.balance < 0 ? 'red-t' : 'muted'}">${d.balance ? (d.balance > 0 ? '+' : '') + hmFmt(d.balance) : '—'}</b></td>
      <td>${d.note ? html`<span class="badge gray">${d.note.label}</span>${d.note.note ? html` <span class="small muted">${d.note.note}</span>` : ''}` : st[0] ? html`<span class="badge ${st[1]}">${st[0]}</span>` : ''}${d.late ? html` <span class="badge amber">atraso ${hmTxt(d.late)}</span>` : ''}</td>
      ${edit ? html`<td class="nowrap right"><button class="btn ghost sm" data-addm="${d.day}" title="Incluir marcação">＋ Marcação</button><button class="btn ghost sm" data-note="${d.day}" title="Abono, folga, atestado, férias">${d.note ? 'Ocorrência ✎' : 'Ocorrência'}</button></td>` : ''}</tr>`; })}
    </tbody></table></div>${rows.some((d) => d.marks.some((x) => x.source !== 'self')) ? html`<p class="small muted">* marcação incluída pelo departamento pessoal ou por pedido de ajuste aprovado.</p>` : ''}`;
}

// ---------------- MEU PONTO (todo funcionario) ----------------
route('/loja/ponto', async (q) => {
  const page = layout('Meu ponto');
  const d = await GET('/store/me/clock');
  const offset = new Date(d.server_time).getTime() - Date.now();
  const me = App.state.me.user;
  const steps = ['Entrada', 'Saída para intervalo', 'Volta do intervalo', 'Saída'];
  const workedToday = () => { let w = 0; const ms = d.marks.map((x) => new Date(x.at).getTime()); for (let i = 0; i + 1 < ms.length; i += 2) w += ms[i + 1] - ms[i]; if (ms.length % 2) w += Date.now() + offset - ms[ms.length - 1]; return w / 60000; };
  const working = d.marks.length % 2 === 1;
  mount(page, html`<div class="pg pt">
    <section class="pt-clock"><div class="pt-cl"><span class="cr-pill">⏱️ Meu ponto</span><div class="pt-hi">Olá, ${me.name.split(' ')[0]}!</div>
      <div class="pt-time" id="clk">--:--:--</div><div class="pt-date" id="cld"></div>
      <div class="pt-sub">${d.company} · horário oficial de Brasília</div></div>
      <div class="pt-cr">${d.enabled ? html`<button class="pt-btn ${working ? 'out' : ''}" id="hit"><span>${working ? '⏹' : '▶'}</span><b>Registrar</b><em>${d.next}</em></button>
        <div class="pt-today"><small>Trabalhado hoje</small><b id="wt">${hmFmt(workedToday())}</b>${d.expected_today ? html`<em>de ${hmFmt(d.expected_today)} previstas</em>` : html`<em>hoje é folga na sua jornada</em>`}</div>`
        : html`<div class="pt-off">🚫 O registro de ponto não está habilitado para o seu usuário.<br><small>Fale com o responsável pela loja.</small></div>`}</div></section>
    ${d.require_location ? html`<div class="banner warn small">📍 Esta loja registra a localização junto com o ponto. O navegador vai pedir permissão.</div>` : ''}
    <div class="grid2"><div class="card"><h3>Hoje, ${fmt.date(d.today)}</h3><div class="pt-steps">${[...steps, ...d.marks.slice(4).map((_, i) => (i % 2 ? 'Saída (extra)' : 'Entrada (extra)'))].map((l, i) => { const mk = d.marks[i]; return html`<div class="${mk ? 'done' : i === d.marks.length ? 'next' : ''}">
        <span>${mk ? '✓' : i + 1}</span><div><b>${l}</b><div class="small muted">${mk ? html`registrado às <b>${mk.hhmm}</b>` : i === d.marks.length ? 'próxima marcação' : '—'}</div></div>${mk ? html`<button class="btn ghost sm" data-rec="${mk.id}">Comprovante</button>` : ''}</div>`; })}</div></div>
      <div class="card"><h3>Últimos 7 dias</h3>${d.week.length ? html`<div class="pt-week">${d.week.map((w) => { const wd = new Date(`${w.day}T12:00:00`).getDay(); const exp = Number((d.schedule || {})[wd] ?? 0); return html`<div><span>${WD[wd]} ${w.day.slice(8)}/${w.day.slice(5, 7)}</span>${pgMeter(w.worked, Math.max(exp, w.worked, 1), exp && w.worked < exp - 10 ? 'amber' : 'green')}<b>${hmFmt(w.worked)}</b></div>`; })}</div>` : html`<p class="muted">Nenhum registro nos últimos 7 dias.</p>`}</div></div>
    <div class="card pg-card" id="tabs"></div></div>`);
  // relogio ao vivo
  const tick = () => { const el = $('#clk'); if (!el) return clearInterval(iv); const n = new Date(Date.now() + offset); el.textContent = n.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' }); $('#cld').textContent = n.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: 'numeric', month: 'long' }); const wt = $('#wt'); if (wt && working) wt.textContent = hmFmt(workedToday()); };
  const iv = setInterval(tick, 1000); tick();
  $$('[data-rec]').forEach((b) => b.onclick = () => guard(() => showPontoReceipt(b.dataset.rec)));
  const hit = $('#hit');
  if (hit) hit.onclick = () => guard(async () => {
    hit.disabled = true;
    try {
      let pos = null;
      if (d.require_location) {
        if (!navigator.geolocation) throw new Error('Este aparelho não informa a localização');
        pos = await new Promise((ok, ko) => navigator.geolocation.getCurrentPosition((p) => ok(p.coords), () => ko(new Error('Permita o acesso à localização para registrar o ponto')), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }));
      }
      if (!(await confirmBox(`Registrar ${d.next.toLowerCase()} agora, às ${new Date(Date.now() + offset).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}?`, { okLabel: `Registrar ${d.next}`, danger: false }))) return;
      const r = await POST('/store/me/clock', pos ? { lat: pos.latitude, lng: pos.longitude, accuracy: pos.accuracy } : {});
      try { navigator.vibrate?.(120); } catch { /* ok */ }
      toast(`${r.label} registrada às ${new Date(r.at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}`, 'ok');
      await renderRoute();
      await showPontoReceipt(r.id);
    } finally { hit.disabled = false; }
  });
  tabs($('#tabs'), ['📅 Minha folha do mês', `✍️ Pedidos de ajuste${d.requests.filter((r) => r.status === 'pending').length ? ` (${d.requests.filter((r) => r.status === 'pending').length})` : ''}`], async (i, body) => {
    if (i === 0) {
      let month = q.month || d.today.slice(0, 7);
      const draw = async () => {
        const s = await GET('/store/me/timesheet' + qs({ month }));
        mount(body, html`<div class="pt-mh"><button class="btn ghost sm" id="pm">‹</button><b>${ptMonthLabel(month)}</b><button class="btn ghost sm" id="nm" ${month >= d.today.slice(0, 7) ? raw('disabled') : ''}>›</button></div>${sheetTable(s)}`);
        $('#pm', body).onclick = () => { month = monthShift(month, -1); draw(); };
        $('#nm', body).onclick = () => { month = monthShift(month, 1); draw(); };
      };
      await draw();
    }
    if (i === 1) {
      mount(body, html`<div class="row space"><p class="small muted" style="margin:0">Esqueceu de bater o ponto? Peça a inclusão da marcação: o responsável analisa e aprova.</p>${d.enabled ? html`<button class="btn green" id="nr">${icon('plus')} Pedir ajuste</button>` : ''}</div>
        ${d.requests.length ? html`<div class="pt-reqs">${d.requests.map((r) => html`<div class="pt-req ${r.status}"><div class="grow"><b>${fmt.dt(r.at)}</b><div class="small">${r.reason}</div>${r.answer ? html`<div class="small muted">Resposta: ${r.answer}</div>` : ''}</div>
          <span class="badge ${REQ_ST[r.status][1]}">${REQ_ST[r.status][0]}</span>${r.status === 'pending' ? html`<button class="btn ghost sm" data-cx="${r.id}">Cancelar</button>` : ''}</div>`)}</div>` : html`<div class="pd-empty sm"><div>✍️</div><p>Nenhum pedido de ajuste.</p></div>`}`);
      const nr = $('#nr', body); if (nr) nr.onclick = () => openForm({ title: 'Pedir ajuste de ponto', size: 'sm', fields: [{ name: 'day', label: 'Dia', type: 'date', required: true, col: 6 }, { name: 'time', label: 'Horário', type: 'time', required: true, col: 6 }, { name: 'reason', label: 'Motivo', type: 'textarea', required: true, placeholder: 'Ex.: esqueci de registrar a saída para o almoço' }],
        values: { day: d.today }, submitLabel: 'Enviar pedido', onSubmit: async (v) => { await POST('/store/me/clock-requests', v); toast('Pedido enviado ao responsável', 'ok'); renderRoute(); } });
      $$('[data-cx]', body).forEach((b) => b.onclick = () => guard(async () => { await POST(`/store/me/clock-requests/${b.dataset.cx}/cancel`); toast('Pedido cancelado', 'ok'); renderRoute(); }));
    }
  });
}, S);

// ---------------- DEPARTAMENTO PESSOAL ----------------
const TODAY_ST = { working: ['Trabalhando', 'green', '🟢'], break: ['Em intervalo', 'amber', '☕'], left: ['Encerrou o dia', 'gray', '🏁'], not_yet: ['Ainda não chegou', 'gray', '⏳'], late_absent: ['Atrasado / ausente', 'red', '⚠️'], off: ['Folga na jornada', 'gray', '🛌'], note: ['Ocorrência', 'blue', '📌'] };
const schedTotal = (s) => Object.values(s || {}).reduce((t, v) => t + Number(v || 0), 0);
route('/loja/dp', async (q) => {
  const page = layout('Departamento pessoal');
  const [t, emps] = await Promise.all([GET('/store/hr/today'), GET('/store/hr/employees')]);
  const w = writable();
  const owner = App.state.me.user.role === 'owner';
  const cnt = (k) => t.rows.filter((r) => r.status === k).length;
  const clockEmps = emps.filter((e) => e.clock_enabled && e.status === 'active');
  mount(page, html`<div class="pg">
    ${pgHero({ pill: '🗂️ Departamento pessoal', title: 'Equipe e folha de ponto', text: 'Acompanhe quem está trabalhando agora, confira a folha de ponto de cada colaborador, aprove ajustes e registre abonos, atestados, folgas e férias.',
      actions: html`<button class="btn lg lp-white" id="xls">${icon('download')} Folha do mês (Excel)</button><a class="btn pd-glass" href="#/loja/ponto">⏱️ Meu ponto</a>${can('staff.manage') ? html`<a class="btn pd-glass" href="#/loja/funcionarios">👥 Logins e permissões</a>` : ''}`,
      stats: [['Trabalhando agora', cnt('working')], ['Em intervalo', cnt('break')], ['Atrasados ou ausentes', cnt('late_absent'), `${cnt('not_yet')} ainda não chegaram`], ['Pedidos de ajuste', t.pending_requests, t.pending_requests ? 'aguardando a sua análise' : 'nenhum pendente']] })}
    <div class="card pg-card" id="tabs"></div>
    <p class="small muted">O ponto do ARCA é um controle interno de jornada: os registros usam o horário do servidor, não podem ser apagados (só anulados com motivo) e são numerados e encadeados. Para usá-lo como registro oficial de ponto, confirme com o seu contador ou advogado trabalhista os requisitos que se aplicam à sua empresa.</p></div>`);
  $('#xls').onclick = () => openForm({ title: 'Exportar folha de ponto', size: 'sm', fields: [{ name: 'month', label: 'Mês', type: 'month', required: true }], values: { month: today().slice(0, 7) }, submitLabel: 'Baixar Excel', onSubmit: async (v) => download('/store/hr/timesheet.xlsx' + qs({ month: v.month })) });

  const manualMark = (u, day) => openForm({ title: `Incluir marcação – ${u.name}`, size: 'sm', intro: html`<p class="small muted">A marcação fica identificada como incluída pelo departamento pessoal, com o seu nome e o motivo.</p>`,
    fields: [{ name: 'day', label: 'Dia', type: 'date', required: true, col: 6 }, { name: 'time', label: 'Horário', type: 'time', required: true, col: 6 }, { name: 'reason', label: 'Motivo', required: true, placeholder: 'Ex.: colaborador esqueceu de registrar' }],
    values: { day: day || today() }, onSubmit: async (v) => { await POST('/store/hr/entries', { user_id: u.id, ...v }); toast('Marcação incluída', 'ok'); renderRoute(); } });

  tabs($('#tabs'), ['🟢 Agora', '📅 Folha de ponto', `✍️ Pedidos de ajuste${t.pending_requests ? ` (${t.pending_requests})` : ''}`, '🪪 Colaboradores e jornadas'], async (i, body) => {
    if (i === 0) {
      mount(body, t.rows.length ? html`<div class="pt-now">${t.rows.map((r) => { const s = TODAY_ST[r.status]; return html`<div class="pt-p ${s[1]}">
        <div class="row" style="gap:10px;flex-wrap:nowrap">${pgAv(r.name)}<div class="grow" style="min-width:0"><b class="pg-ell" style="display:block">${r.name}</b><div class="small muted">${r.job_title || ROLE_NAMES[r.role]}</div></div></div>
        <span class="badge ${s[1]} pt-st">${s[2]} ${s[0]}</span>
        <div class="pt-marks">${r.marks.length ? r.marks.map((m) => html`<span class="pt-mk">${m}</span>`) : html`<span class="muted small">sem marcações hoje</span>`}</div>
        <div class="row space small"><span>Trabalhado: <b>${hmFmt(r.worked)}</b>${r.expected ? html` de ${hmFmt(r.expected)}` : ''}</span>${r.late ? html`<span class="badge amber">atraso ${hmTxt(r.late)}</span>` : ''}</div>
        ${w ? html`<div class="row" style="gap:6px"><button class="btn ghost sm" data-mm="${r.id}">＋ Marcação</button><button class="btn ghost sm" data-sh="${r.id}">Ver folha</button></div>` : ''}</div>`; })}</div>`
        : html`<div class="pd-empty"><div>🪪</div><h3>Ninguém com ponto habilitado</h3><p>Ative o ponto dos colaboradores na aba "Colaboradores e jornadas".</p></div>`);
      $$('[data-mm]', body).forEach((b) => b.onclick = () => manualMark(t.rows.find((r) => String(r.id) === b.dataset.mm)));
      $$('[data-sh]', body).forEach((b) => b.onclick = () => go('/loja/dp' + qs({ tab: 1, user: b.dataset.sh })));
    }
    if (i === 1) {
      if (!clockEmps.length) { mount(body, html`<div class="pd-empty sm"><div>🪪</div><p>Nenhum colaborador com ponto habilitado.</p></div>`); return; }
      let uid = q.user && clockEmps.some((e) => String(e.id) === q.user) ? q.user : String(clockEmps[0].id);
      let month = q.month || today().slice(0, 7);
      const draw = async () => {
        const s = await GET('/store/hr/timesheet' + qs({ user_id: uid, month }));
        const u = s.user;
        mount(body, html`<div class="pt-fh"><select id="su" aria-label="Colaborador">${clockEmps.map((e) => html`<option value="${e.id}" ${String(e.id) === uid ? raw('selected') : ''}>${e.name}</option>`)}</select>
          <div class="pt-mh"><button class="btn ghost sm" id="pm">‹</button><b>${ptMonthLabel(month)}</b><button class="btn ghost sm" id="nm" ${month >= today().slice(0, 7) ? raw('disabled') : ''}>›</button></div>
          <button class="btn ghost sm" id="prt">🖨️ Imprimir</button>${w ? html`<button class="btn green sm" id="am">＋ Marcação</button>` : ''}</div>
          <div class="small muted" style="margin:-4px 0 10px">${s.profile.job_title ? `${s.profile.job_title} · ` : ''}jornada de ${hmTxt(schedTotal(s.profile.schedule))} por semana${s.profile.start_time ? ` · entrada às ${s.profile.start_time}` : ''} · tolerância de ${s.profile.tolerance_min} min/dia${w ? ' · toque numa marcação para anulá-la' : ''}</div>
          ${sheetTable(s, { edit: w })}
          ${s.voided.length ? html`<details class="pt-void"><summary>${s.voided.length} marcação(ões) anulada(s) neste mês</summary>${s.voided.map((v) => html`<div class="small">${fmt.dt(v.at)} · anulada por ${v.voided_by_name || '—'} em ${fmt.dt(v.voided_at)} · motivo: ${v.void_reason}</div>`)}</details>` : ''}`);
        $('#su', body).onchange = (e) => { uid = e.target.value; draw(); };
        $('#pm', body).onclick = () => { month = monthShift(month, -1); draw(); };
        $('#nm', body).onclick = () => { month = monthShift(month, 1); draw(); };
        $('#prt', body).onclick = () => printHtml(html`<div class="pt-print"><h2>Folha de ponto – ${ptMonthLabel(month)}</h2><p><b>${u.name}</b>${s.profile.job_title ? ` · ${s.profile.job_title}` : ''} · ${App.state.me.company?.trade_name || ''}</p>${sheetTable(s)}
          <div class="pt-sign"><div>Assinatura do colaborador</div><div>Assinatura do responsável</div></div></div>`, 'a4');
        const am = $('#am', body); if (am) am.onclick = () => manualMark(u);
        $$('[data-addm]', body).forEach((b) => b.onclick = () => manualMark(u, b.dataset.addm));
        $$('[data-note]', body).forEach((b) => b.onclick = () => {
          const day = b.dataset.note; const cur = s.days.find((x) => x.day === day)?.note;
          const p = openForm({ title: `Ocorrência – ${fmt.date(day)}`, size: 'sm', intro: html`<p class="small muted">Dias com ocorrência não geram horas devidas nem falta.</p>`,
            fields: [{ name: 'kind', label: 'Tipo', type: 'select', options: NOTE_KINDS, empty: false, col: 6 }, { name: 'until', label: 'Até (para vários dias)', type: 'date', col: 6 }, { name: 'note', label: 'Observação' }],
            values: { kind: cur?.kind || 'abono', note: cur?.note || '' }, onSubmit: async (v) => { await POST('/store/hr/day-notes', { user_id: u.id, day, ...v }); toast('Ocorrência registrada', 'ok'); draw(); } });
          if (cur) { const bt = document.createElement('button'); bt.className = 'btn ghost danger-t'; bt.textContent = 'Remover ocorrência'; bt.style.marginRight = 'auto'; $('.modal-bg:last-child footer').prepend(bt);
            bt.onclick = () => guard(async () => { await api('DELETE', '/store/hr/day-notes' + qs({ user_id: u.id, day })); $('.modal-bg:last-child').remove(); toast('Ocorrência removida', 'ok'); draw(); }); }
          return p;
        });
        $$('[data-entry]', body).forEach((b) => b.onclick = () => openForm({ title: `Anular marcação das ${b.dataset.hh}`, size: 'sm', intro: html`<p class="small muted">A marcação não é apagada: fica registrada como anulada, com o seu nome e o motivo.</p>`,
          fields: [{ name: 'reason', label: 'Motivo da anulação', required: true }], submitLabel: 'Anular', onSubmit: async (v) => { await POST(`/store/hr/entries/${b.dataset.entry}/void`, v); toast('Marcação anulada', 'ok'); draw(); } }));
      };
      await draw();
    }
    if (i === 2) {
      const rows = await GET('/store/hr/requests');
      dataTable(body, { rows, empty: 'Nenhum pedido de ajuste.', columns: [{ key: 'name', label: 'Colaborador', fmt: (v) => html`<span class="row" style="gap:8px;flex-wrap:nowrap">${pgAv(v)}<b>${v}</b></span>` }, { key: 'at', label: 'Marcação pedida', fmt: (v) => html`<b>${fmt.dt(v)}</b>` }, { key: 'reason', label: 'Motivo' },
        { key: 'status', label: 'Situação', fmt: (v, r) => html`<span class="badge ${REQ_ST[v][1]}">${REQ_ST[v][0]}</span>${r.decided_by_name ? html`<div class="small muted">${r.decided_by_name} · ${fmt.dt(r.decided_at)}</div>` : ''}` }, { key: 'created_at', label: 'Pedido em', fmt: fmt.dt }],
        actions: w ? (r) => [{ label: '✓ Aprovar', cls: 'green sm', show: r.status === 'pending', onClick: () => guard(async () => { await POST(`/store/hr/requests/${r.id}/approve`, {}); toast('Pedido aprovado: marcação incluída', 'ok'); renderRoute(); }) },
          { label: 'Recusar', cls: 'danger sm', show: r.status === 'pending', onClick: () => openForm({ title: 'Recusar pedido', size: 'sm', fields: [{ name: 'answer', label: 'Motivo (o colaborador verá)', required: true }], submitLabel: 'Recusar', onSubmit: async (v) => { await POST(`/store/hr/requests/${r.id}/reject`, v); toast('Pedido recusado', 'ok'); renderRoute(); } }) }] : null });
    }
    if (i === 3) {
      mount(body, html`<div class="pg-staff">${emps.map((e) => html`<div class="pg-person ${e.status !== 'active' ? 'off' : ''}">
        <div class="row" style="gap:12px;flex-wrap:nowrap">${pgAv(e.name)}<div class="grow" style="min-width:0"><b>${e.name}</b><div class="small muted pg-ell">${e.job_title || ROLE_NAMES[e.role]}</div></div>
          <span class="badge ${e.clock_enabled ? 'green' : 'gray'}">${e.clock_enabled ? 'ponto ativo' : 'sem ponto'}</span></div>
        <div class="pt-jor">${[1, 2, 3, 4, 5, 6, 0].map((k) => html`<span class="${Number(e.schedule[k]) ? 'on' : ''}" title="${WDL[k]}: ${hmTxt(e.schedule[k])}">${WD[k][0]}</span>`)}<b>${hmTxt(schedTotal(e.schedule))}/sem</b></div>
        <div class="small muted">${e.admission_date ? `Admissão ${fmt.date(e.admission_date)}` : 'Admissão não informada'}${e.start_time ? ` · entrada ${e.start_time}` : ''}${e.require_location ? ' · 📍 com localização' : ''}${owner && e.salary != null ? ` · salário ${fmt.money(e.salary)}` : ''}</div>
        ${w ? html`<div class="pg-pa"><button class="btn ghost sm" data-ed="${e.id}">✎ Editar ficha e jornada</button></div>` : ''}</div>`)}</div>`);
      $$('[data-ed]', body).forEach((b) => b.onclick = () => {
        const e = emps.find((x) => String(x.id) === b.dataset.ed);
        const fields = [{ type: 'section', label: 'Ficha' }, { name: 'job_title', label: 'Cargo', col: 6 }, { name: 'cpf', label: 'CPF', col: 6 }, { name: 'phone', label: 'Telefone', col: 6 }, { name: 'admission_date', label: 'Data de admissão', type: 'date', col: 6 },
          ...(owner ? [{ name: 'salary', label: 'Salário base (R$) – visível só para o proprietário', type: 'money', col: 12 }] : []),
          { type: 'section', label: 'Jornada (horas por dia)' }, ...[1, 2, 3, 4, 5, 6, 0].map((k) => ({ name: 'd' + k, label: WDL[k], type: 'number', step: '0.25', col: 3 })),
          { name: 'start_time', label: 'Horário de entrada', type: 'time', col: 6, help: 'Usado para apontar atrasos' }, { name: 'tolerance_min', label: 'Tolerância por dia (min)', type: 'number', col: 6 },
          { type: 'section', label: 'Registro de ponto' }, { name: 'clock_enabled', label: 'Este colaborador registra ponto', type: 'checkbox' }, { name: 'require_location', label: 'Exigir localização do aparelho ao registrar', type: 'checkbox' }];
        const vals = { ...e, tolerance_min: e.tolerance_min, ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((k) => ['d' + k, Number(e.schedule[k] || 0) / 60])) };
        openForm({ title: `Ficha de ${e.name}`, size: 'lg', fields, values: vals, onSubmit: async (v) => {
          const schedule = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((k) => [String(k), Math.round(Number(v['d' + k] || 0) * 60)]));
          const body2 = { job_title: v.job_title || null, cpf: v.cpf || null, phone: v.phone || null, admission_date: v.admission_date || null, start_time: v.start_time || null, tolerance_min: v.tolerance_min ?? 10, schedule, clock_enabled: v.clock_enabled, require_location: v.require_location };
          if (owner) body2.salary = v.salary ?? null;
          await PUT(`/store/hr/employees/${e.id}`, body2); toast('Ficha salva', 'ok'); renderRoute();
        } });
      });
    }
  }, q.tab ? Number(q.tab) : 0);
}, { ...S, can: () => can('hr.manage') });
