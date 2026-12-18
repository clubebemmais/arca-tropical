// Mercado Pago - Checkout Pro (Pix, boleto e cartao) para as cobrancas de assinatura.
// Fonte da verdade do status: sempre a consulta GET /v1/payments/{id} com o nosso Access Token.
const crypto = require('crypto');
const db = require('../db');
const { HttpError, round2 } = require('../lib/http');
const billing = require('./billing');
const integ = require('../lib/integrations');

const API = () => process.env.MP_API_URL || 'https://api.mercadopago.com';
const enabled = () => Boolean(integ.get('mp_access_token'));
const appUrl = () => (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');

async function mp(method, path, body, idempotencyKey) {
  await integ.load();
  const res = await fetch(API() + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + integ.get('mp_access_token'),
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.message || data.error || `HTTP ${res.status}`;
    throw new HttpError(502, 'Mercado Pago: ' + msg);
  }
  return data;
}

/** Cria (ou reaproveita) o link de pagamento de uma cobranca pendente. */
async function checkoutFor(paymentId, { companyId } = {}) {
  await integ.load();
  if (!enabled()) throw new HttpError(503, 'Pagamento online ainda não configurado. Contate o suporte.');
  const p = (await db.query(
    `SELECT sp.*, c.trade_name, c.owner_email, c.email AS company_email, pl.name AS plan
       FROM subscription_payments sp JOIN companies c ON c.id = sp.company_id
       JOIN subscriptions s ON s.id = sp.subscription_id JOIN plans pl ON pl.id = s.plan_id
      WHERE sp.id = $1 AND ($2::bigint IS NULL OR sp.company_id = $2)`, [paymentId, companyId || null])).rows[0];
  if (!p) throw new HttpError(404, 'Cobrança não encontrada');
  if (!['pending', 'failed'].includes(p.status)) throw new HttpError(400, 'Esta cobrança não está em aberto');
  if (p.checkout_url && p.mp_preference_id) return { url: p.checkout_url, preference_id: p.mp_preference_id };

  const pref = await mp('POST', '/checkout/preferences', {
    items: [{
      id: `assinatura-${p.subscription_id}`,
      title: `Fatura nº ${p.id} – ARCA TROPICAL SISTEMAS PRO`,
      description: `Fatura de ${p.trade_name} (plano ${p.plan}${p.kind === 'loan' ? ', crédito para o negócio' : ''}) – vencimento ${String(p.due_date).split('-').reverse().join('/')}`,
      quantity: 1, currency_id: 'BRL', unit_price: round2(p.amount),
    }],
    payer: { email: p.owner_email || p.company_email || undefined },
    external_reference: `sp:${p.id}`,
    notification_url: `${appUrl()}/api/webhooks/mercadopago`,
    back_urls: { success: `${appUrl()}/#/loja/assinatura`, pending: `${appUrl()}/#/loja/assinatura`, failure: `${appUrl()}/#/loja/assinatura` },
    auto_return: 'approved',
    statement_descriptor: 'ARCATROPICAL',
    payment_methods: { installments: 1 },
    metadata: { subscription_payment_id: p.id, company_id: p.company_id },
  }, `arca-sp-${p.id}-${Math.round(p.amount * 100)}`);

  const url = pref.init_point;
  await db.query('UPDATE subscription_payments SET checkout_url=$2, mp_preference_id=$3 WHERE id=$1', [p.id, url, pref.id]);
  return { url, preference_id: pref.id };
}

/** Pix direto (QR Code e copia-e-cola) para uma fatura. A baixa e automatica pelo webhook ou pela consulta de status. */
async function pixFor(paymentId, { companyId } = {}) {
  await integ.load();
  if (!enabled()) throw new HttpError(503, 'Pagamento online ainda não configurado. Contate o suporte.');
  const p = (await db.query(`SELECT sp.*, c.trade_name, c.owner_email, c.email AS company_email, c.cnpj FROM subscription_payments sp JOIN companies c ON c.id=sp.company_id
    WHERE sp.id=$1 AND ($2::bigint IS NULL OR sp.company_id=$2)`, [paymentId, companyId || null])).rows[0];
  if (!p) throw new HttpError(404, 'Fatura não encontrada');
  if (!['pending', 'failed'].includes(p.status)) throw new HttpError(400, 'Esta fatura não está em aberto');
  if (p.pix_qr && p.pix_expires_at && new Date(p.pix_expires_at) > new Date(Date.now() + 5 * 60000)) return { qr_code: p.pix_qr, qr_code_base64: p.pix_qr_base64, expires_at: p.pix_expires_at, amount: p.amount };
  const exp = new Date(Date.now() + 24 * 3600 * 1000);
  const pay = await mp('POST', '/v1/payments', {
    transaction_amount: round2(p.amount), description: `Fatura nº ${p.id} – ARCA TROPICAL SISTEMAS PRO`, payment_method_id: 'pix',
    payer: { email: p.owner_email || p.company_email || `fatura${p.id}@arcasistemas.online` },
    external_reference: `sp:${p.id}`, notification_url: `${appUrl()}/api/webhooks/mercadopago`,
    date_of_expiration: exp.toISOString().replace('Z', '-00:00'), metadata: { subscription_payment_id: p.id, company_id: p.company_id },
  }, `arca-pix-${p.id}-${Math.round(p.amount * 100)}-${exp.toISOString().slice(0, 13)}`);
  const td = pay.point_of_interaction?.transaction_data || {};
  if (!td.qr_code) throw new HttpError(502, 'O Mercado Pago não devolveu o QR Code do Pix');
  await db.query('UPDATE subscription_payments SET pix_qr=$2, pix_qr_base64=$3, pix_expires_at=$4, gateway_status=$5 WHERE id=$1', [p.id, td.qr_code, td.qr_code_base64 || null, exp, pay.status]);
  return { qr_code: td.qr_code, qr_code_base64: td.qr_code_base64 || null, expires_at: exp, amount: p.amount };
}

const lastCheck = new Map();
/** Situacao da fatura; se ainda pendente, consulta o Mercado Pago (no maximo a cada 8s por fatura). */
async function statusFor(paymentId, { companyId }) {
  const p = (await db.query('SELECT id, status, gateway_status, pix_qr FROM subscription_payments WHERE id=$1 AND company_id=$2', [paymentId, companyId])).rows[0];
  if (!p) throw new HttpError(404, 'Fatura não encontrada');
  if (['pending', 'failed'].includes(p.status) && enabled() && Date.now() - (lastCheck.get(p.id) || 0) > 8000) {
    lastCheck.set(p.id, Date.now());
    try {
      const r = await mp('GET', `/v1/payments/search?external_reference=${encodeURIComponent('sp:' + p.id)}&sort=date_created&criteria=desc`);
      for (const pay of r.results || []) { const out = await applyMpPayment(pay); if (out.confirmed || out.already) break; }
    } catch (e) { if (process.env.NODE_ENV !== 'test') console.error('[mercadopago] status:', e.message); }
    return (await db.query('SELECT id, status, gateway_status, paid_at FROM subscription_payments WHERE id=$1', [p.id])).rows[0];
  }
  return p;
}

/** Aplica no sistema o status de um pagamento do Mercado Pago. Idempotente. */
async function applyMpPayment(mpPayment, req) {
  const ref = String(mpPayment.external_reference || '');
  const m = ref.match(/^sp:(\d+)$/);
  if (!m) return { ignored: 'referência externa desconhecida' };
  const spId = Number(m[1]);
  const sp = (await db.query('SELECT * FROM subscription_payments WHERE id=$1', [spId])).rows[0];
  if (!sp) return { ignored: 'cobrança inexistente' };
  await db.query('UPDATE subscription_payments SET gateway_status=$2 WHERE id=$1', [spId, mpPayment.status]);

  if (mpPayment.status === 'approved') {
    if (mpPayment.currency_id && mpPayment.currency_id !== 'BRL') return { ignored: 'moeda diferente' };
    if (Number(mpPayment.transaction_amount) + 0.009 < Number(sp.amount)) return { ignored: 'valor pago menor que a cobrança' };
    const r = await billing.confirmPayment({ req, paymentId: spId, gatewayRef: 'mp:' + mpPayment.id, method: mpPayment.payment_type_id || mpPayment.payment_method_id });
    return { confirmed: !r.already, already: !!r.already };
  }
  if (['refunded', 'charged_back'].includes(mpPayment.status) && sp.status === 'confirmed') {
    await billing.reversePayment({ req, paymentId: spId, reason: mpPayment.status === 'charged_back' ? 'fraud' : 'refund' });
    return { reversed: true };
  }
  if (['rejected', 'cancelled'].includes(mpPayment.status) && sp.status === 'pending') {
    // Libera um novo link para nova tentativa
    await db.query('UPDATE subscription_payments SET checkout_url=NULL, mp_preference_id=NULL WHERE id=$1', [spId]);
  }
  return { status: mpPayment.status };
}

function validSignature(req, dataId) {
  const secret = integ.get('mp_webhook_secret');
  if (!secret) return true; // sem segredo: a consulta autenticada ao MP continua sendo a fonte da verdade
  const signature = String(req.headers['x-signature'] || '');
  const requestId = String(req.headers['x-request-id'] || '');
  const parts = Object.fromEntries(signature.split(',').map((p) => p.split('=').map((s) => s.trim())));
  if (!parts.ts || !parts.v1 || !dataId || !requestId) return false;
  const canonical = `id:${String(dataId).toLowerCase()};request-id:${requestId};ts:${parts.ts};`;
  const expected = crypto.createHmac('sha256', secret).update(canonical).digest('hex');
  return expected.length === parts.v1.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}

/** Handler do webhook: valida, responde 200 e processa em seguida. */
async function webhookHandler(req, res) {
  await integ.load();
  const body = req.body || {};
  const topic = body.type || body.topic || req.query.type || req.query.topic;
  const dataId = req.query['data.id'] || body.data?.id || req.query.id;
  if (!validSignature(req, dataId)) return res.status(401).json({ error: 'Assinatura inválida' });
  res.status(200).json({ ok: true });
  if (topic !== 'payment' || !dataId || !enabled()) return;
  (async () => {
    const ev = (await db.query(`INSERT INTO gateway_events (provider, topic, resource_id, request_id, payload) VALUES ('mercadopago',$1,$2,$3,$4) RETURNING id`,
      [topic, String(dataId), req.headers['x-request-id'] || null, JSON.stringify(body)])).rows[0];
    try {
      const payment = await mp('GET', `/v1/payments/${encodeURIComponent(dataId)}`);
      const r = await applyMpPayment(payment, req);
      await db.query('UPDATE gateway_events SET status=$2, processed_at=now() WHERE id=$1', [ev.id, payment.status + ' ' + JSON.stringify(r)]);
    } catch (e) {
      await db.query('UPDATE gateway_events SET error=$2 WHERE id=$1', [ev.id, String(e.message).slice(0, 500)]);
      if (process.env.NODE_ENV !== 'test') console.error('[mercadopago] webhook:', e.message);
    }
  })().catch(() => {});
}

/** Reconciliacao: consulta no MP os pagamentos das cobrancas pendentes que ja tem link (caso um aviso tenha se perdido). */
async function reconcilePending() {
  await integ.load();
  if (!enabled()) return { checked: 0, confirmed: 0 };
  const pend = (await db.query("SELECT id FROM subscription_payments WHERE status='pending' AND mp_preference_id IS NOT NULL AND created_at > now() - interval '60 days'")).rows;
  let confirmed = 0;
  for (const p of pend) {
    try {
      const r = await mp('GET', `/v1/payments/search?external_reference=${encodeURIComponent('sp:' + p.id)}&sort=date_created&criteria=desc`);
      for (const pay of r.results || []) {
        const out = await applyMpPayment(pay);
        if (out.confirmed) { confirmed++; break; }
      }
    } catch (e) { if (process.env.NODE_ENV !== 'test') console.error('[mercadopago] conciliação:', e.message); }
  }
  return { checked: pend.length, confirmed };
}

/** Pagamentos recebidos no Mercado Pago num periodo (para a conciliacao). Pagina ate 2.000 registros. */
async function searchPayments(begin, end) {
  await integ.load();
  if (!enabled()) return null;
  const out = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const r = await mp('GET', `/v1/payments/search?sort=date_created&criteria=asc&range=date_created&begin_date=${encodeURIComponent(begin)}&end_date=${encodeURIComponent(end)}&limit=100&offset=${offset}`);
    out.push(...(r.results || []));
    if (!r.results || r.results.length < 100) break;
  }
  return out;
}

/** Testa o Access Token configurado. */
async function testToken() {
  const me = await mp('GET', '/users/me');
  return { ok: true, account: me.nickname || me.email || me.id, site: me.site_id };
}

module.exports = { searchPayments, pixFor, statusFor, testToken, enabled, checkoutFor, webhookHandler, applyMpPayment, reconcilePending, validSignature };
