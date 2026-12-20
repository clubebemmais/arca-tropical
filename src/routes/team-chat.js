// Chat interno da equipe. Mesmo codigo para a equipe ARCA (/api/master/chat) e para a equipe de cada loja (/api/store/chat).
// Canais sao visiveis para toda a equipe do escopo; conversas diretas so para as duas pessoas.
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const { audit } = require('../lib/audit');

const EDIT_MINUTES = 15;

/** scopeOf(req) -> { scope: 'admin'|'company', companyId, canManage } */
module.exports = function teamChat(router, scopeOf) {
  const ctx = (req) => {
    if (req.session?.impersonatorId) throw new HttpError(403, 'O chat da equipe não fica disponível no modo "entrar como cliente"');
    return scopeOf(req);
  };
  const where = (s, alias = 'c') => `${alias}.scope=$1 AND ${alias}.company_id IS NOT DISTINCT FROM $2::bigint`;
  const teamSql = (s) => (s.scope === 'admin'
    ? "SELECT id, name, role, admin_profile AS profile FROM users WHERE role='admin' AND status='active' ORDER BY name"
    : "SELECT id, name, role, NULL AS profile FROM users WHERE company_id=$1 AND status='active' ORDER BY (role='owner') DESC, name");
  const team = async (s) => (await db.query(teamSql(s), s.scope === 'admin' ? [] : [s.companyId])).rows;

  async function ensureDefault(s, userId) {
    const ex = (await db.query(`SELECT id FROM chat_channels c WHERE ${where(s)} AND is_default`, [s.scope, s.companyId])).rows[0];
    if (ex) return ex.id;
    return (await db.query(`INSERT INTO chat_channels (scope, company_id, kind, name, topic, is_default, created_by) VALUES ($1,$2,'channel','Geral','Recados para toda a equipe',true,$3)
      ON CONFLICT DO NOTHING RETURNING id`, [s.scope, s.companyId, userId])).rows[0]?.id
      || (await db.query(`SELECT id FROM chat_channels c WHERE ${where(s)} AND is_default`, [s.scope, s.companyId])).rows[0].id;
  }
  /** Canal acessivel por este usuario (ou 404). */
  async function channel(req, s, id) {
    const c = (await db.query(`SELECT * FROM chat_channels c WHERE id=$3 AND ${where(s)} AND archived_at IS NULL`, [s.scope, s.companyId, id])).rows[0];
    if (!c) throw new HttpError(404, 'Conversa não encontrada');
    if (c.kind === 'direct' && !c.direct_key.split(':').includes(String(req.user.id))) throw new HttpError(404, 'Conversa não encontrada');
    return c;
  }
  const msgSql = `SELECT m.id, m.channel_id, m.user_id, u.name AS user_name, CASE WHEN m.deleted_at IS NULL THEN m.body END AS body, m.reply_to,
      (SELECT left(r.body, 120) FROM chat_messages r WHERE r.id=m.reply_to AND r.deleted_at IS NULL) AS reply_body,
      (SELECT ru.name FROM chat_messages r JOIN users ru ON ru.id=r.user_id WHERE r.id=m.reply_to) AS reply_name,
      m.created_at, m.edited_at, m.deleted_at IS NOT NULL AS deleted FROM chat_messages m JOIN users u ON u.id=m.user_id`;

  async function overview(req, s) {
    await ensureDefault(s, req.user.id);
    const rows = (await db.query(`SELECT c.id, c.kind, c.name, c.topic, c.direct_key, c.is_default, COALESCE(r.muted,false) AS muted,
        (SELECT count(*)::int FROM chat_messages m WHERE m.channel_id=c.id AND m.id > COALESCE(r.last_read_id,0) AND m.user_id <> $3 AND m.deleted_at IS NULL) AS unread,
        (SELECT row_to_json(x) FROM (SELECT m.id, left(m.body, 90) AS body, u.name AS user_name, m.created_at FROM chat_messages m JOIN users u ON u.id=m.user_id WHERE m.channel_id=c.id AND m.deleted_at IS NULL ORDER BY m.id DESC LIMIT 1) x) AS last
      FROM chat_channels c LEFT JOIN chat_reads r ON r.channel_id=c.id AND r.user_id=$3
      WHERE ${where(s)} AND c.archived_at IS NULL AND (c.kind='channel' OR split_part(c.direct_key, ':', 1)=$3::text OR split_part(c.direct_key, ':', 2)=$3::text)
      ORDER BY c.is_default DESC, c.kind, c.name`, [s.scope, s.companyId, req.user.id])).rows;
    const people = await team(s);
    const byId = Object.fromEntries(people.map((p) => [String(p.id), p]));
    for (const c of rows) if (c.kind === 'direct') { const other = c.direct_key.split(':').find((x) => x !== String(req.user.id)) || String(req.user.id); c.other_id = Number(other); c.name = byId[other]?.name || 'Ex-membro da equipe'; }
    return { channels: rows, people: people.map((p) => ({ ...p, me: p.id === req.user.id })), unread: rows.filter((c) => !c.muted).reduce((t, c) => t + c.unread, 0), can_manage: s.canManage, me: req.user.id };
  }

  router.get('/chat', async (req, res) => res.json(await overview(req, ctx(req))));
  router.get('/chat/unread', async (req, res) => {
    const s = ctx(req);
    const r = (await db.query(`SELECT COALESCE(sum((SELECT count(*) FROM chat_messages m WHERE m.channel_id=c.id AND m.id > COALESCE(r.last_read_id,0) AND m.user_id <> $3 AND m.deleted_at IS NULL)),0)::int AS n,
        max((SELECT max(m.id) FROM chat_messages m WHERE m.channel_id=c.id AND m.user_id <> $3 AND m.deleted_at IS NULL)) AS last_id
      FROM chat_channels c LEFT JOIN chat_reads r ON r.channel_id=c.id AND r.user_id=$3
      WHERE ${where(s)} AND c.archived_at IS NULL AND NOT COALESCE(r.muted,false) AND (c.kind='channel' OR split_part(c.direct_key, ':', 1)=$3::text OR split_part(c.direct_key, ':', 2)=$3::text)`, [s.scope, s.companyId, req.user.id])).rows[0];
    res.json({ unread: r.n, last_id: Number(r.last_id || 0) });
  });

  router.post('/chat/channels', async (req, res) => {
    const s = ctx(req);
    if (!s.canManage) throw new HttpError(403, 'Somente quem administra a equipe cria canais');
    const d = parse(z.object({ name: z.string().trim().min(2).max(40), topic: z.string().trim().max(140).optional().nullable() }), req.body);
    const dup = (await db.query(`SELECT 1 FROM chat_channels c WHERE ${where(s)} AND kind='channel' AND archived_at IS NULL AND lower(name)=lower($3)`, [s.scope, s.companyId, d.name])).rowCount;
    if (dup) throw new HttpError(409, 'Já existe um canal com esse nome');
    const c = (await db.query('INSERT INTO chat_channels (scope, company_id, kind, name, topic, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [s.scope, s.companyId, 'channel', d.name, d.topic || null, req.user.id])).rows[0];
    await audit({ req, companyId: s.companyId, action: 'chat.channel_created', entity: 'chat_channels', entityId: c.id, data: { name: d.name } });
    res.status(201).json(c);
  });
  router.put('/chat/channels/:id', async (req, res) => {
    const s = ctx(req);
    if (!s.canManage) throw new HttpError(403, 'Somente quem administra a equipe altera canais');
    const c = await channel(req, s, req.params.id);
    if (c.kind !== 'channel') throw new HttpError(400, 'Conversa direta não pode ser alterada');
    const d = parse(z.object({ name: z.string().trim().min(2).max(40).optional(), topic: z.string().trim().max(140).optional().nullable(), archive: z.boolean().optional() }), req.body);
    if (d.archive && c.is_default) throw new HttpError(400, 'O canal Geral não pode ser arquivado');
    await db.query('UPDATE chat_channels SET name=COALESCE($2,name), topic=COALESCE($3,topic), archived_at=CASE WHEN $4 THEN now() ELSE archived_at END WHERE id=$1', [c.id, d.name || null, d.topic ?? null, !!d.archive]);
    res.json({ ok: true });
  });
  router.post('/chat/direct', async (req, res) => {
    const s = ctx(req);
    const { user_id } = parse(z.object({ user_id: z.coerce.number().int().positive() }), req.body);
    if (!(await team(s)).some((p) => p.id === user_id)) throw new HttpError(404, 'Pessoa não encontrada na equipe');
    const key = [req.user.id, user_id].sort((a, b) => a - b).join(':');
    await db.query(`INSERT INTO chat_channels (scope, company_id, kind, direct_key, created_by) VALUES ($1,$2,'direct',$3,$4) ON CONFLICT DO NOTHING`, [s.scope, s.companyId, key, req.user.id]);
    res.json((await db.query(`SELECT id FROM chat_channels c WHERE ${where(s)} AND direct_key=$3`, [s.scope, s.companyId, key])).rows[0]);
  });

  router.get('/chat/channels/:id/messages', async (req, res) => {
    const s = ctx(req);
    const c = await channel(req, s, req.params.id);
    const after = Number(req.query.after) || 0, before = Number(req.query.before) || 0;
    const rows = after
      ? (await db.query(`${msgSql} WHERE m.channel_id=$1 AND (m.id > $2 OR (m.edited_at > now() - interval '30 seconds') OR (m.deleted_at > now() - interval '30 seconds')) ORDER BY m.id LIMIT 200`, [c.id, after])).rows
      : (await db.query(`SELECT * FROM (${msgSql} WHERE m.channel_id=$1 AND ($2::bigint = 0 OR m.id < $2) ORDER BY m.id DESC LIMIT 60) x ORDER BY id`, [c.id, before])).rows;
    const last = rows.length ? Math.max(...rows.map((m) => Number(m.id))) : 0;
    if (last) await db.query(`INSERT INTO chat_reads (channel_id, user_id, last_read_id) VALUES ($1,$2,$3) ON CONFLICT (channel_id, user_id) DO UPDATE SET last_read_id=GREATEST(chat_reads.last_read_id, $3)`, [c.id, req.user.id, last]);
    res.json({ messages: rows, has_more: !after && rows.length === 60 });
  });
  router.post('/chat/channels/:id/messages', async (req, res) => {
    const s = ctx(req);
    const c = await channel(req, s, req.params.id);
    const d = parse(z.object({ body: z.string().trim().min(1, 'Escreva a mensagem').max(4000), reply_to: z.coerce.number().int().positive().optional().nullable() }), req.body);
    const recent = (await db.query("SELECT count(*)::int AS n FROM chat_messages WHERE user_id=$1 AND created_at > now() - interval '1 minute'", [req.user.id])).rows[0].n;
    if (recent >= 40) throw new HttpError(429, 'Muitas mensagens seguidas. Aguarde um pouco.');
    if (d.reply_to && !(await db.query('SELECT 1 FROM chat_messages WHERE id=$1 AND channel_id=$2', [d.reply_to, c.id])).rowCount) throw new HttpError(400, 'Mensagem respondida não encontrada');
    const m = (await db.query('INSERT INTO chat_messages (channel_id, user_id, body, reply_to) VALUES ($1,$2,$3,$4) RETURNING id', [c.id, req.user.id, d.body, d.reply_to || null])).rows[0];
    await db.query(`INSERT INTO chat_reads (channel_id, user_id, last_read_id) VALUES ($1,$2,$3) ON CONFLICT (channel_id, user_id) DO UPDATE SET last_read_id=GREATEST(chat_reads.last_read_id, $3)`, [c.id, req.user.id, m.id]);
    res.status(201).json((await db.query(`${msgSql} WHERE m.id=$1`, [m.id])).rows[0]);
  });
  router.put('/chat/messages/:id', async (req, res) => {
    const s = ctx(req);
    const m = (await db.query('SELECT * FROM chat_messages WHERE id=$1 AND deleted_at IS NULL', [req.params.id])).rows[0];
    if (!m) throw new HttpError(404, 'Mensagem não encontrada');
    await channel(req, s, m.channel_id);
    if (Number(m.user_id) !== req.user.id) throw new HttpError(403, 'Só quem escreveu pode editar');
    if (Date.now() - new Date(m.created_at) > EDIT_MINUTES * 60000) throw new HttpError(400, `Só dá para editar nos primeiros ${EDIT_MINUTES} minutos`);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(4000) }), req.body);
    await db.query('UPDATE chat_messages SET body=$2, edited_at=now() WHERE id=$1', [m.id, body]);
    res.json({ ok: true });
  });
  router.delete('/chat/messages/:id', async (req, res) => {
    const s = ctx(req);
    const m = (await db.query('SELECT * FROM chat_messages WHERE id=$1 AND deleted_at IS NULL', [req.params.id])).rows[0];
    if (!m) throw new HttpError(404, 'Mensagem não encontrada');
    await channel(req, s, m.channel_id);
    if (Number(m.user_id) !== req.user.id && !s.canManage) throw new HttpError(403, 'Só quem escreveu (ou quem administra a equipe) pode apagar');
    await db.query('UPDATE chat_messages SET deleted_at=now() WHERE id=$1', [m.id]);
    if (Number(m.user_id) !== req.user.id) await audit({ req, companyId: s.companyId, action: 'chat.message_removed', entity: 'chat_messages', entityId: m.id });
    res.json({ ok: true });
  });
  router.post('/chat/channels/:id/mute', async (req, res) => {
    const s = ctx(req);
    const c = await channel(req, s, req.params.id);
    const { muted } = parse(z.object({ muted: z.boolean() }), req.body);
    await db.query('INSERT INTO chat_reads (channel_id, user_id, muted) VALUES ($1,$2,$3) ON CONFLICT (channel_id, user_id) DO UPDATE SET muted=$3', [c.id, req.user.id, muted]);
    res.json({ ok: true });
  });
};
