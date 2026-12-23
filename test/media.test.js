const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

const jpeg = (n = 2000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]);
const mp4 = (n = 5000) => { const b = Buffer.alloc(n, 1); b.writeUInt32BE(24, 0); b.write('ftypisom', 4); return b; };
const heic = () => { const b = Buffer.alloc(3000, 1); b.writeUInt32BE(24, 0); b.write('ftypheic', 4); return b; };

test('fotos e videos de antes e depois na OS: envio, limite, galeria do aparelho, link do cliente e apagar', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const cu = (await api(s.token, 'POST', '/api/store/customers', { name: 'Ana Cliente', whatsapp: '11977776666' })).data;
  const dev = (await api(s.token, 'POST', '/api/store/assets', { kind: 'device', customer_id: cu.id, name: 'Galaxy A54', data: { imei: '35-209900-176148-1' } })).data;
  const o = (await api(s.token, 'POST', '/api/store/service-orders', { kind: 'os', asset_id: dev.id, title: 'Troca de tela' })).data;
  const up = (stage, buf) => api(s.token, 'POST', `/api/store/service-orders/${o.id}/media?stage=${stage}`, buf, true);

  const p1 = await up('before', jpeg());
  assert.equal(p1.status, 201); assert.equal(p1.data.kind, 'photo'); assert.equal(p1.data.stage, 'before');
  const v1 = await up('after', mp4());
  assert.equal(v1.status, 201); assert.equal(v1.data.kind, 'video'); assert.equal(v1.data.mime, 'video/mp4');
  // formato estranho, sem etapa e foto HEIC (o navegador converte antes) sao recusados
  assert.equal((await up('before', Buffer.from('nao e imagem nenhuma, so texto qualquer'))).status, 400);
  assert.equal((await api(s.token, 'POST', `/api/store/service-orders/${o.id}/media`, jpeg(), true)).status, 400);
  assert.equal((await up('before', heic())).status, 400);
  // foto grande demais
  assert.equal((await up('before', jpeg(4.2 * 1024 * 1024))).status, 400);

  const list = (await api(s.token, 'GET', `/api/store/service-orders/${o.id}/media`)).data;
  assert.equal(list.items.length, 2); assert.equal(list.link, null);
  // arquivo da loja, com pedaco (Range) para o video
  const f = await fetch(h.base() + list.items.find((m) => m.kind === 'video').url, { headers: { Authorization: 'Bearer ' + s.token, Range: 'bytes=0-99' } });
  assert.equal(f.status, 206); assert.equal((await f.arrayBuffer()).byteLength, 100); assert.equal(f.headers.get('content-range'), 'bytes 0-99/5000');
  // galeria do aparelho
  const gal = (await api(s.token, 'GET', `/api/store/assets/${dev.id}/media`)).data;
  assert.equal(gal.length, 2); assert.equal(gal[0].order_number, o.number);
  // historico da OS registra o envio
  const ev = (await api(s.token, 'GET', `/api/store/service-orders/${o.id}`)).data.events;
  assert.ok(ev.some((e) => /Foto de antes/.test(e.note || '')));

  // outra loja nao ve nem apaga
  const s2 = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  assert.equal((await api(s2.token, 'GET', `/api/store/service-orders/${o.id}/media`)).status, 404);
  assert.equal((await api(s2.token, 'GET', `/api/store/service-media/${p1.data.id}`)).status, 404);
  assert.equal((await api(s2.token, 'DELETE', `/api/store/service-media/${p1.data.id}`)).status, 404);

  // link para o cliente
  const lk = (await api(s.token, 'POST', `/api/store/service-orders/${o.id}/media-link`, {})).data;
  const tok = lk.url.split('/os/')[1];
  assert.ok(tok.length >= 20); assert.equal(lk.phone, '11977776666');
  const pubd = (await api(null, 'GET', '/api/public/os-media/' + tok)).data;
  assert.equal(pubd.items.length, 2); assert.equal(pubd.customer, 'Ana'); assert.equal(pubd.items[0].user_name, undefined);
  const pf = await api(null, 'GET', pubd.items[0].url);
  assert.equal(pf.status, 200);
  assert.equal((await api(null, 'GET', '/api/public/os-media/' + tok + '/' + 999999)).status, 404);
  const page = await fetch(h.base() + '/os/' + tok);
  assert.equal(page.status, 200); assert.match(await page.text(), /osmedia\.js/);
  // trocar o link invalida o antigo
  const lk2 = (await api(s.token, 'POST', `/api/store/service-orders/${o.id}/media-link`, { new: true })).data;
  assert.notEqual(lk2.url, lk.url);
  assert.equal((await api(null, 'GET', '/api/public/os-media/' + tok)).status, 404);

  // apagar
  assert.equal((await api(s.token, 'DELETE', `/api/store/service-media/${p1.data.id}`)).status, 200);
  assert.equal((await api(s.token, 'GET', `/api/store/service-orders/${o.id}/media`)).data.items.length, 1);

  // limite por OS
  await db.query(`INSERT INTO service_media (company_id, order_id, stage, kind, mime, size, data) SELECT company_id, id, 'after', 'photo', 'image/jpeg', 4, '\\x00'::bytea FROM service_orders, generate_series(1, 29) WHERE id=$1`, [o.id]);
  const lim = await up('after', jpeg());
  assert.equal(lim.status, 400); assert.match(lim.data.error, /Limite/);
});
