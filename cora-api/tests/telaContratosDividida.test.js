'use strict';
// Fase 5: a tela de contratos (admin/contracts.html) deixou de ser um arquivo de 797 linhas e passou a ser
// 3 arquivos carregados em ordem, no mesmo escopo global. Estes testes travam que a divisao nao mudou nenhuma
// linha de codigo, que a ordem das tags esta certa e que as 3 partes carregam juntas.
//
// Cuidados proprios desta tela: o DOMContentLoaded da parte 1 chama funcoes das 3 partes (so depois que todas
// carregaram); os ouvintes de clique e do menu ficam no fim da ultima parte; toggleRenovacao, onTipoChange e
// calcAnual existem duas vezes (cadastro e utilitarios) e a ultima definicao e a que vale, como no original.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { PARTES, lerTelaContratos, RAIZ } = require('./_telaContratos');

// sha256 do admin__contracts.js original (797 linhas, fim de linha LF), antes da divisao
const SHA_ORIGINAL = '395c42b596e0b0d2c641323a94ae262367704a667742e5fe4554d99303a7017d';

const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8').replace(/\r\n/g, '\n');

test('contratos divididos: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = lerTelaContratos().replace(/\r\n/g, '\n');
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('contratos divididos: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const p of PARTES) {
        const fonte = ler(p);
        assert.ok(fonte.split('\n').length <= 450, `${p} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(fonte, { filename: p }), `${p} com erro de sintaxe`);
    }
});

test('contratos divididos: a pagina carrega as 3 partes, em ordem, uma vez cada, com ?v e depois do http.js', () => {
    const html = fs.readFileSync(path.join(RAIZ, 'admin', 'contracts.html'), 'utf8');
    const tags = [...html.matchAll(/<script src="\.\.\/js\/pages\/(admin__contracts[^"?]*)(\?v=\d+)?"><\/script>/g)];
    assert.deepEqual(tags.map((m) => m[1]), PARTES);
    for (const m of tags) assert.ok(m[2], `${m[1]} sem ?v= (cache do navegador misturaria versoes)`);
    assert.equal((html.match(/admin__contracts\.js/g) || []).length, 1, 'tag antiga duplicada');
    const pos = (s) => html.indexOf(s);
    assert.ok(pos('js/api-auth.js') < pos('js/http.js') && pos('js/http.js') < pos('pages/admin__contracts.js'), 'http.js precisa vir antes das partes');
});

test('contratos divididos: bloco do CSP, estado, api() e DOMContentLoaded na parte 1; Http.post do cadastro na parte 2; ouvintes no fim da ultima', () => {
    const p1 = ler(PARTES[0]);
    assert.ok(/window\.__cspScope/.test(p1), 'bloco do CSP saiu da primeira parte');
    assert.ok(/^const TIPOS = \{/m.test(p1) && /^let currentTab = 'contratos';$/m.test(p1), 'estado saiu da primeira parte');
    for (const nome of ['api', 'ensureLoggedIn', 'refreshAccessToken', 'loadContratos', 'renderContratos', 'loadRmrKpis']) {
        assert.ok(new RegExp(`^(async )?function ${nome}\\(`, 'm').test(p1), `${nome} nao esta na parte 1`);
    }
    assert.ok(/^document\.addEventListener\('DOMContentLoaded'/m.test(p1), 'DOMContentLoaded saiu da primeira parte');
    assert.ok(/Http\.post\('\/api\/contratos', body, \{ tempoMs: 60000 \}\)/.test(ler(PARTES[1])), 'criar contrato saiu da parte 2');
    const ultima = ler(PARTES[2]).trimEnd().split('\n');
    assert.match(ultima[ultima.length - 2], /^document\.querySelectorAll\('\.modal-overlay'\)/, 'ouvinte dos modais nao e o penultimo comando da ultima parte');
    assert.match(ultima[ultima.length - 1], /^document\.getElementById\('hamburger'\)/, 'ouvinte do menu nao e o ultimo comando da ultima parte');
    PARTES.forEach((p, i) => {
        const f = ler(p);
        assert.equal(/^document\.addEventListener\('DOMContentLoaded'/m.test(f), i === 0, `${p}: DOMContentLoaded no lugar errado`);
        assert.equal(/^document\.addEventListener\('click', async \(ev\) =>/m.test(f), i === PARTES.length - 1, `${p}: ouvinte do PDF no lugar errado`);
    });
});

test('contratos divididos: as 3 partes carregam juntas e as funcoes ficam visiveis entre elas', () => {
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, getAttribute: () => '', appendChild() {}, remove() {}, value: '', innerHTML: '', textContent: '', hidden: false, checked: false, disabled: false, options: [], selectedOptions: [], querySelectorAll: () => [] });
    const mem = {}; const ouvintes = [];
    const sb = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
        Http: { requisitar: () => new Promise(() => {}), get: () => new Promise(() => {}), post: () => new Promise(() => {}), baixar: () => new Promise(() => {}) },
        localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        initSidebar() {}, URLSearchParams, URL, Chart: function Chart() {},
        document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), addEventListener: (t) => ouvintes.push(t) },
    };
    sb.window = sb;
    sb.location = { search: '', pathname: '/', href: '' };
    vm.createContext(sb);
    PARTES.forEach((p) => vm.runInContext(ler(p), sb, { filename: p })); // todas carregam limpas
    assert.deepEqual(ouvintes.sort(), ['DOMContentLoaded', 'click'], 'ouvintes registrados no carregamento');
    for (const nome of ['switchTab', 'api', 'ensureLoggedIn', 'refreshAccessToken', 'loadContratos', 'renderContratos', 'openContratoModal', 'onClienteSearch', 'selecionarCliente', 'saveContrato', 'editContrato', 'cancelarContrato', 'ativarContrato', 'loadVencendo', 'loadRmrCharts', 'escHtml', 'fmtDate', 'fmtCurrency', 'openModal', 'closeModal', 'toast', 'toggleRenovacao', 'onTipoChange', 'calcAnual']) {
        assert.equal(vm.runInContext(`typeof ${nome}`, sb), 'function', `${nome} nao ficou visivel entre as partes`);
    }
    // a definicao duplicada que vale e a da ultima parte (como no arquivo unico, onde a ultima declaracao ganha)
    const doUltimo = ler(PARTES[2]).match(/function toggleRenovacao\(\) \{[\s\S]*?\n\}/)[0];
    assert.equal(vm.runInContext('toggleRenovacao.toString()', sb).replace(/\s+/g, ' '), doUltimo.replace(/\s+/g, ' '));
});
