'use strict';
// Fase 5: a tela de relatorios do escritorio (admin/reports.html) deixou de ser um arquivo de 985 linhas e
// passou a ser 4 arquivos carregados em ordem, no mesmo escopo global. Estes testes travam que a divisao
// nao mudou nenhuma linha de codigo, que a ordem das tags esta certa e que as 4 partes carregam juntas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = [
    'admin__reports.js',
    'admin__reports-docs.js',
    'admin__reports-paineis.js',
    'admin__reports-tecnicos.js',
];
// sha256 do admin__reports.js original (985 linhas, fim de linha LF), antes da divisao
const SHA_ORIGINAL = 'f4cf7f5ddc0faf4c79325f453766832733fa4d6a817b0526637c3cb915fac5bc';

const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8').replace(/\r\n/g, '\n');
const corpo = (arq, i) => { const l = ler(arq).split('\n'); l.pop(); if (i > 0) l.shift(); return l; };

test('relatorios divididos: juntas, as 4 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap((p, i) => corpo(p, i)).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('relatorios divididos: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const p of PARTES) {
        const fonte = ler(p);
        assert.ok(fonte.split('\n').length <= 400, `${p} passou de 400 linhas`);
        assert.doesNotThrow(() => new vm.Script(fonte, { filename: p }), `${p} com erro de sintaxe`);
    }
});

test('relatorios divididos: a pagina carrega as 4 partes, em ordem, uma vez cada e com ?v', () => {
    const html = fs.readFileSync(path.join(RAIZ, 'admin', 'reports.html'), 'utf8');
    const tags = [...html.matchAll(/<script src="\.\.\/js\/pages\/(admin__reports[^"?]*)(\?v=\d+)?"><\/script>/g)];
    assert.deepEqual(tags.map((m) => m[1]), PARTES);
    for (const m of tags) assert.ok(m[2], `${m[1]} sem ?v= (cache do navegador misturaria versoes)`);
    assert.equal((html.match(/admin__reports\.js/g) || []).length, 1, 'tag antiga duplicada');
});

test('relatorios divididos: a carga inicial fica so na ultima parte e o bloco do CSP e a sessao na primeira', () => {
    assert.ok(/window\.__cspScope/.test(ler(PARTES[0])), 'bloco do CSP saiu da primeira parte');
    assert.ok(/auth\.protect\(/.test(ler(PARTES[0])), 'auth.protect saiu da primeira parte');
    PARTES.forEach((p, i) => {
        const fonte = ler(p);
        const tem = /^ {8}loadKPI\(\);$/m.test(fonte) && /^ {8}initSidebar\(\);$/m.test(fonte);
        assert.equal(tem, i === PARTES.length - 1, `${p}: carga inicial ${tem ? 'no lugar errado' : 'faltando'}`);
    });
});

test('relatorios divididos: as 4 partes carregam juntas e as funcoes ficam visiveis entre elas', () => {
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, getAttribute: () => '', appendChild() {}, value: '', innerHTML: '', textContent: '' });
    const mem = {};
    const sb = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
        auth: { protect: () => ({ role: 'admin', name: 'Ana', id: 'u1' }) },
        localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
        db: { get: () => [], find: () => null, getAll: () => [], list: () => [] },
        initSidebar() {},
        document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), addEventListener() {} },
    };
    sb.window = sb;
    sb.addEventListener = () => {};
    vm.createContext(sb);
    // a carga inicial (fim da ultima parte) pode reclamar dos stubs, o que nao importa aqui
    PARTES.forEach((p, i) => {
        try { vm.runInContext(ler(p), sb, { filename: p }); } catch (e) {
            assert.equal(i, PARTES.length - 1, `${p} falhou ao carregar: ${e.message}`);
        }
    });
    for (const nome of ['switchTab', 'loadInventoryReport', 'exportMasterInventory', 'loadDocs', 'submitUploadDoc', 'exportDocHistory', 'mkBarChart', 'loadKPI', 'loadClients', 'loadTransfers', 'renderAudit', 'exportAll', 'renderTechPerf', 'exportTechPerf']) {
        assert.equal(vm.runInContext(`typeof ${nome}`, sb), 'function', `${nome} nao ficou visivel entre as partes`);
    }
});
