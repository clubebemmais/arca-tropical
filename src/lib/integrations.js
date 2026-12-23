// Configuracao das integracoes (Mercado Pago, SMTP, Cloudflare R2).
// Ordem de prioridade: variavel de ambiente > valor salvo pelo administrador (criptografado no banco).
const db = require('../db');
const sec = require('./security');

const SECRET_FIELDS = ['mp_access_token', 'mp_webhook_secret', 'smtp_pass', 'r2_secret_access_key', 'anthropic_api_key', 'ifood_client_secret', 'ml_client_secret', 'shopee_partner_key'];
const FIELDS = ['mp_access_token', 'mp_webhook_secret', 'smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_pass', 'smtp_from',
  'r2_account_id', 'r2_access_key_id', 'r2_secret_access_key', 'r2_bucket', 'anthropic_api_key', 'ifood_client_id', 'ifood_client_secret', 'ml_client_id', 'ml_client_secret', 'shopee_partner_id', 'shopee_partner_key'];
const ENV = {
  mp_access_token: 'MP_ACCESS_TOKEN', mp_webhook_secret: 'MP_WEBHOOK_SECRET', smtp_host: 'SMTP_HOST', smtp_port: 'SMTP_PORT', smtp_secure: 'SMTP_SECURE',
  smtp_user: 'SMTP_USER', smtp_pass: 'SMTP_PASS', smtp_from: 'SMTP_FROM', r2_account_id: 'R2_ACCOUNT_ID', r2_access_key_id: 'R2_ACCESS_KEY_ID',
  r2_secret_access_key: 'R2_SECRET_ACCESS_KEY', r2_bucket: 'R2_BUCKET',
  anthropic_api_key: 'ANTHROPIC_API_KEY', ifood_client_id: 'IFOOD_CLIENT_ID', ifood_client_secret: 'IFOOD_CLIENT_SECRET', ml_client_id: 'ML_CLIENT_ID', ml_client_secret: 'ML_CLIENT_SECRET', shopee_partner_id: 'SHOPEE_PARTNER_ID', shopee_partner_key: 'SHOPEE_PARTNER_KEY',
};

let cache = { at: 0, values: {} };

async function load(force = false) {
  if (!force && Date.now() - cache.at < 30000) return cache.values;
  try {
    const row = (await db.query("SELECT value FROM system_settings WHERE key='integrations'")).rows[0];
    const stored = row?.value?.enc ? JSON.parse(sec.decrypt(row.value.enc)) : {};
    cache = { at: Date.now(), values: stored };
  } catch { cache = { at: Date.now(), values: cache.values || {} }; }
  return cache.values;
}

/** Valor efetivo de uma configuracao (sincrono; usa o cache carregado). */
function get(name) {
  const env = process.env[ENV[name]];
  if (env != null && env !== '') return env;
  const v = cache.values[name];
  return v == null || v === '' ? undefined : v;
}

async function save(patch) {
  const current = await load(true);
  const next = { ...current };
  for (const k of FIELDS) {
    if (!(k in patch)) continue;
    const v = patch[k];
    if (SECRET_FIELDS.includes(k) && (v === undefined || v === '')) continue; // vazio = manter
    next[k] = v === null ? '' : String(v).trim();
  }
  await db.query(`INSERT INTO system_settings (key, value) VALUES ('integrations', $1)
    ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify({ enc: sec.encrypt(JSON.stringify(next)) })]);
  cache = { at: Date.now(), values: next };
}

/** Visao segura para a tela: segredos aparecem apenas como "configurado". */
async function publicView() {
  await load(true);
  const out = {};
  for (const k of FIELDS) {
    const val = get(k);
    out[k] = SECRET_FIELDS.includes(k) ? Boolean(val) : val || '';
    if (process.env[ENV[k]]) out[k + '_from_env'] = true;
  }
  return out;
}

const status = () => ({
  mercadopago: Boolean(get('mp_access_token')),
  webhook_secret: Boolean(get('mp_webhook_secret')),
  smtp: Boolean(get('smtp_host')),
  ai: Boolean(get('anthropic_api_key')),
  ifood: Boolean(get('ifood_client_id') && get('ifood_client_secret')),
  ml: Boolean(get('ml_client_id') && get('ml_client_secret')),
  shopee: Boolean(get('shopee_partner_id') && get('shopee_partner_key')),
  offsite_backup: Boolean(process.env.BACKUP_OFFSITE_COMMAND) || Boolean(get('r2_account_id') && get('r2_access_key_id') && get('r2_secret_access_key') && get('r2_bucket')),
});

module.exports = { load, get, save, publicView, status, FIELDS, SECRET_FIELDS };
