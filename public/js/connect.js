'use strict';
/* Integracoes da loja (WhatsApp automatico, maquininha Point, iFood, Google Agenda, pesquisa de satisfacao),
   assistente com IA e painel de satisfacao dos clientes. */
const CX = { roles: ['owner', 'manager', 'cashier', 'stockist', 'finance', 'seller'], auth: true };
const cxBoss = () => ['owner', 'manager'].includes(App.state.me.user.role);
const cxMd = (t) => toHtml(html`${String(t || '')}`).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

// ======================= INTEGRACOES =======================
route('/loja/conexoes', async (q) => {
  const page = layout('Integrações');
  const d = await GET('/store/connect/status');
  const tab = q.t || 'whatsapp';
  const ok = (on) => (on ? html`<span class="badge green">Ligado</span>` : html`<span class="badge">Desligado</span>`);
  mount(page, html`${pgHero({ pill: '🔌 Integrações', title: 'Integrações automáticas', text: 'Ligue o WhatsApp automático, a maquininha de cartão, os pedidos do iFood, a agenda no Google Agenda e a pesquisa de satisfação. Tudo funciona sozinho depois de configurado.',
      stats: [['WhatsApp', d.whatsapp.enabled ? 'ligado' : 'desligado'], ['Maquininha', d.point.enabled ? 'ligada' : 'desligada'], ['iFood', d.ifood.enabled ? 'ligado' : 'desligado'], ['Pesquisa', d.survey.enabled ? 'ligada' : 'desligada']] })}
    ${d.can_edit ? '' : html`<div class="banner warn">Só o proprietário ou o gerente pode alterar as integrações.</div>`}
    ${pgChips('cxt', [['whatsapp', '💬 WhatsApp'], ['point', '💳 Maquininha'], ['ifood', '🛵 iFood'], ['agenda', '📅 Google Agenda'], ['survey', '⭐ Pesquisa de satisfação']], tab)}<div id="cxb"></div>`);
  pgBindChips('cxt', (k) => go('/loja/conexoes?t=' + k));
  const box = $('#cxb');
  const dis = d.can_edit ? '' : raw('disabled');

  if (tab === 'whatsapp') {
    const w = d.whatsapp; const E = w.events_info;
    mount(box, html`<div class="card">
      <div class="row space"><h3 style="margin:0">WhatsApp automático (API oficial da Meta) ${ok(w.enabled && w.token_configured)}</h3>${w.phone ? html`<small class="muted">Número: <b>${w.phone}</b></small>` : ''}</div>
      <p class="small muted">O sistema manda sozinho as mensagens abaixo pelo número da sua loja. É preciso ter uma conta no <b>WhatsApp Business Platform</b> (Meta) e cada mensagem precisa de um <b>modelo aprovado</b> pela Meta. <a href="https://business.facebook.com/wa/manage/message-templates/" target="_blank" rel="noopener">Criar modelos</a> · <a href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started" target="_blank" rel="noopener">Como conseguir o token</a></p>
      <form id="waf" class="grid2">
        <label class="f">ID do número de telefone<input name="phone_number_id" value="${w.phone_number_id}" placeholder="Ex.: 109876543210987" inputmode="numeric" ${dis}></label>
        <label class="f">Token de acesso permanente<input name="token" type="password" autocomplete="off" placeholder="${w.token_configured ? '•••••• (já cadastrado; deixe vazio para manter)' : 'EAAG…'}" ${dis}></label>
        <label class="f">Idioma dos modelos<select name="language" ${dis}>${[['pt_BR', 'Português (Brasil)'], ['en_US', 'Inglês (EUA)'], ['es', 'Espanhol']].map(([v, l]) => html`<option value="${v}" ${w.language === v ? raw('selected') : ''}>${l}</option>`)}</select></label>
        <label class="f row" style="align-items:center;gap:8px;margin-top:22px"><input type="checkbox" name="enabled" ${w.enabled ? raw('checked') : ''} ${dis} style="width:auto"> Ligar o envio automático</label>
        <div style="grid-column:1/-1"><h4>Mensagens automáticas</h4>
        ${Object.entries(E).map(([k, e]) => html`<div class="card" style="margin:8px 0;padding:12px">
          <label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="on_${k}" ${w.events[k]?.on ? raw('checked') : ''} ${dis} style="width:auto"> <b>${e.label}</b></label>
          <label class="f" style="margin-top:6px">Nome do modelo aprovado<input name="tpl_${k}" value="${w.events[k]?.template || ''}" placeholder="ex.: ${{ receipt: 'comprovante_venda', ready: 'servico_pronto', plan: 'lembrete_mensalidade', credit: 'cobranca_crediario', delivery: 'pedido_saiu', monthly: 'resumo_mensal' }[k]}" ${dis}></label>
          ${k === 'credit' ? html`<label class="f">Avisar quantos dias antes do vencimento<input name="days_credit" type="number" min="0" max="15" value="${w.events.credit?.days_before ?? 1}" ${dis}></label>` : ''}
          <details class="small"><summary>Texto sugerido para criar o modelo na Meta (${e.vars.length} variáveis)</summary><p class="muted" style="white-space:pre-line">${e.sample}</p><p class="muted">Variáveis, nesta ordem: ${e.vars.map((p, i) => `{{${i + 1}}} = ${p}`).join(' · ')}</p></details></div>`)}</div>
        ${d.can_edit ? html`<div class="row" style="grid-column:1/-1;gap:8px;flex-wrap:wrap"><button class="btn green">Salvar</button><button type="button" class="btn ghost" id="wat">Enviar mensagem de teste</button><button type="button" class="btn ghost" id="wal">Ver mensagens enviadas</button>${w.token_configured ? html`<div class="grow"></div><button type="button" class="btn danger" id="wad">Desconectar</button>` : ''}</div>` : ''}
      </form></div>`);
    if (!d.can_edit) return;
    const f = $('#waf');
    f.onsubmit = (e) => { e.preventDefault(); guard(async () => {
      const v = Object.fromEntries(new FormData(f));
      const events = {}; for (const k of Object.keys(E)) events[k] = { on: Boolean(v['on_' + k]), template: String(v['tpl_' + k] || '').trim() };
      events.credit.days_before = Number(v.days_credit || 1);
      const r = await PUT('/store/connect/whatsapp', { enabled: Boolean(v.enabled), phone_number_id: v.phone_number_id.trim(), token: v.token.trim() || undefined, language: v.language, events });
      toast(r.verified ? `WhatsApp conectado: ${r.verified.name || r.verified.phone}` : 'WhatsApp salvo', 'ok'); renderRoute();
    }); };
    $('#wat').onclick = () => openForm({ title: 'Mensagem de teste', size: 'sm', intro: html`<p class="small muted">Sem nome de modelo, é enviado o modelo padrão <b>hello_world</b> da Meta (em inglês). O número precisa ter conversado com a loja ou estar na lista de teste.</p>`,
      fields: [{ name: 'phone', label: 'Celular com DDD', required: true, placeholder: '(11) 99999-0000' }, { name: 'template', label: 'Nome do modelo (opcional)' }], submitLabel: 'Enviar',
      onSubmit: async (v) => { await POST('/store/connect/whatsapp/test', { phone: v.phone, template: v.template || undefined }); toast('Mensagem enviada! Confira no celular.', 'ok'); } });
    $('#wal').onclick = () => guard(async () => {
      const rows = await GET('/store/connect/whatsapp/log');
      const m = modal({ title: 'Mensagens automáticas enviadas', size: 'lg', body: '<div id="wlt"></div>' });
      dataTable($('#wlt', m.body), { rows, empty: 'Nenhuma mensagem ainda.', columns: [{ key: 'created_at', label: 'Quando', fmt: (v) => fmt.dt(v) }, { key: 'event', label: 'Tipo', fmt: (v) => E[v]?.label || (v === 'test' ? 'Teste' : v) }, { key: 'to_phone', label: 'Para' },
        { key: 'status', label: 'Situação', fmt: (v, r) => (v === 'sent' ? html`<span class="badge green">Enviada</span>` : html`<span class="badge red" title="${r.error || ''}">Falhou</span> <small class="muted">${r.error || ''}</small>`) }] });
    });
    const wd = $('#wad'); if (wd) wd.onclick = () => guard(async () => { if (!(await confirmBox('Desconectar o WhatsApp? As mensagens automáticas param.'))) return; await DEL('/store/connect/whatsapp'); toast('WhatsApp desconectado'); renderRoute(); });
  }

  if (tab === 'point') {
    const p = d.point;
    mount(box, html`<div class="card">
      <h3 style="margin-top:0">Maquininha Point do Mercado Pago ${ok(p.enabled && p.terminal_id)}</h3>
      <p class="small muted">No PDV, ao escolher Débito ou Crédito aparece o botão <b>💳 Maquininha</b>: o valor vai direto para a maquininha, sem digitar, e a venda é confirmada quando o cartão é aprovado. Funciona com as maquininhas Point Smart e Point Pro em <b>modo PDV</b>, na mesma conta do Mercado Pago cadastrada no Pix automático.</p>
      ${p.mp_configured ? html`<form id="ptf" class="grid2">
        <label class="f">Maquininha<select name="terminal_id" id="ptl" ${dis}><option value="${p.terminal_id}">${p.terminal_id ? `${p.terminal_name || 'Maquininha'} (${p.terminal_id})` : 'Clique em "Buscar maquininhas"'}</option></select></label>
        <label class="f">Nome para mostrar no caixa<input name="terminal_name" value="${p.terminal_name}" placeholder="Ex.: Caixa 1" ${dis}></label>
        <label class="f row" style="align-items:center;gap:8px"><input type="checkbox" name="print" ${p.print ? raw('checked') : ''} ${dis} style="width:auto"> Imprimir comprovante na maquininha</label>
        <label class="f row" style="align-items:center;gap:8px"><input type="checkbox" name="enabled" ${p.enabled ? raw('checked') : ''} ${dis} style="width:auto"> Usar a maquininha integrada no PDV</label>
        ${d.can_edit ? html`<div class="row" style="grid-column:1/-1;gap:8px"><button type="button" class="btn ghost" id="ptb">🔎 Buscar maquininhas</button><button class="btn green">Salvar</button></div>` : ''}</form>
        <details class="small" style="margin-top:10px"><summary>A maquininha não aparece?</summary><p class="muted">Abra o app do Mercado Pago no celular, vá em <b>Seu negócio → Maquininhas</b>, escolha a Point e ative o <b>modo PDV</b> (integração). Depois clique em "Buscar maquininhas" de novo.</p></details>`
      : html`<div class="banner warn">Primeiro cadastre o Access Token do Mercado Pago da loja em <a href="#/loja/configuracoes">Configurações → Pix automático</a>. A maquininha usa a mesma conta.</div>`}</div>`);
    const b = $('#ptb'); if (b) b.onclick = () => guard(async () => {
      const list = await GET('/store/point/terminals');
      if (!list.length) return toast('Nenhuma maquininha encontrada nesta conta do Mercado Pago', 'err');
      mount($('#ptl'), list.map((t) => html`<option value="${t.id}" ${t.id === p.terminal_id ? raw('selected') : ''}>${t.id}${t.operating_mode && t.operating_mode !== 'PDV' ? ' (ative o modo PDV)' : ''}</option>`));
      toast(`${list.length} maquininha(s) encontrada(s)`, 'ok');
    });
    const f = $('#ptf'); if (f && d.can_edit) f.onsubmit = (e) => { e.preventDefault(); guard(async () => {
      const v = Object.fromEntries(new FormData(f));
      await PUT('/store/connect/point', { enabled: Boolean(v.enabled), terminal_id: v.terminal_id || '', terminal_name: v.terminal_name || '', print: Boolean(v.print) });
      Store.cache = null; toast('Maquininha salva', 'ok'); renderRoute();
    }); };
  }

  if (tab === 'ifood') {
    const i = d.ifood;
    const orders = await GET('/store/ifood/orders').catch(() => []);
    mount(box, html`<div class="card">
      <h3 style="margin-top:0">Pedidos do iFood ${ok(i.enabled && i.merchant_id)}</h3>
      <p class="small muted">Os pedidos do iFood entram sozinhos no sistema como <b>comanda</b> e aparecem na <a href="#/loja/cozinha">Tela da cozinha</a>, com aviso sonoro. Ao fechar a comanda, a venda entra no caixa e no estoque.</p>
      ${i.platform_ready ? html`<ol class="small"><li>No <a href="https://portal.ifood.com.br/" target="_blank" rel="noopener">Portal do Parceiro iFood</a>, vá em <b>Apps</b> e autorize o aplicativo <b>ARCA PRO</b>.</li><li>Copie o <b>ID da loja</b> (Merchant ID) que aparece em Perfil → Dados da loja e cole abaixo.</li><li>Cadastre o código dos seus produtos no iFood igual ao <b>SKU</b> ou código de barras daqui para baixar o estoque certinho.</li></ol>
      <form id="iff" class="grid2">
        <label class="f">ID da loja no iFood (Merchant ID)<input name="merchant_id" value="${i.merchant_id}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" ${dis}></label>
        <label class="f row" style="align-items:center;gap:8px;margin-top:22px"><input type="checkbox" name="auto_confirm" ${i.auto_confirm ? raw('checked') : ''} ${dis} style="width:auto"> Aceitar os pedidos automaticamente</label>
        <label class="f row" style="align-items:center;gap:8px"><input type="checkbox" name="enabled" ${i.enabled ? raw('checked') : ''} ${dis} style="width:auto"> Receber os pedidos do iFood</label>
        ${d.can_edit ? html`<div style="grid-column:1/-1"><button class="btn green">Salvar e testar</button></div>` : ''}</form>`
      : html`<div class="banner warn">A integração com o iFood está sendo liberada pelo ARCA. Assim que estiver pronta, esta tela mostra o passo a passo.</div>`}</div>
      <div class="card"><h3 style="margin-top:0">Últimos pedidos do iFood</h3><div id="ifl"></div></div>`);
    const ST = { placed: 'Novo', confirmed: 'Aceito', preparing: 'Em preparo', ready: 'Pronto', dispatched: 'Saiu para entrega', concluded: 'Concluído', cancelled: 'Cancelado' };
    dataTable($('#ifl'), { rows: orders, empty: 'Nenhum pedido do iFood ainda.', columns: [{ key: 'created_at', label: 'Quando', fmt: (v) => fmt.dt(v) }, { key: 'display_id', label: 'Pedido', fmt: (v) => '#' + v }, { key: 'customer', label: 'Cliente' }, { key: 'order_type', label: 'Tipo', fmt: (v) => ({ DELIVERY: 'Entrega', TAKEOUT: 'Retirada', INDOOR: 'No local' }[v] || v) }, { key: 'total', label: 'Total', fmt: (v) => fmt.money(v), num: true }, { key: 'status', label: 'Situação', fmt: (v) => ST[v] || v }],
      actions: (o) => [{ label: '✓ Aceitar', show: o.status === 'placed', onClick: () => act(o, 'confirm') }, { label: '👨‍🍳 Em preparo', show: o.status === 'confirmed', onClick: () => act(o, 'start') }, { label: '✅ Pronto', show: ['confirmed', 'preparing'].includes(o.status), onClick: () => act(o, 'ready') }, { label: '🛵 Saiu para entrega', show: o.order_type === 'DELIVERY' && ['confirmed', 'preparing', 'ready'].includes(o.status), onClick: () => act(o, 'dispatch') }, { label: '📋 Abrir comanda', show: !!o.tab_id, onClick: () => go('/loja/comandas') }] });
    const act = (o, a) => guard(async () => { await POST(`/store/ifood/orders/${o.id}/${a}`); toast('Pedido atualizado no iFood', 'ok'); renderRoute(); });
    const f = $('#iff'); if (f && d.can_edit) f.onsubmit = (e) => { e.preventDefault(); guard(async () => {
      const v = Object.fromEntries(new FormData(f));
      const r = await PUT('/store/connect/ifood', { enabled: Boolean(v.enabled), merchant_id: v.merchant_id.trim(), auto_confirm: Boolean(v.auto_confirm) });
      toast(r.merchant ? `Conectado à loja "${r.merchant.name}" no iFood` : 'iFood salvo', 'ok'); renderRoute();
    }); };
  }

  if (tab === 'agenda') {
    const c = { ...d.calendar, url: d.calendar.url && d.calendar.url.startsWith('/') ? location.origin + d.calendar.url : d.calendar.url };
    mount(box, html`<div class="card">
      <h3 style="margin-top:0">Agenda no Google Agenda ${ok(c.enabled)}</h3>
      <p class="small muted">Os agendamentos de <a href="#/loja/servicos">Serviços e agenda</a> aparecem sozinhos no Google Agenda (ou na agenda do iPhone) de quem você quiser: dono, recepção ou cada profissional. Atualiza automaticamente (o Google costuma levar algumas horas para buscar novidades).</p>
      ${c.enabled ? html`<label class="f">Link da agenda (secreto: quem tiver o link vê os horários)<div class="row" style="gap:6px"><input readonly value="${c.url}" id="cal"><button class="btn ghost" id="calc">Copiar</button></div></label>
        <ol class="small"><li>Copie o link acima.</li><li>No computador, abra o <a href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl" target="_blank" rel="noopener">Google Agenda → Adicionar agenda → Do URL</a>.</li><li>Cole o link e clique em <b>Adicionar agenda</b>. Pronto: aparece também no celular.</li></ol>
        <p class="small muted">Para a agenda de um profissional só com os horários dele, acrescente <code>?profissional=ID</code> ao link (o ID está na tela de Funcionários).</p>
        ${d.can_edit ? html`<div class="row" style="gap:8px"><button class="btn ghost" id="caln">Trocar o link</button><button class="btn danger" id="calo">Desligar</button></div>` : ''}`
      : d.can_edit ? html`<button class="btn green" id="calon">📅 Gerar o link da agenda</button>` : ''}</div>`);
    const cc = $('#calc'); if (cc) cc.onclick = () => sbCopy(c.url);
    const set = (body, msg) => guard(async () => { await PUT('/store/connect/calendar', body); toast(msg, 'ok'); renderRoute(); });
    const on = $('#calon'); if (on) on.onclick = () => set({ enabled: true }, 'Link da agenda criado');
    const nw = $('#caln'); if (nw) nw.onclick = async () => { if (await confirmBox('Trocar o link? Quem assinou o link antigo para de ver a agenda e precisa adicionar o novo.')) set({ enabled: true, new_link: true }, 'Link trocado'); };
    const of = $('#calo'); if (of) of.onclick = async () => { if (await confirmBox('Desligar a agenda no Google Agenda? O link para de funcionar.')) set({ enabled: false }, 'Agenda desligada'); };
  }

  if (tab === 'survey') {
    mount(box, html`<div class="card">
      <h3 style="margin-top:0">Pesquisa de satisfação ${ok(d.survey.enabled)}</h3>
      <p class="small muted">Cada venda ganha um <b>comprovante online</b> com a pergunta "De 0 a 10, quanto você recomendaria a loja?". O link vai no comprovante enviado pelo WhatsApp. Nota 6 ou menos gera um aviso no sino para você agir rápido. Os resultados ficam em <a href="#/loja/satisfacao">Satisfação dos clientes</a>.</p>
      ${d.can_edit ? html`<button class="btn ${d.survey.enabled ? 'danger' : 'green'}" id="svt">${d.survey.enabled ? 'Desligar a pesquisa' : 'Ligar a pesquisa'}</button>` : ''}</div>`);
    const t = $('#svt'); if (t) t.onclick = () => guard(async () => { await PUT('/store/connect/survey', { enabled: !d.survey.enabled }); Store.cache = null; toast('Pesquisa atualizada', 'ok'); renderRoute(); });
  }
}, { ...CX, roles: ['owner', 'manager', 'finance'] });

// ======================= ASSISTENTE COM IA =======================
const CX_QUICK = [['vendas_hoje', '💰 Quanto vendi hoje?'], ['vendas_semana', '📅 Quanto vendi esta semana?'], ['vendas_mes', '🗓️ E neste mês?'], ['mais_vendidos', '🏆 O que mais vendeu?'], ['parados', '📦 O que está parado no estoque?'], ['estoque_baixo', '⚠️ O que está acabando?'], ['contas', '🧾 Como estão as contas?']];
route('/loja/assistente', async () => {
  const page = layout('Assistente');
  const st = await GET('/store/connect/status');
  const hist = []; // conversa desta tela (para perguntas de continuação)
  mount(page, html`${pgHero({ pill: '✨ Assistente', title: 'Pergunte sobre a sua loja', text: st.ai.enabled ? 'Pergunte do seu jeito: "quanto vendi esta semana?", "qual produto dá mais lucro?", "quem está devendo?". O assistente consulta os números da sua loja e responde em segundos.' : 'Toque numa pergunta pronta para ver os números da sua loja na hora.',
      stats: st.ai.enabled ? [['Perguntas hoje', `${st.ai.used} de ${st.ai.limit}`]] : [] })}
    <div class="card"><div class="row" style="flex-wrap:wrap;gap:6px">${CX_QUICK.map(([k, l]) => html`<button class="btn ghost sm" data-qk="${k}">${l}</button>`)}</div>
      <div id="aic" class="ai-chat" style="margin:12px 0;display:flex;flex-direction:column;gap:10px"></div>
      ${st.ai.enabled ? html`<form id="aif" class="row" style="gap:6px"><input name="q" placeholder="Escreva sua pergunta…" maxlength="600" autocomplete="off" style="flex:1"><button class="btn green">Perguntar</button></form>
        <p class="small muted" style="margin-top:6px">O assistente só vê os dados da sua loja e pode errar: confira valores importantes nos relatórios.</p>`
      : html`<p class="small muted">As perguntas livres (escritas do seu jeito) ainda não foram liberadas.</p>`}</div>`);
  const chat = $('#aic');
  const bubble = (who, content, cls = '') => { const el = document.createElement('div'); el.className = 'card ' + cls; el.style.cssText = `margin:0;padding:10px 12px;max-width:92%;${who === 'user' ? 'align-self:flex-end;background:#e8f7f0' : 'align-self:flex-start'}`; el.innerHTML = content; chat.appendChild(el); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return el; };
  const ask = (body, label) => guard(async () => {
    bubble('user', toHtml(html`${label}`));
    const wait = bubble('ai', '<span class="spin"></span> Consultando os números da loja…', 'muted');
    try {
      const r = await POST('/store/ai/ask', { ...body, history: hist.slice(-8) });
      wait.innerHTML = cxMd(r.answer); wait.classList.remove('muted');
      if (body.question) hist.push({ role: 'user', content: body.question }, { role: 'assistant', content: r.answer });
    } catch (e) { wait.remove(); throw e; }
  });
  $$('[data-qk]').forEach((b) => b.onclick = () => ask({ quick: b.dataset.qk }, b.textContent));
  const f = $('#aif'); if (f) f.onsubmit = (e) => { e.preventDefault(); const q = f.q.value.trim(); if (q.length < 3) return; f.q.value = ''; ask({ question: q }, q); };
}, { ...CX, roles: ['owner', 'manager', 'finance'] });

/** Botao "Escrever com IA" no cadastro de produto (descricao para o catalogo). */
async function cxDescribe(productId, name) {
  const r = await POST('/store/ai/describe', productId ? { product_id: productId } : { name });
  return r.description;
}

// ======================= SATISFACAO DOS CLIENTES =======================
route('/loja/satisfacao', async (q) => {
  const page = layout('Satisfação dos clientes');
  const from = q.from || ''; const to = q.to || '';
  const d = await GET('/store/surveys' + qs({ from, to }));
  const npsTxt = (n) => (n == null ? '—' : (n > 0 ? '+' : '') + n);
  const npsCls = (n) => (n == null ? '' : n >= 50 ? 'green' : n >= 0 ? '' : 'red');
  mount(page, html`${pgHero({ pill: '⭐ Satisfação', title: 'O que os clientes acham da loja', text: 'Notas de 0 a 10 dadas pelo link do comprovante. NPS acima de 50 é excelente; abaixo de 0, atenção.',
      stats: [['NPS', npsTxt(d.nps)], ['Nota média', d.avg == null ? '—' : String(d.avg).replace('.', ',')], ['Avaliações', d.total], ['Responderam', `${String(d.response_rate).replace('.', ',')}% das vendas`]] })}
    <div class="card row" style="gap:8px;flex-wrap:wrap;align-items:end"><label class="f" style="margin:0">De<input type="date" id="sf" value="${d.from}"></label><label class="f" style="margin:0">Até<input type="date" id="st" value="${d.to}"></label><button class="btn" id="sgo">Filtrar</button><div class="grow"></div><a class="btn ghost" href="#/loja/conexoes?t=survey">Configurar</a></div>
    ${d.total ? html`<div class="grid3" style="margin:10px 0">
      <div class="card" style="text-align:center"><small class="muted">😍 Promotores (9 e 10)</small><h2 style="margin:4px 0;color:#0b7a50">${d.promoters}</h2></div>
      <div class="card" style="text-align:center"><small class="muted">😐 Neutros (7 e 8)</small><h2 style="margin:4px 0">${d.passives}</h2></div>
      <div class="card" style="text-align:center"><small class="muted">😕 Detratores (0 a 6)</small><h2 style="margin:4px 0;color:#b42318">${d.detractors}</h2></div></div>
      <div class="card"><h3 style="margin-top:0">Por vendedor</h3><div id="sbs"></div></div>
      <div class="card"><h3 style="margin-top:0">Últimas avaliações</h3><div id="sla"></div></div>`
    : html`<div class="card"><p class="muted">Nenhuma avaliação neste período ainda. O link de avaliação vai no comprovante pelo WhatsApp (automático ou pelo botão WhatsApp da venda).</p></div>`}`);
  $('#sgo').onclick = () => go('/loja/satisfacao' + qs({ from: $('#sf').value, to: $('#st').value }));
  if (!d.total) return;
  dataTable($('#sbs'), { rows: d.by_seller, search: false, columns: [{ key: 'seller', label: 'Vendedor' }, { key: 'n', label: 'Avaliações', num: true }, { key: 'avg', label: 'Média', num: true, fmt: (v) => String(v).replace('.', ',') }, { key: 'nps', label: 'NPS', num: true, fmt: (v) => html`<span class="badge ${npsCls(v)}">${npsTxt(v)}</span>` }] });
  const face = (s) => (s >= 9 ? '😍' : s >= 7 ? '😐' : '😕');
  dataTable($('#sla'), { rows: d.latest, columns: [{ key: 'created_at', label: 'Quando', fmt: (v) => fmt.dt(v) }, { key: 'score', label: 'Nota', num: true, fmt: (v) => html`${face(v)} <b>${v}</b>` }, { key: 'comment', label: 'Comentário', fmt: (v) => v || html`<span class="muted">—</span>` }, { key: 'customer', label: 'Cliente', fmt: (v) => v || html`<span class="muted">—</span>` }, { key: 'seller', label: 'Vendedor', fmt: (v) => v || '—' }],
    actions: (r) => [{ label: 'Ver venda', onClick: () => guard(() => showSale(r.sale_id)) }] });
}, { ...CX, roles: ['owner', 'manager', 'finance'] });
