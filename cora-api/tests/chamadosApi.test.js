'use strict';
// Fase 3.3: cliente do navegador da API de chamados (js/chamados-api.js). Sem rede e sem navegador: fetch e DOM falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Api = require('../../js/chamados-api.js');
require('../../js/http.js'); // o cliente passa pelo Http de verdade; so o fetch e falso

const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
test.beforeEach(() => { Api._limparCache(); globalThis.auth = { authHeader: () => ({ Authorization: 'Bearer tk' }) }; });
test.afterEach(() => { globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal; });

const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }), text: async () => JSON.stringify({ success: true, data }) });
const situacao = (estado, pct, extra = {}) => ({ aplica: true, calculado: true, solucao: { estado, pct, ate: '2026-12-08T14:00:00.000Z', feito_em: null, pausado: false, ...extra } });

test('slaDe: pede em lotes de 100, com o token, e junta as respostas', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, opts) => {
        chamadas.push({ url, opts });
        const ids = decodeURIComponent(url.split('ids=')[1]).split(',');
        return ok(Object.fromEntries(ids.map((i) => [i, situacao('no_prazo', 10)])));
    };
    const ids = Array.from({ length: 250 }, (_, i) => 'ch_' + i);
    const m = await Api.slaDe(ids);
    assert.equal(chamadas.length, 3);
    assert.deepEqual(chamadas.map((c) => decodeURIComponent(c.url.split('ids=')[1]).split(',').length), [100, 100, 50]);
    assert.ok(chamadas.every((c) => c.url.startsWith('/api/sla/chamados?ids=') && c.opts.headers.Authorization === 'Bearer tk'));
    assert.equal(Object.keys(m).length, 250);
});

test('slaDe: repetidos viram um so pedido e a segunda chamada vem do cache', async () => {
    let n = 0;
    globalThis.fetch = async () => { n++; return ok({ ch_a: situacao('no_prazo', 10) }); };
    await Api.slaDe(['ch_a', 'ch_a']);
    const m = await Api.slaDe(['ch_a']);
    assert.equal(n, 1);
    assert.equal(m.ch_a.solucao.estado, 'no_prazo');
    Api._limparCache();
    await Api.slaDe(['ch_a']);
    assert.equal(n, 2);
});

test('slaDe: falha de rede, resposta de erro ou corpo estranho nao lancam e deixam a linha como esta', async () => {
    globalThis.fetch = async () => { throw new Error('sem rede'); };
    assert.deepEqual(await Api.slaDe(['ch_a']), {});
    globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({ success: false }), text: async () => JSON.stringify({ success: false }) });
    assert.deepEqual(await Api.slaDe(['ch_b']), {});
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => null, text: async () => '' });
    assert.deepEqual(await Api.slaDe(['ch_c']), {});
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new Error('nao e json'); }, text: async () => 'nao e json' });
    assert.deepEqual(await Api.slaDe(['ch_d']), {});
    assert.deepEqual(await Api.slaDe([]), {});
});

test('slaDe: se um lote falha, os outros lotes valem', async () => {
    let vez = 0;
    globalThis.fetch = async (url) => {
        vez++;
        if (vez === 2) throw new Error('caiu');
        const ids = decodeURIComponent(url.split('ids=')[1]).split(',');
        return ok(Object.fromEntries(ids.map((i) => [i, situacao('em_risco', 85)])));
    };
    const ids = Array.from({ length: 150 }, (_, i) => 'ch_' + i);
    const m = await Api.slaDe(ids);
    assert.equal(Object.keys(m).length, 100);
});

test('slaDe: funciona sem o objeto auth (pagina sem login carregado)', async () => {
    globalThis.auth = undefined;
    let cab;
    globalThis.fetch = async (url, opts) => { cab = opts.headers; return ok({}); };
    await Api.slaDe(['ch_a']);
    assert.equal(cab.Authorization, undefined); // sem login carregado, nenhum token vai junto
});

test('barraSla: rotulo, cor e largura de cada estado, com o mesmo HTML da barra local', () => {
    const casos = [
        ['no_prazo', 50, 'No prazo', 'ok', 50], ['em_risco', 85, 'Em risco', 'warning', 85], ['estourado', 130, 'Estourado', 'danger', 100],
        ['cumprido', 40, 'Cumprido', 'ok', 40], ['pausado', 30, 'Pausado', 'warning', 30],
    ];
    for (const [estado, pct, rotulo, classe, largura] of casos) {
        const h = Api.barraSla(situacao(estado, pct));
        assert.match(h, /class="sla-bar-wrap"/); assert.match(h, new RegExp(`<span>${rotulo}</span>`));
        assert.match(h, new RegExp(`class="sla-fill ${classe}" style="width:${largura}%"`), estado);
        assert.match(h, new RegExp(`<span>${pct}%</span>`), estado);
    }
    assert.match(Api.barraSla(situacao('pausado', 30, { pausado: true })), /relógio pausado/);
    assert.match(Api.barraSla(situacao('cumprido', 40, { feito_em: '2026-12-08T12:00:00.000Z' })), /Resolvido em/);
});

test('barraSla: visita preventiva mostra cronograma; sem prazo, sem dados ou estado desconhecido volta null', () => {
    assert.match(Api.barraSla({ aplica: false, motivo: 'x' }), /Conforme Cronograma/);
    assert.equal(Api.barraSla({ aplica: true, calculado: false }), null);
    assert.equal(Api.barraSla(null), null);
    assert.equal(Api.barraSla(undefined), null);
    assert.equal(Api.barraSla({ aplica: true, calculado: true }), null);
    assert.equal(Api.barraSla({ aplica: true, calculado: true, solucao: { estado: '<img src=x onerror=alert(1)>', pct: 1 } }), null);
    assert.equal(Api.barraSla({ aplica: true, calculado: true, solucao: null }), null);
});

test('barraSla: porcentagem fora do normal nao quebra a barra nem injeta texto', () => {
    const h = Api.barraSla(situacao('no_prazo', '"><script>x</script>'));
    assert.doesNotMatch(h, /<script/); assert.match(h, /width:0%/);
    assert.match(Api.barraSla(situacao('estourado', 5000)), /width:100%/);
    assert.match(Api.barraSla(situacao('estourado', 5000)), /<span>999%<\/span>/);
});

function celulas(ids, original = 'BARRA LOCAL') {
    const tds = ids.map((id) => ({ id, innerHTML: original, attrs: { 'data-sla-id': id }, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; } }));
    return { tds, raiz: { querySelectorAll: () => tds.slice() } };
}

test('aplicarNaLista: troca so as linhas que o servidor respondeu e deixa a barra local nas outras', async () => {
    globalThis.fetch = async () => ok({ ch_a: situacao('estourado', 120), ch_c: { aplica: true, calculado: false } });
    const { tds, raiz } = celulas(['ch_a', 'ch_b', 'ch_c']);
    const n = await Api.aplicarNaLista(raiz);
    assert.equal(n, 1);
    assert.match(tds[0].innerHTML, /Estourado/); assert.equal(tds[0].attrs['data-sla-origem'], 'servidor');
    assert.equal(tds[1].innerHTML, 'BARRA LOCAL'); assert.equal(tds[2].innerHTML, 'BARRA LOCAL');
    assert.equal(tds[1].attrs['data-sla-origem'], undefined);
});

test('aplicarNaLista: com o servidor fora do ar a tela fica exatamente como estava', async () => {
    globalThis.fetch = async () => { throw new Error('offline'); };
    const { tds, raiz } = celulas(['ch_a', 'ch_b']);
    assert.equal(await Api.aplicarNaLista(raiz), 0);
    assert.ok(tds.every((t) => t.innerHTML === 'BARRA LOCAL'));
});

test('aplicarNaLista: se a pagina mudou enquanto a resposta vinha, so mexe no que ainda esta na tela', async () => {
    const { tds, raiz } = celulas(['ch_a', 'ch_b']);
    let visiveis = tds;
    raiz.querySelectorAll = () => visiveis.slice();
    globalThis.fetch = async () => { visiveis = [tds[1]]; return ok({ ch_a: situacao('no_prazo', 10), ch_b: situacao('no_prazo', 20) }); };
    assert.equal(await Api.aplicarNaLista(raiz), 1);
    assert.equal(tds[0].innerHTML, 'BARRA LOCAL'); assert.match(tds[1].innerHTML, /No prazo/);
});

test('aplicarNaLista: sem celulas ou sem raiz nao faz chamada', async () => {
    let n = 0;
    globalThis.fetch = async () => { n++; return ok({}); };
    assert.equal(await Api.aplicarNaLista(null), 0);
    assert.equal(await Api.aplicarNaLista({ querySelectorAll: () => [] }), 0);
    assert.equal(n, 0);
});

test('tela: o admin carrega o cliente antes da tela, marca a celula com o id e chama a troca com guarda', () => {
    const raiz = path.join(__dirname, '..', '..');
    const html = fs.readFileSync(path.join(raiz, 'admin', 'tickets.html'), 'utf8');
    const iApi = html.indexOf('../js/chamados-api.js'), iTela = html.indexOf('../js/pages/admin__tickets.js');
    assert.ok(iApi > 0 && iApi < iTela, 'chamados-api.js precisa vir antes de admin__tickets.js');
    const js = fs.readFileSync(path.join(raiz, 'js', 'pages', 'admin__tickets.js'), 'utf8');
    assert.match(js, /<td data-sla-id="\$\{esc\(t\.id\)\}">\$\{renderSLABar\(t\)\}<\/td>/, 'a barra local continua desenhada como reserva');
    assert.match(js, /if \(window\.ChamadosApi\) ChamadosApi\.aplicarNaLista\(document\.getElementById\('ticketsTable'\)\)/);
});
