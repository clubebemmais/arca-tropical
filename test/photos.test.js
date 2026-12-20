const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, db } = h;
let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });

const png = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, 7)]);
const up = (t, path, buf) => fetch(h.base() + path, { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/octet-stream' }, body: buf });

test('miniatura da foto do produto: listas e catalogo usam a versao pequena', async () => {
  const s = await h.createStore(admin, { plan: 'PROFISSIONAL' });
  const p = (await api(s.token, 'POST', '/api/store/products', { name: 'Tênis', price: 199, initial_stock: 3 })).data;
  assert.equal((await up(s.token, `/api/store/products/${p.id}/photo?kind=thumb`, png(500))).status, 404, 'miniatura exige foto');
  assert.equal((await up(s.token, `/api/store/products/${p.id}/photo`, png(50000))).status, 200);
  assert.deepEqual((await api(s.token, 'GET', '/api/store/products-photos/missing-thumbs')).data, [p.id]);
  let th = await api(s.token, 'GET', `/api/store/products/${p.id}/photo?size=thumb`);
  assert.equal(th.data.length, 50008, 'sem miniatura devolve a foto inteira');
  assert.equal((await up(s.token, `/api/store/products/${p.id}/photo?kind=thumb`, png(3000))).status, 200);
  th = await api(s.token, 'GET', `/api/store/products/${p.id}/photo?size=thumb`);
  assert.equal(th.data.length, 3008);
  assert.equal((await api(s.token, 'GET', `/api/store/products/${p.id}/photo`)).data.length, 50008);
  assert.deepEqual((await api(s.token, 'GET', '/api/store/products-photos/missing-thumbs')).data, []);
  // nova foto apaga a miniatura antiga
  await up(s.token, `/api/store/products/${p.id}/photo`, png(40000));
  assert.equal((await api(s.token, 'GET', `/api/store/products/${p.id}/photo?size=thumb`)).data.length, 40008);
  await up(s.token, `/api/store/products/${p.id}/photo?kind=thumb`, png(2000));
  // catalogo publico
  assert.equal((await api(s.token, 'PUT', '/api/store/catalog', { slug: 'loja-foto-' + Date.now().toString(36), settings: { enabled: true, whatsapp: '11988887777', only_in_stock: false } })).status, 200);
  const slug = (await db.query('SELECT catalog_slug FROM companies WHERE id=$1', [s.companyId])).rows[0].catalog_slug;
  {
    const cat = (await api(null, 'GET', `/api/public/catalog/${slug}`)).data;
    const it = (cat.products || []).find((x) => x.id === p.id);
    assert.ok(it, 'produto no catálogo');
    {
      assert.ok(it.photo > 0, 'versão da foto no catálogo');
      const r = await fetch(`${h.base()}/api/public/catalog/${slug}/photo/${p.id}?size=thumb&v=${it.photo}`);
      assert.equal((await r.arrayBuffer()).byteLength, 2008); assert.match(r.headers.get('cache-control'), /immutable/);
    }
  }
  const other = await h.createStore(admin);
  assert.equal((await api(other.token, 'GET', `/api/store/products/${p.id}/photo?size=thumb`)).status, 404, 'isolamento');
});
