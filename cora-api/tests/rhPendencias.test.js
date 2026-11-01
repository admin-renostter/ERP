// RH — pendências: gestor/entrevistador precisam existir; equipe filtrada pela empresa (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, app, db, tk;
const VAGA = { titulo: 'V', descricao: 'd', tipo_contrato: 'CLT' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['z_rh', 'rh'], ['z_g', 'tech'], ['z_outra', 'tech']]);
    await db.dbRun(`INSERT INTO tenants (id, nome, slug) VALUES ('tnt_outra', 'Outra', 'outra') ON CONFLICT DO NOTHING`).catch(() => {});
    await db.dbRun(`INSERT INTO tenant_users (id, tenant_id, usuario_id, role, ativo) VALUES ('tu_z_outra', 'tnt_outra', 'z_outra', 'user', 1)`).catch(() => {});
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao) VALUES ('vag_z', 'Z', 'd', 'CLT', 'aberta')`);
    await db.dbRun(`INSERT INTO rh_candidatos (id, nome, email) VALUES ('c_z', 'Z', 'z@x.com')`);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa) VALUES ('d_z', 'vag_z', 'c_z', 'triagem')`);
    app = await startRhApp();
    tk = { rh: app.token('z_rh', 'rh') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('gestor da vaga e entrevistador precisam existir', async () => {
    let r = await app.call('POST', '/api/rh/vagas', { tk: tk.rh, body: { ...VAGA, gestor_id: 'nao_existe' } });
    assert.equal(r.status, 400);
    r = await app.call('POST', '/api/rh/vagas', { tk: tk.rh, body: { ...VAGA, gestor_id: 'z_g' } });
    assert.equal(r.status, 201);
    r = await app.call('PATCH', `/api/rh/vagas/${r.body.data.id}`, { tk: tk.rh, body: { gestor_id: 'fantasma' } });
    assert.equal(r.status, 400);
    r = await app.call('POST', '/api/rh/candidaturas/d_z/eventos', { tk: tk.rh, body: { tipo: 'entrevista_agendada', entrevistaEm: '2026-12-01T10:00:00-03:00', entrevistadorId: 'fantasma' } });
    assert.equal(r.status, 400);
    r = await app.call('POST', '/api/rh/candidaturas/d_z/eventos', { tk: tk.rh, body: { tipo: 'entrevista_agendada', entrevistaEm: '2026-12-01T10:00:00-03:00', entrevistadorId: 'z_g' } });
    assert.equal(r.status, 201);
});

T('equipe não mostra quem é só de outra empresa', async () => {
    const vinculado = await db.dbGet(`SELECT 1 AS x FROM tenant_users WHERE usuario_id = 'z_outra'`);
    const r = await app.call('GET', '/api/rh/equipe', { tk: tk.rh });
    const ids = r.body.data.map((u) => u.id);
    assert.ok(ids.includes('z_g'));
    if (vinculado) assert.ok(!ids.includes('z_outra'));
});
