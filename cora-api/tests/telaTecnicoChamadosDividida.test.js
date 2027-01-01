'use strict';
// Fase 5: a tela de chamados do tecnico (tech/tickets.html) deixou de ser um arquivo de 925 linhas e passou a ser
// 3 arquivos carregados em ordem, no mesmo escopo global. Estes testes travam que a divisao nao mudou nenhuma
// linha de codigo, que a ordem das tags esta certa e que as 3 partes carregam juntas.
//
// A pagina executa `initSidebar(); renderTable();` no fim do carregamento, entao esse trecho so pode ficar na
// ultima parte; a sessao (auth.protect) e o estado ficam na primeira.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { PARTES_TECH: PARTES, lerTelaTechTickets, RAIZ } = require('./_telaTickets');

// sha256 do tech__tickets.js original (925 linhas, fim de linha LF), antes da divisao
const SHA_ORIGINAL = 'be264b8adfa5c175d90d34d5eaba4ea35e209d5741fc9102aa2f185f475d7a94';

const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8').replace(/\r\n/g, '\n');

test('chamados do tecnico divididos: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = lerTelaTechTickets().replace(/\r\n/g, '\n');
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('chamados do tecnico divididos: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const p of PARTES) {
        const fonte = ler(p);
        assert.ok(fonte.split('\n').length <= 450, `${p} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(fonte, { filename: p }), `${p} com erro de sintaxe`);
    }
});

test('chamados do tecnico divididos: a pagina carrega as 3 partes, em ordem, uma vez cada e com ?v', () => {
    const html = fs.readFileSync(path.join(RAIZ, 'tech', 'tickets.html'), 'utf8');
    const tags = [...html.matchAll(/<script src="\.\.\/js\/pages\/(tech__tickets[^"?]*)(\?v=\d+)?"><\/script>/g)];
    assert.deepEqual(tags.map((m) => m[1]), PARTES);
    for (const m of tags) assert.ok(m[2], `${m[1]} sem ?v= (cache do navegador misturaria versoes)`);
    assert.equal((html.match(/tech__tickets\.js/g) || []).length, 1, 'tag antiga duplicada');
    // continuam depois dos modulos de que dependem e antes do botao do PMOC
    const pos = (s) => html.indexOf(s);
    assert.ok(pos('js/chamados-api.js') > 0 && pos('js/chamados-api.js') < pos('js/pages/tech__tickets.js'));
    assert.ok(pos('js/pages/tech__tickets-ferramentas.js') < pos('js/pages/pmoc-botao.js'));
});

test('chamados do tecnico divididos: sessao, estado e bloco do CSP na parte 1; carga inicial so na ultima', () => {
    const p1 = ler(PARTES[0]);
    assert.ok(/window\.__cspScope/.test(p1), 'bloco do CSP saiu da primeira parte');
    assert.ok(/^ {8}const session = auth\.protect\(\['tecnico'\]\);$/m.test(p1), 'auth.protect saiu da primeira parte');
    assert.ok(/^ {8}let currentDetailId = null, currentView = 'mine';$/m.test(p1), 'estado saiu da primeira parte');
    for (const nome of ['setView', 'renderTable', 'getVisible', 'viewTicket', 'updatePartStatus']) {
        assert.ok(new RegExp(`^ {8}function ${nome}\\(`, 'm').test(p1), `${nome} nao esta na parte 1`);
    }
    PARTES.forEach((p, i) => {
        const tem = /^ {8}initSidebar\(\); renderTable\(\);$/m.test(ler(p));
        assert.equal(tem, i === PARTES.length - 1, `${p}: carga inicial ${tem ? 'no lugar errado' : 'faltando'}`);
        if (i > 0) assert.ok(!/auth\.protect\(/.test(ler(p)), `${p}: auth.protect duplicado`);
    });
});

test('chamados do tecnico divididos: as 3 partes carregam juntas e as funcoes ficam visiveis entre elas', () => {
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, getAttribute: () => '', appendChild() {}, value: '', innerHTML: '', textContent: '', hidden: false, checked: false, disabled: false, querySelectorAll: () => [] });
    const mem = {};
    const sb = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
        auth: { protect: () => ({ role: 'tecnico', name: 'Beto', id: 'u1' }), authHeader: () => ({}) },
        localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
        db: { get: () => [], find: () => null, getAll: () => [], list: () => [], insert() {}, update() {}, remove() {} },
        initSidebar() {}, toast() {}, URLSearchParams, Event: function Event() {},
        document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), title: '', addEventListener() {} },
    };
    sb.window = sb;
    sb.location = { search: '', pathname: '/' };
    sb.addEventListener = () => {};
    vm.createContext(sb);
    PARTES.forEach((p, i) => {
        try { vm.runInContext(ler(p), sb, { filename: p }); } catch (e) {
            // so a ultima parte pode falhar (a carga inicial depende de dados reais); as demais tem que carregar limpas
            assert.equal(i, PARTES.length - 1, `${p} nao carregou: ${e.message}`);
        }
    });
    for (const nome of ['setView', 'renderTable', 'viewTicket', 'updatePartStatus', 'changeStatus', 'addComment', 'createTicket', 'confirmTransfer', 'addPart', 'confirmRemovePart', 'switchDetailTab', 'openChecklistModal', 'addTimeLog', 'toggleTimer', 'stopTimer']) {
        assert.equal(vm.runInContext(`typeof ${nome}`, sb), 'function', `${nome} nao ficou visivel entre as partes`);
    }
});
