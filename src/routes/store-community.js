// Sugestoes de melhoria (com votos e resposta da equipe) e progresso dos treinamentos.
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');

const AREAS = { geral: 'Geral', pdv: 'PDV', produtos: 'Produtos e estoque', financeiro: 'Financeiro e contas', relatorios: 'Relatórios', clientes: 'Clientes e crediário', fiscal: 'Nota fiscal', dp: 'Departamento pessoal e ponto', app: 'Celular / aplicativo', outro: 'Outro' };
const PUBLIC = ['planned', 'doing', 'done'];
const STATUS = { new: 'Recebida', review: 'Em avaliação', planned: 'Planejada', doing: 'Em desenvolvimento', done: 'Disponível', declined: 'Não planejada' };

function storeRoutes(router, { cid }) {
  router.get('/suggestions', async (req, res) => {
    const mine = (await db.query(`SELECT s.*, u.name AS author, EXISTS (SELECT 1 FROM suggestion_votes v WHERE v.suggestion_id=s.id AND v.user_id=$2) AS voted
      FROM suggestions s LEFT JOIN users u ON u.id=s.user_id WHERE s.company_id=$1 ORDER BY s.created_at DESC LIMIT 200`, [cid(req), req.user.id])).rows;
    const roadmap = (await db.query(`SELECT s.id, s.title, s.body, s.area, s.status, s.admin_reply, s.votes, s.created_at, s.updated_at, (s.company_id=$1) AS mine,
        EXISTS (SELECT 1 FROM suggestion_votes v WHERE v.suggestion_id=s.id AND v.user_id=$2) AS voted
      FROM suggestions s WHERE s.status = ANY($3) ORDER BY (s.status='done'), s.votes DESC, s.updated_at DESC LIMIT 200`, [cid(req), req.user.id, PUBLIC])).rows;
    res.json({ mine, roadmap, areas: AREAS, statuses: STATUS });
  });
  router.post('/suggestions', async (req, res) => {
    const d = parse(z.object({ title: z.string().trim().min(5, 'Escreva um título com pelo menos 5 letras').max(120), body: z.string().trim().min(10, 'Conte um pouco mais (pelo menos 10 letras)').max(3000), area: z.enum(Object.keys(AREAS)).default('geral') }), req.body);
    const recent = (await db.query("SELECT count(*)::int AS n FROM suggestions WHERE user_id=$1 AND created_at > now() - interval '1 day'", [req.user.id])).rows[0].n;
    if (recent >= 10) throw new HttpError(429, 'Você já enviou muitas sugestões hoje. Obrigado! Tente de novo amanhã.');
    const s = (await db.query('INSERT INTO suggestions (company_id, user_id, title, body, area) VALUES ($1,$2,$3,$4,$5) RETURNING *', [cid(req), req.user.id, d.title, d.body, d.area])).rows[0];
    await db.query("INSERT INTO notifications (kind, title, body) VALUES ('suggestion', $1, $2)", [`Nova sugestão: ${d.title}`, `${req.company.trade_name} · ${AREAS[d.area]}`]);
    await audit({ req, action: 'suggestion.created', entity: 'suggestions', entityId: s.id });
    res.status(201).json(s);
  });
  router.post('/suggestions/:id/vote', async (req, res) => {
    const s = (await db.query('SELECT id, status, company_id FROM suggestions WHERE id=$1', [req.params.id])).rows[0];
    if (!s || (!PUBLIC.includes(s.status) && String(s.company_id) !== String(cid(req)))) throw new HttpError(404, 'Sugestão não encontrada');
    const r = await db.tx(async (c) => {
      const del = await c.query('DELETE FROM suggestion_votes WHERE suggestion_id=$1 AND user_id=$2', [s.id, req.user.id]);
      if (!del.rowCount) await c.query('INSERT INTO suggestion_votes (suggestion_id, company_id, user_id) VALUES ($1,$2,$3)', [s.id, cid(req), req.user.id]);
      const v = (await c.query('UPDATE suggestions SET votes=(SELECT count(*) FROM suggestion_votes WHERE suggestion_id=$1) WHERE id=$1 RETURNING votes', [s.id])).rows[0].votes;
      return { voted: !del.rowCount, votes: v };
    });
    res.json(r);
  });

  // Novidades do sistema
  router.get('/changelog', async (req, res) => {
    const seen = (await db.query('SELECT changelog_seen_at FROM users WHERE id=$1', [req.user.id])).rows[0]?.changelog_seen_at;
    const rows = (await db.query('SELECT id, title, body, area, votes, suggestion_id IS NOT NULL AS from_suggestion, published_at FROM changelog ORDER BY published_at DESC LIMIT 100')).rows;
    res.json({ rows: rows.map((r) => ({ ...r, unread: !seen || new Date(r.published_at) > new Date(seen) })), unread: rows.filter((r) => !seen || new Date(r.published_at) > new Date(seen)).length, areas: AREAS });
  });
  router.post('/changelog/seen', async (req, res) => {
    await db.query('UPDATE users SET changelog_seen_at=now() WHERE id=$1', [req.user.id]);
    await db.query("UPDATE notifications SET read_at=now() WHERE company_id=$1 AND kind='changelog' AND read_at IS NULL AND (user_id IS NULL OR user_id=$2)", [cid(req), req.user.id]);
    res.json({ ok: true });
  });

  // Treinamentos
  router.get('/training/progress', async (req, res) => {
    res.json((await db.query('SELECT lesson, done_at FROM training_progress WHERE user_id=$1 ORDER BY done_at', [req.user.id])).rows);
  });
  router.post('/training/progress', async (req, res) => {
    const d = parse(z.object({ lesson: z.string().regex(/^[a-z0-9-]{2,40}$/), done: z.boolean() }), req.body);
    if (d.done) await db.query('INSERT INTO training_progress (user_id, company_id, lesson) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.user.id, cid(req), d.lesson]);
    else await db.query('DELETE FROM training_progress WHERE user_id=$1 AND lesson=$2', [req.user.id, d.lesson]);
    res.json({ ok: true });
  });
}

function masterRoutes(router) {
  router.get('/suggestions', async (req, res) => {
    const rows = (await db.query(`SELECT s.*, c.trade_name AS company, u.name AS author, u.email AS author_email FROM suggestions s LEFT JOIN companies c ON c.id=s.company_id
      LEFT JOIN users u ON u.id=s.user_id WHERE ($1::text IS NULL OR s.status=$1) ORDER BY s.created_at DESC LIMIT 1000`, [req.query.status || null])).rows;
    res.json({ rows, areas: AREAS, statuses: STATUS });
  });
  router.put('/suggestions/:id', async (req, res) => {
    const d = parse(z.object({ status: z.enum(Object.keys(STATUS)), admin_reply: z.string().trim().max(2000).optional().nullable(), notify: z.boolean().default(true) }), req.body);
    const s = (await db.query('UPDATE suggestions SET status=$2, admin_reply=$3, updated_at=now() WHERE id=$1 RETURNING *', [req.params.id, d.status, d.admin_reply || null])).rows[0];
    if (!s) throw new HttpError(404, 'Sugestão não encontrada');
    await audit({ req, action: 'suggestion.updated', entity: 'suggestions', entityId: s.id, data: { status: d.status } });
    // Sugestao que virou "Disponivel" entra automaticamente nas Novidades e todas as lojas sao avisadas
    if (d.status === 'done') await require('./master-pro').publishChangelog({ title: s.title, body: d.admin_reply || `Pedido pelos clientes: ${s.body.slice(0, 600)}`, area: s.area, suggestionId: s.id, votes: s.votes, userId: req.user.id });
    if (d.notify && s.company_id) {
      await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'suggestion',$2,$3)", [s.company_id, `Sua sugestão: ${STATUS[d.status]}`, `"${s.title}"${d.admin_reply ? ` — ${d.admin_reply}` : ''}`]);
      const u = (await db.query('SELECT email FROM users WHERE id=$1 AND status=$2', [s.user_id, 'active'])).rows[0];
      if (u) await sendMail({ to: u.email, subject: `[ARCA] Sua sugestão: ${STATUS[d.status]}`, text: `Sua sugestão "${s.title}" foi atualizada para: ${STATUS[d.status]}.${d.admin_reply ? `\n\nResposta da equipe: ${d.admin_reply}` : ''}\n\nObrigado por ajudar a melhorar o ARCA!` });
    }
    res.json(s);
  });
}

module.exports = { storeRoutes, masterRoutes, AREAS, STATUS };
