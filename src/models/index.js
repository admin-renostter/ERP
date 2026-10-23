// ============================================================
// IMPORTAR TODOS OS MODELS
// ============================================================

const { User, PasswordAuditLog, PasswordResetToken } = require('./PasswordModels');

// ============================================================
// EXPORTAR MODELS
// ============================================================

module.exports = {
  User,
  PasswordAuditLog,
  PasswordResetToken,
};
