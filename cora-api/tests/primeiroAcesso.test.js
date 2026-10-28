const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stub, startAuthApp } = require('./_stubs');

const bcrypt = require('bcryptjs');
const U = { id: 'usr_t', name: 'Maria Teste', email: 'maria@renostter.com', username: 'maria@renostter.com',
    role: 'admin', ativo: 1, must_change_password: 1, password: bcrypt.hashSync('12345678', 4) };
const hist = [];
stub('database', {
    dbGet: async (sql) => (/FROM usuarios/.test(sql) ? { ...U } : null),
    dbAll: async (sql) => (/password_history/.test(sql) ? hist.map(h => ({ password_hash: h })) : []),
    dbRun: async (sql, p) => {
        if (/UPDATE usuarios SET password/.test(sql)) { U.password = p[0]; U.must_change_password = 0; }
        if (/INSERT INTO password_history/.test(sql)) hist.unshift(p[1]);
        return {};
    },
});
stub('services/SecurityLogger', new Proxy({}, { get: () => async () => {} }));

test('fluxo do primeiro acesso', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    const H = { 'X-Forwarded-For': '177.1.1.1' };

    let r = await app.post('/api/auth/login', { email: U.email, password: '12345678' }, H);
    assert.equal(r.body.mustChangePassword, true, 'senha inicial exige troca');
    assert.ok(r.body.changeToken && !r.body.accessToken, 'nao entrega sessao');
    const ct = r.body.changeToken;

    assert.equal(await app.get('/api/protegida', { Authorization: 'Bearer ' + ct }), 401, 'changeToken nao vale como acesso');

    r = await app.post('/api/auth/set-password', { changeToken: ct, newPassword: 'fraca' }, H);
    assert.equal(r.body.code, 'WEAK_PASSWORD');
    r = await app.post('/api/auth/set-password', { changeToken: ct, newPassword: '12345678' }, H);
    assert.equal(r.status, 400, 'recusa a senha inicial como nova');

    r = await app.post('/api/auth/set-password', { changeToken: ct, newPassword: 'Renostter@2026' }, H);
    assert.equal(r.status, 200); assert.ok(r.body.accessToken, 'troca entrega sessao');
    assert.equal(await app.get('/api/protegida', { Authorization: 'Bearer ' + r.body.accessToken }), 200);

    r = await app.post('/api/auth/set-password', { changeToken: ct, newPassword: 'Outra@2026x' }, H);
    assert.equal(r.body.code, 'CHANGE_TOKEN_USED', 'changeToken e de uso unico');

    r = await app.post('/api/auth/login', { email: U.email, password: '12345678' }, H);
    assert.equal(r.status, 401, 'senha inicial deixa de funcionar');
    r = await app.post('/api/auth/login', { email: U.email, password: 'Renostter@2026' }, H);
    assert.equal(r.status, 200); assert.ok(r.body.accessToken && !r.body.mustChangePassword);
});
