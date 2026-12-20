// Produtos: visao geral com indicadores de venda, detalhe do produto, edicao rapida e acoes em lote.
// Todas as consultas filtram por company_id.
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const ncm = require('../lib/ncm');
const barcode = require('../services/barcodeLookup');

// Estoque: kit = quantos kits os componentes permitem montar; grade = soma das variacoes
const STOCK_EXPR = `CASE p.kind
    WHEN 'kit' THEN COALESCE((SELECT min(floor(COALESCE((SELECT sum(s.quantity) FROM stock s WHERE s.product_id=k.product_id),0) / k.quantity)) FROM product_kit_items k WHERE k.kit_id=p.id),0)
    WHEN 'group' THEN COALESCE((SELECT sum(s.quantity) FROM stock s JOIN products v ON v.id=s.product_id WHERE v.parent_id=p.id AND v.active),0)
    ELSE COALESCE((SELECT sum(quantity) FROM stock s WHERE s.product_id=p.id),0) END`;
const actor = (c, req, source) => c.query("SELECT set_config('arca.user_id', $1, true), set_config('arca.source', $2, true)", [String(req.user.id), source]);

/** Lotes ainda em estoque (FIFO: o que resta e o que entrou por ultimo), por produto. */
async function remainingLots(companyId, productId = null) {
  const ins = (await db.query(`SELECT m.product_id, m.branch_id, b.name AS branch, m.lot, to_char(m.expires_on,'YYYY-MM-DD') AS expires_on, m.quantity
      FROM stock_movements m JOIN branches b ON b.id=m.branch_id
     WHERE m.company_id=$1 AND m.expires_on IS NOT NULL AND m.quantity > 0 AND m.kind IN ('in','transfer_in','inventory','adjust') AND ($2::bigint IS NULL OR m.product_id=$2)
     ORDER BY m.id DESC`, [companyId, productId])).rows;
  if (!ins.length) return new Map();
  const stock = new Map((await db.query('SELECT product_id, branch_id, quantity FROM stock WHERE company_id=$1 AND ($2::bigint IS NULL OR product_id=$2)', [companyId, productId])).rows
    .map((r) => [`${r.product_id}:${r.branch_id}`, Number(r.quantity)]));
  const left = new Map(stock);
  const out = new Map();
  for (const m of ins) {
    const key = `${m.product_id}:${m.branch_id}`;
    const rest = left.get(key) || 0;
    if (rest <= 0) continue;
    const q = Math.min(rest, Number(m.quantity));
    left.set(key, rest - q);
    if (!out.has(Number(m.product_id))) out.set(Number(m.product_id), []);
    out.get(Number(m.product_id)).push({ lot: m.lot, expires_on: m.expires_on, quantity: q, branch: m.branch });
  }
  for (const l of out.values()) l.sort((a, b) => a.expires_on.localeCompare(b.expires_on));
  return out;
}
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { requirePermission, hasPermission } = require('../middleware/auth');

function storeRoutes(router, { cid }) {
  // Lista com estoque, margem e desempenho de vendas (30 dias, 30 dias anteriores e 90 dias)
  router.get('/products-overview', async (req, res) => {
    const c = cid(req);
    const products = (await db.query(
      `WITH st AS (SELECT product_id, sum(quantity) AS stock FROM stock WHERE company_id=$1 GROUP BY product_id),
            sl AS (SELECT si.product_id,
                     COALESCE(sum(si.quantity) FILTER (WHERE s.created_at >= now() - interval '30 days'),0) AS sold_30d,
                     COALESCE(sum(si.quantity) FILTER (WHERE s.created_at < now() - interval '30 days' AND s.created_at >= now() - interval '60 days'),0) AS sold_prev_30d,
                     COALESCE(sum(si.total) FILTER (WHERE s.created_at >= now() - interval '30 days'),0) AS revenue_30d,
                     COALESCE(sum(si.total - si.unit_cost * si.quantity) FILTER (WHERE s.created_at >= now() - interval '30 days'),0) AS profit_30d,
                     COALESCE(sum(si.total) FILTER (WHERE s.created_at >= now() - interval '90 days'),0) AS revenue_90d,
                     max(s.created_at) AS last_sale
                   FROM sale_items si JOIN sales s ON s.id=si.sale_id
                  WHERE si.company_id=$1 AND s.status='completed' AND si.product_id IS NOT NULL GROUP BY si.product_id)
       SELECT p.*, c.name AS category, b.name AS brand, sp.name AS supplier, ${STOCK_EXPR} AS stock,
              CASE WHEN p.price > 0 THEN round((p.price - p.cost) / p.price * 100, 2) ELSE 0 END AS margin_pct,
              (SELECT count(*) FROM products v WHERE v.parent_id=p.id AND v.active) AS variants,
              (SELECT count(*) FROM product_kit_items k WHERE k.kit_id=p.id) AS kit_items,
              COALESCE(sl.sold_30d,0) AS sold_30d, COALESCE(sl.sold_prev_30d,0) AS sold_prev_30d, COALESCE(sl.revenue_30d,0) AS revenue_30d,
              COALESCE(sl.profit_30d,0) AS profit_30d, COALESCE(sl.revenue_90d,0) AS revenue_90d, sl.last_sale
         FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN brands b ON b.id=p.brand_id LEFT JOIN suppliers sp ON sp.id=p.supplier_id
         LEFT JOIN st ON st.product_id=p.id LEFT JOIN sl ON sl.product_id=p.id
        WHERE p.company_id=$1 ORDER BY p.name LIMIT 5000`, [c])).rows;
    const [categories, brands, suppliers, lots] = await Promise.all([
      db.query('SELECT id, name FROM categories WHERE company_id=$1 ORDER BY name', [c]),
      db.query('SELECT id, name FROM brands WHERE company_id=$1 ORDER BY name', [c]),
      db.query('SELECT id, name FROM suppliers WHERE company_id=$1 ORDER BY name', [c]).catch(() => ({ rows: [] })),
      remainingLots(c),
    ]);
    for (const p of products) {
      const l = lots.get(Number(p.id));
      if (l && l.length) { p.next_expiry = l[0].expires_on; p.next_expiry_qty = l.filter((x) => x.expires_on === l[0].expires_on).reduce((t, x) => t + x.quantity, 0); }
    }
    res.json({ products, categories: categories.rows, brands: brands.rows, suppliers: suppliers.rows });
  });

  // Detalhe: estoque por loja, vendas por semana (12 semanas) e ultimas movimentacoes
  router.get('/products/:id/insights', async (req, res) => {
    const c = cid(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw new HttpError(404, 'Produto não encontrado');
    const p = (await db.query(`SELECT p.*, c.name AS category, b.name AS brand FROM products p LEFT JOIN categories c ON c.id=p.category_id
      LEFT JOIN brands b ON b.id=p.brand_id WHERE p.id=$1 AND p.company_id=$2`, [id, c])).rows[0];
    if (!p) throw new HttpError(404, 'Produto não encontrado');
    const stock = (await db.query(`SELECT b.id AS branch_id, b.name AS branch, COALESCE(s.quantity,0) AS quantity FROM branches b
      LEFT JOIN stock s ON s.branch_id=b.id AND s.product_id=$1 WHERE b.company_id=$2 AND b.active ORDER BY b.name`, [id, c])).rows;
    const weeks = (await db.query(`WITH w AS (SELECT generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') AS w)
      SELECT to_char(w,'YYYY-MM-DD') AS week,
        COALESCE((SELECT sum(si.quantity) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.product_id=$1 AND si.company_id=$2 AND s.status='completed' AND s.created_at >= w AND s.created_at < w + interval '1 week'),0) AS qty,
        COALESCE((SELECT sum(si.total) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.product_id=$1 AND si.company_id=$2 AND s.status='completed' AND s.created_at >= w AND s.created_at < w + interval '1 week'),0) AS revenue
      FROM w ORDER BY w`, [id, c])).rows;
    const totals = (await db.query(`SELECT COALESCE(sum(si.quantity),0) AS qty, COALESCE(sum(si.total),0) AS revenue, COALESCE(sum(si.total - si.unit_cost*si.quantity),0) AS profit,
        count(DISTINCT s.id) AS sales, max(s.created_at) AS last_sale, COALESCE(avg(si.unit_price),0) AS avg_price
      FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.product_id=$1 AND si.company_id=$2 AND s.status='completed' AND s.created_at >= now() - interval '90 days'`, [id, c])).rows[0];
    const movements = hasPermission(req.user, 'stock.view')
      ? (await db.query(`SELECT m.created_at, m.kind, m.quantity, m.balance_after, m.reference, b.name AS branch, u.name AS user_name FROM stock_movements m
          JOIN branches b ON b.id=m.branch_id LEFT JOIN users u ON u.id=m.user_id WHERE m.product_id=$1 AND m.company_id=$2 ORDER BY m.id DESC LIMIT 12`, [id, c])).rows
      : null;
    const [kit, variants, history, lots] = await Promise.all([
      db.query(`SELECT k.product_id, k.quantity, p.name, p.unit, p.cost, COALESCE((SELECT sum(quantity) FROM stock s WHERE s.product_id=p.id),0) AS stock
        FROM product_kit_items k JOIN products p ON p.id=k.product_id WHERE k.kit_id=$1 AND k.company_id=$2 ORDER BY p.name`, [id, c]),
      db.query(`SELECT v.id, v.name, v.variant_attrs, v.price, v.cost, v.barcode, v.active, v.min_stock, COALESCE((SELECT sum(quantity) FROM stock s WHERE s.product_id=v.id),0) AS stock
        FROM products v WHERE v.parent_id=$1 AND v.company_id=$2 ORDER BY v.id`, [id, c]),
      db.query(`SELECT h.created_at, h.old_price, h.new_price, h.old_cost, h.new_cost, h.source, u.name AS user_name FROM product_price_history h
        LEFT JOIN users u ON u.id=h.user_id AND u.company_id=h.company_id WHERE h.product_id=$1 AND h.company_id=$2 ORDER BY h.id DESC LIMIT 30`, [id, c]),
      remainingLots(c, id),
    ]);
    if (p.kind === 'kit') p.cost = kit.rows.reduce((t, k) => t + Number(k.cost) * Number(k.quantity), 0);
    res.json({ product: p, stock, weeks, totals, movements, kit: kit.rows, variants: variants.rows, price_history: history.rows, lots: lots.get(id) || [] });
  });

  // Edicao rapida (preco, custo, estoque minimo)
  router.patch('/products/:id/quick', requirePermission('products.edit'), async (req, res) => {
    const d = parse(z.object({ price: z.coerce.number().nonnegative().optional(), cost: z.coerce.number().nonnegative().optional(), min_stock: z.coerce.number().min(0).optional() })
      .refine((v) => Object.keys(v).length > 0, 'Nada para alterar'), req.body);
    const sets = []; const vals = [Number(req.params.id), cid(req)];
    for (const k of ['price', 'cost', 'min_stock']) if (d[k] != null) { vals.push(k === 'min_stock' ? d[k] : round2(d[k])); sets.push(`${k}=$${vals.length}`); }
    const row = await db.tx(async (c) => {
      const before = (await c.query('SELECT price, cost, min_stock FROM products WHERE id=$1 AND company_id=$2 FOR UPDATE', vals.slice(0, 2))).rows[0];
      if (!before) throw new HttpError(404, 'Produto não encontrado');
      await actor(c, req, 'edição rápida');
      const { rows } = await c.query(`UPDATE products SET ${sets.join(',')}, updated_at=now() WHERE id=$1 AND company_id=$2 RETURNING *`, vals);
      await audit({ client: c, req, action: 'product.quick_update', entity: 'products', entityId: rows[0].id, data: { before, after: d } });
      return rows[0];
    });
    res.json(row);
  });

  // Acoes em lote
  const bulkSchema = z.object({
    ids: z.array(z.coerce.number().int()).min(1).max(2000),
    action: z.enum(['price_pct', 'margin', 'category', 'min_stock', 'activate', 'deactivate']),
    value: z.coerce.number().optional().nullable(),
    rounding: z.enum(['none', '90', '99', 'int']).optional(),
  });
  const roundPrice = (p, r) => {
    if (!r || r === 'none') return round2(p);
    if (r === 'int') return Math.max(0, Math.round(p));
    const cents = r === '90' ? 0.9 : 0.99;
    const base = Math.floor(p);
    const near = [base - 1 + cents, base + cents, base + 1 + cents].filter((x) => x > 0).sort((a, b) => Math.abs(a - p) - Math.abs(b - p) || b - a)[0];
    return round2(near);
  };
  router.post('/products/bulk', requirePermission('products.edit'), async (req, res) => {
    const d = parse(bulkSchema, req.body);
    if (d.action === 'price_pct' && (d.value == null || d.value < -90 || d.value > 500)) throw new HttpError(400, 'Informe um percentual entre -90% e +500%');
    if (d.action === 'margin' && (d.value == null || d.value <= 0 || d.value >= 95)) throw new HttpError(400, 'Informe uma margem entre 1% e 94%');
    if (d.action === 'min_stock' && (d.value == null || d.value < 0)) throw new HttpError(400, 'Informe um estoque mínimo válido');
    if (d.action === 'category' && d.value != null) {
      const ok = await db.query('SELECT 1 FROM categories WHERE id=$1 AND company_id=$2', [d.value, cid(req)]);
      if (!ok.rows.length) throw new HttpError(400, 'Categoria inválida');
    }
    const result = await db.tx(async (c) => {
      await actor(c, req, d.action === 'margin' ? `margem ${d.value}% (em lote)` : d.action === 'price_pct' ? `reajuste ${d.value > 0 ? '+' : ''}${d.value}% (em lote)` : 'alteração em lote');
      const list = (await c.query('SELECT id, price, cost, kind FROM products WHERE company_id=$1 AND id = ANY($2) FOR UPDATE', [cid(req), d.ids])).rows;
      let updated = 0, skipped = 0;
      for (const p of list) {
        let sql = null, vals = [p.id, cid(req)];
        if (d.action === 'price_pct') { vals.push(roundPrice(p.price * (1 + d.value / 100), d.rounding)); sql = 'price=$3'; }
        if (d.action === 'margin') {
          if (!(p.cost > 0)) { skipped++; continue; }
          vals.push(roundPrice(p.cost / (1 - d.value / 100), d.rounding)); sql = 'price=$3';
        }
        if (d.action === 'category') { vals.push(d.value || null); sql = 'category_id=$3'; }
        if (d.action === 'min_stock') { vals.push(d.value); sql = 'min_stock=$3'; }
        if (d.action === 'activate') sql = 'active=true';
        if (d.action === 'deactivate') sql = 'active=false';
        await c.query(`UPDATE products SET ${sql}, updated_at=now() WHERE id=$1 AND company_id=$2`, vals);
        if (p.kind === 'group' && (d.action === 'activate' || d.action === 'deactivate')) await c.query(`UPDATE products SET ${sql}, updated_at=now() WHERE parent_id=$1 AND company_id=$2`, [p.id, cid(req)]);
        updated++;
      }
      await audit({ client: c, req, action: 'product.bulk_' + d.action, entity: 'products', data: { ids: list.map((p) => p.id), value: d.value, rounding: d.rounding, updated, skipped } });
      return { updated, skipped, not_found: d.ids.length - list.length };
    });
    res.json(result);
  });
  // ---------- Foto enviada pela loja ----------
  const sniff = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png'
    : b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : null);
  router.get('/products/:id/photo', async (req, res) => {
    const thumb = req.query.size === 'thumb';
    const r = (await db.query(`SELECT ${thumb ? 'COALESCE(thumb_mime, mime) AS mime, COALESCE(thumb_data, data) AS data' : 'mime, data'} FROM product_photos WHERE product_id=$1 AND company_id=$2`, [Number(req.params.id) || 0, cid(req)])).rows[0];
    if (!r) throw new HttpError(404, 'Foto não encontrada');
    res.set({ 'Content-Type': r.mime, 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' }).send(r.data);
  });
  // Fotos antigas ainda sem miniatura (o navegador gera e envia aos poucos)
  router.get('/products-photos/missing-thumbs', requirePermission('products.edit'), async (req, res) => {
    res.json((await db.query('SELECT product_id AS id FROM product_photos WHERE company_id=$1 AND thumb_data IS NULL ORDER BY product_id LIMIT 40', [cid(req)])).rows.map((r) => Number(r.id)));
  });
  router.post('/products/:id/photo', requirePermission('products.edit'), express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
    const id = Number(req.params.id) || 0;
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf || buf.length < 100) throw new HttpError(400, 'Envie uma imagem');
    if (buf.length > 1.5 * 1024 * 1024) throw new HttpError(400, 'Imagem muito grande (máx. 1,5 MB)');
    const mime = sniff(buf);
    if (!mime) throw new HttpError(400, 'Formato não suportado: use JPG, PNG ou WEBP');
    if (req.query.kind === 'thumb') {
      if (buf.length > 300 * 1024) throw new HttpError(400, 'Miniatura muito grande');
      const r = await db.query('UPDATE product_photos SET thumb_mime=$3, thumb_data=$4 WHERE product_id=$1 AND company_id=$2', [id, cid(req), mime, buf]);
      if (!r.rowCount) throw new HttpError(404, 'Envie a foto do produto primeiro');
      return res.json({ ok: true });
    }
    const url = await db.tx(async (c) => {
      const p = (await c.query('SELECT id FROM products WHERE id=$1 AND company_id=$2', [id, cid(req)])).rows[0];
      if (!p) throw new HttpError(404, 'Produto não encontrado');
      await c.query(`INSERT INTO product_photos (product_id, company_id, mime, data) VALUES ($1,$2,$3,$4)
        ON CONFLICT (product_id) DO UPDATE SET mime=EXCLUDED.mime, data=EXCLUDED.data, thumb_mime=NULL, thumb_data=NULL, updated_at=now()`, [id, cid(req), mime, buf]);
      const u = `/api/store/products/${id}/photo?v=${Date.now()}`;
      await c.query('UPDATE products SET photo_url=$3, updated_at=now() WHERE id=$1 AND company_id=$2', [id, cid(req), u]);
      await audit({ client: c, req, action: 'product.photo', entity: 'products', entityId: id, data: { bytes: buf.length } });
      return u;
    });
    res.json({ photo_url: url });
  });
  router.delete('/products/:id/photo', requirePermission('products.edit'), async (req, res) => {
    const id = Number(req.params.id) || 0;
    const r = await db.query("UPDATE products SET photo_url=NULL, updated_at=now() WHERE id=$1 AND company_id=$2 RETURNING id", [id, cid(req)]);
    if (!r.rows[0]) throw new HttpError(404, 'Produto não encontrado');
    await db.query('DELETE FROM product_photos WHERE product_id=$1 AND company_id=$2', [id, cid(req)]);
    res.json({ ok: true });
  });

  // ---------- Variacoes (grade) ----------
  router.post('/products/:id/variants', requirePermission('products.edit'), async (req, res) => {
    const d = parse(z.object({ attributes: z.array(z.object({ name: z.string().trim().min(1).max(30), values: z.array(z.string().trim().min(1).max(30)).min(1).max(30) })).min(1).max(3) }), req.body);
    const attrs = d.attributes.map((a) => ({ name: a.name, values: [...new Set(a.values)] }));
    if (new Set(attrs.map((a) => a.name.toLowerCase())).size !== attrs.length) throw new HttpError(400, 'Atributos repetidos');
    let combos = [{}];
    for (const a of attrs) combos = combos.flatMap((cmb) => a.values.map((v) => ({ ...cmb, [a.name]: v })));
    if (combos.length > 150) throw new HttpError(400, `São ${combos.length} combinações: o máximo é 150 por vez`);
    const out = await db.tx(async (c) => {
      const p = (await c.query('SELECT * FROM products WHERE id=$1 AND company_id=$2 FOR UPDATE', [Number(req.params.id) || 0, cid(req)])).rows[0];
      if (!p) throw new HttpError(404, 'Produto não encontrado');
      if (p.parent_id) throw new HttpError(400, 'Uma variação não pode ter variações');
      if (p.kind === 'kit') throw new HttpError(400, 'Kits não têm variações');
      if (p.kind === 'simple') {
        const st = (await c.query('SELECT COALESCE(sum(quantity),0) AS q FROM stock WHERE product_id=$1', [p.id])).rows[0].q;
        if (Number(st) !== 0) throw new HttpError(400, `Este produto tem ${st} em estoque. Zere o estoque (ajuste) antes de transformá-lo em grade, ou crie a grade em um produto novo.`);
        await c.query("UPDATE products SET kind='group', updated_at=now() WHERE id=$1", [p.id]);
      }
      await actor(c, req, 'variação criada');
      const key = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k.toLowerCase(), String(o[k]).toLowerCase()]));
      const existing = new Set((await c.query('SELECT variant_attrs FROM products WHERE parent_id=$1', [p.id])).rows.map((r) => key(r.variant_attrs || {})));
      const created = [];
      for (const cmb of combos) {
        if (existing.has(key(cmb))) continue;
        const name = `${p.name} ${Object.values(cmb).join(' / ')}`.slice(0, 200);
        const v = (await c.query(`INSERT INTO products (company_id, name, category_id, brand_id, description, photo_url, unit, cost, price, min_stock, max_stock, ncm, cest, fiscal_origin, cfop,
            supplier_id, promo_price, promo_start, promo_end, wholesale_price, wholesale_min_qty, parent_id, variant_attrs)
          SELECT company_id, $2, category_id, brand_id, description, photo_url, unit, cost, price, min_stock, max_stock, ncm, cest, fiscal_origin, cfop,
            supplier_id, promo_price, promo_start, promo_end, wholesale_price, wholesale_min_qty, id, $3 FROM products WHERE id=$1 RETURNING id, name`, [p.id, name, JSON.stringify(cmb)])).rows[0];
        created.push(v);
      }
      await audit({ client: c, req, action: 'product.variants', entity: 'products', entityId: p.id, data: { attributes: attrs, created: created.length } });
      return { created: created.length, skipped: combos.length - created.length, variants: created };
    });
    res.status(201).json(out);
  });

  // ---------- Kit / combo ----------
  router.put('/products/:id/kit', requirePermission('products.edit'), async (req, res) => {
    const d = parse(z.object({ items: z.array(z.object({ product_id: z.coerce.number().int(), quantity: z.coerce.number().positive().max(100000) })).max(40) }), req.body);
    const id = Number(req.params.id) || 0;
    if (new Set(d.items.map((i) => i.product_id)).size !== d.items.length) throw new HttpError(400, 'Produto repetido no kit');
    const out = await db.tx(async (c) => {
      const p = (await c.query('SELECT * FROM products WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, cid(req)])).rows[0];
      if (!p) throw new HttpError(404, 'Produto não encontrado');
      if (p.kind === 'group' || p.parent_id) throw new HttpError(400, 'Produtos com variações não podem ser kit');
      if (d.items.some((i) => i.product_id === id)) throw new HttpError(400, 'O kit não pode conter ele mesmo');
      if (d.items.length) {
        const comps = (await c.query('SELECT id, kind FROM products WHERE company_id=$1 AND id = ANY($2)', [cid(req), d.items.map((i) => i.product_id)])).rows;
        if (comps.length !== d.items.length) throw new HttpError(400, 'Produto do kit inválido');
        if (comps.some((x) => x.kind !== 'simple')) throw new HttpError(400, 'O kit só pode conter produtos simples (não kits nem produtos com grade)');
      }
      if (p.kind === 'simple' && d.items.length) {
        const st = (await c.query('SELECT COALESCE(sum(quantity),0) AS q FROM stock WHERE product_id=$1', [id])).rows[0].q;
        if (Number(st) !== 0) throw new HttpError(400, `Este produto tem ${st} em estoque próprio. Zere o estoque antes de transformá-lo em kit (o kit usa o estoque dos componentes).`);
      }
      await actor(c, req, 'composição do kit');
      await c.query('DELETE FROM product_kit_items WHERE kit_id=$1', [id]);
      for (const i of d.items) await c.query('INSERT INTO product_kit_items (company_id, kit_id, product_id, quantity) VALUES ($1,$2,$3,$4)', [cid(req), id, i.product_id, i.quantity]);
      const kind = d.items.length ? 'kit' : 'simple';
      await c.query(`UPDATE products SET kind=$2, cost=CASE WHEN $2='kit' THEN COALESCE((SELECT sum(k.quantity*x.cost) FROM product_kit_items k JOIN products x ON x.id=k.product_id WHERE k.kit_id=$1),0) ELSE cost END, updated_at=now() WHERE id=$1`, [id, kind]);
      await audit({ client: c, req, action: 'product.kit', entity: 'products', entityId: id, data: { items: d.items } });
      return (await c.query('SELECT * FROM products WHERE id=$1', [id])).rows[0];
    });
    res.json(out);
  });

  // ---------- Historico de precos ----------
  router.get('/products/:id/price-history', async (req, res) => {
    const { rows } = await db.query(`SELECT h.created_at, h.old_price, h.new_price, h.old_cost, h.new_cost, h.source, u.name AS user_name FROM product_price_history h
      LEFT JOIN users u ON u.id=h.user_id AND u.company_id=h.company_id WHERE h.product_id=$1 AND h.company_id=$2 ORDER BY h.id DESC LIMIT 200`, [Number(req.params.id) || 0, cid(req)]);
    res.json(rows);
  });

  // ---------- Codigo de barras: dados publicos para agilizar o cadastro ----------
  router.get('/barcode-lookup/:code', async (req, res) => {
    const code = String(req.params.code || '').replace(/\D/g, '');
    if (!/^\d{8,14}$/.test(code)) throw new HttpError(400, 'Código de barras deve ter de 8 a 14 dígitos');
    const own = (await db.query('SELECT id, name, active FROM products WHERE company_id=$1 AND barcode=$2', [cid(req), code])).rows[0];
    if (own) return res.json({ exists: own });
    const found = await barcode.lookup(code);
    res.json({ found, ncm: found ? ncm.suggest(found.name) : null });
  });

  // ---------- NCM ----------
  router.get('/ncm/suggest', async (req, res) => res.json({ suggestion: ncm.suggest(String(req.query.name || '')) }));
  router.get('/ncm/search', async (req, res) => res.json(ncm.search(String(req.query.q || ''))));
  router.post('/products/ncm-suggest', async (req, res) => {
    const d = parse(z.object({ ids: z.array(z.coerce.number().int()).min(1).max(2000) }), req.body);
    const { rows } = await db.query('SELECT id, name, ncm FROM products WHERE company_id=$1 AND id = ANY($2) ORDER BY name', [cid(req), d.ids]);
    res.json(rows.map((r) => ({ ...r, suggestion: ncm.suggest(r.name) })));
  });
  router.post('/products/ncm-apply', requirePermission('products.edit'), async (req, res) => {
    const d = parse(z.object({ items: z.array(z.object({ id: z.coerce.number().int(), ncm: z.string().transform((v) => v.replace(/\D/g, '')).refine((v) => /^\d{8}$/.test(v), 'NCM deve ter 8 dígitos') })).min(1).max(2000) }), req.body);
    const n = await db.tx(async (c) => {
      let k = 0;
      for (const i of d.items) k += (await c.query('UPDATE products SET ncm=$3, updated_at=now() WHERE id=$1 AND company_id=$2', [i.id, cid(req), i.ncm])).rowCount;
      await audit({ client: c, req, action: 'product.ncm_bulk', entity: 'products', data: { count: k } });
      return k;
    });
    res.json({ updated: n });
  });

  // ---------- Sugestao de compra ----------
  router.get('/purchase-suggestions', async (req, res) => {
    const coverage = Math.min(180, Math.max(3, Number(req.query.coverage) || 30));
    const lead = Math.min(90, Math.max(0, Number(req.query.lead) || 7));
    const { rows } = await db.query(`
      WITH cons AS (SELECT product_id, -sum(quantity) AS used FROM stock_movements
                     WHERE company_id=$1 AND kind IN ('sale','sale_cancel','return') AND created_at >= now() - interval '30 days' GROUP BY product_id),
           lastp AS (SELECT DISTINCT ON (pi.product_id) pi.product_id, pu.supplier_id, pi.unit_cost FROM purchase_items pi JOIN purchases pu ON pu.id=pi.purchase_id
                     WHERE pu.company_id=$1 AND pu.status <> 'cancelled' ORDER BY pi.product_id, pu.id DESC),
           pend AS (SELECT pi.product_id, sum(pi.quantity) AS q FROM purchase_items pi JOIN purchases pu ON pu.id=pi.purchase_id
                     WHERE pu.company_id=$1 AND pu.status IN ('ordered','quote') GROUP BY pi.product_id)
      SELECT p.id, p.name, p.unit, p.cost, p.min_stock, p.max_stock, c.name AS category,
             COALESCE(p.supplier_id, lastp.supplier_id) AS supplier_id, s.name AS supplier,
             COALESCE((SELECT sum(quantity) FROM stock st WHERE st.product_id=p.id),0) AS stock,
             GREATEST(COALESCE(cons.used,0),0) AS used_30d, COALESCE(pend.q,0) AS on_order, lastp.unit_cost AS last_cost
        FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN cons ON cons.product_id=p.id LEFT JOIN lastp ON lastp.product_id=p.id
        LEFT JOIN pend ON pend.product_id=p.id LEFT JOIN suppliers s ON s.id=COALESCE(p.supplier_id, lastp.supplier_id)
       WHERE p.company_id=$1 AND p.active AND p.kind='simple'`, [cid(req)]);
    const out = [];
    for (const r of rows) {
      const daily = Number(r.used_30d) / 30;
      const stock = Number(r.stock) + Number(r.on_order);
      let need = Math.max(Math.ceil(daily * (lead + coverage)), Number(r.min_stock));
      if (r.max_stock != null && Number(r.max_stock) > 0) need = Math.max(Math.min(need, Number(r.max_stock)), Number(r.min_stock));
      const qty = Math.ceil(need - stock);
      if (qty <= 0 || (daily === 0 && Number(r.stock) > Number(r.min_stock))) continue;
      out.push({ ...r, daily: Math.round(daily * 100) / 100, days_left: daily > 0 ? Math.floor(Number(r.stock) / daily) : null, suggested: qty,
        unit_cost: Number(r.cost) > 0 ? Number(r.cost) : Number(r.last_cost || 0), urgent: Number(r.stock) <= Number(r.min_stock) || (daily > 0 && Number(r.stock) / daily <= lead) });
    }
    out.sort((a, b) => (a.days_left ?? 1e9) - (b.days_left ?? 1e9));
    const suppliers = (await db.query('SELECT id, name FROM suppliers WHERE company_id=$1 ORDER BY name', [cid(req)])).rows;
    res.json({ coverage, lead, rows: out, suppliers, purchases_enabled: (req.company.modules || []).includes('purchases') });
  });
}

module.exports = { storeRoutes, STOCK_EXPR, remainingLots };
