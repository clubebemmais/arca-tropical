// WhatsApp automatico pela API oficial (WhatsApp Cloud API da Meta), com o numero da propria loja.
// Fora da janela de 24 h a Meta so aceita "modelos de mensagem" aprovados; por isso cada aviso usa um modelo
// cadastrado pela loja no WhatsApp Manager, com as variaveis {{1}}, {{2}}... na ordem descrita em EVENTS.
const db = require('../db');
const sec = require('../lib/security');
const storeSettings = require('../lib/storeSettings');

const API = () => (process.env.WA_API_URL || 'https://graph.facebook.com').replace(/\/$/, '');
const VERSION = () => process.env.WA_API_VERSION || 'v21.0';

// Avisos automaticos: variaveis do modelo (na ordem) e texto sugerido para cadastrar na Meta
const EVENTS = {
  receipt: { label: 'Comprovante da venda', vars: ['nome do cliente', 'nome da loja', 'valor', 'link do comprovante'],
    sample: 'Olá, {{1}}! Obrigado pela compra na {{2}}. Valor: {{3}}. Veja o comprovante e avalie o atendimento: {{4}}' },
  ready: { label: 'Serviço pronto (carro, aparelho, pet…)', vars: ['nome do cliente', 'o que ficou pronto', 'nome da loja'],
    sample: 'Olá, {{1}}! {{2}} já está pronto para retirada na {{3}}.' },
  plan: { label: 'Lembrete de mensalidade', vars: ['nome do cliente', 'descrição', 'valor', 'vencimento', 'link de pagamento'],
    sample: 'Olá, {{1}}! Sua mensalidade {{2}} de {{3}} vence em {{4}}. Pague por Pix: {{5}}' },
  credit: { label: 'Cobrança do crediário (fiado)', vars: ['nome do cliente', 'nome da loja', 'valor', 'vencimento'],
    sample: 'Olá, {{1}}! Lembrete da {{2}}: a parcela de {{3}} do crediário vence em {{4}}.' },
  delivery: { label: 'Pedido saiu para entrega', vars: ['nome do cliente', 'número do pedido', 'nome da loja', 'entregador'],
    sample: 'Olá, {{1}}! Seu pedido {{2}} da {{3}} saiu para entrega com {{4}}. Já já chega aí!' },
  monthly: { label: 'Resumo do mês para o dono', vars: ['nome do dono', 'mês', 'nome da loja', 'vendas', 'lucro bruto', 'parado no estoque'],
    sample: 'Olá, {{1}}! Resumo de {{2}} da {{3}}: vendas de {{4}}, lucro bruto de {{5}} e {{6}} parados no estoque há mais de 60 dias.' },
};

const onlyDigits = (s) => String(s || '').replace(/\D/g, '');
/** Telefone no formato da API (55 + DDD + numero). Devolve null se nao parecer um celular brasileiro valido. */
function normalizePhone(raw) {
  let d = onlyDigits(raw);
  if (!d) return null;
  if (d.length === 10 || d.length === 11) d = '55' + d;
  if (!/^55\d{10,11}$/.test(d)) return null;
  return d;
}

async function config(companyId) {
  const s = await storeSettings.get(companyId);
  const row = (await db.query('SELECT wa_token_enc, trade_name FROM companies WHERE id=$1', [companyId])).rows[0];
  return { cfg: s.whatsapp, token: row?.wa_token_enc ? sec.decrypt(row.wa_token_enc) : null, store: row?.trade_name || '' };
}

async function call(token, phoneNumberId, body) {
  let r;
  try {
    r = await fetch(`${API()}/${VERSION()}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch (e) { throw new Error('Não foi possível falar com o WhatsApp: ' + e.message); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('WhatsApp: ' + (data.error?.error_user_msg || data.error?.message || 'HTTP ' + r.status));
  return data;
}

function templateBody(to, name, language, params) {
  return {
    messaging_product: 'whatsapp', to, type: 'template',
    template: { name, language: { code: language || 'pt_BR' }, components: params.length ? [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p ?? '').slice(0, 900) || '-' })) }] : [] },
  };
}

/**
 * Envia um aviso automatico. Nunca lanca erro: devolve { status } e registra em wa_messages.
 * ref identifica o envio (ex.: "sale:12") para nao repetir.
 */
async function send(companyId, event, phone, params, ref) {
  try {
    const { cfg, token } = await config(companyId);
    const ev = cfg?.events?.[event];
    if (!cfg?.enabled || !token || !cfg.phone_number_id || !ev?.on || !ev.template) return { status: 'off' };
    const to = normalizePhone(phone);
    if (!to) return { status: 'no_phone' };
    if (ref && (await db.query("SELECT 1 FROM wa_messages WHERE company_id=$1 AND event=$2 AND ref=$3 AND status='sent'", [companyId, event, ref])).rows.length) return { status: 'duplicate' };
    try {
      const r = await call(token, cfg.phone_number_id, templateBody(to, ev.template, cfg.language, params));
      await db.query("INSERT INTO wa_messages (company_id, event, to_phone, ref, status, wa_id) VALUES ($1,$2,$3,$4,'sent',$5) ON CONFLICT DO NOTHING",
        [companyId, event, to, ref || null, r.messages?.[0]?.id || null]);
      return { status: 'sent' };
    } catch (e) {
      await db.query("INSERT INTO wa_messages (company_id, event, to_phone, ref, status, error) VALUES ($1,$2,$3,$4,'failed',$5)", [companyId, event, to, ref || null, e.message.slice(0, 500)]);
      return { status: 'failed', error: e.message };
    }
  } catch (e) {
    console.error('[whatsapp]', e.message);
    return { status: 'failed', error: e.message };
  }
}

/** Mensagem de teste: usa o modelo "hello_world" (vem pronto em toda conta) ou o modelo indicado. */
async function test(companyId, phone, template) {
  const { cfg, token } = await config(companyId);
  if (!token || !cfg.phone_number_id) throw new Error('Cadastre o ID do número e o token antes de testar');
  const to = normalizePhone(phone);
  if (!to) throw new Error('Informe um celular com DDD');
  const name = template || 'hello_world';
  const r = await call(token, cfg.phone_number_id, templateBody(to, name, name === 'hello_world' ? 'en_US' : cfg.language, []));
  await db.query("INSERT INTO wa_messages (company_id, event, to_phone, status, wa_id) VALUES ($1,'test',$2,'sent',$3)", [companyId, to, r.messages?.[0]?.id || null]);
  return { ok: true };
}

/** Confere o token e o ID do numero na Meta antes de salvar. */
async function verify(token, phoneNumberId) {
  let r;
  try { r = await fetch(`${API()}/${VERSION()}/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`, { headers: { Authorization: 'Bearer ' + token } }); } catch (e) { throw new Error('Não foi possível falar com o WhatsApp: ' + e.message); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('WhatsApp recusou os dados: ' + (data.error?.message || 'HTTP ' + r.status));
  return { phone: data.display_phone_number || '', name: data.verified_name || '' };
}

const brl = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
const first = (n) => String(n || '').trim().split(/\s+/)[0] || 'cliente';
const dmy = (s) => String(s).slice(0, 10).split('-').reverse().join('/');

module.exports = { EVENTS, send, test, verify, normalizePhone, brl, first, dmy };
