// Fotos e videos de antes e depois do servico, presos a ordem de servico (veiculos, aparelhos e pets).
// A loja envia pelo celular ou computador; o cliente pode ver tudo por um link (/os/:token).
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { HttpError } = require('../lib/http');
const { audit } = require('../lib/audit');

const APP_URL = () => (process.env.APP_URL || '').replace(/\/$/, '');
const tok = (n = 24) => crypto.randomBytes(n).toString('base64url').slice(0, n);
const MAX_PHOTO = 4 * 1024 * 1024;
const MAX_VIDEO = 40 * 1024 * 1024;
const MAX_PER_ORDER = 30;
const hasPerm = (u, p) => u.role === 'owner' || (u.permissions || []).includes(p);
const need = (req, p) => { if (!hasPerm(req.user, p)) throw new HttpError(403, 'Sem permissão para esta ação'); };

/** Descobre o tipo do arquivo pelos primeiros bytes (nao confia no nome nem no navegador). */
function sniff(b) {
  if (!b || b.length < 16) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['photo', 'image/jpeg'];
  if (b[0] === 0x89 && b.slice(1, 4).toString() === 'PNG') return ['photo', 'image/png'];
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return ['photo', 'image/webp'];
  if (b.slice(4, 8).toString() === 'ftyp') {
    const brand = b.slice(8, 12).toString();
    if (/^(heic|heix|mif1|msf1|heim|heis|hevc|avif)$/.test(brand)) return null; // o navegador converte a foto para JPG antes de enviar
    if (brand === 'qt  ') return ['video', 'video/quicktime'];
    return ['video', 'video/mp4'];
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return ['video', 'video/webm'];
  return null;
}

const pub = (m, base) => ({ id: Number(m.id), stage: m.stage, kind: m.kind, mime: m.mime, size: m.size, caption: m.caption, created_at: m.created_at, user_name: m.user_name, url: `${base}/${m.id}` });

/** Envia o arquivo com suporte a pedaços (Range), para o video tocar e avançar no celular. */
function sendMedia(req, res, row, cache) {
  const total = row.data.length;
  res.set({ 'Content-Type': row.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : total - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : total - 1;
    if (start < 0) start = 0;
    if (end >= total) end = total - 1;
    if (start > end || start >= total) return res.status(416).set('Content-Range', `bytes */${total}`).end();
    res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': end - start + 1 });
    return res.end(req.method === 'HEAD' ? undefined : row.data.subarray(start, end + 1));
  }
  res.set('Content-Length', total);
  res.end(req.method === 'HEAD' ? undefined : row.data);
}

async function listFor(orderIds, companyId) {
  if (!orderIds.length) return [];
  return (await db.query(`SELECT m.id, m.order_id, m.stage, m.kind, m.mime, m.size, m.caption, m.created_at, u.name AS user_name
    FROM service_media m LEFT JOIN users u ON u.id=m.created_by WHERE m.order_id = ANY($1::bigint[]) AND m.company_id=$2 ORDER BY m.stage DESC, m.id`, [orderIds, companyId])).rows;
}

function storeRoutes(router, { cid }) {
  const order = async (req, id) => {
    const o = (await db.query(`SELECT s.id, s.number, s.media_token, s.customer_name, COALESCE(NULLIF(s.phone, ''), c.whatsapp, c.phone) AS phone
      FROM service_orders s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=$1 AND s.company_id=$2`, [Number(id) || 0, cid(req)])).rows[0];
    if (!o) throw new HttpError(404, 'Ordem de serviço não encontrada');
    return o;
  };

  router.get('/service-orders/:id/media', async (req, res) => {
    const o = await order(req, req.params.id);
    const rows = await listFor([o.id], cid(req));
    res.json({ items: rows.map((m) => pub(m, '/api/store/service-media')), link: o.media_token ? `${APP_URL()}/os/${o.media_token}` : null });
  });

  router.post('/service-orders/:id/media', express.raw({ type: '*/*', limit: MAX_VIDEO + 1024 }), async (req, res) => {
    need(req, 'sales.create');
    const o = await order(req, req.params.id);
    const stage = req.query.stage === 'after' ? 'after' : req.query.stage === 'before' ? 'before' : null;
    if (!stage) throw new HttpError(400, 'Informe se é antes ou depois do serviço');
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    const t = sniff(buf);
    if (!t) throw new HttpError(400, 'Formato não suportado: envie foto (JPG, PNG, WEBP) ou vídeo (MP4, MOV, WEBM)');
    const [kind, mime] = t;
    if (kind === 'photo' && buf.length > MAX_PHOTO) throw new HttpError(400, 'Foto muito grande (máx. 4 MB)');
    if (kind === 'video' && buf.length > MAX_VIDEO) throw new HttpError(400, 'Vídeo muito grande (máx. 40 MB). Grave um vídeo mais curto, de até 1 minuto.');
    const caption = String(req.query.caption || '').trim().slice(0, 140) || null;
    const row = await db.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['som:' + o.id]);
      const n = (await c.query('SELECT count(*)::int AS n FROM service_media WHERE order_id=$1', [o.id])).rows[0].n;
      if (n >= MAX_PER_ORDER) throw new HttpError(400, `Limite de ${MAX_PER_ORDER} fotos e vídeos por ordem de serviço`);
      const m = (await c.query(`INSERT INTO service_media (company_id, order_id, stage, kind, mime, size, data, caption, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        RETURNING id, order_id, stage, kind, mime, size, caption, created_at`, [cid(req), o.id, stage, kind, mime, buf.length, buf, caption, req.user.id])).rows[0];
      await c.query('INSERT INTO service_order_events (order_id, company_id, status, note, user_id) SELECT $1,$2,status,$3,$4 FROM service_orders WHERE id=$1',
        [o.id, cid(req), `${kind === 'video' ? 'Vídeo' : 'Foto'} de ${stage === 'before' ? 'antes' : 'depois'} do serviço adicionada`, req.user.id]);
      return m;
    });
    await audit({ req, action: 'service_media.added', entity: 'service_orders', entityId: o.id, data: { stage, kind, bytes: buf.length } });
    res.status(201).json(pub({ ...row, user_name: req.user.name }, '/api/store/service-media'));
  });

  router.get('/service-media/:id', async (req, res) => {
    const r = (await db.query('SELECT mime, data FROM service_media WHERE id=$1 AND company_id=$2', [Number(req.params.id) || 0, cid(req)])).rows[0];
    if (!r) throw new HttpError(404, 'Arquivo não encontrado');
    sendMedia(req, res, r, 'private, max-age=604800');
  });

  router.delete('/service-media/:id', async (req, res) => {
    need(req, 'sales.create');
    const m = (await db.query('SELECT id, order_id, created_by FROM service_media WHERE id=$1 AND company_id=$2', [Number(req.params.id) || 0, cid(req)])).rows[0];
    if (!m) throw new HttpError(404, 'Arquivo não encontrado');
    if (!['owner', 'manager'].includes(req.user.role) && Number(m.created_by) !== Number(req.user.id)) throw new HttpError(403, 'Só quem enviou, o gerente ou o proprietário pode apagar');
    await db.query('DELETE FROM service_media WHERE id=$1', [m.id]);
    await audit({ req, action: 'service_media.deleted', entity: 'service_orders', entityId: Number(m.order_id), data: { media_id: m.id } });
    res.json({ ok: true });
  });

  // Link para o cliente ver as fotos e videos (cria na primeira vez; new=1 troca o link)
  router.post('/service-orders/:id/media-link', async (req, res) => {
    need(req, 'sales.create');
    const o = await order(req, req.params.id);
    let t = o.media_token;
    if (!t || req.body?.new) { t = tok(24); await db.query('UPDATE service_orders SET media_token=$3 WHERE id=$1 AND company_id=$2', [o.id, cid(req), t]); }
    res.json({ url: `${APP_URL()}/os/${t}`, phone: o.phone, customer_name: o.customer_name, number: o.number });
  });

  // Galeria do veiculo / aparelho / pet: tudo o que foi enviado nas ordens dele
  router.get('/assets/:id/media', async (req, res) => {
    const ids = (await db.query('SELECT id FROM service_orders WHERE asset_id=$1 AND company_id=$2', [Number(req.params.id) || 0, cid(req)])).rows.map((r) => r.id);
    const nums = new Map((await db.query('SELECT id, number, title FROM service_orders WHERE id = ANY($1::bigint[])', [ids])).rows.map((r) => [String(r.id), r]));
    res.json((await listFor(ids, cid(req))).map((m) => ({ ...pub(m, '/api/store/service-media'), order_id: Number(m.order_id), order_number: nums.get(String(m.order_id))?.number, order_title: nums.get(String(m.order_id))?.title })));
  });
}

function publicRoutes(router) {
  const valid = (t) => /^[A-Za-z0-9_-]{20,40}$/.test(String(t || ''));
  const load = async (t) => {
    if (!valid(t)) throw new HttpError(404, 'Link inválido');
    const o = (await db.query(`SELECT s.id, s.company_id, s.number, s.title, s.equipment, s.status, s.created_at, s.customer_name, co.trade_name, a.name AS asset_name
      FROM service_orders s JOIN companies co ON co.id=s.company_id LEFT JOIN customer_assets a ON a.id=s.asset_id WHERE s.media_token=$1`, [t])).rows[0];
    if (!o) throw new HttpError(404, 'Link inválido ou trocado pela loja');
    return o;
  };
  router.get('/os-media/:token', async (req, res) => {
    const o = await load(req.params.token);
    const items = await listFor([o.id], o.company_id);
    res.set('Cache-Control', 'no-store').json({ store: o.trade_name, number: o.number, title: o.title, item: o.asset_name || o.equipment, status: o.status, customer: String(o.customer_name || '').split(/\s+/)[0],
      items: items.map((m) => ({ ...pub(m, `/api/public/os-media/${req.params.token}`), user_name: undefined })) });
  });
  router.get('/os-media/:token/:id', async (req, res) => {
    const o = await load(req.params.token);
    const r = (await db.query('SELECT mime, data FROM service_media WHERE id=$1 AND order_id=$2', [Number(req.params.id) || 0, o.id])).rows[0];
    if (!r) throw new HttpError(404, 'Arquivo não encontrado');
    sendMedia(req, res, r, 'private, max-age=86400');
  });
}

module.exports = { storeRoutes, publicRoutes, sniff };
