// Saude da plataforma: servidor, banco, disco, backups, copia externa, e-mail, Mercado Pago e agendador.
// O agendador chama alert() e avisa o administrador (painel + e-mail) uma vez por dia por problema.
const os = require('os');
const fs = require('fs');
const db = require('../db');
const integ = require('../lib/integrations');
const { sendMail } = require('../lib/mailer');

const started = Date.now();
const lastTick = { at: null };
const markTick = () => { lastTick.at = new Date(); };

async function timed(fn, ms = 8000) {
  const t0 = Date.now();
  try { const v = await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ms))]); return { ok: true, ms: Date.now() - t0, v }; }
  catch (e) { return { ok: false, ms: Date.now() - t0, error: e.message }; }
}

async function check({ deep = false } = {}) {
  await integ.load();
  const items = [];
  const add = (key, name, status, detail) => items.push({ key, name, status, detail });

  const dbr = await timed(() => db.query("SELECT pg_database_size(current_database()) AS size, (SELECT count(*) FROM pg_stat_activity) AS conns"));
  add('db', 'Banco de dados', dbr.ok ? (dbr.ms > 1000 ? 'warn' : 'ok') : 'error', dbr.ok ? `respondeu em ${dbr.ms} ms · ${(Number(dbr.v.rows[0].size) / 1048576).toFixed(1)} MB · ${dbr.v.rows[0].conns} conexões` : dbr.error);

  const mem = process.memoryUsage();
  const load = os.loadavg()[0], cpus = os.cpus().length || 1;
  add('server', 'Servidor da aplicação', load / cpus > 1.5 ? 'warn' : 'ok', `no ar há ${Math.floor((Date.now() - started) / 3600000)} h · memória ${(mem.rss / 1048576).toFixed(0)} MB · carga ${load.toFixed(2)} (${cpus} CPU)`);

  try {
    const st = fs.statfsSync(process.env.BACKUP_DIR || '/');
    const free = st.bavail * st.bsize, total = st.blocks * st.bsize, pct = total ? (free / total) * 100 : 100;
    add('disk', 'Espaço em disco', pct < 10 ? 'error' : pct < 20 ? 'warn' : 'ok', `${(free / 1073741824).toFixed(1)} GB livres de ${(total / 1073741824).toFixed(1)} GB (${pct.toFixed(0)}%)`);
  } catch (e) { add('disk', 'Espaço em disco', 'warn', 'não foi possível medir: ' + e.message); }

  const b = (await db.query(`SELECT (SELECT finished_at FROM backups WHERE kind <> 'company' AND status='verified' ORDER BY id DESC LIMIT 1) AS last_ok,
      (SELECT status FROM backups WHERE kind <> 'company' ORDER BY id DESC LIMIT 1) AS last_status,
      (SELECT finished_at FROM backups WHERE kind <> 'company' AND error LIKE 'cópia externa:%' ORDER BY id DESC LIMIT 1) AS last_offsite`)).rows[0];
  const ageH = b.last_ok ? (Date.now() - new Date(b.last_ok)) / 3600000 : null;
  add('backup', 'Backup automático', !b.last_ok ? 'error' : ageH > 30 || b.last_status === 'failed' ? 'error' : 'ok',
    b.last_ok ? `último backup verificado há ${ageH.toFixed(0)} h${b.last_status === 'failed' ? ' · a última tentativa falhou' : ''}` : 'nenhum backup verificado ainda');
  const offOn = integ.status().offsite_backup;
  const offAge = b.last_offsite ? (Date.now() - new Date(b.last_offsite)) / 3600000 : null;
  add('offsite', 'Cópia do backup na nuvem (R2)', !offOn ? 'pending' : offAge == null || offAge > 30 ? 'error' : 'ok',
    !offOn ? 'não configurada' : offAge == null ? 'nenhuma cópia enviada ainda' : `última cópia há ${offAge.toFixed(0)} h`);

  const smtpOn = Boolean(integ.get('smtp_host'));
  if (!smtpOn) add('smtp', 'E-mail de envio', 'pending', 'não configurado: os e-mails ficam pendentes');
  else if (deep) { const t = await timed(async () => (await require('../lib/mailer').getTransport()).verify(), 10000); add('smtp', 'E-mail de envio', t.ok ? 'ok' : 'error', t.ok ? `servidor ${integ.get('smtp_host')} respondeu em ${t.ms} ms` : t.error); }
  else add('smtp', 'E-mail de envio', 'ok', `configurado (${integ.get('smtp_host')})`);

  const mpOn = require('./mercadopago').enabled();
  if (!mpOn) add('mp', 'Mercado Pago (mensalidades)', 'pending', 'não configurado: cobranças sem link de pagamento online');
  else if (deep) { const t = await timed(() => require('./mercadopago').testToken(), 10000); add('mp', 'Mercado Pago (mensalidades)', t.ok ? 'ok' : 'error', t.ok ? `conta ${t.v.account} respondeu em ${t.ms} ms` : t.error); }
  else {
    const ev = (await db.query("SELECT count(*) FILTER (WHERE error IS NOT NULL) AS err, count(*) AS total FROM gateway_events WHERE created_at > now() - interval '24 hours'")).rows[0];
    add('mp', 'Mercado Pago (mensalidades)', Number(ev.err) > 0 ? 'warn' : 'ok', `configurado · avisos nas últimas 24 h: ${ev.total}${Number(ev.err) ? ` (${ev.err} com erro)` : ''}`);
  }

  const tickAge = lastTick.at ? (Date.now() - lastTick.at) / 60000 : null;
  const daily = (await db.query("SELECT value->>'stamp' AS d, updated_at FROM system_settings WHERE key='sched_daily_job'")).rows[0];
  add('scheduler', 'Agendador (rotinas automáticas)', tickAge == null ? (process.env.NODE_ENV === 'test' ? 'ok' : 'warn') : tickAge > 25 ? 'error' : 'ok',
    `${tickAge == null ? 'sem execução registrada neste processo' : `última execução há ${tickAge.toFixed(0)} min`} · rotina diária: ${daily?.d || 'nunca'}`);

  const rank = { error: 3, warn: 2, pending: 1, ok: 0 };
  const worst = items.reduce((w, i) => (rank[i.status] > rank[w] ? i.status : w), 'ok');
  return { status: worst, checked_at: new Date().toISOString(), items };
}

async function alert(day = new Date().toISOString().slice(0, 10)) {
  const h = await check();
  const bad = h.items.filter((i) => i.status === 'error');
  for (const i of bad) {
    const key = `health_alert_${i.key}`;
    const r = await db.query(`INSERT INTO system_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()
      WHERE system_settings.value->>'day' IS DISTINCT FROM $3 RETURNING key`, [key, JSON.stringify({ day }), day]);
    if (!r.rowCount) continue;
    await db.query("INSERT INTO notifications (kind, title, body) VALUES ('health', $1, $2)", [`Problema: ${i.name}`, i.detail]);
    const admins = (await db.query("SELECT email FROM users WHERE role='admin' AND status='active'")).rows;
    for (const a of admins) await sendMail({ to: a.email, subject: `[ARCA] Alerta: ${i.name}`, text: `${i.name}: ${i.detail}\n\nVeja em Saúde do sistema no painel administrativo.` });
  }
  return { problems: bad.length };
}

module.exports = { check, alert, markTick };
