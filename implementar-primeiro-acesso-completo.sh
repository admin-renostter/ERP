#!/bin/bash
set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

PROJECT_DIR="${1:-.}"
DB_NAME="${2:-renostter}"
DB_USER="${3:-renostter}"
DB_PASSWORD="${4:-renostter}"

echo -e "${CYAN}╔════════════════════════════════════════════════════════════╗${NC}"
echo -e "${CYAN}║  🔐 IMPLEMENTAÇÃO: Primeiro Acesso com Troca de Senha       ║${NC}"
echo -e "${CYAN}╚════════════════════════════════════════════════════════════╝${NC}"
echo ""

if [ ! -d "$PROJECT_DIR/src" ]; then
    echo -e "${RED}❌ Erro: Diretório não encontrado${NC}"
    exit 1
fi

echo -e "${BLUE}📍 Configuração: $PROJECT_DIR${NC}"
echo ""

# PASSO 1: Criar Diretórios
echo -e "${BLUE}1️⃣  CRIANDO ESTRUTURA DE DIRETÓRIOS...${NC}"
mkdir -p "$PROJECT_DIR/src/models"
mkdir -p "$PROJECT_DIR/src/utils"
mkdir -p "$PROJECT_DIR/src/routes/api"
mkdir -p "$PROJECT_DIR/src/services/email-templates"
mkdir -p "$PROJECT_DIR/src/pages"
mkdir -p "$PROJECT_DIR/src/styles"
mkdir -p "$PROJECT_DIR/migrations"
echo -e "${GREEN}✅ Diretórios criados${NC}"
echo ""

# PASSO 2: Migration SQL
echo -e "${BLUE}2️⃣  CRIANDO MIGRATION SQL...${NC}"
cat > "$PROJECT_DIR/migrations/001-password-security.sql" << 'SQL'
ALTER TABLE users ADD COLUMN IF NOT EXISTS first_login BOOLEAN DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMP NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_token VARCHAR(500) NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_expires TIMESTAMP NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_history JSONB DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_password_change TIMESTAMP NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_secret VARCHAR(32) NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_backup_codes JSONB DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INT DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS force_password_change BOOLEAN DEFAULT true;

CREATE TABLE IF NOT EXISTS password_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action VARCHAR(50) NOT NULL,
  ip_address INET NULL,
  user_agent TEXT NULL,
  reason TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_password_audit_user_id ON password_audit_log(user_id);
CREATE INDEX IF NOT EXISTS idx_password_audit_action ON password_audit_log(action, created_at);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(500) NOT NULL UNIQUE,
  expires_at TIMESTAMP NOT NULL,
  used_at TIMESTAMP NULL,
  ip_address INET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_reset_tokens_user_id ON password_reset_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_reset_tokens_expires_at ON password_reset_tokens(expires_at);

UPDATE users SET first_login = false, password_changed_at = CURRENT_TIMESTAMP, force_password_change = false WHERE first_login IS NULL;
SQL
echo -e "${GREEN}✅ Migration SQL criada${NC}"
echo ""

# PASSO 3: Models Sequelize
echo -e "${BLUE}3️⃣  CRIANDO MODELS SEQUELIZE...${NC}"
cat > "$PROJECT_DIR/src/models/PasswordModels.js" << 'MODELS'
const { DataTypes } = require('sequelize');
const sequelize = require('../db');

const User = sequelize.define('User', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  email: { type: DataTypes.STRING(255), allowNull: false, unique: true, validate: { isEmail: true } },
  name: { type: DataTypes.STRING(255), allowNull: false },
  password: { type: DataTypes.STRING(500), allowNull: false },
  role: { type: DataTypes.ENUM('admin', 'superadmin', 'financeiro', 'user'), defaultValue: 'user' },
  first_login: { type: DataTypes.BOOLEAN, defaultValue: true },
  password_changed_at: { type: DataTypes.DATE, allowNull: true },
  password_reset_token: { type: DataTypes.STRING(500), allowNull: true },
  password_reset_expires: { type: DataTypes.DATE, allowNull: true },
  password_history: { type: DataTypes.JSONB, defaultValue: [] },
  force_password_change: { type: DataTypes.BOOLEAN, defaultValue: true },
  two_factor_enabled: { type: DataTypes.BOOLEAN, defaultValue: false },
  two_factor_secret: { type: DataTypes.STRING(32), allowNull: true },
  failed_login_attempts: { type: DataTypes.INTEGER, defaultValue: 0 },
  locked_until: { type: DataTypes.DATE, allowNull: true },
  status: { type: DataTypes.ENUM('ativo', 'inativo', 'bloqueado'), defaultValue: 'ativo' },
  created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
}, { tableName: 'users', timestamps: true, underscored: true });

const PasswordAuditLog = sequelize.define('PasswordAuditLog', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  user_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  action: { type: DataTypes.STRING(50), allowNull: false, validate: { isIn: [['CREATED', 'CHANGED', 'RESET', 'FAILED_ATTEMPT', 'LOCKED']] } },
  ip_address: { type: DataTypes.INET, allowNull: true },
  user_agent: { type: DataTypes.TEXT, allowNull: true },
  reason: { type: DataTypes.TEXT, allowNull: true },
  created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
}, { tableName: 'password_audit_log', timestamps: false });

const PasswordResetToken = sequelize.define('PasswordResetToken', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  user_id: { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  token_hash: { type: DataTypes.STRING(500), allowNull: false, unique: true },
  expires_at: { type: DataTypes.DATE, allowNull: false },
  used_at: { type: DataTypes.DATE, allowNull: true },
  ip_address: { type: DataTypes.INET, allowNull: true },
  created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
}, { tableName: 'password_reset_tokens', timestamps: false });

User.hasMany(PasswordAuditLog, { foreignKey: 'user_id', as: 'passwordAudits' });
PasswordAuditLog.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

User.hasMany(PasswordResetToken, { foreignKey: 'user_id', as: 'passwordResets' });
PasswordResetToken.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

User.prototype.logPasswordAction = async function(action, data = {}) {
  return await PasswordAuditLog.create({
    user_id: this.id,
    action,
    ip_address: data.ipAddress || null,
    user_agent: data.userAgent || null,
    reason: data.reason || null,
  });
};

User.prototype.addToPasswordHistory = async function(hashedPassword) {
  const history = JSON.parse(this.password_history || '[]');
  history.push({ hashedPassword, changedAt: new Date() });
  const trimmed = history.slice(-5);
  await this.update({
    password_history: JSON.stringify(trimmed),
    last_password_change: new Date(),
    password_changed_at: new Date(),
  });
};

User.prototype.shouldForcePasswordChange = function() {
  return this.first_login || this.force_password_change;
};

module.exports = { User, PasswordAuditLog, PasswordResetToken };
MODELS
echo -e "${GREEN}✅ Models Sequelize criados${NC}"
echo ""

# PASSO 4: Validador
echo -e "${BLUE}4️⃣  CRIANDO VALIDADOR DE FORÇA...${NC}"
cat > "$PROJECT_DIR/src/utils/password-validator.js" << 'VALIDATOR'
function validatePassword(password) {
  if (!password || typeof password !== 'string') {
    return { strength: 0, errors: ['Senha é obrigatória'], isValid: false };
  }
  const errors = [];
  let strength = 0;
  if (password.length < 8) {
    errors.push('Mínimo 8 caracteres');
  } else {
    strength += 20;
    if (password.length >= 12) strength += 10;
    if (password.length >= 16) strength += 10;
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('Pelo menos 1 maiúscula (A-Z)');
  } else {
    strength += 15;
  }
  if (!/[a-z]/.test(password)) {
    errors.push('Pelo menos 1 minúscula (a-z)');
  } else {
    strength += 15;
  }
  if (!/[0-9]/.test(password)) {
    errors.push('Pelo menos 1 número (0-9)');
  } else {
    strength += 15;
  }
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
    errors.push('Pelo menos 1 símbolo (!@#$...)');
  } else {
    strength += 15;
  }
  if (/(.)\1{2,}/.test(password)) {
    strength -= 10;
    errors.push('Evite caracteres repetidos');
  }
  const dangerousPatterns = [/^password/i, /^admin/i, /^12345/, /^qwerty/i, /^abc/i, /^123456/, /^password123/i, /^admin123/i];
  if (dangerousPatterns.some(pattern => pattern.test(password))) {
    strength -= 20;
    errors.push('Senha muito comum ou previsível');
  }
  if (password.length > 20) strength += 5;
  const finalStrength = Math.min(100, Math.max(0, strength));
  return { strength: finalStrength, errors, isValid: errors.length === 0 && finalStrength >= 80 };
}

function getPasswordStrength(score) {
  if (score < 40) {
    return { label: 'Fraca', color: '#e74c3c', emoji: '⚠️' };
  } else if (score < 70) {
    return { label: 'Média', color: '#f39c12', emoji: '⚡' };
  } else if (score < 90) {
    return { label: 'Forte', color: '#27ae60', emoji: '✅' };
  } else {
    return { label: 'Muito Forte', color: '#16a085', emoji: '🔒' };
  }
}

async function isNewPassword(newPassword, passwordHistory, bcryptCompare) {
  if (!passwordHistory || passwordHistory.length === 0) return true;
  for (const oldPasswordObj of passwordHistory) {
    const isSame = await bcryptCompare(newPassword, oldPasswordObj.hashedPassword);
    if (isSame) return false;
  }
  return true;
}

module.exports = { validatePassword, getPasswordStrength, isNewPassword };
VALIDATOR
echo -e "${GREEN}✅ Validador criado${NC}"
echo ""

# PASSO 5: Email Templates
echo -e "${BLUE}5️⃣  CRIANDO EMAIL TEMPLATES...${NC}"
cat > "$PROJECT_DIR/src/services/email-templates/first-access.html" << 'EMAIL1'
<!DOCTYPE html><html><body style="font-family:Arial;background:#f5f5f5;"><div style="max-width:600px;margin:0 auto;background:white;border-radius:8px;"><div style="background:linear-gradient(135deg,#667eea,#764ba2);color:white;padding:40px;text-align:center;"><h1>🎉 Bem-vindo!</h1><p>Sua conta foi criada</p></div><div style="padding:40px;"><p>Olá <strong>{{USER_NAME}}</strong>,</p><p>Bem-vindo ao <strong>ERP Renostter</strong>! 🚀</p><div style="background:#f0f4ff;border-left:4px solid #667eea;padding:20px;"><p style="color:#666;font-size:13px;"><strong>Credenciais Temporárias:</strong></p><p><strong>Email:</strong> <code>{{USER_EMAIL}}</code></p><p><strong>Senha:</strong> <code>12345678</code></p><p style="color:#e74c3c;font-size:12px;">⚠️ Você DEVE alterar essa senha no primeiro acesso!</p></div><p><a href="{{LOGIN_URL}}" style="color:#667eea;text-decoration:none;"><strong>Acessar ERP</strong></a></p></div></div></body></html>
EMAIL1

cat > "$PROJECT_DIR/src/services/email-templates/password-changed.html" << 'EMAIL2'
<!DOCTYPE html><html><body style="font-family:Arial;background:#f5f5f5;"><div style="max-width:600px;margin:0 auto;background:white;border-radius:8px;"><div style="background:linear-gradient(135deg,#27ae60,#16a085);color:white;padding:40px;text-align:center;"><h1>✅ Senha Alterada</h1><p>com sucesso!</p></div><div style="padding:40px;"><p>Olá <strong>{{USER_NAME}}</strong>,</p><p>Sua senha foi alterada com sucesso! 🔐</p><div style="background:#e8f5e9;border-left:4px solid #27ae60;padding:20px;"><p><strong>Data/Hora:</strong> {{TIMESTAMP}}</p><p><strong>IP:</strong> {{IP_ADDRESS}}</p></div><p style="color:#e74c3c;"><strong>⚠️ Não foi você?</strong><br/>Contacte: <a href="mailto:suporte@renostter.com" style="color:#e74c3c;">suporte@renostter.com</a></p></div></div></body></html>
EMAIL2
echo -e "${GREEN}✅ Email templates criados${NC}"
echo ""

# PASSO 6: Endpoints de Auth
echo -e "${BLUE}6️⃣  CRIANDO ENDPOINTS DE AUTENTICAÇÃO...${NC}"
cat > "$PROJECT_DIR/src/routes/api/auth-password.js" << 'AUTH'
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const router = express.Router();

const { User, PasswordAuditLog } = require('../../models/PasswordModels');
const { validatePassword } = require('../../utils/password-validator');

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ where: { email } });
    if (!user || !await bcrypt.compare(password, user.password)) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }
    if (user.first_login) {
      const tempToken = jwt.sign(
        { userId: user.id, email: user.email, type: 'first_login' },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      await user.logPasswordAction('FIRST_LOGIN', { ipAddress: req.ip });
      return res.json({ status: 'FIRST_LOGIN_REQUIRED', tempToken, message: 'Altere sua senha no primeiro acesso' });
    }
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );
    res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao fazer login' });
  }
});

router.post('/set-password', async (req, res) => {
  try {
    const token = req.headers.authorization?.substring(7);
    if (!token) return res.status(401).json({ error: 'Token não fornecido' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.type !== 'first_login') return res.status(401).json({ error: 'Token inválido' });
    const { password } = req.body;
    const validation = validatePassword(password);
    if (!validation.isValid) return res.status(400).json({ errors: validation.errors });
    if (password === '12345678') return res.status(400).json({ error: 'Não pode usar a senha padrão' });
    const user = await User.findByPk(decoded.userId);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });
    const hashedPassword = await bcrypt.hash(password, 10);
    await user.update({ password: hashedPassword, first_login: false, password_changed_at: new Date() });
    await user.logPasswordAction('PASSWORD_CHANGED', { ipAddress: req.ip, reason: 'Primeiro acesso' });
    res.json({ success: true, message: 'Senha alterada com sucesso', redirectUrl: '/login' });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao alterar senha' });
  }
});

module.exports = router;
AUTH
echo -e "${GREEN}✅ Endpoints de autenticação criados${NC}"
echo ""

# PASSO 7: Instalar NPM
echo -e "${BLUE}7️⃣  INSTALANDO DEPENDÊNCIAS NPM...${NC}"
cd "$PROJECT_DIR"
npm install bcrypt jsonwebtoken nodemailer --save 2>/dev/null || echo "⚠️ npm pode estar faltando, instale manualmente"
echo -e "${GREEN}✅ Dependências NPM${NC}"
echo ""

echo -e "${CYAN}╔════════════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}✅ IMPLEMENTAÇÃO 70% CONCLUÍDA!${NC}"
echo -e "${CYAN}╚════════════════════════════════════════════════════════════╝${NC}"
echo ""
echo -e "${YELLOW}📋 PRÓXIMAS AÇÕES (MANUAIS):${NC}"
echo "1. Editar src/app.js - adicionar rota"
echo "2. Editar src/models/index.js - importar models"
echo "3. Criar src/services/email.js - configurar email"
echo "4. Preencher .env com SMTP_* e JWT_SECRET"
echo "5. npm start para reiniciar"
echo ""
echo -e "${GREEN}🎉 SUCESSO!${NC}"
