'use strict';
// Fase 5: a tela do portal do cliente (portal/index.html) saiu de um arquivo de 615 linhas para 3 carregados em ordem.
// Estes testes travam a divisao: nada se perdeu, a ordem das tags esta certa e as partes funcionam juntas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PARTES, lerTelaPortal } = require('./_telaPortal');

const RAIZ = path.join(__dirname, '..', '..');
const SHA_ORIGINAL = '6bba871f78929227bf38ad22b241a7e6677f549197ce106bfde8e923a9dca9e9';
const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
const html = () => fs.readFileSync(path.join(RAIZ, 'portal', 'index.html'), 'utf8').replace(/\r\n/g, '\n');

// Corpo de cada parte sem o comentario de cabecalho das partes 2 e 3, em linhas com \n.
function corpo(arq, i) {
    const linhas = ler(arq).replace(/\r\n/g, '\n').split('\n');
    linhas.pop();
    if (i > 0) linhas.shift();
    return linhas;
}

test('portal dividido: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap(corpo).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
    assert.equal(crypto.createHash('sha256').update(lerTelaPortal().replace(/\r\n/g, '\n')).digest('hex'), SHA_ORIGINAL, 'o helper dos testes devolve o texto original');
});

test('portal dividido: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const arq of PARTES) {
        const texto = ler(arq);
        assert.ok(texto.split('\n').length <= 450, `${arq} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(texto, { filename: arq }), `${arq} com erro de sintaxe`);
    }
});

test('portal dividido: a pagina carrega as 3 partes, em ordem, uma vez cada, com ?v, depois do http.js e do reagendamento-ui e antes dos modulos do portal', () => {
    const h = html();
    const posicoes = PARTES.map((arq) => {
        // o portal__index.js subiu de versao na correcao da sessao (o cache servia o arquivo antigo); as outras partes seguem no lote anterior
        const versao = (arq === 'portal__index.js' || arq === 'portal__index-assinatura.js') ? '20270102' : '20261230';
        const tag = `<script src="../js/pages/${arq}?v=${versao}"></script>`;
        assert.equal(h.split(tag).length, 2, `${arq}: tag deve aparecer uma vez, com ?v`);
        return h.indexOf(tag);
    });
    assert.deepEqual([...posicoes].sort((a, b) => a - b), posicoes, 'partes fora de ordem');
    assert.equal(h.split('js/pages/portal__index.js"').length, 1, 'sobrou a tag antiga sem ?v');
    const http = h.indexOf('<script src="../js/http.js');
    const rg = h.indexOf('<script src="../js/reagendamento-ui.js');
    assert.ok(http > -1 && http < posicoes[0], 'http.js precisa vir antes das partes');
    assert.ok(rg > -1 && rg < posicoes[0], 'reagendamento-ui.js precisa vir antes das partes');
    for (const outro of ['portal-alteracoes.js', 'portal-pmoc.js']) {
        const i = h.indexOf(`js/pages/${outro}`);
        assert.ok(i > posicoes[2], `${outro} precisa carregar depois das 3 partes`);
    }
});

test('portal dividido: CSP, estado e login na parte 1; painel e lista de contratos na parte 2; assinatura, listas finais e boot() na parte 3', () => {
    const [p1, p2, p3] = PARTES.map((a, i) => corpo(a, i).join('\n'));
    assert.match(p1, /window\.__cspScope/);
    for (const n of ["const API = '/api/portal'", 'let authToken', 'let portalUser', 'let currentBillsFilter', 'function showNotification', 'async function api(',
        'function sairSemAviso', 'function boot()', 'function showLogin', 'function showApp', "getElementById('loginForm').addEventListener", 'async function logout']) {
        assert.ok(p1.includes(n), `parte 1 sem ${n}`);
        assert.ok(!p2.includes(n) && !p3.includes(n), `${n} fora da parte 1`);
    }
    for (const n of ['function showTab', 'function fmtCurrency', 'async function loadAllTabs', 'async function loadDashboard', 'function renderBillsTable',
        'async function openTicketLocation', 'function openTicketReagendamento', 'let contratos = []', 'function acoesDoContrato', 'async function loadContracts']) {
        assert.ok(p2.includes(n), `parte 2 sem ${n}`);
        assert.ok(!p1.includes(n) && !p3.includes(n), `${n} fora da parte 2`);
    }
    for (const n of ['async function abrirPdfContrato', 'function abrirAceite', 'async function assinarContratoPropria', 'async function aceitarContrato', "document.addEventListener('click'",
        "getElementById('resetForm').addEventListener", 'async function loadBills', 'async function loadTickets', 'async function loadEquipment', 'async function loadProfile',
        'function openNewTicketModal', "getElementById('newTicketForm').addEventListener"]) {
        assert.ok(p3.includes(n), `parte 3 sem ${n}`);
        assert.ok(!p1.includes(n) && !p2.includes(n), `${n} fora da parte 3`);
    }
    // Http: o api() na parte 1, o PDF do contrato na parte 3, nenhuma na parte 2
    assert.equal((p1.match(/Http\./g) || []).length, 2); // api() e a renovacao da sessao (refresh)
    assert.ok(p1.includes("Http.requisitar(opts.method || 'GET', `${API}${path}`, opts.body, { semSessao: true, cabecalhos })"));
    assert.ok(!/Http\./.test(p2));
    assert.equal((p3.match(/Http\./g) || []).length, 1);
    assert.ok(p3.includes('Http.baixar(`${API}/contracts/${encodeURIComponent(id)}/pdf'));
    // boot() e o ultimo comando, na ultima parte
    const ultimas = corpo(PARTES[2], 2).map((l) => l.trim()).filter(Boolean);
    assert.equal(ultimas[ultimas.length - 1], 'boot();');
    assert.equal([p1, p2].filter((t) => /^boot\(\);/m.test(t)).length, 0, 'boot() so pode ser chamado no fim da ultima parte');
});

test('portal dividido: as 3 partes carregam juntas, as funcoes ficam visiveis entre elas e a tela inicia ao fim', () => {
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
        setTimeout, clearTimeout, URL, URLSearchParams, Blob, alert() {}, confirm: () => true,
        location: { hash: '', href: '', replace() {} }, navigator: {}, Intl, Date, JSON, Math, Number,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    const faltou = [];
    for (const arq of PARTES) {
        try { new vm.Script(ler(arq), { filename: arq }).runInContext(sandbox); } catch (e) { faltou.push(`${arq}: ${e.message}`); }
    }
    assert.deepEqual(faltou, [], 'as partes devem carregar sem erro: ' + faltou.join(' | '));
    for (const fn of ['showNotification', 'showError', 'api', 'sairSemAviso', 'boot', 'showLogin', 'showApp', 'logout', 'showTab', 'fmtCurrency', 'escapeHtml',
        'loadAllTabs', 'loadDashboard', 'renderBillsTable', 'renderTicketsTable', 'openTicketLocation', 'openTicketReagendamento', 'closeTicketReagendamento',
        'acoesDoContrato', 'loadContracts', 'abrirPdfContrato', 'abrirAceite', 'assinarContratoPropria', 'recusarContratoPropria', 'aceitarContrato', 'fecharAceite',
        'loadBills', 'filterBills', 'loadTickets', 'loadEquipment', 'loadProfile', 'openNewTicketModal', 'closeNewTicketModal']) {
        assert.equal(vm.runInContext(`typeof ${fn}`, sandbox), 'function', `${fn} nao ficou visivel entre as partes`);
    }
    for (const ev of ['submit', 'click', 'keydown', 'visibilitychange', 'change', 'hashchange']) {
        assert.ok(escutas.includes(ev), `ouvinte de ${ev} nao foi registrado`);
    }
    assert.equal(vm.runInContext('API', sandbox), '/api/portal');
});
