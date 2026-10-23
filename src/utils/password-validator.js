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
