'use strict';
// Fase 5: a tela de cobrancas (admin/cobrancas.html) deixou de ser um arquivo de 971 linhas e passou a ser
// 3 arquivos carregados em ordem, no mesmo escopo global. Estes testes travam que a divisao nao mudou
// nenhuma linha de codigo, que a ordem das tags esta certa e que as 3 partes carregam juntas.
//
// Cuidado proprio desta tela: init() roda no carregamento (linha 64 do original) e chama, ja na primeira
// parte, as funcoes que montam a lista. Tudo o que o init() e o carregamento usam ficam na parte 1.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = [
    'admin__cobrancas.js',
    'admin__cobrancas-emissao.js',
    'admin__cobrancas-config.js',
];
// sha256 do admin__cobrancas.js original (971 linhas, fim de linha LF), antes da divisao
const SHA_ORIGINAL = '8845957c2eca5f9dcde1cf45f2f9aeb64e5c04d0381c5eb5a7a65e8fff3d8f00';

const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8').replace(/\r\n/g, '\n');
const corpo = (arq, i) => { const l = ler(arq).split('\n'); l.pop(); if (i > 0) l.shift(); return l; };

test('cobrancas divididas: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap((p, i) => corpo(p, i)).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('cobrancas divididas: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const p of PARTES) {
        const fonte = ler(p);
        assert.ok(fonte.split('\n').length <= 450, `${p} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(fonte, { filename: p }), `${p} com erro de sintaxe`);
    }
});

test('cobrancas divididas: a pagina carrega as 3 partes, em ordem, uma vez cada e com ?v', () => {
    const html = fs.readFileSync(path.join(RAIZ, 'admin', 'cobrancas.html'), 'utf8');
    const tags = [...html.matchAll(/<script src="\.\.\/js\/pages\/(admin__cobrancas[^"?]*)(\?v=\d+)?"><\/script>/g)];
    assert.deepEqual(tags.map((m) => m[1]), PARTES);
    for (const m of tags) assert.ok(m[2], `${m[1]} sem ?v= (cache do navegador misturaria versoes)`);
    assert.equal((html.match(/admin__cobrancas\.js/g) || []).length, 1, 'tag antiga duplicada');
});

test('cobrancas divididas: o que o init() usa no carregamento fica todo na parte 1', () => {
    const p1 = ler(PARTES[0]);
    assert.ok(/^ {8}init\(\);$/m.test(p1), 'a chamada init() saiu da parte 1');
    for (const nome of ['init', 'loadKPIs', 'loadCobrancas', 'renderCharts', 'populateContratos', 'populateBancos', 'setDefaultDueDate', 'atualizarFormaAsaas', 'renderTable', 'api']) {
        assert.ok(new RegExp(`^ {8}(async )?function ${nome}\\(`, 'm').test(p1), `${nome} nao esta na parte 1 e o init() precisa dele no carregamento`);
    }
    for (const p of PARTES.slice(1)) assert.ok(!/^ {8}init\(\);$/m.test(ler(p)), `${p}: init() no lugar errado`);
});

test('cobrancas divididas: initSidebar so na ultima parte, CSP e sessao na primeira', () => {
    assert.ok(/window\.__cspScope/.test(ler(PARTES[0])), 'bloco do CSP saiu da primeira parte');
    assert.ok(/auth\.protect\(\['admin', 'superadmin', 'financeiro'\]\)/.test(ler(PARTES[0])), 'auth.protect saiu da primeira parte');
    PARTES.forEach((p, i) => {
        const tem = /^ {8}initSidebar\(\);$/m.test(ler(p));
        assert.equal(tem, i === PARTES.length - 1, `${p}: initSidebar ${tem ? 'no lugar errado' : 'faltando'}`);
    });
});

test('cobrancas divididas: as 3 partes carregam juntas e as funcoes ficam visiveis entre elas', () => {
    process.on('unhandledRejection', () => {}); // o init() async para no primeiro await (Http nunca responde)
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, getAttribute: () => '', appendChild() {}, dispatchEvent() {}, value: '', innerHTML: '', textContent: '', hidden: false, checked: false });
    const mem = {};
    const sb = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
        auth: { protect: () => ({ role: 'admin', name: 'Ana', id: 'u1' }), authHeader: () => ({}) },
        Http: { requisitar: () => new Promise(() => {}), get: () => new Promise(() => {}), post: () => new Promise(() => {}), baixar: () => new Promise(() => {}) },
        localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
        db: { get: () => [], find: () => null, getAll: () => [], list: () => [] },
        initSidebar() {}, URLSearchParams, Event: function Event() {},
        document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), title: '', addEventListener() {} },
    };
    sb.window = sb;
    sb.location = { search: '', pathname: '/' };
    sb.history = { replaceState() {} };
    sb.addEventListener = () => {};
    vm.createContext(sb);
    PARTES.forEach((p) => vm.runInContext(ler(p), sb, { filename: p }));
    for (const nome of ['init', 'loadCobrancas', 'renderTable', 'emitirCobranca', 'verDetalhe', 'cancelar', 'openAgingReport', 'openExtrato', 'switchTab', 'loadProviders', 'saveConfig', 'syncCobrancas', 'exportCSV', 'openModal', 'openExecutiveSummary', 'loadWebhooks']) {
        assert.equal(vm.runInContext(`typeof ${nome}`, sb), 'function', `${nome} nao ficou visivel entre as partes`);
    }
});
