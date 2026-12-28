'use strict';
// PR 4.15b: a listagem de contratos filtra em PostgreSQL de verdade. A consulta faz JOIN com `clientes`, que no
// Postgres tambem tem a coluna `status` (db/ensureSchema.js): o filtro sem prefixo era recusado por coluna ambigua.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, dados, Dados;
const ids = (linhas) => linhas.map((l) => l.id).sort();

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Dados = require('../services/contratos/contratosDados');
    // Sem o filtro por empresa: o que se prova aqui e o SQL do filtro, nao o isolamento entre empresas.
    dados = { dbAllTenant: (sql, params) => db.dbAll(sql, params) };
    await db.dbRun(`INSERT INTO clientes (id, nome) VALUES ('cli_pg1', 'Cliente Um'), ('cli_pg2', 'Cliente Dois')`);
    await db.dbRun(
        `INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, status, data_inicio, data_fim, valor_mensal) VALUES
            ('CT-PG-1', 'cli_pg1', 'A', 'pmoc',       'Ativo',     '2026-01-01', '2026-12-31', 1000),
            ('CT-PG-2', 'cli_pg1', 'B', 'instalacao', 'Cancelado', '2025-01-01', '2025-12-31',  500),
            ('CT-PG-3', 'cli_pg2', 'C', 'pmoc',       'Ativo',     '2026-03-01', '2027-02-28',  800)`);
});
after(async () => { if (banco) await banco.descartar(); });

T('PG: o filtro sem prefixo e recusado por coluna ambigua (o motivo da correcao)', async () => {
    const linhas = await db.dbAll(`SELECT cl.status FROM clientes cl LIMIT 1`);
    assert.equal(linhas[0].status, 'ativo', 'o banco tem clientes.status, como em producao');
    await assert.rejects(
        db.dbAll(`SELECT c.* FROM contratos c LEFT JOIN clientes cl ON cl.id = c.cliente_id WHERE status = ?`, ['Ativo']),
        (e) => /ambig/i.test(e.message),
    );
});

T('PG: filtra por status do contrato, nunca pelo status do cliente', async () => {
    assert.deepEqual(ids(await Dados.listar(dados, { status: 'Ativo' })), ['CT-PG-1', 'CT-PG-3']);
    assert.deepEqual(ids(await Dados.listar(dados, { status: 'Cancelado' })), ['CT-PG-2']);
    assert.deepEqual(await Dados.listar(dados, { status: 'ativo' }), [], 'o status do cliente (ativo) nao entra no filtro');
});

T('PG: todos os filtros juntos rodam e se combinam', async () => {
    const r = await Dados.listar(dados, { cliente_id: 'cli_pg1', status: 'Ativo', tipo: 'pmoc', dataInicio: '2026-01-01', dataFim: '2026-12-31' });
    assert.deepEqual(ids(r), ['CT-PG-1']);
    assert.equal(r[0].cliente_nome, 'Cliente Um');
});

T('PG: cada filtro sozinho', async () => {
    assert.deepEqual(ids(await Dados.listar(dados, { cliente_id: 'cli_pg2' })), ['CT-PG-3']);
    assert.deepEqual(ids(await Dados.listar(dados, { tipo: 'instalacao' })), ['CT-PG-2']);
    assert.deepEqual(ids(await Dados.listar(dados, { dataInicio: '2026-01-01' })), ['CT-PG-1', 'CT-PG-3']);
    assert.deepEqual(ids(await Dados.listar(dados, { dataFim: '2025-12-31' })), ['CT-PG-2']);
});

T('PG: sem filtro lista todos com o nome do cliente, e a pagina respeita limit e offset', async () => {
    const todos = await Dados.listar(dados, {});
    assert.deepEqual(ids(todos), ['CT-PG-1', 'CT-PG-2', 'CT-PG-3']);
    assert.ok(todos.every((l) => l.cliente_nome), 'todo contrato traz o cliente');
    assert.equal((await Dados.listar(dados, { limit: '1', offset: '1' })).length, 1);
    assert.equal((await Dados.listar(dados, { limit: '10', offset: '3' })).length, 0);
});
