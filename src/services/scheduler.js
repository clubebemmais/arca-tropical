// Agendador interno: rotina diaria de assinaturas/comissoes e backups automaticos.
// Seguro com varias instancias: a rotina usa advisory lock e o controle de "ja executado hoje" fica no banco.
const db = require('../db');
const billing = require('./billing');
const backup = require('./backup');

async function alreadyRan(key, stamp) {
  const r = await db.query(`INSERT INTO system_settings (key, value) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now() WHERE system_settings.value->>'stamp' IS DISTINCT FROM $3 RETURNING key`,
  [key, JSON.stringify({ stamp }), stamp]);
  return r.rowCount === 0;
}

async function tick(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const hour = Number(process.env.BACKUP_HOUR || 3);
  try {
    await require('./mercadopago').reconcilePending().catch(() => {});
    if (!(await alreadyRan('sched_daily_job', day))) {
      const s = await billing.runDailyJob(day);
      console.log('[agendador] rotina diária', s);
    }
    if (now.getHours() >= hour && !(await alreadyRan('sched_backup_daily', day))) {
      await backup.fullBackup('daily');
      if (now.getDay() === 0 && !(await alreadyRan('sched_backup_weekly', day))) await backup.fullBackup('weekly');
      if (now.getDate() === 1 && !(await alreadyRan('sched_backup_monthly', day))) await backup.fullBackup('monthly');
    }
  } catch (e) {
    console.error('[agendador] falha:', e.message);
  }
}

function startScheduler() {
  tick();
  return setInterval(tick, 10 * 60 * 1000);
}

module.exports = { startScheduler, tick };
