'use strict';
// Fase 4 (area auth, PR 4.1): as rotas passam o id certo ao servico de usuarios.
// O banco falso guarda cada consulta (SQL e parametros); cada teste confere QUAL usuario foi consultado ou alterado.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { stub, load, startAuthApp } = require('./_stubs');

const chamadas = [];
let usuario = null; // linha devolvida para qualquer SELECT em usuarios
let criarEmpresaFalha = false;

stub('database', {
    dbGet: async (sql, params) => {
        chamadas.push({ via: 'dbGet', sql: sql.replace(/\s+/g, ' ').trim(), params });
        if (/SELECT id FROM usuarios WHERE LOWER\(email\)/.test(sql)) return null; // cadastro: e-mail livre
        return /FROM usuarios/.test(sql) ? (usuario ? { ...usuario } : null) : null;
    },
    dbAll: async () => [],
    dbRun: async (sql, params) => {
        chamadas.push({ via: 'dbRun', sql: sql.replace(/\s+/g, ' ').trim(), params });
        return { changes: 1 };
    },
});
stub('services/SecurityLogger', new Proxy({}, { get: () => async () => {} }));
const bl = { revokeAllForUser: async () => ({ expiresAt: '2099-01-01T00:00:00Z' }) };
stub('services/JWTBlacklistService', new Proxy(bl, { get: (t, k) => (k in t ? t[k] : async () => false) }));
stub('services/TenantService', {
    DEFAULT_TENANT_ID: 'default',
    getUserTenants: async () => [],
    userHasAccessTo: async () => ({ hasAccess: true }),
    getTenantBySlug: async () => null,
    createTenant: async () => { if (criarEmpresaFalha) throw new Error('falha ao criar empresa'); return { id: 't1', slug: 's', nome: 'n', plano: 'trial' }; },
});

const { signAccessToken, signRefreshToken } = load('middleware/authJWT');
const acesso = (userId) => ({ Authorization: 'Bearer ' + signAccessToken({ userId, username: userId, email: userId + '@x.com', role: 'admin', name: 'T', clientId: null, tenantId: 'default', tenantRole: 'legacy-default' }) });
const achar = (via, re) => chamadas.filter((c) => c.via === via && re.test(c.sql));

test('refresh consulta o usuario DONO do refresh token', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    chamadas.length = 0;
    usuario = { id: 'usr_r', username: 'r', email: 'r@x.com', name: 'R', role: 'admin', client_id: null, token_version: 3, ativo: 1 };
    const r = await app.post('/api/auth/refresh', { refreshToken: signRefreshToken({ userId: 'usr_r', tokenVersion: 3 }) }, { 'X-Forwarded-For': '10.0.0.1' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.accessToken);
    const c = achar('dbGet', /token_version, ativo FROM usuarios/);
    assert.equal(c.length, 1);
    assert.deepEqual(c[0].params, ['usr_r']);
});

test('troca de senha do primeiro acesso le e grava o MESMO usuario do changeToken', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    chamadas.length = 0;
    usuario = { id: 'usr_t', name: 'Maria', email: 'maria@renostter.com', username: 'maria@renostter.com', role: 'admin', ativo: 1, must_change_password: 1, password: bcrypt.hashSync('12345678', 4) };
    const H = { 'X-Forwarded-For': '10.0.0.2' };
    let r = await app.post('/api/auth/login', { email: usuario.email, password: '12345678' }, H);
    assert.ok(r.body.changeToken, JSON.stringify(r.body));
    chamadas.length = 0;
    r = await app.post('/api/auth/set-password', { changeToken: r.body.changeToken, newPassword: 'Renostter@2026' }, H);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const busca = achar('dbGet', /^SELECT \* FROM usuarios WHERE id = \? LIMIT 1$/);
    assert.equal(busca.length, 1);
    assert.deepEqual(busca[0].params, ['usr_t']);
    const grava = achar('dbRun', /^UPDATE usuarios SET password = \?, must_change_password = 0/);
    assert.equal(grava.length, 1);
    assert.equal(grava[0].params[1], 'usr_t');
    assert.match(grava[0].params[0], /^\$2[aby]\$/, 'grava o hash novo, nao a senha antiga');
    assert.notEqual(grava[0].params[0], usuario.password);
});

test('logout-all gira a versao do token do usuario logado', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    chamadas.length = 0;
    const r = await app.post('/api/auth/logout-all', {}, acesso('usr_l'));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const c = achar('dbRun', /SET token_version = COALESCE\(token_version, 0\) \+ 1 WHERE id = \?/);
    assert.equal(c.length, 1);
    assert.deepEqual(c[0].params, ['usr_l']);
});

test('trocar de empresa consulta o usuario logado', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    chamadas.length = 0;
    usuario = { id: 'usr_s', username: 's', email: 's@x.com', name: 'S', role: 'admin', client_id: null };
    const r = await app.post('/api/auth/switch-tenant', { tenantId: 'ten_x' }, acesso('usr_s'));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.tenantId, 'ten_x');
    const c = achar('dbGet', /^SELECT id, username, email, name, role, client_id FROM usuarios WHERE id = \?$/);
    assert.equal(c.length, 1);
    assert.deepEqual(c[0].params, ['usr_s']);
});

test('cadastro desfaz o usuario criado quando a empresa nao pode ser criada', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    chamadas.length = 0;
    criarEmpresaFalha = true;
    t.after(() => { criarEmpresaFalha = false; });
    const r = await app.post('/api/auth/signup', { nome: 'Ana Teste', email: 'ana@nova.com', password: 'Renostter@2026x', empresa: 'Empresa Nova' }, { 'X-Forwarded-For': '10.0.0.3' });
    assert.equal(r.status, 500, JSON.stringify(r.body));
    const criou = achar('dbRun', /^INSERT INTO usuarios/);
    const apagou = achar('dbRun', /^DELETE FROM usuarios WHERE id = \?$/);
    assert.equal(criou.length, 1);
    assert.equal(apagou.length, 1);
    assert.deepEqual(apagou[0].params, [criou[0].params[0]], 'apaga o mesmo id que acabou de criar');
});
