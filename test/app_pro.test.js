const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const h = require('./helpers');
const { api, db } = h;
const push = require('../src/services/push');

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

/** Lado do navegador: decifra o conteudo (RFC 8291) para provar que a criptografia esta certa. */
function decryptPush(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const shared = uaEcdh.computeSecret(asPublic);
  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(pt[pt.length - 1], 2);
  return JSON.parse(pt.subarray(0, pt.length - 1).toString());
}

test('notificacoes no celular: assinatura, criptografia, VAPID, chat e avisos da loja', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const authSecret = crypto.randomBytes(16);
  const got = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://push.simulado')) return realFetch(url, opts);
    got.push({ url: String(url), headers: opts.headers, body: Buffer.from(opts.body) });
    return new Response('', { status: String(url).endsWith('/sumiu') ? 410 : 201 });
  };
  try {
    const key = (await api(s.token, 'GET', '/api/auth/push/key')).data.key;
    assert.equal(Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').length, 65);
    assert.equal((await api(s.token, 'POST', '/api/auth/push/subscribe', { endpoint: 'http://inseguro/x', keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(authSecret) } })).status, 400);
    assert.equal((await api(s.token, 'POST', '/api/auth/push/subscribe', { endpoint: 'https://push.simulado/dono', keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(authSecret) }, device: 'Chrome · Android' })).status, 201);
    const t = await api(s.token, 'POST', '/api/auth/push/test');
    assert.equal(t.data.sent, 1);
    const msg = got.at(-1);
    assert.equal(msg.headers['Content-Encoding'], 'aes128gcm');
    const [, jwt, k] = msg.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(k, key);
    const [hd, pl, sg] = jwt.split('.');
    assert.equal(JSON.parse(Buffer.from(pl, 'base64')).aud, 'https://push.simulado');
    const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').subarray(1, 33)), y: b64u(Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').subarray(33)) }, format: 'jwk' });
    assert.ok(crypto.verify('sha256', Buffer.from(`${hd}.${pl}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sg.replace(/-/g, '+').replace(/_/g, '/'), 'base64')), 'assinatura VAPID válida');
    assert.equal(decryptPush(msg.body, ua, authSecret).title, '🔔 Notificações ligadas');

    // dispatcher: inicia o cursor e depois envia o que for novo
    await push.dispatch();
    const geral = (await api(s.token, 'GET', '/api/store/chat')).data.channels.find((c) => c.is_default);
    const em = `cx${Date.now()}@l.com`; const op = (await api(s.token, 'POST', '/api/store/staff', { name: 'Caixa Ana', email: em, role: 'cashier' })).data;
    let ct = await h.login(em, op.temporary_password); await api(ct, 'POST', '/api/auth/change-password', { current_password: op.temporary_password, new_password: 'FuncSenha2026x' }); ct = await h.login(em, 'FuncSenha2026x');
    await api(ct, 'POST', `/api/store/chat/channels/${geral.id}/messages`, { body: 'Chegou o fornecedor' });
    await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'catalog_order','Novo pedido no catálogo · ABC','Maria · R$ 30,00')", [s.companyId]);
    const before_ = got.length;
    assert.equal(await push.dispatch(), 2);
    const payloads = got.slice(before_).map((g) => decryptPush(g.body, ua, authSecret));
    assert.ok(payloads.some((p) => p.title === '💬 #Geral' && /Caixa: Chegou o fornecedor|Chegou o fornecedor/.test(p.body)));
    assert.ok(payloads.some((p) => p.title.startsWith('Novo pedido no catálogo') && p.url === '/#/loja/catalogo'));
    assert.equal(await push.dispatch(), 0, 'não reenvia');
    // inscricao que sumiu e removida
    await db.query("UPDATE push_subscriptions SET endpoint='https://push.simulado/sumiu' WHERE endpoint='https://push.simulado/dono'");
    await api(s.token, 'POST', '/api/auth/push/test');
    assert.equal((await db.query("SELECT count(*)::int AS n FROM push_subscriptions WHERE endpoint LIKE 'https://push.simulado/%'")).rows[0].n, 0);
  } finally { global.fetch = realFetch; }
});

// ---------- WebAuthn simulado ----------
function cbor(v) {
  const head = (mt, n) => (n < 24 ? Buffer.from([(mt << 5) | n]) : n < 256 ? Buffer.from([(mt << 5) | 24, n]) : Buffer.from([(mt << 5) | 25, n >> 8, n & 255]));
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('tipo');
}
function authenticator(rpId) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(16); let count = 0;
  const rpHash = crypto.createHash('sha256').update(rpId).digest();
  const cd = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin }));
  return {
    id: b64u(credId),
    create(challenge, origin) {
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64')], [-3, Buffer.from(jwk.y, 'base64')]]));
      const ad = Buffer.concat([rpHash, Buffer.from([0x45]), Buffer.from([0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, 16]), credId, cose]);
      return { id: b64u(credId), response: { clientDataJSON: b64u(cd('webauthn.create', challenge, origin)), attestationObject: b64u(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad]]))) } };
    },
    get(challenge, origin, { uv = true } = {}) {
      count++;
      const ad = Buffer.concat([rpHash, Buffer.from([uv ? 0x05 : 0x01]), Buffer.from([0, 0, 0, count])]);
      const c = cd('webauthn.get', challenge, origin);
      const sig = crypto.sign('sha256', Buffer.concat([ad, crypto.createHash('sha256').update(c).digest()]), privateKey);
      return { id: b64u(credId), response: { clientDataJSON: b64u(c), authenticatorData: b64u(ad), signature: b64u(sig) } };
    },
  };
}

test('entrar com digital: cadastrar aparelho, entrar sem senha (vale como 2FA), recusar fraude e remover', async () => {
  const s = await h.createStore(admin);
  const rpId = '127.0.0.1', origin = h.base();
  const dev = authenticator(rpId);
  const o = (await api(s.token, 'POST', '/api/auth/passkey/register-options')).data;
  assert.equal(o.rp.id, rpId); assert.equal(o.authenticatorSelection.userVerification, 'required');
  const reg = await api(s.token, 'POST', '/api/auth/passkey/register', { ...dev.create(o.challenge, origin), device: 'Teste' });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const o2 = (await api(s.token, 'POST', '/api/auth/passkey/register-options')).data;
  assert.equal((await api(s.token, 'POST', '/api/auth/passkey/register', dev.create(o2.challenge, 'https://site-falso.com'))).status, 400, 'origem de outro site');

  const lo = (await api(null, 'POST', '/api/auth/passkey/options')).data;
  const lg = await api(null, 'POST', '/api/auth/passkey/login', dev.get(lo.challenge, origin));
  assert.equal(lg.status, 200, JSON.stringify(lg.data));
  const tok = lg.data.token;
  const me = await api(tok, 'GET', '/api/auth/me');
  assert.equal(me.data.user.id, s.ownerId || me.data.user.id); assert.equal(me.data.company.id, s.companyId);
  const sess = (await db.query('SELECT mfa_passed FROM user_sessions WHERE token_hash=$1', [require('../src/lib/security').sha256(tok)])).rows[0];
  assert.equal(sess.mfa_passed, true);
  assert.equal((await api(null, 'POST', '/api/auth/passkey/login', dev.get(lo.challenge, origin))).status, 400, 'desafio não pode ser reutilizado');
  const lo2 = (await api(null, 'POST', '/api/auth/passkey/options')).data;
  assert.equal((await api(null, 'POST', '/api/auth/passkey/login', dev.get(lo2.challenge, origin, { uv: false }))).status, 401, 'exige digital/rosto/PIN');
  const other = authenticator(rpId);
  const lo3 = (await api(null, 'POST', '/api/auth/passkey/options')).data;
  assert.equal((await api(null, 'POST', '/api/auth/passkey/login', other.get(lo3.challenge, origin))).status, 401, 'aparelho não cadastrado');
  const keys = (await api(s.token, 'GET', '/api/auth/passkeys')).data;
  assert.equal(keys.length, 1);
  const o4 = await api(admin, 'GET', '/api/auth/passkeys'); assert.equal(o4.data.length, 0, 'cada um vê só os seus');
  assert.equal((await api(admin, 'DELETE', `/api/auth/passkeys/${keys[0].id}`)).status, 404);
  assert.equal((await api(s.token, 'DELETE', `/api/auth/passkeys/${keys[0].id}`)).status, 200);
  const lo5 = (await api(null, 'POST', '/api/auth/passkey/options')).data;
  assert.equal((await api(null, 'POST', '/api/auth/passkey/login', dev.get(lo5.challenge, origin))).status, 401);
});

test('app nas lojas: assetlinks so com pacote e impressao digital validos; manifesto com atalhos', async () => {
  const empty = await (await fetch(h.base() + '/.well-known/assetlinks.json')).json();
  assert.deepEqual(empty, []);
  assert.equal((await api(admin, 'PUT', '/api/master/settings/app_stores', { android_package: 'nao valido' })).status, 400);
  const fp = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase()).join(':');
  assert.equal((await api(admin, 'PUT', '/api/master/settings/app_stores', { android_package: 'online.arcasistemas.app', android_sha256: fp })).status, 200);
  const al = await (await fetch(h.base() + '/.well-known/assetlinks.json')).json();
  assert.equal(al[0].target.package_name, 'online.arcasistemas.app'); assert.equal(al[0].target.sha256_cert_fingerprints[0], fp);
  const mf = await (await fetch(h.base() + '/manifest.webmanifest')).json();
  assert.ok(mf.shortcuts.length >= 3); assert.equal(mf.id, '/');
});
