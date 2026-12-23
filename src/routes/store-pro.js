// Area das lojas PRO: sino de avisos, catalogo online com pedidos pelo WhatsApp, resumo mensal,
// fidelidade por pontos e emissao de NFC-e por um emissor contratado (Focus NFe).
const { z } = require('zod');
const crypto = require('crypto');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const storeSettings = require('../lib/storeSettings');
const { unitPrice } = require('../lib/pricing');
const { localDay } = require('../lib/day');
const monthly = require('../services/monthlyReport');
const fiscal = require('../services/fiscal');

const hasPerm = (u, p) => u.role === 'owner' || (u.permissions || []).includes(p);
const manager = (req) => { if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente'); };
const slugify = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const digits = (s) => String(s || '').replace(/\D/g, '');

function storeRoutes(router, { cid }) {
  // ================= U2 SINO DE AVISOS =================
  router.get('/bell', async (req, res) => {
    const id = cid(req), u = req.user, t = localDay();
    const live = [];
    const one = async (sql, p) => (await db.query(sql, p)).rows[0];
    if (u.role === 'owner') {
      const inv = await one(`SELECT count(*) FILTER (WHERE due_date < $2)::int AS late, count(*) FILTER (WHERE due_date >= $2 AND due_date <= $2::date + 5)::int AS soon,
          COALESCE(sum(amount) FILTER (WHERE due_date <= $2::date + 5),0) AS amount, min(due_date)::text AS next
        FROM subscription_payments WHERE company_id=$1 AND status='pending'`, [id, t]);
      if (inv.late) live.push({ key: 'inv_late', icon: '🧾', level: 'red', title: `${inv.late} fatura(s) do sistema vencida(s)`, text: 'Pague por Pix ou cartão, ou parcele a fatura.', href: '/loja/assinatura' });
      else if (inv.soon) live.push({ key: 'inv_soon', icon: '🧾', level: 'amber', title: 'Fatura do sistema vence em breve', text: `Vencimento ${inv.next.split('-').reverse().join('/')} · R$ ${Number(inv.amount).toFixed(2).replace('.', ',')}`, href: '/loja/assinatura' });
    }
    if (hasPerm(u, 'finance.view') || ['manager', 'finance'].includes(u.role)) {
      const ap = await one(`SELECT count(*) FILTER (WHERE due_date < $2)::int AS late, count(*) FILTER (WHERE due_date BETWEEN $2 AND $2::date + 3)::int AS soon, COALESCE(sum(amount),0) AS amount
        FROM accounts_payable WHERE company_id=$1 AND status='open' AND due_date <= $2::date + 3`, [id, t]);
      if (ap.late || ap.soon) live.push({ key: 'ap', icon: '📤', level: ap.late ? 'red' : 'amber', title: ap.late ? `${ap.late} conta(s) a pagar vencida(s)` : `${ap.soon} conta(s) a pagar vencendo até ${'3'} dias`, text: `Total R$ ${Number(ap.amount).toFixed(2).replace('.', ',')}`, href: '/loja/contas' });
      const ar = await one(`SELECT count(*)::int AS n, COALESCE(sum(amount),0) AS amount FROM accounts_receivable WHERE company_id=$1 AND status='open' AND due_date < $2`, [id, t]);
      if (ar.n) live.push({ key: 'ar', icon: '📥', level: 'amber', title: `${ar.n} conta(s) a receber atrasada(s)`, text: `R$ ${Number(ar.amount).toFixed(2).replace('.', ',')} para cobrar`, href: '/loja/contas?tipo=receber' });
    }
    if (hasPerm(u, 'stock.view') || ['manager', 'stockist'].includes(u.role)) {
      const low = await one(`SELECT count(*)::int AS n FROM (SELECT p.id FROM products p LEFT JOIN stock st ON st.product_id=p.id
          WHERE p.company_id=$1 AND p.active AND p.kind='simple' AND p.min_stock > 0 GROUP BY p.id HAVING COALESCE(sum(st.quantity),0) <= p.min_stock) x`, [id]);
      if (low.n) live.push({ key: 'low', icon: '📦', level: 'amber', title: `${low.n} produto(s) com estoque baixo`, text: 'Abaixo do estoque mínimo.', href: '/loja/estoque?f=below' });
    }
    const co = await one("SELECT count(*)::int AS n FROM catalog_orders WHERE company_id=$1 AND status='new'", [id]);
    if (co.n) live.push({ key: 'catalog', icon: '🛍️', level: 'green', title: `${co.n} pedido(s) novo(s) no catálogo`, text: 'Confirme pelo WhatsApp.', href: '/loja/catalogo' });
    const items = (await db.query(`SELECT id, kind, title, body, read_at, created_at FROM notifications WHERE company_id=$1 AND (user_id IS NULL OR user_id=$2) ORDER BY id DESC LIMIT 30`, [id, u.id])).rows;
    res.json({ live, items, unread: items.filter((n) => !n.read_at).length, latest_id: items[0]?.id || 0 });
  });
  router.post('/bell/read', async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean) : null;
    await db.query('UPDATE notifications SET read_at=now() WHERE company_id=$1 AND (user_id IS NULL OR user_id=$2) AND read_at IS NULL AND ($3::bigint[] IS NULL OR id = ANY($3))', [cid(req), req.user.id, ids]);
    res.json({ ok: true });
  });

  // ================= U4 CATALOGO ONLINE =================
  router.get('/catalog', async (req, res) => {
    const co = (await db.query('SELECT id, trade_name, catalog_slug, COALESCE(whatsapp, owner_whatsapp, phone) AS whatsapp FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const s = await storeSettings.get(cid(req));
    const prods = (await db.query(`SELECT p.id, p.name, p.price, p.promo_price, p.promo_start, p.promo_end, p.unit, p.catalog_hidden, p.catalog_featured, c.name AS category,
        EXISTS (SELECT 1 FROM product_photos ph WHERE ph.product_id=p.id) AS has_photo, (SELECT COALESCE(sum(quantity),0) FROM stock st WHERE st.product_id=p.id) AS stock, p.kind
      FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.company_id=$1 AND p.active AND p.kind <> 'group' ORDER BY p.name`, [cid(req)])).rows;
    const orders = (await db.query('SELECT * FROM catalog_orders WHERE company_id=$1 ORDER BY id DESC LIMIT 300', [cid(req)])).rows;
    const base = (process.env.APP_URL || 'https://arcasistemas.online').replace(/\/$/, '');
    res.json({ slug: co.catalog_slug, suggested_slug: slugify(co.trade_name), url: co.catalog_slug ? `${base}/catalogo/${co.catalog_slug}` : null, whatsapp: co.whatsapp, settings: s.catalog, products: prods, orders });
  });
  router.put('/catalog', async (req, res) => {
    manager(req);
    const d = parse(z.object({
      slug: z.string().trim().min(3, 'O endereço precisa de pelo menos 3 letras').max(40).transform(slugify).refine((v) => v.length >= 3, 'Endereço inválido'),
      settings: z.object({ enabled: z.boolean(), whatsapp: z.string().trim().max(30).optional(), message: z.string().trim().max(400).optional(), only_in_stock: z.boolean().optional(), show_stock: z.boolean().optional(),
        pickup: z.boolean().optional(), delivery: z.boolean().optional(), delivery_fee: z.coerce.number().min(0).max(1000).optional(), min_order: z.coerce.number().min(0).max(100000).optional(),
        delivery_area: z.string().trim().max(200).optional(), zones: z.array(z.object({ name: z.string().trim().min(2).max(60), fee: z.coerce.number().min(0).max(1000) })).max(80).optional(), payments: z.array(z.enum(['pix', 'cash', 'debit', 'credit'])).max(4).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }),
    }), req.body);
    const wa = digits(d.settings.whatsapp);
    if (d.settings.enabled && wa.length < 10) throw new HttpError(400, 'Informe o WhatsApp com DDD que vai receber os pedidos');
    if (['admin', 'api', 'loja', 'para', 'catalogo'].includes(d.slug)) throw new HttpError(400, 'Escolha outro endereço');
    await db.query('UPDATE companies SET catalog_slug=$2 WHERE id=$1', [cid(req), d.slug]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Esse endereço já está em uso. Escolha outro.'); throw e; });
    await storeSettings.patch(cid(req), { catalog: { ...d.settings, whatsapp: wa } });
    await audit({ req, action: 'catalog.updated', entity: 'companies', entityId: cid(req), data: { slug: d.slug, enabled: d.settings.enabled } });
    res.json({ ok: true, slug: d.slug });
  });
  router.put('/catalog/products/:id', async (req, res) => {
    const d = parse(z.object({ hidden: z.boolean().optional(), featured: z.boolean().optional() }), req.body);
    const r = await db.query('UPDATE products SET catalog_hidden=COALESCE($3, catalog_hidden), catalog_featured=COALESCE($4, catalog_featured) WHERE id=$1 AND company_id=$2', [req.params.id, cid(req), d.hidden ?? null, d.featured ?? null]);
    if (!r.rowCount) throw new HttpError(404, 'Produto não encontrado');
    res.json({ ok: true });
  });
  router.post('/catalog/orders/:id/status', async (req, res) => {
    const d = parse(z.object({ status: z.enum(['new', 'confirmed', 'done', 'cancelled']), quote_id: z.coerce.number().int().positive().optional() }), req.body);
    if (d.quote_id && !(await db.query('SELECT 1 FROM quotes WHERE id=$1 AND company_id=$2', [d.quote_id, cid(req)])).rowCount) throw new HttpError(400, 'Orçamento inválido');
    const r = (await db.query('UPDATE catalog_orders SET status=$3, quote_id=COALESCE($4, quote_id), updated_at=now() WHERE id=$1 AND company_id=$2 RETURNING *', [req.params.id, cid(req), d.status, d.quote_id || null])).rows[0];
    if (!r) throw new HttpError(404, 'Pedido não encontrado');
    res.json(r);
  });

  // ================= U9 RESUMO MENSAL =================
  router.get('/monthly-report', async (req, res) => {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : monthly.prevMonth();
    res.json(await monthly.build(cid(req), month));
  });
  router.post('/monthly-report/send', async (req, res) => {
    manager(req);
    const month = /^\d{4}-\d{2}$/.test(req.body?.month || '') ? req.body.month : monthly.prevMonth();
    res.json(await monthly.send(cid(req), month, { force: true }));
  });

  // ================= U5 FIDELIDADE: TROCAR PONTOS POR SALDO =================
  router.post('/customers/:id/redeem-points', async (req, res) => {
    const s = await storeSettings.get(cid(req));
    if (!s.loyalty.enabled) throw new HttpError(400, 'Ative o programa de pontos em Configurações');
    const out = await db.tx(async (c) => {
      const cu = (await c.query('SELECT id, name, loyalty_points, balance FROM customers WHERE id=$1 AND company_id=$2 FOR UPDATE', [req.params.id, cid(req)])).rows[0];
      if (!cu) throw new HttpError(404, 'Cliente não encontrado');
      const packs = Math.floor(cu.loyalty_points / s.loyalty.redeem_points);
      if (packs < 1) throw new HttpError(400, `O cliente precisa de ${s.loyalty.redeem_points} pontos para trocar`);
      const value = round2(packs * s.loyalty.redeem_value), pts = packs * s.loyalty.redeem_points;
      await c.query('UPDATE customers SET loyalty_points = loyalty_points - $2 WHERE id=$1', [cu.id, pts]);
      const bal = round2(Number(cu.balance) + value);
      await c.query('UPDATE customers SET balance=$2 WHERE id=$1', [cu.id, bal]);
      await c.query(`INSERT INTO customer_balance_moves (company_id, customer_id, kind, amount, balance_after, notes, user_id) VALUES ($1,$2,'loyalty',$3,$4,$5,$6)`, [cid(req), cu.id, value, bal, `Troca de ${pts} pontos`, req.user.id]);
      return { points_used: pts, value, balance: bal, points_left: cu.loyalty_points - pts };
    });
    await audit({ req, action: 'customer.points_redeemed', entity: 'customers', entityId: req.params.id, data: out });
    res.json(out);
  });

  // ================= DEPOIMENTO DA LOJA PARA O SITE =================
  router.get('/testimonial', async (req, res) => res.json((await db.query('SELECT * FROM testimonials WHERE company_id=$1 ORDER BY id DESC LIMIT 1', [cid(req)])).rows[0] || null));
  router.post('/testimonial', async (req, res) => {
    if (req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário envia o depoimento da loja');
    const d = parse(z.object({ author: z.string().trim().min(2).max(80), role: z.string().trim().max(60).optional().nullable(), city: z.string().trim().max(80).optional().nullable(), body: z.string().trim().min(20, 'Conte um pouco mais (pelo menos 20 letras)').max(600), rating: z.coerce.number().int().min(1).max(5), consent: z.literal(true, { message: 'Marque a autorização para publicar' }) }), req.body);
    const co = (await db.query('SELECT trade_name, city FROM companies WHERE id=$1', [cid(req)])).rows[0];
    await db.query("DELETE FROM testimonials WHERE company_id=$1 AND status='pending'", [cid(req)]);
    const t = (await db.query('INSERT INTO testimonials (company_id, user_id, author, role, store, city, body, rating, consent) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true) RETURNING *', [cid(req), req.user.id, d.author, d.role || null, co.trade_name, d.city || co.city || null, d.body, d.rating])).rows[0];
    await db.query("INSERT INTO notifications (kind, title, body) VALUES ('suggestion', $1, $2)", [`Novo depoimento: ${co.trade_name}`, d.body.slice(0, 200)]);
    res.status(201).json(t);
  });

  // ================= U10 NFC-e (emissor contratado) =================
  router.get('/fiscal/provider', async (req, res) => {
    const s = await storeSettings.get(cid(req));
    const has = (await db.query('SELECT fiscal_token_enc IS NOT NULL AS has FROM companies WHERE id=$1', [cid(req)])).rows[0].has;
    const docs = (await db.query(`SELECT d.*, s.total FROM fiscal_documents d JOIN sales s ON s.id=d.sale_id WHERE d.company_id=$1 ORDER BY d.id DESC LIMIT 200`, [cid(req)])).rows;
    res.json({ provider: s.fiscal.provider || '', environment: s.fiscal.environment, token_set: has, providers: fiscal.PROVIDERS, documents: docs, icms_csosn: s.fiscal.icms_csosn || '102' });
  });
  router.put('/fiscal/provider', async (req, res) => {
    if (req.user.role !== 'owner') throw new HttpError(403, 'Apenas o proprietário configura o emissor de notas');
    const d = parse(z.object({ provider: z.enum(['', ...Object.keys(fiscal.PROVIDERS)]), environment: z.enum(['homologacao', 'producao']), token: z.string().trim().max(200).optional(), icms_csosn: z.string().regex(/^\d{2,3}$/).optional() }), req.body);
    if (d.token) {
      await fiscal.testToken(d.provider, d.environment, d.token);
      await db.query('UPDATE companies SET fiscal_token_enc=$2 WHERE id=$1', [cid(req), sec.encrypt(d.token)]);
    }
    if (!d.provider) await db.query('UPDATE companies SET fiscal_token_enc=NULL WHERE id=$1', [cid(req)]);
    await storeSettings.patch(cid(req), { fiscal: { provider: d.provider, environment: d.environment, ...(d.icms_csosn ? { icms_csosn: d.icms_csosn } : {}) } });
    await audit({ req, action: 'fiscal.provider_updated', entity: 'companies', entityId: cid(req), data: { provider: d.provider, environment: d.environment, token: d.token ? 'alterado' : undefined } });
    res.json({ ok: true });
  });
  router.post('/sales/:id/nfce', async (req, res) => {
    if (!(['owner', 'manager', 'cashier', 'finance'].includes(req.user.role) || hasPerm(req.user, 'sales.create'))) throw new HttpError(403, 'Sem permissão para emitir nota');
    const r = await fiscal.emitNfce(cid(req), Number(req.params.id), req.user.id);
    await audit({ req, action: 'fiscal.nfce_' + r.status, entity: 'sales', entityId: req.params.id, data: { ref: r.ref, message: r.message } });
    res.json(r);
  });
  router.get('/sales/:id/nfce', async (req, res) => {
    res.json((await db.query('SELECT * FROM fiscal_documents WHERE company_id=$1 AND sale_id=$2 ORDER BY id DESC', [cid(req), req.params.id])).rows);
  });
  router.post('/fiscal/documents/:id/cancel', async (req, res) => {
    if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente cancela nota');
    const { reason } = parse(z.object({ reason: z.string().trim().min(15, 'A justificativa precisa de pelo menos 15 letras').max(255) }), req.body);
    const r = await fiscal.cancel(cid(req), Number(req.params.id), reason);
    await audit({ req, action: 'fiscal.nfce_cancel', entity: 'fiscal_documents', entityId: req.params.id, data: { reason, status: r.status } });
    res.json(r);
  });
  router.post('/fiscal/documents/:id/refresh', async (req, res) => res.json(await fiscal.refresh(cid(req), Number(req.params.id))));
}

// ================= ROTAS PUBLICAS DO CATALOGO =================
async function loadCatalog(slug) {
  const co = (await db.query(`SELECT id, trade_name, city, state, street, number, district, settings, catalog_slug, status, is_demo FROM companies WHERE lower(catalog_slug)=lower($1)`, [String(slug || '')])).rows[0];
  if (!co || co.status !== 'active') throw new HttpError(404, 'Catálogo não encontrado');
  const s = storeSettings.merge(storeSettings.DEFAULTS, co.settings || {});
  if (!s.catalog.enabled) throw new HttpError(404, 'Catálogo não encontrado');
  return { co, s };
}
async function catalogProducts(companyId, s) {
  const rows = (await db.query(`SELECT p.id, p.name, p.description, p.price, p.promo_price, p.promo_start, p.promo_end, p.wholesale_price, p.wholesale_min_qty, p.unit, p.catalog_featured, c.name AS category,
      (SELECT floor(extract(epoch FROM ph.updated_at))::bigint FROM product_photos ph WHERE ph.product_id=p.id) AS photo_v, (SELECT COALESCE(sum(quantity),0) FROM stock st WHERE st.product_id=p.id) AS stock, p.kind
    FROM products p LEFT JOIN categories c ON c.id=p.category_id
    WHERE p.company_id=$1 AND p.active AND NOT p.catalog_hidden AND p.kind <> 'group' AND p.price > 0 ORDER BY p.catalog_featured DESC, p.name LIMIT 2000`, [companyId])).rows;
  return rows.filter((p) => !s.catalog.only_in_stock || p.kind === 'kit' || Number(p.stock) > 0);
}
function publicRoutes(router) {
  router.get('/catalog/:slug', async (req, res) => {
    const { co, s } = await loadCatalog(req.params.slug);
    const prods = await catalogProducts(co.id, s);
    res.set('Cache-Control', 'no-store');
    res.json({
      store: { name: co.trade_name, city: co.city, state: co.state, address: [co.street, co.number, co.district].filter(Boolean).join(', '), slug: co.catalog_slug, demo: co.is_demo },
      settings: { message: s.catalog.message || '', pickup: s.catalog.pickup !== false, delivery: !!s.catalog.delivery, delivery_fee: Number(s.catalog.delivery_fee || 0), min_order: Number(s.catalog.min_order || 0), delivery_area: s.catalog.delivery_area || '', zones: (s.catalog.zones || []).map((z) => ({ name: z.name, fee: Number(z.fee) })), payments: s.catalog.payments || ['pix', 'cash', 'debit', 'credit'], show_stock: !!s.catalog.show_stock, color: s.catalog.color || '#13a36e' },
      products: prods.map((p) => { const up = unitPrice(p, 1); return { id: Number(p.id), name: p.name, description: p.description || '', category: p.category || 'Outros', unit: p.unit, price: up.price, regular: Number(p.price), promo: up.rule === 'promo', photo: p.photo_v ? Number(p.photo_v) : false, featured: p.catalog_featured, stock: s.catalog.show_stock ? Number(p.stock) : undefined, wholesale: p.wholesale_price != null && p.wholesale_min_qty != null ? { price: Number(p.wholesale_price), min: Number(p.wholesale_min_qty) } : null }; }),
    });
  });
  router.get('/catalog/:slug/photo/:id', async (req, res) => {
    const { co } = await loadCatalog(req.params.slug);
    const thumb = req.query.size === 'thumb';
    const ph = (await db.query(`SELECT ${thumb ? 'COALESCE(ph.thumb_mime, ph.mime) AS mime, COALESCE(ph.thumb_data, ph.data) AS data' : 'ph.mime, ph.data'}, ph.updated_at FROM product_photos ph JOIN products p ON p.id=ph.product_id WHERE ph.product_id=$1 AND ph.company_id=$2 AND p.active AND NOT p.catalog_hidden`, [req.params.id, co.id])).rows[0];
    if (!ph) throw new HttpError(404, 'Foto não encontrada');
    // endereco com ?v= muda quando a foto muda: pode ficar guardado no aparelho por muito tempo
    res.set('Cache-Control', req.query.v ? 'public, max-age=2592000, immutable' : 'public, max-age=3600').type(ph.mime).send(ph.data);
  });
  router.post('/catalog/:slug/orders', async (req, res) => {
    const { co, s } = await loadCatalog(req.params.slug);
    const d = parse(z.object({
      name: z.string().trim().min(2, 'Informe seu nome').max(80), phone: z.string().trim().max(30).refine((v) => digits(v).length >= 10, 'Informe o WhatsApp com DDD'),
      items: z.array(z.object({ id: z.coerce.number().int().positive(), qty: z.coerce.number().positive().max(9999) })).min(1, 'O carrinho está vazio').max(100),
      delivery: z.enum(['retirada', 'entrega']).default('retirada'), zone: z.string().trim().max(60).optional().nullable(), address: z.string().trim().max(300).optional().nullable(), payment: z.enum(['pix', 'cash', 'debit', 'credit']).optional().nullable(),
      notes: z.string().trim().max(500).optional().nullable(), website: z.string().max(0).optional(),
    }), req.body);
    const recent = (await db.query("SELECT count(*)::int AS n FROM catalog_orders WHERE ip=$1 AND created_at > now() - interval '1 hour'", [req.ip])).rows[0].n;
    if (recent >= 15) throw new HttpError(429, 'Muitos pedidos em pouco tempo. Tente de novo mais tarde.');
    if (d.delivery === 'entrega' && !s.catalog.delivery) throw new HttpError(400, 'Esta loja não faz entrega');
    if (d.delivery === 'entrega' && !(d.address && d.address.length >= 8)) throw new HttpError(400, 'Informe o endereço de entrega');
    const avail = new Map((await catalogProducts(co.id, s)).map((p) => [Number(p.id), p]));
    const items = d.items.map((i) => {
      const p = avail.get(i.id);
      if (!p) throw new HttpError(400, 'Um produto do carrinho não está mais disponível. Atualize a página.');
      const qty = p.unit === 'UN' ? Math.round(i.qty) || 1 : round2(i.qty);
      const up = unitPrice(p, qty);
      return { id: Number(p.id), name: p.name, unit: p.unit, qty, price: up.price, total: round2(up.price * qty) };
    });
    const subtotal = round2(items.reduce((t, i) => t + i.total, 0));
    if (s.catalog.min_order && subtotal < Number(s.catalog.min_order)) throw new HttpError(400, `Pedido mínimo de R$ ${Number(s.catalog.min_order).toFixed(2).replace('.', ',')}`);
    const zones = s.catalog.zones || [];
    const zone = d.delivery === 'entrega' && zones.length ? zones.find((z) => z.name === d.zone) : null;
    if (d.delivery === 'entrega' && zones.length && !zone) throw new HttpError(400, 'Escolha o bairro de entrega');
    const fee = d.delivery === 'entrega' ? round2(Number(zone ? zone.fee : s.catalog.delivery_fee || 0)) : 0;
    const total = round2(subtotal + fee);
    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    const o = (await db.query(`INSERT INTO catalog_orders (company_id, code, customer_name, customer_phone, items, subtotal, delivery_fee, total, delivery, address, payment, notes, ip, zone, delivery_status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id, code, total`, [co.id, code, d.name, digits(d.phone), JSON.stringify(items), subtotal, fee, total, d.delivery, d.address || null, d.payment || null, d.notes || null, req.ip, zone ? zone.name : null, d.delivery === 'entrega' ? 'waiting' : null])).rows[0];
    await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'catalog_order',$2,$3)", [co.id, `Novo pedido no catálogo · ${code}`, `${d.name} · R$ ${total.toFixed(2).replace('.', ',')} · ${items.length} item(ns)`]);
    const PAY = { pix: 'Pix', cash: 'Dinheiro', debit: 'Cartão de débito', credit: 'Cartão de crédito' };
    const money = (v) => 'R$ ' + Number(v).toFixed(2).replace('.', ',');
    const text = [`*Pedido ${code}* – ${co.trade_name}`, '', ...items.map((i) => `${i.qty}${i.unit === 'UN' ? 'x' : ' ' + i.unit} ${i.name} — ${money(i.total)}`), '',
      fee ? `Entrega: ${money(fee)}` : null, `*Total: ${money(total)}*`, '', `Nome: ${d.name}`, d.delivery === 'entrega' ? `Entregar em: ${d.address}${zone ? ` (${zone.name})` : ''}` : 'Vou retirar na loja', d.payment ? `Pagamento: ${PAY[d.payment]}` : null, d.notes ? `Obs.: ${d.notes}` : null].filter((x) => x != null).join('\n');
    res.status(201).json({ code: o.code, total, whatsapp: s.catalog.whatsapp, text, wa_url: `https://wa.me/${digits(s.catalog.whatsapp).replace(/^(?!55)/, '55')}?text=${encodeURIComponent(text)}` });
  });
}

module.exports = { storeRoutes, publicRoutes, slugify };
