// Data "de hoje" no fuso do negocio (America/Sao_Paulo), em YYYY-MM-DD.
// Evita que entre 21h e 24h (horario de Brasilia) o sistema use a data do dia seguinte (UTC).
const TZ = process.env.BUSINESS_TZ || 'America/Sao_Paulo';
const localDay = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: TZ });
module.exports = { localDay, TZ };
