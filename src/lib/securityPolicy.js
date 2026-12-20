// Politica de seguranca: verificacao em duas etapas obrigatoria por perfil e alerta de acesso por aparelho novo.
const crypto = require('crypto');
const db = require('../db');

const DEFAULT = { require_2fa: { owner: false, manager: false, finance: false, reseller: false, accountant: false, staff: false }, new_device_alert: true };
let cache = null, cachedAt = 0;
async function get() {
  if (cache && Date.now() - cachedAt < 30000) return cache;
  const v = (await db.query("SELECT value FROM system_settings WHERE key='security'").catch(() => ({ rows: [] }))).rows[0]?.value || {};
  cache = { ...DEFAULT, ...v, require_2fa: { ...DEFAULT.require_2fa, ...(v.require_2fa || {}) } }; cachedAt = Date.now();
  return cache;
}
function reset() { cache = null; }
const roleKey = (role) => (['owner', 'manager', 'finance', 'reseller', 'accountant'].includes(role) ? role : role === 'admin' ? 'admin' : 'staff');

/** O usuario precisa configurar a verificacao em duas etapas (codigo do app ou digital/rosto) antes de usar o sistema? */
async function mustSetup2fa(user) {
  if (user.totp_enabled || user.has_passkey) return false;
  if (user.role === 'admin') return true;
  const p = await get();
  return Boolean(p.require_2fa[roleKey(user.role)]);
}

function deviceLabel(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Outro sistema';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  return `${br} · ${os}`;
}
const ipPrefix = (ip = '') => { const v4 = String(ip).replace(/^::ffff:/, ''); if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return v4.split('.').slice(0, 2).join('.'); return String(ip).split(':').slice(0, 3).join(':'); };

/** Registra o aparelho do acesso. Na primeira vez de um aparelho diferente, avisa o dono da conta (sino, celular e e-mail). */
async function checkDevice(req, user) {
  const label = deviceLabel(req.headers['user-agent'] || '');
  const fp = crypto.createHash('sha256').update(`${label}|${ipPrefix(req.ip)}`).digest('hex').slice(0, 32);
  const known = (await db.query('SELECT fingerprint FROM user_known_devices WHERE user_id=$1', [user.id])).rows;
  const ins = await db.query(`INSERT INTO user_known_devices (user_id, fingerprint, label, ip) VALUES ($1,$2,$3,$4)
    ON CONFLICT (user_id, fingerprint) DO UPDATE SET last_seen=now(), ip=$4 RETURNING (xmax = 0) AS created`, [user.id, fp, label, req.ip]);
  if (!ins.rows[0].created || !known.length) return false; // aparelho ja conhecido, ou primeiro acesso da conta
  if (!(await get()).new_device_alert) return false;
  const when = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: process.env.APP_TIMEZONE || 'America/Sao_Paulo' }).format(new Date());
  const body = `${label}, IP ${req.ip}, em ${when}. Se não foi você, troque a senha agora e encerre as sessões em Minha conta.`;
  await db.query("INSERT INTO notifications (company_id, user_id, kind, title, body) VALUES ($1,$2,'security','🔐 Novo acesso à sua conta',$3)", [user.company_id || null, user.id, body]);
  try {
    const { sendMail } = require('./mailer');
    await sendMail({ to: user.email, subject: 'Novo acesso à sua conta ARCA PRO', text: `Olá, ${String(user.name || '').split(' ')[0]}!\n\nSua conta foi acessada de um aparelho novo: ${body}\n\nSe foi você, pode ignorar este aviso.` });
  } catch (e) { console.error('[seguranca] e-mail', e.message); }
  return true;
}

module.exports = { get, reset, mustSetup2fa, checkDevice, deviceLabel, roleKey };
