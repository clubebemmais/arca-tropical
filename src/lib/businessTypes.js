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

/** Grava o tipo de comercio da empresa e liga as funcoes tipicas do ramo. Nada e apagado. type=null limpa a escolha. */
async function applyBusinessType(companyId, type, showAll) {
  const db = require('../db');
  if (type !== undefined) {
    if (type !== null && !TYPES[type]) throw new Error('Tipo de comércio inválido');
    await db.query('UPDATE companies SET business_type=$2, updated_at=now() WHERE id=$1', [companyId, type]);
    const f = type ? TYPES[type].features : [];
    if (f.length) await require('./storeSettings').patch(companyId, { ...(f.includes('tables') ? { tables: { enabled: true } } : {}), ...(f.includes('services') ? { services: { enabled: true } } : {}) });
  }
  if (showAll !== undefined) await db.query('UPDATE companies SET business_show_all=$2 WHERE id=$1', [companyId, !!showAll]);
}
module.exports = { TYPES, KEYS: Object.keys(TYPES), applyBusinessType };
