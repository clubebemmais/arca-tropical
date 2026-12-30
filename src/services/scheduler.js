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
  const day = require('../lib/day').localDay(now);
  const hour = Number(process.env.BACKUP_HOUR || 3);
  try {
    require('./health').markTick();
    await require('./mercadopago').reconcilePending().catch(() => {});
    await require('./demo').purgeExpired().catch((e) => console.error('[demo]', e.message));
    await require('./health').alert(day).catch((e) => console.error('[saude]', e.message));
    await require('../routes/store-ops').runAll(now).then((r) => (r.charges || r.paid || r.reminders || r.summaries) && console.log('[agendador] lojas', r)).catch((e) => console.error('[lojas]', e.message));
    await require('../routes/site-ops').runAll().catch((e) => console.error('[site]', e.message));
    await require('../routes/reseller-ops').runAll(now).catch((e) => console.error('[revenda]', e.message));
    await require('../routes/master-ops').taskReminders().catch((e) => console.error('[tarefas]', e.message));
    await require('../services/nfse').run().then((r) => r.created && console.log('[agendador] NFS-e', r)).catch((e) => console.error('[nfse]', e.message));
    await require('../routes/master-pro').slaCheck().catch((e) => console.error('[sla]', e.message));
    if (!(await alreadyRan('sched_daily_job', day))) {
      const s = await billing.runDailyJob(day);
      console.log('[agendador] rotina diária', s);
    }
    if (!(await alreadyRan('sched_accounting', day))) console.log('[agendador] guias do contador', await require('./accounting').dailyReminders(day));
    if (!(await alreadyRan('sched_dunning', day))) console.log('[agendador] cobrança automática', await require('./dunning').run(day));
    const localHour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: process.env.APP_TIMEZONE || 'America/Sao_Paulo' }).format(now));
    if (localHour >= 7 && !(await alreadyRan('sched_card_plans', day))) console.log('[agendador] mensalidades no cartão', await require('../routes/store-more').syncCards().catch((e) => ({ erro: e.message })));
    { const mk = await require('../routes/store-market').syncAll().catch((e) => ({ erro: e.message })); if (mk.erro || mk.accounts) console.log('[agendador] marketplaces', JSON.stringify(mk)); } // sem contas ligadas nao enche o registro
    if (localHour >= 9 && !(await alreadyRan('sched_wa_credit', day))) console.log('[agendador] WhatsApp crediário', await require('../routes/store-connect').creditReminders(day).catch((e) => ({ erro: e.message })));
    if (localHour >= 8 && !(await alreadyRan('sched_churn', day))) console.log('[agendador] risco de cancelamento', await require('./churnAlert').run().catch((e) => ({ erro: e.message })));
    if (localHour >= Number(process.env.STORE_ALERTS_HOUR || 7) && !(await alreadyRan('sched_store_alerts', day))) {
      const a = await require('./storeAlerts').runAll(day);
      console.log('[agendador] resumo mensal', await require('./monthlyReport').runAll(day));
      console.log('[agendador] avisos das lojas', a);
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
  require('./ifood').startPoller();
  return setInterval(tick, 10 * 60 * 1000);
}

module.exports = { startScheduler, tick };
