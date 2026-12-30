'use strict';
// Fase 5: a tela de PMOC (admin/pmoc.html) saiu de um arquivo de 723 linhas para 3 carregados em ordem.
// Estes testes travam a divisao: nada se perdeu, a ordem das tags esta certa e as partes funcionam juntas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = ['admin__pmoc.js', 'admin__pmoc-agenda.js', 'admin__pmoc-config.js'];
const SHA_ORIGINAL = 'e3090330aadc983261e820ccbd24c906028c3b12b7390b3182e869e37bbb5c12';
const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
const html = () => fs.readFileSync(path.join(RAIZ, 'admin', 'pmoc.html'), 'utf8').replace(/\r\n/g, '\n');

// Corpo de cada parte sem o comentario de cabecalho das partes 2 e 3, em linhas com \n.
function corpo(arq, i) {
    const linhas = ler(arq).replace(/\r\n/g, '\n').split('\n');
    linhas.pop();
    if (i > 0) linhas.shift();
    return linhas;
}

test('pmoc dividido: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap(corpo).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('pmoc dividido: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const arq of PARTES) {
        const texto = ler(arq);
        assert.ok(texto.split('\n').length <= 450, `${arq} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(texto, { filename: arq }), `${arq} com erro de sintaxe`);
    }
});

test('pmoc dividido: a pagina carrega as 3 partes, em ordem, uma vez cada, com ?v e depois do http.js', () => {
    const h = html();
    const posicoes = PARTES.map((arq) => {
        const tag = `<script src="../js/pages/${arq}?v=20261230"></script>`;
        assert.equal(h.split(tag).length, 2, `${arq}: tag deve aparecer uma vez, com ?v`);
        return h.indexOf(tag);
    });
    assert.deepEqual([...posicoes].sort((a, b) => a - b), posicoes, 'partes fora de ordem');
    assert.equal(h.split('js/pages/admin__pmoc.js"').length, 1, 'sobrou a tag antiga sem ?v');
    const http = h.indexOf('<script src="../js/http.js');
    assert.ok(http > -1 && http < posicoes[0], 'http.js precisa vir antes das partes');
});

test('pmoc dividido: CSP, estado, api e equipamentos na parte 1; agenda e checklist na parte 2; configuracoes, relatorio e ouvintes finais na parte 3', () => {
    const [p1, p2, p3] = PARTES.map((a, i) => corpo(a, i).join('\n'));
    assert.match(p1, /window\.__cspScope/);
    for (const n of ["let currentTab = 'equipamentos'", 'let equipPage', 'let clientesCache', "document.addEventListener('DOMContentLoaded'",
        'function switchTab', 'async function api(', 'async function loadKpis', 'async function loadEquipamentos', 'async function saveEquipamento', 'function calcKw']) {
        assert.ok(p1.includes(n), `parte 1 sem ${n}`);
        assert.ok(!p2.includes(n) && !p3.includes(n), `${n} fora da parte 1`);
    }
    for (const n of ['async function loadAgenda', 'async function reagendar', 'async function openExecModal', 'async function executarManutencao', 'async function loadChecklist', 'async function deleteChecklistItem']) {
        assert.ok(p2.includes(n), `parte 2 sem ${n}`);
        assert.ok(!p1.includes(n) && !p3.includes(n), `${n} fora da parte 2`);
    }
    for (const n of ['async function loadConfigs', 'async function saveConfigs', 'async function gerarRelatorio', 'function escHtml', 'function fmtDate', 'function openModal', 'function toast']) {
        assert.ok(p3.includes(n), `parte 3 sem ${n}`);
        assert.ok(!p1.includes(n) && !p2.includes(n), `${n} fora da parte 3`);
    }
    // Http: a chamada do api() fica na parte 1, a da execucao da manutencao na parte 2, e nenhuma na parte 3
    assert.ok(p1.includes("return Http.requisitar(opts.method || 'GET', url, opts.body);"));
    assert.ok(p2.includes('const m = await Http.get(`/api/pmoc/manutencoes/${id}`);'));
    assert.equal((p1.match(/Http\./g) || []).length, 1);
    assert.equal((p2.match(/Http\./g) || []).length, 1);
    assert.ok(!/Http\./.test(p3));
    // ouvintes finais: so na ultima parte, e sao os ultimos comandos
    for (const n of ["querySelectorAll('.modal-overlay')", "getElementById('hamburger')"]) {
        assert.ok(p3.includes(n), `parte 3 sem ${n}`);
        assert.ok(!p1.includes(n) && !p2.includes(n), `${n} fora da parte 3`);
    }
    assert.ok(p3.indexOf("querySelectorAll('.modal-overlay')") > p3.indexOf('function toast'), 'ouvinte dos modais deve vir depois dos utilitarios');
    assert.ok(p3.indexOf("getElementById('hamburger')") > p3.indexOf("querySelectorAll('.modal-overlay')"), 'o menu e o ultimo ouvinte');
    const ultimas = corpo(PARTES[2], 2).map((l) => l.trim()).filter(Boolean);
    assert.equal(ultimas[ultimas.length - 1], '});');
});

test('pmoc dividido: as 3 partes carregam juntas e as funcoes ficam visiveis entre elas', () => {
    const el = () => new Proxy(function () {}, {
        get: (_, k) => (k === 'addEventListener' ? (ev) => escutas.push(ev) : k === Symbol.toPrimitive ? () => '' : ['value', 'innerHTML', 'textContent', 'className', 'id'].includes(k) ? '' : k === 'checked' ? false : k === 'length' ? 0 : el()),
        set: () => true,
        apply: () => el(),
    });
    const escutas = [];
    const document = new Proxy({}, {
        get: (_, k) => (k === 'addEventListener' ? (ev) => escutas.push(ev) : el()),
    });
    const sandbox = {
        window: {}, document, console,
        auth: { protect: () => ({ role: 'admin', nome: 'T' }), getToken: () => 't', logout() {} },
        Http: { get: async () => ({}), post: async () => ({}), requisitar: async () => ({}), baixar: async () => ({}) },
        initSidebar() {}, debounce: (f) => f, fetch: async () => ({ ok: true, json: async () => ({}) }),
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        setTimeout, clearTimeout, URL, URLSearchParams, Blob, alert() {}, confirm: () => true, prompt: () => null,
        navigator: {}, location: { href: '' }, Intl, Date, JSON, Math, Set, Number,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    const faltou = [];
    for (const arq of PARTES) {
        try { new vm.Script(ler(arq), { filename: arq }).runInContext(sandbox); } catch (e) { faltou.push(`${arq}: ${e.message}`); }
    }
    assert.deepEqual(faltou, [], 'as partes devem carregar sem erro: ' + faltou.join(' | '));
    for (const fn of ['switchTab', 'api', 'loadKpis', 'loadEquipamentos', 'renderEquipamentos', 'openEquipModal', 'editEquip', 'saveEquipamento',
        'deleteEquip', 'viewEquip', 'calcKw', 'loadAgenda', 'renderAgenda', 'reagendar', 'openExecModal', 'loadManutForExec', 'setClResult',
        'executarManutencao', 'loadChecklist', 'renderChecklist', 'saveChecklistItem', 'deleteChecklistItem', 'loadConfigs', 'saveConfigs',
        'gerarRelatorio', 'renderRelatorioPreview', 'escHtml', 'fmtDate', 'openModal', 'closeModal', 'toast']) {
        assert.equal(vm.runInContext(`typeof ${fn}`, sandbox), 'function', `${fn} nao ficou visivel entre as partes`);
    }
    assert.ok(escutas.includes('DOMContentLoaded'), 'DOMContentLoaded nao foi registrado');
    assert.ok(escutas.includes('click'), 'ouvinte de clique do menu nao foi registrado');
    assert.equal(vm.runInContext('currentTab', sandbox), 'equipamentos');
});
