// RH Fase 2 — aviso "vagas mudaram" ao site (PostgreSQL real; pula sem TEST_DATABASE_URL).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { disponivel, prepararBanco } = require('./_pg');

const SEGREDO = 'd'.repeat(64);
process.env.RH_INTEGRATION_SECRET = SEGREDO;
const T = disponivel ? test : test.skip;
let banco, app, db, site, recebidos = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['n_adm', 'admin']]);
    site = http.createServer((req, res) => { recebidos.push({ method: req.method, url: req.url, headers: req.headers }); res.end('ok'); });
    await new Promise((r) => site.listen(0, r));
    app = await startRhApp();
});
after(async () => { if (app) await app.close(); if (site) site.close(); if (banco) await banco.descartar(); });

const espera = async (cond, ms = 2000) => { const fim = Date.now() + ms; while (!cond() && Date.now() < fim) await new Promise((r) => setTimeout(r, 20)); };

T('criar vaga avisa o site com assinatura válida', async () => {
    process.env.CARREIRAS_INTERNAL_URL = 'http://127.0.0.1:' + site.address().port + '/';
    recebidos = [];
    const r = await app.call('POST', '/api/rh/vagas', { tk: app.token('n_adm', 'admin'), body: { titulo: 'X', descricao: 'Y', tipo_contrato: 'CLT' } });
    assert.equal(r.status, 201);
    await espera(() => recebidos.length > 0);
    assert.equal(recebidos.length, 1);
    const q = recebidos[0];
    assert.equal(q.method, 'POST');
    assert.equal(q.url, '/integracao/erp/vagas-mudaram');
    const I = require('../services/rh/integracao');
    const esperado = I.assinar({ segredo: SEGREDO, ts: Number(q.headers['x-rh-timestamp']), metodo: 'POST', caminho: q.url, hashCorpo: I.sha256hex('') });
    assert.equal(q.headers['x-rh-signature'], esperado);
});

T('site fora do ar não altera a resposta da ação', async () => {
    process.env.CARREIRAS_INTERNAL_URL = 'http://127.0.0.1:1';
    const tk = app.token('n_adm', 'admin');
    const c = await app.call('POST', '/api/rh/vagas', { tk, body: { titulo: 'Z', descricao: 'W', tipo_contrato: 'CLT' } });
    assert.equal(c.status, 201);
    const r = await app.call('POST', `/api/rh/vagas/${c.body.data.id}/acao`, { tk, body: { acao: 'enviar' } });
    assert.equal(r.status, 200);
    delete process.env.CARREIRAS_INTERNAL_URL;
});
