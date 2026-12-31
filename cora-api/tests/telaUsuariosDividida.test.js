'use strict';
// Fase 5: a tela de usuarios (admin/users.html) saiu de um arquivo de 485 linhas para 3 carregados em ordem.
// Estes testes travam a divisao: nada se perdeu, a ordem das tags esta certa e as partes funcionam juntas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..', '..');
const SHA_ORIGINAL = 'f97bcab409dcbf6649db765bbe2ed15fc34187765b4ceafd2913ec954178eda5';
const PARTES = ['admin__users.js', 'admin__users-edicao.js', 'admin__users-lixeira.js'];
const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
const html = () => fs.readFileSync(path.join(RAIZ, 'admin', 'users.html'), 'utf8').replace(/\r\n/g, '\n');

// Corpo de cada parte sem o comentario de cabecalho das partes 2 e 3, em linhas com \n.
function corpo(arq, i) {
    const linhas = ler(arq).replace(/\r\n/g, '\n').split('\n');
    linhas.pop();
    if (i > 0) linhas.shift();
    return linhas;
}

test('usuarios dividido: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap(corpo).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('usuarios dividido: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const arq of PARTES) {
        const texto = ler(arq);
        assert.ok(texto.split('\n').length <= 450, `${arq} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(texto, { filename: arq }), `${arq} com erro de sintaxe`);
    }
});

test('usuarios dividido: a pagina carrega as 3 partes, em ordem, uma vez cada, com ?v, depois das dependencias e antes do 2FA e do ia-menu', () => {
    const h = html();
    const posicoes = PARTES.map((arq) => {
        const tag = `<script src="../js/pages/${arq}?v=20261230"></script>`;
        assert.equal(h.split(tag).length, 2, `${arq}: tag deve aparecer uma vez, com ?v`);
        return h.indexOf(tag);
    });
    assert.deepEqual([...posicoes].sort((a, b) => a - b), posicoes, 'partes fora de ordem');
    assert.equal(h.split('js/pages/admin__users.js"').length, 1, 'sobrou a tag antiga sem ?v');
    for (const antes of ['storage.js', 'db-remote.js', 'db-colecoes.js', 'auth.js', 'http.js', 'approval-banner.js', 'utils.js', 'csp-events.js']) {
        const i = h.indexOf(`<script src="../js/${antes}`);
        assert.ok(i > -1 && i < posicoes[0], `${antes} precisa vir antes das partes`);
    }
    for (const depois of ['pages/usuarios-2fa.js', 'ia-menu.js', 'olho-senha.js']) {
        const i = h.indexOf(`<script src="../js/${depois}`);
        assert.ok(i > posicoes[2], `${depois} carrega depois das 3 partes`);
    }
});

test('usuarios dividido: sessao, fotos e tabela na parte 1; criacao, edicao e senha na parte 2; desativar, lixeira, exportar e inicio na parte 3', () => {
    const [p1, p2, p3] = PARTES.map((a, i) => corpo(a, i).join('\n'));
    assert.match(p1, /window\.__cspScope/);
    for (const n of ["const session = auth.protect(['admin', 'superadmin'])", "document.addEventListener('DOMContentLoaded'", 'let deactivatingId', 'function badgeRole', 'let currentPhotos',
        'function handlePhotoSelect', 'function removePhoto', 'function renderTable']) {
        assert.ok(p1.includes(n), `parte 1 sem ${n}`);
        assert.ok(!p2.includes(n) && !p3.includes(n), `${n} fora da parte 1`);
    }
    for (const n of ['function toggleClientField', 'function createUser', 'function openEdit', 'function saveEditUser', 'async function openSetPassword', 'function avisoConvite',
        'function openSetPasswordLegacyModal', 'function checkSetPwdMatch', 'function checkEditPwdMatch', 'function confirmSetPassword']) {
        assert.ok(p2.includes(n), `parte 2 sem ${n}`);
        assert.ok(!p1.includes(n) && !p3.includes(n), `${n} fora da parte 2`);
    }
    for (const n of ['function promptDeactivate', 'function confirmDeactivate', 'function deleteUser', 'let lixeira = []', 'async function apiLixeira', 'async function atualizarContagemLixeira',
        'function renderLixeira', 'async function openLixeira', 'async function restoreUser', 'async function purgeUser', 'function reactivate', 'function exportUsers', '/* Init */']) {
        assert.ok(p3.includes(n), `parte 3 sem ${n}`);
        assert.ok(!p1.includes(n) && !p2.includes(n), `${n} fora da parte 3`);
    }
    // Http: o reset de senha na parte 2, a lixeira na parte 3, nenhuma na parte 1
    assert.ok(!/Http\./.test(p1));
    assert.equal((p2.match(/Http\./g) || []).length, 1);
    assert.ok(p2.includes("Http.post('/api/crm/equipe/' + encodeURIComponent(id) + '/reset-senha')"));
    assert.equal((p3.match(/Http\./g) || []).length, 1);
    assert.ok(p3.includes("Http.requisitar(method, '/api/crm/equipe' + path)"));
    // renderTable() e o ultimo comando, na ultima parte
    const ultimas = corpo(PARTES[2], 2).map((l) => l.trim()).filter(Boolean);
    assert.equal(ultimas[ultimas.length - 1], 'renderTable();');
    assert.match(p3, /\/\* Init \*\/\s*\n\s*renderTable\(\);\s*$/, 'o /* Init */ com renderTable() fecha a ultima parte');
});

test('usuarios dividido: as 3 partes carregam juntas, as funcoes ficam visiveis entre elas e a tela inicia ao fim', () => {
    const escutas = [];
    const el = () => new Proxy(function () {}, {
        get: (_, k) => (k === 'addEventListener' ? (ev) => escutas.push(ev) : k === Symbol.toPrimitive ? () => '' : ['value', 'innerHTML', 'textContent', 'className', 'id'].includes(k) ? '' : k === 'checked' ? false : k === 'length' ? 0 : el()),
        set: () => true,
        apply: () => el(),
    });
    const document = new Proxy({}, {
        get: (_, k) => (k === 'addEventListener' ? (ev) => escutas.push(ev) : k === 'hidden' ? false : el()),
    });
    const chamadas = { initSidebar: 0, usuarios: 0 };
    const sandbox = {
        document, console,
        addEventListener: (ev) => escutas.push(ev),
        auth: { protect: () => ({ role: 'admin', name: 'Teste', email: 'teste@renostter.com' }), getSession: () => ({ role: 'admin' }) },
        initSidebar: () => { chamadas.initSidebar++; },
        db: { get: (colecao) => { if (colecao === 'users') chamadas.usuarios++; return []; }, set() {}, insert() {}, update() {} },
        Http: { get: async () => ({}), post: async () => ({}), requisitar: async () => ({}), baixar: async () => ({}) },
        fetch: async () => ({ ok: true, json: async () => ({}) }),
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, Blob, alert() {}, confirm: () => true,
        location: { hash: '', href: '', pathname: '/crm/admin/users.html' }, navigator: {}, Intl, Date, JSON, Math, Number,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    const faltou = [];
    for (const arq of PARTES) {
        try { new vm.Script(ler(arq), { filename: arq }).runInContext(sandbox); } catch (e) { faltou.push(`${arq}: ${e.message}`); }
    }
    assert.deepEqual(faltou, [], 'as partes devem carregar sem erro: ' + faltou.join(' | '));
    for (const fn of ['badgeRole', 'handlePhotoSelect', 'removePhoto', 'renderTable', 'toggleClientField', 'createUser', 'openEdit', 'saveEditUser', 'openSetPassword', 'avisoConvite',
        'openSetPasswordLegacyModal', 'checkSetPwdMatch', 'checkEditPwdMatch', 'confirmSetPassword', 'promptDeactivate', 'confirmDeactivate', 'deleteUser', 'apiLixeira',
        'atualizarContagemLixeira', 'renderLixeira', 'openLixeira', 'restoreUser', 'purgeUser', 'reactivate', 'exportUsers']) {
        assert.equal(vm.runInContext(`typeof ${fn}`, sandbox), 'function', `${fn} nao ficou visivel entre as partes`);
    }
    assert.ok(escutas.includes('DOMContentLoaded'), 'o ouvinte de DOMContentLoaded nao foi registrado');
    assert.equal(chamadas.initSidebar, 1, 'initSidebar() deve rodar uma vez ao carregar');
    assert.ok(chamadas.usuarios >= 1, 'renderTable() inicial deve ler os usuarios ao fim da carga');
});
