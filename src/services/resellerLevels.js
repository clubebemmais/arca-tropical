// Niveis do revendedor (Bronze, Prata, Ouro): bonus na comissao recorrente conforme clientes ativos.
const db = require('../db');

const DEFAULT = { enabled: false, levels: [{ name: 'Bronze', min: 0, bonus: 0 }, { name: 'Prata', min: 10, bonus: 2 }, { name: 'Ouro', min: 25, bonus: 5 }] };
async function settings(c = db) {
  const v = (await c.query("SELECT value FROM system_settings WHERE key='reseller_levels'")).rows[0]?.value;
  const s = { ...DEFAULT, ...(v || {}) };
  s.levels = [...(s.levels || DEFAULT.levels)].map((l) => ({ name: String(l.name), min: Number(l.min) || 0, bonus: Number(l.bonus) || 0 })).sort((a, b) => a.min - b.min);
  return s;
}
async function activeClients(resellerId, c = db) {
  return (await c.query(`SELECT count(DISTINCT co.id)::int AS n FROM reseller_clients rc JOIN companies co ON co.id=rc.company_id
    JOIN subscriptions s ON s.company_id=co.id AND s.status IN ('active','expiring') WHERE rc.reseller_id=$1 AND co.status='active' AND NOT co.is_demo`, [resellerId])).rows[0].n;
}
/** Nivel atual, proximo nivel e bonus (em pontos percentuais) do revendedor. */
async function levelOf(resellerId, c = db) {
  const s = await settings(c);
  const n = await activeClients(resellerId, c);
  let cur = s.levels[0], next = null;
  for (const l of s.levels) { if (n >= l.min) cur = l; else { next = l; break; } }
  return { enabled: s.enabled, active_clients: n, level: cur, next, bonus: s.enabled ? cur.bonus : 0, levels: s.levels };
}
module.exports = { settings, levelOf, activeClients, DEFAULT };
