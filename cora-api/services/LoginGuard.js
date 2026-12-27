/**
 * services/LoginGuard.js — proteção do login contra força bruta, por visitante.
 *
 * Modelo (OWASP Authentication Cheat Sheet / NIST SP 800-63B §5.2.2 /
 * "smart lockout" de provedores de identidade):
 *
 *   1. Por IP            — LOGIN_IP_MAX falhas na janela → só aquele IP espera.
 *                          Barra um IP testando muitas contas (password spraying).
 *   2. Por conta + IP    — LOGIN_ACCOUNT_IP_MAX falhas → aquele IP não tenta mais
 *                          aquela conta na janela. Não afeta o dono em outro lugar.
 *   3. Por conta (todos os IPs) — LOGIN_ACCOUNT_MAX falhas → bloqueio temporário
 *                          da conta com duração crescente (15 min, 30, 60... até 4 h).
 *                          Barra ataque distribuído (vários IPs, uma conta).
 *      Dispositivo confiável: quem já entrou com sucesso neste navegador recebe
 *      um deviceToken assinado e NÃO é barrado pelo bloqueio da conta — assim um
 *      atacante não consegue trancar o dono para fora (lockout por negação de serviço).
 *
 * Contadores no Redis (sobrevivem a restart; valem para várias instâncias).
 * Sem Redis, cai para memória do processo. Contas entram nas chaves como hash
 * SHA-256 (sem e-mail em texto no Redis). Mensagens ao usuário são sempre
 * genéricas: não revelam se a conta existe.
 */
const crypto = require('crypto');
const redis = require('../infra/redis');
const { getJwtSecrets } = require('../middleware/authJWT');
const Config = require('../config');

// lidas uma vez, na carga do arquivo (como sempre foi); o padrao de cada uma mora em config/index.js
const CFG = {
    windowSec: Config.positivo('LOGIN_WINDOW_SEC'),
    ipMax: Config.positivo('LOGIN_IP_MAX'),
    accountIpMax: Config.positivo('LOGIN_ACCOUNT_IP_MAX'),
    accountMax: Config.positivo('LOGIN_ACCOUNT_MAX'),
    lockBaseSec: Config.positivo('LOGIN_LOCK_BASE_SEC'),
    lockMaxSec: Config.positivo('LOGIN_LOCK_MAX_SEC'),
    deviceTtlDays: Config.positivo('LOGIN_DEVICE_TTL_DAYS'),
};
const KEY = 'loginguard:';

// ─────────────── armazenamento (Redis → memória) ───────────────
const mem = new Map(); // key → { v, exp }
const gc = setInterval(() => { const n = Date.now(); for (const [k, e] of mem) if (e.exp <= n) mem.delete(k); }, 60_000);
if (gc.unref) gc.unref();

function client() {
    try { return redis.isRedisAvailable() ? redis.getRedis() : null; } catch (e) { return null; }
}
function call(c, method, ...args) {
    return new Promise((resolve, reject) => c[method](...args, (err, val) => (err ? reject(err) : resolve(val))));
}
async function incr(key, ttlSec) {
    const c = client();
    if (c) {
        try {
            const v = await call(c, 'incr', redis.REDIS_PREFIX + KEY + key);
            if (v === 1) await call(c, 'expire', redis.REDIS_PREFIX + KEY + key, ttlSec);
            return v;
        } catch (e) { console.warn('[LoginGuard] Redis INCR falhou, usando memória:', e.message); }
    }
    const now = Date.now(); const e = mem.get(key);
    if (!e || e.exp <= now) { mem.set(key, { v: 1, exp: now + ttlSec * 1000 }); return 1; }
    e.v = Number(e.v) + 1; return e.v;
}
async function get(key) {
    const c = client();
    if (c) {
        try { const v = await call(c, 'get', redis.REDIS_PREFIX + KEY + key); return v == null ? null : v; }
        catch (e) { console.warn('[LoginGuard] Redis GET falhou:', e.message); }
    }
    const e = mem.get(key); return e && e.exp > Date.now() ? e.v : null;
}
async function ttl(key) {
    const c = client();
    if (c) {
        try { const t = await call(c, 'ttl', redis.REDIS_PREFIX + KEY + key); return t > 0 ? t : 0; }
        catch (e) { /* cai para memória */ }
    }
    const e = mem.get(key); return e ? Math.max(0, Math.ceil((e.exp - Date.now()) / 1000)) : 0;
}
async function set(key, value, ttlSec) {
    const c = client();
    if (c) {
        try { await call(c, 'set', redis.REDIS_PREFIX + KEY + key, String(value), 'EX', ttlSec); return; }
        catch (e) { console.warn('[LoginGuard] Redis SET falhou:', e.message); }
    }
    mem.set(key, { v: String(value), exp: Date.now() + ttlSec * 1000 });
}
async function del(...keys) {
    const c = client();
    if (c) {
        try { await call(c, 'del', ...keys.map(k => redis.REDIS_PREFIX + KEY + k)); }
        catch (e) { console.warn('[LoginGuard] Redis DEL falhou:', e.message); }
    }
    keys.forEach(k => mem.delete(k));
}

// ─────────────── chaves ───────────────
function normIp(ip) { return String(ip || 'unknown').replace(/^::ffff:/, ''); }
function acct(identifier) {
    return crypto.createHash('sha256').update(String(identifier || '').trim().toLowerCase()).digest('hex').slice(0, 32);
}
const K = {
    ip: (ip) => `ip:${normIp(ip)}`,
    acctIp: (a, ip) => `ai:${a}:${normIp(ip)}`,
    acct: (a) => `a:${a}`,
    lock: (a) => `lock:${a}`,
    lockCount: (a) => `lockn:${a}`,
};

// ─────────────── dispositivo confiável ───────────────
function sign(data) {
    return crypto.createHmac('sha256', getJwtSecrets().current).update('device:' + data).digest('base64url');
}
function issueDeviceToken(userId) {
    const exp = Math.floor(Date.now() / 1000) + CFG.deviceTtlDays * 86400;
    const body = `${userId}.${crypto.randomBytes(9).toString('base64url')}.${exp}`;
    return `dv1.${body}.${sign(body)}`;
}
function isTrustedDevice(token, userId) {
    if (!token || !userId || typeof token !== 'string' || token.length > 300) return false;
    const parts = token.split('.');
    if (parts.length !== 5 || parts[0] !== 'dv1') return false;
    const [, uid, rnd, exp, sig] = parts;
    if (uid !== String(userId) || Number(exp) < Date.now() / 1000) return false;
    const expected = Buffer.from(sign(`${uid}.${rnd}.${exp}`));
    const given = Buffer.from(sig);
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

// ─────────────── API ───────────────
/** Checagem barata, antes de consultar o banco: o IP estourou o limite? */
async function checkIp(ip) {
    const n = Number(await get(K.ip(ip))) || 0;
    if (n >= CFG.ipMax) return { allowed: false, scope: 'ip', retryAfterSec: (await ttl(K.ip(ip))) || CFG.windowSec };
    return { allowed: true };
}

/** Checagem da conta (depois de saber se o dispositivo é confiável). */
async function checkAccount(identifier, ip, trustedDevice = false) {
    const a = acct(identifier);
    if (!trustedDevice && await get(K.lock(a))) {
        return { allowed: false, scope: 'account', retryAfterSec: (await ttl(K.lock(a))) || CFG.lockBaseSec };
    }
    const n = Number(await get(K.acctIp(a, ip))) || 0;
    if (n >= CFG.accountIpMax) {
        return { allowed: false, scope: 'account_ip', retryAfterSec: (await ttl(K.acctIp(a, ip))) || CFG.windowSec };
    }
    return { allowed: true };
}

/** Registra uma falha. Devolve { locked, lockSec } se a conta acabou de ser bloqueada. */
async function recordFailure(identifier, ip) {
    const a = acct(identifier);
    const w = CFG.windowSec;
    const [, , total] = await Promise.all([incr(K.ip(ip), w), incr(K.acctIp(a, ip), w), incr(K.acct(a), w)]);
    if (total >= CFG.accountMax && !(await get(K.lock(a)))) {
        const nth = await incr(K.lockCount(a), 24 * 3600);
        const lockSec = Math.min(CFG.lockBaseSec * 2 ** (nth - 1), CFG.lockMaxSec);
        await set(K.lock(a), '1', lockSec);
        await del(K.acct(a)); // recomeça a contagem depois do bloqueio
        return { locked: true, lockSec };
    }
    return { locked: false };
}

/** Login correto: zera os contadores da conta (o do IP continua valendo). */
async function recordSuccess(identifier, ip) {
    const a = acct(identifier);
    await del(K.acctIp(a, ip), K.acct(a), K.lock(a), K.lockCount(a));
}

module.exports = { CFG, checkIp, checkAccount, recordFailure, recordSuccess, issueDeviceToken, isTrustedDevice, _acct: acct };
