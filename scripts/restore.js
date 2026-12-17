// Restauracao COMPLETA do banco a partir de um backup .dump / .dump.enc
// Uso: node scripts/restore.js --file backups/arca-daily-....dump.enc --target postgres://.../arca_restore --confirm RESTAURAR
//
// Seguranca:
//  - exige --confirm RESTAURAR;
//  - verifica a integridade (descriptografa e lista o conteudo) antes de restaurar;
//  - se o destino for o MESMO banco em uso (DATABASE_URL), gera antes um backup de seguranca;
//  - recomenda-se restaurar primeiro em um banco novo (--target) e so depois trocar o DATABASE_URL.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
const bin = (n) => (process.env.PG_BIN ? path.join(process.env.PG_BIN, n) : n);

async function main() {
  if (args.confirm !== 'RESTAURAR') throw new Error('Informe --confirm RESTAURAR');
  if (!args.file || !fs.existsSync(args.file)) throw new Error('Arquivo de backup não encontrado (--file)');
  const target = args.target || process.env.DATABASE_URL;
  const { decryptBuf } = require('../src/services/backup');
  const tmp = path.join(os.tmpdir(), `arca-restore-${Date.now()}.dump`);
  fs.writeFileSync(tmp, decryptBuf(fs.readFileSync(args.file)), { mode: 0o600 });
  const list = execFileSync(bin('pg_restore'), ['--list', tmp]).toString();
  if (!/TABLE DATA public companies/.test(list)) throw new Error('Backup inválido: dados da tabela companies ausentes');
  console.log('Integridade verificada.');
  if (target === process.env.DATABASE_URL) {
    console.log('Destino é o banco em uso: criando backup de segurança antes de sobrescrever…');
    const r = await require('../src/services/backup').fullBackup('manual');
    if (!r.ok) throw new Error('Backup de segurança falhou; restauração abortada: ' + r.error);
    console.log('Backup de segurança:', r.file);
    await require('../src/db').close();
  }
  execFileSync(bin('pg_restore'), ['--clean', '--if-exists', '--no-owner', '--single-transaction', '--dbname', target, tmp], { stdio: 'inherit' });
  fs.unlinkSync(tmp);
  console.log('Restauração concluída em', target.replace(/:[^:@/]+@/, ':***@'));
}

main().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
