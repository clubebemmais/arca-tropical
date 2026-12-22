/* Produtos: cadastro completo (foto, camera, consulta do codigo de barras, promocao, atacado, NCM),
   variacoes (grade), kit/combo, NCM em lote e duplicar. */
'use strict';
const PF_UNITS = [['UN', 'UN'], ['KG', 'KG'], ['G', 'G'], ['L', 'L'], ['ML', 'ML'], ['CX', 'CX'], ['PC', 'PC'], ['M', 'M'], ['PAR', 'PAR']];
const pfOpts = (list) => list.map((x) => [x.id, x.name]);
const pfDate = (v) => (v ? String(v).slice(0, 10) : '');

/** Cadastro / edicao. dup=true abre como copia (produto novo). onSaved(produto) e chamado depois de salvar. */
async function productForm(p, { dup = false, onSaved, fresh = false } = {}) {
  const [cats, brands, suppliers] = await Promise.all([GET('/store/categories'), GET('/store/brands'), hasModule('suppliers') ? GET('/store/suppliers').catch(() => []) : [], Store.settings().catch(() => null)]);
  const isNew = !p || dup || fresh;
  const kind = isNew ? 'simple' : p.kind || 'simple';
  const base = p ? { active: true, unit: 'UN', fiscal_origin: '0', ...p, promo_start: pfDate(p.promo_start), promo_end: pfDate(p.promo_end) } : { active: true, unit: 'UN', fiscal_origin: '0' };
  if (dup) Object.assign(base, { name: `${p.name} (cópia)`, barcode: '', sku: '', internal_code: '', active: true, photo_url: /^\/api\//.test(p.photo_url || '') ? '' : p.photo_url });
  const ext = (u) => (/^https:\/\//i.test(u || '') ? u : '');
  const fields = [
    { name: 'name', label: 'Nome', required: true, col: 8 }, { name: 'unit', label: 'Unidade', type: 'select', options: PF_UNITS, empty: false, col: 4 },
    { name: 'barcode', label: 'Código de barras', col: 6 }, { name: 'internal_code', label: 'Código interno', col: 3 }, { name: 'sku', label: 'SKU', col: 3 },
    { name: 'category_id', label: 'Categoria', type: 'select', options: pfOpts(cats), col: 3 }, { name: 'new_category', label: 'ou nova categoria', col: 3 },
    { name: 'brand_id', label: 'Marca', type: 'select', options: pfOpts(brands), col: 3 }, { name: 'new_brand', label: 'ou nova marca', col: 3 },
    ...(suppliers.length ? [{ name: 'supplier_id', label: 'Fornecedor principal', type: 'select', options: pfOpts(suppliers), col: 6, help: 'Usado na sugestão de compra' }] : []),
    { name: 'description', label: 'Descrição', type: 'textarea' },
    { type: 'section', label: 'Foto' },
    { name: 'photo_url', label: 'ou link de uma foto (https://…)', col: 12, placeholder: 'https://' },
    { type: 'section', label: 'Preço e estoque' },
    { name: 'cost', label: kind === 'kit' ? 'Custo (soma do kit)' : 'Custo (R$)', type: 'money', col: 3, readonly: kind === 'kit' }, { name: 'price', label: 'Preço de venda (R$)', type: 'money', required: true, col: 3 },
    { name: 'margin', label: 'Margem (%)', readonly: true, col: 3 },
    ...(isNew ? [{ name: 'initial_stock', label: 'Estoque inicial', type: 'number', col: 3 }] : []),
    ...(kind === 'simple' ? [{ name: 'min_stock', label: 'Estoque mínimo', type: 'number', col: 3 }, { name: 'max_stock', label: 'Estoque máximo', type: 'number', col: 3 }] : []),
    { type: 'section', label: 'Promoção (opcional)' },
    { name: 'promo_price', label: 'Preço promocional (R$)', type: 'money', col: 4 }, { name: 'promo_start', label: 'Começa em', type: 'date', col: 4 }, { name: 'promo_end', label: 'Termina em', type: 'date', col: 4 },
    { type: 'section', label: 'Preço de atacado (opcional)' },
    { name: 'wholesale_price', label: 'Preço de atacado (R$)', type: 'money', col: 6 }, { name: 'wholesale_min_qty', label: 'A partir de (quantidade)', type: 'number', col: 6 },
    { type: 'section', label: 'Fiscal' },
    { name: 'ncm', label: 'NCM (8 dígitos)', col: 4 }, { name: 'cest', label: 'CEST (quando houver)', col: 3 }, { name: 'cfop', label: 'CFOP', col: 2, placeholder: '5102' },
    { name: 'fiscal_origin', label: 'Origem', type: 'select', options: [['0', '0 – Nacional'], ['1', '1 – Estrangeira (importação direta)'], ['2', '2 – Estrangeira (mercado interno)']], col: 3 },
    { name: 'active', label: 'Produto ativo', type: 'checkbox' },
  ];
  let photoBlob = null, photoRemove = false;
  const promise = openForm({
    title: dup ? 'Duplicar produto' : isNew ? 'Novo produto' : 'Editar produto', size: 'lg', fields, values: base,
    intro: dup ? html`<p class="small muted">Cópia de <b>${p.name}</b>. Códigos de barras e estoque não são copiados${p.kind && p.kind !== 'simple' ? '; variações e composição de kit também não' : ''}.</p>` : kind === 'group' ? html`<p class="banner ok small">Produto com variações: o estoque fica em cada variação. Preço e dados alterados aqui não mudam as variações já criadas.</p>` : '',
    onSubmit: async (v) => {
      if (v.new_category) v.category_id = (await POST('/store/categories', { name: v.new_category })).id;
      if (v.new_brand) v.brand_id = (await POST('/store/brands', { name: v.new_brand })).id;
      delete v.new_category; delete v.new_brand; delete v.margin;
      v.category_id = v.category_id ? Number(v.category_id) : null; v.brand_id = v.brand_id ? Number(v.brand_id) : null;
      v.supplier_id = v.supplier_id ? Number(v.supplier_id) : null;
      if (v.ncm) v.ncm = String(v.ncm).replace(/\D/g, '');
      if (v.photo_url && !/^(https:\/\/|\/api\/store\/products\/)/.test(v.photo_url)) throw new Error('O link da foto precisa começar com https://');
      if (photoRemove) v.photo_url = null;
      if ((v.wholesale_price != null) !== (v.wholesale_min_qty != null)) throw new Error('Para o preço de atacado, informe o preço e a quantidade mínima');
      if (v.promo_price != null && v.promo_price >= v.price) toast('Atenção: o preço promocional não é menor que o preço normal', 'err');
      const saved = isNew ? await POST('/store/products', v) : await PUT('/store/products/' + p.id, v);
      if (photoBlob) { await api('POST', `/store/products/${saved.id}/photo`, photoBlob, { raw: true }); await api('POST', `/store/products/${saved.id}/photo?kind=thumb`, await resizeImage(photoBlob, 240, 0.8), { raw: true }).catch(() => {}); }
      else if (photoRemove && !isNew && p.photo_url?.startsWith('/api/')) await DEL(`/store/products/${saved.id}/photo`).catch(() => {});
      toast(isNew ? 'Produto cadastrado' : 'Produto salvo', 'ok');
      if (onSaved) await onSaved(saved); else renderRoute();
      return saved;
    },
  });
  const f = $('.modal-bg:last-child form');
  const el = (n) => f.elements[n];
  // margem ao vivo
  const upd = () => { const c = Number(el('cost').value), pr = Number(el('price').value); el('margin').value = pr > 0 && c > 0 ? ((pr - c) / pr * 100).toFixed(2) : ''; };
  el('cost').oninput = upd; el('price').oninput = upd; upd();
  // botoes ao lado de um campo
  const addBtns = (name, btns) => {
    const inp = el(name); const wrap = document.createElement('div'); wrap.className = 'pf-inrow';
    inp.parentNode.insertBefore(wrap, inp); wrap.appendChild(inp);
    for (const [label, title, fn] of btns) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ghost sm'; b.textContent = label; b.title = title; b.onclick = () => guard(fn); wrap.appendChild(b); }
  };
  const lookup = async (auto) => {
    const code = el('barcode').value.replace(/\D/g, '');
    if (!/^\d{8,14}$/.test(code)) { if (!auto) toast('Digite ou leia um código de barras de 8 a 14 dígitos', 'err'); return; }
    const r = await GET('/store/barcode-lookup/' + code);
    if (r.exists && (isNew || Number(r.exists.id) !== Number(p.id))) { toast(`Este código já está cadastrado: ${r.exists.name}${r.exists.active ? '' : ' (inativo)'}`, 'err'); return; }
    if (!r.found) { if (!auto) toast('Código não encontrado na base pública. Preencha os dados manualmente.', ''); return; }
    const d = r.found;
    if (!el('name').value.trim() || (await confirmBox(`Encontrado: "${d.name}". Usar este nome no cadastro?`, { okLabel: 'Usar', danger: false }))) el('name').value = d.name;
    if (d.brand && !el('brand_id').value) {
      const b = brands.find((x) => x.name.toLowerCase() === d.brand.toLowerCase());
      if (b) el('brand_id').value = b.id; else el('new_brand').value = d.brand;
    }
    if (d.image_url && !photoBlob && !el('photo_url').value) { el('photo_url').value = d.image_url; preview(d.image_url); }
    if (r.ncm && !el('ncm').value) el('ncm').value = r.ncm.ncm;
    toast(`Dados encontrados em ${d.source}. Confira antes de salvar.`, 'ok');
  };
  addBtns('barcode', [['📷', 'Ler com a câmera', async () => { const c = await scanBarcode(); if (c) { el('barcode').value = c; await lookup(true); } }], ['🔎 Buscar dados', 'Buscar nome, marca e foto pelo código', () => lookup(false)]]);
  addBtns('ncm', [['💡 Sugerir', 'Sugerir NCM pelo nome', async () => {
    const name = el('name').value.trim(); if (!name) return toast('Preencha o nome primeiro', 'err');
    const { suggestion: sg } = await GET('/store/ncm/suggest' + qs({ name }));
    if (!sg) return toast('Sem sugestão para este nome. Confirme o NCM com o seu contador.', 'err');
    el('ncm').value = sg.ncm; toast(`Sugestão: ${sg.ncm_fmt} – ${sg.description}. Confirme com o seu contador.`, 'ok');
  }]]);
  if (Store.cache?.ai_enabled && typeof cxDescribe === 'function') addBtns('description', [['✨ Escrever com IA', 'Escreve uma descrição para o catálogo a partir do nome', async () => {
    const name = el('name').value.trim(); if (!name) return toast('Preencha o nome primeiro', 'err');
    if (el('description').value.trim() && !(await confirmBox('Substituir a descrição atual pela sugerida pela IA?', { okLabel: 'Substituir', danger: false }))) return;
    toast('Escrevendo a descrição…');
    el('description').value = await cxDescribe(!isNew && p?.id && name === p.name ? p.id : null, name); toast('Descrição pronta. Confira e ajuste se quiser.', 'ok');
  }]]);
  if (isNew) el('barcode').addEventListener('change', () => guard(() => lookup(true)));
  if (fresh && base.barcode) setTimeout(() => guard(() => lookup(true)), 50);
  // foto
  const photoLabel = el('photo_url').closest('label');
  const box = document.createElement('div'); box.className = 'pf-photo c12';
  photoLabel.before(box);
  const preview = (src) => {
    mount(box, html`<div class="pf-ph">${src ? html`<img src="${src}" alt="Foto do produto">` : html`<span>📷</span>`}</div>
      <div class="pf-pa"><label class="btn green sm">📷 Tirar ou enviar foto<input type="file" accept="image/*" hidden></label>${src ? html`<button type="button" class="btn ghost sm" data-rmph>Remover foto</button>` : ''}
      <span class="small muted">A foto é reduzida no aparelho antes do envio.</span></div>`);
    const img = $('img', box); if (img) img.onerror = () => { img.remove(); };
    $('input[type=file]', box).onchange = (e) => guard(async () => {
      const file = e.target.files[0]; if (!file) return;
      photoBlob = await resizeImage(file); photoRemove = false;
      preview(URL.createObjectURL(photoBlob));
    });
    const rm = $('[data-rmph]', box); if (rm) rm.onclick = () => { photoBlob = null; photoRemove = true; el('photo_url').value = ''; photoLabel.style.display = ''; preview(''); };
  };
  preview(base.photo_url && (/^\/api\//.test(base.photo_url) || ext(base.photo_url)) ? base.photo_url : '');
  // foto enviada pela loja: o link interno fica guardado no campo, que some da tela
  if (el('photo_url').value.startsWith('/api/')) photoLabel.style.display = 'none';
  return promise;
}

// ---------- Variacoes (grade) ----------
function variantsDialog(p, onDone) {
  const PRESETS = [['Tamanho', 'P, M, G, GG'], ['Numeração', '34, 36, 38, 40, 42, 44'], ['Calçado', '35, 36, 37, 38, 39, 40, 41, 42'], ['Cor', 'Preto, Branco, Azul'], ['Voltagem', '110V, 220V']];
  const rows = [{ name: 'Tamanho', values: 'P, M, G, GG' }, { name: 'Cor', values: '' }];
  const m = modal({ title: `Variações de ${p.name}`, size: 'lg', footer: true, body: html`<div class="pv"></div>` });
  const vals = (s) => [...new Set(String(s).split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))];
  const draw = () => {
    const used = rows.filter((r) => r.name.trim() && vals(r.values).length);
    const combos = used.reduce((t, r) => t * vals(r.values).length, used.length ? 1 : 0);
    const example = used.length ? `${p.name} ${used.map((r) => vals(r.values)[0]).join(' / ')}` : '';
    mount($('.pv', m.body), html`<p class="small muted">Cada combinação vira um produto vendável, com estoque, código de barras e preço próprios. ${p.kind === 'group' ? 'Combinações que já existem são ignoradas.' : 'Este produto passa a ser o "modelo" da grade e não é vendido diretamente.'}</p>
      <div class="pv-pre">${PRESETS.map(([n, v], i) => html`<button type="button" class="pd-chip" style="--h:${pdHue(n)}" data-pre="${i}">+ ${n}</button>`)}</div>
      ${rows.map((r, i) => html`<div class="pv-row"><label class="f">Atributo<input data-n="${i}" value="${r.name}" placeholder="Ex.: Tamanho"></label>
        <label class="f grow">Opções (separe por vírgula)<input data-v="${i}" value="${r.values}" placeholder="Ex.: P, M, G"></label>
        <button type="button" class="iconbtn" data-del="${i}" title="Remover">${icon('x')}</button>
        <div class="pv-chips">${vals(r.values).map((x) => html`<span>${x}</span>`)}</div></div>`)}
      ${rows.length < 3 ? html`<button type="button" class="btn ghost sm" id="addattr">${icon('plus')} Adicionar atributo</button>` : ''}
      <div class="pv-sum ${combos > 150 ? 'bad' : ''}"><b>${combos}</b> combinação(ões)${example ? html` · exemplo: <i>${example}</i>` : ''}${combos > 150 ? ' · máximo 150' : ''}</div>`);
    $$('[data-n]', m.body).forEach((i) => i.oninput = () => { rows[i.dataset.n].name = i.value; });
    $$('[data-v]', m.body).forEach((i) => i.onchange = () => { rows[i.dataset.v].values = i.value; draw(); });
    $$('[data-v]', m.body).forEach((i) => i.oninput = () => { rows[i.dataset.v].values = i.value; const sum = $('.pv-sum b', m.body); const u = rows.filter((r) => r.name.trim() && vals(r.values).length); if (sum) sum.textContent = u.reduce((t, r) => t * vals(r.values).length, u.length ? 1 : 0); });
    $$('[data-del]', m.body).forEach((b) => b.onclick = () => { rows.splice(b.dataset.del, 1); if (!rows.length) rows.push({ name: '', values: '' }); draw(); });
    $$('[data-pre]', m.body).forEach((b) => b.onclick = () => { const [n, v] = PRESETS[b.dataset.pre]; const ex = rows.find((r) => !r.name.trim() || r.name === n); if (ex) { ex.name = n; ex.values = v; } else if (rows.length < 3) rows.push({ name: n, values: v }); draw(); });
    const add = $('#addattr', m.body); if (add) add.onclick = () => { rows.push({ name: '', values: '' }); draw(); };
  };
  draw();
  mount(m.footer, html`<button class="btn ghost" data-close>Cancelar</button><button class="btn green" id="pvok">Criar variações</button>`);
  $('#pvok', m.footer).onclick = () => guard(async () => {
    const attributes = rows.filter((r) => r.name.trim() && vals(r.values).length).map((r) => ({ name: r.name.trim(), values: vals(r.values) }));
    if (!attributes.length) throw new Error('Informe ao menos um atributo com opções');
    const r = await POST(`/store/products/${p.id}/variants`, { attributes });
    m.close(); toast(`${r.created} variação(ões) criada(s)${r.skipped ? ` · ${r.skipped} já existiam` : ''}. Informe o estoque e o código de barras de cada uma.`, 'ok');
    if (onDone) await onDone();
  });
}

// ---------- Kit / combo ----------
async function kitDialog(p, catalog, onDone) {
  const ins = await GET(`/store/products/${p.id}/insights`);
  const items = ins.kit.map((k) => ({ product_id: Number(k.product_id), quantity: Number(k.quantity) }));
  const opts2 = catalog.filter((x) => x.active && x.kind === 'simple' && x.id !== p.id).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const byId = (id) => opts2.find((x) => x.id === id) || catalog.find((x) => x.id === id);
  const m = modal({ title: `Composição do kit: ${p.name}`, size: 'lg', footer: true, body: html`<div class="pk"></div>` });
  const draw = () => {
    const cost = items.reduce((t, i) => t + Number(byId(i.product_id)?.cost || 0) * i.quantity, 0);
    const can = items.length ? Math.min(...items.map((i) => Math.floor(Math.max(0, Number(byId(i.product_id)?.stock || 0)) / i.quantity))) : 0;
    const price = Number(p.price);
    mount($('.pk', m.body), html`<p class="small muted">Ao vender o kit, o estoque sai de cada produto abaixo. O custo do kit é a soma dos custos.</p>
      <div class="pk-add"><input list="pk-list" id="pkq" placeholder="Digite para buscar um produto…"><datalist id="pk-list">${opts2.map((x) => html`<option value="${x.name}">`)}</datalist>
        <input type="number" id="pkn" value="1" min="0.001" step="any" aria-label="Quantidade"><button type="button" class="btn green sm" id="pkadd">${icon('plus')} Adicionar</button></div>
      ${items.length ? html`<table class="pk-t"><thead><tr><th>Produto</th><th class="num">Qtd no kit</th><th class="num">Custo</th><th class="num">Estoque</th><th></th></tr></thead><tbody>
        ${items.map((i, k) => { const x = byId(i.product_id) || {}; return html`<tr><td>${x.name || '?'}</td><td class="num"><input type="number" min="0.001" step="any" value="${i.quantity}" data-q="${k}"></td><td class="num">${fmt.money(Number(x.cost || 0) * i.quantity)}</td><td class="num">${fmt.num(x.stock)} ${x.unit || ''}</td><td><button type="button" class="iconbtn" data-rm="${k}">${icon('x')}</button></td></tr>`; })}
      </tbody></table>` : html`<div class="empty">Nenhum produto no kit ainda.</div>`}
      <div class="pd-dk" style="margin-top:12px"><div><small>Custo do kit</small><b>${fmt.money(cost)}</b></div><div><small>Preço do kit</small><b>${fmt.money(price)}</b></div>
        <div><small>Margem</small><b class="${price > 0 && cost > 0 && price < cost ? 'red-t' : 'green-t'}">${price > 0 && cost > 0 ? fmt.pct(((price - cost) / price * 100).toFixed(1)) : '—'}</b></div><div><small>Kits possíveis com o estoque</small><b>${fmt.num(can)}</b></div></div>`);
    const q = $('#pkq', m.body), n = $('#pkn', m.body);
    const doAdd = () => { const x = opts2.find((o) => o.name === q.value.trim()); if (!x) return toast('Escolha um produto da lista', 'err'); const qt = Number(n.value); if (!(qt > 0)) return toast('Quantidade inválida', 'err'); const ex = items.find((i) => i.product_id === x.id); if (ex) ex.quantity = qt; else items.push({ product_id: x.id, quantity: qt }); draw(); setTimeout(() => $('#pkq', m.body)?.focus(), 0); };
    $('#pkadd', m.body).onclick = doAdd; q.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } };
    $$('[data-q]', m.body).forEach((i) => i.onchange = () => { const v = Number(i.value); if (v > 0) items[i.dataset.q].quantity = v; draw(); });
    $$('[data-rm]', m.body).forEach((b) => b.onclick = () => { items.splice(b.dataset.rm, 1); draw(); });
  };
  draw();
  mount(m.footer, html`${p.kind === 'kit' ? html`<button class="btn ghost danger-t" id="pkun" style="margin-right:auto">Deixar de ser kit</button>` : ''}<button class="btn ghost" data-close>Cancelar</button><button class="btn green" id="pkok">Salvar composição</button>`);
  const save = (list) => guard(async () => { await api('PUT', `/store/products/${p.id}/kit`, { items: list }); m.close(); toast(list.length ? 'Kit salvo' : 'O produto voltou a ser simples', 'ok'); if (onDone) await onDone(); });
  $('#pkok', m.footer).onclick = () => { if (!items.length) return toast('Adicione ao menos um produto', 'err'); save(items); };
  const un = $('#pkun', m.footer); if (un) un.onclick = async () => { if (await confirmBox('Remover a composição? O produto volta a ter estoque próprio (começando em zero).', { danger: true })) save([]); };
}

// ---------- NCM em lote ----------
async function ncmDialog(ids, onDone) {
  const rows = await POST('/store/products/ncm-suggest', { ids });
  const m = modal({ title: `NCM de ${rows.length} produto(s)`, size: 'lg', footer: true, body: html`
    <p class="banner warn small">As sugestões cobrem itens comuns de varejo e são só um ponto de partida: a classificação fiscal correta deve ser confirmada pelo seu contador.</p>
    <div class="tablewrap"><table class="ncm-t"><thead><tr><th></th><th>Produto</th><th>NCM</th><th>Sugestão</th></tr></thead><tbody>
    ${rows.map((r, k) => html`<tr><td><input type="checkbox" data-k="${k}" ${r.suggestion && r.suggestion.ncm !== r.ncm ? raw('checked') : ''}></td><td>${r.name}${r.ncm ? html`<div class="small muted">atual: ${r.ncm}</div>` : ''}</td>
      <td><input data-n="${k}" value="${r.suggestion ? r.suggestion.ncm : r.ncm || ''}" placeholder="8 dígitos" inputmode="numeric" maxlength="10"></td>
      <td class="small">${r.suggestion ? html`${r.suggestion.ncm_fmt}<div class="muted">${r.suggestion.description}</div>` : html`<span class="muted">sem sugestão</span>`}</td></tr>`)}
    </tbody></table></div>` });
  $$('[data-n]', m.body).forEach((i) => i.oninput = () => { const c = $(`[data-k="${i.dataset.n}"]`, m.body); c.checked = /^\d{8}$/.test(i.value.replace(/\D/g, '')); });
  mount(m.footer, html`<button class="btn ghost" data-close>Cancelar</button><button class="btn green" id="ncmok">Aplicar nos marcados</button>`);
  $('#ncmok', m.footer).onclick = () => guard(async () => {
    const items = $$('[data-k]', m.body).filter((c) => c.checked).map((c) => ({ id: rows[c.dataset.k].id, ncm: $(`[data-n="${c.dataset.k}"]`, m.body).value }));
    if (!items.length) throw new Error('Marque ao menos um produto');
    const bad = items.find((i) => !/^\d{8}$/.test(i.ncm.replace(/\D/g, '')));
    if (bad) throw new Error('Cada NCM precisa ter 8 dígitos');
    const r = await POST('/store/products/ncm-apply', { items });
    m.close(); toast(`NCM atualizado em ${r.updated} produto(s)`, 'ok'); if (onDone) await onDone();
  });
}
