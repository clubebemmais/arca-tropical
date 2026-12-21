const express = require('express');
const path = require('path');
const crypto = require('crypto');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const db = require('./db');
const { HttpError } = require('./lib/http');
const { loadSession } = require('./middleware/auth');
const billing = require('./services/billing');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : process.env.TRUST_PROXY);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://www.googletagmanager.com', 'https://connect.facebook.net'], styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'], mediaSrc: ["'self'", 'blob:'], connectSrc: ["'self'", 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com', 'https://www.facebook.com', 'https://connect.facebook.net'], fontSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"],
      },
    },
  }));

  // Webhook de pagamento precisa do corpo bruto para validar a assinatura
  app.post('/api/webhooks/payments', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!secret) throw new HttpError(503, 'Gateway de pagamento não configurado');
    const sig = String(req.headers['x-signature'] || '');
    const expected = crypto.createHmac('sha256', secret).update(req.body).digest('hex');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new HttpError(401, 'Assinatura inválida');
    const evt = JSON.parse(req.body.toString());
    if (evt.status === 'confirmed') await billing.confirmPayment({ req, paymentId: evt.payment_id, gatewayRef: evt.gateway_ref, method: evt.method });
    else if (evt.status === 'refunded' || evt.status === 'fraud') await billing.reversePayment({ req, paymentId: evt.payment_id, reason: evt.status === 'fraud' ? 'fraud' : 'refund' });
    res.json({ ok: true });
  });

  // Mercado Pago: valida assinatura HMAC, responde 200 e processa (fonte da verdade: consulta à API do MP)
  app.post('/api/webhooks/mercadopago', express.json({ limit: '1mb' }), require('./services/mercadopago').webhookHandler);

  // Requisicoes lentas (mais de 3 s) ficam registradas para investigar demora
  app.use((req, res, next) => { const t = Date.now(); res.on('finish', () => { const ms = Date.now() - t; if (ms > 3000) console.warn('[lento]', req.method, req.originalUrl.split('?')[0], res.statusCode, ms + 'ms', String(req.headers['user-agent'] || '').slice(0, 80)); }); next(); });
  app.use(require('./lib/compress').dynamic());
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: Number(process.env.API_RATE_LIMIT || 600), standardHeaders: true, legacyHeaders: false }));
  app.use('/api', loadSession);

  app.get('/api/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true, time: new Date().toISOString() });
  });
  app.use('/api/auth', require('./routes/auth').router);
  app.use('/api/public', require('./routes/public'));
  app.use('/api/master', require('./routes/master'));
  app.use('/api/store', require('./routes/store'));
  app.use('/api/reseller', require('./routes/reseller'));
  app.use('/api/accountant', require('./routes/accountant'));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Rota não encontrada')));

  require('./routes/site')(app); // paginas indexaveis, sitemap, robots e metatags da pagina inicial
  const pub = path.join(__dirname, '..', 'public');
  app.use(require('./lib/bundle').middleware);
  app.use(require('./lib/compress').staticCompressed(pub));
  app.use(express.static(pub, { maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0, index: false,
    setHeaders: (res, file) => { if (/[/\\](video|img)[/\\]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=604800'); } }));
  const site = require('./routes/site');
  // Endereco que nao existe: mostra o sistema (as telas usam /#/...), mas responde 404 e pede para o Google nao indexar.
  // Evita "paginas duplicadas" (robos testando /login.php, /home, /en...) e nao deixa parecer que o arquivo existe.
  app.get(/^\/(?!api).*/, async (_req, res) => res.status(404).type('html').set('Cache-Control', 'no-cache').set('X-Robots-Tag', 'noindex')
    .send((await site.renderIndex()).replace('<head>', '<head><meta name="robots" content="noindex">')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
    if (err.code === '23503') return res.status(400).json({ error: 'Registro relacionado inválido ou em uso' });
    if (err.code === '22P02') return res.status(400).json({ error: 'Identificador inválido' });
    console.error(`[erro] ${req.method} ${req.originalUrl}:`, err);
    res.status(500).json({ error: 'Erro interno. A equipe foi notificada.' });
  });
  return app;
}

module.exports = { createApp };
