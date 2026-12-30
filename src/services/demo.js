// Loja de demonstracao: criada pelo botao "Testar agora" do site, com dados de exemplo
// identificados como demonstracao, sem assinatura nem cobranca, e apagada automaticamente.
const crypto = require('crypto');
const { localDay } = require('../lib/day');
const db = require('../db');
const sec = require('../lib/security');
const { round2 } = require('../lib/http');

const PRODUCTS = [
  ['Mercearia', 'Arroz tipo 1 5kg', 21.9, 27.9, 60], ['Mercearia', 'Feijão carioca 1kg', 6.4, 8.99, 80], ['Mercearia', 'Açúcar refinado 1kg', 3.9, 5.49, 70],
  ['Mercearia', 'Café torrado 500g', 13.5, 18.9, 50], ['Mercearia', 'Óleo de soja 900ml', 5.6, 7.99, 60], ['Mercearia', 'Macarrão espaguete 500g', 2.9, 4.49, 90],
  ['Laticínios', 'Leite integral 1L', 3.8, 5.29, 120], ['Laticínios', 'Queijo muçarela 200g', 8.9, 12.9, 30], ['Laticínios', 'Iogurte morango 170g', 1.9, 3.29, 40],
  ['Padaria', 'Pão de forma 500g', 5.9, 8.49, 35], ['Padaria', 'Bolo de fubá (fatia)', 2.5, 5.5, 25],
  ['Bebidas', 'Refrigerante cola 2L', 6.5, 9.99, 70], ['Bebidas', 'Água mineral 500ml', 0.9, 2.5, 150], ['Bebidas', 'Suco de uva 1L', 6.9, 11.9, 30],
  ['Limpeza', 'Detergente 500ml', 1.6, 2.79, 60], ['Limpeza', 'Sabão em pó 1kg', 9.9, 15.9, 30], ['Limpeza', 'Papel higiênico 12 rolos', 14.5, 21.9, 25],
  ['Higiene', 'Creme dental 90g', 2.9, 4.99, 45], ['Higiene', 'Sabonete 85g', 1.4, 2.49, 80], ['Hortifruti', 'Banana prata (kg)', 3.9, 6.99, 40],
];
const CUSTOMERS = ['Cliente Exemplo Ana', 'Cliente Exemplo Bruno', 'Cliente Exemplo Carla', 'Cliente Exemplo Diego', 'Cliente Exemplo Elaine', 'Cliente Exemplo Fábio', 'Cliente Exemplo Gisele', 'Cliente Exemplo Hugo'];
const METHODS = ['cash', 'cash', 'pix', 'pix', 'pix', 'debit', 'debit', 'credit'];

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

async function createDemo({ ip, hours = 24 }) {
  const token = sec.randomToken(32);
  const rand = rng(crypto.randomBytes(4).readUInt32LE());
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  return db.tx(async (c) => {
    const exp = new Date(Date.now() + hours * 3600 * 1000);
    const co = (await c.query(`INSERT INTO companies (tenant_id, legal_name, trade_name, city, state, status, is_demo, demo_expires_at, notes, settings)
      VALUES (1, 'Loja Demonstração (dados fictícios)', 'Mercadinho Demonstração', 'Cidade Exemplo', 'SP', 'active', true, $1, 'Criada pelo botão Testar agora do site', $2) RETURNING id`,
    [exp, JSON.stringify({ cashback: { enabled: true, pct: 2, max_use_pct: 100 }, fees: { debit: 1.99, credit: 3.19, credit_installment: 4.5, pix: 0 }, goals: { store: 25000, sellers: {} }, receipt: { footer: 'Loja de demonstração – documento sem valor.' } })])).rows[0];
    const cid = co.id;
    const branch = (await c.query("INSERT INTO branches (company_id, name, address) VALUES ($1,'Loja principal','Rua Exemplo, 100') RETURNING id", [cid])).rows[0].id;
    const pwHash = await sec.hashPassword(sec.randomToken(24)); // senha aleatoria que ninguem usa (entrada so pelo cookie da demonstracao)
    const email = `demo-${crypto.randomBytes(6).toString('hex')}@demo.arcasistemas.online`;
    const user = (await c.query(`INSERT INTO users (company_id, role, name, email, password_hash, must_change_password) VALUES ($1,'owner','Visitante (demonstração)',$2,$3,false) RETURNING id`,
      [cid, email, pwHash])).rows[0].id;
    const seller = (await c.query(`INSERT INTO users (company_id, role, name, email, password_hash, must_change_password, permissions) VALUES ($1,'seller','Vendedor Exemplo',$2,$3,false,$4) RETURNING id`,
      [cid, email.replace('demo-', 'vend-'), pwHash, ['sales.create', 'sales.view']])).rows[0].id;
    await c.query(`UPDATE companies SET settings = jsonb_set(settings, '{goals,sellers}', $2::jsonb) WHERE id=$1`, [cid, JSON.stringify({ [user]: { goal: 15000, commission_pct: 1 }, [seller]: { goal: 10000, commission_pct: 1.5 } })]);

    const cats = {};
    for (const name of [...new Set(PRODUCTS.map((p) => p[0]))]) cats[name] = (await c.query('INSERT INTO categories (company_id, name) VALUES ($1,$2) RETURNING id', [cid, name])).rows[0].id;
    const prods = [];
    for (const [i, [cat, name, cost, price, qty]] of PRODUCTS.entries()) {
      const code = '200' + String(cid % 100000).padStart(5, '0') + String(i).padStart(4, '0');
      const ean = code + ((10 - (code.split('').reduce((t, d, k) => t + Number(d) * (k % 2 ? 3 : 1), 0) % 10)) % 10);
      const p = (await c.query(`INSERT INTO products (company_id, name, barcode, internal_code, category_id, unit, cost, price, min_stock) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [cid, name, ean, 'D' + String(i + 1).padStart(3, '0'), cats[cat], name.includes('(kg)') ? 'KG' : 'UN', cost, price, i % 6 === 0 ? qty : 8])).rows[0];
      prods.push({ id: p.id, name, cost, price, stock: qty });
    }
    const customers = [];
    for (const [i, name] of CUSTOMERS.entries()) {
      const m = String((new Date().getMonth() + (i === 0 ? 0 : i)) % 12 + 1).padStart(2, '0');
      customers.push((await c.query(`INSERT INTO customers (company_id, name, whatsapp, credit_limit, birthdate) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [cid, name, null, i < 3 ? 300 : 0, `198${i}-${m}-1${i}`])).rows[0].id);
    }

    // vendas dos ultimos 14 dias (um caixa fechado por dia) + caixa de hoje aberto
    for (let day = 13; day >= 0; day--) {
      const base = new Date(`${localDay()}T11:00:00Z`); base.setUTCDate(base.getUTCDate() - day); // 8h em Brasilia (UTC-3)
      const cr = (await c.query(`INSERT INTO cash_registers (company_id, branch_id, opened_by, opening_amount, status, opened_at) VALUES ($1,$2,$3,100,'open',$4) RETURNING id`,
        [cid, branch, user, base])).rows[0].id;
      let cashIn = 0;
      const n = 6 + Math.floor(rand() * 9);
      for (let k = 0; k < n; k++) {
        const at = new Date(base.getTime() + (k / n) * 11 * 3600 * 1000 + rand() * 1800 * 1000);
        if (at > new Date()) break;
        const items = []; const used = new Set();
        for (let j = 0, m = 1 + Math.floor(rand() * 4); j < m; j++) {
          const p = pick(prods); if (used.has(p.id) || p.stock < 3) continue; used.add(p.id);
          const q = 1 + Math.floor(rand() * 2); p.stock -= q; items.push({ p, q });
        }
        if (!items.length) continue;
        const total = round2(items.reduce((t, i) => t + i.p.price * i.q, 0));
        const cost = round2(items.reduce((t, i) => t + i.p.cost * i.q, 0));
        const method = pick(METHODS);
        const cust = rand() < 0.35 ? pick(customers) : null;
        const fee = round2(total * ({ debit: 1.99, credit: 3.19 }[method] || 0) / 100);
        const sale = (await c.query(`INSERT INTO sales (company_id, branch_id, cash_register_id, customer_id, seller_id, client_uuid, subtotal, discount, total, cost_total, paid, change, fee_total, created_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,0,$7,$8,$7,0,$9,$10) RETURNING id`, [cid, branch, cr, cust, rand() < 0.4 ? seller : user, crypto.randomUUID(), total, cost, fee, at])).rows[0].id;
        for (const i of items) {
          await c.query(`INSERT INTO sale_items (company_id, sale_id, product_id, quantity, unit_price, unit_cost, discount, total) VALUES ($1,$2,$3,$4,$5,$6,0,$7)`,
            [cid, sale, i.p.id, i.q, i.p.price, i.p.cost, round2(i.p.price * i.q)]);
          await c.query(`INSERT INTO stock_movements (company_id, branch_id, product_id, kind, quantity, balance_after, reference, user_id, created_at) VALUES ($1,$2,$3,'sale',$4,$5,$6,$7,$8)`,
            [cid, branch, i.p.id, -i.q, i.p.stock, `Venda #${sale}`, user, at]);
        }
        await c.query('INSERT INTO payments (company_id, sale_id, method, amount, fee) VALUES ($1,$2,$3,$4,$5)', [cid, sale, method, total, fee]);
        await c.query(`INSERT INTO cash_movements (company_id, cash_register_id, kind, method, amount, sale_id, user_id, created_at) VALUES ($1,$2,'sale',$3,$4,$5,$6,$7)`, [cid, cr, method, total, sale, user, at]);
        await c.query(`INSERT INTO financial_transactions (company_id, kind, category, description, amount, source, source_id, occurred_on) VALUES ($1,'income','Vendas',$2,$3,'sale',$4,$5::date)`,
          [cid, `Venda #${sale}`, total, sale, at]);
        if (method === 'cash') cashIn += total;
      }
      if (day > 0) {
        const close = new Date(base.getTime() + 11.5 * 3600 * 1000);
        await c.query(`UPDATE cash_registers SET status='closed', closed_by=$2, closed_at=$3, expected_amount=$4, closing_amount=$4, difference=0 WHERE id=$1`, [cr, user, close, round2(100 + cashIn)]);
      }
    }
    // historico resumido dos 5 meses anteriores (para relatorios e credito): vendas sem movimentar o estoque atual.
    // Gravado em lote (poucas consultas em vez de milhares) para a demonstracao abrir rapido.
    const H = { sales: [], items: [], expenses: [] };
    for (let day = 150; day >= 14; day--) {
      const base = new Date(`${localDay()}T11:00:00Z`); base.setUTCDate(base.getUTCDate() - day);
      const n = 7 + Math.floor(rand() * 6) + Math.floor((150 - day) / 40); // movimento cresce aos poucos
      for (let k = 0; k < n; k++) {
        const at = new Date(base.getTime() + rand() * 11 * 3600 * 1000);
        const items = []; const used = new Set();
        for (let j = 0, m = 1 + Math.floor(rand() * 3); j < m; j++) { const pr = pick(prods); if (used.has(pr.id)) continue; used.add(pr.id); items.push({ p: pr, q: 1 + Math.floor(rand() * 2) }); }
        const total = round2(items.reduce((t, i) => t + i.p.price * i.q, 0)), cost = round2(items.reduce((t, i) => t + i.p.cost * i.q, 0));
        const method = pick(METHODS), fee = round2(total * ({ debit: 1.99, credit: 3.19 }[method] || 0) / 100);
        const uuid = crypto.randomUUID();
        H.sales.push({ uuid, cust: rand() < 0.3 ? pick(customers) : null, seller: rand() < 0.4 ? seller : user, total, cost, fee, at, method });
        for (const i of items) H.items.push({ uuid, pid: i.p.id, q: i.q, price: i.p.price, cost: i.p.cost, total: round2(i.p.price * i.q) });
      }
      if (base.getUTCDate() === 5) {
        for (const [cat, desc, amt] of [['Aluguel', 'Aluguel da loja (exemplo)', 900], ['Energia', 'Conta de energia (exemplo)', 280 + Math.round(rand() * 80)], ['Internet e telefone', 'Internet (exemplo)', 119.9]]) H.expenses.push({ cat, desc, amt, at: base });
      }
    }
    const col = (arr, f) => arr.map(f);
    const ids = new Map((await c.query(`INSERT INTO sales (company_id, branch_id, customer_id, seller_id, client_uuid, subtotal, discount, total, cost_total, paid, change, fee_total, created_at)
      SELECT $1, $2, x.cust, x.seller, x.uuid, x.total, 0, x.total, x.cost, x.total, 0, x.fee, x.at
      FROM unnest($3::bigint[], $4::bigint[], $5::uuid[], $6::numeric[], $7::numeric[], $8::numeric[], $9::timestamptz[]) AS x(cust, seller, uuid, total, cost, fee, at)
      RETURNING id, client_uuid`, [cid, branch, col(H.sales, (x) => x.cust), col(H.sales, (x) => x.seller), col(H.sales, (x) => x.uuid), col(H.sales, (x) => x.total), col(H.sales, (x) => x.cost), col(H.sales, (x) => x.fee), col(H.sales, (x) => x.at)])).rows.map((r) => [String(r.client_uuid), r.id]));
    const sid = (u) => ids.get(u);
    await c.query(`INSERT INTO sale_items (company_id, sale_id, product_id, quantity, unit_price, unit_cost, discount, total)
      SELECT $1, x.sale, x.pid, x.q, x.price, x.cost, 0, x.total FROM unnest($2::bigint[], $3::bigint[], $4::numeric[], $5::numeric[], $6::numeric[], $7::numeric[]) AS x(sale, pid, q, price, cost, total)`,
    [cid, col(H.items, (x) => sid(x.uuid)), col(H.items, (x) => x.pid), col(H.items, (x) => x.q), col(H.items, (x) => x.price), col(H.items, (x) => x.cost), col(H.items, (x) => x.total)]);
    await c.query(`INSERT INTO payments (company_id, sale_id, method, amount, fee) SELECT $1, x.sale, x.method, x.amount, x.fee FROM unnest($2::bigint[], $3::text[], $4::numeric[], $5::numeric[]) AS x(sale, method, amount, fee)`,
      [cid, col(H.sales, (x) => sid(x.uuid)), col(H.sales, (x) => x.method), col(H.sales, (x) => x.total), col(H.sales, (x) => x.fee)]);
    await c.query(`INSERT INTO financial_transactions (company_id, kind, category, description, amount, source, source_id, occurred_on)
      SELECT $1, 'income', 'Vendas', 'Venda #' || x.sale, x.amount, 'sale', x.sale, x.at::date FROM unnest($2::bigint[], $3::numeric[], $4::timestamptz[]) AS x(sale, amount, at)`,
    [cid, col(H.sales, (x) => sid(x.uuid)), col(H.sales, (x) => x.total), col(H.sales, (x) => x.at)]);
    await c.query(`INSERT INTO financial_transactions (company_id, kind, category, description, amount, source, occurred_on)
      SELECT $1, 'expense', x.cat, x.descr, x.amt, 'manual', x.at::date FROM unnest($2::text[], $3::text[], $4::numeric[], $5::timestamptz[]) AS x(cat, descr, amt, at)`,
    [cid, col(H.expenses, (x) => x.cat), col(H.expenses, (x) => x.desc), col(H.expenses, (x) => x.amt), col(H.expenses, (x) => x.at)]);
    for (const p of prods) {
      await c.query('INSERT INTO stock (company_id, branch_id, product_id, quantity) VALUES ($1,$2,$3,$4)', [cid, branch, p.id, p.stock]);
    }
    const today = new Date();
    const d = (n) => { const x = new Date(`${localDay()}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    // recursos de produtos: fornecedor, promocao, atacado, lotes com validade, kit e grade
    const byName = (n) => prods.find((p) => p.name === n);
    const sup = (await c.query("INSERT INTO suppliers (company_id, name, phone) VALUES ($1,'Distribuidora Exemplo (fictícia)','(11) 0000-0000') RETURNING id", [cid])).rows[0].id;
    await c.query("UPDATE products SET supplier_id=$2 WHERE company_id=$1 AND category_id = ANY($3)", [cid, sup, [cats.Mercearia, cats['Laticínios'], cats.Bebidas]]);
    await c.query('UPDATE products SET promo_price=8.99, promo_start=$2, promo_end=$3 WHERE id=$1', [byName('Refrigerante cola 2L').id, d(-2), d(5)]);
    await c.query('UPDATE products SET wholesale_price=2.10, wholesale_min_qty=12 WHERE id=$1', [byName('Água mineral 500ml').id]);
    const lot = async (name, qty, exp, code) => c.query(`INSERT INTO stock_movements (company_id, branch_id, product_id, kind, quantity, balance_after, lot, expires_on, reference, user_id, created_at)
      VALUES ($1,$2,$3,'in',$4,$4,$5,$6,'Entrada (exemplo)',$7, now() - interval '20 days')`, [cid, branch, byName(name).id, qty, code, exp, user]);
    await lot('Iogurte morango 170g', 25, d(6), 'L-2611'); await lot('Iogurte morango 170g', 15, d(40), 'L-2712');
    await lot('Queijo muçarela 200g', 30, d(18), 'Q-881'); await lot('Leite integral 1L', 120, d(45), 'LT-77');
    await lot('Pão de forma 500g', 35, d(-1), 'P-12');
    const kitItems = [['Arroz tipo 1 5kg', 1], ['Feijão carioca 1kg', 2], ['Açúcar refinado 1kg', 1], ['Óleo de soja 900ml', 1], ['Macarrão espaguete 500g', 2], ['Café torrado 500g', 1]];
    const kitCost = round2(kitItems.reduce((t, [n, q]) => t + byName(n).cost * q, 0));
    const kit = (await c.query(`INSERT INTO products (company_id, name, internal_code, category_id, unit, cost, price, kind, description) VALUES ($1,'Cesta básica (kit)','K001',$2,'UN',$3,79.9,'kit','Kit de exemplo: ao vender, o estoque sai de cada item') RETURNING id`, [cid, cats.Mercearia, kitCost])).rows[0].id;
    for (const [n, q] of kitItems) await c.query('INSERT INTO product_kit_items (company_id, kit_id, product_id, quantity) VALUES ($1,$2,$3,$4)', [cid, kit, byName(n).id, q]);
    // departamento pessoal: fichas, jornada e 3 semanas de ponto do vendedor e do visitante
    await c.query(`INSERT INTO hr_profiles (user_id, company_id, job_title, admission_date, start_time, clock_enabled) VALUES ($1,$2,'Vendedor',$3,'08:00',true), ($4,$2,'Proprietário',$3,'08:00',true)`, [seller, cid, d(-200), user]);
    {
      let nsr = 0, prevHash = 'inicio';
      const mark = async (uid, day, hhmm, source = 'self', note = null) => {
        nsr++;
        const at = new Date(`${day}T${hhmm}:00-03:00`).toISOString();
        const hash = crypto.createHash('sha256').update(`${prevHash}|${cid}|${uid}|${nsr}|${at}|${source}`).digest('hex'); prevHash = hash;
        await c.query(`INSERT INTO time_entries (company_id, user_id, nsr, at, source, note, created_by, hash) VALUES ($1,$2,$3,$4,$5,$6,$2,$7)`, [cid, uid, nsr, at, source, note, hash]);
      };
      const mm = (base, jitter) => { const t = base + Math.round((rand() - 0.5) * 2 * jitter); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
      const nowMin = (() => { const n = new Date(Date.now() - 3 * 3600 * 1000); return n.getUTCHours() * 60 + n.getUTCMinutes(); })();
      for (let back = 21; back >= 0; back--) {
        const day = d(-back); const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
        if (wd === 0) continue;
        for (const [uid, skip] of [[seller, back === 9], [user, back === 4]]) {
          if (skip) continue; // uma falta de exemplo para cada um
          const plan = wd === 6 ? [mm(480, 6), mm(720, 8)] : [mm(482, 9), mm(720, 6), mm(780, 6), mm(uid === seller && back === 3 ? 1140 : 1080, 12)];
          for (const [k, t] of plan.entries()) {
            const tm = Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
            if (back === 0 && tm > nowMin) break;
            if (back === 6 && uid === seller && k === 3) break; // dia com marcacao incompleta
            await mark(uid, day, t);
          }
        }
      }
      await c.query(`INSERT INTO time_requests (company_id, user_id, at, reason) VALUES ($1,$2,$3,'Esqueci de registrar a saída (exemplo)')`, [cid, seller, new Date(`${d(-6)}T18:02:00-03:00`).toISOString()]);
      await c.query(`INSERT INTO time_day_notes (company_id, user_id, day, kind, note, created_by) VALUES ($1,$2,$3,'atestado','Consulta médica (exemplo)',$4)`, [cid, user, d(-4), user]);
    }
    const util = (await c.query("INSERT INTO categories (company_id, name) VALUES ($1,'Utilidades') RETURNING id", [cid])).rows[0].id;
    const grp = (await c.query(`INSERT INTO products (company_id, name, internal_code, category_id, unit, cost, price, kind) VALUES ($1,'Chinelo de dedo','G001',$2,'PAR',11.5,24.9,'group') RETURNING id`, [cid, util])).rows[0].id;
    let vi = 0;
    for (const size of ['35/36', '37/38', '39/40', '41/42']) for (const color of ['Preto', 'Azul']) {
      const code = '201' + String(cid % 100000).padStart(5, '0') + String(vi++).padStart(4, '0');
      const ean = code + ((10 - (code.split('').reduce((t, dd, k) => t + Number(dd) * (k % 2 ? 3 : 1), 0) % 10)) % 10);
      const v = (await c.query(`INSERT INTO products (company_id, name, barcode, category_id, unit, cost, price, min_stock, parent_id, variant_attrs) VALUES ($1,$2,$3,$4,'PAR',11.5,24.9,2,$5,$6) RETURNING id`,
        [cid, `Chinelo de dedo ${size} / ${color}`, ean, util, grp, JSON.stringify({ Tamanho: size, Cor: color })])).rows[0].id;
      await c.query('INSERT INTO stock (company_id, branch_id, product_id, quantity) VALUES ($1,$2,$3,$4)', [cid, branch, v, size === '41/42' && color === 'Azul' ? 1 : 3 + Math.floor(rand() * 6)]);
    }
    for (const [desc, amt, due] of [['Aluguel da loja (exemplo)', 2500, d(5)], ['Conta de energia (exemplo)', 480.35, d(2)], ['Fornecedor de bebidas (exemplo)', 1320, d(-1)]])
      await c.query('INSERT INTO accounts_payable (company_id, description, amount, due_date) VALUES ($1,$2,$3,$4)', [cid, desc, amt, due]);
    await c.query(`INSERT INTO accounts_receivable (company_id, customer_id, description, amount, due_date) VALUES ($1,$2,'Credário (exemplo) - parcela 1/2',85.4,$3), ($1,$2,'Credário (exemplo) - parcela 2/2',85.4,$4)`,
      [cid, customers[0], d(-2), d(28)]);
    await c.query(`INSERT INTO quotes (company_id, customer_name, items, subtotal, discount, total, notes, valid_until, created_by)
      VALUES ($1,'Cliente Exemplo Bruno',$2,$3,0,$3,'Orçamento de exemplo da demonstração',CURRENT_DATE + 7,$4)`,
    [cid, JSON.stringify([{ product_id: prods[0].id, name: prods[0].name, unit: 'UN', quantity: 5, unit_price: prods[0].price, total: round2(prods[0].price * 5) }]), round2(prods[0].price * 5), user]);

    { // credito contratado de exemplo, com parcelas cobradas junto com a fatura
      const { addMonths } = require('./billing');
      const first = addMonths(d(-75), 0), term = 12, inst = 1185.4;
      const offer = { amount: 12000, term_months: term, rate_month: 2.49, installment: inst, cet_year: 38.9, conditions: 'Exemplo da demonstração' };
      const contract = { amount: 12000, term_months: term, installment: inst, first_due: first, total: round2(inst * term), contracted_at: new Date(`${d(-100)}T12:00:00Z`).toISOString() };
      const hist = [['received', -110], ['analyzing', -109], ['sent_partner', -108], ['offer', -104], ['accepted', -103], ['contracted', -100]].map(([st, k]) => ({ at: new Date(`${d(k)}T12:00:00Z`).toISOString(), status: st, by: st === 'accepted' || st === 'received' ? 'loja' : 'ARCA' }));
      const cr = (await c.query(`INSERT INTO credit_requests (company_id, requested_by, amount, term_months, purpose, contact_name, contact_phone, consent_at, status, partner_name, offer, contract, history, created_at)
        VALUES ($1,$2,12000,$3,'estoque','Visitante (demonstração)','11900000000',now(),'contracted','Instituição parceira (exemplo)',$4,$5,$6,$7) RETURNING id`,
      [cid, user, term, JSON.stringify(offer), JSON.stringify(contract), JSON.stringify(hist), new Date(`${d(-110)}T12:00:00Z`).toISOString()])).rows[0].id;
      for (let i = 1; i <= term; i++) {
        const due = addMonths(first, i - 1);
        await c.query(`INSERT INTO credit_installments (request_id, company_id, number, total, amount, due_date, status, paid_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [cr, cid, i, term, inst, due, due < d(0) ? 'paid' : 'scheduled', due < d(0) ? new Date(`${due}T15:00:00Z`).toISOString() : null]);
      }
    }
    await c.query(`INSERT INTO user_sessions (user_id, token_hash, ip, user_agent, mfa_passed, expires_at) VALUES ($1,$2,$3,'Demonstração do site',true,$4)`, [user, sec.sha256(token), ip, exp]);
    await c.query("INSERT INTO audit_logs (company_id, action, entity, entity_id, ip) VALUES ($1,'demo.created','companies',$2,$3)", [cid, String(cid), ip]);
    return { token, company_id: cid, expires_at: exp, hours };
  });
}

/** Apaga todos os dados de uma empresa (usado so para lojas de demonstracao). */
async function purgeCompany(companyId) {
  return db.tx(async (c) => {
    const co = (await c.query('SELECT is_demo FROM companies WHERE id=$1 FOR UPDATE', [companyId])).rows[0];
    if (!co) return false;
    if (!co.is_demo) throw new Error('Somente lojas de demonstração podem ser apagadas automaticamente');
    const schema = (await c.query('SELECT current_schema() AS s')).rows[0].s;
    const cols = (await c.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema=$1 AND column_name IN ('company_id','user_id')`, [schema])).rows;
    const withCompany = [...new Set(cols.filter((x) => x.column_name === 'company_id' && x.table_name !== 'companies').map((x) => x.table_name))];
    const userOnly = [...new Set(cols.filter((x) => x.column_name === 'user_id').map((x) => x.table_name))].filter((t) => !withCompany.includes(t));
    for (const t of userOnly) await c.query(`DELETE FROM ${t} WHERE user_id IN (SELECT id FROM users WHERE company_id=$1)`, [companyId]);
    await c.query('UPDATE user_sessions SET impersonator_id=NULL WHERE impersonator_id IN (SELECT id FROM users WHERE company_id=$1)', [companyId]);
    let pending = withCompany;
    for (let pass = 0; pending.length && pass < 25; pass++) {
      const next = [];
      for (const t of pending) {
        await c.query('SAVEPOINT p');
        try { await c.query(`DELETE FROM ${t} WHERE company_id=$1`, [companyId]); await c.query('RELEASE SAVEPOINT p'); } catch { await c.query('ROLLBACK TO SAVEPOINT p'); next.push(t); }
      }
      if (next.length === pending.length) {
        // Referencias circulares (ex.: comanda -> venda e venda -> comanda): esvazia as chaves opcionais
        // entre as tabelas que restaram e tenta de novo na proxima volta.
        const fks = (await c.query(
          `SELECT DISTINCT cl.relname AS t, a.attname AS col
             FROM pg_constraint k
             JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
             JOIN pg_class pc ON pc.oid = k.confrelid
             JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
            WHERE k.contype = 'f' AND n.nspname = $1 AND cl.relname = ANY ($2) AND pc.relname = ANY ($2) AND NOT a.attnotnull`,
          [schema, next])).rows;
        if (!fks.length) throw new Error(`não foi possível apagar: ${next.join(', ')}`);
        for (const f of fks) await c.query(`UPDATE ${f.t} SET ${f.col}=NULL WHERE company_id=$1 AND ${f.col} IS NOT NULL`, [companyId]);
      }
      pending = next;
    }
    if (pending.length) throw new Error(`não foi possível apagar: ${pending.join(', ')}`);
    await c.query('DELETE FROM companies WHERE id=$1', [companyId]);
    return true;
  });
}

/** Ajusta a demonstracao ao ramo escolhido no site: nome, tipo de comercio e alguns registros de exemplo do ramo. */
async function seedBusiness(companyId, type) {
  const { TYPES, applyBusinessType } = require('../lib/businessTypes');
  const t = TYPES[type]; if (!t) return;
  await applyBusinessType(companyId, type);
  await db.query('UPDATE companies SET trade_name=$2 WHERE id=$1', [companyId, `${t.label.split(' / ')[0]} Demonstração`]);
  const owner = (await db.query("SELECT id FROM users WHERE company_id=$1 AND role='owner' LIMIT 1", [companyId])).rows[0].id;
  const cus = (await db.query('SELECT id, name, whatsapp FROM customers WHERE company_id=$1 ORDER BY id LIMIT 6', [companyId])).rows;
  const prods = (await db.query('SELECT id, name, price FROM products WHERE company_id=$1 ORDER BY id LIMIT 6', [companyId])).rows;
  const day = (n, h) => { const d = new Date(`${localDay()}T${String(h).padStart(2, '0')}:00:00-03:00`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString(); };
  let num = 0;
  const so = async (o) => {
    num++;
    const r = (await db.query(`INSERT INTO service_orders (company_id, number, kind, customer_id, customer_name, phone, title, equipment, scheduled_at, duration_min, assigned_to, status, price, asset_id, km, checklist, warranty_days, return_on, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$11) RETURNING id`, [companyId, num, o.kind || 'os', o.c.id, o.c.name, o.c.whatsapp, o.title, o.equipment || null, o.at || null, o.min || 60, owner, o.status, o.price || 0,
      o.asset || null, o.km || null, JSON.stringify(o.checklist || {}), o.warranty || null, o.ret || null])).rows[0].id;
    await db.query('INSERT INTO service_order_events (order_id, company_id, status, note, user_id) VALUES ($1,$2,$3,$4,$5)', [r, companyId, o.status, 'Exemplo da demonstração', owner]);
    return r;
  };
  const asset = async (kind, c, name, ident, data) => (await db.query('INSERT INTO customer_assets (company_id, customer_id, kind, name, ident, data, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [companyId, c.id, kind, name, ident, JSON.stringify(data), owner])).rows[0].id;
  if (t.focus === 'food') {
    for (let i = 1; i <= 8; i++) await db.query('INSERT INTO dining_tables (company_id, name, seats, position) VALUES ($1,$2,4,$3) ON CONFLICT DO NOTHING', [companyId, String(i), i]);
    const tbs = (await db.query('SELECT id, name FROM dining_tables WHERE company_id=$1 ORDER BY position LIMIT 2', [companyId])).rows;
    for (const [k, tb] of tbs.entries()) {
      const tab = (await db.query("INSERT INTO tabs (company_id, table_id, label, people, opened_by, opened_at) VALUES ($1,$2,$3,$4,$5, now() - interval '25 minutes') RETURNING id", [companyId, tb.id, 'Mesa ' + tb.name, 2 + k, owner])).rows[0].id;
      for (const [j, p] of prods.slice(k * 2, k * 2 + 3).entries()) await db.query("INSERT INTO tab_items (tab_id, company_id, product_id, name, quantity, unit_price, notes, added_by, prep_status, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() - make_interval(mins => $10))",
        [tab, companyId, p.id, p.name, 1 + (j % 2), p.price, j === 0 ? 'Sem gelo' : null, owner, ['new', 'preparing', 'ready'][j % 3], 5 + j * 6]);
    }
  } else if (t.focus === 'gym') {
    for (const c of cus.slice(0, 5)) await db.query("INSERT INTO customer_plans (company_id, customer_id, description, amount, due_day, starts_on, created_by) VALUES ($1,$2,'Musculação (exemplo)',89.90,10,CURRENT_DATE - 60,$3)", [companyId, c.id, owner]);
    for (const c of cus.slice(0, 3)) await db.query("INSERT INTO gym_checkins (company_id, customer_id, source, user_id, at) VALUES ($1,$2,'staff',$3, now() - interval '1 hour')", [companyId, c.id, owner]);
    await so({ kind: 'agenda', c: cus[0], title: 'Avaliação física', at: day(1, 9), status: 'scheduled', price: 60 });
  } else if (type === 'oficina') {
    const v = await asset('vehicle', cus[0], 'Gol 1.6 prata (exemplo)', 'EXE1A23', { plate: 'EXE1A23', brand: 'VW', model: 'Gol', year: '2016', color: 'Prata' });
    const v2 = await asset('vehicle', cus[1], 'Onix 1.0 branco (exemplo)', 'EXE2B34', { plate: 'EXE2B34', brand: 'Chevrolet', model: 'Onix', year: '2019', color: 'Branco' });
    await so({ c: cus[0], title: 'Troca de óleo e filtros', asset: v, km: 84200, status: 'delivered', price: 180, warranty: 90, ret: localDay() });
    await so({ c: cus[0], title: 'Barulho na suspensão dianteira', asset: v, km: 85010, status: 'in_progress', price: 350, warranty: 90, checklist: { Pneus: 'ok', Freios: 'ok', Luzes: 'bad' } });
    await so({ c: cus[1], title: 'Revisão dos 40 mil km', asset: v2, km: 40120, status: 'done', price: 420, warranty: 90 });
  } else if (['celulares', 'assistencia'].includes(type)) {
    const d1 = await asset('device', cus[0], 'Galaxy A54 preto (exemplo)', '350000000000001', { brand: 'Samsung', model: 'A54', imei: '350000000000001', color: 'Preto' });
    const d2 = await asset('device', cus[1], 'iPhone 11 branco (exemplo)', '350000000000002', { brand: 'Apple', model: 'iPhone 11', imei: '350000000000002', color: 'Branco' });
    await so({ c: cus[0], title: 'Troca de tela', equipment: 'Galaxy A54 preto', asset: d1, status: 'waiting', price: 380, warranty: 90, checklist: { Liga: 'ok', Tela: 'bad', Touch: 'bad', Câmera: 'ok', Bateria: 'ok' } });
    await so({ c: cus[1], title: 'Troca de bateria', equipment: 'iPhone 11 branco', asset: d2, status: 'done', price: 290, warranty: 90, checklist: { Liga: 'ok', Bateria: 'bad' } });
  } else if (type === 'petshop') {
    const pet = await asset('pet', cus[0], 'Thor (exemplo)', 'Thor (exemplo)', { species: 'Cão', breed: 'Shih-tzu', size: 'Pequeno', sex: 'Macho' });
    const pet2 = await asset('pet', cus[1], 'Mel (exemplo)', 'Mel (exemplo)', { species: 'Cão', breed: 'Golden', size: 'Grande', sex: 'Fêmea' });
    await db.query("INSERT INTO customer_packages (company_id, customer_id, asset_id, description, total_uses, used_uses, price, created_by) VALUES ($1,$2,$3,'Pacote 4 banhos (exemplo)',4,1,160,$4)", [companyId, cus[0].id, pet, owner]);
    await so({ kind: 'agenda', c: cus[0], title: 'Banho e tosa higiênica', asset: pet, at: day(0, 15), status: 'scheduled', price: 55, ret: localDay() });
    await so({ kind: 'agenda', c: cus[1], title: 'Banho', asset: pet2, at: day(1, 10), status: 'scheduled', price: 70 });
  } else if (['salao', 'servicos'].includes(type)) {
    await so({ kind: 'agenda', c: cus[0], title: type === 'salao' ? 'Corte e escova' : 'Visita técnica', at: day(0, 14), status: 'scheduled', price: 80 });
    await so({ kind: 'agenda', c: cus[1], title: type === 'salao' ? 'Barba' : 'Manutenção preventiva', at: day(1, 10), status: 'scheduled', price: 40 });
    await require('../lib/storeSettings').patch(companyId, { booking: { enabled: true, services: type === 'salao' ? [{ name: 'Corte feminino', minutes: 60, price: 80 }, { name: 'Corte masculino', minutes: 30, price: 45 }, { name: 'Barba', minutes: 30, price: 35 }] : [{ name: 'Visita técnica', minutes: 60, price: 120 }], staff: [owner] } });
    await db.query('UPDATE companies SET booking_slug=$2 WHERE id=$1', [companyId, 'demo-' + companyId]);
  }
}

async function purgeExpired() {
  const { rows } = await db.query('SELECT id FROM companies WHERE is_demo AND demo_expires_at < now() ORDER BY id LIMIT 50');
  let n = 0;
  for (const r of rows) { try { if (await purgeCompany(r.id)) n++; } catch (e) { console.error('[demo] falha ao apagar', r.id, e.message); } }
  return n;
}

module.exports = { createDemo, purgeCompany, purgeExpired, seedBusiness };
