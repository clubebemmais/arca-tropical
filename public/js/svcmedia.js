'use strict';
/* Fotos e videos de antes e depois do servico, na ordem de servico e na ficha do veiculo, aparelho ou pet. */

const SM_STAGE = { before: ['📷', 'Antes do serviço'], after: ['✨', 'Depois do serviço'] };

/** Diminui a foto no aparelho antes de enviar (mais rapido no 4G e ocupa menos espaco). */
function smShrink(file, max = 1600) {
  return new Promise((res) => {
    if (!/^image\//.test(file.type)) return res(file);
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => res(b && b.size < file.size ? b : file), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); res(file); };
    img.src = url;
  });
}

/** Envia com barra de progresso (videos podem demorar no celular). */
function smUpload(orderId, stage, blob, onProgress) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/store/service-orders/${orderId}/media?stage=${stage}`);
    x.withCredentials = true;
    x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    x.timeout = 10 * 60000;
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { /* sem corpo */ } if (x.status >= 200 && x.status < 300) res(j); else rej(new Error(j.error || (x.status === 413 ? 'Arquivo muito grande' : 'Não foi possível enviar'))); };
    x.onerror = () => rej(new Error('Sem conexão com o servidor'));
    x.ontimeout = () => rej(new Error('O envio demorou demais. Tente um vídeo mais curto ou uma rede Wi-Fi.'));
    x.send(blob);
  });
}

function smThumb(m, extra = '') {
  return m.kind === 'video'
    ? html`<button type="button" class="sm-th vid" data-mid="${m.id}" title="${m.caption || 'Vídeo'}"><video src="${m.url}#t=0.5" preload="metadata" muted playsinline></video><span class="pl">▶</span>${raw(extra)}</button>`
    : html`<button type="button" class="sm-th" data-mid="${m.id}" title="${m.caption || 'Foto'}"><img src="${m.url}" alt="" loading="lazy">${raw(extra)}</button>`;
}

/** Visualizador em tela cheia, com setas e apagar. */
function smViewer(list, startId, { onDelete } = {}) {
  let i = Math.max(0, list.findIndex((m) => Number(m.id) === Number(startId)));
  const bg = document.createElement('div'); bg.className = 'sm-view';
  document.body.appendChild(bg);
  const close = () => { bg.remove(); document.removeEventListener('keydown', key); };
  const draw = () => {
    const m = list[i]; if (!m) return close();
    const st = SM_STAGE[m.stage] || ['', ''];
    bg.innerHTML = toHtml(html`<div class="sm-vtop"><span>${st[0]} ${st[1]}${m.order_number ? ` · OS nº ${m.order_number}` : ''} · ${fmt.dt(m.created_at)}${m.user_name ? ' · ' + m.user_name : ''}</span>
      <span class="grow"></span><a class="iconbtn" href="${m.url}" download title="Baixar">⬇</a>${onDelete ? html`<button class="iconbtn" data-del title="Apagar">🗑</button>` : ''}<button class="iconbtn" data-x title="Fechar">✕</button></div>
      <div class="sm-vbody">${list.length > 1 ? html`<button class="sm-nav p" data-p aria-label="Anterior">‹</button>` : ''}
      ${m.kind === 'video' ? html`<video src="${m.url}" controls autoplay playsinline></video>` : html`<img src="${m.url}" alt="">`}
      ${list.length > 1 ? html`<button class="sm-nav n" data-n aria-label="Próxima">›</button>` : ''}</div>
      <div class="sm-vfoot">${m.caption || ''} <span class="muted">${i + 1} de ${list.length}</span></div>`);
    bg.querySelector('[data-x]').onclick = close;
    const p = bg.querySelector('[data-p]'); if (p) p.onclick = () => { i = (i - 1 + list.length) % list.length; draw(); };
    const n = bg.querySelector('[data-n]'); if (n) n.onclick = () => { i = (i + 1) % list.length; draw(); };
    const d = bg.querySelector('[data-del]'); if (d) d.onclick = () => guard(async () => {
      if (!(await confirmBox(`Apagar ${m.kind === 'video' ? 'este vídeo' : 'esta foto'}?`))) return;
      await DEL('/store/service-media/' + m.id); toast('Apagado', 'ok');
      list.splice(i, 1); onDelete(m); if (!list.length) return close(); if (i >= list.length) i = list.length - 1; draw();
    });
  };
  const key = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') bg.querySelector('[data-p]')?.click(); if (e.key === 'ArrowRight') bg.querySelector('[data-n]')?.click(); };
  document.addEventListener('keydown', key);
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.classList.contains('sm-vbody')) close(); });
  // deslizar o dedo para os lados troca a foto
  let sx = null; bg.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  bg.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 60) bg.querySelector(dx > 0 ? '[data-p]' : '[data-n]')?.click(); }, { passive: true });
  draw();
}

/** Bloco "Fotos e videos" dentro da ordem de servico aberta. */
async function soMediaBlock(el, o) {
  if (!el) return;
  let d = await GET(`/store/service-orders/${o.id}/media`);
  const canAdd = can('sales.create') && writable();
  const draw = () => {
    const by = (s) => d.items.filter((m) => m.stage === s);
    mount(el, html`<div class="sec row" style="gap:8px;align-items:center"><span class="grow">📸 Fotos e vídeos do serviço</span>
        ${d.items.length ? html`<button type="button" class="btn ghost sm" id="smsend">📤 Enviar ao cliente</button>` : ''}</div>
      <div class="sm-cols">${['before', 'after'].map((s) => html`<div class="sm-col"><div class="sm-h">${SM_STAGE[s][0]} ${SM_STAGE[s][1]} <span class="badge gray">${by(s).length}</span></div>
        <div class="sm-grid">${by(s).map((m) => smThumb(m))}
          ${canAdd ? html`<label class="sm-add" title="Tirar foto, gravar vídeo ou escolher da galeria"><input type="file" accept="image/*,video/*" multiple data-stage="${s}" hidden><span>＋</span><small>Foto ou vídeo</small></label>` : ''}</div>
        ${!by(s).length && !canAdd ? html`<p class="small muted">Nada enviado.</p>` : ''}</div>`)}</div>
      <div id="smprog"></div>`);
    $$('[data-mid]', el).forEach((b) => b.onclick = () => smViewer(d.items.slice(), b.dataset.mid, { onDelete: canAdd ? (m) => { d.items = d.items.filter((x) => x.id !== m.id); draw(); } : null }));
    $$('input[data-stage]', el).forEach((inp) => inp.onchange = () => send(inp.dataset.stage, [...inp.files]));
    const sb = $('#smsend', el); if (sb) sb.onclick = () => guard(async () => {
      const r = await POST(`/store/service-orders/${o.id}/media-link`, {});
      const url = r.url.startsWith('http') ? r.url : location.origin + r.url;
      const store = App.state.me.company?.trade_name || '';
      const txt = `Olá, ${firstName(r.customer_name || '')}! Aqui é da ${store}. Veja as fotos e vídeos de antes e depois do serviço da OS nº ${r.number}: ${url}`;
      if (r.phone) openWa(r.phone, txt); else sbCopy(url, 'Link copiado. Cole na conversa com o cliente.');
    });
  };
  const send = async (stage, files) => {
    const prog = $('#smprog', el);
    for (const [n, f] of files.entries()) {
      const isVid = /^video\//.test(f.type);
      if (isVid && f.size > 40 * 1024 * 1024) { toast(`${f.name}: vídeo muito grande (máx. 40 MB). Grave um vídeo de até 1 minuto.`, 'err'); continue; }
      const label = `${isVid ? 'Vídeo' : 'Foto'} ${files.length > 1 ? `${n + 1} de ${files.length}` : ''}`;
      mount(prog, html`<div class="sm-prog"><span>Enviando ${label}…</span><div><i style="width:0%"></i></div></div>`);
      try {
        const blob = await smShrink(f);
        const m = await smUpload(o.id, stage, blob, (p) => { const bar = $('.sm-prog i', prog); if (bar) bar.style.width = Math.round(p * 100) + '%'; });
        d.items.push(m);
      } catch (e) { toast(`${f.name || label}: ${e.message}`, 'err'); }
    }
    mount(prog, ''); draw(); toast('Enviado', 'ok');
  };
  draw();
}

/** Galeria na ficha do veiculo, aparelho ou pet (todas as ordens de servico dele). */
async function assetMediaBlock(el, assetId) {
  if (!el) return;
  const list = await GET(`/store/assets/${assetId}/media`).catch(() => []);
  if (!list.length) { mount(el, ''); return; }
  const orders = [...new Map(list.map((m) => [m.order_id, m])).values()].sort((a, b) => b.order_id - a.order_id);
  mount(el, html`<div class="sec">📸 Fotos e vídeos (${list.length})</div>
    ${orders.map((x) => html`<div class="sm-os"><small class="muted">OS nº ${x.order_number} · ${x.order_title || ''}</small>
      <div class="sm-grid">${list.filter((m) => m.order_id === x.order_id).map((m) => smThumb(m, `<em class="${m.stage}">${m.stage === 'before' ? 'antes' : 'depois'}</em>`))}</div></div>`)}`);
  $$('[data-mid]', el).forEach((b) => b.onclick = () => smViewer(list, b.dataset.mid));
}
