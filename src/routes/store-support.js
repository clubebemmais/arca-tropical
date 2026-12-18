// Loja: chamados de suporte e comunicados da plataforma
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const { audit } = require('../lib/audit');

module.exports = function register(router, { cid }) {
  router.get('/support/tickets', async (req, res) => {
    res.json((await db.query(`SELECT t.*, u.name AS opened_by_name, (SELECT count(*) FROM support_messages m WHERE m.ticket_id=t.id) AS messages
      FROM support_tickets t LEFT JOIN users u ON u.id=t.opened_by WHERE t.company_id=$1 ORDER BY t.updated_at DESC LIMIT 300`, [cid(req)])).rows);
  });
  router.get('/support/tickets/:id', async (req, res) => {
    const t = (await db.query('SELECT * FROM support_tickets WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!t) throw new HttpError(404, 'Chamado não encontrado');
    t.messages = (await db.query(`SELECT m.id, m.body, m.from_admin, m.created_at, CASE WHEN m.from_admin THEN 'Suporte ARCA' ELSE u.name END AS author
      FROM support_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.ticket_id=$1 ORDER BY m.id`, [t.id])).rows;
    await db.query("UPDATE notifications SET read_at=now() WHERE company_id=$1 AND kind='support_reply' AND title LIKE $2 AND read_at IS NULL", [cid(req), `%#${t.id}`]);
    res.json(t);
  });
  router.post('/support/tickets', async (req, res) => {
    const d = parse(z.object({ subject: z.string().trim().min(4).max(150), category: z.enum(['duvida', 'problema', 'financeiro', 'sugestao', 'outro']).optional(),
      priority: z.enum(['baixa', 'normal', 'alta', 'urgente']).optional(), body: z.string().trim().min(5).max(5000) }), req.body);
    const open = (await db.query("SELECT count(*) AS n FROM support_tickets WHERE company_id=$1 AND status <> 'closed'", [cid(req)])).rows[0].n;
    if (open >= 20) throw new HttpError(429, 'Muitos chamados em aberto. Aguarde as respostas ou feche os resolvidos.');
    const t = await db.tx(async (c) => {
      const sla = await require('./master-pro').slaHours();
      const t = (await c.query('INSERT INTO support_tickets (company_id, opened_by, subject, category, priority, due_at) VALUES ($1,$2,$3,$4,$5, now() + make_interval(secs => $6::numeric * 3600)) RETURNING *',
        [cid(req), req.user.id, d.subject, d.category || 'duvida', d.priority || 'normal', sla[d.priority || 'normal']])).rows[0];
      await c.query('INSERT INTO support_messages (ticket_id, company_id, author_id, body) VALUES ($1,$2,$3,$4)', [t.id, cid(req), req.user.id, d.body]);
      await c.query("INSERT INTO notifications (kind, title, body) VALUES ('ticket', $1, $2)", [`Chamado #${t.id} – ${req.company.trade_name}: ${d.subject}`, d.body.slice(0, 500)]);
      return t;
    });
    await audit({ req, action: 'ticket.opened', entity: 'support_tickets', entityId: t.id });
    res.status(201).json(t);
  });
  router.post('/support/tickets/:id/messages', async (req, res) => {
    const d = parse(z.object({ body: z.string().trim().min(1).max(5000) }), req.body);
    const t = (await db.query('SELECT * FROM support_tickets WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!t) throw new HttpError(404, 'Chamado não encontrado');
    await db.query('INSERT INTO support_messages (ticket_id, company_id, author_id, body) VALUES ($1,$2,$3,$4)', [t.id, cid(req), req.user.id, d.body]);
    await db.query("UPDATE support_tickets SET status='open', updated_at=now(), closed_at=NULL WHERE id=$1", [t.id]);
    await db.query("INSERT INTO notifications (kind, title, body) VALUES ('ticket', $1, $2)", [`Nova mensagem no chamado #${t.id} – ${req.company.trade_name}`, d.body.slice(0, 500)]);
    res.json({ ok: true });
  });
  router.post('/support/tickets/:id/close', async (req, res) => {
    const r = await db.query("UPDATE support_tickets SET status='closed', closed_at=now(), updated_at=now() WHERE id=$1 AND company_id=$2", [req.params.id, cid(req)]);
    if (!r.rowCount) throw new HttpError(404, 'Chamado não encontrado');
    res.json({ ok: true });
  });

  router.get('/announcements', async (req, res) => {
    const planId = req.company.subscription_id ? (await db.query('SELECT plan_id FROM subscriptions WHERE id=$1', [req.company.subscription_id])).rows[0]?.plan_id : null;
    res.json((await db.query(`SELECT id, title, body, level, link_url, starts_at FROM announcements
      WHERE active AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) AND (cardinality(plan_ids)=0 OR $1::bigint = ANY(plan_ids))
      ORDER BY starts_at DESC LIMIT 5`, [planId])).rows);
  });
};
