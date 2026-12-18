// Contas a pagar e a receber: lancamento (avulso, parcelado ou recorrente), baixa com data/valor/forma,
// baixa em lote, edicao, cancelamento e estorno da baixa. Toda baixa gera o lancamento no financeiro.
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { localDay } = require('../lib/day');
const { requireModule, requirePermission } = require('../middleware/auth');

const T = {
  payable: { table: 'accounts_payable', party: 'supplier_id', partyTable: 'suppliers', partyName: 'supplier', paidCol: 'paid_at', paidStatus: 'paid', kind: 'expense', source: 'payable', label: 'Conta a pagar' },
  receivable: { table: 'accounts_receivable', party: 'customer_id', partyTable: 'customers', partyName: 'customer', paidCol: 'received_at', paidStatus: 'received', kind: 'income', source: 'receivable', label: 'Conta a receber' },
};
const METHODS = ['cash', 'pix', 'debit', 'credit', 'transfer', 'boleto', 'check', 'other'];
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');
const opt = z.string().trim().max(500).optional().nullable();
function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(d, last));
  return x.toISOString().slice(0, 10);
}
const typeOf = (t) => { if (!T[t]) throw new HttpError(400, 'Tipo inválido'); return T[t]; };
const category = (type, a) => (type === 'payable' ? a.category || (a.purchase_id ? 'Compras' : 'Despesas') : a.category || (a.sale_id ? 'Credário' : 'Receitas'));

async function settle(c, req, cid, type, id, { paid_on, paid_amount, method }) {
  const t = typeOf(type);
  const a = (await c.query(`SELECT * FROM ${t.table} WHERE id=$1 AND company_id=$2 AND status='open' FOR UPDATE`, [id, cid])).rows[0];
  if (!a) throw new HttpError(404, 'Conta em aberto não encontrada');
  const when = paid_on || localDay();
  if (when > localDay()) throw new HttpError(400, 'A data da baixa não pode estar no futuro');
  const value = round2(paid_amount != null ? paid_amount : a.amount);
  if (!(value > 0)) throw new HttpError(400, 'Valor inválido');
  await c.query(`UPDATE ${t.table} SET status=$2, ${t.paidCol}=$3, paid_amount=$4, payment_method=$5 WHERE id=$1`, [a.id, t.paidStatus, when, value, method || null]);
  await c.query(`INSERT INTO financial_transactions (company_id, kind, category, cost_center, description, amount, occurred_on, source, source_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [cid, t.kind, category(type, a), a.cost_center || null, a.description, value, when, t.source, a.id]);
  await audit({ client: c, req, action: `${type}.${t.paidStatus}`, entity: t.table, entityId: a.id, data: { amount: a.amount, paid: value, method, on: when } });
  return a;
}

module.exports = function storeBills(router, { cid }) {
  const fin = [requireModule('finance'), requirePermission('finance.view')];

  router.get('/finance/bills', ...fin, async (req, res) => {
    const type = req.query.type === 'receivable' ? 'receivable' : 'payable';
    const t = T[type];
    const rows = (await db.query(`SELECT a.*, to_char(a.due_date,'YYYY-MM-DD') AS due_date, to_char(a.${t.paidCol},'YYYY-MM-DD') AS settled_on, p.name AS party,
        ${type === 'receivable' ? 'p.whatsapp AS party_whatsapp, p.phone AS party_phone,' : 'NULL AS party_whatsapp, p.phone AS party_phone,'}
        (a.status='open' AND a.due_date < CURRENT_DATE) AS overdue
      FROM ${t.table} a LEFT JOIN ${t.partyTable} p ON p.id=a.${t.party}
      WHERE a.company_id=$1 AND (a.status='open' OR a.due_date >= CURRENT_DATE - interval '400 days' OR a.${t.paidCol} >= CURRENT_DATE - interval '400 days')
      ORDER BY a.due_date, a.id LIMIT 5000`, [cid(req)])).rows;
    const s = (await db.query(`SELECT
        COALESCE(sum(amount) FILTER (WHERE status='open' AND due_date < CURRENT_DATE),0) AS overdue, count(*) FILTER (WHERE status='open' AND due_date < CURRENT_DATE)::int AS overdue_n,
        COALESCE(sum(amount) FILTER (WHERE status='open' AND due_date = CURRENT_DATE),0) AS today, count(*) FILTER (WHERE status='open' AND due_date = CURRENT_DATE)::int AS today_n,
        COALESCE(sum(amount) FILTER (WHERE status='open' AND due_date > CURRENT_DATE AND due_date <= CURRENT_DATE + 7),0) AS week, count(*) FILTER (WHERE status='open' AND due_date > CURRENT_DATE AND due_date <= CURRENT_DATE + 7)::int AS week_n,
        COALESCE(sum(amount) FILTER (WHERE status='open'),0) AS open, count(*) FILTER (WHERE status='open')::int AS open_n,
        COALESCE(sum(COALESCE(paid_amount, amount)) FILTER (WHERE status=$2 AND ${t.paidCol} >= date_trunc('month', CURRENT_DATE)),0) AS settled_month
      FROM ${t.table} WHERE company_id=$1`, [cid(req), t.paidStatus])).rows[0];
    const other = T[type === 'payable' ? 'receivable' : 'payable'];
    const proj = (await db.query(`SELECT COALESCE(sum(amount),0) AS v FROM ${other.table} WHERE company_id=$1 AND status='open' AND due_date <= CURRENT_DATE + 30`, [cid(req)])).rows[0].v;
    const cats = (await db.query(`SELECT DISTINCT category FROM ${t.table} WHERE company_id=$1 AND category IS NOT NULL ORDER BY 1 LIMIT 100`, [cid(req)])).rows.map((r) => r.category);
    res.json({ type, rows, summary: { ...s, other_30: proj }, categories: cats });
  });

  const billSchema = z.object({
    type: z.enum(['payable', 'receivable']), description: z.string().trim().min(2).max(200), amount: z.coerce.number().positive().max(100000000), due_date: date,
    category: opt, cost_center: opt, doc_number: opt, notes: z.string().max(2000).optional().nullable(), party_id: z.coerce.number().int().optional().nullable(),
    repeat: z.object({ mode: z.enum(['once', 'installments', 'monthly']), count: z.coerce.number().int().min(1).max(60) }).optional(),
  });
  router.post('/finance/bills', ...fin, async (req, res) => {
    const d = parse(billSchema, req.body);
    const t = T[d.type];
    if (d.party_id && !(await db.query(`SELECT 1 FROM ${t.partyTable} WHERE id=$1 AND company_id=$2`, [d.party_id, cid(req)])).rows.length) throw new HttpError(400, d.type === 'payable' ? 'Fornecedor inválido' : 'Cliente inválido');
    const mode = d.repeat?.mode || 'once', n = mode === 'once' ? 1 : d.repeat.count;
    const group = n > 1 ? crypto.randomUUID() : null;
    const each = mode === 'installments' ? Math.floor(d.amount / n * 100) / 100 : round2(d.amount);
    const created = await db.tx(async (c) => {
      const out = [];
      for (let i = 1; i <= n; i++) {
        const amt = mode === 'installments' && i === n ? round2(d.amount - each * (n - 1)) : each;
        const desc = n > 1 ? `${d.description} (${i}/${n})` : d.description;
        const cols = d.type === 'payable' ? ', cost_center' : '';
        const r = (await c.query(`INSERT INTO ${t.table} (company_id, ${t.party}, description, amount, due_date, category, doc_number, notes, group_id, installment_no, installment_count${cols})
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11${d.type === 'payable' ? ',$12' : ''}) RETURNING *`,
        [cid(req), d.party_id || null, desc, amt, addMonths(d.due_date, i - 1), d.category || null, d.doc_number || null, d.notes || null, group, n > 1 ? i : null, n > 1 ? n : null, ...(d.type === 'payable' ? [d.cost_center || null] : [])])).rows[0];
        out.push(r);
      }
      await audit({ client: c, req, action: `${d.type}.created`, entity: t.table, entityId: out[0].id, data: { amount: d.amount, mode, n } });
      return out;
    });
    res.status(201).json(created);
  });

  router.put('/finance/bills/:type/:id', ...fin, async (req, res) => {
    const t = typeOf(req.params.type);
    const d = parse(billSchema.omit({ type: true, repeat: true }), req.body);
    if (d.party_id && !(await db.query(`SELECT 1 FROM ${t.partyTable} WHERE id=$1 AND company_id=$2`, [d.party_id, cid(req)])).rows.length) throw new HttpError(400, 'Cadastro inválido');
    const extra = req.params.type === 'payable' ? ', cost_center=$10' : '';
    const r = await db.query(`UPDATE ${t.table} SET description=$3, amount=$4, due_date=$5, category=$6, doc_number=$7, notes=$8, ${t.party}=$9${extra}
      WHERE id=$1 AND company_id=$2 AND status='open' RETURNING id`, [req.params.id, cid(req), d.description, d.amount, d.due_date, d.category || null, d.doc_number || null, d.notes || null, d.party_id || null, ...(req.params.type === 'payable' ? [d.cost_center || null] : [])]);
    if (!r.rowCount) throw new HttpError(404, 'Só contas em aberto podem ser editadas');
    await audit({ req, action: `${req.params.type}.updated`, entity: t.table, entityId: req.params.id, data: { amount: d.amount, due_date: d.due_date } });
    res.json({ ok: true });
  });

  const settleSchema = z.object({ paid_on: date.optional().nullable(), paid_amount: z.coerce.number().positive().optional().nullable(), method: z.enum(METHODS).optional().nullable() });
  router.post('/finance/bills/:type/:id/settle', ...fin, async (req, res) => {
    const d = parse(settleSchema, req.body);
    await db.tx((c) => settle(c, req, cid(req), req.params.type, req.params.id, d));
    res.json({ ok: true });
  });
  router.post('/finance/bills/settle-many', ...fin, async (req, res) => {
    const d = parse(z.object({ type: z.enum(['payable', 'receivable']), ids: z.array(z.coerce.number().int()).min(1).max(200), paid_on: date.optional().nullable(), method: z.enum(METHODS).optional().nullable() }), req.body);
    const n = await db.tx(async (c) => { for (const id of d.ids) await settle(c, req, cid(req), d.type, id, { paid_on: d.paid_on, method: d.method }); return d.ids.length; });
    res.json({ ok: true, settled: n });
  });
  router.post('/finance/bills/:type/:id/reopen', ...fin, async (req, res) => {
    const t = typeOf(req.params.type);
    await db.tx(async (c) => {
      const a = (await c.query(`SELECT * FROM ${t.table} WHERE id=$1 AND company_id=$2 AND status=$3 FOR UPDATE`, [req.params.id, cid(req), t.paidStatus])).rows[0];
      if (!a) throw new HttpError(404, 'Conta baixada não encontrada');
      await c.query(`UPDATE ${t.table} SET status='open', ${t.paidCol}=NULL, paid_amount=NULL, payment_method=NULL WHERE id=$1`, [a.id]);
      // o lancamento da baixa sai do fluxo de caixa; a auditoria guarda o que foi desfeito
      const del = (await c.query('DELETE FROM financial_transactions WHERE company_id=$1 AND source=$2 AND source_id=$3 RETURNING id, amount, occurred_on', [cid(req), t.source, a.id])).rows;
      await audit({ client: c, req, action: `${req.params.type}.reopened`, entity: t.table, entityId: a.id, data: { removed_transactions: del } });
    });
    res.json({ ok: true });
  });
  router.post('/finance/bills/:type/:id/cancel', ...fin, async (req, res) => {
    const t = typeOf(req.params.type);
    const r = await db.query(`UPDATE ${t.table} SET status='cancelled', cancelled_at=now() WHERE id=$1 AND company_id=$2 AND status='open' RETURNING id`, [req.params.id, cid(req)]);
    if (!r.rowCount) throw new HttpError(404, 'Só contas em aberto podem ser canceladas');
    await audit({ req, action: `${req.params.type}.cancelled`, entity: t.table, entityId: req.params.id });
    res.json({ ok: true });
  });
};
module.exports.settle = settle;
module.exports.addMonths = addMonths;
