// Perfis da equipe administrativa: cada perfil ve so as areas de que precisa. 'full' acessa tudo.
const PROFILES = { full: 'Acesso total', support: 'Suporte', finance: 'Financeiro', sales: 'Comercial' };
const ALL = ['support', 'finance', 'sales'];

// [metodo ('*' = qualquer, 'GET' = so leitura), regex do caminho dentro de /api/master, perfis liberados]
const RULES = [
  ['*', /^\/(search|notifications|customer-health|dashboard|my-access|chat|tasks)(\/|$)/, ALL],
  ['GET', /^\/business-report$/, ALL],
  ['GET', /^\/usage(\/|$)/, ['support', 'sales']],
  ['GET', /^\/forecast$/, ['finance']],
  ['*', /^\/nfse(\/|$)/, ['finance']],
  ['GET', /^\/companies(\/\d+)?$/, ALL],
  ['*', /^\/companies\/\d+\/(timeline|credit-history|contacts|health)(\/|$)/, ALL],
  ['*', /^\/companies\/bulk$/, ALL], // a propria rota confere a acao por perfil
  ['*', /^\/companies\/\d+\/impersonate$/, ['support', 'sales']],
  ['POST', /^\/companies$/, ['sales', 'finance']],
  ['PUT', /^\/companies\/\d+$/, ['sales', 'finance', 'support']],
  ['PUT', /^\/companies\/\d+\/business-type$/, ['sales', 'finance', 'support']],
  ['*', /^\/companies\/\d+\/(status|renew|plan|subscriptions)$/, ['finance']],
  ['GET', /^\/users(\/\d+\/sessions)?$/, ['support']],
  ['*', /^\/users\/\d+\/reset-password$/, ['support']],
  ['*', /^\/(tickets|support-canned|support-sla|suggestions|changelog|status-notice)(\/|$)/, ['support']],
  ['*', /^\/(blog-posts|testimonials)(\/|$)/, ['support', 'sales']],
  ['*', /^\/announcements(\/|$)/, ['support', 'sales']],
  ['*', /^\/(payments|subscriptions|commissions|withdrawals|dunning|reconciliation|commission-rules)(\/|$)/, ['finance']],
  ['*', /^\/credit(\/|$)/, ['finance']],
  ['*', /^\/(leads|funnel|reseller-campaigns|site-chats|demo-bookings)(\/|$)/, ['sales', 'support']],
  ['*', /^\/site-ops(\/|$)/, ['sales']],
  ['GET', /^\/resellers(\/|$)/, ['sales', 'finance']],
  ['*', /^\/resellers(\/|$)/, ['sales']],
  ['GET', /^\/(plans|coupons)(\/|$)/, ['sales', 'finance']],
  ['*', /^\/coupons(\/|$)/, ['sales']],
  ['*', /^\/metrics(\/|$)/, ['finance', 'sales']],
  ['GET', /^\/settings$/, ALL],
];

function allowed(profile, method, path) {
  if (!profile || profile === 'full') return true;
  for (const [m, re, profs] of RULES) {
    if (m !== '*' && m !== method) continue;
    if (re.test(path)) return profs.includes(profile);
  }
  return false;
}

// Menus do painel liberados por perfil (o frontend usa esta lista)
const MENU = {
  support: ['/master', '/master/equipe', '/master/tarefas', '/master/uso', '/master/atendimento', '/master/busca', '/master/empresas', '/master/empresa', '/master/saude-clientes', '/master/usuarios', '/master/suporte', '/master/sugestoes', '/master/novidades', '/master/comunicados', '/master/site'],
  finance: ['/master', '/master/ramos', '/master/equipe', '/master/tarefas', '/master/previsao', '/master/nfse', '/master/busca', '/master/empresas', '/master/empresa', '/master/saude-clientes', '/master/assinaturas', '/master/pagamentos', '/master/conciliacao', '/master/comissoes', '/master/saques', '/master/cobranca', '/master/credito', '/master/metricas'],
  sales: ['/master', '/master/ramos', '/master/equipe', '/master/tarefas', '/master/uso', '/master/campanhas', '/master/atendimento', '/master/busca', '/master/empresas', '/master/empresa', '/master/saude-clientes', '/master/revendedores', '/master/planos', '/master/leads', '/master/metricas', '/master/comunicados', '/master/site'],
};

module.exports = { PROFILES, allowed, MENU };
