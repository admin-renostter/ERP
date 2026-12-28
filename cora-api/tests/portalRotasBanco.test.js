'use strict';
// Fase 4 (area portal, PR 4.2): routes/portal.js passa o banco do provedor (db/provedor) aos servicos e o cliente do
// cliente logado; nao importa mais database.js. Os servicos sao substituidos por gravadores de chamadas.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const chamadas = {}; // 'Servico.funcao' -> [argumentos...]
function servico(nome, funcoes) {
    const o = {};
    for (const [fn, retorno] of Object.entries(funcoes)) {
        o[fn] = async (...args) => { (chamadas[nome + '.' + fn] = chamadas[nome + '.' + fn] || []).push(args); return typeof retorno === 'function' ? retorno() : retorno; };
    }
    return o;
}
const pdf = () => ({ nome: 'doc.pdf', pdf: Buffer.from('%PDF-1.4') });

stub('database', { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({}) });
stub('services/JWTBlacklistService', new Proxy({}, { get: () => async () => false }));
stub('services/PortalService', servico('PortalService', { getContracts: [], createTicket: { id: 'ch_novo' } }));
stub('services/LGPDService', {});
stub('services/contratos/assinatura', servico('Assinatura', {
    representantePropria: null, pdfParaCliente: pdf, aceitar: { ok: 1 }, situacaoPropria: { ok: 1 },
    pedirCodigoPropria: { ok: 1 }, assinarPropria: { ok: 1 }, recusarPropria: { ok: 1 },
}));
stub('services/contratos/alteracoes', servico('Alteracoes', {
    doCliente: [], servicosPortal: [], criarPedido: { id: 'p1' }, pdfPortal: pdf, aceitarPortal: { ok: 1 }, recusarPortal: { ok: 1 },
}));
stub('services/contratos/pmocVisita', servico('PmocVisita', { doCliente: [], pdfDoCliente: pdf }));
stub('services/contratos/visitas', servico('Visitas', { doCliente: [] }));
stub('services/ia/contratos', servico('IaContratos', { resumoParaPortal: { resumo: 'x' } }));
const classificar = [];
stub('services/ia/chamados', { classificarEmSegundoPlano: (...args) => { classificar.push(args); } });
stub('middleware/portalAuth', {
    portalAuthMiddleware: (req, res, next) => { req.portalUser = { id: 'pu_1', cliente_id: 'cli_1' }; req.portalSession = { jti: 'j1' }; next(); },
    generateTokensForPortal: () => ({}), verifyToken: () => ({}), signAccessToken: () => 'x',
});

const provedor = load('db/provedor');

async function subir() {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/portal', load('routes/portal'));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const base = 'http://127.0.0.1:' + srv.address().port;
    const chama = (metodo, url, body) => fetch(base + url, {
        method: metodo, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status }));
    return { chama, close: () => new Promise((r) => srv.close(r)) };
}

// [rotulo, metodo, url, corpo, chave da chamada, indice do argumento com o cliente/ids]
const ROTAS = [
    ['lista de contratos (assinatura propria?)', 'GET', '/api/portal/contracts', null, 'Assinatura.representantePropria', null],
    ['pdf do contrato', 'GET', '/api/portal/contracts/c9/pdf', null, 'Assinatura.pdfParaCliente', (a) => assert.deepEqual(a.slice(1), ['cli_1', 'c9'])],
    ['resumo do contrato', 'GET', '/api/portal/contracts/c9/resumo', null, 'IaContratos.resumoParaPortal', (a) => assert.deepEqual(a[1], { clienteId: 'cli_1', contratoId: 'c9' })],
    ['aceite do contrato', 'POST', '/api/portal/contracts/c9/aceitar', { concordo: true }, 'Assinatura.aceitar', (a) => { assert.equal(a[1].clienteId, 'cli_1'); assert.equal(a[1].id, 'c9'); }],
    ['situacao da assinatura propria', 'GET', '/api/portal/contracts/c9/assinatura', null, 'Assinatura.situacaoPropria', (a) => assert.deepEqual(a.slice(1), ['cli_1', 'c9'])],
    ['pedir codigo de assinatura', 'POST', '/api/portal/contracts/c9/assinatura/codigo', {}, 'Assinatura.pedirCodigoPropria', (a) => { assert.equal(a[1].clienteId, 'cli_1'); assert.equal(a[1].id, 'c9'); }],
    ['assinar', 'POST', '/api/portal/contracts/c9/assinatura/assinar', { codigo: '123456', nome: 'Ana', concordo: true }, 'Assinatura.assinarPropria', (a) => { assert.equal(a[1].clienteId, 'cli_1'); assert.equal(a[1].id, 'c9'); assert.equal(a[1].codigo, '123456'); }],
    ['recusar assinatura', 'POST', '/api/portal/contracts/c9/assinatura/recusar', { motivo: 'valor' }, 'Assinatura.recusarPropria', (a) => { assert.equal(a[1].clienteId, 'cli_1'); assert.equal(a[1].motivo, 'valor'); }],
    ['termos do cliente', 'GET', '/api/portal/contracts/alteracoes', null, 'Alteracoes.doCliente', (a) => assert.equal(a[1], 'cli_1')],
    ['documentos PMOC', 'GET', '/api/portal/contracts/pmoc-documentos', null, 'PmocVisita.doCliente', (a) => assert.equal(a[1], 'cli_1')],
    ['pdf do documento PMOC', 'GET', '/api/portal/contracts/pmoc-documentos/d7/pdf', null, 'PmocVisita.pdfDoCliente', (a) => assert.deepEqual(a.slice(1), ['cli_1', 'd7'])],
    ['visitas', 'GET', '/api/portal/contracts/visitas', null, 'Visitas.doCliente', (a) => assert.equal(a[1], 'cli_1')],
    ['servicos do portal', 'GET', '/api/portal/contracts/servicos', null, 'Alteracoes.servicosPortal', (a) => assert.equal(a[1], 'cli_1')],
    ['pedido de servico', 'POST', '/api/portal/contracts/pedidos', { servico: 'limpeza', descricao: 'sala 2' }, 'Alteracoes.criarPedido', (a) => { assert.equal(a[1].clienteId, 'cli_1'); assert.equal(a[1].servico, 'limpeza'); }],
    ['pdf do termo', 'GET', '/api/portal/contracts/alteracoes/a5/pdf', null, 'Alteracoes.pdfPortal', (a) => assert.deepEqual(a.slice(1), ['cli_1', 'a5'])],
    ['aceitar termo', 'POST', '/api/portal/contracts/alteracoes/a5/aceitar', { concordo: true }, 'Alteracoes.aceitarPortal', (a) => { assert.equal(a[1].clienteId, 'cli_1'); assert.equal(a[1].id, 'a5'); }],
    ['recusar termo', 'POST', '/api/portal/contracts/alteracoes/a5/recusar', { motivo: 'caro' }, 'Alteracoes.recusarPortal', (a) => { assert.equal(a[1].clienteId, 'cli_1'); assert.equal(a[1].id, 'a5'); assert.equal(a[1].motivo, 'caro'); }],
];

test('cada rota do portal passa o banco do provedor ao servico e o cliente logado', async (t) => {
    const app = await subir();
    t.after(() => app.close());
    for (const [rotulo, metodo, url, corpo, chave, confere] of ROTAS) {
        for (const k of Object.keys(chamadas)) delete chamadas[k];
        const r = await app.chama(metodo, url, corpo);
        assert.ok(r.status >= 200 && r.status < 300, `${rotulo}: status ${r.status}`);
        const lista = chamadas[chave] || [];
        assert.equal(lista.length, 1, `${rotulo}: ${chave} deveria ser chamado uma vez`);
        assert.equal(lista[0][0], provedor, `${rotulo}: o primeiro argumento deve ser o banco do provedor`);
        if (confere) confere(lista[0]);
    }
});

test('abrir chamado passa o banco do provedor e o id novo para a classificacao da IA', async (t) => {
    const app = await subir();
    t.after(() => app.close());
    classificar.length = 0;
    const r = await app.chama('POST', '/api/portal/tickets', { titulo: 'Ar nao gela', descricao: 'O equipamento da sala 2 parou de gelar' });
    assert.equal(r.status, 201);
    assert.equal(classificar.length, 1);
    assert.equal(classificar[0][0], provedor);
    assert.deepEqual(classificar[0][1], { chamadoId: 'ch_novo' });
});

test('routes/portal.js nao importa database.js: pede o banco ao provedor', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'portal.js'), 'utf8');
    assert.ok(!/require\((['"])\.\.\/database\1\)/.test(src), 'portal.js ainda importa database.js');
    assert.ok(!/\bdbGet\b/.test(src), 'portal.js ainda menciona dbGet');
    assert.ok(/require\((['"])\.\.\/db\/provedor\1\)/.test(src), 'portal.js deve pedir o banco ao provedor');
});
