/* Funcoes por ramo: veiculos/aparelhos/pets, checklist e garantia na OS, retornos, pacotes, comissoes,
   agendamento online, check-in da academia e tela da cozinha. */
'use strict';

const ASSET_KIND = {
  vehicle: { label: 'Veículo', plural: 'Veículos', icon: '🚗', name: 'Descrição do veículo', ph: 'Gol 1.6 prata', fields: [['plate', 'Placa'], ['brand', 'Marca'], ['model', 'Modelo'], ['year', 'Ano'], ['color', 'Cor'], ['fuel', 'Combustível']] },
  device: { label: 'Aparelho', plural: 'Aparelhos', icon: '📱', name: 'Aparelho', ph: 'Galaxy A54 preto', fields: [['brand', 'Marca'], ['model', 'Modelo'], ['imei', 'IMEI (15 números, disque *#06#)'], ['serial', 'Número de série'], ['color', 'Cor'], ['storage', 'Memória']] },
  pet: { label: 'Pet', plural: 'Pets', icon: '🐾', name: 'Nome do pet', ph: 'Thor', fields: [['species', 'Espécie'], ['breed', 'Raça'], ['size', 'Porte'], ['sex', 'Sexo'], ['birth', 'Nascimento (mês/ano)'], ['coat', 'Pelagem']] },
};
const DEVICE_CHECKS = ['Liga', 'Tela', 'Touch', 'Câmera', 'Bateria', 'Carregamento', 'Som', 'Microfone', 'Wi-Fi', 'Sinal/chip', 'Biometria', 'Botões', 'Carcaça'];
const VEHICLE_CHECKS = ['Pneus', 'Freios', 'Óleo', 'Arrefecimento', 'Luzes', 'Bateria', 'Lataria', 'Vidros', 'Estepe', 'Painel'];
const CHK = { ok: ['✓', 'green', 'Funcionando'], bad: ['✗', 'red', 'Com defeito'], na: ['—', 'gray', 'Não testado'] };
function bizAssetKind() {
  const t = App.state.me?.company?.business_type;
  return { oficina: 'vehicle', celulares: 'device', assistencia: 'device', petshop: 'pet' }[t] || null;
}
const assetLabel = (a) => `${ASSET_KIND[a.kind]?.icon || ''} ${a.name}${a.ident && a.ident !== a.name ? ' · ' + a.ident : ''}${a.customer_name ? ' · ' + a.customer_name : ''}`;
const plusDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); };
const sbCopy = (t, msg = 'Link copiado') => navigator.clipboard?.writeText(t).then(() => toast(msg, 'ok'), () => toast(t));

// ---------------- cadastro de veiculo / aparelho / pet ----------------
async function assetForm(kind, a, preset = {}) {
  const K = ASSET_KIND[kind];
  const customers = await GET('/store/customers');
  return openForm({ title: a ? `Editar ${K.label.toLowerCase()}` : `${K.icon} Cadastrar ${K.label.toLowerCase()}`, size: 'lg',
    fields: [{ name: 'customer_id', label: kind === 'pet' ? 'Tutor (cliente)' : 'Dono (cliente)', type: 'select', empty: '— sem cliente —', options: customers.filter((c) => c.active !== false).map((c) => [c.id, c.name]), col: 6 },
      { name: 'name', label: K.name, required: true, placeholder: K.ph, col: 6 },
      ...K.fields.map(([k, l]) => ({ name: 'd_' + k, label: l, col: 4, ...(k === 'birth' ? { placeholder: '03/2021' } : {}), ...(k === 'size' ? { type: 'select', options: [['Mini', 'Mini'], ['Pequeno', 'Pequeno'], ['Médio', 'Médio'], ['Grande', 'Grande'], ['Gigante', 'Gigante']] } : {}), ...(k === 'sex' ? { type: 'select', options: [['Macho', 'Macho'], ['Fêmea', 'Fêmea']] } : {}) })),
      { name: 'notes', label: kind === 'pet' ? 'Cuidados (alergias, comportamento, vacinas)' : 'Observações', type: 'textarea' }],
    values: { customer_id: a?.customer_id || preset.customer_id || '', name: a?.name || '', notes: a?.notes || '', ...Object.fromEntries(K.fields.map(([k]) => ['d_' + k, a?.data?.[k] || ''])) },
    onSubmit: async (v) => {
      const body = { kind, customer_id: v.customer_id ? Number(v.customer_id) : null, name: v.name, notes: v.notes || null, data: Object.fromEntries(K.fields.map(([k]) => [k, v['d_' + k] || '']).filter(([, x]) => x)) };
      const r = a ? await PUT('/store/assets/' + a.id, body) : await POST('/store/assets', body);
      toast(a ? 'Cadastro atualizado' : `${K.label} cadastrado`, 'ok'); return r;
    } });
}

async function assetOpen(id, refresh) {
  const a = await GET('/store/assets/' + id);
  const K = ASSET_KIND[a.kind];
  const phone = a.whatsapp || a.phone;
  const m = modal({ title: `${K.icon} ${a.name}`, size: 'lg', footer: true, body: html`<div class="sb-asset">
      <p class="muted" style="margin:0">${a.customer_name ? html`${a.kind === 'pet' ? 'Tutor' : 'Dono'}: <b>${a.customer_name}</b>${phone ? ' · ' + phone : ''}` : 'Sem cliente vinculado'}</p>
      <div class="sb-tags">${K.fields.filter(([k]) => a.data[k]).map(([k, l]) => html`<span><small>${l.replace(/ \(.*/, '')}</small><b>${a.data[k]}</b></span>`)}</div>
      ${a.notes ? html`<p class="small">📝 ${a.notes}</p>` : ''}
      ${a.packages.length ? html`<div class="sec">Pacotes</div>${a.packages.map((k) => html`<div class="sb-pk"><b>${k.description}</b> <span class="badge ${k.used_uses < k.total_uses ? 'green' : 'gray'}">${k.total_uses - k.used_uses} de ${k.total_uses} restantes</span>${k.valid_until ? html` <small class="muted">válido até ${fmt.date(k.valid_until)}</small>` : ''}</div>`)}` : ''}
      <div id="asmd"></div>
      <div class="sec">Histórico (${a.history.length})</div>
      ${a.history.length ? html`<table class="mini"><tbody>${a.history.map((o) => html`<tr data-o="${o.id}" class="clickable"><td>${fmt.date(o.created_at)}</td><td>${o.kind === 'agenda' ? '📅' : '🛠️'} nº ${o.number} · ${o.title}${o.km ? html`<br><small class="muted">${fmt.num(o.km)} km</small>` : ''}</td><td>${soBadge(o.status)}</td><td class="num">${fmt.money(o.total)}</td></tr>`)}</tbody></table>` : html`<p class="muted small">Nenhum atendimento ainda.</p>`}
    </div>` });
  mount(m.footer, html`${phone ? html`<button class="btn ghost" id="aswa">💬 WhatsApp</button>` : ''}<button class="btn ghost" id="ased">Editar</button>${['owner', 'manager'].includes(App.state.me.user.role) ? html`<button class="btn ghost" id="asrm">Arquivar</button>` : ''}<div class="grow"></div>
    ${a.kind === 'pet' && a.customer_id ? html`<button class="btn" id="aspk">🎟️ Novo pacote</button>` : ''}<button class="btn green" id="asos">${a.kind === 'pet' ? '📅 Agendar' : '🛠️ Nova OS'}</button>`);
  if (typeof assetMediaBlock === 'function') assetMediaBlock($('#asmd', m.body), a.id).catch(() => {});
  $$('[data-o]', m.body).forEach((r) => r.onclick = () => guard(async () => { m.close(); const st = (await GET('/store/service-orders?kind=os&status=delivered')).staff; soOpen(r.dataset.o, st, refresh); }));
  const wa = $('#aswa', m.footer); if (wa) wa.onclick = () => openWa(phone, `Olá, ${firstName(a.customer_name || '')}!`);
  $('#ased', m.footer).onclick = () => guard(async () => { m.close(); await assetForm(a.kind, a); refresh?.(); });
  const rm = $('#asrm', m.footer); if (rm) rm.onclick = () => guard(async () => { if (!(await confirmBox(`Arquivar ${a.name}? O histórico continua guardado.`))) return; await DEL('/store/assets/' + a.id); m.close(); toast('Arquivado', 'ok'); refresh?.(); });
  const pk = $('#aspk', m.footer); if (pk) pk.onclick = () => { m.close(); packageForm({ customer_id: a.customer_id, asset_id: a.id }, refresh); };
  $('#asos', m.footer).onclick = () => guard(async () => { m.close(); const st = (await GET('/store/service-orders?kind=os&status=delivered')).staff; soForm({ asset_id: a.id, customer_id: a.customer_id, customer_name: a.customer_name, phone, equipment: a.name, _new: true }, a.kind === 'pet' ? 'agenda' : 'os', st, refresh); });
}

route('/loja/fichas', async (q) => {
  const kind = ASSET_KIND[q.k] ? q.k : bizAssetKind() || 'vehicle';
  const K = ASSET_KIND[kind];
  const page = layout(K.plural);
  const rows = await GET('/store/assets?kind=' + kind);
  const intro = { vehicle: 'Cada veículo com placa, modelo e km. Abra a ordem de serviço pela placa e veja tudo o que já foi feito no carro.', device: 'Aparelhos com IMEI ou número de série, checklist de entrada, senha guardada com segurança e garantia de cada conserto.', pet: 'A ficha de cada pet com raça, porte e cuidados, o histórico de banhos e tosas e os pacotes com saldo.' }[kind];
  mount(page, html`${pgHero({ pill: `${K.icon} ${K.plural}`, title: K.plural, text: intro, actions: writable() && can('sales.create') ? html`<button class="btn green" id="asn">+ Cadastrar ${K.label.toLowerCase()}</button>` : '',
      stats: [[K.plural + ' cadastrados', rows.length], ['Atendidos no último mês', rows.filter((r) => r.last_visit && Date.now() - new Date(r.last_visit) < 30 * 86400000).length]] })}
    ${pgChips('ask', Object.entries(ASSET_KIND).map(([k, x]) => [k, `${x.icon} ${x.plural}`]), kind)}<div id="ast"></div>`);
  pgBindChips('ask', (k) => go('/loja/fichas?k=' + k));
  const refresh = () => renderRoute();
  const n = $('#asn'); if (n) n.onclick = () => guard(async () => { const a = await assetForm(kind); if (a) assetOpen(a.id, refresh); });
  dataTable($('#ast'), { rows, empty: `Nenhum ${K.label.toLowerCase()} cadastrado ainda.`, onRow: (r) => guard(() => assetOpen(r.id, refresh)),
    columns: [{ key: 'name', label: K.label, fmt: (v, r) => html`<b>${v}</b>${r.ident && r.ident !== v ? html`<br><small class="muted">${r.ident}</small>` : ''}` },
      { key: 'customer_name', label: kind === 'pet' ? 'Tutor' : 'Dono', fmt: (v) => v || '—' },
      kind === 'pet' ? { key: 'data', label: 'Raça / porte', fmt: (v) => [v.breed, v.size].filter(Boolean).join(' · ') || '—' } : { key: 'data', label: 'Marca / modelo', fmt: (v) => [v.brand, v.model, v.year].filter(Boolean).join(' · ') || '—' },
      { key: 'visits', label: 'Atendimentos', num: true }, { key: 'last_visit', label: 'Último', fmt: (v) => (v ? fmt.date(v) : '—') }] });
}, { ...S });

// ---------------- campos extras da OS (chamado pelo formulario da OS) ----------------
async function soExtraForm(el, o, isAg) {
  const assets = await GET('/store/assets').catch(() => []);
  const cfg = Store.cfg();
  let assetId = o?.asset_id ? Number(o.asset_id) : null;
  let checklist = { ...(o?.checklist || {}) };
  let pass = undefined;
  // valores digitados ficam guardados (o bloco e redesenhado ao marcar o checklist)
  const val = { km: o?.km ?? '', w: o?.warranty_days ?? (o?.id ? '' : cfg.services?.warranty_days ?? 90), r: o?.return_on ? String(o.return_on).slice(0, 10) : '' };
  const sel = () => assets.find((a) => Number(a.id) === assetId);
  const kindNow = () => sel()?.kind || bizAssetKind();
  const draw = () => {
    const k = kindNow(); const a = sel();
    const checks = k === 'device' ? DEVICE_CHECKS : k === 'vehicle' ? VEHICLE_CHECKS : [];
    mount(el, html`<div class="form sb-x">
      <label class="f c8">${k ? ASSET_KIND[k].label : 'Veículo, aparelho ou pet'} do cliente<select id="sxa"><option value="">— nenhum —</option>${assets.map((x) => html`<option value="${x.id}" ${Number(x.id) === assetId ? raw('selected') : ''}>${assetLabel(x)}</option>`)}</select></label>
      <div class="c4" style="align-self:end"><button type="button" class="btn ghost sm" id="sxn">+ Cadastrar ${k ? ASSET_KIND[k].label.toLowerCase() : 'novo'}</button></div>
      ${k === 'vehicle' ? html`<label class="f c4">Km na entrada<input type="number" min="0" id="sxkm" value="${val.km}" inputmode="numeric"></label>` : ''}
      ${!isAg ? html`<label class="f c4">Garantia (dias)<input type="number" min="0" id="sxw" value="${val.w}"></label>` : ''}
      <label class="f c4">Retorno / próxima revisão<input type="date" id="sxr" value="${val.r}"></label>
      <div class="c12 row wrap" style="gap:6px;margin-top:-4px"><small class="muted">Retorno em:</small>${[[30, '30 dias'], [90, '3 meses'], [180, '6 meses'], [365, '1 ano']].map(([d, l]) => html`<button type="button" class="chip-btn" data-rd="${d}">${l}</button>`)}</div>
      ${k === 'device' ? html`<label class="f c6">Senha ou desenho de desbloqueio<input id="sxp" autocomplete="off" placeholder="${o?.has_device_pass ? 'Já registrada (deixe vazio para manter)' : 'Ex.: 1234 ou desenho em L'}"><span class="small muted" style="font-weight:400">Guardada criptografada. Ver a senha fica registrado.</span></label>` : ''}
      ${checks.length ? html`<div class="c12"><div class="sec">Checklist de entrada <small class="muted">(toque para marcar: ✓ funciona, ✗ defeito, — não testado)</small></div>
        <div class="sb-chk">${checks.map((c) => { const st = checklist[c]; return html`<button type="button" data-ck="${c}" class="${st ? 'st-' + st : ''}">${st ? CHK[st][0] + ' ' : ''}${c}</button>`; })}</div></div>` : ''}
      ${a?.notes ? html`<p class="c12 small">📝 ${a.notes}</p>` : ''}</div>`);
    $('#sxa', el).onchange = (e) => {
      assetId = e.target.value ? Number(e.target.value) : null; const x = sel();
      const f = el.closest('form');
      if (x && f) {
        if (x.customer_id && f.customer_id) { f.customer_id.value = x.customer_id; f.customer_id.dispatchEvent(new Event('change')); }
        if (!f.customer_name.value && x.customer_name) f.customer_name.value = x.customer_name;
        if (f.equipment && !f.equipment.value) f.equipment.value = x.name + (x.ident && x.ident !== x.name ? ' · ' + x.ident : '');
      }
      draw();
    };
    $('#sxn', el).onclick = () => guard(async () => {
      const kk = kindNow() || await new Promise((res) => { const mm = modal({ title: 'Cadastrar o quê?', size: 'sm', body: html`<div class="row wrap" style="gap:8px">${Object.entries(ASSET_KIND).map(([kx, x]) => html`<button class="btn" data-k="${kx}">${x.icon} ${x.label}</button>`)}</div>` }); $$('[data-k]', mm.body).forEach((b) => b.onclick = () => { mm.close(); res(b.dataset.k); }); });
      const f = el.closest('form');
      const x = await assetForm(kk, null, { customer_id: f?.customer_id?.value || '' });
      if (x) { const full = (await GET('/store/assets')).find((y) => Number(y.id) === Number(x.id)) || x; assets.unshift(full); assetId = Number(x.id); draw(); $('#sxa', el).dispatchEvent(new Event('change')); }
    });
    $$('[data-rd]', el).forEach((b) => b.onclick = () => { val.r = plusDays(Number(b.dataset.rd)); $('#sxr', el).value = val.r; });
    [['#sxkm', 'km'], ['#sxw', 'w'], ['#sxr', 'r']].forEach(([id, k]) => { const i = $(id, el); if (i) i.oninput = i.onchange = () => { val[k] = i.value; }; });
    $$('[data-ck]', el).forEach((b) => b.onclick = () => { const c = b.dataset.ck; const order = [undefined, 'ok', 'bad', 'na']; const nx = order[(order.indexOf(checklist[c]) + 1) % order.length]; if (nx) checklist[c] = nx; else delete checklist[c]; draw(); });
    const p = $('#sxp', el); if (p) p.oninput = () => { pass = p.value; };
  };
  draw();
  return () => {
    const out = { asset_id: assetId, checklist, return_on: val.r || null };
    if ($('#sxkm', el)) out.km = val.km === '' ? null : Number(val.km);
    if ($('#sxw', el)) out.warranty_days = val.w === '' ? null : Number(val.w);
    if (pass) out.device_pass = pass;
    return out;
  };
}

// ---------------- detalhes extras na OS aberta ----------------
async function soExtraOpen(el, o, refresh, m) {
  const parts = [];
  if (o.asset_id) parts.push(html`<button class="linkbtn" id="sxas">${ASSET_KIND[o.asset_kind]?.icon || ''} ${o.asset_name}${o.asset_ident && o.asset_ident !== o.asset_name ? ' · ' + o.asset_ident : ''}</button>${o.km ? html` · ${fmt.num(o.km)} km` : ''}`);
  if (o.warranty_days) parts.push(html`<span class="badge gray">🛡️ Garantia ${o.warranty_days} dias${o.warranty_until ? html` · até ${fmt.date(o.warranty_until)}` : ' (conta da entrega)'}</span>`);
  if (o.return_on) parts.push(html`<span class="badge ${o.return_done_at ? 'gray' : 'amber'}">🔁 Retorno ${fmt.date(o.return_on)}${o.return_done_at ? ' · avisado' : ''}</span>`);
  if (o.source === 'online') parts.push(html`<span class="badge green">🌐 Agendado pelo link</span>`);
  if (o.package_id) parts.push(html`<span class="badge green">🎟️ Pago com pacote</span>`);
  const ck = Object.entries(o.checklist || {});
  let pks = [];
  if (o.customer_id && !o.package_id && !o.sale_id && !['cancelled'].includes(o.status)) pks = (await GET('/store/packages?customer_id=' + o.customer_id).catch(() => [])).filter((k) => !k.expired && (!k.asset_id || !o.asset_id || Number(k.asset_id) === Number(o.asset_id)));
  mount(el, html`${parts.length ? html`<div class="row wrap sb-ox">${parts}</div>` : ''}
    ${ck.length ? html`<div class="sb-chk ro">${ck.map(([c, st]) => html`<span class="st-${st}">${CHK[st][0]} ${c}</span>`)}</div>` : ''}
    <div class="row wrap" style="gap:6px;margin-top:6px">${o.has_device_pass ? html`<button class="btn ghost sm" id="sxpw">🔐 Ver senha do aparelho</button>` : ''}
      ${pks.map((k) => html`<button class="btn sm green" data-pk="${k.id}">🎟️ Usar pacote: ${k.description} (${k.total_uses - k.used_uses} restantes)</button>`)}
      ${!o.return_on && ['done', 'delivered'].includes(o.status) ? html`<button class="btn ghost sm" id="sxrt">🔁 Marcar retorno</button>` : ''}</div>`);
  const as = $('#sxas', el); if (as) as.onclick = () => { m.close(); guard(() => assetOpen(o.asset_id, refresh)); };
  const pw = $('#sxpw', el); if (pw) pw.onclick = () => guard(async () => { const r = await GET(`/store/service-orders/${o.id}/device-pass`); pw.outerHTML = `<code class="secret">${r.device_pass.replace(/[<>&]/g, '')}</code>`; });
  $$('[data-pk]', el).forEach((b) => b.onclick = () => guard(async () => { if (!(await confirmBox('Usar 1 sessão do pacote neste atendimento? O valor do serviço fica zerado.', { danger: false, okLabel: 'Usar pacote' }))) return; await POST(`/store/packages/${b.dataset.pk}/use`, { order_id: o.id }); toast('Pacote usado', 'ok'); m.close(); refresh?.(); }));
  const rt = $('#sxrt', el); if (rt) rt.onclick = () => openForm({ title: 'Quando o cliente deve voltar?', size: 'sm', fields: [{ name: 'return_on', label: 'Data do retorno', type: 'date', required: true }], values: { return_on: plusDays(90) },
    onSubmit: async (v) => { await POST(`/store/service-orders/${o.id}/return`, { return_on: v.return_on }); toast('Retorno marcado', 'ok'); m.close(); refresh?.(); } });
}
/** Texto extra no comprovante da OS. */
function soExtraPrint(o) {
  const ck = Object.entries(o.checklist || {});
  return html`${o.asset_name ? html`<p><b>${ASSET_KIND[o.asset_kind]?.label || 'Item'}:</b> ${o.asset_name}${o.asset_ident ? ' · ' + o.asset_ident : ''}${o.km ? ` · ${fmt.num(o.km)} km` : ''}</p>` : ''}
    ${ck.length ? html`<p><b>Checklist de entrada:</b> ${ck.map(([c, st]) => `${c}: ${CHK[st][2]}`).join(' · ')}</p>` : ''}
    ${o.warranty_days ? html`<p><b>Garantia:</b> ${o.warranty_days} dias a partir da entrega${o.warranty_until ? ` (até ${fmt.date(o.warranty_until)})` : ''}, cobrindo o serviço realizado e as peças trocadas. Não cobre quedas, líquidos ou mau uso.</p>` : ''}
    ${o.return_on ? html`<p><b>Próximo retorno:</b> ${fmt.date(o.return_on)}</p>` : ''}`;
}

// ---------------- abas extras de Servicos e agenda ----------------
async function bizReturns(body) {
  const rows = await GET('/store/returns?days=30');
  const store = App.state.me.company?.trade_name || '';
  const msg = (r) => `Olá, ${firstName(r.customer_name)}! Aqui é da ${store}. ${r.asset_kind === 'vehicle' ? `Está chegando a hora da próxima revisão do ${r.asset_name}` : r.asset_kind === 'pet' ? `Está chegando a hora do próximo ${r.title.toLowerCase()} do(a) ${r.asset_name}` : `Está chegando a data de retorno do serviço ${r.title}`} (${fmt.date(r.return_on)}). Quer agendar um horário?`;
  mount(body, html`<p class="small muted">Clientes com retorno marcado (revisão, troca de óleo, banho, manutenção) até 30 dias à frente ou atrasados. Chame pelo WhatsApp e marque como avisado.</p><div id="rtt"></div>`);
  dataTable($('#rtt', body), { rows, empty: 'Nenhum retorno marcado para os próximos 30 dias. Marque a data de retorno ao abrir ou concluir uma OS.',
    columns: [{ key: 'return_on', label: 'Retorno', fmt: (v) => { const late = String(v).slice(0, 10) < today(); return html`<span class="badge ${late ? 'red' : 'amber'}">${fmt.date(v)}</span>`; } }, { key: 'customer_name', label: 'Cliente' },
      { key: 'asset_name', label: 'Item', fmt: (v, r) => (v ? `${ASSET_KIND[r.asset_kind]?.icon || ''} ${v}${r.asset_ident && r.asset_ident !== v ? ' · ' + r.asset_ident : ''}` : '—') }, { key: 'title', label: 'Último serviço', fmt: (v, r) => `nº ${r.number} · ${v}` }],
    actions: (r) => [{ label: '💬 WhatsApp', show: !!r.phone, onClick: () => openWa(r.phone, msg(r)) }, { label: '✓ Avisado', cls: 'green', onClick: () => guard(async () => { await POST(`/store/service-orders/${r.id}/return`, { done: true }); toast('Marcado como avisado', 'ok'); bizReturns(body); }) }] });
}

async function packageForm(preset, after) {
  const [customers, assets] = await Promise.all([GET('/store/customers'), GET('/store/assets')]);
  return openForm({ title: '🎟️ Novo pacote', size: 'sm', intro: html`<p class="small muted">Ex.: 4 banhos, 10 aulas, 5 cortes. Cobre o pacote no PDV e use uma sessão em cada atendimento.</p>`,
    fields: [{ name: 'customer_id', label: 'Cliente', type: 'select', required: true, options: customers.filter((c) => c.active !== false).map((c) => [c.id, c.name]) },
      { name: 'asset_id', label: 'Pet ou item (opcional)', type: 'select', empty: '— qualquer —', options: assets.map((a) => [a.id, assetLabel(a)]) },
      { name: 'description', label: 'Descrição', required: true, placeholder: 'Pacote 4 banhos' }, { name: 'total_uses', label: 'Quantidade de sessões', type: 'number', required: true, col: 6 },
      { name: 'price', label: 'Valor do pacote (R$)', type: 'money', col: 6 }, { name: 'valid_until', label: 'Válido até (opcional)', type: 'date' }],
    values: { customer_id: preset?.customer_id || '', asset_id: preset?.asset_id || '', total_uses: 4 },
    onSubmit: async (v) => {
      const k = await POST('/store/packages', { customer_id: Number(v.customer_id), asset_id: v.asset_id ? Number(v.asset_id) : null, description: v.description, total_uses: Number(v.total_uses), price: Number(v.price || 0), valid_until: v.valid_until || null });
      toast('Pacote criado', 'ok');
      if (Number(v.price) > 0 && await confirmBox(`Cobrar ${fmt.money(v.price)} do pacote agora no PDV?`, { danger: false, okLabel: 'Cobrar no PDV' })) opsToPdv({ label: 'pacote ' + v.description, customer_id: Number(v.customer_id), items: [{ product_id: null, name: v.description, quantity: 1, unit_price: Number(v.price) }] });
      after?.(); return k;
    } });
}
async function bizPackages(body) {
  const rows = await GET('/store/packages?all=1');
  mount(body, html`<div class="row space" style="margin-bottom:8px"><p class="small muted" style="margin:0">Pacotes de sessões com saldo por cliente.</p>${writable() ? html`<button class="btn green sm" id="pkn">+ Novo pacote</button>` : ''}</div><div id="pkt"></div>`);
  const n = $('#pkn', body); if (n) n.onclick = () => guard(() => packageForm(null, () => bizPackages(body)));
  dataTable($('#pkt', body), { rows, empty: 'Nenhum pacote vendido ainda.',
    columns: [{ key: 'customer_name', label: 'Cliente', fmt: (v, r) => html`${v}${r.asset_name ? html`<br><small class="muted">${r.asset_name}</small>` : ''}` }, { key: 'description', label: 'Pacote' },
      { key: 'used_uses', label: 'Saldo', fmt: (v, r) => { const left = r.total_uses - v; return html`<span class="badge ${!r.active ? 'gray' : left ? 'green' : 'gray'}">${r.active ? `${left} de ${r.total_uses}` : 'cancelado'}</span>`; } },
      { key: 'valid_until', label: 'Validade', fmt: (v, r) => (v ? html`<span class="${r.expired ? 'red-t' : ''}">${fmt.date(v)}</span>` : '—') }, { key: 'price', label: 'Valor', num: true, fmt: (v) => fmt.money(v) }],
    actions: (r) => [{ label: 'Usar 1 sessão', cls: 'green', show: r.active && r.used_uses < r.total_uses && !r.expired, onClick: () => guard(async () => { await POST(`/store/packages/${r.id}/use`, {}); toast('Sessão usada', 'ok'); bizPackages(body); }) },
      { label: 'Cancelar', show: r.active && ['owner', 'manager'].includes(App.state.me.user.role), onClick: () => guard(async () => { if (!(await confirmBox('Cancelar este pacote? As sessões restantes deixam de valer.'))) return; await POST(`/store/packages/${r.id}/cancel`, {}); bizPackages(body); }) }] });
}

async function bizCommissions(body, staff, month = today().slice(0, 7)) {
  const d = await GET('/store/services/commissions?month=' + month);
  const mgr = ['owner', 'manager'].includes(App.state.me.user.role);
  mount(body, html`<div class="row space" style="margin-bottom:8px;gap:8px;flex-wrap:wrap"><label class="row" style="gap:6px">Mês <input type="month" id="cmm" value="${month}"></label>
      ${mgr ? html`<button class="btn ghost sm" id="cmc">⚙ Percentual de cada profissional</button>` : ''}</div>
    <p class="small muted">Comissão sobre o valor dos serviços concluídos (mão de obra e itens avulsos, sem os produtos do estoque). Padrão: ${fmt.num(d.default_pct)}%.</p><div id="cmt"></div>
    ${d.rows.length ? html`<p style="text-align:right"><b>Total de comissões: ${fmt.money(d.total)}</b></p>` : ''}`);
  dataTable($('#cmt', body), { rows: d.rows, search: false, empty: 'Nenhum serviço concluído com profissional definido neste mês.',
    columns: [{ key: 'name', label: 'Profissional' }, { key: 'services', label: 'Serviços', num: true }, { key: 'revenue', label: 'Valor dos serviços', num: true, fmt: (v) => fmt.money(v) }, { key: 'pct', label: '%', num: true, fmt: (v) => fmt.num(v) + '%' }, { key: 'commission', label: 'Comissão', num: true, fmt: (v) => html`<b>${fmt.money(v)}</b>` }] });
  $('#cmm', body).onchange = (e) => e.target.value && bizCommissions(body, staff, e.target.value);
  const c = $('#cmc', body); if (c) c.onclick = () => guard(async () => {
    const cfg = (await Store.settings(true)).settings.services;
    openForm({ title: 'Comissão por profissional', fields: [{ name: 'commission_pct', label: 'Percentual padrão (%)', type: 'number' }, ...staff.map((s) => ({ name: 'u' + s.id, label: `${s.name} (%) — vazio usa o padrão`, type: 'number', col: 6 }))],
      values: { commission_pct: cfg.commission_pct, ...Object.fromEntries(Object.entries(cfg.commission_by_user || {}).map(([k, v]) => ['u' + k, v])) },
      onSubmit: async (v) => { const by = {}; for (const s of staff) if (v['u' + s.id] !== undefined && v['u' + s.id] !== '') by[String(s.id)] = Number(v['u' + s.id]);
        await PUT('/store/settings', { services: { commission_pct: Number(v.commission_pct || 0), commission_by_user: by } }); await Store.settings(true); toast('Comissões salvas', 'ok'); bizCommissions(body, staff, month); } });
  });
}

async function bizBookingCfg(body) {
  const d = await GET('/store/booking');
  const c = d.settings; const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  let services = c.services.map((x) => ({ ...x }));
  const draw = () => mount(body, html`<div class="card sb-bk">
      <h3 style="margin-top:0">🌐 Agendamento online</h3><p class="small muted">Seus clientes marcam o horário sozinhos por um link, escolhendo o serviço, o profissional e o horário livre. O agendamento cai na sua agenda e você recebe um aviso.</p>
      ${d.url ? html`<div class="sb-link"><code>${d.url}</code><button class="btn ghost sm" id="bkc">Copiar</button><button class="btn ghost sm" id="bkw">💬 Enviar</button><a class="btn ghost sm" href="${d.url}" target="_blank" rel="noopener">Abrir</a></div>` : ''}
      <form class="form" id="bkf">
        <label class="f c6">Endereço do link<div class="row" style="gap:4px;flex-wrap:nowrap"><span class="small muted">/agendar/</span><input name="slug" value="${d.slug || ''}" placeholder="nome-da-loja"></div></label>
        <label class="c6" style="align-self:end;display:flex;gap:8px"><input type="checkbox" name="enabled" ${c.enabled ? raw('checked') : ''}> Receber agendamentos pelo link</label>
        <div class="c12"><div class="sec">Serviços oferecidos</div><div id="bks"></div><button type="button" class="btn ghost sm" id="bka">+ Serviço</button></div>
        <div class="c12"><div class="sec">Quem atende</div><div class="row wrap" style="gap:10px">${d.staff.map((s) => html`<label style="display:flex;gap:6px"><input type="checkbox" name="staff" value="${s.id}" ${c.staff.map(Number).includes(Number(s.id)) ? raw('checked') : ''}> ${s.name}</label>`)}</div></div>
        <div class="c12"><div class="sec">Dias e horários</div><div class="row wrap" style="gap:10px">${DAYS.map((l, i) => html`<label style="display:flex;gap:4px"><input type="checkbox" name="days" value="${i}" ${c.days.includes(i) ? raw('checked') : ''}> ${l}</label>`)}</div></div>
        <label class="f c3">Abre às<input type="time" name="start" value="${c.start}"></label><label class="f c3">Fecha às<input type="time" name="end" value="${c.end}"></label>
        <label class="f c3">Intervalo entre horários<select name="step">${[15, 20, 30, 45, 60].map((x) => html`<option value="${x}" ${c.step === x ? raw('selected') : ''}>${x} min</option>`)}</select></label>
        <label class="f c3">Antecedência mínima (horas)<input type="number" min="0" name="min_notice_hours" value="${c.min_notice_hours}"></label>
        <label class="f c3">Agenda aberta por (dias)<input type="number" min="1" name="advance_days" value="${c.advance_days}"></label>
        <label class="f c9">Recado na página (opcional)<input name="message" value="${c.message || ''}" placeholder="Chegue 10 minutos antes. Cancelamentos pelo WhatsApp."></label>
        <div class="c12"><button class="btn green">Salvar agendamento online</button></div></form></div>`);
  const drawSv = () => {
    mount($('#bks', body), services.length ? html`<div class="sb-sv">${services.map((x, i) => html`<div><input data-sn="${i}" value="${x.name}" placeholder="Corte masculino"><input type="number" min="5" data-sm="${i}" value="${x.minutes}" title="Duração (min)"><span class="small muted">min</span><input type="number" min="0" step="0.01" data-sp="${i}" value="${x.price}" title="Preço"><button type="button" class="linkbtn" data-sx="${i}">remover</button></div>`)}</div>` : html`<p class="small muted">Nenhum serviço ainda.</p>`);
    $$('[data-sn]', body).forEach((e) => e.oninput = () => { services[e.dataset.sn].name = e.value; });
    $$('[data-sm]', body).forEach((e) => e.oninput = () => { services[e.dataset.sm].minutes = Number(e.value); });
    $$('[data-sp]', body).forEach((e) => e.oninput = () => { services[e.dataset.sp].price = Number(e.value); });
    $$('[data-sx]', body).forEach((e) => e.onclick = () => { services.splice(Number(e.dataset.sx), 1); drawSv(); });
  };
  function bind() {
    drawSv();
    $('#bka', body).onclick = () => { services.push({ name: '', minutes: 30, price: 0 }); drawSv(); };
    const cp = $('#bkc', body); if (cp) cp.onclick = () => sbCopy(d.url);
    const w = $('#bkw', body); if (w) w.onclick = () => openWa('', `Agende seu horário na ${App.state.me.company?.trade_name || 'loja'} pelo link: ${d.url}`);
    $('#bkf', body).onsubmit = (e) => { e.preventDefault(); guard(async () => {
      const f = e.target;
      const slug = f.slug.value.trim().toLowerCase();
      if (slug && slug !== d.slug) { const r = await PUT('/store/booking/slug', { slug }); d.slug = r.slug; d.url = r.url; }
      const sv = services.filter((x) => x.name.trim());
      if (f.enabled.checked && !d.slug) throw new Error('Escolha o endereço do link');
      const staffIds = $$('input[name="staff"]:checked', f).map((i) => Number(i.value));
      if (f.enabled.checked && (!sv.length || !staffIds.length)) throw new Error('Cadastre pelo menos um serviço e marque quem atende');
      await PUT('/store/settings', { booking: { enabled: f.enabled.checked, services: sv.map((x) => ({ name: x.name.trim(), minutes: x.minutes || 30, price: x.price || 0 })), staff: staffIds, days: $$('input[name="days"]:checked', f).map((i) => Number(i.value)),
        start: f.start.value, end: f.end.value, step: Number(f.step.value), min_notice_hours: Number(f.min_notice_hours.value || 0), advance_days: Number(f.advance_days.value || 30), message: f.message.value } });
      toast('Agendamento online salvo', 'ok'); bizBookingCfg(body);
    }); };
  }
  draw(); bind();
}

// ---------------- academia: check-in e frequencia ----------------
route('/loja/checkin', async (q) => {
  const page = layout('Check-in e frequência');
  const d = await GET('/store/checkins');
  const view = q.v || 'hoje';
  const store = App.state.me.company?.trade_name || '';
  mount(page, html`${pgHero({ pill: '✅ Check-in', title: 'Check-in e frequência', text: 'Registre a entrada do aluno no balcão ou deixe ele fazer sozinho pelo link pessoal (pode virar um QR Code na carteirinha). Veja quem sumiu e chame de volta.',
      stats: [['Check-ins hoje', d.rows.length], ['Alunos com mensalidade ativa', d.members.length], [`Sem treinar há ${d.absent_days}+ dias`, d.absent.length]] })}
    <div class="card sb-ci"><label class="f" style="margin:0">Fazer check-in<input list="cil" id="cin" placeholder="Digite o nome do aluno" autocomplete="off"><datalist id="cil">${d.members.map((m) => html`<option value="${m.name}">`)}</datalist></label><button class="btn green" id="cib">✅ Registrar entrada</button></div>
    ${pgChips('civ', [['hoje', 'Hoje', d.rows.length], ['ausentes', 'Sumidos', d.absent.length], ['alunos', 'Todos os alunos', d.members.length]], view)}<div id="cit"></div>`);
  pgBindChips('civ', (k) => go('/loja/checkin?v=' + k));
  const doIt = () => guard(async () => {
    const name = $('#cin').value.trim(); const m = d.members.find((x) => x.name === name);
    if (!m) return toast('Escolha um aluno da lista (só alunos com mensalidade ativa)', 'err');
    const r = await POST('/store/checkins', { customer_id: m.id });
    toast(r.duplicate ? `${firstName(m.name)} já fez check-in há pouco` : `Entrada de ${firstName(m.name)} registrada`, r.duplicate ? '' : 'ok'); renderRoute();
  });
  $('#cib').onclick = doIt; $('#cin').onkeydown = (e) => { if (e.key === 'Enter') doIt(); };
  const link = (m) => guard(async () => {
    const r = await POST(`/store/customers/${m.id}/checkin-link`, {});
    const mm = modal({ title: `Link de check-in · ${m.name}`, size: 'sm', footer: true, body: html`<p class="small muted">O aluno abre este link no celular ao chegar e toca em "Fazer check-in". Salve nos favoritos ou transforme em QR Code para a carteirinha.</p><p><code class="secret">${r.url}</code></p>` });
    mount(mm.footer, html`<button class="btn ghost" id="lnr">Trocar link</button><div class="grow"></div><button class="btn ghost" id="lnc">Copiar</button>${m.whatsapp || m.phone ? html`<button class="btn green" id="lnw">💬 Enviar no WhatsApp</button>` : ''}`);
    $('#lnc', mm.footer).onclick = () => sbCopy(r.url);
    const w = $('#lnw', mm.footer); if (w) w.onclick = () => openWa(m.whatsapp || m.phone, `Olá, ${firstName(m.name)}! Este é o seu link de check-in na ${store}. Ao chegar, abra e toque em "Fazer check-in": ${r.url}`);
    $('#lnr', mm.footer).onclick = () => guard(async () => { if (!(await confirmBox('Trocar o link? O link antigo para de funcionar.'))) return; await POST(`/store/customers/${m.id}/checkin-link`, { renew: true }); mm.close(); link(m); });
  });
  const ago = (v) => (v ? `${Math.floor((Date.now() - new Date(v)) / 86400000)} dias` : 'nunca');
  if (view === 'hoje') dataTable($('#cit'), { rows: d.rows, search: false, empty: 'Nenhum check-in hoje ainda.', columns: [{ key: 'at', label: 'Hora', fmt: (v) => soTime(v) }, { key: 'name', label: 'Aluno' }, { key: 'source', label: 'Como', fmt: (v, r) => (v === 'qr' ? '📲 Pelo link' : `🧑‍💼 Balcão${r.user_name ? ' · ' + r.user_name : ''}`) }] });
  else {
    const rows = view === 'ausentes' ? d.absent : d.members;
    dataTable($('#cit'), { rows, empty: view === 'ausentes' ? 'Ninguém sumido. 💪' : 'Nenhum aluno com mensalidade ativa.',
      columns: [{ key: 'name', label: 'Aluno' }, { key: 'last_at', label: 'Último treino', fmt: (v) => (v ? html`${fmt.date(v)} <small class="muted">(${ago(v)})</small>` : html`<span class="muted">nunca</span>`) }, { key: 'month_n', label: 'Treinos no mês', num: true }],
      actions: (m) => [{ label: '💬 Chamar', show: !!(m.whatsapp || m.phone) && view === 'ausentes', onClick: () => openWa(m.whatsapp || m.phone, `Oi, ${firstName(m.name)}! Sentimos sua falta aqui na ${store}. Bora voltar a treinar esta semana? Estamos te esperando! 💪`) },
        { label: '📲 Link de check-in', onClick: () => link(m) }] });
  }
}, { ...S });

// ---------------- tela da cozinha ----------------
route('/loja/cozinha', async () => {
  const page = layout('Tela da cozinha');
  let known = null;
  const mins = (x) => Math.max(0, Math.round((Date.now() - new Date(x).getTime()) / 60000));
  const box = document.createElement('div'); page.appendChild(box);
  const beep = () => { try { const a = new (window.AudioContext || window.webkitAudioContext)(); const o = a.createOscillator(); o.frequency.value = 880; o.connect(a.destination); o.start(); setTimeout(() => { o.stop(); a.close(); }, 250); } catch { /* sem som */ } };
  const load = async () => {
    if (!document.body.contains(box)) return clearInterval(timer);
    const d = await GET('/store/kitchen').catch(() => null); if (!d) return;
    const ids = new Set(d.rows.map((r) => r.id));
    if (known && d.rows.some((r) => !known.has(r.id))) beep();
    known = ids;
    const col = (st, title) => { const list = d.rows.filter((r) => r.prep_status === st); return html`<div class="kz-col kz-${st}"><h3>${title} <span>${list.length}</span></h3>${list.length ? list.map((r) => html`<div class="kz-card ${mins(r.created_at) >= 20 && st !== 'ready' ? 'late' : ''}">
        <div class="row space"><b>${fmt.num(r.quantity)}× ${r.name}</b><small>${mins(r.created_at)} min</small></div>${r.notes ? html`<div class="kz-note">⚠ ${r.notes}</div>` : ''}<small class="muted">${r.label}${r.added_by_name ? ' · ' + r.added_by_name : ''}</small>
        <div class="row" style="gap:6px;margin-top:6px">${st === 'new' ? html`<button class="btn sm" data-k="${r.id}" data-s="preparing">👨‍🍳 Preparar</button>` : ''}${st !== 'ready' ? html`<button class="btn sm green" data-k="${r.id}" data-s="ready">✓ Pronto</button>` : html`<button class="btn sm green" data-k="${r.id}" data-s="served">🍽️ Entregue</button>`}</div></div>`) : html`<p class="muted small">Nada aqui.</p>`}</div>`; };
    mount(box, html`<div class="row space" style="margin-bottom:8px"><p class="small muted" style="margin:0">Atualiza sozinha a cada 10 segundos e apita quando chega pedido novo. Deixe aberta num tablet ou TV na cozinha.</p><button class="btn ghost sm" id="kzf">⛶ Tela cheia</button></div>
      <div class="kz-grid">${col('new', '🆕 Novos')}${col('preparing', '👨‍🍳 Preparando')}${col('ready', '✅ Prontos para servir')}</div>`);
    $$('[data-k]', box).forEach((b) => b.onclick = () => guard(async () => { b.disabled = true; await POST('/store/kitchen/' + b.dataset.k, { status: b.dataset.s }); load(); }));
    $('#kzf', box).onclick = () => document.documentElement.requestFullscreen?.().catch(() => {});
  };
  const timer = setInterval(load, 10000);
  await load();
}, { ...S });
