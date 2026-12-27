const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { api } = h;

let admin;
before(async () => { await h.setup(); admin = await h.adminToken(); });
after(async () => { await h.teardown(); });
const get = async (p) => { const r = await fetch(h.base() + p); return { status: r.status, text: await r.text() }; };

test('paginas do site: blog, ajuda, calculadora, comparativo, status e sitemap', async () => {
  const b = await get('/blog'); assert.equal(b.status, 200); assert.match(b.text, /como-calcular-o-lucro-real-da-loja/);
  const p = await get('/blog/como-precificar-produtos'); assert.equal(p.status, 200); assert.match(p.text, /"@type":"Article"/); assert.match(p.text, /<h2>Markup e margem/);
  assert.equal((await get('/blog/nao-existe-esse')).status, 404, 'mostra o site, mas responde 404');
  const a = await get('/ajuda'); assert.equal(a.status, 200); assert.match(a.text, /\/ajuda\/cadastro/);
  const l = await get('/ajuda/cadastro'); assert.match(l.text, /"@type":"HowTo"/);
  assert.match((await get('/calculadora')).text, /data-calc/);
  const c = await get('/comparar-planos'); assert.match(c.text, /data-quiz/); assert.match(c.text, /PROFISSIONAL/);
  assert.match((await get('/status')).text, /Todos os sistemas funcionando/);
  const sm = await get('/sitemap.xml'); assert.match(sm.text, /\/blog\/fiado-sem-prejuizo/); assert.match(sm.text, /\/ajuda\/vender/);
});

test('blog e aviso de status pelo painel; depoimento so publica com autorizacao', async () => {
  const n = await api(admin, 'POST', '/api/master/blog-posts', { title: 'Como organizar o caixa no fim do dia', summary: 'Passo a passo simples para fechar o caixa sem diferença.', body: '## Antes de fechar\n\nConte o dinheiro da gaveta e compare com o sistema. Confira também os comprovantes de cartão e Pix antes de imprimir o relatório.' });
  assert.equal(n.status, 201, JSON.stringify(n.data)); assert.equal(n.data.slug, 'como-organizar-o-caixa-no-fim-do-dia');
  assert.equal((await get('/blog/como-organizar-o-caixa-no-fim-do-dia')).status, 200);
  assert.equal((await api(admin, 'POST', '/api/master/blog-posts', { title: 'Como organizar o caixa no fim do dia', summary: 'x'.repeat(20), body: 'y'.repeat(60) })).status, 409);

  assert.equal((await api(admin, 'PUT', '/api/master/status-notice', { active: true, level: 'warning', message: '' })).status, 400);
  assert.equal((await api(admin, 'PUT', '/api/master/status-notice', { active: true, level: 'warning', message: 'Manutenção domingo às 2h' })).status, 200);
  const st = (await api(null, 'GET', '/api/public/status')).data;
  assert.equal(st.notice.message, 'Manutenção domingo às 2h'); assert.equal(st.overall, 'warn');
  await api(admin, 'PUT', '/api/master/status-notice', { active: false, level: 'info', message: '' });

  const s = await h.createStore(admin);
  assert.equal((await api(s.token, 'POST', '/api/store/testimonial', { author: 'Maria', body: 'O caixa fecha certinho todo dia agora.', rating: 5, consent: false })).status, 400);
  const t = await api(s.token, 'POST', '/api/store/testimonial', { author: 'Maria', body: 'O caixa fecha certinho todo dia agora.', rating: 5, consent: true });
  assert.equal(t.status, 201);
  assert.equal((await api(null, 'GET', '/api/public/testimonials')).data.length, 0, 'não aparece antes de aprovar');
  assert.equal((await api(admin, 'POST', `/api/master/testimonials/${t.data.id}/status`, { status: 'approved' })).status, 200);
  const pub = (await api(null, 'GET', '/api/public/testimonials')).data;
  assert.equal(pub[0].author, 'Maria'); assert.equal(pub[0].company_id, undefined);

  assert.equal((await api(admin, 'PUT', '/api/master/settings/site', { ga_id: 'UA-123' })).status, 400);
  assert.equal((await api(admin, 'PUT', '/api/master/settings/site', { ga_id: 'G-ABC123XYZ', meta_pixel_id: '123456789' })).status, 200);
  const site = (await api(null, 'GET', '/api/public/site')).data;
  assert.equal(site.ga_id, 'G-ABC123XYZ'); assert.equal(site.meta_pixel_id, '123456789');
});

test('e-book de treinamento: o endereço usado no botão baixa um PDF inteiro', async () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/js/community.js'), 'utf8');
  const url = js.match(/TRAINING_BOOK = \{ url: '([^']+)'/)[1];
  const r = await fetch(h.base() + url);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /application\/pdf/);
  const pdf = Buffer.from(await r.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.subarray(-1024).includes('%%EOF'), 'arquivo completo');
});
