'use strict';
// Fase 4 (PRs 4.28 e 4.29): os gerentes da raiz vao para services/<dominio>/. Este teste trava o lugar novo dos que ja
// mudaram: o arquivo nao volta para a raiz, o server.js e o script de isolamento pedem o caminho novo, e o modulo
// carrega (os require internos continuam resolvendo) com a mesma interface publica.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub } = require('./_stubs');

// Sem banco real: o provedor e o tenantAwareDb sao carregados, mas nada consulta o database.js aqui.
stub('database', {
    dbGet: async () => { throw new Error('database.js usado direto'); },
    dbAll: async () => { throw new Error('database.js usado direto'); },
    dbRun: async () => { throw new Error('database.js usado direto'); },
});

const RAIZ = path.join(__dirname, '..');
const MOVIDOS = [
    { nome: 'PmocManager', pasta: 'pmoc', exporta: ['PmocManager'] },
    { nome: 'LeadManager', pasta: 'crm', exporta: ['listLeads', 'getLeadById', 'createLead', 'calculateScore', 'ORIGINS', 'STATUSES'] },
    { nome: 'CotacaoManager', pasta: 'comercial', exporta: ['calcularBTU', 'listarCotacoes', 'criarCotacao', 'obterCotacao', 'atualizarCotacao'] },
    // PR 4.29
    { nome: 'ChamadoManager', pasta: 'chamados', exporta: ['ChamadoManager', 'STATUS', 'MOTIVOS_REABERTURA'] },
    { nome: 'ContratoManager', pasta: 'contratos', exporta: ['ContratoManager', 'TIPOS_CONTRATO', 'FREQUENCIAS'] },
    // exporta a propria classe: confere os metodos do prototype
    { nome: 'CobrancaManager', pasta: 'pagamentos', classe: true, exporta: ['getKPIs', 'getCobranca', 'executarRecorrencias', '_audit'] },
];
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

for (const m of MOVIDOS) {
    test(`${m.nome}: vive em services/${m.pasta}/, nao na raiz, e carrega com a interface de sempre`, () => {
        assert.ok(!fs.existsSync(path.join(RAIZ, `${m.nome}.js`)), `${m.nome}.js voltou para a raiz`);
        assert.ok(fs.existsSync(path.join(RAIZ, 'services', m.pasta, `${m.nome}.js`)));
        const mod = require(`../services/${m.pasta}/${m.nome}`);
        if (m.classe) {
            assert.equal(typeof mod, 'function', `${m.nome} deveria exportar a classe`);
            for (const metodo of m.exporta) assert.equal(typeof mod.prototype[metodo], 'function', `${m.nome} perdeu ${metodo}`);
        } else {
            for (const chave of m.exporta) assert.ok(chave in mod, `${m.nome} nao exporta ${chave}`);
        }
    });

    test(`${m.nome}: usa o provedor e a camada de tenant pelo caminho relativo novo`, () => {
        const src = ler(`services/${m.pasta}/${m.nome}.js`);
        assert.match(src, /require\('\.\.\/\.\.\/db\/provedor'\)/);
        assert.match(src, /require\('\.\.\/\.\.\/infra\/tenantAwareDb'\)/);
        assert.ok(!/require\('\.\/(db|infra)\//.test(src), 'sobrou require relativo da raiz');
    });

    test(`${m.nome}: server.js pede o caminho novo`, () => {
        const server = ler('server.js');
        assert.ok(server.includes(`require('./services/${m.pasta}/${m.nome}')`));
        assert.ok(!server.includes(`require('./${m.nome}')`), 'server.js ainda pede da raiz');
    });
}

test('script de isolamento de tenants usa os caminhos novos', () => {
    const s = ler('scripts/test-tenant-isolation.js');
    assert.ok(s.includes("require('../services/crm/LeadManager')"));
    assert.ok(s.includes("require('../services/comercial/CotacaoManager')"));
    assert.ok(!/require\('\.\.\/(Lead|Cotacao)Manager'\)/.test(s));
});

test('o PmocManager continua instanciavel (server.js faz new PmocManager())', () => {
    const { PmocManager } = require('../services/pmoc/PmocManager');
    assert.equal(typeof PmocManager, 'function');
    const p = new PmocManager();
    assert.equal(typeof p.getPmocKPIs, 'function');
    assert.equal(typeof p.listarEquipamentos, 'function');
});

test('PR 4.29: quem importa Chamado/Cobranca/ContratoManager pede o caminho novo, nunca o da raiz', () => {
    const pedem = [
        ['services/MobileService.js', "require('./chamados/ChamadoManager')"],
        ['routes/contratos.js', "require('../services/contratos/ContratoManager')"],
        ['services/AnalyticsService.js', "require('./contratos/ContratoManager')"],
        ['services/ContractAutomation.js', "require('./contratos/ContratoManager')"],
        ['services/PortalService.js', "require('./contratos/ContratoManager')"],
        ['services/ia/financeiro.js', "require('../contratos/ContratoManager')"],
        ['services/contratos/cobranca.js', "require('../pagamentos/CobrancaManager')"],
        ['scripts/test-tenant-isolation.js', "require('../services/pagamentos/CobrancaManager')"],
        ['scripts/test-tenant-isolation-round2.js', "require('../services/contratos/ContratoManager')"],
    ];
    for (const [arq, esperado] of pedem) {
        const src = ler(arq);
        assert.ok(src.includes(esperado), `${arq} deveria conter ${esperado}`);
        assert.ok(!/require\(['"](\.\.?\/)+(Chamado|Cobranca|Contrato)Manager['"]\)/.test(src), `${arq} ainda pede um gerente da raiz`);
    }
    const server = ler('server.js');
    assert.ok(server.includes("require('./services/chamados/ChamadoManager')"));
    assert.ok(server.includes("require('./services/pagamentos/CobrancaManager')"));
    assert.ok(server.includes("require('./services/contratos/ContratoManager')"));
});
