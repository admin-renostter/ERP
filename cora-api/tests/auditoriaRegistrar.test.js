'use strict';
// Servico unico de escrita da auditoria (Fase 1.1): auditoria.registrar().
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const A = require('../services/auditoria');
const { disponivel, prepararBanco } = require('./_pg');

const fake = () => {
    const chamadas = [];
    return { chamadas, dbRun: async (sql, p) => { chamadas.push({ sql, p }); return {}; } };
};

test('registrar: monta o INSERT com as colunas de sempre e os parametros na ordem de sempre', async () => {
    const db = fake();
    const ok = await A.registrar(db, {
        usuarioId: 'u1', usuarioNome: 'Ana', acao: 'LOGIN', entidade: 'auth', entidadeId: 'u1',
        detalhes: { method: 'jwt', tenantId: 't1' }, ip: '1.2.3.4',
    });
    assert.equal(ok, true);
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].sql,
        'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)');
    assert.deepEqual(db.chamadas[0].p, ['u1', 'Ana', 'LOGIN', 'auth', 'u1', '{"method":"jwt","tenantId":"t1"}', '1.2.3.4']);
    assert.equal(db.chamadas[0].p[2], 'LOGIN', 'testes antigos leem p[2] como a acao');
});

test('registrar: o que faltar vai como NULL e detalhes em texto passa como esta', async () => {
    const db = fake();
    await A.registrar(db, { acao: 'X' });
    assert.deepEqual(db.chamadas[0].p, [null, null, 'X', null, null, null, null]);
    await A.registrar(db, { acao: 'Y', detalhes: '{"ja":"texto"}' });
    assert.equal(db.chamadas[1].p[5], '{"ja":"texto"}');
});

test('registrar: detalhesCompleto e criadoEm entram como colunas extras, nessa ordem', async () => {
    const db = fake();
    await A.registrar(db, { acao: 'Z', detalhesCompleto: { a: 1 }, criadoEm: '2026-12-01 10:00:00' });
    const { sql, p } = db.chamadas[0];
    assert.match(sql, /\(user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address, detalhes_json_full, created_at\) VALUES \((\?, ){8}\?\)$/);
    assert.equal(p[7], '{"a":1}');
    assert.equal(p[8], '2026-12-01 10:00:00');
});

test('registrar: falha do banco nao derruba quem chamou (aviso no log, retorno false)', async () => {
    const avisos = [];
    const original = console.warn;
    console.warn = (...a) => avisos.push(a.join(' '));
    try {
        const ok = await A.registrar({ dbRun: async () => { throw new Error('banco fora'); } }, { acao: 'LOGIN' });
        assert.equal(ok, false);
    } finally { console.warn = original; }
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /falha ao registrar "LOGIN": banco fora/);
});

test('registrar: { estrito: true } repassa o erro do banco', async () => {
    await assert.rejects(
        A.registrar({ dbRun: async () => { throw new Error('banco fora'); } }, { acao: 'LOGOUT_ALL' }, { estrito: true }),
        /banco fora/);
});

test('registrar: sem acao e erro de quem programou, mesmo em modo silencioso, e nada vai ao banco', async () => {
    const db = fake();
    await assert.rejects(A.registrar(db, { usuarioId: 'u1' }), TypeError);
    assert.equal(db.chamadas.length, 0);
});

// O login ja gravou em colunas que nao existem (usuario_id, ip...). Aqui as colunas do servico
// sao conferidas com a definicao real da tabela, nos dois bancos.
function colunasDaTabela(arquivo) {
    const src = fs.readFileSync(path.join(__dirname, '..', arquivo), 'utf8');
    const m = src.match(/CREATE TABLE IF NOT EXISTS logs_auditoria \(([\s\S]*?)\n\s*\)/);
    assert.ok(m, `tabela logs_auditoria nao encontrada em ${arquivo}`);
    return m[1].split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((c) => /^[a-z_]+$/.test(c));
}

test('as colunas que o registrar grava existem em logs_auditoria (PostgreSQL e SQLite)', () => {
    assert.ok(A.COLUNAS_INSERT.length >= 9);
    for (const arquivo of ['schema-postgres.sql', 'db/sqliteSchema.js']) {
        const reais = colunasDaTabela(arquivo);
        for (const c of A.COLUNAS_INSERT) assert.ok(reais.includes(c), `${arquivo}: coluna "${c}" nao existe`);
    }
});

// ---- contra um PostgreSQL de verdade (so roda quando TEST_DATABASE_URL existe, como na CI) ------
const T = disponivel ? test : test.skip;
let banco, db;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
});
after(async () => { if (banco) await banco.descartar(); });

T('registrar grava de verdade no PostgreSQL, com detalhes em JSONB e created_at opcional', async () => {
    await A.registrar(db, {
        usuarioId: 'u_pg', usuarioNome: 'Ana', acao: 'TESTE_REGISTRAR', entidade: 'auth', entidadeId: 'u_pg',
        detalhes: { method: 'jwt', n: 1 }, ip: '9.9.9.9',
    }, { estrito: true });
    const r = await db.dbGet(`SELECT user_id, user_name, entidade, entidade_id, CAST(detalhes_json AS TEXT) AS d, ip_address, created_at FROM logs_auditoria WHERE acao = 'TESTE_REGISTRAR'`);
    assert.equal(r.user_id, 'u_pg');
    assert.equal(r.entidade, 'auth');
    assert.equal(r.ip_address, '9.9.9.9');
    assert.deepEqual(JSON.parse(r.d), { method: 'jwt', n: 1 });
    assert.ok(r.created_at, 'created_at preenchido pelo padrao do banco');

    await A.registrar(db, { acao: 'TESTE_DATA', criadoEm: '2026-12-01 10:00:00', detalhesCompleto: { completo: true } }, { estrito: true });
    const d = await db.dbGet(`SELECT CAST(created_at AS TEXT) AS c, CAST(detalhes_json_full AS TEXT) AS f FROM logs_auditoria WHERE acao = 'TESTE_DATA'`);
    assert.match(d.c, /^2026-12-01 10:00:00/);
    assert.deepEqual(JSON.parse(d.f), { completo: true });
});
