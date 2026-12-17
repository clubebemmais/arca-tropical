// Central de Backup: dumps completos (pg_dump), backups por empresa (JSON), criptografia,
// verificacao de integridade, retencao e envio para armazenamento externo.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFile } = require('child_process');
const { promisify } = require('util');
const db = require('../db');
const { HttpError } = require('../lib/http');

const run = promisify(execFile);
const PG_BIN = process.env.PG_BIN || '';
const bin = (n) => (PG_BIN ? path.join(PG_BIN, n) : n);
const dir = () => {
  const d = process.env.BACKUP_DIR || path.join(process.cwd(), 'backups');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

// Tabelas da empresa em ordem de dependencia (insercao). Exclusao usa a ordem inversa.
const COMPANY_TABLES = [
  'branches', 'categories', 'brands', 'products', 'stock', 'customers', 'suppliers', 'cash_registers',
  'sales', 'sale_items', 'payments', 'cash_movements', 'stock_movements', 'purchases', 'purchase_items',
  'accounts_payable', 'accounts_receivable', 'financial_transactions',
];

function key() {
  const k = process.env.BACKUP_ENCRYPTION_KEY;
  return k ? crypto.createHash('sha256').update(k).digest() : null;
}
// Formato: "ARCAENC1" + iv(12) + tag(16) + dados
function encryptBuf(buf) {
  const k = key(); if (!k) return buf;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([Buffer.from('ARCAENC1'), iv, c.getAuthTag(), data]);
}
function decryptBuf(buf) {
  if (buf.subarray(0, 8).toString() !== 'ARCAENC1') return buf;
  const k = key(); if (!k) throw new Error('Backup criptografado: defina BACKUP_ENCRYPTION_KEY');
  const iv = buf.subarray(8, 20), tag = buf.subarray(20, 36), data = buf.subarray(36);
  const d = crypto.createDecipheriv('aes-256-gcm', k, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function r2Upload(file) {
  const integ = require('../lib/integrations');
  await integ.load();
  const acc = integ.get('r2_account_id'), key = integ.get('r2_access_key_id'), secret = integ.get('r2_secret_access_key'), bucket = integ.get('r2_bucket');
  if (!(acc && key && secret && bucket)) return null;
  const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
  const s3 = new S3Client({ region: 'auto', endpoint: `https://${acc}.r2.cloudflarestorage.com`, credentials: { accessKeyId: key, secretAccessKey: secret } });
  const body = fs.readFileSync(file);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `servidor/${path.basename(file)}`, Body: body, ContentType: 'application/octet-stream' }));
  return { sent: true, to: `r2://${bucket}/servidor/${path.basename(file)}` };
}

async function offsite(file) {
  const r2 = await r2Upload(file);
  if (r2) return r2;
  const cmd = process.env.BACKUP_OFFSITE_COMMAND; // ex.: rclone copy {file} remoto:arca-backups
  if (!cmd) return { sent: false, reason: 'armazenamento externo não configurado' };
  const parts = cmd.split(' ').map((p) => p.replace('{file}', file));
  await run(parts[0], parts.slice(1), { timeout: 30 * 60 * 1000 });
  return { sent: true };
}

async function finish(id, file, buf) {
  await db.query(`UPDATE backups SET file_path=$2, size_bytes=$3, sha256=$4 WHERE id=$1`, [id, file, buf.length, sha(buf)]);
  const v = await verify(id);
  if (!v.ok) return v;
  let off = { sent: false };
  try { off = await offsite(file); } catch (e) { off = { sent: false, reason: 'falha no envio externo: ' + e.message }; }
  if (off.sent) await db.query("UPDATE backups SET error=$2 WHERE id=$1", [id, 'cópia externa: ' + off.to]);
  if (!off.sent && off.reason && !off.reason.includes('não configurado')) {
    await db.query("INSERT INTO notifications (kind, title, body) VALUES ('backup_failed','Falha no envio externo do backup',$1)", [off.reason]);
  }
  return { id, ok: true, status: 'verified', file: path.basename(file), size_bytes: buf.length, offsite: off };
}

async function fullBackup(kind = 'manual', userId = null) {
  const b = (await db.query("INSERT INTO backups (kind, created_by) VALUES ($1,$2) RETURNING id", [kind, userId])).rows[0];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir(), `arca-${kind}-${stamp}.dump${key() ? '.enc' : ''}`);
  try {
    const tmp = path.join(os.tmpdir(), `arca-${b.id}-${Date.now()}.dump`);
    await run(bin('pg_dump'), ['-Fc', '--no-owner', '-f', tmp, '--dbname', process.env.DATABASE_URL], { timeout: 60 * 60 * 1000 });
    const buf = encryptBuf(fs.readFileSync(tmp));
    fs.unlinkSync(tmp);
    fs.writeFileSync(file, buf, { mode: 0o600 });
    const r = await finish(b.id, file, buf);
    await prune();
    return r;
  } catch (e) {
    await fail(b.id, e);
    return { id: b.id, ok: false, status: 'failed', error: e.message };
  }
}

async function exportCompany(companyId) {
  const company = (await db.query('SELECT * FROM companies WHERE id=$1', [companyId])).rows[0];
  if (!company) throw new HttpError(404, 'Empresa não encontrada');
  const out = {
    format: 'arca-company-v1', exported_at: new Date().toISOString(), company,
    users: (await db.query('SELECT id, name, email, role, status, permissions, created_at FROM users WHERE company_id=$1', [companyId])).rows,
    subscriptions: (await db.query('SELECT * FROM subscriptions WHERE company_id=$1', [companyId])).rows,
    subscription_payments: (await db.query('SELECT * FROM subscription_payments WHERE company_id=$1', [companyId])).rows,
    tables: {},
  };
  for (const t of COMPANY_TABLES) {
    out.tables[t] = (await db.query(`SELECT * FROM ${t} WHERE company_id=$1 ORDER BY id`, [companyId])).rows;
  }
  return out;
}

async function companyBackup(companyId, userId = null) {
  if (!companyId) throw new HttpError(400, 'Informe a empresa');
  const b = (await db.query("INSERT INTO backups (kind, company_id, created_by) VALUES ('company',$1,$2) RETURNING id", [companyId, userId])).rows[0];
  try {
    const json = JSON.stringify(await exportCompany(companyId));
    const buf = encryptBuf(zlib.gzipSync(json));
    const file = path.join(dir(), `arca-company-${companyId}-${Date.now()}.json.gz${key() ? '.enc' : ''}`);
    fs.writeFileSync(file, buf, { mode: 0o600 });
    return await finish(b.id, file, buf);
  } catch (e) {
    await fail(b.id, e);
    if (e instanceof HttpError) throw e;
    return { id: b.id, ok: false, status: 'failed', error: e.message };
  }
}

async function fail(id, e) {
  await db.query("UPDATE backups SET status='failed', error=$2, finished_at=now() WHERE id=$1", [id, String(e.message).slice(0, 1000)]);
  await db.query("INSERT INTO notifications (kind, title, body) VALUES ('backup_failed','Falha no backup',$1)", [String(e.message).slice(0, 500)]);
  if (process.env.NODE_ENV !== 'test') console.error('[backup] falha:', e.message);
}

/** Verifica integridade: hash confere, descriptografa e o conteudo e legivel (pg_restore --list ou JSON valido). */
async function verify(id) {
  const b = (await db.query('SELECT * FROM backups WHERE id=$1', [id])).rows[0];
  if (!b) throw new HttpError(404, 'Backup não encontrado');
  try {
    if (!b.file_path || !fs.existsSync(b.file_path)) throw new Error('Arquivo não encontrado');
    const buf = fs.readFileSync(b.file_path);
    if (sha(buf) !== b.sha256) throw new Error('Hash SHA-256 não confere (arquivo alterado ou corrompido)');
    const plain = decryptBuf(buf);
    if (b.kind === 'company') {
      const obj = JSON.parse(zlib.gunzipSync(plain).toString());
      if (obj.format !== 'arca-company-v1' || !obj.tables) throw new Error('Formato inválido');
    } else {
      const tmp = path.join(os.tmpdir(), `arca-verify-${id}-${Date.now()}.dump`);
      fs.writeFileSync(tmp, plain);
      try {
        const { stdout } = await run(bin('pg_restore'), ['--list', tmp]);
        if (!/TABLE DATA public companies/.test(stdout)) throw new Error('Dump sem dados da tabela companies');
      } finally { fs.unlinkSync(tmp); }
    }
    await db.query("UPDATE backups SET status='verified', error=NULL, finished_at=COALESCE(finished_at, now()) WHERE id=$1", [id]);
    return { id, ok: true };
  } catch (e) {
    await fail(id, e);
    return { id, ok: false, error: e.message };
  }
}

async function readCompanyBackup(id) {
  const b = (await db.query("SELECT * FROM backups WHERE id=$1 AND kind='company' AND status='verified'", [id])).rows[0];
  if (!b) throw new HttpError(404, 'Backup de empresa verificado não encontrado');
  const v = await verify(id);
  if (!v.ok) throw new HttpError(400, 'Backup falhou na verificação: ' + v.error);
  return { b, data: JSON.parse(zlib.gunzipSync(decryptBuf(fs.readFileSync(b.file_path))).toString()) };
}

/** Restaura os dados operacionais de uma empresa. Faz backup de seguranca do estado atual antes. */
async function restoreCompany(id, userId) {
  const { b, data } = await readCompanyBackup(id);
  const safety = await companyBackup(b.company_id, userId);
  if (!safety.ok) throw new HttpError(500, 'Não foi possível criar o backup de segurança; restauração abortada.');
  await db.tx(async (c) => {
    for (const t of [...COMPANY_TABLES].reverse()) await c.query(`DELETE FROM ${t} WHERE company_id=$1`, [b.company_id]);
    for (const t of COMPANY_TABLES) {
      const rows = data.tables[t] || [];
      if (rows.some((r) => Number(r.company_id) !== Number(b.company_id))) throw new Error('Backup contém dados de outra empresa');
      if (rows.length) await c.query(`INSERT INTO ${t} SELECT * FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb)`, [JSON.stringify(rows)]);
    }
  });
  return { ok: true, company_id: b.company_id, safety_backup_id: safety.id, restored_from: id };
}

async function prune() {
  const ret = (await db.query("SELECT value FROM system_settings WHERE key='backup_retention'")).rows[0]?.value || { daily: 30, weekly: 12, monthly: 12 };
  for (const kind of ['daily', 'weekly', 'monthly', 'manual']) {
    const keep = Number(ret[kind] ?? 30);
    const old = (await db.query(`SELECT id, file_path FROM backups WHERE kind=$1 AND status='verified' AND file_path IS NOT NULL
      ORDER BY started_at DESC OFFSET $2`, [kind, keep])).rows;
    for (const o of old) {
      try { fs.unlinkSync(o.file_path); } catch { /* ja removido */ }
      await db.query("UPDATE backups SET file_path=NULL, error='removido pela política de retenção' WHERE id=$1", [o.id]);
    }
  }
}

async function dashboard() {
  const list = (await db.query(`SELECT b.*, c.trade_name AS company FROM backups b LEFT JOIN companies c ON c.id=b.company_id ORDER BY b.id DESC LIMIT 200`)).rows;
  const last = list.find((x) => x.status === 'verified' && x.kind !== 'company');
  const stored = list.filter((x) => x.file_path);
  const now = new Date(); const next = new Date(now); next.setHours(Number(process.env.BACKUP_HOUR || 3), 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return {
    last: last ? { id: last.id, at: last.finished_at, size_bytes: last.size_bytes, status: last.status } : null,
    stored_count: stored.length,
    used_bytes: stored.reduce((s, x) => s + Number(x.size_bytes || 0), 0),
    next_run: next.toISOString(),
    encrypted: Boolean(key()),
    offsite_configured: require('../lib/integrations').status().offsite_backup,
    history: list,
  };
}

module.exports = { offsite, fullBackup, companyBackup, exportCompany, verify, restoreCompany, prune, dashboard, decryptBuf, COMPANY_TABLES };
