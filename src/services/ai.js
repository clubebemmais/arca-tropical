// Assistente com IA da loja: responde perguntas sobre vendas, estoque e contas consultando os dados da propria loja
// (ferramentas somente de leitura) e escreve descricoes de produtos para o catalogo. Usa a API da Anthropic (Claude)
// com a chave do administrador do ARCA. Sem chave, as perguntas prontas sao respondidas pelo proprio sistema.
const db = require('../db');
const integ = require('../lib/integrations');
const { localDay } = require('../lib/day');

const MODEL = () => process.env.AI_MODEL || 'claude-opus-5-6';
const DAILY_LIMIT = () => Number(process.env.AI_DAILY_LIMIT || 60);
const brl = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const day = (s, def) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? s : def);
const TZ = "AT TIME ZONE 'America/Sao_Paulo'";

// ---------------- consultas (sempre filtradas pela loja) ----------------
const Q = {
  async vendas_periodo(cid, { inicio, fim }) {
    const today = localDay(); inicio = day(inicio, today); fim = day(fim, today);
    const t = (await db.query(`SELECT count(*)::int AS vendas, COALESCE(sum(total - COALESCE(returned_total,0)),0) AS faturamento, COALESCE(sum(total - COALESCE(returned_total,0) - cost_total + COALESCE(returned_cost,0)),0) AS lucro_bruto, COALESCE(sum(discount),0) AS descontos
      FROM sales WHERE company_id=$1 AND status='completed' AND (created_at ${TZ})::date BETWEEN $2 AND $3`, [cid, inicio, fim])).rows[0];
    const pm = (await db.query(`SELECT p.method AS forma, COALESCE(sum(p.amount),0) AS valor FROM payments p JOIN sales s ON s.id=p.sale_id
      WHERE s.company_id=$1 AND s.status='completed' AND (s.created_at ${TZ})::date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 2 DESC`, [cid, inicio, fim])).rows;
    const dias = (await db.query(`SELECT (created_at ${TZ})::date::text AS dia, count(*)::int AS vendas, sum(total) AS total FROM sales
      WHERE company_id=$1 AND status='completed' AND (created_at ${TZ})::date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 1 LIMIT 62`, [cid, inicio, fim])).rows;
    return { inicio, fim, vendas: t.vendas, faturamento: Number(t.faturamento), lucro_bruto: Number(t.lucro_bruto), descontos: Number(t.descontos), ticket_medio: t.vendas ? Number(t.faturamento) / t.vendas : 0,
      por_forma_de_pagamento: pm.map((r) => ({ forma: r.forma, valor: Number(r.valor) })), por_dia: dias.map((r) => ({ dia: r.dia, vendas: r.vendas, total: Number(r.total) })) };
  },
  async produtos_mais_vendidos(cid, { inicio, fim, limite }) {
    const today = localDay(); inicio = day(inicio, addDays(today, -29)); fim = day(fim, today);
    const rows = (await db.query(`SELECT COALESCE(p.name, i.description) AS produto, sum(i.quantity - COALESCE(i.returned_qty,0)) AS quantidade, sum(i.total) AS valor, sum(i.total - i.unit_cost * i.quantity) AS lucro
      FROM sale_items i JOIN sales s ON s.id=i.sale_id LEFT JOIN products p ON p.id=i.product_id
      WHERE s.company_id=$1 AND s.status='completed' AND (s.created_at ${TZ})::date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 3 DESC LIMIT $4`, [cid, inicio, fim, Math.min(Number(limite) || 10, 30)])).rows;
    return { inicio, fim, produtos: rows.map((r) => ({ produto: r.produto, quantidade: Number(r.quantidade), valor: Number(r.valor), lucro: Number(r.lucro) })) };
  },
  async estoque_parado(cid, { dias }) {
    const n = Math.min(Math.max(Number(dias) || 60, 7), 365);
    const rows = (await db.query(`SELECT p.name AS produto, sum(st.quantity) AS estoque, p.cost AS custo, sum(st.quantity) * p.cost AS valor_parado,
        (SELECT max(s.created_at) FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE i.product_id=p.id AND s.status='completed')::date::text AS ultima_venda
      FROM products p JOIN stock st ON st.product_id=p.id WHERE p.company_id=$1 AND p.active AND COALESCE(p.kind,'product') <> 'service'
      GROUP BY p.id HAVING sum(st.quantity) > 0 AND NOT EXISTS (SELECT 1 FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE i.product_id=p.id AND s.status='completed' AND s.created_at > now() - make_interval(days => $2))
      ORDER BY valor_parado DESC NULLS LAST LIMIT 30`, [cid, n])).rows;
    return { sem_vender_ha_dias: n, total_parado: rows.reduce((t, r) => t + Number(r.valor_parado || 0), 0), produtos: rows.map((r) => ({ produto: r.produto, estoque: Number(r.estoque), valor_parado: Number(r.valor_parado || 0), ultima_venda: r.ultima_venda || 'nunca vendeu' })) };
  },
  async estoque_baixo(cid) {
    const rows = (await db.query(`SELECT p.name AS produto, COALESCE(sum(st.quantity),0) AS estoque, p.min_stock AS minimo FROM products p LEFT JOIN stock st ON st.product_id=p.id
      WHERE p.company_id=$1 AND p.active AND p.min_stock > 0 AND COALESCE(p.kind,'product') <> 'service' GROUP BY p.id HAVING COALESCE(sum(st.quantity),0) <= p.min_stock ORDER BY 2 ASC LIMIT 40`, [cid])).rows;
    return { produtos: rows.map((r) => ({ produto: r.produto, estoque: Number(r.estoque), minimo: Number(r.minimo) })) };
  },
  async contas_resumo(cid) {
    const today = localDay();
    const rec = (await db.query(`SELECT COALESCE(sum(amount) FILTER (WHERE due_date < $2),0) AS atrasado, COALESCE(sum(amount) FILTER (WHERE due_date >= $2),0) AS a_vencer, count(DISTINCT customer_id) FILTER (WHERE due_date < $2) AS clientes_atrasados
      FROM accounts_receivable WHERE company_id=$1 AND status='open'`, [cid, today])).rows[0];
    const pay = (await db.query(`SELECT COALESCE(sum(amount - COALESCE(paid_amount,0)) FILTER (WHERE due_date < $2),0) AS atrasado, COALESCE(sum(amount - COALESCE(paid_amount,0)) FILTER (WHERE due_date BETWEEN $2 AND $3),0) AS proximos_7_dias
      FROM accounts_payable WHERE company_id=$1 AND status IN ('open','partial')`, [cid, today, addDays(today, 7)]).catch(() => ({ rows: [{ atrasado: 0, proximos_7_dias: 0 }] }))).rows[0];
    return { hoje: today, a_receber: { atrasado: Number(rec.atrasado), a_vencer: Number(rec.a_vencer), clientes_com_atraso: Number(rec.clientes_atrasados) }, a_pagar: { atrasado: Number(pay.atrasado), proximos_7_dias: Number(pay.proximos_7_dias) } };
  },
};

const range = { inicio: { type: 'string', description: 'Data inicial AAAA-MM-DD' }, fim: { type: 'string', description: 'Data final AAAA-MM-DD' } };
const TOOLS = [
  { name: 'vendas_periodo', description: 'Faturamento, número de vendas, ticket médio, lucro bruto, descontos, formas de pagamento e vendas por dia num período.', input_schema: { type: 'object', properties: range, required: ['inicio', 'fim'], additionalProperties: false } },
  { name: 'produtos_mais_vendidos', description: 'Produtos mais vendidos (por valor) num período, com quantidade e lucro.', input_schema: { type: 'object', properties: { ...range, limite: { type: 'integer', description: 'Quantos produtos (até 30)' } }, required: ['inicio', 'fim', 'limite'], additionalProperties: false } },
  { name: 'estoque_parado', description: 'Produtos com estoque que não vendem há N dias, com o valor parado a preço de custo.', input_schema: { type: 'object', properties: { dias: { type: 'integer', description: 'Dias sem venda (7 a 365)' } }, required: ['dias'], additionalProperties: false } },
  { name: 'estoque_baixo', description: 'Produtos no estoque mínimo ou abaixo dele.', input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } },
  { name: 'contas_resumo', description: 'Resumo do crediário/contas a receber (atrasado e a vencer) e das contas a pagar (atrasadas e dos próximos 7 dias).', input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } },
].map((t) => ({ ...t, strict: true }));

// ---------------- perguntas prontas (funcionam sem a chave da IA) ----------------
const QUICK = {
  vendas_hoje: 'Quanto vendi hoje?', vendas_semana: 'Quanto vendi nos últimos 7 dias?', vendas_mes: 'Quanto vendi neste mês?',
  mais_vendidos: 'Quais produtos mais venderam nos últimos 30 dias?', parados: 'O que está parado no estoque?', estoque_baixo: 'O que está acabando no estoque?', contas: 'Como estão as contas a receber e a pagar?',
};
async function quick(cid, key) {
  const today = localDay();
  const vend = async (inicio, titulo) => { const v = await Q.vendas_periodo(cid, { inicio, fim: today }); return `${titulo}: **${brl(v.faturamento)}** em ${v.vendas} venda(s)${v.vendas ? `, ticket médio de ${brl(v.ticket_medio)} e lucro bruto de ${brl(v.lucro_bruto)}` : ''}.${v.por_forma_de_pagamento.length ? '\n\nPor forma de pagamento: ' + v.por_forma_de_pagamento.map((p) => `${PAY[p.forma] || p.forma} ${brl(p.valor)}`).join(' · ') : ''}`; };
  if (key === 'vendas_hoje') return vend(today, 'Hoje');
  if (key === 'vendas_semana') return vend(addDays(today, -6), 'Nos últimos 7 dias');
  if (key === 'vendas_mes') return vend(today.slice(0, 8) + '01', 'Neste mês');
  if (key === 'mais_vendidos') { const r = await Q.produtos_mais_vendidos(cid, { limite: 10 }); return r.produtos.length ? 'Mais vendidos nos últimos 30 dias:\n' + r.produtos.map((p, i) => `${i + 1}. ${p.produto}: ${fmtQ(p.quantidade)} un · ${brl(p.valor)}`).join('\n') : 'Nenhuma venda nos últimos 30 dias.'; }
  if (key === 'parados') { const r = await Q.estoque_parado(cid, { dias: 60 }); return r.produtos.length ? `Há **${brl(r.total_parado)}** parados (a preço de custo) em produtos sem venda há 60 dias:\n` + r.produtos.slice(0, 15).map((p) => `• ${p.produto}: ${fmtQ(p.estoque)} un · ${brl(p.valor_parado)} · última venda: ${p.ultima_venda === 'nunca vendeu' ? 'nunca' : p.ultima_venda.split('-').reverse().join('/')}`).join('\n') + '\n\nDica: faça uma promoção ou um combo com esses itens.' : 'Ótimo: nenhum produto com estoque está parado há mais de 60 dias.'; }
  if (key === 'estoque_baixo') { const r = await Q.estoque_baixo(cid); return r.produtos.length ? 'No mínimo ou abaixo dele:\n' + r.produtos.map((p) => `• ${p.produto}: ${fmtQ(p.estoque)} (mínimo ${fmtQ(p.minimo)})`).join('\n') : 'Nenhum produto abaixo do estoque mínimo.'; }
  if (key === 'contas') { const r = await Q.contas_resumo(cid); return `A receber: **${brl(r.a_receber.atrasado)} atrasado** (${r.a_receber.clientes_com_atraso} cliente(s)) e ${brl(r.a_receber.a_vencer)} a vencer.\nA pagar: ${brl(r.a_pagar.atrasado)} atrasado e ${brl(r.a_pagar.proximos_7_dias)} nos próximos 7 dias.`; }
  throw new Error('Pergunta desconhecida');
}
const PAY = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', transfer: 'Transferência', store_credit: 'Crediário', balance: 'Saldo', exchange: 'Troca' };
const fmtQ = (n) => String(Number(n)).replace('.', ',');

function enabled() { return Boolean(integ.get('anthropic_api_key')); }
function client() {
  const Anthropic = require('@anthropic-ai/sdk');
  const A = Anthropic.default || Anthropic;
  return new A({ apiKey: integ.get('anthropic_api_key'), ...(process.env.ANTHROPIC_BASE_URL ? { baseURL: process.env.ANTHROPIC_BASE_URL } : {}) });
}

async function usedToday(cid) {
  return (await db.query("SELECT count(*)::int AS n FROM ai_questions WHERE company_id=$1 AND mode<>'quick' AND created_at > now() - interval '24 hours'", [cid])).rows[0].n;
}

function textOf(msg) { return (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(); }

async function create(c, params) {
  // fallbacks: se o modelo recusar por seguranca, a propria API tenta de novo num modelo alternativo
  return c.beta.messages.create({ ...params, model: MODEL(), betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
}

/** Pergunta livre: Claude decide quais consultas fazer e responde em portugues. */
async function ask(cid, store, question, history = []) {
  const c = client();
  const system = `Você é o assistente do sistema ARCA na loja "${store.trade_name}"${store.business ? ` (${store.business})` : ''}. Hoje é ${localDay()} (fuso de São Paulo).
Responda em português do Brasil, de forma curta e prática, para o dono de um pequeno comércio. Use as ferramentas para buscar os números da loja; nunca invente valores.
Valores em reais no formato R$ 1.234,56 e datas em DD/MM/AAAA. Quando fizer sentido, termine com uma sugestão de ação concreta.
Você só consulta dados: não altera nada no sistema. Se a pergunta não tiver relação com a loja, diga com educação que só ajuda com o negócio.`;
  const messages = [...history.slice(-6).map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.content).slice(0, 4000) })), { role: 'user', content: question }];
  for (let turn = 0; turn < 6; turn++) {
    const res = await create(c, { max_tokens: 16000, system, tools: TOOLS, output_config: { effort: 'low' }, messages });
    if (res.stop_reason === 'refusal') return 'Não consigo responder essa pergunta. Tente perguntar sobre vendas, estoque ou contas da loja.';
    if (res.stop_reason !== 'tool_use') return textOf(res) || 'Não encontrei uma resposta. Tente perguntar de outro jeito.';
    messages.push({ role: 'assistant', content: res.content });
    const results = [];
    for (const b of res.content.filter((x) => x.type === 'tool_use')) {
      try {
        if (!Q[b.name]) throw new Error('Ferramenta desconhecida');
        results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(await Q[b.name](cid, b.input || {})) });
      } catch (e) { results.push({ type: 'tool_result', tool_use_id: b.id, content: 'Erro: ' + e.message, is_error: true }); }
    }
    messages.push({ role: 'user', content: results });
  }
  return 'A pergunta ficou complexa demais. Tente dividir em perguntas menores.';
}

/** Descricao curta e vendedora de um produto para o catalogo online. */
async function describe(store, product) {
  const c = client();
  const res = await create(c, {
    max_tokens: 2000, output_config: { effort: 'low' },
    system: 'Você escreve descrições de produtos para o catálogo online de pequenos comércios brasileiros. Escreva em português do Brasil, 2 a 4 frases, tom simples e vendedor, sem inventar especificações técnicas, preços, garantias ou promessas que não estejam nos dados. Responda só com a descrição, sem título e sem aspas.',
    messages: [{ role: 'user', content: `Loja: ${store.trade_name}${store.business ? ` (${store.business})` : ''}\nProduto: ${product.name}${product.brand ? `\nMarca: ${product.brand}` : ''}${product.category ? `\nCategoria: ${product.category}` : ''}${product.unit ? `\nUnidade: ${product.unit}` : ''}${product.description ? `\nDescrição atual: ${product.description}` : ''}` }],
  });
  if (res.stop_reason === 'refusal') throw new Error('Não foi possível escrever a descrição deste produto');
  return textOf(res).replace(/^["“]|["”]$/g, '').slice(0, 1500);
}

module.exports = { enabled, ask, describe, quick, QUICK, usedToday, DAILY_LIMIT, Q, TOOLS };
