// Configuracoes da loja (companies.settings) com valores padrao.
const db = require('../db');
const { round2 } = require('./http');

const DEFAULTS = {
  receipt: { width: '80', footer: '', show_cashback: true },
  cashback: { enabled: false, pct: 0, max_use_pct: 100 },
  fees: { debit: 0, credit: 0, credit_installment: 0, pix: 0 },
  goals: { store: 0, sellers: {} },
  alerts: { enabled: false, email: '', low_stock: true, expiring: true, payables: true },
  fiscal: { environment: 'homologacao', nfce_series: '1', csc_id: '', default_cfop: '5102', provider: '', icms_csosn: '102' },
  catalog: { enabled: false, whatsapp: '', message: '', only_in_stock: true, show_stock: false, pickup: true, delivery: false, delivery_fee: 0, min_order: 0, delivery_area: '', payments: ['pix', 'cash', 'debit', 'credit'], color: '#13a36e' },
  loyalty: { enabled: false, redeem_points: 100, redeem_value: 5 },
  monthly_report: { enabled: true, email: '' },
  wa_templates: { collect: '', bill: '', birthday: '', missing: '', receipt_footer: '' },
  quotes: { valid_days: 7 },
  daily_summary: { enabled: true, hour: 20 },
  tables: { enabled: false, service_pct: 10 },
  services: { enabled: false, wa_ready: '', wa_reminder: '' },
  plans: { remind_days_before: 3, remind_after_days: 3, email_reminders: true },
  onboarding_dismissed: false,
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
  return out;
}
async function get(companyId, client = db) {
  const r = (await client.query('SELECT settings FROM companies WHERE id=$1', [companyId])).rows[0];
  return merge(DEFAULTS, r?.settings || {});
}
async function patch(companyId, partial, client = db) {
  const cur = (await client.query('SELECT settings FROM companies WHERE id=$1 FOR UPDATE', [companyId])).rows[0]?.settings || {};
  const next = merge(cur, partial);
  // metas por vendedor sao substituidas por inteiro (permite remover)
  if (partial?.goals?.sellers) next.goals.sellers = partial.goals.sellers;
  await client.query('UPDATE companies SET settings=$2, updated_at=now() WHERE id=$1', [companyId, JSON.stringify(next)]);
  return merge(DEFAULTS, next);
}
/** Taxa da maquininha/Pix sobre um pagamento. */
function feeFor(settings, method, amount, installments = 1) {
  const f = settings.fees || {};
  const pct = method === 'debit' ? f.debit : method === 'pix' ? f.pix
    : method === 'credit' ? (installments > 1 && Number(f.credit_installment) > 0 ? f.credit_installment : f.credit) : 0;
  return round2(Number(amount) * Number(pct || 0) / 100);
}

module.exports = { DEFAULTS, get, patch, merge, feeFor };
