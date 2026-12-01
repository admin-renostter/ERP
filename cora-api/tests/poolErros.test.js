// Consulta que falha não pode ocupar vaga do pool para sempre (o Proxy de db/postgres.js
// repassava pool.query sem o "this" do pool real e o pg-pool não conseguia descartar a conexão).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db;

before(async () => {
    if (!disponivel) return;
    process.env.PG_POOL_MAX = '3';
    banco = await prepararBanco();
    db = require('../db/postgres');
});
after(async () => { if (banco) await banco.descartar(); });

T('20 consultas com erro seguidas não esgotam o pool (máx. 3 conexões)', async () => {
    for (let i = 0; i < 20; i++) {
        await assert.rejects(db.dbGet('SELECT * FROM tabela_que_nao_existe'));
        await assert.rejects(db.dbRun('INSERT INTO usuarios (id) VALUES (NULL)'));
    }
    const t0 = Date.now();
    const r = await db.dbGet('SELECT 1 AS ok');
    assert.equal(r.ok, 1);
    assert.ok(Date.now() - t0 < 2000, `pool demorou ${Date.now() - t0} ms (conexões presas)`);
    const real = db.pool;
    assert.ok(real.totalCount <= 3, `totalCount=${real.totalCount}`);
});
