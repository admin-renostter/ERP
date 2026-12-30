'use strict';
// Fase 5: a tela de modelos de contrato (admin/contract-templates.html) saiu de um arquivo de 484 linhas para 2 carregados em ordem.
// Estes testes travam a divisao: nada se perdeu, a ordem das tags esta certa e as partes funcionam juntas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PARTES, lerTelaModelos } = require('./_telaModelos');

const RAIZ = path.join(__dirname, '..', '..');
// Atualizado em 30/12/2026: openPreview passou a escapar o nome/versao do modelo e a mostrar o erro como texto (so a parte 2 mudou).
const SHA_ORIGINAL = '5c0edd551136cec3502663d3534de5745f189cc6997e951540ed92b424b9ef7b';
const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
const html = () => fs.readFileSync(path.join(RAIZ, 'admin', 'contract-templates.html'), 'utf8').replace(/\r\n/g, '\n');

// Corpo de cada parte sem o comentario de cabecalho da parte 2, em linhas com \n.
function corpo(arq, i) {
    const linhas = ler(arq).replace(/\r\n/g, '\n').split('\n');
    linhas.pop();
    if (i > 0) linhas.shift();
    return linhas;
}

test('modelos de contrato dividido: juntas, as 2 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap(corpo).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
    assert.equal(crypto.createHash('sha256').update(lerTelaModelos().replace(/\r\n/g, '\n')).digest('hex'), SHA_ORIGINAL, 'o helper dos testes devolve o texto original');
});

test('modelos de contrato dividido: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const arq of PARTES) {
        const texto = ler(arq);
        assert.ok(texto.split('\n').length <= 450, `${arq} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(texto, { filename: arq }), `${arq} com erro de sintaxe`);
    }
});

test('modelos de contrato dividido: a pagina carrega as 2 partes, em ordem, uma vez cada, com ?v, depois do api-auth e do http.js', () => {
    const h = html();
    const posicoes = PARTES.map((arq) => {
        const tag = `<script src="../js/pages/${arq}?v=20261230"></script>`;
        assert.equal(h.split(tag).length, 2, `${arq}: tag deve aparecer uma vez, com ?v`);
        return h.indexOf(tag);
    });
    assert.ok(posicoes[0] < posicoes[1], 'partes fora de ordem');
    assert.equal(h.split('js/pages/admin__contract-templates.js"').length, 1, 'sobrou a tag antiga sem ?v');
    for (const antes of ['api-auth.js', 'csp-events.js', 'http.js']) {
        const i = h.indexOf(`<script src="../js/${antes}`);
        assert.ok(i > -1 && i < posicoes[0], `${antes} precisa vir antes das partes`);
    }
});

test('modelos de contrato dividido: estado, lista, modal, abas e CRUD na parte 1; gerar contrato, gerados, seed, preview e inicio na parte 2', () => {
    const [p1, p2] = PARTES.map((a, i) => corpo(a, i).join('\n'));
    assert.match(p1, /window\.__cspScope/);
    for (const n of ["const API = '/api/contract-templates'", 'let templates = []', 'let currentEdit', "let currentTab = 'basic'", 'async function init()', 'async function load()', 'function render()',
        'function escapeHtml', 'function openCreateModal', 'async function openEditModal', 'function closeModal', 'function switchTab', 'async function detectVars', 'async function saveTemplate',
        'async function duplicate', 'async function remove']) {
        assert.ok(p1.includes(n), `parte 1 sem ${n}`);
        assert.ok(!p2.includes(n), `${n} fora da parte 1`);
    }
    for (const n of ['let _gerarTemplateId', 'async function openGerarModal', 'function closeGerarModal', 'async function loadGerarClientes', 'async function loadGerarContratos', 'function renderSigners',
        'function addSigner', 'function removeSigner', 'async function submitGerar', 'async function openGeradosModal', 'async function syncStatus', 'async function seedDefaults',
        'async function openPreview', 'function toast']) {
        assert.ok(p2.includes(n), `parte 2 sem ${n}`);
        assert.ok(!p1.includes(n), `${n} fora da parte 2`);
    }
    // Http: 6 chamadas na parte 1 (lista, variaveis, salvar, duplicar, excluir) e 7 na parte 2
    assert.equal((p1.match(/Http\./g) || []).length, 6);
    assert.ok(p1.includes('const d = await Http.get(API);'));
    assert.ok(p1.includes('Http.del(`${API}/${id}`)'));
    assert.equal((p2.match(/Http\./g) || []).length, 7);
    assert.ok(p2.includes("Http.get('/api/clientes?limit=200')"));
    assert.ok(p2.includes('Http.post(`${API}/gerar`'));
    assert.ok(p2.includes('Http.post(`${API}/seed`, {}, { tempoMs: 60000 })'));
    // init() e o ultimo comando, na ultima parte
    const ultimas = corpo(PARTES[1], 1).map((l) => l.trim()).filter(Boolean);
    assert.equal(ultimas[ultimas.length - 1], 'init();');
    assert.ok(!/^init\(\);/m.test(p1), 'init() so pode ser chamado no fim da ultima parte');
});

test('modelos de contrato dividido: as 2 partes carregam juntas, as funcoes ficam visiveis entre elas e init() carrega a lista pela parte 1', async () => {
    const escutas = [];
    const el = () => new Proxy(function () {}, {
        get: (_, k) => (k === 'addEventListener' ? (ev) => escutas.push(ev) : k === Symbol.toPrimitive ? () => '' : ['value', 'innerHTML', 'textContent', 'className', 'id'].includes(k) ? '' : k === 'checked' ? false : k === 'length' ? 0 : el()),
        set: () => true,
        apply: () => el(),
    });
    const document = new Proxy({}, {
        get: (_, k) => (k === 'addEventListener' ? (ev) => escutas.push(ev) : k === 'hidden' ? false : el()),
    });
    const gets = [];
    const sandbox = {
        document, console,
        addEventListener: (ev) => escutas.push(ev),
        Http: { get: async (u) => { gets.push(u); return { data: [] }; }, post: async () => ({}), put: async () => ({}), del: async () => ({}), requisitar: async () => ({}), baixar: async () => ({}) },
        sessionStorage: { getItem: () => JSON.stringify({ userId: 1, role: 'admin', name: 'Teste' }), setItem() {}, removeItem() {} },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, Blob, alert() {}, confirm: () => true,
        navigator: {}, Intl, Date, JSON, Math, Number, Array, Object, String,
    };
    sandbox.window = { location: { href: '', hash: '' }, open: () => null, addEventListener: (ev) => escutas.push(ev) };
    vm.createContext(sandbox);
    const faltou = [];
    for (const arq of PARTES) {
        try { new vm.Script(ler(arq), { filename: arq }).runInContext(sandbox); } catch (e) { faltou.push(`${arq}: ${e.message}`); }
    }
    assert.deepEqual(faltou, [], 'as partes devem carregar sem erro: ' + faltou.join(' | '));
    for (const fn of ['init', 'load', 'render', 'escapeHtml', 'openCreateModal', 'openEditModal', 'closeModal', 'switchTab', 'detectVars', 'saveTemplate', 'duplicate', 'remove',
        'openGerarModal', 'closeGerarModal', 'loadGerarClientes', 'loadGerarContratos', 'renderSigners', 'addSigner', 'removeSigner', 'submitGerar', 'openGeradosModal', 'syncStatus',
        'seedDefaults', 'openPreview', 'toast']) {
        assert.equal(vm.runInContext(`typeof ${fn}`, sandbox), 'function', `${fn} nao ficou visivel entre as partes`);
    }
    assert.ok(escutas.includes('input'), 'o ouvinte de input do HTML do modelo nao foi registrado');
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(gets, ['/api/contract-templates'], 'init() (parte 2) deve chamar load() (parte 1), que busca a lista');
    assert.equal(vm.runInContext('API', sandbox), '/api/contract-templates');
});
