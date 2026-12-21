// Area do contador: fechamento do mes, documentos, pendencias e departamento pessoal.
// Usado tanto pelo portal do contador quanto pela tela "Contabilidade" da loja.
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const db = require('../db');
const { HttpError, round2 } = require('../lib/http');
const { localDay } = require('../lib/day');

const CATEGORIES = {
  das: 'Guia DAS (Simples Nacional)', fgts: 'Guia FGTS', inss: 'Guia INSS / DCTFWeb', iss: 'Guia ISS', icms: 'Guia ICMS', irpj: 'Guia IRPJ / CSLL', outra_guia: 'Outra guia de imposto',
  holerite: 'Holerites / folha de pagamento', rescisao: 'Rescisão / férias', balanco: 'Balanço / DRE contábil', contrato: 'Contrato / alteração contratual', certidao: 'Certidão',
  nota_compra: 'Notas de compra (XML/PDF)', nota_venda: 'Notas de venda', extrato: 'Extrato bancário', comprovante: 'Comprovante de pagamento', outro: 'Outro documento',
};
const GUIDES = ['das', 'fgts', 'inss', 'iss', 'icms', 'irpj', 'outra_guia'];
const MIMES = {
  'application/pdf': 'pdf', 'text/xml': 'xml', 'application/xml': 'xml', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'application/zip': 'zip', 'application/x-zip-compressed': 'zip', 'text/csv': 'csv', 'text/plain': 'txt', 'application/x-ofx': 'ofx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};
const MAX_FILE = 10 * 1024 * 1024;
const PAY = { cash: 'Dinheiro', pix: 'Pix', debit: 'Cartão de débito', credit: 'Cartão de crédito', transfer: 'Transferência', store_credit: 'Credário', balance: 'Saldo do cliente' };
const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthOf = (m) => (monthRe.test(m || '') ? m : localDay().slice(0, 7));
const DEFAULT_PERMS = { closing: true, documents: true, hr: true, hr_salary: false };

/** Fechamento do mes com os dados registrados no ARCA. */
async function closing(companyId, month) {
  month = monthOf(month);
  const from = `${month}-01`;
  const P = [companyId, from];
  const inMonth = (col) => `${col} >= $2::date AND ${col} < ($2::date + interval '1 month')`;
  const q = async (sql, params = P) => (await db.query(sql, params)).rows;
  const [s] = await q(`SELECT count(*)::int AS count, COALESCE(sum(subtotal),0) AS gross, COALESCE(sum(discount),0) AS discounts, COALESCE(sum(total - returned_total),0) AS net,
      COALESCE(sum(cost_total - returned_cost),0) AS cogs, COALESCE(sum(fee_total),0) AS fees FROM sales WHERE company_id=$1 AND status='completed' AND ${inMonth('created_at')}`);
  const [cx] = await q(`SELECT count(*)::int AS count, COALESCE(sum(total),0) AS total FROM sales WHERE company_id=$1 AND status IN ('cancelled','returned') AND ${inMonth('created_at')}`);
  const methods = (await q(`SELECT p.method, count(DISTINCT p.sale_id)::int AS sales, sum(p.amount) AS total FROM payments p JOIN sales s ON s.id=p.sale_id
      WHERE s.company_id=$1 AND s.status='completed' AND ${inMonth('s.created_at')} GROUP BY 1 ORDER BY 3 DESC`)).map((r) => ({ ...r, label: PAY[r.method] || r.method }));
  const days = await q(`SELECT to_char(created_at,'YYYY-MM-DD') AS day, count(*)::int AS sales, sum(total - returned_total) AS total FROM sales
      WHERE company_id=$1 AND status='completed' AND ${inMonth('created_at')} GROUP BY 1 ORDER BY 1`);
  const ncm = await q(`SELECT COALESCE(NULLIF(p.ncm,''),'(sem NCM)') AS ncm, count(DISTINCT si.sale_id)::int AS sales, sum(si.quantity) AS qty, sum(si.total) AS total
      FROM sale_items si JOIN sales s ON s.id=si.sale_id LEFT JOIN products p ON p.id=si.product_id
      WHERE s.company_id=$1 AND s.status='completed' AND ${inMonth('s.created_at')} GROUP BY 1 ORDER BY 4 DESC`);
  const purchases = await q(`SELECT pu.id, to_char(COALESCE(pu.received_at, pu.created_at),'YYYY-MM-DD') AS day, COALESCE(su.name,'—') AS supplier, su.document, pu.total
      FROM purchases pu LEFT JOIN suppliers su ON su.id=pu.supplier_id WHERE pu.company_id=$1 AND pu.status='received' AND ${inMonth('pu.received_at')} ORDER BY pu.received_at`);
  const paid = await q(`SELECT ap.description, ap.cost_center, to_char(ap.due_date,'YYYY-MM-DD') AS due_date, to_char(ap.paid_at,'YYYY-MM-DD') AS paid_at, ap.amount, su.name AS supplier
      FROM accounts_payable ap LEFT JOIN suppliers su ON su.id=ap.supplier_id WHERE ap.company_id=$1 AND ap.status='paid' AND ${inMonth('ap.paid_at')} ORDER BY ap.paid_at`);
  const received = await q(`SELECT ar.description, to_char(ar.due_date,'YYYY-MM-DD') AS due_date, to_char(ar.received_at,'YYYY-MM-DD') AS received_at, ar.amount, cu.name AS customer
      FROM accounts_receivable ar LEFT JOIN customers cu ON cu.id=ar.customer_id WHERE ar.company_id=$1 AND ar.status='received' AND ${inMonth('ar.received_at')} ORDER BY ar.received_at`);
  const exp = await q(`SELECT COALESCE(category,'Outras') AS category, sum(amount) AS total FROM financial_transactions
      WHERE company_id=$1 AND kind='expense' AND COALESCE(category,'') NOT IN ('Compras','Estornos de vendas') AND ${inMonth('occurred_on')} GROUP BY 1 ORDER BY 2 DESC`);
  const [oth] = await q(`SELECT COALESCE(sum(amount),0) AS v FROM financial_transactions WHERE company_id=$1 AND kind='income' AND source='manual' AND ${inMonth('occurred_on')}`);
  const [open] = await q(`SELECT (SELECT COALESCE(sum(amount),0) FROM accounts_payable WHERE company_id=$1 AND status='open') AS payables_open,
      (SELECT COALESCE(sum(amount),0) FROM accounts_payable WHERE company_id=$1 AND status='open' AND due_date < CURRENT_DATE) AS payables_overdue,
      (SELECT COALESCE(sum(amount),0) FROM accounts_receivable WHERE company_id=$1 AND status='open') AS receivables_open,
      (SELECT COALESCE(sum(st.quantity * p.cost),0) FROM stock st JOIN products p ON p.id=st.product_id WHERE st.company_id=$1 AND st.quantity > 0) AS stock_value,
      (SELECT count(*)::int FROM users WHERE company_id=$1 AND status='active') AS staff`, [companyId]);
  const expenses = [...(s.fees > 0 ? [{ category: 'Taxas de cartão e Pix', total: s.fees }] : []), ...exp];
  const expTotal = round2(expenses.reduce((t, e) => t + Number(e.total), 0));
  const grossProfit = round2(s.net - s.cogs);
  const co = (await db.query('SELECT trade_name, legal_name, cnpj, tax_regime, city, state FROM companies WHERE id=$1', [companyId])).rows[0];
  return {
    month, company: co, sales: s, cancelled: cx, methods, days, ncm, purchases, paid, received,
    purchases_total: round2(purchases.reduce((t, r) => t + Number(r.total), 0)), paid_total: round2(paid.reduce((t, r) => t + Number(r.amount), 0)),
    received_total: round2(received.reduce((t, r) => t + Number(r.amount), 0)),
    dre: { gross_revenue: s.gross, discounts: s.discounts, net_revenue: s.net, cogs: s.cogs, gross_profit: grossProfit, gross_margin_pct: s.net ? round2(grossProfit / s.net * 100) : 0,
      expenses, expenses_total: expTotal, other_income: oth.v, net_result: round2(grossProfit + Number(oth.v) - expTotal) },
    position: { ...open, stock_value: round2(open.stock_value) },
    note: 'Valores gerenciais registrados no ARCA (vendas do PDV, compras recebidas e lançamentos do financeiro). Não substituem a escrituração contábil e fiscal.',
  };
}

async function closingWorkbook(companyId, month) {
  const d = await closing(companyId, month);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ARCA TROPICAL SISTEMAS PRO';
  const sheet = (name, title, cols, rows) => {
    const ws = wb.addWorksheet(name);
    ws.addRow([title]).font = { bold: true, size: 13 };
    ws.addRow([`${d.company.legal_name || d.company.trade_name}${d.company.cnpj ? ` · CNPJ ${d.company.cnpj}` : ''} · competência ${d.month}`]);
    ws.addRow([]);
    ws.addRow(cols.map((c) => c[1])).font = { bold: true };
    rows.forEach((r) => ws.addRow(cols.map((c) => (typeof c[2] === 'function' ? c[2](r) : r[c[0]]))));
    ws.columns.forEach((col, i) => { col.width = cols[i]?.[3] || 18; });
    cols.forEach((c, i) => { if (c[4] === 'money') ws.getColumn(i + 1).numFmt = '"R$" #,##0.00'; });
    return ws;
  };
  const r = d.dre;
  const res = sheet('Resumo e DRE', 'Fechamento do mês – resumo e DRE gerencial', [['k', 'Item', null, 42], ['v', 'Valor', null, 18, 'money']], [
    { k: 'Vendas concluídas (quantidade)', v: d.sales.count }, { k: 'Receita bruta de vendas', v: r.gross_revenue }, { k: '(-) Descontos', v: r.discounts }, { k: '= Receita líquida', v: r.net_revenue },
    { k: '(-) Custo das mercadorias vendidas', v: r.cogs }, { k: '= Lucro bruto', v: r.gross_profit }, ...r.expenses.map((e) => ({ k: `(-) ${e.category}`, v: e.total })),
    { k: '(+) Outras receitas', v: r.other_income }, { k: '= Resultado do mês', v: r.net_result }, {},
    { k: 'Vendas canceladas/devolvidas (quantidade)', v: d.cancelled.count }, { k: 'Vendas canceladas/devolvidas (valor)', v: d.cancelled.total },
    { k: 'Compras recebidas no mês', v: d.purchases_total }, { k: 'Contas pagas no mês', v: d.paid_total }, { k: 'Contas recebidas no mês', v: d.received_total }, {},
    { k: 'Posição atual – contas a pagar em aberto', v: d.position.payables_open }, { k: 'Posição atual – contas a pagar vencidas', v: d.position.payables_overdue },
    { k: 'Posição atual – contas a receber em aberto', v: d.position.receivables_open }, { k: 'Posição atual – estoque a preço de custo', v: d.position.stock_value },
  ]);
  res.getColumn(2).numFmt = '#,##0.00';
  res.addRow([]); res.addRow([d.note]).font = { italic: true };
  sheet('Formas de pagamento', 'Vendas por forma de pagamento', [['label', 'Forma', null, 24], ['sales', 'Vendas', null, 10], ['total', 'Total', null, 16, 'money']], d.methods);
  sheet('Vendas por dia', 'Vendas por dia', [['day', 'Dia', (x) => x.day.split('-').reverse().join('/'), 12], ['sales', 'Vendas', null, 10], ['total', 'Total', null, 16, 'money']], d.days);
  sheet('Vendas por NCM', 'Vendas por NCM', [['ncm', 'NCM', null, 14], ['sales', 'Vendas', null, 10], ['qty', 'Quantidade', null, 12], ['total', 'Total', null, 16, 'money']], d.ncm);
  sheet('Compras', 'Compras recebidas', [['day', 'Data', (x) => x.day.split('-').reverse().join('/'), 12], ['supplier', 'Fornecedor', null, 32], ['document', 'CNPJ/CPF', null, 20], ['total', 'Total', null, 16, 'money']], d.purchases);
  sheet('Contas pagas', 'Contas pagas no mês', [['paid_at', 'Pago em', (x) => x.paid_at.split('-').reverse().join('/'), 12], ['description', 'Descrição', null, 36], ['supplier', 'Fornecedor', null, 26], ['cost_center', 'Centro de custo', null, 18], ['amount', 'Valor', null, 14, 'money']], d.paid);
  sheet('Contas recebidas', 'Contas recebidas no mês', [['received_at', 'Recebido em', (x) => x.received_at.split('-').reverse().join('/'), 12], ['description', 'Descrição', null, 36], ['customer', 'Cliente', null, 26], ['amount', 'Valor', null, 14, 'money']], d.received);
  return { wb, data: d };
}

/** Funcionarios e resumo do ponto do mes para o contador fazer a folha. */
async function hrSummary(companyId, month, { salary = false } = {}) {
  month = monthOf(month);
  const hr = require('../routes/hr');
  const users = (await db.query(`SELECT u.id, u.name, u.role, u.status, h.cpf, h.job_title, to_char(h.admission_date,'YYYY-MM-DD') AS admission_date, h.phone, h.salary, h.clock_enabled
    FROM users u LEFT JOIN hr_profiles h ON h.user_id=u.id WHERE u.company_id=$1 AND u.status <> 'deleted' ORDER BY u.name`, [companyId])).rows;
  const out = [];
  for (const u of users) {
    const s = await hr.sheetFor(companyId, u, month);
    out.push({ id: u.id, name: u.name, role: u.role, status: u.status, cpf: u.cpf, job_title: u.job_title, admission_date: u.admission_date, phone: u.phone,
      salary: salary ? u.salary : undefined, clock_enabled: u.clock_enabled ?? u.role !== 'owner', totals: s.totals });
  }
  const notes = (await db.query(`SELECT n.user_id, u.name, to_char(n.day,'YYYY-MM-DD') AS day, n.kind, n.note FROM time_day_notes n JOIN users u ON u.id=n.user_id
    WHERE n.company_id=$1 AND n.day >= $2::date AND n.day < $2::date + interval '1 month' ORDER BY n.day`, [companyId, `${month}-01`])).rows;
  return { month, employees: out, occurrences: notes };
}

// ---------- Documentos ----------
const docPublic = (d) => ({ id: d.id, company_id: d.company_id, direction: d.direction, category: d.category, category_text: CATEGORIES[d.category] || d.category, title: d.title,
  competence: d.competence, due_date: d.due_date, amount: d.amount, notes: d.notes, status: d.status, file_name: d.file_name, mime: d.mime, size: d.size, request_id: d.request_id,
  is_guide: GUIDES.includes(d.category), uploaded_by_name: d.uploaded_by_name, seen_at: d.seen_at, paid_at: d.paid_at, created_at: d.created_at, company: d.company });

async function listDocuments(companyId, accountantId) {
  return (await db.query(`SELECT d.id, d.company_id, d.direction, d.category, d.title, d.competence, to_char(d.due_date,'YYYY-MM-DD') AS due_date, d.amount, d.notes, d.status, d.file_name, d.mime,
      d.size, d.request_id, d.seen_at, d.paid_at, d.created_at, u.name AS uploaded_by_name FROM acc_documents d LEFT JOIN users u ON u.id=d.uploaded_by
    WHERE d.company_id=$1 AND ($2::bigint IS NULL OR d.accountant_id=$2) ORDER BY d.created_at DESC LIMIT 500`, [companyId, accountantId || null])).rows.map(docPublic);
}

async function saveDocument({ c = db, companyId, accountantId, direction, meta, buf, mime, userId }) {
  if (!buf || !buf.length) throw new HttpError(400, 'Envie um arquivo');
  if (buf.length > MAX_FILE) throw new HttpError(413, 'Arquivo maior que 10 MB');
  mime = String(mime || '').split(';')[0].trim().toLowerCase();
  if (!MIMES[mime]) throw new HttpError(415, 'Tipo de arquivo não aceito. Envie PDF, XML, imagem, planilha, ZIP ou texto.');
  if (mime === 'application/pdf' && buf.slice(0, 4).toString() !== '%PDF') throw new HttpError(400, 'O arquivo não é um PDF válido');
  if (!CATEGORIES[meta.category]) throw new HttpError(400, 'Categoria inválida');
  const name = String(meta.file_name || `documento.${MIMES[mime]}`).replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 120);
  const title = String(meta.title || CATEGORIES[meta.category]).trim().slice(0, 160);
  const competence = monthRe.test(meta.competence || '') ? meta.competence : null;
  const due = /^\d{4}-\d{2}-\d{2}$/.test(meta.due_date || '') ? meta.due_date : null;
  const amount = meta.amount !== undefined && meta.amount !== '' && meta.amount !== null && !Number.isNaN(Number(meta.amount)) ? round2(Number(meta.amount)) : null;
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const r = (await c.query(`INSERT INTO acc_documents (company_id, accountant_id, direction, category, title, competence, due_date, amount, notes, file_name, mime, size, sha256, data, request_id, uploaded_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id, company_id, direction, category, title, competence, to_char(due_date,'YYYY-MM-DD') AS due_date, amount, notes, status, file_name, mime, size, request_id, created_at`,
  [companyId, accountantId, direction, meta.category, title, competence, due, amount, meta.notes ? String(meta.notes).slice(0, 1000) : null, name, mime, buf.length, sha, buf, meta.request_id ? Number(meta.request_id) : null, userId])).rows[0];
  return docPublic(r);
}

async function sendFile(res, companyId, docId, extraWhere = '', params = []) {
  const d = (await db.query(`SELECT * FROM acc_documents WHERE id=$1 AND company_id=$2 ${extraWhere}`, [docId, companyId, ...params])).rows[0];
  if (!d) throw new HttpError(404, 'Documento não encontrado');
  res.setHeader('Content-Type', d.mime);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(d.file_name)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(d.data);
  return d;
}

// ---------- Pendencias ----------
async function listRequests(companyId, accountantId) {
  const reqs = (await db.query(`SELECT r.*, to_char(r.due_date,'YYYY-MM-DD') AS due_date, a.full_name AS accountant, a.firm_name FROM acc_requests r JOIN resellers a ON a.id=r.accountant_id
    WHERE r.company_id=$1 AND ($2::bigint IS NULL OR r.accountant_id=$2) ORDER BY (r.status IN ('open','answered')) DESC, r.updated_at DESC LIMIT 300`, [companyId, accountantId || null])).rows;
  if (!reqs.length) return [];
  const msgs = (await db.query(`SELECT m.id, m.request_id, m.side, m.author_name, m.body, m.document_id, m.created_at, d.file_name AS document_name
    FROM acc_messages m LEFT JOIN acc_documents d ON d.id=m.document_id WHERE m.request_id = ANY($1) ORDER BY m.id`, [reqs.map((r) => r.id)])).rows;
  return reqs.map((r) => ({ ...r, messages: msgs.filter((m) => String(m.request_id) === String(r.id)) }));
}

/** Avisos diarios: guias que vencem em 3 dias ou hoje e ainda nao foram marcadas como pagas. */
async function dailyReminders(refDate = localDay()) {
  const rows = (await db.query(`SELECT d.id, d.company_id, d.title, to_char(d.due_date,'YYYY-MM-DD') AS due_date, d.amount, (d.due_date - $1::date) AS days
    FROM acc_documents d WHERE d.direction='to_store' AND d.category = ANY($2) AND d.status IN ('new','seen') AND d.due_date IN ($1::date, $1::date + 3)`, [refDate, GUIDES])).rows;
  for (const r of rows) {
    await db.query(`INSERT INTO notifications (company_id, kind, title, body) SELECT $1,'accounting',$2,$3
      WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE company_id=$1 AND kind='accounting' AND title=$2)`,
    [r.company_id, `${r.title} vence ${Number(r.days) === 0 ? 'hoje' : 'em 3 dias'}`, `Vencimento ${r.due_date.split('-').reverse().join('/')}${r.amount ? ` · R$ ${Number(r.amount).toFixed(2).replace('.', ',')}` : ''}. Veja em Contabilidade.`]);
  }
  return rows.length;
}

module.exports = { CATEGORIES, GUIDES, MIMES, MAX_FILE, DEFAULT_PERMS, monthOf, closing, closingWorkbook, hrSummary, listDocuments, saveDocument, sendFile, listRequests, dailyReminders };
