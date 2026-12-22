// Recursos de crescimento do painel da loja: configuracoes, primeiros passos, clientes (insights e saldo),
// orcamentos, metas e comissoes, Pix no PDV (Mercado Pago da loja), avisos por e-mail e cadastro fiscal.
const { z } = require('zod');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const storeSettings = require('../lib/storeSettings');
const alerts = require('../services/storeAlerts');
const { requirePermission, hasPermission } = require('../middleware/auth');

const MP_API = () => process.env.MP_API_URL || 'https://api.mercadopago.com';
const pct = z.coerce.number().min(0).max(100);
const moneyZ = z.coerce.number().nonnegative().max(100000000);

module.exports = function register(router, { cid, balanceMove }) {
  const ownerOrManager = (req) => {
    if (req.user.role !== 'owner' && !hasPermission(req.user, 'staff.manage')) throw new HttpError(403, 'Apenas o proprietário ou gerente pode alterar as configurações');
  };

  // ================= CONFIGURACOES =================
  router.get('/settings', async (req, res) => {
    const s = await storeSettings.get(cid(req));
    const co = (await db.query('SELECT mp_access_token_enc IS NOT NULL AS mp FROM companies WHERE id=$1', [cid(req)])).rows[0];
    if (!hasPermission(req.user, 'staff.manage') && req.user.role !== 'owner') { delete s.alerts; delete s.goals; }
    await require('../lib/integrations').load();
    res.json({ settings: s, mp_configured: co.mp, smtp_configured: require('../lib/mailer').smtpConfigured(), ai_enabled: require('../services/ai').enabled() });
  });

  const settingsSchema = z.object({
    receipt: z.object({ width: z.enum(['58', '80', 'a4']).optional(), footer: z.string().max(300).optional(), show_cashback: z.boolean().optional() }).optional(),
    cashback: z.object({ enabled: z.boolean().optional(), pct: pct.optional(), max_use_pct: pct.optional() }).optional(),
    fees: z.object({ debit: pct.optional(), credit: pct.optional(), credit_installment: pct.optional(), pix: pct.optional() }).optional(),
    alerts: z.object({ enabled: z.boolean().optional(), email: z.string().email().optional().or(z.literal('')), low_stock: z.boolean().optional(), expiring: z.boolean().optional(), payables: z.boolean().optional() }).optional(),
    quotes: z.object({ valid_days: z.coerce.number().int().min(1).max(365).optional() }).optional(),
    loyalty: z.object({ enabled: z.boolean().optional(), redeem_points: z.coerce.number().int().min(1).max(1000000).optional(), redeem_value: z.coerce.number().min(0.01).max(100000).optional() }).optional(),
    monthly_report: z.object({ enabled: z.boolean().optional(), email: z.string().email().optional().or(z.literal('')) }).optional(),
    daily_summary: z.object({ enabled: z.boolean().optional(), hour: z.coerce.number().int().min(12).max(23).optional() }).optional(),
    tables: z.object({ enabled: z.boolean().optional(), service_pct: z.coerce.number().min(0).max(30).optional(), kitchen: z.boolean().optional(), quick_notes: z.array(z.string().trim().min(1).max(40)).max(30).optional() }).optional(),
    services: z.object({ enabled: z.boolean().optional(), wa_ready: z.string().max(1000).optional(), wa_reminder: z.string().max(1000).optional(),
      warranty_days: z.coerce.number().int().min(0).max(3650).optional(), commission_pct: pct.optional(),
      commission_by_user: z.record(z.string().regex(/^\d+$/), z.coerce.number().min(0).max(100)).optional() }).optional(),
    booking: z.object({ enabled: z.boolean().optional(),
      services: z.array(z.object({ name: z.string().trim().min(2).max(80), minutes: z.coerce.number().int().min(5).max(480), price: z.coerce.number().min(0).max(100000).default(0) })).max(40).optional(),
      staff: z.array(z.coerce.number().int().positive()).max(50).optional(), days: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional(),
      start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      step: z.coerce.number().int().refine((v) => [15, 20, 30, 45, 60].includes(v), 'Intervalo inválido').optional(),
      min_notice_hours: z.coerce.number().int().min(0).max(72).optional(), advance_days: z.coerce.number().int().min(1).max(120).optional(), message: z.string().max(500).optional() }).optional(),
    scale: z.object({ enabled: z.boolean().optional(), code_digits: z.coerce.number().int().refine((v) => [4, 5, 6].includes(v), 'Use 4, 5 ou 6 dígitos').optional(), mode: z.enum(['price', 'weight']).optional() }).optional(),
    pdv: z.object({ blind_close: z.boolean().optional(),
      shortcuts: z.object(Object.fromEntries(['finish', 'customer', 'discount', 'free', 'exchange', 'clear', 'quote', 'max'].map((k) => [k, z.string().regex(/^(F([1-9]|1[0-2])|)$/, 'Use as teclas F1 a F12').optional()]))).refine((o) => {
        const v = Object.values(o).filter(Boolean); return new Set(v).size === v.length; }, 'A mesma tecla não pode ter duas funções').optional() }).optional(),
    gym: z.object({ absent_days: z.coerce.number().int().min(3).max(60).optional() }).optional(),
    plans: z.object({ remind_days_before: z.coerce.number().int().min(0).max(15).optional(), remind_after_days: z.coerce.number().int().min(1).max(30).optional(), email_reminders: z.boolean().optional() }).optional(),
    wa_templates: z.object(Object.fromEntries(['collect', 'bill', 'birthday', 'missing', 'receipt_footer'].map((k) => [k, z.string().max(1000).optional()]))).optional(),
    onboarding_dismissed: z.boolean().optional(),
  }).strict();
  router.put('/settings', async (req, res) => {
    const d = parse(settingsSchema, req.body);
    const onlyOnboarding = Object.keys(d).length === 1 && 'onboarding_dismissed' in d;
    if (!onlyOnboarding) ownerOrManager(req);
    if (d.alerts?.enabled && !d.alerts.email) {
      const cur = await storeSettings.get(cid(req));
      if (!cur.alerts.email) throw new HttpError(400, 'Informe o e-mail que receberá os avisos');
    }
    const s = await storeSettings.patch(cid(req), d);
    await audit({ req, action: 'store.settings_updated', entity: 'companies', entityId: cid(req), data: Object.keys(d) });
    res.json({ settings: s });
  });

  // Mercado Pago da propria loja (Pix no PDV)
  async function mpStore(companyId, method, path, body, idem, tokenOverride) {
    let token = tokenOverride;
    if (!token) {
      const enc = (await db.query('SELECT mp_access_token_enc FROM companies WHERE id=$1', [companyId])).rows[0]?.mp_access_token_enc;
      if (!enc) throw new HttpError(400, 'Pix automático não configurado. Cadastre o Access Token do Mercado Pago da loja em Configurações.', { code: 'PIX_NOT_CONFIGURED' });
      token = sec.decrypt(enc);
    }
    let r;
    try {
      r = await fetch(MP_API() + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(idem ? { 'X-Idempotency-Key': idem } : {}) }, body: body ? JSON.stringify(body) : undefined });
    } catch (e) { throw new HttpError(502, 'Não foi possível falar com o Mercado Pago: ' + e.message); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(502, 'Mercado Pago: ' + (data.message || data.error || 'HTTP ' + r.status));
    return data;
  }
  router.put('/settings/mercadopago', async (req, res) => {
    if (req.user.role !== 'owner') throw new HttpError(403, 'Apenas o proprietário pode configurar o recebimento');
    const d = parse(z.object({ access_token: z.string().trim().min(20).max(300).nullable() }), req.body);
    if (!d.access_token) {
      await db.query('UPDATE companies SET mp_access_token_enc=NULL WHERE id=$1', [cid(req)]);
      await audit({ req, action: 'store.mp_removed', entity: 'companies', entityId: cid(req) });
      return res.json({ ok: true, configured: false });
    }
    const me = await mpStore(cid(req), 'GET', '/users/me', null, null, d.access_token);
    await db.query('UPDATE companies SET mp_access_token_enc=$2 WHERE id=$1', [cid(req), sec.encrypt(d.access_token)]);
    await audit({ req, action: 'store.mp_configured', entity: 'companies', entityId: cid(req), data: { account: me.nickname || me.id } });
    res.json({ ok: true, configured: true, account: me.nickname || me.email || String(me.id) });
  });

  // ================= PRIMEIROS PASSOS =================
  router.get('/onboarding', async (req, res) => {
    const id = cid(req);
    const r = (await db.query(`SELECT
      (SELECT count(*) FROM products WHERE company_id=$1) AS products,
      (SELECT count(*) FROM cash_registers WHERE company_id=$1) AS cash,
      (SELECT count(*) FROM sales WHERE company_id=$1) AS sales,
      (SELECT count(*) FROM users WHERE company_id=$1) AS users,
      (SELECT count(*) FROM customers WHERE company_id=$1) AS customers,
      (SELECT (cnpj IS NOT NULL OR owner_cpf IS NOT NULL) AND (phone IS NOT NULL OR whatsapp IS NOT NULL) AND city IS NOT NULL FROM companies WHERE id=$1) AS company_ok,
      (SELECT mp_access_token_enc IS NOT NULL FROM companies WHERE id=$1) AS mp_ok`, [id])).rows[0];
    const s = await storeSettings.get(id);
    const payOk = r.mp_ok || Object.values(s.fees || {}).some((v) => Number(v) > 0);
    const steps = [
      { key: 'company', title: 'Complete os dados da loja', desc: 'CNPJ/CPF, telefone e endereço aparecem no cupom e no orçamento.', done: Boolean(r.company_ok), href: req.user.role === 'owner' ? '/loja/fiscal' : '/loja/configuracoes', cta: 'Completar', lesson: 'empresa' },
      { key: 'products', title: 'Cadastre seus produtos', desc: 'Um por um ou vários de uma vez pela planilha do Excel.', done: r.products > 0, href: '/loja/produtos', cta: 'Cadastrar', lesson: 'cadastro' },
      { key: 'payments', title: 'Configure as formas de pagamento', desc: 'Pix com QR Code automático e as taxas da maquininha, para o lucro sair certo.', done: Boolean(payOk), href: '/loja/configuracoes', cta: 'Configurar', lesson: 'empresa', perm: 'owner' },
      { key: 'cash', title: 'Abra o caixa', desc: 'Informe o fundo de troco e comece a vender.', done: r.cash > 0, href: '/loja/pdv', cta: 'Abrir caixa', lesson: 'caixa' },
      { key: 'sale', title: 'Faça a primeira venda', desc: 'Pelo PDV, no computador ou no celular.', done: r.sales > 0, href: '/loja/pdv', cta: 'Vender', lesson: 'vender' },
      { key: 'customer', title: 'Cadastre um cliente', desc: 'Para usar credário, cashback e mensagens no WhatsApp.', done: r.customers > 0, href: '/loja/clientes', cta: 'Cadastrar', lesson: 'clientes' },
      { key: 'staff', title: 'Convide um funcionário', desc: 'Cada um com o seu acesso e as suas permissões.', done: r.users > 1, href: '/loja/funcionarios', cta: 'Convidar', perm: 'staff.manage', lesson: 'usuarios' },
    ].filter((x) => !x.perm || req.user.role === 'owner' || (x.perm !== 'owner' && hasPermission(req.user, x.perm)));
    res.json({ steps, done: steps.filter((x) => x.done).length, total: steps.length, dismissed: s.onboarding_dismissed });
  });

  // ================= CLIENTES: INSIGHTS E SALDO =================
  router.get('/customers-insights', async (req, res) => {
    const id = cid(req);
    const birthdays = (await db.query(`SELECT id, name, whatsapp, phone, birthdate, extract(day from birthdate)::int AS day FROM customers
      WHERE company_id=$1 AND active AND birthdate IS NOT NULL AND extract(month from birthdate) = extract(month from CURRENT_DATE) ORDER BY day`, [id])).rows;
    const inactive = (await db.query(`SELECT c.id, c.name, c.whatsapp, c.phone, max(s.created_at) AS last_purchase, count(s.id) AS purchases, sum(s.total - s.returned_total) AS total_spent
      FROM customers c JOIN sales s ON s.customer_id=c.id AND s.status='completed' WHERE c.company_id=$1 AND c.active
      GROUP BY c.id HAVING max(s.created_at) < now() - interval '60 days' ORDER BY sum(s.total - s.returned_total) DESC LIMIT 200`, [id])).rows;
    const debtors = (await db.query(`SELECT c.id, c.name, c.whatsapp, c.phone, sum(a.amount) AS open_balance,
        sum(a.amount) FILTER (WHERE a.due_date < CURRENT_DATE) AS overdue, min(a.due_date) AS next_due
      FROM customers c JOIN accounts_receivable a ON a.customer_id=c.id AND a.status='open' WHERE c.company_id=$1 GROUP BY c.id ORDER BY overdue DESC NULLS LAST, open_balance DESC`, [id])).rows;
    res.json({ birthdays, inactive, debtors });
  });
  router.get('/customers/:id/collection', async (req, res) => {
    const c = (await db.query('SELECT id, name, whatsapp, phone FROM customers WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!c) throw new HttpError(404, 'Cliente não encontrado');
    c.items = (await db.query("SELECT description, amount, due_date FROM accounts_receivable WHERE customer_id=$1 AND company_id=$2 AND status='open' ORDER BY due_date", [c.id, cid(req)])).rows;
    res.json(c);
  });
  router.post('/customers/:id/balance', requirePermission('finance.view'), async (req, res) => {
    const d = parse(z.object({ amount: z.coerce.number().refine((v) => v !== 0 && Math.abs(v) <= 1000000, 'valor inválido'), notes: z.string().trim().min(3).max(200) }), req.body);
    const bal = await db.tx((c) => balanceMove(c, { companyId: cid(req), customerId: Number(req.params.id), kind: d.amount > 0 ? 'voucher' : 'adjust', amount: d.amount, notes: d.notes, userId: req.user.id }));
    await audit({ req, action: 'customer.balance_adjusted', entity: 'customers', entityId: req.params.id, data: d });
    res.json({ balance: bal });
  });

  // ================= ORCAMENTOS =================
  const quoteItem = z.union([
    z.object({ product_id: z.coerce.number().int(), quantity: z.coerce.number().positive() }),
    z.object({ description: z.string().trim().min(1).max(120), unit_price: z.coerce.number().positive().max(1000000), quantity: z.coerce.number().positive() }),
  ]);
  const quoteSchema = z.object({
    customer_id: z.coerce.number().int().optional().nullable(), customer_name: z.string().trim().max(120).optional().nullable(), customer_phone: z.string().trim().max(40).optional().nullable(),
    items: z.array(quoteItem).min(1).max(300), discount: moneyZ.optional(), notes: z.string().max(1000).optional().nullable(), valid_days: z.coerce.number().int().min(1).max(365).optional(),
  });
  async function loadQuote(req, id) {
    const q = (await db.query(`SELECT q.*, COALESCE(c.name, q.customer_name) AS customer, COALESCE(c.whatsapp, c.phone, q.customer_phone) AS phone, u.name AS seller
      FROM quotes q LEFT JOIN customers c ON c.id=q.customer_id LEFT JOIN users u ON u.id=q.created_by WHERE q.id=$1 AND q.company_id=$2`, [id, cid(req)])).rows[0];
    if (!q) throw new HttpError(404, 'Orçamento não encontrado');
    q.expired = q.status === 'open' && q.valid_until < require('../lib/day').localDay();
    const co = (await db.query('SELECT trade_name, cnpj, phone, whatsapp, city, state FROM companies WHERE id=$1', [cid(req)])).rows[0];
    q.company = co;
    return q;
  }
  router.get('/quotes', requirePermission('sales.create'), async (req, res) => {
    const { rows } = await db.query(`SELECT q.id, q.created_at, q.valid_until, q.total, q.status, q.sale_id, COALESCE(c.name, q.customer_name) AS customer,
        COALESCE(c.whatsapp, c.phone, q.customer_phone) AS phone, u.name AS seller, jsonb_array_length(q.items) AS items
      FROM quotes q LEFT JOIN customers c ON c.id=q.customer_id LEFT JOIN users u ON u.id=q.created_by WHERE q.company_id=$1 ORDER BY q.id DESC LIMIT 500`, [cid(req)]);
    const today = require('../lib/day').localDay();
    rows.forEach((r) => { r.expired = r.status === 'open' && r.valid_until < today; });
    res.json(rows);
  });
  router.get('/quotes/:id', requirePermission('sales.create'), async (req, res) => res.json(await loadQuote(req, req.params.id)));
  router.post('/quotes', requirePermission('sales.create'), async (req, res) => {
    const d = parse(quoteSchema, req.body);
    if (d.customer_id) {
      const c = (await db.query('SELECT id FROM customers WHERE id=$1 AND company_id=$2', [d.customer_id, cid(req)])).rows[0];
      if (!c) throw new HttpError(400, 'Cliente inválido');
    }
    const ids = d.items.filter((i) => i.product_id).map((i) => i.product_id);
    const prods = ids.length ? (await db.query('SELECT id, name, price, unit FROM products WHERE company_id=$1 AND id = ANY($2) AND active', [cid(req), ids])).rows : [];
    const pm = new Map(prods.map((p) => [Number(p.id), p]));
    const items = d.items.map((i) => {
      if (i.product_id) {
        const p = pm.get(i.product_id);
        if (!p) throw new HttpError(400, `Produto ${i.product_id} inválido ou inativo`);
        return { product_id: p.id, name: p.name, unit: p.unit, quantity: i.quantity, unit_price: p.price, total: round2(p.price * i.quantity) };
      }
      return { product_id: null, name: i.description, unit: 'UN', quantity: i.quantity, unit_price: round2(i.unit_price), total: round2(i.unit_price * i.quantity), free: true };
    });
    const subtotal = round2(items.reduce((t, i) => t + i.total, 0));
    const discount = round2(d.discount || 0);
    if (discount > subtotal) throw new HttpError(400, 'Desconto maior que o total');
    if ((discount > 0 || items.some((i) => i.free)) && !hasPermission(req.user, 'sales.discount')) throw new HttpError(403, 'Desconto ou item avulso no orçamento exige permissão de desconto');
    const cfg = await storeSettings.get(cid(req));
    const days = d.valid_days || cfg.quotes.valid_days;
    const q = (await db.query(`INSERT INTO quotes (company_id, customer_id, customer_name, customer_phone, items, subtotal, discount, total, notes, valid_until, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CURRENT_DATE + $10::int, $11) RETURNING id`,
    [cid(req), d.customer_id || null, d.customer_name || null, d.customer_phone || null, JSON.stringify(items), subtotal, discount, round2(subtotal - discount), d.notes || null, days, req.user.id])).rows[0];
    await audit({ req, action: 'quote.created', entity: 'quotes', entityId: q.id, data: { total: round2(subtotal - discount) } });
    res.status(201).json(await loadQuote(req, q.id));
  });
  router.post('/quotes/:id/cancel', requirePermission('sales.create'), async (req, res) => {
    const r = await db.query("UPDATE quotes SET status='cancelled' WHERE id=$1 AND company_id=$2 AND status='open' RETURNING id", [req.params.id, cid(req)]);
    if (!r.rowCount) throw new HttpError(400, 'Orçamento não está em aberto');
    await audit({ req, action: 'quote.cancelled', entity: 'quotes', entityId: req.params.id });
    res.json({ ok: true });
  });

  // ================= METAS E COMISSOES =================
  router.get('/goals', async (req, res) => {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : new Date().toISOString().slice(0, 7);
    const from = month + '-01';
    const s = await storeSettings.get(cid(req));
    const sellers = (await db.query(`SELECT u.id, u.name, u.role, COALESCE(sum(s.total - s.returned_total),0) AS total, count(s.id) AS sales
      FROM users u LEFT JOIN sales s ON s.seller_id=u.id AND s.status='completed' AND s.created_at >= $2::date AND s.created_at < ($2::date + interval '1 month')
      WHERE u.company_id=$1 AND (u.status='active' OR s.id IS NOT NULL) GROUP BY u.id ORDER BY total DESC`, [cid(req), from])).rows;
    const store = (await db.query(`SELECT COALESCE(sum(total - returned_total),0) AS total, count(*) AS sales FROM sales WHERE company_id=$1 AND status='completed'
      AND created_at >= $2::date AND created_at < ($2::date + interval '1 month')`, [cid(req), from])).rows[0];
    const now = new Date(); const [y, m] = month.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const elapsed = now.getFullYear() === y && now.getMonth() + 1 === m ? now.getDate() : (new Date(y, m - 1, 1) < now ? daysInMonth : 0);
    const manage = req.user.role === 'owner' || hasPermission(req.user, 'staff.manage');
    const list = sellers.map((x) => {
      const g = s.goals.sellers[x.id] || {};
      return { ...x, goal: Number(g.goal || 0), commission_pct: Number(g.commission_pct || 0), commission: round2(x.total * Number(g.commission_pct || 0) / 100),
        progress: g.goal ? round2(x.total / g.goal * 100) : null };
    }).filter((x) => manage || Number(x.id) === Number(req.user.id) || x.total > 0);
    res.json({ month, days_in_month: daysInMonth, days_elapsed: elapsed, can_manage: manage,
      store: { goal: Number(s.goals.store || 0), total: store.total, sales: store.sales, progress: s.goals.store ? round2(store.total / s.goals.store * 100) : null,
        projection: elapsed ? round2(store.total / elapsed * daysInMonth) : 0 },
      sellers: manage ? list : list.map((x) => (Number(x.id) === Number(req.user.id) ? x : { id: x.id, name: x.name, total: x.total, sales: x.sales })) });
  });
  router.put('/goals', async (req, res) => {
    ownerOrManager(req);
    const d = parse(z.object({ store: moneyZ, sellers: z.array(z.object({ user_id: z.coerce.number().int(), goal: moneyZ, commission_pct: pct })).max(500) }), req.body);
    const users = (await db.query('SELECT id FROM users WHERE company_id=$1', [cid(req)])).rows.map((u) => Number(u.id));
    const sellers = {};
    for (const x of d.sellers) {
      if (!users.includes(x.user_id)) throw new HttpError(400, 'Vendedor inválido');
      if (x.goal > 0 || x.commission_pct > 0) sellers[x.user_id] = { goal: x.goal, commission_pct: x.commission_pct };
    }
    await storeSettings.patch(cid(req), { goals: { store: d.store, sellers } });
    await audit({ req, action: 'store.goals_updated', entity: 'companies', entityId: cid(req) });
    res.json({ ok: true });
  });

  // ================= PIX NO PDV =================
  router.post('/pix/charges', requirePermission('sales.create'), async (req, res) => {
    const d = parse(z.object({ client_uuid: z.string().uuid(), amount: z.coerce.number().positive().max(1000000) }), req.body);
    const amount = round2(d.amount);
    const ex = (await db.query('SELECT * FROM pix_charges WHERE company_id=$1 AND client_uuid=$2', [cid(req), d.client_uuid])).rows[0];
    if (ex && ex.status === 'pending' && round2(ex.amount) === amount) return res.json(ex);
    if (ex) throw new HttpError(409, 'Cobrança já existe para esta venda com outro valor; gere uma nova');
    const co = (await db.query('SELECT trade_name, email, owner_email FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const expires = new Date(Date.now() + 30 * 60 * 1000);
    const pay = await mpStore(cid(req), 'POST', '/v1/payments', {
      transaction_amount: amount, description: `Compra em ${co.trade_name}`, payment_method_id: 'pix',
      payer: { email: co.email || co.owner_email || req.user.email }, external_reference: `pdv:${cid(req)}:${d.client_uuid}`,
      date_of_expiration: expires.toISOString().replace('Z', '-00:00'),
    }, d.client_uuid);
    const td = pay.point_of_interaction?.transaction_data || {};
    const row = (await db.query(`INSERT INTO pix_charges (company_id, client_uuid, amount, mp_payment_id, status, qr_code, qr_base64, expires_at, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [cid(req), d.client_uuid, amount, String(pay.id), pay.status === 'approved' ? 'approved' : 'pending', td.qr_code || null, td.qr_code_base64 || null, expires, req.user.id])).rows[0];
    await audit({ req, action: 'pix.charge_created', entity: 'pix_charges', entityId: row.id, data: { amount, mp: pay.id } });
    res.status(201).json(row);
  });
  router.get('/pix/charges/:id', requirePermission('sales.create'), async (req, res) => {
    let ch = (await db.query('SELECT * FROM pix_charges WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!ch) throw new HttpError(404, 'Cobrança não encontrada');
    if (ch.status === 'pending' && ch.mp_payment_id) {
      const p = await mpStore(cid(req), 'GET', `/v1/payments/${encodeURIComponent(ch.mp_payment_id)}`);
      const st = p.status === 'approved' ? 'approved' : ['cancelled', 'rejected', 'refunded', 'charged_back'].includes(p.status) ? 'cancelled' : 'pending';
      if (st === 'approved' && round2(p.transaction_amount) !== round2(ch.amount)) throw new HttpError(409, 'Valor pago diferente da cobrança');
      if (st !== ch.status) ch = (await db.query("UPDATE pix_charges SET status=$2, approved_at=CASE WHEN $2='approved' THEN now() END WHERE id=$1 RETURNING *", [ch.id, st])).rows[0];
    }
    res.json(ch);
  });
  router.post('/pix/charges/:id/cancel', requirePermission('sales.create'), async (req, res) => {
    const ch = (await db.query('SELECT * FROM pix_charges WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!ch) throw new HttpError(404, 'Cobrança não encontrada');
    if (ch.status !== 'pending') return res.json(ch);
    await mpStore(cid(req), 'PUT', `/v1/payments/${encodeURIComponent(ch.mp_payment_id)}`, { status: 'cancelled' }).catch(() => null);
    res.json((await db.query("UPDATE pix_charges SET status='cancelled' WHERE id=$1 RETURNING *", [ch.id])).rows[0]);
  });

  // ================= AVISOS POR E-MAIL =================
  router.post('/settings/alerts/test', async (req, res) => {
    ownerOrManager(req);
    res.json(await alerts.runForCompany(cid(req), { force: true }));
  });

  // ================= FISCAL =================
  router.get('/fiscal', async (req, res) => {
    const co = (await db.query(`SELECT legal_name, trade_name, cnpj, state_registration, city_registration, tax_regime, cnae, zip, street, number, district, city, state FROM companies WHERE id=$1`, [cid(req)])).rows[0];
    const s = await storeSettings.get(cid(req));
    const prod = (await db.query(`SELECT count(*) AS total, count(*) FILTER (WHERE ncm IS NULL OR length(regexp_replace(ncm,'\\D','','g')) <> 8) AS missing_ncm
      FROM products WHERE company_id=$1 AND active`, [cid(req)])).rows[0];
    const app = (await db.query(`SELECT a.id, r.status AS request_status FROM integration_apps a
      LEFT JOIN integration_requests r ON r.app_id=a.id AND r.company_id=$1 AND r.status IN ('requested','in_progress','active') WHERE a.slug='emissor-nfce'`, [cid(req)])).rows[0];
    const checks = [
      ['CNPJ da empresa', Boolean(co.cnpj && co.cnpj.replace(/\D/g, '').length === 14)],
      ['Inscrição estadual', Boolean(co.state_registration)],
      ['Regime tributário', Boolean(co.tax_regime)],
      ['Endereço completo (CEP, rua, número, bairro, cidade e UF)', Boolean(co.zip && co.street && co.number && co.district && co.city && co.state)],
      [`NCM em todos os produtos ativos (${prod.missing_ncm} sem NCM válido)`, Number(prod.missing_ncm) === 0 && Number(prod.total) > 0],
      ['Emissor de notas contratado e conectado', app?.request_status === 'active' || Boolean(s.fiscal.provider && (await db.query('SELECT fiscal_token_enc IS NOT NULL AS t FROM companies WHERE id=$1', [cid(req)])).rows[0].t)],
    ].map(([label, ok]) => ({ label, ok }));
    res.json({ company: co, fiscal: s.fiscal, products: prod, checks, app_id: app?.id || null, app_status: app?.request_status || null, ready: checks.every((c) => c.ok) });
  });
  router.put('/fiscal', async (req, res) => {
    if (req.user.role !== 'owner') throw new HttpError(403, 'Apenas o proprietário pode alterar os dados fiscais');
    const o = z.string().trim().max(200).optional().nullable();
    const d = parse(z.object({
      legal_name: z.string().trim().min(2).max(200), trade_name: z.string().trim().min(2).max(200), cnpj: o, state_registration: o, city_registration: o,
      tax_regime: o, cnae: o, zip: o, street: o, number: o, district: o, city: o,
      state: z.string().trim().length(2).toUpperCase().optional().nullable().or(z.literal('')), phone: o, whatsapp: o,
      fiscal: z.object({ environment: z.enum(['homologacao', 'producao']).optional(), nfce_series: z.string().max(3).optional(), csc_id: z.string().max(10).optional(), default_cfop: z.string().regex(/^\d{4}$/).optional() }).optional(),
    }), req.body);
    if (d.cnpj && d.cnpj.replace(/\D/g, '').length !== 14) throw new HttpError(400, 'CNPJ deve ter 14 dígitos');
    await db.query(`UPDATE companies SET legal_name=$2, trade_name=$3, cnpj=$4, state_registration=$5, city_registration=$6, tax_regime=$7, cnae=$8, zip=$9, street=$10, number=$11,
      district=$12, city=$13, state=$14, phone=COALESCE($15, phone), whatsapp=COALESCE($16, whatsapp), updated_at=now() WHERE id=$1`,
    [cid(req), d.legal_name, d.trade_name, d.cnpj || null, d.state_registration || null, d.city_registration || null, d.tax_regime || null, d.cnae || null, d.zip || null,
      d.street || null, d.number || null, d.district || null, d.city || null, d.state || null, d.phone || null, d.whatsapp || null])
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'CNPJ já cadastrado em outra empresa'); throw e; });
    if (d.fiscal) await storeSettings.patch(cid(req), { fiscal: d.fiscal });
    await audit({ req, action: 'store.fiscal_updated', entity: 'companies', entityId: cid(req) });
    res.json({ ok: true });
  });
};
