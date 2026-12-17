process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5432/arca_test';
process.env.APP_ENCRYPTION_KEY = 'test-encryption-key';
process.env.BCRYPT_COST = '4';
process.env.LOGIN_RATE_LIMIT = '10000';
process.env.SIGNUP_RATE_LIMIT = '10000';
process.env.ADMIN_INITIAL_PASSWORD = 'AdminInicial123';
process.env.BACKUP_DIR = require('path').join(require('os').tmpdir(), 'arca-test-backups');
process.env.BACKUP_ENCRYPTION_KEY = 'backup-test-key';

const crypto = require('crypto');
const db = require('../src/db');
const { migrate } = require('../scripts/migrate');
const { provisionAdmin } = require('../scripts/provision-admin');
const { createApp } = require('../src/app');
const sec = require('../src/lib/security');

let server, base;

async function setup() {
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate({ silent: true });
  await provisionAdmin();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
}
async function teardown() {
  server?.close();
  await db.close();
}

async function api(token, method, path, body, raw) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}) },
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data };
}

async function login(email, password) {
  const r = await api(null, 'POST', '/api/auth/login', { email, password });
  if (r.status !== 200) throw new Error('login falhou: ' + JSON.stringify(r.data));
  return r.data.token;
}

// Login do admin completo: troca de senha + ativacao do 2FA + novo login com codigo
const ADMIN_EMAIL = 'danilo.cneves89@gmail.com';
const ADMIN_PASSWORD = 'NovaSenhaAdmin2026';
async function adminToken() {
  const row = (await db.query('SELECT must_change_password, totp_enabled, totp_secret FROM users WHERE email=$1', [ADMIN_EMAIL])).rows[0];
  if (row.must_change_password) {
    const t = await login(ADMIN_EMAIL, process.env.ADMIN_INITIAL_PASSWORD);
    await api(t, 'POST', '/api/auth/change-password', { current_password: process.env.ADMIN_INITIAL_PASSWORD, new_password: ADMIN_PASSWORD });
    const s = await api(t, 'POST', '/api/auth/2fa/setup');
    await api(t, 'POST', '/api/auth/2fa/enable', { code: sec.totpGenerate(s.data.secret) });
  }
  const t = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const secret = sec.decrypt((await db.query('SELECT totp_secret FROM users WHERE email=$1', [ADMIN_EMAIL])).rows[0].totp_secret);
  const m = await api(t, 'POST', '/api/auth/mfa', { code: sec.totpGenerate(secret) });
  if (m.status !== 200) throw new Error('mfa falhou');
  return t;
}

// Cria loja (empresa) ativa e devolve token do proprietario ja com senha trocada
let seq = 0;
async function createStore(admin, { plan = 'START', reseller_id } = {}) {
  seq++;
  const plans = (await api(admin, 'GET', '/api/master/plans')).data;
  const planId = plans.find((p) => p.name === plan).id;
  const email = `dono${seq}_${Date.now()}@loja.com`;
  const r = await api(admin, 'POST', '/api/master/companies', {
    company: { legal_name: `Loja ${seq} LTDA`, trade_name: `Loja ${seq}`, cnpj: `00.000.000/000${seq}-${seq}${Date.now() % 1000}` },
    owner: { name: `Dono ${seq}`, email },
    subscription: { plan_id: planId },
    reseller_id,
  });
  if (r.status !== 201) throw new Error('createStore: ' + JSON.stringify(r.data));
  const pay = (await db.query("SELECT id FROM subscription_payments WHERE company_id=$1 AND status='pending'", [r.data.company.id])).rows[0];
  if (pay) await api(admin, 'POST', `/api/master/payments/${pay.id}/confirm`, { method: 'pix' });
  const t = await login(email, r.data.temporary_password);
  await api(t, 'POST', '/api/auth/change-password', { current_password: r.data.temporary_password, new_password: 'SenhaLoja2026x' });
  return { token: await login(email, 'SenhaLoja2026x'), companyId: r.data.company.id, email, paymentId: pay?.id };
}

const uuid = () => crypto.randomUUID();

async function signedPost(path, body, signature) {
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Signature': signature }, body });
  return { status: res.status, data: await res.json() };
}

module.exports = { base: () => base, signedPost, setup, teardown, api, login, adminToken, createStore, uuid, db, ADMIN_EMAIL, ADMIN_PASSWORD };
