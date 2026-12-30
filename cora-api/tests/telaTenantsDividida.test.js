'use strict';
// Fase 5: a tela de tenants (admin/tenants.html) saiu de um arquivo de 477 linhas para 3 carregados em ordem.
// Estes testes travam a divisao: nada se perdeu, a ordem das tags esta certa e as partes funcionam juntas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..', '..');
const SHA_ORIGINAL = '967cb61d31fb0dd2bffa02cd7056e0f981d7c9f48e37df2ab3f457500ecd73a4';
const PARTES = ['admin__tenants.js', 'admin__tenants-equipe.js', 'admin__tenants-config.js'];
const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
const html = () => fs.readFileSync(path.join(RAIZ, 'admin', 'tenants.html'), 'utf8').replace(/\r\n/g, '\n');

// Corpo de cada parte sem o comentario de cabecalho das partes 2 e 3, em linhas com \n.
function corpo(arq, i) {
    const linhas = ler(arq).replace(/\r\n/g, '\n').split('\n');
    linhas.pop();
    if (i > 0) linhas.shift();
    return linhas;
}

test('tenants dividido: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap(corpo).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('tenants dividido: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const arq of PARTES) {
        const texto = ler(arq);
        assert.ok(texto.split('\n').length <= 450, `${arq} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(texto, { filename: arq }), `${arq} com erro de sintaxe`);
    }
});

test('tenants dividido: a pagina carrega as 3 partes, em ordem, uma vez cada, com ?v, depois do toast', () => {
    const h = html();
    const posicoes = PARTES.map((arq) => {
        const tag = `<script src="../js/pages/${arq}?v=20261230"></script>`;
        assert.equal(h.split(tag).length, 2, `${arq}: tag deve aparecer uma vez, com ?v`);
        return h.indexOf(tag);
    });
    assert.deepEqual([...posicoes].sort((a, b) => a - b), posicoes, 'partes fora de ordem');
    assert.equal(h.split('js/pages/admin__tenants.js"').length, 1, 'sobrou a tag antiga sem ?v');
    assert.ok(h.indexOf('id="toast"') > -1 && h.indexOf('id="toast"') < posicoes[0], 'o toast precisa existir antes das partes');
    assert.ok(h.indexOf('id="btnCreateTenant"') < posicoes[0], 'os botoes precisam existir antes das partes');
    for (const antes of ['http.js']) {
        const i = h.indexOf(`<script src="../js/${antes}`);
        assert.ok(i > -1 && i < posicoes[0], `${antes} precisa vir antes das partes`);
    }
});

test('tenants dividido: base e lista na parte 1; usuarios e convites na parte 2; configuracoes, novo tenant e partida na parte 3', () => {
    const [p1, p2, p3] = PARTES.map((a, i) => corpo(a, i).join('\n'));
    for (const n of ['const API_BASE', 'let authToken', 'function showToast', 'async function api(', 'Http.requisitar', 'async function boot()', 'async function loadTenants()',
        'let searchDebounce', 'async function openDrawer', 'function closeDrawer', 'async function renderOverview()']) {
        assert.ok(p1.includes(n), `parte 1 sem ${n}`);
        assert.ok(!p2.includes(n) && !p3.includes(n), `${n} fora da parte 1`);
    }
    for (const n of ['async function loadUsers()', 'async function changeUserRole', 'async function removeUser', "getElementById('btnAddUser').addEventListener", "getElementById('btnConfirmAddUser').addEventListener",
        'async function loadInvites()', 'function copyInviteLink', "getElementById('btnNewInvite').addEventListener", "getElementById('btnConfirmInvite').addEventListener"]) {
        assert.ok(p2.includes(n), `parte 2 sem ${n}`);
        assert.ok(!p1.includes(n) && !p3.includes(n), `${n} fora da parte 2`);
    }
    for (const n of ['function fillSettings()', "getElementById('btnSaveSettings').addEventListener", "getElementById('btnCancelTenant').addEventListener", "getElementById('btnReactivateTenant').addEventListener",
        "getElementById('btnCancelTenantForce').addEventListener", "getElementById('btnNewTenant').addEventListener", "getElementById('btnCreateTenant').addEventListener", 'function escapeHtml']) {
        assert.ok(p3.includes(n), `parte 3 sem ${n}`);
        assert.ok(!p1.includes(n) && !p2.includes(n), `${n} fora da parte 3`);
    }
    assert.match(p3.trimEnd(), /boot\(\);$/, 'a ultima instrucao da tela e o boot()');
    assert.ok(!p1.includes('Http.get') && !/Http\.requisitar/.test(p2 + p3), 'so a funcao api() fala com o Http');
});

test('tenants dividido: as 3 partes carregam juntas, registram os ouvintes e o boot consulta a sessao e lista os tenants', async () => {
    const ouvintes = [];
    const pedidos = [];
    function elemento(id) {
        return new Proxy(function () {}, {
            get(_, k) {
                if (k === 'addEventListener') return (ev) => { ouvintes.push(`${id}:${ev}`); };
                if (k === 'dataset') return {};
                if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
                if (k === 'style') return {};
                if (k === 'querySelector') return () => elemento(`${id}>q`);
                if (k === 'querySelectorAll') return () => [];
                if (k === 'appendChild') return () => {};
                if (['value', 'textContent', 'innerHTML', 'className'].includes(k)) return '';
                return () => elemento(`${id}>${String(k)}`);
            },
            set() { return true; },
            apply() { return elemento(id); },
        });
    }
    const sandbox = {
        console, setTimeout, clearTimeout, URLSearchParams, Date, JSON, Promise,
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        document: {
            getElementById: (id) => elemento(id),
            querySelectorAll: () => [],
            createElement: () => elemento('novo'),
        },
        window: {},
        confirm: () => false,
        Http: {
            requisitar: async (metodo, url) => {
                pedidos.push(`${metodo} ${url}`);
                if (url === '/api/auth/me') return { user: { role: 'admin', name: 'Ana' } };
                return { data: [] };
            },
        },
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    for (const arq of PARTES) vm.runInContext(ler(arq), sandbox, { filename: arq });
    for (const fn of ['api', 'boot', 'loadTenants', 'openDrawer', 'closeDrawer', 'renderOverview', 'loadUsers', 'changeUserRole', 'removeUser',
        'loadInvites', 'copyInviteLink', 'fillSettings', 'escapeHtml', 'showToast']) {
        assert.equal(typeof vm.runInContext(`typeof ${fn}`, sandbox), 'string');
        assert.equal(vm.runInContext(`typeof ${fn}`, sandbox), 'function', `${fn} nao existe depois de carregar as 3 partes`);
    }
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(pedidos, ['GET /api/auth/me', 'GET /api/tenants?']);
    for (const esperado of ['searchInput:input', 'filterStatus:change', 'filterPlano:change', 'btnCloseDrawer:click', 'btnAddUser:click', 'btnCancelAddUser:click',
        'btnConfirmAddUser:click', 'btnNewInvite:click', 'btnCancelInvite:click', 'btnConfirmInvite:click', 'btnSaveSettings:click', 'btnCancelTenant:click',
        'btnReactivateTenant:click', 'btnCancelTenantForce:click', 'btnNewTenant:click', 'btnCancelNew:click', 'btnCreateTenant:click']) {
        assert.ok(ouvintes.includes(esperado), `ouvinte ${esperado} nao registrado`);
    }
    assert.equal(vm.runInContext("escapeHtml('<a href=\"x\">&')", sandbox), '&lt;a href=&quot;x&quot;&gt;&amp;');
});
