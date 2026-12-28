/**
 * services/PasswordPolicy.js — regras de senha e do primeiro acesso.
 *
 * Fluxo:
 *   1. Admin cria (ou reseta) o usuário → senha = DEFAULT_PASSWORD e
 *      usuarios.must_change_password = 1.
 *   2. No login, se a troca é obrigatória, o servidor NÃO entrega a sessão:
 *      devolve um changeToken (JWT de 15 min, audience própria) que só serve
 *      para POST /api/auth/set-password.
 *   3. set-password valida força + histórico, grava a nova senha, zera a flag
 *      e só então entrega a sessão normal.
 *
 * O changeToken carrega uma "impressão" do hash atual: assim que a senha muda,
 * o token deixa de valer (uso único), mesmo antes de expirar.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { dbAll, dbRun } = require('../db/provedor');
const { getJwtSecrets } = require('../middleware/authJWT');
const Config = require('../config');

const DEFAULT_PASSWORD = Config.texto('DEFAULT_FIRST_PASSWORD');
const HISTORY_SIZE = 5;
const CHANGE_TOKEN_TTL = '15m';
// Link de convite enviado por e-mail ao criar/resetar usuário (uso único: invalida quando a senha muda)
const INVITE_TOKEN_TTL = Config.texto('INVITE_TOKEN_TTL');
const CHANGE_AUDIENCE = 'renostter-pwd-change';
const ISSUER = 'renostter-crm';
const ALGS = ['HS256', 'HS384', 'HS512'];
const BCRYPT_ROUNDS = parseInt(Config.texto('BCRYPT_ROUNDS'), 10);

function hashPassword(plain) {
    return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

function fingerprint(storedHash) {
    return crypto.createHash('sha256').update(String(storedHash || '')).digest('hex').slice(0, 24);
}

/** Lista de requisitos não atendidos (vazia = senha aceita). */
function validateStrength(pw) {
    const s = String(pw || '');
    const errors = [];
    if (s.length < 8) errors.push('Mínimo de 8 caracteres');
    if (s.length > 128) errors.push('Máximo de 128 caracteres');
    if (!/[A-Z]/.test(s)) errors.push('Uma letra maiúscula');
    if (!/[a-z]/.test(s)) errors.push('Uma letra minúscula');
    if (!/[0-9]/.test(s)) errors.push('Um número');
    if (!/[^A-Za-z0-9]/.test(s)) errors.push('Um caractere especial');
    if (s === DEFAULT_PASSWORD) errors.push('Não pode ser a senha inicial');
    return errors;
}

/** true se a nova senha é igual à atual ou a uma das últimas HISTORY_SIZE. */
async function isReused(userId, plain, currentHash) {
    const candidates = [];
    if (currentHash) candidates.push(currentHash);
    try {
        const rows = await dbAll(
            `SELECT password_hash FROM password_history WHERE usuario_id = ? ORDER BY created_at DESC LIMIT ${HISTORY_SIZE}`,
            [userId]
        );
        rows.forEach(r => r.password_hash && candidates.push(r.password_hash));
    } catch (e) {
        console.warn('[PasswordPolicy] histórico indisponível:', e.message);
    }
    for (const h of candidates) {
        if (/^\$2[aby]\$/.test(h) && await bcrypt.compare(plain, h)) return true;
    }
    return false;
}

async function recordHistory(userId, oldHash) {
    if (!oldHash || !/^\$2[aby]\$/.test(oldHash)) return; // não guarda texto puro legado
    try {
        await dbRun(
            `INSERT INTO password_history (usuario_id, password_hash, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)`,
            [userId, oldHash]
        );
    } catch (e) {
        console.warn('[PasswordPolicy] falha ao gravar histórico:', e.message);
    }
}

function signChangeToken(user, ttl = CHANGE_TOKEN_TTL) {
    const { current } = getJwtSecrets();
    return jwt.sign(
        { userId: user.id, purpose: 'pwd-change', ph: fingerprint(user.password) },
        current,
        { algorithm: 'HS256', expiresIn: ttl, issuer: ISSUER, audience: CHANGE_AUDIENCE }
    );
}

function verifyChangeToken(token) {
    const { current, previous } = getJwtSecrets();
    const opts = { algorithms: ALGS, issuer: ISSUER, audience: CHANGE_AUDIENCE };
    let payload;
    try {
        payload = jwt.verify(token, current, opts);
    } catch (e) {
        if (!previous || e.name === 'TokenExpiredError') throw e;
        payload = jwt.verify(token, previous, opts);
    }
    if (payload.purpose !== 'pwd-change' || !payload.userId) {
        const err = new Error('Token de troca de senha inválido');
        err.name = 'JsonWebTokenError';
        throw err;
    }
    return payload;
}

module.exports = {
    DEFAULT_PASSWORD,
    HISTORY_SIZE,
    hashPassword,
    fingerprint,
    validateStrength,
    isReused,
    recordHistory,
    signChangeToken,
    verifyChangeToken,
    INVITE_TOKEN_TTL,
};
