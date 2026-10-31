// Mailer compartilhado: sem SMTP opera em modo LOG e nunca lança.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./_stubs');

delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
const Mailer = load('services/Mailer');

test('sem SMTP configurado: modo log', async () => {
    assert.equal(Mailer.smtpConfigurado(), false);
    const r = await Mailer.enviarEmail({ to: 'a@b.com', subject: 'x', html: '<p>x</p>', text: 'x' });
    assert.equal(r.mode, 'log');
});

test('máscara de e-mail', () => {
    assert.equal(Mailer.mascararEmail('contato@renostter.com'), 'c***@renostter.com');
    assert.equal(Mailer.mascararEmail(''), '');
});
