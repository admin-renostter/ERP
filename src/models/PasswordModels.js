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
