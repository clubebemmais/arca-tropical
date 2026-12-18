/* Credito para o negocio (emprestimo / capital de giro): loja e painel administrativo */
'use strict';
const CR_STEPS = [['received', 'Recebido'], ['analyzing', 'Em análise'], ['sent_partner', 'Na instituição'], ['offer', 'Proposta'], ['contracted', 'Contratado']];
const CR_BADGE = { received: 'amber', analyzing: 'amber', sent_partner: 'amber', offer: 'green', accepted: 'green', declined: 'gray', contracted: 'green', rejected: 'red', cancelled: 'gray' };
const CR_ORDER = { received: 0, analyzing: 1, sent_partner: 2, offer: 3, accepted: 3.5, contracted: 4 };
function priceInstallment(pv, ratePct, n) { const i = ratePct / 100; return i > 0 ? pv * i / (1 - Math.pow(1 + i, -n)) : pv / n; }
const monthShort = (m) => { const [y, mo] = m.split('-'); return new Date(Number(y), Number(mo) - 1, 15).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''); };

function crTimeline(r) {
  const pos = CR_ORDER[r.status];
  const ended = ['declined', 'rejected', 'cancelled'].includes(r.status);
  return html`<div class="cr-steps ${ended ? 'ended' : ''}">${CR_STEPS.map(([k, l], i) => html`<div class="cr-step ${pos != null && i <= pos ? 'done' : ''} ${pos != null && Math.ceil(pos) === i ? 'now' : ''}"><span>${pos != null && i < pos ? '✓' : i + 1}</span><small>${l}</small></div>`)}</div>`;
}
const crDue = (d) => { const n = pgDaysCr(d); return n < 0 ? `venceu há ${-n} dia(s)` : n === 0 ? 'vence hoje' : `vence em ${n} dia(s)`; };
const pgDaysCr = (d) => Math.round((new Date(String(d).slice(0, 10) + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 864e5);
function crInstChip(i) {
  if (i.status === 'paid') return html`<span class="cr-ic paid">✓ Paga${i.paid_at ? ` em ${fmt.date(i.paid_at)}` : ''}</span>`;
  if (i.late) return html`<span class="cr-ic late">⚠ Em atraso${i.payment_id ? ` · fatura nº ${i.payment_id}` : ''}</span>`;
  if (i.status === 'billed') return html`<span class="cr-ic billed">🧾 ${i.anticipated ? 'Antecipada · ' : ''}Na fatura nº ${i.payment_id}${i.invoice_status === 'split' ? ' (parcelada)' : ''}</span>`;
  return html`<span class="cr-ic sched">📅 Vem na fatura de ${fmt.date(i.due_date).slice(0, 5)}</span>`;
}
function crLoan(l, owner) {
  const pct = l.total ? Math.round(l.paid_count / l.total * 100) : 0;
  const c = l.contract || {};
  return html`<div class="card cr-loan"><div class="row space"><div><h3 style="margin:0">💰 Crédito nº ${l.id} ${l.settled ? html`<span class="badge green">Quitado</span>` : html`<span class="badge blue">Em pagamento</span>`}</h3>
      <div class="small muted">${l.purpose_text}${l.partner_name ? ` · ${l.partner_name}` : ''}${c.contracted_at ? ` · contratado em ${fmt.date(c.contracted_at)}` : ''}</div></div>
      ${owner && !l.settled ? html`<div class="row" style="gap:6px">${l.installments.some((i) => i.status === 'scheduled') ? html`<button class="btn green sm" data-antec="${l.id}">⏩ Antecipar parcelas</button>` : ''}<a class="btn ghost sm" href="#/loja/assinatura">🧾 Ver faturas</a></div>` : ''}</div>
    <div class="cr-loan-top"><div class="cr-ring" style="--p:${pct}"><div><b>${l.paid_count}/${l.total}</b><small>pagas</small></div></div>
      <div class="cr-loan-k"><div><small>Valor liberado</small><b>${fmt.money(c.amount || l.offer?.amount || 0)}</b></div><div><small>Parcela</small><b>${fmt.money(c.installment || 0)}</b></div>
        <div><small>Já pago</small><b class="ptpos">${fmt.money(l.paid_amount)}</b></div><div><small>Falta pagar</small><b>${fmt.money(l.open_amount)}</b></div></div>
      ${l.next ? html`<div class="cr-next ${l.next.late ? 'late' : ''}"><small>Próxima parcela</small><b>${fmt.money(l.next.amount)}</b><span>${l.next.number}/${l.next.total} · ${fmt.date(l.next.due_date)} · ${crDue(l.next.due_date)}</span></div>`
        : html`<div class="cr-next ok"><small>Situação</small><b>Tudo pago 🎉</b><span>você já pode pedir um novo crédito</span></div>`}</div>
    <div class="banner info small" style="margin:12px 0 6px">As parcelas são cobradas <b>junto com a fatura do sistema</b>: cada parcela entra na fatura com o mesmo vencimento. Pague a fatura em <b>Minha assinatura</b> por Pix, boleto ou cartão.</div>
    <div class="cr-insts">${l.installments.map((i) => html`<div class="cr-inst ${i.status} ${i.late ? 'late' : ''}"><span class="n">${i.number}</span><div class="grow"><b>${fmt.money(i.amount)}</b><small>vencimento ${fmt.date(i.due_date)}</small></div>${crInstChip(i)}</div>`)}</div></div>`;
}
function crOffer(o, partner) {
  return html`<div class="cr-offer"><div class="cr-offer-h">🎉 Proposta${partner ? html` de <b>${partner}</b>` : ''}</div>
    <div class="cr-offer-g"><div><small>Valor liberado</small><b>${fmt.money(o.amount)}</b></div><div><small>Parcelas</small><b>${o.term_months}x de ${fmt.money(o.installment)}</b></div>
      <div><small>Juros</small><b>${fmt.pct(o.rate_month)} ao mês</b></div>${o.cet_year != null ? html`<div><small>Custo efetivo total (CET)</small><b>${fmt.pct(o.cet_year)} ao ano</b></div>` : ''}</div>
    <div class="small">Total a pagar: <b>${fmt.money(o.installment * o.term_months)}</b>${o.valid_until ? html` · proposta válida até <b>${fmt.date(o.valid_until)}</b>` : ''}</div>
    ${o.conditions ? html`<p class="small" style="white-space:pre-wrap;margin:8px 0 0">${o.conditions}</p>` : ''}</div>`;
}

const CR_DOC_ORDER = ['selfie', 'cpf', 'rg', 'cnh', 'address', 'cnpj_card', 'income', 'other'];
const CR_DOC_ICON = { selfie: '🤳', cpf: '🪪', rg: '🪪', cnh: '🚗', address: '🏠', cnpj_card: '🏢', income: '📈', other: '📎' };
const CR_DOC_HINT = { selfie: 'Rosto de frente, sem óculos escuros, em lugar claro', cpf: 'Pode ser o documento com o número do CPF', rg: 'Frente e verso', cnh: 'Pode substituir RG e CPF', address: 'Conta de luz, água ou telefone dos últimos 3 meses', cnpj_card: 'Cartão CNPJ ou contrato social', income: 'Extrato bancário ou declaração', other: '' };
const crAnalysisFields = (d) => [
  { type: 'section', label: '👤 Responsável pela empresa' },
  { name: 'contact_name', label: 'Nome completo', required: true, col: 6 }, { name: 'owner_cpf', label: 'CPF', required: true, col: 6, placeholder: '000.000.000-00' },
  { name: 'birth_date', label: 'Data de nascimento', type: 'date', required: true, col: 4 }, { name: 'marital_status', label: 'Estado civil', type: 'select', col: 4, options: [['solteiro', 'Solteiro(a)'], ['casado', 'Casado(a)'], ['uniao_estavel', 'União estável'], ['divorciado', 'Divorciado(a)'], ['viuvo', 'Viúvo(a)']] },
  { name: 'personal_income', label: 'Renda pessoal mensal', type: 'money', col: 4 },
  { name: 'contact_phone', label: 'WhatsApp com DDD', required: true, col: 6 }, { name: 'contact_email', label: 'E-mail', type: 'email', col: 6 },
  { name: 'zip', label: 'CEP', col: 3 }, { name: 'address', label: 'Endereço residencial', col: 9 },
  { name: 'home', label: 'Moradia', type: 'select', col: 6, options: [['propria', 'Própria'], ['alugada', 'Alugada'], ['familia', 'Com a família'], ['outro', 'Outro']] }, { name: 'residence_years', label: 'Anos no endereço', type: 'number', col: 6 },
  { type: 'section', label: '🏪 Empresa e finanças' },
  { name: 'company_years', label: 'Tempo de empresa (anos)', type: 'number', required: true, col: 4 }, { name: 'employees', label: 'Nº de funcionários', type: 'number', col: 4 }, { name: 'declared_revenue', label: 'Faturamento médio mensal (total)', type: 'money', required: true, col: 4, help: 'Inclua vendas fora do ARCA' },
  { name: 'premises', label: 'Ponto comercial', type: 'select', col: 4, options: [['proprio', 'Próprio'], ['alugado', 'Alugado'], ['online', 'Só online']] }, { name: 'rent_value', label: 'Aluguel mensal', type: 'money', col: 4 }, { name: 'main_bank', label: 'Banco principal', col: 4 },
  { name: 'monthly_debts', label: 'Parcelas de dívidas por mês (empréstimos, financiamentos)', type: 'money', required: true, col: 6 },
  { name: 'has_restrictions', label: 'Tem restrição no CPF ou CNPJ (SPC/Serasa)?', type: 'select', required: true, empty: false, col: 6, options: [['nao', 'Não'], ['sim', 'Sim'], ['nao_sei', 'Não sei']] },
  { name: 'guarantee', label: 'Garantia que pode oferecer', type: 'select', col: 12, options: [['nenhuma', 'Nenhuma'], ['recebiveis', 'Recebíveis de cartão'], ['veiculo', 'Veículo'], ['imovel', 'Imóvel'], ['avalista', 'Avalista']] },
];
const crAnalysisOf = (v) => ({ owner_cpf: v.owner_cpf, birth_date: v.birth_date, marital_status: v.marital_status || null, personal_income: v.personal_income || null, home: v.home || null, residence_years: v.residence_years || null,
  zip: v.zip || null, address: v.address || null, company_years: v.company_years, employees: v.employees || null, declared_revenue: v.declared_revenue, monthly_debts: v.monthly_debts || 0,
  has_restrictions: v.has_restrictions || 'nao', main_bank: v.main_bank || null, premises: v.premises || null, rent_value: v.rent_value || null, guarantee: v.guarantee || null });

/** Captura de foto do rosto pela camera (cai para o seletor de arquivo se nao houver camera). */
function crSelfie(onBlob) {
  const m = modal({ title: '🤳 Foto do rosto', size: 'sm', footer: true, body: html`<div class="cr-cam"><video autoplay playsinline muted></video><div class="cr-oval"></div><canvas hidden></canvas><img hidden alt="Prévia"></div>
    <p class="small muted">Centralize o rosto no contorno, de frente, em um lugar iluminado. A foto serve só para confirmar a identidade do responsável.</p>` });
  const v = $('video', m.body), cv = $('canvas', m.body), im = $('img', m.body);
  let stream = null, blob = null;
  const stop = () => stream && stream.getTracks().forEach((t) => t.stop());
  const close = m.close; m.close = () => { stop(); close(); };
  const footer = () => mount(m.footer, blob ? html`<button class="btn ghost" id="crre">↺ Tirar outra</button><div class="grow"></div><button class="btn green" id="crok">Usar esta foto</button>`
    : html`<label class="btn ghost">📁 Escolher arquivo<input type="file" accept="image/*" capture="user" hidden id="crfile"></label><div class="grow"></div><button class="btn green" id="crsnap" ${stream ? '' : raw('disabled')}>📸 Tirar foto</button>`);
  const bind = () => {
    const sn = $('#crsnap', m.footer); if (sn) sn.onclick = () => { cv.width = v.videoWidth; cv.height = v.videoHeight; const g = cv.getContext('2d'); g.translate(cv.width, 0); g.scale(-1, 1); g.drawImage(v, 0, 0); cv.toBlob((b) => { blob = b; im.src = URL.createObjectURL(b); im.hidden = false; v.hidden = true; $('.cr-oval', m.body).hidden = true; footer(); bind(); }, 'image/jpeg', 0.88); };
    const f = $('#crfile', m.footer); if (f) f.onchange = () => { if (f.files[0]) { blob = f.files[0]; im.src = URL.createObjectURL(blob); im.hidden = false; v.hidden = true; const o = $('.cr-oval', m.body); if (o) o.hidden = true; footer(); bind(); } };
    const re = $('#crre', m.footer); if (re) re.onclick = () => { blob = null; im.hidden = true; v.hidden = false; const o = $('.cr-oval', m.body); if (o) o.hidden = false; footer(); bind(); };
    const ok = $('#crok', m.footer); if (ok) ok.onclick = () => guard(async () => { await onBlob(blob); m.close(); });
  };
  footer(); bind();
  if (navigator.mediaDevices?.getUserMedia) navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 } } }).then((s) => { stream = s; v.srcObject = s; footer(); bind(); }).catch(() => { mount($('.cr-cam', m.body), html`<div class="empty">Não foi possível abrir a câmera. Use "Escolher arquivo" para enviar uma foto.</div>`); });
}

function crDocsCard(r, d) {
  const docs = r.documents || [];
  const has = (k) => docs.filter((x) => x.kind === k);
  const idOk = has('cnh').length || (has('rg').length && has('cpf').length) || (has('rg').length);
  const must = [['selfie', !!has('selfie').length], ['id', !!idOk], ['address', !!has('address').length]];
  const done = must.filter((x) => x[1]).length;
  const canEdit = d.can_request && ['received', 'analyzing', 'sent_partner', 'offer'].includes(r.status);
  return html`<div class="cr-docs"><div class="row space" style="flex-wrap:wrap;gap:8px"><h4 style="margin:0">📎 Documentos para a análise</h4><span class="badge ${done === 3 ? 'green' : 'amber'}">${done}/3 obrigatórios</span></div>
    <p class="small muted" style="margin:4px 0 10px">Obrigatórios: foto do rosto, documento com foto (CNH, ou RG com CPF) e comprovante de endereço. Os arquivos ficam guardados com segurança e só são usados para este pedido.</p>
    <div class="cr-docgrid">${CR_DOC_ORDER.map((k) => { const list = has(k); return html`<div class="cr-doc ${list.length ? 'ok' : ''}"><span class="ic">${CR_DOC_ICON[k]}</span><div class="grow"><b>${d.doc_kinds[k]}</b><small>${list.length ? `${list.length} arquivo(s) enviado(s)` : CR_DOC_HINT[k]}</small>
        ${list.map((x) => html`<div class="cr-docf"><a href="/api/store/credit/requests/${r.id}/documents/${x.id}/file" target="_blank" rel="noopener">${x.mime === 'application/pdf' ? '📄' : '🖼️'} ver</a>${canEdit && ['received', 'analyzing'].includes(r.status) ? html`<button class="linkbtn" data-crdel="${x.id}">remover</button>` : ''}</div>`)}</div>
      ${canEdit ? (k === 'selfie' ? html`<button class="btn ${list.length ? 'ghost' : 'green'} sm" data-crself>${list.length ? 'Refazer' : '📸 Tirar foto'}</button>` : html`<label class="btn ${list.length ? 'ghost' : 'green'} sm">${list.length ? '＋ Outro' : '⬆ Enviar'}<input type="file" accept="image/*,application/pdf" hidden data-crup="${k}"></label>`) : ''}</div>`; })}</div></div>`;
}

// ---------------- LOJA ----------------
route('/loja/credito', async () => {
  const page = layout('Crédito para o negócio');
  const d = await GET('/store/credit');
  const s = d.settings, p = d.profile;
  const open = d.requests.find((r) => ['received', 'analyzing', 'sent_partner', 'offer', 'accepted'].includes(r.status));
  const settledIds = (d.loans || []).filter((l) => !l.settled).map((l) => l.id);
  const past = d.requests.filter((r) => r !== open && !settledIds.includes(r.id));
  const elig = d.eligibility || { ok: true, reasons: [] };
  const demo = App.state.me.company?.is_demo;
  const terms = s.terms.map(Number).sort((a, b) => a - b);
  let amount = Math.min(s.max_amount, Math.max(s.min_amount, Math.round((p.avg_monthly_revenue || 10000) / 500) * 500 || s.min_amount));
  let term = terms.includes(12) ? 12 : terms[Math.floor(terms.length / 2)];
  let rate = 3;
  let purpose = 'capital_giro';

  mount(page, html`<div class="cr">
    <section class="cr-hero"><div><span class="cr-pill">💼 Crédito para o negócio</span><h1>Capital de giro para a sua loja crescer.</h1>
      <p>Simule, peça uma proposta e acompanhe tudo por aqui. Sua proposta é montada a partir do que a loja vende no ARCA: quanto mais completo o registro, melhor a análise.</p>
      <div class="cr-hero-b"><span>✓ Pedido sem custo</span><span>✓ Sem compromisso: você decide se aceita</span><span>✓ Análise por instituição financeira parceira${s.partner_name ? ` (${s.partner_name})` : ''}</span></div>
      <a class="btn lg lp-white" href="#" id="gosim">Simular agora ↓</a></div>
      <div class="cr-hero-card">${p.avg_monthly_revenue > 0 || !p.months.at(-1).revenue ? html`<small>Faturamento médio mensal</small><b>${fmt.money(p.avg_monthly_revenue)}</b><small>últimos 3 meses fechados</small>`
        : html`<small>Faturamento do mês atual</small><b>${fmt.money(p.months.at(-1).revenue)}</b><small>mês em andamento · ainda sem meses fechados</small>`}
        <div class="cr-mini"><canvas id="crch"></canvas></div></div></section>
    ${!s.enabled ? html`<div class="banner warn">Os pedidos de crédito estão temporariamente indisponíveis. Você ainda pode usar o simulador.</div>` : ''}
    ${(d.loans || []).filter((l) => !l.settled).map((l) => crLoan(l, d.can_request))}
    ${open ? html`<div class="card cr-track"><div class="row space"><h3 style="margin:0">Seu pedido nº ${open.id}</h3><span class="badge ${CR_BADGE[open.status]}">${open.status_text}</span></div>
      <p class="muted small">${open.purpose_text} · ${fmt.money(open.amount)} em ${open.term_months} meses · pedido em ${fmt.dt(open.created_at)}</p>${crTimeline(open)}
      ${open.status === 'offer' && open.offer ? html`${crOffer(open.offer, open.partner_name)}${d.can_request ? html`<div class="row" style="margin-top:12px;gap:8px"><button class="btn green" id="acc">Tenho interesse, quero contratar</button><button class="btn ghost" id="dec">Recusar proposta</button></div>
        <p class="small muted">Ao aceitar, a contratação é concluída diretamente com a instituição financeira, que envia o contrato para a sua assinatura. Leia o contrato antes de assinar.</p>` : ''}` : ''}
      ${open.status === 'accepted' ? html`<div class="banner ok">Você aceitou a proposta. A instituição vai entrar em contato pelo ${open.contact_phone} para enviar o contrato.</div>` : ''}
      ${(open.history || []).filter((h) => h.message).length ? html`<div class="cr-msgs">${open.history.filter((h) => h.message).map((h) => html`<div><small>${fmt.dt(h.at)} · equipe ARCA</small>${h.message}</div>`)}</div>` : ''}
      ${crDocsCard(open, d)}
      <div class="row" style="gap:8px;margin-top:10px">${d.can_request ? html`<button class="btn ghost sm" id="cran">✏️ ${open.analysis && open.analysis.owner_cpf ? 'Revisar dados da análise' : 'Completar dados da análise'}</button>` : ''}${['received', 'analyzing', 'sent_partner'].includes(open.status) && d.can_request ? html`<button class="btn ghost sm" id="cnc">Cancelar pedido</button>` : ''}</div></div>` : ''}
    <div class="card"><div class="row space"><h3 style="margin:0">Seu negócio em números</h3><span class="small muted">dados registrados no ARCA nos últimos 6 meses</span></div>
      ${p.data_quality === 'poucos_dados' ? html`<div class="banner warn" style="margin-top:10px">A loja tem pouco histórico de vendas no sistema (${p.months_active < 1 ? 'menos de 1 mês' : `${p.months_active} ${p.months_active === 1 ? 'mês' : 'meses'}`}). Você pode pedir mesmo assim, mas propostas costumam exigir pelo menos 3 a 6 meses de movimento.</div>` : ''}
      <div class="cr-kpis">${[['📈', 'Faturamento médio/mês', fmt.money(p.avg_monthly_revenue), p.growth_pct != null ? `${p.growth_pct >= 0 ? '▲' : '▼'} ${fmt.pct(Math.abs(p.growth_pct))} vs 3 meses anteriores` : ''],
        ['💵', 'Resultado médio/mês', fmt.money(p.avg_monthly_result), 'lucro bruto − despesas lançadas'], ['🗓️', 'Tempo de vendas no sistema', p.months_active < 1 ? 'menos de 1 mês' : `${p.months_active} ${p.months_active === 1 ? 'mês' : 'meses'}`, p.first_sale ? `desde ${fmt.date(p.first_sale)}` : 'nenhuma venda ainda'],
        ['💳', 'Vendas no cartão', fmt.pct(p.card_share_pct), 'últimos 90 dias'], ['📦', 'Estoque a preço de custo', fmt.money(p.stock_value), ''], ['🧾', 'Contas a pagar (30 dias)', fmt.money(p.payables_30), p.payables_overdue > 0 ? `${fmt.money(p.payables_overdue)} vencidas` : 'nada vencido']]
        .map(([ic, k, v, h]) => html`<div class="cr-kpi"><span class="ic">${ic}</span><div><small>${k}</small><b>${v}</b>${h ? html`<em>${h}</em>` : ''}</div></div>`)}</div></div>
    <div class="cr-grid" id="sim"><div class="card cr-sim"><h3>Simulador de parcelas</h3>
        <label class="cr-lbl">Quanto você precisa? <b id="amtv"></b></label>
        <input type="range" id="amt" min="${s.min_amount}" max="${s.max_amount}" step="500" value="${amount}">
        <div class="row space small muted"><span>${fmt.money(s.min_amount)}</span><input type="number" id="amtn" min="${s.min_amount}" max="${s.max_amount}" step="100" value="${amount}" style="width:150px;text-align:right"><span>${fmt.money(s.max_amount)}</span></div>
        <label class="cr-lbl">Em quantas parcelas?</label><div class="seg" id="terms">${terms.map((t) => html`<button data-t="${t}" class="${t === term ? 'on' : ''}">${t}x</button>`)}</div>
        <label class="cr-lbl">Taxa de juros para simular <span class="small muted">(% ao mês)</span></label>
        <div class="row" style="gap:10px;align-items:center"><input type="range" id="rate" min="0.5" max="8" step="0.1" value="${rate}" style="flex:1"><input type="number" id="raten" min="0" max="30" step="0.1" value="${rate}" style="width:90px"></div>
        <label class="cr-lbl">Para que você vai usar?</label><div class="cr-purp" id="purp">${Object.entries(d.purposes).map(([k, l]) => html`<button data-p="${k}" class="${k === purpose ? 'on' : ''}">${{ capital_giro: '🔄', estoque: '📦', equipamentos: '🛠️', reforma: '🏗️', dividas: '🧩', outro: '✨' }[k]} ${l}</button>`)}</div></div>
      <div class="card cr-res"><div id="res"></div>
        ${demo ? html`<div class="banner warn">Pedidos de crédito ficam disponíveis depois de criar sua conta.</div>` : d.can_request ? html`<button class="btn green lg cr-cta" id="req" ${!s.enabled || !elig.ok ? raw('disabled') : ''}>${open ? 'Você já tem um pedido em andamento' : !elig.ok ? '🔒 Novo pedido bloqueado' : 'Pedir proposta sem compromisso →'}</button>
          ${!elig.ok && !open ? html`<div class="cr-lock">${elig.reasons.map((r) => html`<div>• ${r.text}</div>`)}</div>` : ''}`
          : html`<p class="small muted">Somente o proprietário da empresa pode pedir crédito em nome da loja.</p>`}
        <p class="small muted">Simulação ilustrativa pela tabela Price. Não inclui IOF, tarifas e seguros. A taxa, o valor e o prazo reais dependem da análise de crédito da instituição financeira, que pode aprovar outro valor ou recusar o pedido.</p></div></div>
    ${past.length ? html`<div class="card"><div class="row space" style="flex-wrap:wrap;gap:8px"><h3 style="margin:0">🗂️ Histórico de pedidos</h3><span class="small muted">${past.length} pedido(s) · ${fmt.money(past.filter((r) => r.status === 'contracted').reduce((t, r) => t + Number(r.contract?.amount || r.offer?.amount || r.amount), 0))} contratados no total</span></div>
      <div class="cr-hist">${past.map((r) => { const c = r.contract || {}; const settled = !!c.settled_at; const evs = (r.history || []).slice().reverse(); return html`<details class="cr-h ${r.status}">
        <summary><div class="cr-h-ic">${settled ? '🎉' : { contracted: '💰', declined: '↩', rejected: '✕', cancelled: '⊘' }[r.status] || '•'}</div>
          <div class="grow"><b>Nº ${r.id} · ${r.purpose_text}</b><small>pedido em ${fmt.date(r.created_at)} · ${fmt.money(r.amount)} em ${r.term_months}x${r.partner_name ? ` · ${r.partner_name}` : ''}</small></div>
          ${settled ? html`<span class="badge green">Quitado em ${fmt.date(c.settled_at)}</span>` : html`<span class="badge ${CR_BADGE[r.status]}">${r.status_text}</span>`}<span class="cr-h-x">▾</span></summary>
        <div class="cr-h-b"><div class="cr-h-k">${[['Valor pedido', fmt.money(r.amount)], r.offer && ['Proposta', `${fmt.money(r.offer.amount)} · ${r.offer.term_months}x de ${fmt.money(r.offer.installment)}`], r.offer?.rate_month != null && ['Juros', `${fmt.pct(r.offer.rate_month)} ao mês`],
            c.contracted_at && ['Contratado em', fmt.date(c.contracted_at)], c.total && ['Total do contrato', fmt.money(c.total)], ['Documentos', `${(r.documents || []).length} arquivo(s)`]].filter(Boolean).map(([k, v]) => html`<div><small>${k}</small><b>${v}</b></div>`)}</div>
          <div class="cr-h-tl">${evs.map((h) => html`<div><i></i><b>${d.statuses?.[h.status] || ({ received: 'Pedido recebido', analyzing: 'Em análise', sent_partner: 'Enviado à instituição', offer: 'Proposta recebida', accepted: 'Proposta aceita', declined: 'Proposta recusada', contracted: 'Crédito contratado', rejected: 'Não aprovado', cancelled: 'Cancelado' }[h.status] || h.status)}</b><small>${fmt.dt(h.at)} · ${h.by === 'loja' ? 'você' : 'equipe ARCA'}</small>${h.message ? html`<p>${h.message}</p>` : ''}</div>`)}</div></div></details>`; })}</div></div>` : ''}
    <div class="card"><h3>Perguntas frequentes</h3><div class="lp-faq">${[
      ['Quem empresta o dinheiro?', `O crédito é analisado e concedido por instituição financeira parceira autorizada pelo Banco Central${s.partner_name ? ` (${s.partner_name})` : ''}. A ARCA organiza o seu pedido e acompanha o andamento com você.${s.partner_info ? ' ' + s.partner_info : ''}`],
      ['Pedir uma proposta tem custo ou compromisso?', 'Não. Você só contrata se aceitar a proposta e assinar o contrato com a instituição.'],
      ['Quais dados são enviados?', 'Os dados cadastrais da empresa e os indicadores que aparecem nesta página (faturamento, resultado, tempo de vendas, contas a pagar). O envio só acontece com a sua autorização no pedido, e fica registrado.'],
      ['Posso desistir?', 'Sim. Você pode cancelar o pedido enquanto ele está em análise, ou recusar a proposta quando ela chegar.'],
      ['Como pago as parcelas?', 'Depois de contratado, cada parcela entra na fatura do sistema com o mesmo vencimento. Você paga tudo junto, por Pix, boleto ou cartão, em Minha assinatura. Se precisar, a fatura pode ser parcelada.'],
      ['Quando posso pedir outro crédito?', 'Um novo pedido fica liberado depois que todas as parcelas do crédito atual forem pagas e não houver faturas em atraso.'],
      ['Como aumento minhas chances?', 'Registre todas as vendas no PDV, lance as despesas no financeiro e mantenha as contas em dia. A análise fica mais precisa com histórico completo.']]
      .map(([q, a]) => html`<details><summary>${q}<span>+</span></summary><p>${a}</p></details>`)}</div></div></div>`);

  if (window.Chart) {
    const ms = p.months;
    App.charts.push(new Chart($('#crch'), { type: 'bar', data: { labels: ms.map((m) => monthShort(m.month)), datasets: [{ data: ms.map((m) => m.revenue), backgroundColor: ms.map((m) => (m.current ? 'rgba(255,255,255,.35)' : '#7fe0b8')), borderRadius: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ' ' + fmt.money(c.parsed.y) + (ms[c.dataIndex].current ? ' (mês em andamento)' : '') } } },
        scales: { x: { grid: { display: false }, ticks: { color: '#dbe6f3' }, border: { display: false } }, y: { display: false, beginAtZero: true } } } }));
  }

  const calc = () => {
    const inst = priceInstallment(amount, rate, term), total = inst * term, ref = p.installment_reference;
    const ratio = ref > 0 ? inst / ref : null;
    const fit = ratio == null ? (p.avg_monthly_result < 0 ? ['bad', 'O resultado médio dos últimos meses está negativo (despesas maiores que o lucro das vendas). Uma parcela nova pode apertar o caixa.'] : ['neutral', 'Ainda não há histórico suficiente para estimar quanto cabe no caixa.']) : ratio <= 0.7 ? ['ok', 'A parcela parece caber com folga no resultado médio da loja.']
      : ratio <= 1 ? ['warn', 'A parcela fica próxima do limite de referência. Avalie com cuidado.'] : ['bad', 'A parcela passa da referência de 30% do resultado médio mensal. Considere um valor menor ou mais parcelas.'];
    $('#amtv').textContent = fmt.money(amount);
    mount($('#res'), html`<div class="cr-big"><small>Parcela estimada</small><b>${fmt.money(inst)}</b><span>${term}x · ${fmt.pct(rate)} ao mês</span></div>
      <div class="cr-lines"><div><span>Valor pedido</span><b>${fmt.money(amount)}</b></div><div><span>Total pago no fim</span><b>${fmt.money(total)}</b></div><div><span>Juros no período</span><b>${fmt.money(total - amount)}</b></div></div>
      <div class="cr-fit ${fit[0]}"><div class="row space"><b>Cabe no caixa?</b>${ref > 0 ? html`<span class="small">referência: até ${fmt.money(ref)}/mês</span>` : ''}</div>
        ${ratio != null ? html`<div class="cr-gauge"><div style="width:${Math.min(100, ratio * 100 / 1.5)}%"></div><i style="left:${100 / 1.5}%"></i></div>` : ''}<p class="small">${fit[1]}</p></div>
      <div class="cr-terms">${terms.map((t) => html`<button data-tt="${t}" class="${t === term ? 'on' : ''}"><small>${t}x</small><b>${fmt.money(priceInstallment(amount, rate, t))}</b></button>`)}</div>`);
    $$('[data-tt]').forEach((b) => b.onclick = () => { term = Number(b.dataset.tt); $$('#terms button').forEach((x) => x.classList.toggle('on', Number(x.dataset.t) === term)); calc(); });
  };
  const setAmt = (v) => { amount = Math.min(s.max_amount, Math.max(s.min_amount, Number(v) || s.min_amount)); $('#amt').value = amount; $('#amtn').value = amount; calc(); };
  $('#amt').oninput = (e) => setAmt(e.target.value);
  $('#amtn').onchange = (e) => setAmt(e.target.value);
  $('#rate').oninput = (e) => { rate = Number(e.target.value); $('#raten').value = rate; calc(); };
  $('#raten').onchange = (e) => { rate = Math.max(0, Math.min(30, Number(e.target.value) || 0)); $('#rate').value = rate; calc(); };
  $$('#terms button').forEach((b) => b.onclick = () => { term = Number(b.dataset.t); $$('#terms button').forEach((x) => x.classList.toggle('on', x === b)); calc(); });
  $$('#purp button').forEach((b) => b.onclick = () => { purpose = b.dataset.p; $$('#purp button').forEach((x) => x.classList.toggle('on', x === b)); });
  $('#gosim').onclick = (e) => { e.preventDefault(); $('#sim').scrollIntoView({ behavior: 'smooth' }); };
  calc();

  const rq = $('#req'); if (rq) rq.onclick = () => {
    const me = App.state.me.user;
    openForm({ title: 'Pedir proposta de crédito', intro: html`<div class="cr-sum"><div><small>Valor</small><b>${fmt.money(amount)}</b></div><div><small>Prazo</small><b>${term} meses</b></div><div><small>Finalidade</small><b>${d.purposes[purpose]}</b></div></div>`,
      size: 'lg', fields: [...crAnalysisFields(d), { type: 'section', label: '📝 Sobre o pedido' }, { name: 'notes', label: 'Conte como vai usar o dinheiro (opcional)', type: 'textarea' },
        { name: 'consent', label: `Autorizo a ARCA TROPICAL a compartilhar os dados cadastrais da empresa e os indicadores mostrados nesta página com a instituição financeira parceira${s.partner_name ? ` (${s.partner_name})` : ''}, exclusivamente para análise deste pedido de crédito.`, type: 'checkbox' }],
      values: { contact_name: me.name, contact_email: me.email, contact_phone: App.state.me.company?.whatsapp || '', declared_revenue: Math.round(p.avg_monthly_revenue || 0), has_restrictions: 'nao', monthly_debts: 0 }, submitLabel: 'Enviar pedido',
      onSubmit: async (v) => {
        if (!v.consent) throw new Error('Marque a autorização para enviar o pedido');
        const r = await POST('/store/credit/requests', { amount, term_months: term, purpose, contact_name: v.contact_name, contact_phone: v.contact_phone, contact_email: v.contact_email || '', notes: v.notes, consent: true, analysis: crAnalysisOf(v) });
        toast(`Pedido nº ${r.id} enviado! Agora envie os documentos para agilizar a análise.`, 'ok'); renderRoute();
      } });
  };
  const act = (path, q) => guard(async () => { if (q && !(await confirmBox(q, { danger: path !== 'accept', okLabel: path === 'accept' ? 'Sim, tenho interesse' : 'Confirmar' }))) return; await POST(`/store/credit/requests/${open.id}/${path}`); toast('Atualizado', 'ok'); renderRoute(); });
  const acc = $('#acc'); if (acc) acc.onclick = () => act('accept', 'Confirmar interesse na proposta? A instituição vai entrar em contato para enviar o contrato.');
  const dec = $('#dec'); if (dec) dec.onclick = () => act('decline', 'Recusar esta proposta?');
  const cnc = $('#cnc'); if (cnc) cnc.onclick = () => act('cancel', 'Cancelar este pedido de crédito?');
  if (open) {
    const upDoc = async (kind, blob) => { await api('POST', `/store/credit/requests/${open.id}/documents?kind=${kind}`, blob, { raw: true, type: blob.type || 'application/octet-stream' }); toast('Documento enviado', 'ok'); renderRoute(); };
    $$('[data-crup]').forEach((i) => i.onchange = () => i.files[0] && guard(async () => { if (i.files[0].size > 8 * 1048576) throw new Error('Arquivo maior que 8 MB'); await upDoc(i.dataset.crup, i.files[0]); }));
    const sf = $('[data-crself]'); if (sf) sf.onclick = () => crSelfie((b) => upDoc('selfie', b));
    $$('[data-crdel]').forEach((b) => b.onclick = () => guard(async () => { if (await confirmBox('Remover este documento?')) { await DEL(`/store/credit/requests/${open.id}/documents/${b.dataset.crdel}`); renderRoute(); } }));
    const an = $('#cran'); if (an) an.onclick = () => { const a = open.analysis || {}; openForm({ title: 'Dados para a análise de crédito', size: 'lg', fields: crAnalysisFields(d).filter((f) => !['contact_name', 'contact_phone', 'contact_email'].includes(f.name)),
      values: { declared_revenue: Math.round(p.avg_monthly_revenue || 0), has_restrictions: 'nao', monthly_debts: 0, ...a }, submitLabel: 'Salvar dados',
      onSubmit: async (v) => { await PUT(`/store/credit/requests/${open.id}/analysis`, crAnalysisOf(v)); toast('Dados atualizados', 'ok'); renderRoute(); } }); };
  }
  $$('[data-antec]').forEach((b) => b.onclick = () => {
    const l = d.loans.find((x) => String(x.id) === b.dataset.antec);
    const sched = l.installments.filter((i) => i.status === 'scheduled');
    let n = 1;
    const mm = modal({ title: `⏩ Antecipar parcelas · crédito nº ${l.id}`, size: 'sm', footer: true, body: html`<div id="antb"></div>` });
    const draw = () => {
      const pick = sched.slice(0, n), tot = pick.reduce((t, i) => t + Number(i.amount), 0);
      mount($('#antb', mm.body), html`<p class="small">Escolha quantas das próximas parcelas quer pagar agora. Elas vão para uma fatura com vencimento hoje, que você paga por Pix ou cartão em Assinatura e faturas.</p>
        <label class="cr-lbl">Parcelas a antecipar <b>${n}</b> de ${sched.length}</label><input type="range" min="1" max="${sched.length}" value="${n}" id="antn" style="width:100%">
        <div class="cr-insts" style="margin:10px 0">${pick.map((i) => html`<div class="cr-inst billed"><span class="n">${i.number}</span><div class="grow"><b>${fmt.money(i.amount)}</b><small>vencia em ${fmt.date(i.due_date)}</small></div></div>`)}</div>
        <div class="cr-big"><small>Total da fatura de antecipação</small><b>${fmt.money(tot)}</b><span>${n === sched.length ? 'quita todas as parcelas futuras' : `restam ${sched.length - n} parcela(s) futura(s)`}</span></div>
        <p class="small muted">${l.installments.some((i) => i.status === 'billed') ? 'Parcelas que já estão em uma fatura aberta são pagas pela própria fatura. ' : ''}Descontos de juros por antecipação dependem da instituição parceira; se houver, a equipe ARCA ajusta o valor.</p>`);
      $('#antn', mm.body).oninput = (e) => { n = Number(e.target.value); draw(); };
    };
    draw();
    mount(mm.footer, html`<button class="btn ghost" data-close>Cancelar</button><div class="grow"></div><button class="btn green" id="antgo">Gerar fatura de antecipação</button>`);
    $('[data-close]', mm.footer).onclick = mm.close;
    $('#antgo', mm.footer).onclick = () => guard(async () => { const r = await POST(`/store/credit/loans/${l.id}/anticipate`, { count: n }); mm.close(); toast(`Fatura nº ${r.invoice_id} gerada: ${fmt.money(r.total)}`, 'ok'); go('/loja/assinatura'); });
  });
}, { ...S, roles: ['owner', 'manager', 'finance'] });

// ---------------- ADMIN ----------------
const CR_RATING = { excelente: ['Excelente pagador', 'green', 'Todas as parcelas e faturas pagas em dia.'], bom: ['Bom pagador', 'green', 'Poucos atrasos, todos curtos.'], atencao: ['Atenção', 'amber', 'Atrasos frequentes nos pagamentos.'],
  ruim: ['Pagador ruim', 'red', 'A maior parte dos pagamentos foi feita com atraso.'], em_atraso: ['Em atraso agora', 'red', 'Há parcela ou fatura vencida e não paga.'], sem_historico: ['Sem histórico', 'gray', 'Ainda não há pagamentos para avaliar.'] };
/** Historico de credito da loja (painel administrativo). compact = resumo dentro do pedido. */
function crHistoryView(h, { currentId, compact } = {}) {
  const [rt, rc, rd] = CR_RATING[h.rating] || CR_RATING.sem_historico;
  const s = h.summary, i = h.installments, f = h.invoices;
  const pctOk = i.paid ? Math.round(i.paid_on_time / i.paid * 100) : null;
  const pctInv = f.paid ? Math.round((f.paid - f.paid_late) / f.paid * 100) : null;
  const head = html`<div class="crh-top"><div class="crh-rate ${rc}"><small>Comportamento de pagamento</small><b>${rt}</b><span>${rd}</span></div>
    <div class="crh-k">${[['Pedidos de crédito', s.requests, `${s.contracted} contratado(s) · ${s.rejected} não aprovado(s)`], ['Total contratado', fmt.money(s.contracted_amount), `${s.settled} quitado(s)`],
      ['Parcelas do crédito', i.total ? `${i.paid}/${i.total} pagas` : '—', i.total ? `${pctOk != null ? `${pctOk}% em dia` : 'nenhuma paga ainda'}${i.anticipated ? ` · ${i.anticipated} antecipada(s)` : ''}` : 'sem contrato'],
      ['Atrasos nas parcelas', i.paid_late, i.paid_late ? `média ${i.avg_delay_days} dia(s) · máx. ${i.max_delay_days}` : 'nenhum'],
      ['Faturas do sistema', f.total ? `${f.paid}/${f.total} pagas` : '—', pctInv != null ? `${pctInv}% em dia${f.split ? ` · ${f.split} parcelada(s)` : ''}` : ''],
      ['Em aberto agora', fmt.money(i.open_amount), i.overdue || f.overdue ? `vencido: ${fmt.money(i.overdue_amount + Number(f.overdue_amount))}` : 'nada vencido']]
      .map(([k, v, e]) => html`<div class="${k.startsWith('Em aberto') && (i.overdue || f.overdue) ? 'bad' : ''}"><small>${k}</small><b>${v}</b><em>${e}</em></div>`)}</div></div>`;
  if (compact) return html`<div class="crh compact"><h4 style="margin:14px 0 6px">Histórico de crédito da loja</h4>${head}
    ${h.requests.filter((r) => String(r.id) !== String(currentId)).length ? html`<div class="small muted">Outros pedidos: ${h.requests.filter((r) => String(r.id) !== String(currentId)).map((r) => `nº ${r.id} (${fmt.date(r.created_at)}, ${fmt.money(r.amount)}, ${r.contract?.settled_at ? 'quitado' : r.status_text})`).join(' · ')}</div>` : html`<div class="small muted">Primeiro pedido de crédito da loja.</div>`}</div>`;
  return html`<div class="crh">${head}
    ${h.requests.length ? html`<div class="crh-list">${h.requests.map((r) => { const st = r.stats, c = r.contract || {}; return html`<div class="crh-r">
      <div class="row space" style="gap:8px;flex-wrap:wrap"><div><b>Pedido nº ${r.id} · ${r.purpose_text}</b><div class="small muted">${fmt.date(r.created_at)} · pedido ${fmt.money(r.amount)} em ${r.term_months}x${r.partner_name ? ` · ${r.partner_name}` : ''} · ${r.documents} documento(s)</div></div>
        <div class="row" style="gap:6px">${c.settled_at ? html`<span class="badge green">Quitado em ${fmt.date(c.settled_at)}</span>` : html`<span class="badge ${CR_BADGE[r.status]}">${r.status_text}</span>`}<button class="btn ghost sm" data-crh="${r.id}">Abrir</button></div></div>
      ${r.offer ? html`<div class="small" style="margin-top:4px">Proposta: ${fmt.money(r.offer.amount)} em ${r.offer.term_months}x de ${fmt.money(r.offer.installment)}${r.offer.rate_month != null ? ` · ${fmt.pct(r.offer.rate_month)} a.m.` : ''}${c.contracted_at ? ` · contratado em ${fmt.date(c.contracted_at)}` : ''}</div>` : ''}
      ${st.total ? html`<div class="crh-dots" title="Cada quadrado é uma parcela">${r.installments.map((x) => { const late = x.status === 'paid' ? x.paid_on > x.due_date : x.due_date < today(); const cls = x.status === 'paid' ? (late ? 'late' : 'ok') : late ? 'over' : x.status === 'billed' ? 'billed' : ''; return html`<span class="${cls}" title="Parcela ${x.number}: ${fmt.money(x.amount)} · vence ${fmt.date(x.due_date)}${x.status === 'paid' ? ` · paga em ${fmt.date(x.paid_on)}` : ''}${x.anticipated ? ' (antecipada)' : ''}">${x.number}</span>`; })}</div>
        <div class="small muted">${st.paid}/${st.total} pagas · ${st.paid_on_time} em dia · ${st.paid_late} com atraso${st.paid_late ? ` (média ${st.avg_delay_days}d)` : ''}${st.overdue ? html` · <b class="ptneg">${st.overdue} vencida(s) ${fmt.money(st.overdue_amount)}</b>` : ''} · falta ${fmt.money(st.open_amount)}</div>` : ''}</div>`; })}</div>
      <div class="crh-leg small muted"><span class="ok"></span> paga em dia <span class="late"></span> paga com atraso <span class="over"></span> vencida <span class="billed"></span> na fatura <span></span> futura</div>` : html`<div class="empty">Esta loja ainda não pediu crédito.</div>`}</div>`;
}

async function adminCredit(id) {
  const r = await GET('/master/credit/requests/' + id);
  const pr = r.snapshot?.profile || {}, cur = r.current_profile || {};
  const m = modal({ title: `Crédito nº ${r.id} · ${r.company}`, size: 'lg', footer: true, body: html`
    <div class="row space"><div><b>${r.purpose_text}</b> · ${fmt.money(r.amount)} em ${r.term_months} meses<div class="small muted">Pedido em ${fmt.dt(r.created_at)} por ${r.requested_by_name || '—'} · consentimento em ${fmt.dt(r.consent_at)} (IP ${r.consent_ip || '—'})</div></div><span class="badge ${CR_BADGE[r.status]}">${r.status_text}</span></div>
    ${crTimeline(r)}
    <div class="cr-kpis">${[['Contato', `${r.contact_name}`, `${r.contact_phone}${r.contact_email ? ' · ' + r.contact_email : ''}`], ['Empresa', r.snapshot?.company?.legal_name || r.company, [r.snapshot?.company?.cnpj && 'CNPJ ' + r.snapshot.company.cnpj, r.snapshot?.company?.city].filter(Boolean).join(' · ')],
      ['Faturamento médio/mês', fmt.money(pr.avg_monthly_revenue), `hoje: ${fmt.money(cur.avg_monthly_revenue)}`], ['Resultado médio/mês', fmt.money(pr.avg_monthly_result), `referência de parcela ${fmt.money(pr.installment_reference)}`],
      ['Tempo de vendas', `${pr.months_active ?? 0} meses`, pr.growth_pct != null ? `crescimento ${fmt.pct(pr.growth_pct)}` : ''], ['Cartão / estoque', `${fmt.pct(pr.card_share_pct || 0)} no cartão`, `estoque ${fmt.money(pr.stock_value || 0)}`],
      ['Contas a pagar 30 dias', fmt.money(pr.payables_30 || 0), pr.payables_overdue ? `${fmt.money(pr.payables_overdue)} vencidas` : 'nada vencido'], ['A receber (fiado)', fmt.money(pr.receivables_open || 0), '']]
      .map(([k, v, h]) => html`<div class="cr-kpi"><div><small>${k}</small><b>${v}</b>${h ? html`<em>${h}</em>` : ''}</div></div>`)}</div>
    ${r.credit_history ? crHistoryView(r.credit_history, { currentId: r.id, compact: true }) : ''}
    ${(() => { const a = r.analysis || {}; if (!a.owner_cpf) return html`<div class="banner warn small">A loja ainda não preencheu os dados complementares da análise.</div>`;
      const L = { solteiro: 'Solteiro(a)', casado: 'Casado(a)', uniao_estavel: 'União estável', divorciado: 'Divorciado(a)', viuvo: 'Viúvo(a)', propria: 'Própria', alugada: 'Alugada', familia: 'Com a família', outro: 'Outro', proprio: 'Próprio', alugado: 'Alugado', online: 'Só online',
        nao: 'Não', sim: 'Sim', nao_sei: 'Não sabe', nenhuma: 'Nenhuma', recebiveis: 'Recebíveis de cartão', veiculo: 'Veículo', imovel: 'Imóvel', avalista: 'Avalista' };
      const age = a.birth_date ? Math.floor((Date.now() - new Date(a.birth_date)) / 31557600000) : null;
      return html`<h4 style="margin:14px 0 6px">Dados informados pela loja</h4><div class="ac-data">${[['CPF do responsável', a.owner_cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')], ['Nascimento', a.birth_date ? `${fmt.date(a.birth_date)} (${age} anos)` : ''], ['Estado civil', L[a.marital_status]], ['Renda pessoal', a.personal_income ? fmt.money(a.personal_income) : ''],
        ['Moradia', [L[a.home], a.residence_years != null && `${a.residence_years} ano(s) no endereço`].filter(Boolean).join(' · ')], ['Endereço', [a.address, a.zip].filter(Boolean).join(' · ')], ['Tempo de empresa', `${a.company_years} ano(s)`], ['Funcionários', a.employees],
        ['Faturamento declarado', fmt.money(a.declared_revenue)], ['Dívidas mensais', fmt.money(a.monthly_debts)], ['Restrição SPC/Serasa', L[a.has_restrictions]], ['Banco principal', a.main_bank], ['Ponto', [L[a.premises], a.rent_value && `aluguel ${fmt.money(a.rent_value)}`].filter(Boolean).join(' · ')], ['Garantia', L[a.guarantee]]]
        .filter(([, v]) => v !== '' && v != null).map(([k, v]) => html`<div><small>${k}</small><b class="${k.startsWith('Restrição') && a.has_restrictions === 'sim' ? 'ptneg' : ''}">${v}</b></div>`)}</div>`; })()}
    <h4 style="margin:14px 0 6px">Documentos (${(r.documents || []).length})</h4>${(r.documents || []).length ? html`<div class="cr-admdocs">${r.documents.map((x) => html`<a href="/api/master/credit/requests/${r.id}/documents/${x.id}/file" target="_blank" rel="noopener" class="cr-admdoc">${x.mime.startsWith('image/') ? html`<img src="/api/master/credit/requests/${r.id}/documents/${x.id}/file" alt="" loading="lazy">` : html`<span>📄</span>`}<small>${r.doc_kinds?.[x.kind] || x.kind}</small></a>`)}</div>` : html`<p class="small muted">Nenhum documento enviado ainda.</p>`}
    <div class="small muted">Faturamento mensal no pedido: ${(pr.months || []).map((x) => `${monthShort(x.month)} ${fmt.money(x.revenue)}`).join(' · ')}</div>
    ${r.notes ? html`<p><b>Observação da loja:</b> ${r.notes}</p>` : ''}
    ${r.offer ? crOffer(r.offer, r.partner_name) : ''}
    ${(r.history || []).length ? html`<details style="margin-top:10px"><summary class="small">Histórico (${r.history.length})</summary>${r.history.map((h) => html`<div class="small">${fmt.dt(h.at)} · ${h.by} · ${h.status}${h.message ? ' — ' + h.message : ''}</div>`)}</details>` : ''}
    ${r.admin_notes ? html`<p class="small"><b>Notas internas:</b> ${r.admin_notes}</p>` : ''}
    ${r.installments?.length ? html`<h4 style="margin:14px 0 6px">Parcelas (${r.installments.filter((i) => i.status === 'paid').length}/${r.installments.length} pagas · falta ${fmt.money(r.installments.filter((i) => i.status !== 'paid').reduce((t, i) => t + Number(i.amount), 0))})</h4>
      <div class="cr-insts">${r.installments.map((i) => html`<div class="cr-inst ${i.status}"><span class="n">${i.number}</span><div class="grow"><b>${fmt.money(i.amount)}</b><small>vencimento ${fmt.date(i.due_date)}</small></div>
        <span class="cr-ic ${i.status === 'paid' ? 'paid' : i.status === 'billed' ? 'billed' : 'sched'}">${i.status === 'paid' ? 'Paga' : i.status === 'billed' ? `Fatura nº ${i.payment_id}` : 'Agendada'}</span></div>`)}</div>` : ''}
    ${r.status === 'accepted' ? html`<div class="banner info small" style="margin-top:10px">Ao marcar como <b>contratado</b>, as parcelas são criadas e entram automaticamente nas faturas do sistema da loja. 1º vencimento sugerido: <b>${fmt.date(r.suggested_first_due)}</b> (junto com a fatura mensal).</div>` : ''}` });
  const closed = ['contracted', 'cancelled', 'declined', 'rejected'].includes(r.status);
  mount(m.footer, html`<button class="btn wa" id="cw">WhatsApp</button><a class="btn ghost" href="#/master/empresa?id=${r.company_id}">Ver empresa</a><div class="grow"></div>${closed ? '' : html`<button class="btn green" id="cu">Atualizar andamento</button>`}`);
  $('#cw', m.footer).onclick = () => waOpen(r.contact_phone, `Olá, ${r.contact_name.split(' ')[0]}! Aqui é da ARCA TROPICAL, sobre o seu pedido de crédito nº ${r.id}.`);
  const cu = $('#cu', m.footer); if (cu) cu.onclick = () => {
    const opts = [['analyzing', 'Em análise pela equipe ARCA'], ['sent_partner', 'Enviado à instituição parceira'], ['offer', 'Proposta disponível (informar dados)'], ['rejected', 'Não aprovado']];
    if (r.status === 'accepted') opts.unshift(['contracted', 'Crédito contratado']);
    const f = openForm({ title: `Atualizar pedido nº ${r.id}`, fields: [{ name: 'status', label: 'Nova situação', type: 'select', empty: false, options: opts, col: 6 }, { name: 'partner_name', label: 'Instituição parceira', col: 6 },
      { name: 'message', label: 'Mensagem para a loja (aparece no painel e vai por e-mail)', type: 'textarea' },
      { type: 'section', label: 'Proposta (preencha ao marcar "Proposta disponível")' },
      { name: 'o_amount', label: 'Valor liberado (R$)', type: 'money', col: 4 }, { name: 'o_term', label: 'Parcelas', type: 'number', step: '1', col: 2 }, { name: 'o_installment', label: 'Valor da parcela (R$)', type: 'money', col: 3 }, { name: 'o_rate', label: 'Juros % a.m.', type: 'number', step: '0.01', col: 3 },
      { name: 'o_cet', label: 'CET % ao ano', type: 'number', step: '0.01', col: 4 }, { name: 'o_valid', label: 'Válida até', type: 'date', col: 4 }, { name: 'o_cond', label: 'Condições (garantias, carência…)', type: 'textarea' },
      ...(r.status === 'accepted' ? [{ type: 'section', label: 'Contrato (ao marcar "Crédito contratado"): parcelas cobradas na fatura do sistema' }, { name: 'c_first', label: '1º vencimento', type: 'date', col: 4 },
        { name: 'c_term', label: 'Nº de parcelas', type: 'number', step: '1', col: 4 }, { name: 'c_inst', label: 'Valor da parcela (R$)', type: 'money', col: 4 }] : []),
      { name: 'notes', label: 'Notas internas (não aparecem para a loja)', type: 'textarea' }],
    values: { status: r.status === 'accepted' ? 'contracted' : r.status === 'received' ? 'analyzing' : r.status, partner_name: r.partner_name || '', o_amount: r.offer?.amount || r.amount, o_term: r.offer?.term_months || r.term_months, o_rate: r.offer?.rate_month || '', o_installment: r.offer?.installment || '', o_cet: r.offer?.cet_year || '', o_valid: r.offer?.valid_until || '', o_cond: r.offer?.conditions || '', c_first: r.suggested_first_due, c_term: r.offer?.term_months || r.term_months, c_inst: r.offer?.installment || '' },
    submitLabel: 'Salvar e avisar a loja',
    onSubmit: async (v) => {
      const body = { status: v.status, partner_name: v.partner_name || null, message: v.message || null, notes: v.notes || null };
      if (v.status === 'offer') {
        if (!v.o_amount || !v.o_term || !v.o_installment || v.o_rate === '' || v.o_rate == null) throw new Error('Preencha valor, parcelas, valor da parcela e juros da proposta');
        body.offer = { amount: v.o_amount, term_months: v.o_term, installment: v.o_installment, rate_month: v.o_rate, cet_year: v.o_cet === '' ? null : v.o_cet, valid_until: v.o_valid || null, conditions: v.o_cond || null };
      }
      if (v.status === 'contracted') {
        if (!v.c_first || !v.c_term || !v.c_inst) throw new Error('Informe o 1º vencimento, o nº de parcelas e o valor da parcela');
        body.contract = { first_due: v.c_first, term_months: v.c_term, installment: v.c_inst, amount: v.o_amount || undefined };
      }
      await POST(`/master/credit/requests/${r.id}/status`, body); m.close(); toast('Pedido atualizado e loja avisada', 'ok'); renderRoute();
    } });
    void f;
  };
}
route('/master/credito', async (q) => {
  const page = layout('Crédito para lojistas');
  if (q.id) setTimeout(() => guard(() => adminCredit(q.id)), 0);
  const d = await GET('/master/credit/requests');
  const s = d.settings, rows = d.rows;
  const openRows = rows.filter((r) => ['received', 'analyzing', 'sent_partner', 'offer', 'accepted'].includes(r.status));
  const contracted = rows.filter((r) => r.status === 'contracted');
  mount(page, html`${!s.partner_name ? html`<div class="banner warn">Cadastre abaixo a instituição financeira parceira. O crédito precisa ser concedido por instituição autorizada pelo Banco Central; o ARCA organiza e acompanha os pedidos.</div>` : ''}
    ${kpis([{ k: 'Pedidos em andamento', v: openRows.length, cls: openRows.length ? 'amber' : '' }, { k: 'Valor pedido em andamento', v: fmt.money(openRows.reduce((t, r) => t + r.amount, 0)) },
      { k: 'Aguardando você', v: rows.filter((r) => ['received', 'accepted'].includes(r.status)).length, cls: 'red' }, { k: 'Crédito contratado', v: fmt.money(contracted.reduce((t, r) => t + Number(r.offer?.amount || r.amount), 0)), cls: 'green' }])}
    <div id="crdash"></div>
    <div class="card" id="t"></div>
    <div class="card"><h3>Configurações do crédito</h3><form class="form" id="cfg">
      <label class="f c4"><span><input type="checkbox" name="enabled" ${s.enabled ? raw('checked') : ''}> Receber pedidos das lojas</span></label>
      <label class="f c8">Instituição parceira<input name="partner_name" value="${s.partner_name || ''}" placeholder="Nome da instituição autorizada"></label>
      <label class="f c12">Informações exibidas às lojas<textarea name="partner_info" rows="2" placeholder="Ex.: Correspondente bancário da instituição X, CNPJ...">${s.partner_info || ''}</textarea></label>
      <label class="f c4">Valor mínimo (R$)<input name="min_amount" type="number" value="${s.min_amount}"></label><label class="f c4">Valor máximo (R$)<input name="max_amount" type="number" value="${s.max_amount}"></label>
      <label class="f c4">Prazos (meses, separados por vírgula)<input name="terms" value="${s.terms.join(', ')}"></label>
      <div class="c12"><button class="btn green">Salvar</button></div></form></div>`);
  guard(() => axCreditDash($('#crdash')));
  dataTable($('#t'), { rows, onRow: (r) => guard(() => adminCredit(r.id)), empty: 'Nenhum pedido de crédito ainda. As lojas pedem em Crédito para o negócio.',
    columns: [{ key: 'id', label: 'Nº' }, { key: 'company', label: 'Loja', fmt: (v, r) => html`<b>${v}</b><div class="small muted">${r.contact_name} · ${r.contact_phone}</div>` }, { key: 'purpose_text', label: 'Finalidade' },
      { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'term_months', label: 'Prazo', fmt: (v) => `${v}x` }, { key: 'avg_revenue', label: 'Fatur. médio', num: true, fmt: fmt.money },
      { key: 'status', label: 'Situação', fmt: (v, r) => html`<span class="badge ${CR_BADGE[v]}">${r.status_text}</span>` }, { key: 'updated_at', label: 'Atualizado', fmt: (v) => ago(v) }] });
  $('#cfg').onsubmit = (e) => { e.preventDefault(); guard(async () => {
    const f = e.target.elements;
    const terms = f.terms.value.split(/[,;\s]+/).map(Number).filter((n) => n > 0);
    await PUT('/master/settings/credit', { enabled: f.enabled.checked, partner_name: f.partner_name.value.trim(), partner_info: f.partner_info.value.trim(), min_amount: Number(f.min_amount.value), max_amount: Number(f.max_amount.value), terms });
    toast('Configurações salvas', 'ok');
  }); };
}, M);
