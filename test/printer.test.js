const { test } = require('node:test');
const assert = require('node:assert/strict');
const { thermalReceipt, escpos, thermalCols } = require('../public/js/printer.js');

const sale = { id: 4321, created_at: '2026-12-21T12:00:00Z', company: 'Mercadinho São João', company_info: { cnpj: '12.345.678/0001-90', address: 'Rua das Flores, 100, Centro, Campinas/SP' },
  items: [{ name: 'Queijo minas frescal produção artesanal', quantity: 0.735, unit_price: 39.9, discount: 0, total: 29.33 }, { name: 'Pão', quantity: 2, unit_price: 1.5, discount: 0.5, total: 2.5 }],
  subtotal: 32.33, discount: 0.5, total: 31.83, payments: [{ method: 'cash', amount: 31.83 }], change: 18.17, seller: 'Ana', status: 'completed' };

test('cupom termico: colunas de 58 e 80 mm, valores e linhas que cabem no papel', () => {
  for (const w of [58, 80]) {
    const txt = thermalReceipt(sale, { width: w, footer: 'Obrigado pela preferência!' });
    const n = thermalCols(w);
    for (const l of txt.split('\n')) assert.ok(l.replace(/^(<C>|<B>|<BIG>)+/, '').length <= n, `linha passa de ${n}: ${l}`);
    assert.match(txt, /TOTAL\s+R\$ 31,83/);
    assert.match(txt, /0,735 x R\$ 39,90/);
    assert.match(txt, /Troco\s+R\$ 18,17/);
    assert.match(txt, /Documento sem valor fiscal/);
  }
});

test('ESC/POS: inicializa, corta o papel e trata acentos conforme a opcao', () => {
  const t = '<C><BIG>Pão de açúcar\nTOTAL';
  const a = escpos(t, { charset: 'ascii' });
  assert.deepEqual([...a.slice(0, 2)], [0x1b, 0x40]);
  assert.deepEqual([...a.slice(-4)], [0x1d, 0x56, 0x42, 0x00]);
  assert.ok(!a.some((b) => b > 0x7f), 'sem acentos so tem ASCII');
  assert.ok(Buffer.from(a).toString('latin1').includes('Pao de acucar'));
  const p = escpos(t, { charset: 'cp860' });
  assert.ok([...p].includes(0x84) && [...p].includes(0x87), 'ã e ç na tabela CP860');
  const w = escpos(t, { charset: 'cp1252' });
  assert.ok([...w].includes(0xe3), 'ã no Windows-1252');
});
