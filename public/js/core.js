/* ARCA TROPICAL SISTEMAS PRO - nucleo do frontend (sem build) */
'use strict';
const App = { state: { me: null, brand: null }, routes: [], charts: [] };

// ---------- HTML seguro ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toHtml = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(toHtml).join('') : v === false || v == null ? '' : esc(v));
function html(strings, ...vals) { return raw(strings.reduce((a, s, i) => a + s + (i < vals.length ? toHtml(vals[i]) : ''), '')); }
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
// Tela trocada enquanto a anterior ainda carregava: o elemento antigo nao existe mais e e ignorado
function mount(el, content) { if (!el) return el; el.innerHTML = toHtml(content); return el; }

// ---------- Formatadores ----------
const fmt = {
  money: (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })),
  num: (v, d) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: typeof d === 'number' ? d : 3 })),
  pct: (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%'),
  date: (v) => { if (!v) return '—'; const s = String(v); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; } return new Date(v).toLocaleDateString('pt-BR'); },
  dt: (v) => (v ? new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—'),
  bytes: (b) => { b = Number(b || 0); const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; } return b.toFixed(i ? 1 : 0) + ' ' + u[i]; },
};
const STATUS = {
  active: ['Ativo', 'green'], pending: ['Pendente', 'amber'], overdue: ['Em atraso', 'red'], suspended: ['Suspenso', 'red'], blocked: ['Bloqueado', 'red'],
  cancelled: ['Cancelado', 'gray'], ended: ['Encerrada', 'gray'], trial: ['Teste grátis', 'amber'], expiring: ['Próx. vencimento', 'amber'],
  confirmed: ['Confirmado', 'green'], refunded: ['Estornado', 'gray'], failed: ['Falhou', 'red'], fraud: ['Fraude', 'red'], split: ['Parcelada', 'blue'],
  available: ['Disponível', 'green'], paid: ['Pago', 'green'], reversed: ['Revertida', 'gray'], requested: ['Solicitado', 'amber'], approved: ['Aprovado', 'green'], rejected: ['Recusado', 'red'],
  completed: ['Concluída', 'green'], returned: ['Devolvida', 'gray'], open: ['Aberto', 'amber'], closed: ['Fechado', 'gray'], received: ['Recebido', 'green'],
  requested: ['Solicitado', 'amber'], in_progress: ['Em andamento', ''], declined: ['Recusado', 'red'],
  converted: ['Convertido', 'green'], ordered: ['Pedido', 'amber'], quote: ['Cotação', 'gray'], verified: ['Verificado', 'green'], running: ['Em execução', 'amber'], deleted: ['Excluído', 'gray'],
};
const badge = (s) => { const [t, c] = STATUS[s] || [s, '']; return html`<span class="badge ${c}">${t}</span>`; };
const ROLE_NAMES = { admin: 'Administrador', reseller: 'Revendedor', owner: 'Proprietário', manager: 'Gerente', cashier: 'Operador de caixa', stockist: 'Estoquista', finance: 'Financeiro', seller: 'Vendedor', accountant: 'Contador' };
const PAY_NAMES = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', transfer: 'Transferência', store_credit: 'Credário', balance: 'Saldo do cliente', exchange: 'Troca' };
const CASH_KINDS = { opening: 'Fundo de troco', sale: 'Vendas', supply: 'Suprimento', withdrawal: 'Sangria', cancel: 'Cancelamentos', closing: 'Fechamento' };
const PERM_NAMES = { 'sales.view': 'Visualizar vendas', 'sales.create': 'Realizar vendas', 'sales.discount': 'Aplicar descontos', 'sales.cancel': 'Cancelar vendas', 'finance.view': 'Consultar financeiro', 'products.edit': 'Alterar produtos', 'stock.view': 'Consultar estoque', 'staff.manage': 'Gerenciar funcionários', 'reports.view': 'Visualizar relatórios', 'hr.manage': 'Departamento pessoal e ponto' };
const CYCLES = { monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual' };
const localISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => localISO(new Date());
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return localISO(d); };

// ---------- API ----------
class ApiError extends Error { constructor(status, data) { super(data?.error || 'Erro ' + status); this.status = status; this.data = data; } }
async function api(method, path, body, opts = {}) {
  let res;
  // Nunca fica "carregando" para sempre: sem resposta em 30 s (envio de arquivo: 2 min), avisa e libera a tela
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const tm = ctl ? setTimeout(() => ctl.abort(), opts.raw ? 120000 : 30000) : 0;
  const t0 = Date.now();
  try {
    res = await fetch('/api' + path, {
      method, credentials: 'same-origin', signal: ctl?.signal,
      headers: body && !opts.raw ? { 'Content-Type': 'application/json' } : opts.raw ? { 'Content-Type': opts.type || 'application/octet-stream' } : {},
      body: opts.raw ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    const slow = e?.name === 'AbortError';
    // celular dormindo / aba em segundo plano nao e lentidao do servidor
    if (slow && typeof arcaDiag === 'function' && document.visibilityState === 'visible' && Date.now() - t0 < 60000) arcaDiag('timeout', method + ' ' + path);
    const err = new ApiError(0, { error: slow ? 'O servidor demorou para responder. Verifique a internet e tente de novo.' : 'Sem conexão com o servidor' }); err.network = true; throw err;
  } finally { clearTimeout(tm); }
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  const off = res.headers.get('X-Arca-Offline'); if (off) offlineBanner(off);
  if (!res.ok) {
    if (res.status === 401 && !opts.noRedirect && !path.startsWith('/auth/')) { App.state.me = null; go('/login'); }
    if (res.status === 403 && data?.details?.code === 'PASSWORD_CHANGE_REQUIRED') go('/trocar-senha');
    if (res.status === 403 && data?.details?.code === 'MFA_SETUP_REQUIRED') go('/ativar-2fa');
    throw new ApiError(res.status, data);
  }
  return data;
}
function offlineBanner(at) {
  let b = document.getElementById('offbar');
  if (!b) { b = document.createElement('div'); b.id = 'offbar'; b.className = 'offbar'; document.body.appendChild(b); window.addEventListener('online', () => { const x = document.getElementById('offbar'); if (x) x.remove(); }, { once: true }); }
  const d = new Date(at); b.textContent = `📴 Sem internet: mostrando os dados guardados neste aparelho${isNaN(d) ? '' : ` em ${d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`}. Vendas no PDV continuam e são enviadas depois.`;
}
function swClearApi() { try { navigator.serviceWorker?.controller?.postMessage({ type: 'clear-api' }); } catch { /* sem service worker */ } }
const GET = (p) => api('GET', p); const POST = (p, b) => api('POST', p, b || {}); const PUT = (p, b) => api('PUT', p, b); const DEL = (p) => api('DELETE', p);
function qs(obj) { const p = new URLSearchParams(); Object.entries(obj).forEach(([k, v]) => v != null && v !== '' && p.set(k, v)); const s = p.toString(); return s ? '?' + s : ''; }
function download(path) { window.location.href = '/api' + path; }

// ---------- Avisos ----------
function toast(msg, type = '') {
  const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), type === 'err' ? 6000 : 3500);
}
function fail(e) {
  const det = e?.data?.details;
  toast(e.message + (Array.isArray(det) && det.length ? ': ' + det.map((d) => `${d.field} ${d.message}`).join('; ') : ''), 'err');
}
async function guard(fn) { try { return await fn(); } catch (e) { fail(e); return undefined; } }

// ---------- Modal e formularios ----------
function modal({ title, body, footer, size = '' }) {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = toHtml(html`<div class="modal ${size}" role="dialog" aria-modal="true"><header><span>${title}</span><button class="iconbtn" data-close aria-label="Fechar">${icon('x')}</button></header><div class="body"></div>${footer ? html`<footer></footer>` : ''}</div>`);
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', k); } });
  const b = $('.body', bg); if (body) mount(b, body);
  return { el: bg, body: b, footer: $('footer', bg), close };
}

/* fields: [{name,label,type:text|number|money|email|password|date|select|textarea|checkbox|checks|section, options:[[v,l]], required, col:6, step, placeholder, help}] */
function fieldHtml(f, v) {
  if (f.type === 'section') return html`<div class="sec">${f.label}</div>`;
  const cls = f.col ? 'c' + f.col : '';
  const req = f.required ? raw(' required') : '';
  let input;
  if (f.type === 'select') input = html`<select name="${f.name}"${req}>${f.empty !== false ? html`<option value="">${f.empty || 'Selecione…'}</option>` : ''}${(f.options || []).map(([ov, ol]) => html`<option value="${ov}" ${String(ov) === String(v ?? '') ? raw('selected') : ''}>${ol}</option>`)}</select>`;
  else if (f.type === 'textarea') input = html`<textarea name="${f.name}" rows="3"${req}>${v ?? ''}</textarea>`;
  else if (f.type === 'checkbox') return html`<label class="${cls}" style="display:flex;gap:8px;align-items:center;font-size:.9rem"><input type="checkbox" name="${f.name}" ${v ? raw('checked') : ''}> ${f.label}</label>`;
  else if (f.type === 'checks') input = html`<div class="checks">${(f.options || []).map(([ov, ol]) => html`<label><input type="checkbox" name="${f.name}" value="${ov}" ${(v || []).includes(ov) ? raw('checked') : ''}> ${ol}</label>`)}</div>`;
  else {
    const type = f.type === 'money' ? 'number' : f.type || 'text';
    const step = f.type === 'money' ? '0.01' : f.step || (type === 'number' ? 'any' : '');
    input = html`<input name="${f.name}" type="${type}" ${step ? raw(`step="${step}"`) : ''} value="${v ?? ''}" placeholder="${f.placeholder || ''}" ${f.readonly ? raw('readonly') : ''}${req} ${f.min != null ? raw(`min="${f.min}"`) : ''} autocomplete="${f.autocomplete || 'off'}">`;
  }
  return html`<label class="f ${cls}">${f.label}${f.required ? ' *' : ''}${input}${f.help ? html`<span class="muted small" style="font-weight:400">${f.help}</span>` : ''}</label>`;
}
function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (!f.name || f.type === 'section') continue;
    if (f.type === 'checkbox') { out[f.name] = form.elements[f.name].checked; continue; }
    if (f.type === 'checks') { out[f.name] = $$(`input[name="${f.name}"]:checked`, form).map((i) => i.value); continue; }
    let v = form.elements[f.name].value.trim();
    if (v === '') { if (!f.keepEmpty) continue; }
    else if (f.type === 'number' || f.type === 'money') v = Number(v);
    out[f.name] = v;
  }
  return out;
}
function openForm({ title, fields, values = {}, submitLabel = 'Salvar', onSubmit, size = '', intro }) {
  return new Promise((resolve) => {
    const m = modal({ title, size, footer: true, body: html`${intro || ''}<form class="form" novalidate>${fields.map((f) => fieldHtml(f, values[f.name]))}</form>` });
    mount(m.footer, html`<button class="btn ghost" data-close>Cancelar</button><button class="btn green" data-submit>${submitLabel}</button>`);
    const form = $('form', m.body);
    const submit = async () => {
      for (const f of fields) if (f.required && f.type !== 'checks' && !form.elements[f.name].value.trim()) { toast(`Preencha: ${f.label}`, 'err'); form.elements[f.name].focus(); return; }
      const btn = $('[data-submit]', m.footer); btn.disabled = true;
      try { const r = await onSubmit(readForm(form, fields), form); m.close(); resolve(r); } catch (e) { fail(e); } finally { btn.disabled = false; }
    };
    $('[data-submit]', m.footer).onclick = submit;
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    setTimeout(() => form.querySelector('input,select,textarea')?.focus(), 50);
  });
}
function confirmBox(message, { typed, okLabel = 'Confirmar', danger = true } = {}) {
  return new Promise((resolve) => {
    const m = modal({ title: 'Confirmação', size: 'sm', footer: true, body: html`<p>${message}</p>${typed ? html`<label class="f">Digite <b>${typed}</b> para confirmar<input data-typed autocomplete="off"></label>` : ''}` });
    mount(m.footer, html`<button class="btn ghost" data-close>Cancelar</button><button class="btn ${danger ? 'danger' : 'green'}" data-ok>${okLabel}</button>`);
    $('[data-ok]', m.footer).onclick = () => {
      if (typed && $('[data-typed]', m.body).value.trim() !== typed) return toast(`Digite ${typed}`, 'err');
      m.close(); resolve(typed ? $('[data-typed]', m.body)?.value || typed : true);
    };
    m.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === m.el) resolve(false); });
  });
}
function showSecret(title, text) {
  const m = modal({ title, size: 'sm', body: html`<p>Anote ou envie ao usuário. Ela não será exibida novamente.</p><p><code class="secret">${text}</code></p><p class="muted small">O usuário deverá trocá-la no primeiro acesso.</p>` });
  m.el.classList.add('keep'); // permanece aberto mesmo se a página recarregar a lista
}

// ---------- Tabela ----------
/* columns: [{key,label,num,fmt:(v,row)=>html, sort:false}] actions:(row)=>[{label,cls,onClick,show}] */
function dataTable(container, { columns, rows, actions, search = true, empty = 'Nenhum registro encontrado.', toolbar, onRow, pageSize = 50 }) {
  let q = '', sortKey = null, dir = 1, shown = pageSize;
  const render = () => {
    let list = rows;
    if (q) { const n = q.toLowerCase(); list = list.filter((r) => columns.some((c) => String(r[c.key] ?? '').toLowerCase().includes(n))); }
    if (sortKey) list = [...list].sort((a, b) => { const x = a[sortKey], y = b[sortKey]; return (x == null ? -1 : y == null ? 1 : typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR')) * dir; });
    mount($('.tbody-wrap', container), list.length ? html`<div class="tablewrap"><table><thead><tr>${columns.map((c) => html`<th class="${c.num ? 'num' : ''}" data-k="${c.key}">${c.label}${sortKey === c.key ? (dir > 0 ? ' ▲' : ' ▼') : ''}</th>`)}${actions ? html`<th></th>` : ''}</tr></thead>
      <tbody>${list.slice(0, shown).map((r, i) => html`<tr data-i="${rows.indexOf(r)}" ${onRow ? raw('style="cursor:pointer"') : ''}>${columns.map((c) => html`<td class="${c.num ? 'num' : ''}">${c.fmt ? c.fmt(r[c.key], r) : r[c.key] ?? '—'}</td>`)}${actions ? html`<td class="right nowrap">${actions(r).filter((a) => a.show !== false).map((a, j) => html`<button class="btn sm ${a.cls || 'ghost'}" data-a="${j}">${a.label}</button> `)}</td>` : ''}</tr>`)}</tbody></table></div>
      <div class="dt-foot muted small"><span>${list.length > shown ? `Mostrando ${shown} de ${list.length} registro(s)` : `${list.length} registro(s)`}</span>${list.length > shown ? html`<button class="btn ghost sm" data-more>Mostrar mais ${Math.min(pageSize, list.length - shown)}</button><button class="btn ghost sm" data-all>Mostrar todos</button>` : ''}</div>` : html`<div class="empty">${empty}</div>`);
    const mo = $('[data-more]', container); if (mo) mo.onclick = () => { shown += pageSize; render(); };
    const al = $('[data-all]', container); if (al) al.onclick = () => { shown = list.length; render(); };
    $$('th[data-k]', container).forEach((th) => th.onclick = () => { const k = th.dataset.k; dir = sortKey === k ? -dir : 1; sortKey = k; render(); });
    $$('tbody tr', container).forEach((tr) => {
      const r = rows[tr.dataset.i];
      $$('[data-a]', tr).forEach((b) => b.onclick = (e) => { e.stopPropagation(); actions(r).filter((a) => a.show !== false)[b.dataset.a].onClick(r); });
      if (onRow) tr.onclick = () => onRow(r);
    });
  };
  mount(container, html`<div class="toolbar">${search ? html`<input type="search" placeholder="Filtrar…" aria-label="Filtrar">` : ''}<div class="grow"></div>${toolbar || ''}</div><div class="tbody-wrap"></div>`);
  const s = $('input[type=search]', container); if (s) s.oninput = () => { q = s.value; shown = pageSize; render(); };
  render();
  return { set rows(v) { rows = v; render(); } };
}

// ---------- KPIs e graficos ----------
const kpis = (list) => html`<div class="kpis">${list.map((k) => html`<div class="kpi ${k.cls || ''}"><div class="k">${k.k}</div><div class="v">${k.v}</div></div>`)}</div>`;
const COLORS = ['#13a36e', '#1d4373', '#5fb4e8', '#c98a0b', '#d64545', '#7a5af8', '#0b2545'];
function chart(canvas, type, labels, datasets, opts = {}) {
  if (!window.Chart || !canvas) return;
  const c = new Chart(canvas, {
    type, data: { labels, datasets: datasets.map((d, i) => ({ borderWidth: 2, tension: .3, pointRadius: 2, backgroundColor: type === 'line' ? COLORS[i] + '22' : type === 'doughnut' ? COLORS : COLORS[i], borderColor: type === 'doughnut' ? '#fff' : COLORS[i], fill: type === 'line', ...d })) },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: datasets.length > 1 || type === 'doughnut', position: 'bottom' } },
      scales: type === 'doughnut' ? {} : { y: { beginAtZero: true, ticks: { callback: opts.money ? (v) => 'R$ ' + Number(v).toLocaleString('pt-BR') : undefined } }, x: { grid: { display: false } } }, ...opts.options },
  });
  App.charts.push(c);
}
const chartCard = (id, title) => html`<div class="card"><h3>${title}</h3><div class="chartbox"><canvas id="${id}"></canvas></div></div>`;

// ---------- Icones (SVG em linha) ----------
const ICONS = {
  home: 'M3 11l9-8 9 8v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z', calendar: 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18', book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5', bulb: 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z', calc: 'M5 2h14a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM8 6h8v4H8zM8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01', clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2', idcard: 'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 16c.6-1.8 2-3 4-3s3.4 1.2 4 3M15 9h4M15 13h4', building: 'M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M8 7h4M8 11h4M8 15h4M2 21h20',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  handshake: 'M11 17l2 2a1.5 1.5 0 0 0 2-2M14 14l2.5 2.5a1.5 1.5 0 0 0 2-2L15 11M3 11l6-6 4 2 3-1 5 5-3 3M3 11l4 4 3-1',
  layers: 'M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5', repeat: 'M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
  card: 'M2 5h20v14H2zM2 10h20', percent: 'M19 5 5 19M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  wallet: 'M20 7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15V7M16 14h.01', chart: 'M3 3v18h18M7 15l4-4 3 3 6-6',
  db: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 9h.1a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 2z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
  cart: 'M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0', box: 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12',
  boxes: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z', receipt: 'M4 2v20l3-2 3 2 3-2 3 2 3-2 1 1V2l-1 1-3-2-3 2-3-2-3 2-3-2zM8 8h8M8 12h8M8 16h5',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', truck: 'M1 3h15v13H1zM16 8h4l3 3v5h-7M5.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18.5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  bag: 'M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18', money: 'M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8', star: 'M12 2l3 7 7 .6-5.3 4.6 1.6 7.1L12 17.8 5.7 21.3l1.6-7.1L2 9.6 9 9z',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7', trophy: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3',
  apps: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6M14 17h6', target: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8zM7 7h.01', clipboard: 'M9 2h6v4H9zM16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M8 12h8M8 16h5',
  coin: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM15 8.5c-.6-.9-1.7-1.5-3-1.5-1.9 0-3 1-3 2.3 0 3 6 1.7 6 4.7 0 1.3-1.2 2.5-3 2.5-1.4 0-2.6-.6-3.2-1.6M12 5.5v1.5M12 17v1.5', trend: 'M3 17l6-6 4 4 8-8M15 7h6v6', funnel: 'M3 4h18l-7 8v6l-4 2v-8z', megaphone: 'M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15.5 8.5a5 5 0 0 1 0 7M18.4 5.6a9 9 0 0 1 0 12.8', pulse: 'M3 12h4l3-8 4 16 3-8h4',
  menu: 'M3 6h18M3 12h18M3 18h18', x: 'M18 6 6 18M6 6l12 12', logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9', plus: 'M12 5v14M5 12h14',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12zM8 11h.01M12 11h.01M16 11h.01',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35', heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z', scale: 'M12 3v18M5 7h14M5 7l-3 7a4 4 0 0 0 6 0L5 7zM19 7l-3 7a4 4 0 0 0 6 0l-3-7M8 21h8', sparkle: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3', upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12', bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
};
const icon = (n) => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><path d="${ICONS[n] || ICONS.home}"/></svg>`);

// ---------- Roteador ----------
function route(path, render, opt = {}) { App.routes.push({ path, render, ...opt }); }
function go(path) { if (location.hash !== '#' + path) location.hash = '#' + path; else renderRoute(); }
function currentRoute() {
  const h = location.hash.slice(1) || '/';
  const [path, q] = h.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(q || '')) };
}
async function loadMe() {
  try { const r = await api('GET', '/auth/me', null, { noRedirect: true }); App.state.me = r; return r; } catch { App.state.me = null; return null; }
}
function homeFor(me) {
  if (!me) return '/login';
  return { admin: '/master', reseller: '/revenda', accountant: '/contador' }[me.user.role] || '/loja';
}
async function renderRoute() {
  const seq = App.renderSeq = (App.renderSeq || 0) + 1;
  App.charts.forEach((c) => c.destroy()); App.charts = [];
  $$('.modal-bg:not(.keep)').forEach((m) => m.remove());
  document.onkeydown = null;
  const { path, query } = currentRoute();
  let r = App.routes.find((x) => x.path === path) || App.routes.find((x) => x.path.endsWith('/*') && path.startsWith(x.path.slice(0, -1)));
  if (path === '/app') { const me = App.state.me || (await loadMe()); return go(homeFor(me)); }
  if (!r) r = App.routes.find((x) => x.path === '/');
  if (r.auth) {
    const me = App.state.me || (await loadMe());
    if (!me) return go('/login');
    if (me.user.must_change_password && path !== '/trocar-senha') return go('/trocar-senha');
    if ((me.user.mfa_setup_required ?? (me.user.role === 'admin' && !me.user.totp_enabled)) && !['/trocar-senha', '/ativar-2fa'].includes(path)) return go('/ativar-2fa');
    if (r.roles && !r.roles.includes(me.user.role)) return go(homeFor(me));
    if (r.can && !r.can(me)) return go(homeFor(me));
    await loadChartLib();
  }
  // se a pessoa ja foi para outra tela, erros da tela anterior (que terminou de carregar depois) sao ignorados
  try { await r.render(query); } catch (e) { if (seq !== App.renderSeq) return; if (!(e instanceof ApiError && e.status === 401)) { console.error(e); fail(e); } }
}

// ---------- Layout autenticado ----------
function can(perm) { const u = App.state.me?.user; return u && (u.role === 'owner' || (u.permissions || []).includes(perm)); }
function hasModule(m) { return (App.state.me?.company?.modules || []).includes(m); }
// Perfis da equipe administrativa: menus liberados (espelha src/lib/adminAccess.js)
const ADMIN_MENU = {
  support: ['/master', '/master/equipe', '/master/tarefas', '/master/uso', '/master/atendimento', '/master/empresas', '/master/saude-clientes', '/master/usuarios', '/master/suporte', '/master/sugestoes', '/master/novidades', '/master/comunicados', '/master/site'],
  finance: ['/master', '/master/equipe', '/master/tarefas', '/master/previsao', '/master/nfse', '/master/empresas', '/master/saude-clientes', '/master/assinaturas', '/master/pagamentos', '/master/conciliacao', '/master/comissoes', '/master/saques', '/master/cobranca', '/master/credito', '/master/metricas'],
  sales: ['/master', '/master/equipe', '/master/tarefas', '/master/uso', '/master/campanhas', '/master/atendimento', '/master/empresas', '/master/saude-clientes', '/master/revendedores', '/master/planos', '/master/leads', '/master/metricas', '/master/comunicados', '/master/site'],
};
const ADMIN_PROFILES = { full: 'Acesso total', support: 'Suporte', finance: 'Financeiro', sales: 'Comercial' };
function menuFor(me) {
  const role = me.user.role;
  if (role === 'admin') { const ADM = [
    ['/master', 'Dashboard', 'home'], ['/master/empresas', 'Empresas e clientes', 'building'], ['/master/saude-clientes', 'Saúde dos clientes', 'heart'], ['/master/equipe', 'Chat da equipe', 'chat'], ['/master/atendimento', 'Atendimento do site', 'megaphone'], ['/master/usuarios', 'Usuários', 'users'], ['/master/revendedores', 'Revendedores e contadores', 'handshake'], ['/master/campanhas', 'Campanhas de revenda', 'trophy'],
    ['/master/planos', 'Planos e cupons', 'layers'], ['/master/assinaturas', 'Assinaturas', 'repeat'], ['/master/pagamentos', 'Faturas', 'card'], ['/master/conciliacao', 'Conciliação financeira', 'scale'], ['/master/comissoes', 'Comissões', 'percent'],
    ['/master/saques', 'Saques', 'wallet'], ['/master/sugestoes', 'Sugestões dos clientes', 'bulb'], ['/master/relatorios', 'Relatórios', 'chart'], ['/master/backup', 'Central de Backup', 'db'], ['/master/configuracoes', 'Configurações', 'gear'],
    ['/master/aplicativos', 'Loja de aplicativos', 'apps'], ['/master/auditoria', 'Auditoria', 'shield'], ['/master/suporte', 'Suporte e chamados', 'help'],
    ['/master/tarefas', 'Tarefas da equipe', 'clipboard'], ['/master/metricas', 'Métricas do SaaS', 'trend'], ['/master/ramos', 'Clientes por ramo', 'layers'], ['/master/previsao', 'Previsão do próximo mês', 'calendar'], ['/master/uso', 'Uso por função', 'chart'], ['/master/leads', 'Leads e funil', 'funnel'], ['/master/cobranca', 'Cobrança', 'bell'], ['/master/credito', 'Crédito para lojistas', 'coin'], ['/master/comunicados', 'Comunicados', 'megaphone'], ['/master/novidades', 'Novidades do sistema', 'sparkle'], ['/master/site', 'Site: blog, depoimentos e status', 'file'], ['/master/nfse', 'NFS-e das mensalidades', 'file'], ['/master/seguranca', 'Segurança', 'shield'], ['/master/saude', 'Saúde do sistema', 'pulse'],
  ]; const allow = ADMIN_MENU[me.user.admin_profile]; return allow ? ADM.filter(([h]) => allow.includes(h)) : ADM; }
  if (role === 'accountant') return [
    ['/contador', 'Meus clientes', 'building'], ['/contador/perfil', 'Meu cadastro', 'user'], ['/revenda/indicacoes', 'Indicar lojas', 'link'], ['/revenda/minha-pagina', 'Minha página', 'link'],
    ['/revenda/campanhas', 'Campanhas e prêmios', 'trophy'], ['/revenda/comissoes', 'Comissões', 'percent'], ['/revenda/extrato', 'Extrato e previsão', 'trend'], ['/revenda/saques', 'Saques', 'wallet'], ['/revenda/treinamento', 'Treinamento', 'book'], ['/revenda/contrato', 'Termo de parceria', 'file'],
  ];
  if (role === 'reseller') return [
    ['/revenda', 'Dashboard', 'home'], ['/revenda/cadastro', 'Meu cadastro', 'user'], ['/revenda/clientes', 'Clientes', 'building'], ['/revenda/indicacoes', 'Indicações e propostas', 'link'],
    ['/revenda/demonstracoes', 'Demonstração para cliente', 'apps'], ['/revenda/minha-pagina', 'Minha página', 'link'], ['/revenda/materiais', 'Kit de vendas', 'megaphone'],
    ['/revenda/contatos', 'Contatos e negociações', 'funnel'], ['/revenda/agenda', 'Agenda de implantação', 'calendar'], ['/revenda/campanhas', 'Campanhas e prêmios', 'trophy'],
    ['/revenda/assinaturas', 'Assinaturas', 'repeat'], ['/revenda/comissoes', 'Comissões', 'percent'], ['/revenda/extrato', 'Extrato e previsão', 'trend'], ['/revenda/saques', 'Saques', 'wallet'],
    ['/revenda/ranking', 'Ranking', 'trophy'], ['/revenda/treinamento', 'Treinamento', 'book'], ['/revenda/contrato', 'Termo de parceria', 'file'], ['/revenda/configuracoes', 'Configurações', 'gear'],
  ];
  return dailyMenu(storeMenu(me));
}
/** Todas as telas da loja que a pessoa pode abrir (permissoes, plano e ramo). */
function storeMenu(me) {
  const storeItems = [
    ['/loja', 'Início', 'home'], ['/loja/equipe', 'Chat da equipe', 'chat'], can('sales.create') && ['/loja/pdv', 'Vender (PDV)', 'cart'], ['/loja/produtos', 'Produtos', 'box'],
    can('stock.view') && ['/loja/estoque', 'Estoque', 'boxes'], can('stock.view') && ['/loja/balanco', 'Balanço de estoque', 'clipboard'], can('sales.view') && ['/loja/vendas', 'Vendas', 'receipt'], can('sales.create') && ['/loja/orcamentos', 'Orçamentos', 'clipboard'], ['/loja/servicos', 'Serviços e agenda', 'calendar'], ['/loja/fichas', 'Veículos, aparelhos e pets', 'idcard'], can('sales.create') && ['/loja/checkin', 'Check-in e frequência', 'clock'], can('sales.create') && ['/loja/cozinha', 'Tela da cozinha', 'clipboard'], can('sales.create') && ['/loja/comandas', 'Comandas e mesas', 'clipboard'], (['owner', 'manager', 'finance'].includes(me.user.role) || can('finance.view')) && ['/loja/mensalidades', 'Mensalidades', 'wallet'], ['/loja/catalogo', 'Catálogo online', 'tag'], ['owner', 'manager'].includes(me.user.role) && ['/loja/marketplaces', 'Mercado Livre e Shopee', 'bag'], ['/loja/clientes', 'Clientes', 'users'], (['owner', 'manager'].includes(me.user.role) || can('sales.create')) && ['/loja/atendimento', 'Atendimento ao cliente', 'chat'], ['/loja/metas', 'Metas e comissões', 'target'],
    hasModule('suppliers') && ['/loja/fornecedores', 'Fornecedores', 'truck'], hasModule('purchases') && ['/loja/compras', 'Compras', 'bag'],
    hasModule('finance') && can('finance.view') && ['/loja/contas', 'Contas a pagar e receber', 'wallet'], hasModule('finance') && can('finance.view') && ['/loja/financeiro', 'Financeiro', 'money'], ['/loja/relatorios', 'Relatórios', 'chart'], ['owner', 'manager', 'finance'].includes(me.user.role) && ['/loja/assistente', 'Assistente', 'sparkle'], ['owner', 'manager', 'finance'].includes(me.user.role) && ['/loja/satisfacao', 'Satisfação dos clientes', 'star'], ['owner', 'manager', 'finance'].includes(me.user.role) && ['/loja/resumo', 'Resumo do mês', 'trend'],
    can('staff.manage') && ['/loja/funcionarios', 'Funcionários', 'user'], can('hr.manage') && ['/loja/dp', 'Departamento pessoal', 'idcard'], ['/loja/ponto', 'Meu ponto', 'clock'], ['owner', 'manager', 'finance'].includes(me.user.role) && ['/loja/fiscal', 'Nota fiscal', 'file'], ['owner', 'manager', 'finance'].includes(me.user.role) && ['/loja/credito', 'Crédito para o negócio', 'coin'], (['owner', 'manager', 'finance'].includes(me.user.role) || can('finance.view')) && ['/loja/contabilidade', 'Contabilidade', 'calc'], ['owner', 'manager', 'finance'].includes(me.user.role) && ['/loja/conexoes', 'Integrações', 'link'], ['/loja/aplicativos', 'Loja de aplicativos', 'apps'], ['/loja/ramo', 'Ramo do negócio', 'layers'], ['/loja/configuracoes', 'Configurações', 'gear'],
    me.user.role === 'owner' && ['/loja/assinatura', 'Assinatura e faturas', 'card'], ['/loja/treinamentos', 'Treinamentos e e-book', 'book'], ['/loja/novidades', 'Novidades do sistema', 'sparkle'], ['/loja/sugestoes', 'Sugestões de melhoria', 'bulb'], ['/loja/suporte', 'Suporte', 'help'],
  ].filter(Boolean);
  return typeof bizMenu === 'function' ? bizMenu(storeItems) : storeItems;
}
function layout(title, body) {
  const me = App.state.me;
  const { path } = currentRoute();
  const brand = (App.state.brand?.brand_name || 'ARCA TROPICAL').replace(/\s+SISTEMAS PRO$/i, '');
  const collapsed = localStorage.getItem('arca_collapsed') === '1';
  const menu = menuFor(me);
  // tela fora do menu curto da loja: destaca "Mais funções"
  const activeHref = !menu.some(([h]) => h === path) && path.startsWith('/loja') ? MENU_MORE : path;
  const app = $('#app');
  const co = me.company;
  let banner = '';
  if (co && ['overdue'].includes(co.subscription_status)) banner = html`<div class="banner warn">Assinatura em atraso. Regularize para evitar a suspensão do acesso.</div>`;
  if (co && (['suspended', 'pending', 'cancelled', 'ended'].includes(co.subscription_status) || co.status === 'suspended'))
    banner = html`<div class="banner err">Acesso em <b>modo somente leitura</b>: seus dados estão preservados e podem ser consultados e exportados. ${me.user.role === 'owner' ? html`<a href="#/loja/assinatura">Ver assinatura</a>` : ''}</div>`;
  if (co?.is_demo) {
    const h = Math.max(0, Math.round((new Date(co.demo_expires_at) - Date.now()) / 3600000));
    banner = html`<div class="banner demo">🎈 Esta é uma <b>loja de demonstração</b> com dados fictícios. Explore à vontade: ela é apagada automaticamente em ${h <= 1 ? 'menos de 1 hora' : `${h} horas`}. <a class="btn green sm" href="#/cadastro${co.demo_ref ? `?ref=${encodeURIComponent(co.demo_ref)}` : ''}">Criar minha conta grátis</a></div>`;
  }
  if (me.impersonation) banner = html`<div class="banner imp">👁️ <b>Modo suporte</b> – você está vendo o painel de <b>${co?.trade_name || me.user.name}</b> como o cliente vê, <b>somente leitura</b>. <button class="btn sm" id="impEnd">Sair do modo suporte</button></div>${banner}`;
  mount(app, html`<div class="shell ${collapsed ? 'collapsed' : ''}">
    <aside class="sidebar"><div class="brand"><img src="${App.state.brand?.logo_url || '/img/logo.svg'}" alt=""><span>${brand}<small>SISTEMAS PRO</small></span></div>
      <nav>${menu.map(([href, label, ic]) => html`<a href="#${href}" class="${activeHref === href ? 'active' : ''}" title="${label}">${icon(ic)}<span class="label">${label}</span></a>`)}</nav>
      <a class="foot" href="#/minha-conta" title="Minha conta: notificações, digital e senha">${me.user.name}<br><span style="color:#7fe0b8">${ROLE_NAMES[me.user.role]}</span>${co ? html`<br>${co.trade_name}` : ''}<br><span class="small" style="color:#9fb4cf">⚙ Minha conta</span></a></aside>
    <div class="scrim"></div>
    <div class="main"><div class="topbar"><button class="iconbtn" id="tg" aria-label="Menu">${icon('menu')}</button><div class="title">${title}</div>
      <span class="sync on hidden" id="netstate"></span>
      ${me.user.role === 'admin' && !me.impersonation ? html`<button class="ax-sbtn" id="axs" title="Buscar (Ctrl+K)">${icon('search')}<span>Buscar cliente, fatura, chamado…</span><kbd>Ctrl K</kbd></button>` : ''}
      ${co && me.user.role !== 'admin' && !me.impersonation ? html`<button class="iconbtn nt-bell" id="spbell" title="Avisos" aria-label="Avisos">${icon('bell')}<span class="nt-badge" hidden></span></button>` : ''}
      ${me.user.role === 'admin' && !me.impersonation ? html`<button class="iconbtn nt-bell" id="ntbell" title="Avisos" aria-label="Avisos">${icon('bell')}<span class="nt-badge" hidden></span></button>` : ''}
      <button class="iconbtn" id="logout" title="Sair" aria-label="Sair">${icon('logout')}</button></div>
      <div class="content">${banner}<div id="page">${body || ''}</div></div></div></div>`);
  const shell = $('.shell');
  $('#tg').onclick = () => {
    if (window.innerWidth <= 900) shell.classList.toggle('mobile-open');
    else { shell.classList.toggle('collapsed'); localStorage.setItem('arca_collapsed', shell.classList.contains('collapsed') ? '1' : '0'); }
  };
  $('.scrim').onclick = () => shell.classList.remove('mobile-open');
  $$('.sidebar nav a').forEach((a) => a.addEventListener('click', () => shell.classList.remove('mobile-open')));
  $('#logout').onclick = async () => { const r = await guard(() => POST('/auth/logout')); if (window.AdminAlerts) AdminAlerts.stop(); swClearApi(); if (typeof StoreBell !== 'undefined') StoreBell.stop(); if (typeof TeamChatBadge !== 'undefined') TeamChatBadge.stop(); App.state.me = null; if (r?.impersonation_ended) return go(sessionStorage.getItem('arca_imp_back') || '/master'); go('/login'); };
  const ie = $('#impEnd'); if (ie) ie.onclick = () => guard(async () => { await POST('/auth/impersonation/end'); App.state.me = null; go(sessionStorage.getItem('arca_imp_back') || '/master/empresas'); });
  if (co && !co.is_demo && !me.impersonation) showAnnouncements();
  document.title = `${title} · ${brand}`;
  if (window.AdminAlerts && me.user.role === 'admin') AdminAlerts.mount(path);
  if (typeof StoreBell !== 'undefined' && $('#spbell')) StoreBell.mount();
  if (typeof TeamChatBadge !== 'undefined') { TeamChatBadge.start(); TeamChatBadge.tick(); }
  if (typeof apPromptBanner === 'function') setTimeout(() => apPromptBanner().catch(() => {}), 1500);
  if (typeof Welcome !== 'undefined') Welcome.maybe(me);
  const axs = $('#axs'); if (axs && typeof AxSearch !== 'undefined') axs.onclick = () => AxSearch.open();
  return $('#page');
}
// Comunicados da plataforma para as lojas (fechados ficam ocultos neste aparelho)
async function showAnnouncements() {
  try {
    if (!App.state.ann || App.state.ann.at < Date.now() - 600000) App.state.ann = { at: Date.now(), list: await api('GET', '/store/announcements', null, { noRedirect: true }) };
    const list = App.state.ann.list.filter((a) => !localStorage.getItem('arca_ann_' + a.id));
    const page = $('#page'); if (!page || !list.length) return;
    const box = document.createElement('div'); box.className = 'ann-box';
    mount(box, list.map((a) => html`<div class="ann ${a.level}" data-ann="${a.id}"><span class="ic">${a.level === 'warning' ? '⚠️' : a.level === 'success' ? '🎉' : '📣'}</span><div class="grow"><b>${a.title}</b><div>${a.body}</div>${a.link_url ? html`<a href="${a.link_url}" target="_blank" rel="noopener">Saiba mais →</a>` : ''}</div><button class="iconbtn" data-annx="${a.id}" title="Fechar">${icon('x')}</button></div>`));
    page.before(box);
    $$('[data-annx]', box).forEach((b) => b.onclick = () => { localStorage.setItem('arca_ann_' + b.dataset.annx, '1'); b.closest('.ann').remove(); });
  } catch { /* sem comunicados */ }
}
function tabs(container, list, onPick, start = 0) {
  if (!container) return;
  mount(container, html`<div class="tabs">${list.map((t, i) => html`<button data-t="${i}" class="${i === start ? 'on' : ''}">${t}</button>`)}</div><div class="tabbody"></div>`);
  const body = $('.tabbody', container);
  $$('.tabs button', container).forEach((b) => b.onclick = () => { $$('.tabs button', container).forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(Number(b.dataset.t), body); });
  onPick(start, body);
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-print]')) window.print(); });
function qrSvg(text, size = 4) {
  if (!window.qrcode) return '';
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return raw(q.createSvgTag(size, 8));
}

// ---------- Preco efetivo (mesma regra do servidor: src/lib/pricing.js) ----------
function promoActive(p, day = today()) {
  if (p.promo_price == null || p.promo_price === '') return false;
  if (p.promo_start && day < String(p.promo_start).slice(0, 10)) return false;
  if (p.promo_end && day > String(p.promo_end).slice(0, 10)) return false;
  return true;
}
function productUnitPrice(p, qty = 1) {
  let price = Number(p.price), rule = 'normal';
  if (promoActive(p)) { price = Number(p.promo_price); rule = 'promo'; }
  if (p.wholesale_price != null && p.wholesale_min_qty != null && Number(qty) >= Number(p.wholesale_min_qty) && Number(p.wholesale_price) < price) { price = Number(p.wholesale_price); rule = 'wholesale'; }
  return { price: Math.round(price * 100) / 100, rule };
}

// ---------- Leitor de codigo de barras pela camera ----------
let zxingLoading = null;
let chartLoading = null;
/** Biblioteca de graficos: carregada so nas telas do sistema (a pagina inicial fica mais leve). */
function loadChartLib() {
  if (window.Chart) return Promise.resolve();
  if (!chartLoading) chartLoading = new Promise((ok) => { const sc = document.createElement('script'); sc.src = '/vendor/chart.umd.min.js'; sc.onload = ok; sc.onerror = () => { chartLoading = null; ok(); }; setTimeout(ok, 8000); document.head.appendChild(sc); });
  return chartLoading;
}
function loadZxing() {
  if (window.ZXing) return Promise.resolve();
  if (!zxingLoading) zxingLoading = new Promise((ok, ko) => { const sc = document.createElement('script'); sc.src = '/vendor/zxing.min.js'; sc.onload = ok; sc.onerror = () => { zxingLoading = null; ko(new Error('Não foi possível carregar o leitor')); }; document.head.appendChild(sc); });
  return zxingLoading;
}
/** Abre a camera e devolve o codigo lido (ou null se a pessoa fechar). */
function scanBarcode(title = 'Aponte a câmera para o código de barras') {
  return new Promise((resolve) => {
    if (!navigator.mediaDevices?.getUserMedia) { toast('Este aparelho ou navegador não libera a câmera para o site', 'err'); resolve(null); return; }
    const m = modal({ title: '📷 Ler código de barras', size: 'sm', body: html`<div class="scan-box"><video playsinline muted></video><div class="scan-line"></div></div><p class="small muted" style="text-align:center;margin:10px 0 0">${title}</p>` });
    const video = $('video', m.body);
    let stream = null, done = false, reader = null, raf = 0;
    const finish = (code) => {
      if (done) return; done = true;
      cancelAnimationFrame(raf);
      try { reader?.reset(); } catch { /* ok */ }
      stream?.getTracks().forEach((t) => t.stop());
      if (document.body.contains(m.el)) m.close();
      if (code) { try { navigator.vibrate?.(80); } catch { /* ok */ } }
      resolve(code || null);
    };
    new MutationObserver((_, ob) => { if (!document.body.contains(m.el)) { ob.disconnect(); finish(null); } }).observe(document.body, { childList: true });
    (async () => {
      try {
        if ('BarcodeDetector' in window) {
          const formats = (await BarcodeDetector.getSupportedFormats?.()) || [];
          if (formats.includes('ean_13')) {
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
            video.srcObject = stream; await video.play();
            const det = new BarcodeDetector({ formats: formats.filter((f) => ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'].includes(f)) });
            const tick = async () => { if (done) return; try { const r = await det.detect(video); if (r[0]?.rawValue) return finish(r[0].rawValue); } catch { /* quadro sem codigo */ } raf = requestAnimationFrame(tick); };
            tick(); return;
          }
        }
        await loadZxing();
        if (done) return;
        reader = new ZXing.BrowserMultiFormatReader();
        await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, (res) => { if (res) finish(res.getText()); });
        stream = video.srcObject;
      } catch (e) {
        toast(e && e.name === 'NotAllowedError' ? 'Permissão da câmera negada. Libere a câmera nas configurações do navegador.' : 'Não foi possível abrir a câmera', 'err');
        finish(null);
      }
    })();
  });
}

// ---------- Foto: reduz no aparelho antes de enviar ----------
async function resizeImage(file, max = 900, quality = 0.82) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Escolha um arquivo de imagem');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('Imagem inválida')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
    // WebP fica bem menor; navegadores que nao geram WebP recebem JPEG
    const webp = await new Promise((ok) => cv.toBlob(ok, 'image/webp', quality));
    if (webp && webp.type === 'image/webp') return webp;
    return await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', quality));
  } finally { URL.revokeObjectURL(url); }
}
