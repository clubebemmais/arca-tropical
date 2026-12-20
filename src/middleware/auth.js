const db = require('../db');
const { sha256 } = require('../lib/security');
const { HttpError } = require('../lib/http');

const COOKIE = 'arca_session';
const IMP_COOKIE = 'arca_suporte'; // modo suporte (somente leitura) aberto pelo administrador
const COMPANY_ROLES = ['owner', 'manager', 'cashier', 'stockist', 'finance', 'seller'];
const ALL_PERMISSIONS = [
  'sales.view', 'sales.create', 'sales.discount', 'sales.cancel', 'finance.view',
  'products.edit', 'stock.view', 'staff.manage', 'reports.view', 'hr.manage',
];
// Assinaturas com acesso de escrita. Demais estados: somente leitura (dados preservados e exportaveis).
const WRITABLE_SUB = ['trial', 'active', 'expiring', 'overdue'];

function readCookie(req, name) {
  const cookie = req.headers.cookie || '';
  const m = cookie.split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
function readToken(req) {
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) return h.slice(7);
  return readCookie(req, COOKIE);
}
// Rotas de escrita liberadas no modo suporte (apenas para sair dele)
const READ_ONLY_ALLOWED = ['/api/auth/impersonation/end', '/api/auth/logout'];

// Carrega a sessao (se houver). Nao bloqueia.
const SESSION_SQL = `SELECT s.id AS session_id, s.mfa_passed, s.read_only, s.impersonator_id, u.*, EXISTS (SELECT 1 FROM webauthn_credentials w WHERE w.user_id = u.id) AS has_passkey
       FROM user_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`;
async function loadSession(req, _res, next) {
  const imp = !req.headers.authorization && readCookie(req, IMP_COOKIE);
  let token = imp || readToken(req);
  if (!token) return next();
  let { rows } = await db.query(SESSION_SQL, [sha256(token)]);
  // modo suporte encerrado ou expirado: volta para a sessao normal do navegador
  if (imp && !rows[0]) { token = readToken(req); if (!token) return next(); ({ rows } = await db.query(SESSION_SQL, [sha256(token)])); }
  if (rows[0]) {
    const u = rows[0];
    if (u.status !== 'active') return next();
    req.session = { id: u.session_id, mfaPassed: u.mfa_passed, readOnly: u.read_only, impersonatorId: u.impersonator_id };
    if (u.read_only && req.method !== 'GET' && !READ_ONLY_ALLOWED.includes(req.originalUrl.split('?')[0]))
      throw new HttpError(403, 'Modo suporte: acesso somente leitura', { code: 'SUPPORT_READ_ONLY' });
    delete u.password_hash; delete u.totp_secret;
    req.user = u;
    db.query('UPDATE user_sessions SET last_seen_at = now() WHERE id = $1', [u.session_id]).catch(() => {});
  }
  next();
}

// Exige usuario autenticado, MFA concluido e (exceto rotas liberadas) senha ja trocada.
function requireAuth({ allowPasswordChange = false, allowMfaSetup = false } = {}) {
  return async (req, _res, next) => {
    if (!req.user) throw new HttpError(401, 'Não autenticado');
    if (!req.session.mfaPassed) throw new HttpError(401, 'Verificação em dois fatores pendente');
    if (req.user.must_change_password && !allowPasswordChange)
      throw new HttpError(403, 'Troca de senha obrigatória', { code: 'PASSWORD_CHANGE_REQUIRED' });
    // modo suporte (somente leitura) nao exige a configuracao do cliente
    if (!allowMfaSetup && !allowPasswordChange && !req.session.readOnly && await require('../lib/securityPolicy').mustSetup2fa(req.user))
      throw new HttpError(403, 'Ative a verificação em duas etapas', { code: 'MFA_SETUP_REQUIRED' });
    next();
  };
}

const requireRole = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) throw new HttpError(403, 'Acesso negado');
  next();
};

// Contexto da empresa: carrega empresa + assinatura + plano e aplica regras de acesso.
// Loja de demonstracao usa os recursos do plano mais completo, sem assinatura nem cobranca.
let demoPlanCache = null;
async function demoPlan() {
  if (!demoPlanCache || demoPlanCache.at < Date.now() - 600000) {
    const p = (await db.query('SELECT name, modules, max_users, max_branches FROM plans WHERE active AND NOT is_custom ORDER BY price_monthly DESC LIMIT 1')).rows[0] || {};
    demoPlanCache = { at: Date.now(), v: { plan_name: p.name, modules: p.modules || [], max_users: p.max_users || 5, max_branches: p.max_branches || 1 } };
  }
  return demoPlanCache.v;
}

async function companyContext(req, _res, next) {
  if (!COMPANY_ROLES.includes(req.user.role) || !req.user.company_id) throw new HttpError(403, 'Acesso negado');
  const { rows } = await db.query(
    `SELECT c.id, c.trade_name, c.status AS company_status, c.tenant_id, c.is_demo, c.demo_expires_at,
            s.id AS subscription_id, s.status AS sub_status, s.current_period_end,
            p.name AS plan_name, p.max_users, p.max_branches, p.modules
       FROM companies c
       LEFT JOIN subscriptions s ON s.company_id = c.id AND s.status NOT IN ('cancelled','ended')
       LEFT JOIN plans p ON p.id = s.plan_id
      WHERE c.id = $1`,
    [req.user.company_id]
  );
  const ctx = rows[0];
  if (!ctx) throw new HttpError(403, 'Empresa não encontrada');
  if (ctx.company_status === 'blocked') throw new HttpError(403, 'Acesso bloqueado pelo administrador', { code: 'COMPANY_BLOCKED' });
  if (ctx.is_demo) Object.assign(ctx, await demoPlan(), { sub_status: 'trial', current_period_end: ctx.demo_expires_at });
  ctx.writable = ctx.company_status !== 'suspended' && WRITABLE_SUB.includes(ctx.sub_status);
  ctx.modules = ctx.modules || [];
  req.company = ctx;
  next();
}

// Bloqueia operacoes de escrita quando a assinatura nao permite (dados continuam legiveis).
function requireWritable(req, _res, next) {
  if (!req.company.writable)
    throw new HttpError(402, 'Assinatura inativa: acesso somente leitura. Regularize o pagamento para voltar a operar.', { code: 'READ_ONLY' });
  next();
}

const hasPermission = (user, perm) => user.role === 'owner' || (user.permissions || []).includes(perm);

const requirePermission = (perm) => (req, _res, next) => {
  if (!hasPermission(req.user, perm)) throw new HttpError(403, `Permissão necessária: ${perm}`);
  next();
};

const requireModule = (mod) => (req, _res, next) => {
  if (!req.company.modules.includes(mod))
    throw new HttpError(403, `Módulo "${mod}" não incluído no plano ${req.company.plan_name || ''}`.trim(), { code: 'PLAN_MODULE' });
  next();
};

module.exports = {
  COOKIE, IMP_COOKIE, COMPANY_ROLES, ALL_PERMISSIONS, loadSession, demoPlan, readCookie, requireAuth, requireRole,
  companyContext, requireWritable, requirePermission, requireModule, hasPermission, readToken,
};
