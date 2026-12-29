'use strict';
/* Boas-vindas no primeiro acesso de cada usuario e tutorial rapido que destaca as partes principais da tela.
   Depois de visto (ou pulado), nao aparece de novo; da para rever em "Minha conta". */
const Welcome = (() => {
  let shownThisPage = false;

  const intro = {
    store: { emoji: '🏪', title: 'Bem-vindo ao seu sistema', text: 'Aqui você vende, controla o estoque, acompanha o dinheiro e cuida dos clientes, no computador ou no celular.',
      points: [['🛒', 'Venda pelo PDV com leitor de código de barras, Pix e cartão'], ['📦', 'Estoque que baixa sozinho a cada venda'], ['📊', 'Painel com as vendas e o lucro do dia']] },
    staff: { emoji: '👋', title: 'Bem-vindo à equipe', text: 'Você recebeu acesso ao sistema da loja. O menu mostra só o que você tem permissão para usar.',
      points: [['🛒', 'Venda pelo PDV, mesmo sem internet'], ['💬', 'Fale com a equipe pelo chat'], ['🕒', 'Bata o ponto pelo celular']] },
    reseller: { emoji: '🤝', title: 'Bem-vindo, parceiro', text: 'Este é o seu painel de revenda: indique lojas, acompanhe as assinaturas e receba suas comissões todo mês.',
      points: [['🔗', 'Seu link de indicação e sua página pronta'], ['💰', 'Comissões e saques num só lugar'], ['🎓', 'Treinamento e kit de vendas']] },
    accountant: { emoji: '📚', title: 'Bem-vindo, contador', text: 'Acompanhe os seus clientes, receba os documentos fiscais e indique novas lojas.',
      points: [['🏢', 'Todos os seus clientes numa tela'], ['📄', 'Documentos e pendências organizados'], ['💰', 'Comissão pelas lojas indicadas']] },
    admin: { emoji: '🛡️', title: 'Bem-vindo ao painel administrativo', text: 'Daqui você acompanha os clientes, as assinaturas, os revendedores e a saúde do sistema.',
      points: [['🏢', 'Empresas, planos e faturas'], ['🔎', 'Busca rápida com Ctrl + K'], ['🔔', 'Avisos do que precisa de atenção']] },
  };
  const navLink = (href) => [`.fx-mbar a[href="#${href}"]`, `.sidebar nav a[href="#${href}"]`];
  const menuSel = ['.fx-mbar', '.sidebar nav'];
  const steps = {
    store: [
      { sel: menuSel, title: 'Seu menu', text: 'As telas do dia a dia ficam aqui. No celular, os atalhos ficam na barra de baixo.' },
      { sel: navLink('/loja/pdv'), title: 'Vender', text: 'Abra o caixa e venda pelo leitor de código de barras ou tocando no produto. Funciona até sem internet.' },
      { sel: navLink('/loja/produtos'), title: 'Produtos', text: 'Cadastre um por um, pela câmera do celular ou importe a sua planilha do Excel de uma vez.' },
      { sel: navLink('/loja/mais'), title: 'Todas as funções', text: 'Relatórios, financeiro, catálogo online, integrações e tudo o mais ficam aqui, com busca.' },
      { sel: ['.dash-card.onb'], title: 'Primeiros passos', text: 'Siga esta lista para deixar a loja pronta. Cada passo tem uma aula curta.' },
      { sel: ['#spbell'], title: 'Avisos', text: 'Estoque baixo, pedidos do catálogo, contas a vencer e mensagens chegam aqui.' },
      { sel: ['.sidebar .foot'], title: 'Minha conta', text: 'Ative as notificações no celular, entre com a digital e reveja este tutorial quando quiser.' },
    ],
    reseller: [
      { sel: menuSel, title: 'Seu menu', text: 'Tudo do seu trabalho de revenda está aqui.' },
      { sel: navLink('/revenda/indicacoes'), title: 'Indicar lojas', text: 'Pegue o seu link, mande propostas e acompanhe quem já testou o sistema.' },
      { sel: navLink('/revenda/minha-pagina'), title: 'Sua página', text: 'Uma página pronta com a sua foto e o seu WhatsApp para divulgar.' },
      { sel: navLink('/revenda/comissoes'), title: 'Comissões', text: 'Veja quanto você já ganhou e quanto vai receber nos próximos meses.' },
      { sel: navLink('/revenda/treinamento'), title: 'Treinamento', text: 'Aulas rápidas para apresentar e vender o sistema.' },
      { sel: ['.sidebar .foot'], title: 'Minha conta', text: 'Notificações, digital e o botão para rever este tutorial.' },
    ],
    accountant: [
      { sel: menuSel, title: 'Seu menu', text: 'Clientes, indicações e comissões ficam aqui.' },
      { sel: navLink('/contador'), title: 'Meus clientes', text: 'As lojas que você atende, com os documentos e as pendências de cada uma.' },
      { sel: navLink('/revenda/indicacoes'), title: 'Indicar lojas', text: 'Indique lojas e ganhe comissão todo mês enquanto elas usarem o sistema.' },
      { sel: navLink('/revenda/comissoes'), title: 'Comissões', text: 'Acompanhe o que já entrou e o que vai receber.' },
      { sel: ['.sidebar .foot'], title: 'Minha conta', text: 'Notificações, digital e o botão para rever este tutorial.' },
    ],
    admin: [
      { sel: menuSel, title: 'Menu administrativo', text: 'Clientes, financeiro, revenda, site e segurança.' },
      { sel: navLink('/master/empresas'), title: 'Empresas e clientes', text: 'Cadastre, acompanhe e entre no painel de qualquer cliente em modo suporte.' },
      { sel: ['#axs'], title: 'Busca rápida', text: 'Encontre cliente, fatura ou chamado de qualquer tela. Atalho: Ctrl + K.' },
      { sel: ['#ntbell'], title: 'Avisos', text: 'Pagamentos, chamados, backups e tudo o que precisa da sua atenção.' },
      { sel: ['.sidebar .foot'], title: 'Minha conta', text: 'Notificações, digital e o botão para rever este tutorial.' },
    ],
  };
  const who = (me) => {
    const r = me.user.role;
    if (r === 'admin') return 'admin';
    if (r === 'reseller') return 'reseller';
    if (r === 'accountant') return 'accountant';
    return r === 'owner' ? 'store' : 'staff';
  };
  const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && r.right > 0 && r.left < innerWidth; };
  const find = (sels) => { for (const s of sels) { const el = [...document.querySelectorAll(s)].find(visible); if (el) return el; } return null; };

  const markSeen = () => { const me = App.state.me; if (me?.user) me.user.welcome_pending = false; POST('/auth/welcome', {}).catch(() => {}); };

  /** Janela de boas-vindas. */
  function open() {
    const me = App.state.me; const k = who(me); const c = intro[k];
    const name = firstName(me.user.name || '');
    const m = modal({ title: '', size: 'sm wl-modal', body: html`<div class="wl">
      <div class="wl-art"><span>${c.emoji}</span><i></i><i></i><i></i></div>
      <h2>${c.title}${name ? `, ${name}` : ''}!</h2><p class="muted">${c.text}</p>
      <ul>${c.points.map(([e, t], i) => html`<li style="animation-delay:${0.15 + i * 0.08}s"><span>${e}</span>${t}</li>`)}</ul>
      <button class="btn green lg" id="wlgo">Fazer o tour rápido (1 minuto) →</button>
      <button class="wl-link" id="wlskip">Agora não, quero explorar sozinho</button></div>` });
    markSeen();
    $('#wlgo', m.body).onclick = () => { m.close(); setTimeout(() => tour(), 150); };
    $('#wlskip', m.body).onclick = () => { m.close(); toast('Você pode rever o tour em Minha conta quando quiser.'); };
  }

  /** Tour: destaca cada parte da tela com uma explicação curta. */
  function tour() {
    const me = App.state.me; const k = who(me);
    let list = (steps[k === 'staff' ? 'store' : k] || []).map((s) => ({ ...s, el: find(s.sel) })).filter((s) => s.el);
    list.push({ el: null, title: 'Pronto! 🎉', text: 'Esse foi o básico. Se precisar, o suporte e os treinamentos estão no menu. Boas vendas!' });
    if (k === 'reseller' || k === 'accountant') list[list.length - 1].text = 'Esse foi o básico. O treinamento e o suporte estão no menu. Boas indicações!';
    if (k === 'admin') list[list.length - 1].text = 'Esse foi o básico do painel. Bom trabalho!';
    let i = 0;
    const shell = document.querySelector('.shell');
    const hole = document.createElement('div'); hole.className = 'wl-hole';
    const tip = document.createElement('div'); tip.className = 'wl-tip'; tip.setAttribute('role', 'dialog');
    const block = document.createElement('div'); block.className = 'wl-block';
    document.body.append(block, hole, tip);
    const end = () => { hole.remove(); tip.remove(); block.remove(); removeEventListener('resize', place); removeEventListener('scroll', place, true); document.removeEventListener('keydown', key); shell?.classList.remove('mobile-open'); };
    const place = () => {
      const s = list[i]; const pad = 6;
      if (!s.el) { hole.style.cssText = 'left:50%;top:50%;width:0;height:0'; tip.classList.add('center'); tip.style.left = ''; tip.style.top = ''; return; }
      tip.classList.remove('center');
      const r = s.el.getBoundingClientRect();
      const top = Math.max(4, r.top - pad); const h = Math.min(r.height + pad * 2, innerHeight - top - 4);
      hole.style.cssText = `left:${r.left - pad}px;top:${top}px;width:${r.width + pad * 2}px;height:${h}px`;
      const tw = Math.min(320, innerWidth - 24); const th = tip.offsetHeight || 170;
      let x; let y;
      if (r.right + 16 + tw < innerWidth && r.height > 120) { x = r.right + 16; y = Math.min(Math.max(12, r.top), innerHeight - th - 12); }
      else if (r.bottom + 14 + th < innerHeight) { x = r.left + r.width / 2 - tw / 2; y = r.bottom + 14; }
      else { x = r.left + r.width / 2 - tw / 2; y = r.top - th - 14; }
      if (r.height > innerHeight * 0.6 && r.right + 16 + tw < innerWidth) { x = r.right + 16; y = Math.max(12, innerHeight / 2 - th / 2); }
      tip.style.width = tw + 'px'; tip.style.left = Math.min(Math.max(12, x), innerWidth - tw - 12) + 'px'; tip.style.top = Math.min(Math.max(12, y), innerHeight - th - 12) + 'px';
    };
    const draw = () => {
      const s = list[i]; const last = i === list.length - 1;
      if (s.el) s.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      tip.innerHTML = toHtml(html`<div class="wl-dots">${list.map((_, j) => html`<i class="${j === i ? 'on' : j < i ? 'done' : ''}"></i>`)}</div>
        <h3>${s.title}</h3><p>${s.text}</p>
        <div class="wl-act">${last ? '' : html`<button class="wl-link" data-x>Sair do tour</button>`}<span class="grow"></span>
          ${i > 0 && !last ? html`<button class="btn ghost sm" data-b>Voltar</button>` : ''}<button class="btn green sm" data-n>${last ? 'Começar a usar' : `Próximo (${i + 1}/${list.length - 1})`}</button></div>`);
      tip.classList.remove('wl-in'); void tip.offsetWidth; tip.classList.add('wl-in');
      tip.querySelector('[data-n]').onclick = () => { if (last) return end(); i++; draw(); };
      const b = tip.querySelector('[data-b]'); if (b) b.onclick = () => { i--; draw(); };
      const x = tip.querySelector('[data-x]'); if (x) x.onclick = end;
      place(); setTimeout(place, 320);
      tip.querySelector('[data-n]').focus({ preventScroll: true });
    };
    const key = (e) => { if (e.key === 'Escape') end(); if (e.key === 'ArrowRight') tip.querySelector('[data-n]')?.click(); if (e.key === 'ArrowLeft') tip.querySelector('[data-b]')?.click(); };
    addEventListener('resize', place); addEventListener('scroll', place, true); document.addEventListener('keydown', key);
    block.onclick = () => tip.querySelector('[data-n]')?.click();
    markSeen();
    draw();
  }

  /** Chamado a cada tela montada: abre as boas-vindas uma vez, no primeiro acesso. */
  function maybe(me) {
    if (shownThisPage || !me?.user?.welcome_pending || me.impersonation) return;
    if (me.user.must_change_password) return;
    shownThisPage = true;
    setTimeout(() => { if (!document.querySelector('.modal-bg') && document.querySelector('.shell')) open(); else shownThisPage = false; }, 900);
  }
  return { maybe, open, tour };
})();
