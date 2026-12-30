'use strict';
// PR 4.26: as consultas de leitura de routes/legado/cobrancas.js (estatisticas, sync paginado e ultimos webhooks)
// saem da rota para services/pagamentos/cobrancasDados.js. O arquivo da rota fica sem SQL e sem dbAll/dbGet/dbRun diretos.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const chamadas = [];
const resp = { all: [], falha: null };
const bancoFalso = () => ({
    dbGet: async () => null,
    dbRun: async () => ({ lastID: 1, changes: 1 }),
    dbAll: async (sql, params) => {
        chamadas.push({ sql: norm(sql), params });
        if (resp.falha) throw new Error(resp.falha);
        return typeof resp.all === 'function' ? resp.all(sql) : resp.all;
    },
});
const trancado = async () => { throw new Error('database.js foi chamado direto'); };
stub('database', { dbGet: trancado, dbAll: trancado, dbRun: trancado });

const Cobrancas = require('../services/pagamentos/cobrancasDados');

beforeEach(() => { chamadas.length = 0; resp.all = []; resp.falha = null; });

/* ── Servico ── */

test('servico: limiteSync usa 100 por padrao, respeita o pedido e corta em 500', () => {
    assert.equal(Cobrancas.limiteSync(undefined), 100);
    assert.equal(Cobrancas.limiteSync('abc'), 100);
    assert.equal(Cobrancas.limiteSync('0'), 100);
    assert.equal(Cobrancas.limiteSync('25'), 25);
    assert.equal(Cobrancas.limiteSync('500'), 500);
    assert.equal(Cobrancas.limiteSync('9999'), 500);
});

test('servico: estatisticas faz tres consultas e devolve volume, status e provedor', async () => {
    resp.all = (sql) => (/TO_CHAR/.test(sql) ? [{ mes: '2026-12' }] : /GROUP BY status/.test(sql) ? [{ status: 'PAID' }] : [{ gateway_provider: 'cora' }]);
    const r = await Cobrancas.estatisticas(bancoFalso());
    assert.deepEqual(r, { volumeMensal: [{ mes: '2026-12' }], statusDist: [{ status: 'PAID' }], providerDist: [{ gateway_provider: 'cora' }] });
    assert.equal(chamadas.length, 3);
    assert.match(chamadas[0].sql, /SELECT TO_CHAR\(CAST\(NULLIF\(CAST\(data_vencimento AS TEXT\), ''\) AS TIMESTAMP\), 'YYYY-MM'\) as mes, SUM\(valor\) as total, COUNT\(\*\) as qtd FROM cobrancas WHERE data_vencimento >= CAST\(CURRENT_DATE - INTERVAL '6 months' AS DATE\) GROUP BY mes ORDER BY mes ASC/);
    assert.equal(chamadas[1].sql, 'SELECT status, COUNT(*) as qtd, SUM(valor) as total FROM cobrancas GROUP BY status');
    assert.equal(chamadas[2].sql, 'SELECT gateway_provider, COUNT(*) as qtd, SUM(valor) as total FROM cobrancas GROUP BY gateway_provider');
});

test('servico: sincronizar sem since so passa o limite; com since filtra por updated_at', async () => {
    await Cobrancas.sincronizar(bancoFalso(), { limit: 100, since: null });
    assert.ok(!/WHERE/.test(chamadas[0].sql));
    assert.match(chamadas[0].sql, /ORDER BY updated_at DESC LIMIT \?$/);
    assert.match(chamadas[0].sql, /^SELECT id as cobranca_id, contract_id, client_id, gateway_charge_id, gateway_invoice_id, status, barcode, linha_digitavel, pix_qrcode, pdf_url, valor, data_vencimento, data_pagamento, mock, updated_at FROM cobrancas/);
    assert.deepEqual(chamadas[0].params, [100]);

    await Cobrancas.sincronizar(bancoFalso(), { limit: 50, since: '2026-12-01T00:00:00Z' });
    assert.match(chamadas[1].sql, /FROM cobrancas WHERE updated_at > \? ORDER BY updated_at DESC LIMIT \?$/);
    assert.deepEqual(chamadas[1].params, ['2026-12-01T00:00:00Z', 50]);
});

test('servico: webhooksRecebidos traz os 50 mais recentes', async () => {
    resp.all = [{ id: 1 }];
    assert.deepEqual(await Cobrancas.webhooksRecebidos(bancoFalso()), [{ id: 1 }]);
    assert.equal(chamadas[0].sql, 'SELECT * FROM webhooks_recebidos ORDER BY received_at DESC LIMIT 50');
});

/* ── Rota ── */

let srv, base;
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    const passa = (req, res, next) => next();
    load('routes/legado/cobrancas')(app, {
        path,
        requireRole: () => passa,
        verifyWebhookSignature: () => passa,
        ...bancoFalso(),
        encrypt: (v) => v, decrypt: (v) => v,
        syncBanks: async () => ({}),
        getGateway: async () => ({}),
        limparCacheGateways: () => {},
        manager: {},
    });
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));

const ler = (url) => fetch(base + url).then(async (r) => ({ status: r.status, body: await r.json() }));

test('rota: o arquivo nao tem mais SQL de cobrancas nem chamadas diretas ao banco', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes/legado/cobrancas.js'), 'utf8');
    assert.ok(!/FROM cobrancas|webhooks_recebidos|strftime|TO_CHAR/.test(src), 'ainda tem SQL de cobrancas');
    assert.ok(!/\b(dbAll|dbGet|dbRun)\(/.test(src), 'ainda chama o banco direto');
    assert.ok(/services\/pagamentos\/cobrancasDados/.test(src));
});

test('rota GET /api/cobrancas/stats: devolve os tres blocos; erro do banco vira 500', async () => {
    resp.all = (sql) => (/GROUP BY status/.test(sql) ? [{ status: 'PAID' }] : []);
    const r = await ler('/api/cobrancas/stats');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true, data: { volumeMensal: [], statusDist: [{ status: 'PAID' }], providerDist: [] } });
    resp.falha = 'banco fora';
    const e = await ler('/api/cobrancas/stats');
    assert.equal(e.status, 500);
    assert.equal(e.body.error, 'banco fora');
});

test('rota GET /api/cobrancas/sync: limite padrao 100, since filtra, hasMore so quando enche a pagina', async () => {
    resp.all = Array.from({ length: 100 }, (_, i) => ({ cobranca_id: i }));
    const cheia = await ler('/api/cobrancas/sync');
    assert.equal(cheia.body.count, 100);
    assert.equal(cheia.body.hasMore, true);
    assert.deepEqual(chamadas[0].params, [100]);

    chamadas.length = 0;
    resp.all = [{ cobranca_id: 1 }];
    const parcial = await ler('/api/cobrancas/sync?limit=9999&since=2026-12-01T00:00:00Z');
    assert.equal(parcial.body.hasMore, false);
    assert.equal(parcial.body.count, 1);
    assert.deepEqual(chamadas[0].params, ['2026-12-01T00:00:00Z', 500]);

    resp.falha = 'banco fora';
    assert.equal((await ler('/api/cobrancas/sync')).status, 500);
});

test('rota GET /api/cobrancas/webhooks: lista os ultimos webhooks; erro vira 500', async () => {
    resp.all = [{ id: 7, provider: 'asaas' }];
    const r = await ler('/api/cobrancas/webhooks');
    assert.deepEqual(r.body, { success: true, data: [{ id: 7, provider: 'asaas' }] });
    resp.falha = 'banco fora';
    const e = await ler('/api/cobrancas/webhooks');
    assert.equal(e.status, 500);
    assert.equal(e.body.error, 'banco fora');
});
