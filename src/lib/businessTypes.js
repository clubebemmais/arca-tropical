// Tipos de comercio. Define o que aparece primeiro no painel de cada loja (nada e apagado: "mostrar tudo" volta todas as funcoes).
// focus: o painel do negocio usa este conjunto de indicadores. features: funcoes ligadas ao escolher o tipo.
const TYPES = {
  varejo: { label: 'Loja / varejo em geral', icon: '🏬', focus: 'retail', features: [] },
  mercadinho: { label: 'Mercadinho / mercearia', icon: '🛒', focus: 'grocery', features: [] },
  farmacia: { label: 'Farmácia / drogaria', icon: '💊', focus: 'grocery', features: [] },
  petshop: { label: 'Pet shop', icon: '🐾', focus: 'agenda', features: ['services'] },
  academia: { label: 'Academia / estúdio', icon: '🏋️', focus: 'gym', features: ['plans', 'services'] },
  oficina: { label: 'Oficina mecânica', icon: '🔧', focus: 'service', features: ['services'] },
  celulares: { label: 'Loja de celulares', icon: '📱', focus: 'service', features: ['services'] },
  assistencia: { label: 'Assistência técnica', icon: '🛠️', focus: 'service', features: ['services'] },
  bar_restaurante: { label: 'Bar e restaurante', icon: '🍽️', focus: 'food', features: ['tables'] },
  lanchonete: { label: 'Lanchonete / padaria', icon: '🥖', focus: 'food', features: ['tables'] },
  roupas: { label: 'Loja de roupas e calçados', icon: '👗', focus: 'retail', features: [] },
  material: { label: 'Material de construção', icon: '🧱', focus: 'retail', features: [] },
  salao: { label: 'Salão de beleza / barbearia', icon: '💇', focus: 'agenda', features: ['services', 'plans'] },
  conveniencia: { label: 'Conveniência / distribuidora', icon: '🥤', focus: 'grocery', features: ['tables'] },
  servicos: { label: 'Prestação de serviços', icon: '🧰', focus: 'service', features: ['services', 'plans'] },
};
module.exports = { TYPES, KEYS: Object.keys(TYPES) };
