'use strict';
// Fase 4 (PR 4.14): sete rotas de contratos/CRM deixam de importar database.js e usam o banco do provedor;
// as duas consultas soltas (esteira e webhook da Autentique) moram em services/contratos/assinaturaDados.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/contratos/assinaturaDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpo(sql), params }); return get; },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return all !== undefined ? all : []; },
    };
}

test('documentosDoContrato: do contrato, em ordem de criacao, so os campos da lista', async () => {
    const db = bancoFalso({ all: [{ tipo: 'pdf' }] });
    assert.deepEqual(await Dados.documentosDoContrato(db, 'c1'), [{ tipo: 'pdf' }]);
    assert.equal(db.chamadas[0].via, 'dbAll');
    assert.equal(db.chamadas[0].sql, 'SELECT tipo, nome, tamanho, criado_em FROM contrato_documentos WHERE contrato_id = ? ORDER BY criado_em');
    assert.deepEqual(db.chamadas[0].params, ['c1']);
});

test('contratoPorDocumentoAutentique: pelo id do documento na Autentique', async () => {
    const db = bancoFalso({ get: { id: 'ct1' } });
    assert.deepEqual(await Dados.contratoPorDocumentoAutentique(db, 'doc-1'), { id: 'ct1' });
    assert.equal(db.chamadas[0].via, 'dbGet');
    assert.equal(db.chamadas[0].sql, 'SELECT * FROM contratos WHERE autentique_document_id = ?');
    assert.deepEqual(db.chamadas[0].params, ['doc-1']);
});

const src = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const ROTAS = ['crm-webhook', 'contratos-visitas', 'contratos-config', 'contratos-alteracoes', 'contratos-cobranca',
    'contratos-esteira', 'contratos-autentique-webhook'];

test('as sete rotas nao importam mais database.js e usam o banco do provedor', () => {
    for (const nome of ROTAS) {
        const s = src(`routes/${nome}.js`);
        assert.ok(!/require\('\.\.\/database'\)/.test(s), `${nome}: ainda importa database.js`);
        assert.ok(s.includes("const db = require('../db/provedor');"), `${nome}: banco do provedor`);
        assert.ok(!/\bdb\.(dbGet|dbAll|dbRun)\(/.test(s), `${nome}: ainda consulta direto`);
    }
});

test('routes/contratos-esteira.js: documentos vem do servico e o resto do painel continua na rota', () => {
    const s = src('routes/contratos-esteira.js');
    assert.ok(s.includes("const AssinaturaDados = require('../services/contratos/assinaturaDados');"));
    assert.ok(s.includes('const docs = await AssinaturaDados.documentosDoContrato(db, p.contrato.id);'));
    assert.ok(!/\bSELECT\b\s/.test(s.replace(/\/\*[\s\S]*?\*\//g, '')), 'ainda tem SQL na rota');
    assert.match(s, /documentos: docs \|\| \[\], aceite,/);
    assert.match(s, /uso: await Assinatura\.usoDoMes\(db\)/);
});

test('routes/contratos-autentique-webhook.js: contrato vem do servico e o repasse ao fluxo antigo continua', () => {
    const s = src('routes/contratos-autentique-webhook.js');
    assert.ok(s.includes("const AssinaturaDados = require('../services/contratos/assinaturaDados');"));
    assert.ok(s.includes('contrato = await AssinaturaDados.contratoPorDocumentoAutentique(db, id);'));
    assert.ok(!/\bSELECT\b\s/.test(s.replace(/\/\*[\s\S]*?\*\//g, '')), 'ainda tem SQL na rota');
    assert.match(s, /if \(!contrato\) return next\(\);/);
    assert.match(s, /return res\.status\(401\)\.json\(\{ success: false, error: 'Assinatura inv/);
});

test('routes/crm-webhook.js: o banco do provedor vai para o processamento da entrega', () => {
    const s = src('routes/crm-webhook.js');
    assert.ok(s.includes("Venda.processarEntrega(db, { corpo, deliveryId, tenantId: Config.texto('CRM_WEBHOOK_TENANT') })"));
});
