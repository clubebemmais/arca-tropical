/* Sugestoes de melhoria e Treinamentos (area do cliente) + gestao das sugestoes no painel master */
'use strict';
const SG_ST = { new: ['Recebida', 'gray'], review: ['Em avaliação', 'amber'], planned: ['Planejada', 'blue'], doing: ['Em desenvolvimento', 'amber'], done: ['Disponível', 'green'], declined: ['Não planejada', 'gray'] };
const sgBadge = (s) => { const [t, c] = SG_ST[s] || [s, '']; return html`<span class="badge ${c}">${t}</span>`; };

// ---------------- SUGESTOES ----------------
route('/loja/sugestoes', async () => {
  const page = layout('Sugestões de melhoria');
  let d = await GET('/store/suggestions');
  let tab = 0;
  const demo = App.state.me.company?.is_demo;
  const card = (s, mine) => html`<div class="sg-card ${s.status}"><button class="sg-vote ${s.voted ? 'on' : ''}" data-vote="${s.id}" title="${s.voted ? 'Tirar meu voto' : 'Também quero isso'}" ${demo ? raw('disabled') : ''}><span>▲</span><b>${s.votes}</b></button>
    <div class="grow"><div class="row space" style="gap:8px;flex-wrap:wrap"><b>${s.title}</b>${sgBadge(s.status)}</div>
      <div class="small muted">${d.areas[s.area] || s.area} · ${mine ? `enviada por ${s.author || 'você'} em ${fmt.date(s.created_at)}` : `atualizada em ${fmt.date(s.updated_at)}`}${!mine && s.mine ? ' · da sua loja' : ''}</div>
      <p>${s.body}</p>${s.admin_reply ? html`<div class="sg-reply"><small>Resposta da equipe ARCA</small>${s.admin_reply}</div>` : ''}</div></div>`;
  const draw = () => {
    const plannedN = d.roadmap.filter((s) => s.status !== 'done').length, doneN = d.roadmap.filter((s) => s.status === 'done').length;
    mount(page, html`<div class="pg">${pgHero({ pill: '💡 Sugestões de melhoria', title: 'Ajude a construir o ARCA', text: 'Conte o que facilitaria o dia a dia da sua loja. A equipe lê todas as sugestões, responde e mostra aqui o que entrou no planejamento. Vote nas ideias que você também quer.',
        actions: demo ? '' : html`<button class="btn lg lp-white" id="sgnew">✍️ Enviar uma sugestão</button>`,
        stats: [['Suas sugestões', d.mine.length, d.mine.filter((s) => s.admin_reply).length ? `${d.mine.filter((s) => s.admin_reply).length} respondida(s)` : ''], ['No planejamento', plannedN, 'planejadas ou em desenvolvimento'], ['Já disponíveis', doneN, 'ideias que viraram recurso']] })}
      ${demo ? html`<div class="banner warn">Na demonstração você pode ver o planejamento; enviar e votar fica disponível depois de criar sua conta.</div>` : ''}
      <div class="card"><div class="seg sg-tabs">${['🗺️ Planejamento', '🙋 Minhas sugestões', '✅ Já disponíveis'].map((t, i) => html`<button data-tb="${i}" class="${i === tab ? 'on' : ''}">${t}</button>`)}</div>
        <div class="sg-list">${(() => {
          const list = tab === 0 ? d.roadmap.filter((s) => s.status !== 'done') : tab === 1 ? d.mine : d.roadmap.filter((s) => s.status === 'done');
          return list.length ? list.map((s) => card(s, tab === 1)) : html`<div class="empty">${tab === 1 ? 'Você ainda não enviou sugestões. Que tal a primeira?' : tab === 0 ? 'Nada no planejamento público ainda. As sugestões aprovadas aparecem aqui.' : 'Em breve as primeiras ideias da comunidade estarão aqui.'}</div>`;
        })()}</div></div></div>`);
    $$('[data-tb]').forEach((b) => b.onclick = () => { tab = Number(b.dataset.tb); draw(); });
    $$('[data-vote]').forEach((b) => b.onclick = () => guard(async () => { await POST(`/store/suggestions/${b.dataset.vote}/vote`); d = await GET('/store/suggestions'); draw(); }));
    const nb = $('#sgnew'); if (nb) nb.onclick = () => openForm({ title: 'Nova sugestão', size: 'sm', intro: html`<p class="small muted">Quanto mais detalhes (o que você tenta fazer, onde trava, como imagina), melhor a gente entende.</p>`,
      fields: [{ name: 'area', label: 'Sobre qual parte do sistema?', type: 'select', empty: false, options: Object.entries(d.areas) }, { name: 'title', label: 'Resumo da ideia', required: true, placeholder: 'Ex.: Imprimir etiqueta de preço direto do PDV' },
        { name: 'body', label: 'Conte mais', type: 'textarea', required: true }], values: { area: 'geral' }, submitLabel: 'Enviar sugestão',
      onSubmit: async (v) => { await POST('/store/suggestions', v); toast('Sugestão enviada. Obrigado! 💚', 'ok'); d = await GET('/store/suggestions'); tab = 1; draw(); } });
  };
  draw();
  if (App.state.me.user.role === 'owner' && !demo && typeof spTestimonialCard === 'function') { const tc = document.createElement('div'); page.appendChild(tc); guard(() => spTestimonialCard(tc)); }
}, { ...S });

route('/master/sugestoes', async (q) => {
  const page = layout('Sugestões dos clientes');
  const d = await GET('/master/suggestions');
  let st = q.status || 'inbox', area = '', term = '', sort = 'new';
  const PUB = ['planned', 'doing', 'done'];
  const QUICK = [['review', '🔎 Avaliar'], ['planned', '🗺️ Planejar'], ['doing', '🛠️ Desenvolver'], ['done', '✅ Disponível'], ['declined', '✕ Não planejar']];
  const REPLY = { review: 'Obrigado pela sugestão! Nossa equipe está avaliando.', planned: 'Boa ideia! Entrou no nosso planejamento. Avisaremos quando estiver disponível.', doing: 'Estamos desenvolvendo este recurso agora.', done: 'Pronto! Esse recurso já está disponível no sistema. Obrigado pela ideia!', declined: 'Obrigado pela sugestão. Por enquanto ela não entrou no planejamento, mas vamos considerá-la nas próximas revisões.' };
  const draw = () => {
    const rows = d.rows;
    const cnt = (f) => rows.filter(f).length;
    const filt = { inbox: (r) => ['new', 'review'].includes(r.status), new: (r) => r.status === 'new', review: (r) => r.status === 'review', public: (r) => PUB.includes(r.status), declined: (r) => r.status === 'declined', all: () => true }[st];
    let list = rows.filter((r) => filt(r) && (!area || r.area === area) && (!term || `${r.title} ${r.body} ${r.company || ''} ${r.author || ''}`.toLowerCase().includes(term)));
    list = list.sort((a, b) => (sort === 'votes' ? b.votes - a.votes : new Date(b.created_at) - new Date(a.created_at)));
    mount(page, html`<div class="pg">${pgHero({ pill: '💡 Sugestões dos clientes', title: 'O que as lojas estão pedindo', text: 'Responda, mude a situação e avise a loja no painel e por e-mail. As sugestões planejadas, em desenvolvimento ou disponíveis aparecem para todos os clientes (sem o nome da loja) e recebem votos.',
        stats: [['Novas', cnt((r) => r.status === 'new'), 'aguardando leitura'], ['Em avaliação', cnt((r) => r.status === 'review'), ''], ['No planejamento público', cnt((r) => PUB.includes(r.status)), `${cnt((r) => r.status === 'done')} já disponíveis`], ['Votos', rows.reduce((t, r) => t + r.votes, 0), 'somando todas']] })}
      <div class="card"><div class="row space" style="gap:10px;flex-wrap:wrap">${pgChips('sgs', [['inbox', 'Para responder', cnt((r) => ['new', 'review'].includes(r.status))], ['new', 'Novas', cnt((r) => r.status === 'new')], ['public', 'Planejamento público', cnt((r) => PUB.includes(r.status))], ['declined', 'Não planejadas', cnt((r) => r.status === 'declined')], ['all', 'Todas', rows.length]], st)}
        <div class="row" style="gap:8px"><select id="sga"><option value="">Todas as áreas</option>${Object.entries(d.areas).map(([k, l]) => html`<option value="${k}" ${area === k ? raw('selected') : ''}>${l}</option>`)}</select>
          <select id="sgo"><option value="new" ${sort === 'new' ? raw('selected') : ''}>Mais recentes</option><option value="votes" ${sort === 'votes' ? raw('selected') : ''}>Mais votadas</option></select>
          <input type="search" id="sgq" placeholder="Buscar…" value="${term}" style="width:180px"></div></div>
        <div class="sg-list" style="margin-top:12px">${list.length ? list.map((r) => html`<div class="sg-card sg-adm ${r.status}" data-id="${r.id}"><div class="sg-vote" title="Votos"><span>▲</span><b>${r.votes}</b></div>
          <div class="grow"><div class="row space" style="gap:8px;flex-wrap:wrap"><b>${r.title}</b><span class="row" style="gap:6px">${PUB.includes(r.status) ? html`<span class="badge blue" title="Visível para todos os clientes">🌐 público</span>` : ''}${sgBadge(r.status)}</span></div>
            <div class="small muted">${d.areas[r.area] || r.area} · ${r.company || 'loja removida'} · ${r.author || ''}${r.author_email ? ` (${r.author_email})` : ''} · ${fmt.dt(r.created_at)}</div>
            <p>${r.body}</p>
            <div class="sg-quick">${QUICK.map(([k, l]) => html`<button class="btn ${r.status === k ? 'green' : 'ghost'} sm" data-q="${k}">${l}</button>`)}</div>
            <div class="sg-ans"><textarea rows="2" placeholder="Resposta para a loja (aparece no painel dela e vai por e-mail)">${r.admin_reply || ''}</textarea>
              <div class="row" style="gap:8px;justify-content:space-between;flex-wrap:wrap"><label class="small"><input type="checkbox" class="sgn" checked> Avisar a loja (painel e e-mail)</label><button class="btn green sm" data-save>Salvar resposta</button></div></div></div></div>`)
          : html`<div class="empty">${st === 'inbox' ? 'Nenhuma sugestão aguardando resposta. 🎉' : 'Nenhuma sugestão neste filtro.'}</div>`}</div></div></div>`);
    pgBindChips('sgs', (k) => { st = k; draw(); });
    $('#sga').onchange = (e) => { area = e.target.value; draw(); };
    $('#sgo').onchange = (e) => { sort = e.target.value; draw(); };
    $('#sgq').oninput = (e) => { term = e.target.value.toLowerCase(); const pos = e.target.selectionStart; draw(); const n = $('#sgq'); n.focus(); n.setSelectionRange(pos, pos); };
    const save = async (card, status) => {
      const r = d.rows.find((x) => String(x.id) === card.dataset.id);
      const ta = $('textarea', card);
      if (status && status !== r.status && (!ta.value.trim() || Object.values(REPLY).includes(ta.value.trim()))) ta.value = REPLY[status];
      const out = await PUT(`/master/suggestions/${r.id}`, { status: status || r.status, admin_reply: ta.value.trim() || null, notify: $('.sgn', card).checked });
      Object.assign(r, out);
      toast(`Sugestão ${SG_ST[out.status][0].toLowerCase()}${$('.sgn', card).checked ? ' · loja avisada' : ''}`, 'ok'); draw();
    };
    $$('.sg-adm').forEach((card) => {
      $$('[data-q]', card).forEach((b) => b.onclick = () => guard(() => save(card, b.dataset.q)));
      $('[data-save]', card).onclick = () => guard(() => save(card));
    });
  };
  draw();
}, { roles: ['admin'], auth: true });

// ---------------- TREINAMENTOS ----------------
const TRAINING = [
  { id: 'base', icon: '🚀', title: 'Primeiros passos', lessons: [
    { id: 'empresa', title: 'Configurar a empresa', min: 4, link: '/loja/configuracoes', steps: ['Em Configurações abra "Dados da empresa e nota fiscal" e confira razão social, CNPJ, endereço e regime tributário: eles saem no cupom e nos orçamentos.', 'Se tiver mais de uma loja, cadastre as filiais em "Sua loja".', 'Para receber Pix com QR Code no caixa, configure o Pix automático (Mercado Pago).', 'Ative a verificação em duas etapas para proteger a sua conta.'], tip: 'Faça isso antes da primeira venda: os dados da empresa aparecem nos documentos.' },
    { id: 'usuarios', title: 'Cadastrar a equipe e as permissões', min: 4, link: '/loja/funcionarios', steps: ['Em Funcionários, toque em "Novo funcionário" e escolha o cargo: gerente, caixa, vendedor, estoquista ou financeiro.', 'Cada cargo já vem com as permissões certas. Ajuste se precisar (ex.: dar desconto, cancelar venda).', 'Cada pessoa entra com o próprio e-mail e senha: tudo que ela faz fica registrado no nome dela.'], tip: 'Nunca compartilhe o login do proprietário com a equipe.' },
    { id: 'celular', title: 'Usar no celular e instalar o aplicativo', min: 2, steps: ['Abra o ARCA no navegador do celular e entre com seu e-mail.', 'No Android (Chrome) toque em "Instalar aplicativo"; no iPhone (Safari) toque em Compartilhar → "Adicionar à Tela de Início".', 'O ícone fica na tela do celular e abre o sistema direto, em tela cheia.'] },
  ] },
  { id: 'produtos', icon: '📦', title: 'Produtos e estoque', lessons: [
    { id: 'cadastro', title: 'Cadastrar produtos', min: 6, link: '/loja/produtos', steps: ['Em Produtos, toque em "Novo produto". Leia o código de barras com o leitor ou com a câmera do celular: se o produto for conhecido, nome e foto já vêm preenchidos.', 'Informe custo e preço de venda: a margem aparece na hora.', 'Use variações (tamanho/cor), kits, preço de atacado e promoções com data quando fizer sentido.', 'Para muitos produtos de uma vez, use "Importar planilha (Excel)".'], tip: 'Preencha o NCM: o sistema sugere a partir do nome e ele é usado na nota fiscal e no relatório do contador.' },
    { id: 'estoque', title: 'Entrada, ajuste e inventário', min: 5, link: '/loja/estoque', steps: ['Em Estoque, faça a entrada de mercadoria informando quantidade, lote e validade quando houver.', 'Use "Ajuste" para corrigir perdas e quebras (o motivo fica registrado).', 'Faça inventário periódico: conte, digite e o sistema mostra as diferenças antes de gravar.', 'Acompanhe os alertas de estoque mínimo e de produtos vencendo.'] },
    { id: 'nfe', title: 'Importar a nota fiscal do fornecedor', min: 4, link: '/loja/compras', steps: ['Em Compras, toque em "Importar nota fiscal (XML)" e escolha o arquivo .xml que o fornecedor envia.', 'Confira os itens: o sistema reconhece produtos pelo código de barras ou pelo código do fornecedor. Para os novos, revise nome e preço de venda.', 'Se o fornecedor vende em caixa, informe quantas unidades vêm em cada uma.', 'Confirme: o estoque entra (com lote e validade), o custo é atualizado e as contas a pagar são lançadas pelas duplicatas da nota.'], tip: 'Na próxima nota do mesmo fornecedor, os itens já vêm vinculados.' },
  ] },
  { id: 'pdv', icon: '🧾', title: 'Vendas no PDV', lessons: [
    { id: 'caixa', title: 'Abrir e fechar o caixa', min: 4, link: '/loja/pdv', steps: ['No PDV, toque em "Abrir caixa" e informe o dinheiro que já está na gaveta.', 'Durante o dia use "Suprimento" (colocar dinheiro) e "Sangria" (retirar dinheiro) para o caixa bater.', 'No fim do dia toque em "Fechar caixa", conte o dinheiro e confira: o sistema mostra sobras e faltas.'] },
    { id: 'vender', title: 'Fazer uma venda', min: 5, link: '/loja/pdv', steps: ['Leia o código de barras ou digite o nome do produto e tecle Enter.', 'Ajuste quantidades, dê desconto (se tiver permissão) e escolha o cliente para usar cashback ou crediário.', 'Toque em "Finalizar venda" (atalho F2), escolha uma ou mais formas de pagamento e o troco é calculado.', 'Imprima ou envie o cupom pelo WhatsApp.'], tip: 'Use "Tela cheia" (F10) para esconder o menu e deixar o PDV maior.' },
    { id: 'avulso', title: 'Item avulso, orçamentos e vendas sem internet', min: 3, link: '/loja/orcamentos', steps: ['Para vender algo sem cadastro, use "Item avulso" e escreva nome e valor.', 'Em Orçamentos, monte a proposta, envie ao cliente e depois converta em venda com um toque.', 'Se a internet cair, continue vendendo: as vendas ficam guardadas no aparelho e são enviadas quando a conexão voltar.'] },
  ] },
  { id: 'clientes', icon: '👥', title: 'Clientes e crediário', lessons: [
    { id: 'clientes', title: 'Cadastro, cashback e histórico', min: 3, link: '/loja/clientes', steps: ['Cadastre o cliente com nome e WhatsApp (CPF é opcional).', 'Na ficha do cliente veja o histórico de compras, o saldo de cashback e o vale-troca.', 'Chame o cliente pelo WhatsApp direto da ficha.'] },
    { id: 'crediario', title: 'Vender no crediário (fiado) e cobrar', min: 4, link: '/loja/contas?t=receivable', steps: ['Defina o limite de crédito na ficha do cliente.', 'No PDV, escolha "Crediário" como forma de pagamento e o número de parcelas.', 'As parcelas aparecem em Contas a pagar e receber → A receber. Use "Cobrar" para enviar a mensagem pronta pelo WhatsApp.', 'Quando o cliente pagar, toque em "Receber" e informe a forma.'] },
  ] },
  { id: 'financeiro', icon: '💰', title: 'Financeiro', lessons: [
    { id: 'contas', title: 'Contas a pagar e receber', min: 5, link: '/loja/contas', steps: ['Lance aluguel, energia, fornecedores e impostos em "Nova conta".', 'Para boletos parcelados escolha "Parcelado"; para contas fixas escolha "Repetir todo mês".', 'Dê baixa com a data, o valor efetivo (com juros ou desconto) e a forma de pagamento. Selecione várias contas para pagar em lote.', 'Errou uma baixa? Use "Estornar baixa" no menu ⋯ da conta.'], tip: 'O gráfico dos próximos 14 dias mostra os dias de maior saída de dinheiro.' },
    { id: 'relatorios', title: 'Fluxo de caixa, DRE e relatórios', min: 4, link: '/loja/relatorios', steps: ['Em Financeiro veja o fluxo de caixa dos últimos 12 meses e a DRE gerencial do período.', 'Em Relatórios analise vendas por período, produto, vendedor e forma de pagamento.', 'Veja quais produtos vendem mais e quais dão mais lucro e margem.'] },
    { id: 'contador', title: 'Conectar o contador', min: 3, link: '/loja/contabilidade', steps: ['Em Contabilidade, convide o contador pelo e-mail ou pelo código dele.', 'Escolha o que ele pode ver: fechamento do mês, documentos, departamento pessoal e salários.', 'Receba as guias (DAS, FGTS) e marque "Paguei"; envie notas, extratos e comprovantes por ali.'] },
  ] },
  { id: 'equipe', icon: '🕒', title: 'Equipe e departamento pessoal', lessons: [
    { id: 'ponto', title: 'Ponto eletrônico', min: 4, link: '/loja/dp', steps: ['Cada funcionário registra o ponto em "Meu ponto", no próprio acesso, e recebe o comprovante.', 'Em Departamento pessoal configure a jornada, a tolerância e se a localização é obrigatória.', 'Acompanhe a folha do mês, aprove pedidos de ajuste e exporte o Excel com linhas de assinatura.'], tip: 'Para uso oficial do ponto, confirme as exigências com o seu contador.' },
    { id: 'metas', title: 'Metas e comissões dos vendedores', min: 3, link: '/loja/metas', steps: ['Defina a meta do mês e a comissão de cada vendedor.', 'No PDV, escolha o vendedor em cada venda.', 'Acompanhe o ranking e o valor de comissão a pagar.'] },
  ] },
  { id: 'conta', icon: '⭐', title: 'Sua conta ARCA', lessons: [
    { id: 'fatura', title: 'Faturas: pagar com Pix ou cartão e parcelar', min: 3, link: '/loja/assinatura', steps: ['Em Assinatura e faturas, toque em "Pagar com Pix" para ver o QR Code: a baixa é automática em poucos segundos.', 'Prefere cartão? Use "Pagar com cartão" (Mercado Pago).', 'Precisa de prazo? Abra a fatura e use "Parcelar fatura": você vê o valor de cada parcela, os juros e as datas antes de confirmar.'] },
    { id: 'credito', title: 'Crédito para o negócio', min: 4, link: '/loja/credito', steps: ['Simule valor e prazo e veja se a parcela cabe no caixa da loja.', 'Peça a proposta preenchendo os dados de análise e envie os documentos e a foto do rosto.', 'Contratado, as parcelas vêm junto com a fatura do sistema. Você pode antecipar parcelas quando quiser.'] },
    { id: 'suporte', title: 'Suporte, sugestões e segurança', min: 2, link: '/loja/suporte', steps: ['Abra um chamado em Suporte sempre que precisar.', 'Mande ideias em Sugestões de melhoria e vote nas da comunidade.', 'Ative a verificação em duas etapas no seu usuário e nunca compartilhe a senha.'] },
  ] },
];
const TR_ALL = TRAINING.flatMap((m) => m.lessons.map((l) => ({ ...l, mod: m })));

/** PDF em public/materials. Ao trocar o arquivo, mude o v= para os aparelhos baixarem a versao nova. */
const TRAINING_BOOK = { url: '/materials/ebook-treinamento-arca.pdf?v=1', file: 'ebook-treinamento-arca.pdf', mb: 13 };

route('/loja/treinamentos', async (q) => {
  const page = layout('Treinamentos');
  let done = new Set((await GET('/store/training/progress')).map((x) => x.lesson));
  const total = TR_ALL.length;
  const draw = () => {
    const n = TR_ALL.filter((l) => done.has(l.id)).length, pct = Math.round(n / total * 100);
    const next = TR_ALL.find((l) => !done.has(l.id));
    const mins = TR_ALL.reduce((t, l) => t + (l.min || 3), 0);
    mount(page, html`<div class="pg">${pgHero({ pill: '🎓 Treinamentos', title: 'Treinamento do sistema ARCA', text: `Aprenda a usar o sistema no seu ritmo: ${TRAINING.length} módulos, ${total} aulas curtas, cerca de ${mins} minutos no total. Cada aula tem o passo a passo e um botão para abrir a tela certa.`,
        actions: next ? html`<button class="btn lg lp-white" data-open="${next.id}">${n ? '▶ Continuar' : '▶ Começar'}: ${next.title}</button>` : html`<button class="btn lg lp-white" id="trcert">🏅 Ver meu certificado</button>`,
        stats: [['Seu progresso', `${pct}%`, `${n} de ${total} aulas`], ['Módulos completos', TRAINING.filter((m) => m.lessons.every((l) => done.has(l.id))).length, `de ${TRAINING.length}`], ['Tempo restante', `~${TR_ALL.filter((l) => !done.has(l.id)).reduce((t, l) => t + (l.min || 3), 0)} min`, '']] })}
      <div class="tr-bar"><i style="width:${pct}%"></i></div>
      <div class="card tr-book"><span class="tr-book-ic">📕</span><div class="grow"><h3>E-book de treinamento</h3><p class="small muted">Passo a passo de cada função, com fotos das telas. Bom para ler no celular ou imprimir.</p></div>
        <a class="btn green" id="trbook" href="${TRAINING_BOOK.url}" download="${TRAINING_BOOK.file}">⬇ Baixar e-book (PDF, ${TRAINING_BOOK.mb} MB)</a></div>
      <div class="tr-mods">${TRAINING.map((m) => { const c = m.lessons.filter((l) => done.has(l.id)).length; return html`<div class="card tr-mod ${c === m.lessons.length ? 'ok' : ''}"><div class="row space"><h3 style="margin:0">${m.icon} ${m.title}</h3><span class="small ${c === m.lessons.length ? 'ptpos' : 'muted'}">${c}/${m.lessons.length}${c === m.lessons.length ? ' ✓' : ''}</span></div>
        <div class="tr-ls">${m.lessons.map((l) => html`<button class="tr-l ${done.has(l.id) ? 'done' : ''}" data-open="${l.id}"><span class="ck">${done.has(l.id) ? '✓' : ''}</span><span class="grow">${l.title}</span><small>${l.min || 3} min</small></button>`)}</div></div>`; })}</div>
      ${n === total ? '' : html`<p class="small muted" style="text-align:center">Ao concluir todas as aulas você pode imprimir o certificado do treinamento.</p>`}</div>`);
    $$('[data-open]').forEach((b) => b.onclick = () => lesson(b.dataset.open));
    const ce = $('#trcert'); if (ce) ce.onclick = cert;
  };
  const lesson = (id) => {
    const i = TR_ALL.findIndex((l) => l.id === id), l = TR_ALL[i];
    const m = modal({ title: `${l.mod.icon} ${l.mod.title}`, footer: true, body: html`<div class="tr-lesson"><small>Aula ${i + 1} de ${total} · ${l.min || 3} min</small><h2>${l.title}</h2>
      <ol class="tr-steps">${l.steps.map((s) => html`<li>${s}</li>`)}</ol>${l.tip ? html`<div class="tr-tip">💡 <b>Dica:</b> ${l.tip}</div>` : ''}
      ${l.link ? html`<a class="btn ghost" href="#${l.link}" id="trgo">Abrir esta tela ↗</a>` : ''}</div>` });
    const isDone = done.has(l.id);
    mount(m.footer, html`${i > 0 ? html`<button class="btn ghost" id="trprev">‹ Anterior</button>` : ''}<div class="grow"></div>
      <button class="btn ${isDone ? 'ghost' : 'green'}" id="trdone">${isDone ? 'Marcar como não concluída' : '✓ Concluir aula'}</button>${i < total - 1 ? html`<button class="btn ghost" id="trnext">Próxima ›</button>` : ''}`);
    const save = async (v) => { await POST('/store/training/progress', { lesson: l.id, done: v }); v ? done.add(l.id) : done.delete(l.id); };
    const g = $('#trgo', m.body); if (g) g.onclick = () => { save(true).catch(() => {}); m.close(); };
    $('#trdone', m.footer).onclick = () => guard(async () => { await save(!isDone); m.close(); draw(); if (!isDone) { const nx = TR_ALL[i + 1]; toast(done.size === total ? '🎉 Treinamento concluído! Seu certificado está disponível.' : 'Aula concluída ✓', 'ok'); if (nx && done.size < total) lesson(nx.id); } });
    const p = $('#trprev', m.footer); if (p) p.onclick = () => { m.close(); lesson(TR_ALL[i - 1].id); };
    const nx = $('#trnext', m.footer); if (nx) nx.onclick = () => { m.close(); lesson(TR_ALL[i + 1].id); };
  };
  const cert = () => printHtml(raw(`<div style="border:6px double #0f2f57;padding:40px;text-align:center;font-family:Georgia,serif">
    <div style="letter-spacing:4px;color:#13a36e;font-size:14px">ARCA TROPICAL SISTEMAS PRO</div><h1 style="font-size:34px;margin:18px 0;color:#0f2f57">Certificado de conclusão</h1>
    <p style="font-size:17px">Certificamos que <b>${esc(App.state.me.user.name)}</b>${App.state.me.company ? `, da empresa <b>${esc(App.state.me.company.trade_name)}</b>,` : ''} concluiu o</p>
    <h2 style="margin:8px 0 18px">Treinamento do sistema ARCA</h2><p>${TRAINING.length} módulos · ${total} aulas · ${TR_ALL.reduce((t, l) => t + (l.min || 3), 0)} minutos de conteúdo</p>
    <p style="margin-top:28px;color:#555">Emitido em ${fmt.date(today())}</p></div>`), 'a4');
  draw();
  if (q.aula) lesson(q.aula);
}, { ...S });
