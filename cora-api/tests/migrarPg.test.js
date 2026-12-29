'use strict';
// Fase 5.2 contra um PostgreSQL de verdade (so roda quando TEST_DATABASE_URL existe, como na CI).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
const silencioso = { log() {} };
let banco, db;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
});
after(async () => { if (banco) await banco.descartar(); });

const colunasDe = async (tabela) => (await db.dbAll('SELECT column_name FROM information_schema.columns WHERE table_name = ?', [tabela])).map((r) => r.column_name);

T('migrar no Postgres: cria schema_migrations, aplica a 001 e a segunda rodada nao aplica nada', async () => {
    const { migrar, listar } = require('../db/migrar');
    assert.equal(await migrar(db, { log: silencioso }), listar().length);
    assert.equal(await migrar(db, { log: silencioso }), 0);
    const versoes = (await db.dbAll('SELECT versao FROM schema_migrations ORDER BY versao')).map((r) => r.versao);
    assert.deepEqual(versoes, listar().map((m) => m.versao));
    const cols = await colunasDe('usuarios');
    for (const c of ['name', 'ativo', 'created_at', 'updated_at']) assert.ok(cols.includes(c), `usuarios.${c} nao existe`);
});

T('migrar no Postgres: migracao com erro desfaz tudo e nao registra a versao', async () => {
    const { migrar } = require('../db/migrar');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migr-pg-'));
    fs.writeFileSync(path.join(dir, '900-ruim.sql'),
        'ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS coluna_de_teste_900 TEXT;\nSELECT * FROM tabela_que_nao_existe_900;');
    await assert.rejects(migrar(db, { pasta: dir, log: silencioso }), /tabela_que_nao_existe_900/);
    assert.ok(!(await colunasDe('usuarios')).includes('coluna_de_teste_900'), 'o ALTER da migracao que falhou nao foi desfeito');
    const registro = await db.dbGet("SELECT versao FROM schema_migrations WHERE versao = '900'");
    assert.equal(registro, undefined);
});

T('transacao: dbExec roda varios comandos de uma vez e o ROLLBACK desfaz', async () => {
    await assert.rejects(db.transacao(async (tx) => {
        await tx.dbExec('CREATE TABLE IF NOT EXISTS tmp_exec_52 (id INT); INSERT INTO tmp_exec_52 VALUES (1);');
        throw new Error('desfaz');
    }), /desfaz/);
    const existe = await db.dbGet("SELECT to_regclass('public.tmp_exec_52') AS t");
    assert.equal(existe.t, null);
});
