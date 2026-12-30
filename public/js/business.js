/* Tipo de comercio: o menu, os nomes e o painel inicial se adaptam ao negocio da loja.
   Nada e removido de verdade: "Mostrar também as funções de outros ramos" traz tudo de volta em "Mais funções". */
'use strict';

/** Telas que so aparecem no menu quando o ramo escolhido usa (o resto fica escondido para nao poluir; a opção de mostrar funções de outros ramos traz de volta). */
const BIZ_OPTIONAL = ['/loja/comandas', '/loja/servicos', '/loja/mensalidades', '/loja/orcamentos', '/loja/catalogo', '/loja/metas', '/loja/fichas', '/loja/cozinha', '/loja/checkin', '/loja/compras', '/loja/estoque', '/loja/balanco', '/loja/marketplaces', '/loja/atendimento'];
/** Telas que so aparecem quando o ramo usa (ou com "mostrar todas as funcoes"). */
const BIZ_ONLY = ['/loja/fichas', '/loja/cozinha', '/loja/checkin'];
const BIZ = {
  varejo: { label: 'Loja / varejo em geral', icon: '🏬', desc: 'Venda no balcão, estoque, orçamentos e catálogo online.', use: ['/loja/orcamentos', '/loja/catalogo', '/loja/metas', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco', '/loja/marketplaces'], first: ['/loja/pdv', '/loja/produtos', '/loja/estoque'] },
  mercadinho: { label: 'Mercadinho / mercearia', icon: '🛒', desc: 'Caixa rápido, fiado, estoque e validade dos produtos.', use: ['/loja/catalogo', '/loja/metas', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco'], first: ['/loja/pdv', '/loja/estoque', '/loja/produtos'] },
  farmacia: { label: 'Farmácia / drogaria', icon: '💊', desc: 'Lotes e validade, estoque mínimo e margem por produto.', use: ['/loja/catalogo', '/loja/orcamentos', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco', '/loja/marketplaces'], first: ['/loja/pdv', '/loja/estoque', '/loja/produtos'] },
  petshop: { label: 'Pet shop', icon: '🐾', desc: 'Banho e tosa com agenda, venda de produtos e pacotes mensais.', use: ['/loja/fichas', '/loja/servicos', '/loja/catalogo', '/loja/mensalidades', '/loja/estoque', '/loja/balanco', '/loja/marketplaces'], first: ['/loja/servicos', '/loja/pdv', '/loja/clientes'], rename: { '/loja/fichas': 'Pets e pacotes', '/loja/servicos': 'Banho, tosa e agenda', '/loja/mensalidades': 'Pacotes mensais' } },
  academia: { label: 'Academia / estúdio', icon: '🏋️', desc: 'Alunos, mensalidades com Pix e lembrete, agenda de aulas.', use: ['/loja/checkin', '/loja/mensalidades', '/loja/servicos'], first: ['/loja/checkin', '/loja/mensalidades', '/loja/clientes', '/loja/servicos'], rename: { '/loja/clientes': 'Alunos', '/loja/servicos': 'Agenda de aulas', '/loja/mensalidades': 'Mensalidades dos alunos' } },
  oficina: { label: 'Oficina mecânica', icon: '🔧', desc: 'Ordens de serviço por veículo, orçamentos, peças e agenda.', use: ['/loja/atendimento', '/loja/fichas', '/loja/servicos', '/loja/orcamentos', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco'], first: ['/loja/servicos', '/loja/fichas', '/loja/orcamentos', '/loja/pdv'], rename: { '/loja/fichas': 'Veículos', '/loja/servicos': 'Ordens de serviço e agenda', '/loja/produtos': 'Peças e produtos' } },
  celulares: { label: 'Loja de celulares', icon: '📱', desc: 'Venda de aparelhos e acessórios, assistência e garantia.', use: ['/loja/atendimento', '/loja/fichas', '/loja/servicos', '/loja/orcamentos', '/loja/catalogo', '/loja/metas', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco', '/loja/marketplaces'], first: ['/loja/pdv', '/loja/servicos', '/loja/produtos'], rename: { '/loja/fichas': 'Aparelhos e garantias', '/loja/servicos': 'Assistência e agenda' } },
  assistencia: { label: 'Assistência técnica', icon: '🛠️', desc: 'Ordens de serviço com etapas, aviso no WhatsApp e peças.', use: ['/loja/atendimento', '/loja/fichas', '/loja/servicos', '/loja/orcamentos', '/loja/estoque', '/loja/fornecedores', '/loja/balanco'], first: ['/loja/servicos', '/loja/orcamentos', '/loja/pdv'], rename: { '/loja/fichas': 'Aparelhos e garantias', '/loja/servicos': 'Ordens de serviço', '/loja/produtos': 'Peças e produtos' } },
  bar_restaurante: { label: 'Bar e restaurante', icon: '🍽️', desc: 'Mesas e comandas no celular, cardápio online e fechamento no caixa.', use: ['/loja/cozinha', '/loja/comandas', '/loja/catalogo', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco'], first: ['/loja/comandas', '/loja/cozinha', '/loja/pdv', '/loja/produtos'], rename: { '/loja/catalogo': 'Cardápio online', '/loja/produtos': 'Cardápio e produtos' } },
  lanchonete: { label: 'Lanchonete / padaria', icon: '🥖', desc: 'Balcão rápido, comandas, encomendas e venda por quilo.', use: ['/loja/cozinha', '/loja/comandas', '/loja/catalogo', '/loja/orcamentos', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco'], first: ['/loja/pdv', '/loja/comandas', '/loja/produtos'], rename: { '/loja/catalogo': 'Cardápio online', '/loja/orcamentos': 'Encomendas' } },
  roupas: { label: 'Loja de roupas e calçados', icon: '👗', desc: 'Grade de tamanhos e cores, crediário, trocas e metas.', use: ['/loja/catalogo', '/loja/metas', '/loja/orcamentos', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco', '/loja/marketplaces'], first: ['/loja/pdv', '/loja/produtos', '/loja/clientes'] },
  material: { label: 'Material de construção', icon: '🧱', desc: 'Orçamentos que viram venda, entrega e estoque grande.', use: ['/loja/orcamentos', '/loja/catalogo', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco', '/loja/marketplaces'], first: ['/loja/orcamentos', '/loja/pdv', '/loja/estoque'] },
  salao: { label: 'Salão de beleza / barbearia', icon: '💇', desc: 'Agenda por profissional, pacotes mensais e venda de produtos.', use: ['/loja/servicos', '/loja/mensalidades', '/loja/catalogo', '/loja/estoque', '/loja/balanco'], first: ['/loja/servicos', '/loja/pdv', '/loja/clientes'], rename: { '/loja/servicos': 'Agenda', '/loja/mensalidades': 'Pacotes e assinaturas' } },
  conveniencia: { label: 'Conveniência / distribuidora', icon: '🥤', desc: 'Caixa por turno, comandas, estoque e pedidos pelo catálogo.', use: ['/loja/comandas', '/loja/catalogo', '/loja/estoque', '/loja/fornecedores', '/loja/compras', '/loja/balanco', '/loja/marketplaces'], first: ['/loja/pdv', '/loja/estoque', '/loja/comandas'] },
  servicos: { label: 'Prestação de serviços', icon: '🧰', desc: 'Agenda, ordens de serviço, orçamentos e mensalidades.', use: ['/loja/atendimento', '/loja/servicos', '/loja/orcamentos', '/loja/mensalidades'], first: ['/loja/servicos', '/loja/orcamentos', '/loja/mensalidades'] },
};
const bizLabel = (k) => (BIZ[k] ? `${BIZ[k].icon} ${BIZ[k].label}` : 'Não escolhido');
const bizOpts = () => Object.entries(BIZ).map(([k, b]) => [k, `${b.icon} ${b.label}`]);
/** Escolha do tipo de comercio para o administrador (um cliente ou varios). */
function bizAdminPick({ title, cur, onPick }) {
  const m = modal({ title, size: 'lg', footer: true, body: html`<p class="muted">O menu e o painel inicial da loja mostram primeiro as funções do ramo. Nenhum dado é apagado.</p>
    <div class="biz-grid">${Object.entries(BIZ).map(([k, b]) => html`<button class="biz-opt ${k === cur ? 'on' : ''}" data-b="${k}"><span>${b.icon}</span><b>${b.label}</b><small>${b.desc}</small></button>`)}</div>` });
  mount(m.footer, html`${cur ? html`<button class="btn ghost" id="bzclr">Deixar a loja escolher</button>` : ''}<div class="grow"></div><button class="btn ghost" data-close>Cancelar</button>`);
  $('[data-close]', m.footer).onclick = m.close;
  const clr = $('#bzclr', m.footer); if (clr) clr.onclick = () => guard(async () => { await onPick(null); m.close(); });
  $$('[data-b]', m.body).forEach((b) => b.onclick = () => guard(async () => { await onPick(b.dataset.b); m.close(); }));
}
/** Cartao "Tipo de comercio" usado em Configuracoes e Minha conta (app). */
function bizCard() {
  const co = App.state.me?.company; if (!co) return '';
  const canEdit = ['owner', 'manager'].includes(App.state.me.user.role);
  return html`<div class="card biz-card"><h3>🏪 Tipo de comércio</h3><p class="biz-cur">${bizLabel(co.business_type)}</p>
    <p class="small muted">${co.business_type ? 'O menu, os nomes e o painel inicial seguem este ramo.' : 'Escolha o ramo para o menu e o painel mostrarem primeiro o que você usa.'}${co.business_show_all ? ' As funções de outros ramos também aparecem em "Mais funções".' : ''}</p>
    ${canEdit ? html`<button class="btn green" data-bizch>${co.business_type ? 'Mudar tipo de comércio' : 'Escolher tipo de comércio'}</button>` : html`<p class="small muted">Só o proprietário ou o gerente pode mudar.</p>`}</div>`;
}
function bizCardBind(root) { const b = $('[data-bizch]', root); if (b) b.onclick = () => go('/loja/ramo'); }
const bizCur = () => BIZ[App.state.me?.company?.business_type] || null;

/** Ajusta o menu da loja ao tipo de comercio (ordem, nomes e funcoes que nao se aplicam). */
function bizMenu(items) {
  const b = bizCur(); if (!b) return App.state.me?.company?.business_show_all ? items : items.filter((it) => !BIZ_ONLY.includes(it[0]));
  const showAll = App.state.me.company.business_show_all;
  let list = items.map((it) => (b.rename?.[it[0]] ? [it[0], b.rename[it[0]], it[2]] : it));
  if (!showAll) list = list.filter((it) => !BIZ_OPTIONAL.includes(it[0]) || b.use.includes(it[0]));
  const head = list.filter((it) => it[0] === '/loja');
  const first = b.first.map((p) => list.find((it) => it[0] === p)).filter(Boolean);
  return [...head, ...first, ...list.filter((it) => it[0] !== '/loja' && !b.first.includes(it[0]))];
}

function bizPicker(after) {
  const cur = App.state.me.company.business_type;
  const m = modal({ title: 'Qual é o seu tipo de comércio?', size: 'lg', footer: true, body: html`<p class="muted">O painel, o menu e os atalhos se ajustam ao seu negócio. Nenhum dado é apagado e você pode trocar quando quiser.</p>
    <div class="biz-grid">${Object.entries(BIZ).map(([k, b]) => html`<button class="biz-opt ${k === cur ? 'on' : ''}" data-b="${k}"><span>${b.icon}</span><b>${b.label}</b><small>${b.desc}</small></button>`)}</div>
    <label class="ax-sw" style="margin-top:10px"><input type="checkbox" id="bzall" ${App.state.me.company.business_show_all ? raw('checked') : ''}> <span class="grow">Mostrar também as funções de outros ramos em "Mais funções"</span></label>` });
  mount(m.footer, html`<button class="btn ghost" data-close>Agora não</button>`);
  $$('[data-b]', m.body).forEach((b) => b.onclick = () => guard(async () => {
    await PUT('/store/business-type', { type: b.dataset.b, show_all: $('#bzall', m.body).checked });
    App.state.me.company.business_type = b.dataset.b; App.state.me.company.business_show_all = $('#bzall', m.body).checked;
    await Store.settings(true).catch(() => {});
    m.close(); toast(`Painel ajustado para ${BIZ[b.dataset.b].label}`, 'ok'); after ? after() : renderRoute();
  }));
}

/** Bloco do painel inicial: escolha do tipo (se ainda nao escolheu) ou indicadores e atalhos do negocio. */
async function bizDashboard(page) {
  const me = App.state.me; const mgr = ['owner', 'manager'].includes(me.user.role);
  const anchor = $('.dash-hero', page); if (!anchor) return;
  const box = document.createElement('div'); box.className = 'dash-card biz-panel';
  const b = bizCur();
  if (!b) {
    if (!mgr || me.impersonation) return;
    mount(box, html`<div class="row space"><div><h3 style="margin:0">🏪 Qual é o seu tipo de comércio?</h3><p class="small muted" style="margin:4px 0">Escolha e o painel mostra primeiro o que importa para o seu negócio: academia, oficina, bar, pet shop, farmácia e outros.</p></div><button class="btn green" id="bzp">Escolher</button></div>`);
    anchor.after(box); $('#bzp', box).onclick = () => bizPicker(); return;
  }
  const d = await GET('/store/business-panel').catch(() => null);
  if (!d?.type || !document.body.contains(page)) return;
  const k = (label, value, href, tone = '') => html`<a class="biz-k ${tone}" href="#${href}"><small>${label}</small><b>${value}</b></a>`;
  const a = (label, href, ic) => html`<a class="btn ghost sm" href="#${href}">${ic} ${label}</a>`;
  let kpis = [], acts = [];
  if (d.focus === 'gym') {
    kpis = [k('Alunos ativos', fmt.num(d.members || 0), '/loja/mensalidades?t=planos'), k('Mensalidades atrasadas', `${d.late_n || 0} · ${fmt.money(d.late_v || 0)}`, '/loja/mensalidades?s=late', d.late_n ? 'red' : ''), k('Vencem em 7 dias', fmt.num(d.due_week || 0), '/loja/mensalidades'), k('Recebido no mês', fmt.money(d.paid_month || 0), '/loja/mensalidades?s=paid', 'green'), k('Aulas hoje', fmt.num(d.agenda_today || 0), '/loja/servicos')];
    kpis.unshift(k('Check-ins hoje', fmt.num(d.checkins_today || 0), '/loja/checkin', 'green'), k(`Sem treinar há ${d.absent_days || 10}+ dias`, fmt.num(d.absent_n || 0), '/loja/checkin?v=ausentes', d.absent_n ? 'amber' : ''));
    acts = [a('Fazer check-in', '/loja/checkin', '✅'), a('Nova mensalidade', '/loja/mensalidades?novo=1', '➕'), a('Cobrar atrasados', '/loja/mensalidades?s=late', '💬'), a('Agenda de aulas', '/loja/servicos', '📅'), a('Novo aluno', '/loja/clientes', '👤')];
  } else if (d.focus === 'service' || d.focus === 'agenda') {
    kpis = [k('Agenda de hoje', fmt.num(d.agenda_today || 0), '/loja/servicos'), d.focus === 'service' ? k('OS em andamento', fmt.num(d.os_open || 0), '/loja/servicos?v=os') : null, d.focus === 'service' ? k('Prontas para entregar', fmt.num(d.os_ready || 0), '/loja/servicos?v=os&s=done', d.os_ready ? 'green' : '') : null,
      d.focus === 'service' ? k('Aguardando peça/cliente', fmt.num(d.os_waiting || 0), '/loja/servicos?v=os', d.os_waiting ? 'amber' : '') : null, k('Serviços cobrados no mês', fmt.money(d.services_month || 0), '/loja/vendas', 'green'),
      d.members !== undefined ? k('Pacotes ativos', fmt.num(d.members || 0), '/loja/mensalidades?t=planos') : null,
      k('Retornos nos próximos 7 dias', fmt.num(d.returns_due || 0), '/loja/servicos?v=ret', d.returns_due ? 'amber' : ''), d.online_week ? k('Agendados pelo link (7 dias)', fmt.num(d.online_week), '/loja/servicos', 'green') : null].filter(Boolean);
    const ak = typeof bizAssetKind === 'function' ? bizAssetKind() : null;
    acts = [d.focus === 'service' ? a('Nova ordem de serviço', '/loja/servicos?v=os&novo=os', '🛠️') : null, a('Novo agendamento', '/loja/servicos?novo=agenda', '📅'),
      ak ? a(ASSET_KIND[ak].plural, '/loja/fichas', ASSET_KIND[ak].icon) : null, a('Retornos', '/loja/servicos?v=ret', '🔁'), a('Vender', '/loja/pdv', '🧾')].filter(Boolean);
  } else if (d.focus === 'food') {
    kpis = [k('Mesas ocupadas', `${d.tables_busy || 0}/${d.tables || 0}`, '/loja/comandas'), k('Comandas abertas', fmt.num(d.tabs_open || 0), '/loja/comandas'), k('Em aberto nas comandas', fmt.money(d.tabs_total || 0), '/loja/comandas', 'amber'),
      k('Na cozinha agora', fmt.num(d.kitchen_waiting || 0), '/loja/cozinha', d.kitchen_waiting ? 'amber' : ''), k('Mais pedido hoje', d.top_today?.[0]?.name || '—', '/loja/relatorios?r=products')];
    acts = [a('Abrir comanda', '/loja/comandas', '🍽️'), a('Tela da cozinha', '/loja/cozinha', '👨‍🍳'), a('Vender no balcão', '/loja/pdv', '🧾'), a('Cardápio online', '/loja/catalogo', '📲')];
  } else {
    const exp = can('stock.view') ? await GET('/store/stock/expiring').catch(() => []) : [];
    kpis = [d.focus === 'grocery' ? k('Lotes vencendo (30 dias)', fmt.num(exp.length), '/loja/produtos?f=expiring', exp.length ? 'red' : '') : null, k('Orçamentos em aberto', `${d.quotes_open || 0} · ${fmt.money(d.quotes_v || 0)}`, '/loja/orcamentos'),
      k('Pedidos do catálogo', fmt.num(d.catalog_new || 0), '/loja/catalogo', d.catalog_new ? 'green' : ''), k('Aniversariantes do mês', fmt.num(d.birthdays || 0), '/loja/clientes')].filter(Boolean);
    acts = [a('Abrir PDV', '/loja/pdv', '🧾'), d.focus === 'grocery' ? a('Estoque baixo', '/loja/produtos?low=true', '📦') : a('Novo orçamento', '/loja/orcamentos', '📝'), a('Entrada de nota', '/loja/compras', '📥')];
  }
  mount(box, html`<div class="row space"><h3 style="margin:0">${b.icon} Painel de ${b.label.toLowerCase()}</h3>${mgr ? html`<button class="linkbtn" id="bzc">trocar tipo de comércio</button>` : ''}</div>
    <div class="biz-ks">${kpis}</div><div class="row wrap" style="gap:6px;margin-top:10px">${acts}</div>
    ${d.next ? html`<p class="small muted" style="margin:8px 0 0">Próximo horário: <b>${fmt.dt(d.next.at)}</b> · ${d.next.customer_name} · ${d.next.title}</p>` : ''}`);
  anchor.after(box);
  const c = $('#bzc', box); if (c) c.onclick = () => bizPicker();
}


/* Tela "Ramo do negocio": ver e trocar o tipo de comercio a qualquer momento. */
route('/loja/ramo', async () => {
  const page = layout('Ramo do negócio');
  const me = App.state.me; const co = me.company; const mgr = ['owner', 'manager'].includes(me.user.role);
  const cur = co.business_type; const b = BIZ[cur];
  const labels = { '/loja/pdv': 'PDV', '/loja/produtos': 'Produtos', '/loja/estoque': 'Estoque', '/loja/clientes': 'Clientes', '/loja/servicos': 'Serviços e agenda', '/loja/comandas': 'Comandas e mesas', '/loja/cozinha': 'Tela da cozinha', '/loja/mensalidades': 'Mensalidades', '/loja/orcamentos': 'Orçamentos', '/loja/catalogo': 'Catálogo online', '/loja/metas': 'Metas', '/loja/fichas': 'Fichas', '/loja/checkin': 'Check-in', '/loja/vendas': 'Vendas', '/loja/compras': 'Compras' };
  const menuOf = (k) => (BIZ[k]?.first || []).map((p) => BIZ[k].rename?.[p] || labels[p]).filter(Boolean).slice(0, 4);
  mount(page, html`${pgHero({ pill: '🏪 Ramo do negócio', title: b ? `${b.icon} ${b.label}` : 'Ramo ainda não escolhido', text: b ? `${b.desc.replace(/\.$/, "")}. O menu, os nomes das telas e o painel inicial seguem este ramo. Mude quando quiser: nenhum dado é apagado.` : 'Escolha o ramo do seu negócio para o menu e o painel mostrarem primeiro o que você usa.',
      stats: [['Menu', co.business_show_all ? 'Todas as funções' : b ? 'Funções do ramo' : 'Padrão']] })}
    ${mgr ? '' : html`<div class="card"><p class="muted" style="margin:0">Só o proprietário ou o gerente pode mudar o ramo.</p></div>`}
    <div class="card"><h3 style="margin-top:0">${cur ? 'Mudar de ramo' : 'Escolha o ramo'}</h3>
      <div class="biz-grid">${Object.entries(BIZ).map(([k, x]) => html`<button class="biz-opt ${k === cur ? 'on' : ''}" data-b="${k}" ${!mgr ? raw('disabled') : ''}><span>${x.icon}</span><b>${x.label}</b><small>${x.desc}</small>${menuOf(k).length ? html`<small class="biz-first">Primeiro no menu: ${menuOf(k).join(' · ')}</small>` : ''}${k === cur ? html`<em class="biz-cur-tag">✓ ramo atual</em>` : ''}</button>`)}</div>
      <label class="ax-sw" style="margin-top:12px"><input type="checkbox" id="rmall" ${co.business_show_all ? raw('checked') : ''} ${!mgr ? raw('disabled') : ''}> <span class="grow">Mostrar também as funções de outros ramos em "Mais funções"</span></label>
      ${cur && mgr ? html`<p style="margin:10px 0 0"><button class="linkbtn" id="rmclr">Voltar ao menu padrão (sem ramo)</button></p>` : ''}</div>`);
  if (!mgr) return;
  const save = (type, label) => guard(async () => {
    await PUT('/store/business-type', { type, show_all: $('#rmall').checked });
    co.business_type = type; co.business_show_all = $('#rmall').checked;
    await Store.settings(true).catch(() => {});
    toast(label, 'ok'); renderRoute();
  });
  $$('[data-b]', page).forEach((x) => x.onclick = async () => {
    const k = x.dataset.b; if (k === cur) return;
    if (cur && !(await confirmBox(`Mudar de ${BIZ[cur].label} para ${BIZ[k].label}? O menu e o painel mudam. Nenhum dado é apagado e você pode voltar quando quiser.`, { danger: false, okLabel: 'Mudar ramo' }))) return;
    save(k, `Ramo alterado para ${BIZ[k].label}`);
  });
  $('#rmall').onchange = () => save(cur || null, $('#rmall').checked ? 'As funções de outros ramos aparecem em "Mais funções"' : 'Só aparecem as funções do ramo');
  const c = $('#rmclr'); if (c) c.onclick = async () => { if (await confirmBox('Voltar ao menu padrão, sem ramo? Nenhum dado é apagado.', { danger: false, okLabel: 'Voltar ao padrão' })) save(null, 'Menu padrão'); };
}, { ...S });
