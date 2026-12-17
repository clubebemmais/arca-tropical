// Envio de e-mail. Sem SMTP configurado, as mensagens ficam em memoria/log
// (modo desenvolvimento) e o sistema informa que a integracao esta pendente.
const outbox = [];
let transport = null;

function getTransport() {
  if (!process.env.SMTP_HOST) return null;
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

async function sendMail({ to, subject, text }) {
  const t = getTransport();
  if (!t) {
    outbox.push({ to, subject, text, at: new Date() });
    if (outbox.length > 200) outbox.shift();
    if (process.env.NODE_ENV !== 'test') console.log(`[e-mail pendente de SMTP] para=${to} assunto="${subject}"`);
    return { delivered: false };
  }
  await t.sendMail({ from: process.env.SMTP_FROM || 'ARCA TROPICAL <no-reply@localhost>', to, subject, text });
  return { delivered: true };
}

const smtpConfigured = () => Boolean(process.env.SMTP_HOST);

module.exports = { sendMail, outbox, smtpConfigured };
