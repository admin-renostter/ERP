/**
 * Verificação em duas etapas (2FA) no servidor — Onda 1.
 *
 * Antes: o código era gerado e conferido no navegador (sessionStorage), e o login
 * aceitava a conta com segredo TOTP mesmo sem o código. Agora:
 * - o segredo TOTP fica criptografado em usuarios.twofa_secret (AES-256-GCM);
 * - com 2FA ativo, o login exige o código do aplicativo autenticador (ou um código
 *   de recuperação, que só vale uma vez);
 * - papéis em TWOFA_OBRIGATORIO_PAPEIS (padrão: superadmin,admin,financeiro) são levados à tela
 *   de Segurança até ativarem.
 */
const speakeasy = require('speakeasy');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { encrypt, decrypt } = require('../crypto');
const Config = require('../config');

const EMISSOR = Config.texto('TWOFA_EMISSOR');

function papeisObrigatorios() {
    const v = Config.bruto('TWOFA_OBRIGATORIO_PAPEIS');
    return (v === undefined ? Config.padrao('TWOFA_OBRIGATORIO_PAPEIS') : v).split(',').map(s => s.trim()).filter(Boolean);
}
function obrigatorio(role) { return papeisObrigatorios().includes(String(role || '')); }

/** Segredo em texto: aceita o formato criptografado e o legado (base32 puro). */
function abrir(valor) {
    if (!valor) return null;
    if (/^[0-9a-f]{32}:[0-9a-f]{32}:[0-9a-f]+$/i.test(valor)) return decrypt(valor);
    return valor;
}

function ativo(user) { return !!(user && user.twofa_secret); }

function codigoConfere(segredo, codigo) {
    const c = String(codigo || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(c) || !segredo) return false;
    return speakeasy.totp.verify({ secret: segredo, encoding: 'base32', token: c, window: 1 });
}

function gerarRecuperacao(n = 8) {
    return Array.from({ length: n }, () => {
        const h = crypto.randomBytes(5).toString('hex').toUpperCase();
        return `${h.slice(0, 5)}-${h.slice(5)}`;
    });
}

async function usuario(db, userId) {
    return db.dbGet(`SELECT id, email, role, password, twofa_secret, twofa_pendente, twofa_recuperacao, twofa_ativado_em FROM usuarios WHERE id = ?`, [userId]);
}

/** Situação do 2FA de um usuário (para a tela de Segurança). */
async function situacao(db, userId) {
    const u = await usuario(db, userId);
    if (!u) throw Object.assign(new Error('Usuário não encontrado.'), { status: 404 });
    let restantes = 0;
    try { restantes = (JSON.parse(u.twofa_recuperacao || '[]') || []).length; } catch (_) { restantes = 0; }
    return { ativo: ativo(u), ativado_em: u.twofa_ativado_em || null, obrigatorio: obrigatorio(u.role), codigos_recuperacao_restantes: restantes };
}

/** Passo 1: cria um segredo pendente e devolve o QR code para o aplicativo autenticador. */
async function iniciar(db, userId) {
    const u = await usuario(db, userId);
    if (!u) throw Object.assign(new Error('Usuário não encontrado.'), { status: 404 });
    if (ativo(u)) throw Object.assign(new Error('A verificação em duas etapas já está ativa.'), { status: 409 });
    const s = speakeasy.generateSecret({ length: 20, name: `${EMISSOR} (${u.email})`, issuer: EMISSOR });
    await db.dbRun(`UPDATE usuarios SET twofa_pendente = ? WHERE id = ?`, [encrypt(s.base32), userId]);
    const otpauth = speakeasy.otpauthURL({ secret: s.base32, encoding: 'base32', label: `${EMISSOR}:${u.email}`, issuer: EMISSOR });
    let qr = null;
    try { qr = await require('qrcode').toDataURL(otpauth, { margin: 1, width: 220 }); } catch (_) { qr = null; }
    return { qr, chave: s.base32.replace(/(.{4})/g, '$1 ').trim(), otpauth };
}

/** Passo 2: confere o primeiro código e ativa. Devolve os códigos de recuperação (mostrados uma vez). */
async function ativar(db, userId, codigo) {
    const u = await usuario(db, userId);
    if (!u || !u.twofa_pendente) throw Object.assign(new Error('Comece a ativação de novo: o QR code expirou.'), { status: 400 });
    const segredo = abrir(u.twofa_pendente);
    if (!codigoConfere(segredo, codigo)) throw Object.assign(new Error('Código incorreto. Confira o horário do celular e tente de novo.'), { status: 400, code: 'INVALID_2FA' });
    const codigos = gerarRecuperacao();
    const hashes = await Promise.all(codigos.map(c => bcrypt.hash(c, 8)));
    await db.dbRun(
        `UPDATE usuarios SET twofa_secret = ?, twofa_pendente = NULL, twofa_recuperacao = ?, twofa_ativado_em = CURRENT_TIMESTAMP WHERE id = ?`,
        [encrypt(segredo), JSON.stringify(hashes), userId]);
    return { ativo: true, codigos_recuperacao: codigos };
}

/**
 * Confere o segundo fator no login: código do app ou de recuperação (consumido).
 * @returns {Promise<{ok:boolean, via?:'app'|'recuperacao'}>}
 */
async function conferirLogin(db, user, codigo) {
    if (!ativo(user)) return { ok: true };
    const c = String(codigo || '').trim().toUpperCase();
    if (!c) return { ok: false };
    let segredo = null;
    try { segredo = abrir(user.twofa_secret); } catch (_) { segredo = null; }
    if (codigoConfere(segredo, c)) return { ok: true, via: 'app' };
    if (/^[0-9A-F]{5}-?[0-9A-F]{5}$/.test(c)) {
        const alvo = c.includes('-') ? c : `${c.slice(0, 5)}-${c.slice(5)}`;
        let lista = [];
        try { lista = JSON.parse(user.twofa_recuperacao || '[]') || []; } catch (_) { lista = []; }
        for (let i = 0; i < lista.length; i++) {
            if (await bcrypt.compare(alvo, lista[i])) {
                lista.splice(i, 1);
                await db.dbRun(`UPDATE usuarios SET twofa_recuperacao = ? WHERE id = ?`, [JSON.stringify(lista), user.id]);
                return { ok: true, via: 'recuperacao', restantes: lista.length };
            }
        }
    }
    return { ok: false };
}

/** Desativa (o próprio usuário: exige senha e código). */
async function desativar(db, userId, { senha, codigo }, verificarSenha) {
    const u = await usuario(db, userId);
    if (!u || !ativo(u)) throw Object.assign(new Error('A verificação em duas etapas não está ativa.'), { status: 400 });
    if (obrigatorio(u.role)) throw Object.assign(new Error('Para o seu perfil a verificação em duas etapas é obrigatória.'), { status: 403 });
    if (!(await verificarSenha(senha || '', u.password))) throw Object.assign(new Error('Senha incorreta.'), { status: 400 });
    const r = await conferirLogin(db, u, codigo);
    if (!r.ok) throw Object.assign(new Error('Código incorreto.'), { status: 400, code: 'INVALID_2FA' });
    await limpar(db, userId);
    return { ativo: false };
}

/** Novos códigos de recuperação (exige um código válido). */
async function novosCodigos(db, userId, codigo) {
    const u = await usuario(db, userId);
    if (!u || !ativo(u)) throw Object.assign(new Error('A verificação em duas etapas não está ativa.'), { status: 400 });
    if (!codigoConfere(abrir(u.twofa_secret), codigo)) throw Object.assign(new Error('Código incorreto.'), { status: 400, code: 'INVALID_2FA' });
    const codigos = gerarRecuperacao();
    const hashes = await Promise.all(codigos.map(c => bcrypt.hash(c, 8)));
    await db.dbRun(`UPDATE usuarios SET twofa_recuperacao = ? WHERE id = ?`, [JSON.stringify(hashes), userId]);
    return { codigos_recuperacao: codigos };
}

/** Remove o 2FA (celular perdido: um superadmin redefine; o usuário ativa de novo no próximo login). */
async function limpar(db, userId) {
    await db.dbRun(`UPDATE usuarios SET twofa_secret = NULL, twofa_pendente = NULL, twofa_recuperacao = NULL, twofa_ativado_em = NULL WHERE id = ?`, [userId]);
}

/** Situação do 2FA de todos os usuários (tela de Usuários): quem tem 2FA ativo e quem é obrigado a ter. */
async function situacaoDaEquipe(db) {
    const rows = await db.dbAll(`SELECT id, LOWER(TRIM(email)) AS email, role, twofa_secret IS NOT NULL AS ativo FROM usuarios`);
    return rows.map(r => ({ id: r.id, email: r.email, ativo: r.ativo === true || r.ativo === 1 || r.ativo === 't', obrigatorio: obrigatorio(r.role) }));
}

/** Só o id do usuário, para saber se ele existe (a redefinição do 2FA responde 404 se não existir). */
async function usuarioExiste(db, userId) {
    return db.dbGet(`SELECT id FROM usuarios WHERE id = ?`, [userId]);
}

module.exports = { situacao, iniciar, ativar, conferirLogin, desativar, novosCodigos, limpar, situacaoDaEquipe, usuarioExiste, obrigatorio, ativo, abrir, codigoConfere };
