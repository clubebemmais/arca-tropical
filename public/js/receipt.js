'use strict';
/* Comprovante online da compra (/c/:token) com a pesquisa de satisfacao de 0 a 10. */
(function () {
  const el = document.getElementById('rc'); const token = el.dataset.token;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const qty = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  const PAY = { cash: 'Dinheiro', pix: 'Pix', debit: 'Cartão de débito', credit: 'Cartão de crédito', store_credit: 'Crediário', balance: 'Saldo/cashback', voucher: 'Vale', exchange: 'Troca', other: 'Outro' };
  const url = '/api/public/receipt/' + encodeURIComponent(token);
  const call = async (method, body) => {
    const r = await fetch(url + (method === 'POST' ? '/rate' : ''), { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Não foi possível carregar'); return j;
  };
  const thanks = (score) => '<div class="big">' + (score >= 9 ? '😍' : score >= 7 ? '🙂' : '🙏') + '</div><h2 style="text-align:center;margin:0">Obrigado pela avaliação!</h2><p class="muted" style="text-align:center">' +
    (score >= 9 ? 'Ficamos muito felizes. Volte sempre!' : score >= 7 ? 'Vamos continuar melhorando para você.' : 'Sentimos muito. A loja vai ler sua opinião para melhorar.') + '</p>';
  const survey = (r) => {
    const box = document.getElementById('sv'); if (!box) return;
    if (r.rated) { box.innerHTML = thanks(r.rated.score); return; }
    let score = null;
    box.innerHTML = '<h2 style="margin:0 0 4px">Como foi sua experiência?</h2><p class="muted" style="margin-top:0">De 0 a 10, quanto você recomendaria a ' + esc(r.store) + ' para um amigo?</p>' +
      '<div class="nps" style="display:grid;grid-template-columns:repeat(11,1fr);gap:4px">' + Array.from({ length: 11 }, (_, i) => '<button type="button" data-s="' + i + '" style="margin:0;padding:10px 0;font-size:15px;background:' + (i <= 6 ? '#fde5e5;color:#b42318' : i <= 8 ? '#fff4d6;color:#8a5a00' : '#dcf5ea;color:#0b7a50') + '">' + i + '</button>').join('') + '</div>' +
      '<div class="row" style="display:flex;justify-content:space-between;font-size:12px;color:#6b7a90;margin-top:4px"><span>Nada provável</span><span>Muito provável</span></div>' +
      '<div id="svc" style="display:none;margin-top:10px"><textarea id="svt" rows="3" maxlength="1000" style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #d5dde8;border-radius:10px;font:inherit" placeholder="Conte o que podemos melhorar (opcional)"></textarea><button id="svs">Enviar avaliação</button></div>';
    box.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => {
      score = Number(b.dataset.s);
      box.querySelectorAll('[data-s]').forEach((x) => { x.style.outline = x === b ? '3px solid #142033' : 'none'; });
      document.getElementById('svc').style.display = 'block';
      document.getElementById('svt').placeholder = score >= 9 ? 'O que você mais gostou? (opcional)' : 'Conte o que podemos melhorar (opcional)';
    });
    box.addEventListener('click', async (e) => {
      if (e.target.id !== 'svs' || score == null) return;
      const btn = e.target; btn.disabled = true; btn.textContent = 'Enviando…';
      try { await call('POST', { score, comment: document.getElementById('svt').value.trim() || null }); box.innerHTML = thanks(score); }
      catch (err) { btn.disabled = false; btn.textContent = 'Enviar avaliação'; box.insertAdjacentHTML('beforeend', '<p class="err">' + esc(err.message) + '</p>'); }
    });
  };
  call('GET').then((r) => {
    const d = new Date(r.date);
    el.innerHTML = '<h1 style="margin-bottom:2px">' + esc(r.store) + '</h1><p class="muted" style="margin-top:0">' + (r.cnpj ? 'CNPJ ' + esc(r.cnpj) + ' · ' : '') + 'Compra nº ' + r.number + ' · ' + d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + '</p>' +
      (r.status !== 'completed' ? '<p class="badge late" style="display:block;text-align:center">Esta venda foi cancelada ou devolvida.</p>' : '') +
      (r.customer ? '<p>Olá, <b>' + esc(r.customer) + '</b>! Obrigado pela compra. 💚</p>' : '<p>Obrigado pela compra! 💚</p>') +
      '<table style="width:100%;border-collapse:collapse;font-size:14px">' + r.items.map((i) => '<tr><td style="padding:6px 0;border-bottom:1px solid #eef2f6">' + qty(i.quantity) + '× ' + esc(i.name) + '</td><td style="text-align:right;border-bottom:1px solid #eef2f6">' + brl(i.total) + '</td></tr>').join('') +
      (r.discount > 0 ? '<tr><td style="padding:6px 0">Desconto</td><td style="text-align:right">−' + brl(r.discount) + '</td></tr>' : '') +
      '<tr><td style="padding:8px 0;font-weight:700;font-size:16px">Total</td><td style="text-align:right;font-weight:700;font-size:16px">' + brl(r.total) + '</td></tr></table>' +
      '<p class="muted" style="font-size:13px">' + r.payments.map((p) => esc(PAY[p.method] || p.method) + ' ' + brl(p.amount) + (p.installments > 1 ? ' (' + p.installments + 'x)' : '')).join(' · ') + (r.change > 0 ? ' · Troco ' + brl(r.change) : '') + '</p>' +
      '<p class="muted" style="font-size:12px;text-align:center">Documento sem valor fiscal</p>' +
      (r.survey_enabled ? '<div id="sv" style="margin-top:16px;padding-top:12px;border-top:1px solid #eef2f6"></div>' : '');
    if (r.survey_enabled) survey(r);
  }).catch((e) => { el.innerHTML = '<h1>Comprovante</h1><p class="muted">' + esc(e.message) + '</p>'; });
})();
