require('dotenv').config({ quiet: true });
const { createApp } = require('./app');
const { migrate } = require('../scripts/migrate');
const { provisionAdmin } = require('../scripts/provision-admin');
const { startScheduler } = require('./services/scheduler');

const REQUIRED = ['DATABASE_URL', 'APP_ENCRYPTION_KEY'];

// Um erro isolado (ex.: banco reiniciando) nao derruba o site inteiro
process.on('unhandledRejection', (e) => console.error('[erro nao tratado]', e?.message || e));
process.on('uncaughtException', (e) => { console.error('[excecao]', e?.stack || e); if (!/terminating connection|Connection terminated|ECONNRESET|ECONNREFUSED/i.test(String(e?.message))) process.exit(1); });
// Desligamento limpo: termina as requisicoes em andamento antes de sair
let server;
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { console.log('[servidor] encerrando…'); if (server) server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); });

async function main() {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (missing.length) { console.error('Variáveis de ambiente ausentes:', missing.join(', ')); process.exit(1); }
  if (process.env.AUTO_MIGRATE !== 'false') await migrate();
  if (process.env.ADMIN_INITIAL_PASSWORD) {
    const r = await provisionAdmin();
    if (r.created) console.log('Administrador inicial criado:', r.email);
  }
  const port = Number(process.env.PORT || 3000);
  require('./lib/bundle').build();
  server = createApp().listen(port, () => console.log(`ARCA TROPICAL SISTEMAS PRO rodando em http://localhost:${port}`));
  if (process.env.DISABLE_SCHEDULER !== 'true') { startScheduler(); require('./services/push').startDispatcher(); }
}

main().catch((e) => { console.error(e); process.exit(1); });
