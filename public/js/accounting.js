/* Area do contador: portal do contador (multiempresa) e tela "Contabilidade" da loja. */
'use strict';
const AC = { roles: ['accountant'], auth: true };
const AC_EXT = { pdf: 'application/pdf', xml: 'text/xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', zip: 'application/zip', csv: 'text/csv', txt: 'text/plain',
  ofx: 'application/x-ofx', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const AC_ICON = { pdf: '📕', xml: '🧾', png: '🖼️', jpg: '🖼️', jpeg: '🖼️', webp: '🖼️', zip: '🗜️', xlsx: '📗', xls: '📗', csv: '📗', docx: '📘', ofx: '🏦', txt: '📄' };
const AC_ST = { new: ['Novo', 'amber'], seen: ['Visto', 'blue'], paid: ['Paga', 'green'], archived: ['Arquivado', 'gray'] };
const AC_RQ = { open: ['Aguardando a loja', 'amber'], answered: ['Respondida', 'blue'], done: ['Concluída', 'green'], cancelled: ['Cancelada', 'gray'] };
const acExt = (n) => String(n || '').split('.').pop().toLowerCase();
const acSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const acComp = (m) => (m ? ptMonthLabel(m) : '');
const acDue = (d) => { if (!d) return ''; const n = pgDays(d); return n < 0 ? `venceu há ${-n} dia(s)` : n === 0 ? 'vence hoje' : `vence em ${n} dia(s)`; };
const acBadge = (map, s) => { const [t, c] = map[s] || [s, '']; return html`<span class="badge ${c}">${t}</span>`; };
const acCnpj = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : v || ''; };
const REGIMES = { simples: 'Simples Nacional', mei: 'MEI', presumido: 'Lucro Presumido', real: 'Lucro Real' };

/** Janela de envio de documento (contador ou loja). */
function acUploadModal({ title, url, categories, guides, defaults = {}, toStore, onDone }) {
  const m = modal({ title, size: 'sm', footer: true, body: html`<form class="form" id="acup">
    <label class="f c12 ac-drop" id="acdrop"><input type="file" name="file" required accept=".pdf,.xml,.png,.jpg,.jpeg,.webp,.zip,.csv,.txt,.ofx,.xlsx,.xls,.docx"><span>📎 <b>Escolha o arquivo</b> ou arraste aqui<small>PDF, XML, imagem, planilha, ZIP · até 10 MB</small></span></label>
    <label class="f c12">Tipo de documento<select name="category">${Object.entries(categories).map(([k, l]) => html`<option value="${k}" ${k === (defaults.category || (toStore ? 'das' : 'nota_compra')) ? raw('selected') : ''}>${l}</option>`)}</select></label>
    <label class="f c12">Título<input name="title" maxlength="160" placeholder="Ex.: DAS de novembro"></label>
    <label class="f c6">Competência<input type="month" name="competence" value="${defaults.competence || monthShift(today().slice(0, 7), -1)}"></label>
    <label class="f c6 acg">Vencimento<input type="date" name="due_date"></label>
    <label class="f c6 acg">Valor (R$)<input type="number" step="0.01" min="0" name="amount"></label>
    <label class="f c12">Observação<textarea name="notes" rows="2" maxlength="1000"></textarea></label></form>` });
  mount(m.footer, html`<div class="grow"></div><button class="btn ghost" data-close>Cancelar</button><button class="btn green" id="acsend">Enviar</button>`);
  $('[data-close]', m.footer).onclick = m.close;
  const f = $('#acup', m.body), sel = f.elements.category;
  const syncG = () => $$('.acg', f).forEach((x) => x.classList.toggle('hidden', !guides.includes(sel.value)));
  sel.onchange = syncG; syncG();
  const drop = $('#acdrop', m.body), inp = f.elements.file;
  const showName = () => { const fl = inp.files[0]; if (fl) $('span', drop).innerHTML = toHtml(html`📎 <b>${fl.name}</b><small>${acSize(fl.size)} · toque para trocar</small>`); };
  inp.onchange = showName;
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) { inp.files = e.dataTransfer.files; showName(); } };
  $('#acsend', m.footer).onclick = () => guard(async () => {
    const fl = inp.files[0];
    if (!fl) throw new Error('Escolha o arquivo');
    if (fl.size > 10 * 1048576) throw new Error('Arquivo maior que 10 MB');
    const type = AC_EXT[acExt(fl.name)] || fl.type;
    if (!type) throw new Error('Tipo de arquivo não aceito');
    const v = Object.fromEntries(new FormData(f).entries()); delete v.file;
    if (!guides.includes(v.category)) { delete v.due_date; delete v.amount; }
    const b = $('#acsend', m.footer); b.disabled = true; b.textContent = 'Enviando…';
    try { await api('POST', url + qs({ ...v, ...defaults.extra, file_name: fl.name }), fl, { raw: true, type }); } finally { b.disabled = false; b.textContent = 'Enviar'; }
    m.close(); toast('Documento enviado', 'ok'); onDone && onDone();
  });
}

function acDocCard(d, { base, side, onPaid }) {
  const mine = (side === 'accountant') === (d.direction === 'to_store');
  const ext = acExt(d.file_name);
  const late = d.is_guide && d.due_date && !['paid', 'archived'].includes(d.status) && pgDays(d.due_date) < 0;
  return html`<div class="ac-doc ${late ? 'late' : ''} ${d.status}"><span class="ic">${AC_ICON[ext] || '📄'}</span>
    <div class="grow"><b>${d.title}</b><div class="small muted">${d.category_text}${d.competence ? ` · ${acComp(d.competence)}` : ''} · ${mine ? 'enviado por você' : side === 'accountant' ? 'enviado pela loja' : 'enviado pelo contador'} ${ago(d.created_at)}</div>
      ${d.is_guide && (d.due_date || d.amount) ? html`<div class="ac-guide">${d.amount ? html`<b>${fmt.money(d.amount)}</b>` : ''}${d.due_date ? html`<span>${fmt.date(d.due_date)} · ${d.status === 'paid' ? 'paga' : acDue(d.due_date)}</span>` : ''}</div>` : ''}
      ${d.notes ? html`<div class="small" style="margin-top:4px">${d.notes}</div>` : ''}</div>
    <div class="ac-doc-a">${late ? html`<span class="badge red">Vencida</span>` : acBadge(AC_ST, d.status)}
      <button class="btn ghost sm" data-dl="${d.id}" title="${d.file_name}">⬇ Baixar</button>
      ${onPaid && d.is_guide && d.direction === 'to_store' && d.status !== 'paid' ? html`<button class="btn green sm" data-paid="${d.id}">✓ Paguei</button>` : ''}</div></div>`;
}
function acBindDocs(root, base, onPaid, reload) {
  $$('[data-dl]', root).forEach((b) => b.onclick = () => { download(`${base}/${b.dataset.dl}/file`); setTimeout(reload, 1200); });
  $$('[data-paid]', root).forEach((b) => b.onclick = () => guard(async () => { if (await confirmBox('Marcar esta guia como paga? O contador será avisado.', { danger: false, okLabel: 'Sim, já paguei' })) { await onPaid(b.dataset.paid); toast('Guia marcada como paga', 'ok'); reload(); } }));
}
function acThread(r, side) {
  return html`<div class="ac-req ${r.status}"><div class="row space"><div><b>${r.title}</b><div class="small muted">aberta por ${r.opened_by_side === 'accountant' ? 'contador' : 'loja'} · ${fmt.dt(r.created_at)}${r.due_date ? ` · prazo ${fmt.date(r.due_date)}` : ''}</div></div>${acBadge(AC_RQ, r.status)}</div>
    <div class="ac-msgs">${r.messages.map((m) => html`<div class="ac-msg ${m.side === side ? 'me' : ''}"><small>${m.author_name || ''} · ${fmt.dt(m.created_at)}</small><p>${m.body}</p>${m.document_id ? html`<button class="btn ghost sm" data-mdl="${m.document_id}">📎 ${m.document_name}</button>` : ''}</div>`)}</div>
    ${['done', 'cancelled'].includes(r.status) ? '' : html`<form class="ac-reply" data-rq="${r.id}"><textarea name="body" rows="2" placeholder="Escreva uma resposta…" required maxlength="4000"></textarea>
      <div class="row" style="gap:6px">${side === 'store' ? html`<label class="btn ghost sm ac-att">📎 Anexar<input type="file" name="file" hidden></label>` : ''}<span class="small muted grow ac-attn"></span>
        ${side === 'accountant' ? html`<button type="button" class="btn ghost sm" data-done="${r.id}">✓ Concluir</button>` : ''}<button class="btn green sm">Responder</button></div></form>`}
    ${side === 'accountant' && ['done', 'cancelled'].includes(r.status) ? html`<button class="btn ghost sm" data-reopen="${r.id}">Reabrir</button>` : ''}</div>`;
}

// =====================================================================
// PORTAL DO CONTADOR
// =====================================================================
route('/contador', async () => {
  const page = layout('Meus clientes');
  const [d, me] = await Promise.all([GET('/accountant/clients'), GET('/accountant/me')]);
  const a = me.accountant, cl = d.clients;
  const sum = (k) => cl.reduce((t, c) => t + Number(c[k] || 0), 0);
  let filter = 'all', q = '';
  mount(page, html`<div class="pg">${pgHero({ pill: '🧮 Portal do contador', title: `Olá, ${a.full_name.split(' ')[0]}!`, text: html`${a.firm_name ? html`<b>${a.firm_name}</b> · ` : ''}${a.crc ? `CRC ${a.crc} · ` : ''}As lojas que usam o ARCA liberam o acesso para você acompanhar o fechamento, os documentos e a folha de ponto.`,
      actions: html`<button class="btn lg lp-white" id="acinv">➕ Trazer um cliente</button><a class="btn pd-glass" href="#/revenda/comissoes">💰 Minhas comissões</a>`,
      stats: [['Clientes', cl.length, ''], ['Documentos novos', sum('new_docs'), 'enviados pelas lojas'], ['Respostas', sum('answered'), 'pendências respondidas'], ['Guias vencidas', sum('late_guides'), 'não marcadas como pagas']] })}
    ${d.inbox.length ? html`<div class="card"><h3>📥 Novidades</h3><div class="ac-inbox">${d.inbox.slice(0, 8).map((i) => html`<a href="#/contador/cliente?id=${i.company_id}&tab=${i.kind === 'doc' ? 1 : 3}"><span>${i.kind === 'doc' ? '📄' : '💬'}</span><div class="grow"><b>${i.trade_name}</b><small>${i.kind === 'doc' ? 'enviou' : 'respondeu'}: ${i.title}</small></div><em>${ago(i.at)}</em></a>`)}</div></div>` : ''}
    <div class="card"><div class="row space" style="gap:10px;flex-wrap:wrap">${pgChips('acf', [['all', 'Todos', cl.length], ['attn', 'Com novidades', cl.filter((c) => c.new_docs || c.answered).length], ['late', 'Guias vencidas', cl.filter((c) => c.late_guides).length]], 'all')}
      <input type="search" id="acq" placeholder="Buscar cliente ou CNPJ" style="max-width:260px"></div><div class="ac-grid" id="acl"></div></div></div>`);
  const draw = () => {
    const list = cl.filter((c) => (filter === 'attn' ? c.new_docs || c.answered : filter === 'late' ? c.late_guides : true) && (!q || `${c.trade_name} ${c.legal_name} ${c.cnpj}`.toLowerCase().includes(q)));
    mount($('#acl'), list.length ? list.map((c) => { const g = c.last_month_revenue > 0 ? (c.month_revenue / c.last_month_revenue - 1) * 100 : null; return html`<a class="ac-client" href="#/contador/cliente?id=${c.company_id}">
      <div class="row" style="gap:10px;flex-wrap:nowrap">${pgAv(c.trade_name)}<div style="min-width:0"><b class="pg-ell">${c.trade_name}</b><small class="pg-ell">${acCnpj(c.cnpj) || c.legal_name}${c.tax_regime ? ` · ${REGIMES[c.tax_regime] || c.tax_regime}` : ''}</small></div></div>
      <div class="ac-cnum"><div><small>Faturamento no mês</small><b>${fmt.money(c.month_revenue)}</b></div><div><small>Mês passado</small><b>${fmt.money(c.last_month_revenue)}</b>${g != null ? html`<em class="${g >= 0 ? 'ptpos' : 'ptneg'}">${g >= 0 ? '▲' : '▼'} ${fmt.pct(Math.abs(g))}</em>` : ''}</div></div>
      <div class="ac-tags">${c.new_docs ? html`<span class="amber">📄 ${c.new_docs} novo(s)</span>` : ''}${c.answered ? html`<span class="blue">💬 ${c.answered} resposta(s)</span>` : ''}${c.open_requests ? html`<span>⏳ ${c.open_requests} aguardando</span>` : ''}${c.late_guides ? html`<span class="red">⚠ ${c.late_guides} guia(s) vencida(s)</span>` : ''}
        ${c.source === 'referral' ? html`<span class="green">🤝 indicado por você</span>` : ''}<span>👥 ${c.staff}</span></div></a>`; })
      : html`<div class="empty">${cl.length ? 'Nenhum cliente neste filtro.' : html`Nenhuma loja liberou acesso ainda.<br><small>Peça ao seu cliente para abrir <b>Contabilidade</b> no ARCA e convidar você pelo e-mail <b>${a.email}</b> ou pelo código <b>${a.code}</b>.</small>`}</div>`);
  };
  pgBindChips('acf', (k) => { filter = k; draw(); });
  $('#acq').oninput = (e) => { q = e.target.value.toLowerCase(); draw(); };
  draw();
  $('#acinv').onclick = () => {
    const msg = `Olá! Uso o ARCA TROPICAL SISTEMAS PRO para acompanhar a contabilidade dos meus clientes. Para eu receber o fechamento do mês e os documentos direto pelo sistema: se você já usa o ARCA, abra Contabilidade e me convide pelo código ${a.code}. Se ainda não usa, cadastre a loja por este link: ${me.referral_link}`;
    const m = modal({ title: 'Trazer um cliente', size: 'sm', body: html`<p>Seu cliente já usa o ARCA? Peça para ele abrir <b>Contabilidade → Convidar contador</b> e informar:</p>
      <div class="ac-code"><small>Seu código</small><b>${a.code}</b><small>ou o e-mail ${a.email}</small></div>
      <p>Ainda não usa? Envie o seu link: a loja já fica ligada a você, com o acesso de consulta liberado, e você ganha comissão sobre as faturas do plano.</p><p><code class="secret">${me.referral_link}</code></p>
      <div class="row"><button class="btn ghost" id="cpl">Copiar mensagem</button><a class="btn green" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">Enviar por WhatsApp</a></div>` });
    $('#cpl', m.body).onclick = () => navigator.clipboard.writeText(msg).then(() => toast('Mensagem copiada', 'ok'));
  };
}, AC);

route('/contador/cliente', async (q) => {
  const id = Number(q.id);
  const page = layout('Cliente');
  const [d, me] = await Promise.all([GET(`/accountant/clients/${id}`), GET('/accountant/me')]);
  const c = d.company, P = d.perms, base = `/accountant/clients/${id}`;
  let month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : monthShift(today().slice(0, 7), -1);
  $('.topbar .title').textContent = c.trade_name;
  mount(page, html`<div class="pg"><section class="ac-head card"><div class="row" style="gap:14px;flex-wrap:nowrap">${pgAv(c.trade_name)}<div style="min-width:0"><a class="small" href="#/contador">‹ Meus clientes</a><h2 style="margin:2px 0">${c.trade_name}</h2>
      <div class="small muted">${c.legal_name}${c.cnpj ? ` · CNPJ ${acCnpj(c.cnpj)}` : ''}${c.tax_regime ? ` · ${REGIMES[c.tax_regime] || c.tax_regime}` : ''}${c.city ? ` · ${c.city}/${c.state || ''}` : ''}</div></div></div>
    <div class="row" style="gap:8px">${c.owner_whatsapp || c.whatsapp || c.owner_phone ? html`<button class="btn wa" id="acwa">WhatsApp</button>` : ''}${c.owner_email || c.email ? html`<a class="btn ghost" href="mailto:${c.owner_email || c.email}">E-mail</a>` : ''}</div></section>
    <div id="act"></div></div>`);
  const wa = $('#acwa'); if (wa) wa.onclick = () => waOpen(c.owner_whatsapp || c.whatsapp || c.owner_phone, `Olá, ${(c.owner_name || '').split(' ')[0]}! Aqui é ${me.accountant.firm_name || me.accountant.full_name}, sobre a contabilidade da ${c.trade_name}.`);
  const locked = (what) => html`<div class="empty">🔒 A loja não liberou ${what} para você.<br><small>O proprietário pode liberar em Contabilidade → permissões do contador.</small></div>`;
  const monthNav = (id2) => html`<div class="pt-mnav"><button class="btn ghost sm" data-mv="-1">‹</button><b>${ptMonthLabel(month)}</b><button class="btn ghost sm" data-mv="1" ${month >= today().slice(0, 7) ? raw('disabled') : ''}>›</button></div>`;
  const bindNav = (box, redraw) => $$('[data-mv]', box).forEach((b) => b.onclick = () => { month = monthShift(month, Number(b.dataset.mv)); redraw(); });

  const closingTab = async (box) => {
    if (!P.closing) return mount(box, locked('o fechamento do mês'));
    const f = await GET(`${base}/closing?month=${month}`);
    const r = f.dre, ticket = f.sales.count ? f.sales.net / f.sales.count : 0, maxM = Math.max(1, ...f.methods.map((x) => x.total));
    mount(box, html`<div class="row space" style="flex-wrap:wrap;gap:10px">${monthNav()}<button class="btn green" id="acx">⬇ Baixar fechamento (Excel)</button></div>
      <div class="ac-kpis">${[['Receita líquida', fmt.money(r.net_revenue), `${f.sales.count} venda(s) · ticket ${fmt.money(ticket)}`], ['Lucro bruto', fmt.money(r.gross_profit), `margem ${fmt.pct(r.gross_margin_pct)}`],
        ['Resultado do mês', fmt.money(r.net_result), 'lucro bruto − despesas'], ['Compras recebidas', fmt.money(f.purchases_total), `${f.purchases.length} compra(s)`], ['Contas pagas', fmt.money(f.paid_total), `${f.paid.length} lançamento(s)`], ['Cancelamentos', fmt.money(f.cancelled.total), `${f.cancelled.count} venda(s)`]]
        .map(([k, v, e]) => html`<div><small>${k}</small><b>${v}</b><em>${e}</em></div>`)}</div>
      <div class="grid2"><div class="card"><h3>DRE gerencial</h3><table class="ac-dre">${[['Receita bruta', r.gross_revenue], ['(−) Descontos', -r.discounts], ['= Receita líquida', r.net_revenue, 1], ['(−) Custo das mercadorias', -r.cogs], ['= Lucro bruto', r.gross_profit, 1],
          ...r.expenses.map((e) => [`(−) ${e.category}`, -e.total]), ['(+) Outras receitas', r.other_income], ['= Resultado', r.net_result, 2]].map(([k, v, b]) => html`<tr class="${b ? 't' + b : ''}"><td>${k}</td><td class="${v < 0 ? 'ptneg' : ''}">${fmt.money(v)}</td></tr>`)}</table></div>
        <div class="card"><h3>Formas de pagamento</h3>${f.methods.length ? f.methods.map((m) => html`<div class="pg-use"><div class="row space"><span>${m.label} <small class="muted">${m.sales} venda(s)</small></span><b>${fmt.money(m.total)}</b></div>${pgMeter(m.total, maxM, 'green')}</div>`) : html`<p class="muted">Sem vendas no mês.</p>`}
          <h3 style="margin-top:16px">Posição atual</h3><div class="cr-lines"><div><span>Contas a pagar em aberto</span><b>${fmt.money(f.position.payables_open)}</b></div><div><span>… vencidas</span><b class="${f.position.payables_overdue > 0 ? 'ptneg' : ''}">${fmt.money(f.position.payables_overdue)}</b></div>
          <div><span>Contas a receber em aberto</span><b>${fmt.money(f.position.receivables_open)}</b></div><div><span>Estoque a preço de custo</span><b>${fmt.money(f.position.stock_value)}</b></div></div></div></div>
      <div class="card"><h3>Vendas por NCM</h3><div id="acncm"></div></div>
      <div class="grid2"><div class="card"><h3>Compras recebidas</h3><div id="acpu"></div></div><div class="card"><h3>Contas pagas</h3><div id="acpa"></div></div></div>
      <p class="small muted">${f.note}</p>`);
    dataTable($('#acncm', box), { rows: f.ncm, search: false, pageSize: 15, empty: 'Sem vendas no mês.', columns: [{ key: 'ncm', label: 'NCM' }, { key: 'sales', label: 'Vendas', num: true }, { key: 'qty', label: 'Quantidade', num: true, fmt: (v) => fmt.num(v) }, { key: 'total', label: 'Total', num: true, fmt: fmt.money }] });
    dataTable($('#acpu', box), { rows: f.purchases, search: false, pageSize: 10, empty: 'Nenhuma compra recebida.', columns: [{ key: 'day', label: 'Data', fmt: fmt.date }, { key: 'supplier', label: 'Fornecedor' }, { key: 'total', label: 'Total', num: true, fmt: fmt.money }] });
    dataTable($('#acpa', box), { rows: f.paid, search: false, pageSize: 10, empty: 'Nenhuma conta paga.', columns: [{ key: 'paid_at', label: 'Pago em', fmt: fmt.date }, { key: 'description', label: 'Descrição' }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }] });
    bindNav(box, () => closingTab(box));
    $('#acx', box).onclick = () => download(`${base}/closing.xlsx?month=${month}`);
  };

  const docsTab = async (box) => {
    if (!P.documents) return mount(box, locked('a troca de documentos'));
    const docs = await GET(`${base}/documents`);
    let side = 'all';
    const draw = () => {
      const list = docs.filter((x) => (side === 'all' ? x.status !== 'archived' : side === 'in' ? x.direction === 'to_accountant' : side === 'out' ? x.direction === 'to_store' : x.status === 'archived'));
      mount($('#acdl', box), list.length ? list.map((x) => acDocCard(x, { side: 'accountant' })) : html`<div class="empty">Nenhum documento aqui.</div>`);
      acBindDocs(box, `${base}/documents`, null, () => docsTab(box));
    };
    mount(box, html`<div class="row space" style="flex-wrap:wrap;gap:10px">${pgChips('acds', [['all', 'Todos', docs.filter((x) => x.status !== 'archived').length], ['in', 'Recebidos da loja', docs.filter((x) => x.direction === 'to_accountant').length], ['out', 'Enviados por mim', docs.filter((x) => x.direction === 'to_store').length], ['arch', 'Arquivados']], 'all')}
      <button class="btn green" id="acup">⬆ Enviar documento</button></div><div class="ac-docs" id="acdl"></div>`);
    pgBindChips('acds', (k) => { side = k; draw(); });
    draw();
    $('#acup', box).onclick = () => acUploadModal({ title: `Enviar para ${c.trade_name}`, url: `${base}/documents`, categories: me.categories, guides: me.guides, toStore: true, onDone: () => docsTab(box) });
  };

  const hrTab = async (box) => {
    if (!P.hr) return mount(box, locked('o departamento pessoal'));
    const h = await GET(`${base}/hr?month=${month}`);
    const KIND = { abono: 'Abono', folga: 'Folga', atestado: 'Atestado', ferias: 'Férias', feriado: 'Feriado' };
    mount(box, html`<div class="row space" style="flex-wrap:wrap;gap:10px">${monthNav()}<button class="btn green" id="acts">⬇ Folha de ponto (Excel)</button></div>
      <div class="card"><h3>Funcionários e ponto do mês</h3><div id="ache"></div>${h.salary_visible ? '' : html`<p class="small muted">Salários não liberados pela loja.</p>`}</div>
      <div class="card"><h3>Ocorrências do mês</h3>${h.occurrences.length ? html`<div class="ac-occ">${h.occurrences.map((o) => html`<div><b>${fmt.date(o.day)}</b> ${o.name} · <span class="badge blue">${KIND[o.kind] || o.kind}</span>${o.note ? ` ${o.note}` : ''}</div>`)}</div>` : html`<p class="muted">Nenhum abono, atestado, férias ou folga lançado.</p>`}</div>`);
    const hm = (m) => { const s = m < 0 ? '−' : ''; m = Math.abs(Math.round(m)); return `${s}${String(Math.floor(m / 60)).padStart(2, '0')}h${String(m % 60).padStart(2, '0')}`; };
    dataTable($('#ache', box), { rows: h.employees, search: false, empty: 'Nenhum funcionário.', columns: [
      { key: 'name', label: 'Nome', fmt: (v, r) => html`<b>${v}</b><div class="small muted">${r.job_title || ROLE_NAMES[r.role] || ''}${r.status !== 'active' ? ' · inativo' : ''}</div>` },
      { key: 'cpf', label: 'CPF', fmt: (v) => v || '—' }, { key: 'admission_date', label: 'Admissão', fmt: (v) => (v ? fmt.date(v) : '—') },
      ...(h.salary_visible ? [{ key: 'salary', label: 'Salário', num: true, fmt: (v) => (v ? fmt.money(v) : '—') }] : []),
      { key: 'totals', label: 'Dias', num: true, fmt: (t, r) => (r.clock_enabled ? t.worked_days : '—') }, { key: 'worked', label: 'Horas', num: true, fmt: (_v, r) => (r.clock_enabled ? hm(r.totals.worked) : '—') },
      { key: 'extra', label: 'Extras', num: true, fmt: (_v, r) => (r.clock_enabled && r.totals.extra ? html`<span class="ptpos">${hm(r.totals.extra)}</span>` : '—') },
      { key: 'abs', label: 'Faltas', num: true, fmt: (_v, r) => (r.clock_enabled ? (r.totals.absences ? html`<span class="ptneg">${r.totals.absences}</span>` : 0) : '—') },
      { key: 'late', label: 'Atrasos', num: true, fmt: (_v, r) => (r.clock_enabled && r.totals.late_days ? `${r.totals.late_days} (${r.totals.late_min} min)` : '—') }] });
    bindNav(box, () => hrTab(box));
    $('#acts', box).onclick = () => download(`${base}/timesheet.xlsx?month=${month}`);
  };

  const reqTab = async (box) => {
    const reqs = await GET(`${base}/requests`);
    mount(box, html`<div class="row space"><p class="muted" style="margin:0">Peça documentos ou informações. A loja recebe aviso no painel e por e-mail.</p><button class="btn green" id="acnr">➕ Nova pendência</button></div>
      <div class="ac-reqs">${reqs.length ? reqs.map((r) => acThread(r, 'accountant')) : html`<div class="empty">Nenhuma pendência com esta loja.</div>`}</div>`);
    $('#acnr', box).onclick = () => openForm({ title: 'Nova pendência', size: 'sm', fields: [{ name: 'title', label: 'O que você precisa?', required: true, placeholder: 'Ex.: Extrato bancário de novembro' }, { name: 'body', label: 'Detalhes', type: 'textarea', required: true }, { name: 'due_date', label: 'Prazo (opcional)', type: 'date' }],
      submitLabel: 'Enviar para a loja', onSubmit: async (v) => { await POST(`${base}/requests`, v); toast('Pendência enviada', 'ok'); reqTab(box); } });
    $$('form[data-rq]', box).forEach((f) => f.onsubmit = (e) => { e.preventDefault(); guard(async () => { await POST(`/accountant/requests/${f.dataset.rq}/messages`, { body: f.elements.body.value }); toast('Resposta enviada', 'ok'); reqTab(box); }); });
    $$('[data-done]', box).forEach((b) => b.onclick = () => guard(async () => { await POST(`/accountant/requests/${b.dataset.done}/status`, { status: 'done' }); reqTab(box); }));
    $$('[data-reopen]', box).forEach((b) => b.onclick = () => guard(async () => { await POST(`/accountant/requests/${b.dataset.reopen}/status`, { status: 'open' }); reqTab(box); }));
    $$('[data-mdl]', box).forEach((b) => b.onclick = () => download(`${base}/documents/${b.dataset.mdl}/file`));
  };

  const dataTab = (box) => mount(box, html`<div class="card"><h3>Dados cadastrais</h3><div class="ac-data">${[['Razão social', c.legal_name], ['Nome fantasia', c.trade_name], ['CNPJ', acCnpj(c.cnpj)], ['Inscrição estadual', c.state_registration], ['Inscrição municipal', c.city_registration],
      ['Regime tributário', REGIMES[c.tax_regime] || c.tax_regime], ['CNAE', c.cnae], ['Endereço', [c.street && `${c.street}${c.number ? ', ' + c.number : ''}`, c.complement, c.district, c.city && `${c.city}/${c.state || ''}`, c.zip].filter(Boolean).join(' · ')],
      ['Responsável', c.owner_name], ['Contato', [c.owner_whatsapp || c.whatsapp || c.owner_phone || c.phone, c.owner_email || c.email].filter(Boolean).join(' · ')]]
      .map(([k, v]) => html`<div><small>${k}</small><b>${v || '—'}</b></div>`)}</div>
    <h3 style="margin-top:16px">O que a loja liberou para você</h3><div class="pg-mods">${[['closing', 'Fechamento do mês'], ['documents', 'Documentos'], ['hr', 'Departamento pessoal'], ['hr_salary', 'Salários']].map(([k, l]) => html`<span class="${P[k] ? 'on' : ''}">${P[k] ? '✓' : '–'} ${l}</span>`)}</div>
    <p class="small muted">Acesso desde ${fmt.date(d.since)}${d.source === 'referral' ? ' · loja indicada por você' : ''}.</p></div>`);

  tabs($('#act'), ['📊 Fechamento do mês', '📁 Documentos', '👥 Departamento pessoal', '✅ Pendências', '🏢 Dados da empresa'],
    (i, box) => guard(() => [closingTab, docsTab, hrTab, reqTab, dataTab][i](box)), Number(q.tab) || 0);
}, AC);

route('/contador/perfil', async () => {
  const page = layout('Meu cadastro');
  const me = await GET('/accountant/me'); const a = me.accountant;
  mount(page, html`<div class="pg">${pgHero({ pill: '🧮 Portal do contador', title: a.firm_name || a.full_name, text: `${a.full_name}${a.crc ? ` · CRC ${a.crc}` : ''} · código ${a.code}` })}
    <div class="card"><h3>Seus dados</h3><form class="form" id="acpf">
      <label class="f c6">Escritório<input name="firm_name" value="${a.firm_name || ''}"></label><label class="f c6">CRC<input name="crc" value="${a.crc || ''}"></label>
      <label class="f c6">Telefone<input name="phone" value="${a.phone || ''}"></label><label class="f c6">WhatsApp<input name="whatsapp" value="${a.whatsapp || ''}"></label>
      <label class="f c6">Chave Pix (para receber comissões)<input name="pix_key" value="${a.pix_key || ''}"></label><label class="f c6">Dados bancários<input name="bank_info" value="${a.bank_info || ''}"></label>
      <div class="c12"><button class="btn green">Salvar</button> <a class="btn ghost" href="#/trocar-senha">Alterar senha</a></div></form>
      <p class="small muted">E-mail de acesso: ${a.email} · CPF/CNPJ ${a.document}. Para alterar, fale com o suporte.</p></div></div>`);
  $('#acpf').onsubmit = (e) => { e.preventDefault(); guard(async () => { await PUT('/accountant/me', Object.fromEntries(new FormData(e.target).entries())); toast('Dados salvos', 'ok'); }); };
}, AC);

// =====================================================================
// LOJA: CONTABILIDADE
// =====================================================================
route('/loja/contabilidade', async (q) => {
  const page = layout('Contabilidade');
  const d = await GET('/store/accounting');
  const demo = App.state.me.company?.is_demo;
  const owner = d.can_manage;
  const guides = d.documents.filter((x) => x.is_guide && x.direction === 'to_store' && x.status !== 'paid');
  const lateG = guides.filter((x) => x.due_date && pgDays(x.due_date) < 0);
  const newDocs = d.documents.filter((x) => x.direction === 'to_store' && x.status === 'new');
  const openReq = d.requests.filter((r) => r.status === 'open');
  const L = d.links;
  const permRow = (l) => html`<div class="ac-perms">${[['closing', '📊 Fechamento do mês', 'vendas, DRE, compras e contas'], ['documents', '📁 Documentos', 'troca de guias, notas e comprovantes'], ['hr', '👥 Departamento pessoal', 'funcionários e folha de ponto'], ['hr_salary', '💵 Salários', 'valor do salário na ficha']]
    .map(([k, t, s]) => html`<label class="${owner ? '' : 'ro'}"><input type="checkbox" data-perm="${k}" data-l="${l.id}" ${l.perms[k] ? raw('checked') : ''} ${owner ? '' : raw('disabled')}><span><b>${t}</b><small>${s}</small></span></label>`)}</div>`;
  mount(page, html`<div class="pg">${pgHero({ pill: '🧮 Contabilidade', title: L.length ? `Seu contador: ${L[0].firm_name || L[0].full_name}` : 'Conecte o seu contador',
      text: L.length ? 'Envie notas e comprovantes, receba as guias e responda as pendências num só lugar. O contador vê só o que você liberar.' : 'O contador recebe o fechamento do mês, a folha de ponto e os documentos direto do ARCA, sem planilha e sem WhatsApp. Você escolhe o que ele vê e pode retirar o acesso quando quiser.',
      actions: L.length ? html`<button class="btn lg lp-white" id="acsend">⬆ Enviar documento</button><button class="btn pd-glass" id="acask">💬 Falar com o contador</button>` : owner ? html`<button class="btn lg lp-white" id="acinv">➕ Convidar meu contador</button>` : '',
      stats: L.length ? [['Guias a pagar', guides.length, guides.length ? fmt.money(guides.reduce((t, g) => t + Number(g.amount || 0), 0)) : 'nada pendente'], ['Guias vencidas', lateG.length, lateG.length ? 'marque como pagas se já pagou' : 'tudo em dia ✓'],
        ['Documentos novos', newDocs.length, 'enviados pelo contador'], ['Pendências', openReq.length, openReq.length ? 'aguardando você' : 'nada pendente']] : [] })}
    ${demo ? html`<div class="banner warn">Na demonstração você pode explorar a tela; convites e envio de documentos ficam disponíveis depois de criar sua conta.</div>` : ''}
    ${L.length ? '' : html`<div class="grid2"><div class="card"><h3>Como funciona</h3><ol class="ac-steps"><li><b>Convide</b> o contador pelo e-mail ou código dele.</li><li><b>Escolha</b> o que ele pode ver: fechamento, documentos, departamento pessoal e salários.</li>
        <li><b>Troque documentos</b>: ele envia guias e holerites; você envia notas, extratos e comprovantes.</li><li><b>Pronto</b>: todo mês o fechamento já está lá para ele, sem você exportar nada.</li></ol></div>
      <div class="card"><h3>Seu contador ainda não usa o ARCA?</h3><p>Convide pelo e-mail dele: enviamos um convite para ele se cadastrar de graça como contador parceiro. Depois da aprovação, é só convidar de novo.</p><a class="btn ghost" href="/seja-contador" target="_blank">Ver a página para contadores</a></div></div>`}
    ${L.map((l) => html`<div class="card ac-link"><div class="row space" style="flex-wrap:wrap;gap:10px"><div class="row" style="gap:12px;flex-wrap:nowrap">${pgAv(l.firm_name || l.full_name)}<div><b>${l.firm_name || l.full_name}</b><div class="small muted">${l.full_name}${l.crc ? ` · CRC ${l.crc}` : ''} · ${l.email}</div><div class="small muted">acesso desde ${fmt.date(l.created_at)}${l.source === 'referral' ? ' · indicado no cadastro' : ''}</div></div></div>
      <div class="row" style="gap:8px">${l.whatsapp || l.phone ? html`<button class="btn wa sm" data-wa="${l.whatsapp || l.phone}">WhatsApp</button>` : ''}${owner ? html`<button class="btn danger sm" data-rv="${l.id}">Retirar acesso</button>` : ''}</div></div>
      <h4 style="margin:12px 0 6px">O que ${l.firm_name || l.full_name.split(' ')[0]} pode ver ${owner ? html`<small class="muted">(as alterações valem na hora)</small>` : ''}</h4>${permRow(l)}</div>`)}
    ${L.length && owner ? html`<p class="small"><a href="#" id="acinv2">➕ Adicionar outro contador</a></p>` : ''}
    ${L.length || d.documents.length ? html`<div id="actb"></div>` : ''}</div>`);

  const invite = () => openForm({ title: 'Convidar contador', size: 'sm', intro: html`<p class="small">Informe o e-mail ou o código do contador (começa com C). Se ele ainda não tiver cadastro, enviamos um convite.</p>`,
    fields: [{ name: 'contact', label: 'E-mail ou código do contador', required: true }, { type: 'section', label: 'O que ele pode ver' }, { name: 'closing', label: 'Fechamento do mês (vendas, DRE, compras e contas)', type: 'checkbox' },
      { name: 'documents', label: 'Troca de documentos', type: 'checkbox' }, { name: 'hr', label: 'Departamento pessoal (funcionários e folha de ponto)', type: 'checkbox' }, { name: 'hr_salary', label: 'Salários dos funcionários', type: 'checkbox' }],
    values: { closing: true, documents: true, hr: true, hr_salary: false }, submitLabel: 'Dar acesso',
    onSubmit: async (v) => { const r = await POST('/store/accounting/invite', { contact: v.contact, perms: { closing: !!v.closing, documents: !!v.documents, hr: !!v.hr, hr_salary: !!v.hr_salary } }); if (r.invited) { modal({ title: 'Convite enviado', size: 'sm', body: html`<p>${r.message}</p>` }); } else { toast(`Acesso liberado para ${r.accountant.firm_name || r.accountant.full_name}`, 'ok'); renderRoute(); } } });
  ['#acinv', '#acinv2'].forEach((s) => { const b = $(s); if (b) b.onclick = (e) => { e.preventDefault(); invite(); }; });
  $$('[data-wa]').forEach((b) => b.onclick = () => waOpen(b.dataset.wa, `Olá! Aqui é da ${App.state.me.company.trade_name}.`));
  $$('[data-rv]').forEach((b) => b.onclick = () => guard(async () => { if (await confirmBox('Retirar o acesso deste contador? Ele deixa de ver os dados da loja na hora. Os documentos já trocados continuam guardados aqui.')) { await POST(`/store/accounting/links/${b.dataset.rv}/revoke`); toast('Acesso retirado', 'ok'); renderRoute(); } }));
  $$('[data-perm]').forEach((cb) => cb.onchange = () => guard(async () => {
    const lid = cb.dataset.l; const perms = Object.fromEntries($$(`[data-l="${lid}"]`).map((x) => [x.dataset.perm, x.checked]));
    try { await PUT(`/store/accounting/links/${lid}`, perms); toast('Permissões atualizadas', 'ok'); } catch (e) { cb.checked = !cb.checked; throw e; }
  }));
  const sendDoc = () => acUploadModal({ title: 'Enviar documento ao contador', url: '/store/accounting/documents', categories: d.categories, guides: d.guides, toStore: false, defaults: { extra: { accountant_id: L[0]?.accountant_id } }, onDone: renderRoute });
  const sd = $('#acsend'); if (sd) sd.onclick = sendDoc;
  const ask = $('#acask'); if (ask) ask.onclick = () => openForm({ title: 'Falar com o contador', size: 'sm', fields: [{ name: 'title', label: 'Assunto', required: true }, { name: 'body', label: 'Mensagem', type: 'textarea', required: true }],
    submitLabel: 'Enviar', onSubmit: async (v) => { await POST('/store/accounting/requests', { ...v, accountant_id: L[0].accountant_id }); toast('Mensagem enviada', 'ok'); go('/loja/contabilidade?tab=1'); } });
  const tb = $('#actb'); if (!tb) return;
  const docBase = '/store/accounting/documents';
  tabs(tb, [`📥 Do contador${newDocs.length ? ` (${newDocs.length})` : ''}`, `✅ Pendências${openReq.length ? ` (${openReq.length})` : ''}`, '📤 Enviados por mim'], (i, box) => {
    if (i === 0 || i === 2) {
      const list = d.documents.filter((x) => (i === 0 ? x.direction === 'to_store' : x.direction === 'to_accountant'));
      const sorted = i === 0 ? [...list].sort((a, b) => (a.is_guide && a.status !== 'paid' ? 0 : 1) - (b.is_guide && b.status !== 'paid' ? 0 : 1)) : list;
      mount(box, html`${i === 2 && L.length ? html`<div class="row" style="justify-content:flex-end"><button class="btn green" id="acsend2">⬆ Enviar documento</button></div>` : ''}<div class="ac-docs">${sorted.length ? sorted.map((x) => acDocCard(x, { side: 'store', onPaid: true })) : html`<div class="empty">${i === 0 ? 'O contador ainda não enviou documentos.' : 'Você ainda não enviou documentos.'}</div>`}</div>`);
      acBindDocs(box, docBase, (id) => POST(`${docBase}/${id}/paid`), renderRoute);
      const s2 = $('#acsend2', box); if (s2) s2.onclick = sendDoc;
      return;
    }
    mount(box, html`<div class="ac-reqs">${d.requests.length ? d.requests.map((r) => acThread(r, 'store')) : html`<div class="empty">Nenhuma pendência. Quando o contador pedir algo, aparece aqui.</div>`}</div>`);
    $$('[data-mdl]', box).forEach((b) => b.onclick = () => download(`${docBase}/${b.dataset.mdl}/file`));
    $$('.ac-att input', box).forEach((inp) => inp.onchange = () => { $('.ac-attn', inp.closest('form')).textContent = inp.files[0] ? `📎 ${inp.files[0].name}` : ''; });
    $$('form[data-rq]', box).forEach((f) => f.onsubmit = (e) => { e.preventDefault(); guard(async () => {
      const fl = f.elements.file?.files[0]; let docId = null;
      if (fl) {
        const type = AC_EXT[acExt(fl.name)] || fl.type; if (!type) throw new Error('Tipo de arquivo não aceito');
        const rq = d.requests.find((r) => String(r.id) === f.dataset.rq);
        const doc = await api('POST', docBase + qs({ category: 'outro', title: `Resposta: ${rq.title}`.slice(0, 160), file_name: fl.name, request_id: rq.id, accountant_id: rq.accountant_id }), fl, { raw: true, type });
        docId = doc.id;
      }
      await POST(`/store/accounting/requests/${f.dataset.rq}/messages`, { body: f.elements.body.value, document_id: docId }); toast('Resposta enviada', 'ok'); go('/loja/contabilidade?tab=1');
    }); });
  }, Number(q.tab) || 0);
}, { auth: true, roles: ['owner', 'manager', 'finance', 'cashier', 'stockist', 'seller'], can: (me) => ['owner', 'manager', 'finance'].includes(me.user.role) || (me.user.permissions || []).includes('finance.view') });
