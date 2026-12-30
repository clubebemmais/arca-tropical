// Robo de atendimento da loja: responde sozinho (situacao do conserto, horario e endereco, garantia, duvidas
// frequentes) e passa a conversa para um atendente quando nao resolve.
const db = require('../db');
const storeSettings = require('../lib/storeSettings');

const DEFAULTS = {
  enabled: false,
  greeting: 'Olá! Sou o atendimento automático da loja. Posso ver como está o seu conserto, informar horário, endereço e garantia, ou chamar um atendente.',
  hours: '',
  address: '',
  warranty: 'Os serviços têm garantia a partir da entrega. A garantia cobre o serviço realizado e as peças trocadas, e não cobre quedas, líquidos ou mau uso.',
  handoff: 'Certo! Já chamei um atendente da loja. Ele vai responder aqui mesmo, é só aguardar.',
  faq: [
    { q: 'Quanto tempo demora o conserto?', a: 'Depende do defeito e da disponibilidade da peça. Na maioria dos casos fica pronto em 1 a 3 dias úteis. Você recebe um aviso quando estiver pronto.' },
    { q: 'Vocês fazem orçamento?', a: 'Sim! Traga o aparelho até a loja para avaliarmos. Depois da avaliação passamos o valor antes de fazer qualquer serviço.' },
    { q: 'Quais formas de pagamento vocês aceitam?', a: 'Aceitamos Pix, dinheiro e cartão de débito e crédito.' },
  ],
  ai: false,
};

const OS_ST = { open: 'Recebido, aguardando avaliação', scheduled: 'Agendado', in_progress: 'Em conserto', waiting: 'Aguardando (peça ou aprovação do orçamento)', done: '✅ Pronto para retirar', delivered: 'Entregue', cancelled: 'Cancelado' };
const MENU = [['os', '📱 Como está o meu conserto?'], ['hours', '🕒 Horário e endereço'], ['warranty', '🛡️ Garantia'], ['faq', '❓ Outras dúvidas'], ['human', '👤 Falar com um atendente']];
const AFTER = [['yes', '👍 Resolveu, obrigado'], ['human', '👤 Falar com um atendente'], ['menu', '☰ Ver opções']];

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set('a o as os de da do das dos e em no na nos nas um uma para por com que eu voce voces meu minha qual quais como quanto e ta esta tem ter vcs vc pra pro me se ja ou ao sim nao the'.split(' '));
const words = (s) => norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w));
const digits = (s) => String(s || '').replace(/\D/g, '');
const money = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function settingsOf(companyId) {
  const s = await storeSettings.get(companyId);
  return { ...DEFAULTS, ...(s.helpdesk || {}) };
}

/** Ordens de servico do cliente da conversa (pelo telefone informado). */
async function ordersFor(companyId, phone) {
  const d = digits(phone).slice(-8);
  if (d.length < 8) return [];
  return (await db.query(`SELECT s.id, s.number, s.title, s.status, s.price, s.items, s.equipment, s.media_token, s.created_at, a.name AS asset_name
    FROM service_orders s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN customer_assets a ON a.id=s.asset_id
    WHERE s.company_id=$1 AND s.kind='os' AND s.status <> 'cancelled'
      AND (right(regexp_replace(COALESCE(s.phone,''), '\\D', '', 'g'), 8)=$2 OR right(regexp_replace(COALESCE(c.whatsapp,''), '\\D', '', 'g'), 8)=$2 OR right(regexp_replace(COALESCE(c.phone,''), '\\D', '', 'g'), 8)=$2)
    ORDER BY (s.status='delivered'), s.id DESC LIMIT 5`, [companyId, d])).rows;
}
const osTotal = (o) => Number(o.price || 0) + (o.items || []).reduce((t, i) => t + Number(i.quantity || 0) * Number(i.unit_price || 0), 0);
function osText(list, base) {
  if (!list.length) return null;
  return list.map((o) => {
    const item = o.asset_name || o.equipment;
    const tot = osTotal(o);
    return `🛠️ OS nº ${o.number}${item ? ` · ${item}` : ''}\n${o.title}\nSituação: ${OS_ST[o.status] || o.status}${tot > 0 && ['done', 'waiting'].includes(o.status) ? `\nValor: ${money(tot)}` : ''}${o.media_token ? `\nFotos do serviço: ${base}/os/${o.media_token}` : ''}`;
  }).join('\n\n');
}

/** Procura a duvida frequente mais parecida com a pergunta. */
function faqMatch(faq, text) {
  const q = new Set(words(text));
  if (!q.size) return null;
  let best = null;
  for (const f of faq) {
    const fw = new Set(words(f.q + ' ' + (f.k || '')));
    const aw = new Set(words(f.a));
    let score = 0;
    for (const w of q) { if (fw.has(w)) score += 2; else if (aw.has(w)) score += 0.5; else if ([...fw].some((x) => x.length > 4 && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))))) score += 1; }
    const rel = score / Math.max(2, q.size);
    if (!best || rel > best.rel) best = { f, rel, score };
  }
  return best && best.score >= 2 && best.rel >= 0.5 ? best.f : null;
}

const INTENTS = [
  ['human', /\b(atendente|humano|pessoa|falar com (alguem|voces|a loja)|reclama|gerente|dono)\b/],
  ['os', /\b(conserto|consertad|aparelho|celular|pronto|pronta|status|situacao|andamento|ordem de servico|\bos\b|ficou bom|ja ta|ja esta|buscar|retirar|notebook|tablet|carro|veiculo)\b/],
  ['hours', /\b(horario|hora|abre|abert|fecha|funciona|endereco|onde fica|localiza|como chego|sabado|domingo|feriado)\b/],
  ['warranty', /\b(garantia|defeito de novo|voltou a dar|deu problema de novo)\b/],
  ['yes', /^(ok|obrigad[oa]|valeu|resolveu|era isso|perfeito|show|beleza|blz)\b/],
  ['menu', /^(menu|opcoes|inicio|oi|ola|bom dia|boa tarde|boa noite)$/],
];

/** Resposta opcional com IA (so com a chave da Anthropic e a opcao ligada pela loja). */
async function aiAnswer(company, cfg, chat, text, osInfo) {
  const ai = require('./ai');
  if (!cfg.ai || !ai.enabled()) return null;
  const used = (await db.query("SELECT count(*)::int n FROM helpdesk_messages WHERE company_id=$1 AND sender='bot' AND options @> '[[\"ai\"]]'::jsonb AND created_at > now() - interval '24 hours'", [company.id])).rows[0].n;
  if (used >= 300) return null;
  try {
    const Anthropic = require('@anthropic-ai/sdk'); const A = Anthropic.default || Anthropic;
    const integ = require('../lib/integrations');
    const c = new A({ apiKey: integ.get('anthropic_api_key'), ...(process.env.ANTHROPIC_BASE_URL ? { baseURL: process.env.ANTHROPIC_BASE_URL } : {}) });
    const info = [`Loja: ${company.trade_name}`, cfg.hours && `Horário: ${cfg.hours}`, cfg.address && `Endereço: ${cfg.address}`, cfg.warranty && `Garantia: ${cfg.warranty}`,
      ...cfg.faq.map((f) => `Pergunta frequente: ${f.q}\nResposta: ${f.a}`), osInfo ? `Ordens de serviço deste cliente:\n${osInfo}` : 'Nenhuma ordem de serviço encontrada para o telefone deste cliente.'].filter(Boolean).join('\n\n');
    const res = await c.beta.messages.create({ model: process.env.AI_MODEL || 'claude-opus-5-6', max_tokens: 1500, output_config: { effort: 'low' }, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
      system: `Você é o atendimento automático de uma assistência técnica no Brasil. Responda em português, em 1 a 3 frases curtas e educadas, usando SOMENTE as informações abaixo. Não invente preços, prazos, diagnósticos nem promessas. Se a resposta não estiver nas informações, ou se o cliente pedir orçamento, reclamar ou quiser negociar, responda exatamente TRANSFERIR.\n\n${info}`,
      messages: [{ role: 'user', content: String(text).slice(0, 1000) }] });
    if (res.stop_reason === 'refusal') return null;
    const out = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!out || /TRANSFERIR/.test(out)) return null;
    return out.slice(0, 1200);
  } catch (e) { console.error('[atendimento] IA', e.message); return null; }
}

/**
 * Recebe o que o cliente fez (texto livre ou botao) e devolve as respostas do robo.
 * @returns {{ replies: {body:string, options?:string[][]}[], handoff?: boolean, resolved?: boolean, miss?: boolean }}
 */
async function respond({ company, cfg, chat, text, action, base }) {
  let intent = action || null;
  const t = norm(text);
  if (!intent && /^\d{1,6}$/.test(t)) intent = 'os';
  const PRICE = /\b(orcamento|preco|precos|quanto custa|custa quanto|valor|quanto fica|quanto sai|quanto e)\b/;
  const price = !intent && PRICE.test(t) && !INTENTS[0][1].test(t);
  if (!intent && !price) for (const [k, re] of INTENTS) if (re.test(t)) { intent = k; break; }
  if (!intent && t) {
    // pergunta de preco: so responde se houver uma duvida frequente sobre preco; se nao, chama um atendente
    const f = faqMatch(price ? cfg.faq.filter((x) => PRICE.test(norm(x.q + ' ' + x.a))) : cfg.faq, text);
    if (f) return { replies: [{ body: f.a, options: AFTER }] };
    if (price) return { replies: [{ body: 'Para orçamento, um atendente precisa avaliar. Vou chamar alguém da loja para você.' }], handoff: true };
    const osList = await ordersFor(company.id, chat.phone);
    const ai = await aiAnswer(company, cfg, chat, text, osText(osList, base));
    if (ai) return { replies: [{ body: ai, options: [['ai'], ...AFTER] }] };
    if (chat.misses >= 1) return { replies: [{ body: 'Não consegui entender. Vou chamar um atendente da loja para te ajudar.' }], handoff: true, miss: true };
    return { replies: [{ body: 'Desculpe, não entendi. Escolha uma das opções abaixo ou escreva com outras palavras.', options: MENU }], miss: true };
  }
  if (intent?.startsWith('faq:')) {
    const f = cfg.faq[Number(intent.slice(4))];
    return { replies: [{ body: f ? f.a : 'Escolha uma das perguntas abaixo.', options: f ? AFTER : cfg.faq.map((x, i) => [`faq:${i}`, x.q]) }] };
  }
  switch (intent) {
    case 'os': {
      const list = await ordersFor(company.id, chat.phone);
      const n = /^\d{1,6}$/.test(t) ? Number(t) : null;
      const pick = n ? list.filter((o) => Number(o.number) === n) : list;
      if (!pick.length) {
        return { replies: [{ body: n ? `Não encontrei a OS nº ${n} no seu telefone (${chat.phone}). Confira o número ou fale com um atendente.` : `Não encontrei nenhum conserto no telefone ${chat.phone}. Se você deixou o aparelho com outro número, um atendente pode verificar.`, options: [['human', '👤 Falar com um atendente'], ['menu', '☰ Ver opções']] }] };
      }
      return { replies: [{ body: osText(pick, base) + (pick.some((o) => o.status === 'done') ? `\n\nPode vir buscar${cfg.hours ? ` no horário: ${cfg.hours}` : ''}.` : ''), options: AFTER }] };
    }
    case 'hours': {
      const parts = [cfg.hours && `🕒 ${cfg.hours}`, cfg.address && `📍 ${cfg.address}`].filter(Boolean);
      if (!parts.length) return { replies: [{ body: 'Vou chamar um atendente para confirmar o horário e o endereço.' }], handoff: true };
      return { replies: [{ body: parts.join('\n') + (cfg.address ? `\nMapa: https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cfg.address)}` : ''), options: AFTER }] };
    }
    case 'warranty': {
      const list = (await ordersFor(company.id, chat.phone)).filter((o) => o.status === 'delivered');
      return { replies: [{ body: cfg.warranty + (list.length ? `\n\nSe o problema voltou no aparelho da OS nº ${list[0].number}, um atendente pode abrir a garantia para você.` : ''), options: AFTER }] };
    }
    case 'faq':
      if (!cfg.faq.length) return { replies: [{ body: 'Escreva a sua dúvida que eu tento ajudar, ou fale com um atendente.', options: [['human', '👤 Falar com um atendente']] }] };
      return { replies: [{ body: 'Escolha a sua dúvida:', options: [...cfg.faq.map((x, i) => [`faq:${i}`, x.q]), ['human', '👤 Outra dúvida: falar com atendente']] }] };
    case 'human': return { replies: [], handoff: true };
    case 'yes': return { replies: [{ body: 'Que bom! Se precisar de mais alguma coisa, é só escrever aqui. 😊', options: [['menu', '☰ Ver opções']] }], resolved: true };
    default: return { replies: [{ body: 'Como posso ajudar?', options: MENU }] };
  }
}

module.exports = { DEFAULTS, MENU, settingsOf, respond, ordersFor, faqMatch, norm };
