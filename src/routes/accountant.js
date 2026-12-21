// Portal do contador: so enxerga as lojas que concederam acesso, e somente o que cada loja liberou.
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');
const { requireAuth, requireRole } = require('../middleware/auth');
const acc = require('../services/accounting');

const router = express.Router();
router.use(requireAuth(), requireRole('accountant'));
router.use(async (req, _res, next) => {
  const r = (await db.query("SELECT * FROM resellers WHERE id=$1 AND kind='accountant'", [req.user.reseller_id])).rows[0];
  if (!r || r.status !== 'active') throw new HttpError(403, 'Cadastro de contador inativo. Fale com o suporte.');
  req.accountant = r;
  next();
});
const aid = (req) => req.accountant.id;
const opt = z.string().trim().max(500).optional().nullable();

async function linkOf(req, perm) {
  const l = (await db.query(`SELECT l.*, c.trade_name, c.legal_name, c.cnpj, c.status AS company_status FROM accountant_links l JOIN companies c ON c.id=l.company_id
    WHERE l.accountant_id=$1 AND l.company_id=$2 AND l.status='active'`, [aid(req), Number(req.params.cid) || 0])).rows[0];
  if (!l) throw new HttpError(404, 'Cliente não encontrado ou acesso retirado pela loja');
  l.perms = { ...acc.DEFAULT_PERMS, ...l.perms };
  if (perm && !l.perms[perm]) throw new HttpError(403, 'A loja não liberou este acesso para você');
  return l;
}
async function notifyStore(companyId, title, body) {
  await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'accounting',$2,$3)", [companyId, title, body]);
  const owner = (await db.query("SELECT email FROM users WHERE company_id=$1 AND role='owner' AND status='active' ORDER BY id LIMIT 1", [companyId])).rows[0];
  if (owner) await sendMail({ to: owner.email, subject: `[ARCA] ${title}`, text: `${body}\n\nVeja em Contabilidade, no painel da sua loja.` });
}

router.get('/me', async (req, res) => {
  const base = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const a = req.accountant;
  res.json({ accountant: { id: a.id, full_name: a.full_name, firm_name: a.firm_name, crc: a.crc, document: a.document, email: a.email, phone: a.phone, whatsapp: a.whatsapp, city: a.city, pix_key: a.pix_key, bank_info: a.bank_info, code: a.code },
    referral_link: `${base}/#/cadastro?ref=${a.code}`, categories: acc.CATEGORIES, guides: acc.GUIDES });
});
router.put('/me', async (req, res) => {
  const d = parse(z.object({ firm_name: opt, crc: opt, phone: opt, whatsapp: opt, pix_key: opt, bank_info: opt }), req.body);
  await db.query('UPDATE resellers SET firm_name=$2, crc=$3, phone=$4, whatsapp=$5, pix_key=$6, bank_info=$7 WHERE id=$1', [aid(req), d.firm_name, d.crc, d.phone, d.whatsapp, d.pix_key, d.bank_info]);
  await audit({ req, action: 'accountant.self_updated', entity: 'resellers', entityId: aid(req) });
  res.json({ ok: true });
});

router.get('/clients', async (req, res) => {
  const rows = (await db.query(`SELECT l.company_id, l.perms, l.source, l.created_at AS since, c.trade_name, c.legal_name, c.cnpj, c.tax_regime, c.city, c.state,
      COALESCE(c.owner_name,'') AS owner_name, COALESCE(c.owner_whatsapp, c.whatsapp, c.owner_phone, c.phone) AS phone, COALESCE(c.owner_email, c.email) AS email,
      (SELECT COALESCE(sum(total - returned_total),0) FROM sales s WHERE s.company_id=c.id AND s.status='completed' AND s.created_at >= date_trunc('month', now())) AS month_revenue,
      (SELECT COALESCE(sum(total - returned_total),0) FROM sales s WHERE s.company_id=c.id AND s.status='completed' AND s.created_at >= date_trunc('month', now()) - interval '1 month' AND s.created_at < date_trunc('month', now())) AS last_month_revenue,
      (SELECT count(*)::int FROM acc_documents d WHERE d.company_id=c.id AND d.accountant_id=l.accountant_id AND d.direction='to_accountant' AND d.status='new') AS new_docs,
      (SELECT count(*)::int FROM acc_requests r WHERE r.company_id=c.id AND r.accountant_id=l.accountant_id AND r.status='answered') AS answered,
      (SELECT count(*)::int FROM acc_requests r WHERE r.company_id=c.id AND r.accountant_id=l.accountant_id AND r.status='open') AS open_requests,
      (SELECT count(*)::int FROM acc_documents d WHERE d.company_id=c.id AND d.accountant_id=l.accountant_id AND d.direction='to_store' AND d.category = ANY($2) AND d.status IN ('new','seen') AND d.due_date < CURRENT_DATE) AS late_guides,
      (SELECT count(*)::int FROM users u WHERE u.company_id=c.id AND u.status='active') AS staff
    FROM accountant_links l JOIN companies c ON c.id=l.company_id WHERE l.accountant_id=$1 AND l.status='active' ORDER BY c.trade_name`, [aid(req), acc.GUIDES])).rows;
  rows.forEach((r) => { r.perms = { ...acc.DEFAULT_PERMS, ...r.perms }; });
  const inbox = (await db.query(`SELECT 'doc' AS kind, d.id, d.company_id, c.trade_name, d.title, d.created_at AS at FROM acc_documents d JOIN companies c ON c.id=d.company_id
      JOIN accountant_links l ON l.company_id=d.company_id AND l.accountant_id=$1 AND l.status='active'
      WHERE d.accountant_id=$1 AND d.direction='to_accountant' AND d.status='new'
    UNION ALL SELECT 'answer', r.id, r.company_id, c.trade_name, r.title, r.updated_at FROM acc_requests r JOIN companies c ON c.id=r.company_id
      JOIN accountant_links l ON l.company_id=r.company_id AND l.accountant_id=$1 AND l.status='active'
      WHERE r.accountant_id=$1 AND r.status='answered'
    ORDER BY at DESC LIMIT 30`, [aid(req)])).rows;
  res.json({ clients: rows, inbox });
});

router.get('/clients/:cid', async (req, res) => {
  const l = await linkOf(req);
  const co = (await db.query(`SELECT id, trade_name, legal_name, cnpj, state_registration, city_registration, tax_regime, cnae, phone, whatsapp, email, zip, street, number, complement, district, city, state,
      owner_name, owner_phone, owner_whatsapp, owner_email FROM companies WHERE id=$1`, [l.company_id])).rows[0];
  res.json({ company: co, perms: l.perms, since: l.created_at, source: l.source });
});
router.get('/clients/:cid/closing', async (req, res) => {
  const l = await linkOf(req, 'closing');
  res.json(await acc.closing(l.company_id, req.query.month));
});
router.get('/clients/:cid/closing.xlsx', async (req, res) => {
  const l = await linkOf(req, 'closing');
  const { wb, data } = await acc.closingWorkbook(l.company_id, req.query.month);
  await audit({ req, companyId: l.company_id, action: 'accountant.closing_export', entity: 'companies', entityId: l.company_id, data: { month: data.month } });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="fechamento-${data.month}-${l.company_id}.xlsx"`);
  await wb.xlsx.write(res); res.end();
});
router.get('/clients/:cid/hr', async (req, res) => {
  const l = await linkOf(req, 'hr');
  res.json({ ...(await acc.hrSummary(l.company_id, req.query.month, { salary: !!l.perms.hr_salary })), salary_visible: !!l.perms.hr_salary });
});
router.get('/clients/:cid/timesheet.xlsx', async (req, res) => {
  const l = await linkOf(req, 'hr');
  const month = acc.monthOf(req.query.month);
  const wb = await require('./hr').timesheetWorkbook(l.company_id, month);
  await audit({ req, companyId: l.company_id, action: 'accountant.timesheet_export', entity: 'companies', entityId: l.company_id, data: { month } });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="folha-de-ponto-${month}-${l.company_id}.xlsx"`);
  await wb.xlsx.write(res); res.end();
});

// ---------- Documentos ----------
router.get('/clients/:cid/documents', async (req, res) => {
  const l = await linkOf(req, 'documents');
  res.json(await acc.listDocuments(l.company_id, aid(req)));
});
router.post('/clients/:cid/documents', express.raw({ type: '*/*', limit: '10mb' }), async (req, res) => {
  const l = await linkOf(req, 'documents');
  const doc = await acc.saveDocument({ companyId: l.company_id, accountantId: aid(req), direction: 'to_store', meta: req.query, buf: req.body, mime: req.get('content-type'), userId: req.user.id });
  await audit({ req, companyId: l.company_id, action: 'accountant.document_sent', entity: 'acc_documents', entityId: doc.id, data: { category: doc.category, size: doc.size } });
  await notifyStore(l.company_id, `Novo documento do contador: ${doc.title}`, `${req.accountant.firm_name || req.accountant.full_name} enviou "${doc.title}"${doc.due_date ? `, vencimento ${doc.due_date.split('-').reverse().join('/')}` : ''}${doc.amount ? `, valor R$ ${Number(doc.amount).toFixed(2).replace('.', ',')}` : ''}.`);
  res.status(201).json(doc);
});
router.get('/clients/:cid/documents/:id/file', async (req, res) => {
  const l = await linkOf(req, 'documents');
  const d = await acc.sendFile(res, l.company_id, Number(req.params.id) || 0, 'AND accountant_id=$3', [aid(req)]);
  if (d.direction === 'to_accountant' && d.status === 'new') await db.query("UPDATE acc_documents SET status='seen', seen_at=now() WHERE id=$1", [d.id]);
});
router.post('/clients/:cid/documents/:id/archive', async (req, res) => {
  const l = await linkOf(req, 'documents');
  const r = await db.query("UPDATE acc_documents SET status='archived' WHERE id=$1 AND company_id=$2 AND accountant_id=$3 RETURNING id", [req.params.id, l.company_id, aid(req)]);
  if (!r.rowCount) throw new HttpError(404, 'Documento não encontrado');
  res.json({ ok: true });
});

// ---------- Pendencias ----------
router.get('/clients/:cid/requests', async (req, res) => {
  const l = await linkOf(req);
  res.json(await acc.listRequests(l.company_id, aid(req)));
});
router.post('/clients/:cid/requests', async (req, res) => {
  const l = await linkOf(req);
  const d = parse(z.object({ title: z.string().trim().min(3).max(160), body: z.string().trim().min(2).max(4000), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')) }), req.body);
  const r = await db.tx(async (c) => {
    const r = (await c.query(`INSERT INTO acc_requests (company_id, accountant_id, opened_by_side, title, due_date, created_by) VALUES ($1,$2,'accountant',$3,$4,$5) RETURNING *`,
      [l.company_id, aid(req), d.title, d.due_date || null, req.user.id])).rows[0];
    await c.query("INSERT INTO acc_messages (request_id, company_id, side, author_id, author_name, body) VALUES ($1,$2,'accountant',$3,$4,$5)", [r.id, l.company_id, req.user.id, req.user.name, d.body]);
    return r;
  });
  await audit({ req, companyId: l.company_id, action: 'accountant.request_opened', entity: 'acc_requests', entityId: r.id });
  await notifyStore(l.company_id, `Pendência do contador: ${d.title}`, `${req.accountant.firm_name || req.accountant.full_name} pediu: ${d.body}${d.due_date ? `\nPrazo: ${d.due_date.split('-').reverse().join('/')}` : ''}`);
  res.status(201).json(r);
});
async function myRequest(req) {
  const r = (await db.query(`SELECT r.* FROM acc_requests r JOIN accountant_links l ON l.company_id=r.company_id AND l.accountant_id=r.accountant_id AND l.status='active'
    WHERE r.id=$1 AND r.accountant_id=$2`, [Number(req.params.id) || 0, aid(req)])).rows[0];
  if (!r) throw new HttpError(404, 'Pendência não encontrada');
  return r;
}
router.post('/requests/:id/messages', async (req, res) => {
  const r = await myRequest(req);
  const d = parse(z.object({ body: z.string().trim().min(1).max(4000), document_id: z.coerce.number().int().optional().nullable() }), req.body);
  if (d.document_id && !(await db.query('SELECT 1 FROM acc_documents WHERE id=$1 AND company_id=$2 AND accountant_id=$3', [d.document_id, r.company_id, aid(req)])).rows.length) throw new HttpError(400, 'Documento inválido');
  await db.query("INSERT INTO acc_messages (request_id, company_id, side, author_id, author_name, body, document_id) VALUES ($1,$2,'accountant',$3,$4,$5,$6)", [r.id, r.company_id, req.user.id, req.user.name, d.body, d.document_id || null]);
  await db.query("UPDATE acc_requests SET status=CASE WHEN status IN ('done','cancelled') THEN status ELSE 'open' END, updated_at=now() WHERE id=$1", [r.id]);
  await notifyStore(r.company_id, `Contador respondeu: ${r.title}`, d.body);
  res.status(201).json({ ok: true });
});
router.post('/requests/:id/status', async (req, res) => {
  const r = await myRequest(req);
  const { status } = parse(z.object({ status: z.enum(['open', 'done', 'cancelled']) }), req.body);
  await db.query('UPDATE acc_requests SET status=$2, updated_at=now() WHERE id=$1', [r.id, status]);
  await audit({ req, companyId: r.company_id, action: 'accountant.request_' + status, entity: 'acc_requests', entityId: r.id });
  res.json({ ok: true });
});

module.exports = router;
