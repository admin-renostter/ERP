/**
 * Auth Routes — Login, Refresh, Me, Logout
 *
 * Sprint 0 — Segurança Crítica
 *
 * Substitui a autenticação baseada em headers manipuláveis por JWT real.
 * - POST /api/auth/login    → emite access + refresh tokens
 * - POST /api/auth/refresh  → renova access token usando refresh token
 * - GET  /api/auth/me       → dados do usuário autenticado (do JWT)
 * - POST /api/auth/logout   → (cliente descarta tokens; server loga auditoria)
 *
 * IMPORTANTE — sobre usuários e senhas:
 *
 *   Hoje, os usuários vivem em DUAS fontes:
 *     1. localStorage do browser (seed em js/storage.js) — usado pelo frontend
 *     2. Tabela `usuarios` no SQLite (backend) — tem username, password (plain)
 *
 *   A Sprint 1 vai migrar para bcrypt e unificar. Por ora (Sprint 0), a
 *   rota /api/auth/login faz o seguinte:
 *     - Lê o usuário do banco SQLite (mais confiável que o localStorage)
 *     - Se a senha armazenada parece bcrypt ($2a$/$2b$/$2y$ prefix), usa bcrypt
 *     - Se for plain text, usa comparação direta (legado)
 *     - Emite JWT com userId/role/name do banco
 *
 *   A migração de senhas para bcrypt acontece na Sprint 1.6.
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const router = express.Router();

const db = require('../db/provedor');
const Usuarios = require('../services/auth/usuarios');
const {
    signAccessToken,
    signRefreshToken,
    verifyToken,
    parseTTL,
    ACCESS_TOKEN_TTL,
} = require('../middleware/authJWT');
const { validate, schemas } = require('../middleware/validate');
const JWTBlacklist = require('../services/JWTBlacklistService');
const Config = require('../config');
const Auditoria = require('../services/auditoria');

const TenantService = require('../services/TenantService');
const { getUserTenants, userHasAccessTo } = TenantService;
const { getPlan } = require('../config/plans');
const crypto = require('crypto');
const RateLimiter = require('../middleware/rateLimiter');
const PasswordPolicy = require('../services/PasswordPolicy');
const LoginGuard = require('../services/LoginGuard');
const SecurityLogger = require('../services/SecurityLogger');
const DoisFatores = require('../services/DoisFatores');
const LoginUnico = require('../services/LoginUnico');

// Troca de senha do primeiro acesso: 10 tentativas / 15 min / IP.
const setPasswordLimiter = new RateLimiter({ windowMs: 15 * 60_000, max: 10, message: 'Muitas tentativas de troca de senha. Aguarde alguns minutos.' });

// Modelo Híbrido: signup cria tenant+usuário sem JWT prévio — limita abuso
// (10 tentativas / hora / IP, bem mais apertado que o login já limitado).
const signupLimiter = new RateLimiter({ windowMs: 60 * 60_000, max: 10, message: 'Muitas tentativas de cadastro. Tente novamente mais tarde.' });

const BCRYPT_PREFIX_RE = /^\$2[aby]\$\d{2}\$.{53}$/;

// Proteção contra força bruta: services/LoginGuard.js (por IP, por conta+IP e
// bloqueio progressivo da conta, em Redis). O antigo Map em memória por IP foi
// removido: atrás do socat todos os visitantes tinham o mesmo IP.

// Hash fixo para igualar o tempo de resposta quando a conta não existe
// (evita descobrir e-mails cadastrados pelo tempo de resposta).
const DUMMY_HASH = bcrypt.hashSync('renostter-timing-equalizer', parseInt(Config.texto('BCRYPT_ROUNDS'), 10));

function clientIp(req) {
    return String(req.ip || (req.socket && req.socket.remoteAddress) || 'unknown').replace(/^::ffff:/, '');
}

function tooManyAttempts(res, check) {
    const sec = Math.max(60, Math.ceil(check.retryAfterSec || 900));
    res.setHeader('Retry-After', String(sec));
    return res.status(429).json({
        success: false,
        error: `Muitas tentativas. Tente novamente em ${Math.ceil(sec / 60)} minuto${sec > 60 ? 's' : ''}.`,
        code: 'TOO_MANY_ATTEMPTS',
        retryAfterSec: sec,
    });
}

function isBcryptHash(s) {
    return typeof s === 'string' && BCRYPT_PREFIX_RE.test(s);
}

async function verifyPassword(plain, stored) {
    if (isBcryptHash(stored)) {
        return await bcrypt.compare(plain, stored);
    }
    // Senha plain text (legado). Sprint 1 vai forçar migração.
    return plain === stored;
}

/**
 * POST /api/auth/signup — Modelo Híbrido, canal SaaS (self-signup)
 *
 * Cria um novo tenant no plano 'trial' (config/plans.js) + o usuário
 * dono (role tenant 'owner'). Não passa por Stripe: trial é gratuito por
 * `trialDurationDays`. Quando esse prazo passar, tenantLimits.js bloqueia
 * o acesso automaticamente via `data_expiracao` (com dias de tolerância).
 *
 * Body: { nome, email, password, empresa, slug? }
 * Returns: mesmo formato de /login (accessToken, refreshToken, user)
 */
router.post('/signup', signupLimiter.middleware(), validate(schemas.authSignup), async (req, res) => {
    const ip = clientIp(req);
    const { nome, email, password, empresa } = req.body;
    const emailNorm = String(email).trim().toLowerCase();

    try {
        const existing = await Usuarios.buscarPorEmail(db, emailNorm);
        if (existing) {
            return res.status(409).json({
                success: false,
                error: 'Já existe uma conta com este email',
                code: 'EMAIL_IN_USE',
            });
        }

        // Slug: usa o informado, ou deriva do nome da empresa.
        let slug = req.body.slug
            ? String(req.body.slug).toLowerCase().trim()
            : String(empresa).toLowerCase().trim()
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // remove acentos
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '')
                .slice(0, 40);
        if (slug.length < 2) slug = `empresa-${crypto.randomBytes(3).toString('hex')}`;
        if (await TenantService.getTenantBySlug(slug)) {
            slug = `${slug.slice(0, 32)}-${crypto.randomBytes(3).toString('hex')}`;
        }

        const trialPlan = getPlan('trial');
        if (!trialPlan) {
            throw new Error('Plano trial não configurado (config/plans.js)');
        }

        const passwordHash = await bcrypt.hash(password, parseInt(Config.texto('BCRYPT_ROUNDS'), 10));
        const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;

        await Usuarios.criarDono(db, { id: userId, nome, email: emailNorm, senhaHash: passwordHash });

        const dataExpiracao = new Date(Date.now() + trialPlan.trialDurationDays * 24 * 60 * 60 * 1000).toISOString();

        let tenant;
        try {
            tenant = await TenantService.createTenant({
                slug,
                nome: empresa,
                email: emailNorm,
                plano: 'trial',
                status: 'trial',
                limite_usuarios: trialPlan.limits.usuarios,
                limite_contratos: trialPlan.limits.contratos,
                limite_armazenamento_mb: trialPlan.limits.armazenamento_mb,
                data_expiracao: dataExpiracao,
                ownerUserId: userId,
            });
        } catch (tenantErr) {
            // Rollback manual do usuário criado, já que não há transação cross-tabela aqui.
            await Usuarios.remover(db, userId).catch(() => {});
            throw tenantErr;
        }

        const payload = {
            userId,
            username: emailNorm,
            email: emailNorm,
            role: 'admin',
            name: nome,
            clientId: null,
            tenantId: tenant.id,
            tenantRole: 'owner',
        };
        const accessToken = signAccessToken(payload);
        const refreshToken = signRefreshToken({ userId, tokenVersion: 0 });

        // registrar() nao propaga erro: auditoria nunca bloqueia o cadastro.
        await Auditoria.registrar(db, {
            usuarioId: userId, usuarioNome: nome, acao: 'SIGNUP_TRIAL', entidade: 'auth', entidadeId: userId,
            detalhes: { tenantId: tenant.id, slug, plano: 'trial' }, ip,
        });

        return res.status(201).json({
            success: true,
            accessToken,
            refreshToken,
            tokenType: 'Bearer',
            expiresIn: ACCESS_TOKEN_TTL, // o mesmo valor do token assinado (antes dizia 2h para um token de 15 min)
            user: {
                id: userId,
                username: emailNorm,
                email: emailNorm,
                name: nome,
                role: 'admin',
                clientId: null,
                photo: null,
                tenantId: tenant.id,
                tenantRole: 'owner',
            },
            tenant: {
                id: tenant.id,
                slug: tenant.slug,
                nome: tenant.nome,
                plano: tenant.plano,
                trialExpiraEm: tenant.data_expiracao,
            },
        });
    } catch (err) {
        console.error('[Auth] Erro no signup:', err);
        if (String(err.message || '').includes('slug já em uso')) {
            return res.status(409).json({ success: false, error: 'Identificador de empresa já em uso, tente outro', code: 'SLUG_IN_USE' });
        }
        return res.status(500).json({
            success: false,
            error: 'Erro interno ao criar conta',
            code: 'SIGNUP_INTERNAL_ERROR',
        });
    }
});

/**
 * Gera a sessão completa (access + refresh token) — usada pelo login e pela
 * troca de senha do primeiro acesso.
 */
/** Papéis com 2FA obrigatório e ainda sem ativar: o front leva à tela de Segurança. */
function comAviso2fa(sessao, user) {
    if (sessao && DoisFatores.obrigatorio(user.role) && !DoisFatores.ativo(user)) sessao.twofaPendente = true;
    return sessao;
}

async function buildSession(user, ip) {
    // Sprint 13: resolve o tenant ativo do usuário.
    // Ordem: (1) primeiro tenant ativo; (2) tenant default.
    let tenantId = TenantService.DEFAULT_TENANT_ID;
    let tenantRole = 'legacy-default';
    try {
        const userTenants = await getUserTenants(user.id);
        if (userTenants && userTenants.length > 0) {
            tenantId = userTenants[0].id;
            tenantRole = userTenants[0].role;
        }
    } catch (e) {
        console.warn('[Auth] Falha ao resolver tenant do user; usando default:', e.message);
    }

    const payload = {
        userId: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        name: user.name,
        clientId: user.client_id || null,
        tenantId,             // Sprint 13
        tenantRole,           // Sprint 13
    };

    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken({
        userId: user.id,
        tokenVersion: user.token_version || 0,
    });

    // Log de auditoria (não bloqueia resposta se falhar)
    await Auditoria.registrar(db, {
        usuarioId: user.id, usuarioNome: user.name, acao: 'LOGIN', entidade: 'auth', entidadeId: user.id,
        detalhes: { method: 'jwt', tenantId }, ip,
    });

    return {
        success: true,
        accessToken,
        refreshToken,
        deviceToken: LoginGuard.issueDeviceToken(user.id), // dispositivo confiável (ver LoginGuard)
        tokenType: 'Bearer',
        expiresIn: ACCESS_TOKEN_TTL, // o mesmo valor do token assinado (antes dizia 2h para um token de 15 min)
        user: {
            id: user.id,
            username: user.username,
            email: user.email,
            name: user.name,
            role: user.role,
            clientId: user.client_id,
            photo: user.photo || null,
            tenantId,           // Sprint 13
            tenantRole,         // Sprint 13
        },
    };
}

/**
 * POST /api/auth/login
 * Body: { email OR username, password, totp? }
 * Returns: { accessToken, refreshToken, user, expiresIn }
 */
router.post('/login', validate(schemas.authLogin), async (req, res) => {
    const ip = clientIp(req);
    const userAgent = String(req.headers['user-agent'] || '').slice(0, 300);
    const { email, username, password, totp, deviceToken } = req.body;
    const identifier = (email || username || '').trim().toLowerCase();

    if (!identifier || !password) {
        return res.status(400).json({
            success: false,
            error: 'Informe email/username e senha',
            code: 'MISSING_CREDENTIALS',
        });
    }

    // 1) Limite por IP — barato, antes de tocar no banco
    const ipCheck = await LoginGuard.checkIp(ip);
    if (!ipCheck.allowed) return tooManyAttempts(res, ipCheck);

    // Falha de credencial: mesma resposta para "conta não existe" e "senha errada"
    const fail = async (reason, user) => {
        const r = await LoginGuard.recordFailure(identifier, ip);
        SecurityLogger.loginFailed({ email: identifier, ip, userAgent, reason }).catch(() => {});
        if (r.locked) {
            SecurityLogger.accountLocked({ userId: user && user.id, email: identifier, ip, until: new Date(Date.now() + r.lockSec * 1000).toISOString() }).catch(() => {});
            console.warn(`[Auth] Conta bloqueada por ${Math.round(r.lockSec / 60)} min após falhas de vários IPs (último: ${ip})`);
        }
        return res.status(401).json({ success: false, error: 'Credenciais inválidas', code: reason === 'invalid_2fa' ? 'INVALID_2FA' : 'INVALID_CREDENTIALS' });
    };

    try {
        // Tenta achar o usuário (email ou username)
        const user = await Usuarios.buscarPorLogin(db, identifier);

        // 2) Limites da conta (por conta+IP e bloqueio da conta). Um dispositivo
        //    em que o dono já entrou não é barrado pelo bloqueio da conta.
        const trusted = !!user && LoginGuard.isTrustedDevice(deviceToken, user.id);
        const accCheck = await LoginGuard.checkAccount(identifier, ip, trusted);
        if (!accCheck.allowed) return tooManyAttempts(res, accCheck);

        const ativo = user && !(user.ativo === 0 || user.ativo === false || user.ativo === '0');
        if (!ativo) {
            await bcrypt.compare(password, DUMMY_HASH); // mesmo tempo de resposta de uma conta real
            // Login �nico: e-mail/senha de um acesso do Portal do Cliente tamb�m entram por aqui
            const viaPortal = await LoginUnico.sessaoDoPortal(identifier, password, ip, userAgent);
            if (viaPortal) {
                await LoginGuard.recordSuccess(identifier, ip);
                SecurityLogger.loginSuccess({ userId: viaPortal.portalUser.id, email: viaPortal.portalUser.email, ip, userAgent }).catch(() => {});
                return res.json(viaPortal);
            }
            return fail(user ? 'inactive' : 'unknown_user', user);
        }

        const passwordOk = await verifyPassword(password, user.password);
        if (!passwordOk) {
            // Login �nico: e-mail/senha de um acesso do Portal do Cliente tamb�m entram por aqui
            const viaPortal = await LoginUnico.sessaoDoPortal(identifier, password, ip, userAgent);
            if (viaPortal) {
                await LoginGuard.recordSuccess(identifier, ip);
                SecurityLogger.loginSuccess({ userId: viaPortal.portalUser.id, email: viaPortal.portalUser.email, ip, userAgent }).catch(() => {});
                return res.json(viaPortal);
            }
            return fail('wrong_password', user);
        }

        // Onda 1 — 2FA no servidor: com o segredo cadastrado, o código é obrigatório
        // (aplicativo autenticador ou código de recuperação de uso único).
        if (DoisFatores.ativo(user)) {
            if (!totp) {
                return res.status(401).json({ success: false, error: 'Digite o código do aplicativo autenticador.', code: 'TOTP_REQUIRED' });
            }
            const r2 = await DoisFatores.conferirLogin(db, user, totp);
            if (!r2.ok) return fail('invalid_2fa', user);
            if (r2.via === 'recuperacao') {
                console.warn(`[Auth] login com código de recuperação (restam ${r2.restantes}) — usuário ${user.id}`);
            }
        }

        // Sucesso — zera os contadores desta conta
        await LoginGuard.recordSuccess(identifier, ip);

        // Primeiro acesso: com troca obrigatória, a sessão NÃO é entregue.
        // Só um changeToken (15 min) que serve apenas para /api/auth/set-password.
        const mustChange = Number(user.must_change_password) === 1 || password === PasswordPolicy.DEFAULT_PASSWORD;
        if (mustChange) {
            return res.json({
                success: true,
                mustChangePassword: true,
                changeToken: PasswordPolicy.signChangeToken(user),
                user: { name: user.name || user.nome, email: user.email },
            });
        }

        SecurityLogger.loginSuccess({ userId: user.id, email: user.email, ip, userAgent }).catch(() => {});
        // Cliente do ERP (perfil "cliente"): a mesma senha vale no portal; entrega a sess�o do portal
        const viaErpCliente = await LoginUnico.sessaoDoClienteDoErp(user, ip, userAgent);
        if (viaErpCliente) return res.json(viaErpCliente);
        return res.json(comAviso2fa(await buildSession(user, ip), user));
    } catch (err) {
        console.error('[Auth] Erro no login:', err);
        return res.status(500).json({
            success: false,
            error: 'Erro interno ao autenticar',
            code: 'AUTH_INTERNAL_ERROR',
        });
    }
});

/**
 * POST /api/auth/set-password — troca obrigatória do primeiro acesso.
 * Body: { changeToken, newPassword }
 * Returns: a mesma sessão do /login (accessToken, refreshToken, user...).
 * Rota pública (o changeToken é validado aqui): ver PUBLIC_PATHS em authJWT.
 */
/**
 * POST /api/auth/forgot-password   Body: { email }
 * "Esqueci minha senha": se o e-mail for de um usuário ativo, envia um link de uso
 * único (1h) para criar uma senha nova (trocar-senha.html#convite=...).
 * A resposta é SEMPRE a mesma — não revela se o e-mail existe.
 * A senha atual continua valendo até a pessoa criar a nova.
 */
const forgotLimiter = new RateLimiter({ windowMs: 15 * 60_000, max: 5, message: 'Muitos pedidos de redefinição. Aguarde alguns minutos.' });
const FORGOT_TTL = Config.texto('FORGOT_TOKEN_TTL') || '1h';
const forgotUltimoEnvio = new Map(); // e-mail → timestamp (1 envio a cada 2 min por conta)
router.post('/forgot-password', forgotLimiter.middleware(), async (req, res) => {
    const ip = clientIp(req);
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const resposta = { success: true, message: 'Se o e-mail estiver cadastrado, você vai receber um link para criar uma nova senha.' };
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.json(resposta);

    const agora = Date.now();
    if (agora - (forgotUltimoEnvio.get(email) || 0) < 2 * 60_000) return res.json(resposta);
    forgotUltimoEnvio.set(email, agora);
    if (forgotUltimoEnvio.size > 5000) forgotUltimoEnvio.clear();

    // Responde já; o envio acontece em segundo plano (mesmo tempo de resposta com ou sem conta)
    res.json(resposta);
    try {
        const user = await Usuarios.buscarPorLogin(db, email);
        const ativo = user && !(user.ativo === 0 || user.ativo === false || user.ativo === '0') && !user.excluido_em;
        if (!ativo || !user.email) { await LoginUnico.enviarResetDoPortal(email); return; }
        const r = await require('../services/AccessInviteService').enviarConvite(user, 'esqueci', FORGOT_TTL);
        await Auditoria.registrar(db, {
            usuarioId: user.id, usuarioNome: user.name || user.nome || '', acao: 'SENHA_ESQUECIDA_LINK_ENVIADO',
            entidade: 'usuarios', entidadeId: user.id, detalhes: { ip, email: r.mode }, ip,
        });
    } catch (e) {
        console.warn('[Auth] esqueci minha senha falhou:', e.message);
    }
});

router.post('/set-password', setPasswordLimiter.middleware(), async (req, res) => {
    const ip = clientIp(req);
    const { changeToken, newPassword } = req.body || {};
    if (!changeToken || !newPassword || typeof newPassword !== 'string') {
        return res.status(400).json({ success: false, error: 'Informe a nova senha.', code: 'MISSING_FIELDS' });
    }

    let tokenPayload;
    try {
        tokenPayload = PasswordPolicy.verifyChangeToken(changeToken);
    } catch (e) {
        const expired = e.name === 'TokenExpiredError';
        return res.status(401).json({
            success: false,
            error: expired ? 'O prazo para criar a senha expirou. Peça ao administrador para reenviar o acesso ou entre com a senha inicial.' : 'Link de criação de senha inválido. Peça ao administrador para reenviar o acesso.',
            code: expired ? 'CHANGE_TOKEN_EXPIRED' : 'INVALID_CHANGE_TOKEN',
        });
    }

    try {
        const user = await Usuarios.buscarPorId(db, tokenPayload.userId);
        if (!user || user.ativo === 0 || user.ativo === false || user.ativo === '0') {
            return res.status(401).json({ success: false, error: 'Usuário inválido ou desativado.', code: 'INVALID_USER' });
        }
        // Uso único: se a senha já mudou desde a emissão, o token não vale mais.
        if (PasswordPolicy.fingerprint(user.password) !== tokenPayload.ph) {
            return res.status(401).json({ success: false, error: 'Esta troca de senha já foi concluída. Entre com a nova senha.', code: 'CHANGE_TOKEN_USED' });
        }

        const problems = PasswordPolicy.validateStrength(newPassword);
        if (problems.length) {
            return res.status(400).json({ success: false, error: 'A senha precisa de: ' + problems.join(', ') + '.', code: 'WEAK_PASSWORD', requirements: problems });
        }
        if (await PasswordPolicy.isReused(user.id, newPassword, user.password)) {
            return res.status(400).json({
                success: false,
                error: `Escolha uma senha diferente das últimas ${PasswordPolicy.HISTORY_SIZE}.`,
                code: 'PASSWORD_REUSED',
            });
        }

        const newHash = await PasswordPolicy.hashPassword(newPassword);
        await PasswordPolicy.recordHistory(user.id, user.password);
        await Usuarios.gravarSenha(db, user.id, newHash);

        await Auditoria.registrar(db, {
            usuarioId: user.id, usuarioNome: user.name || '', acao: 'PRIMEIRO_ACESSO_SENHA_DEFINIDA',
            entidade: 'usuarios', entidadeId: user.id, detalhes: { ip }, ip,
        });

        user.password = newHash;
        user.must_change_password = 0;
        return res.json(comAviso2fa(await buildSession(user, ip), user));
    } catch (err) {
        console.error('[Auth] Erro ao definir senha:', err);
        return res.status(500).json({ success: false, error: 'Erro interno ao definir a senha.', code: 'SET_PASSWORD_ERROR' });
    }
});

/**
 * POST /api/auth/refresh
 * Body: { refreshToken }
 * Returns: { accessToken, expiresIn }
 */
router.post('/refresh', validate(schemas.authRefresh), async (req, res) => {
    const { refreshToken } = req.body;

    let payload;
    try {
        payload = jwtVerifyRefresh(refreshToken);
    } catch (err) {
        const code = err.name === 'TokenExpiredError' ? 'REFRESH_EXPIRED' : 'INVALID_REFRESH';
        return res.status(401).json({ success: false, error: 'Refresh token inválido', code });
    }

    if (payload.aud !== 'renostter-refresh') {
        return res.status(401).json({ success: false, error: 'Token não é um refresh token', code: 'INVALID_REFRESH_TYPE' });
    }

    try {
        const user = await Usuarios.buscarParaRefresh(db, payload.userId);
        if (!user || user.ativo === 0 || user.ativo === false) {
            return res.status(401).json({ success: false, error: 'Usuário inativo ou removido', code: 'USER_INACTIVE' });
        }
        if ((user.token_version || 0) !== (payload.tokenVersion || 0)) {
            return res.status(401).json({ success: false, error: 'Token version mismatch (rotacionado)', code: 'TOKEN_VERSION' });
        }

        // Sprint 13: re-resolve tenant atual (pode ter mudado desde o login)
        let tenantId = TenantService.DEFAULT_TENANT_ID;
        let tenantRole = 'legacy-default';
        try {
            const userTenants = await getUserTenants(user.id);
            if (userTenants && userTenants.length > 0) {
                tenantId = userTenants[0].id;
                tenantRole = userTenants[0].role;
            }
        } catch (_) {}

        const newAccess = signAccessToken({
            userId: user.id,
            username: user.username,
            email: user.email,
            role: user.role,
            name: user.name,
            clientId: user.client_id || null,
            tenantId,
            tenantRole,
        });

        return res.json({
            success: true,
            accessToken: newAccess,
            tokenType: 'Bearer',
            expiresIn: ACCESS_TOKEN_TTL, // o mesmo valor do token assinado (antes dizia 2h para um token de 15 min)
        });
    } catch (err) {
        console.error('[Auth] Erro no refresh:', err);
        return res.status(500).json({ success: false, error: 'Erro interno no refresh', code: 'REFRESH_INTERNAL_ERROR' });
    }
});

/**
 * GET /api/auth/me
 * Header: Authorization: Bearer <accessToken>
 * Returns: dados do usuário do JWT
 */
router.get('/me', async (req, res) => {
    if (!req.auditInfo?.userId) {
        return res.status(401).json({ success: false, error: 'Não autenticado', code: 'NO_AUTH' });
    }

    // Sprint 13: lista todos os tenants do user (para o seletor do UI)
    let tenants = [];
    try {
        tenants = await getUserTenants(req.auditInfo.userId);
    } catch (_) {}

    return res.json({
        success: true,
        user: {
            id: req.auditInfo.userId,
            name: req.auditInfo.userName,
            role: req.auditInfo.role,
            clientId: req.auditInfo.clientId || null,
            tenantId: req.auditInfo.tenantId || null,         // Sprint 13
            tenantRole: req.auditInfo.tenantRole || null,     // Sprint 13
        },
        tenants,                                              // Sprint 13
        authSource: req.auditInfo.authSource || 'unknown',
    });
});

/**
 * POST /api/auth/logout
 * SECURITY HARDENING 2 — V09: agora revoga o JWT atual (blacklist).
 *   - Adiciona o jti à tabela jwt_revoked
 *   - O middleware checkRevokedToken rejeitará requests futuras com este token
 *   - Logout de "fato" (não apenas auditoria como antes)
 *
 * Header: Authorization: Bearer <accessToken>
 * Returns: { success: true, message }
 */
router.post('/logout', async (req, res) => {
    const userId = req.auditInfo?.userId;
    const jti = req.auditInfo?.jti;
    const ip = clientIp(req);

    try {
        // 1. Adiciona o token à blacklist (revoga imediatamente)
        if (jti && userId) {
            const expiresAt = Math.floor(Date.now() / 1000) + parseTTL(Config.texto('JWT_ACCESS_TTL') || '15m');
            await JWTBlacklist.revokeToken(jti, userId, expiresAt, 'logout', userId);
        }

        // 2. Log de auditoria
        if (userId) {
            await Auditoria.registrar(db, {
                usuarioId: userId, acao: 'LOGOUT', entidade: 'auth', entidadeId: userId,
                detalhes: { method: 'jwt', jti: jti ? jti.substring(0, 8) + '...' : null }, ip,
            });
        }
    } catch (e) {
        console.warn('[Auth] Falha no logout:', e.message);
        // Não bloqueia — logout é idempotente
    }

    return res.json({
        success: true,
        message: 'Logout realizado. Token revogado.',
    });
});

/**
 * POST /api/auth/logout-all
 * Revoga TODOS os tokens do usuário (força re-login em todos os devices).
 * SECURITY HARDENING 2 — V09
 *
 * Útil em caso de:
 *   - Senha alterada
 *   - Atividade suspeita
 *   - Comprometimento de credenciais
 *
 * Returns: { success: true, expiresAt }
 */
router.post('/logout-all', async (req, res) => {
    const userId = req.auditInfo?.userId;
    const ip = clientIp(req);

    if (!userId) {
        return res.status(401).json({ success: false, error: 'Não autenticado', code: 'NO_AUTH' });
    }

    try {
        const result = await JWTBlacklist.revokeAllForUser(userId, 'admin_action', userId);
        // Também incrementa token_version para invalidar refresh tokens
        await Usuarios.girarVersaoDoToken(db, userId);
        // Log de auditoria
        // estrito: comportamento de sempre (falha ao auditar o logout-all devolve erro). Ver "Pendencias" do PR 1.1.
        await Auditoria.registrar(db, {
            usuarioId: userId, acao: 'LOGOUT_ALL', entidade: 'auth', entidadeId: userId,
            detalhes: { method: 'jwt' }, ip,
        }, { estrito: true });
        return res.json({
            success: true,
            message: 'Todas as sessões foram revogadas. Faça login novamente.',
            expiresAt: result.expiresAt,
        });
    } catch (e) {
        console.error('[Auth] Erro em logout-all:', e);
        return res.status(500).json({ success: false, error: 'Erro ao revogar sessões', code: 'LOGOUT_ALL_ERROR' });
    }
});

/**
 * GET /api/auth/revoked
 * Lista tokens revogados do usuário atual (auditoria).
 * SECURITY HARDENING 2 — V09
 */
router.get('/revoked', async (req, res) => {
    const userId = req.auditInfo?.userId;
    if (!userId) {
        return res.status(401).json({ success: false, error: 'Não autenticado', code: 'NO_AUTH' });
    }
    try {
        const revoked = await JWTBlacklist.listRevoked({ userId, limit: 20 });
        return res.json({ success: true, data: revoked, total: revoked.length });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

/**
 * POST /api/auth/switch-tenant
 * Body: { tenantId }  → emite novo access token para o tenant escolhido
 *
 * Sprint 13: permite ao user alternar entre os tenants que ele participa.
 * Valida que o user tem acesso ao tenant antes de emitir o token.
 */
router.post('/switch-tenant', async (req, res) => {
    const userId = req.auditInfo?.userId;
    const { tenantId } = req.body || {};
    if (!userId) {
        return res.status(401).json({ success: false, error: 'Não autenticado', code: 'NO_AUTH' });
    }
    if (!tenantId) {
        return res.status(400).json({ success: false, error: 'tenantId obrigatório', code: 'MISSING_TENANT' });
    }

    try {
        const access = await userHasAccessTo(userId, tenantId);
        const isSuperadmin = req.auditInfo.role === 'superadmin';
        const isDefault = tenantId === TenantService.DEFAULT_TENANT_ID;

        if (!isSuperadmin && !isDefault && (!access || !access.hasAccess)) {
            return res.status(403).json({
                success: false,
                error: 'Sem acesso a este tenant',
                code: 'TENANT_FORBIDDEN',
            });
        }

        const user = await Usuarios.buscarParaTrocaDeEmpresa(db, userId);
        if (!user) {
            return res.status(401).json({ success: false, error: 'Usuário não encontrado', code: 'USER_NOT_FOUND' });
        }

        const tenantRole = isSuperadmin ? 'superadmin'
                          : isDefault ? 'legacy-default'
                          : access.role;

        const newAccess = signAccessToken({
            userId: user.id,
            username: user.username,
            email: user.email,
            role: user.role,
            name: user.name,
            clientId: user.client_id || null,
            tenantId,
            tenantRole,
        });

        return res.json({
            success: true,
            accessToken: newAccess,
            tokenType: 'Bearer',
            expiresIn: ACCESS_TOKEN_TTL, // o mesmo valor do token assinado (antes dizia 2h para um token de 15 min)
            tenantId,
            tenantRole,
        });
    } catch (err) {
        console.error('[Auth] Erro no switch-tenant:', err);
        return res.status(500).json({ success: false, error: 'Erro ao trocar de tenant', code: 'SWITCH_TENANT_ERROR' });
    }
});

/**
 * Helper local: verifica refresh token (mesmo secret, aud diferente).
 */
function jwtVerifyRefresh(token) {
    return verifyToken(token);
}

module.exports = router;
