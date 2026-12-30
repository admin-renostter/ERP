'use strict';
// Fase 5: a tela do app do tecnico (tecnico/index.html) saiu de um arquivo de 562 linhas para 3 carregados em ordem.
// Estes testes travam a divisao: nada se perdeu, a ordem das tags esta certa e as partes funcionam juntas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..', '..');
const SHA_ORIGINAL = '1c933827457fdcc2b80e8b22064a3b0662401bcd307d861346b26c09e32382e2';
const PARTES = ['tecnico__index.js', 'tecnico__index-tarefas.js', 'tecnico__index-offline.js'];
const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
const html = () => fs.readFileSync(path.join(RAIZ, 'tecnico', 'index.html'), 'utf8').replace(/\r\n/g, '\n');

// Corpo de cada parte sem o comentario de cabecalho das partes 2 e 3, em linhas com \n.
function corpo(arq, i) {
    const linhas = ler(arq).replace(/\r\n/g, '\n').split('\n');
    linhas.pop();
    if (i > 0) linhas.shift();
    return linhas;
}

test('tecnico dividido: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap(corpo).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('tecnico dividido: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const arq of PARTES) {
        const texto = ler(arq);
        assert.ok(texto.split('\n').length <= 450, `${arq} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(texto, { filename: arq }), `${arq} com erro de sintaxe`);
    }
});

test('tecnico dividido: a pagina carrega as 3 partes, em ordem, uma vez cada, com ?v, depois do http.js e antes do olho-senha', () => {
    const h = html();
    const posicoes = PARTES.map((arq) => {
        const tag = `<script src="../js/pages/${arq}?v=20261230"></script>`;
        assert.equal(h.split(tag).length, 2, `${arq}: tag deve aparecer uma vez, com ?v`);
        return h.indexOf(tag);
    });
    assert.deepEqual([...posicoes].sort((a, b) => a - b), posicoes, 'partes fora de ordem');
    assert.equal(h.split('js/pages/tecnico__index.js"').length, 1, 'sobrou a tag antiga sem ?v');
    for (const antes of ['api-auth.js', 'csp-events.js', 'http.js']) {
        const i = h.indexOf(`<script src="../js/${antes}`);
        assert.ok(i > -1 && i < posicoes[0], `${antes} precisa vir antes das partes`);
    }
    const olho = h.indexOf('<script src="../js/olho-senha.js');
    assert.ok(olho > posicoes[2], 'olho-senha.js carrega depois das 3 partes');
});

test('tecnico dividido: CSP, estado, login, geolocalizacao e api() na parte 1; tarefas e execucao na parte 2; banco offline, utilitarios e service worker na parte 3', () => {
    const [p1, p2, p3] = PARTES.map((a, i) => corpo(a, i).join('\n'));
    assert.match(p1, /window\.__cspScope/);
    for (const n of ["const BASE = '/api'", 'let currentPage', 'let isOnline', 'let pendingGeoQueue', "document.addEventListener('DOMContentLoaded'", 'function handleLogin', 'function showLogin',
        'function showApp', 'function startGeolocation', 'function onGeoSuccess', 'function onGeoError', 'function sendHeartbeatGeo', 'async function sendGeoToServer', 'function flushGeoQueue',
        'function saveGeoQueue', 'function updateGeoStatus', 'function updateOnlineStatus', 'function switchPage', 'async function api(']) {
        assert.ok(p1.includes(n), `parte 1 sem ${n}`);
        assert.ok(!p2.includes(n) && !p3.includes(n), `${n} fora da parte 1`);
    }
    for (const n of ['async function loadTarefas', 'async function loadAgenda', 'async function loadHistorico', 'async function openExecModal', 'function setClResult', 'async function submitExec']) {
        assert.ok(p2.includes(n), `parte 2 sem ${n}`);
        assert.ok(!p1.includes(n) && !p3.includes(n), `${n} fora da parte 2`);
    }
    for (const n of ['function openIDB', 'async function saveOfflineExecucao', 'async function loadLocalExecucoes', 'async function updatePendingCount', 'async function syncNow', 'function escHtml',
        'function fmtDate', 'function isToday', 'function openModal', 'function closeModal', 'function toast', '// Message from service worker', 'if (navigator.serviceWorker)']) {
        assert.ok(p3.includes(n), `parte 3 sem ${n}`);
        assert.ok(!p1.includes(n) && !p2.includes(n), `${n} fora da parte 3`);
    }
    // Http: so o api() da parte 1
    assert.equal((p1.match(/Http\./g) || []).length, 1);
    assert.ok(p1.includes("return Http.requisitar(opts.method || 'GET', BASE + path, opts.body);"));
    assert.ok(!/Http\./.test(p2) && !/Http\./.test(p3));
    // o bloco do service worker e o ultimo comando, na ultima parte
    const ultimas = corpo(PARTES[2], 2).map((l) => l.trim()).filter(Boolean);
    assert.equal(ultimas[ultimas.length - 1], '}');
    assert.ok(ultimas.some((l) => l === 'if (navigator.serviceWorker) {'));
});

test('tecnico dividido: as 3 partes carregam juntas, as funcoes ficam visiveis entre elas e a tela se prepara para iniciar', () => {
    const escutas = [];
    const el = () => new Proxy(function () {}, {
        get: (_, k) => (k === 'addEventListener' ? (ev) => escutas.push(ev) : k === Symbol.toPrimitive ? () => '' : ['value', 'innerHTML', 'textContent', 'className', 'id'].includes(k) ? '' : k === 'checked' ? false : k === 'length' ? 0 : el()),
        set: () => true,
        apply: () => el(),
    });
    const document = new Proxy({}, {
        get: (_, k) => (k === 'addEventListener' ? (ev) => escutas.push(ev) : k === 'hidden' ? false : el()),
    });
    const sandbox = {
        document, console,
        addEventListener: (ev) => escutas.push(ev),
        Http: { get: async () => ({}), post: async () => ({}), requisitar: async () => ({}), baixar: async () => ({}) },
        fetch: async () => ({ ok: true, json: async () => ({}) }),
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, Blob, alert() {}, confirm: () => true,
        location: { hash: '', href: '' }, navigator: {}, Intl, Date, JSON, Math, Number,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    const faltou = [];
    for (const arq of PARTES) {
        try { new vm.Script(ler(arq), { filename: arq }).runInContext(sandbox); } catch (e) { faltou.push(`${arq}: ${e.message}`); }
    }
    assert.deepEqual(faltou, [], 'as partes devem carregar sem erro: ' + faltou.join(' | '));
    for (const fn of ['handleLogin', 'showLogin', 'showApp', 'startGeolocation', 'onGeoSuccess', 'onGeoError', 'sendHeartbeatGeo', 'sendGeoToServer', 'flushGeoQueue', 'saveGeoQueue',
        'updateGeoStatus', 'updateOnlineStatus', 'switchPage', 'api', 'loadTarefas', 'loadAgenda', 'loadHistorico', 'openExecModal', 'setClResult', 'submitExec',
        'openIDB', 'saveOfflineExecucao', 'loadLocalExecucoes', 'updatePendingCount', 'syncNow', 'escHtml', 'fmtDate', 'isToday', 'openModal', 'closeModal', 'toast']) {
        assert.equal(vm.runInContext(`typeof ${fn}`, sandbox), 'function', `${fn} nao ficou visivel entre as partes`);
    }
    assert.ok(escutas.includes('DOMContentLoaded'), 'o ouvinte de DOMContentLoaded nao foi registrado');
    assert.equal(vm.runInContext('BASE', sandbox), '/api');
});
