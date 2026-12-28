'use strict';
// PR 4.17: o SQL dos chamados do CRM, que saiu de routes/crm.js, roda em PostgreSQL de verdade.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Dados;
const ids = (linhas) => linhas.map((l) => l.id);
const objeto = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const novo = (extra = {}) => ({ numero: null, cliente_id: 'chd_cli', tecnico_id: undefined, titulo: 'Chamado', descricao: undefined,
    categoria: undefined, prioridade: undefined, status: undefined, dados_json: undefined, ...extra });

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Dados = require('../services/chamados/chamadosDados');
    await db.dbRun(`INSERT INTO clientes (id, nome) VALUES ('chd_cli', 'Cliente do chamado')`);
});
after(async () => { if (banco) await banco.descartar(); });

T('PG chamados: inserir grava as colunas e os padroes, e buscar devolve a linha', async () => {
    await Dados.inserir(db, { id: 'chd_1', tenantId: 'tp1', c: novo({ numero: '77', titulo: 'Ar sem gelar', dados_json: '{"sla":4}' }) });
    const l = await Dados.buscar(db, 'chd_1');
    assert.equal(l.numero, '77');
    assert.equal(l.cliente_id, 'chd_cli');
    assert.equal(l.titulo, 'Ar sem gelar');
    assert.equal(l.descricao, '');
    assert.equal(l.categoria, 'Manutenção Corretiva');
    assert.equal(l.prioridade, 'Média');
    assert.equal(l.status, 'Aberto');
    assert.equal(l.tenant_id, 'tp1');
    assert.deepEqual(objeto(l.dados_json), { sla: 4 });
});

T('PG chamados: doTenant e resumoNoTenant respeitam o tenant', async () => {
    assert.equal((await Dados.doTenant(db, 'chd_1', 'tp1')).id, 'chd_1');
    assert.equal(await Dados.doTenant(db, 'chd_1', 'tp2'), undefined, 'chamado de outro tenant nao aparece');
    assert.deepEqual(await Dados.resumoNoTenant(db, 'chd_1', 'tp1'), { id: 'chd_1', titulo: 'Ar sem gelar' });
    assert.equal(await Dados.resumoNoTenant(db, 'chd_1', 'tp2'), undefined);
});

T('PG chamados: listarDoTenant traz so o tenant, do mais novo ao mais antigo, e esconde os excluidos', async () => {
    await Dados.inserir(db, { id: 'chd_2', tenantId: 'tp1', c: novo({ titulo: 'Segundo' }) });
    await Dados.inserir(db, { id: 'chd_3', tenantId: 'tp1', c: novo({ titulo: 'Terceiro' }) });
    await Dados.inserir(db, { id: 'chd_4', tenantId: 'tp2', c: novo({ titulo: 'Outro tenant' }) });
    await db.dbRun(`UPDATE chamados SET data_abertura = '2026-01-01 10:00:00' WHERE id = 'chd_1'`);
    await db.dbRun(`UPDATE chamados SET data_abertura = '2026-03-01 10:00:00' WHERE id = 'chd_2'`);
    await db.dbRun(`UPDATE chamados SET data_abertura = '2026-02-01 10:00:00' WHERE id = 'chd_3'`);
    assert.deepEqual(ids(await Dados.listarDoTenant(db, 'tp1')), ['chd_2', 'chd_3', 'chd_1']);
    assert.deepEqual(ids(await Dados.listarDoTenant(db, 'tp2')), ['chd_4']);
});

T('PG chamados: atualizar troca so as colunas pedidas, incluindo as da garantia', async () => {
    const n = await Dados.atualizar(db, 'chd_1', { status: 'Resolvido', data_conclusao: '2026-12-28T10:00:00.000Z',
        data_garantia_fim: '2027-01-27T10:00:00.000Z', dias_garantia: 30 });
    assert.equal(n, 4);
    const l = await Dados.buscar(db, 'chd_1');
    assert.equal(l.status, 'Resolvido');
    assert.equal(Number(l.dias_garantia), 30);
    assert.ok(l.data_conclusao && l.data_garantia_fim);
    assert.ok(new Date(l.data_garantia_fim) > new Date(l.data_conclusao));
    assert.equal(l.titulo, 'Ar sem gelar', 'o que nao foi pedido nao muda');
    assert.ok(l.updated_at, 'updated_at preenchido');
});

T('PG chamados: atualizar com null tira o tecnico', async () => {
    await Dados.atualizar(db, 'chd_2', { tecnico_id: null });
    assert.equal((await Dados.buscar(db, 'chd_2')).tecnico_id, null);
});

T('PG chamados: marcarExcluido esconde da lista mas mantem a linha', async () => {
    await Dados.marcarExcluido(db, 'chd_3');
    assert.deepEqual(ids(await Dados.listarDoTenant(db, 'tp1')), ['chd_2', 'chd_1']);
    const l = await Dados.buscar(db, 'chd_3');
    assert.equal(l.titulo, 'Terceiro', 'a linha continua no banco');
    assert.equal(Number(l.deleted), 1);
});
