// RH Fase 1 — tabelas criadas pelo ensureSchema num PostgreSQL real.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco;

before(async () => { if (disponivel) banco = await prepararBanco(); });
after(async () => { if (banco) await banco.descartar(); });

T('ensureSchema cria as tabelas do RH e é idempotente', async () => {
    const { ensureSchema, STATEMENTS } = require('../db/ensureSchema');
    const { dbRun, dbGet } = require('../db/postgres');
    assert.equal(await ensureSchema(dbRun), STATEMENTS.length, '1ª execução sem falhas');
    assert.equal(await ensureSchema(dbRun), STATEMENTS.length, '2ª execução sem falhas');
    for (const t of ['rh_vagas', 'rh_candidatos', 'rh_candidaturas', 'rh_eventos', 'rh_arquivos']) {
        const r = await dbGet('SELECT to_regclass(?) AS t', ['public.' + t]);
        assert.ok(r.t, `tabela ${t} existe`);
    }
});

T('e-mail de candidato é único por empresa', async () => {
    const { dbRun } = require('../db/postgres');
    await dbRun(`INSERT INTO rh_candidatos (id, nome, email) VALUES ('cnd_a', 'Ana', 'ana@x.com')`);
    await assert.rejects(
        dbRun(`INSERT INTO rh_candidatos (id, nome, email) VALUES ('cnd_b', 'Ana 2', 'ana@x.com')`),
        (e) => e.code === '23505'
    );
    await dbRun(`INSERT INTO rh_candidatos (id, tenant_id, nome, email) VALUES ('cnd_c', 'outra', 'Ana', 'ana@x.com')`);
});
