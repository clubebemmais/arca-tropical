// Painel do Revendedor - enxerga somente os proprios clientes e comissoes
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { requireAuth, requireRole } = require('../middleware/auth');
const billing = require('../services/billing');

const router = express.Router();
router.use(requireAuth(), requireRole('reseller', 'accountant')); // contador parceiro usa indicacoes, comissoes e saques
router.use(async (req, _res, next) => {
  const r = (await db.query('SELECT * FROM resellers WHERE id=$1', [req.user.reseller_id])).rows[0];
  if (!r || r.status !== 'active') throw new HttpError(403, 'Revendedor suspenso');
  req.reseller = r;
  next();
});
const rid = (req) => req.reseller.id;
const opt = z.string().trim().max(500).optional().nullable();

router.get('/dashboard', async (req, res) => {
  const c = (await db.query(`SELECT count(*) AS total,
      count(*) FILTER (WHERE co.status='active') AS active, count(*) FILTER (WHERE co.status='pending') AS pending,
      count(*) FILTER (WHERE co.status IN ('overdue','suspended')) AS delinquent
    FROM reseller_clients rc JOIN companies co ON co.id=rc.company_id WHERE rc.reseller_id=$1`, [rid(req)])).rows[0];
  const subs = (await db.query(`SELECT count(*) AS n FROM subscriptions WHERE reseller_id=$1`, [rid(req)])).rows[0].n;
  const revenue = (await db.query(`SELECT COALESCE(sum(sp.amount),0) AS v FROM subscription_payments sp JOIN subscriptions s ON s.id=sp.subscription_id
    WHERE s.reseller_id=$1 AND sp.status='confirmed'`, [rid(req)])).rows[0].v;
  const cm = (await db.query(`SELECT COALESCE(sum(amount),0) AS total,
      COALESCE(sum(amount) FILTER (WHERE status='available' AND withdrawal_id IS NULL),0) AS available,
      COALESCE(sum(amount) FILTER (WHERE status='pending'),0) AS pending,
      COALESCE(sum(amount) FILTER (WHERE status='paid'),0) AS paid
    FROM commissions WHERE reseller_id=$1 AND status <> 'reversed'`, [rid(req)])).rows[0];
  const withdrawals = (await db.query('SELECT * FROM withdrawals WHERE reseller_id=$1 ORDER BY id DESC LIMIT 20', [rid(req)])).rows;
  res.json({ clients: c, subscriptions_sold: subs, revenue, commissions: cm, withdrawals, ranking: await ranking(rid(req)) });
});

async function ranking(me) {
  const rows = (await db.query(`SELECT r.id, r.full_name, count(DISTINCT rc.company_id) AS clients,
      COALESCE((SELECT sum(sp.amount) FROM subscription_payments sp JOIN subscriptions s ON s.id=sp.subscription_id WHERE s.reseller_id=r.id AND sp.status='confirmed'
        AND sp.paid_at >= date_trunc('month', now())),0) AS month_revenue
    FROM resellers r LEFT JOIN reseller_clients rc ON rc.reseller_id=r.id WHERE r.status='active' GROUP BY r.id ORDER BY month_revenue DESC, clients DESC LIMIT 20`)).rows;
  // Privacidade: nome completo somente do proprio revendedor
  return rows.map((r, i) => ({ position: i + 1, name: Number(r.id) === Number(me) ? r.full_name : r.full_name.split(' ')[0] + ' ' + (r.full_name.split(' ').slice(-1)[0][0] || '') + '.', clients: r.clients, month_revenue: r.month_revenue, me: Number(r.id) === Number(me) }));
}
router.get('/ranking', async (req, res) => res.json(await ranking(rid(req))));

router.get('/me', async (req, res) => {
  const tenant = (await db.query('SELECT * FROM tenants WHERE reseller_id=$1', [rid(req)])).rows[0] || null;
  const base = process.env.APP_URL || 'http://localhost:3000';
  res.json({ reseller: req.reseller, referral_link: `${base}/#/cadastro?ref=${req.reseller.code}`, page_link: `${base.replace(/\/$/, '')}/r/${req.reseller.code.toLowerCase()}`, brand: tenant });
});
router.put('/me', async (req, res) => {
  const d = parse(z.object({ phone: opt, whatsapp: opt, address: opt, pix_key: opt, bank_info: opt }), req.body);
  const { rows } = await db.query('UPDATE resellers SET phone=$2, whatsapp=$3, address=$4, pix_key=$5, bank_info=$6 WHERE id=$1 RETURNING *',
    [rid(req), d.phone, d.whatsapp, d.address, d.pix_key, d.bank_info]);
  await audit({ req, action: 'reseller.self_updated', entity: 'resellers', entityId: rid(req) });
  res.json(rows[0]);
});
router.put('/brand', async (req, res) => {
  if (!req.reseller.white_label) throw new HttpError(403, 'White Label não habilitado para sua conta');
  const d = parse(z.object({ brand_name: z.string().min(2), logo_url: opt, primary_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }), req.body);
  const { rows } = await db.query('UPDATE tenants SET brand_name=$2, logo_url=$3, primary_color=COALESCE($4,primary_color), accent_color=COALESCE($5,accent_color) WHERE reseller_id=$1 RETURNING *',
    [rid(req), d.brand_name, d.logo_url, d.primary_color, d.accent_color]);
  await audit({ req, action: 'tenant.brand_updated_by_reseller', entity: 'tenants', entityId: rows[0]?.id, data: d });
  res.json(rows[0]);
});

router.get('/plans', async (_req, res) => res.json((await db.query('SELECT id, name, description, price_monthly, setup_fee, trial_days, max_branches, max_users, modules FROM plans WHERE active AND NOT is_custom ORDER BY price_monthly')).rows));

router.get('/clients', async (req, res) => {
  const { rows } = await db.query(`SELECT co.id, co.trade_name, co.cnpj, co.city, co.state, co.status, co.owner_name, co.owner_email, co.created_at, co.business_type,
      p.name AS plan, s.status AS subscription_status, s.current_period_end
    FROM reseller_clients rc JOIN companies co ON co.id=rc.company_id
    LEFT JOIN subscriptions s ON s.company_id=co.id AND s.status NOT IN ('cancelled','ended') LEFT JOIN plans p ON p.id=s.plan_id
    WHERE rc.reseller_id=$1 ORDER BY co.created_at DESC`, [rid(req)]);
  res.json(rows);
});
router.post('/clients', async (req, res) => {
  const d = parse(z.object({
    company: z.object({ legal_name: z.string().min(2), trade_name: z.string().min(2), cnpj: opt, phone: opt, whatsapp: opt, email: opt, city: opt, state: opt, zip: opt, street: opt, number: opt, district: opt }),
    owner: z.object({ name: z.string().min(2), email: z.string().email() }),
    subscription: z.object({ plan_id: z.coerce.number().int(), billing_cycle: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']).optional(), payment_method: opt, coupon: opt, start_trial: z.boolean().optional() }),
  }), req.body);
  // Revendedor nao define preco nem desconto manual: vale a tabela do plano (e cupom valido)
  const out = await billing.createCompany({ req, data: { ...d, owner: { ...d.owner, send_invite: true }, reseller_id: rid(req) }, actorUserId: req.user.id });
  res.status(201).json(out);
});
router.get('/subscriptions', async (req, res) => {
  res.json((await db.query(`SELECT s.id, s.status, s.billing_cycle, s.price, s.discount, s.current_period_end, co.trade_name AS company, p.name AS plan
    FROM subscriptions s JOIN companies co ON co.id=s.company_id JOIN plans p ON p.id=s.plan_id WHERE s.reseller_id=$1 ORDER BY s.id DESC`, [rid(req)])).rows);
});
router.get('/payments', async (req, res) => {
  res.json((await db.query(`SELECT sp.id, sp.amount, sp.due_date, sp.paid_at, sp.status, co.trade_name AS company FROM subscription_payments sp
    JOIN subscriptions s ON s.id=sp.subscription_id JOIN companies co ON co.id=sp.company_id WHERE s.reseller_id=$1 ORDER BY sp.id DESC`, [rid(req)])).rows);
});
router.get('/commissions', async (req, res) => {
  res.json((await db.query(`SELECT cm.id, cm.kind, cm.base_amount, cm.pct, cm.amount, cm.status, cm.release_at, cm.withdrawal_id, cm.created_at, co.trade_name AS company
    FROM commissions cm JOIN companies co ON co.id=cm.company_id WHERE cm.reseller_id=$1 ORDER BY cm.id DESC`, [rid(req)])).rows);
});

// Proposta comercial (calculada, pronta para imprimir/enviar)
router.post('/proposals', async (req, res) => {
  const d = parse(z.object({ plan_id: z.coerce.number().int(), client_name: z.string().min(2), billing_cycle: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']).default('monthly') }), req.body);
  const p = (await db.query('SELECT * FROM plans WHERE id=$1 AND active AND NOT is_custom', [d.plan_id])).rows[0];
  if (!p) throw new HttpError(400, 'Plano inválido');
  const months = billing.CYCLE_MONTHS[d.billing_cycle];
  const base = process.env.APP_URL || 'http://localhost:3000';
  res.json({
    client_name: d.client_name, plan: p.name, description: p.description, modules: p.modules, max_users: p.max_users, max_branches: p.max_branches,
    billing_cycle: d.billing_cycle, price_period: round2(p.price_monthly * months), setup_fee: p.setup_fee, trial_days: p.trial_days,
    reseller: { name: req.reseller.full_name, phone: req.reseller.whatsapp || req.reseller.phone, email: req.reseller.email },
    signup_link: `${base}/#/cadastro?ref=${req.reseller.code}&plan=${p.id}`, valid_until: billing.addDays(billing.today(), 15),
  });
});

router.get('/withdrawals', async (req, res) => res.json((await db.query('SELECT w.id, w.reseller_id, w.amount, w.status, w.requested_at, w.decided_at, w.decided_by, w.notes, w.invoice_name, w.invoice_number, w.invoice_at FROM withdrawals w WHERE w.reseller_id=$1 ORDER BY w.id DESC', [rid(req)])).rows));
// Solicita saque de todo o saldo disponivel (comissoes liberadas). Aprovacao pelo administrador.
router.post('/withdrawals', async (req, res) => {
  const out = await db.tx(async (c) => {
    await c.query('SELECT id FROM resellers WHERE id=$1 FOR UPDATE', [rid(req)]);
    const open = (await c.query("SELECT 1 FROM withdrawals WHERE reseller_id=$1 AND status IN ('requested','approved')", [rid(req)])).rows;
    if (open.length) throw new HttpError(409, 'Já existe um saque em andamento');
    if (!req.reseller.pix_key && !req.reseller.bank_info) throw new HttpError(400, 'Cadastre sua chave Pix ou dados bancários antes');
    if (req.reseller.contract_version !== require('./reseller-pro').CONTRACT_VERSION) throw new HttpError(400, 'Aceite o termo de parceria em Contrato antes de pedir o saque', { code: 'CONTRACT_REQUIRED' });
    const rule = (await c.query('SELECT * FROM commission_rules WHERE active ORDER BY id DESC LIMIT 1')).rows[0];
    const avail = (await c.query(`SELECT id, amount FROM commissions WHERE reseller_id=$1 AND status='available' AND withdrawal_id IS NULL FOR UPDATE`, [rid(req)])).rows;
    const total = round2(avail.reduce((s, x) => s + x.amount, 0));
    if (total < rule.min_withdrawal) throw new HttpError(400, `Saldo disponível R$ ${total.toFixed(2)}; mínimo para saque R$ ${rule.min_withdrawal.toFixed(2)}`);
    const w = (await c.query('INSERT INTO withdrawals (reseller_id, amount) VALUES ($1,$2) RETURNING *', [rid(req), total])).rows[0];
    await c.query('UPDATE commissions SET withdrawal_id=$1 WHERE id = ANY($2)', [w.id, avail.map((x) => x.id)]);
    await audit({ client: c, req, action: 'withdrawal.requested', entity: 'withdrawals', entityId: w.id, data: { amount: total } });
    await c.query("INSERT INTO notifications (kind, title, body) VALUES ('withdrawal', $1, $2)", [`Pedido de saque: R$ ${total.toFixed(2).replace('.', ',')}`, req.user.name]);
    return w;
  });
  res.status(201).json(out);
});

router.get('/materials', (_req, res) => {
  res.json([
    { title: 'Apresentação comercial', description: 'Roteiro de apresentação dos módulos e diferenciais.', url: '/materials/apresentacao.html' },
    { title: 'Tabela de planos', description: 'Planos e preços vigentes (gerada a partir do cadastro de planos).', url: '/#/planos' },
    { title: 'Mensagem para WhatsApp', description: 'Texto pronto para divulgação com seu link de indicação.', url: null },
  ]);
});

require('./reseller-pro')(router, { rid });
require('./reseller-ops').resellerRoutes(router, { rid });
module.exports = router;
