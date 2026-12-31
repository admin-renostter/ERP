'use strict';
// O cartão "Histórico do chamado" (js/historico-chamado-ui.js) e a leitura da rota GET /api/chamados/:id/historico
// no ChamadosApi, mais a ligação nas telas do escritório e do técnico. Sem navegador: DOM e fetch falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Ui = require('../../js/historico-chamado-ui.js');
const Api = require('../../js/chamados-api.js');
require('../../js/http.js'); // o cliente passa pelo Http de verdade; só o fetch é falso

const raiz = path.join(__dirname, '..', '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8').replace(/\r\n/g, '\n');

class El {
    constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.className = ''; this.textContent = ''; this.innerHTML = ''; }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    appendChild(c) { this.children.push(c); return c; }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
}
function novoDoc() {
    const doc = { head: new El('head'), body: new El('body') };
    doc.createElement = (tag) => new El(tag);
    doc.getElementById = (id) => doc.head.children.find((c) => c.id === id) || null;
    return doc;
}
function todos(no, acc = []) { acc.push(no); no.children.forEach((c) => todos(c, acc)); return acc; }

const docOriginal = globalThis.document;
const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
const apiOriginal = globalThis.ChamadosApi;
test.beforeEach(() => { globalThis.document = novoDoc(); globalThis.auth = { authHeader: () => ({ Authorization: 'Bearer tk' }) }; });
test.afterEach(() => { globalThis.document = docOriginal; globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal; globalThis.ChamadosApi = apiOriginal; });
const resp = (http, corpo) => ({ ok: http >= 200 && http < 300, status: http, json: async () => corpo, text: async () => JSON.stringify(corpo), headers: { get: () => 'application/json' } });

const LINHAS = [
    { em: '2026-12-30T13:00:00.000Z', acao: 'criar_chamado', usuarioNome: 'Admin', detalhes: {} },
    { em: '2026-12-30T14:00:00.000Z', acao: 'status_chamado', usuarioNome: 'Keven', detalhes: { de: 'Em Andamento', para: 'Aguardando Peça' } },
    { em: '2026-12-30T14:00:01.000Z', acao: 'retorno_peca_chamado', usuarioNome: 'Keven', detalhes: { evento: 'registrado', para: '2027-01-05', peca: '<img src=x onerror=alert(1)>' } }
];

test('descrever: frase de cada passo, com a data da peça em dd/mm/aaaa', () => {
    assert.equal(Ui.descrever(LINHAS[0]), 'Chamado aberto');
    assert.equal(Ui.descrever(LINHAS[1]), 'Status: Em Andamento → Aguardando Peça');
    assert.equal(Ui.descrever(LINHAS[2]), 'Peça prevista para 05/01/2027 (<img src=x onerror=alert(1)>)');
    assert.equal(Ui.descrever({ acao: 'retorno_peca_chamado', detalhes: { evento: 'alterado', de: '2027-01-05', para: '2027-01-12' } }),
        'Data de retorno da peça alterada de 05/01/2027 para 12/01/2027');
    assert.equal(Ui.descrever({ acao: 'trocar_cliente_chamado' }), 'Cliente do chamado trocado');
    assert.equal(Ui.descrever({ acao: 'algo_novo' }), 'algo_novo');
    assert.equal(Ui.descrever(null), 'Atualização');
});

test('formatarQuando: horário de Brasília; valor inválido vira vazio', () => {
    assert.match(Ui.formatarQuando('2026-12-30T14:00:00.000Z'), /30\/12\/2026.*11:00/);
    assert.equal(Ui.formatarQuando(''), '');
    assert.equal(Ui.formatarQuando('lixo'), '');
});

test('montar: lista do mais novo para o mais antigo, sem innerHTML (texto de gente nunca vira HTML)', async () => {
    globalThis.ChamadosApi = { historico: async () => ({ ok: true, linhas: LINHAS }) };
    const el = new El('div');
    await Ui.montar(el, 'ch_1');
    const nos = todos(el);
    assert.ok(nos.every((n) => n.innerHTML === ''), 'nenhum innerHTML foi usado');
    const resumo = nos.find((n) => n.tagName === 'summary');
    assert.equal(resumo.textContent, 'Histórico do chamado (3)');
    const textos = nos.filter((n) => n.className === 'hc-texto').map((n) => n.textContent);
    assert.deepEqual(textos, [
        'Peça prevista para 05/01/2027 (<img src=x onerror=alert(1)>)',
        'Status: Em Andamento → Aguardando Peça',
        'Chamado aberto'
    ]);
    const meta = nos.filter((n) => n.className === 'hc-meta').map((n) => n.textContent);
    assert.match(meta[0], /Keven$/);
    assert.ok(globalThis.document.getElementById('hcEstilo'), 'o estilo do cartão entra uma vez');
    await Ui.montar(el, 'ch_1'); // refazer não duplica o cartão nem o estilo
    assert.equal(el.children.length, 1);
    assert.equal(globalThis.document.head.children.length, 1);
});

test('montar: sem passos ou com a rota indisponível, o cartão não aparece', async () => {
    const el = new El('div');
    globalThis.ChamadosApi = { historico: async () => ({ ok: true, linhas: [] }) };
    await Ui.montar(el, 'ch_1');
    assert.equal(el.children.length, 0);
    globalThis.ChamadosApi = { historico: async () => ({ ok: false }) };
    await Ui.montar(el, 'ch_1');
    assert.equal(el.children.length, 0);
    globalThis.ChamadosApi = { historico: async () => { throw new Error('x'); } };
    await assert.doesNotReject(Ui.montar(el, 'ch_1'));
    assert.equal(await Ui.montar(null, 'ch_1'), undefined);
});

test('ChamadosApi.historico: lê a rota do chamado e nunca lança', async () => {
    let visto;
    globalThis.fetch = async (url, opts) => { visto = { url, opts }; return resp(200, { success: true, data: LINHAS }); };
    const r = await Api.historico('ch 1/x');
    assert.equal(r.ok, true);
    assert.equal(r.linhas.length, 3);
    assert.match(visto.url, /\/api\/chamados\/ch%201%2Fx\/historico$/);
    assert.equal(visto.opts.method || 'GET', 'GET');
    globalThis.fetch = async () => resp(403, { success: false, error: 'x', code: 'SEM_PERMISSAO' });
    assert.deepEqual(await Api.historico('ch_1'), { ok: false });
    globalThis.fetch = async () => { throw new Error('sem rede'); };
    assert.deepEqual(await Api.historico('ch_1'), { ok: false });
    globalThis.fetch = async () => resp(200, { success: true, data: { nao: 'lista' } });
    assert.deepEqual(await Api.historico('ch_1'), { ok: false });
});

test('telas: escritório e técnico têm o espaço do histórico, carregam o módulo e o montam ao abrir o detalhe', () => {
    for (const [pag, tela] of [['admin/tickets.html', 'js/pages/admin__tickets.js'], ['tech/tickets.html', 'js/pages/tech__tickets.js']]) {
        const html = ler(pag);
        assert.ok(html.includes('<div id="detailHistorico"></div>'), `${pag} sem o espaço do histórico`);
        const api = html.indexOf('../js/chamados-api.js');
        const ui = html.indexOf('../js/historico-chamado-ui.js?v=');
        assert.ok(api > 0 && ui > api, `${pag}: o módulo do histórico vem depois do ChamadosApi e com ?v=`);
        assert.match(ler(tela), /HistoricoChamadoUi\.montar\(document\.getElementById\('detailHistorico'\), id\)/);
    }
});

test('telas: mudar o status relê o detalhe inteiro (selo, espera de peça, reagendamento e histórico)', () => {
    assert.match(ler('js/pages/admin__tickets-acoes.js'), /toast\('Status atualizado'[^\n]*\n[^\n]*\n\s*viewTicket\(t\.id\);/);
    assert.match(ler('js/pages/tech__tickets-acoes.js'), /toast\('Status atualizado'[^\n]*\n[^\n]*\n\s*if \(t\) viewTicket\(t\.id\);/);
});
