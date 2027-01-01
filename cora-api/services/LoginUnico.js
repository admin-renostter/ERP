/**
 * LoginUnico — uma porta só (/crm/) para equipe, técnicos e clientes.
 *
 * O cliente tinha duas senhas: a do ERP (tabela usuarios, perfil "cliente") e a do
 * Portal do Cliente (tabela portal_users). Redefinir uma não mudava a outra e o
 * portal dava "senha inválida". Agora o login do ERP (POST /api/auth/login) resolve os dois:
 *
 *   1. usuário do ERP com perfil "cliente": depois de conferir a senha, garante o acesso
 *      ao portal com o MESMO e-mail e a MESMA senha (o hash é copiado) e entrega a sessão do portal;
 *   2. e-mail que não é do ERP (ou senha que não bate com a do ERP) mas é de um acesso ao portal:
 *      confere a senha do portal e entrega a sessão do portal.
 *
 * A resposta do portal leva `destino: 'portal'`, com os mesmos campos do /api/portal/auth/login.
 */
const db = require('../db/provedor');
const PortalService = require('./PortalService');
const { generateTokensForPortal } = require('../middleware/portalAuth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function ehClienteDoErp(user) {
    return !!user && String(user.role || '').toLowerCase() === 'cliente' && !!user.client_id;
}

async function corpoDoPortal(portalUser, cliente, ip, userAgent) {
    const tokens = await generateTokensForPortal(portalUser, ip, userAgent);
    return {
        success: true,
        destino: 'portal',
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: '15m',
        portalUser: { id: portalUser.id, email: portalUser.email, nome: portalUser.nome, telefone: portalUser.telefone },
        cliente: cliente ? { id: cliente.id, nome: cliente.nome, email: cliente.email, telefone: cliente.telefone } : null,
    };
}

/**
 * Usuário do ERP com perfil cliente que acabou de acertar a senha: devolve a sessão do portal.
 * Retorna null quando o usuário não é cliente, não tem cliente vinculado ou o acesso ao portal está desativado.
 */
async function sessaoDoClienteDoErp(user, ip, userAgent) {
    if (!ehClienteDoErp(user) || !user.password) return null;
    const email = String(user.email || '').toLowerCase().trim();
    if (!EMAIL_RE.test(email)) return null;

    const cliente = await db.dbGet('SELECT id, nome, email, telefone FROM clientes WHERE id = ?', [user.client_id]);
    if (!cliente) return null;

    let pu = await db.dbGet('SELECT id, cliente_id, email, nome, telefone, ativo FROM portal_users WHERE email = ?', [email]);
    if (pu && pu.ativo !== 1) return null; // o escritório desativou este acesso ao portal
    if (pu && pu.cliente_id !== user.client_id) return null; // e-mail de outro cliente: não mistura

    if (!pu) {
        const id = `pu_${require('crypto').randomBytes(8).toString('hex')}`;
        await db.dbRun(
            `INSERT INTO portal_users (id, cliente_id, email, password_hash, nome, telefone, ativo, email_verificado, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [id, user.client_id, email, user.password, user.name || user.nome || cliente.nome, cliente.telefone || null],
        );
        pu = { id, cliente_id: user.client_id, email, nome: user.name || user.nome || cliente.nome, telefone: cliente.telefone || null };
    } else {
        // mesma senha nos dois lados: vale a que acabou de ser conferida no ERP
        await db.dbRun(
            `UPDATE portal_users SET password_hash = ?, failed_login_count = 0, locked_until = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [user.password, pu.id],
        );
    }
    return corpoDoPortal(pu, cliente, ip, userAgent);
}

/**
 * E-mail e senha conferem com um acesso do portal: devolve a sessão do portal, senão null.
 * Usado quando o login do ERP não reconhece a conta ou a senha.
 */
async function sessaoDoPortal(email, password, ip, userAgent) {
    const e = String(email || '').toLowerCase().trim();
    if (!EMAIL_RE.test(e) || !password) return null;
    try {
        const { portalUser, cliente } = await PortalService.authenticate(e, password, ip);
        return await corpoDoPortal(portalUser, cliente, ip, userAgent);
    } catch (_) {
        return null; // mesma resposta de qualquer falha de credencial
    }
}

/**
 * "Esqueci a senha" na tela do /crm/ para quem só tem acesso ao portal: manda o link do portal.
 * Nunca revela se o e-mail existe (quem chama já respondeu o mesmo texto).
 */
async function enviarResetDoPortal(email) {
    const Config = require('../config');
    const r = await PortalService.requestPasswordReset(email);
    if (!r || !r.token) return false;
    const base = String(Config.texto('APP_PUBLIC_URL') || '').replace(/\/+$/, '');
    const link = `${base}/crm/portal/#redefinir=${encodeURIComponent(r.token)}`;
    await require('./Mailer').enviarEmail({
        to: r.email, subject: 'Redefinir sua senha do Portal do Cliente Renostter',
        text: `Para criar uma nova senha, abra o link (vale por 1 hora): ${link}\n\nSe você não pediu, ignore este e-mail.`,
        html: `<p>Para criar uma nova senha do Portal do Cliente Renostter, clique no link abaixo (vale por 1 hora):</p><p><a href="${link}">Criar nova senha</a></p><p style="color:#56707d;font-size:12px">Se você não pediu, ignore este e-mail.</p>`,
    });
    return true;
}

module.exports = { sessaoDoClienteDoErp, sessaoDoPortal, ehClienteDoErp, enviarResetDoPortal };
