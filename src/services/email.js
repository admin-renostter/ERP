const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');

// ============================================================
// CONFIGURAR TRANSPORTER NODEMAILER
// ============================================================

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT || 587,
  secure: process.env.SMTP_PORT == 465, // true para 465, false para 587
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD,
  },
});

// ============================================================
// FUNÇÃO: Enviar Email de Primeiro Acesso
// ============================================================

async function sendFirstAccessEmail(data) {
  try {
    const template = fs.readFileSync(
      path.join(__dirname, 'email-templates/first-access.html'),
      'utf-8'
    );

    let html = template
      .replace('{{USER_NAME}}', data.name || 'Usuário')
      .replace('{{USER_EMAIL}}', data.email)
      .replace('{{LOGIN_URL}}', process.env.ERP_BASE_URL + '/login');

    const result = await transporter.sendMail({
      from: process.env.SMTP_FROM || 'noreply@renostter.com',
      to: data.email,
      subject: '🎉 Bem-vindo ao ERP Renostter - Configure Sua Senha',
      html,
    });

    console.log('[EMAIL] Primeiro acesso enviado:', result.messageId);
    return result;
  } catch (error) {
    console.error('[EMAIL] Erro ao enviar email de primeiro acesso:', error);
    throw error;
  }
}

// ============================================================
// FUNÇÃO: Enviar Email de Senha Alterada
// ============================================================

async function sendPasswordChangedEmail(data) {
  try {
    const template = fs.readFileSync(
      path.join(__dirname, 'email-templates/password-changed.html'),
      'utf-8'
    );

    let html = template
      .replace('{{USER_NAME}}', data.name || 'Usuário')
      .replace('{{TIMESTAMP}}', new Date().toLocaleString('pt-BR'))
      .replace('{{IP_ADDRESS}}', data.ipAddress || 'N/A')
      .replace('{{DEVICE_INFO}}', data.deviceInfo || 'Desconhecido');

    const result = await transporter.sendMail({
      from: process.env.SMTP_FROM || 'noreply@renostter.com',
      to: data.email,
      subject: '✅ Sua Senha Foi Alterada',
      html,
    });

    console.log('[EMAIL] Confirmação de senha alterada:', result.messageId);
    return result;
  } catch (error) {
    console.error('[EMAIL] Erro ao enviar email de confirmação:', error);
    throw error;
  }
}

// ============================================================
// EXPORTAR
// ============================================================

module.exports = {
  sendFirstAccessEmail,
  sendPasswordChangedEmail,
};
