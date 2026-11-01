// RH Fase 5 — pedidos do titular, busca de candidatos e retenção (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, app, db, tk;
const dia = (d) => new Date(Date.now() + d * 86400000).toISOString();

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['l_rh', 'rh'], ['l_adm', 'admin'], ['l_sup', 'superadmin'], ['l_tec', 'tech']]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao) VALUES ('vag_l', 'Vaga L', 'd', 'CLT', 'aberta')`);
    await db.dbRun(`INSERT INTO rh_candidatos (id, nome, email, telefone) VALUES ('c_l1', 'Laura Souza', 'laura@x.com', '11999990000'), ('c_l2', 'Marcos Lima', 'marcos@x.com', NULL), ('c_l3', 'Contratado', 'ctr@x.com', NULL)`);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa, etapa_desde) VALUES
        ('d_l1', 'vag_l', 'c_l1', 'triagem', CURRENT_TIMESTAMP), ('d_l2', 'vag_l', 'c_l2', 'reprovado', ?), ('d_l3', 'vag_l', 'c_l3', 'contratado', CURRENT_TIMESTAMP)`, [dia(-40)]);
    await db.dbRun(`INSERT INTO rh_eventos (id, candidatura_id, tipo, texto) VALUES ('evt_l', 'd_l1', 'anotacao', 'Boa comunicação')`);
    app = await startRhApp();
    tk = { rh: app.token('l_rh', 'rh'), adm: app.token('l_adm', 'admin'), sup: app.token('l_sup', 'superadmin'), tec: app.token('l_tec', 'tech') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('busca e exportação para o titular', async () => {
    let r = await app.call('GET', '/api/rh/candidatos?busca=laura', { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.length, 1);
    assert.match(r.body.data[0].email, /^l\*\*\*@x\.com$/);
    r = await app.call('GET', '/api/rh/candidatos?busca=laura', { tk: tk.tec });
    assert.equal(r.status, 403);
    r = await app.call('GET', '/api/rh/candidatos/c_l1/exportar', { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /^attachment/);
    const dados = r.body; // o helper já lê application/json
    assert.equal(dados.candidato.email, 'laura@x.com');
    assert.equal(dados.candidaturas[0].vaga, 'Vaga L');
    assert.equal(dados.candidaturas[0].eventos[0].texto, 'Boa comunicação');
    const log = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'RH_CANDIDATO_EXPORTADO' AND entidade_id = 'c_l1'`);
    assert.equal(Number(log.n), 1);
});

T('anonimizar a pedido: só Admin; contratado recusado', async () => {
    let r = await app.call('POST', '/api/rh/candidatos/c_l1/anonimizar', { tk: tk.rh });
    assert.equal(r.status, 403);
    r = await app.call('POST', '/api/rh/candidatos/c_l3/anonimizar', { tk: tk.adm });
    assert.equal(r.status, 409);
    r = await app.call('POST', '/api/rh/candidatos/c_l1/anonimizar', { tk: tk.adm });
    assert.equal(r.status, 200);
    assert.equal((await db.dbGet(`SELECT nome FROM rh_candidatos WHERE id = 'c_l1'`)).nome, 'Candidato removido');
    const log = await db.dbGet(`SELECT user_id, detalhes_json FROM logs_auditoria WHERE acao = 'RH_CANDIDATO_ANONIMIZADO' AND entidade_id = 'c_l1'`);
    assert.equal(log.user_id, 'l_adm');
});

T('retenção: prévia (admin) e execução (só superadmin)', async () => {
    let r = await app.call('GET', '/api/rh/lgpd/retencao', { tk: tk.rh });
    assert.equal(r.status, 403);
    r = await app.call('GET', '/api/rh/lgpd/retencao', { tk: tk.adm });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data.vencidos.map((v) => v.candidato_id), ['c_l2']);
    assert.equal((await db.dbGet(`SELECT anonimizado_em FROM rh_candidatos WHERE id = 'c_l2'`)).anonimizado_em, null, 'prévia não altera');
    r = await app.call('POST', '/api/rh/lgpd/retencao/rodar', { tk: tk.adm });
    assert.equal(r.status, 403);
    r = await app.call('POST', '/api/rh/lgpd/retencao/rodar', { tk: tk.sup });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.anonimizados, 1);
    assert.ok((await db.dbGet(`SELECT anonimizado_em FROM rh_candidatos WHERE id = 'c_l2'`)).anonimizado_em);
});
