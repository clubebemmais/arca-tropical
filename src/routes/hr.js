// Departamento pessoal e ponto eletronico.
// Funcionario: bate o proprio ponto (horario do servidor), ve o comprovante e a propria folha, pede ajustes.
// DP (permissao hr.manage): painel do dia, fichas e jornadas, folha de ponto, marcacoes manuais, abonos e pedidos.
// Marcacoes nunca sao apagadas: correcoes anulam com motivo e ficam no historico, encadeadas por hash.
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { hasPermission } = require('../middleware/auth');
const ts = require('../lib/timesheet');
const { localDay } = require('../lib/day');

const DEFAULT_SCHEDULE = { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 240 };
const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
const dayRe = /^\d{4}-\d{2}-\d{2}$/;
const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;

async function profileOf(c, companyId, user) {
  const p = (await c.query('SELECT * FROM hr_profiles WHERE user_id=$1 AND company_id=$2', [user.id, companyId])).rows[0];
  return p || { user_id: user.id, company_id: companyId, schedule: DEFAULT_SCHEDULE, tolerance_min: 10, clock_enabled: user.role !== 'owner', require_location: false, start_time: null };
}
/** Grava uma marcacao com numero sequencial (NSR) e hash encadeado, sob trava por empresa. */
async function insertEntry(c, { companyId, userId, at, source, ip, ua, lat, lng, accuracy, note, createdBy }) {
  await c.query('SELECT pg_advisory_xact_lock(7001, $1::int)', [companyId]);
  const prev = (await c.query('SELECT nsr, hash FROM time_entries WHERE company_id=$1 ORDER BY nsr DESC LIMIT 1', [companyId])).rows[0];
  const nsr = (prev ? Number(prev.nsr) : 0) + 1;
  const atIso = new Date(at).toISOString();
  const hash = crypto.createHash('sha256').update(`${prev ? prev.hash : 'inicio'}|${companyId}|${userId}|${nsr}|${atIso}|${source}`).digest('hex');
  return (await c.query(`INSERT INTO time_entries (company_id, user_id, nsr, at, source, ip, user_agent, lat, lng, accuracy_m, note, created_by, hash)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
  [companyId, userId, nsr, atIso, source, ip || null, ua ? String(ua).slice(0, 200) : null, lat ?? null, lng ?? null, accuracy ?? null, note || null, createdBy || null, hash])).rows[0];
}
const atFrom = async (c, day, time) => (await c.query("SELECT (($1::date + $2::time) AT TIME ZONE 'America/Sao_Paulo') AS at", [day, time])).rows[0].at;
const maskCpf = (v) => (v ? String(v).replace(/\D/g, '').replace(/^(\d{3})\d{6}(\d{2})$/, '$1.***.***-$2') : null);

async function sheetFor(companyId, user, month) {
  const p = await profileOf(db, companyId, user);
  const from = `${month}-01`;
  const entries = (await db.query(`SELECT id, at, source, note, lat, lng, accuracy_m FROM time_entries WHERE company_id=$1 AND user_id=$2 AND voided_at IS NULL
    AND at >= ($3::date - interval '1 day') AND at < ($3::date + interval '1 month' + interval '1 day') ORDER BY at`, [companyId, user.id, from])).rows;
  const notes = new Map((await db.query(`SELECT to_char(day,'YYYY-MM-DD') AS day, kind, note FROM time_day_notes WHERE company_id=$1 AND user_id=$2 AND day >= $3::date AND day < $3::date + interval '1 month'`,
    [companyId, user.id, from])).rows.map((r) => [r.day, { kind: r.kind, note: r.note }]));
  const r = ts.compute(p, entries.filter((e) => ts.local(e.at).day.startsWith(month)), notes, month);
  return { ...r, profile: { schedule: p.schedule, start_time: p.start_time, tolerance_min: p.tolerance_min, admission_date: p.admission_date, job_title: p.job_title } };
}

async function timesheetWorkbook(companyId, month) {
    const users = (await db.query(`SELECT u.id, u.name, u.email, u.role, u.status, h.cpf, h.job_title FROM users u LEFT JOIN hr_profiles h ON h.user_id=u.id
      WHERE u.company_id=$1 AND u.status <> 'deleted' AND COALESCE(h.clock_enabled, u.role <> 'owner') ORDER BY u.name`, [companyId])).rows;
    const co = (await db.query('SELECT trade_name, legal_name, cnpj FROM companies WHERE id=$1', [companyId])).rows[0];
    const wb = new ExcelJS.Workbook();
    const sum = wb.addWorksheet('Resumo');
    sum.addRow([`Folha de ponto ${month} - ${co.legal_name || co.trade_name}${co.cnpj ? ` - CNPJ ${co.cnpj}` : ''}`]).font = { bold: true, size: 13 };
    sum.addRow([]);
    const hdr = sum.addRow(['Colaborador', 'Cargo', 'Dias trabalhados', 'Horas trabalhadas', 'Horas previstas', 'Saldo do mês', 'Horas extras', 'Horas devidas', 'Faltas', 'Dias incompletos', 'Atrasos (dias)']);
    hdr.font = { bold: true };
    const W = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const ST = { ok: 'OK', extra: 'Hora extra', debt: 'Débito', absent: 'Falta', incomplete: 'Marcação incompleta', off: 'Folga semanal', note: '', working: 'Em andamento', pending: 'Aguardando', future: '' };
    const used = new Set();
    for (const u of users) {
      const s = await sheetFor(companyId, u, month);
      const t = s.totals;
      sum.addRow([u.name, u.job_title || '', t.worked_days, ts.hm(t.worked), ts.hm(t.expected), ts.hm(t.balance), ts.hm(t.extra), ts.hm(t.debt), t.absences, t.incomplete, t.late_days]);
      let nm = u.name.replace(/[*?:\\/[\]]/g, '').slice(0, 28) || `Colab ${u.id}`; let k = 2; while (used.has(nm)) nm = `${nm.slice(0, 25)} ${k++}`; used.add(nm);
      const ws = wb.addWorksheet(nm);
      ws.addRow([`${u.name}${u.job_title ? ` - ${u.job_title}` : ''}${u.cpf ? ` - CPF ${maskCpf(u.cpf)}` : ''}`]).font = { bold: true };
      ws.addRow([`Período: ${month}`]);
      ws.addRow([]);
      ws.addRow(['Data', 'Dia', 'Marcações', 'Trabalhadas', 'Previstas', 'Saldo', 'Ocorrência']).font = { bold: true };
      for (const dd of s.days.filter((x) => x.status !== 'future')) ws.addRow([dd.day.split('-').reverse().join('/'), W[dd.weekday], dd.marks.map((x) => x.hhmm + (x.source !== 'self' ? '*' : '')).join('  '), ts.hm(dd.worked), ts.hm(dd.expected), ts.hm(dd.balance), dd.note ? dd.note.label : ST[dd.status] + (dd.late ? ` (atraso ${dd.late} min)` : '')]);
      ws.addRow([]);
      ws.addRow(['Total', '', '', ts.hm(t.worked), ts.hm(t.expected), ts.hm(t.balance)]).font = { bold: true };
      ws.addRow(['* marcação incluída manualmente ou por pedido aprovado']);
      ws.addRow([]); ws.addRow(['_______________________________', '', '', '_______________________________']); ws.addRow(['Assinatura do colaborador', '', '', 'Assinatura do responsável']);
      ws.columns.forEach((col, i) => { col.width = [12, 6, 34, 12, 12, 10, 28][i] || 12; });
    }
    sum.columns.forEach((col, i) => { col.width = i === 0 ? 30 : i === 1 ? 20 : 15; });
    return wb;
}

function storeRoutes(router, { cid }) {
  const isHR = (req) => hasPermission(req.user, 'hr.manage');
  const needHR = (req) => { if (!isHR(req)) throw new HttpError(403, 'Acesso restrito ao departamento pessoal'); };
  const userOf = async (req, id) => {
    const u = (await db.query("SELECT id, name, email, role, status FROM users WHERE id=$1 AND company_id=$2 AND status <> 'deleted'", [Number(id) || 0, cid(req)])).rows[0];
    if (!u) throw new HttpError(404, 'Colaborador não encontrado');
    return u;
  };

  // ======== AREA DO FUNCIONARIO ========
  router.get('/me/clock', async (req, res) => {
    const p = await profileOf(db, cid(req), req.user);
    const today = localDay();
    const marks = (await db.query(`SELECT id, nsr, at, source FROM time_entries WHERE company_id=$1 AND user_id=$2 AND voided_at IS NULL AND (at AT TIME ZONE 'America/Sao_Paulo')::date = $3::date ORDER BY at`,
      [cid(req), req.user.id, today])).rows.map((e, i) => ({ ...e, label: ts.markLabel(i), hhmm: ts.local(e.at).hhmm }));
    const week = (await db.query(`SELECT to_char((at AT TIME ZONE 'America/Sao_Paulo')::date,'YYYY-MM-DD') AS day, array_agg(at ORDER BY at) AS ats FROM time_entries
      WHERE company_id=$1 AND user_id=$2 AND voided_at IS NULL AND at >= now() - interval '7 days' GROUP BY 1 ORDER BY 1`, [cid(req), req.user.id])).rows
      .map((r) => { let w = 0; const m = r.ats.map((a) => ts.local(a).min); for (let i = 0; i + 1 < m.length; i += 2) w += m[i + 1] - m[i]; return { day: r.day, marks: m.length, worked: w }; });
    const requests = (await db.query('SELECT id, at, reason, status, answer, created_at FROM time_requests WHERE company_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 20', [cid(req), req.user.id])).rows;
    const co = (await db.query('SELECT trade_name FROM companies WHERE id=$1', [cid(req)])).rows[0];
    res.json({ enabled: p.clock_enabled, require_location: p.require_location, today, marks, next: ts.nextLabel(marks.length), server_time: new Date().toISOString(),
      schedule: p.schedule, start_time: p.start_time, expected_today: Number((p.schedule || {})[new Date(`${today}T12:00:00Z`).getUTCDay()] ?? 0), week, requests, company: co.trade_name });
  });

  router.post('/me/clock', async (req, res) => {
    const d = parse(z.object({ lat: z.coerce.number().min(-90).max(90).optional().nullable(), lng: z.coerce.number().min(-180).max(180).optional().nullable(), accuracy: z.coerce.number().min(0).max(100000).optional().nullable() }), req.body || {});
    const out = await db.tx(async (c) => {
      const p = await profileOf(c, cid(req), req.user);
      if (!p.clock_enabled) throw new HttpError(403, 'O registro de ponto não está habilitado para o seu usuário. Fale com o responsável pela loja.');
      if (p.require_location && (d.lat == null || d.lng == null)) throw new HttpError(400, 'Esta loja exige a localização para registrar o ponto. Permita o acesso à localização no navegador.', { code: 'LOCATION_REQUIRED' });
      const lastE = (await c.query('SELECT at FROM time_entries WHERE company_id=$1 AND user_id=$2 AND voided_at IS NULL ORDER BY at DESC LIMIT 1', [cid(req), req.user.id])).rows[0];
      if (lastE && Date.now() - new Date(lastE.at).getTime() < 60 * 1000) throw new HttpError(409, 'Ponto já registrado há menos de 1 minuto.');
      const e = await insertEntry(c, { companyId: cid(req), userId: req.user.id, at: new Date(), source: 'self', ip: req.ip, ua: req.get('user-agent'), lat: d.lat, lng: d.lng, accuracy: d.accuracy != null ? Math.round(d.accuracy) : null, createdBy: req.user.id });
      const count = Number((await c.query(`SELECT count(*) AS n FROM time_entries WHERE company_id=$1 AND user_id=$2 AND voided_at IS NULL AND (at AT TIME ZONE 'America/Sao_Paulo')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date`, [cid(req), req.user.id])).rows[0].n);
      await audit({ client: c, req, action: 'timeclock.mark', entity: 'time_entries', entityId: e.id, data: { nsr: e.nsr } });
      return { ...e, label: ts.markLabel(count - 1) };
    });
    res.status(201).json({ id: out.id, nsr: out.nsr, at: out.at, label: out.label, hash: out.hash });
  });

  router.get('/me/clock/:id/receipt', async (req, res) => {
    const e = (await db.query(`SELECT e.*, u.name, c.trade_name, c.legal_name, c.cnpj, h.cpf FROM time_entries e JOIN users u ON u.id=e.user_id JOIN companies c ON c.id=e.company_id
      LEFT JOIN hr_profiles h ON h.user_id=e.user_id WHERE e.id=$1 AND e.company_id=$2`, [Number(req.params.id) || 0, cid(req)])).rows[0];
    if (!e || (Number(e.user_id) !== Number(req.user.id) && !isHR(req))) throw new HttpError(404, 'Registro não encontrado');
    res.json({ nsr: e.nsr, at: e.at, local: ts.local(e.at), employee: e.name, cpf: maskCpf(e.cpf), company: e.trade_name, legal_name: e.legal_name, cnpj: e.cnpj, source: e.source, hash: e.hash, voided: Boolean(e.voided_at), void_reason: e.void_reason });
  });

  router.get('/me/timesheet', async (req, res) => {
    const month = monthRe.test(req.query.month || '') ? req.query.month : localDay().slice(0, 7);
    res.json(await sheetFor(cid(req), req.user, month));
  });

  router.post('/me/clock-requests', async (req, res) => {
    const d = parse(z.object({ day: z.string().regex(dayRe), time: z.string().regex(timeRe, 'Hora inválida'), reason: z.string().trim().min(3).max(500) }), req.body);
    const r = await db.tx(async (c) => {
      const at = await atFrom(c, d.day, d.time);
      if (new Date(at) > new Date()) throw new HttpError(400, 'Não é possível pedir marcação no futuro');
      if (Date.now() - new Date(at).getTime() > 62 * 864e5) throw new HttpError(400, 'Pedidos de ajuste só podem ser feitos para os últimos 60 dias');
      const open = (await c.query("SELECT count(*) AS n FROM time_requests WHERE company_id=$1 AND user_id=$2 AND status='pending'", [cid(req), req.user.id])).rows[0].n;
      if (Number(open) >= 10) throw new HttpError(400, 'Você já tem 10 pedidos aguardando análise');
      const row = (await c.query('INSERT INTO time_requests (company_id, user_id, at, reason) VALUES ($1,$2,$3,$4) RETURNING *', [cid(req), req.user.id, at, d.reason])).rows[0];
      await audit({ client: c, req, action: 'timeclock.request', entity: 'time_requests', entityId: row.id });
      return row;
    });
    res.status(201).json(r);
  });
  router.post('/me/clock-requests/:id/cancel', async (req, res) => {
    const r = await db.query("UPDATE time_requests SET status='cancelled' WHERE id=$1 AND company_id=$2 AND user_id=$3 AND status='pending' RETURNING id", [Number(req.params.id) || 0, cid(req), req.user.id]);
    if (!r.rows[0]) throw new HttpError(400, 'Pedido não pode ser cancelado');
    res.json({ ok: true });
  });

  // ======== DEPARTAMENTO PESSOAL ========
  router.get('/hr/today', async (req, res) => {
    needHR(req);
    const today = localDay();
    const users = (await db.query(`SELECT u.id, u.name, u.role, u.status, h.job_title, h.schedule, h.start_time, h.tolerance_min, COALESCE(h.clock_enabled, u.role <> 'owner') AS clock_enabled
      FROM users u LEFT JOIN hr_profiles h ON h.user_id=u.id WHERE u.company_id=$1 AND u.status='active' ORDER BY u.name`, [cid(req)])).rows;
    const marks = (await db.query(`SELECT user_id, array_agg(at ORDER BY at) AS ats FROM time_entries WHERE company_id=$1 AND voided_at IS NULL
      AND (at AT TIME ZONE 'America/Sao_Paulo')::date = $2::date GROUP BY user_id`, [cid(req), today])).rows;
    const notes = (await db.query("SELECT user_id, kind FROM time_day_notes WHERE company_id=$1 AND day=$2::date", [cid(req), today])).rows;
    const pending = Number((await db.query("SELECT count(*) AS n FROM time_requests WHERE company_id=$1 AND status='pending'", [cid(req)])).rows[0].n);
    const nowMin = ts.local(new Date()).min, wd = new Date(`${today}T12:00:00Z`).getUTCDay();
    const rows = users.filter((u) => u.clock_enabled).map((u) => {
      const m = (marks.find((x) => Number(x.user_id) === Number(u.id))?.ats || []).map((a) => ts.local(a));
      const note = notes.find((x) => Number(x.user_id) === Number(u.id));
      const exp = Number(((u.schedule || DEFAULT_SCHEDULE)[wd]) ?? 0);
      const start = u.start_time ? Number(u.start_time.slice(0, 2)) * 60 + Number(u.start_time.slice(3)) : null;
      const tol = Number(u.tolerance_min ?? 10);
      let worked = 0; for (let i = 0; i + 1 < m.length; i += 2) worked += m[i + 1].min - m[i].min;
      if (m.length % 2) worked += nowMin - m[m.length - 1].min;
      const status = note ? 'note' : !m.length ? (exp === 0 ? 'off' : start != null && nowMin > start + tol ? 'late_absent' : 'not_yet') : m.length % 2 ? 'working' : m.length === 2 ? 'break' : 'left';
      const late = start != null && m.length && m[0].min - start > tol ? m[0].min - start : 0;
      return { id: u.id, name: u.name, role: u.role, job_title: u.job_title, marks: m.map((x) => x.hhmm), worked, expected: exp, status, late, note: note?.kind || null };
    });
    res.json({ today, rows, pending_requests: pending });
  });

  router.get('/hr/employees', async (req, res) => {
    needHR(req);
    const owner = req.user.role === 'owner';
    const rows = (await db.query(`SELECT u.id, u.name, u.email, u.role, u.status, u.last_login_at, h.cpf, h.job_title, to_char(h.admission_date,'YYYY-MM-DD') AS admission_date, h.salary, h.phone,
        COALESCE(h.schedule, $2::jsonb) AS schedule, h.start_time, COALESCE(h.tolerance_min, 10) AS tolerance_min, COALESCE(h.clock_enabled, u.role <> 'owner') AS clock_enabled, COALESCE(h.require_location, false) AS require_location
      FROM users u LEFT JOIN hr_profiles h ON h.user_id=u.id WHERE u.company_id=$1 AND u.status <> 'deleted' ORDER BY u.status, u.name`, [cid(req), JSON.stringify(DEFAULT_SCHEDULE)])).rows;
    res.json(rows.map((r) => (owner ? r : { ...r, salary: undefined })));
  });

  router.put('/hr/employees/:id', async (req, res) => {
    needHR(req);
    const u = await userOf(req, req.params.id);
    const d = parse(z.object({
      cpf: z.string().trim().max(20).optional().nullable(), job_title: z.string().trim().max(80).optional().nullable(), admission_date: z.string().regex(dayRe).optional().nullable().or(z.literal('')),
      salary: z.coerce.number().min(0).max(10000000).optional().nullable(), phone: z.string().trim().max(30).optional().nullable(),
      schedule: z.record(z.string().regex(/^[0-6]$/), z.coerce.number().int().min(0).max(960)).optional(), start_time: z.string().regex(timeRe).optional().nullable().or(z.literal('')),
      tolerance_min: z.coerce.number().int().min(0).max(60).optional(), clock_enabled: z.boolean().optional(), require_location: z.boolean().optional(),
    }), req.body);
    if (d.cpf && !/^\d{11}$/.test(d.cpf.replace(/\D/g, ''))) throw new HttpError(400, 'CPF deve ter 11 dígitos');
    const cur = await profileOf(db, cid(req), u);
    const owner = req.user.role === 'owner';
    const v = {
      cpf: d.cpf !== undefined ? (d.cpf ? d.cpf.replace(/\D/g, '') : null) : cur.cpf ?? null, job_title: d.job_title !== undefined ? d.job_title || null : cur.job_title ?? null,
      admission_date: d.admission_date !== undefined ? d.admission_date || null : cur.admission_date ?? null, salary: owner && d.salary !== undefined ? (d.salary == null ? null : round2(d.salary)) : cur.salary ?? null,
      phone: d.phone !== undefined ? d.phone || null : cur.phone ?? null, schedule: d.schedule ? { ...DEFAULT_SCHEDULE, ...d.schedule } : cur.schedule,
      start_time: d.start_time !== undefined ? d.start_time || null : cur.start_time ?? null, tolerance_min: d.tolerance_min ?? cur.tolerance_min,
      clock_enabled: d.clock_enabled ?? cur.clock_enabled, require_location: d.require_location ?? cur.require_location,
    };
    await db.query(`INSERT INTO hr_profiles (user_id, company_id, cpf, job_title, admission_date, salary, phone, schedule, start_time, tolerance_min, clock_enabled, require_location, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now()) ON CONFLICT (user_id) DO UPDATE SET cpf=EXCLUDED.cpf, job_title=EXCLUDED.job_title, admission_date=EXCLUDED.admission_date,
      salary=EXCLUDED.salary, phone=EXCLUDED.phone, schedule=EXCLUDED.schedule, start_time=EXCLUDED.start_time, tolerance_min=EXCLUDED.tolerance_min, clock_enabled=EXCLUDED.clock_enabled,
      require_location=EXCLUDED.require_location, updated_at=now()`,
    [u.id, cid(req), v.cpf, v.job_title, v.admission_date, v.salary, v.phone, JSON.stringify(v.schedule), v.start_time, v.tolerance_min, v.clock_enabled, v.require_location]);
    await audit({ req, action: 'hr.profile_updated', entity: 'users', entityId: u.id, data: { job_title: v.job_title, clock_enabled: v.clock_enabled, schedule: v.schedule, salary_changed: owner && d.salary !== undefined } });
    res.json({ ok: true });
  });

  router.get('/hr/timesheet', async (req, res) => {
    needHR(req);
    const u = await userOf(req, req.query.user_id);
    const month = monthRe.test(req.query.month || '') ? req.query.month : localDay().slice(0, 7);
    const s = await sheetFor(cid(req), u, month);
    const voided = (await db.query(`SELECT e.id, e.at, e.void_reason, e.voided_at, v.name AS voided_by_name FROM time_entries e LEFT JOIN users v ON v.id=e.voided_by
      WHERE e.company_id=$1 AND e.user_id=$2 AND e.voided_at IS NOT NULL AND e.at >= $3::date AND e.at < $3::date + interval '1 month' ORDER BY e.at`, [cid(req), u.id, `${month}-01`])).rows;
    res.json({ ...s, user: u, voided });
  });

  router.get('/hr/timesheet.xlsx', async (req, res) => {
    needHR(req);
    const month = monthRe.test(req.query.month || '') ? req.query.month : localDay().slice(0, 7);
    const wb = await timesheetWorkbook(cid(req), month);
    await audit({ req, action: 'hr.timesheet_export', entity: 'companies', entityId: cid(req), data: { month } });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="folha-de-ponto-${month}.xlsx"`);
    await wb.xlsx.write(res); res.end();
  });

  router.post('/hr/entries', async (req, res) => {
    needHR(req);
    const d = parse(z.object({ user_id: z.coerce.number().int(), day: z.string().regex(dayRe), time: z.string().regex(timeRe, 'Hora inválida'), reason: z.string().trim().min(3).max(500) }), req.body);
    const u = await userOf(req, d.user_id);
    const e = await db.tx(async (c) => {
      const at = await atFrom(c, d.day, d.time);
      if (new Date(at) > new Date()) throw new HttpError(400, 'Não é possível incluir marcação no futuro');
      const row = await insertEntry(c, { companyId: cid(req), userId: u.id, at, source: 'manual', ip: req.ip, ua: req.get('user-agent'), note: d.reason, createdBy: req.user.id });
      await audit({ client: c, req, action: 'timeclock.manual', entity: 'time_entries', entityId: row.id, data: { user_id: u.id, day: d.day, time: d.time, reason: d.reason } });
      return row;
    });
    res.status(201).json({ id: e.id, nsr: e.nsr });
  });
  router.post('/hr/entries/:id/void', async (req, res) => {
    needHR(req);
    const d = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
    const r = await db.query('UPDATE time_entries SET voided_at=now(), voided_by=$3, void_reason=$4 WHERE id=$1 AND company_id=$2 AND voided_at IS NULL RETURNING id, user_id, at', [Number(req.params.id) || 0, cid(req), req.user.id, d.reason]);
    if (!r.rows[0]) throw new HttpError(404, 'Marcação não encontrada ou já anulada');
    await audit({ req, action: 'timeclock.void', entity: 'time_entries', entityId: r.rows[0].id, data: { reason: d.reason, user_id: r.rows[0].user_id } });
    res.json({ ok: true });
  });

  router.post('/hr/day-notes', async (req, res) => {
    needHR(req);
    const d = parse(z.object({ user_id: z.coerce.number().int(), day: z.string().regex(dayRe), until: z.string().regex(dayRe).optional().nullable().or(z.literal('')), kind: z.enum(['abono', 'folga', 'atestado', 'ferias', 'feriado']), note: z.string().trim().max(300).optional().nullable() }), req.body);
    const u = await userOf(req, d.user_id);
    const until = d.until || d.day;
    if (until < d.day) throw new HttpError(400, 'Data final antes da inicial');
    const days = Math.round((new Date(until) - new Date(d.day)) / 864e5) + 1;
    if (days > 60) throw new HttpError(400, 'Período máximo de 60 dias por vez');
    await db.tx(async (c) => {
      for (let i = 0; i < days; i++) {
        const day = new Date(new Date(`${d.day}T12:00:00Z`).getTime() + i * 864e5).toISOString().slice(0, 10);
        await c.query(`INSERT INTO time_day_notes (company_id, user_id, day, kind, note, created_by) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (user_id, day) DO UPDATE SET kind=EXCLUDED.kind, note=EXCLUDED.note, created_by=EXCLUDED.created_by, created_at=now()`, [cid(req), u.id, day, d.kind, d.note || null, req.user.id]);
      }
      await audit({ client: c, req, action: 'hr.day_note', entity: 'users', entityId: u.id, data: { from: d.day, until, kind: d.kind } });
    });
    res.status(201).json({ ok: true, days });
  });
  router.delete('/hr/day-notes', async (req, res) => {
    needHR(req);
    const u = await userOf(req, req.query.user_id);
    if (!dayRe.test(req.query.day || '')) throw new HttpError(400, 'Data inválida');
    const r = await db.query('DELETE FROM time_day_notes WHERE company_id=$1 AND user_id=$2 AND day=$3 RETURNING id', [cid(req), u.id, req.query.day]);
    if (!r.rows[0]) throw new HttpError(404, 'Nada para remover');
    await audit({ req, action: 'hr.day_note_removed', entity: 'users', entityId: u.id, data: { day: req.query.day } });
    res.json({ ok: true });
  });

  router.get('/hr/requests', async (req, res) => {
    needHR(req);
    res.json((await db.query(`SELECT r.*, u.name, d.name AS decided_by_name FROM time_requests r JOIN users u ON u.id=r.user_id LEFT JOIN users d ON d.id=r.decided_by
      WHERE r.company_id=$1 ORDER BY (r.status='pending') DESC, r.id DESC LIMIT 300`, [cid(req)])).rows);
  });
  const decide = (action) => async (req, res) => {
    req.params.action = action;
    needHR(req);
    const d = parse(z.object({ answer: z.string().trim().max(300).optional().nullable() }), req.body || {});
    const out = await db.tx(async (c) => {
      const r = (await c.query("SELECT * FROM time_requests WHERE id=$1 AND company_id=$2 FOR UPDATE", [Number(req.params.id) || 0, cid(req)])).rows[0];
      if (!r) throw new HttpError(404, 'Pedido não encontrado');
      if (r.status !== 'pending') throw new HttpError(400, 'Pedido já analisado');
      if (Number(r.user_id) === Number(req.user.id) && req.user.role !== 'owner') throw new HttpError(403, 'Você não pode aprovar o seu próprio pedido');
      let entryId = null;
      if (req.params.action === 'approve') entryId = (await insertEntry(c, { companyId: cid(req), userId: r.user_id, at: r.at, source: 'request', note: `Pedido #${r.id}: ${r.reason}`, createdBy: req.user.id })).id;
      await c.query('UPDATE time_requests SET status=$2, decided_by=$3, decided_at=now(), answer=$4, entry_id=$5 WHERE id=$1', [r.id, req.params.action === 'approve' ? 'approved' : 'rejected', req.user.id, d.answer || null, entryId]);
      await audit({ client: c, req, action: `timeclock.request_${req.params.action}`, entity: 'time_requests', entityId: r.id });
      return { ok: true, entry_id: entryId };
    });
    res.json(out);
  };
  router.post('/hr/requests/:id/approve', decide('approve'));
  router.post('/hr/requests/:id/reject', decide('reject'));
}

module.exports = { storeRoutes, DEFAULT_SCHEDULE, sheetFor, timesheetWorkbook, maskCpf };
