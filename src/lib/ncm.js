// Sugestao de NCM para itens comuns de varejo, a partir do nome do produto.
// E apenas uma sugestao: a classificacao fiscal correta deve ser confirmada pelo contador da loja.
// Itens mais especificos vem antes dos genericos (ex.: "leite em po" antes de "leite").
const LIST = [
  ['10063011', 'Arroz parboilizado, polido ou brunido', ['arroz parboilizado']],
  ['10063021', 'Arroz não parboilizado, polido ou brunido (branco)', ['arroz']],
  ['07133319', 'Feijão comum preto', ['feijao preto']],
  ['07133399', 'Feijão comum (carioca e outros)', ['feijao']],
  ['17011400', 'Açúcar de cana (cristal)', ['acucar cristal']],
  ['17019900', 'Açúcar refinado', ['acucar']],
  ['21011110', 'Café solúvel', ['cafe soluvel']],
  ['09012100', 'Café torrado, não descafeinado (grão ou moído)', ['cafe']],
  ['15079011', 'Óleo de soja refinado, em recipientes de até 5 L', ['oleo de soja']],
  ['15092000', 'Azeite de oliva extravirgem', ['azeite']],
  ['04022110', 'Leite em pó integral', ['leite em po']],
  ['04029900', 'Leite condensado', ['leite condensado']],
  ['04011010', 'Leite UHT desnatado', ['leite desnatado']],
  ['04012010', 'Leite UHT integral ou semidesnatado', ['leite']],
  ['19023000', 'Massa instantânea (pré-cozida)', ['macarrao instantaneo', 'lamen', 'miojo']],
  ['19021100', 'Massa alimentícia não cozida, com ovos', ['macarrao com ovos', 'massa com ovos']],
  ['19021900', 'Massa alimentícia não cozida, sem ovos', ['macarrao', 'espaguete', 'penne', 'parafuso']],
  ['11010010', 'Farinha de trigo', ['farinha de trigo']],
  ['11022000', 'Farinha de milho (fubá)', ['fuba']],
  ['11062000', 'Farinha de mandioca', ['farinha de mandioca']],
  ['11081200', 'Amido de milho', ['amido de milho']],
  ['22021000', 'Refrigerante', ['refrigerante']],
  ['22011000', 'Água mineral', ['agua mineral']],
  ['22030000', 'Cerveja de malte', ['cerveja']],
  ['04062000', 'Queijo ralado ou em pó', ['queijo ralado']],
  ['04061010', 'Queijo mussarela', ['mucarela', 'mussarela', 'muzzarella']],
  ['04032000', 'Iogurte', ['iogurte']],
  ['04051000', 'Manteiga', ['manteiga']],
  ['15171000', 'Margarina', ['margarina']],
  ['04072100', 'Ovos de galinha frescos', ['ovos', 'ovo']],
  ['19059010', 'Pão de forma', ['pao de forma']],
  ['19054000', 'Torradas', ['torrada']],
  ['19053100', 'Biscoito doce', ['biscoito recheado', 'bolacha recheada', 'biscoito doce', 'biscoito maisena', 'wafer']],
  ['19059020', 'Biscoito salgado (água e sal, cream cracker)', ['cream cracker', 'agua e sal', 'biscoito salgado']],
  ['19059090', 'Outros produtos de padaria (pão francês, bolo)', ['pao frances', 'bolo', 'pao de queijo']],
  ['18069000', 'Achocolatado em pó e bombons', ['achocolatado', 'bombom']],
  ['18063210', 'Chocolate em barra (não recheado)', ['chocolate em barra', 'barra de chocolate']],
  ['48181000', 'Papel higiênico', ['papel higienico']],
  ['48182000', 'Papel toalha', ['papel toalha']],
  ['48183000', 'Guardanapo de papel', ['guardanapo']],
  ['34025000', 'Sabão em pó, detergente e lava-roupas (varejo)', ['sabao em po', 'sabao liquido', 'detergente', 'lava roupas', 'lava loucas']],
  ['34011900', 'Sabão em barra', ['sabao em barra']],
  ['34011190', 'Sabonete', ['sabonete']],
  ['28289011', 'Água sanitária (hipoclorito de sódio)', ['agua sanitaria', 'cloro']],
  ['33061000', 'Creme dental', ['creme dental', 'pasta de dente']],
  ['33062000', 'Fio dental', ['fio dental']],
  ['96032100', 'Escova de dentes', ['escova de dente']],
  ['33051000', 'Xampu', ['shampoo', 'xampu']],
  ['33059000', 'Condicionador e outros para cabelo', ['condicionador']],
  ['96190000', 'Fraldas e absorventes', ['fralda', 'absorvente']],
  ['08039000', 'Banana', ['banana']],
  ['08081000', 'Maçã', ['maca']],
  ['08051000', 'Laranja', ['laranja']],
  ['08055000', 'Limão', ['limao']],
  ['07020000', 'Tomate', ['tomate']],
  ['07019000', 'Batata', ['batata']],
  ['07031019', 'Cebola', ['cebola']],
  ['07032090', 'Alho', ['alho']],
  ['07061000', 'Cenoura', ['cenoura']],
  ['02071200', 'Frango inteiro congelado', ['frango inteiro', 'frango congelado']],
  ['02071400', 'Cortes de frango congelados', ['peito de frango', 'coxa de frango', 'sobrecoxa', 'file de frango', 'asa de frango']],
  ['02013000', 'Carne bovina fresca ou refrigerada, desossada', ['carne bovina', 'patinho', 'alcatra', 'picanha', 'acem', 'contrafile', 'maminha', 'fraldinha', 'coxao']],
  ['16010000', 'Embutidos (linguiça, salsicha, mortadela)', ['linguica', 'salsicha', 'mortadela', 'salame']],
  ['16024100', 'Presunto', ['presunto']],
  ['22090000', 'Vinagre', ['vinagre']],
  ['21039011', 'Maionese', ['maionese']],
  ['21032010', 'Ketchup', ['ketchup', 'catchup']],
  ['23091000', 'Ração para cães e gatos (varejo)', ['racao']],
  ['44029000', 'Carvão vegetal', ['carvao']],
];

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const fmtNcm = (c) => `${c.slice(0, 4)}.${c.slice(4, 6)}.${c.slice(6)}`;

/** Melhor sugestao para o nome (ou null). */
function suggest(name) {
  const n = ` ${norm(name)} `;
  let best = null;
  for (const [code, desc, kws] of LIST) {
    for (const k of kws) {
      let pos = n.indexOf(` ${k} `);
      if (pos < 0) pos = n.indexOf(` ${k}s `);
      // vence a palavra que aparece primeiro no nome; empate: a mais especifica (mais longa)
      if (pos >= 0 && (!best || pos < best.pos || (pos === best.pos && k.length > best.kw.length))) best = { ncm: code, ncm_fmt: fmtNcm(code), description: desc, kw: k, pos };
    }
  }
  if (!best) return null;
  const { kw, pos, ...out } = best;
  return out;
}
function search(q) {
  const n = norm(q).replace(/ /g, '');
  const t = norm(q);
  if (!t) return [];
  return LIST.filter(([code, desc, kws]) => code.startsWith(n) || norm(desc).includes(t) || kws.some((k) => k.includes(t)))
    .slice(0, 20).map(([code, desc]) => ({ ncm: code, ncm_fmt: fmtNcm(code), description: desc }));
}
module.exports = { suggest, search, LIST };
