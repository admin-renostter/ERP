'use strict';
// Fase 5: a tela de BI (admin/bi.html) saiu de um arquivo de 541 linhas para 3 carregados em ordem.
// Estes testes travam a divisao: nada se perdeu, a ordem das tags esta certa e as partes funcionam juntas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..', '..');
const SHA_ORIGINAL = '6d4ed361a8374c807c9002be80390025a582474b19c8cf4dff6c17ef172f24f0';
const PARTES = ['admin__bi.js', 'admin__bi-painel.js', 'admin__bi-graficos.js'];
const ler = (arq) => fs.readFileSync(path.join(RAIZ, 'js', 'pages', arq), 'utf8');
const html = () => fs.readFileSync(path.join(RAIZ, 'admin', 'bi.html'), 'utf8').replace(/\r\n/g, '\n');

// Corpo de cada parte sem o comentario de cabecalho das partes 2 e 3, em linhas com \n.
function corpo(arq, i) {
    const linhas = ler(arq).replace(/\r\n/g, '\n').split('\n');
    linhas.pop();
    if (i > 0) linhas.shift();
    return linhas;
}

test('bi dividido: juntas, as 3 partes sao identicas ao arquivo original', () => {
    const junto = PARTES.flatMap(corpo).join('\n') + '\n';
    assert.equal(crypto.createHash('sha256').update(junto).digest('hex'), SHA_ORIGINAL);
});

test('bi dividido: nenhuma parte voltou a ser gigante e todas tem sintaxe valida', () => {
    for (const arq of PARTES) {
        const texto = ler(arq);
        assert.ok(texto.split('\n').length <= 450, `${arq} passou de 450 linhas`);
        assert.doesNotThrow(() => new vm.Script(texto, { filename: arq }), `${arq} com erro de sintaxe`);
    }
});

test('bi dividido: a pagina carrega as 3 partes, em ordem, uma vez cada, com ?v, depois do http.js e do Chart.js e antes do ia-menu', () => {
    const h = html();
    const posicoes = PARTES.map((arq) => {
        const tag = `<script src="../js/pages/${arq}?v=20261230"></script>`;
        assert.equal(h.split(tag).length, 2, `${arq}: tag deve aparecer uma vez, com ?v`);
        return h.indexOf(tag);
    });
    assert.deepEqual([...posicoes].sort((a, b) => a - b), posicoes, 'partes fora de ordem');
    assert.equal(h.split('js/pages/admin__bi.js"').length, 1, 'sobrou a tag antiga sem ?v');
    for (const antes of ['<script src="../js/api-auth.js', '<script src="../js/http.js', '<script src="https://cdn.jsdelivr.net/npm/chart.js', '<script src="../js/csp-events.js']) {
        const i = h.indexOf(antes);
        assert.ok(i > -1 && i < posicoes[0], `${antes} precisa vir antes das partes`);
    }
    const menu = h.indexOf('<script src="../js/ia-menu.js');
    assert.ok(menu > posicoes[2], 'ia-menu.js carrega depois das 3 partes');
});

test('bi dividido: estado, drill-down, anomalias e coorte na parte 1; painel e KPIs na parte 2; graficos e utilitarios na parte 3', () => {
    const [p1, p2, p3] = PARTES.map((a, i) => corpo(a, i).join('\n'));
    assert.match(p1, /window\.__cspScope/);
    for (const n of ["const BASE = '/api'", "let currentPeriod = '12m'", 'let chartReceita', "document.addEventListener('DOMContentLoaded'", 'function setPeriod', 'function initSidebar',
        'async function api(path)', 'let currentDrillMetric', 'function setupDrillClickHandlers', 'async function openDrillModal', 'function closeDrillModal', 'function renderDrillTable',
        'function exportDrillCSV', 'async function loadAnomalies', 'async function loadCohort']) {
        assert.ok(p1.includes(n), `parte 1 sem ${n}`);
        assert.ok(!p2.includes(n) && !p3.includes(n), `${n} fora da parte 1`);
    }
    for (const n of ['async function loadAll', 'function renderAll', 'function renderTopClientes', 'function renderTecnicos', 'async function loadRmrTable']) {
        assert.ok(p2.includes(n), `parte 2 sem ${n}`);
        assert.ok(!p1.includes(n) && !p3.includes(n), `${n} fora da parte 2`);
    }
    for (const n of ['function renderReceitaChart', 'function renderTicketsChart', 'function renderCobrancaDonut', 'function renderTicketStatusDonut', 'function renderMonthlyTable',
        'function fmtCurrency', 'function renderCotacoesChart', 'function renderLeadsOrigemChart', 'function renderMixEquipamentos', 'function esc(']) {
        assert.ok(p3.includes(n), `parte 3 sem ${n}`);
        assert.ok(!p1.includes(n) && !p2.includes(n), `${n} fora da parte 3`);
    }
    // Http: as duas chamadas ficam na parte 1, nenhuma nas outras
    assert.equal((p1.match(/Http\./g) || []).length, 2);
    assert.ok(p1.includes('const j = await Http.get(BASE + path);'));
    assert.ok(p1.includes('Http.baixar(`${BASE}/bi/export/${currentDrillMetric}${qs}`)'));
    assert.ok(!/Http\./.test(p2) && !/Http\./.test(p3));
    // a ultima linha de codigo e a funcao esc, na ultima parte
    const ultimas = corpo(PARTES[2], 2).map((l) => l.trim()).filter(Boolean);
    assert.ok(ultimas[ultimas.length - 1].startsWith('function esc('));
});

test('bi dividido: as 3 partes carregam juntas, as funcoes ficam visiveis entre elas e a tela se prepara para iniciar', () => {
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
        Chart: function () {},
        fetch: async () => ({ ok: true, json: async () => ({}) }),
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, Blob, alert() {}, confirm: () => true,
        location: { hash: '', href: '', pathname: '/crm/admin/bi.html' }, navigator: {}, Intl, Date, JSON, Math, Number,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    const faltou = [];
    for (const arq of PARTES) {
        try { new vm.Script(ler(arq), { filename: arq }).runInContext(sandbox); } catch (e) { faltou.push(`${arq}: ${e.message}`); }
    }
    assert.deepEqual(faltou, [], 'as partes devem carregar sem erro: ' + faltou.join(' | '));
    for (const fn of ['setPeriod', 'initSidebar', 'api', 'setupDrillClickHandlers', 'openDrillModal', 'closeDrillModal', 'renderDrillTable', 'exportDrillCSV', 'loadAnomalies', 'loadCohort',
        'loadAll', 'renderAll', 'renderTopClientes', 'renderTecnicos', 'loadRmrTable', 'renderReceitaChart', 'renderTicketsChart', 'renderCobrancaDonut', 'renderTicketStatusDonut',
        'renderMonthlyTable', 'fmtCurrency', 'renderCotacoesChart', 'renderLeadsOrigemChart', 'renderMixEquipamentos', 'esc']) {
        assert.equal(vm.runInContext(`typeof ${fn}`, sandbox), 'function', `${fn} nao ficou visivel entre as partes`);
    }
    assert.ok(escutas.includes('DOMContentLoaded'), 'o ouvinte de DOMContentLoaded nao foi registrado');
    assert.equal(vm.runInContext('BASE', sandbox), '/api');
    assert.equal(vm.runInContext("fmtCurrency(1234.5)", sandbox).startsWith('R$ '), true);
});
