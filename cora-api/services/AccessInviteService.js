/**
 * AccessInviteService — e-mail de "acesso liberado" para usuários novos ou resetados.
 *
 * O e-mail NÃO leva senha. Leva um link de uso único para o próprio usuário
 * criar a senha dele:
 *   https://<APP_PUBLIC_URL>/crm/trocar-senha.html#convite=<token>
 *   - token = JWT aud 'renostter-pwd-change' (o mesmo do primeiro acesso), validade
 *     INVITE_TOKEN_TTL (padrão 72h);
 *   - uso único: o token carrega a impressão do hash da senha atual; quando a senha
 *     muda (ou o admin reseta de novo) o link deixa de valer;
 *   - o token vai depois do "#", então não aparece em log de servidor nem em Referer.
 *
 * Sem SMTP configurado (SMTP_HOST/SMTP_USER no .env) o envio fica em modo LOG.
 */
const nodemailer = require('nodemailer');
const PasswordPolicy = require('./PasswordPolicy');

const APP_URL = String(process.env.APP_PUBLIC_URL || 'https://erp.renostter.com').replace(/\/+$/, '');
const PERFIS = { superadmin: 'Super Admin', admin: 'Administrador', tech: 'Técnico', tecnico: 'Técnico', financeiro: 'Financeiro', cliente: 'Cliente' };

let transporter = null;
function smtpConfigurado() { return !!(process.env.SMTP_HOST && process.env.SMTP_USER); }
function getTransporter() {
    if (!transporter) {
        const port = parseInt(process.env.SMTP_PORT, 10) || 587;
        transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465 || process.env.SMTP_SECURE === 'true',
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        });
    }
    return transporter;
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mascara = (email) => String(email).replace(/^(.).*(@.*)$/, '$1***$2');

function ttlEmTexto(ttl) {
    const m = /^(\d+)\s*([hd])$/.exec(String(ttl));
    if (!m) return '72 horas';
    return m[2] === 'd' ? `${m[1]} dia(s)` : `${m[1]} horas`;
}

function montarEmail({ nome, email, perfil, link, motivo, ttl }) {
    const primeiroNome = esc(String(nome || '').trim().split(/\s+/)[0] || 'olá');
    const validade = ttlEmTexto(ttl || PasswordPolicy.INVITE_TOKEN_TTL);
    const TEXTOS = {
        reset: ['Sua senha do Renostter ERP foi redefinida', 'Um administrador redefiniu a sua senha. Para voltar a entrar, crie uma senha nova pelo botão abaixo.'],
        restaurado: ['Seu acesso ao Renostter ERP foi restaurado', 'Um administrador restaurou o seu usuário. Por segurança, crie uma senha nova pelo botão abaixo.'],
        esqueci: ['Redefinição de senha do Renostter ERP', 'Recebemos um pedido para redefinir a sua senha. Se foi você, crie uma senha nova pelo botão abaixo. Se não foi, ignore este e-mail: a sua senha atual continua valendo.'],
        novo: ['Seu acesso ao Renostter ERP foi liberado', 'Um administrador criou o seu usuário. Para começar, crie a sua senha pessoal pelo botão abaixo.'],
    };
    const [titulo, intro] = TEXTOS[motivo] || TEXTOS.novo;
    const html = `
<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;background:#0D1117;color:#E6EDF3;border:1px solid #30363D;border-radius:10px;overflow:hidden">
  <div style="padding:22px 28px;border-bottom:1px solid #30363D;font-size:18px;font-weight:700">renostter <span style="font-weight:400;color:#8B949E">ERP</span></div>
  <div style="padding:26px 28px;line-height:1.55">
    <p style="margin:0 0 14px;font-size:16px">Olá, <strong>${primeiroNome}</strong>.</p>
    <p style="margin:0 0 18px;color:#C9D1D9">${intro}</p>
    <table style="width:100%;border-collapse:collapse;margin:0 0 22px;font-size:14px">
      <tr><td style="padding:6px 0;color:#8B949E">Login</td><td style="padding:6px 0;text-align:right">${esc(email)}</td></tr>
      <tr><td style="padding:6px 0;color:#8B949E">Perfil</td><td style="padding:6px 0;text-align:right">${esc(PERFIS[perfil] || perfil)}</td></tr>
    </table>
    <p style="margin:0 0 22px;text-align:center">
      <a href="${esc(link)}" style="display:inline-block;background:#0EA5E9;color:#fff;text-decoration:none;font-weight:600;padding:12px 26px;border-radius:8px">Criar minha senha</a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:#8B949E">O link vale por ${validade} e só pode ser usado uma vez. Depois, entre em <a href="${esc(APP_URL)}/crm/" style="color:#38BDF8">${esc(APP_URL.replace(/^https?:\/\//, ''))}/crm</a> com o seu e-mail e a senha que você criou.</p>
    <p style="margin:0;font-size:13px;color:#8B949E">Se o link expirar, peça a um administrador para reenviar o acesso. Se você não esperava este e-mail, ignore-o.</p>
  </div>
  <div style="padding:14px 28px;border-top:1px solid #30363D;font-size:12px;color:#6E7681;text-align:center">Renostter Climatização — e-mail automático, não responda.</div>
</div>`;
    const text = `${titulo}\n\nOlá, ${String(nome || '').trim()}.\n${intro}\n\nLogin: ${email}\nPerfil: ${PERFIS[perfil] || perfil}\n\nCriar minha senha: ${link}\n(vale por ${validade}, uso único)\n\nDepois, entre em ${APP_URL}/crm/ com o seu e-mail e a nova senha.\nSe você não esperava este e-mail, ignore-o.`;
    return { subject: titulo, html, text };
}

/**
 * Envia o convite. Nunca lança erro (a criação do usuário não pode falhar por causa do e-mail).
 * @param {{id:string,password:string,name?:string,nome?:string,email:string,role:string}} user  linha atual de `usuarios`
 * @param {'novo'|'reset'|'restaurado'|'esqueci'} motivo
 * @param {string} [ttl] validade do link (ex.: '72h'; "esqueci" usa 1h)
 * @returns {Promise<{mode:'smtp'|'log'|'falhou', error?:string}>}
 */
async function enviarConvite(user, motivo = 'novo', ttl = PasswordPolicy.INVITE_TOKEN_TTL) {
    try {
        const token = PasswordPolicy.signChangeToken(user, ttl);
        const link = `${APP_URL}/crm/trocar-senha.html#convite=${encodeURIComponent(token)}`;
        const { subject, html, text } = montarEmail({ nome: user.name || user.nome, email: user.email, perfil: user.role, link, motivo, ttl });

        if (!smtpConfigurado()) {
            // Modo LOG: registra o envio, mas NÃO imprime o link (é uma credencial).
            console.log(`[Convite] [LOG MODE] SMTP não configurado — e-mail "${subject}" não enviado para ${mascara(user.email)}.`);
            return { mode: 'log' };
        }
        const info = await getTransporter().sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: user.email,
            subject,
            text,
            html,
        });
        console.log(`[Convite] E-mail "${subject}" enviado para ${mascara(user.email)} — ${info.messageId}`);
        return { mode: 'smtp' };
    } catch (e) {
        console.error(`[Convite] Falha ao enviar para ${mascara(user && user.email)}:`, e.message);
        return { mode: 'falhou', error: e.message };
    }
}

module.exports = { enviarConvite, montarEmail, _test: { mascara, ttlEmTexto } };
