const { Pool, types } = require('pg');

// NUMERIC -> number (valores monetarios com 2 casas; precisao suficiente para o dominio)
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
// INT8 (BIGSERIAL / COUNT) -> number
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
// DATE -> string 'YYYY-MM-DD' (evita deslocamento de fuso)
types.setTypeParser(1082, (v) => v);

let pool;

function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DB_POOL_MAX || 20),
      options: `-c timezone=${process.env.APP_TIMEZONE || 'America/Sao_Paulo'}`,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
      keepAlive: true,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
    });
    // Conexao ociosa perdida (banco reiniciado, rede): registra e segue. Sem isto o processo inteiro caia.
    pool.on('error', (e) => console.error('[banco] conexão ociosa encerrada:', e.message));
  }
  return pool;
}

const query = (text, params) => getPool().query(text, params);

async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function close() {
  if (pool) { await pool.end(); pool = null; }
}

module.exports = { query, tx, getPool, close };
