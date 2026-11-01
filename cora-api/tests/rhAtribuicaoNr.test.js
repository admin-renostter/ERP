// RH Fase 4 — aviso de NR vencida ao atribuir chamado (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, app, db, tk;
const dia = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['n_adm', 'admin'], ['n_t1', 'tech'], ['n_t2', 'tech'], ['n_fin', 'financeiro']]);
    await db.dbRun(`INSERT INTO rh_colaboradores (id, nome, tipo_contrato, situacao, usuario_id) VALUES ('col_n1', 'T1', 'CLT', 'ativo', 'n_t1'), ('col_n2', 'T2', 'CLT', 'ativo', 'n_t2')`);
    await db.dbRun(`INSERT INTO rh_certificacoes (id, colaborador_id, tipo, valida_ate) VALUES
        ('cer_n1', 'col_n1', 'NR35', ?), ('cer_n2', 'col_n1', 'ASO', ?), ('cer_n3', 'col_n2', 'NR10', ?)`, [dia(-10), dia(-10), dia(100)]);
    app = await startRhApp();
    tk = { adm: app.token('n_adm', 'admin'), fin: app.token('n_fin', 'financeiro') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('lista só NR-10/NR-35 vencidas', async () => {
    let r = await app.call('GET', '/api/rh/tecnicos/n_t1/nr-vencidas', { tk: tk.adm });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data.vencidas.map((v) => v.tipo), ['NR35']);
    r = await app.call('GET', '/api/rh/tecnicos/n_t2/nr-vencidas', { tk: tk.adm });
    assert.deepEqual(r.body.data.vencidas, []);
    r = await app.call('GET', '/api/rh/tecnicos/sem_ficha/nr-vencidas', { tk: tk.adm });
    assert.deepEqual(r.body.data.vencidas, []);
    r = await app.call('GET', '/api/rh/tecnicos/n_t1/nr-vencidas', { tk: tk.fin });
    assert.equal(r.status, 403);
});

T('justificativa obrigatória e auditada', async () => {
    let r = await app.call('POST', '/api/rh/atribuicoes-nr-vencida', { tk: tk.adm, body: { chamado_id: 'ch_1', tecnico_id: 'n_t1', justificativa: 'curta' } });
    assert.equal(r.status, 400);
    r = await app.call('POST', '/api/rh/atribuicoes-nr-vencida', { tk: tk.adm, body: { chamado_id: 'ch_1', tecnico_id: 'n_t1', justificativa: 'Atendimento urgente no térreo, sem altura' } });
    assert.equal(r.status, 201);
    const log = await db.dbGet(`SELECT user_id, entidade_id, detalhes_json FROM logs_auditoria WHERE acao = 'RH_ATRIBUICAO_COM_NR_VENCIDA'`);
    assert.equal(log.user_id, 'n_adm');
    const det = typeof log.detalhes_json === 'string' ? JSON.parse(log.detalhes_json) : log.detalhes_json;
    assert.deepEqual(det.tipos, ['NR35']);
    assert.equal(det.tecnico, 'n_t1');
    assert.equal(log.entidade_id, 'ch_1');
});
