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
  tables: { enabled: false, service_pct: 10, kitchen: true, quick_notes: ['Sem cebola', 'Sem gelo', 'Bem passado', 'Ao ponto', 'Para viagem', 'Sem açúcar'] },
  services: { enabled: false, wa_ready: '', wa_reminder: '', warranty_days: 90, commission_pct: 0, commission_by_user: {} },
  booking: { enabled: false, services: [], staff: [], days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00', step: 30, min_notice_hours: 2, advance_days: 30, message: '' },
  scale: { enabled: false, code_digits: 4, mode: 'price' },
  gym: { absent_days: 10 },
  pdv: { blind_close: false, shortcuts: { finish: 'F2', customer: 'F3', discount: 'F4', free: 'F6', exchange: 'F7', clear: 'F8', quote: 'F9', max: 'F10' } },
  plans: { remind_days_before: 3, remind_after_days: 3, email_reminders: true },
  whatsapp: { enabled: false, phone_number_id: '', language: 'pt_BR', phone: '', events: { receipt: { on: false, template: '' }, ready: { on: false, template: '' }, plan: { on: false, template: '' }, credit: { on: false, template: '', days_before: 1 }, delivery: { on: false, template: '' }, monthly: { on: false, template: '' } } },
  point: { enabled: false, terminal_id: '', terminal_name: '', print: true },
  ifood: { enabled: false, auto_confirm: true },
  survey: { enabled: true, ask_comment_below: 8 },
  calendar: { enabled: false },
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
  if (partial?.pdv?.shortcuts) next.pdv.shortcuts = { ...DEFAULTS.pdv.shortcuts, ...partial.pdv.shortcuts };
  // listas e mapas substituidos por inteiro
  if (partial?.services?.commission_by_user) next.services.commission_by_user = partial.services.commission_by_user;
  if (partial?.tables?.quick_notes) next.tables.quick_notes = partial.tables.quick_notes;
  for (const k of ['services', 'staff', 'days']) if (partial?.booking?.[k]) next.booking[k] = partial.booking[k];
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
