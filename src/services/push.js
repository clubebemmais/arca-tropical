// Notificacoes no celular (Web Push, RFC 8291 + VAPID RFC 8292) sem dependencias externas.
// As chaves VAPID sao geradas no primeiro uso e guardadas no banco (a privada criptografada).
const crypto = require('crypto');
const db = require('../db');
const sec = require('../lib/security');

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

let vapidCache = null;
async function vapid() {
  if (vapidCache) return vapidCache;
  let v = (await db.query("SELECT value FROM system_settings WHERE key='vapid'")).rows[0]?.value;
  if (!v) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    const pub = b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]));
    v = { public_key: pub, private_enc: sec.encrypt(privateKey.export({ format: 'pem', type: 'pkcs8' })) };
    await db.query("INSERT INTO system_settings (key, value) VALUES ('vapid',$1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(v)]);
    v = (await db.query("SELECT value FROM system_settings WHERE key='vapid'")).rows[0].value;
  }
  vapidCache = { publicKey: v.public_key, privateKey: crypto.createPrivateKey(sec.decrypt(v.private_enc)) };
  return vapidCache;
}

function vapidJwt(endpoint, key) {
  const aud = new URL(endpoint).origin;
  const sub = process.env.VAPID_SUBJECT || `mailto:${process.env.ADMIN_EMAIL || 'contato@arcasistemas.online'}`;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

/** Criptografa o conteudo para a assinatura (aes128gcm, um registro). */
function encrypt(payload, p256dh, auth) {
  const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ct]);
}

async function sendOne(sub, data) {
  const { publicKey, privateKey } = await vapid();
  const body = encrypt(JSON.stringify(data), sub.p256dh, sub.auth);
  let res;
  try {
    res = await fetch(sub.endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: data.urgent ? 'high' : 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: `vapid t=${vapidJwt(sub.endpoint, privateKey)}, k=${publicKey}`, ...(data.tag ? { Topic: String(data.tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}) }, body });
  } catch (e) { await db.query('UPDATE push_subscriptions SET failures=failures+1 WHERE id=$1', [sub.id]); return false; }
  if (res.status === 404 || res.status === 410) { await db.query('DELETE FROM push_subscriptions WHERE id=$1', [sub.id]); return false; }
  if (!res.ok) { await db.query('UPDATE push_subscriptions SET failures=failures+1 WHERE id=$1', [sub.id]); return false; }
  await db.query('UPDATE push_subscriptions SET last_ok_at=now(), failures=0 WHERE id=$1', [sub.id]);
  return true;
}

/** Envia para todos os aparelhos dos usuarios informados. */
async function sendToUsers(userIds, data) {
  const ids = [...new Set((userIds || []).map(Number).filter(Boolean))];
  if (!ids.length) return 0;
  const subs = (await db.query('SELECT * FROM push_subscriptions WHERE user_id = ANY($1) AND failures < 20', [ids])).rows;
  let ok = 0;
  for (const s of subs) if (await sendOne(s, data)) ok++;
  return ok;
}

const ADMIN_KIND = { site_chat: ['💬 Chat do site', '/master/atendimento'], demo_booking: ['📅 Demonstração', '/master/atendimento'], ticket: ['🎫 Chamado', '/master/suporte'], sla: ['⏱️ Prazo de chamado', '/master/suporte'], withdrawal: ['💸 Saque', '/master/saques'], signup: ['🏪 Nova loja', '/master/empresas'] };
const STORE_KIND = { helpdesk: ['💬 Atendimento ao cliente', '/loja/atendimento'], support_reply: ['💬 Resposta do suporte', '/loja/suporte'], catalog_order: ['🛍️ Pedido no catálogo', '/loja/catalogo'], invoice: ['🧾 Fatura', '/loja/assinatura'], message: ['📣 Recado da equipe ARCA', '/loja'], credit: ['💰 Crédito', '/loja/credito'], suggestion: ['💡 Sugestão', '/loja/sugestoes'], accounting: ['📚 Contabilidade', '/loja/contabilidade'], service_order: ['🛠️ Ordem de serviço', '/loja/servicos'], daily_summary: ['📊 Resumo do dia', '/loja'], plan_charge: ['💳 Mensalidades', '/loja/mensalidades'], tab: ['🍽️ Comandas', '/loja/comandas'], security: ['🔐 Segurança', '/minha-conta'], admin_task: ['✅ Tarefa', '/master/tarefas'], reseller: ['🤝 Revenda', '/revenda'] };

/** Le notificacoes e mensagens do chat novas e envia para os aparelhos (chamado a cada poucos segundos). */
async function dispatch() {
  const cur = (await db.query("SELECT value FROM system_settings WHERE key='push_cursor'")).rows[0]?.value;
  const maxN = Number((await db.query('SELECT COALESCE(max(id),0) AS m FROM notifications')).rows[0].m);
  const maxC = Number((await db.query('SELECT COALESCE(max(id),0) AS m FROM chat_messages')).rows[0].m);
  if (!cur) { await db.query("INSERT INTO system_settings (key, value) VALUES ('push_cursor',$1) ON CONFLICT (key) DO UPDATE SET value=$1", [JSON.stringify({ n: maxN, c: maxC })]); return 0; }
  if (!(await db.query('SELECT 1 FROM push_subscriptions LIMIT 1')).rowCount) {
    await db.query("UPDATE system_settings SET value=$1 WHERE key='push_cursor'", [JSON.stringify({ n: maxN, c: maxC })]); return 0;
  }
  let sent = 0;
  const notes = (await db.query('SELECT * FROM notifications WHERE id > $1 AND id <= $2 ORDER BY id LIMIT 300', [cur.n, maxN])).rows;
  for (const n of notes) {
    if (n.kind === 'changelog') continue;
    let users;
    if (n.user_id) users = [n.user_id];
    else if (n.company_id) users = (await db.query("SELECT id FROM users WHERE company_id=$1 AND status='active' AND role IN ('owner','manager')", [n.company_id])).rows.map((r) => r.id);
    else users = (await db.query("SELECT id FROM users WHERE role='admin' AND status='active'")).rows.map((r) => r.id);
    const isAdmin = !n.company_id && !n.user_id;
    const [label, url] = isAdmin ? (ADMIN_KIND[n.kind] || ['ARCA · Painel', '/master']) : STORE_KIND[n.kind] || ['🔔 Aviso', '/'];
    sent += await sendToUsers(users, { title: n.title || label, body: n.body || label, url: '/#' + url, tag: 'n' + n.kind, urgent: ['ticket', 'sla', 'withdrawal', 'catalog_order', 'site_chat', 'demo_booking', 'helpdesk'].includes(n.kind) });
  }
  const msgs = (await db.query(`SELECT m.id, m.body, m.user_id, u.name, c.id AS channel_id, c.scope, c.company_id, c.kind, c.name AS channel, c.direct_key
    FROM chat_messages m JOIN chat_channels c ON c.id=m.channel_id JOIN users u ON u.id=m.user_id WHERE m.id > $1 AND m.id <= $2 AND m.deleted_at IS NULL ORDER BY m.id LIMIT 300`, [cur.c, maxC])).rows;
  for (const m of msgs) {
    let users = m.kind === 'direct' ? m.direct_key.split(':').map(Number)
      : m.scope === 'admin' ? (await db.query("SELECT id FROM users WHERE role='admin' AND status='active'")).rows.map((r) => Number(r.id))
        : (await db.query("SELECT id FROM users WHERE company_id=$1 AND status='active'", [m.company_id])).rows.map((r) => Number(r.id));
    const muted = new Set((await db.query('SELECT user_id FROM chat_reads WHERE channel_id=$1 AND muted', [m.channel_id])).rows.map((r) => Number(r.user_id)));
    users = users.filter((u) => u !== Number(m.user_id) && !muted.has(u));
    const path = m.scope === 'admin' ? '/master/equipe' : '/loja/equipe';
    sent += await sendToUsers(users, { title: m.kind === 'direct' ? `💬 ${m.name}` : `💬 #${m.channel}`, body: m.kind === 'direct' ? m.body.slice(0, 180) : `${m.name.split(' ')[0]}: ${m.body.slice(0, 160)}`, url: `/#${path}?c=${m.channel_id}`, tag: 'chat' + m.channel_id });
  }
  await db.query("UPDATE system_settings SET value=$1 WHERE key='push_cursor'", [JSON.stringify({ n: notes.length ? Number(notes.at(-1).id) : maxN, c: msgs.length ? Number(msgs.at(-1).id) : maxC })]);
  return sent;
}

let running = false;
function startDispatcher() {
  return setInterval(async () => {
    if (running) return; running = true;
    try { await dispatch(); } catch (e) { console.error('[push]', e.message); } finally { running = false; }
  }, 15000);
}

module.exports = { vapid, sendToUsers, dispatch, startDispatcher, encrypt, _b64u: b64u, _unb64u: unb64u };
