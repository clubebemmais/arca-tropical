// Painel do Cliente - sistema da loja fisica. Toda consulta e filtrada por req.company.id.
const express = require('express');
const { z } = require('zod');
const ExcelJS = require('exceljs');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const storeSettings = require('../lib/storeSettings');
const { unitPrice } = require('../lib/pricing');
const { localDay } = require('../lib/day');
const round3 = (v) => Math.round(Number(v) * 1000) / 1000;
const {
  requireAuth, companyContext, requireWritable, requirePermission, requireModule, hasPermission, ALL_PERMISSIONS,
} = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth(), companyContext);
// Loja de demonstracao: bloqueia o que envia mensagens ou conecta servicos externos
const DEMO_BLOCKED = [/^\/staff/, /^\/settings\/mercadopago/, /^\/settings\/alerts/, /^\/apps\//, /^\/support\//, /^\/subscription\//, /^\/fiscal/, /^\/pix\//, /^\/credit\//, /^\/accounting\//, /^\/suggestions/, /^\/catalog/, /^\/fiscal\/provider/, /\/nfce$/, /^\/monthly-report\/send/, /^\/testimonial/];
router.use((req, res, next) => {
  if (req.company.is_demo && req.method !== 'GET' && DEMO_BLOCKED.some((r) => r.test(req.path)))
    throw new HttpError(403, 'Indisponível na demonstração. Crie sua conta grátis para usar este recurso.', { code: 'DEMO_LIMIT' });
  if (req.company.is_demo && req.method === 'PUT' && req.path === '/settings' && req.body?.alerts) throw new HttpError(403, 'Avisos por e-mail ficam indisponíveis na demonstração.', { code: 'DEMO_LIMIT' });
  next();
});
// Toda escrita exige assinatura apta (leitura e exportacao sempre liberadas)
// o registro de ponto do funcionario continua funcionando mesmo com a assinatura em modo somente leitura
router.use((req, res, next) => (req.method === 'GET' || req.path.startsWith('/subscription/') || req.path === '/me/clock' || req.path.startsWith('/accounting/') || req.path.startsWith('/suggestions') || req.path.startsWith('/training/') || req.path.startsWith('/changelog') || req.path.startsWith('/chat') ? next() : requireWritable(req, res, next)));

const cid = (req) => req.company.id;
const opt = z.string().trim().max(1000).optional().nullable();
const money = z.coerce.number().nonnegative();
const qty = z.coerce.number().positive();
// quantidade de item: 3 casas (o que fica gravado e o que e cobrado sao iguais)
const itemQty = z.coerce.number().positive().transform((v) => Math.round(v * 1000) / 1000).refine((v) => v >= 0.001, 'Quantidade muito pequena');

async function defaultBranch(c, companyId, branchId) {
  const { rows } = await c.query(
    'SELECT id FROM branches WHERE company_id=$1 AND active AND ($2::bigint IS NULL OR id=$2) ORDER BY id LIMIT 1', [companyId, branchId || null]);
  if (!rows[0]) throw new HttpError(400, 'Loja (filial) inválida');
  return rows[0].id;
}

// Autorizacao de supervisor: usuario atual com permissao OU credenciais de quem tem.
async function authorize(req, perm, authz) {
  if (hasPermission(req.user, perm)) return req.user.id;
  if (!authz?.email || !authz?.password) throw new HttpError(403, `Operação exige autorização (${perm})`, { code: 'AUTH_REQUIRED', permission: perm });
  const u = (await db.query("SELECT * FROM users WHERE email=$1 AND company_id=$2 AND status='active'", [authz.email.toLowerCase(), cid(req)])).rows[0];
  if (!u || !(await sec.verifyPassword(authz.password, u.password_hash)) || !hasPermission(u, perm))
    throw new HttpError(403, 'Autorização recusada');
  return u.id;
}
const authzSchema = z.object({ email: z.string(), password: z.string() }).optional();

async function stockMove(c, { companyId, branchId, productId, kind, delta, userId, reference, lot, expires_on, allowNegative = false }) {
  await c.query(`INSERT INTO stock (company_id, branch_id, product_id, quantity) VALUES ($1,$2,$3,0) ON CONFLICT (branch_id, product_id) DO NOTHING`,
    [companyId, branchId, productId]);
  const cur = (await c.query('SELECT quantity FROM stock WHERE branch_id=$1 AND product_id=$2 AND company_id=$3 FOR UPDATE', [branchId, productId, companyId])).rows[0];
  const next = Math.round((Number(cur.quantity) + Number(delta)) * 1000) / 1000;
  if (next < 0 && !allowNegative) {
    const p = (await c.query('SELECT name FROM products WHERE id=$1', [productId])).rows[0];
    throw new HttpError(409, `Estoque insuficiente: ${p?.name} (disponível ${cur.quantity})`);
  }
  await c.query('UPDATE stock SET quantity=$3 WHERE branch_id=$1 AND product_id=$2', [branchId, productId, next]);
  await c.query(`INSERT INTO stock_movements (company_id, branch_id, product_id, kind, quantity, balance_after, lot, expires_on, reference, user_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [companyId, branchId, productId, kind, delta, next, lot || null, expires_on || null, reference || null, userId]);
  return next;
}

/** Movimenta o saldo do cliente (cashback + vale-troca). amount positivo credita, negativo debita. */
async function balanceMove(c, { companyId, customerId, saleId, kind, amount, notes, userId }) {
  amount = round2(amount);
  if (!amount) return null;
  const cur = (await c.query('SELECT balance FROM customers WHERE id=$1 AND company_id=$2 FOR UPDATE', [customerId, companyId])).rows[0];
  if (!cur) throw new HttpError(400, 'Cliente inválido');
  const next = round2(Number(cur.balance) + amount);
  if (next < 0) throw new HttpError(400, `Saldo do cliente insuficiente (disponível R$ ${Number(cur.balance).toFixed(2)})`);
  await c.query('UPDATE customers SET balance=$2 WHERE id=$1', [customerId, next]);
  await c.query(`INSERT INTO customer_balance_moves (company_id, customer_id, sale_id, kind, amount, balance_after, notes, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [companyId, customerId, saleId || null, kind, amount, next, notes || null, userId || null]);
  return next;
}

// ================= DASHBOARD =================
router.get('/dashboard', async (req, res) => {
  const id = cid(req);
  const one = async (sql) => (await db.query(sql, [id])).rows[0];
  const sales = await one(`SELECT
    COALESCE(sum(total - returned_total) FILTER (WHERE created_at::date = CURRENT_DATE),0) AS today,
    count(*) FILTER (WHERE created_at::date = CURRENT_DATE) AS today_count,
    COALESCE(sum(total - returned_total) FILTER (WHERE created_at >= date_trunc('month', now())),0) AS month,
    count(*) FILTER (WHERE created_at >= date_trunc('month', now())) AS month_count,
    COALESCE(sum((total - returned_total) - (cost_total - returned_cost) - fee_total) FILTER (WHERE created_at >= date_trunc('month', now())),0) AS month_gross_profit,
    COALESCE(sum(fee_total) FILTER (WHERE created_at >= date_trunc('month', now())),0) AS month_fees
    FROM sales WHERE company_id=$1 AND status='completed'`);
  const fin = await one(`SELECT
    (SELECT COALESCE(sum(amount),0) FROM accounts_payable WHERE company_id=$1 AND status='open') AS payable,
    (SELECT COALESCE(sum(amount),0) FROM accounts_receivable WHERE company_id=$1 AND status='open') AS receivable,
    (SELECT COALESCE(sum(amount),0) FROM financial_transactions WHERE company_id=$1 AND kind='expense' AND occurred_on >= date_trunc('month', now())) AS expenses_month`);
  const items = await one(`SELECT COALESCE(sum(si.quantity),0) AS sold FROM sale_items si JOIN sales s ON s.id=si.sale_id
    WHERE s.company_id=$1 AND s.status='completed' AND s.created_at >= date_trunc('month', now())`);
  const low = (await db.query(`SELECT p.id, p.name, p.min_stock, COALESCE(sum(st.quantity),0) AS quantity FROM products p
    LEFT JOIN stock st ON st.product_id=p.id WHERE p.company_id=$1 AND p.active AND p.kind='simple' GROUP BY p.id
    HAVING COALESCE(sum(st.quantity),0) <= p.min_stock ORDER BY quantity LIMIT 10`, [id])).rows;
  const top = (await db.query(`SELECT p.name, sum(si.quantity) AS qty, sum(si.total) AS total FROM sale_items si
    JOIN sales s ON s.id=si.sale_id JOIN products p ON p.id=si.product_id
    WHERE s.company_id=$1 AND s.status='completed' AND s.created_at >= date_trunc('month', now())
    GROUP BY p.name ORDER BY total DESC LIMIT 10`, [id])).rows;
  const sellers = (await db.query(`SELECT COALESCE(u.name,'—') AS name, count(*) AS sales, sum(s.total - s.returned_total) AS total FROM sales s
    LEFT JOIN users u ON u.id=s.seller_id WHERE s.company_id=$1 AND s.status='completed' AND s.created_at >= date_trunc('month', now())
    GROUP BY u.name ORDER BY total DESC`, [id])).rows;
  const daily = (await db.query(`SELECT to_char(d,'YYYY-MM-DD') AS day, COALESCE((SELECT sum(total - returned_total) FROM sales s WHERE s.company_id=$1 AND s.status='completed' AND s.created_at::date=d),0) AS total
    FROM generate_series(CURRENT_DATE - 29, CURRENT_DATE, interval '1 day') d ORDER BY d`, [id])).rows;
  const cash = (await db.query(`SELECT cr.id, b.name AS branch, cr.opened_at, cr.opening_amount FROM cash_registers cr JOIN branches b ON b.id=cr.branch_id
    WHERE cr.company_id=$1 AND cr.status='open'`, [id])).rows;
  const canFin = hasPermission(req.user, 'finance.view');
  const cmp = await one(`SELECT
    COALESCE(sum(total - returned_total) FILTER (WHERE created_at::date = CURRENT_DATE - 1),0) AS yesterday,
    count(*) FILTER (WHERE created_at::date = CURRENT_DATE - 1) AS yesterday_count,
    COALESCE(sum(total - returned_total) FILTER (WHERE created_at >= date_trunc('month', now()) - interval '1 month' AND created_at < now() - interval '1 month'),0) AS last_month_to_date
    FROM sales WHERE company_id=$1 AND status='completed'`);
  const hourly = (await db.query(`SELECT h AS hour, COALESCE((SELECT sum(total - returned_total) FROM sales s WHERE s.company_id=$1 AND s.status='completed' AND s.created_at::date=CURRENT_DATE AND extract(hour from s.created_at)=h),0) AS total
    FROM generate_series(6, 23) h ORDER BY h`, [id])).rows;
  const methods = (await db.query(`SELECT p.method, sum(p.amount) AS total FROM payments p JOIN sales s ON s.id=p.sale_id
    WHERE s.company_id=$1 AND s.status='completed' AND s.created_at >= date_trunc('month', now()) GROUP BY p.method ORDER BY total DESC`, [id])).rows;
  const recent = hasPermission(req.user, 'sales.view') ? (await db.query(`SELECT s.id, s.total, s.created_at, s.status, c.name AS customer, u.name AS seller,
      (SELECT count(*) FROM sale_items si WHERE si.sale_id=s.id) AS items FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.seller_id
      WHERE s.company_id=$1 ORDER BY s.id DESC LIMIT 8`, [id])).rows : [];
  const overdue = canFin ? await one(`SELECT
    (SELECT count(*) FROM accounts_payable WHERE company_id=$1 AND status='open' AND due_date < CURRENT_DATE) AS payables,
    (SELECT COALESCE(sum(amount),0) FROM accounts_payable WHERE company_id=$1 AND status='open' AND due_date <= CURRENT_DATE + 3) AS payables_due_soon,
    (SELECT count(*) FROM accounts_receivable WHERE company_id=$1 AND status='open' AND due_date < CURRENT_DATE) AS receivables`) : null;
  res.json({
    compare: cmp, hourly, methods, recent, overdue,
    sales, items_sold_month: items.sold,
    ticket_avg: sales.month_count ? round2(sales.month / sales.month_count) : 0,
    estimated_profit_month: canFin ? round2(sales.month_gross_profit - fin.expenses_month) : null,
    finance: canFin ? fin : null, low_stock: low, top_products: top, sellers, daily, open_cash: cash,
    company: { name: req.company.trade_name, plan: req.company.plan_name, subscription_status: req.company.sub_status, writable: req.company.writable, modules: req.company.modules },
  });
});

// ================= FILIAIS (LOJAS) =================
router.get('/branches', async (req, res) => res.json((await db.query('SELECT * FROM branches WHERE company_id=$1 ORDER BY id', [cid(req)])).rows));
router.post('/branches', requirePermission('staff.manage'), async (req, res) => {
  const d = parse(z.object({ name: z.string().min(2), address: opt }), req.body);
  const n = (await db.query('SELECT count(*) AS n FROM branches WHERE company_id=$1 AND active', [cid(req)])).rows[0].n;
  if (n >= req.company.max_branches) throw new HttpError(403, `Limite do plano: ${req.company.max_branches} loja(s). Faça upgrade para adicionar mais.`, { code: 'PLAN_LIMIT' });
  const { rows } = await db.query('INSERT INTO branches (company_id, name, address) VALUES ($1,$2,$3) RETURNING *', [cid(req), d.name, d.address]);
  await audit({ req, action: 'branch.created', entity: 'branches', entityId: rows[0].id });
  res.status(201).json(rows[0]);
});

// ================= CATEGORIAS / MARCAS =================
for (const t of ['categories', 'brands']) {
  router.get('/' + t, async (req, res) => res.json((await db.query(`SELECT * FROM ${t} WHERE company_id=$1 ORDER BY name`, [cid(req)])).rows));
  router.post('/' + t, requirePermission('products.edit'), async (req, res) => {
    const { name } = parse(z.object({ name: z.string().trim().min(1) }), req.body);
    const { rows } = await db.query(`INSERT INTO ${t} (company_id, name) VALUES ($1,$2) ON CONFLICT (company_id, name) DO UPDATE SET name=EXCLUDED.name RETURNING *`, [cid(req), name]);
    res.status(201).json(rows[0]);
  });
}

// ================= PRODUTOS =================
const productSchema = z.object({
  name: z.string().trim().min(1), internal_code: opt, barcode: opt, sku: opt,
  category_id: z.coerce.number().int().optional().nullable(), brand_id: z.coerce.number().int().optional().nullable(),
  description: opt, photo_url: opt, unit: z.string().max(6).optional(), cost: money.optional(), price: money,
  min_stock: z.coerce.number().min(0).optional(), max_stock: z.coerce.number().min(0).optional().nullable(),
  ncm: opt, cest: opt, fiscal_origin: opt, active: z.boolean().optional(), cfop: z.string().trim().regex(/^\d{4}$/, 'CFOP deve ter 4 dígitos').optional().nullable().or(z.literal('')),
});
async function checkRefs(req, d) {
  for (const [field, table] of [['category_id', 'categories'], ['brand_id', 'brands']]) {
    if (d[field]) {
      const ok = await db.query(`SELECT 1 FROM ${table} WHERE id=$1 AND company_id=$2`, [d[field], cid(req)]);
      if (!ok.rows.length) throw new HttpError(400, `${field} inválido`);
    }
  }
}
const productCols = ['name', 'internal_code', 'barcode', 'sku', 'category_id', 'brand_id', 'description', 'photo_url', 'unit', 'cost', 'price', 'min_stock', 'max_stock', 'ncm', 'cest', 'fiscal_origin', 'active', 'cfop'];
const productVals = (d) => [d.name, d.internal_code || null, d.barcode || null, d.sku || null, d.category_id || null, d.brand_id || null, d.description || null,
  d.photo_url || null, d.unit || 'UN', d.cost ?? 0, d.price, d.min_stock ?? 0, d.max_stock ?? null, d.ncm || null, d.cest || null, d.fiscal_origin || null, d.active !== false, d.cfop || null];
// Campos extras (promocao, atacado, fornecedor): gravados a parte para a importacao do Excel nao apaga-los
const productExtra = z.object({
  supplier_id: z.coerce.number().int().optional().nullable(),
  promo_price: z.coerce.number().nonnegative().optional().nullable(), promo_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')),
  promo_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')),
  wholesale_price: z.coerce.number().nonnegative().optional().nullable(), wholesale_min_qty: z.coerce.number().positive().optional().nullable(),
});
async function saveExtras(c, req, id, d) {
  const promo = d.promo_price != null && d.promo_price !== '' ? round2(d.promo_price) : null;
  const ps = promo != null && d.promo_start ? d.promo_start : null, pe = promo != null && d.promo_end ? d.promo_end : null;
  if (ps && pe && pe < ps) throw new HttpError(400, 'O fim da promoção deve ser depois do início');
  const wp = d.wholesale_price != null && d.wholesale_min_qty != null ? round2(d.wholesale_price) : null;
  if ((d.wholesale_price != null) !== (d.wholesale_min_qty != null)) throw new HttpError(400, 'Para preço de atacado, informe o preço e a quantidade mínima');
  if (d.supplier_id && !(await c.query('SELECT 1 FROM suppliers WHERE id=$1 AND company_id=$2', [d.supplier_id, cid(req)])).rows.length) throw new HttpError(400, 'Fornecedor inválido');
  await c.query(`UPDATE products SET supplier_id=$3, promo_price=$4, promo_start=$5, promo_end=$6, wholesale_price=$7, wholesale_min_qty=$8 WHERE id=$1 AND company_id=$2`,
    [id, cid(req), d.supplier_id || null, promo, ps, pe, wp, wp != null ? d.wholesale_min_qty : null]);
}
/** Identifica quem alterou preco/custo para o historico (vale so dentro da transacao). */
const actor = (c, req, source) => c.query("SELECT set_config('arca.user_id', $1, true), set_config('arca.source', $2, true)", [String(req.user.id), source]);
const uniqueErr = (e) => { if (e.code === '23505') throw new HttpError(409, 'Código de barras ou SKU já cadastrado nesta empresa'); throw e; };

const { STOCK_EXPR, remainingLots } = require('./products');
router.get('/products', async (req, res) => {
  const { q, low, barcode, inactive } = req.query;
  const { rows } = await db.query(
    `SELECT p.*, c.name AS category, b.name AS brand, ${STOCK_EXPR} AS stock,
            CASE WHEN p.price > 0 THEN round((p.price - p.cost) / p.price * 100, 2) ELSE 0 END AS margin_pct
       FROM products p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN brands b ON b.id=p.brand_id
      WHERE p.company_id=$1 AND ($2::text IS NULL OR p.name ILIKE '%'||$2||'%' OR p.sku ILIKE $2||'%' OR p.internal_code ILIKE $2||'%' OR p.barcode = $2)
        AND ($3::text IS NULL OR p.barcode=$3) AND ($4::boolean OR p.active)
      ORDER BY p.name LIMIT 1000`, [cid(req), q || null, barcode || null, inactive === 'true']);
  res.json(low === 'true' ? rows.filter((r) => Number(r.stock) <= Number(r.min_stock)) : rows);
});
router.get('/products/:id', async (req, res) => {
  const p = (await db.query('SELECT * FROM products WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
  if (!p) throw new HttpError(404, 'Produto não encontrado');
  p.stock = (await db.query('SELECT s.branch_id, b.name AS branch, s.quantity FROM stock s JOIN branches b ON b.id=s.branch_id WHERE s.product_id=$1 AND s.company_id=$2', [p.id, cid(req)])).rows;
  res.json(p);
});
router.post('/products', requirePermission('products.edit'), async (req, res) => {
  const d = parse(productSchema.merge(productExtra).extend({ initial_stock: z.coerce.number().min(0).optional(), branch_id: z.coerce.number().int().optional() }), req.body);
  await checkRefs(req, d);
  const out = await db.tx(async (c) => {
    await actor(c, req, 'cadastro');
    const p = (await c.query(`INSERT INTO products (company_id, ${productCols.join(',')}) VALUES ($1,${productCols.map((_, i) => '$' + (i + 2)).join(',')}) RETURNING *`,
      [cid(req), ...productVals(d)]).catch(uniqueErr)).rows[0];
    if (d.initial_stock > 0) {
      const branch = await defaultBranch(c, cid(req), d.branch_id);
      await stockMove(c, { companyId: cid(req), branchId: branch, productId: p.id, kind: 'in', delta: d.initial_stock, userId: req.user.id, reference: 'Estoque inicial' });
    }
    await saveExtras(c, req, p.id, d);
    await audit({ client: c, req, action: 'product.created', entity: 'products', entityId: p.id });
    return (await c.query('SELECT * FROM products WHERE id=$1', [p.id])).rows[0];
  });
  res.status(201).json(out);
});
router.put('/products/:id', requirePermission('products.edit'), async (req, res) => {
  const d = parse(productSchema.merge(productExtra), req.body);
  await checkRefs(req, d);
  const row = await db.tx(async (c) => {
    await actor(c, req, 'edição do cadastro');
    const { rows } = await c.query(`UPDATE products SET ${productCols.map((k, i) => `${k}=$${i + 3}`).join(',')}, updated_at=now() WHERE id=$1 AND company_id=$2 RETURNING *`,
      [req.params.id, cid(req), ...productVals(d)]).catch(uniqueErr);
    if (!rows[0]) throw new HttpError(404, 'Produto não encontrado');
    if (rows[0].kind === 'kit') await c.query(`UPDATE products SET cost=COALESCE((SELECT sum(k.quantity*p.cost) FROM product_kit_items k JOIN products p ON p.id=k.product_id WHERE k.kit_id=$1),0) WHERE id=$1`, [rows[0].id]);
    await saveExtras(c, req, rows[0].id, d);
    await audit({ client: c, req, action: 'product.updated', entity: 'products', entityId: rows[0].id, data: { price: d.price, cost: d.cost } });
    return (await c.query('SELECT * FROM products WHERE id=$1', [rows[0].id])).rows[0];
  });
  res.json(row);
});
router.delete('/products/:id', requirePermission('products.edit'), async (req, res) => {
  const { rows } = await db.query('UPDATE products SET active=false, updated_at=now() WHERE id=$1 AND company_id=$2 RETURNING id', [req.params.id, cid(req)]);
  if (!rows[0]) throw new HttpError(404, 'Produto não encontrado');
  await db.query('UPDATE products SET active=false, updated_at=now() WHERE parent_id=$1 AND company_id=$2', [req.params.id, cid(req)]);
  await audit({ req, action: 'product.deactivated', entity: 'products', entityId: req.params.id });
  res.json({ ok: true });
});

const XLS_COLS = [['name', 'Nome'], ['internal_code', 'Código interno'], ['barcode', 'Código de barras'], ['sku', 'SKU'], ['unit', 'Unidade'],
  ['cost', 'Custo'], ['price', 'Preço de venda'], ['min_stock', 'Estoque mínimo'], ['max_stock', 'Estoque máximo'], ['ncm', 'NCM'], ['cest', 'CEST'], ['fiscal_origin', 'Origem fiscal'], ['stock', 'Estoque atual']];

router.get('/products-export.xlsx', async (req, res) => {
  const rows = (await db.query(`SELECT p.*, COALESCE((SELECT sum(quantity) FROM stock s WHERE s.product_id=p.id),0) AS stock FROM products p WHERE company_id=$1 AND active ORDER BY name`, [cid(req)])).rows;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Produtos');
  ws.columns = XLS_COLS.map(([key, header]) => ({ key, header, width: key === 'name' ? 40 : 16 }));
  ws.getRow(1).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="produtos.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

// Importacao: corpo binario .xlsx (Content-Type application/octet-stream). Atualiza por SKU/codigo de barras ou cria.
router.post('/products-import', requirePermission('products.edit'), express.raw({ type: '*/*', limit: '10mb' }), async (req, res) => {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(req.body); } catch { throw new HttpError(400, 'Arquivo .xlsx inválido'); }
  const ws = wb.worksheets[0];
  const header = ws.getRow(1).values.map((v) => String(v || '').trim().toLowerCase());
  const idx = Object.fromEntries(XLS_COLS.map(([k, h]) => [k, header.indexOf(h.toLowerCase())]));
  if (idx.name < 0 || idx.price < 0) throw new HttpError(400, 'Planilha precisa das colunas "Nome" e "Preço de venda" (use o modelo exportado)');
  const result = { created: 0, updated: 0, errors: [] };
  const cell = (row, k) => { if (idx[k] < 0) return undefined; const v = row.getCell(idx[k]).value; return v && typeof v === 'object' && 'result' in v ? v.result : v; };
  const branch = await defaultBranch(db, cid(req));
  for (let i = 2; i <= ws.rowCount; i++) {
    const row = ws.getRow(i);
    if (!cell(row, 'name')) continue;
    const raw = Object.fromEntries(XLS_COLS.filter(([k]) => k !== 'stock').map(([k]) => [k, cell(row, k) == null ? undefined : String(cell(row, k))]));
    const r = productSchema.safeParse(raw);
    if (!r.success) { result.errors.push({ line: i, error: r.error.issues[0].path.join('.') + ': ' + r.error.issues[0].message }); continue; }
    const d = r.data;
    try {
      await db.tx(async (c) => {
        await actor(c, req, 'importação Excel');
        const ex = (await c.query('SELECT id FROM products WHERE company_id=$1 AND ((sku IS NOT NULL AND sku=$2) OR (barcode IS NOT NULL AND barcode=$3)) LIMIT 1', [cid(req), d.sku || null, d.barcode || null])).rows[0];
        let pid;
        if (ex) {
          await c.query(`UPDATE products SET ${productCols.map((k, j) => `${k}=$${j + 3}`).join(',')}, updated_at=now() WHERE id=$1 AND company_id=$2`, [ex.id, cid(req), ...productVals(d)]);
          pid = ex.id; result.updated++;
        } else {
          pid = (await c.query(`INSERT INTO products (company_id, ${productCols.join(',')}) VALUES ($1,${productCols.map((_, j) => '$' + (j + 2)).join(',')}) RETURNING id`, [cid(req), ...productVals(d)])).rows[0].id;
          result.created++;
        }
        const st = cell(row, 'stock');
        if (st != null && st !== '' && !Number.isNaN(Number(st))) {
          const cur = (await c.query('SELECT quantity FROM stock WHERE branch_id=$1 AND product_id=$2', [branch, pid])).rows[0]?.quantity || 0;
          const delta = Number(st) - Number(cur);
          if (delta !== 0) await stockMove(c, { companyId: cid(req), branchId: branch, productId: pid, kind: 'inventory', delta, userId: req.user.id, reference: 'Importação Excel', allowNegative: true });
        }
      });
    } catch (e) { result.errors.push({ line: i, error: e.code === '23505' ? 'código duplicado' : e.message }); }
  }
  await audit({ req, action: 'product.imported', entity: 'products', data: { created: result.created, updated: result.updated, errors: result.errors.length } });
  res.json(result);
});

// ================= ESTOQUE =================
router.get('/stock', requirePermission('stock.view'), async (req, res) => {
  const { rows } = await db.query(`SELECT p.id AS product_id, p.name, p.sku, p.barcode, p.unit, p.cost, p.min_stock, p.max_stock, b.id AS branch_id, b.name AS branch, COALESCE(s.quantity,0) AS quantity
    FROM products p CROSS JOIN branches b LEFT JOIN stock s ON s.product_id=p.id AND s.branch_id=b.id
    WHERE p.company_id=$1 AND b.company_id=$1 AND p.active AND p.kind='simple' AND b.active AND ($2::bigint IS NULL OR b.id=$2) ORDER BY p.name, b.id`, [cid(req), req.query.branch_id || null]);
  res.json(rows);
});
router.get('/stock/movements', requirePermission('stock.view'), async (req, res) => {
  const { rows } = await db.query(`SELECT m.*, p.name AS product, b.name AS branch, u.name AS user_name FROM stock_movements m
    JOIN products p ON p.id=m.product_id JOIN branches b ON b.id=m.branch_id LEFT JOIN users u ON u.id=m.user_id
    WHERE m.company_id=$1 AND ($2::bigint IS NULL OR m.product_id=$2) ORDER BY m.id DESC LIMIT 500`, [cid(req), req.query.product_id || null]);
  res.json(rows);
});
router.post('/stock/movements', requirePermission('products.edit'), async (req, res) => {
  const d = parse(z.object({
    product_id: z.coerce.number().int(), branch_id: z.coerce.number().int().optional(), kind: z.enum(['in', 'out', 'adjust', 'inventory']),
    quantity: z.coerce.number(), lot: opt, expires_on: opt, reference: opt, unit_cost: money.optional(),
  }), req.body);
  const out = await db.tx(async (c) => {
    const p = (await c.query('SELECT id, cost, kind FROM products WHERE id=$1 AND company_id=$2', [d.product_id, cid(req)])).rows[0];
    if (!p) throw new HttpError(404, 'Produto não encontrado');
    if (p.kind !== 'simple') throw new HttpError(400, p.kind === 'kit' ? 'Kit não tem estoque próprio: movimente os produtos que o compõem' : 'Produto com variações: movimente o estoque de cada variação');
    await actor(c, req, 'entrada de estoque');
    const branch = await defaultBranch(c, cid(req), d.branch_id);
    let delta = d.quantity;
    if (d.kind === 'in') { if (delta <= 0) throw new HttpError(400, 'Quantidade deve ser positiva'); }
    else if (d.kind === 'out') { if (delta <= 0) throw new HttpError(400, 'Quantidade deve ser positiva'); delta = -delta; }
    else if (d.kind === 'inventory') {
      if (delta < 0) throw new HttpError(400, 'Contagem não pode ser negativa');
      const cur = (await c.query('SELECT quantity FROM stock WHERE branch_id=$1 AND product_id=$2', [branch, p.id])).rows[0]?.quantity || 0;
      delta = d.quantity - Number(cur);
    }
    const balance = await stockMove(c, { companyId: cid(req), branchId: branch, productId: p.id, kind: d.kind, delta, userId: req.user.id, reference: d.reference, lot: d.lot, expires_on: d.expires_on, allowNegative: d.kind !== 'out' });
    if (d.kind === 'in' && d.unit_cost != null) await c.query('UPDATE products SET cost=$3 WHERE id=$1 AND company_id=$2', [p.id, cid(req), d.unit_cost]);
    await audit({ client: c, req, action: 'stock.' + d.kind, entity: 'products', entityId: p.id, data: { delta, balance } });
    return { balance };
  });
  res.status(201).json(out);
});
router.post('/stock/transfer', requirePermission('products.edit'), async (req, res) => {
  const d = parse(z.object({ product_id: z.coerce.number().int(), from_branch_id: z.coerce.number().int(), to_branch_id: z.coerce.number().int(), quantity: qty }), req.body);
  if (d.from_branch_id === d.to_branch_id) throw new HttpError(400, 'Lojas de origem e destino iguais');
  await db.tx(async (c) => {
    const p = (await c.query('SELECT id, kind FROM products WHERE id=$1 AND company_id=$2', [d.product_id, cid(req)])).rows[0];
    if (!p) throw new HttpError(404, 'Produto não encontrado');
    if (p.kind !== 'simple') throw new HttpError(400, 'Transfira os produtos do kit ou as variações individualmente');
    const from = await defaultBranch(c, cid(req), d.from_branch_id);
    const to = await defaultBranch(c, cid(req), d.to_branch_id);
    const ref = `Transferência ${from}→${to}`;
    await stockMove(c, { companyId: cid(req), branchId: from, productId: p.id, kind: 'transfer_out', delta: -d.quantity, userId: req.user.id, reference: ref });
    await stockMove(c, { companyId: cid(req), branchId: to, productId: p.id, kind: 'transfer_in', delta: d.quantity, userId: req.user.id, reference: ref });
    await audit({ client: c, req, action: 'stock.transfer', entity: 'products', entityId: p.id, data: d });
  });
  res.json({ ok: true });
});
router.get('/stock/stale', requirePermission('stock.view'), async (req, res) => {
  const days = Number(req.query.days || 60);
  const { rows } = await db.query(`SELECT p.id, p.name, COALESCE(sum(s.quantity),0) AS quantity,
      (SELECT max(sa.created_at) FROM sale_items si JOIN sales sa ON sa.id=si.sale_id WHERE si.product_id=p.id AND sa.status='completed') AS last_sale
    FROM products p LEFT JOIN stock s ON s.product_id=p.id WHERE p.company_id=$1 AND p.active GROUP BY p.id
    HAVING COALESCE(sum(s.quantity),0) > 0 AND COALESCE((SELECT max(sa.created_at) FROM sale_items si JOIN sales sa ON sa.id=si.sale_id WHERE si.product_id=p.id AND sa.status='completed'), '1970-01-01') < now() - ($2 || ' days')::interval
    ORDER BY last_sale NULLS FIRST`, [cid(req), String(days)]);
  res.json(rows);
});
router.get('/stock/expiring', requirePermission('stock.view'), async (req, res) => {
  // Lotes que ainda estao em estoque (FIFO) e vencem em ate 30 dias (ou ja venceram)
  const lots = await remainingLots(cid(req));
  const limit = new Date(Date.now() + 30 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const ids = [...lots.keys()];
  const names = new Map(ids.length ? (await db.query('SELECT id, name FROM products WHERE company_id=$1 AND id = ANY($2)', [cid(req), ids])).rows.map((r) => [Number(r.id), r.name]) : []);
  const rows = [];
  for (const [pid, l] of lots) for (const x of l) if (x.expires_on <= limit) rows.push({ product_id: pid, name: names.get(pid), lot: x.lot, expires_on: x.expires_on, branch: x.branch, quantity: x.quantity });
  res.json(rows.sort((a, b) => a.expires_on.localeCompare(b.expires_on)));
});

// ================= CAIXA =================
router.get('/cash/current', async (req, res) => {
  const branch = await defaultBranch(db, cid(req), req.query.branch_id);
  const cr = (await db.query(`SELECT * FROM cash_registers WHERE company_id=$1 AND branch_id=$2 AND status='open'`, [cid(req), branch])).rows[0];
  if (!cr) return res.json({ open: false, branch_id: branch });
  const sum = (await db.query(`SELECT method, kind, sum(amount) AS total FROM cash_movements WHERE cash_register_id=$1 GROUP BY method, kind ORDER BY method, kind`, [cr.id])).rows;
  const expectedCash = (await db.query(`SELECT COALESCE(sum(amount),0) AS v FROM cash_movements WHERE cash_register_id=$1 AND method='cash'`, [cr.id])).rows[0].v;
  // fechamento cego: o operador nao ve quanto deveria ter na gaveta (so o gerente)
  if (await blindFor(req)) return res.json({ open: true, register: cr, summary: null, expected_cash: null, blind: true });
  res.json({ open: true, register: cr, summary: sum, expected_cash: expectedCash });
});
const isManagerRole = (u) => ['owner', 'manager'].includes(u.role) || (u.permissions || []).includes('finance.view');
async function blindFor(req) { return !isManagerRole(req.user) && Boolean((await storeSettings.get(cid(req))).pdv?.blind_close); }
router.post('/cash/open', requirePermission('sales.create'), async (req, res) => {
  const d = parse(z.object({ branch_id: z.coerce.number().int().optional(), opening_amount: money.default(0) }), req.body);
  const out = await db.tx(async (c) => {
    const branch = await defaultBranch(c, cid(req), d.branch_id);
    const cr = (await c.query(`INSERT INTO cash_registers (company_id, branch_id, opened_by, opening_amount) VALUES ($1,$2,$3,$4) RETURNING *`,
      [cid(req), branch, req.user.id, d.opening_amount]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe caixa aberto nesta loja'); throw e; })).rows[0];
    await c.query(`INSERT INTO cash_movements (company_id, cash_register_id, kind, method, amount, user_id) VALUES ($1,$2,'opening','cash',$3,$4)`, [cid(req), cr.id, d.opening_amount, req.user.id]);
    await audit({ client: c, req, action: 'cash.opened', entity: 'cash_registers', entityId: cr.id, data: { opening_amount: d.opening_amount } });
    return cr;
  });
  res.status(201).json(out);
});
router.post('/cash/:id/movement', requirePermission('sales.create'), async (req, res) => {
  const d = parse(z.object({ kind: z.enum(['withdrawal', 'supply']), amount: qty, notes: opt, authorization: authzSchema }), req.body);
  if (d.kind === 'withdrawal') await authorize(req, 'finance.view', d.authorization);
  await db.tx(async (c) => {
    const cr = (await c.query(`SELECT * FROM cash_registers WHERE id=$1 AND company_id=$2 AND status='open' FOR UPDATE`, [req.params.id, cid(req)])).rows[0];
    if (!cr) throw new HttpError(404, 'Caixa aberto não encontrado');
    if (d.kind === 'withdrawal') {
      const cash = (await c.query(`SELECT COALESCE(sum(amount),0) AS v FROM cash_movements WHERE cash_register_id=$1 AND method='cash'`, [cr.id])).rows[0].v;
      if (d.amount > cash) throw new HttpError(400, (await blindFor(req)) ? 'Valor maior que o dinheiro do caixa' : `Saldo em dinheiro insuficiente (R$ ${cash.toFixed(2)})`);
    }
    await c.query(`INSERT INTO cash_movements (company_id, cash_register_id, kind, method, amount, notes, user_id) VALUES ($1,$2,$3,'cash',$4,$5,$6)`,
      [cid(req), cr.id, d.kind, d.kind === 'withdrawal' ? -d.amount : d.amount, d.notes, req.user.id]);
    await audit({ client: c, req, action: 'cash.' + d.kind, entity: 'cash_registers', entityId: cr.id, data: { amount: d.amount, notes: d.notes } });
  });
  res.status(201).json({ ok: true });
});
router.post('/cash/:id/close', requirePermission('sales.create'), async (req, res) => {
  const d = parse(z.object({ closing_amount: money }), req.body);
  const out = await db.tx(async (c) => {
    const cr = (await c.query(`SELECT * FROM cash_registers WHERE id=$1 AND company_id=$2 AND status='open' FOR UPDATE`, [req.params.id, cid(req)])).rows[0];
    if (!cr) throw new HttpError(404, 'Caixa aberto não encontrado');
    const expected = (await c.query(`SELECT COALESCE(sum(amount),0) AS v FROM cash_movements WHERE cash_register_id=$1 AND method='cash'`, [cr.id])).rows[0].v;
    const diff = round2(d.closing_amount - expected);
    const r = (await c.query(`UPDATE cash_registers SET status='closed', closed_by=$2, closed_at=now(), expected_amount=$3, closing_amount=$4, difference=$5 WHERE id=$1 RETURNING *`,
      [cr.id, req.user.id, expected, d.closing_amount, diff])).rows[0];
    await audit({ client: c, req, action: 'cash.closed', entity: 'cash_registers', entityId: cr.id, data: { expected, closing: d.closing_amount, difference: diff } });
    // diferenca no caixa: o gerente fica sabendo na hora
    if (Math.abs(diff) >= 0.01) await c.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'message',$2,$3)",
      [cid(req), `🧮 Caixa #${cr.id} fechado com ${diff > 0 ? 'sobra' : 'falta'} de R$ ${Math.abs(diff).toFixed(2).replace('.', ',')}`, `Fechado por ${req.user.name}. Esperado R$ ${Number(expected).toFixed(2).replace('.', ',')}, contado R$ ${Number(d.closing_amount).toFixed(2).replace('.', ',')}. Veja em Relatórios → Caixa.`]);
    return r;
  });
  if (await blindFor(req)) return res.json({ id: out.id, status: out.status, closed_at: out.closed_at, closing_amount: out.closing_amount, blind: true });
  res.json(out);
});
router.get('/cash/history', async (req, res) => {
  const blind = await blindFor(req);
  const { rows } = await db.query(`SELECT cr.*, b.name AS branch, uo.name AS opened_by_name, uc.name AS closed_by_name FROM cash_registers cr
    JOIN branches b ON b.id=cr.branch_id JOIN users uo ON uo.id=cr.opened_by LEFT JOIN users uc ON uc.id=cr.closed_by
    WHERE cr.company_id=$1 ORDER BY cr.id DESC LIMIT 200`, [cid(req)]);
  res.json(blind ? rows.map(({ expected_amount, difference, ...r }) => r) : rows);
});

// ================= VENDAS (PDV) =================
const saleSchema = z.object({
  client_uuid: z.string().uuid(),
  branch_id: z.coerce.number().int().optional(),
  customer_id: z.coerce.number().int().optional().nullable(),
  seller_id: z.coerce.number().int().optional().nullable(),
  items: z.array(z.union([
    z.object({ product_id: z.coerce.number().int(), quantity: itemQty, discount: money.optional() }),
    // Item avulso: produto nao cadastrado, descricao e valor livres (exige permissao de desconto ou autorizacao)
    z.object({ description: z.string().trim().min(1).max(120), unit_price: z.coerce.number().positive().max(1000000), quantity: itemQty, discount: money.optional() }),
  ])).min(1).max(500),
  discount: money.optional(),
  payments: z.array(z.object({
    method: z.enum(['cash', 'pix', 'debit', 'credit', 'transfer', 'store_credit', 'balance', 'exchange']), amount: qty,
    exchange_id: z.coerce.number().int().optional().nullable(),
    installments: z.coerce.number().int().min(1).max(24).optional(),
    pix_charge_id: z.coerce.number().int().optional().nullable(),
    point_order_id: z.coerce.number().int().optional().nullable(),
  })).max(20),
  quote_id: z.coerce.number().int().optional().nullable(),
  tab_id: z.coerce.number().int().optional().nullable(),
  service_order_id: z.coerce.number().int().optional().nullable(),
  authorization: authzSchema,
});

router.post('/sales', requirePermission('sales.create'), async (req, res) => {
  const d = parse(saleSchema, req.body);
  // Idempotencia: venda reenviada pela fila offline nao duplica
  const dup = (await db.query('SELECT id FROM sales WHERE company_id=$1 AND client_uuid=$2', [cid(req), d.client_uuid])).rows[0];
  if (dup) return res.status(200).json({ ...(await loadSale(req, dup.id)), duplicate: true });

  const hasDiscount = (d.discount || 0) > 0 || d.items.some((i) => (i.discount || 0) > 0);
  // itens avulsos que vieram de uma comanda/OS registrada nao pedem autorizacao (o valor ja foi lancado antes)
  const trusted = (d.tab_id || d.service_order_id) ? await require('./store-ops').trustedFreeItems(cid(req), d) : [];
  const hasFree = d.items.some((i) => i.description != null && !trusted.some((t, k) => t.description === i.description && Math.abs(t.unit_price - Number(i.unit_price)) < 0.005 && Number(i.quantity) <= t.quantity + 1e-9 && !(i.discount > 0) && trusted.splice(k, 1)));
  if (hasDiscount || hasFree) await authorize(req, 'sales.discount', d.authorization);

  const id = await db.tx(async (c) => {
    const branch = await defaultBranch(c, cid(req), d.branch_id);
    const cr = (await c.query(`SELECT id FROM cash_registers WHERE company_id=$1 AND branch_id=$2 AND status='open'`, [cid(req), branch])).rows[0];
    if (!cr) throw new HttpError(409, 'Abra o caixa antes de vender', { code: 'CASH_CLOSED' });
    let customer = null;
    if (d.customer_id) {
      customer = (await c.query('SELECT * FROM customers WHERE id=$1 AND company_id=$2 AND active FOR UPDATE', [d.customer_id, cid(req)])).rows[0];
      if (!customer) throw new HttpError(400, 'Cliente inválido');
    }
    let sellerId = req.user.id;
    if (d.seller_id) {
      const s = (await c.query("SELECT id FROM users WHERE id=$1 AND company_id=$2 AND status='active'", [d.seller_id, cid(req)])).rows[0];
      if (!s) throw new HttpError(400, 'Vendedor inválido');
      sellerId = s.id;
    }
    // Precos sempre do banco
    const ids = [...new Set(d.items.filter((i) => i.product_id != null).map((i) => i.product_id))];
    const prods = ids.length ? (await c.query('SELECT * FROM products WHERE company_id=$1 AND id = ANY($2) AND active', [cid(req), ids])).rows : [];
    const pmap = new Map(prods.map((p) => [Number(p.id), p]));
    const kitIds = prods.filter((p) => p.kind === 'kit').map((p) => p.id);
    const kits = new Map();
    if (kitIds.length) {
      for (const k of (await c.query('SELECT k.kit_id, k.product_id, k.quantity, p.cost, p.name FROM product_kit_items k JOIN products p ON p.id=k.product_id WHERE k.kit_id = ANY($1) AND k.company_id=$2', [kitIds, cid(req)])).rows) {
        if (!kits.has(Number(k.kit_id))) kits.set(Number(k.kit_id), []);
        kits.get(Number(k.kit_id)).push({ product_id: Number(k.product_id), quantity: Number(k.quantity), cost: Number(k.cost), name: k.name });
      }
    }
    const today = localDay();
    let subtotal = 0, itemDiscount = 0, costTotal = 0;
    const lines = d.items.map((i) => {
      if (i.description != null) {
        const gross = round2(i.unit_price * i.quantity);
        const disc = round2(i.discount || 0);
        if (disc > gross) throw new HttpError(400, `Desconto maior que o valor do item ${i.description}`);
        subtotal += gross; itemDiscount += disc;
        return { p: { id: null, name: i.description, price: round2(i.unit_price), cost: 0 }, free: true, quantity: i.quantity, disc, total: round2(gross - disc) };
      }
      const p0 = pmap.get(i.product_id);
      if (!p0) throw new HttpError(400, `Produto ${i.product_id} inválido ou inativo`);
      if (p0.kind === 'group') throw new HttpError(400, `Escolha a variação (tamanho, cor…) de ${p0.name}`);
      const { price, rule } = unitPrice(p0, i.quantity, today);
      const comps = p0.kind === 'kit' ? kits.get(Number(p0.id)) || [] : null;
      if (comps && !comps.length) throw new HttpError(400, `O kit ${p0.name} não tem produtos cadastrados`);
      const cost = comps ? round2(comps.reduce((t, k) => t + k.cost * k.quantity, 0)) : p0.cost;
      const p = { ...p0, price, cost };
      const gross = round2(price * i.quantity);
      const disc = round2(i.discount || 0);
      if (disc > gross) throw new HttpError(400, `Desconto maior que o valor do item ${p.name}`);
      subtotal += gross; itemDiscount += disc; costTotal += cost * i.quantity;
      return { p, quantity: i.quantity, disc, total: round2(gross - disc), rule, comps };
    });
    subtotal = round2(subtotal);
    const discount = round2(itemDiscount + (d.discount || 0));
    const total = round2(subtotal - discount);
    if (total < 0) throw new HttpError(400, 'Desconto maior que o total');
    const paid = round2(d.payments.reduce((s, p) => s + p.amount, 0));
    const cashPaid = round2(d.payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0));
    if (paid < total) throw new HttpError(400, `Pagamento insuficiente: falta R$ ${(total - paid).toFixed(2)}`);
    const change = round2(paid - total);
    if (change > cashPaid) throw new HttpError(400, 'Troco só é permitido sobre pagamento em dinheiro');
    const credit = round2(d.payments.filter((p) => p.method === 'store_credit').reduce((s, p) => s + p.amount, 0));
    const balanceUsed = round2(d.payments.filter((p) => p.method === 'balance').reduce((s, p) => s + p.amount, 0));
    const cfg = await storeSettings.get(cid(req), c);
    if (balanceUsed > 0) {
      if (!customer) throw new HttpError(400, 'Pagamento com saldo exige cliente identificado');
      if (balanceUsed > Number(customer.balance)) throw new HttpError(400, `Saldo do cliente insuficiente (disponível R$ ${Number(customer.balance).toFixed(2)})`);
      const maxUse = round2(total * Number(cfg.cashback.max_use_pct ?? 100) / 100);
      if (balanceUsed > maxUse) throw new HttpError(400, `O saldo pode pagar no máximo R$ ${maxUse.toFixed(2)} desta venda`);
    }
    // Troca no balcao: credito da devolucao usado como pagamento
    const exchangeUsed = round2(d.payments.filter((p) => p.method === 'exchange').reduce((t, p) => t + p.amount, 0));
    for (const p of d.payments.filter((x) => x.method === 'exchange')) {
      if (!p.exchange_id) throw new HttpError(400, 'Troca sem identificação');
      const ex = (await c.query("SELECT * FROM sale_returns WHERE id=$1 AND company_id=$2 AND refund='exchange' FOR UPDATE", [p.exchange_id, cid(req)])).rows[0];
      if (!ex || ex.settled_at) throw new HttpError(400, 'Crédito de troca inválido ou já usado');
      const left = round2(Number(ex.amount) - Number(ex.used_amount));
      if (p.amount > left + 0.001) throw new HttpError(400, `O crédito desta troca é de R$ ${left.toFixed(2)}`);
    }
    if (exchangeUsed > total + 0.001) throw new HttpError(400, 'O crédito da troca é maior que a venda: use só o valor da venda e devolva a diferença');
    // Pix confirmado pelo Mercado Pago da loja
    const pixCharges = [];
    for (const p of d.payments.filter((x) => x.pix_charge_id)) {
      if (p.method !== 'pix') throw new HttpError(400, 'Cobrança Pix só pode ser usada em pagamento Pix');
      const ch = (await c.query('SELECT * FROM pix_charges WHERE id=$1 AND company_id=$2 FOR UPDATE', [p.pix_charge_id, cid(req)])).rows[0];
      if (!ch || ch.status !== 'approved') throw new HttpError(400, 'Pix ainda não confirmado pelo Mercado Pago');
      if (ch.sale_id) throw new HttpError(409, 'Esta cobrança Pix já foi usada em outra venda');
      if (round2(ch.amount) !== round2(p.amount)) throw new HttpError(400, 'Valor do Pix diferente da cobrança confirmada');
      pixCharges.push(ch.id);
    }
    // Cartao aprovado na maquininha Point do Mercado Pago
    const pointOrders = [];
    for (const p of d.payments.filter((x) => x.point_order_id)) {
      if (!['debit', 'credit'].includes(p.method)) throw new HttpError(400, 'Pagamento da maquininha só pode ser débito ou crédito');
      const po = (await c.query('SELECT * FROM point_orders WHERE id=$1 AND company_id=$2 FOR UPDATE', [p.point_order_id, cid(req)])).rows[0];
      if (!po || po.status !== 'approved') throw new HttpError(400, 'Pagamento ainda não aprovado na maquininha');
      if (po.sale_id || pointOrders.includes(po.id)) throw new HttpError(409, 'Este pagamento da maquininha já foi usado em outra venda');
      if (round2(po.amount) !== round2(p.amount)) throw new HttpError(400, 'Valor diferente do aprovado na maquininha');
      pointOrders.push(po.id);
    }
    let quote = null;
    if (d.quote_id) {
      quote = (await c.query('SELECT * FROM quotes WHERE id=$1 AND company_id=$2 FOR UPDATE', [d.quote_id, cid(req)])).rows[0];
      if (!quote || quote.status !== 'open') throw new HttpError(400, 'Orçamento inválido ou já convertido');
    }
    if (credit > 0) {
      if (!customer) throw new HttpError(400, 'Credário exige cliente identificado');
      const open = (await c.query("SELECT COALESCE(sum(amount),0) AS v FROM accounts_receivable WHERE company_id=$1 AND customer_id=$2 AND status='open'", [cid(req), customer.id])).rows[0].v;
      if (open + credit > customer.credit_limit) throw new HttpError(400, `Limite de crédito excedido (disponível R$ ${Math.max(0, customer.credit_limit - open).toFixed(2)})`);
    }

    const cashback = customer && cfg.cashback.enabled && Number(cfg.cashback.pct) > 0 ? round2((total - balanceUsed) * Number(cfg.cashback.pct) / 100) : 0;
    const sale = (await c.query(`INSERT INTO sales (company_id, branch_id, cash_register_id, customer_id, seller_id, client_uuid, subtotal, discount, total, cost_total, paid, change, cashback, quote_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [cid(req), branch, cr.id, customer?.id || null, sellerId, d.client_uuid, subtotal, discount, total, round2(costTotal), paid, change, cashback, quote?.id || null])).rows[0];
    if (quote) await c.query("UPDATE quotes SET status='converted', sale_id=$2 WHERE id=$1", [quote.id, sale.id]);
    if (d.tab_id || d.service_order_id) await require('./store-ops').linkSale(c, cid(req), sale.id, d);
    if (pixCharges.length) await c.query('UPDATE pix_charges SET sale_id=$2 WHERE id = ANY($1)', [pixCharges, sale.id]);
    if (pointOrders.length) await c.query('UPDATE point_orders SET sale_id=$2 WHERE id = ANY($1)', [pointOrders, sale.id]);
    await c.query('UPDATE sales SET survey_token=$2 WHERE id=$1', [sale.id, sec.randomToken(18).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)]);
    let feeTotal = 0;

    for (const l of lines) {
      await c.query(`INSERT INTO sale_items (company_id, sale_id, product_id, description, quantity, unit_price, unit_cost, discount, total, components) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [cid(req), sale.id, l.p.id, l.free ? l.p.name : null, l.quantity, l.p.price, l.p.cost, l.disc, l.total, l.comps ? JSON.stringify(l.comps.map((k) => ({ product_id: k.product_id, quantity: k.quantity }))) : null]);
      if (l.comps) for (const k of l.comps) await stockMove(c, { companyId: cid(req), branchId: branch, productId: k.product_id, kind: 'sale', delta: -round3(k.quantity * l.quantity), userId: req.user.id, reference: `Venda #${sale.id} (kit ${l.p.name})` });
      else if (!l.free) await stockMove(c, { companyId: cid(req), branchId: branch, productId: l.p.id, kind: 'sale', delta: -l.quantity, userId: req.user.id, reference: `Venda #${sale.id}` });
    }
    let changeLeft = change; // o troco sai uma vez so, mesmo com duas ou mais linhas em dinheiro
    for (const p of d.payments) {
      let amount = p.amount;
      if (p.method === 'cash' && changeLeft > 0) { const take = Math.min(changeLeft, p.amount); amount = round2(p.amount - take); changeLeft = round2(changeLeft - take); }
      if (amount <= 0) continue;
      const fee = storeSettings.feeFor(cfg, p.method, amount, p.installments || 1);
      feeTotal = round2(feeTotal + fee);
      await c.query('INSERT INTO payments (company_id, sale_id, method, amount, installments, fee, pix_charge_id, exchange_id, point_order_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [cid(req), sale.id, p.method, amount, p.installments || 1, fee, p.pix_charge_id || null, p.method === 'exchange' ? p.exchange_id : null, p.point_order_id || null]);
      if (p.method === 'exchange') {
        await c.query('UPDATE sale_returns SET used_amount = used_amount + $2, used_sale_id=$3, settled_at = CASE WHEN used_amount + $2 >= amount - 0.001 THEN now() ELSE settled_at END WHERE id=$1', [p.exchange_id, amount, sale.id]);
        continue;
      }
      if (p.method === 'balance') { await balanceMove(c, { companyId: cid(req), customerId: customer.id, saleId: sale.id, kind: 'use', amount: -amount, notes: `Venda #${sale.id}`, userId: req.user.id }); continue; }
      await c.query(`INSERT INTO cash_movements (company_id, cash_register_id, kind, method, amount, sale_id, user_id) VALUES ($1,$2,'sale',$3,$4,$5,$6)`,
        [cid(req), cr.id, p.method, amount, sale.id, req.user.id]);
      if (p.method === 'store_credit') {
        const n = p.installments || 1;
        for (let k = 0; k < n; k++) {
          const part = k === n - 1 ? round2(amount - round2(amount / n) * (n - 1)) : round2(amount / n);
          await c.query(`INSERT INTO accounts_receivable (company_id, customer_id, sale_id, description, amount, due_date) VALUES ($1,$2,$3,$4,$5, CURRENT_DATE + ($6 || ' months')::interval)`,
            [cid(req), customer.id, sale.id, `Venda #${sale.id} - parcela ${k + 1}/${n}`, part, String(k + 1)]);
        }
      }
    }
    if (feeTotal > 0) await c.query('UPDATE sales SET fee_total=$2 WHERE id=$1', [sale.id, feeTotal]);
    if (cashback > 0) await balanceMove(c, { companyId: cid(req), customerId: customer.id, saleId: sale.id, kind: 'cashback', amount: cashback, notes: `Cashback venda #${sale.id}`, userId: req.user.id });
    const received = round2(total - credit - balanceUsed - exchangeUsed);
    if (received > 0) await c.query(`INSERT INTO financial_transactions (company_id, kind, category, description, amount, source, source_id) VALUES ($1,'income','Vendas',$2,$3,'sale',$4)`,
      [cid(req), `Venda #${sale.id}`, received, sale.id]);
    if (customer) await c.query('UPDATE customers SET loyalty_points = loyalty_points + $2 WHERE id=$1', [customer.id, Math.floor(total)]);
    await audit({ client: c, req, action: 'sale.created', entity: 'sales', entityId: sale.id, data: { total, discount, free_items: lines.filter((l) => l.free).map((l) => ({ description: l.p.name, price: l.p.price, quantity: l.quantity })) } });
    return sale.id;
  }).catch(async (e) => {
    // Corrida entre duas sincronizacoes simultaneas da mesma venda
    if (e.code === '23505' && String(e.constraint).includes('client_uuid')) {
      const ex = (await db.query('SELECT id FROM sales WHERE company_id=$1 AND client_uuid=$2', [cid(req), d.client_uuid])).rows[0];
      if (ex) return -ex.id;
    }
    throw e;
  });
  if (id < 0) return res.status(200).json({ ...(await loadSale(req, -id)), duplicate: true });
  require('./store-connect').afterSale(cid(req), id); // comprovante pelo WhatsApp (em segundo plano)
  res.status(201).json(await loadSale(req, id));
});

async function loadSale(req, id) {
  const s = (await db.query(`SELECT s.*, c.name AS customer, u.name AS seller, b.name AS branch FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
    LEFT JOIN users u ON u.id=s.seller_id JOIN branches b ON b.id=s.branch_id WHERE s.id=$1 AND s.company_id=$2`, [id, cid(req)])).rows[0];
  if (!s) throw new HttpError(404, 'Venda não encontrada');
  s.items = (await db.query("SELECT si.*, COALESCE(p.name, si.description || ' (avulso)') AS name FROM sale_items si LEFT JOIN products p ON p.id=si.product_id WHERE si.sale_id=$1 AND si.company_id=$2 ORDER BY si.id", [id, cid(req)])).rows;
  s.payments = (await db.query('SELECT method, amount, installments, fee FROM payments WHERE sale_id=$1 AND company_id=$2', [id, cid(req)])).rows;
  s.returns = (await db.query('SELECT r.amount, r.refund, r.reason, r.items, r.created_at, u.name AS user_name FROM sale_returns r LEFT JOIN users u ON u.id=r.user_id WHERE r.sale_id=$1 AND r.company_id=$2 ORDER BY r.id', [id, cid(req)])).rows;
  const co = (await db.query('SELECT trade_name, legal_name, cnpj, phone, whatsapp, street, number, district, city, state FROM companies WHERE id=$1', [cid(req)])).rows[0];
  s.company = co.trade_name;
  s.company_info = { legal_name: co.legal_name, cnpj: co.cnpj, phone: co.whatsapp || co.phone, address: [co.street && `${co.street}${co.number ? ', ' + co.number : ''}`, co.district, co.city && `${co.city}${co.state ? '/' + co.state : ''}`].filter(Boolean).join(' - ') };
  if (s.customer_id) { const cu = (await db.query('SELECT whatsapp, phone, balance FROM customers WHERE id=$1', [s.customer_id])).rows[0]; s.customer_phone = cu?.whatsapp || cu?.phone || null; s.customer_balance = cu?.balance ?? null; }
  return s;
}

router.get('/sales', requirePermission('sales.view'), async (req, res) => {
  const { from, to, status } = req.query;
  const { rows } = await db.query(`SELECT s.id, s.created_at, s.total, s.discount, s.status, c.name AS customer, u.name AS seller, b.name AS branch,
      (SELECT string_agg(DISTINCT method, ', ') FROM payments p WHERE p.sale_id=s.id) AS methods
    FROM sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.seller_id JOIN branches b ON b.id=s.branch_id
    WHERE s.company_id=$1 AND ($2::date IS NULL OR s.created_at::date >= $2) AND ($3::date IS NULL OR s.created_at::date <= $3) AND ($4::text IS NULL OR s.status=$4)
    ORDER BY s.id DESC LIMIT 1000`, [cid(req), from || null, to || null, status || null]);
  res.json(rows);
});
router.get('/sales/:id', async (req, res) => {
  const s = await loadSale(req, req.params.id);
  if (!hasPermission(req.user, 'sales.view') && Number(s.seller_id) !== Number(req.user.id)) throw new HttpError(403, 'Acesso negado');
  res.json(s);
});

// Cancelamento (mesmo dia/caixa aberto) e devolucao: estornam estoque, caixa, financeiro e credario.
async function reverseSale(req, id, mode, reason, refund = 'cash') {
  return db.tx(async (c) => {
    const s = (await c.query('SELECT * FROM sales WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, cid(req)])).rows[0];
    if (!s) throw new HttpError(404, 'Venda não encontrada');
    if (s.status !== 'completed') throw new HttpError(400, 'Venda já cancelada/devolvida');
    if (Number(s.returned_total) > 0) throw new HttpError(400, 'Esta venda já teve itens devolvidos. Devolva os itens que restam pela devolução de itens.');
    const recv = (await c.query("SELECT count(*) AS n FROM accounts_receivable WHERE sale_id=$1 AND status='received'", [s.id])).rows[0].n;
    if (recv > 0) throw new HttpError(400, 'Venda possui parcelas de credário já recebidas; estorne-as no financeiro antes.');
    const cr = (await c.query("SELECT id FROM cash_registers WHERE company_id=$1 AND branch_id=$2 AND status='open'", [cid(req), s.branch_id])).rows[0];
    if (!cr) throw new HttpError(409, 'Abra o caixa para registrar o estorno');
    const items = (await c.query('SELECT * FROM sale_items WHERE sale_id=$1', [s.id])).rows;
    for (const i of items.filter((x) => x.product_id != null)) {
      const ref = `${mode === 'cancel' ? 'Cancelamento' : 'Devolução'} venda #${s.id}`;
      const kind = mode === 'cancel' ? 'sale_cancel' : 'return';
      if (Array.isArray(i.components)) for (const k of i.components) await stockMove(c, { companyId: cid(req), branchId: s.branch_id, productId: k.product_id, kind, delta: round3(k.quantity * i.quantity), userId: req.user.id, reference: ref });
      else await stockMove(c, { companyId: cid(req), branchId: s.branch_id, productId: i.product_id, kind, delta: i.quantity, userId: req.user.id, reference: ref });
    }
    const pays = (await c.query("SELECT * FROM payments WHERE sale_id=$1 AND method NOT IN ('store_credit','balance','exchange')", [s.id])).rows;
    // venda paga com credito de troca: o credito volta a ficar disponivel
    for (const p of (await c.query("SELECT exchange_id, amount FROM payments WHERE sale_id=$1 AND method='exchange'", [s.id])).rows)
      await c.query('UPDATE sale_returns SET used_amount = GREATEST(0, used_amount - $2), settled_at = NULL, used_sale_id = NULL WHERE id=$1', [p.exchange_id, p.amount]);
    const usedBal = (await c.query("SELECT COALESCE(sum(amount),0) AS v FROM payments WHERE sale_id=$1 AND method='balance'", [s.id])).rows[0].v;
    if (usedBal > 0) await balanceMove(c, { companyId: cid(req), customerId: s.customer_id, saleId: s.id, kind: 'use_reversal', amount: usedBal, notes: `Estorno venda #${s.id}`, userId: req.user.id });
    if (Number(s.cashback) > 0 && s.customer_id) {
      const bal = (await c.query('SELECT balance FROM customers WHERE id=$1 FOR UPDATE', [s.customer_id])).rows[0].balance;
      const back = Math.min(Number(s.cashback), Number(bal));
      if (back > 0) await balanceMove(c, { companyId: cid(req), customerId: s.customer_id, saleId: s.id, kind: 'cashback_reversal', amount: -back, notes: `Estorno do cashback da venda #${s.id}`, userId: req.user.id });
    }
    const refundedTotal = round2(pays.reduce((t, p) => t + p.amount, 0));
    if (refund === 'voucher') {
      if (mode !== 'return') throw new HttpError(400, 'Vale-troca só é gerado em devolução');
      if (!s.customer_id) throw new HttpError(400, 'Vale-troca exige venda com cliente identificado');
      if (refundedTotal > 0) await balanceMove(c, { companyId: cid(req), customerId: s.customer_id, saleId: s.id, kind: 'voucher', amount: refundedTotal, notes: `Vale-troca da devolução da venda #${s.id}`, userId: req.user.id });
    }
    for (const p of refund === 'voucher' ? [] : pays) {
      await c.query(`INSERT INTO cash_movements (company_id, cash_register_id, kind, method, amount, sale_id, notes, user_id) VALUES ($1,$2,'cancel',$3,$4,$5,$6,$7)`,
        [cid(req), cr.id, p.method, -p.amount, s.id, reason, req.user.id]);
    }
    await c.query("UPDATE accounts_receivable SET status='cancelled' WHERE sale_id=$1 AND status='open'", [s.id]);
    // a comanda, a OS e o orcamento voltam a ficar em aberto para serem cobrados de novo
    if (s.tab_id) {
      const t = (await c.query('SELECT id, table_id FROM tabs WHERE id=$1', [s.tab_id])).rows[0];
      const busy = t?.table_id && (await c.query("SELECT 1 FROM tabs WHERE table_id=$1 AND status='open' AND id<>$2", [t.table_id, t.id])).rowCount;
      if (t && !busy) await c.query("UPDATE tabs SET status='open', closed_at=NULL, sale_id=NULL WHERE id=$1", [t.id]);
    }
    if (s.service_order_id) {
      await c.query("UPDATE service_orders SET sale_id=NULL, status=CASE WHEN status='delivered' THEN 'done' ELSE status END, updated_at=now() WHERE id=$1 AND sale_id=$2", [s.service_order_id, s.id]);
      await c.query("INSERT INTO service_order_events (order_id, company_id, status, note, user_id) SELECT id, company_id, status, $2, $3 FROM service_orders WHERE id=$1", [s.service_order_id, `Venda #${s.id} ${mode === 'cancel' ? 'cancelada' : 'devolvida'}: OS aguardando nova cobrança`, req.user.id]);
    }
    if (s.quote_id) await c.query("UPDATE quotes SET status='open', sale_id=NULL WHERE id=$1 AND sale_id=$2", [s.quote_id, s.id]);
    const refunded = refund === 'voucher' ? 0 : refundedTotal;
    if (refunded > 0) await c.query(`INSERT INTO financial_transactions (company_id, kind, category, description, amount, source, source_id) VALUES ($1,'expense','Estornos de vendas',$2,$3,'sale',$4)`,
      [cid(req), `${mode === 'cancel' ? 'Cancelamento' : 'Devolução'} venda #${s.id}`, refunded, s.id]);
    if (s.customer_id) await c.query('UPDATE customers SET loyalty_points = GREATEST(0, loyalty_points - $2) WHERE id=$1', [s.customer_id, Math.floor(s.total)]);
    await c.query(`UPDATE sales SET status=$2, cancelled_by=$3, cancel_reason=$4 WHERE id=$1`, [s.id, mode === 'cancel' ? 'cancelled' : 'returned', req.user.id, reason]);
    await audit({ client: c, req, action: 'sale.' + (mode === 'cancel' ? 'cancelled' : 'returned'), entity: 'sales', entityId: s.id, data: { reason, total: s.total, refund } });
    return { ok: true, voucher: refund === 'voucher' ? refundedTotal : 0 };
  });
}
router.post('/sales/:id/cancel', async (req, res) => {
  const d = parse(z.object({ reason: z.string().min(3), authorization: authzSchema }), req.body);
  await authorize(req, 'sales.cancel', d.authorization);
  res.json(await reverseSale(req, req.params.id, 'cancel', d.reason));
});
router.post('/sales/:id/return', async (req, res) => {
  const d = parse(z.object({ reason: z.string().min(3), refund: z.enum(['cash', 'voucher']).optional(), authorization: authzSchema }), req.body);
  await authorize(req, 'sales.cancel', d.authorization);
  res.json(await reverseSale(req, req.params.id, 'return', d.reason, d.refund || 'cash'));
});

// Devolucao parcial: so os itens escolhidos, com valor proporcional (inclui o desconto da venda).
router.post('/sales/:id/return-items', async (req, res) => {
  const d = parse(z.object({ reason: z.string().trim().min(3, 'Informe o motivo'), refund: z.enum(['cash', 'pix', 'voucher', 'exchange']).default('cash'),
    items: z.array(z.object({ sale_item_id: z.coerce.number().int().positive(), quantity: itemQty })).min(1).max(500), authorization: authzSchema }), req.body);
  await authorize(req, 'sales.cancel', d.authorization);
  const out = await db.tx(async (c) => {
    const s = (await c.query('SELECT * FROM sales WHERE id=$1 AND company_id=$2 FOR UPDATE', [req.params.id, cid(req)])).rows[0];
    if (!s) throw new HttpError(404, 'Venda não encontrada');
    if (s.status !== 'completed') throw new HttpError(400, 'Venda já cancelada ou devolvida');
    const pm = (await c.query("SELECT method FROM payments WHERE sale_id=$1 AND method IN ('store_credit','balance')", [s.id])).rows;
    if (pm.length) throw new HttpError(400, 'Venda paga no crediário ou com saldo do cliente: use a devolução da venda inteira.');
    if (d.refund === 'voucher' && !s.customer_id) throw new HttpError(400, 'Vale-troca exige venda com cliente identificado');
    const cr = (await c.query("SELECT id FROM cash_registers WHERE company_id=$1 AND branch_id=$2 AND status='open'", [cid(req), s.branch_id])).rows[0];
    if (!cr) throw new HttpError(409, 'Abra o caixa para registrar a devolução');
    const items = (await c.query('SELECT * FROM sale_items WHERE sale_id=$1 FOR UPDATE', [s.id])).rows;
    const sumItems = items.reduce((t, i) => t + Number(i.total), 0);
    const factor = sumItems > 0 ? Number(s.total) / sumItems : 0; // desconto no total da venda dividido entre os itens
    let value = 0, costBack = 0; const done = [];
    for (const r of d.items) {
      const i = items.find((x) => Number(x.id) === r.sale_item_id);
      if (!i) throw new HttpError(400, 'Item não pertence a esta venda');
      const left = round3(Number(i.quantity) - Number(i.returned_qty));
      if (r.quantity > left + 1e-9) throw new HttpError(400, `Só restam ${left} para devolver deste item`);
      const v = round2(Number(i.total) * r.quantity / Number(i.quantity) * factor);
      value = round2(value + v); costBack = round2(costBack + Number(i.unit_cost || 0) * r.quantity);
      await c.query('UPDATE sale_items SET returned_qty = returned_qty + $2 WHERE id=$1', [i.id, r.quantity]);
      if (i.product_id != null) {
        const ref = `Devolução parcial venda #${s.id}`;
        if (Array.isArray(i.components)) for (const k of i.components) await stockMove(c, { companyId: cid(req), branchId: s.branch_id, productId: k.product_id, kind: 'return', delta: round3(k.quantity * r.quantity), userId: req.user.id, reference: ref });
        else await stockMove(c, { companyId: cid(req), branchId: s.branch_id, productId: i.product_id, kind: 'return', delta: r.quantity, userId: req.user.id, reference: ref });
      }
      done.push({ sale_item_id: i.id, product_id: i.product_id, description: i.description, quantity: r.quantity, value: v });
    }
    // nao devolve mais do que entrou (arredondamentos)
    value = Math.min(value, round2(Number(s.total) - Number(s.returned_total)));
    if (d.refund === 'exchange') {
      // troca no balcao: o valor fica como credito para a proxima venda (sem sair dinheiro do caixa)
    } else if (d.refund === 'voucher') {
      if (value > 0) await balanceMove(c, { companyId: cid(req), customerId: s.customer_id, saleId: s.id, kind: 'voucher', amount: value, notes: `Vale-troca da devolução parcial da venda #${s.id}`, userId: req.user.id });
    } else if (value > 0) {
      await c.query(`INSERT INTO cash_movements (company_id, cash_register_id, kind, method, amount, sale_id, notes, user_id) VALUES ($1,$2,'cancel',$3,$4,$5,$6,$7)`,
        [cid(req), cr.id, d.refund, -value, s.id, d.reason, req.user.id]);
      await c.query(`INSERT INTO financial_transactions (company_id, kind, category, description, amount, source, source_id) VALUES ($1,'expense','Estornos de vendas',$2,$3,'sale',$4)`,
        [cid(req), `Devolução parcial venda #${s.id}`, value, s.id]);
    }
    if (Number(s.cashback) > 0 && s.customer_id && Number(s.total) > 0) {
      const bal = Number((await c.query('SELECT balance FROM customers WHERE id=$1 FOR UPDATE', [s.customer_id])).rows[0].balance);
      const back = Math.min(round2(Number(s.cashback) * value / Number(s.total)), bal);
      if (back > 0) await balanceMove(c, { companyId: cid(req), customerId: s.customer_id, saleId: s.id, kind: 'cashback_reversal', amount: -back, notes: `Estorno proporcional do cashback da venda #${s.id}`, userId: req.user.id });
    }
    if (s.customer_id) await c.query('UPDATE customers SET loyalty_points = GREATEST(0, loyalty_points - $2) WHERE id=$1', [s.customer_id, Math.floor(value)]);
    const allBack = (await c.query('SELECT bool_and(returned_qty >= quantity) AS a FROM sale_items WHERE sale_id=$1', [s.id])).rows[0].a;
    await c.query('UPDATE sales SET returned_cost = LEAST(cost_total, returned_cost + $2) WHERE id=$1', [s.id, costBack]);
    await c.query(`UPDATE sales SET returned_total = returned_total + $2, status = CASE WHEN $3::boolean THEN 'returned' ELSE status END,
      cancelled_by = CASE WHEN $3::boolean THEN $4 ELSE cancelled_by END, cancel_reason = CASE WHEN $3::boolean THEN $5 ELSE cancel_reason END WHERE id=$1`, [s.id, value, !!allBack, req.user.id, d.reason]);
    const ret = (await c.query('INSERT INTO sale_returns (company_id, sale_id, items, amount, refund, reason, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [cid(req), s.id, JSON.stringify(done), value, d.refund, d.reason, req.user.id])).rows[0];
    await audit({ client: c, req, action: 'sale.partial_return', entity: 'sales', entityId: s.id, data: { items: done, value, refund: d.refund, reason: d.reason } });
    return { ok: true, refunded: value, refund: d.refund, sale_status: allBack ? 'returned' : 'completed', exchange_id: d.refund === 'exchange' ? ret.id : null, customer_id: s.customer_id };
  });
  res.json(out);
});

// Creditos de troca ainda nao usados e acerto da diferenca (dinheiro, Pix ou vale-troca)
// Venda para troca (o operador de caixa pode consultar so para trocar)
router.get('/exchanges/sale/:id', requirePermission('sales.create'), async (req, res) => {
  const id = Number(String(req.params.id).replace(/\D/g, '')) || 0;
  const s = (await db.query(`SELECT s.id, s.created_at, s.status, s.total, s.returned_total, s.customer_id, c.name AS customer FROM sales s LEFT JOIN customers c ON c.id=s.customer_id
    WHERE s.id=$1 AND s.company_id=$2`, [id, cid(req)])).rows[0];
  if (!s) throw new HttpError(404, 'Venda não encontrada nesta loja');
  if (s.status !== 'completed') throw new HttpError(400, 'Esta venda foi cancelada ou já devolvida');
  if (Date.now() - new Date(s.created_at).getTime() > 90 * 86400000) throw new HttpError(400, 'Venda com mais de 90 dias: troca só com o gerente, pela tela de Vendas');
  s.items = (await db.query(`SELECT si.id, COALESCE(p.name, si.description) AS name, si.quantity, si.returned_qty, si.total, si.unit_price, p.unit
    FROM sale_items si LEFT JOIN products p ON p.id=si.product_id WHERE si.sale_id=$1 ORDER BY si.id`, [s.id])).rows.filter((i) => Number(i.quantity) - Number(i.returned_qty) > 0);
  const pm = (await db.query("SELECT 1 FROM payments WHERE sale_id=$1 AND method IN ('store_credit','balance')", [s.id])).rowCount;
  s.blocked = pm ? 'Venda paga no crediário ou com saldo do cliente: a troca precisa ser feita pelo gerente.' : null;
  res.json(s);
});
router.get('/exchanges/open', requirePermission('sales.create'), async (req, res) => {
  res.json((await db.query(`SELECT r.id, r.sale_id, r.amount, r.used_amount, round(r.amount - r.used_amount, 2) AS remaining, r.reason, r.created_at, u.name AS user_name, s.customer_id, c.name AS customer
    FROM sale_returns r JOIN sales s ON s.id=r.sale_id LEFT JOIN users u ON u.id=r.user_id LEFT JOIN customers c ON c.id=s.customer_id
    WHERE r.company_id=$1 AND r.refund='exchange' AND r.settled_at IS NULL ORDER BY r.id DESC LIMIT 100`, [cid(req)])).rows);
});
router.post('/exchanges/:id/settle', requirePermission('sales.create'), async (req, res) => {
  const d = parse(z.object({ refund: z.enum(['cash', 'pix', 'voucher']), customer_id: z.coerce.number().int().optional().nullable() }), req.body);
  const out = await db.tx(async (c) => {
    const ex = (await c.query("SELECT r.*, s.customer_id AS sale_customer, s.branch_id FROM sale_returns r JOIN sales s ON s.id=r.sale_id WHERE r.id=$1 AND r.company_id=$2 AND r.refund='exchange' FOR UPDATE OF r", [req.params.id, cid(req)])).rows[0];
    if (!ex || ex.settled_at) throw new HttpError(404, 'Crédito de troca não encontrado ou já acertado');
    const left = round2(Number(ex.amount) - Number(ex.used_amount));
    if (left <= 0) throw new HttpError(400, 'Não há diferença a devolver');
    if (d.refund === 'voucher') {
      const cust = d.customer_id || ex.sale_customer;
      if (!cust || !(await c.query('SELECT 1 FROM customers WHERE id=$1 AND company_id=$2', [cust, cid(req)])).rowCount) throw new HttpError(400, 'Escolha o cliente para o vale-troca');
      await balanceMove(c, { companyId: cid(req), customerId: cust, saleId: ex.sale_id, kind: 'voucher', amount: left, notes: `Diferença da troca da venda #${ex.sale_id}`, userId: req.user.id });
    } else {
      const cr = (await c.query("SELECT id FROM cash_registers WHERE company_id=$1 AND branch_id=$2 AND status='open'", [cid(req), ex.branch_id])).rows[0];
      if (!cr) throw new HttpError(409, 'Abra o caixa para devolver a diferença');
      await c.query("INSERT INTO cash_movements (company_id, cash_register_id, kind, method, amount, sale_id, notes, user_id) VALUES ($1,$2,'cancel',$3,$4,$5,$6,$7)",
        [cid(req), cr.id, d.refund, -left, ex.sale_id, 'Diferença de troca', req.user.id]);
      await c.query("INSERT INTO financial_transactions (company_id, kind, category, description, amount, source, source_id) VALUES ($1,'expense','Estornos de vendas',$2,$3,'sale',$4)",
        [cid(req), `Diferença de troca da venda #${ex.sale_id}`, left, ex.sale_id]);
    }
    await c.query('UPDATE sale_returns SET used_amount = amount, settled_at = now() WHERE id=$1', [ex.id]);
    await audit({ client: c, req, action: 'exchange.settled', entity: 'sale_returns', entityId: ex.id, data: { refund: d.refund, amount: left } });
    return { ok: true, amount: left, refund: d.refund };
  });
  res.json(out);
});

// ================= CLIENTES =================
const customerSchema = z.object({
  name: z.string().trim().min(2), document: opt, email: z.string().email().optional().nullable().or(z.literal('')), phone: opt, whatsapp: opt,
  address: opt, credit_limit: money.optional(), active: z.boolean().optional(),
  birthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')),
});
const CUSTOMER_STATS = `(SELECT COALESCE(sum(amount),0) FROM accounts_receivable a WHERE a.customer_id=c.id AND a.status='open') AS open_balance,
    (SELECT COALESCE(sum(amount),0) FROM accounts_receivable a WHERE a.customer_id=c.id AND a.status='open' AND a.due_date < CURRENT_DATE) AS overdue_balance,
    (SELECT count(*) FROM sales s WHERE s.customer_id=c.id AND s.status='completed') AS purchases,
    (SELECT COALESCE(sum(total - returned_total),0) FROM sales s WHERE s.customer_id=c.id AND s.status='completed') AS total_spent,
    (SELECT max(created_at) FROM sales s WHERE s.customer_id=c.id AND s.status='completed') AS last_purchase`;
router.get('/customers', async (req, res) => {
  const { rows } = await db.query(`SELECT c.*, ${CUSTOMER_STATS}
    FROM customers c WHERE company_id=$1 AND ($2::text IS NULL OR name ILIKE '%'||$2||'%' OR document ILIKE $2||'%') ORDER BY name LIMIT 2000`, [cid(req), req.query.q || null]);
  rows.forEach((r) => { r.ticket_avg = r.purchases ? round2(r.total_spent / r.purchases) : 0; r.days_since = r.last_purchase ? Math.floor((Date.now() - new Date(r.last_purchase)) / 864e5) : null; });
  res.json(rows);
});
router.get('/customers/:id', async (req, res) => {
  const c = (await db.query(`SELECT c.*, ${CUSTOMER_STATS} FROM customers c WHERE id=$1 AND company_id=$2`, [req.params.id, cid(req)])).rows[0];
  if (!c) throw new HttpError(404, 'Cliente não encontrado');
  c.ticket_avg = c.purchases ? round2(c.total_spent / c.purchases) : 0;
  c.balance_moves = (await db.query('SELECT kind, amount, balance_after, notes, sale_id, created_at FROM customer_balance_moves WHERE customer_id=$1 AND company_id=$2 ORDER BY id DESC LIMIT 100', [c.id, cid(req)])).rows;
  c.sales = (await db.query('SELECT id, created_at, total, status FROM sales WHERE customer_id=$1 AND company_id=$2 ORDER BY id DESC LIMIT 200', [c.id, cid(req)])).rows;
  c.receivables = (await db.query('SELECT * FROM accounts_receivable WHERE customer_id=$1 AND company_id=$2 ORDER BY due_date', [c.id, cid(req)])).rows;
  res.json(c);
});
router.post('/customers', async (req, res) => {
  const d = parse(customerSchema, req.body);
  const { rows } = await db.query(`INSERT INTO customers (company_id, name, document, email, phone, whatsapp, address, credit_limit, birthdate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [cid(req), d.name, d.document || null, d.email || null, d.phone, d.whatsapp, d.address, d.credit_limit || 0, d.birthdate || null])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'CPF/CNPJ já cadastrado'); throw e; });
  await audit({ req, action: 'customer.created', entity: 'customers', entityId: rows[0].id });
  res.status(201).json(rows[0]);
});
router.put('/customers/:id', async (req, res) => {
  const d = parse(customerSchema, req.body);
  if (d.credit_limit != null && !hasPermission(req.user, 'finance.view')) {
    const cur = (await db.query('SELECT credit_limit FROM customers WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (cur && Number(cur.credit_limit) !== Number(d.credit_limit)) throw new HttpError(403, 'Alterar limite de crédito exige permissão financeira');
  }
  const { rows } = await db.query(`UPDATE customers SET name=$3, document=$4, email=$5, phone=$6, whatsapp=$7, address=$8, credit_limit=COALESCE($9,credit_limit), active=COALESCE($10,active), birthdate=$11
    WHERE id=$1 AND company_id=$2 RETURNING *`, [req.params.id, cid(req), d.name, d.document || null, d.email || null, d.phone, d.whatsapp, d.address, d.credit_limit ?? null, d.active ?? null, d.birthdate || null])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'CPF/CNPJ já cadastrado'); throw e; });
  if (!rows[0]) throw new HttpError(404, 'Cliente não encontrado');
  await audit({ req, action: 'customer.updated', entity: 'customers', entityId: rows[0].id });
  res.json(rows[0]);
});

// ================= FORNECEDORES E COMPRAS =================
const supplierSchema = z.object({ name: z.string().min(2), document: opt, email: opt, phone: opt, address: opt, active: z.boolean().optional() });
router.get('/suppliers', requireModule('suppliers'), async (req, res) => res.json((await db.query('SELECT * FROM suppliers WHERE company_id=$1 ORDER BY name', [cid(req)])).rows));
router.post('/suppliers', requireModule('suppliers'), requirePermission('products.edit'), async (req, res) => {
  const d = parse(supplierSchema, req.body);
  const { rows } = await db.query('INSERT INTO suppliers (company_id, name, document, email, phone, address) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [cid(req), d.name, d.document || null, d.email, d.phone, d.address]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Documento já cadastrado'); throw e; });
  await audit({ req, action: 'supplier.created', entity: 'suppliers', entityId: rows[0].id });
  res.status(201).json(rows[0]);
});
router.put('/suppliers/:id', requireModule('suppliers'), requirePermission('products.edit'), async (req, res) => {
  const d = parse(supplierSchema, req.body);
  const { rows } = await db.query('UPDATE suppliers SET name=$3, document=$4, email=$5, phone=$6, address=$7, active=COALESCE($8,active) WHERE id=$1 AND company_id=$2 RETURNING *',
    [req.params.id, cid(req), d.name, d.document || null, d.email, d.phone, d.address, d.active ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Fornecedor não encontrado');
  res.json(rows[0]);
});

router.get('/purchases', requireModule('purchases'), async (req, res) => {
  const { rows } = await db.query(`SELECT p.*, s.name AS supplier, b.name AS branch FROM purchases p LEFT JOIN suppliers s ON s.id=p.supplier_id JOIN branches b ON b.id=p.branch_id
    WHERE p.company_id=$1 ORDER BY p.id DESC LIMIT 500`, [cid(req)]);
  res.json(rows);
});
router.post('/purchases', requireModule('purchases'), requirePermission('products.edit'), async (req, res) => {
  const d = parse(z.object({
    supplier_id: z.coerce.number().int(), branch_id: z.coerce.number().int().optional(), status: z.enum(['quote', 'ordered']).default('ordered'),
    items: z.array(z.object({ product_id: z.coerce.number().int(), quantity: qty, unit_cost: money })).min(1),
  }), req.body);
  const out = await db.tx(async (c) => {
    const sup = (await c.query('SELECT id FROM suppliers WHERE id=$1 AND company_id=$2', [d.supplier_id, cid(req)])).rows[0];
    if (!sup) throw new HttpError(400, 'Fornecedor inválido');
    const branch = await defaultBranch(c, cid(req), d.branch_id);
    const total = round2(d.items.reduce((s, i) => s + i.quantity * i.unit_cost, 0));
    const p = (await c.query('INSERT INTO purchases (company_id, branch_id, supplier_id, status, total) VALUES ($1,$2,$3,$4,$5) RETURNING *', [cid(req), branch, sup.id, d.status, total])).rows[0];
    for (const i of d.items) {
      const ok = await c.query('SELECT 1 FROM products WHERE id=$1 AND company_id=$2', [i.product_id, cid(req)]);
      if (!ok.rows.length) throw new HttpError(400, `Produto ${i.product_id} inválido`);
      await c.query('INSERT INTO purchase_items (company_id, purchase_id, product_id, quantity, unit_cost) VALUES ($1,$2,$3,$4,$5)', [cid(req), p.id, i.product_id, i.quantity, i.unit_cost]);
    }
    await audit({ client: c, req, action: 'purchase.created', entity: 'purchases', entityId: p.id, data: { total } });
    return p;
  });
  res.status(201).json(out);
});
// Recebimento: entra no estoque, atualiza custo e gera conta a pagar
router.post('/purchases/:id/receive', requireModule('purchases'), requirePermission('products.edit'), async (req, res) => {
  const d = parse(z.object({ due_date: z.string(), installments: z.coerce.number().int().min(1).max(24).default(1) }), req.body);
  await db.tx(async (c) => {
    const p = (await c.query("SELECT * FROM purchases WHERE id=$1 AND company_id=$2 FOR UPDATE", [req.params.id, cid(req)])).rows[0];
    if (!p) throw new HttpError(404, 'Compra não encontrada');
    if (!['ordered', 'quote'].includes(p.status)) throw new HttpError(400, 'Compra já recebida ou cancelada');
    const items = (await c.query('SELECT * FROM purchase_items WHERE purchase_id=$1', [p.id])).rows;
    await actor(c, req, `compra #${p.id}`);
    for (const i of items) {
      await stockMove(c, { companyId: cid(req), branchId: p.branch_id, productId: i.product_id, kind: 'in', delta: i.quantity, userId: req.user.id, reference: `Compra #${p.id}` });
      await c.query('UPDATE products SET cost=$3, updated_at=now() WHERE id=$1 AND company_id=$2', [i.product_id, cid(req), i.unit_cost]);
    }
    const n = d.installments;
    for (let k = 0; k < n; k++) {
      const part = k === n - 1 ? round2(p.total - round2(p.total / n) * (n - 1)) : round2(p.total / n);
      await c.query(`INSERT INTO accounts_payable (company_id, supplier_id, purchase_id, description, cost_center, amount, due_date) VALUES ($1,$2,$3,$4,'Compras',$5, $6::date + ($7 || ' months')::interval)`,
        [cid(req), p.supplier_id, p.id, `Compra #${p.id} - parcela ${k + 1}/${n}`, part, d.due_date, String(k)]);
    }
    await c.query("UPDATE purchases SET status='received', received_at=now() WHERE id=$1", [p.id]);
    await audit({ client: c, req, action: 'purchase.received', entity: 'purchases', entityId: p.id });
  });
  res.json({ ok: true });
});
router.post('/purchases/:id/cancel', requireModule('purchases'), requirePermission('products.edit'), async (req, res) => {
  const r = await db.query("UPDATE purchases SET status='cancelled' WHERE id=$1 AND company_id=$2 AND status IN ('quote','ordered') RETURNING id", [req.params.id, cid(req)]);
  if (!r.rows[0]) throw new HttpError(400, 'Compra não pode ser cancelada');
  await audit({ req, action: 'purchase.cancelled', entity: 'purchases', entityId: req.params.id });
  res.json({ ok: true });
});

// ================= FINANCEIRO =================
const fin = [requireModule('finance'), requirePermission('finance.view')];
router.get('/finance/payables', ...fin, async (req, res) => {
  res.json((await db.query(`SELECT a.*, s.name AS supplier FROM accounts_payable a LEFT JOIN suppliers s ON s.id=a.supplier_id WHERE a.company_id=$1 AND ($2::text IS NULL OR a.status=$2) ORDER BY a.due_date`, [cid(req), req.query.status || null])).rows);
});
router.post('/finance/payables', ...fin, async (req, res) => {
  const d = parse(z.object({ description: z.string().min(2), amount: qty, due_date: z.string(), cost_center: opt, supplier_id: z.coerce.number().int().optional().nullable() }), req.body);
  if (d.supplier_id) { const ok = await db.query('SELECT 1 FROM suppliers WHERE id=$1 AND company_id=$2', [d.supplier_id, cid(req)]); if (!ok.rows.length) throw new HttpError(400, 'Fornecedor inválido'); }
  const { rows } = await db.query('INSERT INTO accounts_payable (company_id, supplier_id, description, cost_center, amount, due_date) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
    [cid(req), d.supplier_id || null, d.description, d.cost_center, d.amount, d.due_date]);
  await audit({ req, action: 'payable.created', entity: 'accounts_payable', entityId: rows[0].id, data: { amount: d.amount } });
  res.status(201).json(rows[0]);
});
router.post('/finance/payables/:id/pay', ...fin, async (req, res) => {
  await db.tx(async (c) => {
    const a = (await c.query("SELECT * FROM accounts_payable WHERE id=$1 AND company_id=$2 AND status='open' FOR UPDATE", [req.params.id, cid(req)])).rows[0];
    if (!a) throw new HttpError(404, 'Conta em aberto não encontrada');
    await c.query("UPDATE accounts_payable SET status='paid', paid_at=CURRENT_DATE WHERE id=$1", [a.id]);
    await c.query(`INSERT INTO financial_transactions (company_id, kind, category, cost_center, description, amount, source, source_id) VALUES ($1,'expense',$2,$3,$4,$5,'payable',$6)`,
      [cid(req), a.purchase_id ? 'Compras' : 'Despesas', a.cost_center, a.description, a.amount, a.id]);
    await audit({ client: c, req, action: 'payable.paid', entity: 'accounts_payable', entityId: a.id, data: { amount: a.amount } });
  });
  res.json({ ok: true });
});
router.get('/finance/receivables', ...fin, async (req, res) => {
  res.json((await db.query(`SELECT a.*, c.name AS customer, (a.status='open' AND a.due_date < CURRENT_DATE) AS overdue FROM accounts_receivable a LEFT JOIN customers c ON c.id=a.customer_id
    WHERE a.company_id=$1 AND ($2::text IS NULL OR a.status=$2) ORDER BY a.due_date`, [cid(req), req.query.status || null])).rows);
});
router.post('/finance/receivables', ...fin, async (req, res) => {
  const d = parse(z.object({ description: z.string().min(2), amount: qty, due_date: z.string(), customer_id: z.coerce.number().int().optional().nullable() }), req.body);
  if (d.customer_id) { const ok = await db.query('SELECT 1 FROM customers WHERE id=$1 AND company_id=$2', [d.customer_id, cid(req)]); if (!ok.rows.length) throw new HttpError(400, 'Cliente inválido'); }
  const { rows } = await db.query('INSERT INTO accounts_receivable (company_id, customer_id, description, amount, due_date) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [cid(req), d.customer_id || null, d.description, d.amount, d.due_date]);
  await audit({ req, action: 'receivable.created', entity: 'accounts_receivable', entityId: rows[0].id });
  res.status(201).json(rows[0]);
});
router.post('/finance/receivables/:id/receive', ...fin, async (req, res) => {
  await db.tx(async (c) => {
    const a = (await c.query("SELECT * FROM accounts_receivable WHERE id=$1 AND company_id=$2 AND status='open' FOR UPDATE", [req.params.id, cid(req)])).rows[0];
    if (!a) throw new HttpError(404, 'Conta em aberto não encontrada');
    await c.query("UPDATE accounts_receivable SET status='received', received_at=CURRENT_DATE WHERE id=$1", [a.id]);
    await c.query(`INSERT INTO financial_transactions (company_id, kind, category, description, amount, source, source_id) VALUES ($1,'income',$2,$3,$4,'receivable',$5)`,
      [cid(req), a.sale_id ? 'Credário' : 'Receitas', a.description, a.amount, a.id]);
    await audit({ client: c, req, action: 'receivable.received', entity: 'accounts_receivable', entityId: a.id, data: { amount: a.amount } });
  });
  res.json({ ok: true });
});
router.get('/finance/transactions', ...fin, async (req, res) => {
  res.json((await db.query(`SELECT * FROM financial_transactions WHERE company_id=$1 AND ($2::date IS NULL OR occurred_on >= $2) AND ($3::date IS NULL OR occurred_on <= $3) ORDER BY occurred_on DESC, id DESC LIMIT 1000`,
    [cid(req), req.query.from || null, req.query.to || null])).rows);
});
router.post('/finance/transactions', ...fin, async (req, res) => {
  const d = parse(z.object({ kind: z.enum(['income', 'expense', 'transfer']), category: opt, cost_center: opt, description: z.string().min(2), amount: qty, occurred_on: opt }), req.body);
  const { rows } = await db.query(`INSERT INTO financial_transactions (company_id, kind, category, cost_center, description, amount, occurred_on, source) VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::date,CURRENT_DATE),'manual') RETURNING *`,
    [cid(req), d.kind, d.category, d.cost_center, d.description, d.amount, d.occurred_on || null]);
  await audit({ req, action: 'transaction.created', entity: 'financial_transactions', entityId: rows[0].id, data: d });
  res.status(201).json(rows[0]);
});
router.get('/finance/cashflow', ...fin, async (req, res) => {
  const { rows } = await db.query(`SELECT to_char(occurred_on,'YYYY-MM') AS month,
      sum(amount) FILTER (WHERE kind='income') AS income, sum(amount) FILTER (WHERE kind='expense') AS expense
    FROM financial_transactions WHERE company_id=$1 AND occurred_on >= CURRENT_DATE - interval '12 months' GROUP BY 1 ORDER BY 1`, [cid(req)]);
  const projected = (await db.query(`SELECT
    (SELECT COALESCE(sum(amount),0) FROM accounts_receivable WHERE company_id=$1 AND status='open' AND due_date <= CURRENT_DATE + 30) AS in_30,
    (SELECT COALESCE(sum(amount),0) FROM accounts_payable WHERE company_id=$1 AND status='open' AND due_date <= CURRENT_DATE + 30) AS out_30`, [cid(req)])).rows[0];
  res.json({ months: rows.map((r) => ({ ...r, income: r.income || 0, expense: r.expense || 0, balance: round2((r.income || 0) - (r.expense || 0)) })), projected });
});
// DRE gerencial
router.get('/finance/dre', ...fin, async (req, res) => {
  const from = req.query.from || require('../lib/day').localDay().slice(0, 8) + '01';
  const to = req.query.to || require('../lib/day').localDay();
  const s = (await db.query(`SELECT COALESCE(sum(subtotal),0) AS gross, COALESCE(sum(discount),0) AS discounts, COALESCE(sum(total - returned_total),0) AS net, COALESCE(sum(cost_total - returned_cost),0) AS cogs, COALESCE(sum(fee_total),0) AS fees
    FROM sales WHERE company_id=$1 AND status='completed' AND created_at::date BETWEEN $2 AND $3`, [cid(req), from, to])).rows[0];
  const exp = (await db.query(`SELECT COALESCE(category,'Outras') AS category, sum(amount) AS total FROM financial_transactions
    WHERE company_id=$1 AND kind='expense' AND COALESCE(category,'') NOT IN ('Compras','Estornos de vendas') AND occurred_on BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 2 DESC`, [cid(req), from, to])).rows;
  const other = (await db.query(`SELECT COALESCE(sum(amount),0) AS v FROM financial_transactions WHERE company_id=$1 AND kind='income' AND source='manual' AND occurred_on BETWEEN $2 AND $3`, [cid(req), from, to])).rows[0].v;
  if (s.fees > 0) exp.unshift({ category: 'Taxas de cartão e Pix', total: s.fees });
  const expenses = round2(exp.reduce((t, e) => t + e.total, 0));
  const grossProfit = round2(s.net - s.cogs);
  res.json({
    period: { from, to }, gross_revenue: s.gross, discounts: s.discounts, net_revenue: s.net, cogs: s.cogs, gross_profit: grossProfit,
    gross_margin_pct: s.net ? round2(grossProfit / s.net * 100) : 0, operating_expenses: exp, other_income: other,
    net_result: round2(grossProfit + other - expenses),
  });
});

// ================= RELATORIOS =================
async function sendReport(res, format, name, columns, rows) {
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(name.slice(0, 30));
    ws.columns = columns.map(([key, header]) => ({ key, header, width: 20 }));
    ws.getRow(1).font = { bold: true };
    rows.forEach((r) => ws.addRow(r));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  }
  res.json({ columns: columns.map(([key, header]) => ({ key, header })), rows });
}
const range = (q) => [q.from || '1970-01-01', q.to || '2999-12-31'];
const REPORTS = {
  methods: { perm: 'reports.view', cols: [['method', 'Forma de pagamento'], ['count', 'Vendas'], ['total', 'Total recebido'], ['fees', 'Taxas'], ['net', 'Líquido']],
    sql: `SELECT CASE p.method WHEN 'cash' THEN 'Dinheiro' WHEN 'pix' THEN 'Pix' WHEN 'debit' THEN 'Débito' WHEN 'credit' THEN 'Crédito' WHEN 'transfer' THEN 'Transferência'
        WHEN 'store_credit' THEN 'Credário' WHEN 'balance' THEN 'Saldo do cliente' ELSE p.method END AS method, p.method AS code,
      count(DISTINCT p.sale_id) AS count, sum(p.amount) AS total, sum(p.fee) AS fees, sum(p.amount - p.fee) AS net
      FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.company_id=$1 AND s.status='completed' AND s.created_at::date BETWEEN $2 AND $3 GROUP BY p.method ORDER BY total DESC` },
  hours: { perm: 'reports.view', cols: [['weekday_name', 'Dia da semana'], ['hour', 'Hora'], ['count', 'Vendas'], ['total', 'Faturamento']],
    sql: `SELECT extract(isodow from created_at)::int AS weekday, (ARRAY['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo'])[extract(isodow from created_at)::int] AS weekday_name,
      extract(hour from created_at)::int AS hour, count(*) AS count, sum(total - returned_total) AS total
      FROM sales WHERE company_id=$1 AND status='completed' AND created_at::date BETWEEN $2 AND $3 GROUP BY 1,2,3 ORDER BY 1,3` },
  categories: { perm: 'reports.view', cols: [['name', 'Categoria'], ['qty', 'Quantidade'], ['total', 'Faturamento'], ['profit', 'Lucro bruto'], ['margin', 'Margem %']],
    sql: `SELECT COALESCE(c.name, CASE WHEN si.product_id IS NULL THEN 'Itens avulsos' ELSE 'Sem categoria' END) AS name, sum(si.quantity) AS qty, sum(si.total) AS total,
      sum(si.total - si.unit_cost*si.quantity) AS profit, round(CASE WHEN sum(si.total)>0 THEN sum(si.total - si.unit_cost*si.quantity)/sum(si.total)*100 ELSE 0 END,2) AS margin
      FROM sale_items si JOIN sales s ON s.id=si.sale_id LEFT JOIN products p ON p.id=si.product_id LEFT JOIN categories c ON c.id=p.category_id
      WHERE s.company_id=$1 AND s.status='completed' AND s.created_at::date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY total DESC` },
  sales: { perm: 'sales.view', cols: [['day', 'Data'], ['count', 'Vendas'], ['gross', 'Bruto'], ['discount', 'Descontos'], ['total', 'Líquido'], ['fees', 'Taxas cartão/Pix'], ['profit', 'Lucro (após taxas)']],
    sql: `SELECT to_char(created_at::date,'YYYY-MM-DD') AS day, count(*) AS count, sum(subtotal) AS gross, sum(discount) AS discount, sum(total - returned_total) AS total, sum(fee_total) AS fees, sum((total - returned_total)-(cost_total - returned_cost)-fee_total) AS profit
      FROM sales WHERE company_id=$1 AND status='completed' AND created_at::date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 1` },
  products: { perm: 'reports.view', cols: [['name', 'Produto'], ['category', 'Categoria'], ['qty', 'Quantidade'], ['total', 'Faturamento'], ['profit', 'Lucro bruto'], ['margin', 'Margem %']],
    sql: `SELECT COALESCE(p.name, 'Avulso: ' || si.description) AS name, max(cat.name) AS category, sum(si.quantity) AS qty, sum(si.total) AS total, sum(si.total - si.unit_cost*si.quantity) AS profit,
      round(CASE WHEN sum(si.total)>0 THEN sum(si.total - si.unit_cost*si.quantity)/sum(si.total)*100 ELSE 0 END,2) AS margin
      FROM sale_items si JOIN sales s ON s.id=si.sale_id LEFT JOIN products p ON p.id=si.product_id LEFT JOIN categories cat ON cat.id=p.category_id
      WHERE s.company_id=$1 AND s.status='completed' AND s.created_at::date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY total DESC` },
  stock: { perm: 'stock.view', cols: [['name', 'Produto'], ['category', 'Categoria'], ['quantity', 'Estoque'], ['min_stock', 'Mínimo'], ['cost_value', 'Valor (custo)'], ['price_value', 'Valor (venda)']],
    sql: `SELECT p.name, max(cat.name) AS category, COALESCE(sum(s.quantity),0) AS quantity, p.min_stock, round(COALESCE(sum(s.quantity),0)*p.cost,2) AS cost_value, round(COALESCE(sum(s.quantity),0)*p.price,2) AS price_value
      FROM products p LEFT JOIN stock s ON s.product_id=p.id LEFT JOIN categories cat ON cat.id=p.category_id WHERE p.company_id=$1 AND p.active AND $2::text IS NOT NULL AND $3::text IS NOT NULL GROUP BY p.id ORDER BY p.name` },
  sellers: { perm: 'reports.view', cols: [['name', 'Vendedor'], ['count', 'Vendas'], ['total', 'Total'], ['ticket', 'Ticket médio']],
    sql: `SELECT COALESCE(u.name,'—') AS name, count(*) AS count, sum(s.total - s.returned_total) AS total, round(avg(s.total - s.returned_total),2) AS ticket FROM sales s LEFT JOIN users u ON u.id=s.seller_id
      WHERE s.company_id=$1 AND s.status='completed' AND s.created_at::date BETWEEN $2 AND $3 GROUP BY u.name ORDER BY total DESC` },
  cash: { perm: 'finance.view', cols: [['id', 'Caixa'], ['branch', 'Loja'], ['opened_at', 'Abertura'], ['closed_at', 'Fechamento'], ['expected_amount', 'Esperado'], ['closing_amount', 'Contado'], ['difference', 'Diferença']],
    sql: `SELECT cr.id, b.name AS branch, to_char(cr.opened_at,'DD/MM/YYYY HH24:MI') AS opened_at, to_char(cr.closed_at,'DD/MM/YYYY HH24:MI') AS closed_at, cr.expected_amount, cr.closing_amount, cr.difference
      FROM cash_registers cr JOIN branches b ON b.id=cr.branch_id WHERE cr.company_id=$1 AND cr.opened_at::date BETWEEN $2 AND $3 ORDER BY cr.id DESC` },
  customers: { perm: 'reports.view', cols: [['name', 'Cliente'], ['purchases', 'Compras'], ['total', 'Total comprado'], ['open_balance', 'Em aberto']],
    sql: `SELECT c.name, count(s.id) AS purchases, COALESCE(sum(s.total - s.returned_total),0) AS total,
      (SELECT COALESCE(sum(amount),0) FROM accounts_receivable a WHERE a.customer_id=c.id AND a.status='open') AS open_balance
      FROM customers c LEFT JOIN sales s ON s.customer_id=c.id AND s.status='completed' AND s.created_at::date BETWEEN $2 AND $3 WHERE c.company_id=$1 GROUP BY c.id ORDER BY total DESC` },
  suppliers: { perm: 'reports.view', module: 'suppliers', cols: [['name', 'Fornecedor'], ['purchases', 'Compras'], ['total', 'Total']],
    sql: `SELECT s.name, count(p.id) AS purchases, COALESCE(sum(p.total),0) AS total FROM suppliers s LEFT JOIN purchases p ON p.supplier_id=s.id AND p.status='received' AND p.created_at::date BETWEEN $2 AND $3
      WHERE s.company_id=$1 GROUP BY s.id ORDER BY total DESC` },
  returns_by_user: { perm: 'finance.view', cols: [['name', 'Operador'], ['sales_n', 'Vendas'], ['sales_total', 'Vendido'], ['discount_value', 'Descontos dados'], ['cancel_n', 'Cancelamentos'], ['cancel_value', 'Valor cancelado'],
      ['return_n', 'Devoluções'], ['return_value', 'Valor devolvido'], ['exchange_n', 'Trocas'], ['pct', '% cancelado + devolvido'], ['cash_difference', 'Diferenças de caixa'], ['cash_diff_count', 'Caixas com diferença']],
    sql: `WITH sold AS (SELECT seller_id AS uid, count(*) AS n, sum(total) AS v, sum(discount) AS disc FROM sales WHERE company_id=$1 AND created_at::date BETWEEN $2 AND $3 GROUP BY 1),
      canc AS (SELECT cancelled_by AS uid, count(*) FILTER (WHERE status='cancelled') AS cn, COALESCE(sum(total) FILTER (WHERE status='cancelled'),0) AS cv,
          count(*) FILTER (WHERE status='returned' AND returned_total=0) AS rn, COALESCE(sum(total) FILTER (WHERE status='returned' AND returned_total=0),0) AS rv
        FROM sales WHERE company_id=$1 AND cancelled_by IS NOT NULL AND created_at::date BETWEEN $2 AND $3 GROUP BY 1),
      part AS (SELECT user_id AS uid, count(*) FILTER (WHERE refund<>'exchange') AS n, COALESCE(sum(amount) FILTER (WHERE refund<>'exchange'),0) AS v, count(*) FILTER (WHERE refund='exchange') AS en, COALESCE(sum(amount) FILTER (WHERE refund='exchange'),0) AS ev
        FROM sale_returns WHERE company_id=$1 AND created_at::date BETWEEN $2 AND $3 GROUP BY 1),
      cx AS (SELECT closed_by AS uid, COALESCE(sum(difference),0) AS d, count(*) FILTER (WHERE abs(difference) >= 0.01) AS n FROM cash_registers WHERE company_id=$1 AND status='closed' AND closed_at::date BETWEEN $2 AND $3 GROUP BY 1)
      SELECT u.name, COALESCE(sold.n,0) AS sales_n, COALESCE(sold.v,0) AS sales_total, COALESCE(sold.disc,0) AS discount_value, COALESCE(canc.cn,0) AS cancel_n, COALESCE(canc.cv,0) AS cancel_value,
        COALESCE(canc.rn,0) + COALESCE(part.n,0) AS return_n, COALESCE(canc.rv,0) + COALESCE(part.v,0) + COALESCE(part.ev,0) AS return_value, COALESCE(part.en,0) AS exchange_n,
        CASE WHEN COALESCE(sold.v,0) > 0 THEN round((COALESCE(canc.cv,0) + COALESCE(canc.rv,0) + COALESCE(part.v,0) + COALESCE(part.ev,0)) / sold.v * 100, 1) ELSE 0 END AS pct,
        COALESCE(cx.d,0) AS cash_difference, COALESCE(cx.n,0) AS cash_diff_count
      FROM users u LEFT JOIN sold ON sold.uid=u.id LEFT JOIN canc ON canc.uid=u.id LEFT JOIN part ON part.uid=u.id LEFT JOIN cx ON cx.uid=u.id
      WHERE u.company_id=$1 AND (sold.uid IS NOT NULL OR canc.uid IS NOT NULL OR part.uid IS NOT NULL OR cx.uid IS NOT NULL)
      ORDER BY pct DESC, cancel_value DESC` },
  finance: { perm: 'finance.view', module: 'finance', cols: [['occurred_on', 'Data'], ['kind', 'Tipo'], ['category', 'Categoria'], ['description', 'Descrição'], ['amount', 'Valor']],
    sql: `SELECT to_char(occurred_on,'YYYY-MM-DD') AS occurred_on, CASE kind WHEN 'income' THEN 'Receita' WHEN 'expense' THEN 'Despesa' ELSE 'Transferência' END AS kind, category, description, amount
      FROM financial_transactions WHERE company_id=$1 AND occurred_on BETWEEN $2 AND $3 ORDER BY occurred_on, id` },
};
router.get('/reports/:name', async (req, res) => {
  const r = REPORTS[req.params.name];
  if (!r) throw new HttpError(404, 'Relatório não encontrado');
  if (req.params.name !== 'sales' && !req.company.modules.includes('reports')) throw new HttpError(403, 'Relatórios avançados não incluídos no plano', { code: 'PLAN_MODULE' });
  if (r.module && !req.company.modules.includes(r.module)) throw new HttpError(403, 'Módulo não incluído no plano', { code: 'PLAN_MODULE' });
  if (!hasPermission(req.user, r.perm)) throw new HttpError(403, `Permissão necessária: ${r.perm}`);
  const rows = (await db.query(r.sql, [cid(req), ...range(req.query)])).rows;
  await sendReport(res, req.query.format, `relatorio-${req.params.name}`, r.cols, rows);
});

// ================= FUNCIONARIOS =================
const ROLE_DEFAULTS = {
  manager: ['sales.view', 'sales.create', 'sales.discount', 'sales.cancel', 'products.edit', 'stock.view', 'reports.view', 'finance.view'],
  cashier: ['sales.create'], seller: ['sales.create', 'sales.view'], stockist: ['stock.view', 'products.edit'], finance: ['finance.view', 'reports.view', 'sales.view'],
};
router.get('/staff', requirePermission('staff.manage'), async (req, res) => {
  res.json((await db.query(`SELECT id, name, username, email, role, permissions, status, last_login_at, totp_enabled FROM users WHERE company_id=$1 AND status <> 'deleted' ORDER BY id`, [cid(req)])).rows);
});
router.post('/staff', requirePermission('staff.manage'), async (req, res) => {
  const d = parse(z.object({
    name: z.string().min(2), email: z.string().email(), username: opt, role: z.enum(['manager', 'cashier', 'stockist', 'finance', 'seller']),
    permissions: z.array(z.enum(ALL_PERMISSIONS)).optional(), password: z.string().optional(),
  }), req.body);
  const out = await db.tx(async (c) => {
    await c.query('SELECT id FROM companies WHERE id=$1 FOR UPDATE', [cid(req)]); // serializa contagem de limite
    const n = (await c.query("SELECT count(*) AS n FROM users WHERE company_id=$1 AND status IN ('active','suspended','blocked')", [cid(req)])).rows[0].n;
    if (n >= req.company.max_users) throw new HttpError(403, `Limite do plano: ${req.company.max_users} usuário(s). Faça upgrade para adicionar mais.`, { code: 'PLAN_LIMIT' });
    if (d.password) { const p = sec.validatePasswordStrength(d.password); if (p) throw new HttpError(400, 'Senha fraca: ' + p); }
    const temp = d.password || sec.temporaryPassword();
    const perms = d.permissions || ROLE_DEFAULTS[d.role];
    if (perms.includes('staff.manage') && req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário concede gestão de funcionários');
    const u = (await c.query(`INSERT INTO users (company_id, role, name, username, email, password_hash, must_change_password, permissions) VALUES ($1,$2,$3,$4,$5,$6,true,$7) RETURNING id, name, email, role, permissions`,
      [cid(req), d.role, d.name, d.username || null, d.email.toLowerCase(), await sec.hashPassword(temp), perms])
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'E-mail já cadastrado'); throw e; })).rows[0];
    await audit({ client: c, req, action: 'staff.created', entity: 'users', entityId: u.id, data: { role: d.role, permissions: perms } });
    return { ...u, temporary_password: d.password ? undefined : temp };
  });
  res.status(201).json(out);
});
router.put('/staff/:id', requirePermission('staff.manage'), async (req, res) => {
  const d = parse(z.object({ name: z.string().min(2).optional(), role: z.enum(['manager', 'cashier', 'stockist', 'finance', 'seller']).optional(), permissions: z.array(z.enum(ALL_PERMISSIONS)).optional(), status: z.enum(['active', 'suspended', 'blocked']).optional() }), req.body);
  const target = (await db.query('SELECT * FROM users WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
  if (!target) throw new HttpError(404, 'Funcionário não encontrado');
  if (target.role === 'owner') throw new HttpError(400, 'O proprietário não pode ser alterado aqui');
  if (d.permissions?.includes('staff.manage') && req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário concede gestão de funcionários');
  const { rows } = await db.query(`UPDATE users SET name=COALESCE($3,name), role=COALESCE($4,role), permissions=COALESCE($5,permissions), status=COALESCE($6,status), updated_at=now()
    WHERE id=$1 AND company_id=$2 RETURNING id, name, email, role, permissions, status`, [target.id, cid(req), d.name, d.role, d.permissions, d.status]);
  if (d.status && d.status !== 'active') await db.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [target.id]);
  await audit({ req, action: 'staff.updated', entity: 'users', entityId: target.id, data: d });
  res.json(rows[0]);
});
router.post('/staff/:id/reset-password', requirePermission('staff.manage'), async (req, res) => {
  const temp = sec.temporaryPassword();
  const { rows } = await db.query(`UPDATE users SET password_hash=$3, must_change_password=true, failed_logins=0, locked_until=NULL WHERE id=$1 AND company_id=$2 AND role <> 'owner' RETURNING id`,
    [req.params.id, cid(req), await sec.hashPassword(temp)]);
  if (!rows[0]) throw new HttpError(404, 'Funcionário não encontrado');
  await db.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.params.id]);
  await audit({ req, action: 'staff.password_reset', entity: 'users', entityId: req.params.id });
  res.json({ temporary_password: temp });
});

// ================= LOJA DE APLICATIVOS =================
router.get('/apps', async (req, res) => {
  const { rows } = await db.query(
    `SELECT a.id, a.slug, a.name, a.category, a.tags, a.third_party_support, a.description, a.website, a.status,
            r.id AS request_id, r.status AS request_status, r.admin_notes, r.created_at AS requested_at
       FROM integration_apps a
       LEFT JOIN LATERAL (SELECT * FROM integration_requests x WHERE x.app_id=a.id AND x.company_id=$1 ORDER BY x.id DESC LIMIT 1) r ON true
      WHERE a.status <> 'hidden' ORDER BY a.sort, a.name`, [cid(req)]);
  res.json(rows);
});
router.post('/apps/:id/request', async (req, res) => {
  if (req.user.role !== 'owner' && !hasPermission(req.user, 'staff.manage')) throw new HttpError(403, 'Somente o proprietário ou gerente pode solicitar integrações');
  const d = parse(z.object({ contact_name: z.string().trim().min(2).max(120), contact_phone: z.string().trim().min(8).max(40), notes: opt }), req.body);
  const app = (await db.query("SELECT * FROM integration_apps WHERE id=$1 AND status <> 'hidden'", [req.params.id])).rows[0];
  if (!app) throw new HttpError(404, 'Aplicativo não encontrado');
  const r = (await db.query(`INSERT INTO integration_requests (company_id, app_id, requested_by, contact_name, contact_phone, notes)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [cid(req), app.id, req.user.id, d.contact_name, d.contact_phone, d.notes || null])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe uma solicitação em aberto para este aplicativo'); throw e; })).rows[0];
  await db.query("INSERT INTO notifications (kind, title, body) VALUES ('app_request', $1, $2)",
    [`Integração solicitada: ${app.name}`, `${req.company.trade_name} · ${d.contact_name} · ${d.contact_phone}${d.notes ? '\n' + d.notes : ''}`]);
  await audit({ req, action: 'app.requested', entity: 'integration_requests', entityId: r.id, data: { app: app.name } });
  res.status(201).json(r);
});
router.post('/apps/requests/:id/cancel', async (req, res) => {
  const { rows } = await db.query(`UPDATE integration_requests SET status='cancelled', updated_at=now()
    WHERE id=$1 AND company_id=$2 AND status IN ('requested','in_progress') RETURNING id`, [req.params.id, cid(req)]);
  if (!rows[0]) throw new HttpError(400, 'Solicitação não pode ser cancelada');
  await audit({ req, action: 'app.request_cancelled', entity: 'integration_requests', entityId: req.params.id });
  res.json({ ok: true });
});

// ================= MINHA ASSINATURA / NOTIFICACOES / EXPORTACAO =================
router.get('/subscription', async (req, res) => {
  const sub = (await db.query(`SELECT s.*, p.name AS plan, p.max_users, p.max_branches, p.modules FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.company_id=$1 ORDER BY s.id DESC LIMIT 1`, [cid(req)])).rows[0];
  const payments = (await db.query(`SELECT sp.id, sp.amount, to_char(sp.due_date,'YYYY-MM-DD') AS due_date, sp.paid_at, sp.method, sp.status, sp.gateway_status, sp.kind, sp.parent_id,
      sp.installment_no, sp.installment_count, (SELECT json_build_object('number', pi.number, 'pdf', pi.pdf_url, 'test', pi.environment='homologacao') FROM platform_invoices pi WHERE pi.subscription_payment_id=sp.id AND pi.status='authorized') AS nfse,
      COALESCE((SELECT json_agg(json_build_object('kind', i.kind, 'description', i.description, 'amount', i.amount) ORDER BY i.id) FROM invoice_items i WHERE i.payment_id=sp.id), '[]') AS items
    FROM subscription_payments sp WHERE sp.company_id=$1 ORDER BY sp.due_date DESC, sp.id DESC`, [cid(req)])).rows;
  payments.forEach((p) => p.items.forEach((i) => { i.amount = Number(i.amount); }));
  const inv = await require('../services/billing').invoiceSettings();
  const usage = (await db.query(`SELECT (SELECT count(*) FROM users WHERE company_id=$1 AND status IN ('active','suspended','blocked')) AS users,
    (SELECT count(*) FROM branches WHERE company_id=$1 AND active) AS branches`, [cid(req)])).rows[0];
  res.json({ subscription: sub, payments, usage, writable: req.company.writable, gateway_enabled: require('../services/mercadopago').enabled(),
    split: { enabled: !!inv.split_enabled, max: Number(inv.split_max), fee_pct: Number(inv.split_fee_pct || 0), min_part: Number(inv.split_min_part || 0), interest_month: Number(inv.split_interest_month || 0) } });
});
// Parcelar uma fatura em aberto
router.post('/subscription/payments/:id/split', async (req, res) => {
  if (req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário pode parcelar a fatura');
  const { parts } = parse(z.object({ parts: z.coerce.number().int() }), req.body);
  res.json(await require('../services/billing').splitInvoice({ req, paymentId: Number(req.params.id), companyId: cid(req), parts }));
});
// Pagar cobranca da assinatura (Pix, boleto ou cartao) - disponivel inclusive com acesso suspenso
router.post('/subscription/payments/:id/pix', async (req, res) => {
  if (!['owner', 'finance', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Sem permissão para pagar a fatura');
  const r = await require('../services/mercadopago').pixFor(Number(req.params.id), { companyId: cid(req) });
  await audit({ req, action: 'subscription.pix_created', entity: 'subscription_payments', entityId: req.params.id });
  res.json(r);
});
router.get('/subscription/payments/:id/status', async (req, res) => {
  res.json(await require('../services/mercadopago').statusFor(Number(req.params.id), { companyId: cid(req) }));
});
router.post('/subscription/payments/:id/checkout', async (req, res) => {
  if (req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário pode pagar a assinatura');
  const r = await require('../services/mercadopago').checkoutFor(Number(req.params.id), { companyId: cid(req) });
  await audit({ req, action: 'subscription.checkout_link', entity: 'subscription_payments', entityId: req.params.id });
  res.json(r);
});
router.get('/notifications', async (req, res) => {
  res.json((await db.query('SELECT * FROM notifications WHERE company_id=$1 AND (user_id IS NULL OR user_id=$2) ORDER BY id DESC LIMIT 50', [cid(req), req.user.id])).rows);
});
// Exportacao dos dados da propria empresa (disponivel inclusive em modo somente leitura)
router.get('/export', async (req, res) => {
  if (req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário pode exportar todos os dados');
  const data = await require('../services/backup').exportCompany(cid(req));
  await audit({ req, action: 'company.self_export', entity: 'companies', entityId: cid(req) });
  res.setHeader('Content-Disposition', 'attachment; filename="meus-dados.json"');
  res.json(data);
});

require('./store-growth')(router, { cid, authorize, authzSchema, balanceMove, defaultBranch });
require('./store-support')(router, { cid });
require('./credit').storeRoutes(router, { cid });
require('./credit').storeDocRoutes(router, { cid });
require('./products').storeRoutes(router, { cid });
require('./hr').storeRoutes(router, { cid });
require('./store-accounting')(router, { cid });
require('./store-bills')(router, { cid });
require('./store-nfe')(router, { cid, stockMove, actor, defaultBranch });
require('./store-community').storeRoutes(router, { cid });
require('./store-pro').storeRoutes(router, { cid });
require('./store-ops').storeRoutes(router, { cid });
require('./store-biz').storeRoutes(router, { cid });
require('./store-connect').storeRoutes(router, { cid });
require('./store-more').storeRoutes(router, { cid, stockMove, defaultBranch });
require('./store-more').planRoutes(router, { cid });
require('./store-media').storeRoutes(router, { cid });
require('./store-helpdesk').storeRoutes(router, { cid });
require('./store-market').storeRoutes(router, { cid, stockMove, defaultBranch });
require('./team-chat')(router, (req) => ({ scope: 'company', companyId: cid(req), canManage: ['owner', 'manager'].includes(req.user.role) }));

module.exports = router;
