'use strict';
// PR 4.23: routes/tenants.js sai do database.js. A unica consulta que ainda estava na rota (convites pendentes)
// foi para TenantService.convitesPendentes. Com o database.js trancado, qualquer uso direto derruba o teste.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub } = require('./_stubs');

const trancado = () => { throw new Error('database.js nao deveria ser usado pela rota'); };
stub('database', { dbGet: trancado, dbAll: trancado, dbRun: trancado });
stub('middleware/authJWT', new Proxy({}, {
    get: (_, nome) => (nome === 'then' ? undefined : () => (req, res, next) => next()),
}));

const Provedor = require('../db/provedor');
const TenantService = require('../services/TenantService');

const limpa = (s) => String(s).replace(/\s+/g, ' ').trim();
function bancoFalso(resp = {}) {
    const chamadas = [];
    const f = (tipo) => async (sql, params = []) => {
        chamadas.push({ tipo, sql: limpa(sql), params });
        const r = resp[tipo];
        return typeof r === 'function' ? r(limpa(sql), params) : r;
    };
    return { chamadas, dbGet: f('get'), dbAll: f('all'), dbRun: f('run') };
}
afterEach(() => Provedor.restaurarBanco());

let srv, base;
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const u = req.headers['x-user'];
        if (u) req.auditInfo = { userId: u, role: req.headers['x-role'] || 'admin' };
        next();
    });
    app.use('/api/tenants', require('../routes/tenants'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));

const convites = (id, cab) => fetch(`${base}/api/tenants/${id}/invites`, { headers: cab }).then(async (r) => ({ status: r.status, body: await r.json() }));
const LINHAS = [
    { id: 'inv_2', tenant_id: 't1', email: 'novo@x.com', role: 'user', expira_em: '2026-02-01', aceito_em: null, convidado_por: 'u1', created_at: '2026-01-02' },
    { id: 'inv_1', tenant_id: 't1', email: 'velho@x.com', role: 'admin', expira_em: '2026-02-01', aceito_em: null, convidado_por: 'u1', created_at: '2026-01-01' },
];

test('a rota de tenants nao importa o database.js, nao tem SQL e usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes/tenants.js'), 'utf8');
    assert.ok(!/require\(['"]\.\.\/database['"]\)/.test(src), 'ainda importa o database.js');
    assert.ok(!/\b(SELECT |INSERT INTO|UPDATE \w+ SET|DELETE FROM)/.test(src), 'ainda tem SQL');
    assert.ok(!/\b(dbGet|dbAll|dbRun)\(/.test(src), 'ainda chama o banco direto');
    assert.ok(/TenantService\.convitesPendentes\(/.test(src), 'nao usa o servico');
});

test('TenantService.convitesPendentes: so os nao aceitos do tenant, dos mais novos para os mais antigos', async () => {
    const banco = bancoFalso({ all: LINHAS });
    Provedor.definirBanco(banco);
    assert.deepEqual(await TenantService.convitesPendentes('t1'), LINHAS);
    const [c] = banco.chamadas;
    assert.equal(c.tipo, 'all');
    assert.equal(c.sql, 'SELECT id, tenant_id, email, role, expira_em, aceito_em, convidado_por, created_at FROM tenant_invites WHERE tenant_id = ? AND aceito_em IS NULL ORDER BY created_at DESC');
    assert.deepEqual(c.params, ['t1']);
});

test('convites: superadmin lista os convites pendentes de qualquer tenant', async () => {
    const banco = bancoFalso({ all: LINHAS });
    Provedor.definirBanco(banco);
    const r = await convites('t1', { 'x-user': 'sup', 'x-role': 'superadmin' });
    assert.equal(r.status, 200);
    assert.equal(r.body.success, true);
    assert.equal(r.body.total, 2);
    assert.deepEqual(r.body.data.map((i) => i.id), ['inv_2', 'inv_1']);
    assert.equal(banco.chamadas.length, 1, 'superadmin nao precisa de vinculo ao tenant');
    assert.deepEqual(banco.chamadas[0].params, ['t1']);
});

test('convites: owner ou admin do tenant lista; o vinculo e conferido no tenant da URL', async () => {
    for (const role of ['owner', 'admin']) {
        const banco = bancoFalso({
            get: { role, ativo: 1 },
            all: LINHAS,
        });
        Provedor.definirBanco(banco);
        const r = await convites('t1', { 'x-user': 'u9', 'x-role': 'admin' });
        assert.equal(r.status, 200, role);
        const vinculo = banco.chamadas.find((c) => /FROM tenant_users/.test(c.sql));
        assert.deepEqual(vinculo.params, ['t1', 'u9'], 'busca o vinculo do usuario do login com o tenant da URL');
        assert.equal(banco.chamadas.filter((c) => /FROM tenant_invites/.test(c.sql)).length, 1);
        Provedor.restaurarBanco();
    }
});

test('convites: quem nao tem vinculo ativo com o tenant recebe 403 e os convites nao sao lidos', async () => {
    for (const vinculo of [undefined, { role: 'owner', ativo: 0 }]) {
        const banco = bancoFalso({ get: vinculo, all: LINHAS });
        Provedor.definirBanco(banco);
        const r = await convites('t1', { 'x-user': 'u9', 'x-role': 'admin' });
        assert.equal(r.status, 403);
        assert.equal(r.body.code, 'TENANT_FORBIDDEN');
        assert.equal(banco.chamadas.filter((c) => /FROM tenant_invites/.test(c.sql)).length, 0);
        Provedor.restaurarBanco();
    }
});

test('convites: usuario comum do tenant (nem owner nem admin) recebe 403 TENANT_ROLE_REQUIRED', async () => {
    const banco = bancoFalso({ get: { role: 'user', ativo: 1 }, all: LINHAS });
    Provedor.definirBanco(banco);
    const r = await convites('t1', { 'x-user': 'u9', 'x-role': 'admin' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'TENANT_ROLE_REQUIRED');
    assert.equal(banco.chamadas.filter((c) => /FROM tenant_invites/.test(c.sql)).length, 0);
});

test('convites: falha ao ler os convites vira erro do servidor, nao um 200 vazio', async () => {
    Provedor.definirBanco(bancoFalso({ all: () => { throw new Error('banco fora'); } }));
    const log = console.error;
    console.error = () => {};
    try {
        const r = await fetch(`${base}/api/tenants/t1/invites`, { headers: { 'x-user': 'sup', 'x-role': 'superadmin' } });
        assert.ok(r.status >= 500, 'status ' + r.status);
    } finally { console.error = log; }
});
