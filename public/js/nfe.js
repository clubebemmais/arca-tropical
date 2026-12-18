/* Importar nota fiscal de compra (XML da NF-e) */
'use strict';
async function nfeImport() {
  const prods = await GET('/store/products');
  const m = modal({ title: '📄 Importar nota fiscal de compra', size: 'lg', footer: true, body: html`<div id="nfb">
    <label class="ac-drop nf-drop" id="nfdrop"><input type="file" accept=".xml,text/xml,application/xml"><span>📄 <b>Escolha o XML da NF-e</b> ou arraste aqui<small>O arquivo .xml que o fornecedor envia por e-mail ou que você baixa no portal da nota. Nada é gravado antes da sua conferência.</small></span></label></div>` });
  mount(m.footer, html`<button class="btn ghost" data-close>Cancelar</button>`);
  $('[data-close]', m.footer).onclick = m.close;
  const drop = $('#nfdrop', m.body), inp = $('input', drop);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) read(e.dataTransfer.files[0]); };
  inp.onchange = () => inp.files[0] && read(inp.files[0]);
  async function read(file) {
    await guard(async () => {
      if (file.size > 5 * 1048576) throw new Error('Arquivo maior que 5 MB');
      const xml = await file.text();
      const r = await api('POST', '/store/purchases/nfe/preview', xml, { raw: true, type: 'text/xml' });
      review(xml, r);
    });
  }
  function review(xml, r) {
    const n = r.nfe;
    let margin = Number(localStorage.getItem('arca_nfe_margin') || 60);
    const st = r.items.map((it) => ({ n: it.n, product_id: it.match ? it.match.product_id : '', create: !it.match, name: it.name.replace(/\s+/g, ' ').trim(), factor: it.factor || 1, update_cost: true, skip: false, price: null }));
    const unitCost = (it, s) => it.cost_total / Math.max(0.001, it.qty * (Number(s.factor) || 1));
    const priceOf = (it, s) => (s.price != null ? s.price : Math.round(unitCost(it, s) * (1 + margin / 100) * 100) / 100);
    const pays = (n.duplicates || []).length ? n.duplicates.map((x) => ({ due_date: x.due_date, amount: x.amount, doc: x.number })) : [{ due_date: today(), amount: n.totals.total }];
    const draw = () => {
      mount($('#nfb', m.body), html`
        ${r.already_imported ? html`<div class="banner err">Esta nota já foi importada (compra nº ${r.already_imported}). Importar de novo duplicaria o estoque.</div>` : ''}
        ${r.dest_mismatch ? html`<div class="banner warn">O CNPJ do destinatário (${n.dest.document}) é diferente do CNPJ da sua empresa. Confira se a nota é mesmo da sua loja.</div>` : ''}
        ${n.authorized === false ? html`<div class="banner warn">O XML não traz a autorização da SEFAZ (protocolo). Confira a nota antes de importar.</div>` : ''}
        <div class="nf-head"><div><small>Fornecedor</small><b>${n.emitter.trade_name || n.emitter.name}</b><span>${n.emitter.document} ${r.supplier ? '· já cadastrado ✓' : '· será cadastrado'}</span></div>
          <div><small>Nota</small><b>nº ${n.number} · série ${n.series}</b><span>${fmt.dt(n.issued_at)}${n.authorized ? ' · autorizada ✓' : ''}</span></div>
          <div><small>Total da nota</small><b>${fmt.money(n.totals.total)}</b><span>${r.items.length} item(ns)${n.totals.freight ? ` · frete ${fmt.money(n.totals.freight)}` : ''}${n.totals.st ? ` · ST ${fmt.money(n.totals.st)}` : ''}${n.totals.ipi ? ` · IPI ${fmt.money(n.totals.ipi)}` : ''}</span></div></div>
        <div class="small muted nf-key">Chave ${n.key.replace(/(\d{4})/g, '$1 ').trim()}</div>
        <div class="row space" style="margin:12px 0 6px;flex-wrap:wrap;gap:8px"><h4 style="margin:0">Itens da nota</h4><label class="small">Margem para produtos novos <input type="number" id="nfmg" value="${margin}" min="0" max="1000" style="width:70px"> %</label></div>
        <div class="nf-items">${r.items.map((it, k) => { const s = st[k]; const uc = unitCost(it, s); return html`<div class="nf-it ${s.skip ? 'skip' : ''}">
          <div class="nf-it-top"><span class="nf-n">${it.n}</span><div class="grow"><b>${it.name}</b><div class="small muted">cód. ${it.code}${it.ean ? ` · EAN ${it.ean}` : ''}${it.ncm ? ` · NCM ${it.ncm}` : ''} · ${fmt.num(it.qty)} ${it.unit} × ${fmt.money(it.unit_price)}${it.lots.length ? ` · lote ${it.lots.map((l) => `${l.lot}${l.expires_on ? ' val. ' + fmt.date(l.expires_on) : ''}`).join(', ')}` : ''}</div></div>
            <div class="nf-cost"><small>custo total</small><b>${fmt.money(it.cost_total)}</b></div></div>
          <div class="nf-it-map">
            <label>Produto no ARCA<select data-k="${k}" data-f="product_id"><option value="">➕ Cadastrar como novo</option>${prods.map((p) => html`<option value="${p.id}" ${String(p.id) === String(s.product_id) ? raw('selected') : ''}>${p.name}${p.barcode ? ` · ${p.barcode}` : ''}</option>`)}</select>
              ${it.match ? html`<em>${{ supplier_code: 'reconhecido pelo código do fornecedor', barcode: 'encontrado pelo código de barras', name: 'encontrado pelo nome' }[it.match.by]}</em>` : ''}</label>
            ${!s.product_id ? html`<label>Nome do produto<input data-k="${k}" data-f="name" value="${s.name}"></label>` : ''}
            <label title="Quantas unidades vêm em cada ${it.unit}">Unid. por ${it.unit}<input type="number" min="1" step="any" data-k="${k}" data-f="factor" value="${s.factor}"></label>
            <div class="nf-calc"><small>entra no estoque</small><b>${fmt.num(it.qty * (Number(s.factor) || 1))} un</b><small>custo/un ${fmt.money(uc)}</small></div>
            ${!s.product_id ? html`<label>Preço de venda<input type="number" step="0.01" min="0" data-k="${k}" data-f="price" value="${priceOf(it, s).toFixed(2)}"></label>` : html`<label class="nf-chk"><input type="checkbox" data-k="${k}" data-f="update_cost" ${s.update_cost ? raw('checked') : ''}> Atualizar custo</label>`}
            <label class="nf-chk"><input type="checkbox" data-k="${k}" data-f="skip" ${s.skip ? raw('checked') : ''}> Não lançar</label></div></div>`; })}</div>
        <h4 style="margin:14px 0 6px">Contas a pagar ${(n.duplicates || []).length ? html`<small class="muted">(duplicatas da nota)</small>` : html`<small class="muted">(a nota não traz duplicatas: ajuste o vencimento)</small>`}</h4>
        <div class="nf-pays">${pays.map((p, i) => html`<div><span>${i + 1}</span><input type="date" data-p="${i}" data-pf="due_date" value="${p.due_date}"><input type="number" step="0.01" data-p="${i}" data-pf="amount" value="${p.amount}"><button class="iconbtn" data-pd="${i}" title="Remover">✕</button></div>`)}
          <button class="btn ghost sm" id="nfpa">＋ parcela</button><span class="small muted">soma ${fmt.money(pays.reduce((t, p) => t + Number(p.amount || 0), 0))}${Math.abs(pays.reduce((t, p) => t + Number(p.amount || 0), 0) - n.totals.total) > 0.05 ? ' · diferente do total da nota' : ''}</span></div>
        <p class="small muted">Ao importar: o estoque entra na loja${prods.length ? '' : ''} (com lote e validade quando a nota informa), o custo dos produtos é atualizado, o fornecedor é cadastrado se ainda não existir e as contas a pagar são lançadas. Na próxima nota desse fornecedor, os itens já vêm vinculados.</p>`);
      $$('[data-k]', m.body).forEach((el) => {
        el.onchange = () => { const s = st[el.dataset.k], f = el.dataset.f; s[f] = el.type === 'checkbox' ? el.checked : el.value; if (f === 'product_id') s.create = !el.value; if (f === 'factor') s.price = null; draw(); };
      });
      $('#nfmg', m.body).onchange = (e) => { margin = Number(e.target.value) || 0; localStorage.setItem('arca_nfe_margin', margin); st.forEach((s) => { s.price = null; }); draw(); };
      $$('[data-p]', m.body).forEach((el) => el.onchange = () => { pays[el.dataset.p][el.dataset.pf] = el.value; draw(); });
      $$('[data-pd]', m.body).forEach((b) => b.onclick = () => { pays.splice(Number(b.dataset.pd), 1); draw(); });
      $('#nfpa', m.body).onclick = () => { pays.push({ due_date: today(), amount: 0 }); draw(); };
      mount(m.footer, html`<button class="btn ghost" data-close>Cancelar</button><div class="grow"></div><span class="small muted">${st.filter((s) => !s.skip && !s.product_id).length} produto(s) novo(s) · ${st.filter((s) => !s.skip && s.product_id).length} vinculado(s)</span>
        <button class="btn green" id="nfgo" ${r.already_imported ? raw('disabled') : ''}>✓ Importar nota</button>`);
      $('[data-close]', m.footer).onclick = m.close;
      $('#nfgo', m.footer).onclick = () => guard(async () => {
        const items = r.items.map((it, k) => { const s = st[k]; return { n: it.n, skip: !!s.skip, factor: Number(s.factor) || 1, update_cost: !!s.update_cost, product_id: s.product_id ? Number(s.product_id) : null, create: s.product_id ? null : { name: s.name, price: priceOf(it, s) } }; });
        if (items.every((i) => i.skip)) throw new Error('Marque pelo menos um item para lançar');
        const b = $('#nfgo', m.footer); b.disabled = true; b.textContent = 'Importando…';
        try {
          const out = await POST('/store/purchases/nfe/import', { xml, items, payables: pays.filter((p) => Number(p.amount) > 0).map((p) => ({ due_date: p.due_date, amount: Number(p.amount), doc: p.doc || null })) });
          m.close(); toast(`Nota importada: compra nº ${out.purchase_id} · ${out.created} produto(s) novo(s) · ${out.payables} conta(s) a pagar`, 'ok'); renderRoute();
        } finally { b.disabled = false; b.textContent = '✓ Importar nota'; }
      });
    };
    draw();
  }
}
