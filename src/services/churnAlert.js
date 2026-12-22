// Aviso de cliente com risco de cancelar: uma vez por dia confere a nota de saude de cada loja e avisa o
// administrador (sino e e-mail) e o revendedor da loja quando ela entra na faixa de risco.
const db = require('../db');
const health = require('./customerHealth');
const { sendMail, smtpConfigured } = require('../lib/mailer');

async function run() {
  const rows = await health.list();
  const fresh = [];
  for (const r of rows) {
    if (r.level === 'risco' && r.health_level && r.health_level !== 'risco') fresh.push(r);
    if (r.level !== r.health_level) await db.query('UPDATE companies SET health_level=$2, health_alerted_at=CASE WHEN $2=\'risco\' THEN now() ELSE health_alerted_at END WHERE id=$1', [r.id, r.level]);
  }
  if (!fresh.length) return { checked: rows.length, new_risk: 0 };
  const why = (r) => r.reasons.map((x) => x.text).slice(0, 3).join('; ') || 'nota baixa';
  const lines = fresh.map((r) => `• ${r.trade_name} (nota ${r.score}): ${why(r)}`);
  await db.query("INSERT INTO notifications (kind, title, body) VALUES ('churn_risk', $1, $2)",
    [fresh.length === 1 ? `🔴 ${fresh[0].trade_name} entrou em risco de cancelar` : `🔴 ${fresh.length} clientes entraram em risco de cancelar`, lines.join('\n').slice(0, 1500)]);
  const notifyReseller = require('../routes/reseller-ops').notify;
  for (const r of fresh) if (r.reseller_id) await notifyReseller(null, r.reseller_id, `🔴 ${r.trade_name} pode cancelar`, `${why(r)}. Vale uma ligação ou mensagem hoje.`).catch(() => null);
  if (smtpConfigured()) {
    const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
    const admins = (await db.query("SELECT email FROM users WHERE role='admin' AND status='active'")).rows;
    for (const a of admins) await sendMail({ to: a.email, subject: `[ARCA] ${fresh.length} cliente(s) com risco de cancelar`, text: `${lines.join('\n')}\n\nVeja a lista com a mensagem pronta para chamar cada um: ${appUrl}/#/master/saude-clientes?nivel=risco` }).catch(() => null);
  }
  return { checked: rows.length, new_risk: fresh.length };
}

module.exports = { run };
