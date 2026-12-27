'use strict';
// A rota /api/colecoes passa a gravar a importacao do navegador pelo servico unico (Fase 1.1, area
// colecoes): mesmo SQL e mesma ordem de parametros do servico. A gravacao continua SEM await, como
// antes: auditar nao atrasa nem derruba a importacao.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const auditorias = [];
let falhaAuditoria = false;
let seguraAuditoria = null; // quando preenchido, a gravacao so termina quando o teste liberar
stub('database', {
    dbGet: async () => null,
    dbAll: async () => [],
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            auditorias.push({ sql, p });
            if (seguraAuditoria) await seguraAuditoria;
            if (falhaAuditoria) throw new Error('banco fora');
            return {};
        }
        return { changes: 1 };
    },
});
const RESULTADO = { importadas: { inventory: 2, suppliers: 1 }, ignoradas: ['clients'] };
const importacoes = [];
stub('services/colecoes', {
    carregar: async () => ({}), contagem: async () => ({}), contratosResumo: async () => ({}), gravarLote: async () => ({}),
    importar: async (db, tenant, usuario, colecoes) => { importacoes.push({ tenant, usuario, colecoes }); return RESULTADO; },
});

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

let srv, base, quem;
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    // no sistema real o authMiddleware preenche req.auditInfo; aqui o teste escolhe quem esta logado
    app.use((req, res, next) => { req.auditInfo = quem; next(); });
    app.use('/api/colecoes', load('routes/colecoes'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));

const importar = (corpo = { colecoes: { inventory: [{ id: 'a' }] } }) => fetch(`${base}/api/colecoes/importar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
});

test('importar grava um evento no servico unico, com tenant, usuario e o resultado', async () => {
    auditorias.length = 0;
    quem = { userId: 'u1', userName: 'Ana', role: 'admin', tenantId: 'tnt_x' };
    const r = await importar();
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).data, RESULTADO);
    assert.equal(auditorias.length, 1);
    const { sql, p } = auditorias[0];
    assert.equal(sql, SQL_DO_SERVICO);
    assert.deepEqual(p.slice(0, 5), ['u1', 'Ana', 'importacao_navegador', 'erp_colecoes', 'tnt_x']);
    assert.deepEqual(JSON.parse(p[5]), RESULTADO);
    assert.equal(p[6], null, 'sem ip_address, como antes');
});

test('sem nome do usuario: texto vazio, nunca NULL', async () => {
    auditorias.length = 0;
    quem = { userId: 'u2', role: 'tech' };
    const r = await importar();
    assert.equal(r.status, 200);
    assert.equal(auditorias[0].p[0], 'u2');
    assert.equal(auditorias[0].p[1], '');
    assert.equal(auditorias[0].p[4], 'tnt_default', 'sem tenant no token, o padrao do sistema');
});

test('falha ao gravar a auditoria nao derruba a importacao', async () => {
    auditorias.length = 0;
    quem = { userId: 'u1', userName: 'Ana', role: 'admin', tenantId: 'tnt_x' };
    falhaAuditoria = true;
    try {
        const r = await calar(async () => { const x = await importar(); await new Promise((ok) => setTimeout(ok, 20)); return x; });
        assert.equal(r.status, 200);
        assert.deepEqual((await r.json()).data, RESULTADO);
    } finally { falhaAuditoria = false; }
    assert.equal(auditorias.length, 1);
});

test('auditoria lenta nao atrasa a resposta (a gravacao nao e aguardada)', async () => {
    auditorias.length = 0;
    quem = { userId: 'u1', userName: 'Ana', role: 'admin', tenantId: 'tnt_x' };
    let libera;
    seguraAuditoria = new Promise((ok) => { libera = ok; });
    try {
        const corrida = await Promise.race([
            importar().then((r) => r.status),
            new Promise((ok) => setTimeout(() => ok('travou'), 1500)),
        ]);
        assert.equal(corrida, 200, 'a resposta ficou presa esperando a auditoria');
    } finally { seguraAuditoria = null; libera(); }
    assert.equal(auditorias.length, 1, 'a auditoria foi disparada mesmo assim');
});

test('quem nao e da equipe nao importa e nada e gravado', async () => {
    auditorias.length = 0;
    importacoes.length = 0;
    quem = { userId: 'c1', userName: 'Cliente', role: 'cliente' };
    const r = await importar();
    assert.equal(r.status, 403);
    assert.equal(auditorias.length, 0);
    assert.equal(importacoes.length, 0);
});

test('a rota nao tem mais o INSERT proprio', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'colecoes.js'), 'utf8');
    assert.ok(!/INSERT INTO logs_auditoria/i.test(src), 'routes/colecoes.js ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'routes/colecoes.js nao usa Auditoria.registrar');
});
