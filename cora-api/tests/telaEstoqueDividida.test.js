'use strict';
// Fase 5: a tela de estoque (admin/inventory.html) deixou de ser um arquivo de 1992 linhas e passou a ser
// 7 arquivos carregados em ordem, no mesmo escopo global. Estes testes travam que a divisao nao mudou
// nenhuma linha de codigo, que a ordem das tags esta certa e que as 7 partes carregam juntas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = [
    'admin__inventory.js',
    'admin__inventory-produto.js',
    'admin__inventory-movimentos.js',
    'admin__inventory-importacao.js',
    'admin__inventory-importacao-previa.js',
    'admin__inventory-leitura.js',
    'admin__inventory-categorias.js',
];
// sha256 do admin__inventory.js original (1992 linhas, fim de linha LF), antes da divisao
const SHA_ORIGINAL = '679f042bf0941e1ef6347db215c931b0d9e656583f878c52dd6b1aba1e39abec';

const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8').replace(/\r\n/g, '\n');
const corpo = (arq, i) => { const l = ler(arq).split('\n'); l.pop(); if (i > 0) l.shift(); return l; };

test('estoque dividido: juntas, as 7 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap((p, i) => corpo(p, i)).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('estoque dividido: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const p of PARTES) {
        const fonte = ler(p);
        assert.ok(fonte.split('\n').length <= 450, `${p} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(fonte, { filename: p }), `${p} com erro de sintaxe`);
    }
});

test('estoque dividido: a pagina carrega as 7 partes, em ordem, uma vez cada e com ?v', () => {
    const html = fs.readFileSync(path.join(RAIZ, 'admin', 'inventory.html'), 'utf8');
    const tags = [...html.matchAll(/<script src="\.\.\/js\/pages\/(admin__inventory[^"?]*)(\?v=\d+)?"><\/script>/g)];
    assert.deepEqual(tags.map((m) => m[1]), PARTES);
    for (const m of tags) assert.ok(m[2], `${m[1]} sem ?v= (cache do navegador misturaria versoes)`);
    assert.equal((html.match(/admin__inventory\.js/g) || []).length, 1, 'tag antiga duplicada');
});

test('estoque dividido: o disparo ao carregar a pagina e o bloco do CSP ficam nas pontas certas', () => {
    assert.ok(/window\.__cspScope/.test(ler(PARTES[0])), 'bloco do CSP saiu da primeira parte');
    assert.ok(/auth\.protect\(/.test(ler(PARTES[0])), 'auth.protect saiu da primeira parte');
    PARTES.forEach((p, i) => {
        const tem = /window\.addEventListener\('load'/.test(ler(p));
        assert.equal(tem, i === PARTES.length - 1, `${p}: addEventListener('load') ${tem ? 'no lugar errado' : 'faltando'}`);
    });
});

test('estoque dividido: cada funcao de nivel superior existe uma so vez por parte e as 7 carregam juntas', () => {
    const mem = {};
    const ouvintes = {};
    const sb = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout,
        auth: { protect: () => ({ role: 'admin', name: 'Ana' }) },
        localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
        document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: () => ({ style: {}, classList: { add() {}, remove() {} } }) },
    };
    sb.window = sb;
    sb.addEventListener = (ev, fn) => { (ouvintes[ev] = ouvintes[ev] || []).push(fn); };
    vm.createContext(sb);
    for (const p of PARTES) vm.runInContext(ler(p), sb, { filename: p });
    for (const nome of ['renderTable', 'openProductModal', 'confirmEntry', 'runImportFinal', 'parseXlsx', 'openCategoriesModal', 'exportToCsv', 'viewDetail']) {
        assert.equal(vm.runInContext(`typeof ${nome}`, sb), 'function', `${nome} nao ficou visivel entre as partes`);
    }
    assert.equal((ouvintes.load || []).length, 1, 'deve haver um unico disparo de load');
});

test('estoque dividido: movimentos ficam na parte 3 e o assistente de importacao na parte 5', () => {
    const [, produto, movimentos, importacao, previa] = PARTES.map((p, i) => corpo(p, i).join('\n'));
    for (const n of ['async function openProductModal', 'async function saveProduct', 'function confirmDeleteProduct', 'function confirmCustom']) {
        assert.ok(produto.includes(n), `produto sem ${n}`);
        assert.ok(!movimentos.includes(n), `${n} nao pode estar em movimentos`);
    }
    for (const n of ['let entryProductId', 'function confirmEntry', 'function confirmExit', 'function confirmAdj', 'function viewDetail']) {
        assert.ok(movimentos.includes(n), `movimentos sem ${n}`);
        assert.ok(!produto.includes(n), `${n} nao pode estar em produto`);
    }
    for (const n of ['let extractedSup', 'function extractSupplierFromXml', 'function handleImportClick', 'function renderImportHistory', 'function downloadImportLog']) {
        assert.ok(importacao.includes(n), `importacao sem ${n}`);
        assert.ok(!previa.includes(n), `${n} nao pode estar na previa`);
    }
    for (const n of ['function showStep', 'function processImportPreviewData', 'function renderImportPreview', 'async function runImportFinal', 'function finishImport']) {
        assert.ok(previa.includes(n), `previa sem ${n}`);
        assert.ok(!importacao.includes(n), `${n} nao pode estar na importacao`);
    }
});
