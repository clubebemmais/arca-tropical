/* Impressora termica direto do navegador (ESC/POS): Bluetooth (Web Bluetooth) e USB (WebUSB).
   Funciona no Chrome/Edge do Android, Windows, Mac e Linux. No iPhone o navegador nao permite: usa-se o "Imprimir" normal. */
'use strict';

const Thermal = {
  key: 'arca_thermal',
  cfg() { try { return { width: 58, charset: 'ascii', auto: false, type: '', name: '', copies: 1, ...JSON.parse(localStorage.getItem(this.key) || '{}') }; } catch { return { width: 58, charset: 'ascii', auto: false, type: '', name: '', copies: 1 }; } },
  save(c) { try { localStorage.setItem(this.key, JSON.stringify(c)); } catch { /* sem armazenamento */ } },
  can: () => ({ bluetooth: !!navigator.bluetooth, usb: !!navigator.usb }),
  dev: null, ch: null, usbOut: null,
  ready() { return !!(this.ch || (this.dev && this.usbOut)); },
  // servicos usados pelas impressoras termicas Bluetooth mais comuns (genericas 58/80 mm, Epson, Elgin, Knup, Goojprt…)
  SERVICES: ['000018f0-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455', '0000ff00-0000-1000-8000-00805f9b34fb', '0000ffe0-0000-1000-8000-00805f9b34fb', '0000fee7-0000-1000-8000-00805f9b34fb'],

  async connectBluetooth(device) {
    const d = device || await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: this.SERVICES });
    const gatt = await d.gatt.connect();
    let ch = null;
    for (const svc of await gatt.getPrimaryServices()) {
      for (const c of await svc.getCharacteristics()) { if (c.properties.write || c.properties.writeWithoutResponse) { ch = c; break; } }
      if (ch) break;
    }
    if (!ch) throw new Error('Esta impressora não aceitou a conexão. Confira se é uma impressora térmica Bluetooth (BLE) e se está ligada.');
    this.dev = d; this.ch = ch; this.usbOut = null;
    d.addEventListener?.('gattserverdisconnected', () => { this.ch = null; });
    const c = this.cfg(); c.type = 'bluetooth'; c.name = d.name || 'Impressora Bluetooth'; this.save(c);
    return c.name;
  },
  async connectUsb(device) {
    const d = device || await navigator.usb.requestDevice({ filters: [] });
    await d.open();
    if (d.configuration === null) await d.selectConfiguration(1);
    let out = null, iface = null;
    for (const i of d.configuration.interfaces) {
      for (const alt of i.alternates) {
        const ep = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
        if (ep && (alt.interfaceClass === 7 || !out)) { out = ep; iface = i.interfaceNumber; if (alt.interfaceClass === 7) break; }
      }
    }
    if (!out) throw new Error('Não encontrei a saída de impressão deste aparelho USB.');
    await d.claimInterface(iface);
    this.dev = d; this.usbOut = out.endpointNumber; this.ch = null;
    const c = this.cfg(); c.type = 'usb'; c.name = d.productName || 'Impressora USB'; this.save(c);
    return c.name;
  },
  /** Reconecta sem perguntar de novo, quando o navegador lembra da impressora autorizada. */
  async reconnect() {
    if (this.ready()) return true;
    const c = this.cfg();
    try {
      if (c.type === 'usb' && navigator.usb) { const [d] = await navigator.usb.getDevices(); if (d) { await this.connectUsb(d); return true; } }
      if (c.type === 'bluetooth' && navigator.bluetooth?.getDevices) { const ds = await navigator.bluetooth.getDevices(); const d = ds.find((x) => x.name === c.name) || ds[0]; if (d) { await this.connectBluetooth(d); return true; } }
    } catch { /* precisa conectar de novo pelo botao */ }
    return false;
  },
  async write(bytes) {
    if (this.ch) {
      for (let i = 0; i < bytes.length; i += 180) {
        const part = bytes.slice(i, i + 180);
        if (this.ch.properties.writeWithoutResponse && this.ch.writeValueWithoutResponse) await this.ch.writeValueWithoutResponse(part); else await this.ch.writeValue(part);
        await new Promise((r) => setTimeout(r, 15));
      }
      return;
    }
    if (this.dev && this.usbOut) { await this.dev.transferOut(this.usbOut, bytes); return; }
    throw new Error('Impressora não conectada');
  },
  async print(text) {
    if (!this.ready() && !(await this.reconnect())) throw new Error('Conecte a impressora térmica (botão 🖨️ no PDV).');
    const c = this.cfg();
    for (let k = 0; k < Math.max(1, Number(c.copies) || 1); k++) await this.write(escpos(text, c));
  },
};

// ---------- texto do cupom (puro: usado tambem nos testes) ----------
function thermalCols(width) { return Number(width) === 80 ? 48 : 32; }
function thermalStrip(s) { return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E\n]/g, ' '); }
const tPad = (a, b, n) => { a = String(a); b = String(b); const sp = n - a.length - b.length; return sp >= 1 ? a + ' '.repeat(sp) + b : a.slice(0, Math.max(0, n - b.length - 1)) + ' ' + b; };
const tCenter = (s, n) => { s = String(s).slice(0, n); return ' '.repeat(Math.floor((n - s.length) / 2)) + s; };
const tMoney = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const tNum = (v) => { const n = Number(v); return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace('.', ','); };
const tWrap = (s, n) => { const out = []; let line = ''; for (const w of String(s).split(/\s+/)) { if ((line + ' ' + w).trim().length > n) { if (line) out.push(line); line = w.slice(0, n); } else line = (line + ' ' + w).trim(); } if (line) out.push(line); return out; };
const T_PAY = { cash: 'Dinheiro', pix: 'Pix', debit: 'Debito', credit: 'Credito', transfer: 'Transferencia', store_credit: 'Crediario', balance: 'Saldo do cliente', exchange: 'Troca' };

/** Monta o cupom em linhas de texto, com marcas <B> (negrito), <C> (centro) e <BIG> (grande) no inicio da linha. */
function thermalReceipt(s, opt = {}) {
  const n = thermalCols(opt.width); const L = [];
  const ci = s.company_info || {};
  L.push('<C><BIG>' + s.company);
  if (ci.legal_name && ci.legal_name !== s.company) L.push('<C>' + ci.legal_name);
  if (ci.cnpj) L.push('<C>CNPJ ' + ci.cnpj);
  if (ci.address) tWrap(ci.address, n).forEach((x) => L.push('<C>' + x));
  if (ci.phone) L.push('<C>Tel. ' + ci.phone);
  L.push('-'.repeat(n));
  L.push(tPad(`Venda #${s.id}`, new Date(s.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }), n));
  L.push('-'.repeat(n));
  for (const i of s.items || []) {
    tWrap(i.name, n).forEach((x) => L.push(x));
    L.push(tPad(`  ${tNum(i.quantity)} x ${tMoney(i.unit_price)}${Number(i.discount) ? ' -' + tMoney(i.discount) : ''}`, tMoney(i.total), n));
    if (Number(i.returned_qty) > 0) L.push(`  devolvido: ${tNum(i.returned_qty)}`);
  }
  L.push('-'.repeat(n));
  L.push(tPad('Subtotal', tMoney(s.subtotal), n));
  if (Number(s.discount)) L.push(tPad('Descontos', '-' + tMoney(s.discount), n));
  L.push('<B>' + tPad('TOTAL', tMoney(s.total), n));
  for (const p of s.payments || []) L.push(tPad(`${T_PAY[p.method] || p.method}${p.installments > 1 ? ` ${p.installments}x` : ''}`, tMoney(p.amount), n));
  if (Number(s.change)) L.push(tPad('Troco', tMoney(s.change), n));
  if (Number(s.returned_total)) L.push(tPad('Devolvido', '-' + tMoney(s.returned_total), n));
  L.push('-'.repeat(n));
  if (s.customer) L.push('Cliente: ' + s.customer);
  L.push('Vendedor: ' + (s.seller || '-'));
  if (s.status && s.status !== 'completed') L.push('<C><B>' + ({ cancelled: 'VENDA CANCELADA', returned: 'VENDA DEVOLVIDA' }[s.status] || s.status.toUpperCase()));
  if (Number(s.cashback) > 0) L.push('<C>Cashback ganho: ' + tMoney(s.cashback));
  if (opt.footer) String(opt.footer).split('\n').forEach((x) => tWrap(x, n).forEach((y) => L.push('<C>' + y)));
  L.push('<C>Documento sem valor fiscal');
  return L.join('\n');
}

/** Converte o texto marcado em bytes ESC/POS. */
function escpos(text, c = {}) {
  const ESC = 0x1b, GS = 0x1d;
  const out = [ESC, 0x40]; // inicializa
  const cs = c.charset || 'ascii';
  if (cs === 'cp860') out.push(ESC, 0x74, 3); else if (cs === 'cp1252') out.push(ESC, 0x74, 16);
  const CP860 = { 'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ã': 0x84, 'à': 0x85, 'Á': 0x86, 'ç': 0x87, 'ê': 0x88, 'Ê': 0x89, 'è': 0x8a, 'Í': 0x8b, 'Ô': 0x8c, 'ì': 0x8d, 'Ã': 0x8e, 'Â': 0x8f, 'É': 0x90, 'À': 0x91, 'È': 0x92, 'ô': 0x93, 'õ': 0x94, 'ò': 0x95, 'Ú': 0x96, 'ù': 0x97, 'Ì': 0x98, 'Õ': 0x99, 'Ü': 0x9a, 'á': 0xa0, 'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'Ó': 0x9f, 'º': 0xa7, 'ª': 0xa6 };
  const enc = (str) => {
    const b = [];
    for (const ch of str) {
      const code = ch.charCodeAt(0);
      if (code < 0x80) b.push(code);
      else if (cs === 'cp860' && CP860[ch] != null) b.push(CP860[ch]);
      else if (cs === 'cp1252' && code <= 0xff) b.push(code);
      else { const a = thermalStrip(ch); b.push(a ? a.charCodeAt(0) : 0x3f); }
    }
    return b;
  };
  for (let line of String(text).split('\n')) {
    let center = false, bold = false, big = false;
    for (;;) {
      if (line.startsWith('<C>')) { center = true; line = line.slice(3); } else if (line.startsWith('<B>')) { bold = true; line = line.slice(3); } else if (line.startsWith('<BIG>')) { big = true; bold = true; line = line.slice(5); } else break;
    }
    if (cs === 'ascii') line = thermalStrip(line);
    out.push(ESC, 0x61, center ? 1 : 0, ESC, 0x45, bold ? 1 : 0, GS, 0x21, big ? 0x11 : 0x00);
    out.push(...enc(line), 0x0a);
  }
  out.push(ESC, 0x61, 0, ESC, 0x45, 0, GS, 0x21, 0, 0x0a, 0x0a, 0x0a, GS, 0x56, 0x42, 0x00); // avanca e corta
  return new Uint8Array(out);
}

/** Janela de configuracao da impressora deste aparelho. */
function thermalSetup(after) {
  const c = Thermal.cfg(); const can = Thermal.can();
  const m = modal({ title: '🖨️ Impressora térmica', size: 'sm', footer: true, body: html`
    ${!can.bluetooth && !can.usb ? html`<div class="banner err">Este navegador não conecta direto na impressora. Use o <b>Chrome</b> (Android, Windows, Mac ou Linux). No iPhone, use o botão Imprimir do comprovante (AirPrint) ou o aplicativo da impressora.</div>` : ''}
    <p class="small muted">A impressora fica ligada a <b>este aparelho</b>. ${Thermal.ready() ? html`Conectada: <b>${c.name}</b>.` : c.name ? html`Última usada: <b>${c.name}</b> (toque em Conectar se não imprimir).` : 'Nenhuma conectada ainda.'}</p>
    <div class="row wrap" style="gap:8px;margin-bottom:10px">${can.bluetooth ? html`<button class="btn" id="tpb">🔵 Conectar Bluetooth</button>` : ''}${can.usb ? html`<button class="btn" id="tpu">🔌 Conectar USB</button>` : ''}</div>
    <form class="form" id="tpf">
      <label class="f c6">Largura do papel<select name="width"><option value="58" ${Number(c.width) === 58 ? raw('selected') : ''}>58 mm</option><option value="80" ${Number(c.width) === 80 ? raw('selected') : ''}>80 mm</option></select></label>
      <label class="f c6">Acentos<select name="charset"><option value="ascii" ${c.charset === 'ascii' ? raw('selected') : ''}>Sem acentos (funciona em todas)</option><option value="cp860" ${c.charset === 'cp860' ? raw('selected') : ''}>Português (CP860)</option><option value="cp1252" ${c.charset === 'cp1252' ? raw('selected') : ''}>Windows-1252</option></select></label>
      <label class="f c6">Cópias<select name="copies">${[1, 2, 3].map((x) => html`<option value="${x}" ${Number(c.copies) === x ? raw('selected') : ''}>${x}</option>`)}</select></label>
      <label class="c6" style="display:flex;gap:8px;align-self:end"><input type="checkbox" name="auto" ${c.auto ? raw('checked') : ''}> Imprimir sozinho ao finalizar a venda</label>
    </form>
    <p class="small muted">Dica: na primeira vez, ligue a impressora e deixe o Bluetooth do celular ativo. Se os acentos saírem estranhos, escolha "Sem acentos".</p>` });
  mount(m.footer, html`<button class="btn ghost" id="tpt">Imprimir teste</button><div class="grow"></div><button class="btn green" id="tps">Salvar</button>`);
  const saveForm = () => { const f = $('#tpf', m.body); const n = { ...Thermal.cfg(), width: Number(f.width.value), charset: f.charset.value, copies: Number(f.copies.value), auto: f.auto.checked }; Thermal.save(n); return n; };
  const b = $('#tpb', m.body); if (b) b.onclick = () => guard(async () => { const name = await Thermal.connectBluetooth(); toast(`Impressora ${name} conectada`, 'ok'); m.close(); thermalSetup(after); });
  const u = $('#tpu', m.body); if (u) u.onclick = () => guard(async () => { const name = await Thermal.connectUsb(); toast(`Impressora ${name} conectada`, 'ok'); m.close(); thermalSetup(after); });
  $('#tps', m.footer).onclick = () => { saveForm(); m.close(); toast('Impressora configurada', 'ok'); after?.(); };
  $('#tpt', m.footer).onclick = () => guard(async () => {
    const c2 = saveForm(); const n = thermalCols(c2.width);
    await Thermal.print(['<C><BIG>ARCA PRO', '<C>Teste de impressão', '-'.repeat(n), tPad('Largura', `${c2.width} mm (${n} colunas)`, n), tPad('Acentos', 'ação, pão, café', n), '<B>' + tPad('TOTAL', 'R$ 1.234,56', n), '<C>Se saiu certo, está tudo pronto!'].join('\n'));
    toast('Teste enviado à impressora', 'ok');
  });
}

/** Imprime o comprovante da venda na termica (usado no PDV e na tela de vendas). */
async function thermalPrintSale(sale) {
  const c = Thermal.cfg();
  await Thermal.print(thermalReceipt(sale, { width: c.width, footer: (typeof Store !== 'undefined' && Store.cfg().receipt?.footer) || '' }));
}
if (typeof module !== 'undefined') module.exports = { thermalReceipt, escpos, thermalCols, thermalStrip };
