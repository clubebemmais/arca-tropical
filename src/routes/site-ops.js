// Site: paginas por funcionalidade, chat de vendas ao vivo (visitante -> painel), agenda de demonstracoes e casos de sucesso.
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const { audit } = require('../lib/audit');

const TZ = () => process.env.APP_TIMEZONE || 'America/Sao_Paulo';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ipHash = (ip) => crypto.createHash('sha256').update(String(ip) + (process.env.APP_ENCRYPTION_KEY || '')).digest('hex').slice(0, 32);
const setting = async (key, def) => ({ ...def, ...((await db.query('SELECT value FROM system_settings WHERE key=$1', [key])).rows[0]?.value || {}) });
const DEMO_DEF = { enabled: true, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', minutes: 30, advance_days: 14, min_notice_hours: 2, meeting_link: '' };
const CHAT_DEF = { enabled: true, greeting: '', offline_text: '', hours: { days: [1, 2, 3, 4, 5, 6], start: '08:00', end: '18:00' } };

// ---------- horarios no fuso da empresa ----------
function tzOffset(date) { // "-03:00"
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ(), timeZoneName: 'longOffset' }).formatToParts(date).find((x) => x.type === 'timeZoneName').value;
  const m = p.match(/GMT([+-]\d{2}):?(\d{2})?/); return m ? `${m[1]}:${m[2] || '00'}` : '+00:00';
}
const localParts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(d).map((x) => [x.type, x.value]));
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
const atLocal = (dateStr, minutes) => { const hh = String(Math.floor(minutes / 60)).padStart(2, '0'), mm = String(minutes % 60).padStart(2, '0'); const guess = new Date(`${dateStr}T${hh}:${mm}:00Z`); return new Date(`${dateStr}T${hh}:${mm}:00${tzOffset(guess)}`); };
function inHours(h, now = new Date()) { const p = localParts(now); const m = Number(p.hour) * 60 + Number(p.minute); return (h.days || []).includes(WD[p.weekday]) && m >= toMin(h.start) && m < toMin(h.end); }

async function slotsFor(dateStr, cfg) {
  cfg = cfg || await setting('demo_slots', DEMO_DEF);
  if (!cfg.enabled || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return [];
  const wd = new Date(dateStr + 'T12:00:00Z').getUTCDay();
  if (!cfg.days.includes(wd)) return [];
  const now = Date.now(); const minStart = now + Number(cfg.min_notice_hours) * 3600e3; const maxStart = now + Number(cfg.advance_days) * 86400e3;
  const taken = new Set((await db.query("SELECT starts_at FROM demo_bookings WHERE status='scheduled' AND starts_at >= $1::timestamptz - interval '1 day' AND starts_at < $1::timestamptz + interval '2 day'", [atLocal(dateStr, 0)])).rows.map((r) => new Date(r.starts_at).getTime()));
  const out = [];
  for (let m = toMin(cfg.start); m + Number(cfg.minutes) <= toMin(cfg.end); m += Number(cfg.minutes)) {
    const t = atLocal(dateStr, m);
    if (t.getTime() < minStart || t.getTime() > maxStart || taken.has(t.getTime())) continue;
    out.push({ starts_at: t.toISOString(), label: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` });
  }
  return out;
}

const hits = new Map();
function limit(key, max, ms) { const now = Date.now(); const h = (hits.get(key) || []).filter((t) => now - t < ms); if (h.length >= max) throw new HttpError(429, 'Muitas tentativas. Tente de novo em alguns minutos.'); h.push(now); hits.set(key, h); if (hits.size > 5000) hits.clear(); }
const notifyAdmins = (kind, title, body) => db.query('INSERT INTO notifications (kind, title, body) VALUES ($1,$2,$3)', [kind, String(title).slice(0, 200), body ? String(body).slice(0, 500) : null]);
async function agentsOnline() { return (await db.query("SELECT 1 FROM user_sessions s JOIN users u ON u.id=s.user_id WHERE u.role='admin' AND s.revoked_at IS NULL AND s.last_seen_at > now() - interval '3 minutes' LIMIT 1")).rowCount > 0; }

function publicRoutes(router) {
  // ---------- chat de vendas ----------
  router.get('/chat/config', async (_req, res) => {
    const c = await setting('site_chat', CHAT_DEF);
    res.set('Cache-Control', 'no-store').json({ enabled: c.enabled, greeting: c.greeting, offline_text: c.offline_text, online: c.enabled && inHours(c.hours) && await agentsOnline() });
  });
  router.post('/chat/start', async (req, res) => {
    const d = parse(z.object({ name: z.string().trim().min(2).max(80), contact: z.string().trim().min(8, 'Informe o WhatsApp ou e-mail').max(120), message: z.string().trim().min(2).max(2000), page: z.string().max(300).optional(), website: z.string().max(0).optional().or(z.literal('')) }), req.body);
    if (!(await setting('site_chat', CHAT_DEF)).enabled) throw new HttpError(403, 'Chat indisponível');
    limit('cs' + req.ip, 5, 3600e3);
    const token = crypto.randomBytes(24).toString('base64url');
    const isMail = /@/.test(d.contact);
    const lead = (await db.query("INSERT INTO leads (name, email, phone, source, message, page) VALUES ($1,$2,$3,'chat',$4,$5) RETURNING id", [d.name, isMail ? d.contact : null, isMail ? null : d.contact, d.message.slice(0, 1000), d.page || null])).rows[0];
    const ch = (await db.query('INSERT INTO site_chats (token, name, contact, page, lead_id, ip_hash, notified_at) VALUES ($1,$2,$3,$4,$5,$6,now()) RETURNING id', [token, d.name, d.contact, d.page || null, lead.id, ipHash(req.ip)])).rows[0];
    await db.query('INSERT INTO site_chat_messages (chat_id, body) VALUES ($1,$2)', [ch.id, d.message]);
    await notifyAdmins('site_chat', `💬 Chat do site: ${d.name}`, d.message);
    res.status(201).json({ token });
  });
  const byToken = async (t) => {
    if (!/^[A-Za-z0-9_-]{30,40}$/.test(String(t))) throw new HttpError(404, 'Conversa não encontrada');
    const c = (await db.query('SELECT * FROM site_chats WHERE token=$1', [t])).rows[0];
    if (!c) throw new HttpError(404, 'Conversa não encontrada');
    return c;
  };
  router.get('/chat/:token', async (req, res) => {
    const c = await byToken(req.params.token);
    const after = Number(req.query.after) || 0;
    const msgs = (await db.query(`SELECT m.id, m.from_admin, m.body, m.created_at, CASE WHEN m.from_admin THEN split_part(u.name, ' ', 1) END AS agent FROM site_chat_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.chat_id=$1 AND m.id > $2 ORDER BY m.id LIMIT 200`, [c.id, after])).rows;
    await db.query('UPDATE site_chats SET visitor_seen_at=now() WHERE id=$1', [c.id]);
    res.set('Cache-Control', 'no-store').json({ status: c.status, messages: msgs });
  });
  router.post('/chat/:token/messages', async (req, res) => {
    const c = await byToken(req.params.token);
    const d = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
    limit('cm' + c.id, 30, 600e3);
    await db.query("INSERT INTO site_chat_messages (chat_id, body) VALUES ($1,$2)", [c.id, d.body]);
    const reopened = c.status === 'closed';
    const n = await db.query("UPDATE site_chats SET last_msg_at=now(), status='open', notified_at=CASE WHEN notified_at IS NULL OR notified_at < now() - interval '2 minutes' OR $2 THEN now() ELSE notified_at END WHERE id=$1 RETURNING (notified_at = now()) AS notify", [c.id, reopened]);
    if (n.rows[0].notify) await notifyAdmins('site_chat', `💬 ${c.name} escreveu no chat do site`, d.body);
    res.status(201).json({ ok: true });
  });

  // ---------- agenda de demonstracoes ----------
  router.get('/demo-slots', async (req, res) => {
    const cfg = await setting('demo_slots', DEMO_DEF);
    if (!cfg.enabled) return res.json({ enabled: false, days: [] });
    if (req.query.date) return res.set('Cache-Control', 'no-store').json({ enabled: true, minutes: cfg.minutes, slots: await slotsFor(String(req.query.date), cfg) });
    const days = [];
    for (let i = 0; i <= Number(cfg.advance_days) && days.length < 10; i++) {
      const p = localParts(new Date(Date.now() + i * 86400e3)); const ds = `${p.year}-${p.month}-${p.day}`;
      const s = await slotsFor(ds, cfg); if (s.length) days.push({ date: ds, count: s.length });
    }
    res.set('Cache-Control', 'no-store').json({ enabled: true, minutes: cfg.minutes, days });
  });
  router.post('/demo-bookings', async (req, res) => {
    const d = parse(z.object({ starts_at: z.string().datetime({ offset: true }), name: z.string().trim().min(2).max(120), phone: z.string().trim().min(10, 'Informe o WhatsApp com DDD').max(40), email: z.string().trim().email().max(160).optional().or(z.literal('')).transform((v) => v || null),
      company: z.string().trim().max(120).optional().transform((v) => v || null), segment: z.string().trim().max(80).optional().transform((v) => v || null), notes: z.string().trim().max(1000).optional().transform((v) => v || null), website: z.string().max(0).optional().or(z.literal('')) }), req.body);
    limit('db' + req.ip, 4, 3600e3);
    const cfg = await setting('demo_slots', DEMO_DEF);
    const when = new Date(d.starts_at);
    const p = localParts(when);
    const valid = (await slotsFor(`${p.year}-${p.month}-${p.day}`, cfg)).some((s) => new Date(s.starts_at).getTime() === when.getTime());
    if (!valid) throw new HttpError(409, 'Este horário não está mais disponível. Escolha outro.', { code: 'SLOT_TAKEN' });
    const lead = (await db.query("INSERT INTO leads (name, email, phone, company, segment, source, message) VALUES ($1,$2,$3,$4,$5,'agenda',$6) RETURNING id", [d.name, d.email, d.phone, d.company, d.segment, `Demonstração agendada para ${p.day}/${p.month} às ${p.hour}:${p.minute}`])).rows[0];
    let b;
    try {
      b = (await db.query('INSERT INTO demo_bookings (starts_at, minutes, name, phone, email, company, segment, notes, lead_id, meeting_link) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
        [when, cfg.minutes, d.name, d.phone, d.email, d.company, d.segment, d.notes, lead.id, cfg.meeting_link || null])).rows[0];
    } catch (e) { if (e.code === '23505') throw new HttpError(409, 'Este horário acabou de ser reservado. Escolha outro.', { code: 'SLOT_TAKEN' }); throw e; }
    const label = `${p.day}/${p.month} às ${p.hour}:${p.minute}`;
    await notifyAdmins('demo_booking', `📅 Demonstração agendada: ${label}`, [d.name, d.company, d.phone].filter(Boolean).join(' · '));
    if (d.email) {
      const { sendMail } = require('../lib/mailer');
      await sendMail({ to: d.email, subject: `Demonstração do ARCA PRO confirmada: ${label}`, text: `Olá, ${d.name.split(' ')[0]}!\n\nSua demonstração do sistema ARCA TROPICAL SISTEMAS PRO está marcada para ${label} (horário de Brasília), com duração de ${cfg.minutes} minutos.\n${cfg.meeting_link ? `\nLink da chamada: ${cfg.meeting_link}\n` : '\nVamos chamar você no WhatsApp informado com o link da chamada.\n'}\nPrecisa remarcar? É só responder esta mensagem ou chamar no WhatsApp.` }).catch(() => null);
    }
    res.status(201).json({ id: b.id, starts_at: b.starts_at, label, meeting_link: b.meeting_link });
  });
}

function adminRoutes(router) {
  router.get('/site-chats', async (req, res) => {
    const st = req.query.status === 'closed' ? 'closed' : 'open';
    res.json((await db.query(`SELECT c.id, c.name, c.contact, c.page, c.status, c.last_msg_at, c.created_at, c.assigned_to, u.name AS assigned_name,
        (SELECT body FROM site_chat_messages m WHERE m.chat_id=c.id ORDER BY m.id DESC LIMIT 1) AS last_body,
        (SELECT count(*) FROM site_chat_messages m WHERE m.chat_id=c.id AND NOT m.from_admin AND m.created_at > COALESCE(c.admin_seen_at, 'epoch'))::int AS unread
      FROM site_chats c LEFT JOIN users u ON u.id=c.assigned_to WHERE c.status=$1 ORDER BY c.last_msg_at DESC LIMIT 200`, [st])).rows);
  });
  router.get('/site-chats/:id', async (req, res) => {
    const c = (await db.query('SELECT id, name, contact, page, status, created_at, assigned_to, lead_id, visitor_seen_at FROM site_chats WHERE id=$1', [req.params.id])).rows[0];
    if (!c) throw new HttpError(404, 'Conversa não encontrada');
    await db.query('UPDATE site_chats SET admin_seen_at=now() WHERE id=$1', [c.id]);
    c.messages = (await db.query('SELECT m.id, m.from_admin, m.body, m.created_at, u.name AS author FROM site_chat_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.chat_id=$1 ORDER BY m.id', [c.id])).rows;
    res.json(c);
  });
  router.post('/site-chats/:id/messages', async (req, res) => {
    const d = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
    const c = (await db.query('SELECT id FROM site_chats WHERE id=$1', [req.params.id])).rows[0];
    if (!c) throw new HttpError(404, 'Conversa não encontrada');
    await db.query('INSERT INTO site_chat_messages (chat_id, from_admin, author_id, body) VALUES ($1,true,$2,$3)', [c.id, req.user.id, d.body]);
    await db.query("UPDATE site_chats SET last_msg_at=now(), admin_seen_at=now(), status='open', assigned_to=COALESCE(assigned_to,$2) WHERE id=$1", [c.id, req.user.id]);
    res.status(201).json({ ok: true });
  });
  router.post('/site-chats/:id/close', async (req, res) => {
    const r = await db.query("UPDATE site_chats SET status='closed' WHERE id=$1", [req.params.id]);
    if (!r.rowCount) throw new HttpError(404, 'Conversa não encontrada');
    res.json({ ok: true });
  });
  router.get('/demo-bookings', async (req, res) => {
    const past = req.query.past === '1';
    res.json((await db.query(`SELECT * FROM demo_bookings WHERE ${past ? "starts_at < now() - interval '1 hour'" : "starts_at >= now() - interval '1 hour'"} ORDER BY starts_at ${past ? 'DESC' : 'ASC'} LIMIT 300`)).rows);
  });
  router.put('/demo-bookings/:id', async (req, res) => {
    const d = parse(z.object({ status: z.enum(['scheduled', 'done', 'cancelled', 'no_show']), meeting_link: z.string().trim().max(300).optional().nullable().transform((v) => v || null), notes: z.string().trim().max(1000).optional().nullable().transform((v) => v || null) }), req.body);
    const r = await db.query('UPDATE demo_bookings SET status=$2, meeting_link=$3, notes=$4 WHERE id=$1 RETURNING *', [req.params.id, d.status, d.meeting_link, d.notes])
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe outra demonstração neste horário'); throw e; });
    if (!r.rowCount) throw new HttpError(404, 'Agendamento não encontrado');
    if (r.rows[0].lead_id && ['done', 'no_show'].includes(d.status)) await db.query("UPDATE leads SET status=CASE WHEN status='new' THEN 'contacted' ELSE status END, updated_at=now() WHERE id=$1", [r.rows[0].lead_id]);
    await audit({ req, action: 'demo_booking.updated', entity: 'demo_bookings', entityId: r.rows[0].id, data: { status: d.status } });
    res.json(r.rows[0]);
  });
  router.get('/site-ops/settings', async (_req, res) => res.json({ demo: await setting('demo_slots', DEMO_DEF), chat: await setting('site_chat', CHAT_DEF) }));
  router.put('/site-ops/settings', async (req, res) => {
    const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
    const days = z.array(z.coerce.number().int().min(0).max(6)).max(7);
    const d = parse(z.object({
      demo: z.object({ enabled: z.boolean(), days, start: hhmm, end: hhmm, minutes: z.coerce.number().int().refine((v) => [15, 20, 30, 45, 60].includes(v), 'Duração inválida'), advance_days: z.coerce.number().int().min(1).max(60), min_notice_hours: z.coerce.number().int().min(0).max(72), meeting_link: z.string().trim().max(300).optional().default('') }),
      chat: z.object({ enabled: z.boolean(), greeting: z.string().trim().max(300), offline_text: z.string().trim().max(300), hours: z.object({ days, start: hhmm, end: hhmm }) }),
    }), req.body);
    if (toMin(d.demo.end) <= toMin(d.demo.start) || toMin(d.chat.hours.end) <= toMin(d.chat.hours.start)) throw new HttpError(400, 'O horário final precisa ser depois do inicial');
    for (const [k, v] of [['demo_slots', d.demo], ['site_chat', d.chat]]) await db.query('INSERT INTO system_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()', [k, JSON.stringify(v)]);
    await audit({ req, action: 'site_ops.settings_updated', entity: 'system_settings', entityId: 'site_ops' });
    res.json({ ok: true });
  });
}

async function runAll() {
  let n = 0;
  for (const b of (await db.query("UPDATE demo_bookings SET reminded_at=now() WHERE status='scheduled' AND reminded_at IS NULL AND starts_at <= now() + interval '60 minutes' AND starts_at > now() RETURNING *")).rows) {
    const p = localParts(new Date(b.starts_at));
    await notifyAdmins('demo_booking', `📅 Às ${p.hour}:${p.minute}: demonstração com ${b.name}`, [b.company, b.phone, b.meeting_link].filter(Boolean).join(' · '));
    if (b.email) await require('../lib/mailer').sendMail({ to: b.email, subject: `Sua demonstração do ARCA PRO começa às ${p.hour}:${p.minute}`, text: `Olá, ${b.name.split(' ')[0]}! Lembrete: sua demonstração começa às ${p.hour}:${p.minute} (horário de Brasília).${b.meeting_link ? `\n\nLink: ${b.meeting_link}` : '\n\nVamos chamar você no WhatsApp com o link.'}` }).catch(() => null);
    n++;
  }
  return n;
}

// ================= PAGINAS =================
const FEATURES = {
  pdv: { icon: '🧾', title: 'PDV – frente de caixa', short: 'Venda rápido no balcão, com leitor de código de barras, Pix com QR Code e funcionamento sem internet.', help: 'caixa',
    points: ['Venda com leitor de código de barras, câmera do celular ou busca pelo nome', 'Pix com QR Code: a venda é confirmada sozinha quando o cliente paga', 'Dinheiro com troco, débito, crédito parcelado, crediário e saldo do cliente', 'Continua vendendo sem internet e envia tudo quando a conexão volta', 'Abertura e fechamento de caixa com sangria, suprimento e conferência', 'Cupom não fiscal em impressora térmica de 58 ou 80 mm e NFC-e com emissor contratado'] },
  estoque: { icon: '📦', title: 'Estoque e produtos', short: 'Saiba o que tem, o que falta e o que está vencendo, com entrada pela nota do fornecedor.', help: 'estoque',
    points: ['Cadastro pelo código de barras, com nome e foto preenchidos quando o produto é conhecido', 'Variações (tamanho e cor), kits, preço de atacado e promoções com data', 'Importação da nota fiscal do fornecedor (XML): estoque, custo e contas a pagar de uma vez', 'Lotes e validade, estoque mínimo e alerta de produtos vencendo', 'Inventário e conferência rápida bipando os produtos pelo celular', 'Várias lojas com transferência de estoque entre elas'] },
  financeiro: { icon: '💰', title: 'Financeiro', short: 'Contas a pagar e a receber, fluxo de caixa e lucro de verdade, já descontadas as taxas.', help: 'contas',
    points: ['Contas a pagar e a receber com vencimentos e avisos', 'Crediário com limite por cliente e cobrança pelo WhatsApp', 'Taxas de cartão e Pix descontadas no lucro', 'Fluxo de caixa e resultado do mês', 'Resumo do dia no celular e resumo mensal por e-mail', 'Relatórios em Excel para o contador'] },
  'nota-fiscal': { icon: '🧾', title: 'Nota fiscal', short: 'NFC-e no caixa por um emissor contratado e entrada de notas de compra pelo XML.', help: 'nfe',
    points: ['Emissão de NFC-e pelo emissor Focus NFe contratado pela loja', 'Checklist do que falta para emitir: CNPJ, inscrição, NCM e endereço', 'Sugestão de NCM a partir do nome do produto', 'Importação do XML da nota do fornecedor', 'Relatórios fiscais para o contador'] },
  'catalogo-online': { icon: '🛍️', title: 'Catálogo online', short: 'Uma vitrine com seus produtos e preços para o cliente pedir pelo WhatsApp.', help: null,
    points: ['Link próprio da sua loja para divulgar no Instagram e no WhatsApp', 'Mostra só o que tem em estoque, com fotos e preços sempre atualizados', 'Pedido chega no painel e no seu celular', 'Retirada na loja ou entrega com taxa e pedido mínimo', 'Sem mensalidade extra'] },
  servicos: { icon: '🛠️', title: 'Ordens de serviço e agenda', short: 'Para assistências, oficinas, salões e clínicas: agenda, OS e aviso ao cliente em cada etapa.', help: null,
    points: ['Agenda da semana com responsável e aviso de horário ocupado', 'Ordem de serviço com aparelho, peças e mão de obra', 'Mensagem pronta no WhatsApp em cada etapa: recebido, em andamento, pronto', 'Impressão da OS para o cliente assinar', 'Cobrança no PDV com um toque'] },
  comandas: { icon: '🍽️', title: 'Comandas e mesas', short: 'Para bares, lanchonetes e restaurantes: pedidos por mesa no celular e conta fechada no caixa.', help: null,
    points: ['Mapa de mesas com ocupação, tempo e valor', 'Garçom lança pelo celular, com observação para a cozinha', 'Troca de mesa, conferência da conta e divisão por pessoa', 'Taxa de serviço opcional', 'Fechamento direto no PDV'] },
  mensalidades: { icon: '💳', title: 'Mensalidades', short: 'Para academias, escolas e planos: cobrança todo mês com Pix e lembretes automáticos.', help: null,
    points: ['Cadastre uma vez e a cobrança de cada mês é criada sozinha', 'Link de pagamento com Pix para o cliente', 'Baixa automática quando o Pix é pago (Mercado Pago da loja)', 'Lembretes por e-mail e mensagem pronta no WhatsApp', 'Lista de atrasados sem bloquear nada sozinho'] },
  'departamento-pessoal': { icon: '⏱️', title: 'Ponto e departamento pessoal', short: 'Ponto pelo celular com local, banco de horas e fechamento para o contador.', help: null,
    points: ['Ponto pelo celular com localização', 'Espelho de ponto, ajustes e banco de horas', 'Pedidos de ajuste pelo funcionário', 'Fechamento do mês para o contador'] },
  aplicativo: { icon: '📱', title: 'Aplicativo no celular', short: 'Instale na tela inicial, receba avisos e entre com a digital.', help: 'celular',
    points: ['Funciona no Android e no iPhone, sem baixar nada da loja', 'Notificações de pedidos, chat da equipe, faturas e estoque baixo', 'Entrar com a digital ou o rosto', 'Atalhos no ícone: vender, ponto, chat e estoque', 'Consulta de produtos e clientes mesmo sem internet'] },
};

function featureIndexBody() {
  return `<section class="site-hero"><div class="lp-wrap"><span class="lp-kicker">Funcionalidades</span><h1>Tudo o que a sua loja usa no dia a dia, num sistema só</h1><p class="muted">Escolha uma área para ver como funciona.</p></div></section>
  <section class="lp-wrap"><div class="ft-grid">${Object.entries(FEATURES).map(([k, f]) => `<a class="ft-card" href="/funcionalidades/${k}"><span>${f.icon}</span><b>${esc(f.title)}</b><small>${esc(f.short)}</small></a>`).join('')}</div></section>`;
}
function featureBody(slug, f, ps) {
  const others = Object.entries(FEATURES).filter(([k]) => k !== slug).slice(0, 4);
  return `<section class="site-hero"><div class="lp-wrap"><a class="small" href="/funcionalidades">← Todas as funcionalidades</a><h1>${f.icon} ${esc(f.title)}</h1><p class="lead">${esc(f.short)}</p>
    <div class="row"><button class="btn green lg" data-demo>Testar agora, sem cadastro</button><a class="btn lg ghost" href="/agendar-demonstracao">Agendar uma demonstração</a></div></div></section>
  <section class="lp-wrap"><div class="ft-points">${f.points.map((p) => `<div>✓ <span>${esc(p)}</span></div>`).join('')}</div>
    ${f.help ? `<p class="muted">Quer o passo a passo? Veja na <a href="/ajuda/${f.help}">Central de ajuda</a>.</p>` : ''}
    ${ps.length ? `<p class="muted">Disponível nos planos a partir de ${ps.map((p) => Number(p.price_monthly)).sort((a, b) => a - b).map((v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))[0]}/mês. <a href="/comparar-planos">Comparar planos</a></p>` : ''}</section>
  <section class="lp-wrap"><h2>Veja também</h2><div class="ft-grid">${others.map(([k, o]) => `<a class="ft-card" href="/funcionalidades/${k}"><span>${o.icon}</span><b>${esc(o.title)}</b><small>${esc(o.short)}</small></a>`).join('')}</div></section>`;
}
function demoBody(cfg) {
  return `<section class="site-hero"><div class="lp-wrap"><span class="lp-kicker">Demonstração</span><h1>Agende uma demonstração ao vivo</h1><p class="lead">Um especialista mostra o sistema funcionando com o jeito da sua loja e tira todas as dúvidas. São ${cfg.minutes} minutos, sem compromisso.</p></div></section>
  <section class="lp-wrap"><div class="dm-box" id="demo-book">${cfg.enabled ? '<p class="muted">Carregando horários…</p>' : '<p>A agenda online está fechada no momento. <a href="/#/contato">Fale com a gente</a>.</p>'}</div></section>`;
}
function casesBody(rows) {
  return `<section class="site-hero"><div class="lp-wrap"><span class="lp-kicker">Casos de sucesso</span><h1>Quem usa conta como é</h1><p class="lead">Depoimentos reais de lojistas que usam o ARCA no dia a dia, publicados com autorização.</p></div></section>
  <section class="lp-wrap">${rows.length ? `<div class="cs-grid">${rows.map((t) => `<figure class="cs-card"><div class="cs-stars">${'★'.repeat(t.rating)}${'☆'.repeat(5 - t.rating)}</div><blockquote>${esc(t.body)}</blockquote>
      <figcaption><b>${esc(t.author)}</b>${t.role ? `, ${esc(t.role)}` : ''}<br><span class="muted">${esc(t.store)}${t.city ? ' · ' + esc(t.city) : ''}${t.segment ? ' · ' + esc(t.segment) : ''}</span>${t.months ? `<br><span class="small muted">Cliente há ${t.months} ${t.months === 1 ? 'mês' : 'meses'}</span>` : ''}</figcaption></figure>`).join('')}</div>`
    : '<div class="card"><p>Ainda estamos reunindo os primeiros depoimentos autorizados. Usa o ARCA e quer contar sua experiência? Envie pelo painel em <b>Configurações → Seu depoimento</b>.</p></div>'}</section>`;
}

function pages(app, { page, plans, appUrl }) {
  app.get('/funcionalidades', (_req, res) => res.type('html').set('Cache-Control', 'public, max-age=600').send(page({ title: 'Funcionalidades do sistema para lojas – ARCA PRO', desc: 'PDV, estoque, financeiro, nota fiscal, catálogo online, ordens de serviço, comandas, mensalidades, ponto e aplicativo no celular.', url: appUrl() + '/funcionalidades', body: featureIndexBody() })));
  app.get('/funcionalidades/:slug', async (req, res, next) => {
    const f = FEATURES[req.params.slug]; if (!f) return next();
    const ps = await plans().catch(() => []);
    res.type('html').set('Cache-Control', 'public, max-age=600').send(page({ title: `${f.title} – ARCA PRO`, desc: f.short, url: `${appUrl()}/funcionalidades/${req.params.slug}`, body: featureBody(req.params.slug, f, ps) }));
  });
  app.get('/agendar-demonstracao', async (_req, res) => {
    const cfg = await setting('demo_slots', DEMO_DEF);
    res.type('html').set('Cache-Control', 'no-cache').send(page({ title: 'Agendar demonstração – ARCA PRO', desc: 'Escolha um horário e veja o sistema funcionando ao vivo com um especialista.', url: appUrl() + '/agendar-demonstracao', body: demoBody(cfg) }));
  });
  app.get('/casos-de-sucesso', async (_req, res) => {
    const rows = (await db.query(`SELECT t.author, t.role, t.store, t.city, t.segment, t.body, t.rating,
        CASE WHEN t.company_id IS NOT NULL THEN (SELECT GREATEST(1, (extract(year FROM age(now(), co.created_at)) * 12 + extract(month FROM age(now(), co.created_at)))::int) FROM companies co WHERE co.id=t.company_id) END AS months
      FROM testimonials t WHERE t.status='approved' AND t.consent ORDER BY t.approved_at DESC NULLS LAST, t.id DESC LIMIT 60`).catch(() => ({ rows: [] }))).rows;
    res.type('html').set('Cache-Control', 'public, max-age=300').send(page({ title: 'Casos de sucesso – ARCA PRO', desc: 'Depoimentos reais de lojistas que usam o sistema ARCA no dia a dia.', url: appUrl() + '/casos-de-sucesso', body: casesBody(rows) }));
  });
}

module.exports = { publicRoutes, adminRoutes, pages, runAll, slotsFor, FEATURES, inHours };
