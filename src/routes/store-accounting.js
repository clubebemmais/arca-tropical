// Loja: "Contabilidade" - convidar o contador, definir o que ele ve, trocar documentos e responder pendencias.
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');
const { hasPermission } = require('../middleware/auth');
const acc = require('../services/accounting');

const permsSchema = z.object({ closing: z.boolean(), documents: z.boolean(), hr: z.boolean(), hr_salary: z.boolean() });

module.exports = function storeAccounting(router, { cid }) {
  const canUse = (req) => ['owner', 'manager', 'finance'].includes(req.user.role) || hasPermission(req.user, 'finance.view');
  const need = (req) => { if (!canUse(req)) throw new HttpError(403, 'Acesso restrito ao proprietário, gerente ou financeiro'); };
  const ownerOnly = (req) => { if (req.user.role !== 'owner') throw new HttpError(403, 'Somente o proprietário pode dar ou retirar o acesso do contador'); };
  const activeLinks = async (companyId) => (await db.query(`SELECT l.id, l.accountant_id, l.perms, l.source, l.created_at, a.full_name, a.firm_name, a.crc, a.email, a.whatsapp, a.phone
    FROM accountant_links l JOIN resellers a ON a.id=l.accountant_id WHERE l.company_id=$1 AND l.status='active' ORDER BY l.id`, [companyId])).rows
    .map((l) => ({ ...l, perms: { ...acc.DEFAULT_PERMS, ...l.perms } }));
  const linkFor = async (req, accountantId) => {
    const links = await activeLinks(cid(req));
    if (!links.length) throw new HttpError(400, 'Convide o seu contador primeiro');
    const l = accountantId ? links.find((x) => String(x.accountant_id) === String(accountantId)) : links[0];
    if (!l) throw new HttpError(400, 'Contador não vinculado a esta loja');
    return l;
  };
  const notifyAccountant = async (accountantId, subject, text) => {
    const u = (await db.query("SELECT email FROM users WHERE reseller_id=$1 AND role='accountant' AND status='active' ORDER BY id LIMIT 1", [accountantId])).rows[0];
    if (u) await sendMail({ to: u.email, subject: `[ARCA] ${subject}`, text: `${text}\n\nVeja no Portal do contador.` });
  };

  router.get('/accounting', async (req, res) => {
    need(req);
    res.json({ links: await activeLinks(cid(req)), documents: await acc.listDocuments(cid(req)), requests: await acc.listRequests(cid(req)),
      categories: acc.CATEGORIES, guides: acc.GUIDES, can_manage: req.user.role === 'owner' });
  });

  router.post('/accounting/invite', async (req, res) => {
    ownerOnly(req);
    const d = parse(z.object({ contact: z.string().trim().min(3).max(160), perms: permsSchema.optional() }), req.body);
    const key = d.contact.toLowerCase();
    const a = (await db.query(`SELECT r.* FROM resellers r WHERE r.kind='accountant' AND r.status='active' AND (lower(r.email)=$1 OR upper(r.code)=upper($1)
        OR r.id IN (SELECT reseller_id FROM users WHERE lower(email)=$1 AND role='accountant')) LIMIT 1`, [key])).rows[0];
    if (!a) {
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(key)) {
        const base = (process.env.APP_URL || 'https://arcasistemas.online').replace(/\/$/, '');
        await sendMail({ to: key, subject: `${req.company.trade_name} convidou você para o Portal do contador ARCA`,
          text: `Olá!\n\n${req.company.trade_name} usa o ARCA TROPICAL SISTEMAS PRO e quer compartilhar com você o fechamento do mês, documentos e a folha de ponto.\n\nCadastre-se gratuitamente como contador parceiro em ${base}/seja-contador. Depois da aprovação, a loja libera o seu acesso.\n\nEquipe ARCA TROPICAL SISTEMAS PRO` });
        await audit({ req, action: 'accounting.invite_email', entity: 'companies', entityId: cid(req), data: { email: key } });
        return res.status(202).json({ invited: true, message: 'Esse contador ainda não tem cadastro no ARCA. Enviamos um convite por e-mail para ele se cadastrar; depois da aprovação, convide de novo.' });
      }
      throw new HttpError(404, 'Contador não encontrado. Confira o e-mail ou o código do contador.');
    }
    const perms = { ...acc.DEFAULT_PERMS, ...(d.perms || {}) };
    const l = (await db.query(`INSERT INTO accountant_links (accountant_id, company_id, perms, created_by) VALUES ($1,$2,$3,$4)
      ON CONFLICT (accountant_id, company_id) WHERE status='active' DO NOTHING RETURNING id`, [a.id, cid(req), JSON.stringify(perms), req.user.id])).rows[0];
    if (!l) throw new HttpError(409, 'Este contador já tem acesso à loja');
    await audit({ req, action: 'accounting.access_granted', entity: 'accountant_links', entityId: l.id, data: { accountant_id: a.id, perms } });
    await notifyAccountant(a.id, `${req.company.trade_name} liberou o acesso para você`, `A loja ${req.company.trade_name} adicionou você como contador no ARCA.`);
    res.status(201).json({ id: l.id, accountant: { full_name: a.full_name, firm_name: a.firm_name } });
  });
  router.put('/accounting/links/:id', async (req, res) => {
    ownerOnly(req);
    const perms = parse(permsSchema, req.body);
    const r = await db.query("UPDATE accountant_links SET perms=$3 WHERE id=$1 AND company_id=$2 AND status='active' RETURNING id", [req.params.id, cid(req), JSON.stringify(perms)]);
    if (!r.rowCount) throw new HttpError(404, 'Acesso não encontrado');
    await audit({ req, action: 'accounting.perms_changed', entity: 'accountant_links', entityId: req.params.id, data: perms });
    res.json({ ok: true });
  });
  router.post('/accounting/links/:id/revoke', async (req, res) => {
    ownerOnly(req);
    const r = await db.query("UPDATE accountant_links SET status='revoked', revoked_at=now(), revoked_by=$3 WHERE id=$1 AND company_id=$2 AND status='active' RETURNING accountant_id", [req.params.id, cid(req), req.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'Acesso não encontrado');
    await audit({ req, action: 'accounting.access_revoked', entity: 'accountant_links', entityId: req.params.id });
    await notifyAccountant(r.rows[0].accountant_id, `${req.company.trade_name} retirou o seu acesso`, `A loja ${req.company.trade_name} retirou o seu acesso no ARCA. Os documentos já trocados continuam guardados na loja.`);
    res.json({ ok: true });
  });

  // ---------- Documentos ----------
  router.post('/accounting/documents', express.raw({ type: '*/*', limit: '10mb' }), async (req, res) => {
    need(req);
    const l = await linkFor(req, req.query.accountant_id);
    const doc = await acc.saveDocument({ companyId: cid(req), accountantId: l.accountant_id, direction: 'to_accountant', meta: req.query, buf: req.body, mime: req.get('content-type'), userId: req.user.id });
    await audit({ req, action: 'accounting.document_sent', entity: 'acc_documents', entityId: doc.id, data: { category: doc.category, size: doc.size } });
    await notifyAccountant(l.accountant_id, `${req.company.trade_name} enviou: ${doc.title}`, `Novo documento de ${req.company.trade_name}: "${doc.title}" (${doc.file_name}).`);
    res.status(201).json(doc);
  });
  router.get('/accounting/documents/:id/file', async (req, res) => {
    need(req);
    const d = await acc.sendFile(res, cid(req), Number(req.params.id) || 0);
    if (d.direction === 'to_store' && d.status === 'new') await db.query("UPDATE acc_documents SET status='seen', seen_at=now() WHERE id=$1", [d.id]);
  });
  router.post('/accounting/documents/:id/paid', async (req, res) => {
    need(req);
    const r = await db.query(`UPDATE acc_documents SET status='paid', paid_at=now() WHERE id=$1 AND company_id=$2 AND direction='to_store' AND category = ANY($3) AND status <> 'paid' RETURNING id, accountant_id, title`,
      [req.params.id, cid(req), acc.GUIDES]);
    if (!r.rowCount) throw new HttpError(400, 'Só guias recebidas do contador podem ser marcadas como pagas');
    await audit({ req, action: 'accounting.guide_paid', entity: 'acc_documents', entityId: req.params.id });
    await notifyAccountant(r.rows[0].accountant_id, `${req.company.trade_name} pagou: ${r.rows[0].title}`, `A loja marcou a guia "${r.rows[0].title}" como paga.`);
    res.json({ ok: true });
  });

  // ---------- Pendencias ----------
  router.post('/accounting/requests', async (req, res) => {
    need(req);
    const d = parse(z.object({ title: z.string().trim().min(3).max(160), body: z.string().trim().min(2).max(4000), accountant_id: z.coerce.number().int().optional().nullable() }), req.body);
    const l = await linkFor(req, d.accountant_id);
    const r = await db.tx(async (c) => {
      const r = (await c.query(`INSERT INTO acc_requests (company_id, accountant_id, opened_by_side, title, status, created_by) VALUES ($1,$2,'store',$3,'answered',$4) RETURNING *`,
        [cid(req), l.accountant_id, d.title, req.user.id])).rows[0];
      await c.query("INSERT INTO acc_messages (request_id, company_id, side, author_id, author_name, body) VALUES ($1,$2,'store',$3,$4,$5)", [r.id, cid(req), req.user.id, req.user.name, d.body]);
      return r;
    });
    await notifyAccountant(l.accountant_id, `${req.company.trade_name}: ${d.title}`, d.body);
    res.status(201).json(r);
  });
  router.post('/accounting/requests/:id/messages', async (req, res) => {
    need(req);
    const d = parse(z.object({ body: z.string().trim().min(1).max(4000), document_id: z.coerce.number().int().optional().nullable() }), req.body);
    const r = (await db.query('SELECT * FROM acc_requests WHERE id=$1 AND company_id=$2', [req.params.id, cid(req)])).rows[0];
    if (!r) throw new HttpError(404, 'Pendência não encontrada');
    if (['done', 'cancelled'].includes(r.status)) throw new HttpError(400, 'Esta pendência já foi encerrada');
    if (d.document_id && !(await db.query('SELECT 1 FROM acc_documents WHERE id=$1 AND company_id=$2', [d.document_id, cid(req)])).rows.length) throw new HttpError(400, 'Documento inválido');
    await db.query("INSERT INTO acc_messages (request_id, company_id, side, author_id, author_name, body, document_id) VALUES ($1,$2,'store',$3,$4,$5,$6)", [r.id, cid(req), req.user.id, req.user.name, d.body, d.document_id || null]);
    await db.query("UPDATE acc_requests SET status='answered', updated_at=now() WHERE id=$1", [r.id]);
    await notifyAccountant(r.accountant_id, `${req.company.trade_name} respondeu: ${r.title}`, d.body);
    res.status(201).json({ ok: true });
  });
};
