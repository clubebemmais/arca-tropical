/* Contas a pagar e a receber (tela propria, mais completa que a aba do Financeiro). */
'use strict';
const BL_METHODS = [['pix', 'Pix'], ['cash', 'Dinheiro'], ['transfer', 'Transferência / TED'], ['boleto', 'Boleto'], ['debit', 'Cartão de débito'], ['credit', 'Cartão de crédito'], ['check', 'Cheque'], ['other', 'Outro']];
const BL_PAY_CATS = ['Aluguel', 'Energia', 'Água', 'Internet e telefone', 'Folha de pagamento', 'Impostos', 'Fornecedores', 'Compras', 'Marketing', 'Manutenção', 'Contador', 'Sistema', 'Empréstimos', 'Outras despesas'];
const BL_REC_CATS = ['Vendas a prazo', 'Credário', 'Serviços', 'Aluguel recebido', 'Outras receitas'];

route('/loja/contas', async (q) => {
  const page = layout('Contas a pagar e receber');
  let type = q.t === 'receivable' ? 'receivable' : 'payable';
  const w = writable();
  const [sup, cus] = await Promise.all([GET('/store/suppliers').catch(() => []), GET('/store/customers').catch(() => [])]);
  let d, filter = q.f || 'open7', term = '', sel = new Set();
  const P = () => type === 'payable';
  const load = async () => { d = await GET('/store/finance/bills?type=' + type); sel = new Set(); };
  await load();

  const statusChip = (r) => r.status === 'cancelled' ? html`<span class="badge gray">Cancelada</span>` : r.status !== 'open' ? html`<span class="badge green">${P() ? 'Paga' : 'Recebida'}</span>`
    : r.overdue ? html`<span class="badge red">Vencida há ${-pgDays(r.due_date)}d</span>` : pgDays(r.due_date) === 0 ? html`<span class="badge amber">Vence hoje</span>` : html`<span class="badge blue">Em ${pgDays(r.due_date)}d</span>`;
  const match = (r) => {
    const n = pgDays(r.due_date);
    const ok = { overdue: r.status === 'open' && n < 0, today: r.status === 'open' && n === 0, open7: r.status === 'open' && n <= 7, month: r.status === 'open' && r.due_date.slice(0, 7) === today().slice(0, 7),
      open: r.status === 'open', done: r.status !== 'open' && r.status !== 'cancelled', cancelled: r.status === 'cancelled', all: true }[filter];
    return ok && (!term || `${r.description} ${r.party || ''} ${r.category || ''} ${r.doc_number || ''}`.toLowerCase().includes(term));
  };

  const draw = () => {
    const s = d.summary, other = P() ? 'a receber' : 'a pagar';
    const rows = d.rows.filter(match);
    const tot = rows.reduce((t, r) => t + Number(r.amount), 0);
    const cnt = (f) => d.rows.filter((r) => { const o = filter; filter = f; const m = match(r); filter = o; return m; }).length;
    mount(page, html`<div class="pg bl">
      ${pgHero({ pill: P() ? '📤 Contas a pagar' : '📥 Contas a receber', title: P() ? 'O que a loja tem a pagar' : 'O que a loja tem a receber',
        text: P() ? 'Lance boletos, aluguel, fornecedores e impostos; parcele ou repita todo mês e dê baixa em um toque. Cada baixa entra no fluxo de caixa.' : 'Acompanhe vendas a prazo, crediário e outros recebimentos. Cobre pelo WhatsApp e dê baixa quando o dinheiro entrar.',
        actions: html`<div class="seg bl-seg"><button data-ty="payable" class="${P() ? 'on' : ''}">📤 A pagar</button><button data-ty="receivable" class="${P() ? '' : 'on'}">📥 A receber</button></div>${w ? html`<button class="btn lg lp-white" id="blnew">➕ Nova conta</button>` : ''}`,
        stats: [['Vencidas', fmt.money(s.overdue), `${s.overdue_n} conta(s)`], ['Vencem hoje', fmt.money(s.today), `${s.today_n} conta(s)`], ['Próximos 7 dias', fmt.money(s.week), `${s.week_n} conta(s)`], [`${P() ? 'Pago' : 'Recebido'} no mês`, fmt.money(s.settled_month), `em aberto: ${fmt.money(s.open)}`]] })}
      <div class="bl-proj card"><div><small>${P() ? 'A pagar' : 'A receber'} em 30 dias</small><b>${fmt.money(d.rows.filter((r) => r.status === 'open' && pgDays(r.due_date) <= 30).reduce((t, r) => t + Number(r.amount), 0))}</b></div>
        <div><small>${other[0].toUpperCase() + other.slice(1)} em 30 dias</small><b>${fmt.money(s.other_30)}</b></div>
        <div><small>Saldo previsto (30 dias)</small>${(() => { const mine = d.rows.filter((r) => r.status === 'open' && pgDays(r.due_date) <= 30).reduce((t, r) => t + Number(r.amount), 0); const v = P() ? s.other_30 - mine : mine - s.other_30; return html`<b class="${v < 0 ? 'ptneg' : 'ptpos'}">${fmt.money(v)}</b>`; })()}</div>
        <div class="bl-week">${Array.from({ length: 14 }, (_, i) => { const day = localISO(new Date(Date.now() + i * 864e5)); const v = d.rows.filter((r) => r.status === 'open' && r.due_date === day).reduce((t, r) => t + Number(r.amount), 0); return html`<span title="${fmt.date(day)}: ${fmt.money(v)}" class="${v ? 'on' : ''}" style="--h:${v ? Math.max(14, Math.min(100, v / Math.max(1, ...d.rows.filter((r) => r.status === 'open').map((r) => Number(r.amount))) * 100)) : 4}%"><i></i><em>${i === 0 ? 'hoje' : day.slice(8)}</em></span>`; })}</div></div>
      <div class="card"><div class="row space" style="gap:10px;flex-wrap:wrap">${pgChips('blf', [['overdue', 'Vencidas', cnt('overdue')], ['today', 'Hoje', cnt('today')], ['open7', 'Até 7 dias', cnt('open7')], ['month', 'Este mês', cnt('month')], ['open', 'Todas em aberto', cnt('open')], ['done', P() ? 'Pagas' : 'Recebidas', cnt('done')], ['cancelled', 'Canceladas', cnt('cancelled')]], filter)}
        <input type="search" id="blq" placeholder="Buscar descrição, ${P() ? 'fornecedor' : 'cliente'}, categoria…" value="${term}" style="max-width:280px"></div>
        <div class="bl-bulk ${sel.size ? 'on' : ''}" id="blbulk"></div>
        <div class="bl-list">${rows.length ? rows.map((r) => html`<div class="bl-row ${r.status} ${r.overdue ? 'late' : ''}" data-id="${r.id}">
            ${w && r.status === 'open' ? html`<input type="checkbox" class="bl-ck" data-ck="${r.id}" ${sel.has(String(r.id)) ? raw('checked') : ''}>` : html`<span class="bl-ck"></span>`}
            <div class="bl-date"><b>${fmt.date(r.due_date).slice(0, 5)}</b><small>${r.due_date.slice(0, 4)}</small></div>
            <div class="grow"><b>${r.description}</b><div class="small muted">${[r.party, r.category, r.doc_number && `doc. ${r.doc_number}`, r.status !== 'open' && r.settled_on && `${P() ? 'pago' : 'recebido'} em ${fmt.date(r.settled_on)}${r.payment_method ? ' · ' + (BL_METHODS.find((m) => m[0] === r.payment_method)?.[1] || r.payment_method) : ''}`].filter(Boolean).join(' · ')}</div></div>
            <div class="bl-amt"><b>${fmt.money(r.amount)}</b>${r.paid_amount && Number(r.paid_amount) !== Number(r.amount) ? html`<small>${P() ? 'pago' : 'recebido'} ${fmt.money(r.paid_amount)}</small>` : ''}</div>
            ${statusChip(r)}
            <div class="bl-act">${w && r.status === 'open' ? html`<button class="btn green sm" data-pay="${r.id}">${P() ? '✓ Pagar' : '✓ Receber'}</button>` : ''}
              ${!P() && r.status === 'open' && (r.party_whatsapp || r.party_phone) ? html`<button class="btn wa sm" data-wa="${r.id}">Cobrar</button>` : ''}<button class="iconbtn" data-more="${r.id}" title="Mais opções">⋯</button></div></div>`)
          : html`<div class="empty">Nenhuma conta neste filtro.</div>`}</div>
        ${rows.length ? html`<div class="bl-foot">${rows.length} conta(s) · total <b>${fmt.money(tot)}</b></div>` : ''}</div></div>`);
    bind();
  };

  const partyOpts = () => (P() ? sup : cus).map((x) => [x.id, x.name]);
  const form = (r) => openForm({ title: r ? 'Editar conta' : (P() ? 'Nova conta a pagar' : 'Nova conta a receber'),
    fields: [{ name: 'description', label: 'Descrição', required: true, placeholder: P() ? 'Ex.: Aluguel da loja' : 'Ex.: Venda a prazo – Maria' },
      { name: 'amount', label: r ? 'Valor' : 'Valor (total se for parcelado)', type: 'money', required: true, col: 6 }, { name: 'due_date', label: r ? 'Vencimento' : '1º vencimento', type: 'date', required: true, col: 6 },
      { name: 'party_id', label: P() ? 'Fornecedor' : 'Cliente', type: 'select', options: partyOpts(), empty: 'Nenhum', col: 6 },
      { name: 'category', label: 'Categoria', type: 'select', options: [...new Set([...(P() ? BL_PAY_CATS : BL_REC_CATS), ...d.categories])].map((c) => [c, c]), empty: '—', col: 6 },
      ...(P() ? [{ name: 'cost_center', label: 'Centro de custo', col: 6 }] : []), { name: 'doc_number', label: 'Nº do documento / boleto', col: 6 },
      ...(r ? [] : [{ type: 'section', label: 'Repetição' }, { name: 'mode', label: 'Como lançar', type: 'select', empty: false, options: [['once', 'Uma vez'], ['installments', 'Parcelado (divide o valor)'], ['monthly', 'Repetir todo mês (mesmo valor)']], col: 6 },
        { name: 'count', label: 'Quantidade de meses/parcelas', type: 'number', col: 6, help: 'De 2 a 60' }]),
      { name: 'notes', label: 'Observação', type: 'textarea' }],
    values: r ? { ...r, party_id: r[P() ? 'supplier_id' : 'customer_id'] || '' } : { due_date: today(), mode: 'once', count: 2 },
    onSubmit: async (v) => {
      const body = { description: v.description, amount: v.amount, due_date: v.due_date, category: v.category || null, doc_number: v.doc_number || null, notes: v.notes || null, party_id: v.party_id ? Number(v.party_id) : null, ...(P() ? { cost_center: v.cost_center || null } : {}) };
      if (r) await PUT(`/store/finance/bills/${type}/${r.id}`, body);
      else { const n = Number(v.count || 1); await POST('/store/finance/bills', { ...body, type, repeat: { mode: v.mode || 'once', count: v.mode === 'once' ? 1 : n } }); }
      toast(r ? 'Conta atualizada' : 'Conta lançada', 'ok'); await load(); draw();
    } });
  const settleForm = (ids) => {
    const list = d.rows.filter((r) => ids.includes(String(r.id)));
    const one = list.length === 1 ? list[0] : null;
    openForm({ title: one ? `${P() ? 'Pagar' : 'Receber'}: ${one.description}` : `${P() ? 'Pagar' : 'Receber'} ${list.length} contas (${fmt.money(list.reduce((t, r) => t + Number(r.amount), 0))})`, size: 'sm',
      fields: [{ name: 'paid_on', label: P() ? 'Data do pagamento' : 'Data do recebimento', type: 'date', required: true, col: 6 }, ...(one ? [{ name: 'paid_amount', label: 'Valor efetivo', type: 'money', col: 6, help: 'Com juros, multa ou desconto' }] : []),
        { name: 'method', label: 'Forma', type: 'select', options: BL_METHODS, empty: false }],
      values: { paid_on: today(), paid_amount: one?.amount, method: 'pix' }, submitLabel: 'Confirmar baixa',
      onSubmit: async (v) => {
        if (one) await POST(`/store/finance/bills/${type}/${one.id}/settle`, { paid_on: v.paid_on, paid_amount: v.paid_amount || null, method: v.method });
        else await POST('/store/finance/bills/settle-many', { type, ids: list.map((r) => r.id), paid_on: v.paid_on, method: v.method });
        toast('Baixa registrada no fluxo de caixa', 'ok'); await load(); draw();
      } });
  };
  const bind = () => {
    $$('[data-ty]').forEach((b) => b.onclick = async () => { type = b.dataset.ty; history.replaceState(null, '', `#/loja/contas?t=${type}`); await load(); draw(); });
    const nb = $('#blnew'); if (nb) nb.onclick = () => form();
    pgBindChips('blf', (k) => { filter = k; sel = new Set(); draw(); });
    const qi = $('#blq'); qi.oninput = (e) => { term = e.target.value.toLowerCase(); const pos = e.target.selectionStart; draw(); const n = $('#blq'); n.focus(); n.setSelectionRange(pos, pos); };
    $$('[data-ck]').forEach((c) => c.onchange = () => { c.checked ? sel.add(c.dataset.ck) : sel.delete(c.dataset.ck); bulk(); });
    $$('[data-pay]').forEach((b) => b.onclick = () => settleForm([b.dataset.pay]));
    $$('[data-wa]').forEach((b) => b.onclick = () => { const r = d.rows.find((x) => String(x.id) === b.dataset.wa); waOpen(r.party_whatsapp || r.party_phone, spTpl('bill', { nome: (r.party || '').split(' ')[0], loja: App.state.me.company.trade_name, descricao: r.description, valor: fmt.money(r.amount), vencimento: fmt.date(r.due_date) }) || `Olá, ${(r.party || '').split(' ')[0]}! Aqui é da ${App.state.me.company.trade_name}. Lembrete: "${r.description}" de ${fmt.money(r.amount)} ${r.overdue ? `venceu em ${fmt.date(r.due_date)}` : `vence em ${fmt.date(r.due_date)}`}. Qualquer dúvida, estou à disposição.`); });
    $$('[data-more]').forEach((b) => b.onclick = () => {
      const r = d.rows.find((x) => String(x.id) === b.dataset.more);
      const m = modal({ title: r.description, size: 'sm', body: html`<div class="cr-lines"><div><span>Valor</span><b>${fmt.money(r.amount)}</b></div><div><span>Vencimento</span><b>${fmt.date(r.due_date)}</b></div>
        ${r.party ? html`<div><span>${P() ? 'Fornecedor' : 'Cliente'}</span><b>${r.party}</b></div>` : ''}${r.category ? html`<div><span>Categoria</span><b>${r.category}</b></div>` : ''}${r.cost_center ? html`<div><span>Centro de custo</span><b>${r.cost_center}</b></div>` : ''}
        ${r.doc_number ? html`<div><span>Documento</span><b>${r.doc_number}</b></div>` : ''}${r.installment_count ? html`<div><span>Parcela</span><b>${r.installment_no}/${r.installment_count}</b></div>` : ''}
        ${r.settled_on ? html`<div><span>${P() ? 'Pago' : 'Recebido'} em</span><b>${fmt.date(r.settled_on)} · ${fmt.money(r.paid_amount || r.amount)}</b></div>` : ''}</div>${r.notes ? html`<p class="small">${r.notes}</p>` : ''}
        ${r.purchase_id ? html`<p class="small muted">Gerada pela compra nº ${r.purchase_id}.</p>` : ''}${r.sale_id ? html`<p class="small muted">Gerada pela venda nº ${r.sale_id} (crediário).</p>` : ''}
        <div class="row" style="gap:8px;margin-top:10px">${w && r.status === 'open' ? html`<button class="btn ghost" id="ble">✏️ Editar</button><button class="btn danger" id="blc">Cancelar conta</button>` : ''}${w && r.status !== 'open' && r.status !== 'cancelled' ? html`<button class="btn ghost" id="blr">↩ Estornar baixa</button>` : ''}</div>` });
      const e = $('#ble', m.body); if (e) e.onclick = () => { m.close(); form(r); };
      const c = $('#blc', m.body); if (c) c.onclick = () => guard(async () => { if (await confirmBox('Cancelar esta conta? Ela sai das contas em aberto.')) { await POST(`/store/finance/bills/${type}/${r.id}/cancel`); m.close(); toast('Conta cancelada', 'ok'); await load(); draw(); } });
      const rv = $('#blr', m.body); if (rv) rv.onclick = () => guard(async () => { if (await confirmBox('Estornar a baixa? A conta volta a ficar em aberto e o lançamento sai do fluxo de caixa.')) { await POST(`/store/finance/bills/${type}/${r.id}/reopen`); m.close(); toast('Baixa estornada', 'ok'); await load(); draw(); } });
    });
    bulk();
  };
  const bulk = () => {
    const b = $('#blbulk'); if (!b) return;
    b.classList.toggle('on', sel.size > 0);
    const v = d.rows.filter((r) => sel.has(String(r.id))).reduce((t, r) => t + Number(r.amount), 0);
    mount(b, sel.size ? html`<b>${sel.size} selecionada(s) · ${fmt.money(v)}</b><button class="btn green sm" id="blbp">${P() ? '✓ Pagar selecionadas' : '✓ Receber selecionadas'}</button><button class="btn ghost sm" id="blbx">Limpar</button>` : '');
    if (sel.size) { $('#blbp').onclick = () => settleForm([...sel]); $('#blbx').onclick = () => { sel = new Set(); draw(); }; }
  };
  draw();
}, { ...S, can: () => hasModule('finance') && can('finance.view') });
