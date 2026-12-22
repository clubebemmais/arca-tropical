// Saude do cliente: nota de 0 a 100 por loja a partir do uso do sistema, das faturas e dos chamados.
// Serve para achar quem pode cancelar e falar com o cliente antes.
const db = require('../db');

const SQL = `
SELECT c.id, c.trade_name, c.created_at, c.owner_name, c.owner_email, COALESCE(c.owner_whatsapp, c.whatsapp, c.owner_phone, c.phone) AS phone,
       c.status, s.status AS sub_status, s.current_period_end, p.name AS plan, (s.price - s.discount) AS price, s.billing_cycle,
       r.full_name AS reseller, c.reseller_id, c.health_level,
       (SELECT max(created_at) FROM sales x WHERE x.company_id=c.id AND x.status='completed') AS last_sale,
       (SELECT count(*)::int FROM sales x WHERE x.company_id=c.id AND x.status='completed' AND x.created_at > now() - interval '14 days') AS sales14,
       (SELECT count(*)::int FROM sales x WHERE x.company_id=c.id AND x.status='completed' AND x.created_at BETWEEN now() - interval '56 days' AND now() - interval '14 days') AS sales_prev42,
       (SELECT max(last_login_at) FROM users u WHERE u.company_id=c.id) AS last_login,
       (SELECT count(*)::int FROM subscription_payments sp WHERE sp.company_id=c.id AND sp.status='pending' AND sp.due_date < CURRENT_DATE) AS overdue_inv,
       (SELECT COALESCE(sum(amount),0) FROM subscription_payments sp WHERE sp.company_id=c.id AND sp.status='pending' AND sp.due_date < CURRENT_DATE) AS overdue_amount,
       (SELECT count(*)::int FROM subscription_payments sp WHERE sp.company_id=c.id AND sp.status='confirmed' AND sp.paid_at::date > sp.due_date + 2 AND sp.paid_at > now() - interval '180 days') AS late_paid,
       (SELECT count(*)::int FROM support_tickets t WHERE t.company_id=c.id AND t.status IN ('open','waiting')) AS open_tickets,
       (SELECT count(*)::int FROM support_tickets t WHERE t.company_id=c.id AND t.category='problema' AND t.created_at > now() - interval '30 days') AS problems30,
       (SELECT count(*)::int FROM products pr WHERE pr.company_id=c.id) AS products,
       (SELECT max(created_at) FROM customer_contacts cc WHERE cc.company_id=c.id) AS last_contact
  FROM companies c
  LEFT JOIN subscriptions s ON s.company_id=c.id AND s.status NOT IN ('cancelled','ended')
  LEFT JOIN plans p ON p.id=s.plan_id
  LEFT JOIN resellers r ON r.id=c.reseller_id
 WHERE NOT c.is_demo AND c.status NOT IN ('cancelled','deleted') AND ($1::bigint[] IS NULL OR c.id = ANY($1))`;

const daysSince = (d) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 864e5) : null);

function score(r) {
  let s = 100;
  const reasons = [];
  const pen = (n, text, area) => { s -= n; reasons.push({ points: n, text, area }); };
  const age = daysSince(r.created_at);
  const ds = daysSince(r.last_sale), dl = daysSince(r.last_login);
  // Uso
  if (ds == null) { if (age > 7) pen(30, 'Ainda não registrou nenhuma venda', 'uso'); }
  else if (ds > 14) pen(30, `Sem vendas há ${ds} dias`, 'uso');
  else if (ds > 7) pen(15, `Sem vendas há ${ds} dias`, 'uso');
  const avg14 = r.sales_prev42 / 3;
  if (avg14 >= 10 && r.sales14 < avg14 * 0.5) pen(15, `Vendas caíram ${Math.round((1 - r.sales14 / avg14) * 100)}% nas últimas 2 semanas`, 'uso');
  if (dl == null) { if (age > 3) pen(15, 'Ninguém da loja entrou no sistema', 'uso'); }
  else if (dl > 14) pen(15, `Ninguém entra no sistema há ${dl} dias`, 'uso');
  else if (dl > 7) pen(5, `Último acesso há ${dl} dias`, 'uso');
  if (r.products < 5 && age > 7) pen(10, `Só ${r.products} produto(s) cadastrado(s)`, 'uso');
  // Faturas
  if (r.overdue_inv > 0) pen(25, `${r.overdue_inv} fatura(s) vencida(s)`, 'faturas');
  if (r.late_paid >= 2) pen(10, `Pagou ${r.late_paid} faturas com atraso nos últimos 6 meses`, 'faturas');
  if (['suspended', 'pending'].includes(r.sub_status)) pen(20, r.sub_status === 'suspended' ? 'Assinatura suspensa' : 'Assinatura aguardando pagamento', 'faturas');
  // Suporte
  if (r.open_tickets >= 2) pen(10, `${r.open_tickets} chamados em aberto`, 'suporte');
  if (r.problems30 >= 3) pen(10, `${r.problems30} problemas relatados em 30 dias`, 'suporte');
  s = Math.max(0, Math.min(100, s));
  const level = s >= 70 ? 'saudavel' : s >= 40 ? 'atencao' : 'risco';
  const tags = [];
  if (r.sub_status === 'trial') tags.push('Em teste grátis');
  if (age <= 30) tags.push('Cliente novo');
  return { score: s, level, reasons, tags, days_no_sale: ds, days_no_login: dl, days_since_contact: daysSince(r.last_contact) };
}

async function list(ids = null) {
  const rows = (await db.query(SQL, [ids])).rows;
  return rows.map((r) => ({ ...r, overdue_amount: Number(r.overdue_amount), ...score(r) }))
    .sort((a, b) => a.score - b.score || String(a.trade_name).localeCompare(b.trade_name));
}
async function forCompany(id) { return (await list([Number(id)]))[0] || null; }

module.exports = { list, forCompany, score };
