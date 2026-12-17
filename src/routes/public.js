// Rotas publicas: planos, contratacao, marca (white label), contato
const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const billing = require('../services/billing');

const router = express.Router();
const signupLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: Number(process.env.SIGNUP_RATE_LIMIT || 10), standardHeaders: true, legacyHeaders: false });

router.get('/plans', async (_req, res) => {
  res.json((await db.query('SELECT id, name, description, price_monthly, setup_fee, trial_days, max_branches, max_users, modules FROM plans WHERE active AND NOT is_custom ORDER BY price_monthly')).rows);
});

// Marca a exibir conforme dominio personalizado (White Label) ou codigo do revendedor
router.get('/brand', async (req, res) => {
  const host = String(req.query.host || req.hostname || '').toLowerCase();
  const ref = req.query.ref ? String(req.query.ref).toUpperCase() : null;
  const { rows } = await db.query(
    `SELECT t.brand_name, t.logo_url, t.primary_color, t.accent_color FROM tenants t LEFT JOIN resellers r ON r.id=t.reseller_id
      WHERE (t.custom_domain = $1) OR ($2::text IS NOT NULL AND r.code = $2 AND r.white_label AND r.status='active')
      ORDER BY t.custom_domain = $1 DESC LIMIT 1`, [host, ref]);
  res.json(rows[0] || (await db.query('SELECT brand_name, logo_url, primary_color, accent_color FROM tenants WHERE id=1')).rows[0]);
});

router.post('/signup', signupLimiter, async (req, res) => {
  const d = parse(z.object({
    company: z.object({ legal_name: z.string().min(2), trade_name: z.string().min(2), cnpj: z.string().optional().nullable(), phone: z.string().optional().nullable(), city: z.string().optional().nullable(), state: z.string().length(2).optional().nullable() }),
    owner: z.object({ name: z.string().min(2), email: z.string().email(), password: z.string() }),
    plan_id: z.coerce.number().int(),
    billing_cycle: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']).optional(),
    coupon: z.string().optional().nullable(),
    ref: z.string().optional().nullable(),
    accept_terms: z.literal(true, { message: 'É necessário aceitar os termos e a política de privacidade' }),
  }), req.body);
  let resellerId = null;
  if (d.ref) {
    const r = (await db.query("SELECT id FROM resellers WHERE code=$1 AND status='active'", [d.ref.toUpperCase()])).rows[0];
    if (!r) throw new HttpError(400, 'Código de indicação inválido');
    resellerId = r.id;
  }
  const out = await billing.createCompany({
    req,
    data: {
      company: d.company, owner: { ...d.owner, self_signup: true, send_invite: false },
      subscription: { plan_id: d.plan_id, billing_cycle: d.billing_cycle, coupon: d.coupon, start_trial: true },
      reseller_id: resellerId,
    },
  });
  await db.query("INSERT INTO audit_logs (company_id, action, entity, data, ip) VALUES ($1,'consent.terms_accepted','companies',$2,$3)",
    [out.company.id, JSON.stringify({ email: d.owner.email, at: new Date().toISOString() }), req.ip]);
  res.status(201).json({ company_id: out.company.id, subscription_status: out.subscription.status, trial_until: out.subscription.current_period_end });
});

router.get('/apps', async (_req, res) => {
  res.json((await db.query("SELECT name, category, tags FROM integration_apps WHERE status <> 'hidden' ORDER BY sort, name")).rows);
});

router.post('/contact', signupLimiter, async (req, res) => {
  const d = parse(z.object({ name: z.string().min(2), email: z.string().email(), phone: z.string().optional(), message: z.string().min(5).max(2000) }), req.body);
  await db.query("INSERT INTO notifications (kind, title, body) VALUES ('contact', $1, $2)", [`Contato: ${d.name}`, `${d.email} ${d.phone || ''}\n\n${d.message}`]);
  res.json({ ok: true });
});

module.exports = router;
