// Sugere artigos da Central de ajuda (treinamentos) a partir do texto de um chamado.
const fs = require('fs');
const path = require('path');

let cache = null;
function lessons() {
  if (cache) return cache;
  try {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'community.js'), 'utf8');
    const i = src.indexOf('const TRAINING = ['); const j = src.indexOf('\n];', i);
    const mods = require('vm').runInNewContext('(' + src.slice(i + 'const TRAINING = '.length, j + 2) + ')', {}, { timeout: 500 });
    cache = mods.flatMap((m) => m.lessons.map((l) => ({ id: l.id, module: m.title, title: l.title, text: [l.title, ...(l.steps || []), l.tip || ''].join(' ') })));
  } catch (e) { console.error('[ajuda]', e.message); cache = []; }
  return cache;
}
const STOP = new Set('a o e de da do das dos em no na nos nas um uma para por com sem que nao não como meu minha eu ele ela se ao os as ou mais muito esta está estou foi ser ter tem nem ja já sistema loja quero preciso consigo consegue fazer favor ola olá bom dia boa tarde noite obrigado'.split(' '));
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (s) => norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
const stem = (w) => w.replace(/(oes|aes|ais|eis|ns|s)$/, '').replace(/(ando|endo|indo|ar|er|ir|ado|ido|cao|coes)$/, '').slice(0, 7);

/** Melhores artigos para o texto (ate `limit`), com pontuacao minima. */
function suggest(text, limit = 3) {
  const q = [...new Set(words(text).map(stem))].filter((w) => w.length > 2);
  if (!q.length) return [];
  return lessons().map((l) => {
    const t = new Set(words(l.title).map(stem)); const b = new Set(words(l.text).map(stem));
    const score = q.reduce((s, w) => s + (t.has(w) ? 3 : 0) + (b.has(w) ? 1 : 0), 0);
    return { id: l.id, module: l.module, title: l.title, url: `/ajuda/${l.id}`, score };
  }).filter((x) => x.score >= 3).sort((a, b) => b.score - a.score).slice(0, limit);
}

module.exports = { suggest, lessons };
