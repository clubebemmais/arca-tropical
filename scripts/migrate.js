// Executa migracoes SQL em ordem, registrando-as em schema_migrations.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const db = require('../src/db');

async function migrate({ silent = false } = {}) {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const dir = path.join(__dirname, '..', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const { rows } = await db.query('SELECT name FROM schema_migrations');
  const done = new Set(rows.map((r) => r.name));
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await db.tx(async (c) => {
      await c.query(sql);
      await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    });
    if (!silent) console.log('Migração aplicada:', f);
  }
}

module.exports = { migrate };

if (require.main === module) {
  migrate().then(() => db.close()).catch((e) => { console.error(e); process.exit(1); });
}
