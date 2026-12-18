// Importar nota fiscal de compra (XML da NF-e): fornecedor, produtos, estoque (com lote/validade), custo e contas a pagar.
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { localDay } = require('../lib/day');
const { readNfe, itemCost } = require('../lib/nfe');
const { requireModule, requirePermission } = require('../middleware/auth');

const digits = (s) => String(s || '').replace(/\D/g, '');

async function matchItems(companyId, nfe) {
  const sup = (await db.query('SELECT * FROM suppliers WHERE company_id=$1 AND regexp_replace(COALESCE(document,\'\'),\'\\D\',\'\',\'g\')=$2', [companyId, digits(nfe.emitter.document)])).rows[0] || null;
  const out = [];
  for (const it of nfe.items) {
    let p = null, by = null;
    if (sup) {
      p = (await db.query(`SELECT id, name, unit, cost, price, barcode, supplier_codes FROM products WHERE company_id=$1 AND supplier_codes->>$2 = $3 LIMIT 1`, [companyId, digits(nfe.emitter.document), it.code])).rows[0];
      if (p) by = 'supplier_code';
    }
    if (!p && it.ean) { p = (await db.query('SELECT id, name, unit, cost, price, barcode, supplier_codes FROM products WHERE company_id=$1 AND barcode=$2 LIMIT 1', [companyId, it.ean])).rows[0]; if (p) by = 'barcode'; }
    if (!p) { p = (await db.query('SELECT id, name, unit, cost, price, barcode, supplier_codes FROM products WHERE company_id=$1 AND lower(name)=lower($2) LIMIT 1', [companyId, it.name])).rows[0]; if (p) by = 'name'; }
    const factor = p?.supplier_codes?.[`f:${digits(nfe.emitter.document)}:${it.code}`] || 1;
    out.push({ ...it, cost_total: itemCost(it), match: p ? { product_id: p.id, name: p.name, unit: p.unit, cost: p.cost, price: p.price, by } : null, factor: Number(factor) || 1 });
  }
  return { supplier: sup, items: out };
}

module.exports = function storeNfe(router, { cid, stockMove, actor, defaultBranch }) {
  const perm = [requireModule('purchases'), requirePermission('products.edit')];

  // 1) Ler o XML e mostrar a conferencia (nada e gravado)
  router.post('/purchases/nfe/preview', ...perm, express.text({ type: '*/*', limit: '5mb' }), async (req, res) => {
    const nfe = readNfe(req.body);
    const m = await matchItems(cid(req), nfe);
    const dup = (await db.query("SELECT id FROM purchases WHERE company_id=$1 AND nfe_key=$2 AND status<>'cancelled'", [cid(req), nfe.key])).rows[0];
    const co = (await db.query('SELECT cnpj FROM companies WHERE id=$1', [cid(req)])).rows[0];
    res.json({ nfe: { ...nfe, items: undefined }, supplier: m.supplier, items: m.items, already_imported: dup ? dup.id : null,
      dest_mismatch: Boolean(co?.cnpj && nfe.dest.document && digits(co.cnpj) !== digits(nfe.dest.document)) });
  });

  // 2) Importar de fato
  router.post('/purchases/nfe/import', ...perm, express.json({ limit: '6mb' }), async (req, res) => {
    const d = parse(z.object({
      xml: z.string().min(50).max(5 * 1024 * 1024), branch_id: z.coerce.number().int().optional().nullable(),
      items: z.array(z.object({ n: z.coerce.number().int(), product_id: z.coerce.number().int().optional().nullable(), skip: z.boolean().optional(),
        create: z.object({ name: z.string().trim().min(2).max(200), price: z.coerce.number().min(0), unit: z.string().trim().max(6).optional() }).optional().nullable(),
        factor: z.coerce.number().positive().max(10000).default(1), update_cost: z.boolean().default(true) })).min(1),
      payables: z.array(z.object({ due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amount: z.coerce.number().positive(), doc: z.string().max(40).optional().nullable() })).max(60).optional(),
    }), req.body);
    const nfe = readNfe(d.xml);
    const doc = digits(nfe.emitter.document);
    const out = await db.tx(async (c) => {
      if ((await c.query("SELECT 1 FROM purchases WHERE company_id=$1 AND nfe_key=$2 AND status<>'cancelled'", [cid(req), nfe.key])).rows.length) throw new HttpError(409, 'Esta nota já foi importada');
      await actor(c, req, `NF-e ${nfe.number}`);
      // fornecedor
      let sup = (await c.query("SELECT * FROM suppliers WHERE company_id=$1 AND regexp_replace(COALESCE(document,''),'\\D','','g')=$2", [cid(req), doc])).rows[0];
      if (!sup) sup = (await c.query('INSERT INTO suppliers (company_id, name, document, phone, address) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [cid(req), nfe.emitter.trade_name || nfe.emitter.name, doc || null, nfe.emitter.phone || null, nfe.emitter.address || null])).rows[0];
      const branch = await defaultBranch(c, cid(req), d.branch_id);
      const p = (await c.query(`INSERT INTO purchases (company_id, branch_id, supplier_id, status, total, received_at, nfe_key, nfe_number) VALUES ($1,$2,$3,'received',$4,now(),$5,$6) RETURNING *`,
        [cid(req), branch, sup.id, round2(nfe.totals.total || nfe.items.reduce((t, i) => t + itemCost(i), 0)), nfe.key, nfe.number])).rows[0];
      let created = 0, linked = 0;
      for (const it of nfe.items) {
        const map = d.items.find((x) => x.n === it.n);
        if (!map || map.skip) continue;
        const factor = map.factor || 1;
        const qty = Math.round(it.qty * factor * 1000) / 1000;
        const unitCost = round2(itemCost(it) / qty);
        let pid = map.product_id;
        if (pid) {
          if (!(await c.query('SELECT 1 FROM products WHERE id=$1 AND company_id=$2', [pid, cid(req)])).rows.length) throw new HttpError(400, `Produto do item ${it.n} inválido`);
          linked++;
        } else if (map.create) {
          pid = (await c.query(`INSERT INTO products (company_id, name, barcode, unit, cost, price, ncm, cest) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [cid(req), map.create.name, it.ean || null, (map.create.unit || (factor > 1 ? 'UN' : it.unit)).toUpperCase(), unitCost, round2(map.create.price), it.ncm || null, it.cest || null])
            .catch((e) => { if (e.code === '23505') throw new HttpError(409, `Já existe um produto com o código de barras ${it.ean}. Vincule o item ${it.n} a ele.`); throw e; })).rows[0].id;
          created++;
        } else throw new HttpError(400, `Escolha um produto para o item ${it.n} (${it.name}) ou marque para cadastrar`);
        // lembra o codigo do fornecedor (e o fator de conversao) para a proxima nota
        await c.query(`UPDATE products SET supplier_codes = supplier_codes || jsonb_build_object($3::text, $4::text, $5::text, $6::numeric),
            ncm=COALESCE(ncm,$7), cest=COALESCE(cest,$8),
            barcode=CASE WHEN barcode IS NULL AND $9::text IS NOT NULL AND NOT EXISTS (SELECT 1 FROM products x WHERE x.company_id=$2 AND x.barcode=$9) THEN $9 ELSE barcode END ${map.update_cost ? ', cost=$10' : ''}, updated_at=now()
          WHERE id=$1 AND company_id=$2`, [pid, cid(req), doc, it.code, `f:${doc}:${it.code}`, factor, it.ncm || null, it.cest || null, it.ean || null, ...(map.update_cost ? [unitCost] : [])]);
        await c.query('INSERT INTO purchase_items (company_id, purchase_id, product_id, quantity, unit_cost) VALUES ($1,$2,$3,$4,$5)', [cid(req), p.id, pid, qty, unitCost]);
        const lots = it.lots.length ? it.lots : [{ lot: null, qty: it.qty, expires_on: null }];
        let moved = 0;
        for (const [k, l] of lots.entries()) {
          const q = k === lots.length - 1 ? Math.round((qty - moved) * 1000) / 1000 : Math.round((l.qty || 0) * factor * 1000) / 1000;
          moved += q;
          if (q > 0) await stockMove(c, { companyId: cid(req), branchId: branch, productId: pid, kind: 'in', delta: q, userId: req.user.id, reference: `NF-e ${nfe.number} (compra #${p.id})`, lot: l.lot, expires_on: l.expires_on });
        }
      }
      // contas a pagar: duplicatas da nota (ou o que o usuario definiu)
      const pays = d.payables?.length ? d.payables : nfe.duplicates.length ? nfe.duplicates.map((x) => ({ due_date: x.due_date, amount: x.amount, doc: x.number })) : [];
      const n = pays.length;
      for (const [k, x] of pays.entries()) {
        await c.query(`INSERT INTO accounts_payable (company_id, supplier_id, purchase_id, description, cost_center, category, amount, due_date, doc_number, installment_no, installment_count)
          VALUES ($1,$2,$3,$4,'Compras','Fornecedores',$5,$6,$7,$8,$9)`,
        [cid(req), sup.id, p.id, `NF-e ${nfe.number} – ${sup.name}${n > 1 ? ` (${k + 1}/${n})` : ''}`, round2(x.amount), x.due_date, x.doc || `${nfe.number}${n > 1 ? '/' + (k + 1) : ''}`, n > 1 ? k + 1 : null, n > 1 ? n : null]);
      }
      await audit({ client: c, req, action: 'purchase.nfe_imported', entity: 'purchases', entityId: p.id, data: { key: nfe.key, number: nfe.number, supplier: sup.id, created, linked, payables: n } });
      return { purchase_id: p.id, supplier: sup.name, created, linked, payables: n, total: p.total };
    });
    res.status(201).json(out);
  });
};
