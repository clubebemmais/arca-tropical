// NFS-e das mensalidades do sistema (o ARCA emite para os lojistas) por um emissor contratado: Focus NFe.
// Fica desligada ate o administrador informar o token e os dados da prefeitura. Nada e emitido sem isso.
const db = require('../db');
const sec = require('../lib/security');
const { round2 } = require('../lib/http');

const BASE = (env) => process.env.FOCUS_NFSE_URL || (env === 'producao' ? 'https://api.focusnfe.com.br' : 'https://homologacao.focusnfe.com.br');
const digits = (s) => String(s || '').replace(/\D/g, '');

async function settings() {
  const rows = (await db.query("SELECT key, value FROM system_settings WHERE key IN ('nfse','nfse_token')")).rows;
  const v = rows.find((r) => r.key === 'nfse')?.value || {};
  const t = rows.find((r) => r.key === 'nfse_token')?.value;
  return { ...v, token: t?.enc ? sec.decrypt(t.enc) : null };
}
function ready(s) {
  const miss = [];
  if (!s.token) miss.push('token do emissor');
  if (digits(s.cnpj).length !== 14) miss.push('CNPJ do prestador');
  if (!s.inscricao_municipal) miss.push('inscrição municipal');
  if (!/^\d{7}$/.test(String(s.codigo_municipio || ''))) miss.push('código IBGE do município');
  if (!s.item_lista_servico) miss.push('item da lista de serviço');
  if (!(Number(s.aliquota) >= 0)) miss.push('alíquota do ISS');
  return miss;
}

async function call(s, method, path, body) {
  let r;
  try {
    r = await fetch(BASE(s.environment) + path, { method, headers: { Authorization: 'Basic ' + Buffer.from(s.token + ':').toString('base64'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { return { ok: false, status: 0, data: { mensagem: 'Sem conexão com o emissor: ' + e.message } }; }
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
}

function payload(s, inv, co, plan, reference) {
  const doc = digits(co.cnpj);
  return {
    data_emissao: new Date().toISOString(),
    prestador: { cnpj: digits(s.cnpj), inscricao_municipal: s.inscricao_municipal, codigo_municipio: s.codigo_municipio },
    tomador: {
      ...(doc.length === 14 ? { cnpj: doc } : doc.length === 11 ? { cpf: doc } : {}),
      razao_social: co.legal_name, email: co.owner_email || co.email || undefined,
      endereco: co.street ? { logradouro: co.street, numero: co.number || 'S/N', bairro: co.district || undefined, ...(co.ibge_code ? { codigo_municipio: co.ibge_code } : {}), uf: co.state || undefined, cep: digits(co.zip) || undefined } : undefined,
    },
    servico: {
      aliquota: Number(s.aliquota), iss_retido: false, item_lista_servico: s.item_lista_servico, ...(s.codigo_tributario_municipio ? { codigo_tributario_municipio: s.codigo_tributario_municipio } : {}),
      discriminacao: String(s.discriminacao || 'Licença de uso de software – {plano} – {referencia}').replace(/\{plano\}/g, plan || 'plano').replace(/\{referencia\}/g, reference).replace(/\{cliente\}/g, co.trade_name).slice(0, 2000),
      valor_servicos: round2(inv.amount),
    },
  };
}

const STATUS = (st) => (st === 'autorizado' ? 'authorized' : st === 'cancelado' ? 'cancelled' : st === 'erro_autorizacao' ? 'error' : 'processing');
async function apply(inv, data, s) {
  const st = STATUS(data.status);
  const err = st === 'error' ? (data.erros || []).map((e) => e.mensagem).join('; ') || data.mensagem || 'Erro na prefeitura' : null;
  const abs = (u) => (u && !/^https?:/.test(u) ? BASE(s.environment) + u : u || null);
  return (await db.query(`UPDATE platform_invoices SET status=$2, number=COALESCE($3, number), verification_code=COALESCE($4, verification_code), pdf_url=COALESCE($5, pdf_url), xml_url=COALESCE($6, xml_url), error=$7, updated_at=now() WHERE id=$1 RETURNING *`,
    [inv.id, st, data.numero || null, data.codigo_verificacao || null, abs(data.url || data.url_danfse), abs(data.caminho_xml_nota_fiscal), err])).rows[0];
}

/** Envia (ou reenvia) uma nota. */
async function emit(inv, s) {
  s = s || await settings();
  const co = (await db.query('SELECT * FROM companies WHERE id=$1', [inv.company_id])).rows[0];
  const p = (await db.query(`SELECT sp.due_date::text AS due, pl.name AS plan FROM subscription_payments sp JOIN subscriptions su ON su.id=sp.subscription_id JOIN plans pl ON pl.id=su.plan_id WHERE sp.id=$1`, [inv.subscription_payment_id])).rows[0];
  const reference = p?.due ? p.due.slice(0, 7).split('-').reverse().join('/') : '';
  await db.query('UPDATE platform_invoices SET attempts=attempts+1, updated_at=now() WHERE id=$1', [inv.id]);
  const r = await call(s, 'POST', `/v2/nfse?ref=${encodeURIComponent(inv.ref)}`, payload(s, inv, co, p?.plan, reference));
  if (!r.ok && r.status !== 422) return (await db.query("UPDATE platform_invoices SET status='error', error=$2, updated_at=now() WHERE id=$1 RETURNING *", [inv.id, r.data.mensagem || `Emissor respondeu HTTP ${r.status}`])).rows[0];
  if (r.status === 422 && r.data.codigo !== 'already_processed') return (await db.query("UPDATE platform_invoices SET status='error', error=$2, updated_at=now() WHERE id=$1 RETURNING *", [inv.id, r.data.mensagem || 'Dados recusados pelo emissor'])).rows[0];
  return apply(inv, { status: 'processando_autorizacao', ...r.data }, s);
}
async function refresh(inv, s) {
  s = s || await settings();
  const r = await call(s, 'GET', `/v2/nfse/${encodeURIComponent(inv.ref)}`);
  if (!r.ok) return inv;
  return apply(inv, r.data, s);
}
async function cancel(inv, reason) {
  const s = await settings();
  const r = await call(s, 'DELETE', `/v2/nfse/${encodeURIComponent(inv.ref)}`, { justificativa: reason });
  if (!r.ok) throw new Error(r.data.mensagem || `Emissor respondeu HTTP ${r.status}`);
  return apply(inv, { status: r.data.status === 'cancelado' ? 'cancelado' : 'processando_autorizacao', ...r.data }, s);
}

/** Rotina: cria as notas dos pagamentos confirmados desde que a emissao foi ligada e acompanha as que estao na prefeitura. */
async function run() {
  const s = await settings();
  if (!s.enabled || ready(s).length || !s.enabled_at) return { created: 0, sent: 0 };
  const pays = (await db.query(`SELECT sp.id, sp.company_id, round(COALESCE(sp.commission_base, sp.amount), 2) AS amount FROM subscription_payments sp
    WHERE sp.status='confirmed' AND sp.paid_at >= $1 AND sp.kind IN ('subscription','split') AND COALESCE(sp.commission_base, sp.amount) > 0
      AND NOT EXISTS (SELECT 1 FROM platform_invoices pi WHERE pi.subscription_payment_id=sp.id) ORDER BY sp.id LIMIT 30`, [s.enabled_at])).rows;
  let created = 0, sent = 0;
  for (const p of pays) {
    const inv = (await db.query(`INSERT INTO platform_invoices (subscription_payment_id, company_id, ref, amount, environment) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *`,
      [p.id, p.company_id, `arca-${s.environment === 'producao' ? 'p' : 'h'}-${p.id}`, p.amount, s.environment])).rows[0];
    if (!inv) continue;
    created++; await emit(inv, s); sent++;
  }
  for (const inv of (await db.query("SELECT * FROM platform_invoices WHERE status='processing' AND updated_at < now() - interval '1 minute' ORDER BY id LIMIT 30")).rows) await refresh(inv, s);
  return { created, sent };
}

module.exports = { settings, ready, emit, refresh, cancel, run, payload };
