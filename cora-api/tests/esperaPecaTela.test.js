'use strict';
// PR F2: o pop-up da data de retorno da peca (js/espera-peca-ui.js), o cliente da API (js/chamados-api.js)
// e a ligacao nas telas (admin, tecnico, modo campo). Sem navegador: DOM, fetch e tela falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lerTelaTickets, lerTelaTechTickets } = require('./_telaTickets');
const Ui = require('../../js/espera-peca-ui.js');
const Api = require('../../js/chamados-api.js');
require('../../js/http.js'); // o cliente passa pelo Http de verdade; so o fetch e falso
const { validarRetorno } = require('../services/chamados/esperaPeca');

const raiz = path.join(__dirname, '..', '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

// ---------- DOM falso minimo ----------
class El {
    constructor(tag, doc) {
        this.tagName = tag; this.doc = doc; this.children = []; this.attrs = {}; this.listeners = {};
        this.parentNode = null; this.className = ''; this.textContent = ''; this.value = ''; this.innerHTML = ''; this.style = {};
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    focus() { this.doc.activeElement = this; }
    emit(t, extra) {
        const ev = Object.assign({ target: this, prevented: false, preventDefault() { this.prevented = true; } }, extra || {});
        (this.listeners[t] || []).forEach((f) => f(ev));
        return ev;
    }
}
function novoDoc() {
    const doc = { activeElement: null, estilos: [] };
    doc.createElement = (tag) => new El(tag, doc);
    doc.body = new El('body', doc);
    doc.head = new El('head', doc);
    doc.getElementById = (id) => doc.head.children.find((c) => c.id === id) || null;
    return doc;
}
function achar(no, pred) {
    if (pred(no)) return no;
    for (const c of no.children) { const r = achar(c, pred); if (r) return r; }
    return null;
}
const porId = (no, id) => achar(no, (e) => e.id === id);
const botao = (no, texto) => achar(no, (e) => e.tagName === 'button' && e.textContent === texto);

const docOriginal = globalThis.document;
const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
const apiOriginal = globalThis.ChamadosApi;
const toastOriginal = globalThis.toast;
let doc;
test.beforeEach(() => { doc = novoDoc(); globalThis.document = doc; globalThis.auth = { authHeader: () => ({ Authorization: 'Bearer tk' }) }; });
test.afterEach(() => {
    globalThis.document = docOriginal; globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal;
    globalThis.ChamadosApi = apiOriginal; globalThis.toast = toastOriginal;
});

const AGORA = new Date('2026-12-29T15:00:00-03:00');
const resp = (http, corpo) => ({ ok: http >= 200 && http < 300, status: http, json: async () => { if (corpo === undefined) throw new Error('sem corpo'); return corpo; }, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) });

// ---------- regras de data: iguais as do servidor ----------

test('validarDia: mesmas regras e mesmas mensagens do servidor (nao pode divergir)', () => {
    const casos = ['', '   ', '29/12/2026', '2026-12-3', '2026-02-30', '2026-13-01', 'amanha', '2026-12-28', '2026-12-29', '2026-12-30', '2027-12-29', '2027-12-30'];
    for (const c of casos) {
        const f = Ui.validarDia(c, AGORA);
        let srv;
        try { srv = { ok: true, dia: validarRetorno(c, AGORA) }; } catch (e) { srv = { ok: false, erro: e.message }; }
        assert.equal(f.ok, srv.ok, `aceitar ${JSON.stringify(c)}`);
        if (srv.ok) assert.equal(f.dia, srv.dia, `dia de ${c}`); else assert.equal(f.erro, srv.erro, `mensagem de ${JSON.stringify(c)}`);
    }
});

test('validarDia: o dia e o de Brasilia, e hoje vale', () => {
    const noite = new Date('2026-12-29T22:30:00-03:00'); // ja e dia 30 em Greenwich
    assert.equal(Ui.hojeSP(noite), '2026-12-29');
    assert.equal(Ui.validarDia('2026-12-29', noite).ok, true);
    assert.equal(Ui.validarDia('2026-12-28', noite).ok, false);
    assert.equal(Ui.LIMITE_DIAS, 365);
});

test('formatarDia: AAAA-MM-DD vira dd/mm/aaaa, o resto vira vazio', () => {
    assert.equal(Ui.formatarDia('2026-12-31'), '31/12/2026');
    assert.equal(Ui.formatarDia('2027-01-05T12:00:00Z'), '05/01/2027');
    for (const v of ['', null, undefined, 'x', '31/12/2026']) assert.equal(Ui.formatarDia(v), '');
});

test('resumo e cartaoHtml: texto, escape e botao so quando pode alterar', () => {
    assert.equal(Ui.resumo(null), '');
    assert.equal(Ui.resumo({ retorno_previsto: '2027-01-05', peca: 'Placa' }), 'Peça prevista para 05/01/2027 · Placa');
    assert.equal(Ui.resumo({ retorno_previsto: '2027-01-05', peca: null }), 'Peça prevista para 05/01/2027');
    assert.equal(Ui.cartaoHtml(null, true), '');
    const h = Ui.cartaoHtml({ retorno_previsto: '2027-01-05', peca: '<img src=x onerror=alert(1)>' }, true);
    assert.ok(!h.includes('<img'), 'a peca e escapada');
    assert.ok(h.includes('&lt;img'));
    assert.ok(h.includes('data-ep-alterar'));
    assert.ok(!Ui.cartaoHtml({ retorno_previsto: '2027-01-05' }, false).includes('data-ep-alterar'));
});

// ---------- pop-up ----------

test('pedir: data valida + peca devolvem o pedido e fecham o pop-up', async () => {
    const p = Ui.pedir({ agora: AGORA });
    const overlay = doc.body.children[0];
    assert.ok(overlay, 'o pop-up foi para a pagina');
    assert.equal(doc.getElementById('epEstilo') !== null, true, 'o estilo foi instalado uma vez');
    const data = porId(overlay, 'epData');
    assert.equal(data.attrs.min, '2026-12-29');
    assert.equal(data.attrs.max, '2027-12-29');
    assert.equal(data.attrs.required, 'required');
    assert.equal(doc.activeElement, data, 'o foco vai para a data');
    data.value = '2027-01-05';
    porId(overlay, 'epPeca').value = '  Placa eletrônica  ';
    botao(overlay, 'Confirmar').emit('click');
    assert.deepEqual(await p, { retornoPrevisto: '2027-01-05', peca: 'Placa eletrônica' });
    assert.equal(doc.body.children.length, 0, 'o pop-up saiu da pagina');
});

test('pedir: sem data, no passado ou longe demais mostra o erro no proprio pop-up e nao fecha', async () => {
    const p = Ui.pedir({ agora: AGORA });
    const overlay = doc.body.children[0];
    const data = porId(overlay, 'epData'); const erro = porId(overlay, 'epErro');
    const ok = botao(overlay, 'Confirmar');
    ok.emit('click');
    assert.match(erro.textContent, /Informe a data prevista/);
    data.value = '2026-12-01'; ok.emit('click');
    assert.match(erro.textContent, /anterior a hoje/);
    data.value = '2030-01-01'; ok.emit('click');
    assert.match(erro.textContent, /longe demais/);
    assert.equal(doc.body.children.length, 1, 'continua aberto');
    data.emit('input');
    assert.equal(erro.textContent, '', 'mexer na data limpa o erro');
    data.value = '2026-12-29'; ok.emit('click'); // hoje vale
    assert.equal((await p).retornoPrevisto, '2026-12-29');
});

test('pedir: Cancelar e Esc devolvem null; clique fora nao fecha; Enter confirma', async () => {
    let p = Ui.pedir({ agora: AGORA });
    botao(doc.body.children[0], 'Cancelar').emit('click');
    assert.equal(await p, null);
    p = Ui.pedir({ agora: AGORA });
    const ev = doc.body.children[0].emit('keydown', { key: 'Escape' });
    assert.equal(ev.prevented, true);
    assert.equal(await p, null);
    p = Ui.pedir({ agora: AGORA });
    const ov = doc.body.children[0];
    ov.emit('click', { target: porId(ov, 'epData') }); // clique dentro nao fecha
    assert.equal(doc.body.children.length, 1);
    ov.emit('click', { target: ov }); // clique fora tambem nao fecha: so Cancelar e Esc
    assert.equal(doc.body.children.length, 1);
    ov.emit('keydown', { key: 'Escape' });
    assert.equal(await p, null);
    p = Ui.pedir({ agora: AGORA });
    const ov2 = doc.body.children[0];
    porId(ov2, 'epData').value = '2027-02-01';
    ov2.emit('keydown', { key: 'Enter' });
    assert.equal((await p).retornoPrevisto, '2027-02-01');
});

test('pedir: reabre com a data e a peca atuais; a peca e cortada em 200; sem document devolve null', async () => {
    let p = Ui.pedir({ agora: AGORA, dataAtual: '2027-01-10', pecaAtual: 'Motor', rotuloOk: 'Salvar data', titulo: 'Alterar' });
    const ov = doc.body.children[0];
    assert.equal(porId(ov, 'epData').value, '2027-01-10');
    assert.equal(porId(ov, 'epPeca').value, 'Motor');
    assert.ok(botao(ov, 'Salvar data'));
    porId(ov, 'epPeca').value = 'x'.repeat(300);
    botao(ov, 'Salvar data').emit('click');
    assert.equal((await p).peca.length, 200);
    globalThis.document = undefined;
    assert.equal(await Ui.pedir({}), null);
});

test('pedir: o estilo e instalado uma vez so', async () => {
    const a = Ui.pedir({ agora: AGORA }); botao(doc.body.children[0], 'Cancelar').emit('click'); await a;
    const b = Ui.pedir({ agora: AGORA }); botao(doc.body.children[0], 'Cancelar').emit('click'); await b;
    assert.equal(doc.head.children.filter((c) => c.id === 'epEstilo').length, 1);
});

// ---------- extraDoStatus ----------

test('extraDoStatus: so "aguardando" pede a data; aprovacoes dispensam; o resto nao acrescenta nada', async () => {
    const p = Ui.extraDoStatus('aguardando', 'andamento', { agora: AGORA });
    const ov = doc.body.children[0];
    porId(ov, 'epData').value = '2027-01-05'; botao(ov, 'Confirmar').emit('click');
    assert.deepEqual(await p, { cancelado: false, extra: { retornoPrevisto: '2027-01-05', peca: '' } });

    const c = Ui.extraDoStatus('aguardando', 'aberto', { agora: AGORA });
    botao(doc.body.children[0], 'Cancelar').emit('click');
    assert.deepEqual(await c, { cancelado: true, extra: null });

    assert.deepEqual(await Ui.extraDoStatus('aguardando', 'aguardando'), { cancelado: false, extra: null }, 'ja aguardando: nao pergunta de novo');
    assert.deepEqual(await Ui.extraDoStatus('aguardando_aprovacao', 'aberto'), { cancelado: false, extra: { motivoEspera: 'aprovacao' } });
    assert.deepEqual(await Ui.extraDoStatus('aguardando_aprovacao_pecas', 'andamento'), { cancelado: false, extra: { motivoEspera: 'aprovacao' } });
    for (const s of ['aberto', 'andamento', 'resolvido', 'fechado', 'cancelado']) assert.deepEqual(await Ui.extraDoStatus(s, 'aberto'), { cancelado: false, extra: null }, s);
    assert.equal(doc.body.children.length, 0, 'nenhum pop-up para os outros status');
});

// ---------- cliente da API ----------

test('mudarStatus: manda retornoPrevisto, peca e motivoEspera quando existem, e so quando existem', async () => {
    let corpo;
    globalThis.fetch = async (url, opts) => { corpo = JSON.parse(opts.body); return resp(200, { success: true, data: {} }); };
    await Api.mudarStatus('ch_1', 'Aguardando Peça', 'Em Andamento', { retornoPrevisto: '2027-01-05', peca: 'Placa' });
    assert.deepEqual(corpo, { status: 'Aguardando Peça', statusVisto: 'Em Andamento', retornoPrevisto: '2027-01-05', peca: 'Placa' });
    await Api.mudarStatus('ch_1', 'Aguardando Peça', null, { motivoEspera: 'aprovacao' });
    assert.deepEqual(corpo, { status: 'Aguardando Peça', motivoEspera: 'aprovacao' });
    await Api.mudarStatus('ch_1', 'Resolvido', null, null);
    assert.deepEqual(corpo, { status: 'Resolvido' });
});

test('mudarStatus: o servidor recusando por falta da data volta como bloqueado com a mensagem dele', async () => {
    globalThis.fetch = async () => resp(400, { success: false, error: 'Informe a data prevista de retorno da peça.', code: 'RETORNO_PECA_OBRIGATORIO' });
    const r = await Api.mudarStatus('ch_1', 'Aguardando Peça', null, null);
    assert.equal(r.ok, false); assert.equal(r.bloqueado, true);
    assert.equal(r.codigo, 'RETORNO_PECA_OBRIGATORIO');
    assert.match(r.mensagem, /data prevista/);
});

test('esperaPeca: GET com token; ok com aberta e historico; falhas viram { ok: false } sem lancar', async () => {
    let visto;
    globalThis.fetch = async (url, opts) => { visto = { url, opts }; return resp(200, { success: true, data: { aberta: { retorno_previsto: '2027-01-05', peca: 'X' }, historico: [{}, {}] } }); };
    const r = await Api.esperaPeca('ch/1');
    assert.equal(visto.url, '/api/chamados/ch%2F1/peca');
    assert.equal(visto.opts.headers.Authorization, 'Bearer tk');
    assert.equal(r.ok, true); assert.equal(r.aberta.peca, 'X'); assert.equal(r.historico.length, 2);
    globalThis.fetch = async () => resp(200, { success: true, data: { aberta: null, historico: [] } });
    assert.equal((await Api.esperaPeca('ch_1')).aberta, null);
    globalThis.fetch = async () => resp(403, { success: false, error: 'x', code: 'SEM_PERMISSAO' });
    assert.deepEqual(await Api.esperaPeca('ch_1'), { ok: false });
    globalThis.fetch = async () => { throw new Error('sem rede'); };
    assert.deepEqual(await Api.esperaPeca('ch_1'), { ok: false });
    globalThis.fetch = async () => resp(200, { success: false });
    assert.deepEqual(await Api.esperaPeca('ch_1'), { ok: false });
});

test('trocarRetornoPeca: POST com a data; ok devolve a espera; recusa vira bloqueado; sem rede nao lanca', async () => {
    let visto;
    globalThis.fetch = async (url, opts) => { visto = { url, opts, corpo: JSON.parse(opts.body) }; return resp(200, { success: true, data: { espera: { retorno_previsto: '2027-01-09' } } }); };
    const r = await Api.trocarRetornoPeca('ch_1', '2027-01-09', 'Sensor');
    assert.equal(visto.url, '/api/chamados/ch_1/peca'); assert.equal(visto.opts.method, 'POST');
    assert.deepEqual(visto.corpo, { retornoPrevisto: '2027-01-09', peca: 'Sensor' });
    assert.equal(r.ok, true); assert.equal(r.espera.retorno_previsto, '2027-01-09');
    await Api.trocarRetornoPeca('ch_1', '2027-01-09', '');
    assert.deepEqual(visto.corpo, { retornoPrevisto: '2027-01-09' });
    globalThis.fetch = async () => resp(409, { success: false, error: 'O chamado não está aguardando peça.', code: 'NAO_AGUARDA_PECA', statusAtual: 'Em Andamento' });
    const b = await Api.trocarRetornoPeca('ch_1', '2027-01-09');
    assert.deepEqual([b.ok, b.bloqueado, b.codigo, b.statusAtual], [false, true, 'NAO_AGUARDA_PECA', 'Em Andamento']);
    globalThis.fetch = async () => resp(500, { success: false });
    assert.deepEqual(await Api.trocarRetornoPeca('ch_1', '2027-01-09'), { ok: false, bloqueado: false, motivo: 'HTTP 500' });
    globalThis.fetch = async () => { throw new Error('x'); };
    assert.deepEqual(await Api.trocarRetornoPeca('ch_1', '2027-01-09'), { ok: false, bloqueado: false, motivo: 'sem conexão' });
});

// ---------- cartao no detalhe do chamado ----------

function containerFalso() {
    const c = new El('div', doc);
    const botaoAlterar = new El('button', doc);
    c.querySelector = (sel) => (sel === '[data-ep-alterar]' && c.innerHTML.includes('data-ep-alterar') ? botaoAlterar : null);
    c.botaoAlterar = botaoAlterar;
    return c;
}
const apiFalsa = (esperas, extra) => Object.assign({
    esperaPeca: async () => ({ ok: true, aberta: esperas.shift() || null, historico: [] }),
    trocarRetornoPeca: async () => ({ ok: true, espera: {} }),
}, extra || {});

test('montarCartao: mostra a data e a peca; some quando o chamado nao aguarda peca; sem ChamadosApi nao faz nada', async () => {
    const c = containerFalso();
    globalThis.ChamadosApi = apiFalsa([{ retorno_previsto: '2027-01-05', peca: 'Placa' }]);
    const e = await Ui.montarCartao(c, 'ch_1', { podeAlterar: true });
    assert.equal(e.peca, 'Placa');
    assert.match(c.innerHTML, /Peça prevista para 05\/01\/2027 · Placa/);
    assert.match(c.innerHTML, /data-ep-alterar/);
    globalThis.ChamadosApi = apiFalsa([null]);
    await Ui.montarCartao(c, 'ch_1');
    assert.equal(c.innerHTML, '');
    globalThis.ChamadosApi = undefined;
    assert.equal(await Ui.montarCartao(c, 'ch_1'), null);
    assert.equal(await Ui.montarCartao(null, 'ch_1'), null);
});

test('montarCartao: sem permissao de alterar nao mostra o botao; erro do servidor deixa o cartao vazio', async () => {
    const c = containerFalso();
    globalThis.ChamadosApi = apiFalsa([{ retorno_previsto: '2027-01-05' }]);
    await Ui.montarCartao(c, 'ch_1', { podeAlterar: false });
    assert.ok(!c.innerHTML.includes('data-ep-alterar'));
    globalThis.ChamadosApi = { esperaPeca: async () => ({ ok: false }) };
    await Ui.montarCartao(c, 'ch_1');
    assert.equal(c.innerHTML, '');
    globalThis.ChamadosApi = { esperaPeca: async () => { throw new Error('x'); } };
    assert.equal(await Ui.montarCartao(c, 'ch_1'), null);
});

test('montarCartao: resposta de um chamado antigo nao sobrescreve o que a pessoa abriu depois', async () => {
    const c = containerFalso();
    let solta;
    globalThis.ChamadosApi = { esperaPeca: (id) => new Promise((res) => { if (id === 'ch_velho') solta = () => res({ ok: true, aberta: { retorno_previsto: '2027-01-01', peca: 'VELHA' }, historico: [] }); else res({ ok: true, aberta: { retorno_previsto: '2027-02-02', peca: 'NOVA' }, historico: [] }); }) };
    const velho = Ui.montarCartao(c, 'ch_velho');
    await Ui.montarCartao(c, 'ch_novo');
    solta();
    assert.equal(await velho, null, 'a resposta antiga e descartada');
    assert.match(c.innerHTML, /NOVA/); assert.ok(!c.innerHTML.includes('VELHA'));
});

test('montarCartao: "Alterar data" abre o pop-up com os valores atuais, salva no servidor e redesenha o cartao', async () => {
    const c = containerFalso();
    const trocas = []; const avisos = [];
    globalThis.ChamadosApi = apiFalsa([{ retorno_previsto: '2027-01-05', peca: 'Placa' }, { retorno_previsto: '2027-01-12', peca: 'Placa' }], {
        trocarRetornoPeca: async (id, dia, peca) => { trocas.push([id, dia, peca]); return { ok: true, espera: {} }; },
    });
    await Ui.montarCartao(c, 'ch_1', { podeAlterar: true, aviso: (t, x, tipo) => avisos.push([t, x, tipo]) });
    c.botaoAlterar.emit('click');
    const ov = doc.body.children[0];
    assert.equal(porId(ov, 'epData').value, '2027-01-05');
    porId(ov, 'epData').value = '2027-01-12';
    botao(ov, 'Salvar data').emit('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(trocas, [['ch_1', '2027-01-12', 'Placa']]);
    assert.deepEqual(avisos[0], ['Data atualizada', 'Peça prevista para 12/01/2027', 'success']);
    assert.match(c.innerHTML, /12\/01\/2027/);
});

test('montarCartao: se o servidor recusa a nova data, avisa com a mensagem dele e nao redesenha; cancelar nao chama o servidor', async () => {
    const c = containerFalso();
    const avisos = []; let chamadas = 0;
    globalThis.ChamadosApi = apiFalsa([{ retorno_previsto: '2027-01-05', peca: null }], {
        trocarRetornoPeca: async () => { chamadas++; return { ok: false, bloqueado: true, codigo: 'NAO_AGUARDA_PECA', mensagem: 'O chamado não está aguardando peça.' }; },
    });
    await Ui.montarCartao(c, 'ch_1', { aviso: (t, x, tipo) => avisos.push([t, x, tipo]) });
    c.botaoAlterar.emit('click');
    botao(doc.body.children[0], 'Cancelar').emit('click');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(chamadas, 0);
    c.botaoAlterar.emit('click');
    const ov = doc.body.children[0];
    porId(ov, 'epData').value = '2027-01-20'; botao(ov, 'Salvar data').emit('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(chamadas, 1);
    assert.deepEqual(avisos, [['Data não alterada', 'O chamado não está aguardando peça.', 'error']]);
});

// ---------- tela do administrador: o changeStatus real ----------

const fonteAdmin = lerTelaTickets();
const iniA = fonteAdmin.indexOf('async function changeStatus()');
const fimA = fonteAdmin.indexOf('function updatePartStatus(');
const corpoAdmin = iniA >= 0 && fimA > iniA ? fonteAdmin.slice(iniA, fimA) : '';
const mapaStatus = new Function('return ' + (ler('js/db-remote.js').match(/var STATUS_UI_DB = (\{[\s\S]*?\});/) || [])[1])();

function montarAdmin({ ticket, escolhido, pedido, mudarStatus }) {
    const reg = { ordem: [], mudancas: [], toasts: [], cartoes: [], detalhes: [], seletor: { value: escolhido }, pedidos: [] };
    const t = Object.assign({ id: 'ch_1', num: '1001', title: 'Ar sem gelar', clientId: 'cli_1' }, ticket);
    const db = {
        find: (col, id) => (col === 'tickets' && id === t.id ? t : null), get: () => [], insert: () => ({}),
        update: (col, id, d) => { reg.ordem.push('update'); Object.assign(t, d); return t; },
    };
    const janela = {
        dbRemote: { map: { statusUiParaDb: (s) => mapaStatus[s] || null }, recarregar: () => {} },
        ChamadosApi: { vistoSeguro: Api.vistoSeguro, mudarStatus: async (...a) => { reg.ordem.push('servidor'); reg.mudancas.push(a); return mudarStatus(...a); } },
        EsperaPecaUi: {
            extraDoStatus: async (novo, atual) => { reg.ordem.push('popup'); reg.pedidos.push([novo, atual]); return pedido; },
            montarCartao: (el, id, o) => { reg.ordem.push('cartao'); reg.cartoes.push([id, o]); },
        },
    };
    const dom = { getElementById: (id) => (id === 'detailStatusSelect' ? reg.seletor : id === 'detailPeca' ? { id } : null) };
    const fabrica = new Function('db', 'session', 'toast', 'confirm', 'document', 'window', 'ChamadosApi', 'EstoqueChamado', 'loadKpis', 'renderTable',
        'TICKET_STATUS', 'logAudit', 'currentDetailId', 'EsperaPecaUi', 'viewTicket', corpoAdmin + '\nreturn changeStatus;');
    const fn = fabrica(db, { name: 'Ana' }, (a, b, c) => reg.toasts.push([a, b, c]), () => true, dom, janela, janela.ChamadosApi, undefined,
        () => {}, () => {}, { aguardando: { label: 'Aguardando' }, andamento: { label: 'Em Andamento' }, aguardando_aprovacao: { label: 'Aprovação Orçamento' } }, () => {}, t.id, janela.EsperaPecaUi,
        (id) => { reg.ordem.push('detalhe'); reg.detalhes.push(id); }); // viewTicket: redesenha o detalhe, com o cartão da peça
    return { rodar: () => fn(), reg, t };
}

test('tela admin: extrai o changeStatus real (se isto falhar, os testes abaixo nao valem)', () => {
    assert.ok(corpoAdmin.length > 400);
    assert.ok(corpoAdmin.includes('EsperaPecaUi.extraDoStatus(newStatus, t.status)'));
});

test('tela admin: entrar em "Aguardando" abre o pop-up antes do servidor e manda a data e a peca', async () => {
    const m = montarAdmin({ ticket: { status: 'andamento' }, escolhido: 'aguardando', pedido: { cancelado: false, extra: { retornoPrevisto: '2027-01-05', peca: 'Placa' } }, mudarStatus: async () => ({ ok: true }) });
    await m.rodar();
    assert.deepEqual(m.reg.ordem, ['popup', 'servidor', 'update', 'detalhe']);
    assert.deepEqual(m.reg.pedidos, [['aguardando', 'andamento']]);
    assert.deepEqual(m.reg.mudancas[0], ['ch_1', 'Aguardando Peça', null, { retornoPrevisto: '2027-01-05', peca: 'Placa' }]);
    assert.equal(m.t.status, 'aguardando');
    assert.deepEqual(m.reg.detalhes, ['ch_1'], 'o detalhe inteiro (selo de status e cartao da data) e redesenhado');
});

test('tela admin: cancelar o pop-up nao grava nada e o seletor volta', async () => {
    const m = montarAdmin({ ticket: { status: 'andamento' }, escolhido: 'aguardando', pedido: { cancelado: true, extra: null }, mudarStatus: async () => ({ ok: true }) });
    await m.rodar();
    assert.deepEqual(m.reg.ordem, ['popup']);
    assert.equal(m.reg.seletor.value, 'andamento');
    assert.equal(m.t.status, 'andamento');
    assert.equal(m.reg.toasts.length, 0);
});

test('tela admin: de aprovacao para "Aguardando" tambem chama o servidor (mesmo status no banco) para registrar a data', async () => {
    const m = montarAdmin({ ticket: { status: 'aguardando_aprovacao' }, escolhido: 'aguardando', pedido: { cancelado: false, extra: { retornoPrevisto: '2027-01-05', peca: '' } }, mudarStatus: async () => ({ ok: true }) });
    await m.rodar();
    assert.equal(m.reg.mudancas.length, 1, 'de e para sao Aguardando Peca no banco, mas a data precisa ser gravada');
    assert.equal(m.reg.mudancas[0][3].retornoPrevisto, '2027-01-05');
});

test('tela admin: aprovacao de orcamento segue sem data e avisa o servidor do motivo', async () => {
    const m = montarAdmin({ ticket: { status: 'andamento' }, escolhido: 'aguardando_aprovacao', pedido: { cancelado: false, extra: { motivoEspera: 'aprovacao' } }, mudarStatus: async () => ({ ok: true }) });
    await m.rodar();
    assert.deepEqual(m.reg.mudancas[0], ['ch_1', 'Aguardando Peça', null, { motivoEspera: 'aprovacao' }]);
    assert.equal(m.t.status, 'aguardando_aprovacao');
});

test('tela admin: se o servidor recusa a data, nada muda e o seletor volta', async () => {
    const m = montarAdmin({
        ticket: { status: 'andamento' }, escolhido: 'aguardando', pedido: { cancelado: false, extra: { retornoPrevisto: '2027-01-05', peca: '' } },
        mudarStatus: async () => ({ ok: false, bloqueado: true, codigo: 'RETORNO_PECA_PASSADO', mensagem: 'A data prevista de retorno não pode ser anterior a hoje.' }),
    });
    await m.rodar();
    assert.ok(!m.reg.ordem.includes('update'));
    assert.equal(m.reg.seletor.value, 'andamento');
    assert.equal(m.reg.toasts[0][0], 'Status não alterado');
    assert.match(m.reg.toasts[0][1], /anterior a hoje/);
});

test('tela admin: mudar para outro status nao abre pop-up nem manda extras', async () => {
    const m = montarAdmin({ ticket: { status: 'aberto' }, escolhido: 'andamento', pedido: { cancelado: false, extra: null }, mudarStatus: async () => ({ ok: true }) });
    await m.rodar();
    assert.deepEqual(m.reg.mudancas[0], ['ch_1', 'Em Andamento', null, null]);
});

// ---------- travas no codigo das outras telas ----------

test('travas: tela do tecnico, formularios de resposta, modo campo e paginas carregam e usam o pop-up', () => {
    const tech = lerTelaTechTickets();
    assert.equal((tech.match(/EsperaPecaUi\.extraDoStatus\(/g) || []).length, 2, 'changeStatus e addComment do tecnico');
    assert.equal((tech.match(/ChamadosApi\.mudarStatus\(t\.id, 'Aguardando Peça', null, pedidoPeca\.extra\)/g) || []).length, 2);
    assert.match(tech, /EsperaPecaUi\.montarCartao\(document\.getElementById\('detailPeca'\), id/);
    const admin = lerTelaTickets();
    assert.equal((admin.match(/EsperaPecaUi\.extraDoStatus\(/g) || []).length, 2, 'changeStatus e addComment do admin');
    assert.match(admin, /EsperaPecaUi\.montarCartao\(document\.getElementById\('detailPeca'\), id/);
    const campo = ler('js/pages/tech-campo.js');
    assert.match(campo, /EsperaPecaUi\.pedir\(/);
    assert.match(campo, /acao\.retornoPrevisto = extra\.retornoPrevisto/);
    assert.match(campo, /novo === 'Aguardando Peça' && visto !== 'Aguardando Peça'/);
    for (const h of ['admin/tickets.html', 'tech/tickets.html']) {
        const html = ler(h);
        assert.ok(html.includes('<div id="detailPeca"></div>'), h);
        assert.ok(html.indexOf('chamados-api.js') < html.indexOf('espera-peca-ui.js'), h + ': a API carrega antes do pop-up');
    }
    const campoHtml = ler('tech/campo.html');
    assert.ok(campoHtml.indexOf('espera-peca-ui.js') > 0 && campoHtml.indexOf('espera-peca-ui.js') < campoHtml.indexOf('tech-campo.js'));
});
