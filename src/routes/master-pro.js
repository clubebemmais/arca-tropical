// Painel administrativo PRO: busca geral, saude do cliente, linha do tempo, acoes em massa, perfis da equipe,
// painel do credito, conciliacao financeira, chamados com prazo/respostas prontas e novidades.
const { z } = require('zod');
const db = require('../db');
const { HttpError, parse, round2 } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');
const { PROFILES, MENU } = require('../lib/adminAccess');
const health = require('../services/customerHealth');
const { localDay } = require('../lib/day');

const ymd = (v) => (v == null ? null : typeof v === 'string' ? v.slice(0, 10) : localDay(v));
const profileOf = (req) => req.user.admin_profile || 'full';
const needProfile = (req, ...p) => { const pr = profileOf(req); if (pr !== 'full' && !p.includes(pr)) throw new HttpError(403, 'Seu perfil não tem acesso a esta ação'); };

async function slaHours() {
  const v = (await db.query("SELECT value FROM system_settings WHERE key='support_sla'")).rows[0]?.value || {};
  return { urgente: 2, alta: 8, normal: 24, baixa: 48, ...v };
}

module.exports = function masterPro(router) {
  router.get('/my-access', (req, res) => {
    const p = profileOf(req);
    res.json({ profile: p, profile_name: PROFILES[p], menu: p === 'full' ? null : MENU[p] });
  });

  // ================= A1 BUSCA GERAL =================
  router.get('/search', async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q.length < 2) return res.json({ q, groups: [] });
    const like = `%${q}%`, digits = q.replace(/\D/g, ''), num = /^#?\d{1,12}$/.test(q) ? Number(q.replace('#', '')) : null;
    const pr = profileOf(req);
    const can = (...p) => pr === 'full' || p.includes(pr);
    const run = async (sql, p) => (await db.query(sql, p)).rows;
    const groups = [];
    const companies = await run(`SELECT c.id, c.trade_name, c.legal_name, c.cnpj, c.city, c.state, c.owner_name, c.owner_email, c.status
        FROM companies c WHERE NOT c.is_demo AND (c.trade_name ILIKE $1 OR c.legal_name ILIKE $1 OR c.owner_name ILIKE $1 OR c.owner_email ILIKE $1 OR c.email ILIKE $1
          OR ($2 <> '' AND (regexp_replace(COALESCE(c.cnpj,''),'\\D','','g') LIKE '%'||$2||'%' OR regexp_replace(COALESCE(c.owner_whatsapp,c.whatsapp,c.phone,''),'\\D','','g') LIKE '%'||$2||'%'))
          OR c.id = $3) ORDER BY (c.trade_name ILIKE $4) DESC, c.trade_name LIMIT 8`, [like, digits.length >= 4 ? digits : '', num, q + '%']);
    groups.push({ key: 'companies', label: 'Clientes', items: companies.map((c) => ({ id: c.id, title: c.trade_name, sub: [c.legal_name, c.cnpj && 'CNPJ ' + c.cnpj, c.city && `${c.city}/${c.state || ''}`, c.owner_email].filter(Boolean).join(' · '), status: c.status, href: '/master/empresa?id=' + c.id })) });
    const users = await run(`SELECT u.id, u.name, u.email, u.role, u.company_id, c.trade_name FROM users u LEFT JOIN companies c ON c.id=u.company_id
        WHERE u.status <> 'deleted' AND (u.name ILIKE $1 OR u.email ILIKE $1) AND (c.id IS NULL OR NOT c.is_demo) ORDER BY u.name LIMIT 6`, [like]);
    groups.push({ key: 'users', label: 'Usuários', items: users.map((u) => ({ id: u.id, title: u.name, sub: `${u.email}${u.trade_name ? ' · ' + u.trade_name : ''}`, role: u.role, href: u.company_id ? '/master/empresa?id=' + u.company_id : '/master/usuarios' })) });
    if (can('finance')) {
      const pays = await run(`SELECT sp.id, sp.amount, sp.status, to_char(sp.due_date,'YYYY-MM-DD') AS due_date, c.trade_name, sp.company_id FROM subscription_payments sp JOIN companies c ON c.id=sp.company_id
          WHERE NOT c.is_demo AND (sp.id = $2 OR c.trade_name ILIKE $1) ORDER BY (sp.id=$2) DESC NULLS LAST, sp.id DESC LIMIT 6`, [like, num]);
      groups.push({ key: 'payments', label: 'Faturas', items: pays.map((p) => ({ id: p.id, title: `Fatura nº ${p.id} · ${p.trade_name}`, sub: `R$ ${Number(p.amount).toFixed(2).replace('.', ',')} · vence ${p.due_date.split('-').reverse().join('/')}`, status: p.status, href: '/master/pagamentos?id=' + p.id })) });
      const cr = await run(`SELECT r.id, r.amount, r.status, c.trade_name FROM credit_requests r JOIN companies c ON c.id=r.company_id
          WHERE r.id = $2 OR c.trade_name ILIKE $1 OR r.contact_name ILIKE $1 ORDER BY (r.id=$2) DESC NULLS LAST, r.id DESC LIMIT 5`, [like, num]);
      groups.push({ key: 'credit', label: 'Pedidos de crédito', items: cr.map((r) => ({ id: r.id, title: `Crédito nº ${r.id} · ${r.trade_name}`, sub: `R$ ${Number(r.amount).toFixed(2).replace('.', ',')}`, status: r.status, href: '/master/credito?id=' + r.id })) });
    }
    if (can('sales', 'finance')) {
      const rs = await run(`SELECT id, full_name, email, code, status, kind FROM resellers WHERE full_name ILIKE $1 OR email ILIKE $1 OR code ILIKE $1
          OR ($2 <> '' AND regexp_replace(COALESCE(document,''),'\\D','','g') LIKE '%'||$2||'%') ORDER BY full_name LIMIT 5`, [like, digits.length >= 4 ? digits : '']);
      groups.push({ key: 'resellers', label: 'Revendedores e contadores', items: rs.map((r) => ({ id: r.id, title: r.full_name, sub: `${r.kind === 'accountant' ? 'Contador' : 'Revendedor'} · ${r.email || ''} · código ${r.code}`, status: r.status, href: '/master/revendedores' })) });
    }
    if (can('support')) {
      const tk = await run(`SELECT t.id, t.subject, t.status, c.trade_name FROM support_tickets t JOIN companies c ON c.id=t.company_id
          WHERE t.id = $2 OR t.subject ILIKE $1 OR c.trade_name ILIKE $1 ORDER BY (t.id=$2) DESC NULLS LAST, t.updated_at DESC LIMIT 6`, [like, num]);
      groups.push({ key: 'tickets', label: 'Chamados', items: tk.map((t) => ({ id: t.id, title: `#${t.id} · ${t.subject}`, sub: t.trade_name, status: t.status, href: '/master/suporte?id=' + t.id })) });
    }
    if (can('sales')) {
      const ld = await run(`SELECT id, name, email, phone, company, status FROM leads WHERE name ILIKE $1 OR email ILIKE $1 OR company ILIKE $1 OR ($2 <> '' AND regexp_replace(COALESCE(phone,''),'\\D','','g') LIKE '%'||$2||'%') ORDER BY id DESC LIMIT 5`, [like, digits.length >= 4 ? digits : '']).catch(() => []);
      groups.push({ key: 'leads', label: 'Leads', items: ld.map((l) => ({ id: l.id, title: l.name || l.email, sub: [l.company, l.email, l.phone].filter(Boolean).join(' · '), status: l.status, href: '/master/leads' })) });
    }
    res.json({ q, groups: groups.filter((g) => g.items.length) });
  });

  // ================= A2 SAUDE DO CLIENTE =================
  router.get('/customer-health', async (_req, res) => {
    const rows = await health.list();
    const count = (l) => rows.filter((r) => r.level === l).length;
    const mrrOf = (r) => Number(r.price || 0) / ({ monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }[r.billing_cycle] || 1);
    res.json({ rows, summary: { total: rows.length, saudavel: count('saudavel'), atencao: count('atencao'), risco: count('risco'),
      mrr_at_risk: round2(rows.filter((r) => r.level === 'risco').reduce((t, r) => t + mrrOf(r), 0)),
      avg: rows.length ? Math.round(rows.reduce((t, r) => t + r.score, 0) / rows.length) : null } });
  });
  router.get('/companies/:id/health', async (req, res) => res.json(await health.forCompany(req.params.id)));
  router.post('/companies/:id/contacts', async (req, res) => {
    const d = parse(z.object({ channel: z.enum(['whatsapp', 'telefone', 'email', 'visita', 'outro']).default('whatsapp'), outcome: z.string().trim().max(60).optional().nullable(), note: z.string().trim().max(2000).optional().nullable() }), req.body);
    const c = (await db.query('SELECT id FROM companies WHERE id=$1', [req.params.id])).rows[0];
    if (!c) throw new HttpError(404, 'Empresa não encontrada');
    const r = (await db.query('INSERT INTO customer_contacts (company_id, user_id, channel, outcome, note) VALUES ($1,$2,$3,$4,$5) RETURNING *', [c.id, req.user.id, d.channel, d.outcome || null, d.note || null])).rows[0];
    await audit({ req, companyId: c.id, action: 'customer.contacted', entity: 'customer_contacts', entityId: r.id, data: { channel: d.channel, outcome: d.outcome } });
    res.status(201).json(r);
  });

  // ================= A3 LINHA DO TEMPO =================
  router.get('/companies/:id/timeline', async (req, res) => {
    const id = Number(req.params.id);
    const c = (await db.query('SELECT id, trade_name, created_at FROM companies WHERE id=$1', [id])).rows[0];
    if (!c) throw new HttpError(404, 'Empresa não encontrada');
    const ev = [];
    const add = (at, type, title, detail, href) => at && ev.push({ at, type, title, detail: detail || null, href: href || null });
    add(c.created_at, 'signup', 'Empresa cadastrada', null);
    const money = (v) => 'R$ ' + Number(v).toFixed(2).replace('.', ',');
    for (const p of (await db.query(`SELECT id, amount, status, kind, due_date, paid_at, created_at, method, gateway_ref FROM subscription_payments WHERE company_id=$1 ORDER BY id DESC LIMIT 120`, [id])).rows) {
      const label = p.kind === 'loan' ? 'Fatura de crédito' : p.kind === 'split' ? 'Parcela de fatura' : 'Fatura';
      add(p.created_at, 'invoice', `${label} nº ${p.id} gerada`, `${money(p.amount)} · vence ${ymd(p.due_date).split('-').reverse().join('/')}`, '/master/pagamentos?id=' + p.id);
      if (p.paid_at) add(p.paid_at, 'paid', `${label} nº ${p.id} paga`, `${money(p.amount)}${p.method ? ' · ' + p.method : ''}${p.gateway_ref ? '' : ' · baixa manual'}`, '/master/pagamentos?id=' + p.id);
      if (p.status === 'refunded') add(p.paid_at || p.created_at, 'refund', `Fatura nº ${p.id} estornada`, money(p.amount));
    }
    for (const t of (await db.query('SELECT id, subject, category, created_at, closed_at, first_response_at FROM support_tickets WHERE company_id=$1 ORDER BY id DESC LIMIT 60', [id])).rows) {
      add(t.created_at, 'ticket', `Chamado #${t.id} aberto`, t.subject, '/master/suporte?id=' + t.id);
      if (t.closed_at) add(t.closed_at, 'ticket_closed', `Chamado #${t.id} fechado`, t.subject, '/master/suporte?id=' + t.id);
    }
    const CR = { received: 'Pedido de crédito recebido', analyzing: 'Crédito em análise', sent_partner: 'Crédito enviado à instituição', offer: 'Proposta de crédito enviada', accepted: 'Proposta de crédito aceita', declined: 'Proposta de crédito recusada', contracted: 'Crédito contratado', rejected: 'Crédito não aprovado', cancelled: 'Pedido de crédito cancelado' };
    for (const r of (await db.query('SELECT id, amount, history, created_at FROM credit_requests WHERE company_id=$1', [id])).rows) {
      const h = Array.isArray(r.history) && r.history.length ? r.history : [{ status: 'received', at: r.created_at }];
      for (const x of h) add(x.at, 'credit', `${CR[x.status] || x.status} (nº ${r.id})`, x.message || money(r.amount), '/master/credito?id=' + r.id);
    }
    // Acessos agrupados por dia e pessoa
    for (const a of (await db.query(`SELECT u.name, (l.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS d, count(*)::int AS n, max(l.created_at) AS at
        FROM access_logs l JOIN users u ON u.id=l.user_id WHERE u.company_id=$1 AND l.success AND l.created_at > now() - interval '120 days' GROUP BY u.name, d ORDER BY d DESC LIMIT 60`, [id])).rows)
      add(a.at, 'login', `${a.name} entrou no sistema`, a.n > 1 ? `${a.n} acessos no dia` : null);
    for (const x of (await db.query(`SELECT cc.*, u.name FROM customer_contacts cc LEFT JOIN users u ON u.id=cc.user_id WHERE cc.company_id=$1 ORDER BY id DESC LIMIT 60`, [id])).rows)
      add(x.created_at, 'contact', `Contato por ${x.channel}${x.name ? ' · ' + x.name : ''}`, [x.outcome, x.note].filter(Boolean).join(' — '));
    for (const s of (await db.query('SELECT id, title, created_at FROM suggestions WHERE company_id=$1 ORDER BY id DESC LIMIT 30', [id])).rows)
      add(s.created_at, 'suggestion', 'Enviou uma sugestão', s.title, '/master/sugestoes');
    const SKIP = /^(customer\.contacted|ticket\.|credit\.|payment\.confirmed|suggestion\.)/;
    for (const a of (await db.query(`SELECT a.action, a.data, a.created_at, u.name, u.role FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE a.company_id=$1 ORDER BY a.id DESC LIMIT 200`, [id])).rows) {
      if (SKIP.test(a.action)) continue;
      add(a.created_at, 'audit', a.action, a.name ? `${a.name}${a.role === 'admin' ? ' (equipe ARCA)' : ''}` : null);
    }
    ev.sort((a, b) => new Date(b.at) - new Date(a.at));
    const type = req.query.type ? String(req.query.type).split(',') : null;
    res.json({ company: c.trade_name, events: (type ? ev.filter((e) => type.includes(e.type)) : ev).slice(0, 400) });
  });

  // ================= A4 ACOES EM MASSA =================
  router.post('/companies/bulk', async (req, res) => {
    const d = parse(z.object({
      ids: z.array(z.coerce.number().int().positive()).min(1, 'Selecione pelo menos um cliente').max(1000),
      action: z.enum(['message', 'coupon', 'postpone', 'business_type']), business_type: z.string().max(40).optional(),
      title: z.string().trim().min(3).max(120).optional(), body: z.string().trim().min(3).max(3000).optional(), email: z.boolean().optional(),
      code: z.string().trim().max(40).optional(), days: z.coerce.number().int().min(1).max(90).optional(), reason: z.string().trim().max(300).optional(),
    }), req.body);
    const ids = [...new Set(d.ids)];
    const cos = (await db.query('SELECT id, trade_name, owner_email FROM companies WHERE id = ANY($1) AND NOT is_demo', [ids])).rows;
    if (!cos.length) throw new HttpError(404, 'Nenhum cliente encontrado');
    const out = { companies: cos.length, done: 0, skipped: [] };
    if (d.action === 'business_type') {
      const { TYPES, applyBusinessType } = require('../lib/businessTypes');
      if (!TYPES[d.business_type]) throw new HttpError(400, 'Escolha o tipo de comércio');
      for (const c of cos) { await applyBusinessType(c.id, d.business_type); out.done++; }
    } else if (d.action === 'message') {
      if (!d.title || !d.body) throw new HttpError(400, 'Informe o título e a mensagem');
      for (const c of cos) {
        await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'message',$2,$3)", [c.id, d.title, d.body]);
        if (d.email && c.owner_email) await sendMail({ to: c.owner_email, subject: `[ARCA] ${d.title}`, text: `${d.body}\n\n— Equipe ARCA TROPICAL` }).catch(() => {});
        out.done++;
      }
    } else if (d.action === 'coupon') {
      needProfile(req, 'finance', 'sales');
      const cp = (await db.query('SELECT * FROM coupons WHERE upper(code)=upper($1)', [d.code || ''])).rows[0];
      if (!cp || !cp.active) throw new HttpError(404, 'Cupom não encontrado ou inativo');
      if (cp.valid_until && ymd(cp.valid_until) < localDay()) throw new HttpError(400, 'Cupom vencido');
      await db.tx(async (cl) => {
        for (const c of cos) {
          if (cp.max_uses != null && cp.used_count + out.done >= cp.max_uses) { out.skipped.push({ id: c.id, reason: 'limite de usos do cupom atingido' }); continue; }
          const s = (await cl.query("SELECT * FROM subscriptions WHERE company_id=$1 AND status NOT IN ('cancelled','ended')", [c.id])).rows[0];
          if (!s) { out.skipped.push({ id: c.id, reason: 'sem assinatura aberta' }); continue; }
          const disc = round2(Math.min(Number(s.price), cp.percent_off != null ? Number(s.price) * Number(cp.percent_off) / 100 : Number(cp.amount_off || 0)));
          await cl.query('UPDATE subscriptions SET coupon_id=$2, discount=$3, updated_at=now() WHERE id=$1', [s.id, cp.id, disc]);
          out.done++;
        }
        await cl.query('UPDATE coupons SET used_count=used_count+$2 WHERE id=$1', [cp.id, out.done]);
      });
    } else if (d.action === 'postpone') {
      needProfile(req, 'finance');
      if (!d.days) throw new HttpError(400, 'Informe quantos dias');
      await db.tx(async (cl) => {
        for (const c of cos) {
          const s = (await cl.query(`UPDATE subscriptions SET current_period_end = current_period_end + $2::int,
              status = CASE WHEN status IN ('overdue','expiring') AND current_period_end + $2::int >= CURRENT_DATE THEN 'active' ELSE status END, updated_at=now()
            WHERE company_id=$1 AND status NOT IN ('cancelled','ended') AND current_period_end IS NOT NULL RETURNING id`, [c.id, d.days])).rows[0];
          const p = await cl.query("UPDATE subscription_payments SET due_date = due_date + $2::int WHERE company_id=$1 AND status='pending'", [c.id, d.days]);
          if (!s && !p.rowCount) { out.skipped.push({ id: c.id, reason: 'nada para adiar' }); continue; }
          await cl.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'invoice',$2,$3)", [c.id, `Vencimento adiado em ${d.days} dia(s)`, d.reason || 'A equipe ARCA adiou o vencimento da sua assinatura.']);
          out.done++;
        }
      });
    }
    await audit({ req, action: 'companies.bulk_' + d.action, entity: 'companies', data: { ids: cos.map((c) => c.id), title: d.title, code: d.code, days: d.days, business_type: d.business_type, result: out } });
    res.json(out);
  });

  // ================= A5 PERFIS DA EQUIPE =================
  router.put('/users/:id/admin-profile', async (req, res) => {
    needProfile(req);
    const { profile } = parse(z.object({ profile: z.enum(Object.keys(PROFILES)) }), req.body);
    const u = (await db.query("SELECT id, admin_profile FROM users WHERE id=$1 AND role='admin'", [req.params.id])).rows[0];
    if (!u) throw new HttpError(404, 'Administrador não encontrado');
    if (u.admin_profile === 'full' && profile !== 'full') {
      const n = (await db.query("SELECT count(*)::int AS n FROM users WHERE role='admin' AND status='active' AND admin_profile='full'")).rows[0].n;
      if (n <= 1) throw new HttpError(400, 'É preciso manter pelo menos um administrador com acesso total');
    }
    await db.query('UPDATE users SET admin_profile=$2, updated_at=now() WHERE id=$1', [u.id, profile]);
    await audit({ req, action: 'user.admin_profile', entity: 'users', entityId: u.id, data: { from: u.admin_profile, to: profile } });
    res.json({ ok: true });
  });

  // ================= A6 PAINEL DO CREDITO =================
  router.get('/credit/dashboard', async (_req, res) => {
    const t = localDay();
    const reqs = (await db.query(`SELECT r.id, r.company_id, c.trade_name, r.amount, r.status, r.offer, r.contract, r.history, to_char(r.created_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS ym
      FROM credit_requests r JOIN companies c ON c.id=r.company_id`)).rows;
    const inst = (await db.query(`SELECT i.request_id, i.company_id, c.trade_name, i.amount, to_char(i.due_date,'YYYY-MM-DD') AS due, i.status,
        to_char(i.paid_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS paid_on FROM credit_installments i JOIN companies c ON c.id=i.company_id`)).rows;
    const reached = (r, st) => r.status === st || (r.history || []).some((h) => h.status === st);
    const funnel = [
      ['Pedidos recebidos', reqs.length],
      ['Em análise ou mais', reqs.filter((r) => r.status !== 'received' && r.status !== 'cancelled' || reached(r, 'analyzing')).length],
      ['Com proposta', reqs.filter((r) => r.offer || reached(r, 'offer')).length],
      ['Proposta aceita', reqs.filter((r) => reached(r, 'accepted') || r.status === 'contracted').length],
      ['Contratados', reqs.filter((r) => r.status === 'contracted').length],
    ];
    const contracted = reqs.filter((r) => r.status === 'contracted');
    const open = inst.filter((i) => i.status !== 'paid');
    const overdue = open.filter((i) => i.due < t);
    const age = (d) => Math.round((new Date(t + 'T12:00:00') - new Date(d + 'T12:00:00')) / 864e5);
    const buckets = [['1 a 15 dias', 1, 15], ['16 a 30 dias', 16, 30], ['31 a 60 dias', 31, 60], ['Mais de 60 dias', 61, 1e9]]
      .map(([l, a, b]) => { const l2 = overdue.filter((i) => age(i.due) >= a && age(i.due) <= b); return { label: l, count: l2.length, amount: round2(l2.reduce((s, i) => s + Number(i.amount), 0)) }; });
    const paid = inst.filter((i) => i.status === 'paid');
    const months = [];
    for (let k = 11; k >= 0; k--) { const d = new Date(); d.setDate(15); d.setMonth(d.getMonth() - k); months.push(d.toISOString().slice(0, 7)); }
    const byMonth = months.map((m) => ({ month: m,
      requested: round2(reqs.filter((r) => r.ym === m).reduce((s, r) => s + Number(r.amount), 0)),
      contracted: round2(contracted.filter((r) => (r.contract?.contracted_at || '').slice(0, 7) === m).reduce((s, r) => s + Number(r.contract?.amount || r.offer?.amount || r.amount), 0)),
      received: round2(paid.filter((i) => (i.paid_on || '').slice(0, 7) === m).reduce((s, i) => s + Number(i.amount), 0)) }));
    const late = {};
    for (const i of overdue) { const x = late[i.company_id] ||= { company_id: i.company_id, trade_name: i.trade_name, count: 0, amount: 0, oldest: i.due }; x.count++; x.amount = round2(x.amount + Number(i.amount)); if (i.due < x.oldest) x.oldest = i.due; }
    const sum = (l) => round2(l.reduce((s, i) => s + Number(i.amount), 0));
    res.json({
      funnel: funnel.map(([label, n]) => ({ label, n })),
      totals: { released: round2(contracted.reduce((s, r) => s + Number(r.contract?.amount || r.offer?.amount || r.amount), 0)), contracts: contracted.length,
        settled: contracted.filter((r) => r.contract?.settled_at).length, portfolio: sum(open), portfolio_count: open.length, overdue: sum(overdue), overdue_count: overdue.length,
        received: sum(paid), paid_late: paid.filter((i) => i.paid_on > i.due).length, paid_count: paid.length,
        default_rate: open.length ? round2(sum(overdue) / sum(open) * 100) : 0, conversion: reqs.length ? round2(contracted.length / reqs.length * 100) : 0,
        next30: sum(open.filter((i) => i.due >= t && age(i.due) >= -30)) },
      buckets, months: byMonth, late: Object.values(late).sort((a, b) => b.amount - a.amount).slice(0, 20),
    });
  });

  // ================= A7 CONCILIACAO FINANCEIRA =================
  async function reconciliation(month) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new HttpError(400, 'Mês inválido');
    const [y, m] = month.split('-').map(Number);
    const start = `${month}-01`, endD = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const sys = (await db.query(`SELECT sp.id, sp.company_id, c.trade_name, sp.amount, sp.status, sp.kind, sp.method, sp.gateway_ref, sp.gateway_status, to_char(sp.due_date,'YYYY-MM-DD') AS due_date,
        sp.paid_at, to_char(sp.paid_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS paid_on
      FROM subscription_payments sp JOIN companies c ON c.id=sp.company_id
      WHERE (sp.paid_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN $1 AND $2 OR (sp.mp_preference_id IS NOT NULL AND sp.status='pending' AND sp.due_date BETWEEN $1::date - 30 AND $2)
      ORDER BY sp.paid_at NULLS LAST, sp.id`, [start, endD])).rows;
    const mpSvc = require('../services/mercadopago');
    let mpList = null, mpError = null;
    try { mpList = await mpSvc.searchPayments(`${start}T00:00:00.000-03:00`, `${endD}T23:59:59.999-03:00`); } catch (e) { mpError = e.message; }
    const rows = [];
    const sysById = new Map(sys.map((s) => [s.id, s]));
    const seen = new Set();
    const fee = (p) => round2((p.fee_details || []).reduce((s, f) => s + Number(f.amount || 0), 0));
    if (mpList) {
      for (const p of mpList) {
        const ref = String(p.external_reference || ''); const mm = ref.match(/^sp:(\d+)$/);
        const base = { mp_id: p.id, mp_status: p.status, mp_amount: Number(p.transaction_amount), mp_fee: fee(p), mp_net: Number(p.transaction_details?.net_received_amount ?? p.transaction_amount) - 0, mp_date: (p.date_approved || p.date_created || '').slice(0, 10), mp_method: p.payment_type_id || p.payment_method_id };
        if (!mm) { if (p.status === 'approved') rows.push({ ...base, kind: 'mp_unknown', text: 'Recebido no Mercado Pago sem fatura do sistema (referência desconhecida)' }); continue; }
        const id = Number(mm[1]);
        let s = sysById.get(id);
        if (!s) s = (await db.query(`SELECT sp.id, sp.company_id, c.trade_name, sp.amount, sp.status, sp.kind, sp.method, sp.gateway_ref, to_char(sp.due_date,'YYYY-MM-DD') AS due_date, to_char(sp.paid_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS paid_on
            FROM subscription_payments sp JOIN companies c ON c.id=sp.company_id WHERE sp.id=$1`, [id])).rows[0];
        seen.add(id);
        const sb = s ? { id: s.id, company_id: s.company_id, trade_name: s.trade_name, amount: Number(s.amount), status: s.status, due_date: s.due_date, paid_on: s.paid_on, gateway_ref: s.gateway_ref } : { id };
        if (!s) { if (p.status === 'approved') rows.push({ ...base, ...sb, kind: 'mp_unknown', text: `Recebido no Mercado Pago para a fatura nº ${id}, que não existe no sistema` }); continue; }
        if (p.status === 'approved') {
          if (s.status !== 'confirmed') rows.push({ ...base, ...sb, kind: 'mp_paid_open', text: 'Pago no Mercado Pago, mas a fatura está em aberto no sistema', fixable: true });
          else if (s.gateway_ref && s.gateway_ref !== 'mp:' + p.id) rows.push({ ...base, ...sb, kind: 'duplicate', text: `Pagamento em duplicidade: a fatura já foi baixada por outro pagamento (${s.gateway_ref})` });
          else if (Math.abs(Number(p.transaction_amount) - Number(s.amount)) > 0.009) rows.push({ ...base, ...sb, kind: 'amount_diff', text: `Valor diferente: Mercado Pago R$ ${Number(p.transaction_amount).toFixed(2)} × fatura R$ ${Number(s.amount).toFixed(2)}` });
          else rows.push({ ...base, ...sb, kind: 'ok', text: 'Conferido' });
        } else if (['refunded', 'charged_back'].includes(p.status) && s.status === 'confirmed') rows.push({ ...base, ...sb, kind: 'refund_open', text: p.status === 'charged_back' ? 'Contestado (chargeback) no Mercado Pago, mas a fatura continua paga no sistema' : 'Estornado no Mercado Pago, mas a fatura continua paga no sistema', fixable: true });
      }
    }
    for (const s of sys) {
      if (seen.has(s.id) || s.status !== 'confirmed' || !s.paid_on || s.paid_on < start || s.paid_on > endD) continue;
      const sb = { id: s.id, company_id: s.company_id, trade_name: s.trade_name, amount: Number(s.amount), status: s.status, due_date: s.due_date, paid_on: s.paid_on, gateway_ref: s.gateway_ref, method: s.method };
      if (!s.gateway_ref) rows.push({ ...sb, kind: 'manual', text: 'Baixa manual (sem pagamento no Mercado Pago): confira o comprovante' });
      else if (String(s.gateway_ref).startsWith('mp:') && mpList) rows.push({ ...sb, kind: 'mp_missing', text: 'Fatura baixada pelo Mercado Pago, mas o pagamento não aparece no período' });
      else rows.push({ ...sb, kind: 'ok_system', text: 'Baixa registrada no sistema' });
    }
    const ORDER = { mp_paid_open: 0, refund_open: 1, duplicate: 2, amount_diff: 3, mp_unknown: 4, mp_missing: 5, manual: 6, ok: 7, ok_system: 8 };
    rows.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || String(a.mp_date || a.paid_on).localeCompare(String(b.mp_date || b.paid_on)));
    const approved = (mpList || []).filter((p) => p.status === 'approved');
    const confirmed = sys.filter((s) => s.status === 'confirmed' && s.paid_on >= start && s.paid_on <= endD);
    return {
      month, start, end: endD, mp_enabled: mpList != null, mp_error: mpError, rows,
      totals: {
        system_received: round2(confirmed.reduce((t, s) => t + Number(s.amount), 0)), system_count: confirmed.length,
        system_manual: round2(confirmed.filter((s) => !s.gateway_ref).reduce((t, s) => t + Number(s.amount), 0)),
        mp_received: round2(approved.reduce((t, p) => t + Number(p.transaction_amount), 0)), mp_count: approved.length,
        mp_fees: round2(approved.reduce((t, p) => t + fee(p), 0)),
        mp_net: round2(approved.reduce((t, p) => t + Number(p.transaction_details?.net_received_amount ?? p.transaction_amount), 0)),
        issues: rows.filter((r) => !['ok', 'ok_system'].includes(r.kind)).length,
      },
    };
  }
  router.get('/reconciliation', async (req, res) => res.json(await reconciliation(String(req.query.month || localDay().slice(0, 7)))));
  router.post('/reconciliation/fix', async (req, res) => {
    const { mp_id } = parse(z.object({ mp_id: z.coerce.number().int().positive() }), req.body);
    const mpSvc = require('../services/mercadopago');
    if (!mpSvc.enabled()) throw new HttpError(400, 'Mercado Pago não configurado');
    const list = await mpSvc.searchPayments(new Date(Date.now() - 400 * 864e5).toISOString(), new Date().toISOString());
    const p = (list || []).find((x) => Number(x.id) === mp_id);
    if (!p) throw new HttpError(404, 'Pagamento não encontrado no Mercado Pago');
    const r = await mpSvc.applyMpPayment(p, req);
    await audit({ req, action: 'reconciliation.applied', entity: 'subscription_payments', data: { mp_id, result: r } });
    res.json(r);
  });
  router.get('/reconciliation.xlsx', async (req, res) => {
    const r = await reconciliation(String(req.query.month || localDay().slice(0, 7)));
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook(); wb.creator = 'ARCA TROPICAL';
    const ws = wb.addWorksheet('Conciliação');
    ws.addRow([`Conciliação financeira · ${r.month.split('-').reverse().join('/')}`]).font = { bold: true, size: 14 };
    ws.addRow([]);
    ws.addRow(['Recebido no sistema', r.totals.system_received, `${r.totals.system_count} fatura(s)`]);
    ws.addRow(['  dos quais baixa manual', r.totals.system_manual]);
    if (r.mp_enabled) { ws.addRow(['Recebido no Mercado Pago (bruto)', r.totals.mp_received, `${r.totals.mp_count} pagamento(s)`]); ws.addRow(['Tarifas do Mercado Pago', r.totals.mp_fees]); ws.addRow(['Líquido Mercado Pago', r.totals.mp_net]); }
    ws.addRow(['Divergências', r.totals.issues]);
    ws.addRow([]);
    const h = ws.addRow(['Situação', 'Fatura', 'Cliente', 'Valor fatura', 'Status fatura', 'Vencimento', 'Pago em (sistema)', 'ID Mercado Pago', 'Status MP', 'Valor MP', 'Tarifa MP', 'Líquido MP', 'Data MP', 'Forma']);
    h.font = { bold: true }; h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EE' } };
    for (const x of r.rows) ws.addRow([x.text, x.id || '', x.trade_name || '', x.amount ?? '', x.status || '', x.due_date || '', x.paid_on || '', x.mp_id || '', x.mp_status || '', x.mp_amount ?? '', x.mp_fee ?? '', x.mp_net ?? '', x.mp_date || '', x.mp_method || x.method || '']);
    ws.columns.forEach((c, i) => { c.width = [58, 9, 30, 13, 12, 12, 14, 16, 12, 12, 11, 12, 12, 14][i] || 12; });
    [4, 10, 11, 12].forEach((n) => { ws.getColumn(n).numFmt = '"R$" #,##0.00'; });
    ws.getColumn(2).numFmt = '"R$" #,##0.00';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="conciliacao-${r.month}.xlsx"`);
    await wb.xlsx.write(res); res.end();
  });

  // ================= A8 CHAMADOS: RESPOSTAS PRONTAS E PRAZO =================
  router.get('/support-canned', async (_req, res) => res.json((await db.query('SELECT * FROM support_canned ORDER BY uses DESC, title')).rows));
  const cannedSchema = z.object({ title: z.string().trim().min(2).max(80), body: z.string().trim().min(3).max(3000), category: z.string().trim().max(30).optional().nullable() });
  router.post('/support-canned', async (req, res) => {
    const d = parse(cannedSchema, req.body);
    res.status(201).json((await db.query('INSERT INTO support_canned (title, body, category, created_by) VALUES ($1,$2,$3,$4) RETURNING *', [d.title, d.body, d.category || null, req.user.id])).rows[0]);
  });
  router.put('/support-canned/:id', async (req, res) => {
    const d = parse(cannedSchema, req.body);
    const r = (await db.query('UPDATE support_canned SET title=$2, body=$3, category=$4 WHERE id=$1 RETURNING *', [req.params.id, d.title, d.body, d.category || null])).rows[0];
    if (!r) throw new HttpError(404, 'Resposta não encontrada'); res.json(r);
  });
  router.delete('/support-canned/:id', async (req, res) => { await db.query('DELETE FROM support_canned WHERE id=$1', [req.params.id]); res.json({ ok: true }); });
  router.post('/support-canned/:id/used', async (req, res) => { await db.query('UPDATE support_canned SET uses=uses+1 WHERE id=$1', [req.params.id]); res.json({ ok: true }); });
  router.get('/support-sla', async (_req, res) => res.json(await slaHours()));
  router.put('/support-sla', async (req, res) => {
    const h = z.coerce.number().min(0.5).max(720);
    const d = parse(z.object({ urgente: h, alta: h, normal: h, baixa: h }), req.body);
    await db.query(`INSERT INTO system_settings (key, value) VALUES ('support_sla',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(d)]);
    await db.query(`UPDATE support_tickets SET due_at = created_at + make_interval(secs => ($1::jsonb->>priority)::numeric * 3600), sla_alerted_at=NULL WHERE status IN ('open','waiting') AND first_response_at IS NULL`, [JSON.stringify(d)]);
    await audit({ req, action: 'settings.updated', entity: 'system_settings', entityId: 'support_sla', data: d });
    res.json(d);
  });
  router.get('/support-stats', async (_req, res) => {
    const r = (await db.query(`SELECT
        count(*) FILTER (WHERE status IN ('open') AND due_at < now())::int AS late_now,
        count(*) FILTER (WHERE status IN ('open') AND due_at >= now() AND due_at < now() + interval '2 hours')::int AS due_soon,
        count(*) FILTER (WHERE status <> 'closed')::int AS open_total,
        round(avg(EXTRACT(EPOCH FROM first_response_at - created_at)/3600) FILTER (WHERE first_response_at IS NOT NULL AND created_at > now() - interval '30 days')::numeric, 1) AS avg_first_h,
        round(100.0 * count(*) FILTER (WHERE first_response_at IS NOT NULL AND first_response_at <= due_at AND created_at > now() - interval '30 days')
          / NULLIF(count(*) FILTER (WHERE first_response_at IS NOT NULL AND created_at > now() - interval '30 days'),0), 0) AS within_sla_pct
      FROM support_tickets`)).rows[0];
    res.json({ ...r, avg_first_h: r.avg_first_h != null ? Number(r.avg_first_h) : null, within_sla_pct: r.within_sla_pct != null ? Number(r.within_sla_pct) : null });
  });
  router.post('/tickets/:id/assign', async (req, res) => {
    const { user_id } = parse(z.object({ user_id: z.coerce.number().int().positive().nullable() }), req.body);
    if (user_id && !(await db.query("SELECT 1 FROM users WHERE id=$1 AND role='admin' AND status='active'", [user_id])).rowCount) throw new HttpError(400, 'Responsável inválido');
    const r = await db.query('UPDATE support_tickets SET assigned_to=$2, updated_at=now() WHERE id=$1', [req.params.id, user_id]);
    if (!r.rowCount) throw new HttpError(404, 'Chamado não encontrado');
    res.json({ ok: true });
  });
  router.get('/team', async (_req, res) => res.json((await db.query("SELECT id, name, admin_profile FROM users WHERE role='admin' AND status='active' ORDER BY name")).rows));

  // ================= SITE: BLOG, DEPOIMENTOS E AVISO DE STATUS =================
  const postSchema = z.object({ slug: z.string().trim().regex(/^[a-z0-9-]{3,120}$/, 'Endereço só com letras minúsculas, números e hífen').optional(), title: z.string().trim().min(5).max(140), summary: z.string().trim().min(10).max(300), body: z.string().trim().min(50).max(30000), category: z.string().trim().min(2).max(40).default('Gestão'), published: z.boolean().default(true) });
  const slugOf = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
  router.get('/blog-posts', async (_req, res) => res.json((await db.query('SELECT * FROM blog_posts ORDER BY published_at DESC')).rows));
  router.post('/blog-posts', async (req, res) => {
    const d = parse(postSchema, req.body);
    const r = (await db.query('INSERT INTO blog_posts (slug, title, summary, body, category, published, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [d.slug || slugOf(d.title), d.title, d.summary, d.body, d.category, d.published, req.user.id])
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe um artigo com esse endereço'); throw e; })).rows[0];
    await audit({ req, action: 'blog.created', entity: 'blog_posts', entityId: r.id }); res.status(201).json(r);
  });
  router.put('/blog-posts/:id', async (req, res) => {
    const d = parse(postSchema, req.body);
    const r = (await db.query('UPDATE blog_posts SET slug=COALESCE($2, slug), title=$3, summary=$4, body=$5, category=$6, published=$7, updated_at=now() WHERE id=$1 RETURNING *', [req.params.id, d.slug || null, d.title, d.summary, d.body, d.category, d.published])
      .catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Já existe um artigo com esse endereço'); throw e; })).rows[0];
    if (!r) throw new HttpError(404, 'Artigo não encontrado'); res.json(r);
  });
  router.delete('/blog-posts/:id', async (req, res) => { await db.query('DELETE FROM blog_posts WHERE id=$1', [req.params.id]); await audit({ req, action: 'blog.deleted', entity: 'blog_posts', entityId: req.params.id }); res.json({ ok: true }); });
  router.get('/testimonials', async (_req, res) => res.json((await db.query('SELECT t.*, c.trade_name AS company FROM testimonials t LEFT JOIN companies c ON c.id=t.company_id ORDER BY (t.status=$1) DESC, t.id DESC', ['pending'])).rows));
  router.post('/testimonials/:id/status', async (req, res) => {
    const { status } = parse(z.object({ status: z.enum(['pending', 'approved', 'hidden']) }), req.body);
    const t = (await db.query('SELECT consent FROM testimonials WHERE id=$1', [req.params.id])).rows[0];
    if (!t) throw new HttpError(404, 'Depoimento não encontrado');
    if (status === 'approved' && !t.consent) throw new HttpError(400, 'O cliente não autorizou publicar este depoimento');
    await db.query('UPDATE testimonials SET status=$2, approved_at=CASE WHEN $2=$3 THEN now() ELSE approved_at END WHERE id=$1', [req.params.id, status, 'approved']);
    await audit({ req, action: 'testimonial.' + status, entity: 'testimonials', entityId: req.params.id }); res.json({ ok: true });
  });
  router.get('/status-notice', async (_req, res) => res.json((await db.query("SELECT value FROM system_settings WHERE key='status_notice'")).rows[0]?.value || {}));
  router.put('/status-notice', async (req, res) => {
    const d = parse(z.object({ active: z.boolean(), level: z.enum(['info', 'warning']), message: z.string().trim().max(500), until: z.string().datetime({ offset: true }).optional().nullable().or(z.literal('')) }), req.body);
    if (d.active && !d.message) throw new HttpError(400, 'Escreva a mensagem do aviso');
    await db.query("INSERT INTO system_settings (key, value) VALUES ('status_notice',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify({ ...d, until: d.until || null })]);
    await audit({ req, action: 'settings.updated', entity: 'system_settings', entityId: 'status_notice', data: d }); res.json({ ok: true });
  });

  // ================= A9 NOVIDADES =================
  router.get('/changelog', async (_req, res) => res.json((await db.query('SELECT ch.*, u.name AS author FROM changelog ch LEFT JOIN users u ON u.id=ch.created_by ORDER BY published_at DESC LIMIT 300')).rows));
  const chSchema = z.object({ title: z.string().trim().min(3).max(140), body: z.string().trim().min(3).max(4000), area: z.string().trim().max(30).optional().nullable(), notify: z.boolean().default(true) });
  router.post('/changelog', async (req, res) => {
    const d = parse(chSchema, req.body);
    const r = await publishChangelog({ title: d.title, body: d.body, area: d.area, userId: req.user.id, notify: d.notify });
    await audit({ req, action: 'changelog.published', entity: 'changelog', entityId: r.id });
    res.status(201).json(r);
  });
  router.put('/changelog/:id', async (req, res) => {
    const d = parse(chSchema, req.body);
    const r = (await db.query('UPDATE changelog SET title=$2, body=$3, area=$4 WHERE id=$1 RETURNING *', [req.params.id, d.title, d.body, d.area || null])).rows[0];
    if (!r) throw new HttpError(404, 'Novidade não encontrada'); res.json(r);
  });
  router.delete('/changelog/:id', async (req, res) => { await db.query('DELETE FROM changelog WHERE id=$1', [req.params.id]); res.json({ ok: true }); });
};

/** Publica uma novidade e avisa todas as lojas ativas (sino do painel). Idempotente por sugestao. */
async function publishChangelog({ title, body, area, suggestionId = null, votes = 0, userId = null, notify = true }) {
  const r = (await db.query(`INSERT INTO changelog (title, body, area, suggestion_id, votes, created_by) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (suggestion_id) WHERE suggestion_id IS NOT NULL DO NOTHING RETURNING *`, [title, body, area || null, suggestionId, votes, userId])).rows[0];
  if (r && notify) {
    await db.query(`INSERT INTO notifications (company_id, kind, title, body)
      SELECT c.id, 'changelog', $1, $2 FROM companies c WHERE NOT c.is_demo AND c.status = 'active'`, [`✨ Novidade: ${title}`, body.slice(0, 300)]);
  }
  return r || null;
}

/** Chamados que passaram do prazo de primeira resposta: avisa a equipe uma vez. */
async function slaCheck() {
  const late = (await db.query(`UPDATE support_tickets t SET sla_alerted_at=now() FROM companies c
    WHERE c.id=t.company_id AND t.status='open' AND t.first_response_at IS NULL AND t.due_at < now() AND t.sla_alerted_at IS NULL
    RETURNING t.id, t.subject, t.priority, c.trade_name`)).rows;
  for (const t of late) await db.query("INSERT INTO notifications (kind, title, body) VALUES ('sla', $1, $2)", [`Chamado #${t.id} passou do prazo`, `${t.trade_name} · ${t.subject} (prioridade ${t.priority})`]);
  return late.length;
}

module.exports.publishChangelog = publishChangelog;
module.exports.slaCheck = slaCheck;
module.exports.slaHours = slaHours;
