// Preco efetivo de um produto: promocao dentro do periodo e preco de atacado por quantidade.
// A mesma regra roda no PDV (public/js/core.js -> productUnitPrice) para o caixa mostrar o valor certo.
const { localDay } = require('./day');
const r2 = (v) => Math.round(Number(v) * 100) / 100;

function promoActive(p, day = localDay()) {
  if (p.promo_price == null || p.promo_price === '') return false;
  if (p.promo_start && day < String(p.promo_start).slice(0, 10)) return false;
  if (p.promo_end && day > String(p.promo_end).slice(0, 10)) return false;
  return true;
}
/** Retorna { price, rule } onde rule e 'normal' | 'promo' | 'wholesale'. */
function unitPrice(p, qty = 1, day = localDay()) {
  let price = r2(p.price), rule = 'normal';
  if (promoActive(p, day)) { price = r2(p.promo_price); rule = 'promo'; }
  if (p.wholesale_price != null && p.wholesale_min_qty != null && Number(qty) >= Number(p.wholesale_min_qty) && Number(p.wholesale_price) < price) {
    price = r2(p.wholesale_price); rule = 'wholesale';
  }
  return { price, rule };
}
module.exports = { unitPrice, promoActive };
