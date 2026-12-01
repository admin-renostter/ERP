// Onda 1: com 2FA ativo o login exige o código; admin sem 2FA recebe o aviso para ativar.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const speakeasy = require('speakeasy');
const bcrypt = require('bcryptjs');
const { stub, startAuthApp } = require('./_stubs');

const SEG = speakeasy.generateSecret({ length: 20 }).base32;
const USERS = {
    'tec@renostter.com': { id: 'u_t', name: 'Téc', email: 'tec@renostter.com', username: 'tec@renostter.com', role: 'tech', ativo: 1,
        must_change_password: 0, password: bcrypt.hashSync('Senha@2026x', 4), twofa_secret: SEG, twofa_recuperacao: '[]' },
    'adm@renostter.com': { id: 'u_a', name: 'Adm', email: 'adm@renostter.com', username: 'adm@renostter.com', role: 'admin', ativo: 1,
        must_change_password: 0, password: bcrypt.hashSync('Senha@2026x', 4), twofa_secret: null },
};
stub('database', {
    dbGet: async (sql, p = []) => (/FROM usuarios/.test(sql) ? (USERS[p[0]] ? { ...USERS[p[0]] } : Object.values(USERS).find(u => u.id === p[0]) || null) : null),
    dbAll: async () => [],
    dbRun: async () => ({}),
});
stub('services/SecurityLogger', new Proxy({}, { get: () => async () => {} }));

test('login com 2FA', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    const H = { 'X-Forwarded-For': '177.2.2.2' };
    const login = (email, extra = {}) => app.post('/api/auth/login', { email, password: 'Senha@2026x', ...extra }, H);

    let r = await login('tec@renostter.com');
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'TOTP_REQUIRED', 'sem código não entra (antes entrava)');
    assert.ok(!r.body.accessToken);

    r = await login('tec@renostter.com', { totp: '000000' });
    assert.equal(r.body.code, 'INVALID_2FA');

    r = await login('tec@renostter.com', { totp: speakeasy.totp({ secret: SEG, encoding: 'base32' }) });
    assert.equal(r.status, 200);
    assert.ok(r.body.accessToken);
    assert.ok(!r.body.twofaPendente);

    r = await login('adm@renostter.com');
    assert.equal(r.status, 200);
    assert.equal(r.body.twofaPendente, true, 'admin sem 2FA é levado a ativar');
});
