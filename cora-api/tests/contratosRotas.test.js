// Contratos, fase 0: metricas (/rmr, /vencendo) respondem pelo roteador e nao sao
// capturadas por /:id ("Contrato nao encontrado" deixava os cartoes do painel vazios).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stub, load } = require('./_stubs');

const chamadas = [];
stub('database', { dbGet: async () => null, dbRun: async () => ({}), dbAll: async () => [] });
const STATUS = { 'CT-2026-0002': 'Cancelado', 'CT-2026-0003': 'Rascunho', 'CT-2026-0004': 'Ativo' };
const eventosGravados = [];
// Banco do servico de esteira (db/provedor): so o que o reativarCancelado le e grava.
require('../db/provedor').definirBanco({
    dbAll: async () => [],
    dbGet: async (sql, p) => (/SELECT status FROM contratos/.test(sql) && STATUS[p[0]] ? { status: STATUS[p[0]] } : null),
    dbRun: async (sql, p) => {
        if (/UPDATE contratos SET status = \? ,|UPDATE contratos SET status = \?,/.test(sql) && STATUS[p[1]] === p[2]) { STATUS[p[1]] = p[0]; return { changes: 1 }; }
        if (/INSERT INTO contrato_eventos/.test(sql)) { eventosGravados.push(p); return { changes: 1 }; }
        return { changes: 0 };
    },
});
stub('infra/tenantAwareDb', {
    dbGetTenant: async (sql, params) => (/SELECT status FROM contratos/.test(sql) && STATUS[params[0]] ? { status: STATUS[params[0]] } : null),
    dbAllTenant: async () => [], dbRunTenant: async () => ({}),
});
stub('middleware/authJWT', { requireRole: () => (req, res, next) => { req.tenantId = 'tn-teste'; next(); } });
stub('services/FinanceiroService', {});
stub('services/contratos/ContratoManager', {
    ContratoManager: class {
        async getRMRMetrics(t) { chamadas.push(['rmr', t]); return { mrr: 1800, arr: 21600 }; }
        async getRMRPorPlano(t) { chamadas.push(['plano', t]); return [{ tipo_contrato: 'pmoc', mrr: 1800 }]; }
        async getReceitaHistorico(m) { chamadas.push(['historico', m]); return []; }
        async getContratosVencendo() { return [{ id: 'CT-2026-0007' }]; }
    },
});

let srv, base;
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/contratos', load('routes/contratos'));
    srv = await new Promise(r => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise(r => { require('../db/provedor').restaurarBanco(); srv.close(r); }));

const get = (url) => fetch(base + url).then(async r => ({ status: r.status, body: await r.json() }));

test('/rmr devolve as metricas do tenant, nao "Contrato nao encontrado"', async () => {
    const r = await get('/api/contratos/rmr');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.mrr, 1800);
    assert.deepEqual(chamadas.find(c => c[0] === 'rmr'), ['rmr', 'tn-teste']);
});

test('/rmr/por-plano e /rmr/historico respondem; meses fica entre 1 e 36', async () => {
    assert.equal((await get('/api/contratos/rmr/por-plano')).body.data[0].tipo_contrato, 'pmoc');
    await get('/api/contratos/rmr/historico?meses=999');
    await get('/api/contratos/rmr/historico?meses=abc');
    assert.deepEqual(chamadas.filter(c => c[0] === 'historico').map(c => c[1]), [36, 12]);
});

test('/vencendo lista os contratos a vencer', async () => {
    const r = await get('/api/contratos/vencendo');
    assert.equal(r.status, 200);
    assert.equal(r.body.data[0].id, 'CT-2026-0007');
});

test('/:id continua buscando contrato pelo numero', async () => {
    const r = await get('/api/contratos/CT-2026-0001');
    assert.equal(r.status, 404);
    assert.equal(r.body.success, false);
});

test('POST /:id/ativar: contrato fora da esteira reativa; rascunho precisa passar pela esteira', async () => {
    const r409 = await fetch(base + '/api/contratos/CT-2026-0003/ativar', { method: 'POST' });
    assert.equal(r409.status, 409);
    assert.equal((await r409.json()).code, 'ESTEIRA');
    const r = await fetch(base + '/api/contratos/CT-2026-0002/ativar', { method: 'POST' }).then(x => x.json());
    assert.deepEqual(r, { success: true, id: 'CT-2026-0002', status: 'Ativo' });
    // a reativacao fica na linha do tempo do contrato: evento "reativado", de Cancelado para Ativo
    const ev = eventosGravados.find((p) => p[2] === 'CT-2026-0002');
    assert.ok(ev, 'gravou o evento');
    assert.deepEqual([ev[3], ev[4], ev[5]], ['reativado', 'Cancelado', 'Ativo']);
});

test('POST /:id/ativar: contrato que ja esta ativo devolve 409 JA_ATIVO e nao grava evento', async () => {
    const antes = eventosGravados.length;
    const r = await fetch(base + '/api/contratos/CT-2026-0004/ativar', { method: 'POST' });
    assert.equal(r.status, 409);
    const corpo = await r.json();
    assert.equal(corpo.code, 'JA_ATIVO');
    assert.equal(corpo.error, 'Contrato já ativo.');
    assert.equal(eventosGravados.length, antes);
});
