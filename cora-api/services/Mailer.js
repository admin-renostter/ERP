/**
 * Mailer — envio de e-mail único do ERP (convites de acesso, RH, avisos).
 * SMTP pelo .env (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE).
 * Sem SMTP configurado opera em modo LOG: registra que não enviou, sem corpo nem links.
 * Nunca lança: quem chama decide o que fazer com { mode: 'smtp'|'log'|'falhou' }.
 */
const nodemailer = require('nodemailer');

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

function mascararEmail(email) {
    return String(email || '').replace(/^(.).*(@.*)$/, '$1***$2');
}

async function enviarEmail({ to, subject, html, text, attachments }) {
    if (!smtpConfigurado()) {
        console.log(`[Mailer] [LOG MODE] SMTP não configurado — "${subject}" não enviado para ${mascararEmail(to)}.`);
        return { mode: 'log' };
    }
    try {
        const info = await getTransporter().sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to, subject, text, html, attachments,
        });
        console.log(`[Mailer] "${subject}" enviado para ${mascararEmail(to)} — ${info.messageId}`);
        return { mode: 'smtp', messageId: info.messageId };
    } catch (e) {
        console.error(`[Mailer] Falha ao enviar "${subject}" para ${mascararEmail(to)}:`, e.message);
        return { mode: 'falhou', error: e.message };
    }
}

module.exports = { enviarEmail, smtpConfigurado, mascararEmail };
