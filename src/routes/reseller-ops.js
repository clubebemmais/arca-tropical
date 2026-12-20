// Revendedor: prospects (CRM com etapas e lembretes), campanhas com premios e ranking ao vivo, agenda de implantacao,
// avisos na hora (cliente novo, pagou, atrasou), nota fiscal no saque e informe anual de comissoes.
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { localDay } = require('../lib/day');

const opt = (n = 1000) => z.string().trim().max(n).optional().nullable().transform((v) => v || null);
const dt = z.string().max(40).optional().nullable().transform((v) => v || null).refine((v) => !v || !Number.isNaN(Date.parse(v)), 'Data inválida');
const STAGES = ['lead', 'contacted', 'demo', 'proposal', 'won', 'lost'];
const STAGE_LABEL = { lead: 'Novo contato', contacted: 'Conversando', demo: 'Demonstração', proposal: 'Proposta', won: 'Fechou', lost: 'Perdido' };
const d10 = (v) => (typeof v === 'string' ? v.slice(0, 10) : localDay(v));
const brl = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const shortName = (n) => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p.at(-1)[0]}.` : p[0]; };

/** Aviso para todos os usuarios do parceiro (sino e celular). */
async function notify(client, resellerId, title, body) {
  if (!resellerId) return;
  await (client || db).query(`INSERT INTO notifications (user_id, kind, title, body) SELECT u.id, 'reseller', $2, $3 FROM users u WHERE u.reseller_id=$1 AND u.status='active'`, [resellerId, String(title).slice(0, 200), body ? String(body).slice(0, 500) : null]);
}

/** Ranking de uma campanha (valores calculados agora). */
async function campaignRanking(cp) {
  const aud = cp.audience === 'all' ? '' : `AND r.kind='${cp.audience === 'accountant' ? 'accountant' : 'reseller'}'`;
  const metric = {
    new_signups: `(SELECT count(*) FROM reseller_clients rc JOIN companies co ON co.id=rc.company_id WHERE rc.reseller_id=r.id AND NOT co.is_demo AND rc.created_at >= $1::date AND rc.created_at < $2::date + 1)`,
    new_paying: `(SELECT count(*) FROM reseller_clients rc JOIN companies co ON co.id=rc.company_id WHERE rc.reseller_id=r.id AND NOT co.is_demo
        AND (SELECT min(sp.paid_at) FROM subscription_payments sp WHERE sp.company_id=rc.company_id AND sp.status='confirmed') >= $1::date
        AND (SELECT min(sp.paid_at) FROM subscription_payments sp WHERE sp.company_id=rc.company_id AND sp.status='confirmed') < $2::date + 1)`,
    revenue: `(SELECT COALESCE(sum(COALESCE(sp.commission_base, sp.amount)),0) FROM subscription_payments sp JOIN reseller_clients rc ON rc.company_id=sp.company_id
        WHERE rc.reseller_id=r.id AND sp.status='confirmed' AND sp.kind IN ('subscription','split') AND sp.paid_at >= $1::date AND sp.paid_at < $2::date + 1)`,
  }[cp.metric];
  const rows = (await db.query(`SELECT r.id, r.full_name, ${metric}::numeric AS score FROM resellers r WHERE r.status='active' ${aud} ORDER BY score DESC, r.id LIMIT 200`, [cp.starts_on, cp.ends_on])).rows
    .map((r) => ({ id: Number(r.id), name: r.full_name, score: Number(r.score) })).filter((r) => r.score > 0);
  return rows.map((r, i) => ({ ...r, position: i + 1, reached: Number(cp.min_target) ? r.score >= Number(cp.min_target) : true }));
}

function sniff(buf) {
  if (buf.slice(0, 4).toString() === '%PDF') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  const head = buf.slice(0, 200).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (head.startsWith('<?xml') || head.startsWith('<')) return 'application/xml';
  return null;
}
const EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'application/xml': 'xml' };

function resellerRoutes(router, { rid }) {
  // ================= R1 PROSPECTS =================
  router.get('/prospects', async (req, res) => {
    const rows = (await db.query(`SELECT p.*, co.trade_name AS company FROM reseller_prospects p LEFT JOIN companies co ON co.id=p.company_id WHERE p.reseller_id=$1
      ORDER BY (p.stage IN ('won','lost')), p.next_action_at ASC NULLS LAST, p.updated_at DESC LIMIT 1000`, [rid(req)])).rows;
    res.json({ rows, stages: STAGES.map((k) => ({ key: k, label: STAGE_LABEL[k] })) });
  });
  const pSchema = z.object({ name: z.string().trim().min(2).max(160), contact_name: opt(120), phone: opt(40), email: z.string().trim().email().max(160).optional().nullable().or(z.literal('')).transform((v) => v || null),
    city: opt(80), segment: opt(80), next_action: opt(200), next_action_at: dt, notes: opt(4000) });
  const own = async (req) => {
    const p = (await db.query('SELECT * FROM reseller_prospects WHERE id=$1 AND reseller_id=$2', [req.params.id, rid(req)])).rows[0];
    if (!p) throw new HttpError(404, 'Contato não encontrado');
    return p;
  };
  router.post('/prospects', async (req, res) => {
    const d = parse(pSchema.extend({ stage: z.enum(STAGES).default('lead') }), req.body);
    const n = (await db.query('SELECT count(*)::int AS n FROM reseller_prospects WHERE reseller_id=$1', [rid(req)])).rows[0].n;
    if (n >= 5000) throw new HttpError(400, 'Limite de 5.000 contatos');
    const p = (await db.query(`INSERT INTO reseller_prospects (reseller_id, name, contact_name, phone, email, city, segment, stage, next_action, next_action_at, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [rid(req), d.name, d.contact_name, d.phone, d.email, d.city, d.segment, d.stage, d.next_action, d.next_action_at, d.notes])).rows[0];
    await db.query('INSERT INTO reseller_prospect_events (prospect_id, stage, note) VALUES ($1,$2,$3)', [p.id, p.stage, 'Contato cadastrado']);
    res.status(201).json(p);
  });
  router.put('/prospects/:id', async (req, res) => {
    const cur = await own(req);
    const d = parse(pSchema, req.body);
    res.json((await db.query(`UPDATE reseller_prospects SET name=$2, contact_name=$3, phone=$4, email=$5, city=$6, segment=$7, next_action=$8, next_action_at=$9, notes=$10, updated_at=now(),
      reminded_at=CASE WHEN $9::timestamptz IS DISTINCT FROM next_action_at THEN NULL ELSE reminded_at END WHERE id=$1 RETURNING *`,
    [cur.id, d.name, d.contact_name, d.phone, d.email, d.city, d.segment, d.next_action, d.next_action_at, d.notes])).rows[0]);
  });
  router.post('/prospects/:id/stage', async (req, res) => {
    const cur = await own(req);
    const d = parse(z.object({ stage: z.enum(STAGES), note: opt(500), lost_reason: opt(300), company_id: z.coerce.number().int().optional().nullable(), next_action: opt(200), next_action_at: dt }), req.body);
    if (d.stage === 'lost' && !d.lost_reason) throw new HttpError(400, 'Informe o motivo da perda');
    if (d.company_id && !(await db.query('SELECT 1 FROM reseller_clients WHERE reseller_id=$1 AND company_id=$2', [rid(req), d.company_id])).rowCount) throw new HttpError(400, 'Cliente não é da sua carteira');
    const p = (await db.query(`UPDATE reseller_prospects SET stage=$2, lost_reason=CASE WHEN $2='lost' THEN $3 ELSE NULL END, company_id=COALESCE($4, company_id),
      next_action=CASE WHEN $2 IN ('won','lost') THEN NULL WHEN $5::text IS NOT NULL THEN $5 ELSE next_action END,
      next_action_at=CASE WHEN $2 IN ('won','lost') THEN NULL WHEN $6::timestamptz IS NOT NULL THEN $6 ELSE next_action_at END, reminded_at=CASE WHEN $6::timestamptz IS NOT NULL THEN NULL ELSE reminded_at END, updated_at=now()
      WHERE id=$1 RETURNING *`, [cur.id, d.stage, d.lost_reason, d.company_id || null, d.next_action, d.next_action_at])).rows[0];
    await db.query('INSERT INTO reseller_prospect_events (prospect_id, stage, note) VALUES ($1,$2,$3)', [p.id, d.stage, d.note || d.lost_reason || null]);
    res.json(p);
  });
  router.get('/prospects/:id/events', async (req, res) => { const p = await own(req); res.json((await db.query('SELECT * FROM reseller_prospect_events WHERE prospect_id=$1 ORDER BY id DESC', [p.id])).rows); });
  router.delete('/prospects/:id', async (req, res) => { const p = await own(req); await db.query('DELETE FROM reseller_prospects WHERE id=$1', [p.id]); res.json({ ok: true }); });

  // ================= R2 CAMPANHAS =================
  router.get('/campaigns', async (req, res) => {
    const me = rid(req);
    const list = (await db.query(`SELECT * FROM reseller_campaigns WHERE active AND ends_on >= CURRENT_DATE - 30 AND (audience='all' OR audience=$1) ORDER BY ends_on DESC`, [req.reseller.kind === 'accountant' ? 'accountant' : 'reseller'])).rows;
    const out = [];
    for (const cp of list) {
      const rk = await campaignRanking(cp);
      const mine = rk.find((r) => r.id === Number(me));
      out.push({ id: cp.id, title: cp.title, description: cp.description, metric: cp.metric, starts_on: d10(cp.starts_on), ends_on: d10(cp.ends_on), prizes: cp.prizes, min_target: Number(cp.min_target), winners: cp.winners ? true : false,
        me: mine ? { position: mine.position, score: mine.score, reached: mine.reached } : { position: null, score: 0, reached: false },
        top: rk.slice(0, 10).map((r) => ({ position: r.position, name: r.id === Number(me) ? r.name : shortName(r.name), score: r.score, me: r.id === Number(me) })) });
    }
    res.json(out);
  });

  // ================= R3 AGENDA DE IMPLANTACAO =================
  const aSchema = z.object({ kind: z.enum(['implantacao', 'treinamento', 'visita', 'demonstracao', 'suporte']).default('implantacao'), title: z.string().trim().min(2).max(160), starts_at: z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), 'Data inválida'),
    duration_min: z.coerce.number().int().min(10).max(600).default(60), place: opt(300), notes: opt(2000), company_id: z.coerce.number().int().optional().nullable(), prospect_id: z.coerce.number().int().optional().nullable() });
  const aCheck = async (req, d) => {
    if (d.company_id && !(await db.query('SELECT 1 FROM reseller_clients WHERE reseller_id=$1 AND company_id=$2', [rid(req), d.company_id])).rowCount) throw new HttpError(400, 'Cliente não é da sua carteira');
    if (d.prospect_id && !(await db.query('SELECT 1 FROM reseller_prospects WHERE reseller_id=$1 AND id=$2', [rid(req), d.prospect_id])).rowCount) throw new HttpError(400, 'Contato inválido');
  };
  router.get('/appointments', async (req, res) => {
    const q = parse(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days: z.coerce.number().int().min(1).max(92).default(14) }), req.query);
    const from = q.from || localDay();
    const rows = (await db.query(`SELECT a.*, co.trade_name AS company, COALESCE(co.owner_whatsapp, co.whatsapp, co.phone) AS company_phone, co.owner_name, p.name AS prospect, p.phone AS prospect_phone, p.contact_name
      FROM reseller_appointments a LEFT JOIN companies co ON co.id=a.company_id LEFT JOIN reseller_prospects p ON p.id=a.prospect_id
      WHERE a.reseller_id=$1 AND a.starts_at >= $2::date AND a.starts_at < $2::date + $3::int ORDER BY a.starts_at`, [rid(req), from, q.days])).rows;
    const clients = (await db.query('SELECT co.id, co.trade_name FROM reseller_clients rc JOIN companies co ON co.id=rc.company_id WHERE rc.reseller_id=$1 ORDER BY co.trade_name', [rid(req)])).rows;
    const prospects = (await db.query("SELECT id, name FROM reseller_prospects WHERE reseller_id=$1 AND stage NOT IN ('won','lost') ORDER BY name", [rid(req)])).rows;
    res.json({ from, rows, clients, prospects });
  });
  router.post('/appointments', async (req, res) => {
    const d = parse(aSchema, req.body); await aCheck(req, d);
    const a = (await db.query('INSERT INTO reseller_appointments (reseller_id, company_id, prospect_id, kind, title, starts_at, duration_min, place, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
      [rid(req), d.company_id || null, d.prospect_id || null, d.kind, d.title, d.starts_at, d.duration_min, d.place, d.notes])).rows[0];
    res.status(201).json(a);
  });
  router.put('/appointments/:id', async (req, res) => {
    const d = parse(aSchema.extend({ status: z.enum(['scheduled', 'done', 'cancelled']).default('scheduled') }), req.body); await aCheck(req, d);
    const r = await db.query(`UPDATE reseller_appointments SET company_id=$3, prospect_id=$4, kind=$5, title=$6, starts_at=$7, duration_min=$8, place=$9, notes=$10, status=$11,
      reminded_at=CASE WHEN $7::timestamptz IS DISTINCT FROM starts_at THEN NULL ELSE reminded_at END WHERE id=$1 AND reseller_id=$2 RETURNING *`,
    [req.params.id, rid(req), d.company_id || null, d.prospect_id || null, d.kind, d.title, d.starts_at, d.duration_min, d.place, d.notes, d.status]);
    if (!r.rowCount) throw new HttpError(404, 'Compromisso não encontrado');
    res.json(r.rows[0]);
  });
  router.delete('/appointments/:id', async (req, res) => {
    const r = await db.query('DELETE FROM reseller_appointments WHERE id=$1 AND reseller_id=$2', [req.params.id, rid(req)]);
    if (!r.rowCount) throw new HttpError(404, 'Compromisso não encontrado');
    res.json({ ok: true });
  });

  // ================= R4 AVISOS =================
  router.get('/notifications', async (req, res) => {
    res.json((await db.query("SELECT id, kind, title, body, read_at, created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 40", [req.user.id])).rows);
  });
  router.post('/notifications/read', async (req, res) => {
    await db.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [req.user.id]);
    res.json({ ok: true });
  });

  // ================= R5 NOTA FISCAL NO SAQUE E INFORME ANUAL =================
  router.post('/withdrawals/:id/invoice', require('express').raw({ type: '*/*', limit: '6mb' }), async (req, res) => {
    const w = (await db.query('SELECT * FROM withdrawals WHERE id=$1 AND reseller_id=$2', [req.params.id, rid(req)])).rows[0];
    if (!w) throw new HttpError(404, 'Saque não encontrado');
    if (w.status === 'rejected') throw new HttpError(409, 'Saque recusado');
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'Envie o arquivo da nota');
    if (buf.length > 5 * 1024 * 1024) throw new HttpError(413, 'Arquivo maior que 5 MB');
    const mime = sniff(buf);
    if (!mime) throw new HttpError(415, 'Envie a nota em PDF, XML ou foto (JPG/PNG)');
    const number = String(req.query.number || '').replace(/[^\w./-]/g, '').slice(0, 30) || null;
    await db.query('UPDATE withdrawals SET invoice_name=$2, invoice_mime=$3, invoice_data=$4, invoice_number=$5, invoice_at=now() WHERE id=$1', [w.id, `nota-saque-${w.id}.${EXT[mime]}`, mime, buf, number]);
    await db.query("INSERT INTO notifications (kind, title, body) VALUES ('withdrawal',$1,$2)", [`Nota fiscal anexada ao saque #${w.id}`, `${req.user.name}${number ? ' · NF ' + number : ''} · ${brl(w.amount)}`]);
    await audit({ req, action: 'withdrawal.invoice_uploaded', entity: 'withdrawals', entityId: w.id, data: { size: buf.length, mime } });
    res.json({ ok: true, name: `nota-saque-${w.id}.${EXT[mime]}` });
  });
  router.get('/withdrawals/:id/invoice', async (req, res) => {
    const w = (await db.query('SELECT invoice_name, invoice_mime, invoice_data FROM withdrawals WHERE id=$1 AND reseller_id=$2', [req.params.id, rid(req)])).rows[0];
    if (!w?.invoice_data) throw new HttpError(404, 'Nota não anexada');
    res.set('Content-Type', w.invoice_mime).set('Content-Disposition', `attachment; filename="${w.invoice_name}"`).send(w.invoice_data);
  });
  router.get('/annual-report', async (req, res) => {
    const year = parse(z.object({ year: z.coerce.number().int().min(2024).max(2100).default(new Date().getFullYear()), format: z.enum(['json', 'xlsx']).default('json') }), req.query);
    const data = await annual(rid(req), year.year);
    if (year.format === 'json') return res.json(data);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(`Comissões ${year.year}`);
    ws.addRow([`Informe de comissões ${year.year} – ${data.partner.full_name} (${data.partner.document || ''})`]).font = { bold: true, size: 13 };
    ws.addRow(['Fonte pagadora: ARCA TROPICAL SISTEMAS PRO']); ws.addRow([]);
    ws.addRow(['Mês', 'Comissões geradas', 'Estornos', 'Comissões líquidas', 'Saques pagos']).font = { bold: true };
    for (const m of data.months) ws.addRow([m.label, m.gross, m.reversed, m.net, m.paid]);
    ws.addRow(['TOTAL', data.totals.gross, data.totals.reversed, data.totals.net, data.totals.paid]).font = { bold: true };
    ws.addRow([]); ws.addRow(['Por cliente']).font = { bold: true }; ws.addRow(['Cliente', 'Comissões']).font = { bold: true };
    for (const c of data.by_client) ws.addRow([c.trade_name, c.amount]);
    ws.getColumn(1).width = 34; [2, 3, 4, 5].forEach((i) => { ws.getColumn(i).width = 18; ws.getColumn(i).numFmt = '"R$" #,##0.00'; });
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').set('Content-Disposition', `attachment; filename="comissoes-${year.year}.xlsx"`);
    await wb.xlsx.write(res); res.end();
  });
}

async function annual(resellerId, year) {
  const partner = (await db.query('SELECT full_name, document, firm_name, code FROM resellers WHERE id=$1', [resellerId])).rows[0];
  const MES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const gen = (await db.query(`SELECT extract(month FROM created_at)::int AS m, COALESCE(sum(amount) FILTER (WHERE status <> 'reversed' AND kind <> 'chargeback'),0) AS gross,
      COALESCE(sum(amount) FILTER (WHERE status='reversed' OR kind='chargeback'),0) AS reversed FROM commissions WHERE reseller_id=$1 AND extract(year FROM created_at)=$2 GROUP BY 1`, [resellerId, year])).rows;
  const paid = (await db.query(`SELECT extract(month FROM decided_at)::int AS m, COALESCE(sum(amount),0) AS v FROM withdrawals WHERE reseller_id=$1 AND status='paid' AND extract(year FROM decided_at)=$2 GROUP BY 1`, [resellerId, year])).rows;
  const months = MES.map((label, i) => { const g = gen.find((x) => x.m === i + 1) || {}; const p = paid.find((x) => x.m === i + 1) || {}; const gross = round2(g.gross || 0), reversed = round2(Math.abs(g.reversed || 0));
    return { month: i + 1, label, gross, reversed, net: round2(gross - reversed), paid: round2(p.v || 0) }; });
  const by_client = (await db.query(`SELECT co.trade_name, round(sum(c.amount),2) AS amount FROM commissions c JOIN companies co ON co.id=c.company_id WHERE c.reseller_id=$1 AND extract(year FROM c.created_at)=$2 AND c.status <> 'reversed' GROUP BY co.trade_name ORDER BY 2 DESC`, [resellerId, year])).rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  const tot = (k) => round2(months.reduce((s, m) => s + m[k], 0));
  return { year, partner, months, by_client, totals: { gross: tot('gross'), reversed: tot('reversed'), net: tot('net'), paid: tot('paid') } };
}

// ================= ADMINISTRACAO: CAMPANHAS =================
function adminRoutes(router) {
  const cSchema = z.object({ title: z.string().trim().min(3).max(120), description: opt(2000), metric: z.enum(['new_paying', 'new_signups', 'revenue']), starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    prizes: z.array(z.object({ place: z.string().trim().min(1).max(20), prize: z.string().trim().min(1).max(200) })).max(10).default([]), min_target: z.coerce.number().min(0).max(10000000).default(0), audience: z.enum(['all', 'reseller', 'accountant']).default('all'), active: z.boolean().default(true) });
  router.get('/reseller-campaigns', async (_req, res) => {
    const list = (await db.query('SELECT * FROM reseller_campaigns ORDER BY ends_on DESC, id DESC LIMIT 100')).rows;
    for (const cp of list) { cp.starts_on = d10(cp.starts_on); cp.ends_on = d10(cp.ends_on); cp.ranking = (await campaignRanking(cp)).slice(0, 20); }
    res.json(list);
  });
  router.post('/reseller-campaigns', async (req, res) => {
    const d = parse(cSchema, req.body);
    if (d.ends_on < d.starts_on) throw new HttpError(400, 'O fim precisa ser depois do início');
    const cp = (await db.query('INSERT INTO reseller_campaigns (title, description, metric, starts_on, ends_on, prizes, min_target, audience, active, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
      [d.title, d.description, d.metric, d.starts_on, d.ends_on, JSON.stringify(d.prizes), d.min_target, d.audience, d.active, req.user.id])).rows[0];
    if (d.active) {
      const targets = (await db.query(`SELECT id FROM resellers WHERE status='active' ${d.audience === 'all' ? '' : `AND kind='${d.audience === 'accountant' ? 'accountant' : 'reseller'}'`}`)).rows;
      for (const r of targets) await notify(null, r.id, `🏆 Nova campanha: ${d.title}`, d.prizes.length ? 'Prêmios: ' + d.prizes.map((p) => `${p.place} ${p.prize}`).join(' · ') : d.description);
    }
    await audit({ req, action: 'reseller_campaign.created', entity: 'reseller_campaigns', entityId: cp.id });
    res.status(201).json(cp);
  });
  router.put('/reseller-campaigns/:id', async (req, res) => {
    const d = parse(cSchema, req.body);
    if (d.ends_on < d.starts_on) throw new HttpError(400, 'O fim precisa ser depois do início');
    const r = await db.query('UPDATE reseller_campaigns SET title=$2, description=$3, metric=$4, starts_on=$5, ends_on=$6, prizes=$7, min_target=$8, audience=$9, active=$10 WHERE id=$1 RETURNING *',
      [req.params.id, d.title, d.description, d.metric, d.starts_on, d.ends_on, JSON.stringify(d.prizes), d.min_target, d.audience, d.active]);
    if (!r.rowCount) throw new HttpError(404, 'Campanha não encontrada');
    res.json(r.rows[0]);
  });
  router.post('/reseller-campaigns/:id/close', async (req, res) => {
    const cp = (await db.query('SELECT * FROM reseller_campaigns WHERE id=$1', [req.params.id])).rows[0];
    if (!cp) throw new HttpError(404, 'Campanha não encontrada');
    if (d10(cp.ends_on) >= localDay()) throw new HttpError(409, 'A campanha ainda não terminou');
    if (cp.winners) throw new HttpError(409, 'Vencedores já registrados');
    const rk = (await campaignRanking(cp)).filter((r) => r.reached);
    const winners = (cp.prizes || []).map((p, i) => (rk[i] ? { place: p.place, prize: p.prize, reseller_id: rk[i].id, name: rk[i].name, score: rk[i].score } : null)).filter(Boolean);
    await db.query('UPDATE reseller_campaigns SET winners=$2 WHERE id=$1', [cp.id, JSON.stringify(winners)]);
    for (const w of winners) await notify(null, w.reseller_id, `🏆 Você ganhou: ${w.prize}`, `${w.place} lugar na campanha "${cp.title}". A equipe ARCA vai combinar a entrega com você.`);
    await audit({ req, action: 'reseller_campaign.closed', entity: 'reseller_campaigns', entityId: cp.id, data: { winners } });
    res.json({ winners });
  });
  router.get('/withdrawals/:id/invoice', async (req, res) => {
    const w = (await db.query('SELECT invoice_name, invoice_mime, invoice_data FROM withdrawals WHERE id=$1', [req.params.id])).rows[0];
    if (!w?.invoice_data) throw new HttpError(404, 'Nota não anexada');
    res.set('Content-Type', w.invoice_mime).set('Content-Disposition', `attachment; filename="${w.invoice_name}"`).send(w.invoice_data);
  });
}

// ================= ROTINAS =================
async function runAll(now = new Date()) {
  let n = 0;
  // lembretes de proximos passos com contatos
  for (const p of (await db.query(`UPDATE reseller_prospects SET reminded_at=now() WHERE next_action_at IS NOT NULL AND next_action_at <= now() + interval '10 minutes' AND reminded_at IS NULL AND stage NOT IN ('won','lost') RETURNING *`)).rows) {
    await notify(null, p.reseller_id, `📞 ${p.next_action || 'Retomar contato'}: ${p.name}`, p.contact_name ? `Falar com ${p.contact_name}${p.phone ? ' · ' + p.phone : ''}` : p.phone || null); n++;
  }
  // compromissos da agenda: aviso 1 hora antes
  for (const a of (await db.query(`UPDATE reseller_appointments SET reminded_at=now() WHERE status='scheduled' AND reminded_at IS NULL AND starts_at <= now() + interval '60 minutes' AND starts_at > now() - interval '30 minutes' RETURNING *`)).rows) {
    const t = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: process.env.APP_TIMEZONE || 'America/Sao_Paulo' }).format(a.starts_at);
    await notify(null, a.reseller_id, `📅 Às ${t}: ${a.title}`, a.place || null); n++;
  }
  // fatura de cliente da carteira que venceu e nao foi paga (um aviso por fatura)
  for (const p of (await db.query(`UPDATE subscription_payments sp SET reseller_late_notified=true FROM reseller_clients rc, companies co
      WHERE rc.company_id=sp.company_id AND co.id=sp.company_id AND sp.status IN ('pending','failed') AND sp.due_date < $1 AND NOT sp.reseller_late_notified AND sp.due_date >= $1::date - 10 AND NOT co.is_demo
      RETURNING sp.id, sp.amount, sp.due_date, rc.reseller_id, co.trade_name`, [localDay(now)])).rows) {
    await notify(null, p.reseller_id, `⚠️ ${p.trade_name} está com a fatura atrasada`, `${brl(p.amount)} venceu em ${d10(p.due_date).split('-').reverse().join('/')}. Um contato seu ajuda a manter o cliente (e a sua comissão).`); n++;
  }
  return n;
}

module.exports = { resellerRoutes, adminRoutes, notify, runAll, campaignRanking, annual };
