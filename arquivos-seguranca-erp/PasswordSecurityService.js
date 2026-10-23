const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');

class PasswordSecurityService {
  constructor(db, emailConfig) {
    this.db = db;
    this.emailConfig = emailConfig;
    this.BCRYPT_ROUNDS = 10;
    this.PASSWORD_HISTORY_LIMIT = 5;
    this.MAX_FAILED_ATTEMPTS = 5;
    this.LOCK_DURATION_MINUTES = 15;
  }

  /**
   * Initialize email transporter
   */
  initializeEmailTransporter() {
    if (!this.emailTransporter) {
      this.emailTransporter = nodemailer.createTransport({
        host: this.emailConfig.SMTP_HOST,
        port: this.emailConfig.SMTP_PORT,
        secure: this.emailConfig.SMTP_PORT === 465,
        auth: {
          user: this.emailConfig.SMTP_USER,
          pass: this.emailConfig.SMTP_PASSWORD,
        },
      });
    }
    return this.emailTransporter;
  }

  /**
   * Log password action to audit table
   */
  async logPasswordAction(userId, action, data = {}, ipAddress = null, userAgent = null) {
    try {
      await this.db.query(
        `INSERT INTO password_audit_log (user_id, action, data, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5)`,
        [userId, action, JSON.stringify(data), ipAddress, userAgent]
      );
    } catch (error) {
      console.error('Error logging password action:', error);
    }
  }

  /**
   * Hash password with bcrypt
   */
  async hashPassword(password) {
    return bcrypt.hash(password, this.BCRYPT_ROUNDS);
  }

  /**
   * Compare password with hash
   */
  async comparePassword(password, hash) {
    return bcrypt.compare(password, hash);
  }

  /**
   * Add password to history
   */
  async addToPasswordHistory(userId, hashedPassword) {
    const result = await this.db.query(
      'SELECT password_history FROM users WHERE id = $1',
      [userId]
    );

    let history = result.rows[0]?.password_history || [];

    // Keep only last 5 passwords
    if (Array.isArray(history)) {
      history = history.slice(-4); // Keep 4, add 1 new = 5 total
    } else {
      history = [];
    }

    history.push(hashedPassword);

    await this.db.query(
      'UPDATE users SET password_history = $1 WHERE id = $2',
      [JSON.stringify(history), userId]
    );
  }

  /**
   * Check if password was used recently
   */
  async isPasswordReused(userId, newPassword) {
    const result = await this.db.query(
      'SELECT password_history FROM users WHERE id = $1',
      [userId]
    );

    const history = result.rows[0]?.password_history || [];

    for (const hashedPassword of history) {
      const isMatch = await this.comparePassword(newPassword, hashedPassword);
      if (isMatch) {
        return true;
      }
    }

    return false;
  }

  /**
   * Validate password strength
   * Returns: { strength: 0-100, errors: [], isValid: boolean }
   */
  validatePasswordStrength(password) {
    const errors = [];
    let score = 0;

    // Length check (40 points max)
    if (password.length >= 8) score += 10;
    if (password.length >= 12) score += 10;
    if (password.length >= 16) score += 20;
    else if (password.length < 8) errors.push('Mínimo 8 caracteres');

    // Uppercase (20 points)
    if (/[A-Z]/.test(password)) {
      score += 20;
    } else {
      errors.push('Inclua letra MAIÚSCULA');
    }

    // Lowercase (20 points)
    if (/[a-z]/.test(password)) {
      score += 20;
    } else {
      errors.push('Inclua letra minúscula');
    }

    // Numbers (10 points)
    if (/[0-9]/.test(password)) {
      score += 10;
    } else {
      errors.push('Inclua número (0-9)');
    }

    // Special characters (10 points)
    if (/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
      score += 10;
    } else {
      errors.push('Inclua símbolo especial (!@#$%^&*)');
    }

    // Don't allow common patterns
    if (/(.)\1{2,}/.test(password)) {
      errors.push('Evite caracteres repetidos');
      score = Math.max(0, score - 20);
    }

    const isValid = errors.length === 0 && score >= 80;

    return {
      strength: Math.min(100, score),
      errors,
      isValid,
    };
  }

  /**
   * Generate temporary JWT token for first login
   */
  generateTempToken(userId, expiresIn = '15m') {
    return jwt.sign(
      { userId, type: 'first_login' },
      process.env.JWT_SECRET,
      { expiresIn }
    );
  }

  /**
   * Verify temporary JWT token
   */
  verifyTempToken(token) {
    try {
      return jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
      return null;
    }
  }

  /**
   * Update password and mark first login as complete
   */
  async updatePassword(userId, newPassword, ipAddress = null) {
    try {
      const hashedPassword = await this.hashPassword(newPassword);

      await this.db.query(
        `UPDATE users SET
          password = $1,
          password_changed_at = CURRENT_TIMESTAMP,
          first_login = false,
          last_password_change = CURRENT_TIMESTAMP,
          failed_login_attempts = 0,
          locked_until = null
         WHERE id = $2`,
        [hashedPassword, userId]
      );

      // Add to history
      await this.addToPasswordHistory(userId, hashedPassword);

      // Log action
      await this.logPasswordAction(userId, 'password_changed', { source: 'first_login' }, ipAddress);

      return { success: true };
    } catch (error) {
      console.error('Error updating password:', error);
      throw error;
    }
  }

  /**
   * Send first access email
   */
  async sendFirstAccessEmail(user, tempToken) {
    try {
      const transporter = this.initializeEmailTransporter();

      const emailTemplate = `
        <h2>Bem-vindo ao Renostter ERP</h2>
        <p>Olá ${user.nome},</p>
        <p>Sua conta foi criada com sucesso! Para acessar o sistema, você precisa definir uma nova senha.</p>
        <p><strong>Senha Temporária:</strong> 12345678</p>
        <p>Ao fazer login, você será obrigado a alterar essa senha por uma senha mais segura.</p>
        <h3>Requisitos de Senha Segura:</h3>
        <ul>
          <li>Mínimo 8 caracteres</li>
          <li>Incluir letra MAIÚSCULA</li>
          <li>Incluir letra minúscula</li>
          <li>Incluir número (0-9)</li>
          <li>Incluir símbolo especial (!@#$%^&*)</li>
        </ul>
        <p><a href="${process.env.ERP_BASE_URL}/login">Acessar Sistema</a></p>
        <p>Este link expira em 15 minutos por questões de segurança.</p>
      `;

      await transporter.sendMail({
        from: process.env.ERP_FROM_EMAIL,
        to: user.email,
        subject: 'Bem-vindo ao Renostter ERP - Defina sua senha',
        html: emailTemplate,
      });

      await this.logPasswordAction(user.id, 'email_sent', { type: 'first_access', email: user.email });
    } catch (error) {
      console.error('Error sending first access email:', error);
    }
  }

  /**
   * Send password changed confirmation email
   */
  async sendPasswordChangedEmail(user) {
    try {
      const transporter = this.initializeEmailTransporter();

      const emailTemplate = `
        <h2>Senha Alterada com Sucesso</h2>
        <p>Olá ${user.nome},</p>
        <p>Sua senha foi alterada com sucesso em ${new Date().toLocaleString('pt-BR')}.</p>
        <p>Se você não realizou esta alteração, entre em contato com o administrador imediatamente.</p>
        <p><strong>IP Address:</strong> ${user.ipAddress || 'N/A'}</p>
      `;

      await transporter.sendMail({
        from: process.env.ERP_FROM_EMAIL,
        to: user.email,
        subject: 'Renostter ERP - Confirmação de Alteração de Senha',
        html: emailTemplate,
      });

      await this.logPasswordAction(user.id, 'email_sent', { type: 'password_changed', email: user.email });
    } catch (error) {
      console.error('Error sending password changed email:', error);
    }
  }

  /**
   * Record failed login attempt
   */
  async recordFailedLoginAttempt(userId) {
    const result = await this.db.query(
      'SELECT failed_login_attempts FROM users WHERE id = $1',
      [userId]
    );

    if (result.rows.length === 0) return;

    const attempts = (result.rows[0].failed_login_attempts || 0) + 1;
    let lockedUntil = null;

    if (attempts >= this.MAX_FAILED_ATTEMPTS) {
      lockedUntil = new Date(Date.now() + this.LOCK_DURATION_MINUTES * 60000);
    }

    await this.db.query(
      `UPDATE users SET failed_login_attempts = $1, locked_until = $2 WHERE id = $3`,
      [attempts, lockedUntil, userId]
    );

    await this.logPasswordAction(userId, 'failed_login', { attempts });
  }

  /**
   * Reset failed login attempts
   */
  async resetFailedLoginAttempts(userId) {
    await this.db.query(
      `UPDATE users SET failed_login_attempts = 0, locked_until = null WHERE id = $1`,
      [userId]
    );
  }

  /**
   * Check if account is locked
   */
  async isAccountLocked(userId) {
    const result = await this.db.query(
      'SELECT locked_until FROM users WHERE id = $1',
      [userId]
    );

    if (result.rows.length === 0) return false;

    const lockedUntil = result.rows[0].locked_until;

    if (!lockedUntil) return false;

    if (new Date(lockedUntil) > new Date()) {
      return true;
    }

    // Unlock if time has passed
    await this.resetFailedLoginAttempts(userId);
    return false;
  }
}

module.exports = PasswordSecurityService;
