'use strict';
/**
 * Usuario com perfil Cliente tambem ganha acesso ao Portal do Cliente.
 *
 * O portal tem cadastro proprio (portal_users), separado dos Usuarios do ERP. Sem este passo, quem e criado na tela
 * Usuarios com perfil Cliente nao consegue entrar em /crm/portal/ ("Email ou senha invalidos") e o escritorio precisa
 * lembrar de criar o acesso a parte, em Clientes.
 *
 * O acesso nasce com uma senha aleatoria que ninguem conhece; a pessoa cria a propria senha pelo link enviado por e-mail
 * (mesmo fluxo de "Esqueci minha senha" do portal). A criacao do usuario nunca falha por causa daqui: o resultado vai
 * na resposta e o escritorio ve o que aconteceu.
 */
const crypto = require('crypto');

const CONVITE_DIAS = 7;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const novoId = (p) => `${p}_${crypto.randomBytes(8).toString('hex')}`;

let carteiro = (m) => require('../Mailer').enviarEmail(m);
/** Testes trocam o envio de e-mail. */
function _usarMailer(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }

const portalUrl = () => `${String(require('../../config').texto('APP_PUBLIC_URL')).replace(/\/+$/, '')}/crm/portal/`;

function emailDoConvite({ nome, email, link }) {
    const subject = 'Seu acesso ao Portal do Cliente Renostter';
    const text = `Olá${nome ? `, ${nome}` : ''}.\n\nSeu acesso ao Portal do Cliente Renostter foi criado. Para criar sua senha, abra o link (vale por ${CONVITE_DIAS} dias):\n${link}\n\nDepois, entre com o e-mail ${email}.\n\nSe você não esperava este e-mail, ignore-o.`;
    const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">Seu acesso ao Portal do Cliente</h2>
<p>Olá${nome ? `, ${esc(nome)}` : ''}.</p>
<p>No portal você acompanha contratos, cobranças e chamados. Crie sua senha pelo botão abaixo (o link vale por ${CONVITE_DIAS} dias). Depois, entre com o e-mail <b>${esc(email)}</b>.</p>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#0088cc;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:700">Criar minha senha</a></p>
<p style="color:#6b7f8b;font-size:12px">Se você não esperava este e-mail, ignore-o.</p></div>`;
    return { subject, text, html };
}

/**
 * Garante o acesso ao portal de um usuario recem-criado.
 * Retorna { portal, emailEnviado? }, onde portal e:
 *   nao_se_aplica | sem_email | cliente_nao_encontrado | email_em_uso | desativado | ja_existia | criado | convite_reenviado
 */
async function garantirParaUsuario(db, { usuario, clienteId }) {
    if (!usuario || usuario.role !== 'cliente' || !clienteId) return { portal: 'nao_se_aplica' };
    const email = String(usuario.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return { portal: 'sem_email' };
    const cliente = await db.dbGet(`SELECT id, nome, telefone, celular FROM clientes WHERE id = ?`, [clienteId]);
    if (!cliente) return { portal: 'cliente_nao_encontrado' };

    const existente = await db.dbGet(`SELECT id, cliente_id, ativo, ultimo_login_at FROM portal_users WHERE email = ?`, [email]);
    if (existente && existente.cliente_id !== clienteId) return { portal: 'email_em_uso' };
    // Quem o escritorio desativou no portal continua desativado: criar o usuario nao reabre o acesso por baixo dos panos.
    if (existente && !Number(existente.ativo)) return { portal: 'desativado' };
    if (existente && existente.ultimo_login_at) return { portal: 'ja_existia' };

    const nome = String(usuario.nome || usuario.name || cliente.nome || '').trim();
    let id = existente && existente.id;
    if (!id) {
        const bcrypt = require('bcryptjs');
        const hash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
        id = novoId('pu');
        await db.dbRun(
            `INSERT INTO portal_users (id, cliente_id, email, password_hash, nome, telefone, ativo, email_verificado, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [id, clienteId, email, hash, nome || null, cliente.telefone || cliente.celular || null],
        );
    }
    const token = crypto.randomBytes(32).toString('hex');
    const expira = new Date(Date.now() + CONVITE_DIAS * 86400000).toISOString();
    await db.dbRun(`UPDATE portal_users SET password_reset_token = ?, password_reset_expira_em = ? WHERE id = ?`, [token, expira, id]);

    let emailEnviado = false;
    try {
        const link = `${portalUrl()}#redefinir=${encodeURIComponent(token)}`;
        await carteiro({ to: email, ...emailDoConvite({ nome, email, link }) });
        emailEnviado = true;
    } catch (e) { console.error('[usuarios] e-mail do acesso ao portal', e && e.message); }
    return { portal: existente ? 'convite_reenviado' : 'criado', emailEnviado };
}

module.exports = { garantirParaUsuario, _usarMailer };
