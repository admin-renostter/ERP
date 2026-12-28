/**
 * Mailer — envio de e-mail único do ERP (convites de acesso, RH, avisos).
 * SMTP pelo .env (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE).
 * Sem SMTP configurado opera em modo LOG: registra que não enviou, sem corpo nem links.
 * Nunca lança: quem chama decide o que fazer com { mode: 'smtp'|'log'|'falhou' }.
 */
const nodemailer = require('nodemailer');
const Config = require('../config');

let transporter = null;

function smtpConfigurado() { return !!(Config.texto('SMTP_HOST') && Config.texto('SMTP_USER')); }

function getTransporter() {
    if (!transporter) {
        const port = parseInt(Config.texto('SMTP_PORT'), 10) || parseInt(Config.padrao('SMTP_PORT'), 10);
        transporter = nodemailer.createTransport({
            host: Config.bruto('SMTP_HOST'),
            port,
            secure: port === 465 || Config.texto('SMTP_SECURE') === 'true',
            auth: { user: Config.bruto('SMTP_USER'), pass: Config.bruto('SMTP_PASS') },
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
            from: Config.bruto('SMTP_FROM') || Config.bruto('SMTP_USER'),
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
