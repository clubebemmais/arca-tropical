// Avisos diarios por e-mail para a loja: estoque baixo, lotes vencendo e contas a pagar vencendo.
// Um e-mail por loja por dia (controle em store_alert_log). Sem SMTP configurado o envio fica pendente.
const db = require('../db');
const storeSettings = require('../lib/storeSettings');
const { sendMail } = require('../lib/mailer');

const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dt = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };

async function collect(companyId, cfg) {
  const out = { low: [], expiring: [], payables: [] };
  if (cfg.alerts.low_stock) out.low = (await db.query(`SELECT p.name, p.unit, p.min_stock, COALESCE(sum(st.quantity),0) AS quantity FROM products p
    LEFT JOIN stock st ON st.product_id=p.id WHERE p.company_id=$1 AND p.active AND p.kind='simple' AND p.min_stock > 0 GROUP BY p.id
    HAVING COALESCE(sum(st.quantity),0) <= p.min_stock ORDER BY quantity LIMIT 50`, [companyId])).rows;
  if (cfg.alerts.expiring) out.expiring = (await db.query(`SELECT p.name, m.lot, m.expires_on FROM stock_movements m JOIN products p ON p.id=m.product_id
    WHERE m.company_id=$1 AND m.expires_on IS NOT NULL AND m.expires_on BETWEEN CURRENT_DATE AND CURRENT_DATE + 7 AND m.quantity > 0
    GROUP BY p.name, m.lot, m.expires_on ORDER BY m.expires_on LIMIT 50`, [companyId])).rows;
  if (cfg.alerts.payables) out.payables = (await db.query(`SELECT description, amount, due_date FROM accounts_payable
    WHERE company_id=$1 AND status='open' AND due_date <= CURRENT_DATE + 3 ORDER BY due_date LIMIT 50`, [companyId])).rows;
  return out;
}

function compose(name, d) {
  const lines = [`Resumo diário da loja ${name}`, ''];
  if (d.payables.length) { lines.push('CONTAS A PAGAR VENCIDAS OU VENCENDO EM ATÉ 3 DIAS'); d.payables.forEach((p) => lines.push(`- ${dt(p.due_date)}  ${brl(p.amount)}  ${p.description}`)); lines.push(''); }
  if (d.low.length) { lines.push('ESTOQUE BAIXO'); d.low.forEach((p) => lines.push(`- ${p.name}: ${Number(p.quantity)} ${p.unit} (mínimo ${Number(p.min_stock)})`)); lines.push(''); }
  if (d.expiring.length) { lines.push('LOTES VENCENDO NOS PRÓXIMOS 7 DIAS'); d.expiring.forEach((p) => lines.push(`- ${p.name}${p.lot ? ' (lote ' + p.lot + ')' : ''}: vence em ${dt(p.expires_on)}`)); lines.push(''); }
  lines.push('Acesse o painel para mais detalhes: ' + (process.env.APP_URL || 'https://arcasistemas.online'), '', 'Para parar de receber, desative os avisos em Configurações da loja.');
  return lines.join('\n');
}

async function runForCompany(companyId, { force = false, day = require('../lib/day').localDay() } = {}) {
  const cfg = await storeSettings.get(companyId);
  if (!force && !cfg.alerts.enabled) return { sent: false, reason: 'desativado' };
  if (!cfg.alerts.email) return { sent: false, reason: 'Informe o e-mail que receberá os avisos' };
  const d = await collect(companyId, cfg);
  const count = d.low.length + d.expiring.length + d.payables.length;
  if (!count && !force) return { sent: false, reason: 'nada a avisar' };
  if (!force) {
    const ins = await db.query('INSERT INTO store_alert_log (company_id, kind, sent_on) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [companyId, 'daily', day]);
    if (!ins.rowCount) return { sent: false, reason: 'já enviado hoje' };
  }
  const name = (await db.query('SELECT trade_name FROM companies WHERE id=$1', [companyId])).rows[0].trade_name;
  const text = count ? compose(name, d) : `Teste de avisos da loja ${name}: no momento não há estoque baixo, lotes vencendo nem contas a vencer.`;
  const r = await sendMail({ to: cfg.alerts.email, subject: `[${name}] ${count ? `${count} aviso(s) da loja` : 'Teste de avisos'}`, text });
  return { sent: r.delivered, pending_smtp: !r.delivered && !r.error, error: r.error, items: count, to: cfg.alerts.email };
}

async function runAll(day) {
  const { rows } = await db.query(`SELECT c.id FROM companies c JOIN subscriptions s ON s.company_id=c.id AND s.status IN ('trial','active','expiring','overdue')
    WHERE c.status NOT IN ('blocked','cancelled','suspended') AND (c.settings->'alerts'->>'enabled')::boolean IS TRUE`);
  let sent = 0;
  for (const r of rows) { try { if ((await runForCompany(r.id, { day })).sent) sent++; } catch (e) { console.error('[avisos]', r.id, e.message); } }
  return { companies: rows.length, sent };
}

module.exports = { runForCompany, runAll, collect };
