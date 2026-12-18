// Emissao de NFC-e por um emissor de notas contratado pela loja (hoje: Focus NFe, API v2).
// O token do emissor fica criptografado no banco. Em homologacao as notas nao tem valor fiscal (teste).
const crypto = require('crypto');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError } = require('../lib/http');
const storeSettings = require('../lib/storeSettings');

const PROVIDERS = { focusnfe: { name: 'Focus NFe', site: 'https://focusnfe.com.br' } };
const BASE = {
  focusnfe: (env) => process.env.FOCUS_API_URL || (env === 'producao' ? 'https://api.focusnfe.com.br' : 'https://homologacao.focusnfe.com.br'),
};
// Formas de pagamento da NFC-e (tabela da SEFAZ)
const TPAG = { cash: '01', credit: '03', debit: '04', store_credit: '05', pix: '17', transfer: '18' };
const dig = (s) => String(s || '').replace(/\D/g, '');
const money = (v) => Number(v).toFixed(2);

async function call(provider, env, token, method, path, body) {
  if (provider !== 'focusnfe') throw new HttpError(400, 'Emissor de notas não suportado');
  let res;
  try {
    res = await fetch(BASE.focusnfe(env) + path, { method, headers: { Authorization: 'Basic ' + Buffer.from(token + ':').toString('base64'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw new HttpError(502, 'Não foi possível falar com o emissor de notas: ' + e.message); }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function testToken(provider, env, token) {
  const r = await call(provider, env, token, 'GET', '/v2/nfce/arca-teste-de-conexao');
  if (r.status === 401 || r.status === 403) throw new HttpError(400, 'O emissor recusou o token. Confira se copiou o token certo para o ambiente escolhido.');
  if (r.status >= 500) throw new HttpError(502, 'O emissor de notas está fora do ar. Tente de novo em alguns minutos.');
  return true;
}

async function creds(companyId) {
  const s = await storeSettings.get(companyId);
  const enc = (await db.query('SELECT fiscal_token_enc FROM companies WHERE id=$1', [companyId])).rows[0]?.fiscal_token_enc;
  if (!s.fiscal.provider || !enc) throw new HttpError(400, 'Configure o emissor de notas em Nota fiscal antes de emitir.', { code: 'FISCAL_NOT_CONFIGURED' });
  return { provider: s.fiscal.provider, env: s.fiscal.environment, token: sec.decrypt(enc), s };
}

function readResult(data) {
  const st = String(data.status || '');
  const status = st === 'autorizado' ? 'authorized' : st === 'cancelado' ? 'cancelled' : st === 'processando_autorizacao' ? 'processing' : ['erro_autorizacao', 'denegado'].includes(st) ? 'rejected' : 'error';
  const msg = data.mensagem_sefaz || data.mensagem || (Array.isArray(data.erros) ? data.erros.map((e) => e.mensagem).join('; ') : '') || st || 'Resposta inesperada do emissor';
  return { status, msg };
}

/** Monta e envia a NFC-e de uma venda concluida. */
async function emitNfce(companyId, saleId, userId) {
  const { provider, env, token, s } = await creds(companyId);
  const sale = (await db.query(`SELECT s.*, c.name AS customer_name, c.document AS customer_doc FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=$1 AND s.company_id=$2`, [saleId, companyId])).rows[0];
  if (!sale) throw new HttpError(404, 'Venda não encontrada');
  if (sale.status !== 'completed') throw new HttpError(400, 'Só é possível emitir nota de venda concluída');
  const done = (await db.query("SELECT 1 FROM fiscal_documents WHERE sale_id=$1 AND status IN ('authorized','processing')", [saleId])).rowCount;
  if (done) throw new HttpError(409, 'Esta venda já tem nota emitida ou em processamento');
  const co = (await db.query('SELECT cnpj, tax_regime FROM companies WHERE id=$1', [companyId])).rows[0];
  if (dig(co.cnpj).length !== 14) throw new HttpError(400, 'Cadastre o CNPJ da empresa em Nota fiscal');
  const items = (await db.query(`SELECT i.*, p.name, p.ncm, p.unit, p.sku, p.barcode FROM sale_items i JOIN products p ON p.id=i.product_id WHERE i.sale_id=$1 ORDER BY i.id`, [saleId])).rows;
  const noNcm = items.filter((i) => dig(i.ncm).length !== 8);
  if (noNcm.length) throw new HttpError(400, `Produto(s) sem NCM válido: ${noNcm.map((i) => i.name).slice(0, 5).join(', ')}. Cadastre o NCM no produto.`);
  const pays = (await db.query('SELECT method, sum(amount) AS amount FROM payments WHERE sale_id=$1 GROUP BY method', [saleId])).rows;
  // Desconto geral da venda rateado entre os itens
  const gross = items.reduce((t, i) => t + Number(i.unit_price) * Number(i.quantity), 0);
  const saleDisc = Math.max(0, Math.round((gross - Number(sale.total)) * 100) / 100);
  let left = saleDisc;
  const nf = items.map((i, k) => {
    const bruto = Math.round(Number(i.unit_price) * Number(i.quantity) * 100) / 100;
    const desc = k === items.length - 1 ? left : Math.round(saleDisc * (bruto / (gross || 1)) * 100) / 100;
    left = Math.round((left - desc) * 100) / 100;
    return {
      numero_item: String(k + 1), codigo_produto: i.sku || String(i.product_id), descricao: String(i.name).slice(0, 120), codigo_ncm: dig(i.ncm),
      codigo_barras_comercial: /^\d{8,14}$/.test(i.barcode || '') ? i.barcode : 'SEM GTIN', codigo_barras_tributavel: /^\d{8,14}$/.test(i.barcode || '') ? i.barcode : 'SEM GTIN',
      cfop: s.fiscal.default_cfop || '5102', unidade_comercial: (i.unit || 'UN').slice(0, 6), unidade_tributavel: (i.unit || 'UN').slice(0, 6),
      quantidade_comercial: Number(i.quantity).toFixed(4), quantidade_tributavel: Number(i.quantity).toFixed(4),
      valor_unitario_comercial: Number(i.unit_price).toFixed(4), valor_unitario_tributavel: Number(i.unit_price).toFixed(4), valor_bruto: money(bruto),
      ...(desc > 0 ? { valor_desconto: money(desc) } : {}), icms_origem: '0', icms_situacao_tributaria: s.fiscal.icms_csosn || '102', pis_situacao_tributaria: '07', cofins_situacao_tributaria: '07',
    };
  });
  const ref = `arca-${companyId}-${saleId}-${crypto.randomBytes(3).toString('hex')}`;
  const doc = dig(sale.customer_doc);
  const payload = {
    cnpj_emitente: dig(co.cnpj), data_emissao: new Date().toISOString(), natureza_operacao: 'VENDA AO CONSUMIDOR', tipo_documento: '1', presenca_comprador: '1',
    modalidade_frete: '9', local_destino: '1', consumidor_final: '1', indicador_inscricao_estadual_destinatario: '9',
    ...(doc.length === 11 ? { cpf_destinatario: doc, nome_destinatario: sale.customer_name } : doc.length === 14 ? { cnpj_destinatario: doc, nome_destinatario: sale.customer_name } : {}),
    items: nf,
    formas_pagamento: (pays.length ? pays : [{ method: 'cash', amount: sale.total }]).map((p) => ({ forma_pagamento: TPAG[p.method] || '99', valor_pagamento: money(p.amount) })),
    ...(Number(sale.change) > 0 ? { valor_troco: money(sale.change) } : {}),
  };
  const row = (await db.query(`INSERT INTO fiscal_documents (company_id, sale_id, provider, environment, ref, status, created_by) VALUES ($1,$2,$3,$4,$5,'processing',$6) RETURNING id`, [companyId, saleId, provider, env, ref, userId])).rows[0];
  const r = await call(provider, env, token, 'POST', `/v2/nfce?ref=${encodeURIComponent(ref)}`, payload);
  return save(row.id, provider, env, r);
}

async function save(id, provider, env, r) {
  const { status, msg } = r.status === 401 ? { status: 'error', msg: 'Token do emissor inválido' } : readResult(r.data);
  const base = BASE[provider](env);
  const d = r.data || {};
  const out = (await db.query(`UPDATE fiscal_documents SET status=$2, access_key=COALESCE($3, access_key), number=COALESCE($4, number), series=COALESCE($5, series),
      danfe_url=COALESCE($6, danfe_url), xml_url=COALESCE($7, xml_url), message=$8, updated_at=now() WHERE id=$1 RETURNING *`,
  [id, status, d.chave_nfe || null, d.numero ? String(d.numero) : null, d.serie ? String(d.serie) : null, d.caminho_danfe ? base + d.caminho_danfe : null,
    d.caminho_xml_nota_fiscal ? base + d.caminho_xml_nota_fiscal : null, msg])).rows[0];
  return out;
}

async function refresh(companyId, docId) {
  const doc = (await db.query('SELECT * FROM fiscal_documents WHERE id=$1 AND company_id=$2', [docId, companyId])).rows[0];
  if (!doc) throw new HttpError(404, 'Nota não encontrada');
  const { token } = await creds(companyId);
  const r = await call(doc.provider, doc.environment, token, 'GET', `/v2/nfce/${encodeURIComponent(doc.ref)}`);
  return save(doc.id, doc.provider, doc.environment, r);
}

async function cancel(companyId, docId, reason) {
  const doc = (await db.query('SELECT * FROM fiscal_documents WHERE id=$1 AND company_id=$2', [docId, companyId])).rows[0];
  if (!doc) throw new HttpError(404, 'Nota não encontrada');
  if (doc.status !== 'authorized') throw new HttpError(400, 'Só é possível cancelar nota autorizada');
  const { token } = await creds(companyId);
  const r = await call(doc.provider, doc.environment, token, 'DELETE', `/v2/nfce/${encodeURIComponent(doc.ref)}`, { justificativa: reason });
  const st = String(r.data?.status || '');
  if (st !== 'cancelado') throw new HttpError(400, 'O emissor não cancelou a nota: ' + (r.data?.mensagem_sefaz || r.data?.mensagem || st || 'erro'));
  return (await db.query("UPDATE fiscal_documents SET status='cancelled', message=$2, updated_at=now() WHERE id=$1 RETURNING *", [doc.id, 'Cancelada: ' + reason])).rows[0];
}

module.exports = { PROVIDERS, testToken, emitNfce, refresh, cancel };
