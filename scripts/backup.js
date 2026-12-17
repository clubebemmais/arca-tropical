// Backup completo pela linha de comando (ex.: cron externo). Uso: npm run backup:full
require('dotenv').config({ quiet: true });
const db = require('../src/db');
const backup = require('../src/services/backup');

backup.fullBackup(process.argv[2] || 'manual')
  .then(async (r) => { console.log(r.ok ? `Backup #${r.id} verificado: ${r.file} (${r.size_bytes} bytes)` : `FALHA no backup #${r.id}: ${r.error}`); await db.close(); process.exit(r.ok ? 0 : 1); })
  .catch(async (e) => { console.error(e); await db.close(); process.exit(1); });
