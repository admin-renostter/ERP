// RH — API de vagas (PostgreSQL real; pula sem TEST_DATABASE_URL).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, app, tk, db;
const VAGA = { titulo: 'Técnico de refrigeração', descricao: 'Instalação e manutenção de splits', tipo_contrato: 'CLT', area: 'Operação' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['u_adm', 'admin'], ['u_rh', 'rh'], ['u_tec', 'tecnico'], ['u_fin', 'financeiro']]);
    app = await startRhApp();
    tk = { adm: app.token('u_adm', 'admin'), rh: app.token('u_rh', 'rh'), tec: app.token('u_tec', 'tecnico'), fin: app.token('u_fin', 'financeiro') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('fluxo da vaga: criar, enviar, aprovação e permissões', async () => {
    let r = await app.call('POST', '/api/rh/vagas', { tk: tk.fin, body: VAGA });
    assert.equal(r.status, 403, 'financeiro não cria vaga');

    r = await app.call('POST', '/api/rh/vagas', { tk: tk.rh, body: { ...VAGA, gestor_id: 'u_tec' } });
    assert.equal(r.status, 201);
    assert.equal(r.body.data.situacao, 'rascunho');
    const id = r.body.data.id;
    assert.match(id, /^vag_[0-9a-f]{12}$/);

    r = await app.call('POST', `/api/rh/vagas/${id}/acao`, { tk: tk.rh, body: { acao: 'enviar' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.situacao, 'em_aprovacao');

    r = await app.call('POST', `/api/rh/vagas/${id}/acao`, { tk: tk.rh, body: { acao: 'aprovar' } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'RH_SEM_PERMISSAO');

    r = await app.call('POST', `/api/rh/vagas/${id}/acao`, { tk: tk.adm, body: { acao: 'aprovar' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.situacao, 'aberta');

    r = await app.call('POST', `/api/rh/vagas/${id}/acao`, { tk: tk.adm, body: { acao: 'aprovar' } });
    assert.equal(r.status, 409, 'segundo clique');

    r = await app.call('PATCH', `/api/rh/vagas/${id}`, { tk: tk.rh, body: { titulo: 'Outro' } });
    assert.equal(r.status, 409, 'vaga aberta não é editável');

    const log = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'RH_VAGA_APROVAR' AND entidade_id = ?`, [id]);
    assert.equal(Number(log.n), 1);
});

T('gestor vê só as vagas dele; outra vaga dá 404', async () => {
    const a = await app.call('POST', '/api/rh/vagas', { tk: tk.rh, body: { ...VAGA, titulo: 'Vaga do gestor', gestor_id: 'u_tec' } });
    const b = await app.call('POST', '/api/rh/vagas', { tk: tk.rh, body: { ...VAGA, titulo: 'Vaga de outro', gestor_id: 'u_adm' } });
    let r = await app.call('GET', `/api/rh/vagas/${b.body.data.id}`, { tk: tk.tec });
    assert.equal(r.status, 404);
    r = await app.call('GET', `/api/rh/vagas/${a.body.data.id}`, { tk: tk.tec });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.permissoes.aprovar, false);
    r = await app.call('GET', '/api/rh/vagas', { tk: tk.tec });
    assert.equal(r.status, 200);
    assert.ok(r.body.data.length >= 1);
    assert.ok(r.body.data.every((v) => v.gestor_id === 'u_tec'), 'só vagas do gestor');
    assert.ok(r.body.data[0].contagens && typeof r.body.data[0].contagens === 'object');
    r = await app.call('GET', '/api/rh/vagas', { tk: tk.fin });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.length, 0, 'sem vagas sob gestão');
});

T('editar rascunho, duplicar e validação', async () => {
    const c = await app.call('POST', '/api/rh/vagas', { tk: tk.rh, body: VAGA });
    const id = c.body.data.id;
    let r = await app.call('PATCH', `/api/rh/vagas/${id}`, { tk: tk.rh, body: { titulo: 'Técnico II', quantidade: 3 } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.titulo, 'Técnico II');
    assert.equal(r.body.data.quantidade, 3);
    r = await app.call('POST', '/api/rh/vagas', { tk: tk.rh, body: { ...VAGA, tipo_contrato: 'X' } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'RH_VAGA_INVALIDA');
    r = await app.call('POST', `/api/rh/vagas/${id}/duplicar`, { tk: tk.rh });
    assert.equal(r.status, 201);
    assert.notEqual(r.body.data.id, id);
    assert.equal(r.body.data.situacao, 'rascunho');
    assert.equal(r.body.data.titulo, 'Técnico II');
    r = await app.call('GET', '/api/rh/vagas', {});
    assert.equal(r.status, 401);
});
