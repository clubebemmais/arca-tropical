// Velocidade do site: compressao (brotli/gzip) sem dependencias novas.
// - Arquivos estaticos de texto (JS, CSS, SVG, manifest): comprimidos uma vez e guardados em memoria.
// - Respostas de texto (paginas e JSON) acima de 1 KB: gzip na hora.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TEXT = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg\+xml)/;
const STATIC_EXT = { '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json; charset=utf-8' };

function pick(req) {
  const ae = String(req.headers['accept-encoding'] || '');
  return /\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : null;
}

function staticCompressed(root) {
  const cache = new Map();
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const ext = path.extname(req.path);
    const type = STATIC_EXT[ext];
    const enc = type && pick(req);
    if (!enc) return next();
    const file = path.join(root, path.normalize(decodeURIComponent(req.path)).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(root)) return next();
    let st; try { st = fs.statSync(file); } catch { return next(); }
    if (!st.isFile() || st.size < 1024 || st.size > 5 * 1024 * 1024) return next();
    const key = `${file}|${st.mtimeMs}|${enc}`;
    let entry = cache.get(key);
    if (!entry) {
      const raw = fs.readFileSync(file);
      const body = enc === 'br' ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 10 } }) : zlib.gzipSync(raw, { level: 9 });
      entry = { body, etag: `"${enc}-${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"` };
      cache.set(key, entry);
      if (cache.size > 400) cache.delete(cache.keys().next().value);
    }
    res.set('Vary', 'Accept-Encoding');
    if (req.headers['if-none-match'] === entry.etag) return res.status(304).end();
    const versioned = typeof req.query.v === 'string' && /^\/(js|css|vendor)\//.test(req.path);
    res.set({ 'Content-Type': type, 'Content-Encoding': enc, ETag: entry.etag,
      'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : req.path === '/sw.js' ? 'no-cache' : process.env.NODE_ENV === 'production' ? 'public, max-age=3600' : 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : entry.body);
  };
}

/** gzip em res.send para textos maiores que 1 KB. */
function dynamic() {
  return (req, res, next) => {
    const send = res.send.bind(res);
    res.send = (body) => {
      try {
        if ((typeof body === 'string' || Buffer.isBuffer(body)) && !res.get('Content-Encoding') && req.method !== 'HEAD' && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
          const type = String(res.get('Content-Type') || (typeof body === 'string' ? 'text/html' : ''));
          const len = Buffer.byteLength(body);
          if (TEXT.test(type) && len > 1024 && res.statusCode !== 204 && res.statusCode !== 304) {
            if (!res.get('Content-Type')) res.type('html');
            res.set('Content-Encoding', 'gzip'); res.append('Vary', 'Accept-Encoding'); res.removeHeader('Content-Length');
            return send(zlib.gzipSync(typeof body === 'string' ? Buffer.from(body) : body, { level: 6 }));
          }
        }
      } catch { /* envia sem compressao */ }
      return send(body);
    };
    next();
  };
}

module.exports = { staticCompressed, dynamic };
