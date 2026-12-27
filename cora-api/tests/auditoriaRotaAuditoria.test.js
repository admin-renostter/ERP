'use strict';
// A rota /api/auditoria passa a gravar a exportacao pelo servico unico (Fase 1.1, area da propria
// auditoria): "quem exportou o registro" fica registrado, com o mesmo SQL e a mesma ordem de
// parametros do servico. Falha ao auditar nao derruba a exportacao (o CSV sai mesmo assim).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const auditorias = [];
let falhaAuditoria = false;
const LINHAS = [
    { id: 2, user_id: 'u2', user_name: 'Bia', acao: 'login', entidade: 'usuario', entidade_id: 'u2', detalhes_json: '{}', ip_address: '1.1.1.1', created_at: '2026-12-02 10:00:00' },
    { id: 1, user_id: 'u1', user_name: 'Ana', acao: 'login', entidade: 'usuario', entidade_id: 'u1', detalhes_json: '{}', ip_address: '1.1.1.1', created_at: '2026-12-01 10:00:00' },
];
stub('database', {
    dbGet: async () => null,
    dbAll: async () => LINHAS,
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            if (falhaAuditoria) throw new Error('banco fora');
            auditorias.push({ sql, p });
            return {};
        }
        return { changes: 1 };
    },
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
    // no sistema real o authMiddleware preenche req.auditInfo; aqui o teste escolhe quem esta logado
    app.use((req, res, next) => { req.auditInfo = quem; next(); });
    app.use('/api/auditoria', load('routes/auditoria'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));

const exportar = (query = '') => fetch(`${base}/api/auditoria/exportar.csv${query}`);

test('exportar grava um evento no servico unico, com quem exportou e os filtros usados', async () => {
    auditorias.length = 0;
    quem = { userId: 'adm1', userName: 'Renostter Admin', role: 'admin' };
    const r = await exportar('?acao=login&por_pagina=10');
    assert.equal(r.status, 200);
    assert.equal(auditorias.length, 1);
    const { sql, p } = auditorias[0];
    assert.equal(sql, SQL_DO_SERVICO);
    assert.deepEqual(p.slice(0, 5), ['adm1', 'Renostter Admin', 'auditoria_exportada', 'auditoria', null]);
    assert.equal(p[6], null, 'ip_address segue sem preencher: o IP vai dentro do detalhe, como antes');
    const d = JSON.parse(p[5]);
    assert.deepEqual(d.filtros, { acao: 'login', por_pagina: '10' });
    assert.equal(d.linhas, 2);
    assert.equal(d.cortado, false);
    assert.equal(typeof d.ip, 'string');
});

test('o CSV sai com os dados mesmo quando quem exporta nao tem nome', async () => {
    auditorias.length = 0;
    quem = { userId: 'adm2', role: 'superadmin' };
    const r = await exportar();
    assert.equal(r.status, 200);
    const bytes = Buffer.from(await r.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'CSV segue com BOM (o text() do fetch o descartaria)');
    assert.ok(bytes.toString('utf8').replace(/^\uFEFF/, '').startsWith('data,usuario'));
    assert.equal(auditorias[0].p[0], 'adm2');
    assert.equal(auditorias[0].p[1], '', 'sem nome: texto vazio, nunca NULL');
});

test('falha ao gravar a auditoria nao derruba a exportacao', async () => {
    auditorias.length = 0;
    quem = { userId: 'adm1', userName: 'Renostter Admin', role: 'admin' };
    falhaAuditoria = true;
    try {
        const r = await calar(() => exportar());
        assert.equal(r.status, 200);
        assert.ok((await r.text()).includes('Ana'));
    } finally { falhaAuditoria = false; }
    assert.equal(auditorias.length, 0);
});

test('quem nao e admin nao exporta e nada e gravado', async () => {
    auditorias.length = 0;
    quem = { userId: 'tec1', userName: 'Tecnico', role: 'tech' };
    const r = await exportar();
    assert.equal(r.status, 403);
    assert.equal(auditorias.length, 0);
});

test('a rota nao tem mais o INSERT proprio', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'auditoria.js'), 'utf8');
    assert.ok(!/INSERT INTO logs_auditoria/i.test(src), 'routes/auditoria.js ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'routes/auditoria.js nao usa Auditoria.registrar');
});
