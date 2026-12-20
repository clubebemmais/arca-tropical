/* Painel administrativo PRO: busca geral (Ctrl+K), saude do cliente, linha do tempo, acoes em massa,
   painel do credito, conciliacao financeira, respostas prontas e novidades do sistema. */
'use strict';

// ---------------- A1 BUSCA GERAL ----------------
const AX_ST = { active: 'green', pending: 'amber', confirmed: 'green', open: 'red', answered: 'green', waiting: 'amber', closed: 'gray', overdue: 'red', suspended: 'amber', blocked: 'red', cancelled: 'gray', contracted: 'green', received: 'amber', analyzing: 'amber', offer: 'green', new: 'amber', won: 'green', lost: 'gray' };
const AX_ST_TXT = { open: 'Aguardando suporte', answered: 'Respondido', waiting: 'Aguardando cliente', closed: 'Fechado', contracted: 'Contratado', received: 'Recebido', analyzing: 'Em análise', offer: 'Proposta', rejected: 'Não aprovado', new: 'Novo', won: 'Ganho', lost: 'Perdido', contacted: 'Contatado', negotiating: 'Negociando', split: 'Parcelada' };
const AxSearch = {
  m: null,
  isOn() { return App.state.me?.user?.role === 'admin' && !App.state.me?.impersonation; },
  open() {
    if (!this.isOn() || this.m) return;
    const recent = JSON.parse(localStorage.getItem('arca_ax_recent') || '[]');
    const wrap = document.createElement('div'); wrap.className = 'ax-pal-bg';
    mount(wrap, html`<div class="ax-pal" role="dialog" aria-label="Busca geral"><div class="ax-in">${icon('search')}<input id="axq" placeholder="Buscar cliente, CNPJ, e-mail, telefone, fatura nº, chamado #, crédito, revendedor…" autocomplete="off"><kbd>Esc</kbd></div>
      <div class="ax-res" id="axr"></div><div class="ax-foot small muted"><span>↑↓ navegar</span><span>Enter abrir</span><span>Esc fechar</span></div></div>`);
    document.body.appendChild(wrap);
    this.m = wrap;
    const inp = $('#axq', wrap), res = $('#axr', wrap);
    let items = [], sel = 0, timer = null, seq = 0;
    const close = () => { wrap.remove(); this.m = null; document.removeEventListener('keydown', key, true); };
    const pick = (it) => { if (!it) return; const r = [it, ...recent.filter((x) => x.href !== it.href)].slice(0, 6); localStorage.setItem('arca_ax_recent', JSON.stringify(r)); close(); go(it.href); };
    const draw = (groups, title) => {
      items = groups.flatMap((g) => g.items);
      sel = Math.min(sel, Math.max(0, items.length - 1));
      let k = -1;
      mount(res, groups.length ? html`${title ? html`<div class="ax-gh">${title}</div>` : ''}${groups.map((g) => html`${g.label ? html`<div class="ax-gh">${g.label}</div>` : ''}${g.items.map((it) => { k++; return html`<a class="ax-it ${k === sel ? 'on' : ''}" data-k="${k}" href="#${it.href}"><div class="grow"><b>${it.title}</b><small>${it.sub || ''}</small></div>${it.status ? html`<span class="badge ${AX_ST[it.status] || ''}">${STATUS[it.status]?.[0] || AX_ST_TXT[it.status] || it.status}</span>` : ''}</a>`; })}`)}`
        : html`<div class="empty small">${inp.value.trim().length < 2 ? 'Digite pelo menos 2 letras. Dica: use # e o número para achar um chamado ou fatura.' : 'Nada encontrado.'}</div>`);
      $$('.ax-it', res).forEach((a) => { a.onclick = (e) => { e.preventDefault(); pick(items[a.dataset.k]); }; a.onmousemove = () => { if (sel !== Number(a.dataset.k)) { sel = Number(a.dataset.k); $$('.ax-it', res).forEach((x) => x.classList.toggle('on', x === a)); } }; });
    };
    const search = () => {
      const q = inp.value.trim();
      if (q.length < 2) return draw(recent.length ? [{ label: 'Abertos recentemente', items: recent }] : []);
      const my = ++seq;
      api('GET', '/master/search' + qs({ q }), null, { noRedirect: true }).then((d) => { if (my === seq) { sel = 0; draw(d.groups); } }).catch(() => {});
    };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); $$('.ax-it', res).forEach((x, i) => x.classList.toggle('on', i === sel)); $$('.ax-it', res)[sel]?.scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); $$('.ax-it', res).forEach((x, i) => x.classList.toggle('on', i === sel)); $$('.ax-it', res)[sel]?.scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'Enter') { e.preventDefault(); pick(items[sel]); }
    };
    document.addEventListener('keydown', key, true);
    inp.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 180); };
    wrap.onclick = (e) => { if (e.target === wrap) close(); };
    search(); inp.focus();
  },
};
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && AxSearch.isOn()) { e.preventDefault(); AxSearch.open(); }
  else if (e.key === '/' && AxSearch.isOn() && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') && !document.activeElement?.isContentEditable) { e.preventDefault(); AxSearch.open(); }
});

// ---------------- A2 SAUDE DO CLIENTE ----------------
const AX_LV = { saudavel: ['Saudável', 'green', '💚'], atencao: ['Atenção', 'amber', '🟡'], risco: ['Risco de cancelar', 'red', '🔴'] };
const axGauge = (s) => html`<div class="ax-gauge ${s >= 70 ? 'g' : s >= 40 ? 'a' : 'r'}" style="--v:${s}"><b>${s}</b></div>`;
function axContact(c, after) {
  openForm({ title: `Registrar contato · ${c.trade_name}`, size: 'sm', fields: [
    { name: 'channel', label: 'Como foi o contato', type: 'select', empty: false, options: [['whatsapp', 'WhatsApp'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['visita', 'Visita'], ['outro', 'Outro']] },
    { name: 'outcome', label: 'Resultado', type: 'select', options: [['Resolvido', 'Resolvido'], ['Vai continuar', 'Vai continuar usando'], ['Precisa de treinamento', 'Precisa de treinamento'], ['Problema financeiro', 'Problema financeiro'], ['Quer cancelar', 'Quer cancelar'], ['Sem resposta', 'Não respondeu']] },
    { name: 'note', label: 'Anotações', type: 'textarea' }], values: { channel: 'whatsapp' }, submitLabel: 'Salvar contato',
  onSubmit: async (v) => { await POST(`/master/companies/${c.id}/contacts`, v); toast('Contato registrado', 'ok'); if (after) after(); } });
}
function axHealthMsg(c) {
  const n = (c.owner_name || '').split(' ')[0] || 'tudo bem';
  if (c.overdue_inv) return `Olá, ${n}! Aqui é da equipe ARCA. Vimos que há uma fatura em aberto da ${c.trade_name}. Posso te ajudar com o pagamento ou com o parcelamento da fatura?`;
  if (c.days_no_sale == null || c.days_no_sale > 7) return `Olá, ${n}! Aqui é da equipe ARCA. Notamos que a ${c.trade_name} não registra vendas no sistema há alguns dias. Está tudo certo? Posso te ajudar com alguma dúvida ou marcar um treinamento rápido?`;
  return `Olá, ${n}! Aqui é da equipe ARCA. Passando para saber como está sendo usar o sistema na ${c.trade_name}. Posso te ajudar com alguma coisa?`;
}
function axHealthCard(h, { compact } = {}) {
  if (!h) return '';
  const [lt, lc, li] = AX_LV[h.level];
  return html`<div class="ax-hc ${lc}">${axGauge(h.score)}<div class="grow"><small>Saúde do cliente</small><b>${li} ${lt}</b>
    ${h.reasons.length ? html`<ul>${h.reasons.slice(0, compact ? 3 : 8).map((r) => html`<li>${r.text} <span class="muted">−${r.points}</span></li>`)}</ul>` : html`<p class="small">Usa o sistema, paga em dia e sem chamados pendentes.</p>`}
    <div class="small muted">${[h.tags.join(' · '), h.days_since_contact != null ? `último contato da equipe há ${h.days_since_contact} dia(s)` : 'nenhum contato registrado'].filter(Boolean).join(' · ')}</div></div></div>`;
}
route('/master/saude-clientes', async (q) => {
  const page = layout('Saúde dos clientes');
  const d = await GET('/master/customer-health');
  const s = d.summary;
  let lv = q.nivel || (s.risco ? 'risco' : ''), area = '';
  mount(page, html`<div class="ax-hero"><div><span class="cr-pill">💚 Saúde dos clientes</span><h2>Fale com quem pode cancelar antes que cancele.</h2>
      <p>Cada loja recebe uma nota de 0 a 100 calculada pelo uso do sistema (vendas e acessos), pelas faturas e pelos chamados. A lista começa por quem precisa de atenção.</p></div>
      <div class="ax-hk">${[['Nota média', s.avg ?? '—', ''], ['Saudáveis', s.saudavel, 'green'], ['Atenção', s.atencao, 'amber'], ['Risco de cancelar', s.risco, 'red'], ['Mensalidades em risco', fmt.money(s.mrr_at_risk), 'red']].map(([k, v, c]) => html`<div class="${c}"><small>${k}</small><b>${v}</b></div>`)}</div></div>
    <div class="card"><div class="toolbar"><div class="chips pg-chips" id="lv">${[['', `Todos (${s.total})`], ['risco', `🔴 Risco (${s.risco})`], ['atencao', `🟡 Atenção (${s.atencao})`], ['saudavel', `💚 Saudáveis (${s.saudavel})`]].map(([k, l]) => html`<button data-v="${k}" class="${lv === k ? 'on' : ''}">${l}</button>`)}</div><div class="grow"></div>
      <select id="ar"><option value="">Qualquer motivo</option><option value="uso">Pouco uso</option><option value="faturas">Faturas</option><option value="suporte">Suporte</option></select><input type="search" id="hq" placeholder="Filtrar cliente…"></div><div id="hl"></div></div>`);
  const draw = () => {
    const t = ($('#hq').value || '').toLowerCase();
    const rows = d.rows.filter((r) => (!lv || r.level === lv) && (!area || r.reasons.some((x) => x.area === area)) && (!t || r.trade_name.toLowerCase().includes(t) || (r.owner_name || '').toLowerCase().includes(t)));
    mount($('#hl'), rows.length ? html`<div class="ax-hlist">${rows.slice(0, 300).map((r) => html`<div class="ax-hrow ${AX_LV[r.level][1]}">${axGauge(r.score)}
      <div class="grow"><a href="#/master/empresa?id=${r.id}"><b>${r.trade_name}</b></a> <span class="small muted">${[r.plan, STATUS[r.sub_status]?.[0] || r.sub_status, r.reseller && 'rev. ' + r.reseller].filter(Boolean).join(' · ')}</span>
        <div class="ax-why">${r.reasons.length ? r.reasons.map((x) => html`<span class="${x.area}">${x.text}</span>`) : html`<span class="ok">Tudo certo</span>`}${r.tags.map((x) => html`<span class="tag">${x}</span>`)}</div>
        <div class="small muted">${r.days_since_contact != null ? `Último contato há ${r.days_since_contact} dia(s)` : 'Nenhum contato registrado'}${r.overdue_amount ? ` · em aberto ${fmt.money(r.overdue_amount)}` : ''}</div></div>
      <div class="ax-hact">${r.phone ? html`<button class="btn wa sm" data-wa="${r.id}">WhatsApp</button>` : ''}<button class="btn ghost sm" data-ct="${r.id}">Registrar contato</button></div></div>`)}</div>` : html`<div class="empty">Nenhum cliente neste filtro. 🎉</div>`);
    $$('[data-wa]').forEach((b) => b.onclick = () => { const r = d.rows.find((x) => String(x.id) === b.dataset.wa); waOpen(r.phone, axHealthMsg(r)); });
    $$('[data-ct]').forEach((b) => b.onclick = () => axContact(d.rows.find((x) => String(x.id) === b.dataset.ct), () => renderRoute()));
  };
  $$('#lv button').forEach((b) => b.onclick = () => { lv = b.dataset.v; $$('#lv button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  $('#ar').onchange = (e) => { area = e.target.value; draw(); };
  $('#hq').oninput = draw;
  draw();
}, M);

// ---------------- A3 LINHA DO TEMPO ----------------
const AX_TL = { signup: ['🏪', 'Cadastro'], invoice: ['🧾', 'Faturas'], paid: ['✅', 'Faturas'], refund: ['↩', 'Faturas'], ticket: ['💬', 'Chamados'], ticket_closed: ['✔', 'Chamados'], credit: ['💰', 'Crédito'], login: ['🔑', 'Acessos'], contact: ['📞', 'Contatos'], suggestion: ['💡', 'Sugestões'], audit: ['⚙', 'Alterações'] };
async function axTimeline(body, companyId) {
  mount(body, html`<p class="muted">Carregando…</p>`);
  const d = await GET(`/master/companies/${companyId}/timeline`);
  let f = '';
  const groups = [...new Set(Object.values(AX_TL).map((x) => x[1]))];
  const draw = () => {
    const ev = d.events.filter((e) => !f || AX_TL[e.type]?.[1] === f);
    let lastDay = '';
    mount($('#tll', body), ev.length ? html`<div class="ax-tl">${ev.map((e) => { const day = fmt.date(e.at); const head = day !== lastDay; lastDay = day; return html`${head ? html`<div class="ax-tld">${day}</div>` : ''}<div class="ax-tle ${e.type}"><span class="ic">${AX_TL[e.type]?.[0] || '•'}</span><div class="grow"><b>${e.type === 'audit' ? (typeof ACTION_LABELS !== 'undefined' && ACTION_LABELS[e.title]) || e.title : e.title}</b>${e.detail ? html`<small>${e.detail}</small>` : ''}</div><span class="small muted">${new Date(e.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>${e.href ? html`<a class="btn ghost sm" href="#${e.href}">Abrir</a>` : ''}</div>`; })}</div>` : html`<div class="empty">Nada neste filtro.</div>`);
  };
  mount(body, html`<div class="row space" style="flex-wrap:wrap;gap:8px;margin-bottom:8px"><div class="chips pg-chips" id="tlf"><button data-v="" class="on">Tudo (${d.events.length})</button>${groups.map((g) => { const n = d.events.filter((e) => AX_TL[e.type]?.[1] === g).length; return n ? html`<button data-v="${g}">${g} (${n})</button>` : ''; })}</div>
    <button class="btn green sm" id="tlc">📞 Registrar contato</button></div><div id="tll"></div>`);
  $$('#tlf button', body).forEach((b) => b.onclick = () => { f = b.dataset.v; $$('#tlf button', body).forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  $('#tlc', body).onclick = () => axContact({ id: companyId, trade_name: d.company }, () => axTimeline(body, companyId));
  draw();
}

// ---------------- A4 ACOES EM MASSA ----------------
function axBulk(ids, rows, done) {
  const sel = rows.filter((r) => ids.has(r.id));
  const m = modal({ title: `Ações em massa · ${sel.length} cliente(s)`, size: 'sm', footer: true, body: html`<div class="ax-bulk">${[['message', '📣', 'Enviar comunicado', 'Aparece no sino do painel da loja e, se quiser, vai por e-mail.'], ['coupon', '🏷️', 'Aplicar cupom', 'Dá o desconto do cupom nas próximas faturas.'], ['postpone', '📅', 'Adiar vencimento', 'Empurra o vencimento da assinatura e das faturas em aberto.'], ['business_type', '🏪', 'Mudar tipo de comércio', 'Ajusta o menu e o painel das lojas para o ramo escolhido.'], ['export', '⬇', 'Exportar planilha', 'Baixa a lista dos clientes selecionados (CSV).']]
    .map(([k, ic, t, s]) => html`<button class="ax-bk" data-b="${k}"><span>${ic}</span><div><b>${t}</b><small>${s}</small></div></button>`)}</div>
    <p class="small muted">${sel.slice(0, 8).map((r) => r.trade_name).join(', ')}${sel.length > 8 ? ` e mais ${sel.length - 8}` : ''}</p>` });
  mount(m.footer, html`<button class="btn ghost" data-close>Fechar</button>`); $('[data-close]', m.footer).onclick = m.close;
  const run = async (body) => { const r = await POST('/master/companies/bulk', { ids: [...ids], ...body }); toast(`Feito em ${r.done} de ${r.companies} cliente(s)${r.skipped.length ? ` · ${r.skipped.length} ignorado(s): ${[...new Set(r.skipped.map((x) => x.reason))].join(', ')}` : ''}`, r.done ? 'ok' : 'err'); done(); };
  $$('[data-b]', m.body).forEach((b) => b.onclick = () => {
    const k = b.dataset.b; m.close();
    if (k === 'export') {
      const head = ['Empresa', 'Tipo de comércio', 'CNPJ', 'Cidade', 'UF', 'Plano', 'Status', 'Assinatura', 'Vencimento', 'Revendedor'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = '\ufeff' + [head, ...sel.map((r) => [r.trade_name, BIZ[r.business_type]?.label || '', r.cnpj, r.city, r.state, r.plan, STATUS[r.status]?.[0] || r.status, STATUS[r.subscription_status]?.[0] || r.subscription_status || '', r.current_period_end ? fmt.date(r.current_period_end) : '', r.reseller])].map((l) => l.map(esc).join(';')).join('\r\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `clientes-${today()}.csv`; a.click(); return;
    }
    if (k === 'business_type') return bizAdminPick({ title: `Tipo de comércio de ${sel.length} cliente(s)`, onPick: async (t) => { if (!t) return; await run({ action: 'business_type', business_type: t }); } });
    if (k === 'message') return openForm({ title: `Comunicado para ${sel.length} cliente(s)`, fields: [{ name: 'title', label: 'Título', required: true }, { name: 'body', label: 'Mensagem', type: 'textarea', required: true }, { name: 'email', label: 'Enviar também por e-mail para o responsável', type: 'checkbox' }], submitLabel: 'Enviar', onSubmit: (v) => run({ action: 'message', ...v, email: !!v.email }) });
    if (k === 'coupon') return guard(async () => { const cps = (await GET('/master/coupons')).filter((c) => c.active); if (!cps.length) return toast('Cadastre um cupom ativo em Planos e cupons', 'err');
      openForm({ title: 'Aplicar cupom', size: 'sm', fields: [{ name: 'code', label: 'Cupom', type: 'select', required: true, options: cps.map((c) => [c.code, `${c.code} · ${c.percent_off != null ? fmt.pct(c.percent_off) : fmt.money(c.amount_off)} de desconto`]) }], submitLabel: 'Aplicar', onSubmit: (v) => run({ action: 'coupon', code: v.code }) }); });
    if (k === 'postpone') return openForm({ title: 'Adiar vencimento', size: 'sm', fields: [{ name: 'days', label: 'Adiar em quantos dias', type: 'number', required: true }, { name: 'reason', label: 'Mensagem para a loja (opcional)', type: 'textarea' }], values: { days: 7 }, submitLabel: 'Adiar', onSubmit: (v) => run({ action: 'postpone', days: Number(v.days), reason: v.reason }) });
  });
}

// ---------------- A6 PAINEL DO CREDITO ----------------
async function axCreditDash(el) {
  const d = await GET('/master/credit/dashboard');
  const t = d.totals, max = Math.max(1, ...d.funnel.map((f) => f.n));
  mount(el, html`<div class="ax-cd"><div class="ax-cdk">${[['Valor total liberado', fmt.money(t.released), `${t.contracts} contrato(s) · ${t.settled} quitado(s)`, ''], ['Carteira em aberto', fmt.money(t.portfolio), `${t.portfolio_count} parcela(s) a receber`, ''], ['Vencido', fmt.money(t.overdue), `${t.overdue_count} parcela(s) · ${fmt.pct(t.default_rate)} da carteira`, t.overdue ? 'red' : 'green'], ['Recebido', fmt.money(t.received), `${t.paid_count} parcela(s) · ${t.paid_late} com atraso`, 'green'], ['Vence em 30 dias', fmt.money(t.next30), '', ''], ['Conversão', fmt.pct(t.conversion), 'pedidos que viraram contrato', '']]
      .map(([k, v, s, c]) => html`<div class="${c}"><small>${k}</small><b>${v}</b>${s ? html`<em>${s}</em>` : ''}</div>`)}</div>
    <div class="grid2"><div class="card"><h3>Funil dos pedidos</h3><div class="ax-fun">${d.funnel.map((f, i) => html`<div><span>${f.label}</span><div class="bar"><i style="width:${Math.max(3, f.n / max * 100)}%"></i></div><b>${f.n}</b>${i ? html`<em>${d.funnel[0].n ? Math.round(f.n / d.funnel[0].n * 100) : 0}%</em>` : html`<em></em>`}</div>`)}</div></div>
      <div class="card"><h3>Atraso por faixa</h3><div class="ax-fun">${d.buckets.map((b) => html`<div><span>${b.label}</span><div class="bar red"><i style="width:${t.overdue ? Math.max(b.amount ? 3 : 0, b.amount / t.overdue * 100) : 0}%"></i></div><b>${fmt.money(b.amount)}</b><em>${b.count}</em></div>`)}</div></div></div>
    <div class="card"><h3>Mês a mês</h3><div style="height:220px"><canvas id="cdch"></canvas></div></div>
    ${d.late.length ? html`<div class="card"><h3>Lojas com parcela vencida</h3><div class="tablewrap"><table><thead><tr><th>Loja</th><th class="num">Parcelas</th><th class="num">Valor</th><th>Mais antiga</th><th></th></tr></thead><tbody>${d.late.map((l) => html`<tr><td>${l.trade_name}</td><td class="num">${l.count}</td><td class="num ptneg">${fmt.money(l.amount)}</td><td>${fmt.date(l.oldest)}</td><td class="right"><a class="btn ghost sm" href="#/master/empresa?id=${l.company_id}">Abrir</a></td></tr>`)}</tbody></table></div></div>` : ''}</div>`);
  chart($('#cdch', el), 'bar', d.months.map((x) => monthShort(x.month) + '/' + x.month.slice(2, 4)), [{ label: 'Pedido', data: d.months.map((x) => x.requested) }, { label: 'Contratado', data: d.months.map((x) => x.contracted) }, { label: 'Recebido das parcelas', data: d.months.map((x) => x.received) }], { money: true });
}

// ---------------- A7 CONCILIACAO ----------------
const AX_RC = { ok: ['Conferido', 'green'], ok_system: ['Baixa no sistema', 'green'], mp_paid_open: ['Pago e em aberto', 'red'], refund_open: ['Estorno pendente', 'red'], duplicate: ['Duplicidade', 'red'], amount_diff: ['Valor diferente', 'amber'], mp_unknown: ['Sem fatura', 'amber'], mp_missing: ['Fora do período', 'gray'], manual: ['Baixa manual', 'amber'] };
route('/master/conciliacao', async (q) => {
  const page = layout('Conciliação financeira');
  const month = q.mes || today().slice(0, 7);
  const d = await GET('/master/reconciliation' + qs({ month }));
  const t = d.totals;
  let f = q.so === 'tudo' ? '' : 'issues';
  mount(page, html`<div class="card"><div class="row space" style="flex-wrap:wrap;gap:10px"><div><h3 style="margin:0">Conciliação de ${ptMonthLabel(month)}</h3><div class="small muted">Compara o que entrou no Mercado Pago com as faturas pagas no sistema.</div></div>
      <div class="row" style="gap:6px"><button class="btn ghost sm" id="pm">‹</button><input type="month" id="mm" value="${month}"><button class="btn ghost sm" id="nm">›</button><button class="btn ghost" id="xl">${icon('download')} Planilha para o contador</button></div></div>
    ${!d.mp_enabled ? html`<div class="banner warn" style="margin-top:10px">${d.mp_error ? `Não foi possível consultar o Mercado Pago: ${d.mp_error}` : 'O Mercado Pago ainda não está configurado (Configurações → Integrações). Por enquanto a conciliação mostra só as baixas do sistema, separando as manuais para conferência.'}</div>` : ''}
    <div class="ax-rk">${[['Recebido no sistema', fmt.money(t.system_received), `${t.system_count} fatura(s) · manual ${fmt.money(t.system_manual)}`, ''], ...(d.mp_enabled ? [['Recebido no Mercado Pago', fmt.money(t.mp_received), `${t.mp_count} pagamento(s)`, ''], ['Tarifas Mercado Pago', fmt.money(t.mp_fees), '', ''], ['Líquido Mercado Pago', fmt.money(t.mp_net), '', 'green']] : []), ['Divergências', t.issues, t.issues ? 'precisam de conferência' : 'tudo conferido', t.issues ? 'red' : 'green']]
      .map(([k, v, s, c]) => html`<div class="${c}"><small>${k}</small><b>${v}</b>${s ? html`<em>${s}</em>` : ''}</div>`)}</div></div>
    <div class="card"><div class="toolbar"><div class="chips pg-chips" id="rf"><button data-v="issues" class="${f ? 'on' : ''}">⚠ Divergências (${t.issues})</button><button data-v="" class="${f ? '' : 'on'}">Tudo (${d.rows.length})</button></div></div><div id="rl"></div></div>`);
  const draw = () => {
    const rows = d.rows.filter((r) => !f || !['ok', 'ok_system'].includes(r.kind));
    mount($('#rl'), rows.length ? html`<div class="tablewrap"><table><thead><tr><th>Situação</th><th>Fatura</th><th>Cliente</th><th class="num">Sistema</th><th class="num">Mercado Pago</th><th class="num">Tarifa</th><th>Data</th><th></th></tr></thead><tbody>${rows.map((r, i) => html`<tr>
      <td><span class="badge ${AX_RC[r.kind][1]}">${AX_RC[r.kind][0]}</span><div class="small muted" style="max-width:340px;white-space:normal">${r.text}</div></td>
      <td>${r.id ? html`<a href="#/master/pagamentos?id=${r.id}">nº ${r.id}</a>` : '—'}</td><td>${r.trade_name || '—'}</td><td class="num">${r.amount != null ? fmt.money(r.amount) : '—'}</td>
      <td class="num">${r.mp_amount != null ? html`${fmt.money(r.mp_amount)}<div class="small muted">${r.mp_id} · ${r.mp_status}</div>` : '—'}</td><td class="num">${r.mp_fee != null ? fmt.money(r.mp_fee) : ''}</td><td>${fmt.date(r.mp_date || r.paid_on)}</td>
      <td class="right">${r.fixable && r.mp_id ? html`<button class="btn green sm" data-fx="${i}">Aplicar no sistema</button>` : ''}</td></tr>`)}</tbody></table></div>` : html`<div class="empty">Nenhuma divergência neste mês. ✅</div>`);
    $$('[data-fx]').forEach((b) => b.onclick = () => guard(async () => { const r = rows[b.dataset.fx]; if (!(await confirmBox(`Aplicar no sistema o status do pagamento ${r.mp_id} do Mercado Pago (${r.mp_status}) na fatura nº ${r.id}?`, { danger: false }))) return; await POST('/master/reconciliation/fix', { mp_id: r.mp_id }); toast('Fatura atualizada', 'ok'); renderRoute(); }));
  };
  $$('#rf button').forEach((b) => b.onclick = () => { f = b.dataset.v; $$('#rf button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  const goM = (m) => go('/master/conciliacao' + qs({ mes: m }));
  $('#mm').onchange = (e) => e.target.value && goM(e.target.value);
  $('#pm').onclick = () => goM(monthShift(month, -1)); $('#nm').onclick = () => goM(monthShift(month, 1));
  $('#xl').onclick = () => download('/master/reconciliation.xlsx?month=' + month);
  draw();
}, M);

// ---------------- A8 RESPOSTAS PRONTAS ----------------
async function axCannedPicker(textarea, ticket) {
  const list = await GET('/master/support-canned');
  const m = modal({ title: '⚡ Respostas prontas', size: 'sm', footer: true, body: html`<input type="search" id="cq" placeholder="Procurar resposta…" style="width:100%;margin-bottom:8px"><div id="cl" class="ax-cl"></div>` });
  const fill = (s) => s.replace(/\{loja\}/g, ticket.company || '').replace(/\{nome\}/g, (ticket.opened_by_name || '').split(' ')[0] || '').replace(/\{chamado\}/g, '#' + ticket.id);
  const draw = () => {
    const t = $('#cq', m.body).value.toLowerCase();
    const rows = list.filter((c) => !t || (c.title + c.body).toLowerCase().includes(t)).sort((a, b) => (b.category === ticket.category) - (a.category === ticket.category));
    mount($('#cl', m.body), rows.length ? rows.map((c) => html`<div class="ax-ci"><button class="grow" data-use="${c.id}"><b>${c.title}</b><small>${fill(c.body).slice(0, 140)}</small></button><button class="linkbtn" data-ed="${c.id}">editar</button></div>`) : html`<div class="empty small">Nenhuma resposta.</div>`);
    $$('[data-use]', m.body).forEach((b) => b.onclick = () => { const c = list.find((x) => String(x.id) === b.dataset.use); textarea.value = (textarea.value.trim() ? textarea.value.trim() + '\n\n' : '') + fill(c.body); textarea.focus(); POST(`/master/support-canned/${c.id}/used`).catch(() => {}); m.close(); });
    $$('[data-ed]', m.body).forEach((b) => b.onclick = () => edit(list.find((x) => String(x.id) === b.dataset.ed)));
  };
  const edit = (c) => openForm({ title: c ? 'Editar resposta pronta' : 'Nova resposta pronta', fields: [{ name: 'title', label: 'Nome curto', required: true }, { name: 'category', label: 'Tipo de chamado', type: 'select', options: Object.entries(TK_CAT) }, { name: 'body', label: 'Texto', type: 'textarea', required: true, help: 'Pode usar {nome}, {loja} e {chamado}.' }], values: c || {},
    onSubmit: async (v) => { const r = c ? await PUT(`/master/support-canned/${c.id}`, v) : await POST('/master/support-canned', v); const i = list.findIndex((x) => x.id === r.id); if (i >= 0) list[i] = r; else list.unshift(r); draw(); } });
  mount(m.footer, html`<button class="btn ghost" id="cnew">＋ Nova resposta</button><div class="grow"></div><button class="btn ghost" data-close>Fechar</button>`);
  $('[data-close]', m.footer).onclick = m.close; $('#cnew', m.footer).onclick = () => edit(null);
  $('#cq', m.body).oninput = draw; draw(); $('#cq', m.body).focus();
}
function axSla(t) {
  if (t.status === 'closed') return '';
  if (t.first_response_at) return html`<span class="ax-sla ok" title="Primeira resposta em ${fmt.dt(t.first_response_at)}">✓ respondido</span>`;
  if (!t.due_at) return '';
  const min = Math.round((new Date(t.due_at) - Date.now()) / 60000);
  const txt = (n) => (Math.abs(n) >= 1440 ? `${Math.round(Math.abs(n) / 1440)}d` : Math.abs(n) >= 60 ? `${Math.floor(Math.abs(n) / 60)}h${Math.abs(n) % 60 ? String(Math.abs(n) % 60).padStart(2, '0') : ''}` : `${Math.abs(n)}min`);
  return min < 0 ? html`<span class="ax-sla late">⏰ atrasado ${txt(min)}</span>` : html`<span class="ax-sla ${min < 120 ? 'soon' : ''}">⏱ responder em ${txt(min)}</span>`;
}
async function axSlaSettings() {
  const s = await GET('/master/support-sla');
  openForm({ title: 'Prazo de primeira resposta', size: 'sm', intro: html`<p class="small muted">Tempo, em horas, para responder um chamado novo. Quando passar do prazo, o painel toca o alerta e o chamado fica marcado em vermelho.</p>`,
    fields: [['urgente', 'Urgente'], ['alta', 'Alta'], ['normal', 'Normal'], ['baixa', 'Baixa']].map(([k, l]) => ({ name: k, label: `${l} (horas)`, type: 'number', required: true, col: 6 })), values: s,
    onSubmit: async (v) => { await PUT('/master/support-sla', Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)]))); toast('Prazos salvos', 'ok'); renderRoute(); } });
}

// ---------------- A9 NOVIDADES ----------------
route('/master/novidades', async () => {
  const page = layout('Novidades do sistema');
  const rows = await GET('/master/changelog');
  mount(page, html`<div class="banner info small">Quando você marca uma sugestão como <b>Disponível</b>, ela entra aqui sozinha e todas as lojas recebem o aviso. Também dá para publicar uma novidade à mão.</div><div class="card" id="nb"></div>`);
  const form = (r) => openForm({ title: r ? 'Editar novidade' : 'Publicar novidade', fields: [{ name: 'title', label: 'Título', required: true }, { name: 'area', label: 'Área', type: 'select', options: [['pdv', 'PDV'], ['produtos', 'Produtos e estoque'], ['financeiro', 'Financeiro'], ['relatorios', 'Relatórios'], ['clientes', 'Clientes'], ['fiscal', 'Nota fiscal'], ['dp', 'Departamento pessoal'], ['app', 'Celular'], ['geral', 'Geral']] }, { name: 'body', label: 'O que mudou (em palavras simples)', type: 'textarea', required: true }, ...(r ? [] : [{ name: 'notify', label: 'Avisar todas as lojas agora', type: 'checkbox' }])],
    values: r || { notify: true, area: 'geral' }, submitLabel: r ? 'Salvar' : 'Publicar', onSubmit: async (v) => { if (r) await PUT('/master/changelog/' + r.id, v); else await POST('/master/changelog', { ...v, notify: !!v.notify }); toast('Novidade salva', 'ok'); renderRoute(); } });
  dataTable($('#nb'), { rows, empty: 'Nenhuma novidade publicada ainda.', toolbar: html`<button class="btn green" id="nn">${icon('plus')} Publicar novidade</button>`,
    columns: [{ key: 'published_at', label: 'Publicada', fmt: fmt.date }, { key: 'title', label: 'Novidade', fmt: (v, r) => html`<b>${v}</b><div class="small muted" style="white-space:normal">${String(r.body).slice(0, 160)}</div>` }, { key: 'suggestion_id', label: 'Origem', fmt: (v, r) => (v ? html`<span class="badge green">💡 Sugestão · ${r.votes} voto(s)</span>` : html`<span class="badge">Equipe</span>`) }],
    actions: (r) => [{ label: 'Editar', onClick: () => form(r) }, { label: 'Excluir', cls: 'danger', onClick: () => guard(async () => { if (await confirmBox('Excluir esta novidade?')) { await DEL('/master/changelog/' + r.id); renderRoute(); } }) }] });
  $('#nn').onclick = () => form(null);
}, M);

const AX_AREA_IC = { pdv: '🛒', produtos: '📦', financeiro: '💵', relatorios: '📊', clientes: '👥', fiscal: '🧾', dp: '🕒', app: '📱', geral: '✨', outro: '✨' };
route('/loja/novidades', async () => {
  const page = layout('Novidades do sistema');
  const d = await GET('/store/changelog');
  mount(page, html`<div class="ax-news-h"><span class="cr-pill">✨ Novidades</span><h2>O que mudou no ARCA</h2><p>Melhorias novas no sistema. As marcadas com 💡 nasceram de sugestões dos clientes.</p><a class="btn ghost" href="#/loja/sugestoes">💡 Enviar uma sugestão</a></div>
    ${d.rows.length ? html`<div class="ax-news">${d.rows.map((r) => html`<article class="${r.unread ? 'new' : ''}"><div class="ic">${AX_AREA_IC[r.area] || '✨'}</div><div class="grow"><div class="small muted">${fmt.date(r.published_at)}${r.area && d.areas[r.area] ? ` · ${d.areas[r.area]}` : ''}${r.unread ? html` <span class="badge green">Novo</span>` : ''}</div><h3>${r.title}</h3><p>${r.body}</p>${r.from_suggestion ? html`<span class="small muted">💡 Pedido pelos clientes${r.votes ? ` · ${r.votes} voto(s)` : ''}</span>` : ''}</div></article>`)}</div>` : html`<div class="card"><div class="empty">Nenhuma novidade publicada ainda.</div></div>`}`);
  if (d.unread) POST('/store/changelog/seen').catch(() => {});
}, S);

// ---------------- SITE: BLOG, DEPOIMENTOS E AVISO DE STATUS ----------------
route('/master/site', async (q) => {
  const page = layout('Site: blog, depoimentos e status');
  mount(page, html`<div class="banner info small">Páginas do site: <a href="/blog" target="_blank">Blog</a> · <a href="/ajuda" target="_blank">Central de ajuda</a> · <a href="/calculadora" target="_blank">Calculadora</a> · <a href="/comparar-planos" target="_blank">Comparar planos</a> · <a href="/status" target="_blank">Status</a>. O WhatsApp de vendas e a medição de visitas ficam em Configurações.</div><div class="card" id="stb"></div>`);
  tabs($('#stb'), ['📝 Blog', '⭐ Depoimentos', '🚦 Aviso de status', '📱 App nas lojas'], async (i, body) => {
    if (i === 0) return guard(async () => {
      const rows = await GET('/master/blog-posts');
      const form = (r) => openForm({ title: r ? 'Editar artigo' : 'Novo artigo', size: 'lg', fields: [{ name: 'title', label: 'Título', required: true }, { name: 'slug', label: 'Endereço (opcional)', col: 6, help: '/blog/<endereço>' }, { name: 'category', label: 'Categoria', col: 6 }, { name: 'summary', label: 'Resumo (aparece no Google)', type: 'textarea', required: true },
        { name: 'body', label: 'Texto', type: 'textarea', required: true, help: 'Parágrafos separados por linha em branco. "## " no início vira título; "- " vira lista; **texto** vira negrito.' }, { name: 'published', label: 'Publicado', type: 'checkbox' }], values: r || { published: true, category: 'Gestão' },
      onSubmit: async (v) => { const b = { ...v, slug: v.slug || undefined, published: !!v.published }; if (r) await PUT('/master/blog-posts/' + r.id, b); else await POST('/master/blog-posts', b); toast('Artigo salvo', 'ok'); renderRoute(); } });
      dataTable(body, { rows, toolbar: html`<button class="btn green" id="bpn">${icon('plus')} Novo artigo</button>`, columns: [{ key: 'title', label: 'Artigo', fmt: (v, r) => html`<b>${v}</b><div class="small muted">/blog/${r.slug} · ${r.category}</div>` }, { key: 'published', label: 'Situação', fmt: (v) => (v ? html`<span class="badge green">Publicado</span>` : html`<span class="badge gray">Rascunho</span>`) }, { key: 'published_at', label: 'Data', fmt: fmt.date }],
        actions: (r) => [{ label: 'Ver', onClick: () => window.open('/blog/' + r.slug, '_blank', 'noopener') }, { label: 'Editar', onClick: () => form(r) }, { label: 'Excluir', cls: 'danger', onClick: () => guard(async () => { if (await confirmBox(`Excluir o artigo "${r.title}"?`)) { await DEL('/master/blog-posts/' + r.id); renderRoute(); } }) }] });
      $('#bpn', body).onclick = () => form(null);
    });
    if (i === 1) return guard(async () => {
      const rows = await GET('/master/testimonials');
      const ST = { pending: ['Aguardando', 'amber'], approved: ['Publicado', 'green'], hidden: ['Oculto', 'gray'] };
      mount(body, html`<p class="small muted">As lojas enviam depoimentos em Sugestões de melhoria. Só aparecem no site depois que você publica, e apenas os que têm a autorização do cliente.</p><div id="tsl"></div>`);
      dataTable($('#tsl', body), { rows, empty: 'Nenhum depoimento recebido ainda.', columns: [{ key: 'body', label: 'Depoimento', fmt: (v, r) => html`<div style="white-space:normal;max-width:520px">"${v}"</div><div class="small muted">${r.author}${r.role ? ` · ${r.role}` : ''} · ${r.store}${r.city ? ` · ${r.city}` : ''} · ${'★'.repeat(r.rating)}</div>` }, { key: 'consent', label: 'Autorizou', fmt: (v) => (v ? '✓' : '—') }, { key: 'status', label: 'Situação', fmt: (v) => html`<span class="badge ${ST[v][1]}">${ST[v][0]}</span>` }],
        actions: (r) => [{ label: 'Publicar', cls: 'green', show: r.status !== 'approved', onClick: () => guard(async () => { await POST(`/master/testimonials/${r.id}/status`, { status: 'approved' }); renderRoute(); }) }, { label: 'Ocultar', show: r.status !== 'hidden', onClick: () => guard(async () => { await POST(`/master/testimonials/${r.id}/status`, { status: 'hidden' }); renderRoute(); }) }] });
    });
    if (i === 3) return guard(async () => {
      const st = await GET('/master/settings'); const v = (st.find ? st.find((x) => x.key === 'app_stores')?.value : st.app_stores) || {};
      const fields = [{ name: 'android_package', label: 'Nome do pacote Android', placeholder: 'online.arcasistemas.app', col: 6 }, { name: 'play_url', label: 'Link na Google Play (depois de publicado)', col: 6 }, { name: 'android_sha256', label: 'Impressão digital SHA-256 do certificado (Play Console → Integridade do app)', type: 'textarea', placeholder: 'AA:BB:CC:…' }, { name: 'appstore_url', label: 'Link na App Store (depois de publicado)' }];
      const form = document.createElement('form'); form.className = 'form';
      mount(form, html`<div class="c12 ap-guide"><h4 style="margin:0 0 6px">Como publicar</h4><ol class="small">
        <li><b>Google Play</b>: crie a conta de desenvolvedor (US$ 25, uma vez) em play.google.com/console, no nome da empresa.</li>
        <li>Abra <b>pwabuilder.com</b>, digite <b>${location.origin}</b> e gere o pacote Android. Use o mesmo nome de pacote preenchido aqui.</li>
        <li>Envie o pacote no Play Console. Em <b>Integridade do app</b>, copie a impressão digital SHA-256 e cole aqui: o site passa a publicar <a href="/.well-known/assetlinks.json" target="_blank">/.well-known/assetlinks.json</a> e o app abre sem a barra do navegador.</li>
        <li><b>App Store</b>: precisa da conta Apple Developer (US$ 99 por ano) e de um Mac com Xcode. No PWABuilder, gere o pacote iOS e publique pelo Xcode. A Apple revisa cada versão.</li>
        <li>Enquanto isso, qualquer pessoa já pode instalar pelo navegador em <b>Minha conta → Instalar o app</b>.</li></ol></div>
        ${fields.map((x) => fieldHtml(x, v[x.name]))}<div class="c12"><button class="btn green">Salvar</button></div>`);
      body.appendChild(form);
      form.onsubmit = (e) => { e.preventDefault(); guard(async () => { const x = readForm(form, fields); await PUT('/master/settings/app_stores', { android_package: x.android_package || '', android_sha256: x.android_sha256 || '', play_url: x.play_url || '', appstore_url: x.appstore_url || '' }); toast('Salvo', 'ok'); }); };
    });
    if (i === 2) return guard(async () => {
      const n = await GET('/master/status-notice');
      const fields = [{ name: 'active', label: 'Mostrar aviso na página de status e no painel das lojas', type: 'checkbox' }, { name: 'level', label: 'Tipo', type: 'select', empty: false, options: [['info', 'Informação'], ['warning', 'Manutenção / instabilidade']], col: 6 }, { name: 'until', label: 'Até (opcional)', type: 'datetime-local', col: 6 }, { name: 'message', label: 'Mensagem', type: 'textarea', placeholder: 'Ex.: Manutenção programada domingo das 2h às 3h. O PDV continua vendendo sem internet.' }];
      const form = document.createElement('form'); form.className = 'form';
      mount(form, html`${fields.map((x) => fieldHtml(x, x.name === 'until' && n.until ? (() => { const d = new Date(n.until); return `${localISO(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; })() : n[x.name]))}<div class="c12"><button class="btn green">Salvar aviso</button> <a class="btn ghost" href="/status" target="_blank">Ver página de status</a></div>`);
      body.appendChild(form);
      form.onsubmit = (e) => { e.preventDefault(); guard(async () => { const v = readForm(form, fields); await PUT('/master/status-notice', { active: !!v.active, level: v.level, message: v.message || '', until: v.until ? new Date(v.until).toISOString() : null }); toast('Aviso salvo', 'ok'); }); };
    });
  }, q.t === 'depoimentos' ? 1 : 0);
}, M);
