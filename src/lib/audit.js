const db = require('../db');

// Registra operacao na trilha de auditoria. Aceita um client de transacao opcional.
async function audit({ client, req, companyId, userId, action, entity, entityId, data }) {
  const q = client || db;
  await q.query(
    `INSERT INTO audit_logs (company_id, user_id, action, entity, entity_id, data, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      companyId ?? req?.user?.company_id ?? null,
      userId ?? req?.user?.id ?? null,
      action,
      entity || null,
      entityId != null ? String(entityId) : null,
      data ? JSON.stringify(data) : null,
      req ? req.ip : null,
    ]
  );
}

module.exports = { audit };
