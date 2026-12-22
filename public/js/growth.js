/* Painel da loja: comprovante (WhatsApp/termica), etiquetas, clientes, orcamentos, metas, fiscal e configuracoes de vendas */
'use strict';
// Codigo de barras em SVG: EAN-13 (quando o codigo tem 13 digitos validos) ou Code 128 (B/C).
const BC = (() => {
  const C128 = ['212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411131','211412','211214','211232'];
  const STOP = '2331112';
  function code128(text) {
    const codes = [];
    const allDigits = /^\d+$/.test(text) && text.length >= 4 && text.length % 2 === 0;
    if (allDigits) { codes.push(105); for (let i = 0; i < text.length; i += 2) codes.push(Number(text.slice(i, i + 2))); }
    else { codes.push(104); for (const ch of text) { const c = ch.charCodeAt(0); if (c < 32 || c > 126) throw new Error('caractere inválido'); codes.push(c - 32); } }
    let sum = codes[0]; for (let i = 1; i < codes.length; i++) sum += codes[i] * i;
    codes.push(sum % 103);
    let bits = '';
    for (const w of codes.map((c) => C128[c]).concat(STOP)) for (let i = 0; i < w.length; i++) bits += (i % 2 ? '0' : '1').repeat(Number(w[i]));
    return bits;
  }
  const L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
  const R = L.map((p) => p.replace(/./g, (b) => (b === '0' ? '1' : '0')));
  const G = R.map((p) => p.split('').reverse().join(''));
  const PAR = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
  const eanValid = (s) => /^\d{13}$/.test(s) && (10 - (s.slice(0, 12).split('').reduce((t, d, i) => t + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10 === Number(s[12]);
  function ean13(s) {
    const d = s.split('').map(Number), par = PAR[d[0]];
    let bits = '101';
    for (let i = 1; i <= 6; i++) bits += (par[i - 1] === 'L' ? L : G)[d[i]];
    bits += '01010';
    for (let i = 7; i <= 12; i++) bits += R[d[i]];
    return bits + '101';
  }
  function bits(text) { return eanValid(text) ? { bits: ean13(text), type: 'EAN-13' } : { bits: code128(text), type: 'Code 128' }; }
  function svg(text, { height = 40, module = 2, showText = true } = {}) {
    const { bits: b } = bits(String(text));
    const quiet = 10, w = (b.length + quiet * 2) * module, th = showText ? 14 : 0;
    let rects = '';
    for (let i = 0; i < b.length;) { if (b[i] === '1') { let j = i; while (b[j] === '1') j++; rects += `<rect x="${(quiet + i) * module}" y="0" width="${(j - i) * module}" height="${height}"/>`; i = j; } else i++; }
    const label = showText ? `<text x="${w / 2}" y="${height + 12}" text-anchor="middle" font-family="monospace" font-size="12">${String(text).replace(/[<&>]/g, '')}</text>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${height + th}" preserveAspectRatio="none" class="bc"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g>${label}</svg>`;
  }
  return { svg, bits, eanValid };
})();

// ---------------- CONFIGURACOES DA LOJA (cache) ----------------
const Store = {
  cache: null, cid: null,
  async settings(force) {
    const id = App.state.me?.company?.id;
    if (force || !this.cache || this.cid !== id) { this.cache = await GET('/store/settings'); this.cid = id; }
    return this.cache;
  },
  cfg() { return this.cache?.settings || {}; },
};
const canManage = () => App.state.me?.user.role === 'owner' || can('staff.manage');

// ---------------- WHATSAPP ----------------
function waLink(phone, text) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}
function openWa(phone, text) {
  const w = window.open(waLink(phone, text), '_blank', 'noopener');
  if (!w) toast('Permita pop-ups para abrir o WhatsApp', 'err');
}
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const brl = (v) => fmt.money(v);

// ---------------- IMPRESSAO (cupom termico, etiquetas, orcamento) ----------------
function printHtml(content, paper = 'a4') {
  $$('#printzone').forEach((x) => x.remove());
  const z = document.createElement('div'); z.id = 'printzone'; z.className = 'printable'; z.dataset.paper = paper;
  mount(z, content); document.body.appendChild(z); document.body.classList.add('printing');
  let st = $('#pagesize'); if (!st) { st = document.createElement('style'); st.id = 'pagesize'; document.head.appendChild(st); }
  st.textContent = paper === '58' ? '@page { size: 58mm auto; margin: 1mm 2mm; }' : paper === '80' ? '@page { size: 80mm auto; margin: 2mm 3mm; }'
    : paper === 'roll' ? '@page { size: 50mm 30mm; margin: 0; }' : '@page { size: A4; margin: 8mm; }';
  const clean = () => { z.remove(); document.body.classList.remove('printing'); window.removeEventListener('afterprint', clean); };
  window.addEventListener('afterprint', clean);
  setTimeout(() => window.print(), 60);
}
function receiptText(s) {
  const cfg = Store.cfg();
  const L = [`*${s.company}*`, s.company_info?.cnpj ? `CNPJ ${s.company_info.cnpj}` : '', `Comprovante nº ${s.id} · ${fmt.dt(s.created_at)}`, ''].filter((x, i) => x || i === 3);
  for (const i of s.items) L.push(`${fmt.num(i.quantity)} x ${i.name} — ${brl(i.total)}`);
  L.push('');
  if (s.discount) L.push(`Descontos: -${brl(s.discount)}`);
  L.push(`*Total: ${brl(s.total)}*`);
  for (const p of s.payments) L.push(`${PAY_NAMES[p.method] || p.method}${p.installments > 1 ? ` ${p.installments}x` : ''}: ${brl(p.amount)}`);
  if (s.change) L.push(`Troco: ${brl(s.change)}`);
  if (s.cashback > 0) L.push('', `🎁 Você ganhou ${brl(s.cashback)} de cashback!${s.customer_balance != null ? ` Saldo para a próxima compra: ${brl(s.customer_balance)}` : ''}`);
  if (s.status !== 'completed') L.push('', `*${STATUS[s.status][0].toUpperCase()}*`);
  L.push('', cfg.receipt?.footer || 'Obrigado pela preferência!', '_Documento sem valor fiscal_');
  return L.join('\n');
}
function saleActions(s, footer) {
  const cfg = Store.cfg();
  mount(footer, html`<div class="row" style="flex-wrap:wrap;gap:8px;width:100%">
    <button class="btn ghost" data-pp="${cfg.receipt?.width || '80'}">🖨️ Imprimir</button>
    <select class="paper" title="Papel"><option value="58">Bobina 58 mm</option><option value="80">Bobina 80 mm</option><option value="a4">A4</option></select>
    ${typeof Thermal !== 'undefined' && (Thermal.can().bluetooth || Thermal.can().usb) ? html`<button class="btn ghost" data-tp title="Impressora térmica Bluetooth/USB">🧾 Térmica</button>` : ''}
    <button class="btn wa" data-wa>WhatsApp</button><div class="grow"></div><span data-extra></span></div>`);
  const sel = $('.paper', footer); sel.value = cfg.receipt?.width || '80';
  const tp = $('[data-tp]', footer); if (tp) tp.onclick = () => guard(async () => { if (!Thermal.cfg().type) return thermalSetup(); await thermalPrintSale(s); toast('Comprovante enviado à impressora', 'ok'); });
  $('[data-pp]', footer).onclick = () => printHtml(receiptHtml(s), sel.value);
  const waText = () => receiptText(s) + (s.survey_token && s.status === 'completed' ? `\n\n🧾 Comprovante online${Store.cfg().survey?.enabled !== false ? ' e avaliação da compra' : ''}: ${location.origin}/c/${s.survey_token}` : '');
  $('[data-wa]', footer).onclick = () => {
    if (s.customer_phone) return openWa(s.customer_phone, waText());
    openForm({ title: 'Enviar comprovante no WhatsApp', size: 'sm', fields: [{ name: 'phone', label: 'Número do cliente (com DDD)', required: true, placeholder: '(11) 99999-0000' }], submitLabel: 'Abrir WhatsApp',
      onSubmit: async (v) => { if (String(v.phone).replace(/\D/g, '').length < 10) throw new Error('Informe o DDD e o número'); openWa(v.phone, waText()); } });
  };
  return $('[data-extra]', footer);
}

// ---------------- ETIQUETAS ----------------
const LABEL_MODELS = {
  gondola: { name: 'Gôndola (preço em destaque) · folha A4', paper: 'a4' },
  product: { name: 'Etiqueta de produto (3 colunas) · folha A4', paper: 'a4' },
  roll: { name: 'Rolo de etiquetas 50×30 mm (impressora térmica)', paper: 'roll' },
};
function labelHtml(p, model, store) {
  const code = p.barcode || p.internal_code || p.sku || String(p.id).padStart(6, '0');
  const bc = html`${raw(BC.svg(code, { height: 40, module: 2, showText: false }))}<div class="bcn">${code}</div>`;
  const [reais, cents] = Number(p.price).toFixed(2).split('.');
  if (model === 'gondola') return html`<div class="etq gondola"><div class="nm">${p.name}</div><div class="pr"><small>R$</small>${Number(reais).toLocaleString('pt-BR')}<sup>,${cents}</sup><span>${p.unit !== 'UN' ? '/' + p.unit : ''}</span></div><div class="bcw">${bc}</div><div class="st">${store}</div></div>`;
  return html`<div class="etq ${model}"><div class="nm">${p.name}</div><div class="pr">${brl(p.price)}${p.unit !== 'UN' ? html`<small>/${p.unit}</small>` : ''}</div><div class="bcw">${bc}</div></div>`;
}
async function labelsDialog(preselect) {
  const products = (await GET('/store/products')).filter((p) => p.active);
  const qty = new Map((preselect || []).map((id) => [Number(id), 1]));
  let term = '';
  const m = modal({ title: '🏷️ Imprimir etiquetas', size: 'lg', footer: true, body: html`<div class="etq-dlg">
    <div class="row" style="gap:10px;flex-wrap:wrap"><input type="search" id="lq" placeholder="Buscar produto…" style="flex:1;min-width:200px">
      <select id="lm">${Object.entries(LABEL_MODELS).map(([k, v]) => html`<option value="${k}">${v.name}</option>`)}</select>
      <button class="btn ghost sm" id="lall">1 de cada (filtrados)</button><button class="btn ghost sm" id="lstock">Quantidade = estoque</button><button class="btn ghost sm" id="lzero">Zerar</button></div>
    <div class="etq-list" id="ll"></div>
    <p class="small muted">Produtos sem código de barras usam o código interno, o SKU ou o número do produto. Códigos com 13 dígitos válidos saem em EAN-13; os demais em Code 128 — ambos são lidos pelos leitores comuns.</p></div>` });
  const list = () => products.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.barcode || '').includes(term));
  const total = () => [...qty.values()].reduce((t, n) => t + n, 0);
  const draw = () => {
    mount($('#ll', m.body), list().slice(0, 300).map((p) => html`<div class="etq-row"><div class="grow"><b>${p.name}</b><div class="small muted">${brl(p.price)} · ${p.barcode || 'sem código de barras'} · estoque ${fmt.num(p.stock)}</div></div>
      <div class="qty"><button data-d="${p.id}">−</button><input type="number" min="0" step="1" value="${qty.get(Number(p.id)) || 0}" data-q="${p.id}"><button data-i="${p.id}">+</button></div></div>`));
    $$('[data-d]', m.body).forEach((b) => b.onclick = () => { const id = Number(b.dataset.d); qty.set(id, Math.max(0, (qty.get(id) || 0) - 1)); draw(); });
    $$('[data-i]', m.body).forEach((b) => b.onclick = () => { const id = Number(b.dataset.i); qty.set(id, (qty.get(id) || 0) + 1); draw(); });
    $$('[data-q]', m.body).forEach((i) => i.onchange = () => { qty.set(Number(i.dataset.q), Math.max(0, Math.floor(Number(i.value) || 0))); draw(); });
    $('#lgo', m.footer).textContent = `Imprimir ${total()} etiqueta(s)`;
  };
  mount(m.footer, html`<button class="btn ghost" data-close>Fechar</button><button class="btn green" id="lgo">Imprimir</button>`);
  $('#lq', m.body).oninput = (e) => { term = e.target.value.toLowerCase(); draw(); };
  $('#lall', m.body).onclick = () => { list().forEach((p) => qty.set(Number(p.id), Math.max(1, qty.get(Number(p.id)) || 0))); draw(); };
  $('#lstock', m.body).onclick = () => { list().forEach((p) => qty.set(Number(p.id), Math.max(0, Math.floor(Number(p.stock) || 0)))); draw(); };
  $('#lzero', m.body).onclick = () => { qty.clear(); draw(); };
  $('#lgo', m.footer).onclick = () => {
    const model = $('#lm', m.body).value;
    const items = []; for (const p of products) for (let k = 0; k < (qty.get(Number(p.id)) || 0); k++) items.push(p);
    if (!items.length) return toast('Escolha a quantidade de etiquetas', 'err');
    if (items.length > 2000) return toast('Máximo de 2.000 etiquetas por impressão', 'err');
    const store = App.state.me.company.trade_name;
    printHtml(html`<div class="etq-sheet ${model}">${items.map((p) => labelHtml(p, model, store))}</div>`, LABEL_MODELS[model].paper);
  };
  draw();
}

// ---------------- PRIMEIROS PASSOS (dashboard) ----------------
async function onboardingCard(container) {
  let d; try { d = await GET('/store/onboarding'); } catch { return; }
  if (d.dismissed || d.done >= d.total || App.state.me.impersonation) return;
  const pct = Math.round(d.done / d.total * 100);
  const el = document.createElement('div'); el.className = 'dash-card onb';
  mount(el, html`<div class="dash-h"><h3>🚀 Primeiros passos</h3><div class="row" style="gap:10px"><span class="small muted">${d.done} de ${d.total} concluídos</span><button class="btn ghost sm" id="onbx">Ocultar</button></div></div>
    <div class="onb-bar"><div style="width:${pct}%"></div></div>
    <div class="onb-steps">${d.steps.map((s, i) => html`<a class="onb-step ${s.done ? 'done' : ''}" href="#${s.href}"><span class="n">${s.done ? '✓' : i + 1}</span><div><b>${s.title}</b><div class="small muted">${s.desc}</div>${s.done ? '' : html`<span class="cta">${s.cta} →</span>`}${s.lesson && !s.done ? html` <span class="onb-les" data-les="${s.lesson}">🎓 ver aula</span>` : ''}</div></a>`)}</div>`);
  $$('[data-les]', el).forEach((x) => x.onclick = (e) => { e.preventDefault(); e.stopPropagation(); go('/loja/treinamentos?aula=' + x.dataset.les); });
  container.prepend(el);
  $('#onbx', el).onclick = () => guard(async () => { await PUT('/store/settings', { onboarding_dismissed: true }); el.remove(); });
}
async function goalCard(container) {
  let g; try { g = await GET('/store/goals'); } catch { return; }
  if (!g.store.goal) return;
  const el = document.createElement('a'); el.className = 'dash-card goal-mini'; el.href = '#/loja/metas';
  const p = Math.min(100, g.store.progress || 0);
  mount(el, html`<div class="row space"><b>🎯 Meta do mês</b><span class="small muted">${brl(g.store.total)} de ${brl(g.store.goal)}</span></div>
    <div class="goal-track"><div class="goal-fill ${p >= 100 ? 'win' : ''}" style="width:${p}%"></div></div>
    <div class="row space small"><span><b>${fmt.pct(g.store.progress || 0)}</b> atingido</span><span class="muted">projeção: ${brl(g.store.projection)}</span></div>`);
  const top = $('.dash-top', container); if (top) top.after(el); else container.prepend(el);
}

// ---------------- CLIENTES ----------------
const customerFields = [{ name: 'name', label: 'Nome / Razão social', required: true, col: 8 }, { name: 'document', label: 'CPF/CNPJ', col: 4 },
  { name: 'whatsapp', label: 'WhatsApp', col: 4, placeholder: '(11) 99999-0000' }, { name: 'phone', label: 'Telefone', col: 4 }, { name: 'birthdate', label: 'Aniversário', type: 'date', col: 4 },
  { name: 'email', label: 'E-mail', type: 'email', col: 6 }, { name: 'credit_limit', label: 'Limite de crédito (credário)', type: 'money', col: 6 }, { name: 'address', label: 'Endereço' }, { name: 'active', label: 'Ativo', type: 'checkbox', col: 6 }];
const MSG = {
  birthday: (c) => `Olá, ${firstName(c.name)}! 🎉 A equipe da ${App.state.me.company.trade_name} deseja um feliz aniversário! Passe na loja para comemorar com a gente.`,
  missing: (c) => `Olá, ${firstName(c.name)}! Sentimos sua falta aqui na ${App.state.me.company.trade_name}. Temos novidades esperando por você — passe para conferir!`,
  balance: (c) => `Olá, ${firstName(c.name)}! Você tem ${brl(c.balance)} de saldo para usar na ${App.state.me.company.trade_name}. Aproveite na sua próxima compra!`,
  collect: (c) => `Olá, ${firstName(c.name)}, tudo bem? Aqui é da ${App.state.me.company.trade_name}. Passando para lembrar das parcelas em aberto:\n\n${c.items.map((i) => `• ${fmt.date(i.due_date)} — ${brl(i.amount)}${i.due_date < today() ? ' (vencida)' : ''}`).join('\n')}\n\nTotal: *${brl(c.items.reduce((t, i) => t + i.amount, 0))}*\n\nQualquer dúvida estamos à disposição. Obrigado!`,
};
const KIND_NAMES = { cashback: 'Cashback ganho', cashback_reversal: 'Cashback estornado', voucher: 'Vale-troca / crédito', use: 'Usado em compra', use_reversal: 'Devolvido (estorno)', adjust: 'Ajuste' };
const daysTxt = (d) => (d == null ? 'nunca comprou' : d === 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`);
const custAv = (name) => html`<span class="cust-av" style="background:${appColor(name)}">${name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>`;

async function customerCard(id) {
  const d = await GET('/store/customers/' + id);
  const phone = d.whatsapp || d.phone;
  const bmonth = d.birthdate && Number(d.birthdate.slice(5, 7)) === new Date().getMonth() + 1;
  const m = modal({ title: d.name, size: 'lg', body: html`<div class="cust-head">${custAv(d.name)}<div class="grow"><b class="nm">${d.name}</b>
      <div class="small muted">${[d.document, phone, d.email, d.birthdate && `aniversário ${fmt.date(d.birthdate).slice(0, 5)}`].filter(Boolean).join(' · ') || 'sem contato cadastrado'}</div>
      <div class="cust-tags">${bmonth ? html`<span class="badge amber">🎂 aniversariante do mês</span>` : ''}${d.days_since > 60 ? html`<span class="badge red">sumido ${daysTxt(d.days_since)}</span>` : ''}${d.open_balance > 0 ? html`<span class="badge red">fiado ${brl(d.open_balance)}</span>` : ''}${d.balance > 0 ? html`<span class="badge green">saldo ${brl(d.balance)}</span>` : ''}${d.active ? '' : html`<span class="badge gray">inativo</span>`}</div></div></div>
    ${kpis([{ k: 'Total gasto', v: brl(d.total_spent), cls: 'green' }, { k: 'Ticket médio', v: brl(d.ticket_avg) }, { k: 'Compras', v: d.purchases }, { k: 'Última compra', v: d.last_purchase ? fmt.date(d.last_purchase) : '—' },
      { k: 'Saldo (cashback + vale)', v: brl(d.balance), cls: 'green' }, { k: 'Fiado em aberto', v: brl(d.open_balance), cls: d.overdue_balance > 0 ? 'red' : '' }, { k: 'Limite do credário', v: brl(d.credit_limit) }])}
    <div class="cust-actions">${phone ? html`
      ${d.open_balance > 0 ? html`<button class="btn wa" data-m="collect">💬 Cobrar fiado</button>` : ''}
      ${bmonth ? html`<button class="btn wa ghostwa" data-m="birthday">🎂 Parabéns</button>` : ''}
      ${d.days_since > 60 ? html`<button class="btn wa ghostwa" data-m="missing">👋 Sentimos sua falta</button>` : ''}
      ${d.balance > 0 ? html`<button class="btn wa ghostwa" data-m="balance">🎁 Avisar saldo</button>` : ''}
      <button class="btn ghost" data-m="chat">Conversar no WhatsApp</button>` : html`<span class="small muted">Cadastre o WhatsApp do cliente para enviar mensagens.</span>`}
      <div class="grow"></div>${writable() ? html`<button class="btn ghost" id="ced">Editar</button>` : ''}${writable() && can('finance.view') ? html`<button class="btn ghost" id="cbal">Ajustar saldo</button>` : ''}</div>
    <div id="ctabs"></div>` });
  $$('[data-m]', m.body).forEach((b) => b.onclick = () => guard(async () => {
    const k = b.dataset.m;
    if (k === 'chat') return openWa(phone, `Olá, ${firstName(d.name)}!`);
    if (k === 'collect') { const c = await GET(`/store/customers/${d.id}/collection`); return openWa(phone, MSG.collect(c)); }
    openWa(phone, MSG[k](d));
  }));
  const ced = $('#ced', m.body); if (ced) ced.onclick = () => { m.close(); openForm({ title: 'Editar cliente', fields: customerFields, values: d, onSubmit: async (v) => { if (!v.birthdate) v.birthdate = null; await PUT('/store/customers/' + d.id, v); toast('Salvo', 'ok'); renderRoute(); } }); };
  const cb = $('#cbal', m.body); if (cb) cb.onclick = () => openForm({ title: 'Ajustar saldo do cliente', size: 'sm', intro: html`<p class="small muted">Saldo atual: <b>${brl(d.balance)}</b>. Use valor positivo para dar crédito (vale-troca, brinde) e negativo para retirar.</p>`,
    fields: [{ name: 'amount', label: 'Valor (R$)', type: 'number', step: '0.01', required: true }, { name: 'notes', label: 'Motivo', required: true }],
    onSubmit: async (v) => { const r = await POST(`/store/customers/${d.id}/balance`, v); toast(`Novo saldo: ${brl(r.balance)}`, 'ok'); m.close(); customerCard(d.id); } });
  if (typeof spLoyalty === 'function') spLoyalty(d, m);
  tabs($('#ctabs', m.body), [`Compras (${d.sales.length})`, `Credário (${d.receivables.length})`, `Saldo (${d.balance_moves.length})`], (i, body) => {
    if (i === 0) dataTable(body, { rows: d.sales, search: false, empty: 'Nenhuma compra ainda.', onRow: (s) => { m.close(); guard(() => showSale(s.id)); }, columns: [{ key: 'id', label: '#' }, { key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'total', label: 'Total', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }] });
    if (i === 1) dataTable(body, { rows: d.receivables, search: false, empty: 'Nenhuma compra no credário.', columns: [{ key: 'description', label: 'Descrição' }, { key: 'due_date', label: 'Vencimento', fmt: (v, r) => html`${fmt.date(v)}${r.status === 'open' && v < today() ? html` <span class="badge red">vencida</span>` : ''}` }, { key: 'amount', label: 'Valor', num: true, fmt: fmt.money }, { key: 'status', label: 'Status', fmt: badge }, { key: 'received_at', label: 'Recebido em', fmt: fmt.date }] });
    if (i === 2) dataTable(body, { rows: d.balance_moves, search: false, empty: 'Sem movimentações de saldo.', columns: [{ key: 'created_at', label: 'Data', fmt: fmt.dt }, { key: 'kind', label: 'Tipo', fmt: (v) => KIND_NAMES[v] || v }, { key: 'notes', label: 'Detalhe' }, { key: 'amount', label: 'Valor', num: true, fmt: (v) => html`<span style="color:${v < 0 ? 'var(--red)' : 'var(--green)'};font-weight:700">${v > 0 ? '+' : ''}${brl(v)}</span>` }, { key: 'balance_after', label: 'Saldo', num: true, fmt: fmt.money }] });
  });
}

route('/loja/clientes', async (q) => {
  const page = layout('Clientes');
  const [rows, ins] = await Promise.all([GET('/store/customers'), GET('/store/customers-insights')]);
  const w = writable();
  const bset = new Set(ins.birthdays.map((b) => Number(b.id)));
  const FILTERS = [
    ['all', 'Todos', rows.length, () => true],
    ['birthday', '🎂 Aniversariantes do mês', ins.birthdays.length, (r) => bset.has(Number(r.id))],
    ['missing', '👋 Sumidos há +60 dias', rows.filter((r) => r.days_since > 60).length, (r) => r.days_since > 60],
    ['debt', '🧾 Com fiado', rows.filter((r) => r.open_balance > 0).length, (r) => r.open_balance > 0],
    ['balance', '🎁 Com saldo', rows.filter((r) => r.balance > 0).length, (r) => r.balance > 0],
    ['top', '⭐ Melhores clientes', Math.min(20, rows.filter((r) => r.total_spent > 0).length), null],
  ];
  let f = FILTERS.find((x) => x[0] === q.f) ? q.f : 'all';
  const totalSpent = rows.reduce((t, r) => t + r.total_spent, 0);
  const buyers = rows.filter((r) => r.purchases > 0).length;
  const fiado = rows.reduce((t, r) => t + r.open_balance, 0);
  mount(page, html`${pgHero({ pill: '👥 Clientes', title: 'Seus clientes', text: 'Histórico de compras, fiado, cashback e aniversários. Use os filtros para cobrar, dar parabéns ou chamar quem sumiu pelo WhatsApp.',
      actions: w ? html`<button class="btn lg lp-white" id="new0">${icon('plus')} Novo cliente</button>` : '',
      stats: [['Clientes', rows.length, `${buyers} já compraram`], ['Total comprado', brl(totalSpent), buyers ? `ticket médio por cliente ${brl(totalSpent / buyers)}` : ''], ['Fiado em aberto', brl(fiado), fiado ? `${rows.filter((r) => r.overdue_balance > 0).length} com parcela vencida` : 'nada em aberto'], ['Aniversariantes do mês', ins.birthdays.length]] })}
    <div class="chips pg-chips" id="chips">${FILTERS.map(([k, l, n]) => html`<button data-f="${k}" class="${k === f ? 'on' : ''}">${l} <span>${n}</span></button>`)}</div><div class="card pg-card" id="t"></div>`);
  const draw = () => {
    const def = FILTERS.find((x) => x[0] === f);
    let list = def[3] ? rows.filter(def[3]) : [...rows].filter((r) => r.total_spent > 0).sort((a, b) => b.total_spent - a.total_spent).slice(0, 20);
    if (f === 'birthday') list.sort((a, b) => Number(a.birthdate.slice(8)) - Number(b.birthdate.slice(8)));
    dataTable($('#t'), {
      rows: list, onRow: (c) => guard(() => customerCard(c.id)), empty: 'Nenhum cliente neste filtro.',
      columns: [{ key: 'name', label: 'Cliente', fmt: (v, r) => html`<div class="row" style="gap:10px;flex-wrap:nowrap">${custAv(v)}<div><b>${v}</b>${r.active ? '' : html` <span class="badge gray">inativo</span>`}<div class="small muted">${r.whatsapp || r.phone || r.document || ''}</div></div></div>` },
        { key: 'purchases', label: 'Compras', num: true }, { key: 'total_spent', label: 'Total gasto', num: true, fmt: fmt.money }, { key: 'ticket_avg', label: 'Ticket médio', num: true, fmt: fmt.money },
        { key: 'days_since', label: 'Última compra', fmt: (v) => html`<span class="${v > 60 ? 'txt-red' : ''}">${daysTxt(v)}</span>` },
        ...(f === 'birthday' ? [{ key: 'birthdate', label: 'Aniversário', fmt: (v) => fmt.date(v).slice(0, 5) }] : []),
        { key: 'balance', label: 'Saldo', num: true, fmt: (v) => (v > 0 ? html`<b class="txt-green">${brl(v)}</b>` : '—') }, { key: 'open_balance', label: 'Fiado', num: true, fmt: (v, r) => (v > 0 ? html`<b class="${r.overdue_balance > 0 ? 'txt-red' : ''}">${brl(v)}</b>` : '—') }],
      actions: (c) => {
        const ph = c.whatsapp || c.phone;
        return [
          { label: '💬 Cobrar', cls: 'wa sm', show: Boolean(ph) && c.open_balance > 0, onClick: () => guard(async () => openWa(ph, MSG.collect(await GET(`/store/customers/${c.id}/collection`)))) },
          { label: '🎂 Parabéns', cls: 'wa sm', show: Boolean(ph) && f === 'birthday', onClick: () => openWa(ph, MSG.birthday(c)) },
          { label: '👋 Chamar', cls: 'wa sm', show: Boolean(ph) && f === 'missing', onClick: () => openWa(ph, MSG.missing(c)) },
        ];
      },
    });
    const nb = $('#new'); if (nb) nb.onclick = () => $('#new0').click();
    const n0 = $('#new0'); if (n0) n0.onclick = () => openForm({ title: 'Novo cliente', fields: customerFields, values: { active: true }, onSubmit: async (v) => { await POST('/store/customers', v); toast('Cliente cadastrado', 'ok'); renderRoute(); } });
  };
  $$('#chips button').forEach((b) => b.onclick = () => { f = b.dataset.f; $$('#chips button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
  draw();
}, S);

// ---------------- ORCAMENTOS ----------------
function quoteHtml(q) {
  const co = q.company || {};
  return html`<div class="quote-doc"><div class="row space"><div><h2 style="margin:0">${co.trade_name}</h2><div class="small muted">${[co.cnpj && 'CNPJ ' + co.cnpj, co.whatsapp || co.phone, co.city && `${co.city}/${co.state || ''}`].filter(Boolean).join(' · ')}</div></div>
    <div style="text-align:right"><b>ORÇAMENTO Nº ${q.id}</b><div class="small">Emitido em ${fmt.date(q.created_at)}</div><div class="small">Válido até <b>${fmt.date(q.valid_until)}</b></div></div></div>
    ${q.customer ? html`<p><b>Cliente:</b> ${q.customer}${q.phone ? ` · ${q.phone}` : ''}</p>` : ''}
    <table class="qt"><thead><tr><th>Item</th><th class="num">Qtd</th><th class="num">Valor unit.</th><th class="num">Total</th></tr></thead>
    <tbody>${q.items.map((i) => html`<tr><td>${i.name}</td><td class="num">${fmt.num(i.quantity)} ${i.unit || ''}</td><td class="num">${brl(i.unit_price)}</td><td class="num">${brl(i.total)}</td></tr>`)}</tbody></table>
    <div class="qt-tot"><div><span>Subtotal</span><b>${brl(q.subtotal)}</b></div>${q.discount ? html`<div><span>Desconto</span><b>-${brl(q.discount)}</b></div>` : ''}<div class="big"><span>Total</span><b>${brl(q.total)}</b></div></div>
    ${q.notes ? html`<p><b>Observações:</b> ${q.notes}</p>` : ''}<p class="small muted">Vendedor: ${q.seller || '—'} · Preços sujeitos à disponibilidade de estoque. Documento sem valor fiscal.</p></div>`;
}
function quoteText(q) {
  const L = [`*${q.company?.trade_name}* — Orçamento nº ${q.id}`, q.customer ? `Cliente: ${q.customer}` : '', ''];
  q.items.forEach((i) => L.push(`${fmt.num(i.quantity)} x ${i.name} — ${brl(i.total)}`));
  L.push('');
  if (q.discount) L.push(`Desconto: -${brl(q.discount)}`);
  L.push(`*Total: ${brl(q.total)}*`, `Válido até ${fmt.date(q.valid_until)}`);
  if (q.notes) L.push('', q.notes);
  L.push('', 'Para confirmar, é só responder esta mensagem. 😊');
  return L.filter((x, i) => x || i > 1).join('\n');
}
function convertQuote(q) {
  localStorage.setItem('arca_pdv_load', JSON.stringify({ quote_id: q.id, customer_id: q.customer_id, discount: q.discount, items: q.items }));
  go('/loja/pdv');
}
async function showQuote(id) {
  const q = await GET('/store/quotes/' + id);
  const m = modal({ title: `Orçamento nº ${q.id}`, size: 'lg', footer: true, body: html`${q.status !== 'open' || q.expired ? html`<div class="banner ${q.status === 'converted' ? 'ok' : 'warn'}">${q.status === 'converted' ? `Convertido na venda #${q.sale_id}` : q.status === 'cancelled' ? 'Orçamento cancelado' : 'Validade expirada — ao converter, os preços atuais serão usados'}</div>` : ''}${quoteHtml(q)}` });
  mount(m.footer, html`<button class="btn ghost" id="qp">🖨️ Imprimir / PDF</button><button class="btn wa" id="qw">WhatsApp</button><div class="grow"></div>
    ${q.status === 'open' && writable() ? html`<button class="btn danger" id="qc">Cancelar</button>${can('sales.create') ? html`<button class="btn green" id="qv">Converter em venda →</button>` : ''}` : ''}`);
  $('#qp', m.footer).onclick = () => printHtml(quoteHtml(q), 'a4');
  $('#qw', m.footer).onclick = () => (q.phone ? openWa(q.phone, quoteText(q)) : openForm({ title: 'Enviar orçamento', size: 'sm', fields: [{ name: 'phone', label: 'WhatsApp do cliente (com DDD)', required: true }], submitLabel: 'Abrir WhatsApp', onSubmit: async (v) => openWa(v.phone, quoteText(q)) }));
  const qc = $('#qc', m.footer); if (qc) qc.onclick = () => guard(async () => { if (await confirmBox('Cancelar este orçamento?')) { await POST(`/store/quotes/${q.id}/cancel`); m.close(); toast('Orçamento cancelado', 'ok'); renderRoute(); } });
  const qv = $('#qv', m.footer); if (qv) qv.onclick = () => { m.close(); convertQuote(q); };
  return q;
}
// /loja/orcamentos: ver pages.js

// ---------------- METAS E COMISSOES ----------------
route('/loja/metas', async (q) => {
  const page = layout('Metas e comissões');
  const month = q.m || new Date().toISOString().slice(0, 7);
  const g = await GET('/store/goals?month=' + month);
  setTimeout(() => { const tv = $('#tvm'); if (tv) tv.onclick = () => guard(spGoalsTv); }, 0);
  const st = g.store, p = Math.min(100, st.progress || 0);
  const monthName = new Date(month + '-15').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const remainingDays = Math.max(0, g.days_in_month - g.days_elapsed);
  const perDay = st.goal > st.total && remainingDays ? (st.goal - st.total) / remainingDays : 0;
  mount(page, html`<div class="row space" style="margin-bottom:14px;flex-wrap:wrap;gap:10px"><div class="row" style="gap:8px"><input type="month" id="mm" value="${month}" style="width:auto"><span class="muted">${monthName}</span></div>
      <div class="row" style="gap:8px"><button class="btn ghost" id="tvm">📺 Modo TV</button>${g.can_manage && writable() ? html`<button class="btn green" id="set">🎯 Definir metas e comissões</button>` : ''}</div></div>
    <div class="goal-hero"><div class="grow"><div class="k">Meta da loja</div><div class="v">${brl(st.total)} <small>de ${st.goal ? brl(st.goal) : 'meta não definida'}</small></div>
      <div class="goal-track big"><div class="goal-fill ${p >= 100 ? 'win' : ''}" style="width:${st.goal ? p : 0}%"></div></div>
      <div class="row space small"><span>${st.goal ? html`<b>${fmt.pct(st.progress)}</b> atingido` : 'Defina uma meta para acompanhar o progresso'}</span><span>${st.sales} venda(s) · projeção do mês ${brl(st.projection)}</span></div></div>
      <div class="goal-side">${st.goal && st.total >= st.goal ? html`<div class="win-badge">🏆 Meta batida!</div>` : st.goal ? html`<div class="k">Falta</div><div class="v2">${brl(st.goal - st.total)}</div><div class="small">${remainingDays ? `≈ ${brl(perDay)} por dia nos ${remainingDays} dia(s) restantes` : 'mês encerrado'}</div>` : ''}</div></div>
    <div class="card"><h3>🏆 Ranking dos vendedores</h3><div id="rk"></div></div>`);
  mount($('#rk'), g.sellers.length ? g.sellers.map((x, i) => html`<div class="rank-row"><span class="pos p${i + 1}">${i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
      <div class="grow"><div class="row space"><b>${x.name}</b><span>${brl(x.total)} <span class="small muted">· ${x.sales} venda(s)</span></span></div>
      ${x.goal ? html`<div class="goal-track"><div class="goal-fill ${x.progress >= 100 ? 'win' : ''}" style="width:${Math.min(100, x.progress)}%"></div></div><div class="row space small muted"><span>${fmt.pct(x.progress)} da meta de ${brl(x.goal)}</span>${x.commission_pct ? html`<span>comissão ${fmt.pct(x.commission_pct)}: <b class="txt-green">${brl(x.commission)}</b></span>` : ''}</div>`
        : x.commission_pct ? html`<div class="small muted">comissão ${fmt.pct(x.commission_pct)}: <b class="txt-green">${brl(x.commission)}</b></div>` : ''}</div></div>`) : html`<div class="empty">Nenhuma venda no mês.</div>`);
  $('#mm').onchange = (e) => go('/loja/metas' + qs({ m: e.target.value }));
  const set = $('#set'); if (set) set.onclick = () => guard(async () => {
    const staff = (await GET('/store/staff')).filter((u) => u.status === 'active');
    const cur = Object.fromEntries(g.sellers.map((x) => [x.id, x]));
    const me = App.state.me.user;
    const people = [{ id: me.id, name: me.name + ' (você)' }, ...staff.filter((u) => u.id !== me.id)];
    const fields = [{ name: 'store', label: 'Meta mensal da loja (R$)', type: 'money', col: 12 }, { type: 'section', label: 'Por vendedor (deixe 0 para não definir)' },
      ...people.flatMap((u) => [{ name: 'g' + u.id, label: `${u.name} — meta (R$)`, type: 'money', col: 8 }, { name: 'c' + u.id, label: 'Comissão (%)', type: 'number', step: '0.01', col: 4 }])];
    const values = { store: st.goal || '' }; people.forEach((u) => { values['g' + u.id] = cur[u.id]?.goal || ''; values['c' + u.id] = cur[u.id]?.commission_pct || ''; });
    openForm({ title: 'Metas e comissões (valem para todos os meses)', fields, values, onSubmit: async (v) => {
      await PUT('/store/goals', { store: v.store || 0, sellers: people.map((u) => ({ user_id: u.id, goal: v['g' + u.id] || 0, commission_pct: v['c' + u.id] || 0 })) });
      toast('Metas salvas', 'ok'); renderRoute();
    } });
  });
  setTimeout(() => $$('.goal-fill').forEach((x) => x.classList.add('go')), 40);
}, S);

// ---------------- NOTA FISCAL ----------------
// /loja/fiscal: ver pages.js

// ---------------- CONFIGURACOES DA LOJA ----------------
async function storeSettingsPanel(container) {
  const d = await Store.settings(true);
  const s = d.settings, edit = canManage() && writable(), owner = App.state.me.user.role === 'owner';
  mount(container, html`<div class="card"><h2>Configurações de vendas</h2><div id="stabs"></div></div>`);
  const sectionForm = (body, fields, values, build, note) => {
    const form = document.createElement('form'); form.className = 'form';
    mount(form, html`${note || ''}${fields.map((x) => fieldHtml(x, values[x.name]))}${edit ? html`<div class="c12"><button class="btn green" type="submit">Salvar</button></div>` : html`<p class="small muted c12">Somente o proprietário ou gerente altera estas opções.</p>`}`);
    body.appendChild(form);
    if (!edit) $$('input,select,textarea', form).forEach((i) => { i.disabled = true; });
    form.onsubmit = (e) => { e.preventDefault(); guard(async () => { await PUT('/store/settings', build(readForm(form, fields))); await Store.settings(true); toast('Configurações salvas', 'ok'); }); };
    return form;
  };
  tabs($('#stabs', container), ['🧾 Cupom', '🎁 Cashback', '💳 Taxas', '📧 Avisos', '⚡ Pix automático', '📝 Orçamentos', '⭐ Fidelidade', '💬 Mensagens WhatsApp', '📊 Resumo mensal', '⚖️ Balança e serviços', '⌨️ PDV: atalhos e caixa'], (i, body) => {
    mount(body, '');
    if (i === 0) sectionForm(body, [{ name: 'width', label: 'Papel padrão do cupom', type: 'select', empty: false, options: [['58', 'Bobina 58 mm'], ['80', 'Bobina 80 mm'], ['a4', 'Folha A4']], col: 6 },
      { name: 'show_cashback', label: 'Mostrar cashback e saldo no cupom', type: 'checkbox', col: 6 }, { name: 'footer', label: 'Mensagem no rodapé do cupom', type: 'textarea', placeholder: 'Ex.: Trocas em até 30 dias com este comprovante. Obrigado e volte sempre!' }],
    s.receipt, (v) => ({ receipt: { width: v.width, footer: v.footer || '', show_cashback: v.show_cashback } }), html`<p class="small muted c12">O comprovante pode ser impresso em impressora térmica (bobina) ou enviado ao cliente pelo WhatsApp.</p>`);
    if (i === 1) sectionForm(body, [{ name: 'enabled', label: 'Ativar cashback para clientes identificados', type: 'checkbox' }, { name: 'pct', label: 'Cashback de cada compra (%)', type: 'number', step: '0.1', col: 6 },
      { name: 'max_use_pct', label: 'O saldo pode pagar até (% da compra)', type: 'number', step: '1', col: 6 }],
    s.cashback, (v) => ({ cashback: { enabled: v.enabled, pct: v.pct || 0, max_use_pct: v.max_use_pct ?? 100 } }),
    html`<p class="small muted c12">O cliente acumula saldo a cada compra e usa como pagamento no PDV (botão <b>Saldo do cliente</b>). O mesmo saldo recebe os <b>vale-trocas</b> gerados nas devoluções. Se a venda for cancelada, o cashback é estornado.</p>`);
    if (i === 2) sectionForm(body, [{ name: 'debit', label: 'Débito (%)', type: 'number', step: '0.01', col: 3 }, { name: 'credit', label: 'Crédito à vista (%)', type: 'number', step: '0.01', col: 3 },
      { name: 'credit_installment', label: 'Crédito parcelado (%)', type: 'number', step: '0.01', col: 3 }, { name: 'pix', label: 'Pix (%)', type: 'number', step: '0.01', col: 3 }],
    s.fees, (v) => ({ fees: { debit: v.debit || 0, credit: v.credit || 0, credit_installment: v.credit_installment || 0, pix: v.pix || 0 } }),
    html`<p class="small muted c12">Informe as taxas cobradas pela sua maquininha e pelo banco. Elas são descontadas no lucro do dashboard, no relatório de vendas e na DRE, para o lucro sair real. Valem para as vendas feitas a partir de agora.</p>`);
    if (i === 3) {
      sectionForm(body, [{ name: 'enabled', label: 'Enviar resumo diário por e-mail (às 7h)', type: 'checkbox' }, { name: 'email', label: 'E-mail que recebe os avisos', type: 'email' },
        { name: 'low_stock', label: 'Estoque baixo', type: 'checkbox', col: 4 }, { name: 'expiring', label: 'Lotes vencendo (7 dias)', type: 'checkbox', col: 4 }, { name: 'payables', label: 'Contas a pagar (3 dias)', type: 'checkbox', col: 4 }],
      { ...s.alerts, email: s.alerts?.email || App.state.me.user.email }, (v) => ({ alerts: { enabled: v.enabled, email: v.email || '', low_stock: v.low_stock, expiring: v.expiring, payables: v.payables } }),
      d.smtp_configured ? '' : html`<div class="banner warn c12">O envio de e-mails da plataforma ainda está sendo configurado. Você já pode ativar os avisos: eles passam a chegar assim que o envio for liberado.</div>`);
      if (edit) { const b = document.createElement('button'); b.className = 'btn ghost'; b.textContent = 'Enviar teste agora'; b.style.marginTop = '10px'; body.appendChild(b);
        b.onclick = () => guard(async () => { const r = await POST('/store/settings/alerts/test'); toast(r.sent ? `E-mail enviado para ${r.to}` : r.pending_smtp ? 'Aviso gerado; o envio aguarda a liberação do e-mail da plataforma' : (r.error || r.reason || 'Não enviado'), r.sent ? 'ok' : 'err'); }); }
    }
    if (i === 4) {
      mount(body, html`<p class="small muted">Gere o QR Code do Pix direto no PDV. Quando o cliente paga, a venda é confirmada sozinha — sem conferir extrato. O dinheiro cai na conta Mercado Pago <b>da sua loja</b>.</p>
        <p>Situação: ${d.mp_configured ? html`<span class="badge green">Ativo</span>` : html`<span class="badge gray">Não configurado</span>`}</p>
        <ol class="small"><li>Entre em <b>mercadopago.com.br/developers</b> com a conta da loja e crie uma aplicação.</li><li>Em <b>Credenciais de produção</b>, copie o <b>Access Token</b> (começa com APP_USR-).</li><li>Cole abaixo. Guardamos o token cifrado; ele nunca é exibido de novo.</li></ol>
        ${owner && writable() ? html`<form class="form" id="mpf"><label class="f c9">Access Token do Mercado Pago<input name="t" type="password" autocomplete="off" placeholder="APP_USR-..."></label><div class="c3" style="align-self:end"><button class="btn green" type="submit">Conectar</button></div></form>
          ${d.mp_configured ? html`<button class="btn danger sm" id="mprm">Desconectar</button>` : ''}` : html`<p class="small muted">Somente o proprietário conecta a conta de recebimento.</p>`}`);
      const f2 = $('#mpf', body); if (f2) f2.onsubmit = (e) => { e.preventDefault(); guard(async () => { const r = await PUT('/store/settings/mercadopago', { access_token: f2.t.value.trim() }); toast(`Conectado à conta ${r.account}`, 'ok'); await Store.settings(true); renderRoute(); }); };
      const rm = $('#mprm', body); if (rm) rm.onclick = () => guard(async () => { if (await confirmBox('Desconectar o Pix automático?')) { await PUT('/store/settings/mercadopago', { access_token: null }); await Store.settings(true); renderRoute(); } });
    }
    if (i === 5) sectionForm(body, [{ name: 'valid_days', label: 'Validade padrão dos orçamentos (dias)', type: 'number', step: '1', col: 6 }], s.quotes, (v) => ({ quotes: { valid_days: v.valid_days || 7 } }));
    if (i === 6) sectionForm(body, [{ name: 'enabled', label: 'Ativar programa de pontos', type: 'checkbox' }, { name: 'redeem_points', label: 'Pontos para trocar', type: 'number', step: '1', col: 6 }, { name: 'redeem_value', label: 'Valor que vira saldo (R$)', type: 'number', step: '0.01', col: 6 }],
      s.loyalty, (v) => ({ loyalty: { enabled: v.enabled, redeem_points: Number(v.redeem_points || 100), redeem_value: Number(v.redeem_value || 5) } }),
      html`<p class="small muted c12">Cada R$ 1 em compras de um cliente identificado vale 1 ponto (já vem sendo contado nas vendas). Quando juntar os pontos, você troca por saldo na ficha do cliente e ele usa como desconto no PDV. Funciona junto com o cashback.</p>`);
    if (i === 7) sectionForm(body, [{ name: 'birthday', label: '🎂 Parabéns de aniversário', type: 'textarea', placeholder: 'Ex.: Feliz aniversário, {nome}! Venha buscar seu presente na {loja} 🎁' }, { name: 'missing', label: '👋 Sentimos sua falta', type: 'textarea' },
      { name: 'collect', label: '💰 Cobrança do fiado', type: 'textarea', placeholder: 'Olá, {nome}! Lembrete das parcelas em aberto na {loja}:\n{parcelas}\nTotal: {total}' }, { name: 'bill', label: '📥 Lembrete de conta a receber', type: 'textarea', placeholder: 'Olá, {nome}! Lembrete: {descricao} de {valor} vence em {vencimento}.' }],
      s.wa_templates || {}, (v) => ({ wa_templates: { birthday: v.birthday || '', missing: v.missing || '', collect: v.collect || '', bill: v.bill || '' } }),
      html`<p class="small muted c12">Deixe em branco para usar a mensagem padrão. Pode usar: <b>{nome}</b>, <b>{loja}</b>; na cobrança também <b>{parcelas}</b> e <b>{total}</b>; no lembrete de conta <b>{descricao}</b>, <b>{valor}</b> e <b>{vencimento}</b>.</p>`);
    if (i === 8) sectionForm(body, [{ name: 'enabled', label: 'Receber o resumo do mês por e-mail (todo dia 1º)', type: 'checkbox' }, { name: 'email', label: 'E-mail (em branco = e-mail do proprietário)', type: 'email' }],
      s.monthly_report || {}, (v) => ({ monthly_report: { enabled: v.enabled, email: v.email || '' } }), html`<p class="small muted c12">Vendas, lucro, campeões de venda, meta e as contas do mês seguinte. <a href="#/loja/resumo">Ver o resumo do mês passado</a>.</p>`);
    if (i === 9) sectionForm(body, [{ type: 'section', label: '⚖️ Etiqueta da balança no PDV' }, { name: 'enabled', label: 'Ler etiquetas de balança (código que começa com 2)', type: 'checkbox' },
      { name: 'code_digits', label: 'Dígitos do código do produto', type: 'select', empty: false, options: [['4', '4 dígitos'], ['5', '5 dígitos'], ['6', '6 dígitos']], col: 6 },
      { name: 'mode', label: 'A etiqueta traz', type: 'select', empty: false, options: [['price', 'O preço total'], ['weight', 'O peso (gramas)']], col: 6 },
      { type: 'section', label: '🛠️ Ordens de serviço' }, { name: 'warranty_days', label: 'Garantia padrão (dias)', type: 'number', step: '1', col: 6 },
      { type: 'section', label: '🏋️ Academia' }, { name: 'absent_days', label: 'Considerar aluno sumido depois de (dias sem check-in)', type: 'number', step: '1', col: 6 }],
      { ...(s.scale || {}), code_digits: String(s.scale?.code_digits || 4), warranty_days: s.services?.warranty_days ?? 90, absent_days: s.gym?.absent_days ?? 10 },
      (v) => ({ scale: { enabled: v.enabled, code_digits: Number(v.code_digits), mode: v.mode }, services: { warranty_days: Number(v.warranty_days ?? 90) }, gym: { absent_days: Number(v.absent_days || 10) } }),
      html`<p class="small muted c12">Balança: cadastre no produto o <b>código interno</b> igual ao código da balança e a unidade KG. Exemplo de etiqueta: 2 0123 01590 X = produto 0123, R$ 15,90 (ou 1,590 kg).</p>`);
    if (i === 10) {
      const ACTS = [['finish', 'Finalizar venda'], ['customer', 'Escolher cliente'], ['discount', 'Desconto'], ['free', 'Item avulso'], ['exchange', 'Troca'], ['clear', 'Limpar carrinho'], ['quote', 'Salvar orçamento'], ['max', 'Tela cheia']];
      const KEYS = [['', 'Sem atalho'], ...Array.from({ length: 12 }, (_, k) => ['F' + (k + 1), 'F' + (k + 1)])];
      const sc = { finish: 'F2', customer: 'F3', discount: 'F4', free: 'F6', exchange: 'F7', clear: 'F8', quote: 'F9', max: 'F10', ...(s.pdv?.shortcuts || {}) };
      sectionForm(body, [{ type: 'section', label: '🧮 Fechamento de caixa' }, { name: 'blind_close', label: 'Fechamento cego: o operador conta o dinheiro sem ver quanto deveria ter. Só o gerente vê a diferença (e recebe um aviso).', type: 'checkbox' },
        { type: 'section', label: '⌨️ Teclas de atalho do PDV' }, ...ACTS.map(([k, l]) => ({ name: 'k_' + k, label: l, type: 'select', empty: false, options: KEYS, col: 3 }))],
        { blind_close: !!s.pdv?.blind_close, ...Object.fromEntries(ACTS.map(([k]) => ['k_' + k, sc[k]])) },
        (v) => {
          const shortcuts = Object.fromEntries(ACTS.map(([k]) => [k, v['k_' + k] || '']));
          const used = Object.values(shortcuts).filter(Boolean); const dup = used.find((x, n) => used.indexOf(x) !== n);
          if (dup) throw new Error(`A tecla ${dup} está em duas funções. Escolha teclas diferentes.`);
          return { pdv: { blind_close: !!v.blind_close, shortcuts } };
        },
        html`<p class="small muted c12">Os atalhos valem em todos os caixas da loja. Dica: deixe F5 livre (no navegador ele recarrega a página). O leitor de código de barras faz 1 bip curto quando acha o produto e 3 toques graves (e vibra no celular) quando não acha.</p>`);
    }
  });
}

// ---------------- SUPORTE (chamados da loja) ----------------
const TKS = { open: ['Aguardando suporte', 'amber'], answered: ['Respondido', 'green'], waiting: ['Aguardando você', 'red'], closed: ['Fechado', 'gray'] };
async function storeTicket(id) {
  const t = await GET('/store/support/tickets/' + id);
  const m = modal({ title: `Chamado #${t.id} · ${t.subject}`, size: 'lg', footer: true, body: html`<div class="row space small" style="margin-bottom:10px"><span class="muted">Aberto em ${fmt.dt(t.created_at)}</span><span class="badge ${TKS[t.status][1]}">${TKS[t.status][0]}</span></div>
    <div class="tk-thread">${t.messages.map((x) => html`<div class="tk-msg ${x.from_admin ? 'adm' : 'cli'}"><div class="tk-meta"><b>${x.author || ''}</b> · ${fmt.dt(x.created_at)}</div><div class="tk-body">${x.body}</div></div>`)}</div>
    <form class="form" id="rp"><label class="f c12">${t.status === 'closed' ? 'Reabrir com uma nova mensagem' : 'Sua mensagem'}<textarea name="body" rows="3"></textarea></label></form>` });
  mount(m.footer, html`${t.status !== 'closed' ? html`<button class="btn ghost" id="cl">Marcar como resolvido</button>` : ''}<div class="grow"></div><button class="btn green" id="sd">Enviar</button>`);
  $('#sd', m.footer).onclick = () => guard(async () => { const b = $('#rp textarea', m.body).value.trim(); if (!b) return toast('Escreva a mensagem', 'err'); await POST(`/store/support/tickets/${t.id}/messages`, { body: b }); m.close(); toast('Mensagem enviada ao suporte', 'ok'); renderRoute(); });
  const cl = $('#cl', m.footer); if (cl) cl.onclick = () => guard(async () => { await POST(`/store/support/tickets/${t.id}/close`); m.close(); toast('Chamado encerrado. Obrigado!', 'ok'); renderRoute(); });
}
// /loja/suporte: ver pages.js
