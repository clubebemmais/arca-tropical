// Atendimento ao cliente da loja (/atendimento/:slug): robo de respostas automaticas e transferencia para atendente.
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const { audit } = require('../lib/audit');
const storeSettings = require('../lib/storeSettings');
const bot = require('../services/helpdesk');

const APP_URL = () => (process.env.APP_URL || '').replace(/\/$/, '');
const slugify = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const ipHash = (ip) => crypto.createHash('sha256').update(String(ip) + (process.env.APP_ENCRYPTION_KEY || '')).digest('hex').slice(0, 32);
const hits = new Map();
function limit(key, max, ms) { const now = Date.now(); const h = (hits.get(key) || []).filter((t) => now - t < ms); if (h.length >= max) throw new HttpError(429, 'Muitas mensagens. Aguarde um pouco e tente de novo.'); h.push(now); hits.set(key, h); if (hits.size > 5000) hits.clear(); }
const canHelp = (u) => ['owner', 'manager'].includes(u.role) || (u.permissions || []).includes('sales.create');
const need = (req) => { if (!canHelp(req.user)) throw new HttpError(403, 'Sem permissão para o atendimento'); };
const manager = (req) => { if (!['owner', 'manager'].includes(req.user.role)) throw new HttpError(403, 'Apenas o proprietário ou o gerente'); };

async function addMsg(c, chat, sender, body, options = null, authorId = null) {
  return (await c.query('INSERT INTO helpdesk_messages (chat_id, company_id, sender, author_id, body, options) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, sender, body, options, created_at',
    [chat.id, chat.company_id, sender, authorId, body, options ? JSON.stringify(options) : null])).rows[0];
}
/** Passa a conversa para um atendente e avisa a loja (no painel e no celular). */
async function handoff(chat, cfg, reason) {
  await addMsg(db, chat, 'bot', cfg.handoff);
  await db.query("UPDATE helpdesk_chats SET status='waiting', handoff_at=COALESCE(handoff_at, now()), notified_at=now() WHERE id=$1", [chat.id]);
  await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'helpdesk',$2,$3)", [chat.company_id, `💬 ${chat.name} quer falar com um atendente`, reason ? String(reason).slice(0, 200) : `WhatsApp: ${chat.phone}`]);
}
const msgsOf = async (chatId, after = 0) => (await db.query(`SELECT m.id, m.sender, m.body, m.options, m.created_at, CASE WHEN m.sender='staff' THEN split_part(u.name, ' ', 1) END AS agent
  FROM helpdesk_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.chat_id=$1 AND m.id > $2 ORDER BY m.id LIMIT 300`, [chatId, after])).rows
  .map((m) => ({ ...m, options: Array.isArray(m.options) ? m.options.filter((o) => Array.isArray(o) && o.length === 2) : null }));

function storeRoutes(router, { cid }) {
  router.get('/helpdesk', async (req, res) => {
    need(req);
    const co = (await db.query('SELECT trade_name, help_slug FROM companies WHERE id=$1', [cid(req)])).rows[0];
    const cfg = await bot.settingsOf(cid(req));
    const counts = (await db.query(`SELECT count(*) FILTER (WHERE status='waiting')::int AS waiting, count(*) FILTER (WHERE status='open')::int AS open,
      count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS month, count(*) FILTER (WHERE created_at > now() - interval '30 days' AND handoff_at IS NULL)::int AS bot_only
      FROM helpdesk_chats WHERE company_id=$1`, [cid(req)])).rows[0];
    res.json({ slug: co.help_slug, suggested_slug: slugify(co.trade_name), url: co.help_slug ? `${APP_URL()}/atendimento/${co.help_slug}` : null, settings: cfg, counts, ai_available: require('../services/ai').enabled() });
  });
  router.put('/helpdesk', async (req, res) => {
    manager(req);
    const d = parse(z.object({
      slug: z.string().trim().min(3, 'O endereço precisa de pelo menos 3 letras').max(40).transform(slugify).refine((v) => v.length >= 3, 'Endereço inválido'),
      settings: z.object({ enabled: z.boolean(), greeting: z.string().trim().min(5).max(600), hours: z.string().trim().max(200).optional().default(''), address: z.string().trim().max(200).optional().default(''),
        warranty: z.string().trim().max(800).optional().default(''), handoff: z.string().trim().min(5).max(400), ai: z.boolean().optional().default(false),
        faq: z.array(z.object({ q: z.string().trim().min(3).max(160), a: z.string().trim().min(2).max(1000) })).max(40) }),
    }), req.body);
    if (['admin', 'api', 'loja', 'chat'].includes(d.slug)) throw new HttpError(400, 'Escolha outro endereço');
    await db.query('UPDATE companies SET help_slug=$2 WHERE id=$1', [cid(req), d.slug]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Esse endereço já está em uso. Escolha outro.'); throw e; });
    await storeSettings.patch(cid(req), { helpdesk: d.settings });
    await audit({ req, action: 'helpdesk.updated', entity: 'companies', entityId: cid(req), data: { slug: d.slug, enabled: d.settings.enabled, faq: d.settings.faq.length } });
    res.json({ ok: true, slug: d.slug, url: `${APP_URL()}/atendimento/${d.slug}` });
  });
  router.get('/helpdesk/chats', async (req, res) => {
    need(req);
    const st = ['bot', 'waiting', 'open', 'closed'].includes(req.query.status) ? req.query.status : null;
    res.json((await db.query(`SELECT h.id, h.name, h.phone, h.status, h.last_msg_at, h.handoff_at, h.resolved_by_bot, u.name AS assigned_name,
        (SELECT body FROM helpdesk_messages m WHERE m.chat_id=h.id ORDER BY id DESC LIMIT 1) AS last_body,
        (SELECT count(*)::int FROM helpdesk_messages m WHERE m.chat_id=h.id AND m.sender='customer' AND m.created_at > COALESCE(h.staff_seen_at, h.handoff_at, now())) AS unread
      FROM helpdesk_chats h LEFT JOIN users u ON u.id=h.assigned_to WHERE h.company_id=$1 ${st ? 'AND h.status=$2' : "AND (h.status<>'closed' OR h.last_msg_at > now() - interval '7 days')"}
      ORDER BY (h.status='waiting') DESC, (h.status='open') DESC, h.last_msg_at DESC LIMIT 200`, st ? [cid(req), st] : [cid(req)])).rows);
  });
  router.get('/helpdesk/pending', async (req, res) => {
    if (!canHelp(req.user)) return res.json({ waiting: 0 });
    res.json((await db.query("SELECT count(*)::int AS waiting FROM helpdesk_chats WHERE company_id=$1 AND status='waiting'", [cid(req)])).rows[0]);
  });
  const own = async (req) => {
    const h = (await db.query('SELECT * FROM helpdesk_chats WHERE id=$1 AND company_id=$2', [Number(req.params.id) || 0, cid(req)])).rows[0];
    if (!h) throw new HttpError(404, 'Conversa não encontrada');
    return h;
  };
  router.get('/helpdesk/chats/:id', async (req, res) => {
    need(req);
    const h = await own(req);
    await db.query('UPDATE helpdesk_chats SET staff_seen_at=now() WHERE id=$1', [h.id]);
    const orders = await bot.ordersFor(cid(req), h.phone);
    const customer = (await db.query("SELECT id, name FROM customers WHERE company_id=$1 AND right(regexp_replace(COALESCE(whatsapp, phone, ''), '\\D', '', 'g'), 8)=right($2, 8) LIMIT 1", [cid(req), h.phone.replace(/\D/g, '')])).rows[0] || null;
    res.json({ ...h, token: undefined, ip_hash: undefined, messages: await msgsOf(h.id, Number(req.query.after) || 0), orders: orders.map((o) => ({ id: o.id, number: o.number, title: o.title, status: o.status })), customer });
  });
  router.post('/helpdesk/chats/:id/messages', async (req, res) => {
    need(req);
    const h = await own(req);
    const d = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
    const m = await addMsg(db, h, 'staff', d.body, null, req.user.id);
    await db.query("UPDATE helpdesk_chats SET status='open', assigned_to=COALESCE(assigned_to, $2), last_msg_at=now(), staff_seen_at=now(), handoff_at=COALESCE(handoff_at, now()), closed_at=NULL WHERE id=$1", [h.id, req.user.id]);
    res.status(201).json({ ...m, agent: String(req.user.name || '').split(' ')[0] });
  });
  router.post('/helpdesk/chats/:id/close', async (req, res) => {
    need(req);
    const h = await own(req);
    if (h.status !== 'closed') {
      await addMsg(db, h, 'bot', 'Atendimento encerrado. Obrigado pelo contato! Se precisar, é só escrever de novo aqui.', [['menu', '☰ Ver opções']]);
      await db.query("UPDATE helpdesk_chats SET status='closed', closed_at=now() WHERE id=$1", [h.id]);
    }
    res.json({ ok: true });
  });
}

function publicRoutes(router) {
  const storeBySlug = async (slug) => {
    const s = String(slug || '').toLowerCase();
    if (!/^[a-z0-9-]{3,40}$/.test(s)) throw new HttpError(404, 'Atendimento não encontrado');
    const co = (await db.query("SELECT id, trade_name, status FROM companies WHERE lower(help_slug)=$1", [s])).rows[0];
    if (!co || co.status === 'suspended') throw new HttpError(404, 'Atendimento não encontrado');
    const cfg = await bot.settingsOf(co.id);
    if (!cfg.enabled) throw new HttpError(404, 'O atendimento online desta loja está desligado');
    return { co, cfg };
  };
  router.get('/help/:slug', async (req, res) => {
    const { co, cfg } = await storeBySlug(req.params.slug);
    res.set('Cache-Control', 'no-store').json({ store: co.trade_name, greeting: cfg.greeting, hours: cfg.hours });
  });
  router.post('/help/:slug/start', async (req, res) => {
    const { co, cfg } = await storeBySlug(req.params.slug);
    const d = parse(z.object({ name: z.string().trim().min(2, 'Informe o seu nome').max(80), phone: z.string().trim().max(30).refine((v) => v.replace(/\D/g, '').length >= 10, 'Informe o WhatsApp com DDD'), website: z.string().max(0).optional().or(z.literal('')) }), req.body);
    limit('hs' + req.ip, 6, 3600e3);
    const token = crypto.randomBytes(24).toString('base64url');
    const chat = (await db.query('INSERT INTO helpdesk_chats (company_id, token, name, phone, ip_hash) VALUES ($1,$2,$3,$4,$5) RETURNING *', [co.id, token, d.name, d.phone.replace(/\D/g, ''), ipHash(req.ip)])).rows[0];
    await addMsg(db, chat, 'bot', `Olá, ${d.name.split(/\s+/)[0]}! ${cfg.greeting}`, bot.MENU);
    res.status(201).json({ token });
  });
  const byToken = async (t) => {
    if (!/^[A-Za-z0-9_-]{30,40}$/.test(String(t))) throw new HttpError(404, 'Conversa não encontrada');
    const h = (await db.query('SELECT h.*, c.trade_name FROM helpdesk_chats h JOIN companies c ON c.id=h.company_id WHERE h.token=$1', [t])).rows[0];
    if (!h) throw new HttpError(404, 'Conversa não encontrada');
    return h;
  };
  router.get('/help/chat/:token', async (req, res) => {
    const h = await byToken(req.params.token);
    res.set('Cache-Control', 'no-store').json({ store: h.trade_name, name: h.name, status: h.status, messages: await msgsOf(h.id, Number(req.query.after) || 0) });
  });
  router.post('/help/chat/:token/messages', async (req, res) => {
    const h = await byToken(req.params.token);
    const d = parse(z.object({ body: z.string().trim().max(1000).optional().default(''), action: z.string().max(20).regex(/^[a-z]+(:\d{1,2})?$/).optional() }), req.body);
    if (!d.body && !d.action) throw new HttpError(400, 'Escreva uma mensagem');
    limit('hm' + h.id, 40, 600e3);
    const cfg = await bot.settingsOf(h.company_id);
    // o que o cliente tocou aparece como mensagem dele
    const label = d.action ? ([...bot.MENU, ['yes', '👍 Resolveu, obrigado'], ['menu', '☰ Ver opções']].find(([k]) => k === d.action)?.[1] || (d.action.startsWith('faq:') ? cfg.faq[Number(d.action.slice(4))]?.q : null) || d.action) : d.body;
    await addMsg(db, h, 'customer', d.body || label);
    let status = h.status;
    if (status === 'closed') { status = 'bot'; await db.query("UPDATE helpdesk_chats SET status='bot', misses=0, closed_at=NULL WHERE id=$1", [h.id]); h.misses = 0; }
    await db.query('UPDATE helpdesk_chats SET last_msg_at=now() WHERE id=$1', [h.id]);
    if (status === 'bot') {
      const co = { id: h.company_id, trade_name: h.trade_name };
      const r = await bot.respond({ company: co, cfg, chat: h, text: d.body, action: d.action, base: APP_URL() || `${req.protocol}://${req.get('host')}` });
      for (const m of r.replies) await addMsg(db, h, 'bot', m.body, m.options || null);
      if (r.miss) await db.query('UPDATE helpdesk_chats SET misses=misses+1 WHERE id=$1', [h.id]);
      if (r.resolved) await db.query('UPDATE helpdesk_chats SET resolved_by_bot=true WHERE id=$1', [h.id]);
      if (r.handoff) await handoff(h, cfg, d.body || label);
    } else {
      // ja com atendente: avisa a loja de novo se ficou um tempo sem aviso
      const n = await db.query("UPDATE helpdesk_chats SET notified_at=now() WHERE id=$1 AND (notified_at IS NULL OR notified_at < now() - interval '3 minutes') RETURNING id", [h.id]);
      if (n.rowCount) await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'helpdesk',$2,$3)", [h.company_id, `💬 ${h.name} escreveu no atendimento`, String(d.body || label).slice(0, 200)]);
    }
    res.status(201).json({ ok: true });
  });
}

module.exports = { storeRoutes, publicRoutes };
