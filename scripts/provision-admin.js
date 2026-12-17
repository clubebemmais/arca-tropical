// Cria o administrador geral no primeiro provisionamento.
// A senha vem SOMENTE da variavel de ambiente ADMIN_INITIAL_PASSWORD e e gravada como hash.
require('dotenv').config({ quiet: true });
const db = require('../src/db');
const { hashPassword, validatePasswordStrength } = require('../src/lib/security');

async function provisionAdmin() {
  const email = (process.env.ADMIN_EMAIL || 'danilo.cneves89@gmail.com').toLowerCase();
  const password = process.env.ADMIN_INITIAL_PASSWORD;
  const exists = await db.query("SELECT id FROM users WHERE role='admin' AND email=$1", [email]);
  if (exists.rows.length) return { created: false, email };
  if (!password) throw new Error('Defina ADMIN_INITIAL_PASSWORD para criar o administrador inicial.');
  const problem = validatePasswordStrength(password);
  if (problem) throw new Error('ADMIN_INITIAL_PASSWORD fraca: ' + problem);
  await db.query(
    `INSERT INTO users (role, name, email, password_hash, must_change_password)
     VALUES ('admin','Administrador Geral',$1,$2,true)`,
    [email, await hashPassword(password)]
  );
  return { created: true, email };
}

module.exports = { provisionAdmin };

if (require.main === module) {
  provisionAdmin()
    .then((r) => { console.log(r.created ? `Administrador criado: ${r.email} (troca de senha exigida no 1º acesso)` : `Administrador já existe: ${r.email}`); return db.close(); })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
