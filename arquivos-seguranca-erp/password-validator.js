/**
 * Password Validation Utility
 * Provides methods for password strength validation and requirement checking
 */

class PasswordValidator {
  /**
   * Validate password strength
   * @param {string} password - Password to validate
   * @returns {Object} { strength: 0-100, errors: [], isValid: boolean }
   */
  static validatePassword(password) {
    const errors = [];
    let score = 0;

    if (!password) {
      return {
        strength: 0,
        errors: ['Senha é obrigatória'],
        isValid: false,
      };
    }

    // 1. Length checks (40 points max)
    if (password.length >= 8) {
      score += 10;
    } else {
      errors.push('Mínimo 8 caracteres');
    }

    if (password.length >= 12) score += 10;
    if (password.length >= 16) score += 20;

    // 2. Uppercase letters (20 points)
    if (/[A-Z]/.test(password)) {
      score += 20;
    } else {
      errors.push('Inclua letra MAIÚSCULA');
    }

    // 3. Lowercase letters (20 points)
    if (/[a-z]/.test(password)) {
      score += 20;
    } else {
      errors.push('Inclua letra minúscula');
    }

    // 4. Numbers (10 points)
    if (/[0-9]/.test(password)) {
      score += 10;
    } else {
      errors.push('Inclua número (0-9)');
    }

    // 5. Special characters (10 points)
    if (/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
      score += 10;
    } else {
      errors.push('Inclua símbolo especial (!@#$%^&*)');
    }

    // 6. Check for repeated characters (penalty)
    if (/(.)\1{2,}/.test(password)) {
      errors.push('Evite caracteres repetidos');
      score = Math.max(0, score - 20);
    }

    // 7. Check for common patterns (penalty)
    const commonPatterns = [
      /^123/,
      /^abc/i,
      /^password/i,
      /^qwerty/i,
      /^admin/i,
    ];

    for (const pattern of commonPatterns) {
      if (pattern.test(password)) {
        errors.push('Use uma senha mais criativa');
        score = Math.max(0, score - 30);
        break;
      }
    }

    const isValid = errors.length === 0 && score >= 80;

    return {
      strength: Math.min(100, Math.max(0, score)),
      errors,
      isValid,
    };
  }

  /**
   * Get human-readable strength label and color
   * @param {number} score - Strength score (0-100)
   * @returns {Object} { label, color, emoji }
   */
  static getPasswordStrength(score) {
    if (score < 20) {
      return {
        label: 'Muito Fraca',
        color: '#ff4444',
        emoji: '❌',
      };
    }
    if (score < 40) {
      return {
        label: 'Fraca',
        color: '#ff8844',
        emoji: '⚠️',
      };
    }
    if (score < 60) {
      return {
        label: 'Moderada',
        color: '#ffbb00',
        emoji: '⚡',
      };
    }
    if (score < 80) {
      return {
        label: 'Forte',
        color: '#88dd33',
        emoji: '✅',
      };
    }
    return {
      label: 'Muito Forte',
      color: '#00cc44',
      emoji: '🔒',
    };
  }

  /**
   * Check if password is new (not used recently)
   * @param {string} newPassword - New password to check
   * @param {Array} passwordHistory - Array of hashed passwords
   * @param {Function} bcryptCompare - bcrypt.compare function
   * @returns {Promise<boolean>} true if password is new, false if reused
   */
  static async isNewPassword(newPassword, passwordHistory = [], bcryptCompare) {
    if (!passwordHistory || passwordHistory.length === 0) {
      return true;
    }

    for (const hashedPassword of passwordHistory) {
      try {
        const isMatch = await bcryptCompare(newPassword, hashedPassword);
        if (isMatch) {
          return false; // Password was used before
        }
      } catch (error) {
        console.error('Error comparing passwords:', error);
        continue;
      }
    }

    return true; // Password is new
  }

  /**
   * Validate passwords match
   * @param {string} password - First password
   * @param {string} confirmPassword - Confirmation password
   * @returns {Object} { isValid: boolean, error: string }
   */
  static validatePasswordMatch(password, confirmPassword) {
    if (password !== confirmPassword) {
      return {
        isValid: false,
        error: 'As senhas não coincidem',
      };
    }
    return {
      isValid: true,
      error: null,
    };
  }

  /**
   * Get all password requirements
   * @returns {Array} Array of requirement objects
   */
  static getPasswordRequirements() {
    return [
      {
        id: 'length',
        text: 'Mínimo 8 caracteres',
        test: (pwd) => pwd.length >= 8,
      },
      {
        id: 'uppercase',
        text: 'Letra MAIÚSCULA (A-Z)',
        test: (pwd) => /[A-Z]/.test(pwd),
      },
      {
        id: 'lowercase',
        text: 'Letra minúscula (a-z)',
        test: (pwd) => /[a-z]/.test(pwd),
      },
      {
        id: 'number',
        text: 'Número (0-9)',
        test: (pwd) => /[0-9]/.test(pwd),
      },
      {
        id: 'special',
        text: 'Símbolo especial (!@#$%^&*)',
        test: (pwd) => /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(pwd),
      },
    ];
  }

  /**
   * Check individual requirements
   * @param {string} password - Password to check
   * @returns {Object} { requirementId: boolean }
   */
  static checkRequirements(password) {
    const requirements = this.getPasswordRequirements();
    const result = {};

    for (const req of requirements) {
      result[req.id] = req.test(password);
    }

    return result;
  }

  /**
   * Generate password strength feedback
   * @param {string} password - Password to analyze
   * @returns {Object} { strength, label, color, emoji, errors, requirements }
   */
  static analyzePassword(password) {
    const validation = this.validatePassword(password);
    const strength = this.getPasswordStrength(validation.strength);
    const requirements = this.checkRequirements(password);

    return {
      strength: validation.strength,
      label: strength.label,
      color: strength.color,
      emoji: strength.emoji,
      isValid: validation.isValid,
      errors: validation.errors,
      requirements,
    };
  }
}

module.exports = PasswordValidator;
