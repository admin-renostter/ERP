'use strict';
// Fase 4, PR 4.15: comportamento da rota principal de contratos depois que o SQL foi para o servico.
// Sobe a rota de verdade, com o banco e os modulos de contrato trocados por versoes que registram as chamadas.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stub, load } = require('./_stubs');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const chamadas = [];
let DB_GET = null;            // resposta do dbGet puro (contador de numeracao)
let GET_TENANT = () => null;  // resposta das leituras por empresa (um registro), pelo SQL
let ALL_TENANT = [];          // resposta das leituras por empresa (lista)
const RASCUNHOS = [];

stub('database', {
    dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: norm(sql), params }); return DB_GET; },
    dbRun: async (sql, params) => { chamadas.push({ via: 'dbRun', sql: norm(sql), params }); return {}; },
    dbAll: async () => [],
});
stub('infra/tenantAwareDb', {
    dbGetTenant: async (sql, params) => { chamadas.push({ via: 'dbGetTenant', sql: norm(sql), params }); return GET_TENANT(norm(sql), params); },
    dbAllTenant: async (sql, params) => { chamadas.push({ via: 'dbAllTenant', sql: norm(sql), params }); return ALL_TENANT; },
    dbRunTenant: async () => { throw new Error('dbRunTenant nao deve ser usado nesta rota'); },
});
stub('middleware/authJWT', {
    requireRole: () => (req, res, next) => {
        req.tenantId = 'tn-teste';
        req.auditInfo = { userId: 'u1', userName: 'Ana', role: 'admin' };
        next();
    },
});
stub('services/FinanceiroService', {});
stub('services/contratos/ContratoManager', { ContratoManager: class {} });
stub('services/contratos/catalogo', { garantirCatalogo: async () => {}, listar: async () => [] });
stub('services/contratos/modelos', { CLAUSULAS_INICIAIS: [], garantirModeloBase: async () => {} });
stub('services/contratos/esteira', {
    ESTADOS: { RASCUNHO: 'Rascunho', AGUARDANDO: 'Aguardando aprovação', PRONTO: 'Pronto para envio', ENVIADO: 'Enviado', ASSINATURA: 'Em assinatura' },
    criarRascunho: async (db, tenant, dados, usuario, opcoes) => { RASCUNHOS.push({ tenant, dados, usuario, opcoes }); return { id: 'CT-2026-0100' }; },
});

let srv, base;
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/contratos', load('routes/contratos'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));
beforeEach(() => {
    chamadas.length = 0; RASCUNHOS.length = 0;
    DB_GET = null; GET_TENANT = () => null; ALL_TENANT = [];
});

const pedir = (metodo, url, corpo) => fetch(base + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
}).then(async (r) => ({ status: r.status, body: await r.json() }));
const escritas = () => chamadas.filter((c) => c.via === 'dbRun');

test('GET /next-numero: contador global pelo dbGet puro, nunca por empresa', async () => {
    DB_GET = { last_num: 7 };
    const ano = new Date().getFullYear();
    const r = await pedir('GET', '/api/contratos/next-numero');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data, { numero: `CT-${ano}-0008`, sequencial: 8, ano });
    assert.deepEqual(chamadas, [{
        via: 'dbGet',
        sql: 'SELECT MAX(CAST(SUBSTR(id, ?) AS INTEGER)) AS last_num FROM contratos WHERE id LIKE ?',
        params: [`CT-${ano}-`.length + 1, `CT-${ano}-%`],
    }]);
});

test('GET /next-numero: primeiro contrato do ano comeca em 0001', async () => {
    DB_GET = null;
    const r = await pedir('GET', '/api/contratos/next-numero');
    assert.equal(r.body.data.sequencial, 1);
    assert.match(r.body.data.numero, /^CT-\d{4}-0001$/);
});

test('GET /: repassa os filtros da consulta e responde com o total da pagina', async () => {
    ALL_TENANT = [{ id: 'CT-1' }, { id: 'CT-2' }];
    const r = await pedir('GET', '/api/contratos?status=Ativo&tipo=pmoc&limit=10&offset=20');
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 2);
    assert.deepEqual(r.body.data, ALL_TENANT);
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].via, 'dbAllTenant');
    assert.ok(chamadas[0].sql.includes('WHERE c.status = ? AND c.tipo_contrato = ? ORDER BY c.created_at DESC LIMIT ? OFFSET ?'), chamadas[0].sql);
    assert.deepEqual(chamadas[0].params, ['Ativo', 'pmoc', 10, 20]);
});

test('GET /:id: devolve o contrato da empresa; sem ele, 404', async () => {
    GET_TENANT = (sql, params) => (/WHERE c\.id = \?/.test(sql) && params[0] === 'CT-1' ? { id: 'CT-1', cliente_nome: 'ACME' } : null);
    const ok = await pedir('GET', '/api/contratos/CT-1');
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.cliente_nome, 'ACME');
    const falta = await pedir('GET', '/api/contratos/CT-9');
    assert.equal(falta.status, 404);
    assert.equal(falta.body.success, false);
});

test('GET /cliente/:id: contratos do cliente, por empresa', async () => {
    ALL_TENANT = [{ id: 'CT-1' }];
    const r = await pedir('GET', '/api/contratos/cliente/cli-7');
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 1);
    assert.deepEqual(chamadas, [{ via: 'dbAllTenant', sql: 'SELECT * FROM contratos WHERE cliente_id = ? ORDER BY data_inicio DESC', params: ['cli-7'] }]);
});

test('GET /cliente/:id/historico: cliente de outra empresa da 404 e nao consulta mais nada', async () => {
    const r = await pedir('GET', '/api/contratos/cliente/cli-x/historico');
    assert.equal(r.status, 404);
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].sql, 'SELECT * FROM clientes WHERE id = ?');
});

test('GET /cliente/:id/historico: com cliente, consulta contratos e chamados, na ordem, todos por empresa', async () => {
    GET_TENANT = (sql) => (/FROM clientes/.test(sql) ? { id: 'cli-1', nome: 'ACME' } : { total: 3, ticket_medio: 250 });
    ALL_TENANT = [{ id: 'CT-1', tipo_contrato: 'pmoc', valor_mensal: 1000, status: 'Encerrado', data_fim: '2020-01-01' }];
    const r = await pedir('GET', '/api/contratos/cliente/cli-1/historico');
    assert.equal(r.status, 200);
    assert.equal(r.body.success, true);
    assert.deepEqual(chamadas.map((c) => c.via), ['dbGetTenant', 'dbAllTenant', 'dbGetTenant']);
    assert.deepEqual(chamadas.map((c) => c.params), [['cli-1'], ['cli-1'], ['cli-1']]);
    assert.ok(/FROM chamados WHERE cliente_id = \? AND status IN/.test(chamadas[2].sql));
});

const CORPO_OK = { cliente_id: 'cli-1', tipo_contrato: 'pmoc', data_inicio: '2026-01-01', data_fim: '2026-12-31', valor_mensal: 1800 };

test('POST /: dados faltando dao 400 sem tocar no banco', async () => {
    const r = await pedir('POST', '/api/contratos', { tipo_contrato: 'pmoc' });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'MISSING_CLIENTE');
    assert.deepEqual(chamadas, []);
    assert.equal(RASCUNHOS.length, 0);
});

test('POST /: cliente que nao e da empresa da 404 e nao cria rascunho', async () => {
    const r = await pedir('POST', '/api/contratos', CORPO_OK);
    assert.equal(r.status, 404);
    assert.equal(r.body.code, 'CLIENTE_NOT_FOUND');
    assert.deepEqual(chamadas.map((c) => c.sql), ['SELECT id, nome FROM clientes WHERE id = ?']);
    assert.equal(RASCUNHOS.length, 0);
});

test('POST /: cria o rascunho da empresa e avisa quando o cliente ja tem contrato ativo', async () => {
    GET_TENANT = (sql) => (/FROM clientes/.test(sql) ? { id: 'cli-1', nome: 'ACME' } : { id: 'CT-2025-0003' });
    const r = await pedir('POST', '/api/contratos', CORPO_OK);
    assert.equal(r.status, 201);
    assert.equal(r.body.id, 'CT-2026-0100');
    assert.equal(r.body.data.status, 'Rascunho');
    assert.match(r.body.aviso_contrato_ativo, /CT-2025-0003/);
    assert.equal(RASCUNHOS.length, 1);
    assert.equal(RASCUNHOS[0].tenant, 'tn-teste');
    assert.equal(RASCUNHOS[0].dados.cliente_id, 'cli-1');
    assert.equal(RASCUNHOS[0].opcoes.origem, 'manual');
    const conflito = chamadas.find((c) => /AND status = 'Ativo'/.test(c.sql));
    assert.deepEqual(conflito.params, ['cli-1', '2026-01-01']);
    assert.deepEqual(escritas(), [], 'a criacao grava pela esteira, nao por SQL da rota');
});

test('POST /: sem contrato ativo, nao ha aviso', async () => {
    GET_TENANT = (sql) => (/FROM clientes/.test(sql) ? { id: 'cli-1', nome: 'ACME' } : null);
    const r = await pedir('POST', '/api/contratos', CORPO_OK);
    assert.equal(r.status, 201);
    assert.equal(r.body.aviso_contrato_ativo, null);
});

test('PATCH /:id: contrato que nao e da empresa da 404 e nao grava', async () => {
    const r = await pedir('PATCH', '/api/contratos/CT-9', { observacoes: 'x' });
    assert.equal(r.status, 404);
    assert.deepEqual(escritas(), []);
});

test('PATCH /:id: corpo sem campo valido responde "Nada para atualizar" e nao grava', async () => {
    GET_TENANT = () => ({ id: 'CT-1' });
    const r = await pedir('PATCH', '/api/contratos/CT-1', { id: 'OUTRO', foo: 1 });
    assert.equal(r.status, 200);
    assert.equal(r.body.message, 'Nada para atualizar');
    assert.deepEqual(escritas(), []);
});

test('PATCH /:id: grava so os campos permitidos, com dbRun puro, depois de ler por empresa', async () => {
    GET_TENANT = () => ({ id: 'CT-1' });
    const r = await pedir('PATCH', '/api/contratos/CT-1', { observacoes: 'x', renovacao_automatica: true, tenant_id: 'invasor' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true });
    assert.deepEqual(chamadas.map((c) => c.via), ['dbGetTenant', 'dbRun']);
    assert.deepEqual(escritas(), [{
        via: 'dbRun',
        sql: 'UPDATE contratos SET renovacao_automatica = ?, observacoes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        params: [1, 'x', 'CT-1'],
    }]);
});

test('DELETE /:id: contrato que nao e da empresa da 404 e nao cancela', async () => {
    const r = await pedir('DELETE', '/api/contratos/CT-9');
    assert.equal(r.status, 404);
    assert.deepEqual(escritas(), []);
});

test('DELETE /:id: contrato enviado ao cliente (Enviado ou Em assinatura) da 409 e nao cancela', async () => {
    for (const status of ['Enviado', 'Em assinatura']) {
        chamadas.length = 0;
        GET_TENANT = () => ({ id: 'CT-1', status });
        const r = await pedir('DELETE', '/api/contratos/CT-1');
        assert.equal(r.status, 409, status);
        assert.equal(r.body.code, 'ESTEIRA');
        assert.deepEqual(escritas(), [], status);
    }
});

test('DELETE /:id: contrato ativo e cancelado por dbRun puro', async () => {
    GET_TENANT = () => ({ id: 'CT-1', status: 'Ativo' });
    const r = await pedir('DELETE', '/api/contratos/CT-1');
    assert.equal(r.status, 200);
    assert.equal(r.body.message, 'Contrato cancelado');
    assert.deepEqual(escritas(), [{
        via: 'dbRun',
        sql: "UPDATE contratos SET status = 'Cancelado', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        params: ['CT-1'],
    }]);
});
