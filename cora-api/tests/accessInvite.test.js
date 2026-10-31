// E-mail de acesso (criação/reset de usuário): link de uso único, sem senha no corpo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stub, load } = require('./_stubs');

stub('database', { dbAll: async () => [], dbRun: async () => ({}), dbGet: async () => null });
delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
const P = load('services/PasswordPolicy');
const Invite = load('services/AccessInviteService');

const user = { id: 'usr_conv', name: 'Lucas Melo', email: 'contato@renostter.com', role: 'tech', password: '$2a$10$hashAtualDoUsuario' };

test('sem SMTP: modo LOG, sem quebrar a criação', async () => {
    const r = await Invite.enviarConvite(user, 'novo');
    assert.equal(r.mode, 'log');
});

test('e-mail não contém senha e o link vale como token de troca (72h)', () => {
    const token = P.signChangeToken(user, P.INVITE_TOKEN_TTL);
    const payload = P.verifyChangeToken(token);
    assert.equal(payload.userId, user.id);
    assert.equal(payload.ph, P.fingerprint(user.password));
    assert.ok(payload.exp - payload.iat >= 71 * 3600, 'validade ~72h');

    const link = 'https://erp.renostter.com/crm/trocar-senha.html#convite=' + token;
    const m = Invite.montarEmail({ nome: 'Lucas Melo', email: user.email, perfil: 'tech', link, motivo: 'novo' });
    assert.match(m.subject, /acesso/i);
    assert.match(m.html, /Técnico/);
    assert.ok(m.html.includes('#convite='), 'link no corpo');
    assert.doesNotMatch(m.html + m.text, /12345678/, 'nunca manda senha por e-mail');
});

test('nome com HTML é escapado; e-mail mascarado no log', () => {
    const m = Invite.montarEmail({ nome: '<b>x</b>', email: 'a@b.com', perfil: 'admin', link: 'https://x/#convite=1', motivo: 'reset' });
    assert.doesNotMatch(m.html, /<b>x<\/b>/);
    assert.match(m.subject, /redefinida/);
    assert.equal(Invite._test.mascara('contato@renostter.com'), 'c***@renostter.com');
});
