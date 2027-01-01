'use strict';
// Fase 5: a tela de chamados do escritorio (admin/tickets.html) deixou de ser um arquivo de 1224 linhas e
// passou a ser 4 arquivos carregados em ordem, no mesmo escopo global. Estes testes travam que a divisao
// nao mudou nenhuma linha de codigo, que a ordem das tags esta certa e que as 4 partes carregam juntas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { PARTES, lerTelaTickets, RAIZ } = require('./_telaTickets');

// sha256 do conjunto das 4 partes (fim de linha LF). Nasceu igual ao admin__tickets.js original de 1224 linhas, antes
// da divisao. Muda de proposito a cada alteracao da tela: quem mexe nas partes atualiza o valor no mesmo commit.
// Historico: bba4fcf4... (divisao, sem mudar linha) -> fa654eb2... (botao e pop-up "Trocar cliente") -> d72f99fb...
// (status atualiza o detalhe inteiro e o cartao "Historico do chamado").
const SHA_ORIGINAL = '7c5aed87bf258edc74d56c438645901fac9c0fad582f76040f78171b305cfcb7';

const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8').replace(/\r\n/g, '\n');

test('chamados divididos: juntas, as 4 partes sao identicas ao arquivo original', () => {
    const junto = lerTelaTickets().replace(/\r\n/g, '\n');
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('chamados divididos: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const p of PARTES) {
        const fonte = ler(p);
        assert.ok(fonte.split('\n').length <= 600, `${p} passou de 600 linhas`);
        assert.doesNotThrow(() => new vm.Script(fonte, { filename: p }), `${p} com erro de sintaxe`);
    }
});

test('chamados divididos: a pagina carrega as 4 partes, em ordem, uma vez cada e com ?v', () => {
    const html = fs.readFileSync(path.join(RAIZ, 'admin', 'tickets.html'), 'utf8');
    const tags = [...html.matchAll(/<script src="\.\.\/js\/pages\/(admin__tickets[^"?]*)(\?v=\d+)?"><\/script>/g)];
    assert.deepEqual(tags.map((m) => m[1]), PARTES);
    for (const m of tags) assert.ok(m[2], `${m[1]} sem ?v= (cache do navegador misturaria versoes)`);
    const api = html.indexOf('../js/chamados-api.js');
    assert.ok(api > 0 && api < html.indexOf('../js/pages/admin__tickets.js'), 'chamados-api.js precisa vir antes da tela');
});

test('chamados divididos: a carga inicial fica so na ultima parte e o bloco do CSP e a sessao na primeira', () => {
    assert.ok(/window\.__cspScope/.test(ler(PARTES[0])), 'bloco do CSP saiu da primeira parte');
    assert.ok(/auth\.protect\(/.test(ler(PARTES[0])), 'auth.protect saiu da primeira parte');
    PARTES.forEach((p, i) => {
        const fonte = ler(p);
        const tem = /^ {8}loadAllTickets\(\);$/m.test(fonte) && /setInterval\(loadAllTickets/.test(fonte);
        assert.equal(tem, i === PARTES.length - 1, `${p}: carga inicial ${tem ? 'no lugar errado' : 'faltando'}`);
    });
});

test('chamados divididos: as 4 partes carregam juntas e as funcoes ficam visiveis entre elas', () => {
    const ouvintes = {};
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, appendChild() {}, value: '', innerHTML: '', textContent: '' });
    const mem = {};
    const sb = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
        auth: { protect: () => ({ role: 'admin', name: 'Ana', id: 'u1' }) },
        localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
        db: { find: () => null, get: () => [], getAll: () => [], list: () => [], findAll: () => [], filter: () => [] },
        initSidebar() {},
        document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), addEventListener(ev, fn) { (ouvintes[ev] = ouvintes[ev] || []).push(fn); } },
    };
    sb.window = sb;
    sb.addEventListener = () => {};
    vm.createContext(sb);
    // as partes definem as funcoes; a carga inicial (ultima linha da ultima parte) pode reclamar de stubs, o que nao importa aqui
    PARTES.forEach((p, i) => {
        try { vm.runInContext(ler(p), sb, { filename: p }); } catch (e) {
            assert.equal(i, PARTES.length - 1, `${p} falhou ao carregar: ${e.message}`);
        }
    });
    for (const nome of ['setView', 'renderTable', 'viewTicket', 'changeStatus', 'addComment', 'reassign', 'openRetornoModal', 'confirmTransfer', 'createTicket', 'exportTickets', 'approvePart', 'renderProposalApproval', 'loadAllTickets']) {
        assert.equal(vm.runInContext(`typeof ${nome}`, sb), 'function', `${nome} nao ficou visivel entre as partes`);
    }
});
