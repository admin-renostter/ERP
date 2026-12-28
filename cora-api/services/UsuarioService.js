/**
 * Criação de usuário da equipe com convite por e-mail (link de uso único para criar a senha).
 * Usado por /api/crm/equipe (tela Usuários) e pela ativação de colaborador do RH.
 */
const crypto = require('crypto');
const { dbGet, dbRun } = require('../db/provedor');
const PasswordPolicy = require('./PasswordPolicy');
const AccessInvite = require('./AccessInviteService');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const erro = (status, message) => Object.assign(new Error(message), { status });

/** Usuário com este e-mail (ou username), com a marca de lixeira; null se não houver. */
async function buscarPorEmail(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e) return null;
    let u;
    try { u = await dbGet('SELECT id, role, ativo, excluido_em FROM usuarios WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1', [e, e]); } catch (_) {
        u = await dbGet('SELECT id, role, ativo FROM usuarios WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1', [e, e]);
    }
    return u || null;
}

/**
 * @returns {{ usuario: object, conviteEmail: string }}
 * Lança Error com .status (400/409) e a mensagem para a tela.
 */
async function criarComConvite({ name, email, role, tenantId = 'tnt_default', criadoPor = null, clientId = null, id }) {
    const nome = String(name || '').trim().slice(0, 200);
    const em = String(email || '').trim().toLowerCase();
    if (!nome || !EMAIL_RE.test(em)) throw erro(400, 'Informe nome e um e-mail válido.');
    const existe = await buscarPorEmail(em);
    if (existe) {
        throw erro(409, existe.excluido_em
            ? 'Este e-mail pertence a um usuário excluído. Restaure-o em "Usuários excluídos".'
            : 'Já existe um usuário com este e-mail.');
    }
    const uid = id || 'usr_' + crypto.randomBytes(6).toString('hex');
    const hash = await PasswordPolicy.hashPassword(PasswordPolicy.DEFAULT_PASSWORD);
    await dbRun(
        `INSERT INTO usuarios (id, nome, name, username, email, password, role, client_id, ativo, must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [uid, nome, nome, em, em, hash, role, clientId]
    );
    try {
        await dbRun(
            `INSERT INTO tenant_users (id, tenant_id, usuario_id, role, ativo, convidado_por, convidado_em, aceito_em)
             VALUES (?, ?, ?, ?, 1, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`,
            ['tu_' + uid, tenantId, uid, role === 'admin' || role === 'superadmin' ? 'owner' : 'user', criadoPor]
        );
    } catch (e) { console.warn('[usuarios] vinculo tenant_users falhou:', e.message); }
    const usuario = await dbGet('SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password, password FROM usuarios WHERE id = ?', [uid]);
    const convite = await AccessInvite.enviarConvite(usuario, 'novo');
    return { usuario, conviteEmail: convite.mode };
}

module.exports = { criarComConvite, buscarPorEmail };
