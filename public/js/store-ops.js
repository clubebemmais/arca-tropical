/* Operacao da loja: Servicos e agenda (OS), Comandas e mesas, Mensalidades dos clientes. */
'use strict';

const SO_ST = { open: ['Aberta', 'blue'], scheduled: ['Agendado', 'blue'], in_progress: ['Em andamento', 'amber'], waiting: ['Aguardando', 'amber'], done: ['Pronto', 'green'], delivered: ['Entregue', 'gray'], cancelled: ['Cancelado', 'red'] };
const soBadge = (s) => html`<span class="badge ${SO_ST[s]?.[1] || 'gray'}">${SO_ST[s]?.[0] || s}</span>`;
const soTime = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const soLocal = (d) => { if (!d) return ''; const x = new Date(d); const p = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; };
const soTotal = (o) => Number(o.price || 0) + (o.items || []).reduce((t, i) => t + Number(i.quantity) * Number(i.unit_price), 0);
const opsToPdv = (load) => { localStorage.setItem('arca_pdv_load', JSON.stringify(load)); location.hash = '#/loja/pdv'; };

function soWaText(o) {
  const store = App.state.me.company?.trade_name || '';
  const tpl = {
    scheduled: `Olá, ${firstName(o.customer_name)}! Confirmando seu horário na ${store}: ${o.title}, ${o.scheduled_at ? fmt.dt(o.scheduled_at) : ''}. Responda SIM para confirmar ou nos avise se precisar remarcar.`,
    open: `Olá, ${firstName(o.customer_name)}! Recebemos ${o.equipment ? 'seu ' + o.equipment : 'seu pedido'} na ${store}. Ordem de serviço nº ${o.number}: ${o.title}. Avisaremos quando estiver pronto.`,
    in_progress: `Olá, ${firstName(o.customer_name)}! Sua ordem de serviço nº ${o.number} (${o.title}) já está em andamento na ${store}.`,
    waiting: `Olá, ${firstName(o.customer_name)}! Sua ordem de serviço nº ${o.number} está aguardando${o.events?.at(-1)?.note ? ': ' + o.events.at(-1).note : ''}. Qualquer novidade avisamos.`,
    done: `Olá, ${firstName(o.customer_name)}! Boa notícia: ${o.equipment ? 'seu ' + o.equipment : 'seu serviço'} (OS nº ${o.number}) está pronto na ${store}. Valor: ${fmt.money(soTotal(o))}. Pode vir buscar!`,
    delivered: `Olá, ${firstName(o.customer_name)}! Obrigado pela preferência na ${store}. Qualquer coisa sobre a OS nº ${o.number}, é só chamar.`,
    cancelled: `Olá, ${firstName(o.customer_name)}! A OS nº ${o.number} (${o.title}) na ${store} foi cancelada.`,
  };
  const custom = o.status === 'done' ? Store.cfg().services?.wa_ready : o.status === 'scheduled' ? Store.cfg().services?.wa_reminder : '';
  return custom ? custom.replace(/\{nome\}/g, firstName(o.customer_name)).replace(/\{numero\}/g, o.number).replace(/\{servico\}/g, o.title).replace(/\{valor\}/g, fmt.money(soTotal(o))).replace(/\{data\}/g, o.scheduled_at ? fmt.dt(o.scheduled_at) : '').replace(/\{loja\}/g, store) : tpl[o.status] || tpl.open;
}

async function soForm(o, kind, staff, after) {
  const [customers, products] = await Promise.all([GET('/store/customers'), GET('/store/products')]);
  const isAg = (o?.kind || kind) === 'agenda';
  let items = (o?.items || []).map((i) => ({ ...i }));
  const m = modal({ title: o?.id ? `${isAg ? 'Agendamento' : 'OS'} nº ${o.number}` : isAg ? 'Novo agendamento' : 'Nova ordem de serviço', size: 'lg', footer: true, body: html`<form class="form" id="sof">
    <label class="f c6">Cliente cadastrado<select name="customer_id"><option value="">— digitar nome —</option>${customers.filter((c) => c.active !== false).map((c) => html`<option value="${c.id}" ${Number(o?.customer_id) === Number(c.id) ? raw('selected') : ''}>${c.name}</option>`)}</select></label>
    <label class="f c6">Nome do cliente *<input name="customer_name" value="${o?.customer_name || ''}"></label>
    <label class="f c6">WhatsApp / telefone<input name="phone" value="${o?.phone || ''}" inputmode="tel"></label>
    <label class="f c6">${isAg ? 'Serviço *' : 'Serviço / defeito *'}<input name="title" value="${o?.title || ''}" placeholder="${isAg ? 'Corte e escova' : 'Troca de tela'}"></label>
    ${isAg ? '' : html`<label class="f c6">Aparelho / item do cliente<input name="equipment" value="${o?.equipment || ''}" placeholder="Celular Samsung A54, cor preta"></label>`}
    <label class="f c6">${isAg ? 'Data e hora *' : 'Previsão (opcional)'}<input type="datetime-local" name="scheduled_at" value="${soLocal(o?.scheduled_at)}"></label>
    <label class="f c3">Duração (min)<input type="number" name="duration_min" min="5" value="${o?.duration_min || 60}"></label>
    <label class="f c3">Responsável<select name="assigned_to"><option value="">—</option>${staff.map((s) => html`<option value="${s.id}" ${Number(o?.assigned_to) === Number(s.id) ? raw('selected') : ''}>${s.name}</option>`)}</select></label>
    <label class="f c6">Valor do serviço (mão de obra)<input type="number" step="0.01" min="0" name="price" value="${o?.price ?? ''}"></label>
    <label class="f c12">Detalhes<textarea name="description" rows="2">${o?.description || ''}</textarea></label>
    <div class="c12" id="sox"></div>
    <div class="c12"><div class="sec">Peças e produtos</div><div id="soi"></div>
      <div class="row" style="gap:6px;margin-top:6px"><input list="sopl" id="sop" placeholder="Buscar produto pelo nome ou código" style="flex:1"><datalist id="sopl">${products.filter((p) => p.active && p.kind !== 'group').map((p) => html`<option value="${p.name}">${p.barcode || ''}</option>`)}</datalist><button type="button" class="btn ghost sm" id="sopa">+ Produto</button><button type="button" class="btn ghost sm" id="sofr">+ Peça avulsa</button></div></div>
    <label class="f c12">Observações internas<textarea name="notes" rows="2">${o?.notes || ''}</textarea></label></form>` });
  const form = $('#sof', m.body);
  let sxGet = null;
  if (typeof soExtraForm === 'function') soExtraForm($('#sox', m.body), o, isAg).then((g) => { sxGet = g; }).catch(() => {});
  form.customer_id.onchange = () => { const c = customers.find((x) => String(x.id) === form.customer_id.value); if (c) { form.customer_name.value = c.name; if (!form.phone.value) form.phone.value = c.whatsapp || c.phone || ''; } };
  const drawItems = () => {
    mount($('#soi', m.body), items.length ? html`<div class="so-items">${items.map((i, k) => html`<div><span class="grow">${i.description}</span><input type="number" step="any" min="0.001" value="${i.quantity}" data-q="${k}" aria-label="Quantidade"><input type="number" step="0.01" min="0" value="${i.unit_price}" data-p="${k}" aria-label="Preço" ${i.product_id ? raw('readonly title="Preço do cadastro do produto"') : ''}><b>${fmt.money(i.quantity * i.unit_price)}</b><button type="button" class="linkbtn" data-x="${k}">✕</button></div>`)}</div>` : html`<p class="small muted">Nenhuma peça.</p>`);
    $$('[data-q]', m.body).forEach((e) => e.onchange = () => { items[e.dataset.q].quantity = Number(e.value) || 1; drawItems(); });
    $$('[data-p]', m.body).forEach((e) => e.onchange = () => { items[e.dataset.p].unit_price = Number(e.value) || 0; drawItems(); });
    $$('[data-x]', m.body).forEach((e) => e.onclick = () => { items.splice(Number(e.dataset.x), 1); drawItems(); });
  };
  const addProd = () => { const v = $('#sop', m.body).value.trim(); const p = products.find((x) => x.name === v || x.barcode === v || x.sku === v); if (!p) return toast('Produto não encontrado', 'err'); items.push({ product_id: p.id, description: p.name, quantity: 1, unit_price: Number(p.price) }); $('#sop', m.body).value = ''; drawItems(); };
  $('#sopa', m.body).onclick = addProd; $('#sop', m.body).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addProd(); } };
  $('#sofr', m.body).onclick = () => openForm({ title: 'Peça avulsa', size: 'sm', fields: [{ name: 'description', label: 'Descrição', required: true }, { name: 'quantity', label: 'Quantidade', type: 'number', required: true }, { name: 'unit_price', label: 'Preço unitário', type: 'money', required: true }], values: { quantity: 1 }, onSubmit: async (v) => { items.push(v); drawItems(); } });
  drawItems();
  mount(m.footer, html`<button class="btn ghost" data-close>Cancelar</button><button class="btn green" id="sosv">Salvar</button>`);
  const save = (force) => guard(async () => {
    const f = form.elements; const body = { kind: o?.kind || kind, customer_id: f.customer_id.value ? Number(f.customer_id.value) : null, customer_name: f.customer_name.value.trim(), phone: f.phone.value.trim(), title: f.title.value.trim(), equipment: f.equipment?.value.trim() || null,
      scheduled_at: f.scheduled_at.value || null, duration_min: Number(f.duration_min.value) || 60, assigned_to: f.assigned_to.value ? Number(f.assigned_to.value) : null, price: Number(f.price.value) || 0, description: f.description.value.trim(), notes: f.notes.value.trim(), items: items.map((i) => ({ product_id: i.product_id || null, description: i.description, quantity: Number(i.quantity), unit_price: Number(i.unit_price) })), force };
    try {
      Object.assign(body, sxGet ? sxGet() : {});
      const r = o?.id ? await PUT('/store/service-orders/' + o.id, body) : await POST('/store/service-orders', body);
      m.close(); toast(o?.id ? 'Salvo' : `${isAg ? 'Agendamento' : 'OS'} nº ${r.number} criado`, 'ok'); after?.(r);
    } catch (e) {
      if (e.data?.details?.code === 'SLOT_TAKEN' || /Horário ocupado/.test(e.message)) { if (await confirmBox(e.message + '. Agendar mesmo assim?', { danger: false, okLabel: 'Agendar mesmo assim' })) return save(true); return; }
      throw e;
    }
  });
  $('#sosv', m.footer).onclick = () => save(false);
}

async function soOpen(id, staff, refresh) {
  const o = await GET('/store/service-orders/' + id);
  const isAg = o.kind === 'agenda';
  const next = isAg ? [['in_progress', '▶ Atender'], ['done', '✓ Concluído'], ['cancelled', 'Cancelar']] : [['in_progress', '▶ Em andamento'], ['waiting', '⏸ Aguardando'], ['done', '✓ Pronto'], ['cancelled', 'Cancelar']];
  const total = soTotal(o);
  const m = modal({ title: `${isAg ? '📅 Agendamento' : '🛠️ OS'} nº ${o.number}`, size: 'lg', footer: true, body: html`<div class="so-head"><div><h3 style="margin:0">${o.title}</h3><p class="muted" style="margin:4px 0">${o.customer_name}${o.phone ? ' · ' + o.phone : ''}${o.equipment ? ' · ' + o.equipment : ''}</p>
      <p style="margin:4px 0">${soBadge(o.status)} ${o.scheduled_at ? html`<span class="badge gray">📅 ${fmt.dt(o.scheduled_at)} · ${o.duration_min} min</span>` : ''} ${o.assigned_name ? html`<span class="badge gray">👤 ${o.assigned_name}</span>` : ''} ${o.sale_id ? html`<span class="badge green">Cobrado · venda #${o.sale_id}</span>` : ''}</p></div><div class="so-tot"><small>Total</small><b>${fmt.money(total)}</b></div></div>
    <div id="soxo"></div>
    <div id="somd" class="sm-box"></div>
    ${o.description ? html`<p>${o.description}</p>` : ''}
    ${o.items.length || Number(o.price) ? html`<table class="mini"><tbody>${o.items.map((i) => html`<tr><td>${i.description}</td><td class="num">${fmt.num(i.quantity)} × ${fmt.money(i.unit_price)}</td><td class="num">${fmt.money(i.quantity * i.unit_price)}</td></tr>`)}${Number(o.price) ? html`<tr><td>Serviço (mão de obra)</td><td></td><td class="num">${fmt.money(o.price)}</td></tr>` : ''}</tbody></table>` : ''}
    ${o.notes ? html`<p class="small muted">📝 ${o.notes}</p>` : ''}
    ${['delivered', 'cancelled'].includes(o.status) ? '' : html`<div class="sec">Mudar situação</div><div class="row wrap" style="gap:6px">${next.filter(([s]) => s !== o.status).map(([s, l]) => html`<button class="btn ${s === 'cancelled' ? 'ghost' : s === 'done' ? 'green' : 'ghost'} sm" data-st="${s}">${l}</button>`)}</div>`}
    <div class="sec">Histórico</div><ul class="so-ev">${o.events.map((e) => html`<li><b>${SO_ST[e.status]?.[0] || e.status}</b> · ${fmt.dt(e.created_at)}${e.user_name ? ' · ' + e.user_name : ''}${e.note ? html`<br><span class="muted">${e.note}</span>` : ''}</li>`)}</ul>` });
  mount(m.footer, html`${o.phone ? html`<button class="btn ghost" id="sowa">💬 WhatsApp</button>` : ''}<button class="btn ghost" id="sopr">🖨 Imprimir</button>${o.sale_id ? '' : html`<button class="btn ghost" id="soed">Editar</button>`}<div class="grow"></div>${!o.sale_id && o.status !== 'cancelled' && can('sales.create') && total > 0 ? html`<button class="btn green" id="sopdv">💰 Cobrar no PDV</button>` : ''}`);
  const re = () => { m.close(); refresh?.(); };
  if (typeof soExtraOpen === 'function') soExtraOpen($('#soxo', m.body), o, refresh, m).catch(() => {});
  if (typeof soMediaBlock === 'function') soMediaBlock($('#somd', m.body), o).catch(() => {});
  $$('[data-st]', m.body).forEach((b) => b.onclick = () => guard(async () => {
    const st = b.dataset.st; let note = null;
    if (st === 'waiting' || st === 'cancelled') note = await new Promise((res) => { openForm({ title: st === 'waiting' ? 'Aguardando o quê?' : 'Motivo do cancelamento', size: 'sm', fields: [{ name: 'note', label: 'Observação', required: st === 'cancelled' }], onSubmit: async (v) => res(v.note || null) }); });
    const r = await POST(`/store/service-orders/${o.id}/status`, { status: st, note });
    toast('Situação atualizada', 'ok'); m.close(); refresh?.();
    if (r.phone && ['done', 'waiting'].includes(st) && await confirmBox(`Avisar ${firstName(r.customer_name)} pelo WhatsApp?`, { danger: false, okLabel: 'Abrir WhatsApp' })) openWa(r.phone, soWaText(r));
  }));
  const wa = $('#sowa', m.footer); if (wa) wa.onclick = () => openWa(o.phone, soWaText(o));
  $('#sopr', m.footer).onclick = () => { const co = App.state.me.company || {}; printHtml(raw(toHtml(html`<div class="so-print"><h2>${co.trade_name || ''}</h2><p>${isAg ? 'Agendamento' : 'Ordem de serviço'} nº <b>${o.number}</b> · ${fmt.dt(o.created_at)}</p>
    <p><b>Cliente:</b> ${o.customer_name}${o.phone ? ' · ' + o.phone : ''}</p>${o.equipment ? html`<p><b>Aparelho/item:</b> ${o.equipment}</p>` : ''}<p><b>Serviço:</b> ${o.title}</p>${typeof soExtraPrint === 'function' ? soExtraPrint(o) : ''}${o.description ? html`<p>${o.description}</p>` : ''}${o.scheduled_at ? html`<p><b>Data:</b> ${fmt.dt(o.scheduled_at)}</p>` : ''}
    <table><tbody>${o.items.map((i) => html`<tr><td>${i.description}</td><td>${fmt.num(i.quantity)} × ${fmt.money(i.unit_price)}</td><td>${fmt.money(i.quantity * i.unit_price)}</td></tr>`)}${Number(o.price) ? html`<tr><td>Serviço</td><td></td><td>${fmt.money(o.price)}</td></tr>` : ''}<tr><td><b>Total</b></td><td></td><td><b>${fmt.money(total)}</b></td></tr></tbody></table>
    <p><b>Situação:</b> ${SO_ST[o.status][0]}</p><p style="margin-top:40px">______________________________<br>Assinatura do cliente</p></div>`)), 'a4'); };
  const ed = $('#soed', m.footer); if (ed) ed.onclick = () => { m.close(); soForm(o, o.kind, staff, refresh); };
  const pd = $('#sopdv', m.footer); if (pd) pd.onclick = () => guard(async () => opsToPdv(await POST(`/store/service-orders/${o.id}/to-pdv`)));
}

route('/loja/servicos', async (q) => {
  const page = layout('Serviços e agenda');
  await Store.settings().catch(() => {});
  const view = q.v || 'agenda';
  const day = q.d || today();
  const weekEnd = (() => { const x = new Date(day + 'T12:00:00'); x.setDate(x.getDate() + 6); return localISO(x); })();
  const [ag, os] = await Promise.all([GET(`/store/service-orders?kind=agenda&from=${day}&to=${weekEnd}`), GET('/store/service-orders?kind=os&status=' + (q.s || 'active'))]);
  const staff = ag.staff;
  const go = (p) => { location.hash = '#/loja/servicos?' + new URLSearchParams({ v: view, d: day, ...(q.s ? { s: q.s } : {}), ...p }); };
  const todayN = ag.rows.filter((r) => String(r.scheduled_at).length && localISO(new Date(r.scheduled_at)) === today() && r.status !== 'cancelled').length;
  mount(page, html`${pgHero({ pill: '🛠️ Serviços', title: 'Agenda e ordens de serviço', text: 'Agende horários, abra ordens de serviço, avise o cliente pelo WhatsApp em cada etapa e cobre no PDV.',
      actions: writable() && can('sales.create') ? html`<button class="btn green" id="nag">📅 Novo agendamento</button><button class="btn" id="nos">🛠️ Nova OS</button>` : '',
      stats: [['Agendamentos hoje', todayN], ['OS em aberto', os.rows.filter((r) => !['delivered', 'cancelled', 'done'].includes(r.status)).length], ['Prontas para entregar', os.rows.filter((r) => r.status === 'done').length]] })}
    ${pgChips('sov', [['agenda', '📅 Agenda da semana'], ['os', '🛠️ Ordens de serviço'], ['ret', '🔁 Retornos'], ['pac', '🎟️ Pacotes'], ['com', '💰 Comissões'], ...(['owner', 'manager'].includes(App.state.me.user.role) ? [['online', '🌐 Agendamento online']] : [])], view)}<div id="sob"></div>`);
  pgBindChips('sov', (k) => go({ v: k }));
  const refresh = () => renderRoute();
  const nag = $('#nag'); if (nag) nag.onclick = () => soForm(null, 'agenda', staff, refresh);
  if (q.novo && writable() && can('sales.create')) { history.replaceState(null, '', '#/loja/servicos' + (view === 'os' ? '?v=os' : '')); soForm(null, q.novo === 'os' ? 'os' : 'agenda', staff, refresh); }
  const nos = $('#nos'); if (nos) nos.onclick = () => soForm(null, 'os', staff, refresh);
  const body = $('#sob');
  if (view === 'ret') return guard(() => bizReturns(body));
  if (view === 'pac') return guard(() => bizPackages(body));
  if (view === 'com') return guard(() => bizCommissions(body, staff));
  if (view === 'online') return guard(() => bizBookingCfg(body));
  if (view === 'agenda') {
    const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(day + 'T12:00:00'); x.setDate(x.getDate() + i); return localISO(x); });
    mount(body, html`<div class="row space so-nav"><button class="btn ghost sm" id="sop7">◀ Semana anterior</button><input type="date" id="sod" value="${day}"><button class="btn ghost sm" id="son7">Próxima semana ▶</button></div>
      <div class="so-week">${days.map((d) => { const list = ag.rows.filter((r) => localISO(new Date(r.scheduled_at)) === d); const dt = new Date(d + 'T12:00:00');
        return html`<div class="so-day ${d === today() ? 'today' : ''}"><h4>${dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</h4>${list.length ? list.map((r) => html`<button class="so-slot st-${r.status}" data-o="${r.id}"><b>${soTime(r.scheduled_at)}</b> ${r.customer_name}<small>${r.title}${r.assigned_name ? ' · ' + firstName(r.assigned_name) : ''}</small></button>`) : html`<p class="small muted">Livre</p>`}</div>`; })}</div>`);
    const shift = (n) => { const x = new Date(day + 'T12:00:00'); x.setDate(x.getDate() + n); go({ d: localISO(x) }); };
    $('#sop7').onclick = () => shift(-7); $('#son7').onclick = () => shift(7); $('#sod').onchange = (e) => e.target.value && go({ d: e.target.value });
    $$('[data-o]', body).forEach((b) => b.onclick = () => guard(() => soOpen(b.dataset.o, staff, refresh)));
  } else {
    mount(body, html`${pgChips('sos', [['active', 'Em andamento'], ['done', 'Prontas'], ['delivered', 'Entregues'], ['cancelled', 'Canceladas']], q.s || 'active')}<div id="sot"></div>`);
    pgBindChips('sos', (k) => go({ s: k }));
    dataTable($('#sot'), { rows: os.rows, empty: 'Nenhuma ordem de serviço aqui.', onRow: (r) => guard(() => soOpen(r.id, staff, refresh)),
      columns: [{ key: 'number', label: 'Nº' }, { key: 'customer_name', label: 'Cliente' }, { key: 'title', label: 'Serviço', fmt: (v, r) => html`${v}${r.equipment ? html`<br><small class="muted">${r.equipment}</small>` : ''}` }, { key: 'assigned_name', label: 'Responsável' },
        { key: 'status', label: 'Situação', fmt: (v) => soBadge(v) }, { key: 'total', label: 'Total', num: true, fmt: (v) => fmt.money(v) }, { key: 'created_at', label: 'Aberta em', fmt: (v) => fmt.date(v) }] });
  }
}, { ...S });

// ---------------- COMANDAS E MESAS ----------------
async function tbOpen(id, products, refresh) {
  let t = await GET('/store/tabs/' + id);
  const m = modal({ title: '🍽️ ' + t.label, size: 'lg', footer: true, body: html`<div id="tbb"></div>` });
  const draw = () => {
    const live = t.items.filter((i) => i.status === 'ordered');
    mount($('#tbb', m.body), html`<p class="muted small">Aberta às ${soTime(t.opened_at)}${t.opened_by_name ? ' por ' + t.opened_by_name : ''} · ${t.people} pessoa(s)${t.customer_name ? ' · ' + t.customer_name : ''}</p>
      ${t.status === 'open' ? html`<div class="row" style="gap:6px"><input list="tbpl" id="tbp" placeholder="Produto (nome ou código)" style="flex:1" autocomplete="off"><datalist id="tbpl">${products.map((p) => html`<option value="${p.name}">${fmt.money(p.price)}</option>`)}</datalist><input type="number" id="tbq" value="1" min="0.001" step="any" style="width:70px" aria-label="Quantidade"><button class="btn green" id="tba">Lançar</button><button class="btn ghost" id="tbsc" title="Ler código">📷</button><button class="btn ghost" id="tbfree" title="Lançar item que não está cadastrado">✍️ Item avulso</button></div>
      <input id="tbn" placeholder="Observação para a cozinha (opcional)" style="width:100%;margin-top:6px">
      <div class="row wrap tb-qn">${(Store.cfg().tables?.quick_notes || []).map((n) => html`<button type="button" class="chip-btn" data-qn="${n}">${n}</button>`)}</div>` : ''}
      <table class="mini" style="margin-top:10px"><tbody>${t.items.map((i) => html`<tr class="${i.status === 'cancelled' ? 'strike' : ''}"><td>${i.name}${!i.product_id ? html` <span class="badge amber xs">avulso</span>` : ''}${i.notes ? html`<br><small class="muted">${i.notes}</small>` : ''}${i.status === 'ordered' && i.prep_status && i.prep_status !== 'served' ? html` <span class="badge ${i.prep_status === 'ready' ? 'green' : 'amber'} xs">${{ new: 'na fila', preparing: 'preparando', ready: 'pronto' }[i.prep_status]}</span>` : ''}</td><td class="num">${fmt.num(i.quantity)} × ${fmt.money(i.unit_price)}</td><td class="num">${fmt.money(i.quantity * i.unit_price)}</td><td class="small muted">${soTime(i.created_at)}${i.added_by_name ? ' · ' + firstName(i.added_by_name) : ''}</td><td>${i.status === 'ordered' && t.status === 'open' ? html`<button class="linkbtn" data-rm="${i.id}">tirar</button>` : ''}</td></tr>`)}</tbody></table>
      ${live.length ? '' : html`<div class="empty small">Nenhum item lançado ainda.</div>`}
      <div class="tb-tot"><div><small>Consumo</small><b>${fmt.money(t.subtotal)}</b></div>${t.service_pct ? html`<div><small>Serviço ${t.service_pct}%</small><b>${fmt.money(t.service)}</b></div>` : ''}<div><small>Total</small><b>${fmt.money(t.total)}</b></div>${t.people > 1 ? html`<div><small>Por pessoa (${t.people})</small><b>${fmt.money(t.total / t.people)}</b></div>` : ''}</div>`);
    if (t.status !== 'open') return;
    const add = () => guard(async () => { const v = $('#tbp', m.body).value.trim(); const p = products.find((x) => x.name === v || x.barcode === v || x.sku === v); if (!p) { if (v && await confirmBox(`"${v}" não está cadastrado. Lançar como item avulso, digitando o valor?`, { danger: false, okLabel: 'Lançar avulso' })) $('#tbfree', m.body).click(); else if (!v) toast('Escolha um produto', 'err'); return; } t = await POST(`/store/tabs/${t.id}/items`, { product_id: p.id, quantity: Number($('#tbq', m.body).value) || 1, notes: $('#tbn', m.body).value.trim() || null }); draw(); setTimeout(() => $('#tbp', m.body)?.focus(), 30); });
    $$('[data-qn]', m.body).forEach((b) => b.onclick = () => { const i = $('#tbn', m.body); const cur = i.value.trim(); i.value = cur ? (cur.includes(b.dataset.qn) ? cur : cur + ', ' + b.dataset.qn) : b.dataset.qn; });
    $('#tbfree', m.body).onclick = () => openForm({ title: '✍️ Item avulso na comanda', size: 'sm', intro: html`<p class="small muted">Para o que não está cadastrado (prato do dia, porção especial, couvert). Vai para a cozinha e para o fechamento como os outros itens.</p>`,
      fields: [{ name: 'name', label: 'Descrição', required: true, placeholder: 'Prato do dia' }, { name: 'unit_price', label: 'Valor unitário (R$)', type: 'money', required: true, col: 6 }, { name: 'quantity', label: 'Quantidade', type: 'number', step: 'any', col: 6 },
        { name: 'notes', label: 'Recado para a cozinha (opcional)' }], values: { quantity: 1, name: $('#tbp', m.body).value.trim(), notes: $('#tbn', m.body)?.value.trim() || '' }, submitLabel: 'Lançar',
      onSubmit: async (v) => { t = await POST(`/store/tabs/${t.id}/items`, { name: v.name, unit_price: Number(v.unit_price), quantity: Number(String(v.quantity || 1).replace(',', '.')) || 1, notes: v.notes || null }); toast('Item avulso lançado', 'ok'); draw(); } });
    $('#tba', m.body).onclick = add; $('#tbp', m.body).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
    const sc = $('#tbsc', m.body); if (sc) sc.onclick = async () => { const code = await scanBarcode(); if (code) { $('#tbp', m.body).value = code; add(); } };
    $$('[data-rm]', m.body).forEach((b) => b.onclick = () => guard(async () => { if (!(await confirmBox('Tirar este item da comanda?'))) return; t = await DEL(`/store/tabs/${t.id}/items/${b.dataset.rm}`); draw(); }));
    setTimeout(() => $('#tbp', m.body)?.focus(), 50);
  };
  draw();
  mount(m.footer, html`<button class="btn ghost" id="tbpr">🖨 Conferência</button><button class="btn ghost" id="tbmv">Mudar mesa / pessoas</button>${['owner', 'manager'].includes(App.state.me.user.role) ? html`<button class="btn ghost" id="tbx">Cancelar comanda</button>` : ''}<div class="grow"></div><button class="btn green" id="tbpay">💰 Fechar conta</button>`);
  m.el.addEventListener('click', (e) => { if (e.target === m.el || e.target.closest('[data-close]')) refresh(); });
  $('#tbpr', m.footer).onclick = () => { const co = App.state.me.company || {}; const live = t.items.filter((i) => i.status === 'ordered'); printHtml(raw(toHtml(html`<div class="rc"><b>${co.trade_name || ''}</b><br>CONFERÊNCIA DE CONTA · NÃO É DOCUMENTO FISCAL<br>${t.label} · ${new Date().toLocaleString('pt-BR')}<hr>${live.map((i) => html`<div>${fmt.num(i.quantity)} ${i.name} <span style="float:right">${fmt.money(i.quantity * i.unit_price)}</span></div>`)}<hr>Consumo <span style="float:right">${fmt.money(t.subtotal)}</span>${t.service_pct ? html`<br>Serviço (${t.service_pct}%, opcional) <span style="float:right">${fmt.money(t.service)}</span>` : ''}<br><b>TOTAL <span style="float:right">${fmt.money(t.total)}</span></b>${t.people > 1 ? html`<br>Por pessoa (${t.people}) <span style="float:right">${fmt.money(t.total / t.people)}</span>` : ''}</div>`)), Store.cfg().receipt?.width || '80'); };
  $('#tbmv', m.footer).onclick = () => guard(async () => {
    const tb = await GET('/store/tables');
    openForm({ title: 'Mudar mesa / pessoas', size: 'sm', fields: [{ name: 'table_id', label: 'Mesa', type: 'select', empty: '— sem mesa (avulsa) —', options: tb.tables.filter((x) => !x.tab_id || Number(x.tab_id) === Number(t.id)).map((x) => [x.id, x.name]) }, { name: 'people', label: 'Pessoas', type: 'number' }, { name: 'customer_name', label: 'Nome do cliente' }],
      values: { table_id: t.table_id || '', people: t.people, customer_name: t.customer_name || '' }, onSubmit: async (v) => { t = await PUT('/store/tabs/' + t.id, { table_id: v.table_id ? Number(v.table_id) : null, people: v.people || 1, customer_name: v.customer_name || null }); m.el.querySelector('header span').textContent = '🍽️ ' + t.label; draw(); } });
  });
  const x = $('#tbx', m.footer); if (x) x.onclick = () => openForm({ title: 'Cancelar comanda', size: 'sm', fields: [{ name: 'reason', label: 'Motivo', required: true }], submitLabel: 'Cancelar comanda', onSubmit: async (v) => { await POST(`/store/tabs/${t.id}/cancel`, v); toast('Comanda cancelada', 'ok'); m.close(); refresh(); } });
  $('#tbpay', m.footer).onclick = () => guard(async () => {
    let service = true;
    if (t.service > 0) service = await new Promise((res) => { const q2 = modal({ title: 'Taxa de serviço', size: 'sm', footer: true, body: html`<p>Incluir a taxa de serviço de ${t.service_pct}% (${fmt.money(t.service)})? É opcional para o cliente.</p>` }); mount(q2.footer, html`<button class="btn ghost" id="ns">Sem taxa</button><button class="btn green" id="ys">Incluir taxa</button>`); $('#ns', q2.footer).onclick = () => { q2.close(); res(false); }; $('#ys', q2.footer).onclick = () => { q2.close(); res(true); }; });
    opsToPdv(await POST(`/store/tabs/${t.id}/to-pdv`, { service }));
  });
}

route('/loja/comandas', async () => {
  const page = layout('Comandas e mesas');
  await Store.settings().catch(() => {});
  const [d, products] = await Promise.all([GET('/store/tables'), GET('/store/products')]);
  const sell = products.filter((p) => p.active && p.kind !== 'group');
  const mgr = ['owner', 'manager'].includes(App.state.me.user.role);
  const busy = d.tables.filter((x) => x.tab_id).length;
  const open = d.tables.filter((x) => x.tab_id).reduce((s, x) => s + Number(x.tab_total), 0) + d.tabs.reduce((s, x) => s + Number(x.tab_total), 0);
  const mins = (x) => Math.round((Date.now() - new Date(x).getTime()) / 60000);
  mount(page, html`${pgHero({ pill: '🍽️ Comandas', title: 'Mesas e comandas', text: 'Lance os pedidos por mesa ou comanda pelo celular. Na hora de pagar, a conta vai inteira para o PDV.',
      actions: html`${writable() ? html`<button class="btn green" id="tbn">+ Comanda avulsa</button>` : ''}${mgr && writable() ? html`<button class="btn" id="tbm">Mesas</button><button class="btn" id="tbcfg">⚙ Taxa e cozinha</button>` : ''}`,
      stats: [['Mesas ocupadas', `${busy}/${d.tables.length}`], ['Comandas avulsas', d.tabs.length], ['Em aberto', fmt.money(open)]] })}
    ${d.tables.length ? html`<div class="tb-grid">${d.tables.map((x) => html`<button class="tb-card ${x.tab_id ? 'busy' : ''}" data-t="${x.id}" data-tab="${x.tab_id || ''}"><b>${x.name}</b>${x.tab_id ? html`<span>${fmt.money(x.tab_total)}</span><small>${mins(x.opened_at)} min · ${x.people} pess.</small>` : html`<small>Livre · ${x.seats} lugares</small>`}</button>`)}</div>`
      : html`<div class="empty">${mgr ? html`Cadastre as mesas em <b>Mesas</b> ou use comandas avulsas (balcão, delivery, cartão numerado).` : 'Nenhuma mesa cadastrada. Use comanda avulsa.'}</div>`}
    ${d.tabs.length ? html`<h3 style="margin-top:18px">Comandas avulsas</h3><div class="tb-grid">${d.tabs.map((x) => html`<button class="tb-card busy" data-tab="${x.id}"><b>${x.label}</b><span>${fmt.money(x.tab_total)}</span><small>${mins(x.opened_at)} min${x.customer_name ? ' · ' + x.customer_name : ''}</small></button>`)}</div>` : ''}`);
  const refresh = () => renderRoute();
  $$('.tb-card').forEach((b) => b.onclick = () => guard(async () => {
    if (b.dataset.tab) return tbOpen(b.dataset.tab, sell, refresh);
    if (!writable() || !can('sales.create')) return;
    const t = await POST('/store/tabs', { table_id: Number(b.dataset.t), people: 1 });
    tbOpen(t.id, sell, refresh);
  }));
  const n = $('#tbn'); if (n) n.onclick = () => openForm({ title: 'Nova comanda avulsa', size: 'sm', fields: [{ name: 'label', label: 'Comanda (número ou nome)', placeholder: 'Ex.: 15, Balcão, Delivery João' }, { name: 'customer_name', label: 'Cliente (opcional)' }, { name: 'people', label: 'Pessoas', type: 'number' }], values: { people: 1 },
    onSubmit: async (v) => { const t = await POST('/store/tabs', { label: v.label ? (/^\d+$/.test(v.label) ? 'Comanda ' + v.label : v.label) : null, customer_name: v.customer_name || null, people: v.people || 1 }); tbOpen(t.id, sell, refresh); } });
  const tm = $('#tbm'); if (tm) tm.onclick = () => {
    const mm = modal({ title: 'Mesas', footer: true, body: html`<p class="small muted">Crie várias de uma vez: digite <b>1-20</b> para as mesas 1 a 20, ou nomes separados por vírgula (Varanda 1, Varanda 2).</p><form class="row" id="tbmf" style="gap:6px"><input name="n" placeholder="1-20" style="flex:1"><input name="s" type="number" value="4" min="1" style="width:80px" aria-label="Lugares"><button class="btn green">Criar</button></form>
      <ul class="ap-list">${d.tables.map((x) => html`<li>${x.name} <span class="small muted">· ${x.seats} lugares</span> <button class="linkbtn" data-del="${x.id}">remover</button></li>`)}</ul>` });
    mount(mm.footer, html`<button class="btn ghost" data-close>Fechar</button>`);
    $('#tbmf', mm.body).onsubmit = (e) => { e.preventDefault(); guard(async () => {
      const v = e.target.n.value.trim(); const r = v.match(/^(\d+)\s*-\s*(\d+)$/);
      const names = r ? Array.from({ length: Math.min(200, Math.max(0, Number(r[2]) - Number(r[1]) + 1)) }, (_, i) => String(Number(r[1]) + i)) : v.split(',').map((x) => x.trim()).filter(Boolean);
      if (!names.length) return toast('Informe as mesas', 'err');
      const x = await POST('/store/tables', { names, seats: Number(e.target.s.value) || 4 }); toast(`${x.created} mesa(s) criada(s)`, 'ok'); mm.close(); refresh();
    }); };
    $$('[data-del]', mm.body).forEach((b) => b.onclick = () => guard(async () => { await DEL('/store/tables/' + b.dataset.del); b.closest('li').remove(); }));
    mm.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) refresh(); });
  };
  const cf = $('#tbcfg'); if (cf) cf.onclick = () => openForm({ title: 'Comandas: taxa e cozinha', size: 'sm', fields: [{ name: 'service_pct', label: 'Taxa de serviço (%)', type: 'number', help: 'Use 0 para não cobrar. No fechamento sempre dá para tirar a taxa.' },
      { name: 'quick_notes', label: 'Recados rápidos para a cozinha (um por linha)', type: 'textarea', keepEmpty: true }], values: { service_pct: d.service_pct, quick_notes: (Store.cfg().tables?.quick_notes || []).join('\n') },
    onSubmit: async (v) => { await PUT('/store/settings', { tables: { enabled: true, service_pct: Number(v.service_pct) || 0, quick_notes: String(v.quick_notes || '').split('\n').map((x) => x.trim().slice(0, 40)).filter(Boolean).slice(0, 30) } }); await Store.settings(true); toast('Salvo', 'ok'); refresh(); } });
}, { ...S, can: () => can('sales.create') });

// ---------------- MENSALIDADES ----------------
const mnLink = (r) => `${location.origin}/pagar/${r.pay_token}`;
const mnText = (r) => { const late = r.due_on < today(); return `Olá, ${firstName(r.customer_name)}! ${late ? 'Lembrete: a' : 'A'} sua mensalidade (${r.description}, ${r.reference.split('-').reverse().join('/')}) de ${fmt.money(r.amount)} ${late ? 'venceu em' : r.due_on === today() ? 'vence hoje,' : 'vence em'} ${r.due_on === today() && !late ? '' : fmt.date(r.due_on)}. Pague por Pix aqui: ${mnLink(r)}\nSe já pagou, desconsidere. Obrigado! ${App.state.me.company?.trade_name || ''}`.replace(/\s+\./g, '.'); };

route('/loja/mensalidades', async (q) => {
  const page = layout('Mensalidades');
  const st = q.s || 'open';
  const [pl, ch] = await Promise.all([GET('/store/plans'), GET('/store/plan-charges?status=' + st)]);
  const S2 = ch.summary;
  mount(page, html`${pgHero({ pill: '💳 Mensalidades', title: 'Cobranças recorrentes dos seus clientes', text: 'Cadastre a mensalidade uma vez. Todo mês a cobrança é criada sozinha, o cliente recebe o link com Pix e o pagamento é confirmado automaticamente.',
      actions: writable() ? html`<button class="btn green" id="mnn">+ Nova mensalidade</button><button class="btn" id="mncfg">⚙ Lembretes</button>` : '',
      stats: [['Recorrente por mês', fmt.money(S2.mrr)], ['Recebido no mês', fmt.money(S2.paid_month)], ['Atrasado', `${fmt.money(S2.late)} (${S2.late_n})`], ['A vencer', fmt.money(S2.upcoming)]] })}
    ${pl.pix_auto ? '' : html`<div class="banner warn">Para o Pix ser gerado e confirmado sozinho, cadastre o Mercado Pago da loja em <a href="#/loja/configuracoes">Configurações → Pix automático</a>. Sem ele, o link mostra o valor e você marca como pago manualmente.</div>`}
    <div id="mnt"></div>`);
  const refresh = () => renderRoute();
  tabs($('#mnt'), [`Cobranças`, `Clientes com mensalidade (${pl.plans.filter((p) => p.active).length})`], (i, body) => {
    if (i === 0) {
      mount(body, html`${pgChips('mns', [['open', 'Em aberto'], ['late', 'Atrasadas'], ['paid', 'Pagas'], ['all', 'Todas']], st)}<div id="mnc"></div>`);
      pgBindChips('mns', (k) => { location.hash = '#/loja/mensalidades?s=' + k; });
      dataTable($('#mnc', body), { rows: ch.rows, empty: 'Nenhuma cobrança aqui.',
        columns: [{ key: 'customer_name', label: 'Cliente' }, { key: 'description', label: 'Mensalidade', fmt: (v, r) => html`${v}<br><small class="muted">${r.reference.split('-').reverse().join('/')}</small>` }, { key: 'due_on', label: 'Vencimento', fmt: (v, r) => html`${fmt.date(v)}${r.status === 'open' && v < ch.today ? html` <span class="badge red">${pgDays(v) * -1} dia(s)</span>` : ''}` },
          { key: 'amount', label: 'Valor', num: true, fmt: (v) => fmt.money(v) }, { key: 'status', label: 'Situação', fmt: (v, r) => (v === 'paid' ? html`<span class="badge green">Pago${r.paid_method ? ' · ' + ({ pix: 'Pix', cash: 'dinheiro', debit: 'débito', credit: 'crédito', transfer: 'transf.' }[r.paid_method] || '') : ''}</span>` : v === 'cancelled' ? html`<span class="badge gray">Cancelada</span>` : html`<span class="badge ${r.due_on < ch.today ? 'red' : 'blue'}">Em aberto</span>${r.reminders ? html`<br><small class="muted">${r.reminders} lembrete(s)</small>` : ''}`) }],
        actions: (r) => [
          { label: '💬', show: r.status === 'open' && !!(r.whatsapp || r.phone), onClick: () => guard(async () => { openWa(r.whatsapp || r.phone, mnText(r)); await POST(`/store/plan-charges/${r.id}/remind`); }) },
          { label: '🔗', show: r.status === 'open', onClick: async () => { try { await navigator.clipboard.writeText(mnLink(r)); toast('Link copiado', 'ok'); } catch { prompt('Link de pagamento', mnLink(r)); } } },
          { label: 'Recebi', cls: 'green', show: r.status === 'open' && writable(), onClick: () => openForm({ title: `Receber ${fmt.money(r.amount)} de ${r.customer_name}`, size: 'sm', fields: [{ name: 'method', label: 'Forma', type: 'select', empty: false, options: [['pix', 'Pix'], ['cash', 'Dinheiro'], ['debit', 'Débito'], ['credit', 'Crédito'], ['transfer', 'Transferência']] }, { name: 'note', label: 'Observação' }], submitLabel: 'Marcar como pago', onSubmit: async (v) => { await POST(`/store/plan-charges/${r.id}/pay`, v); toast('Pagamento registrado', 'ok'); refresh(); } }) },
          { label: '⋯', show: r.status === 'open' && writable(), onClick: () => guard(async () => { if (r.has_pix) { const x = await POST(`/store/plan-charges/${r.id}/refresh`); if (x.status === 'paid') { toast('Pix confirmado!', 'ok'); return refresh(); } } if (await confirmBox(`Cancelar a cobrança de ${r.reference.split('-').reverse().join('/')} de ${r.customer_name}? A mensalidade continua ativa para os próximos meses.`, { okLabel: 'Cancelar cobrança' })) { await POST(`/store/plan-charges/${r.id}/cancel`); refresh(); } }) },
        ] });
    } else {
      dataTable(body, { rows: pl.plans, empty: 'Nenhuma mensalidade cadastrada.',
        columns: [{ key: 'customer_name', label: 'Cliente' }, { key: 'description', label: 'Descrição' }, { key: 'amount', label: 'Valor', num: true, fmt: (v) => fmt.money(v) }, { key: 'due_day', label: 'Vence todo dia' }, { key: 'card_status', label: 'Cartão', fmt: (v) => (typeof mxCardBadge === 'function' ? mxCardBadge(v) : '') }, { key: 'active', label: 'Situação', fmt: (v, r) => (v ? html`<span class="badge green">Ativa</span>${r.late ? html` <span class="badge red">${r.late} atrasada(s)</span>` : ''}` : html`<span class="badge gray">Pausada</span>`) }],
        actions: (r) => [{ label: '💳 Cartão', show: writable() && r.active && typeof mxCard === 'function', onClick: () => mxCard(r, refresh) }, { label: 'Editar', show: writable(), onClick: () => openForm({ title: 'Mensalidade de ' + r.customer_name, size: 'sm', fields: [{ name: 'description', label: 'Descrição', required: true }, { name: 'amount', label: 'Valor', type: 'money', required: true }, { name: 'due_day', label: 'Dia do vencimento (1 a 28)', type: 'number', required: true }, { name: 'active', label: 'Ativa (gera cobranças todo mês)', type: 'checkbox' }],
          values: r, onSubmit: async (v) => { await PUT('/store/plans/' + r.id, v); toast('Salvo. Vale a partir da próxima cobrança.', 'ok'); refresh(); } }) }] });
    }
  }, q.t === 'planos' ? 1 : 0);
  const n = $('#mnn'); if (n) n.onclick = () => guard(async () => {
    const customers = (await GET('/store/customers')).filter((c) => c.active !== false);
    if (!customers.length) return toast('Cadastre o cliente primeiro em Clientes', 'err');
    openForm({ title: 'Nova mensalidade', intro: html`<p class="small muted">A cobrança do mês é criada alguns dias antes do vencimento, com o link de Pix para mandar ao cliente. Atraso não bloqueia nada: você decide o que fazer.</p>`, fields: [{ name: 'customer_id', label: 'Cliente', type: 'select', required: true, options: customers.map((c) => [c.id, c.name]) }, { name: 'description', label: 'Descrição', required: true, placeholder: 'Mensalidade academia, aula de inglês, plano mensal…' }, { name: 'amount', label: 'Valor mensal', type: 'money', required: true, col: 6 }, { name: 'due_day', label: 'Dia do vencimento (1 a 28)', type: 'number', required: true, col: 6 }, { name: 'starts_on', label: 'Começa em', type: 'date' }],
      values: { starts_on: today(), due_day: Math.min(28, new Date().getDate()) }, onSubmit: async (v) => { await POST('/store/plans', { ...v, customer_id: Number(v.customer_id) }); toast('Mensalidade criada', 'ok'); refresh(); } });
  });
  if (q.novo && n) { history.replaceState(null, '', '#/loja/mensalidades'); n.click(); }
  const cf = $('#mncfg'); if (cf) cf.onclick = () => openForm({ title: 'Lembretes automáticos', size: 'sm', intro: html`<p class="small muted">Por e-mail (quando o cliente tem e-mail cadastrado e o e-mail do sistema está configurado). Pelo WhatsApp, você recebe o aviso no celular e envia com um toque em 💬.</p>`,
    fields: [{ name: 'remind_days_before', label: 'Avisar quantos dias antes do vencimento', type: 'number' }, { name: 'remind_after_days', label: 'Avisar de novo quantos dias depois de vencer', type: 'number' }, { name: 'email_reminders', label: 'Enviar lembretes por e-mail', type: 'checkbox' }],
    values: pl.settings, onSubmit: async (v) => { await PUT('/store/settings', { plans: v }); toast('Salvo', 'ok'); } });
}, { ...S, can: () => ['owner', 'manager', 'finance'].includes(App.state.me.user.role) || can('finance.view') });
