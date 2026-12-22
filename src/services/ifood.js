// Pedidos do iFood no ARCA (Merchant API, modelo centralizado): a cada 30 segundos busca os eventos dos pedidos das
// lojas conectadas, cria uma comanda com os itens (que aparecem na Tela da cozinha), confirma o pedido no iFood se a
// loja quiser e reconhece os eventos (acknowledgment), como o iFood exige.
const db = require('../db');
const integ = require('../lib/integrations');
const storeSettings = require('../lib/storeSettings');

const API = () => (process.env.IFOOD_API_URL || 'https://merchant-api.ifood.com.br').replace(/\/$/, '');
let tokenCache = { token: null, exp: 0 };

function configured() { return Boolean(integ.get('ifood_client_id') && integ.get('ifood_client_secret')); }

async function token() {
  if (tokenCache.token && Date.now() < tokenCache.exp - 60000) return tokenCache.token;
  const body = new URLSearchParams({ grantType: 'client_credentials', clientId: integ.get('ifood_client_id'), clientSecret: integ.get('ifood_client_secret') });
  const r = await fetch(`${API()}/authentication/v1.0/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.accessToken) throw new Error('iFood recusou as credenciais: ' + (d.error?.message || d.message || 'HTTP ' + r.status));
  tokenCache = { token: d.accessToken, exp: Date.now() + Number(d.expiresIn || 3600) * 1000 };
  return d.accessToken;
}

async function call(method, path, body, headers = {}) {
  const t = await token();
  const r = await fetch(API() + path, { method, headers: { Authorization: 'Bearer ' + t, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 204) return null;
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error('iFood: ' + (d?.error?.message || d?.message || 'HTTP ' + r.status));
  return d;
}

const ACTIONS = { confirm: 'confirm', start: 'startPreparation', ready: 'readyToPickup', dispatch: 'dispatch' };
async function action(ifoodId, kind) {
  if (!ACTIONS[kind]) throw new Error('Ação inválida');
  await call('POST', `/order/v1.0/orders/${encodeURIComponent(ifoodId)}/${ACTIONS[kind]}`);
}

/** Confere se o ID da loja no iFood esta liberado para o aplicativo ARCA. */
async function checkMerchant(merchantId) {
  const m = await call('GET', `/merchant/v1.0/merchants/${encodeURIComponent(merchantId)}`);
  return { name: m?.name || m?.corporateName || '' };
}

const money = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Cria a comanda do pedido (idempotente pelo id do pedido no iFood). */
async function importOrder(companyId, order) {
  const exists = (await db.query('SELECT id FROM ifood_orders WHERE ifood_id=$1', [order.id])).rows[0];
  if (exists) return { created: false, id: exists.id };
  const owner = (await db.query("SELECT id FROM users WHERE company_id=$1 AND role='owner' ORDER BY id LIMIT 1", [companyId])).rows[0]?.id || null;
  const type = { DELIVERY: 'Entrega', TAKEOUT: 'Retirada', INDOOR: 'No local', DINE_IN: 'No local' }[order.orderType] || order.orderType || '';
  const label = `iFood #${order.displayId || String(order.id).slice(0, 6)}`;
  const customer = order.customer?.name || null;
  return db.tx(async (c) => {
    const tab = (await c.query("INSERT INTO tabs (company_id, label, customer_name, people, opened_by, source) VALUES ($1,$2,$3,1,$4,'ifood') RETURNING id",
      [companyId, label + (type ? ` · ${type}` : ''), customer, owner])).rows[0].id;
    for (const it of order.items || []) {
      const opts = (it.options || []).map((o) => `${Number(o.quantity) > 1 ? o.quantity + 'x ' : ''}${o.name}`).join(', ');
      const notes = [opts, it.observations].filter(Boolean).join(' · ').slice(0, 300) || null;
      const code = it.externalCode || null;
      const prod = code ? (await c.query('SELECT id FROM products WHERE company_id=$1 AND (sku=$2 OR barcode=$2) LIMIT 1', [companyId, code]).catch(() => ({ rows: [] }))).rows[0] : null;
      const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
      const unit = money(Number(it.totalPrice || 0) / qty || it.unitPrice);
      await c.query("INSERT INTO tab_items (tab_id, company_id, product_id, name, quantity, unit_price, notes, added_by, prep_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'new')",
        [tab, companyId, prod?.id || null, String(it.name || 'Item iFood').slice(0, 200), qty, unit, notes, owner]);
    }
    const fee = money(order.total?.deliveryFee);
    if (fee > 0) await c.query("INSERT INTO tab_items (tab_id, company_id, name, quantity, unit_price, added_by, prep_status) VALUES ($1,$2,'Taxa de entrega iFood',1,$3,$4,'ready')", [tab, companyId, fee, owner]);
    const row = (await c.query(`INSERT INTO ifood_orders (company_id, ifood_id, display_id, order_type, customer, total, status, tab_id, raw)
      VALUES ($1,$2,$3,$4,$5,$6,'placed',$7,$8) RETURNING id`,
    [companyId, order.id, order.displayId || null, order.orderType || null, customer, money(order.total?.orderAmount), tab, JSON.stringify(order)])).rows[0];
    await c.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'ifood',$2,$3)", [companyId, `🛵 Novo pedido ${label}`, `${customer || 'Cliente'} · ${(order.items || []).length} item(ns). Já está na Tela da cozinha.`]);
    return { created: true, id: row.id, tab };
  });
}

const STATUS = { PLC: 'placed', PLACED: 'placed', CFM: 'confirmed', CONFIRMED: 'confirmed', SPS: 'preparing', RTP: 'ready', READY_TO_PICKUP: 'ready', DSP: 'dispatched', DISPATCHED: 'dispatched', CON: 'concluded', CONCLUDED: 'concluded', CAN: 'cancelled', CANCELLED: 'cancelled' };

/** Uma rodada: busca eventos, importa pedidos novos, atualiza status e reconhece os eventos. */
async function pollOnce() {
  if (!configured()) return { skipped: true };
  const stores = (await db.query("SELECT id, ifood_merchant_id FROM companies WHERE ifood_merchant_id IS NOT NULL AND status NOT IN ('cancelled','deleted') AND (settings->'ifood'->>'enabled')::boolean IS TRUE")).rows;
  if (!stores.length) return { stores: 0 };
  const byMerchant = new Map(stores.map((s) => [s.ifood_merchant_id, s.id]));
  const out = { stores: stores.length, events: 0, imported: 0 };
  for (let i = 0; i < stores.length; i += 100) {
    const merchants = stores.slice(i, i + 100).map((s) => s.ifood_merchant_id).join(',');
    const events = (await call('GET', '/order/v1.0/events:polling', null, { 'x-polling-merchants': merchants })) || [];
    if (!events.length) continue;
    out.events += events.length;
    const ack = [];
    for (const ev of events) {
      try {
        const companyId = byMerchant.get(ev.merchantId);
        if (!companyId) { ack.push({ id: ev.id }); continue; }
        const st = STATUS[ev.code] || STATUS[ev.fullCode];
        if (st === 'placed') {
          const order = await call('GET', `/order/v1.0/orders/${encodeURIComponent(ev.orderId)}`);
          const r = await importOrder(companyId, order);
          if (r.created) {
            out.imported++;
            const cfg = await storeSettings.get(companyId);
            if (cfg.ifood.auto_confirm) await action(ev.orderId, 'confirm').then(() => db.query("UPDATE ifood_orders SET status='confirmed', updated_at=now() WHERE ifood_id=$1", [ev.orderId])).catch((e) => console.error('[ifood] confirmar', e.message));
          }
        } else if (st) {
          const o = (await db.query("UPDATE ifood_orders SET status=$2, updated_at=now() WHERE ifood_id=$1 RETURNING company_id, tab_id, display_id", [ev.orderId, st])).rows[0];
          if (o && st === 'cancelled' && o.tab_id) {
            await db.query("UPDATE tabs SET status='cancelled', closed_at=now() WHERE id=$1 AND status='open'", [o.tab_id]);
            await db.query("INSERT INTO notifications (company_id, kind, title, body) VALUES ($1,'ifood',$2,'O pedido foi cancelado no iFood e a comanda foi cancelada.')", [o.company_id, `❌ Pedido iFood #${o.display_id || ''} cancelado`]);
          }
        }
        ack.push({ id: ev.id });
      } catch (e) { console.error('[ifood] evento', ev.id, e.message); }
    }
    if (ack.length) await call('POST', '/order/v1.0/events/acknowledgment', ack);
  }
  return out;
}

let timer = null, running = false;
function startPoller() {
  if (timer || process.env.IFOOD_POLLING === 'false') return;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await integ.load();
      // trava de transacao: so uma instancia do servidor busca os pedidos por vez
      await db.tx(async (c) => { if ((await c.query('SELECT pg_try_advisory_xact_lock(424242) AS ok')).rows[0].ok) await pollOnce(); });
    } catch (e) { console.error('[ifood]', e.message); } finally { running = false; }
  }, Number(process.env.IFOOD_POLL_MS || 30000));
  timer.unref?.();
}

module.exports = { configured, pollOnce, importOrder, action, checkMerchant, startPoller, _reset: () => { tokenCache = { token: null, exp: 0 }; } };
