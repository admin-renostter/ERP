// Auditoria do servidor: filtros, paginação, CSV seguro e papéis do 2FA obrigatório.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, A;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    A = require('../services/auditoria');
    await db.dbRun(`CREATE TABLE IF NOT EXISTS logs_auditoria (id SERIAL PRIMARY KEY, user_id TEXT, user_name TEXT, acao TEXT NOT NULL, entidade TEXT, entidade_id TEXT, detalhes_json JSONB, detalhes_json_full JSONB, ip_address TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
    const ins = (u, n, a, e, id, d, quando) => db.dbRun(
        `INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [u, n, a, e, id, d, quando]);
    await ins('u1', 'Ana', 'login', 'usuario', 'u1', '{"ip":"1.1.1.1"}', '2026-12-01 10:00:00');
    await ins('u1', 'Ana', 'contrato_assinado', 'contrato', 'CT-1', '{"ok":true}', '2026-12-10 09:00:00');
    await ins('u2', '=cmd|calc', 'login', 'usuario', 'u2', '{"nota":"a, b"}', '2026-12-15 08:00:00');
});
after(async () => { if (banco) await banco.descartar(); });

T('lista com filtro por ação e período, mais recente primeiro', async () => {
    const todos = await A.listar(db, {});
    assert.equal(todos.total, 3);
    assert.equal(todos.itens[0].user_id, 'u2');
    const logins = await A.listar(db, { acao: 'login' });
    assert.equal(logins.total, 2);
    const dez = await A.listar(db, { de: '2026-12-05', ate: '2026-12-12' });
    assert.equal(dez.total, 1);
    assert.equal(dez.itens[0].acao, 'contrato_assinado');
});

T('busca livre e paginação', async () => {
    assert.equal((await A.listar(db, { busca: 'CT-1' })).total, 1);
    const p = await A.listar(db, { por_pagina: '2', pagina: '2' });
    assert.equal(p.paginas, 2);
    assert.equal(p.itens.length, 1);
});

T('texto de filtro não vira SQL', async () => {
    const r = await A.listar(db, { busca: "'; DROP TABLE logs_auditoria; --" });
    assert.equal(r.total, 0);
    assert.equal((await A.listar(db, {})).total, 3);
});

T('CSV com BOM, aspas escapadas e proteção contra fórmula', async () => {
    const r = await A.exportarCsv(db, { acao: 'login' });
    assert.equal(r.linhas, 2);
    assert.ok(r.csv.startsWith('\uFEFFdata,usuario'));
    assert.ok(r.csv.includes(`"'=cmd|calc"`), 'nome começando com = ganha apóstrofo');
    assert.ok(r.csv.includes('"{""nota"": ""a, b""}"'), 'JSON com vírgula e aspas fica em uma célula só');
});

test('celula protege os quatro prefixos de fórmula', () => {
    const { celula } = require('../services/auditoria');
    for (const p of ['=', '+', '-', '@']) assert.equal(celula(`${p}x`), `"'${p}x"`);
    assert.equal(celula(null), '""');
});

test('2FA obrigatório por padrão para superadmin, admin e financeiro', () => {
    const antes = process.env.TWOFA_OBRIGATORIO_PAPEIS;
    delete process.env.TWOFA_OBRIGATORIO_PAPEIS;
    try {
        const F = require('../services/DoisFatores');
        for (const r of ['superadmin', 'admin', 'financeiro']) assert.equal(F.obrigatorio(r), true, r);
        for (const r of ['tech', 'cliente', 'rh']) assert.equal(F.obrigatorio(r), false, r);
    } finally { if (antes !== undefined) process.env.TWOFA_OBRIGATORIO_PAPEIS = antes; }
});
