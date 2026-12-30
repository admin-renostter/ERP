'use strict';
// Fase 5: a tela de Clientes (admin/clients.html) saiu de um arquivo de 781 linhas para 3 carregados em ordem.
// Estes testes travam a divisao: nada se perdeu, a ordem das tags esta certa e as partes funcionam juntas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..', '..');
const PARTES = ['admin__clients.js', 'admin__clients-acoes.js', 'admin__clients-documento.js'];
const SHA_ORIGINAL = '7b1e0c83d4ccf8a63a56e8bdd0c02d0f10850a4deba29ba76d722ff2c3d41d50';
const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
const html = () => fs.readFileSync(path.join(RAIZ, 'admin', 'clients.html'), 'utf8').replace(/\r\n/g, '\n');

// Corpo de cada parte sem o comentario de cabecalho das partes 2 e 3, em texto com \n.
function corpo(arq, i) {
    const linhas = ler(arq).replace(/\r\n/g, '\n').split('\n');
    linhas.pop();
    if (i > 0) linhas.shift();
    return linhas;
}

test('clientes divididos: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap(corpo).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('clientes divididos: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const arq of PARTES) {
        const texto = ler(arq);
        assert.ok(texto.split('\n').length <= 450, `${arq} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(texto, { filename: arq }), `${arq} com erro de sintaxe`);
    }
});

test('clientes divididos: a pagina carrega as 3 partes, em ordem, uma vez cada, com ?v e depois do http.js', () => {
    const h = html();
    const posicoes = PARTES.map((arq) => {
        const tag = `<script src="../js/pages/${arq}?v=20261230"></script>`;
        assert.equal(h.split(tag).length, 2, `${arq}: tag deve aparecer uma vez, com ?v`);
        return h.indexOf(tag);
    });
    assert.deepEqual([...posicoes].sort((a, b) => a - b), posicoes, 'partes fora de ordem');
    assert.equal(h.split('js/pages/admin__clients.js"').length, 1, 'sobrou a tag antiga sem ?v');
    const http = h.indexOf('<script src="../js/http.js');
    const auth = h.indexOf('<script src="../js/auth.js');
    assert.ok(auth > -1 && http > auth, 'auth.js antes de http.js');
    assert.ok(http > -1 && http < posicoes[0], 'http.js precisa vir antes das partes');
});

test('clientes divididos: bloco do CSP, estado e tabela na parte 1; acoes e Http na parte 2; consulta de documento e inicio da tela na parte 3', () => {
    const [p1, p2, p3] = PARTES.map((a, i) => corpo(a, i).join('\n'));
    assert.match(p1, /window\.__cspScope/);
    assert.match(p1, /auth\.protect\(\['admin', 'superadmin'\]\)/);
    for (const n of ['let editingId', 'let currentPage', 'const PER_PAGE', 'function loadKpis', 'function renderTable', 'function editClient', 'function renderPendingDocList']) {
        assert.ok(p1.includes(n), `parte 1 sem ${n}`);
        assert.ok(!p2.includes(n) && !p3.includes(n), `${n} fora da parte 1`);
    }
    assert.ok(!/Http\./.test(p1) && !/Http\./.test(p3), 'Http. so na parte 2');
    assert.ok(p2.includes("Http.get('/api/portal/admin/users')"));
    assert.ok(p2.includes("Http.post('/api/portal/admin/users', { clienteId: id, email })"));
    for (const n of ['function saveClient', 'function downloadDoc', 'function carregarAcessoPortal', 'function criarAcessoPortal', 'function viewDetail', 'function exportClients', 'function switchTab']) {
        assert.ok(p2.includes(n), `parte 2 sem ${n}`);
    }
    for (const n of ['async function consultarDocumento', 'function initApiLookups', 'const MSG_ERRO_DOC']) {
        assert.ok(p3.includes(n), `parte 3 sem ${n}`);
        assert.ok(!p1.includes(n) && !p2.includes(n), `${n} fora da parte 3`);
    }
    const ultimas = corpo(PARTES[2], 2).map((l) => l.trim()).filter(Boolean);
    assert.equal(ultimas[ultimas.length - 1], 'initSidebar(); loadKpis(); renderTable(); initApiLookups();');
    assert.equal(
        [p1, p2].filter((t) => /initSidebar\(\); loadKpis\(\)/.test(t)).length, 0,
        'a inicializacao da tela so pode estar no fim da ultima parte');
});

test('clientes divididos: as 3 partes carregam juntas e as funcoes ficam visiveis entre elas', () => {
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
        initSidebar() {}, debounce: (f) => f, toast() {}, fetch: async () => ({ ok: true, json: async () => ({}) }),
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        setTimeout, clearTimeout, URL, Blob, FileReader: function () {}, alert() {}, confirm: () => true,
        DB: new Proxy({}, { get: () => () => [] }),
        db: new Proxy({}, { get: () => () => [] }),
        navigator: {}, location: { href: '' }, Intl, Date, JSON, Math,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    const faltou = [];
    for (const arq of PARTES) {
        try { new vm.Script(ler(arq), { filename: arq }).runInContext(sandbox); } catch (e) { faltou.push(`${arq}: ${e.message}`); }
    }
    assert.deepEqual(faltou, [], 'as partes devem carregar sem erro: ' + faltou.join(' | '));
    for (const fn of ['loadKpis', 'getFiltered', 'renderTable', 'openNewClient', 'editClient', 'saveClient', 'downloadDoc',
        'deleteDoc', 'carregarAcessoPortal', 'criarAcessoPortal', 'viewDetail', 'toggleStatus', 'deleteClient',
        'exportClients', 'switchTab', 'consultarDocumento', 'initApiLookups']) {
        assert.equal(vm.runInContext(`typeof ${fn}`, sandbox), 'function', `${fn} nao ficou visivel entre as partes`);
    }
    // o ouvinte do arquivo de substituicao (parte 2) e os de CNPJ/CEP (parte 3, dentro de initApiLookups) sao registrados ao iniciar a tela
    assert.ok(escutas.includes('change'), 'ouvinte do replaceFileInput nao foi registrado');
});
