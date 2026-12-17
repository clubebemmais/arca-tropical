const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const BCRYPT_COST = Number(process.env.BCRYPT_COST || 12);

const hashPassword = (pwd) => bcrypt.hash(pwd, BCRYPT_COST);
const verifyPassword = (pwd, hash) => bcrypt.compare(pwd, hash);

function validatePasswordStrength(pwd) {
  if (typeof pwd !== 'string' || pwd.length < 10) return 'mínimo de 10 caracteres';
  if (!/[a-z]/.test(pwd) || !/[A-Z]/.test(pwd)) return 'use letras maiúsculas e minúsculas';
  if (!/\d/.test(pwd)) return 'inclua ao menos um número';
  return null;
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function temporaryPassword() {
  // 14 caracteres garantindo maiuscula, minuscula e numero
  const base = crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x');
  return 'Ar' + base + Math.floor(10 + Math.random() * 89);
}

// ---------- TOTP (RFC 6238) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  let bits = 0, value = 0; const out = [];
  for (const ch of str.replace(/=+$/, '').toUpperCase()) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function hotp(secretB32, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secretB32)).update(buf).digest();
  const off = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, '0');
}
function totpGenerate(secret, at = Date.now()) {
  return hotp(secret, Math.floor(at / 30000));
}
function totpVerify(secret, token, at = Date.now()) {
  if (!/^\d{6}$/.test(String(token || ''))) return false;
  const step = Math.floor(at / 30000);
  for (const d of [-1, 0, 1]) {
    const expected = hotp(secret, step + d);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(token)))) return true;
  }
  return false;
}
const totpNewSecret = () => base32Encode(crypto.randomBytes(20));
const totpUri = (secret, email) =>
  `otpauth://totp/${encodeURIComponent('ARCA TROPICAL:' + email)}?secret=${secret}&issuer=${encodeURIComponent('ARCA TROPICAL')}`;

// Criptografia simetrica para segredos em repouso (ex.: segredo TOTP)
function encKey() {
  const k = process.env.APP_ENCRYPTION_KEY;
  if (!k) throw new Error('APP_ENCRYPTION_KEY não configurada');
  return crypto.createHash('sha256').update(k).digest();
}
function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}
function decrypt(payload) {
  const [iv, tag, data] = payload.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

module.exports = {
  hashPassword, verifyPassword, validatePasswordStrength, randomToken, sha256, temporaryPassword,
  totpGenerate, totpVerify, totpNewSecret, totpUri, encrypt, decrypt,
};
