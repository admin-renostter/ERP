'use strict';
// auth passa a gravar a auditoria pelo servico unico (Fase 1.1). Mesmo SQL e mesma ordem de
// parametros de antes; o que muda e quem escreve. Falha ao auditar nao derruba login nem logout,
// e o logout-all continua devolvendo erro, como sempre.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { stub, startAuthApp } = require('./_stubs');

const ana = { id: 'usr_ana', name: 'Ana', email: 'ana@renostter.com', username: 'ana@renostter.com',
    role: 'admin', ativo: 1, must_change_password: 0, password: bcrypt.hashSync('Correta#2026', 4) };
const auditorias = [];
let falhaAuditoria = false;
stub('database', {
    dbGet: async (sql, p) => (/FROM usuarios/.test(sql) && p && p[0] === ana.email ? { ...ana } : null),
    dbAll: async () => [],
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            if (falhaAuditoria) throw new Error('banco fora');
            auditorias.push({ sql, p });
        }
        return {};
    },
});
stub('services/SecurityLogger', new Proxy({}, { get: () => async () => {} }));

let app, n = 0;
const ipNovo = () => ({ 'X-Forwarded-For': `10.7.0.${++n}` });
before(async () => { app = await startAuthApp(); });
after(async () => { await app.close(); });

const SQL_DE_SEMPRE = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const entrar = (headers = ipNovo()) => app.post('/api/auth/login', { email: ana.email, password: 'Correta#2026' }, headers);
const ultima = (acao) => [...auditorias].reverse().find((a) => a.p[2] === acao);
const comToken = (t, h = ipNovo()) => ({ ...h, Authorization: `Bearer ${t}` });

test('login grava LOGIN com o SQL, a ordem e os valores de sempre', async () => {
    const h = ipNovo();
    const r = await entrar(h);
    assert.equal(r.status, 200);
    const a = ultima('LOGIN');
    assert.ok(a, 'auditoria do login gravada');
    assert.equal(a.sql, SQL_DE_SEMPRE);
    assert.equal(a.p[0], ana.id);
    assert.equal(a.p[1], 'Ana');
    assert.equal(a.p[3], 'auth');
    assert.equal(a.p[4], ana.id);
    assert.equal(JSON.parse(a.p[5]).method, 'jwt');
    assert.equal(a.p[6], h['X-Forwarded-For']);
});

test('login continua funcionando se o banco recusar a auditoria', async () => {
    falhaAuditoria = true;
    const original = console.warn;
    console.warn = () => {};
    try {
        const r = await entrar();
        assert.equal(r.status, 200);
        assert.equal(r.body.success, true);
        assert.ok(r.body.accessToken);
    } finally { falhaAuditoria = false; console.warn = original; }
});

test('logout grava LOGOUT sem nome de usuario e nao falha se a auditoria falhar', async () => {
    const { accessToken } = (await entrar()).body;
    const r = await app.post('/api/auth/logout', {}, comToken(accessToken));
    assert.equal(r.status, 200);
    const a = ultima('LOGOUT');
    assert.ok(a);
    assert.equal(a.p[0], ana.id);
    assert.equal(a.p[1], null, 'logout nunca gravou o nome');
    assert.equal(a.p[3], 'auth');

    const { accessToken: t2 } = (await entrar()).body;
    falhaAuditoria = true;
    const original = console.warn;
    console.warn = () => {};
    try {
        assert.equal((await app.post('/api/auth/logout', {}, comToken(t2))).status, 200);
    } finally { falhaAuditoria = false; console.warn = original; }
});

test('logout-all grava LOGOUT_ALL e, se a auditoria falhar, devolve erro como sempre (modo estrito)', async () => {
    const { accessToken } = (await entrar()).body;
    const ok = await app.post('/api/auth/logout-all', {}, comToken(accessToken));
    assert.equal(ok.status, 200);
    assert.ok(ultima('LOGOUT_ALL'));

    const { accessToken: t2 } = (await entrar()).body;
    falhaAuditoria = true;
    const original = console.error;
    console.error = () => {};
    try {
        const r = await app.post('/api/auth/logout-all', {}, comToken(t2));
        assert.equal(r.status, 500);
        assert.equal(r.body.code, 'LOGOUT_ALL_ERROR');
    } finally { falhaAuditoria = false; console.error = original; }
});

test('auth.js e auth-2fa.js nao tem mais copia do INSERT de auditoria', () => {
    const fs = require('fs');
    const path = require('path');
    for (const f of ['auth.js', 'auth-2fa.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'routes', f), 'utf8');
        assert.doesNotMatch(src, /INSERT INTO logs_auditoria/, f);
        assert.match(src, /Auditoria\.registrar\(/, f);
    }
});
