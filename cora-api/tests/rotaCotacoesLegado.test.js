'use strict';
// PR 4.27: routes/legado/cotacoes.js deixa de importar o database.js dentro do gerar-contrato e passa a usar o provedor
// (db/provedor.js). Com isso o ultimo arquivo do legado do lint de arquitetura sai da lista. Os testes travam o database.js
// e conferem que o contrato nasce pelo banco do provedor, com o tenant e o usuario certos, e que as demais rotas seguem iguais.
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const trancado = async () => { throw new Error('database.js foi chamado direto'); };
stub('database', { dbGet: trancado, dbAll: trancado, dbRun: trancado, transacao: trancado });

const visto = { catalogo: [], esteira: [] };
const resp = { rascunho: { id: 'ctr 1', criado: true }, erro: null };
stub('services/contratos/catalogo', { garantirCatalogo: async (db, tenant, clausulas) => { visto.catalogo.push({ db, tenant, clausulas }); } });
stub('services/contratos/esteira', {
    rascunhoDaCotacao: async (db, tenant, id, usuario) => {
        visto.esteira.push({ db, tenant, id, usuario });
        if (resp.erro) throw resp.erro;
        return resp.rascunho;
    },
});

const Provedor = require('../db/provedor');
const bancoDoProvedor = [];
const bancoFalso = {
    dbGet: async (sql, params) => { bancoDoProvedor.push({ tipo: 'get', sql, params }); return { ok: 1 }; },
    dbAll: async () => [], dbRun: async () => ({ changes: 0 }), transacao: async (fn) => fn(),
    close: async () => {}, driver: 'falso',
};

const gerado = [];
const manager = new Proxy({}, {
    get: (_, nome) => async (...args) => {
        gerado.push({ nome, args });
        if (nome === 'obterCotacao') return args[0] === 'sem' ? null : { id: args[0], btu_calculado: 9000, equipamento_sugerido_id: 'e1', equipamento_sugerido_nome: 'Split', custo_equipamento: 2000 };
        if (nome === 'obterItensBOM') return [{ preco_total: 10 }, { preco_total: 5 }];
        if (nome === 'atualizarCotacao') return { id: args[0], ...args[1] };
        return { feito: nome };
    },
});

let srv, base, contexto = {};
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { Object.assign(req, contexto); next(); });
    const passa = (req, res, next) => next();
    load('routes/legado/cotacoes')(app, { requireRole: () => passa, cotacaoManager: manager });
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));
beforeEach(() => {
    visto.catalogo.length = 0; visto.esteira.length = 0; bancoDoProvedor.length = 0; gerado.length = 0;
    resp.rascunho = { id: 'ctr 1', criado: true }; resp.erro = null; contexto = {};
    Provedor.definirBanco(bancoFalso);
});
afterEach(() => Provedor.restaurarBanco());

const chamar = (metodo, url, body) => fetch(base + url, {
    method: metodo, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('rota: o arquivo nao importa mais o database.js', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes/legado/cotacoes.js'), 'utf8');
    assert.ok(!/require\(['"]\.\.\/\.\.\/database['"]\)/.test(src));
    assert.ok(/require\(['"]\.\.\/\.\.\/db\/provedor['"]\)/.test(src));
});

test('gerar-contrato: usa o banco do provedor (nao o database.js), o tenant padrao e o usuario da auditoria', async () => {
    contexto = { auditInfo: { userId: 'u9', userName: 'Ana' } };
    const r = await chamar('POST', '/api/cotacoes/cot-7/gerar-contrato');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, {
        success: true, data: { id: 'ctr 1', criado: true }, contrato_id: 'ctr 1',
        proximo: '/admin/contrato.html?id=ctr%201', message: 'Rascunho de contrato criado a partir da cotação.',
    });
    assert.equal(visto.catalogo.length, 1);
    assert.equal(visto.catalogo[0].tenant, 'tnt_default');
    assert.ok(Array.isArray(visto.catalogo[0].clausulas) && visto.catalogo[0].clausulas.length > 0, 'clausulas iniciais');
    assert.deepEqual(visto.esteira[0].usuario, { id: 'u9', nome: 'Ana' });
    assert.equal(visto.esteira[0].id, 'cot-7');
    assert.equal(visto.esteira[0].db, visto.catalogo[0].db, 'o mesmo db nos dois servicos');
    await visto.esteira[0].db.dbGet('SELECT 1', ['x']);
    assert.deepEqual(bancoDoProvedor, [{ tipo: 'get', sql: 'SELECT 1', params: ['x'] }], 'a consulta chegou ao banco do provedor');
});

test('gerar-contrato: tenant da requisicao, usuario ausente vira null e cotacao que ja tem contrato avisa', async () => {
    contexto = { tenantId: 'tnt_b' };
    resp.rascunho = { id: 'c2', criado: false };
    const r = await chamar('POST', '/api/cotacoes/x/gerar-contrato');
    assert.equal(visto.catalogo[0].tenant, 'tnt_b');
    assert.equal(visto.esteira[0].tenant, 'tnt_b');
    assert.deepEqual(visto.esteira[0].usuario, { id: null, nome: null });
    assert.equal(r.body.message, 'Esta cotação já tinha um contrato: abrindo o existente.');
});

test('gerar-contrato: erro do servico usa o status e o codigo do erro (padrao 400)', async () => {
    resp.erro = Object.assign(new Error('Cotacao nao aprovada'), { status: 409, code: 'NAO_APROVADA' });
    const a = await chamar('POST', '/api/cotacoes/x/gerar-contrato');
    assert.equal(a.status, 409);
    assert.deepEqual(a.body, { success: false, error: 'Cotacao nao aprovada', code: 'NAO_APROVADA' });
    resp.erro = new Error('quebrou');
    const b = await chamar('POST', '/api/cotacoes/x/gerar-contrato');
    assert.equal(b.status, 400);
    assert.equal(b.body.error, 'quebrou');
});

test('aprovar e rejeitar: so mudam o status (rejeitar guarda o motivo)', async () => {
    const a = await chamar('POST', '/api/cotacoes/c1/aprovar');
    assert.deepEqual(a.body.data, { id: 'c1', status: 'aprovada' });
    const r = await chamar('POST', '/api/cotacoes/c1/rejeitar', { motivo: 'caro' });
    assert.deepEqual(r.body.data, { id: 'c1', status: 'rejeitada', observacoes: 'Rejeitada: caro' });
    const s = await chamar('POST', '/api/cotacoes/c1/rejeitar', {});
    assert.equal(s.body.data.observacoes, 'Rejeitada');
});

test('detalhe e BOM: 404 quando nao existe; totais do BOM somam os itens', async () => {
    assert.equal((await chamar('GET', '/api/cotacoes/sem')).status, 404);
    const bom = await chamar('GET', '/api/cotacoes/c1/bom');
    assert.deepEqual(bom.body.data.totais, { qtd: 2, valor: 15 });
    assert.equal((await chamar('POST', '/api/cotacoes/sem/bom/regenerar')).status, 404);
});

test('listar e stats: repassam os filtros da query ao gerente', async () => {
    await chamar('GET', '/api/cotacoes?status=aprovada&cliente_id=c9&limite=5');
    const l = gerado.find((g) => g.nome === 'listarCotacoes');
    assert.deepEqual(l.args[0], { status: 'aprovada', cliente_id: 'c9', lead_id: undefined, search: undefined, limite: '5' });
    await chamar('GET', '/api/cotacoes/stats?since=2026-12-01');
    assert.deepEqual(gerado.find((g) => g.nome === 'stats').args[0], { since: '2026-12-01' });
});
