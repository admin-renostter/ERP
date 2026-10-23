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
