'use strict';
// Fase 5: a ficha do colaborador (admin/rh-colaborador.html) deixou de ser um arquivo de 818 linhas e passou a ser
// 2 arquivos carregados em ordem, no mesmo escopo global. Estes testes travam que a divisao nao mudou nenhuma
// linha de codigo, que a ordem das tags esta certa e que as 2 partes carregam juntas.
//
// A pagina termina com o init (`initSidebar(); carregar();`), que so pode rodar depois de TODAS as funcoes e
// constantes existirem; por isso fica na ultima parte. Sessao e bloco do CSP ficam na primeira.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { PARTES, lerTelaRhColaborador, RAIZ } = require('./_telaRhColaborador');

// sha256 do admin__rh-colaborador.js original (818 linhas, fim de linha LF), antes da divisao
const SHA_ORIGINAL = 'd0da85f4adfa1d3ee095dd2eed1b008e76de0e0b4c5d9f545a4ab4facc9b51d4';

const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8').replace(/\r\n/g, '\n');

test('ficha do colaborador dividida: juntas, as 2 partes sao identicas ao arquivo original', () => {
    const junto = lerTelaRhColaborador().replace(/\r\n/g, '\n');
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('ficha do colaborador dividida: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const p of PARTES) {
        const fonte = ler(p);
        assert.ok(fonte.split('\n').length <= 450, `${p} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(fonte, { filename: p }), `${p} com erro de sintaxe`);
    }
});

test('ficha do colaborador dividida: a pagina carrega as 2 partes, em ordem, uma vez cada e com ?v', () => {
    const html = fs.readFileSync(path.join(RAIZ, 'admin', 'rh-colaborador.html'), 'utf8');
    const tags = [...html.matchAll(/<script src="\.\.\/js\/pages\/(admin__rh-colaborador[^"?]*)(\?v=\d+)?"><\/script>/g)];
    assert.deepEqual(tags.map((m) => m[1]), PARTES);
    for (const m of tags) assert.ok(m[2], `${m[1]} sem ?v= (cache do navegador misturaria versoes)`);
    assert.equal((html.match(/admin__rh-colaborador\.js/g) || []).length, 1, 'tag antiga duplicada');
    assert.ok(html.indexOf('js/http.js') > 0 && html.indexOf('js/http.js') < html.indexOf('admin__rh-colaborador.js'), 'http.js precisa vir antes');
});

test('ficha do colaborador dividida: sessao, bloco do CSP e api() na parte 1; init so na ultima', () => {
    const p1 = ler(PARTES[0]);
    assert.ok(/window\.__cspScope/.test(p1), 'bloco do CSP saiu da primeira parte');
    assert.ok(/^const session = auth\.protect\(\['superadmin', 'admin', 'rh', 'tecnico', 'tech', 'financeiro'\]\);$/m.test(p1), 'auth.protect saiu da primeira parte');
    assert.ok(/^async function api\(method, url, body\) \{$/m.test(p1), 'api() saiu da primeira parte (httpTelas depende dela)');
    assert.ok(/^async function carregar\(\) \{$/m.test(p1), 'carregar() saiu da primeira parte');
    PARTES.forEach((p, i) => {
        const fonte = ler(p);
        const init = /^initSidebar\(\);$/m.test(fonte) && /^carregar\(\);$/m.test(fonte);
        assert.equal(init, i === PARTES.length - 1, `${p}: init ${init ? 'no lugar errado' : 'faltando'}`);
        if (i > 0) assert.ok(!/auth\.protect\(/.test(fonte), `${p}: auth.protect duplicado`);
    });
});

test('ficha do colaborador dividida: as 2 partes carregam juntas e as funcoes ficam visiveis entre elas', () => {
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, getAttribute: () => '', appendChild() {}, remove() {}, value: '', innerHTML: '', textContent: '', hidden: false, checked: false, disabled: false, files: [], querySelectorAll: () => [] });
    const sb = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
        auth: { protect: () => ({ role: 'admin', name: 'Ana', id: 'u1' }), authHeader: () => ({}) },
        Http: { requisitar: () => new Promise(() => {}), get: () => new Promise(() => {}), baixar: () => new Promise(() => {}) },
        esc: (s) => String(s == null ? '' : s), toast() {}, openModal() {}, closeModal() {}, initSidebar() {},
        URLSearchParams, DOMParser: function DOMParser() {}, NodeFilter: { SHOW_TEXT: 4 }, FormData: function FormData() {}, URL,
        document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [], createElement: el, createTextNode: () => ({}), createDocumentFragment: () => ({ appendChild() {} }), body: el(), addEventListener() {} },
        getSelection: () => ({ rangeCount: 0 }),
    };
    sb.window = sb;
    sb.location = { search: '?id=col1', pathname: '/' , href: '' };
    sb.addEventListener = () => {};
    process.on('unhandledRejection', () => {}); // carregar() fica esperando o Http, que nunca responde no sandbox
    vm.createContext(sb);
    PARTES.forEach((p, i) => {
        try { vm.runInContext(ler(p), sb, { filename: p }); } catch (e) {
            // so a ultima parte pode falhar (o init depende de dados reais); a primeira tem que carregar limpa
            assert.equal(i, PARTES.length - 1, `${p} nao carregou: ${e.message}`);
        }
    });
    for (const nome of ['api', 'carregar', 'render', 'ativar', 'abrirEdicao', 'salvarEdicao', 'enviarDocumento', 'baixarDocumento', 'carregarCertificacoes', 'salvarCertificacao', 'carregarDesempenho', 'carregarContrato', 'renderContrato', 'gerarContrato', 'enviarContrato', 'cancelarContrato', 'abrirTexto', 'salvarTexto', 'alterarContrato', 'dispensarPendencias']) {
        assert.equal(vm.runInContext(`typeof ${nome}`, sb), 'function', `${nome} nao ficou visivel entre as partes`);
    }
});
