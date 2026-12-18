// Cobranca automatica: lembretes por e-mail antes e depois do vencimento das faturas,
// com link de pagamento (Mercado Pago quando configurado). Uma mensagem por etapa por cobranca.
const db = require('../db');
const { sendMail } = require('../lib/mailer');

const STAGES = [
  { key: 'before3', offset: -3, subject: 'Sua fatura vence em 3 dias' },
  { key: 'due', offset: 0, subject: 'Sua fatura vence hoje' },
  { key: 'late1', offset: 1, subject: 'Fatura em aberto' },
  { key: 'late3', offset: 3, subject: 'Lembrete: fatura em atraso' },
  { key: 'late7', offset: 7, subject: 'Evite a suspensão do seu acesso' },
];
const appUrl = () => (process.env.APP_URL || 'https://arcasistemas.online').replace(/\/$/, '');
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dt = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);

async function payLink(paymentId) {
  const mp = require('./mercadopago');
  try { if (mp.enabled()) return (await mp.checkoutFor(paymentId)).url; } catch { /* sem link: usa o painel */ }
  return `${appUrl()}/#/loja/assinatura`;
}

function message(p, stage, link) {
  const late = stage.offset > 0;
  return [
    `Olá, ${p.owner_name || p.trade_name}!`, '',
    late ? `A fatura nº ${p.id} de ${p.trade_name} (plano ${p.plan}) no valor de ${brl(p.amount)} venceu em ${dt(p.due_date)} e ainda está em aberto.`
      : `A fatura nº ${p.id} de ${p.trade_name} (plano ${p.plan}) no valor de ${brl(p.amount)} vence em ${dt(p.due_date)}.`,
    '', 'Veja o que está incluído na fatura em Minha assinatura → Faturas. Se precisar, você pode parcelar a fatura por lá.', '', `Pague com Pix, boleto ou cartão por este link: ${link}`, '',
    late ? `Após ${p.grace_days} dias de atraso o sistema passa para o modo somente leitura (seus dados continuam preservados). O acesso volta na hora após a confirmação do pagamento.` : 'A confirmação é automática.',
    '', 'Se você já pagou, desconsidere esta mensagem.', '', 'Equipe ARCA TROPICAL SISTEMAS PRO',
  ].join('\n');
}

async function pending(where = '', params = []) {
  return (await db.query(`SELECT sp.id, sp.company_id, sp.amount, to_char(sp.due_date,'YYYY-MM-DD') AS due_date, c.trade_name, c.owner_name,
      COALESCE(c.owner_email, (SELECT email FROM users WHERE company_id=c.id AND role='owner' ORDER BY id LIMIT 1)) AS email,
      COALESCE(c.owner_whatsapp, c.whatsapp, c.owner_phone, c.phone) AS phone, pl.name AS plan, s.grace_days, s.status AS subscription_status
    FROM subscription_payments sp JOIN companies c ON c.id=sp.company_id JOIN subscriptions s ON s.id=sp.subscription_id JOIN plans pl ON pl.id=s.plan_id
    WHERE sp.status='pending' AND NOT c.is_demo AND s.status NOT IN ('cancelled','ended') ${where} ORDER BY sp.due_date`, params)).rows;
}

async function send(p, stage, { force = false } = {}) {
  if (!p.email) return { sent: false, reason: 'sem e-mail' };
  if (!force) {
    const ins = await db.query('INSERT INTO dunning_log (payment_id, company_id, stage, channel) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [p.id, p.company_id, stage.key, 'email']);
    if (!ins.rowCount) return { sent: false, reason: 'já enviado' };
  }
  const link = await payLink(p.id);
  const r = await sendMail({ to: p.email, subject: `${stage.subject} – ${p.trade_name}`, text: message(p, stage, link) });
  await db.query(`INSERT INTO dunning_log (payment_id, company_id, stage, channel, delivered) VALUES ($1,$2,$3,'email',$4)
    ON CONFLICT (payment_id, stage, channel) DO UPDATE SET delivered=EXCLUDED.delivered, sent_at=now()`, [p.id, p.company_id, force ? 'manual' : stage.key, r.delivered]);
  return { sent: true, delivered: r.delivered, to: p.email };
}

async function run(day = require('../lib/day').localDay()) {
  let sent = 0;
  for (const p of await pending()) {
    const diff = daysBetween(p.due_date, day);
    const stage = STAGES.find((s) => s.offset === diff);
    if (stage && (await send(p, stage)).sent) sent++;
  }
  return { sent };
}

async function sendNow(paymentId) {
  const p = (await pending('AND sp.id=$1', [paymentId]))[0];
  if (!p) return { sent: false, reason: 'Cobrança não está em aberto' };
  const today = require('../lib/day').localDay();
  const stage = daysBetween(p.due_date, today) > 0 ? STAGES[2] : STAGES[0];
  return send(p, stage, { force: true });
}

function whatsappText(p, link) {
  const late = daysBetween(p.due_date, require('../lib/day').localDay()) > 0;
  return `Olá, ${(p.owner_name || p.trade_name).split(' ')[0]}! Aqui é da ARCA TROPICAL SISTEMAS PRO. ${late ? `A fatura de ${brl(p.amount)} que venceu em ${dt(p.due_date)} ainda está em aberto.` : `Sua fatura de ${brl(p.amount)} vence em ${dt(p.due_date)}.`} Você pode pagar com Pix, boleto ou cartão por aqui: ${link}\n\nSe já pagou, pode desconsiderar. Obrigado!`;
}

module.exports = { run, sendNow, pending, payLink, whatsappText, STAGES, daysBetween };
