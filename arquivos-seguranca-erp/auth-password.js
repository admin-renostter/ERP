const express = require('express');
const router = express.Router();
const PasswordSecurityService = require('../services/PasswordSecurityService');
const PasswordValidator = require('../services/password-validator');

// Initialize password security service
let passwordService;

router.use((req, res, next) => {
  if (!passwordService) {
    passwordService = new PasswordSecurityService(req.app.locals.db, {
      SMTP_HOST: process.env.SMTP_HOST,
      SMTP_PORT: process.env.SMTP_PORT,
      SMTP_USER: process.env.SMTP_USER,
      SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    });
  }
  next();
});

/**
 * POST /api/auth/login
 * Authenticate user and check if password change is required
 */
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Email e senha são obrigatórios',
      });
    }

    // Find user
    const userResult = await req.app.locals.db.query(
      'SELECT id, email, nome, password, first_login FROM users WHERE email = $1 AND ativo = true',
      [email.toLowerCase()]
    );

    if (userResult.rows.length === 0) {
      await passwordService.logPasswordAction(
        null,
        'login_failed_user_not_found',
        { email },
        req.ip,
        req.get('user-agent')
      );

      return res.status(401).json({
        status: 'ERROR',
        message: 'Email ou senha incorretos',
      });
    }

    const user = userResult.rows[0];

    // Check if account is locked
    if (await passwordService.isAccountLocked(user.id)) {
      return res.status(429).json({
        status: 'ERROR',
        message: 'Conta temporariamente bloqueada. Tente novamente em 15 minutos.',
      });
    }

    // Verify password
    const isPasswordValid = await passwordService.comparePassword(password, user.password);

    if (!isPasswordValid) {
      await passwordService.recordFailedLoginAttempt(user.id);
      return res.status(401).json({
        status: 'ERROR',
        message: 'Email ou senha incorretos',
      });
    }

    // Reset failed attempts on successful login
    await passwordService.resetFailedLoginAttempts(user.id);

    // Check if first login
    if (user.first_login) {
      const tempToken = passwordService.generateTempToken(user.id);

      return res.status(200).json({
        status: 'FIRST_LOGIN_REQUIRED',
        message: 'Altere sua senha para continuar',
        tempToken,
        user: {
          id: user.id,
          email: user.email,
          nome: user.nome,
        },
      });
    }

    // Normal login
    const token = require('jsonwebtoken').sign(
      { userId: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    await passwordService.logPasswordAction(
      user.id,
      'login_success',
      {},
      req.ip,
      req.get('user-agent')
    );

    res.status(200).json({
      status: 'SUCCESS',
      token,
      user: {
        id: user.id,
        email: user.email,
        nome: user.nome,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      status: 'ERROR',
      message: 'Erro ao fazer login',
    });
  }
});

/**
 * POST /api/auth/set-password
 * Set password on first login (requires temp token)
 */
router.post('/set-password', async (req, res) => {
  try {
    const { tempToken, newPassword, confirmPassword } = req.body;

    if (!tempToken || !newPassword || !confirmPassword) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Token, nova senha e confirmação são obrigatórios',
      });
    }

    // Verify temp token
    const decoded = passwordService.verifyTempToken(tempToken);
    if (!decoded || decoded.type !== 'first_login') {
      return res.status(401).json({
        status: 'ERROR',
        message: 'Token inválido ou expirado',
      });
    }

    const userId = decoded.userId;

    // Verify passwords match
    const matchCheck = PasswordValidator.validatePasswordMatch(newPassword, confirmPassword);
    if (!matchCheck.isValid) {
      return res.status(400).json({
        status: 'ERROR',
        message: matchCheck.error,
      });
    }

    // Validate password strength
    const strengthCheck = PasswordValidator.validatePassword(newPassword);
    if (!strengthCheck.isValid) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Senha não atende aos requisitos de segurança',
        errors: strengthCheck.errors,
        strength: strengthCheck.strength,
      });
    }

    // Check if password was used before
    const isNew = await passwordService.isNewPassword(
      newPassword,
      [],
      require('bcrypt').compare
    );

    if (!isNew) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Esta senha foi usada recentemente. Escolha uma nova.',
      });
    }

    // Prevent default password
    if (newPassword === '12345678') {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Não pode usar a senha padrão inicial',
      });
    }

    // Update password
    await passwordService.updatePassword(userId, newPassword, req.ip);

    // Get user for email
    const userResult = await req.app.locals.db.query(
      'SELECT id, email, nome FROM users WHERE id = $1',
      [userId]
    );

    if (userResult.rows.length > 0) {
      const user = userResult.rows[0];
      await passwordService.sendPasswordChangedEmail({
        ...user,
        ipAddress: req.ip,
      });
    }

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Senha alterada com sucesso',
    });
  } catch (error) {
    console.error('Set password error:', error);
    res.status(500).json({
      status: 'ERROR',
      message: 'Erro ao definir senha',
    });
  }
});

/**
 * POST /api/auth/change-password
 * Change password for logged-in users
 */
router.post('/change-password', async (req, res) => {
  try {
    // Require authentication
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        status: 'ERROR',
        message: 'Autenticação obrigatória',
      });
    }

    const token = authHeader.substring(7);
    let decoded;

    try {
      decoded = require('jsonwebtoken').verify(token, process.env.JWT_SECRET);
    } catch (error) {
      return res.status(401).json({
        status: 'ERROR',
        message: 'Token inválido ou expirado',
      });
    }

    const userId = decoded.userId;
    const { currentPassword, newPassword, confirmPassword } = req.body;

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Senha atual, nova senha e confirmação são obrigatórios',
      });
    }

    // Get current user
    const userResult = await req.app.locals.db.query(
      'SELECT id, email, nome, password, password_history FROM users WHERE id = $1',
      [userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        status: 'ERROR',
        message: 'Usuário não encontrado',
      });
    }

    const user = userResult.rows[0];

    // Verify current password
    const isCurrentValid = await passwordService.comparePassword(
      currentPassword,
      user.password
    );

    if (!isCurrentValid) {
      await passwordService.recordFailedLoginAttempt(userId);
      return res.status(401).json({
        status: 'ERROR',
        message: 'Senha atual incorreta',
      });
    }

    // Verify new passwords match
    const matchCheck = PasswordValidator.validatePasswordMatch(newPassword, confirmPassword);
    if (!matchCheck.isValid) {
      return res.status(400).json({
        status: 'ERROR',
        message: matchCheck.error,
      });
    }

    // Validate new password strength
    const strengthCheck = PasswordValidator.validatePassword(newPassword);
    if (!strengthCheck.isValid) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Senha não atende aos requisitos de segurança',
        errors: strengthCheck.errors,
        strength: strengthCheck.strength,
      });
    }

    // Check password history
    const isNew = await passwordService.isNewPassword(
      newPassword,
      user.password_history,
      require('bcrypt').compare
    );

    if (!isNew) {
      return res.status(400).json({
        status: 'ERROR',
        message: 'Não é permitido reutilizar senhas recentes',
      });
    }

    // Update password
    await passwordService.updatePassword(userId, newPassword, req.ip);

    // Send confirmation email
    await passwordService.sendPasswordChangedEmail({
      ...user,
      ipAddress: req.ip,
    });

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Senha alterada com sucesso',
    });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({
      status: 'ERROR',
      message: 'Erro ao alterar senha',
    });
  }
});

/**
 * GET /api/auth/password-requirements
 * Get password validation requirements
 */
router.get('/password-requirements', (req, res) => {
  const requirements = PasswordValidator.getPasswordRequirements();

  res.status(200).json({
    status: 'SUCCESS',
    requirements,
  });
});

module.exports = router;
