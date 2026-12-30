// Rotas publicas: planos, contratacao, marca (white label), contato
const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const billing = require('../services/billing');
const sec = require('../lib/security');
const { COOKIE } = require('../middleware/auth');

const demoLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: Number(process.env.DEMO_RATE_LIMIT || 5), standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas demonstrações criadas a partir desta conexão. Tente novamente mais tarde.' } });
const leadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: Number(process.env.LEAD_RATE_LIMIT || 20), standardHeaders: true, legacyHeaders: false });
const siteCfg = async () => ({ sales_whatsapp: '', sales_email: '', demo_hours: 24, ...((await db.query("SELECT value FROM system_settings WHERE key='site'")).rows[0]?.value || {}) });
async function saveLead(d, source) {
  const l = (await db.query(`INSERT INTO leads (name, email, phone, company, segment, source, message, page) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [d.name, d.email || null, d.phone || null, d.company || null, d.segment || null, source, d.message || null, d.page || null])).rows[0];
  await db.query("INSERT INTO notifications (kind, title, body) VALUES ('lead', $1, $2)", [`Novo contato (${source}): ${d.name}`, [d.phone, d.email, d.company, d.segment, d.message].filter(Boolean).join(' · ')]);
  return l.id;
}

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
    pay_now: z.boolean().optional(),
    business_type: z.string().max(40).optional().nullable(),
  }), req.body);
  let resellerId = null, refKind = null;
  if (d.ref) {
    const r = (await db.query("SELECT id, kind FROM resellers WHERE code=$1 AND status='active'", [d.ref.toUpperCase()])).rows[0];
    if (!r) throw new HttpError(400, 'Código de indicação inválido');
    resellerId = r.id; refKind = r.kind;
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
  if (d.business_type && require('../lib/businessTypes').TYPES[d.business_type]) await require('../lib/businessTypes').applyBusinessType(out.company.id, d.business_type);
  await db.query("INSERT INTO notifications (kind, title, body) VALUES ('signup', $1, $2)", [`Nova loja cadastrada: ${d.company.trade_name || d.company.legal_name}`, [d.owner.name, d.owner.email, resellerId ? 'por indicação' : null].filter(Boolean).join(' · ')]);
  // Indicado por contador parceiro: o contador ja fica com acesso de consulta (a loja pode retirar em Contabilidade)
  if (refKind === 'accountant') {
    await db.query("INSERT INTO accountant_links (accountant_id, company_id, source, created_by) VALUES ($1,$2,'referral',$3) ON CONFLICT DO NOTHING", [resellerId, out.company.id, out.owner_user_id]);
    await db.query("INSERT INTO audit_logs (company_id, action, entity, data, ip) VALUES ($1,'accounting.access_granted','accountant_links',$2,$3)", [out.company.id, JSON.stringify({ accountant_id: resellerId, source: 'referral' }), req.ip]);
  }
  // Assinar agora: a primeira fatura vence hoje; os dias de teste continuam valendo e entram como bonus no periodo pago
  let payNow = null;
  if (d.pay_now) {
    payNow = await db.tx(async (c) => {
      const sub = (await c.query("SELECT * FROM subscriptions WHERE company_id=$1 AND status NOT IN ('cancelled','ended') ORDER BY id DESC LIMIT 1", [out.company.id])).rows[0];
      if (!sub) return null;
      if (!sub.current_period_end) await c.query('UPDATE subscriptions SET current_period_end=CURRENT_DATE WHERE id=$1', [sub.id]);
      let p = (await c.query("SELECT * FROM subscription_payments WHERE subscription_id=$1 AND status='pending' ORDER BY id LIMIT 1", [sub.id])).rows[0];
      if (!p) p = await billing.ensureRenewalInvoice(c, { ...sub, current_period_end: typeof sub.current_period_end === 'string' ? sub.current_period_end : require('../lib/day').localDay(sub.current_period_end || new Date()) });
      if (!p) return null;
      await c.query('UPDATE subscription_payments SET due_date=CURRENT_DATE, is_first=true WHERE id=$1', [p.id]);
      return { payment_id: p.id, amount: Number(p.amount) };
    });
  }
  res.status(201).json({ company_id: out.company.id, subscription_status: out.subscription.status, trial_until: out.subscription.current_period_end, pay_now: payNow });
});

// Codigo de indicacao: quem indicou (para o cadastro mostrar que o contador tera acesso)
router.get('/ref/:code', async (req, res) => {
  const r = (await db.query("SELECT id, full_name, firm_name, kind FROM resellers WHERE code=$1 AND status='active'", [String(req.params.code).toUpperCase()])).rows[0];
  if (!r) throw new HttpError(404, 'Código não encontrado');
  const ipHash = require('crypto').createHash('sha256').update(String(req.ip) + (process.env.APP_ENCRYPTION_KEY || '')).digest('hex').slice(0, 32);
  await db.query("INSERT INTO referral_visits (reseller_id, ip_hash, source) VALUES ($1,$2,'link') ON CONFLICT DO NOTHING", [r.id, ipHash]).catch(() => {});
  res.json({ name: r.firm_name || r.full_name, kind: r.kind });
});

router.get('/apps', async (_req, res) => {
  res.json((await db.query("SELECT name, category, tags FROM integration_apps WHERE status <> 'hidden' ORDER BY sort, name")).rows);
});

router.post('/contact', signupLimiter, async (req, res) => {
  const d = parse(z.object({ name: z.string().min(2).max(120), email: z.string().email(), phone: z.string().max(40).optional(), company: z.string().max(120).optional(), segment: z.string().max(60).optional(), message: z.string().min(5).max(2000), page: z.string().max(200).optional() }), req.body);
  await saveLead(d, 'contact');
  res.json({ ok: true });
});

// Canal de vendas exibido no site (WhatsApp e e-mail)
router.get('/site', async (_req, res) => { const s = await siteCfg(); res.json({ sales_whatsapp: s.sales_whatsapp || '', sales_email: s.sales_email || '', demo_hours: s.demo_hours, ga_id: s.ga_id || '', meta_pixel_id: s.meta_pixel_id || '' }); });

// Captacao rapida (widget do WhatsApp e paginas por segmento)
router.post('/leads', leadLimiter, async (req, res) => {
  const d = parse(z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().min(8).max(40), email: z.string().email().optional().or(z.literal('')),
    company: z.string().max(120).optional(), segment: z.string().max(60).optional(), message: z.string().max(1000).optional(), page: z.string().max(200).optional(),
    source: z.enum(['whatsapp', 'segment']).optional(), accept: z.literal(true, { message: 'Autorize o contato para continuar' }) }), req.body);
  if (String(d.phone).replace(/\D/g, '').length < 10) throw new HttpError(400, 'Informe o WhatsApp com DDD');
  await saveLead(d, d.source || 'whatsapp');
  res.status(201).json({ ok: true });
});

// "Testar agora": loja de demonstracao pronta, sem cadastro, apagada automaticamente
router.post('/demo', demoLimiter, async (req, res) => {
  const cfg = await siteCfg();
  const ramo = typeof req.body?.business_type === 'string' ? req.body.business_type : null;
  const out = await require('../services/demo').createDemo({ ip: req.ip, hours: Number(cfg.demo_hours) || 24 });
  if (ramo && require('../lib/businessTypes').TYPES[ramo]) await require('../services/demo').seedBusiness(out.company_id, ramo).catch((e) => console.error('[demo] ramo', ramo, e.message));
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${out.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${out.hours * 3600}${secure}`);
  res.status(201).json({ ok: true, expires_at: out.expires_at });
});

// Candidatura de revendedor pelo site (aguarda aprovacao do administrador)
router.post('/reseller-apply', signupLimiter, async (req, res) => {
  const d = parse(z.object({
    full_name: z.string().trim().min(3).max(120), document: z.string().trim().min(11).max(20), email: z.string().email(), whatsapp: z.string().trim().min(10).max(30),
    city: z.string().trim().min(2).max(80), notes: z.string().max(1000).optional(), page: z.string().max(200).optional(), password: z.string().min(1).max(200),
    experience: z.string().max(60).optional(), contacts: z.string().max(40).optional(),
    accept_terms: z.literal(true, { message: 'É necessário aceitar os termos e a política de privacidade' }),
  }), req.body);
  const doc = d.document.replace(/\D/g, '');
  if (![11, 14].includes(doc.length)) throw new HttpError(400, 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos)');
  const pwErr = sec.validatePasswordStrength(d.password); if (pwErr) throw new HttpError(400, `Senha fraca: ${pwErr}`);
  if ((await db.query('SELECT 1 FROM users WHERE email=$1', [d.email.toLowerCase()])).rows.length) throw new HttpError(409, 'Este e-mail já tem acesso ao ARCA. Use outro e-mail ou fale com a gente.');
  const code = 'R' + sec.randomToken(6).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
  const notes = [d.experience && `Experiência com vendas: ${d.experience}`, d.contacts && `Lojistas que conhece: ${d.contacts}`, d.notes].filter(Boolean).join('\n') || null;
  await db.query(`INSERT INTO resellers (full_name, document, whatsapp, email, code, status, city, application_notes, pending_password_hash) VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,$8)`,
    [d.full_name, doc, d.whatsapp, d.email.toLowerCase(), code, d.city, notes, await sec.hashPassword(d.password)])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe um cadastro com este CPF/CNPJ ou e-mail. Fale com a gente pelo contato.'); throw e; });
  await saveLead({ name: d.full_name, email: d.email, phone: d.whatsapp, message: `Candidatura de revendedor (${d.city}). ${d.notes || ''}`.trim(), page: d.page }, 'reseller');
  await db.query("INSERT INTO audit_logs (action, entity, data, ip) VALUES ('consent.terms_accepted','resellers',$1,$2)", [JSON.stringify({ email: d.email, at: new Date().toISOString() }), req.ip]);
  res.status(201).json({ ok: true });
});

// Cadastro de contador parceiro pelo site (aguarda aprovacao do administrador)
router.post('/accountant-apply', signupLimiter, async (req, res) => {
  const d = parse(z.object({
    full_name: z.string().trim().min(3).max(120), firm_name: z.string().trim().max(160).optional(), crc: z.string().trim().min(3).max(30), document: z.string().trim().min(11).max(20),
    email: z.string().email(), whatsapp: z.string().trim().min(10).max(30), city: z.string().trim().min(2).max(80), clients: z.string().max(40).optional(), notes: z.string().max(1000).optional(), page: z.string().max(200).optional(),
    password: z.string().min(1).max(200),
    accept_terms: z.literal(true, { message: 'É necessário aceitar os termos e a política de privacidade' }),
  }), req.body);
  const doc = d.document.replace(/\D/g, '');
  if (![11, 14].includes(doc.length)) throw new HttpError(400, 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos)');
  const pwErr = sec.validatePasswordStrength(d.password); if (pwErr) throw new HttpError(400, `Senha fraca: ${pwErr}`);
  if ((await db.query('SELECT 1 FROM users WHERE email=$1', [d.email.toLowerCase()])).rows.length) throw new HttpError(409, 'Este e-mail já tem acesso ao ARCA. Use outro e-mail ou fale com a gente.');
  const code = 'C' + sec.randomToken(6).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
  await db.query(`INSERT INTO resellers (full_name, firm_name, crc, document, whatsapp, email, code, status, city, application_notes, kind, pending_password_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,'accountant',$10)`,
    [d.full_name, d.firm_name || null, d.crc, doc, d.whatsapp, d.email.toLowerCase(), code, d.city, [d.clients && `Clientes atendidos: ${d.clients}`, d.notes].filter(Boolean).join('\n') || null, await sec.hashPassword(d.password)])
    .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe um cadastro com este CPF/CNPJ ou e-mail. Fale com a gente pelo contato.'); throw e; });
  await saveLead({ name: d.full_name, email: d.email, phone: d.whatsapp, company: d.firm_name, message: `Cadastro de contador parceiro (CRC ${d.crc}, ${d.city}). ${d.notes || ''}`.trim(), page: d.page }, 'reseller');
  await db.query("INSERT INTO audit_logs (action, entity, data, ip) VALUES ('consent.terms_accepted','resellers',$1,$2)", [JSON.stringify({ email: d.email, kind: 'accountant', at: new Date().toISOString() }), req.ip]);
  res.status(201).json({ ok: true });
});

require('./store-pro').publicRoutes(router);
require('./store-ops').publicRoutes(router);
require('./store-biz').publicRoutes(router);
require('./store-connect').publicRoutes(router);
require('./store-more').publicRoutes(router);
require('./store-media').publicRoutes(router);
require('./store-helpdesk').publicRoutes(router);
require('./store-market').publicRoutes(router);
require('./site-ops').publicRoutes(router);

// Erros que acontecem no aparelho do usuario (para a equipe ver nos registros do servidor)
const clientErrHits = new Map();
router.post('/client-error', require('express').text({ type: '*/*', limit: '8kb' }), (req, res) => {
  const k = req.ip; const now = Date.now(); const h = (clientErrHits.get(k) || []).filter((t) => now - t < 600e3);
  if (h.length < 20) {
    h.push(now); clientErrHits.set(k, h); if (clientErrHits.size > 2000) clientErrHits.clear();
    let d = {}; try { d = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}; } catch { /* ignora */ }
    console.error('[cliente]', JSON.stringify({ kind: d.kind, message: String(d.message || '').slice(0, 500), source: String(d.source || '').slice(0, 200), line: d.line, page: String(d.page || '').slice(0, 120), ua: String(d.ua || '').slice(0, 200) }));
  }
  res.status(204).end();
});
router.get('/testimonials', async (_req, res) => res.set('Cache-Control', 'public, max-age=300').json((await db.query("SELECT author, role, store, city, body, rating FROM testimonials WHERE status='approved' AND consent ORDER BY approved_at DESC LIMIT 12")).rows));
router.get('/status', async (_req, res) => res.set('Cache-Control', 'no-cache').json(await require('./site').statusData()));
module.exports = router;
