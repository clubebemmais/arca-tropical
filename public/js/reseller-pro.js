/* Area do revendedor PRO: funil, alertas de carteira, niveis, extrato e previsao, kit de vendas,
   pagina propria, demonstracao para o cliente, treinamento e contrato de parceria. */
'use strict';

// ---------------- Dashboard: nivel, funil, alertas e contrato ----------------
async function rpDashExtras(page) {
  const [lv, fn, al, ct] = await Promise.all([GET('/reseller/level'), GET('/reseller/funnel'), GET('/reseller/alerts'), GET('/reseller/contract')]);
  const box = document.createElement('div'); page.prepend(box);
  const max = Math.max(1, ...fn.steps.map((s) => s.n));
  const toNext = lv.next ? lv.next.min - lv.active_clients : 0;
  mount(box, html`${!ct.accepted_at ? html`<div class="banner warn">📝 Leia e aceite o <a href="#/revenda/contrato">termo de parceria</a>. O aceite é necessário para pedir saque das comissões.</div>` : ''}
    <div class="rp-top ${lv.enabled ? '' : 'one'}">${lv.enabled ? html`<div class="rp-lv ${lv.level.name.toLowerCase()}"><small>Seu nível</small><b>${{ bronze: '🥉', prata: '🥈', ouro: '🥇' }[lv.level.name.toLowerCase()] || '🏅'} ${lv.level.name}</b>
        <span>${lv.active_clients} cliente(s) ativo(s)${lv.bonus ? ` · +${String(lv.bonus).replace('.', ',')} ponto(s) na comissão recorrente` : ''}</span>
        ${lv.next ? html`<div class="rp-lvbar"><i style="width:${Math.min(100, (lv.active_clients - lv.level.min) / Math.max(1, lv.next.min - lv.level.min) * 100)}%"></i></div><em>Faltam ${toNext} cliente(s) ativo(s) para ${lv.next.name} (+${lv.next.bonus} pontos)</em>` : html`<em>Você está no nível máximo. 🎉</em>`}</div>` : ''}
      <div class="card rp-fun"><div class="row space"><h3 style="margin:0">Seu funil (${fn.days} dias)</h3><span class="small muted">${fn.conversion.visit_to_signup != null ? `${fmt.pct(fn.conversion.visit_to_signup)} das visitas viram cadastro · ` : ''}${fn.conversion.signup_to_paying != null ? `${fmt.pct(fn.conversion.signup_to_paying)} dos cadastros pagam` : ''}</span></div>
        <div class="ax-fun">${fn.steps.map((s) => html`<div><span>${s.label}</span><div class="bar"><i style="width:${Math.max(s.n ? 3 : 0, s.n / max * 100)}%"></i></div><b>${s.n}</b><em></em></div>`)}</div>
        <div class="small muted">Em teste grátis agora: <b>${fn.trial}</b> · Cancelados no período: <b>${fn.cancelled}</b> · Demonstrações enviadas: <b>${fn.demos_sent}</b></div></div></div>
    ${al.length ? html`<div class="card"><div class="row space"><h3 style="margin:0">⚠ Clientes que precisam de você (${al.length})</h3><span class="small muted">Fale com eles antes que cancelem: cliente ativo é comissão todo mês.</span></div>
      <div class="ax-hlist" style="margin-top:10px">${al.map((c) => html`<div class="ax-hrow ${c.level === 'risco' ? 'red' : 'amber'}">${axGauge(c.score)}<div class="grow"><b>${c.trade_name}</b> <span class="small muted">${c.plan || ''}</span><div class="ax-why">${c.reasons.map((r) => html`<span>${r}</span>`)}</div></div>
        ${c.phone ? html`<button class="btn wa sm" data-rpwa="${c.id}">WhatsApp</button>` : ''}</div>`)}</div></div>` : ''}`);
  $$('[data-rpwa]', box).forEach((b) => b.onclick = () => { const c = al.find((x) => String(x.id) === b.dataset.rpwa); const n = (c.owner_name || '').split(' ')[0];
    waOpen(c.phone, c.overdue_amount ? `Olá, ${n}! Tudo bem? Vi que a fatura do sistema da ${c.trade_name} está em aberto. Quer ajuda para pagar ou parcelar?` : `Olá, ${n}! Tudo bem? Passando para saber como está o uso do sistema na ${c.trade_name}. Posso te ajudar com alguma dúvida ou marcar uns minutos para te mostrar alguns atalhos?`); });
}

// ---------------- R6 EXTRATO E PREVISAO ----------------
route('/revenda/extrato', async () => {
  const page = layout('Extrato e previsão');
  const d = await GET('/reseller/statement');
  const f = d.forecast;
  mount(page, html`<div class="pg">${pgHero({ pill: '💵 Extrato', title: 'Quanto você ganhou e quanto vai ganhar', text: `Comissão de ${fmt.pct(d.rule.first_sale_pct)} na primeira fatura e ${fmt.pct(d.rule.recurring_pct + (d.level.bonus || 0))} nas recorrentes${d.level.bonus ? ` (com o bônus do nível ${d.level.level.name})` : ''}. Liberação ${d.rule.release_days} dias depois do pagamento; saque mínimo ${fmt.money(d.rule.min_withdrawal)}.`,
      stats: [['Previsão de comissões deste mês', fmt.money(f.total), `${f.items.length} fatura(s) dos seus clientes a vencer ou vencidas`], ['Libera para saque neste mês', fmt.money(f.releasing), `${f.releasing_count} comissão(ões)`], ['Total já ganho', fmt.money(d.by_client.reduce((t, c) => t + c.total, 0)), `${d.by_client.length} cliente(s)`]] })}
    <div class="card"><h3>Comissões por mês</h3><div style="height:200px"><canvas id="rpch"></canvas></div></div>
    <div class="card" id="rpt"></div></div>`);
  chart($('#rpch'), 'bar', d.months.map((m) => ptMonthLabel(m.month)), [{ label: 'Comissões', data: d.months.map((m) => m.total) }], { money: true });
  tabs($('#rpt'), ['Por cliente', `Previsão do mês (${f.items.length})`], (i, body) => {
    if (i === 0) dataTable(body, { rows: d.by_client, empty: 'Nenhuma comissão ainda.', columns: [{ key: 'trade_name', label: 'Cliente' }, { key: 'n', label: 'Lançamentos', num: true }, { key: 'total', label: 'Total', num: true, fmt: fmt.money }, { key: 'paid', label: 'Já pago', num: true, fmt: fmt.money }, { key: 'available', label: 'Disponível', num: true, fmt: fmt.money }, { key: 'pending', label: 'A liberar', num: true, fmt: fmt.money }, { key: 'last_at', label: 'Última', fmt: fmt.date }] });
    if (i === 1) dataTable(body, { rows: f.items, empty: 'Nenhuma fatura dos seus clientes vence neste mês.', columns: [{ key: 'trade_name', label: 'Cliente' }, { key: 'due_date', label: 'Vencimento', fmt: (v) => html`${fmt.date(v)}${v < today() ? html` <span class="badge red">vencida</span>` : ''}` }, { key: 'base', label: 'Base', num: true, fmt: fmt.money }, { key: 'pct', label: '%', num: true, fmt: fmt.pct }, { key: 'amount', label: 'Sua comissão', num: true, fmt: fmt.money }] });
  });
}, RA);

// ---------------- R7 DEMONSTRACAO PARA O CLIENTE ----------------
route('/revenda/demonstracoes', async () => {
  const page = layout('Demonstração para o cliente');
  const rows = await GET('/reseller/demos');
  mount(page, html`<div class="pg">${pgHero({ pill: '🎈 Demonstração', title: 'Mostre o sistema funcionando na hora da visita', text: 'Crie uma loja de demonstração com produtos e vendas de exemplo e mande o link para o cliente abrir no celular dele. Se ele criar a conta a partir da demonstração, o cadastro já vem com o seu código.', actions: html`<button class="btn lg lp-white" id="rdn">＋ Criar demonstração</button>` })}
    <div class="banner info small">Abra o link no aparelho do cliente (ou mande pelo WhatsApp). Se abrir no seu navegador, você sai da sua conta de revendedor nesse navegador.</div><div class="card" id="rdl"></div></div>`);
  dataTable($('#rdl'), { rows, empty: 'Nenhuma demonstração criada ainda.', columns: [{ key: 'created_at', label: 'Criada', fmt: fmt.dt }, { key: 'prospect_name', label: 'Cliente' }, { key: 'expires_at', label: 'Vale até', fmt: (v, r) => (r.valid ? fmt.dt(v) : html`<span class="badge gray">expirada</span>`) }, { key: 'open_count', label: 'Aberta', fmt: (v, r) => (r.opened_at ? html`<span class="badge green">${v}x</span> <span class="small muted">${fmt.dt(r.opened_at)}</span>` : html`<span class="badge amber">ainda não</span>`) }],
    actions: (r) => [{ label: 'WhatsApp', cls: 'wa sm', show: r.valid, onClick: () => waOpen(r.prospect_phone || '', rpDemoMsg(r)) }, { label: 'Copiar link', show: r.valid, onClick: () => { navigator.clipboard?.writeText(r.url); toast('Link copiado', 'ok'); } }] });
  $('#rdn').onclick = () => openForm({ title: 'Nova demonstração', size: 'sm', fields: [{ name: 'prospect_name', label: 'Nome do cliente ou da loja', required: true }, { name: 'prospect_phone', label: 'WhatsApp do cliente (opcional)' }, { name: 'hours', label: 'Fica disponível por', type: 'select', empty: false, options: [['24', '24 horas'], ['48', '48 horas'], ['72', '3 dias']] }], values: { hours: '48' }, submitLabel: 'Criar',
    onSubmit: async (v) => { const r = await POST('/reseller/demos', { ...v, hours: Number(v.hours) }); const m = modal({ title: 'Demonstração pronta', size: 'sm', body: html`<p>Mande este link para <b>${v.prospect_name}</b>:</p><p><code class="secret">${r.url}</code></p><div class="qr">${qrSvg(r.url, 4)}</div><div class="row" style="margin-top:10px"><button class="btn wa" id="rdw">Enviar no WhatsApp</button><button class="btn ghost" id="rdc">Copiar</button></div>` });
      $('#rdw', m.body).onclick = () => waOpen(v.prospect_phone || '', rpDemoMsg({ ...r, prospect_name: v.prospect_name })); $('#rdc', m.body).onclick = () => { navigator.clipboard?.writeText(r.url); toast('Link copiado', 'ok'); }; m.onclose = () => renderRoute(); } });
}, R);
const rpDemoMsg = (r) => `Olá, ${String(r.prospect_name).split(' ')[0]}! Preparei uma loja de demonstração do sistema ARCA para você testar com calma: PDV, estoque, financeiro e relatórios, tudo com dados de exemplo. É só abrir no celular ou no computador: ${r.url}\nQualquer dúvida me chama!`;

// ---------------- R3 MINHA PAGINA ----------------
route('/revenda/minha-pagina', async () => {
  const page = layout('Minha página');
  const me = await GET('/reseller/me'); const r = me.reseller;
  mount(page, html`<div class="pg">${pgHero({ pill: '🌐 Minha página', title: 'Sua página de vendas com seu nome', text: 'Uma página com seus dados, seu WhatsApp e os planos. Quem cria a conta por ela vira seu cliente automaticamente.', actions: html`<a class="btn lg lp-white" href="${me.page_link}" target="_blank" rel="noopener">Ver minha página ↗</a><button class="btn ghost" id="rpc">Copiar link</button>` })}
    <div class="grid2"><div class="card"><h3>Seu texto</h3><form class="form" id="rpf"><label class="f c12">Cidade / região que atende<input name="city" value="${r.city || ''}" maxlength="80" placeholder="Ex.: Campinas e região"></label>
      <label class="f c12">Sobre você (aparece na página)<textarea name="bio" rows="5" maxlength="400" placeholder="Ex.: Atendo lojas de Campinas há 10 anos. Faço a implantação, cadastro os produtos e treino a equipe.">${r.bio || ''}</textarea></label>
      <p class="small muted c12">O WhatsApp da página é o do seu cadastro (${r.whatsapp || r.phone || 'não informado'}). <a href="#/revenda/cadastro">Alterar</a></p><div class="c12"><button class="btn green">Salvar</button></div></form></div>
      <div class="card"><h3>QR Code da página</h3><div class="sp-qr">${qrSvg(me.page_link, 5)}</div><p class="small muted">Use no cartão de visita, no adesivo do carro ou na vitrine dos clientes.</p><p><code class="secret">${me.page_link}</code></p></div></div></div>`);
  $('#rpc').onclick = () => { navigator.clipboard?.writeText(me.page_link); toast('Link copiado', 'ok'); };
  $('#rpf').onsubmit = (e) => { e.preventDefault(); guard(async () => { await PUT('/reseller/page', { city: e.target.city.value, bio: e.target.bio.value }); toast('Página atualizada', 'ok'); }); };
}, RA);

// ---------------- R2 KIT DE VENDAS ----------------
async function rpArt(me, plans, style) {
  const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1350;
  const g = cv.getContext('2d');
  const C = { verde: ['#13a36e', '#0b2545'], azul: ['#1d4373', '#0b2545'], escuro: ['#142033', '#0b2545'] }[style] || ['#13a36e', '#0b2545'];
  const gr = g.createLinearGradient(0, 0, 1080, 1350); gr.addColorStop(0, C[0]); gr.addColorStop(1, C[1]); g.fillStyle = gr; g.fillRect(0, 0, 1080, 1350);
  g.fillStyle = 'rgba(255,255,255,.08)'; g.beginPath(); g.arc(950, 160, 260, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff'; g.font = '800 44px Inter, system-ui, sans-serif'; g.fillText('ARCA TROPICAL', 80, 130);
  g.font = '900 92px Inter, system-ui, sans-serif';
  ['Sua loja', 'organizada,', 'do caixa ao', 'estoque.'].forEach((l, i) => g.fillText(l, 80, 300 + i * 104));
  g.font = '500 38px Inter, system-ui, sans-serif'; g.fillStyle = '#d7f5e8';
  ['✓ PDV no computador e no celular', '✓ Estoque, contas e relatórios', '✓ Pix com QR Code no caixa', '✓ Teste grátis, sem instalação'].forEach((l, i) => g.fillText(l, 80, 780 + i * 58));
  const min = plans.length ? Math.min(...plans.map((p) => Number(p.price_monthly))) : null;
  if (min) { g.fillStyle = '#fff'; g.font = '600 34px Inter, system-ui, sans-serif'; g.fillText('a partir de', 80, 1080); g.font = '900 80px Inter, system-ui, sans-serif'; g.fillText(fmt.money(min) + '/mês', 80, 1165); }
  g.fillStyle = '#fff'; g.fillRect(740, 960, 260, 260);
  const svg = toHtml(qrSvg(me.page_link, 6));
  await new Promise((ok) => { const im = new Image(); im.onload = () => { g.drawImage(im, 750, 970, 240, 240); ok(); }; im.onerror = ok; im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
  g.fillStyle = '#fff'; g.font = '600 30px Inter, system-ui, sans-serif';
  const who = `${(me.reseller.firm_name || me.reseller.full_name).split(' ').slice(0, 2).join(' ')}${me.reseller.whatsapp ? ' · ' + me.reseller.whatsapp : ''}`;
  g.fillText(who.slice(0, 48), 80, 1280);
  g.font = '500 24px Inter, system-ui, sans-serif'; g.fillStyle = '#d7f5e8'; g.fillText('Aponte a câmera ➜', 760, 1265);
  return cv.toDataURL('image/png');
}
route('/revenda/materiais', async () => {
  const page = layout('Kit de vendas');
  const [me, plans] = await Promise.all([GET('/reseller/me'), GET('/reseller/plans')]);
  const link = me.page_link, first = (me.reseller.full_name || '').split(' ')[0];
  const min = plans.length ? fmt.money(Math.min(...plans.map((p) => Number(p.price_monthly)))) : '';
  const MSGS = [
    ['Primeiro contato', `Olá! Aqui é ${first}, consultor do sistema ARCA TROPICAL. Ajudo lojas a organizar caixa, estoque e financeiro num sistema só, que funciona no computador e no celular${min ? `, a partir de ${min}/mês` : ''}. Posso te mostrar em 10 minutos como fica na sua loja? Dá uma olhada: ${link}`],
    ['Depois da visita', `Oi! Obrigado pelo tempo hoje. Como combinamos, segue o link para você criar a conta e testar grátis: ${link}\nEu te ajudo a cadastrar os produtos e a configurar o caixa. É só me chamar!`],
    ['Retomar conversa (3 dias)', `Oi, tudo bem? Conseguiu dar uma olhada no sistema? Se quiser, passo aí ou faço uma chamada rápida para tirar as dúvidas. O teste é grátis e sem compromisso: ${link}`],
    ['Indicação de cliente', `Oi! Um cliente meu indicou sua loja. Trabalho com o ARCA, sistema de vendas e estoque para lojas. Posso te mostrar rapidinho? ${link}`],
  ];
  const OBJ = [['"Já uso caderno / planilha"', 'Mostre o fechamento de caixa e o relatório de lucro: o que no caderno leva horas, no sistema sai pronto. Ofereça cadastrar os 20 produtos mais vendidos junto com ele.'],
    ['"É caro"', `Compare com uma venda perdida por falta de estoque ou um erro de troco por dia. ${min ? `A partir de ${min}/mês` : 'O plano de entrada'} é menos que isso. E o teste é grátis.`],
    ['"Não tenho tempo para aprender"', 'O PDV é simples como uma calculadora. Mostre a venda pelo celular e lembre do treinamento em vídeo-aulas dentro do sistema.'],
    ['"Preciso de nota fiscal"', 'O sistema tem a área de Nota fiscal com o passo a passo para emitir NFC-e por um emissor contratado. Confirme com o contador da loja.'],
    ['"E se a internet cair?"', 'O PDV continua vendendo sem internet e manda as vendas quando a conexão volta, sem duplicar.']];
  mount(page, html`<div class="pg">${pgHero({ pill: '🧰 Kit de vendas', title: 'Tudo para divulgar e fechar vendas', text: 'Mensagens prontas, respostas para as objeções mais comuns, arte para redes sociais com o seu QR Code e a apresentação do sistema.' })}
    <div class="card" id="rkt"></div></div>`);
  tabs($('#rkt'), ['💬 Mensagens prontas', '🛡️ Objeções', '🖼️ Arte para redes sociais', '📄 Apresentação e planos'], (i, body) => {
    if (i === 0) { mount(body, html`<div class="rp-msgs">${MSGS.map(([t, m], k) => html`<div class="rp-msg"><b>${t}</b><p>${m}</p><div class="row" style="gap:6px"><button class="btn wa sm" data-mw="${k}">Enviar no WhatsApp</button><button class="btn ghost sm" data-mc="${k}">Copiar</button></div></div>`)}</div>`);
      $$('[data-mw]', body).forEach((b) => b.onclick = () => waOpen('', MSGS[b.dataset.mw][1])); $$('[data-mc]', body).forEach((b) => b.onclick = () => { navigator.clipboard?.writeText(MSGS[b.dataset.mc][1]); toast('Mensagem copiada', 'ok'); }); }
    if (i === 1) mount(body, html`<div class="lp-faq">${OBJ.map(([q, a]) => html`<details><summary>${q}<span>+</span></summary><p>${a}</p></details>`)}</div>`);
    if (i === 2) { mount(body, html`<p class="small muted">Arte no formato de post (1080×1350) com o seu nome e o QR Code da sua página. Baixe e poste no Instagram, Facebook ou status do WhatsApp.</p><div class="row" style="gap:8px;margin-bottom:10px">${[['verde', 'Verde'], ['azul', 'Azul'], ['escuro', 'Escuro']].map(([k, l]) => html`<button class="btn ghost sm" data-st="${k}">${l}</button>`)}</div><div class="rp-art"><img id="rpi" alt="Arte para redes sociais"></div><button class="btn green" id="rpd">⬇ Baixar imagem</button>`);
      let url = ''; const draw = async (st) => { url = await rpArt(me, plans, st); $('#rpi', body).src = url; };
      $$('[data-st]', body).forEach((b) => b.onclick = () => draw(b.dataset.st)); $('#rpd', body).onclick = () => { const a = document.createElement('a'); a.href = url; a.download = 'arca-post.png'; a.click(); }; draw('verde'); }
    if (i === 3) { mount(body, html`<div class="row" style="gap:8px"><a class="btn ghost" href="/materials/apresentacao.html" target="_blank" rel="noopener">📄 Apresentação comercial</a><a class="btn ghost" href="/#/planos" target="_blank" rel="noopener">💲 Tabela de planos</a><button class="btn ghost" id="rpp">🖨️ Imprimir tabela de planos com meu contato</button></div>`);
      $('#rpp', body).onclick = () => printHtml(raw(`<div style="font-family:sans-serif;padding:24px"><h1 style="margin:0">ARCA TROPICAL SISTEMAS PRO</h1><p>Sistema de gestão para lojas: PDV, estoque, financeiro e relatórios.</p><table style="width:100%;border-collapse:collapse;margin:16px 0">${plans.map((p) => `<tr><td style="border-bottom:1px solid #ddd;padding:10px"><b>${toHtml(p.name)}</b><br><small>${toHtml(p.description || '')}</small></td><td style="border-bottom:1px solid #ddd;padding:10px;text-align:right;font-size:20px"><b>${fmt.money(p.price_monthly)}</b>/mês</td></tr>`).join('')}</table><p>Consultor: <b>${toHtml(me.reseller.full_name)}</b> ${toHtml(me.reseller.whatsapp || me.reseller.phone || '')} · ${toHtml(me.reseller.email)}</p><div style="width:180px">${toHtml(qrSvg(link, 4))}</div><p style="font-size:13px">${toHtml(link)}</p></div>`), 'a4'); }
  });
}, R);

// ---------------- R8 TREINAMENTO ----------------
const RTRAINING = [
  { id: 'r-sistema', title: 'O que o ARCA faz', steps: ['PDV no computador e no celular, com Pix QR Code, cartão, dinheiro e crediário.', 'Produtos, estoque com mínimo, validade e importação da nota do fornecedor (XML).', 'Contas a pagar e receber, fluxo de caixa, DRE e relatórios.', 'Clientes com cashback, fidelidade e cobrança pelo WhatsApp; catálogo online com pedido no WhatsApp.', 'Departamento pessoal com ponto, área do contador e crédito para o negócio.'] },
  { id: 'r-abordagem', title: 'Como abordar o lojista', steps: ['Comece pela dor: fila no caixa, estoque furado, não saber o lucro do mês.', 'Pergunte como ele controla hoje (caderno, planilha, outro sistema).', 'Mostre só o que resolve a dor dele. Menos é mais.', 'Use a mensagem pronta do Kit de vendas e a sua página.'] },
  { id: 'r-demo', title: 'Fazer uma demonstração que vende', steps: ['Em Demonstrações, crie uma loja de exemplo e mande o link para o celular do cliente.', 'Faça uma venda no PDV na frente dele, com Pix.', 'Abra o Dashboard e mostre vendas e lucro do mês.', 'Mostre o catálogo online e o envio do recibo pelo WhatsApp.', 'Feche marcando a data da implantação.'] },
  { id: 'r-cadastro', title: 'Cadastrar o cliente e implantar', steps: ['O cliente cria a conta pela sua página ou link (vira seu cliente automaticamente), ou você cadastra em Clientes.', 'Ajude a cadastrar os produtos: planilha do Excel ou importação da nota do fornecedor.', 'Configure as taxas da maquininha e o Pix automático.', 'Abra o caixa e faça a primeira venda junto com ele.', 'Mostre a aba Treinamentos dentro do sistema.'] },
  { id: 'r-objecoes', title: 'Responder objeções', steps: ['Veja as respostas prontas na aba Objeções do Kit de vendas.', 'Nunca prometa função que o sistema não tem nem preço diferente do publicado.', 'Na dúvida sobre nota fiscal, oriente a falar com o contador.'] },
  { id: 'r-pos-venda', title: 'Pós-venda e carteira', steps: ['No Dashboard, a lista "Clientes que precisam de você" mostra quem está com fatura vencida ou usando pouco.', 'Ligue ou mande WhatsApp na mesma semana.', 'Cliente ativo é comissão recorrente todo mês, e conta para subir de nível.'] },
  { id: 'r-comissao', title: 'Comissões, níveis e saque', steps: ['Em Extrato você vê o que ganhou por cliente e a previsão do mês.', 'A comissão libera depois do prazo de liberação e pode ser sacada a partir do mínimo.', 'Cadastre sua chave Pix em Meu cadastro e aceite o termo de parceria em Contrato.', 'Se houver níveis ativos, quanto mais clientes ativos, maior a comissão recorrente.'] },
];
route('/revenda/treinamento', async () => {
  const page = layout('Treinamento do parceiro');
  const done = new Set((await GET('/reseller/training/progress')).map((x) => x.lesson));
  const pct = Math.round(done.size / RTRAINING.length * 100);
  mount(page, html`<div class="pg">${pgHero({ pill: '🎓 Treinamento', title: 'Treinamento do parceiro ARCA', text: `${RTRAINING.length} aulas curtas para vender, implantar e manter os clientes. Ao concluir, imprima o certificado.`, stats: [['Seu progresso', `${pct}%`, `${done.size} de ${RTRAINING.length} aulas`]], actions: done.size === RTRAINING.length ? html`<button class="btn lg lp-white" id="rcert">🏅 Imprimir certificado</button>` : '' })}
    <div class="rp-tr">${RTRAINING.map((l, i) => html`<details class="card ${done.has(l.id) ? 'ok' : ''}"><summary><span class="n">${done.has(l.id) ? '✓' : i + 1}</span><b>${l.title}</b></summary><ol>${l.steps.map((s) => html`<li>${s}</li>`)}</ol><button class="btn ${done.has(l.id) ? 'ghost' : 'green'} sm" data-ld="${l.id}">${done.has(l.id) ? 'Marcar como não concluída' : '✓ Concluir aula'}</button></details>`)}</div></div>`);
  $$('[data-ld]').forEach((b) => b.onclick = () => guard(async () => { await POST('/reseller/training/progress', { lesson: b.dataset.ld, done: !done.has(b.dataset.ld) }); renderRoute(); }));
  const c = $('#rcert'); if (c) c.onclick = () => printHtml(raw(`<div style="font-family:Georgia,serif;text-align:center;padding:60px;border:8px double #13a36e;margin:20px"><h1 style="font-size:40px;margin:0">Certificado</h1><p style="font-size:20px">Certificamos que</p><h2 style="font-size:34px">${toHtml(App.state.me.user.name)}</h2><p style="font-size:18px">concluiu o Treinamento do Parceiro ARCA TROPICAL SISTEMAS PRO<br>(${RTRAINING.length} aulas: produto, abordagem, demonstração, implantação, objeções, pós-venda e comissões).</p><p>${new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}</p></div>`), 'a4');
}, RA);

// ---------------- R8 CONTRATO ----------------
route('/revenda/contrato', async () => {
  const page = layout('Termo de parceria');
  const c = await GET('/reseller/contract');
  mount(page, html`<div class="card"><div class="row space"><h2 style="margin:0">Termo de parceria</h2>${c.accepted_at ? html`<span class="badge green">Aceito em ${fmt.dt(c.accepted_at)}</span>` : html`<span class="badge amber">Aguardando seu aceite</span>`}</div>
    <pre class="rp-ct">${c.text}</pre>
    ${c.accepted_at ? html`<p class="small muted">Aceite registrado com data, hora e IP (${c.accepted_ip || '—'}). Versão ${c.version}.</p><button class="btn ghost" data-print>🖨️ Imprimir</button>` : html`<form id="ctf" class="form"><label class="f c12"><span><input type="checkbox" name="agree"> Li e concordo com o termo de parceria acima</span></label><div class="c12"><button class="btn green">Aceitar termo</button></div></form>`}</div>`);
  const f = $('#ctf'); if (f) f.onsubmit = (e) => { e.preventDefault(); guard(async () => { if (!f.agree.checked) throw new Error('Marque que leu e concorda'); await POST('/reseller/contract/accept', { agree: true, version: c.version }); toast('Termo aceito', 'ok'); renderRoute(); }); };
}, RA);
