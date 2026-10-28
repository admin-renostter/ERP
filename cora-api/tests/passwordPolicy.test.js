const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stub, load } = require('./_stubs');

const history = [];
stub('database', {
    dbAll: async () => history.map(h => ({ password_hash: h })),
    dbRun: async (sql, p) => { if (/password_history/.test(sql)) history.unshift(p[1]); return {}; },
    dbGet: async () => null,
});
const P = load('services/PasswordPolicy');
const { verifyToken } = load('middleware/authJWT');

test('forca da senha', () => {
    assert.ok(P.validateStrength('12345678').length > 0, 'recusa a senha inicial');
    assert.ok(P.validateStrength('abc').length >= 4, 'recusa senha fraca');
    assert.deepEqual(P.validateStrength('Renostter@2026'), [], 'aceita senha forte');
});

test('changeToken: valido, uso unico e com audience propria', async () => {
    const h0 = await P.hashPassword('12345678');
    const t = P.signChangeToken({ id: 'usr_1', password: h0 });
    const pl = P.verifyChangeToken(t);
    assert.equal(pl.userId, 'usr_1');
    assert.equal(pl.ph, P.fingerprint(h0));
    const h1 = await P.hashPassword('Renostter@2026');
    assert.notEqual(P.fingerprint(h1), pl.ph, 'troca de senha invalida o token');
    assert.notEqual(verifyToken(t).aud, 'renostter-api', 'nao serve como token de acesso');
    assert.throws(() => P.verifyChangeToken(t + 'x'), 'token adulterado e recusado');
});

test('historico impede reutilizar senhas', async () => {
    const h0 = await P.hashPassword('12345678');
    await P.recordHistory('usr_1', await P.hashPassword('Renostter@2026'));
    assert.equal(await P.isReused('usr_1', 'Renostter@2026', h0), true);
    assert.equal(await P.isReused('usr_1', '12345678', h0), true, 'senha atual');
    assert.equal(await P.isReused('usr_1', 'Outra#Senha99', h0), false);
});
