/* Aplicativo: notificacoes no celular, entrar com digital/rosto, instalar o app, Minha conta e conferencia rapida por codigo de barras. */
'use strict';

const apB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const apUnB64 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
const apDevice = () => { const u = navigator.userAgent; const os = /iPhone|iPad/.test(u) ? 'iPhone/iPad' : /Android/.test(u) ? 'Android' : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'Linux'; const br = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : 'Navegador'; return `${br} · ${os}`; };
const apUaLabel = (u = '') => { const os = /iPhone|iPad/.test(u) ? 'iPhone/iPad' : /Android/.test(u) ? 'Android' : /Mac OS/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : 'Aparelho'; const br = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : 'Navegador'; return `${br} · ${os}`; };
const apIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const apStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

// ---------------- Entrar com digital / rosto ----------------
async function apPasskeyLogin() {
  if (!window.PublicKeyCredential) throw new Error('Este aparelho não aceita entrar com digital');
  const o = await POST('/auth/passkey/options');
  let c;
  try { c = await navigator.credentials.get({ publicKey: { challenge: apUnB64(o.challenge), rpId: o.rpId, userVerification: 'required', timeout: o.timeout } }); }
  catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'Cancelado. Tente de novo ou entre com e-mail e senha.' : 'Não foi possível usar a digital neste aparelho'); }
  return POST('/auth/passkey/login', { id: c.id, response: { clientDataJSON: apB64(c.response.clientDataJSON), authenticatorData: apB64(c.response.authenticatorData), signature: apB64(c.response.signature), userHandle: c.response.userHandle ? apB64(c.response.userHandle) : null } });
}
async function apPasskeyRegister() {
  const o = await POST('/auth/passkey/register-options');
  let c;
  try {
    c = await navigator.credentials.create({ publicKey: { ...o, challenge: apUnB64(o.challenge), user: { ...o.user, id: apUnB64(o.user.id) }, excludeCredentials: o.excludeCredentials.map((x) => ({ ...x, id: apUnB64(x.id) })) } });
  } catch (e) { throw new Error(e?.name === 'InvalidStateError' ? 'Este aparelho já está cadastrado' : e?.name === 'NotAllowedError' ? 'Cancelado' : 'Este aparelho não conseguiu cadastrar a digital'); }
  await POST('/auth/passkey/register', { id: c.id, device: apDevice(), transports: c.response.getTransports?.() || [], response: { clientDataJSON: apB64(c.response.clientDataJSON), attestationObject: apB64(c.response.attestationObject) } });
}

// ---------------- Notificacoes no celular ----------------
const AppPush = {
  supported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; },
  async sub() { const r = await navigator.serviceWorker.ready; return r.pushManager.getSubscription(); },
  async status() { if (!this.supported()) return 'unsupported'; if (Notification.permission === 'denied') return 'denied'; return (await this.sub()) ? 'on' : 'off'; },
  async enable() {
    if (!this.supported()) throw new Error(apIOS() && !apStandalone() ? 'No iPhone, primeiro instale o app: toque em Compartilhar → "Adicionar à Tela de Início" e abra pelo ícone.' : 'Este navegador não recebe notificações');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Permissão negada. Libere as notificações do site nas configurações do navegador.');
    const reg = await navigator.serviceWorker.ready;
    const { key } = await GET('/auth/push/key');
    let s = await reg.pushManager.getSubscription();
    if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: apUnB64(key) });
    const j = s.toJSON();
    await POST('/auth/push/subscribe', { endpoint: j.endpoint, keys: j.keys, device: apDevice() });
  },
  async disable() { const s = await this.sub(); if (s) { await POST('/auth/push/unsubscribe', { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); } },
};

// Convite discreto para ligar as notificacoes (uma vez por aparelho)
async function apPromptBanner() {
  const me = App.state.me; if (!me || me.impersonation || !AppPush.supported()) return;
  if (Notification.permission !== 'default' || localStorage.getItem('arca_push_ask')) return;
  if (!['/loja', '/master', '/revenda', '/contador'].includes(currentRoute().path)) return;
  const c = $('.content'); if (!c || $('.ap-ask', c)) return;
  const b = document.createElement('div'); b.className = 'banner info ap-ask';
  mount(b, html`🔔 <b>Receba os avisos neste aparelho</b> (mensagens da equipe, pedidos, faturas, estoque baixo), mesmo com o app fechado. <button class="btn green sm" id="apy">Ativar</button> <button class="linkbtn" id="apn">Agora não</button>`);
  c.prepend(b);
  $('#apn', b).onclick = () => { localStorage.setItem('arca_push_ask', 'no'); b.remove(); };
  $('#apy', b).onclick = () => guard(async () => { localStorage.setItem('arca_push_ask', 'yes'); await AppPush.enable(); b.remove(); toast('Notificações ativadas neste aparelho', 'ok'); POST('/auth/push/test').catch(() => {}); });
}

// ---------------- Instalar o app ----------------
let apInstallEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); apInstallEvt = e; });

// ---------------- Minha conta ----------------
route('/minha-conta', async () => {
  const page = layout('Minha conta');
  const me = App.state.me.user;
  const [keys, devices, ps] = await Promise.all([GET('/auth/passkeys'), GET('/auth/push/devices'), AppPush.status(), App.state.me.company && !App.state.me.impersonation ? Store.settings().catch(() => null) : null]);
  const PS = { on: ['Ativadas neste aparelho', 'green'], off: ['Desligadas neste aparelho', 'gray'], denied: ['Bloqueadas no navegador', 'red'], unsupported: ['Este navegador não suporta', 'gray'] };
  mount(page, html`<div class="grid2">
    ${App.state.me.company && !App.state.me.impersonation && typeof bizCard === 'function' ? bizCard() : ''}
    <div class="card"><h3>🔔 Notificações no celular</h3><p class="small muted">Avisos de mensagens da equipe, pedidos do catálogo, faturas, chamados e estoque baixo chegam no aparelho mesmo com o app fechado.</p>
      <p><span class="badge ${PS[ps][1]}">${PS[ps][0]}</span></p>
      ${ps === 'on' ? html`<button class="btn ghost" id="pt">Enviar um teste</button> <button class="btn ghost" id="poff">Desligar neste aparelho</button>` : ps === 'off' ? html`<button class="btn green" id="pon">Ativar neste aparelho</button>` : ps === 'denied' ? html`<p class="small">Libere as notificações deste site nas configurações do navegador e recarregue a página.</p>` : apIOS() && !apStandalone() ? html`<p class="small">No iPhone, primeiro instale o app (Compartilhar → <b>Adicionar à Tela de Início</b>) e abra pelo ícone.</p>` : ''}
      ${devices.length ? html`<h4 style="margin:14px 0 6px">Aparelhos que recebem</h4><ul class="ap-list">${devices.map((d) => html`<li>📱 ${d.device || 'Aparelho'} <span class="small muted">desde ${fmt.date(d.created_at)}${d.last_ok_at ? ` · último aviso ${fmt.dt(d.last_ok_at)}` : ''}</span></li>`)}</ul>` : ''}</div>
    <div class="card"><h3>👆 Entrar com digital ou rosto</h3><p class="small muted">Cadastre este aparelho e entre sem digitar a senha, usando a digital, o rosto ou o PIN do aparelho. Vale como verificação em duas etapas.</p>
      ${window.PublicKeyCredential ? html`<button class="btn green" id="pkadd">Cadastrar este aparelho</button>` : html`<p class="small">Este navegador não suporta.</p>`}
      ${keys.length ? html`<ul class="ap-list">${keys.map((k) => html`<li>🔐 ${k.device || 'Aparelho'} <span class="small muted">cadastrado em ${fmt.date(k.created_at)}${k.last_used_at ? ` · último uso ${fmt.dt(k.last_used_at)}` : ''}</span> <button class="linkbtn" data-pkdel="${k.id}">remover</button></li>`)}</ul>` : ''}</div>
    <div class="card"><h3>🎓 Tour rápido</h3><p class="small muted">Reveja em 1 minuto onde fica cada coisa: menu, vendas, produtos, avisos e a sua conta.</p><button class="btn green" id="wltour">Fazer o tour de novo</button> <button class="btn ghost" id="wlhello">Ver as boas-vindas</button></div>
    <div class="card"><h3>📲 Instalar o app</h3>${apStandalone() ? html`<p><span class="badge green">O app já está instalado neste aparelho</span></p>` : html`<p class="small muted">Instale o ARCA na tela inicial: abre em tela cheia, tem atalhos (segure o ícone) e recebe notificações.</p>
      ${apIOS() ? html`<ol class="small"><li>Toque em <b>Compartilhar</b> (quadrado com seta) no Safari.</li><li>Escolha <b>Adicionar à Tela de Início</b>.</li><li>Abra pelo ícone ARCA PRO.</li></ol>` : html`<button class="btn green" id="inst">Instalar agora</button><p class="small muted">Se o botão não abrir, use o menu do navegador → <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</p>`}`}</div>
    ${App.state.me.company && ['owner', 'manager'].includes(me.role) ? html`<div class="card"><h3>📊 Resumo do dia</h3><p class="small muted">Todo dia, no horário escolhido, chega no sino e no celular: total vendido, lucro, ticket médio, mais vendido e comparação com a semana passada.</p>
      <form class="row" id="dsf" style="gap:8px;align-items:center"><label class="row" style="gap:6px"><input type="checkbox" name="en" ${(Store.cfg().daily_summary?.enabled ?? true) ? raw('checked') : ''}> Receber</label> às <select name="h">${[17, 18, 19, 20, 21, 22, 23].map((h) => html`<option value="${h}" ${Number(Store.cfg().daily_summary?.hour ?? 20) === h ? raw('selected') : ''}>${h}h</option>`)}</select><button class="btn ghost sm">Salvar</button></form></div>` : ''}
    <div class="card"><h3>💻 Aparelhos conectados</h3><p class="small muted">Se não reconhecer algum, encerre e troque a senha.</p><div id="apss"></div></div>
    <div class="card"><h3>🔑 Acesso</h3><p><b>${me.name}</b><br><span class="muted">${me.email}</span></p><p>Verificação em duas etapas: ${me.totp_enabled ? html`<span class="badge green">ativada</span>` : html`<span class="badge gray">desligada</span> <a href="#/ativar-2fa">ativar</a>`}</p><a class="btn ghost" href="#/trocar-senha">Trocar senha</a></div></div>`);
  GET('/auth/sessions').then((ss) => { const box = $('#apss'); if (!box) return; mount(box, html`<ul class="ap-list">${ss.map((x) => html`<li>${x.current ? '🟢' : '⚪'} ${apUaLabel(x.user_agent)} <span class="small muted">· ${x.ip || ''} · último uso ${fmt.dt(x.last_seen_at)}${x.current ? ' · este aparelho' : ''}</span> ${x.current ? '' : html`<button class="linkbtn" data-ss="${x.id}">encerrar</button>`}</li>`)}</ul>`);
    $$('[data-ss]', box).forEach((b) => b.onclick = () => guard(async () => { await DEL('/auth/sessions/' + b.dataset.ss); toast('Sessão encerrada', 'ok'); renderRoute(); })); }).catch(() => {});
  const dsf = $('#dsf'); if (dsf) dsf.onsubmit = (e) => { e.preventDefault(); guard(async () => { await PUT('/store/settings', { daily_summary: { enabled: dsf.en.checked, hour: Number(dsf.h.value) } }); await Store.settings(true); toast('Salvo', 'ok'); }); };
  if (typeof bizCardBind === 'function') bizCardBind(page);
  const on = $('#pon'); if (on) on.onclick = () => guard(async () => { await AppPush.enable(); await POST('/auth/push/test'); toast('Notificações ativadas', 'ok'); renderRoute(); });
  const off = $('#poff'); if (off) off.onclick = () => guard(async () => { await AppPush.disable(); toast('Notificações desligadas neste aparelho', 'ok'); renderRoute(); });
  const pt = $('#pt'); if (pt) pt.onclick = () => guard(async () => { const r = await POST('/auth/push/test'); toast(r.sent ? 'Teste enviado. Deve chegar em alguns segundos.' : 'Nenhum aparelho recebeu. Desligue e ative de novo.', r.sent ? 'ok' : 'err'); });
  const pa = $('#pkadd'); if (pa) pa.onclick = () => guard(async () => { await apPasskeyRegister(); toast('Pronto! Da próxima vez, toque em "Entrar com digital ou rosto".', 'ok'); renderRoute(); });
  $$('[data-pkdel]').forEach((b) => b.onclick = () => guard(async () => { if (await confirmBox('Remover este aparelho? Ele deixa de entrar com a digital.')) { await DEL('/auth/passkeys/' + b.dataset.pkdel); renderRoute(); } }));
  const ins = $('#inst'); if (ins) ins.onclick = async () => { if (!apInstallEvt) return toast('Use o menu do navegador → Instalar app', 'err'); apInstallEvt.prompt(); await apInstallEvt.userChoice; apInstallEvt = null; renderRoute(); };
  const wt = $('#wltour'); if (wt) wt.onclick = () => { go(homeFor(App.state.me)); setTimeout(() => Welcome.tour(), 1200); };
  const wh = $('#wlhello'); if (wh) wh.onclick = () => Welcome.open();
}, { auth: true });

// ---------------- Conferencia rapida: bipar varios produtos seguidos ----------------
function apQuickCount(products, branches) {
  const byCode = new Map(); for (const p of products) { if (p.barcode) byCode.set(String(p.barcode), p); if (p.sku) byCode.set(String(p.sku), p); }
  const counts = new Map(); const unknown = new Map();
  let stream = null, reader = null, raf = 0, stop = false, lastCode = '', lastAt = 0;
  const m = modal({ title: '🔁 Conferência rápida', size: 'lg', footer: true, body: html`<div class="ap-qc"><div><div class="scan-box"><video playsinline muted></video><div class="scan-line"></div></div>
      <form id="qcm" class="row" style="gap:6px;margin-top:8px"><input name="code" placeholder="ou digite o código e Enter" autocomplete="off"><button class="btn ghost sm">+1</button></form>
      <p class="small muted">Aponte para cada produto. Cada leitura soma 1. Ajuste a quantidade na lista se precisar.</p></div><div><div id="qcl"></div></div></div>` });
  const beep = (ok) => { try { const ctx = new (window.AudioContext || window.webkitAudioContext)(); const o = ctx.createOscillator(); const g = ctx.createGain(); o.connect(g); g.connect(ctx.destination); o.frequency.value = ok ? 1200 : 300; g.gain.value = 0.06; o.start(); o.stop(ctx.currentTime + (ok ? 0.08 : 0.25)); setTimeout(() => ctx.close(), 400); } catch { /* sem audio */ } };
  const draw = () => {
    const rows = [...counts.entries()].map(([id, q]) => ({ p: products.find((x) => x.id === id), q }));
    mount($('#qcl', m.body), html`<div class="row space"><b>${rows.length} produto(s) · ${fmt.num(rows.reduce((t, r) => t + r.q, 0))} unidade(s)</b></div>
      ${rows.length ? html`<div class="ap-qcl">${rows.map((r) => html`<div><span class="grow">${r.p.name}<small class="muted"> · sistema: ${fmt.num(r.p.stock ?? r.p.quantity ?? 0)}</small></span><input type="number" min="0" step="any" value="${r.q}" data-qq="${r.p.id}"></div>`)}</div>` : html`<div class="empty small">Nenhum produto lido ainda.</div>`}
      ${unknown.size ? html`<p class="small ptneg">Códigos sem produto: ${[...unknown.keys()].join(', ')}</p>` : ''}`);
    $$('[data-qq]', m.body).forEach((i) => i.onchange = () => { const v = Number(i.value); if (v > 0) counts.set(Number(i.dataset.qq), v); else counts.delete(Number(i.dataset.qq)); draw(); });
  };
  const hit = (code) => {
    const now = Date.now(); if (code === lastCode && now - lastAt < 1300) return; lastCode = code; lastAt = now;
    const p = byCode.get(String(code));
    if (!p) { unknown.set(code, 1); beep(false); draw(); return; }
    counts.set(p.id, (counts.get(p.id) || 0) + 1); beep(true); try { navigator.vibrate?.(40); } catch { /* ok */ } draw();
  };
  $('#qcm', m.body).onsubmit = (e) => { e.preventDefault(); const v = e.target.code.value.trim(); if (v) hit(v); e.target.code.value = ''; lastCode = ''; };
  const cleanup = () => { stop = true; cancelAnimationFrame(raf); try { reader?.reset(); } catch { /* ok */ } stream?.getTracks().forEach((t) => t.stop()); };
  new MutationObserver((_, ob) => { if (!document.body.contains(m.el)) { ob.disconnect(); cleanup(); } }).observe(document.body, { childList: true });
  mount(m.footer, html`${branches.length > 1 ? html`<select id="qcb">${branches.map((b) => html`<option value="${b.id}">${b.name}</option>`)}</select>` : ''}<div class="grow"></div><button class="btn ghost" data-close>Fechar</button><button class="btn green" id="qcgo">Lançar contagem</button>`);
  $('[data-close]', m.footer).onclick = m.close;
  $('#qcgo', m.footer).onclick = () => guard(async () => {
    if (!counts.size) throw new Error('Leia pelo menos um produto');
    if (!(await confirmBox(`Lançar a contagem de ${counts.size} produto(s)? O estoque desses produtos passa a ser a quantidade contada.`, { danger: false }))) return;
    const br = $('#qcb', m.footer)?.value || branches[0]?.id;
    for (const [id, q] of counts) await POST('/store/stock/movements', { product_id: id, branch_id: br ? Number(br) : undefined, kind: 'inventory', quantity: q, reference: 'Conferência rápida pelo celular' });
    toast(`Contagem lançada em ${counts.size} produto(s)`, 'ok'); m.close(); renderRoute();
  });
  draw();
  const video = $('video', m.body);
  (async () => {
    try {
      if ('BarcodeDetector' in window && ((await BarcodeDetector.getSupportedFormats?.()) || []).includes('ean_13')) {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        video.srcObject = stream; await video.play();
        const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'] });
        const tick = async () => { if (stop) return; try { const r = await det.detect(video); if (r[0]?.rawValue) hit(r[0].rawValue); } catch { /* quadro sem codigo */ } raf = requestAnimationFrame(tick); };
        tick(); return;
      }
      await loadZxing(); if (stop) return;
      reader = new ZXing.BrowserMultiFormatReader();
      await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, (res) => { if (res) hit(res.getText()); });
      stream = video.srcObject;
    } catch { $('.scan-box', m.body).innerHTML = '<div class="empty small">Câmera indisponível. Digite os códigos no campo abaixo.</div>'; }
  })();
}
