// Consulta dados publicos de um codigo de barras (Open Food Facts, base colaborativa e gratuita).
// Usada so para sugerir nome, marca e foto no cadastro: a loja confere antes de salvar.
let fetcher = (...a) => fetch(...a);
const cache = new Map();

async function lookup(code) {
  if (!/^\d{8,14}$/.test(code)) return null;
  if (cache.has(code)) return cache.get(code);
  let out = null, answered = false;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetcher(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_pt,generic_name_pt,brands,quantity,image_front_url,image_url`,
      { signal: ctrl.signal, headers: { 'User-Agent': 'ArcaTropicalSistemas/1.0 (contato via arcasistemas.online)' } });
    clearTimeout(t);
    answered = res.ok || res.status === 404;
    if (res.ok) {
      const j = await res.json();
      const p = j && j.status === 1 ? j.product : null;
      const name = p && (p.product_name_pt || p.product_name || p.generic_name_pt);
      if (name) {
        const qty = p.quantity && !String(name).toLowerCase().includes(String(p.quantity).toLowerCase()) ? ` ${p.quantity}` : '';
        const img = p.image_front_url || p.image_url || null;
        out = { name: `${String(name).trim()}${qty}`.slice(0, 120), brand: p.brands ? String(p.brands).split(',')[0].trim().slice(0, 60) : null,
          image_url: img && /^https:\/\//.test(img) ? img : null, source: 'Open Food Facts' };
      }
    }
  } catch { out = null; }
  if (cache.size > 2000) cache.clear();
  if (answered) cache.set(code, out); // falha de rede nao fica em cache
  return out;
}
module.exports = { lookup, setFetcher: (f) => { fetcher = f; cache.clear(); } };
