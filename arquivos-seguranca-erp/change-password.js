/**
 * Change Password Form - JavaScript Logic
 * Handles password validation, strength indicator, and form submission
 */

class PasswordValidator {
  static validatePassword(password) {
    const errors = [];
    let score = 0;

    if (!password) {
      return { strength: 0, errors: ['Senha é obrigatória'], isValid: false };
    }

    // Length checks
    if (password.length >= 8) score += 10;
    else errors.push('Mínimo 8 caracteres');

    if (password.length >= 12) score += 10;
    if (password.length >= 16) score += 20;

    // Uppercase
    if (/[A-Z]/.test(password)) {
      score += 20;
    } else {
      errors.push('Inclua letra MAIÚSCULA');
    }

    // Lowercase
    if (/[a-z]/.test(password)) {
      score += 20;
    } else {
      errors.push('Inclua letra minúscula');
    }

    // Numbers
    if (/[0-9]/.test(password)) {
      score += 10;
    } else {
      errors.push('Inclua número (0-9)');
    }

    // Special characters
    if (/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
      score += 10;
    } else {
      errors.push('Inclua símbolo especial');
    }

    // Repeated characters penalty
    if (/(.)\1{2,}/.test(password)) {
      errors.push('Evite caracteres repetidos');
      score = Math.max(0, score - 20);
    }

    const isValid = errors.length === 0 && score >= 80;

    return {
      strength: Math.min(100, Math.max(0, score)),
      errors,
      isValid,
    };
  }

  static getPasswordStrength(score) {
    if (score < 20) return { label: 'Muito Fraca', color: '#ff4444' };
    if (score < 40) return { label: 'Fraca', color: '#ff8844' };
    if (score < 60) return { label: 'Moderada', color: '#ffbb00' };
    if (score < 80) return { label: 'Forte', color: '#88dd33' };
    return { label: 'Muito Forte', color: '#00cc44' };
  }

  static checkRequirements(password) {
    return {
      length: password.length >= 8,
      uppercase: /[A-Z]/.test(password),
      lowercase: /[a-z]/.test(password),
      number: /[0-9]/.test(password),
      special: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password),
    };
  }
}

class PasswordChangeForm {
  constructor() {
    this.form = document.getElementById('passwordForm');
    this.newPasswordInput = document.getElementById('newPassword');
    this.confirmPasswordInput = document.getElementById('confirmPassword');
    this.strengthBar = document.getElementById('strengthBar');
    this.strengthLabel = document.getElementById('strengthLabel');
    this.strengthPercent = document.getElementById('strengthPercent');
    this.submitBtn = document.getElementById('submitBtn');
    this.matchIndicator = document.getElementById('matchIndicator');
    this.errorBox = document.getElementById('errorBox');
    this.successBox = document.getElementById('successBox');
    this.errorMessage = document.getElementById('errorMessage');
    this.togglePassword1 = document.getElementById('togglePassword1');
    this.togglePassword2 = document.getElementById('togglePassword2');

    this.init();
  }

  init() {
    // Event listeners
    this.newPasswordInput.addEventListener('input', () => this.updatePasswordStrength());
    this.confirmPasswordInput.addEventListener('input', () => this.checkPasswordMatch());
    this.form.addEventListener('submit', (e) => this.handleSubmit(e));
    this.togglePassword1.addEventListener('click', () => this.togglePasswordVisibility(this.newPasswordInput));
    this.togglePassword2.addEventListener('click', () => this.togglePasswordVisibility(this.confirmPasswordInput));
  }

  updatePasswordStrength() {
    const password = this.newPasswordInput.value;
    const validation = PasswordValidator.validatePassword(password);
    const strength = PasswordValidator.getPasswordStrength(validation.strength);
    const requirements = PasswordValidator.checkRequirements(password);

    // Update strength bar
    this.strengthBar.style.width = `${validation.strength}%`;
    this.strengthBar.style.backgroundColor = strength.color;

    // Update strength text
    this.strengthLabel.textContent = strength.label;
    this.strengthPercent.textContent = `${validation.strength}%`;

    // Update requirements
    this.updateRequirements(requirements);

    // Enable/disable submit button
    this.submitBtn.disabled = !validation.isValid || !this.passwordsMatch();

    // Check password match
    this.checkPasswordMatch();
  }

  updateRequirements(requirements) {
    const reqMap = {
      length: 'req-length',
      uppercase: 'req-uppercase',
      lowercase: 'req-lowercase',
      number: 'req-number',
      special: 'req-special',
    };

    for (const [key, elementId] of Object.entries(reqMap)) {
      const element = document.getElementById(elementId);
      const check = element.querySelector('.requirement-check');

      if (requirements[key]) {
        element.classList.add('met');
        check.textContent = '✅';
      } else {
        element.classList.remove('met');
        check.textContent = '⭕';
      }
    }
  }

  checkPasswordMatch() {
    const newPassword = this.newPasswordInput.value;
    const confirmPassword = this.confirmPasswordInput.value;

    if (!confirmPassword) {
      this.matchIndicator.style.display = 'none';
      return false;
    }

    const match = newPassword === confirmPassword;

    this.matchIndicator.style.display = 'block';
    this.matchIndicator.classList.remove('match', 'no-match');

    if (match) {
      this.matchIndicator.classList.add('match');
      this.matchIndicator.querySelector('#matchText').textContent = '✅ Senhas coincidem';
    } else {
      this.matchIndicator.classList.add('no-match');
      this.matchIndicator.querySelector('#matchText').textContent = '❌ As senhas não coincidem';
    }

    // Update submit button
    const validation = PasswordValidator.validatePassword(newPassword);
    this.submitBtn.disabled = !validation.isValid || !match;

    return match;
  }

  passwordsMatch() {
    return this.newPasswordInput.value === this.confirmPasswordInput.value;
  }

  togglePasswordVisibility(input) {
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
  }

  async handleSubmit(e) {
    e.preventDefault();

    const newPassword = this.newPasswordInput.value;
    const confirmPassword = this.confirmPasswordInput.value;

    // Clear previous messages
    this.errorBox.style.display = 'none';
    this.successBox.style.display = 'none';

    // Validate
    const validation = PasswordValidator.validatePassword(newPassword);

    if (!validation.isValid) {
      this.showError('Senha não atende aos requisitos de segurança');
      return;
    }

    if (newPassword !== confirmPassword) {
      this.showError('As senhas não coincidem');
      return;
    }

    // Disable submit button
    this.submitBtn.disabled = true;
    const originalText = this.submitBtn.querySelector('.btn-text').textContent;
    this.submitBtn.querySelector('.btn-text').textContent = 'Processando...';

    try {
      // Get temp token from URL params or localStorage
      const tempToken = this.getTempToken();

      if (!tempToken) {
        throw new Error('Token inválido. Faça login novamente.');
      }

      // Send request
      const response = await fetch('/api/auth/set-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tempToken,
          newPassword,
          confirmPassword,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Erro ao alterar senha');
      }

      // Success
      this.showSuccess('Senha alterada com sucesso! Redirecionando...');
      this.form.reset();

      // Redirect after 2 seconds
      setTimeout(() => {
        window.location.href = '/login';
      }, 2000);
    } catch (error) {
      this.showError(error.message);
    } finally {
      this.submitBtn.disabled = false;
      this.submitBtn.querySelector('.btn-text').textContent = originalText;
    }
  }

  getTempToken() {
    // Check URL params
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    if (token) return token;

    // Check localStorage
    const storedToken = localStorage.getItem('tempToken');
    if (storedToken) return storedToken;

    return null;
  }

  showError(message) {
    this.errorBox.style.display = 'flex';
    this.errorMessage.textContent = message;
    this.errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  showSuccess(message) {
    this.successBox.style.display = 'flex';
    document.getElementById('successMessage').textContent = message;
    this.successBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new PasswordChangeForm();
});
