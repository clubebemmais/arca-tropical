// Envio de e-mail via SMTP (configurado no .env ou em Configuracoes -> Integracoes).
// Sem SMTP as mensagens ficam em memoria/log e o sistema informa que a integracao esta pendente.
const integ = require('./integrations');
const outbox = [];
let transport = null;
let transportKey = '';

async function getTransport() {
  await integ.load();
  const host = integ.get('smtp_host');
  if (!host) return null;
  const port = Number(integ.get('smtp_port') || 465);
  const key = [host, port, integ.get('smtp_user'), integ.get('smtp_pass'), integ.get('smtp_secure')].join('|');
  if (!transport || key !== transportKey) {
    const nodemailer = require('nodemailer');
    const secureCfg = integ.get('smtp_secure');
    transport = nodemailer.createTransport({
      host, port,
      secure: secureCfg == null ? port === 465 : String(secureCfg) === 'true',
      auth: integ.get('smtp_user') ? { user: integ.get('smtp_user'), pass: integ.get('smtp_pass') } : undefined,
    });
    transportKey = key;
  }
  return transport;
}

async function sendMail({ to, subject, text }) {
  const t = await getTransport();
  if (!t) {
    outbox.push({ to, subject, text, at: new Date() });
    if (outbox.length > 200) outbox.shift();
    if (process.env.NODE_ENV !== 'test') console.log(`[e-mail pendente de SMTP] para=${to} assunto="${subject}"`);
    return { delivered: false };
  }
  try {
    await t.sendMail({ from: integ.get('smtp_from') || integ.get('smtp_user'), to, subject, text });
    return { delivered: true };
  } catch (e) {
    console.error('[smtp] falha ao enviar:', e.message);
    return { delivered: false, error: e.message };
  }
}

const smtpConfigured = () => Boolean(integ.get('smtp_host'));

module.exports = { sendMail, outbox, smtpConfigured, getTransport };
