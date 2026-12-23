// Resumo mensal da loja por e-mail: vendas, lucro, campeoes de venda e contas do proximo mes.
// Enviado automaticamente nos primeiros dias do mes para o proprietario (uma vez por mes).
const db = require('../db');
const storeSettings = require('../lib/storeSettings');
const { sendMail } = require('../lib/mailer');
const { localDay } = require('../lib/day');

const r2 = (v) => Math.round(Number(v) * 100) / 100;
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const shift = (m, k) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + k, 15)); return d.toISOString().slice(0, 7); };
const prevMonth = (day = localDay()) => shift(day.slice(0, 7), -1);
const label = (m) => new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const pct = (a, b) => (b > 0 ? Math.round((a - b) / b * 1000) / 10 : null);
const TZ = "AT TIME ZONE 'America/Sao_Paulo'";

async function salesOf(companyId, m) {
  return (await db.query(`SELECT COALESCE(sum(total - returned_total),0) AS total, COALESCE(sum(cost_total - returned_cost),0) AS cost, count(*)::int AS n, COALESCE(sum(discount),0) AS discount
    FROM sales WHERE company_id=$1 AND status='completed' AND to_char(created_at ${TZ},'YYYY-MM')=$2`, [companyId, m])).rows[0];
}

async function build(companyId, month) {
  const co = (await db.query('SELECT trade_name, owner_email, owner_name FROM companies WHERE id=$1', [companyId])).rows[0];
  const cur = await salesOf(companyId, month), prev = await salesOf(companyId, shift(month, -1)), ly = await salesOf(companyId, shift(month, -12));
  const total = Number(cur.total), cost = Number(cur.cost);
  const expenses = Number((await db.query(`SELECT COALESCE(sum(amount),0) AS v FROM financial_transactions WHERE company_id=$1 AND kind='expense' AND to_char(occurred_on,'YYYY-MM')=$2`, [companyId, month])).rows[0].v);
  const top = (await db.query(`SELECT p.name, sum(i.quantity) AS qty, sum(i.total) AS total, sum(i.total - i.unit_cost * i.quantity) AS profit FROM sale_items i JOIN sales s ON s.id=i.sale_id JOIN products p ON p.id=i.product_id
    WHERE s.company_id=$1 AND s.status='completed' AND to_char(s.created_at ${TZ},'YYYY-MM')=$2 GROUP BY p.name ORDER BY sum(i.total) DESC LIMIT 5`, [companyId, month])).rows
    .map((r) => ({ name: r.name, qty: Number(r.qty), total: r2(r.total), profit: r2(r.profit) }));
  const bestDay = (await db.query(`SELECT to_char(created_at ${TZ},'YYYY-MM-DD') AS d, sum(total - returned_total) AS t FROM sales WHERE company_id=$1 AND status='completed' AND to_char(created_at ${TZ},'YYYY-MM')=$2 GROUP BY 1 ORDER BY 2 DESC LIMIT 1`, [companyId, month])).rows[0];
  const pays = (await db.query(`SELECT p.method, sum(p.amount) AS v FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.company_id=$1 AND s.status='completed' AND to_char(s.created_at ${TZ},'YYYY-MM')=$2 GROUP BY 1 ORDER BY 2 DESC`, [companyId, month])).rows.map((r) => ({ method: r.method, total: r2(r.v) }));
  const newCustomers = (await db.query(`SELECT count(*)::int AS n FROM customers WHERE company_id=$1 AND to_char(created_at ${TZ},'YYYY-MM')=$2`, [companyId, month])).rows[0].n;
  const next = shift(month, 1);
  const payNext = Number((await db.query(`SELECT COALESCE(sum(amount),0) AS v FROM accounts_payable WHERE company_id=$1 AND status='open' AND to_char(due_date,'YYYY-MM') <= $2`, [companyId, next])).rows[0].v);
  const recNext = Number((await db.query(`SELECT COALESCE(sum(amount),0) AS v FROM accounts_receivable WHERE company_id=$1 AND status='open' AND to_char(due_date,'YYYY-MM') <= $2`, [companyId, next])).rows[0].v);
  const s = await storeSettings.get(companyId);
  const goal = Number(s.goals?.store || 0);
  const gross = r2(total - cost);
  return {
    month, month_label: label(month), store: co.trade_name,
    sales: { total: r2(total), count: cur.n, ticket: cur.n ? r2(total / cur.n) : 0, discount: r2(cur.discount), vs_prev_pct: pct(total, Number(prev.total)), prev_total: r2(prev.total), vs_last_year_pct: pct(total, Number(ly.total)) },
    profit: { gross, margin_pct: total ? Math.round(gross / total * 1000) / 10 : null, expenses: r2(expenses), result: r2(gross - expenses) },
    top, best_day: bestDay ? { day: bestDay.d, total: r2(bestDay.t) } : null, payments: pays, new_customers: newCustomers,
    goal: goal ? { goal, pct: Math.round(total / goal * 1000) / 10, hit: total >= goal } : null,
    next: { month: next, month_label: label(next), payables: r2(payNext), receivables: r2(recNext) },
  };
}

const PAY = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', transfer: 'Transferência', store_credit: 'Crediário' };
function compose(d) {
  const arrow = (v) => (v == null ? '' : v >= 0 ? ` (▲ ${String(v).replace('.', ',')}% vs mês anterior)` : ` (▼ ${String(Math.abs(v)).replace('.', ',')}% vs mês anterior)`);
  const L = [`Resumo de ${d.month_label} · ${d.store}`, ''];
  L.push(`VENDAS: ${brl(d.sales.total)}${arrow(d.sales.vs_prev_pct)}`, `  ${d.sales.count} venda(s) · ticket médio ${brl(d.sales.ticket)}`);
  if (d.goal) L.push(`  Meta do mês: ${brl(d.goal.goal)} · ${String(d.goal.pct).replace('.', ',')}% atingida${d.goal.hit ? ' 🎉' : ''}`);
  if (d.best_day) L.push(`  Melhor dia: ${d.best_day.day.split('-').reverse().join('/')} (${brl(d.best_day.total)})`);
  L.push('', `LUCRO BRUTO: ${brl(d.profit.gross)}${d.profit.margin_pct != null ? ` (margem ${String(d.profit.margin_pct).replace('.', ',')}%)` : ''}`, `DESPESAS LANÇADAS: ${brl(d.profit.expenses)}`, `RESULTADO: ${brl(d.profit.result)}`);
  if (d.top.length) { L.push('', 'CAMPEÕES DE VENDA'); d.top.forEach((t, i) => L.push(`  ${i + 1}. ${t.name} — ${brl(t.total)} (${t.qty} vendido(s))`)); }
  if (d.payments.length) L.push('', 'FORMAS DE PAGAMENTO: ' + d.payments.map((p) => `${PAY[p.method] || p.method} ${brl(p.total)}`).join(' · '));
  L.push('', `Clientes novos: ${d.new_customers}`, '', `PARA ${d.next.month_label.toUpperCase()}`, `  Contas a pagar até o fim do mês: ${brl(d.next.payables)}`, `  Contas a receber até o fim do mês: ${brl(d.next.receivables)}`);
  L.push('', 'Veja os detalhes em Relatórios: ' + (process.env.APP_URL || 'https://arcasistemas.online'), '', 'Para parar de receber, desligue o resumo mensal em Configurações da loja.');
  return L.join('\n');
}

async function send(companyId, month, { force = false } = {}) {
  const s = await storeSettings.get(companyId);
  if (!force && !s.monthly_report.enabled) return { sent: false, reason: 'desativado' };
  const co = (await db.query('SELECT owner_email, owner_name, COALESCE(owner_whatsapp, whatsapp, phone) AS owner_phone, is_demo, status FROM companies WHERE id=$1', [companyId])).rows[0];
  if (!co || co.is_demo) return { sent: false, reason: 'loja de demonstração' };
  const to = s.monthly_report.email || co.owner_email;
  const waOn = Boolean(s.whatsapp?.enabled && s.whatsapp?.events?.monthly?.on && co.owner_phone);
  if (!to && !waOn) return { sent: false, reason: 'sem e-mail' };
  if (!force) {
    const ins = await db.query("INSERT INTO store_alert_log (company_id, kind, sent_on) VALUES ($1,'monthly',$2) ON CONFLICT DO NOTHING", [companyId, month + '-01']);
    if (!ins.rowCount) return { sent: false, reason: 'já enviado' };
  }
  const d = await build(companyId, month);
  const r = to ? await sendMail({ to, subject: `[ARCA] Resumo de ${d.month_label} · ${d.store}`, text: compose(d) }) : null;
  let whatsapp = 'off';
  if (waOn) {
    const stale = Number((await db.query(`SELECT COALESCE(sum(st.quantity * p.cost),0) AS v FROM stock st JOIN products p ON p.id=st.product_id
      WHERE st.company_id=$1 AND st.quantity > 0 AND p.active AND NOT EXISTS (SELECT 1 FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE i.product_id=p.id AND s.status='completed' AND s.created_at > now() - interval '60 days')`, [companyId])).rows[0].v);
    const wa = require('./whatsapp');
    whatsapp = (await wa.send(companyId, 'monthly', co.owner_phone, [wa.first(co.owner_name) || 'tudo bem', d.month_label, d.store, brl(d.sales.total), brl(d.profit.gross), brl(stale)], force ? null : `monthly:${month}`)).status;
  }
  return { sent: true, to: to || null, delivered: r ? r?.delivered !== false : false, whatsapp, month };
}

/** Nos 3 primeiros dias do mes: envia o resumo do mes anterior para cada loja ativa. */
async function runAll(day = localDay()) {
  if (Number(day.slice(8, 10)) > 3) return { skipped: 'fora da janela' };
  const month = prevMonth(day);
  const cos = (await db.query("SELECT id FROM companies WHERE status='active' AND NOT is_demo")).rows;
  let sent = 0;
  for (const c of cos) { try { if ((await send(c.id, month)).sent) sent++; } catch (e) { console.error('[resumo mensal]', c.id, e.message); } }
  return { month, sent };
}

module.exports = { build, send, runAll, compose, prevMonth };
