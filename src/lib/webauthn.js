// Entrar com digital/rosto (WebAuthn/passkeys) sem dependencias: CBOR minimo, leitura do authData e verificacao da assinatura.
const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Decodificador CBOR suficiente para attestationObject e chaves COSE. */
function cborDecode(buf) {
  let p = 0;
  const len = (ai) => {
    if (ai < 24) return ai;
    if (ai === 24) return buf[p++];
    if (ai === 25) { const v = buf.readUInt16BE(p); p += 2; return v; }
    if (ai === 26) { const v = buf.readUInt32BE(p); p += 4; return v; }
    if (ai === 27) { const v = Number(buf.readBigUInt64BE(p)); p += 8; return v; }
    throw new Error('CBOR: tamanho não suportado');
  };
  const item = () => {
    const b = buf[p++]; const mt = b >> 5, ai = b & 31;
    if (mt === 0) return len(ai);
    if (mt === 1) return -1 - len(ai);
    if (mt === 2) { const n = len(ai); const v = buf.subarray(p, p + n); p += n; return v; }
    if (mt === 3) { const n = len(ai); const v = buf.subarray(p, p + n).toString('utf8'); p += n; return v; }
    if (mt === 4) { const n = len(ai); const a = []; for (let i = 0; i < n; i++) a.push(item()); return a; }
    if (mt === 5) { const n = len(ai); const m = new Map(); for (let i = 0; i < n; i++) { const k = item(); m.set(k, item()); } return m; }
    if (mt === 7) { if (ai === 20) return false; if (ai === 21) return true; if (ai === 22 || ai === 23) return null; }
    throw new Error('CBOR: tipo não suportado');
  };
  const v = item();
  return { value: v, end: p };
}

function parseAuthData(ad) {
  const out = { rpIdHash: ad.subarray(0, 32), flags: ad[32], signCount: ad.readUInt32BE(33) };
  out.up = !!(out.flags & 1); out.uv = !!(out.flags & 4); out.at = !!(out.flags & 64);
  if (out.at) {
    const idLen = ad.readUInt16BE(53);
    out.credentialId = ad.subarray(55, 55 + idLen);
    const { value } = cborDecode(ad.subarray(55 + idLen));
    out.cose = value;
  }
  return out;
}

/** Chave COSE -> chave publica em PEM (SPKI). */
function coseToPem(cose) {
  const kty = cose.get(1), alg = cose.get(3);
  let jwk;
  if (kty === 2 && cose.get(-1) === 1) jwk = { kty: 'EC', crv: 'P-256', x: b64u(cose.get(-2)), y: b64u(cose.get(-3)) };
  else if (kty === 3) jwk = { kty: 'RSA', n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) };
  else throw new Error('Tipo de chave não suportado');
  return { pem: crypto.createPublicKey({ key: jwk, format: 'jwk' }).export({ format: 'pem', type: 'spki' }), alg: alg || (kty === 2 ? -7 : -257) };
}

function checkClientData(json, { type, challenge, rpId }) {
  const c = JSON.parse(Buffer.from(json).toString('utf8'));
  if (c.type !== type) throw new Error('Tipo de operação inválido');
  if (c.challenge !== challenge) throw new Error('Desafio inválido');
  const o = new URL(c.origin);
  if (o.hostname !== rpId) throw new Error('Origem inválida');
  if (o.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(o.hostname)) throw new Error('Origem sem HTTPS');
  return c;
}

/** Verifica o registro; devolve { credentialId, pem, alg, signCount }. */
function verifyRegistration({ clientDataJSON, attestationObject }, { challenge, rpId }) {
  checkClientData(unb64u(clientDataJSON), { type: 'webauthn.create', challenge, rpId });
  const att = cborDecode(unb64u(attestationObject)).value;
  const ad = parseAuthData(att.get('authData'));
  if (!ad.rpIdHash.equals(crypto.createHash('sha256').update(rpId).digest())) throw new Error('Domínio inválido');
  if (!ad.up || !ad.uv) throw new Error('O aparelho não confirmou a digital, o rosto ou o PIN');
  if (!ad.at) throw new Error('Credencial ausente');
  const { pem, alg } = coseToPem(ad.cose);
  return { credentialId: b64u(ad.credentialId), pem, alg, signCount: ad.signCount };
}

/** Verifica o login; devolve { signCount }. */
function verifyAssertion({ clientDataJSON, authenticatorData, signature }, { challenge, rpId, pem, alg, prevCount }) {
  const cdj = unb64u(clientDataJSON);
  checkClientData(cdj, { type: 'webauthn.get', challenge, rpId });
  const adb = unb64u(authenticatorData);
  const ad = parseAuthData(adb);
  if (!ad.rpIdHash.equals(crypto.createHash('sha256').update(rpId).digest())) throw new Error('Domínio inválido');
  if (!ad.up || !ad.uv) throw new Error('O aparelho não confirmou a digital, o rosto ou o PIN');
  const data = Buffer.concat([adb, crypto.createHash('sha256').update(cdj).digest()]);
  const ok = crypto.verify('sha256', data, alg === -257 ? { key: pem, padding: crypto.constants.RSA_PKCS1_PADDING } : pem, unb64u(signature));
  if (!ok) throw new Error('Assinatura inválida');
  if (ad.signCount && prevCount && ad.signCount <= prevCount) throw new Error('Credencial possivelmente clonada');
  return { signCount: ad.signCount };
}

module.exports = { b64u, unb64u, cborDecode, parseAuthData, verifyRegistration, verifyAssertion };
