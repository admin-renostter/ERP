// RH Fase 3 — contratar cria colaborador em admissão (PostgreSQL real; pula sem TEST_DATABASE_URL).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
const T = disponivel ? test : test.skip;
let banco, app, db, tk;
const CONTRATO = { cargo: 'Técnico', area: 'Operação', tipo_contrato: 'CLT', admissao: '2026-11-10', cpf: '529.982.247-25', salario: '3500', perfil_erp: 'tecnico', gestor_id: 'k_rh' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['k_rh', 'rh'], ['k_fin', 'financeiro']]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, quantidade) VALUES
        ('vag_1', 'Uma vaga', 'd', 'CLT', 'aberta', 1), ('vag_2', 'Duas vagas', 'd', 'CLT', 'aberta', 2)`);
    app = await startRhApp();
    tk = { rh: app.token('k_rh', 'rh'), fin: app.token('k_fin', 'financeiro') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

let seq = 0;
async function candidatura(vaga, etapa = 'proposta') {
    seq += 1;
    const f = new FormData(); f.append('nome', 'Pessoa ' + seq); f.append('email', `p${seq}@x.com`); f.append('telefone', '11999990000');
    const r = await app.call('POST', `/api/rh/vagas/${vaga}/candidaturas`, { tk: tk.rh, form: f });
    await db.dbRun(`UPDATE rh_candidaturas SET etapa = ? WHERE id = ?`, [etapa, r.body.data.id]);
    return r.body.data.id;
}
const usuarios = async () => Number((await db.dbGet(`SELECT COUNT(*) AS n FROM usuarios`)).n);

T('contratar de proposta cria colaborador em admissão e preenche a vaga', async () => {
    const id = await candidatura('vag_1');
    const antes = await usuarios();
    let r = await app.call('POST', `/api/rh/candidaturas/${id}/contratar`, { tk: tk.fin, body: CONTRATO });
    assert.equal(r.status, 403);
    r = await app.call('POST', `/api/rh/candidaturas/${id}/contratar`, { tk: tk.rh, body: CONTRATO });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const col = r.body.data.colaborador;
    assert.match(col.id, /^col_[0-9a-f]{12}$/);
    assert.equal(col.situacao, 'em_admissao');
    assert.equal(col.perfil_erp, 'tecnico');
    assert.equal(col.email, `p${seq}@x.com`);
    assert.equal(col.cpf_mascarado, '***.***.***-25');
    assert.equal(col.cpf_cifrado, undefined);
    assert.equal(r.body.data.vagaPreenchida, true);
    assert.equal(await usuarios(), antes, 'usuário do ERP só na ativação');
    assert.equal((await db.dbGet(`SELECT etapa FROM rh_candidaturas WHERE id = ?`, [id])).etapa, 'contratado');
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_vagas WHERE id = 'vag_1'`)).situacao, 'preenchida');
    const log = await db.dbGet(`SELECT detalhes_json FROM logs_auditoria WHERE acao = 'RH_CONTRATADO' AND entidade_id = ?`, [col.id]);
    assert.ok(log);
    assert.ok(!JSON.stringify(log.detalhes_json).includes('52998224725'), 'CPF fora da auditoria');
    assert.ok(!JSON.stringify(log.detalhes_json).includes('3500'), 'salário fora da auditoria');

    r = await app.call('POST', `/api/rh/candidaturas/${id}/contratar`, { tk: tk.rh, body: CONTRATO });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'RH_JA_CONTRATADO');
    r = await app.call('POST', `/api/rh/candidaturas/${id}/etapa`, { tk: tk.rh, body: { para: 'triagem' } });
    assert.equal(r.status, 409, 'contratado não reabre (o colaborador existe)');
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_colaboradores WHERE candidatura_id = ?`, [id])).n), 1);
});

T('vaga com 2 posições continua aberta após 1 contratação', async () => {
    const id = await candidatura('vag_2', 'entrevista');
    const r = await app.call('POST', `/api/rh/candidaturas/${id}/contratar`, { tk: tk.rh, body: { ...CONTRATO, cpf: '' } });
    assert.equal(r.status, 201);
    assert.equal(r.body.data.vagaPreenchida, false);
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_vagas WHERE id = 'vag_2'`)).situacao, 'aberta');
});

T('reprovado, CPF inválido e etapa genérica', async () => {
    let id = await candidatura('vag_2', 'reprovado');
    let r = await app.call('POST', `/api/rh/candidaturas/${id}/contratar`, { tk: tk.rh, body: CONTRATO });
    assert.equal(r.status, 409);
    id = await candidatura('vag_2');
    const n = Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_colaboradores`)).n);
    r = await app.call('POST', `/api/rh/candidaturas/${id}/contratar`, { tk: tk.rh, body: { ...CONTRATO, cpf: '111.111.111-11' } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'RH_CPF_INVALIDO');
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_colaboradores`)).n), n);
    assert.equal((await db.dbGet(`SELECT etapa FROM rh_candidaturas WHERE id = ?`, [id])).etapa, 'proposta');
    r = await app.call('POST', `/api/rh/candidaturas/${id}/etapa`, { tk: tk.rh, body: { para: 'contratado' } });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'RH_USE_CONTRATAR');
});

T('CPF já usado por outro colaborador ativo → 409', async () => {
    const id = await candidatura('vag_2');
    const r = await app.call('POST', `/api/rh/candidaturas/${id}/contratar`, { tk: tk.rh, body: CONTRATO });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'RH_CPF_DUPLICADO');
});
