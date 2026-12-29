const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const sec = require('../lib/security');
const { HttpError, parse } = require('../lib/http');
const { audit } = require('../lib/audit');
const { sendMail } = require('../lib/mailer');
const { COOKIE, IMP_COOKIE, requireAuth, demoPlan, readCookie } = require('../middleware/auth');

const router = express.Router();
const SESSION_HOURS = Number(process.env.SESSION_HOURS || 12);
const MAX_FAILED = 5;
let dummyHash = null;

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.LOGIN_RATE_LIMIT || 20),
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Muitas tentativas. Aguarde alguns minutos.' },
});

function setCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}${secure}`);
}

function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, company_id: u.company_id,
    reseller_id: u.reseller_id, permissions: u.permissions, must_change_password: u.must_change_password,
    totp_enabled: u.totp_enabled, admin_profile: u.role === 'admin' ? (u.admin_profile || 'full') : undefined,
    welcome_pending: !u.welcome_seen_at,
  };
}

async function logAccess(req, { userId, email, success, reason }) {
  await db.query(
    'INSERT INTO access_logs (user_id, email, success, reason, ip, user_agent) VALUES ($1,$2,$3,$4,$5,$6)',
    [userId || null, email, success, reason || null, req.ip, req.headers['user-agent'] || null]
  );
}

router.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
  const em = email.toLowerCase();
  const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [em]);
  const u = rows[0];
  const fail = async (reason) => {
    await logAccess(req, { userId: u?.id, email: em, success: false, reason });
    throw new HttpError(401, 'E-mail ou senha inválidos');
  };
  if (!u) {
    // candidato a revendedor/contador: com a senha certa, mostra a situacao do cadastro
    const cand = (await db.query("SELECT status, kind, pending_password_hash, rejected_reason FROM resellers WHERE lower(email)=$1 AND status IN ('pending','rejected') AND pending_password_hash IS NOT NULL ORDER BY id DESC LIMIT 1", [em])).rows[0];
    if (cand && (await sec.verifyPassword(password, cand.pending_password_hash))) {
      await logAccess(req, { email: em, success: false, reason: 'candidatura_' + cand.status });
      const who = cand.kind === 'accountant' ? 'contador parceiro' : 'revendedor';
      throw new HttpError(403, cand.status === 'pending' ? `Seu cadastro de ${who} está em análise. Você recebe um e-mail assim que for aprovado.` : `Seu cadastro de ${who} não foi aprovado${cand.rejected_reason ? `: ${cand.rejected_reason}` : ''}. Fale com a gente pelo contato do site.`);
    }
    dummyHash ||= await sec.hashPassword(sec.randomToken());
    await sec.verifyPassword(password, dummyHash); // tempo semelhante ao de usuario existente
    return fail('usuario_inexistente');
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    await logAccess(req, { userId: u.id, email: em, success: false, reason: 'bloqueio_temporario' });
    throw new HttpError(429, 'Conta temporariamente bloqueada por tentativas excessivas. Tente em 15 minutos.');
  }
  if (!(await sec.verifyPassword(password, u.password_hash))) {
    const failed = u.failed_logins + 1;
    await db.query(
      `UPDATE users SET failed_logins = CASE WHEN $2 >= ${MAX_FAILED} THEN 0 ELSE $2 END,
         locked_until = CASE WHEN $2 >= ${MAX_FAILED} THEN now() + interval '15 minutes' ELSE NULL END WHERE id = $1`,
      [u.id, failed]
    );
    return fail('senha_incorreta');
  }
  if (u.status !== 'active') {
    await logAccess(req, { userId: u.id, email: em, success: false, reason: 'usuario_' + u.status });
    throw new HttpError(403, 'Usuário sem acesso. Contate o administrador.');
  }
  if (u.company_id) {
    const c = await db.query('SELECT status FROM companies WHERE id = $1', [u.company_id]);
    if (c.rows[0]?.status === 'blocked') {
      await logAccess(req, { userId: u.id, email: em, success: false, reason: 'empresa_bloqueada' });
      throw new HttpError(403, 'Acesso da empresa bloqueado. Contate o suporte.');
    }
  }
  if (u.reseller_id) {
    const r = await db.query('SELECT status FROM resellers WHERE id = $1', [u.reseller_id]);
    if (r.rows[0]?.status !== 'active') throw new HttpError(403, 'Revendedor suspenso. Contate o administrador.');
  }
  const token = sec.randomToken();
  await db.query(
    `INSERT INTO user_sessions (user_id, token_hash, ip, user_agent, mfa_passed, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + ($6 || ' hours')::interval)`,
    [u.id, sec.sha256(token), req.ip, req.headers['user-agent'] || null, !u.totp_enabled, String(SESSION_HOURS)]
  );
  await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
  await logAccess(req, { userId: u.id, email: em, success: true, reason: u.totp_enabled ? 'senha_ok_aguardando_2fa' : null });
  await require('../lib/securityPolicy').checkDevice(req, u).catch((e) => console.error('[seguranca]', e.message));
  setCookie(res, token);
  res.json({ token, mfa_required: u.totp_enabled, user: publicUser(u) });
});

router.post('/mfa', loginLimiter, async (req, res) => {
  const { code } = parse(z.object({ code: z.string() }), req.body);
  if (!req.user) throw new HttpError(401, 'Não autenticado');
  const { rows } = await db.query('SELECT totp_secret FROM users WHERE id = $1', [req.user.id]);
  const secret = rows[0]?.totp_secret && sec.decrypt(rows[0].totp_secret);
  if (!secret || !sec.totpVerify(secret, code)) {
    await logAccess(req, { userId: req.user.id, email: req.user.email, success: false, reason: '2fa_invalido' });
    throw new HttpError(401, 'Código inválido');
  }
  await db.query('UPDATE user_sessions SET mfa_passed = true WHERE id = $1', [req.session.id]);
  await logAccess(req, { userId: req.user.id, email: req.user.email, success: true, reason: '2fa_ok' });
  res.json({ ok: true });
});

// Sai do modo suporte: encerra a sessao somente leitura e volta para a sessao do administrador
router.post('/impersonation/end', async (req, res) => {
  const t = readCookie(req, IMP_COOKIE);
  if (t) {
    const s = (await db.query('UPDATE user_sessions SET revoked_at=now() WHERE token_hash=$1 AND read_only AND revoked_at IS NULL RETURNING user_id, impersonator_id', [sec.sha256(t)])).rows[0];
    if (s) await db.query(`INSERT INTO audit_logs (company_id, user_id, action, entity, entity_id, ip) SELECT u.company_id, $2, 'support.impersonation_ended', 'users', $3, $4 FROM users u WHERE u.id=$1`, [s.user_id, s.impersonator_id, String(s.user_id), req.ip]);
  }
  res.setHeader('Set-Cookie', `${IMP_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

router.post('/logout', async (req, res) => {
  if (req.session?.readOnly) {
    await db.query('UPDATE user_sessions SET revoked_at = now() WHERE id = $1', [req.session.id]);
    res.setHeader('Set-Cookie', `${IMP_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    return res.json({ ok: true, impersonation_ended: true });
  }
  if (req.session) await db.query('UPDATE user_sessions SET revoked_at = now() WHERE id = $1', [req.session.id]);
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

router.get('/me', requireAuth({ allowPasswordChange: true, allowMfaSetup: true }), async (req, res) => {
  let company = null, reseller = null;
  if (req.user.company_id) {
    const r = await db.query(
      `SELECT c.id, c.trade_name, c.status, c.is_demo, c.demo_expires_at, c.demo_ref, c.business_type, c.business_show_all, s.status AS subscription_status, s.current_period_end, p.name AS plan, p.modules
         FROM companies c LEFT JOIN subscriptions s ON s.company_id = c.id AND s.status NOT IN ('cancelled','ended')
         LEFT JOIN plans p ON p.id = s.plan_id WHERE c.id = $1`, [req.user.company_id]);
    company = r.rows[0];
    if (company?.is_demo) { const d = await demoPlan(); Object.assign(company, { subscription_status: 'trial', current_period_end: company.demo_expires_at, plan: d.plan_name, modules: d.modules }); }
  }
  let impersonation = null;
  if (req.session.readOnly && req.session.impersonatorId) {
    impersonation = { by: (await db.query('SELECT name FROM users WHERE id=$1', [req.session.impersonatorId])).rows[0]?.name, read_only: true };
  }
  if (req.user.reseller_id) {
    reseller = (await db.query('SELECT id, full_name, code, white_label FROM resellers WHERE id=$1', [req.user.reseller_id])).rows[0];
  }
  const user = publicUser(req.user);
  user.mfa_setup_required = !req.session.readOnly && await require('../lib/securityPolicy').mustSetup2fa(req.user);
  user.has_passkey = !!req.user.has_passkey;
  res.json({ user, company, reseller, impersonation });
});

// Boas-vindas e tutorial rapido: marca como visto (nao aparece de novo em nenhum aparelho)
router.post('/welcome', requireAuth({ allowPasswordChange: true, allowMfaSetup: true }), async (req, res) => {
  if (!req.session.readOnly) await db.query('UPDATE users SET welcome_seen_at = COALESCE(welcome_seen_at, now()) WHERE id = $1', [req.user.id]);
  res.json({ ok: true });
});
router.post('/change-password', requireAuth({ allowPasswordChange: true, allowMfaSetup: true }), async (req, res) => {
  const { current_password, new_password } = parse(
    z.object({ current_password: z.string(), new_password: z.string() }), req.body);
  const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await sec.verifyPassword(current_password, rows[0].password_hash))) throw new HttpError(400, 'Senha atual incorreta');
  const problem = sec.validatePasswordStrength(new_password);
  if (problem) throw new HttpError(400, 'Senha fraca: ' + problem);
  if (current_password === new_password) throw new HttpError(400, 'A nova senha deve ser diferente da atual');
  await db.query('UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now() WHERE id = $1',
    [req.user.id, await sec.hashPassword(new_password)]);
  // Revoga as demais sessoes
  await db.query('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [req.user.id, req.session.id]);
  await audit({ req, action: 'user.password_changed', entity: 'users', entityId: req.user.id });
  res.json({ ok: true });
});

router.post('/forgot-password', loginLimiter, async (req, res) => {
  const { email } = parse(z.object({ email: z.string().email() }), req.body);
  const { rows } = await db.query("SELECT id, email FROM users WHERE email = $1 AND status = 'active'", [email.toLowerCase()]);
  if (rows[0]) {
    const token = sec.randomToken();
    await db.query("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '1 hour')",
      [rows[0].id, sec.sha256(token)]);
    const base = process.env.APP_URL || 'http://localhost:3000';
    await sendMail({
      to: rows[0].email,
      subject: 'ARCA TROPICAL - Redefinição de senha',
      text: `Para redefinir sua senha acesse (válido por 1 hora):\n${base}/#/redefinir-senha?token=${token}\n\nSe não foi você, ignore esta mensagem.`,
    });
  }
  // Resposta identica exista ou nao o e-mail (evita enumeracao)
  res.json({ ok: true, message: 'Se o e-mail estiver cadastrado, enviaremos as instruções.' });
});

router.post('/reset-password', loginLimiter, async (req, res) => {
  const { token, new_password } = parse(z.object({ token: z.string().min(20), new_password: z.string() }), req.body);
  const problem = sec.validatePasswordStrength(new_password);
  if (problem) throw new HttpError(400, 'Senha fraca: ' + problem);
  await db.tx(async (c) => {
    const { rows } = await c.query(
      'SELECT * FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE', [sec.sha256(token)]);
    if (!rows[0]) throw new HttpError(400, 'Link inválido ou expirado');
    await c.query('UPDATE password_resets SET used_at = now() WHERE id = $1', [rows[0].id]);
    await c.query('UPDATE users SET password_hash = $2, must_change_password = false, failed_logins = 0, locked_until = NULL WHERE id = $1',
      [rows[0].user_id, await sec.hashPassword(new_password)]);
    await c.query('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [rows[0].user_id]);
    await audit({ client: c, req, userId: rows[0].user_id, action: 'user.password_reset', entity: 'users', entityId: rows[0].user_id });
  });
  res.json({ ok: true });
});

// ----- 2FA -----
router.post('/2fa/setup', requireAuth({ allowMfaSetup: true }), async (req, res) => {
  if (req.user.totp_enabled) throw new HttpError(400, '2FA já está ativo');
  const secret = sec.totpNewSecret();
  await db.query('UPDATE users SET totp_secret = $2 WHERE id = $1', [req.user.id, sec.encrypt(secret)]);
  res.json({ secret, otpauth_url: sec.totpUri(secret, req.user.email) });
});

router.post('/2fa/enable', requireAuth({ allowMfaSetup: true }), async (req, res) => {
  const { code } = parse(z.object({ code: z.string() }), req.body);
  const { rows } = await db.query('SELECT totp_secret FROM users WHERE id = $1', [req.user.id]);
  if (!rows[0].totp_secret) throw new HttpError(400, 'Gere o código de configuração primeiro');
  if (!sec.totpVerify(sec.decrypt(rows[0].totp_secret), code)) throw new HttpError(400, 'Código inválido');
  await db.query('UPDATE users SET totp_enabled = true WHERE id = $1', [req.user.id]);
  await audit({ req, action: 'user.2fa_enabled', entity: 'users', entityId: req.user.id });
  res.json({ ok: true });
});

router.post('/2fa/disable', requireAuth(), async (req, res) => {
  if (req.user.role === 'admin') throw new HttpError(400, 'O 2FA é obrigatório para administradores');
  const { password } = parse(z.object({ password: z.string() }), req.body);
  const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await sec.verifyPassword(password, rows[0].password_hash))) throw new HttpError(400, 'Senha incorreta');
  await db.query('UPDATE users SET totp_enabled = false, totp_secret = NULL WHERE id = $1', [req.user.id]);
  await audit({ req, action: 'user.2fa_disabled', entity: 'users', entityId: req.user.id });
  res.json({ ok: true });
});

// ----- Sessoes do proprio usuario -----
router.get('/sessions', requireAuth({ allowMfaSetup: true }), async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, ip, user_agent, created_at, last_seen_at, (id = $2) AS current
       FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_seen_at DESC`,
    [req.user.id, req.session.id]);
  res.json(rows);
});

router.delete('/sessions/:id', requireAuth({ allowMfaSetup: true }), async (req, res) => {
  await db.query('UPDATE user_sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json({ ok: true });
});

// ================= ENTRAR COM DIGITAL / ROSTO (passkeys) =================
const wa = require('../lib/webauthn');
const rpIdOf = (req) => (process.env.APP_URL ? new URL(process.env.APP_URL).hostname : req.hostname);
async function newChallenge(purpose, userId) {
  const ch = wa.b64u(require('crypto').randomBytes(32));
  await db.query("DELETE FROM webauthn_challenges WHERE expires_at < now()");
  await db.query("INSERT INTO webauthn_challenges (challenge, user_id, purpose, expires_at) VALUES ($1,$2,$3, now() + interval '5 minutes')", [ch, userId || null, purpose]);
  return ch;
}
async function takeChallenge(clientDataJSON, purpose) {
  let c; try { c = JSON.parse(wa.unb64u(clientDataJSON).toString('utf8')).challenge; } catch { throw new HttpError(400, 'Resposta do aparelho inválida'); }
  const row = (await db.query('DELETE FROM webauthn_challenges WHERE challenge=$1 AND purpose=$2 AND expires_at > now() RETURNING *', [String(c), purpose])).rows[0];
  if (!row) throw new HttpError(400, 'O pedido expirou. Tente de novo.');
  return row;
}
const credSchema = z.object({ id: z.string().min(10).max(1500), response: z.object({ clientDataJSON: z.string().max(5000), attestationObject: z.string().max(20000).optional(), authenticatorData: z.string().max(5000).optional(), signature: z.string().max(2000).optional(), userHandle: z.string().max(200).optional().nullable() }), transports: z.array(z.string().max(20)).max(8).optional() });

router.post('/passkey/options', loginLimiter, async (req, res) => {
  res.json({ challenge: await newChallenge('login'), rpId: rpIdOf(req), userVerification: 'required', timeout: 60000 });
});
router.post('/passkey/login', loginLimiter, async (req, res) => {
  const d = parse(credSchema, req.body);
  const ch = await takeChallenge(d.response.clientDataJSON, 'login');
  const cred = (await db.query('SELECT * FROM webauthn_credentials WHERE credential_id=$1', [d.id])).rows[0];
  if (!cred) { await logAccess(req, { success: false, reason: 'passkey_desconhecida' }); throw new HttpError(401, 'Esta digital não está cadastrada. Entre com e-mail e senha e cadastre em Minha conta.'); }
  let r;
  try { r = wa.verifyAssertion(d.response, { challenge: ch.challenge, rpId: rpIdOf(req), pem: cred.public_key, alg: cred.alg, prevCount: Number(cred.sign_count) }); }
  catch (e) { await logAccess(req, { userId: cred.user_id, success: false, reason: 'passkey_invalida' }); throw new HttpError(401, 'Não foi possível confirmar: ' + e.message); }
  const u = (await db.query('SELECT * FROM users WHERE id=$1', [cred.user_id])).rows[0];
  if (!u || u.status !== 'active') throw new HttpError(403, 'Usuário sem acesso. Contate o administrador.');
  if (u.company_id && (await db.query("SELECT 1 FROM companies WHERE id=$1 AND status='blocked'", [u.company_id])).rowCount) throw new HttpError(403, 'Acesso da empresa bloqueado. Contate o suporte.');
  if (u.reseller_id && (await db.query("SELECT 1 FROM resellers WHERE id=$1 AND status <> 'active'", [u.reseller_id])).rowCount) throw new HttpError(403, 'Revendedor suspenso. Contate o administrador.');
  await db.query('UPDATE webauthn_credentials SET sign_count=$2, last_used_at=now() WHERE id=$1', [cred.id, r.signCount]);
  const token = sec.randomToken();
  // A digital/rosto confirmada no aparelho vale como segundo fator
  await db.query(`INSERT INTO user_sessions (user_id, token_hash, ip, user_agent, mfa_passed, expires_at) VALUES ($1,$2,$3,$4,true, now() + ($5 || ' hours')::interval)`,
    [u.id, sec.sha256(token), req.ip, req.headers['user-agent'] || null, String(SESSION_HOURS)]);
  await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
  await logAccess(req, { userId: u.id, email: u.email, success: true, reason: 'passkey' });
  await require('../lib/securityPolicy').checkDevice(req, u).catch((e) => console.error('[seguranca]', e.message));
  setCookie(res, token);
  res.json({ token, mfa_required: false, user: publicUser(u) });
});
router.get('/passkeys', requireAuth({ allowMfaSetup: true }), async (req, res) => {
  res.json((await db.query('SELECT id, device, created_at, last_used_at FROM webauthn_credentials WHERE user_id=$1 ORDER BY id', [req.user.id])).rows);
});
router.post('/passkey/register-options', requireAuth({ allowMfaSetup: true }), async (req, res) => {
  if (req.session?.impersonatorId) throw new HttpError(403, 'Indisponível no modo suporte');
  const ex = (await db.query('SELECT credential_id FROM webauthn_credentials WHERE user_id=$1', [req.user.id])).rows;
  res.json({ challenge: await newChallenge('register', req.user.id), rp: { name: 'ARCA TROPICAL SISTEMAS PRO', id: rpIdOf(req) },
    user: { id: wa.b64u(Buffer.from('arca-user-' + req.user.id)), name: req.user.email, displayName: req.user.name },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], timeout: 60000, attestation: 'none',
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, excludeCredentials: ex.map((c) => ({ type: 'public-key', id: c.credential_id })) });
});
router.post('/passkey/register', requireAuth({ allowMfaSetup: true }), async (req, res) => {
  const d = parse(credSchema.extend({ device: z.string().trim().max(60).optional() }), req.body);
  const ch = await takeChallenge(d.response.clientDataJSON, 'register');
  if (Number(ch.user_id) !== Number(req.user.id)) throw new HttpError(400, 'Pedido de outro usuário');
  let r;
  try { r = wa.verifyRegistration(d.response, { challenge: ch.challenge, rpId: rpIdOf(req) }); } catch (e) { throw new HttpError(400, 'Não foi possível cadastrar: ' + e.message); }
  const n = (await db.query('SELECT count(*)::int AS n FROM webauthn_credentials WHERE user_id=$1', [req.user.id])).rows[0].n;
  if (n >= 10) throw new HttpError(400, 'Limite de 10 aparelhos. Remova um antes.');
  await db.query('INSERT INTO webauthn_credentials (user_id, credential_id, public_key, alg, sign_count, device, transports) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [req.user.id, r.credentialId, r.pem, r.alg, r.signCount, d.device || 'Aparelho', d.transports || null]).catch((e) => { if (e.code === '23505') throw new HttpError(409, 'Este aparelho já está cadastrado'); throw e; });
  await audit({ req, action: 'user.passkey_added', entity: 'users', entityId: req.user.id, data: { device: d.device } });
  res.status(201).json({ ok: true });
});
router.delete('/passkeys/:id', requireAuth(), async (req, res) => {
  const r = await db.query('DELETE FROM webauthn_credentials WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!r.rowCount) throw new HttpError(404, 'Aparelho não encontrado');
  await audit({ req, action: 'user.passkey_removed', entity: 'users', entityId: req.user.id });
  res.json({ ok: true });
});

// ================= NOTIFICACOES NO CELULAR =================
const push = require('../services/push');
router.get('/push/key', requireAuth(), async (_req, res) => res.json({ key: (await push.vapid()).publicKey }));
router.post('/push/subscribe', requireAuth(), async (req, res) => {
  if (req.session?.impersonatorId) throw new HttpError(403, 'Indisponível no modo suporte');
  const d = parse(z.object({ endpoint: z.string().url().max(1000).refine((u) => u.startsWith('https://'), 'Endereço inválido'), keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }), device: z.string().max(80).optional() }), req.body);
  await db.query(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (endpoint) DO UPDATE SET user_id=$1, p256dh=$3, auth=$4, device=$5, failures=0`, [req.user.id, d.endpoint, d.keys.p256dh, d.keys.auth, d.device || null]);
  res.status(201).json({ ok: true });
});
router.post('/push/unsubscribe', requireAuth(), async (req, res) => {
  const { endpoint } = parse(z.object({ endpoint: z.string().max(1000) }), req.body);
  await db.query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2', [endpoint, req.user.id]);
  res.json({ ok: true });
});
router.get('/push/devices', requireAuth(), async (req, res) => res.json((await db.query('SELECT id, device, created_at, last_ok_at, endpoint FROM push_subscriptions WHERE user_id=$1 ORDER BY id', [req.user.id])).rows.map((x) => ({ ...x, endpoint_tail: x.endpoint.slice(-12), endpoint: undefined, endpoint_hash: sec.sha256(x.endpoint).slice(0, 16) }))));
router.post('/push/test', requireAuth(), async (req, res) => {
  const n = await push.sendToUsers([req.user.id], { title: '🔔 Notificações ligadas', body: 'Pronto! Você vai receber os avisos do ARCA neste aparelho.', url: '/#/', tag: 'test' });
  res.json({ sent: n });
});

module.exports = { router, publicUser };
