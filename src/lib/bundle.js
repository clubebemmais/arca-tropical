// Junta os scripts do painel num arquivo so (uma requisicao em vez de ~30), ja comprimido em brotli e gzip.
// Montado na inicializacao do servidor, a partir da lista de scripts de public/index.html (mesma ordem).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const PUB = path.join(__dirname, '..', '..', 'public');
let cur = null;

function scriptList(indexHtml) {
  return [...indexHtml.matchAll(/<script src="\/js\/([a-z0-9-]+\.js)" defer><\/script>/g)].map((m) => m[1]);
}

function build() {
  const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
  const files = scriptList(html);
  // Cada arquivo isolado por ';' e sem a diretiva 'use strict' solta no meio do pacote
  const src = files.map((f) => `/* ${f} */\n${fs.readFileSync(path.join(PUB, 'js', f), 'utf8').replace(/^((?:\s*\/\*[\s\S]*?\*\/|\s*\/\/[^\n]*\n)*)\s*(['"])use strict\2;?/, '$1')}\n;`).join('\n');
  const raw = Buffer.from(src);
  cur = {
    files, raw,
    br: zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }),
    gz: zlib.gzipSync(raw, { level: 9 }),
    hash: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12),
  };
  return cur;
}
const get = () => cur || build();

/** Troca as ~30 tags de script do index.html por uma so. */
function rewriteIndex(html) {
  if (process.env.JS_BUNDLE === 'false') return html;
  const b = get();
  let first = true;
  return html.replace(/\s*<script src="\/js\/([a-z0-9-]+\.js)" defer><\/script>/g, (m, f) => {
    if (!b.files.includes(f)) return m;
    if (!first) return '';
    first = false;
    return `\n  <script src="/js/app.bundle.js?v=${b.hash}" defer></script>`;
  });
}

function middleware(req, res, next) {
  if (req.path !== '/js/app.bundle.js' || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
  const b = get();
  const etag = `"b-${b.hash}"`;
  res.set({ 'Content-Type': 'application/javascript; charset=utf-8', ETag: etag, Vary: 'Accept-Encoding',
    'Cache-Control': req.query.v === b.hash ? 'public, max-age=31536000, immutable' : 'no-cache' });
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  const ae = String(req.headers['accept-encoding'] || '');
  const [body, enc] = /\bbr\b/.test(ae) ? [b.br, 'br'] : /\bgzip\b/.test(ae) ? [b.gz, 'gzip'] : [b.raw, null];
  if (enc) res.set('Content-Encoding', enc);
  res.end(req.method === 'HEAD' ? undefined : body);
}

module.exports = { build, get, rewriteIndex, middleware, scriptList };
