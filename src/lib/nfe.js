// Leitura do XML da NF-e (modelo 55/65, layout 4.00) sem dependencias externas.
const { HttpError } = require('./http');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));

/** Converte XML em arvore { name, attrs, children, text }. Ignora prefixos de namespace. */
function parseXml(xml) {
  xml = String(xml).replace(/^\uFEFF/, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new HttpError(400, 'XML inválido');
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) { top.text += m[1]; continue; }
    if (m[6] !== undefined) { if (m[6].trim()) top.text += decode(m[6]); continue; }
    const name = m[3].split(':').pop();
    if (m[2]) { if (stack.length > 1 && top.name === name) stack.pop(); else throw new HttpError(400, 'XML malformado'); continue; }
    const attrs = {};
    (m[4] || '').replace(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_, k, __, a, b) => { attrs[k.split(':').pop()] = decode(a ?? b ?? ''); });
    const node = { name, attrs, children: [], text: '' };
    top.children.push(node);
    if (!m[5]) stack.push(node);
  }
  if (stack.length !== 1) throw new HttpError(400, 'XML incompleto');
  return root;
}
const kid = (n, name) => n?.children.find((c) => c.name === name);
const kids = (n, name) => (n ? n.children.filter((c) => c.name === name) : []);
const path = (n, ...names) => names.reduce((x, k) => kid(x, k), n);
const txt = (n, ...names) => { const x = path(n, ...names); return x ? x.text.trim() : ''; };
const num = (n, ...names) => { const v = txt(n, ...names); return v ? Number(v) : 0; };
function find(n, name) { if (!n) return null; if (n.name === name) return n; for (const c of n.children) { const r = find(c, name); if (r) return r; } return null; }

/** Extrai o que interessa para a entrada da nota. */
function readNfe(xml) {
  if (!xml || String(xml).length > 5 * 1024 * 1024) throw new HttpError(400, 'Envie o XML da nota (até 5 MB)');
  const root = parseXml(xml);
  const inf = find(root, 'infNFe');
  if (!inf) throw new HttpError(400, 'Este arquivo não parece ser o XML de uma NF-e');
  const key = (inf.attrs.Id || '').replace(/^NFe/, '') || txt(find(root, 'infProt'), 'chNFe');
  if (!/^\d{44}$/.test(key)) throw new HttpError(400, 'Chave de acesso da NF-e não encontrada');
  const ide = kid(inf, 'ide'), emit = kid(inf, 'emit'), dest = kid(inf, 'dest'), tot = path(inf, 'total', 'ICMSTot');
  const ender = kid(emit, 'enderEmit');
  const prot = find(root, 'infProt');
  const items = kids(inf, 'det').map((det) => {
    const p = kid(det, 'prod');
    const lots = kids(p, 'rastro').map((r) => ({ lot: txt(r, 'nLote'), qty: num(r, 'qLote'), expires_on: txt(r, 'dVal') || null, made_on: txt(r, 'dFab') || null }));
    const med = kid(p, 'med');
    const ean = txt(p, 'cEAN');
    const imp = kid(det, 'imposto');
    const ipi = imp ? num(find(imp, 'IPITrib'), 'vIPI') : 0;
    const stv = imp && find(imp, 'vICMSST') ? Number(find(imp, 'vICMSST').text) || 0 : 0;
    return {
      n: Number(det.attrs.nItem) || 0, code: txt(p, 'cProd'), ean: /^\d{8,14}$/.test(ean) ? ean : '', name: txt(p, 'xProd'), ncm: txt(p, 'NCM'), cest: txt(p, 'CEST'), cfop: txt(p, 'CFOP'),
      unit: (txt(p, 'uCom') || 'UN').toUpperCase().slice(0, 6), qty: num(p, 'qCom'), unit_price: num(p, 'vUnCom'), total: num(p, 'vProd'),
      discount: num(p, 'vDesc'), freight: num(p, 'vFrete'), insurance: num(p, 'vSeg'), other: num(p, 'vOutro'), ipi, st: stv,
      lots: lots.length ? lots : med && txt(med, 'nLote') ? [{ lot: txt(med, 'nLote'), qty: num(med, 'qLote') || num(p, 'qCom'), expires_on: txt(med, 'dVal') || null }] : [],
    };
  });
  if (!items.length) throw new HttpError(400, 'A nota não tem itens');
  const dups = kids(path(inf, 'cobr'), 'dup').map((d) => ({ number: txt(d, 'nDup'), due_date: txt(d, 'dVenc'), amount: num(d, 'vDup') })).filter((d) => d.amount > 0);
  return {
    key, number: txt(ide, 'nNF'), series: txt(ide, 'serie'), model: txt(ide, 'mod'), issued_at: txt(ide, 'dhEmi') || txt(ide, 'dEmi'), nature: txt(ide, 'natOp'),
    type: txt(ide, 'tpNF') === '0' ? 'entrada' : 'saida', authorized: prot ? txt(prot, 'cStat') === '100' : null, protocol: prot ? txt(prot, 'nProt') : null,
    emitter: { document: txt(emit, 'CNPJ') || txt(emit, 'CPF'), name: txt(emit, 'xNome'), trade_name: txt(emit, 'xFant'), ie: txt(emit, 'IE'), phone: txt(ender, 'fone'), email: '',
      address: [txt(ender, 'xLgr') && `${txt(ender, 'xLgr')}, ${txt(ender, 'nro')}`, txt(ender, 'xBairro'), txt(ender, 'xMun') && `${txt(ender, 'xMun')}/${txt(ender, 'UF')}`, txt(ender, 'CEP')].filter(Boolean).join(' - ') },
    dest: { document: txt(dest, 'CNPJ') || txt(dest, 'CPF'), name: txt(dest, 'xNome') },
    totals: { products: num(tot, 'vProd'), freight: num(tot, 'vFrete'), insurance: num(tot, 'vSeg'), discount: num(tot, 'vDesc'), ipi: num(tot, 'vIPI'), st: num(tot, 'vST'), other: num(tot, 'vOutro'), total: num(tot, 'vNF') },
    items, duplicates: dups,
  };
}

/** Custo real de cada item: valor do produto - desconto + frete/seguro/outros/IPI/ST da propria linha. */
function itemCost(it) {
  return Math.round((it.total - it.discount + it.freight + it.insurance + it.other + it.ipi + it.st) * 100) / 100;
}

module.exports = { parseXml, readNfe, itemCost };
