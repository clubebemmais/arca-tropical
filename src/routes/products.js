// Produtos: visao geral com indicadores de venda, detalhe do produto, edicao rapida e acoes em lote.
// Todas as consultas filtram por company_id.
const { z } = require('zod');
const db = require('../db');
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
       SELECT p.*, c.name AS category, b.name AS brand, COALESCE(st.stock,0) AS stock,
              CASE WHEN p.price > 0 THEN round((p.price - p.cost) / p.price * 100, 2) ELSE 0 END AS margin_pct,
              COALESCE(sl.sold_30d,0) AS sold_30d, COALESCE(sl.sold_prev_30d,0) AS sold_prev_30d, COALESCE(sl.revenue_30d,0) AS revenue_30d,
              COALESCE(sl.profit_30d,0) AS profit_30d, COALESCE(sl.revenue_90d,0) AS revenue_90d, sl.last_sale
         FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN brands b ON b.id=p.brand_id
         LEFT JOIN st ON st.product_id=p.id LEFT JOIN sl ON sl.product_id=p.id
        WHERE p.company_id=$1 ORDER BY p.name LIMIT 5000`, [c])).rows;
    const [categories, brands] = await Promise.all([
      db.query('SELECT id, name FROM categories WHERE company_id=$1 ORDER BY name', [c]),
      db.query('SELECT id, name FROM brands WHERE company_id=$1 ORDER BY name', [c]),
    ]);
    res.json({ products, categories: categories.rows, brands: brands.rows });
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
    res.json({ product: p, stock, weeks, totals, movements });
  });

  // Edicao rapida (preco, custo, estoque minimo)
  router.patch('/products/:id/quick', requirePermission('products.edit'), async (req, res) => {
    const d = parse(z.object({ price: z.coerce.number().nonnegative().optional(), cost: z.coerce.number().nonnegative().optional(), min_stock: z.coerce.number().min(0).optional() })
      .refine((v) => Object.keys(v).length > 0, 'Nada para alterar'), req.body);
    const sets = []; const vals = [Number(req.params.id), cid(req)];
    for (const k of ['price', 'cost', 'min_stock']) if (d[k] != null) { vals.push(k === 'min_stock' ? d[k] : round2(d[k])); sets.push(`${k}=$${vals.length}`); }
    const before = (await db.query('SELECT price, cost, min_stock FROM products WHERE id=$1 AND company_id=$2', vals.slice(0, 2))).rows[0];
    if (!before) throw new HttpError(404, 'Produto não encontrado');
    const { rows } = await db.query(`UPDATE products SET ${sets.join(',')}, updated_at=now() WHERE id=$1 AND company_id=$2 RETURNING *`, vals);
    await audit({ req, action: 'product.quick_update', entity: 'products', entityId: rows[0].id, data: { before, after: d } });
    res.json(rows[0]);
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
      const list = (await c.query('SELECT id, price, cost FROM products WHERE company_id=$1 AND id = ANY($2) FOR UPDATE', [cid(req), d.ids])).rows;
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
        updated++;
      }
      await audit({ client: c, req, action: 'product.bulk_' + d.action, entity: 'products', data: { ids: list.map((p) => p.id), value: d.value, rounding: d.rounding, updated, skipped } });
      return { updated, skipped, not_found: d.ids.length - list.length };
    });
    res.json(result);
  });
}

module.exports = { storeRoutes };
