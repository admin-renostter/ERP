'use strict';
// R3: tela do reagendamento da visita (js/reagendamento-ui.js) e a ligacao nas telas do escritorio e do tecnico.
// Sem navegador: DOM, fetch e API falsos. A regra em si e testada em reagendamentoPg.test.js e reagendamentoRotas.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lerTelaTickets, lerTelaTechTickets } = require('./_telaTickets');
const { lerTelaPortal } = require('./_telaPortal');
const Ui = require('../../js/reagendamento-ui.js');
require('../../js/http.js'); // o cliente passa pelo Http de verdade; so o fetch e falso

const raiz = path.join(__dirname, '..', '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');
const servidor = ler('cora-api/services/chamados/reagendamento.js');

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
    const doc = { activeElement: null };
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
const esperar = () => new Promise((r) => setImmediate(r));

/** Container falso: querySelector devolve um "botao" fixo se o atributo estiver no HTML montado. */
function containerFalso() {
    const c = { innerHTML: '', botoes: {} };
    c.querySelector = (sel) => {
        const m = /\[(data-rg-[a-z]+)\]/.exec(sel);
        if (!m || !c.innerHTML.includes(m[1])) return null;
        if (!c.botoes[m[1]]) c.botoes[m[1]] = { listeners: {}, addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }, clicar() { (this.listeners.click || []).forEach((f) => f({})); } };
        return c.botoes[m[1]];
    };
    return c;
}

const docOriginal = globalThis.document;
const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
const toastOriginal = globalThis.toast;
let doc;
test.beforeEach(() => { doc = novoDoc(); globalThis.document = doc; globalThis.auth = { authHeader: () => ({ Authorization: 'Bearer tk' }) }; });
test.afterEach(() => { globalThis.document = docOriginal; globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal; globalThis.toast = toastOriginal; });

const AGORA = new Date('2026-12-29T15:00:00-03:00');
const resp = (http, corpo) => ({ ok: http >= 200 && http < 300, status: http, json: async () => { if (corpo === undefined) throw new Error('sem corpo'); return corpo; }, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) });

// ---------- datas ----------

test('datas sempre no horario de Brasilia, qualquer que seja o fuso do navegador', () => {
    assert.equal(Ui.formatarDataHora('2026-12-30T13:00:00Z'), '30/12/2026 10:00');
    assert.equal(Ui.formatarDataHora('2026-12-30T02:30:00Z'), '29/12/2026 23:30');
    assert.equal(Ui.formatarDataHora('2026-12-30T03:00:00Z'), '30/12/2026 00:00');
    for (const ruim of [null, undefined, '', 'amanha', 'x']) assert.equal(Ui.formatarDataHora(ruim), '');
    assert.equal(Ui.formatarJanela('2026-12-30T13:00:00Z', '2026-12-30T15:00:00Z'), '30/12/2026 10:00 às 12:00');
    assert.equal(Ui.formatarJanela('2026-12-30T13:00:00Z', null), '30/12/2026 10:00');
    assert.equal(Ui.formatarJanela('2026-12-30T23:00:00Z', '2026-12-31T04:00:00Z'), '30/12/2026 20:00 até 31/12/2026 01:00');
    assert.equal(Ui.formatarJanela(null, null), '');
});

test('campo de data e hora: ida e volta com o horario de Brasilia; valores impossiveis viram null', () => {
    assert.equal(Ui.paraCampo('2026-12-30T13:00:00Z'), '2026-12-30T10:00');
    assert.equal(Ui.doCampo('2026-12-30T10:00'), '2026-12-30T10:00:00-03:00');
    assert.equal(new Date(Ui.doCampo('2026-12-30T10:00')).toISOString(), '2026-12-30T13:00:00.000Z');
    assert.equal(Ui.paraCampo(new Date(Ui.doCampo('2027-01-02T08:15'))), '2027-01-02T08:15');
    for (const ruim of ['', '  ', null, undefined, '2026-02-30T10:00', '2026-12-30T25:00', '2026-12-30', '30/12/2026 10:00', 'amanha']) assert.equal(Ui.doCampo(ruim), null, String(ruim));
});

// ---------- regras: as mesmas do servidor ----------

test('validarProposta: mesmas mensagens do servidor (nao pode divergir) e mesmos limites', () => {
    for (const msg of ['A nova data precisa ser daqui a pelo menos', 'A nova data pode ser no máximo daqui a', 'Conte o motivo do reagendamento.']) {
        assert.ok(servidor.includes(msg), 'o servidor nao tem a mensagem: ' + msg);
    }
    assert.match(servidor, /const ANTECEDENCIA_MIN_H = 2;/);
    assert.match(servidor, /const HORIZONTE_DIAS = 90;/);
    const base = { inicio: '2026-12-31T10:00', motivo: 'Peca nao chegou' };
    const bom = Ui.validarProposta(base, AGORA);
    assert.deepEqual(bom, { ok: true, inicio: '2026-12-31T10:00:00-03:00', fim: null, motivo: 'Peca nao chegou' });
    assert.equal(Ui.validarProposta({ ...base, inicio: '' }, AGORA).erro, 'Informe a nova data e hora de início.');
    assert.equal(Ui.validarProposta({ ...base, inicio: '2026-12-29T16:59' }, AGORA).erro, 'A nova data precisa ser daqui a pelo menos 2 horas.');
    assert.equal(Ui.validarProposta({ ...base, inicio: '2026-12-29T17:00' }, AGORA).ok, true, 'exatamente 2 horas vale');
    assert.equal(Ui.validarProposta({ ...base, inicio: '2026-12-29T14:00' }, AGORA).ok, false, 'no passado');
    assert.equal(Ui.validarProposta({ ...base, inicio: '2027-03-29T15:00' }, AGORA).ok, true, 'exatamente 90 dias vale');
    assert.equal(Ui.validarProposta({ ...base, inicio: '2027-03-29T15:01' }, AGORA).erro, 'A nova data pode ser no máximo daqui a 90 dias.');
    assert.equal(Ui.validarProposta({ ...base, fim: '2026-12-31T10:00' }, AGORA).erro, 'O fim da visita precisa ser depois do início.');
    assert.equal(Ui.validarProposta({ ...base, fim: '2026-12-31T09:00' }, AGORA).ok, false);
    assert.equal(Ui.validarProposta({ ...base, fim: 'xx' }, AGORA).erro, 'Informe o fim da visita com data e hora válidas.');
    assert.equal(Ui.validarProposta({ ...base, fim: '2026-12-31T12:00' }, AGORA).fim, '2026-12-31T12:00:00-03:00');
    assert.equal(Ui.validarProposta({ ...base, motivo: ' ab ' }, AGORA).erro, 'Conte o motivo do reagendamento.');
    assert.equal(Ui.validarProposta({ ...base, motivo: '' }, AGORA).ok, false);
    assert.equal(Ui.validarProposta({ ...base, motivo: '', motivoObrigatorio: false }, AGORA).ok, true);
    assert.equal(Ui.validarProposta({ ...base, motivo: ' x'.repeat(400) }, AGORA).motivo.length <= 300, true);
    assert.equal(Ui.validarProposta(null, AGORA).ok, false);
});

// ---------- cartao ----------

const visita = { id: 'ag1', inicio: '2026-12-30T13:00:00Z', fim: '2026-12-30T15:00:00Z', status: 'agendado' };
const pedido = { id: 'p1', status: 'pendente', propostoPorPapel: 'cliente', propostoPorNome: 'Maria <b>', motivo: 'Viagem "urgente"', novoInicio: '2026-12-31T13:00:00Z', novoFim: '2026-12-31T15:00:00Z', expiraEm: '2026-12-30T12:00:00Z' };
const estado = (extra) => Object.assign({ chamadoId: 'ch1', visita, pendente: null, historico: [], podeSolicitar: false, podeResponder: false, podeCancelar: false }, extra);

test('cartaoHtml: nada para mostrar vira vazio; so os botoes que o servidor liberou aparecem', () => {
    assert.equal(Ui.cartaoHtml(null, 'tecnico'), '');
    assert.equal(Ui.cartaoHtml(estado({ visita: null }), 'tecnico'), '');
    const so = Ui.cartaoHtml(estado(), 'escritorio');
    assert.match(so, /Visita: <strong>30\/12\/2026 10:00 às 12:00<\/strong>/);
    assert.doesNotMatch(so, /data-rg-(propor|aceitar|recusar|cancelar)/);
    assert.match(Ui.cartaoHtml(estado({ podeSolicitar: true }), 'tecnico'), /data-rg-propor/);
    const resp1 = Ui.cartaoHtml(estado({ pendente: pedido, podeResponder: true }), 'tecnico');
    assert.match(resp1, /data-rg-aceitar/);
    assert.match(resp1, /data-rg-recusar/);
    assert.doesNotMatch(resp1, /data-rg-(propor|cancelar)/);
    assert.match(Ui.cartaoHtml(estado({ pendente: pedido, podeCancelar: true }), 'escritorio'), /data-rg-cancelar/);
});

test('cartaoHtml: quem propos, motivo, prazo; texto da pessoa vai escapado', () => {
    const h = Ui.cartaoHtml(estado({ pendente: pedido, podeResponder: true }), 'tecnico');
    assert.match(h, /o cliente \(Maria &lt;b&gt;\) propõe remarcar a visita para <strong>31\/12\/2026 10:00 às 12:00<\/strong>/);
    assert.match(h, /Motivo: Viagem &quot;urgente&quot;/);
    assert.match(h, /Responder até 30\/12\/2026 09:00/);
    assert.doesNotMatch(h, /<b>/);
    const meu = Ui.cartaoHtml(estado({ pendente: { ...pedido, propostoPorPapel: 'tecnico', propostoPorNome: 'Tiago' }, podeCancelar: true }), 'tecnico');
    assert.match(meu, /Você propôs remarcar/);
    assert.doesNotMatch(meu, /Tiago/);
});

test('cartaoHtml: sem pedido em aberto mostra o resultado do ultimo; pedido ainda pendente no historico nao conta', () => {
    const h = (status, extra) => Ui.cartaoHtml(estado({ historico: [{ id: 'p0', status, respondidoEm: '2026-12-28T13:00:00Z', respostaMotivo: 'Nao posso', ...extra }] }), 'tecnico');
    assert.match(h('aceito'), /Último pedido de reagendamento: aceito em 28\/12\/2026 10:00\. Nao posso/);
    assert.match(h('recusado'), /recusado/);
    assert.match(h('cancelado'), /cancelado/);
    assert.match(h('expirado'), /venceu sem resposta/);
    assert.doesNotMatch(h('pendente'), /Último pedido/);
    assert.doesNotMatch(h('aceito', { respostaMotivo: '<script>' }), /<script>/);
    // com um pedido em aberto o historico some: o que importa e o pedido
    assert.doesNotMatch(Ui.cartaoHtml(estado({ pendente: pedido, historico: [{ status: 'aceito' }] }), 'tecnico'), /Último pedido/);
    // sem visita (chamado encerrado) mas com historico ainda mostra o resultado
    assert.match(Ui.cartaoHtml(estado({ visita: null, historico: [{ status: 'aceito' }] }), 'tecnico'), /Último pedido/);
});

// ---------- cliente da API ----------

test('criarApi: urls, verbos, cabecalhos e o que devolve em cada situacao', async () => {
    const api = Ui.criarApi({
        chamadoUrl: (id) => '/x/' + encodeURIComponent(id) + '/reag',
        pedidoUrl: (pid, acao) => '/x/pedidos/' + encodeURIComponent(pid) + '/' + acao,
        cabecalhos: () => ({ Authorization: 'Bearer tk' })
    });
    const chamadas = [];
    let proxima;
    globalThis.fetch = async (url, opc) => { chamadas.push({ url, opc }); if (proxima instanceof Error) throw proxima; return proxima; };

    proxima = resp(200, { success: true, data: { chamadoId: 'a/b', podeSolicitar: true } });
    assert.deepEqual(await api.estado('a/b'), { ok: true, estado: { chamadoId: 'a/b', podeSolicitar: true } });
    assert.equal(chamadas[0].url, '/x/a%2Fb/reag');
    assert.equal(chamadas[0].opc.method, 'GET');
    assert.equal(chamadas[0].opc.body, undefined);
    assert.deepEqual(chamadas[0].opc.headers, { Accept: 'application/json', Authorization: 'Bearer tk' });

    proxima = resp(200, { success: true, data: { id: 'p1' } });
    assert.deepEqual(await api.propor('ch1', { inicio: 'i', motivo: 'm' }), { ok: true, dados: { id: 'p1' } });
    assert.equal(chamadas[1].opc.method, 'POST');
    assert.equal(chamadas[1].opc.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(chamadas[1].opc.body), { inicio: 'i', motivo: 'm' });

    await api.responder('p 1', { aceitar: true });
    assert.equal(chamadas[2].url, '/x/pedidos/p%201/responder');
    assert.deepEqual(JSON.parse(chamadas[2].opc.body), { aceitar: true });
    await api.cancelar('p1', 'Desisti');
    assert.equal(chamadas[3].url, '/x/pedidos/p1/cancelar');
    assert.deepEqual(JSON.parse(chamadas[3].opc.body), { motivo: 'Desisti' });
    await api.cancelar('p1');
    assert.deepEqual(JSON.parse(chamadas[4].opc.body), { motivo: '' });

    proxima = resp(409, { success: false, error: 'O técnico já tem outro compromisso nesse horário.', code: 'CONFLITO' });
    assert.deepEqual(await api.propor('ch1', {}), { ok: false, bloqueado: true, codigo: 'CONFLITO', mensagem: 'O técnico já tem outro compromisso nesse horário.' });
    assert.deepEqual(await api.estado('ch1'), { ok: false });
    proxima = resp(401, { success: false, error: 'Não autenticado' });
    assert.deepEqual(await api.propor('ch1', {}), { ok: false, bloqueado: false, motivo: 'sem sessão' });
    proxima = resp(500, { success: false, error: 'Erro interno' });
    assert.deepEqual(await api.propor('ch1', {}), { ok: false, bloqueado: false, motivo: 'HTTP 500' });
    proxima = resp(502);
    assert.deepEqual(await api.propor('ch1', {}), { ok: false, bloqueado: false, motivo: 'HTTP 502' });
    // 200 que o servidor marcou como falha, ou sem corpo legivel, nunca conta como sucesso
    proxima = resp(200, { success: false, error: 'x' });
    assert.deepEqual(await api.propor('ch1', {}), { ok: false, bloqueado: false, motivo: 'HTTP 200' });
    assert.deepEqual(await api.estado('ch1'), { ok: false });
    proxima = resp(200);
    assert.deepEqual(await api.propor('ch1', {}), { ok: false, bloqueado: false, motivo: 'HTTP 200' });
    proxima = new Error('rede');
    assert.deepEqual(await api.propor('ch1', {}), { ok: false, bloqueado: false, motivo: 'sem conexão' });
    assert.deepEqual(await api.estado('ch1'), { ok: false });
});

test('criarApi: com token proprio (portal) nao mexe na sessao do escritorio; a equipe usa a sessao e sai se ela venceu', async () => {
    const guardado = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const expirarOriginal = Http.aoExpirar;
    Object.defineProperty(globalThis, 'sessionStorage', { value: { getItem: () => '{"accessToken":"sessao"}', removeItem() {} }, configurable: true, writable: true });
    let expirou = 0;
    Http._reiniciar();
    Http.aoExpirar = () => { expirou++; };
    try {
        const chamadas = [];
        globalThis.fetch = async (url, opc) => { chamadas.push({ url, opc }); return resp(401, { success: false, error: 'Não autenticado' }); };

        const portal = Ui.criarApi({
            chamadoUrl: (id) => '/p/' + id, pedidoUrl: (pid, acao) => '/p/' + pid + '/' + acao,
            cabecalhos: () => ({ Authorization: 'Bearer portal' })
        });
        assert.deepEqual(await portal.propor('c1', {}), { ok: false, bloqueado: false, motivo: 'sem sessão' });
        assert.equal(chamadas[0].opc.headers.Authorization, 'Bearer portal');
        assert.equal(expirou, 0, 'o 401 do portal nao pode derrubar a sessao do escritorio');

        const equipe = Ui.apiStaff();
        assert.deepEqual(await equipe.propor('a/b', {}), { ok: false, bloqueado: false, motivo: 'sem sessão' });
        assert.equal(chamadas[1].url, '/api/chamados/a%2Fb/reagendamento');
        assert.equal(chamadas[1].opc.headers.Authorization, 'Bearer tk');
        assert.equal(expirou, 1, 'a equipe com sessao vencida volta ao login');
        await equipe.cancelar('p 1', 'x');
        assert.equal(chamadas[2].url, '/api/chamados/reagendamentos/p%201/cancelar');
    } finally {
        Http.aoExpirar = expirarOriginal;
        Http._reiniciar();
        if (guardado) Object.defineProperty(globalThis, 'sessionStorage', guardado); else delete globalThis.sessionStorage;
    }
});

// ---------- pop-ups ----------

function preencher(valores) { for (const [id, v] of Object.entries(valores)) porId(doc.body, 'rg_' + id).value = v; }

test('pedirProposta: limites nos campos, erro explicado no proprio pop-up, confirmar devolve o instante de Brasilia', async () => {
    const ativo = doc.createElement('button'); doc.body.appendChild(ativo); ativo.focus();
    const p = Ui.pedirProposta({ agora: AGORA });
    const inicio = porId(doc.body, 'rg_inicio');
    assert.equal(inicio.attrs.type, 'datetime-local');
    assert.equal(inicio.attrs.min, '2026-12-29T17:00');
    assert.equal(inicio.attrs.max, '2027-03-29T15:00');
    assert.equal(doc.activeElement, inicio, 'foco no primeiro campo');
    assert.ok(doc.head.children.some((c) => c.id === 'rgEstilo'), 'estilo proprio');

    botao(doc.body, 'Enviar pedido').emit('click');
    assert.equal(porId(doc.body, 'rgErro').textContent, 'Informe a nova data e hora de início.');
    assert.ok(achar(doc.body, (e) => e.className === 'rg-overlay'), 'continua aberto');
    preencher({ inicio: '2026-12-31T10:00', motivo: 'ab' });
    assert.equal(porId(doc.body, 'rgErro').textContent, 'Informe a nova data e hora de início.');
    porId(doc.body, 'rg_inicio').emit('input');
    assert.equal(porId(doc.body, 'rgErro').textContent, '', 'digitar limpa o erro');
    botao(doc.body, 'Enviar pedido').emit('click');
    assert.equal(porId(doc.body, 'rgErro').textContent, 'Conte o motivo do reagendamento.');
    preencher({ motivo: 'Peca nao chegou' });
    botao(doc.body, 'Enviar pedido').emit('click');
    const r = await p;
    assert.deepEqual({ inicio: r.inicio, fim: r.fim, motivo: r.motivo }, { inicio: '2026-12-31T10:00:00-03:00', fim: null, motivo: 'Peca nao chegou' });
    assert.equal(achar(doc.body, (e) => e.className === 'rg-overlay'), null, 'fechou');
    assert.equal(doc.activeElement, ativo, 'foco volta para onde estava');
});

test('pedirProposta: Cancelar e Esc devolvem null; clique fora nao fecha; Enter confirma', async () => {
    let p = Ui.pedirProposta({ agora: AGORA });
    botao(doc.body, 'Cancelar').emit('click');
    assert.equal(await p, null);
    p = Ui.pedirProposta({ agora: AGORA });
    achar(doc.body, (e) => e.className === 'rg-overlay').emit('keydown', { key: 'Escape' });
    assert.equal(await p, null);
    p = Ui.pedirProposta({ agora: AGORA });
    const overlay = achar(doc.body, (e) => e.className === 'rg-overlay');
    overlay.emit('click', { target: porId(doc.body, 'rg_inicio') });
    assert.ok(achar(doc.body, (e) => e.className === 'rg-overlay'), 'clique dentro nao fecha');
    overlay.emit('click'); // clique fora tambem nao fecha: so Cancelar e Esc
    assert.ok(achar(doc.body, (e) => e.className === 'rg-overlay'), 'clique fora nao fecha');
    overlay.emit('keydown', { key: 'Escape' });
    assert.equal(await p, null);
    p = Ui.pedirProposta({ agora: AGORA });
    preencher({ inicio: '2026-12-31T10:00', fim: '2026-12-31T12:30', motivo: 'Viagem' });
    const ev = achar(doc.body, (e) => e.className === 'rg-overlay').emit('keydown', { key: 'Enter' });
    assert.equal(ev.prevented, true);
    assert.equal((await p).fim, '2026-12-31T12:30:00-03:00');
});

test('pedirRecusa: motivo opcional; so vira contraproposta se houver data, e a data passa nas mesmas regras', async () => {
    let p = Ui.pedirRecusa({ agora: AGORA });
    botao(doc.body, 'Recusar').emit('click');
    assert.deepEqual(await p, { ok: true, motivo: '', contraproposta: null });

    p = Ui.pedirRecusa({ agora: AGORA });
    preencher({ motivo: ' Nao posso ', inicio: '2027-01-02T08:00' });
    botao(doc.body, 'Recusar').emit('click');
    assert.deepEqual(await p, { ok: true, motivo: 'Nao posso', contraproposta: { inicio: '2027-01-02T08:00:00-03:00', fim: undefined, motivo: 'Nao posso' } });

    p = Ui.pedirRecusa({ agora: AGORA });
    preencher({ inicio: '2026-12-29T16:00' });
    botao(doc.body, 'Recusar').emit('click');
    assert.equal(porId(doc.body, 'rgErro').textContent, 'A nova data precisa ser daqui a pelo menos 2 horas.');
    botao(doc.body, 'Voltar').emit('click');
    assert.equal(await p, null);

    p = Ui.pedirRecusa({ agora: AGORA });
    preencher({ inicio: '2027-01-02T08:00', fim: '2027-01-02T07:00' });
    botao(doc.body, 'Recusar').emit('click');
    assert.equal(porId(doc.body, 'rgErro').textContent, 'O fim da visita precisa ser depois do início.');
    botao(doc.body, 'Voltar').emit('click');
    await p;
});

// ---------- montarCartao ----------

function apiFalsa(estados, respostas) {
    const log = [];
    const fila = estados.slice();
    const api = {
        log,
        estado: async (id) => { log.push(['estado', id]); const e = fila.length > 1 ? fila.shift() : fila[0]; return e ? { ok: true, estado: e } : { ok: false }; },
        propor: async (id, corpo) => { log.push(['propor', id, corpo]); return respostas.propor || { ok: true, dados: {} }; },
        responder: async (pid, corpo) => { log.push(['responder', pid, corpo]); return respostas.responder || { ok: true, dados: {} }; },
        cancelar: async (pid, motivo) => { log.push(['cancelar', pid, motivo]); return respostas.cancelar || { ok: true, dados: {} }; }
    };
    return api;
}
const avisos = [];
const aviso = (t, x, tipo) => avisos.push([t, x, tipo]);

test('montarCartao: sem rede ou sem permissao a tela nao mostra nada e nao quebra', async () => {
    const c = containerFalso();
    assert.equal(await Ui.montarCartao(c, 'ch1', { api: apiFalsa([null], {}) }), null);
    assert.equal(c.innerHTML, '');
    assert.equal(await Ui.montarCartao(null, 'ch1', {}), null);
    const quebrada = { estado: async () => { throw new Error('x'); } };
    assert.equal(await Ui.montarCartao(c, 'ch1', { api: quebrada }), null);
});

test('montarCartao: reagendar visita envia o pedido e remonta o cartao', async () => {
    avisos.length = 0;
    const c = containerFalso();
    const api = apiFalsa([estado({ podeSolicitar: true })], {});
    let mudou = 0;
    await Ui.montarCartao(c, 'ch1', { api, papel: 'tecnico', aviso, aoMudar: () => { mudou++; } });
    assert.match(c.innerHTML, /data-rg-propor/);
    c.botoes['data-rg-propor'].clicar();
    const inicio = porId(doc.body, 'rg_inicio');
    assert.ok(inicio, 'abriu o pop-up');
    const dia = new Date(Date.now() + 5 * 86400000);
    preencher({ inicio: Ui.paraCampo(dia), motivo: 'Peca nao chegou' });
    botao(doc.body, 'Enviar pedido').emit('click');
    await esperar(); await esperar(); await esperar();
    const propor = api.log.find((l) => l[0] === 'propor');
    assert.equal(propor[1], 'ch1');
    assert.deepEqual(Object.keys(propor[2]).sort(), ['fim', 'inicio', 'motivo']);
    assert.equal(propor[2].motivo, 'Peca nao chegou');
    assert.equal(propor[2].fim, undefined);
    assert.deepEqual(avisos[0], ['Pedido enviado', 'A outra parte precisa aceitar a nova data.', 'success']);
    assert.equal(mudou, 1);
    assert.equal(api.log.filter((l) => l[0] === 'estado').length, 2, 'remontou');
});

test('montarCartao: aceitar pede confirmacao e so envia depois dela', async () => {
    avisos.length = 0;
    const c = containerFalso();
    const api = apiFalsa([estado({ pendente: pedido, podeResponder: true })], {});
    let mudou = 0;
    await Ui.montarCartao(c, 'ch1', { api, papel: 'tecnico', aviso, aoMudar: () => { mudou++; } });
    c.botoes['data-rg-aceitar'].clicar();
    assert.match(achar(doc.body, (e) => e.tagName === 'p').textContent, /A visita passa para 31\/12\/2026 10:00 às 12:00\./);
    botao(doc.body, 'Voltar').emit('click');
    await esperar();
    assert.equal(api.log.some((l) => l[0] === 'responder'), false, 'voltar nao envia nada');
    c.botoes['data-rg-aceitar'].clicar();
    botao(doc.body, 'Aceitar').emit('click');
    await esperar(); await esperar(); await esperar();
    assert.deepEqual(api.log.find((l) => l[0] === 'responder'), ['responder', 'p1', { aceitar: true }]);
    assert.deepEqual(avisos[0], ['Reagendamento aceito', 'Visita remarcada para 31/12/2026 10:00 às 12:00.', 'success']);
    assert.equal(mudou, 1);
});

test('montarCartao: recusar com outra data sugerida manda a contraproposta; recusar simples nao', async () => {
    avisos.length = 0;
    const c = containerFalso();
    const api = apiFalsa([estado({ pendente: pedido, podeResponder: true })], {});
    await Ui.montarCartao(c, 'ch1', { api, papel: 'tecnico', aviso });
    c.botoes['data-rg-recusar'].clicar();
    const dia = Ui.paraCampo(new Date(Date.now() + 9 * 86400000));
    preencher({ motivo: 'Nao posso', inicio: dia });
    botao(doc.body, 'Recusar').emit('click');
    await esperar(); await esperar(); await esperar();
    const [, pid, corpo] = api.log.find((l) => l[0] === 'responder');
    assert.equal(pid, 'p1');
    assert.equal(corpo.aceitar, false);
    assert.equal(corpo.motivo, 'Nao posso');
    assert.equal(corpo.contraproposta.inicio, Ui.doCampo(dia));
    assert.equal(avisos[0][0], 'Recusado, com nova data sugerida');

    api.log.length = 0; avisos.length = 0;
    c.botoes['data-rg-recusar'].clicar();
    botao(doc.body, 'Recusar').emit('click');
    await esperar(); await esperar(); await esperar();
    const [, , corpo2] = api.log.find((l) => l[0] === 'responder');
    assert.deepEqual(corpo2, { aceitar: false, motivo: undefined });
    assert.deepEqual(avisos[0], ['Pedido recusado', 'A visita continua como estava.', 'success']);
});

test('montarCartao: cancelar pede confirmacao e manda o pedido certo', async () => {
    avisos.length = 0;
    const c = containerFalso();
    const api = apiFalsa([estado({ pendente: { ...pedido, propostoPorPapel: 'tecnico' }, podeCancelar: true })], {});
    await Ui.montarCartao(c, 'ch1', { api, papel: 'escritorio', aviso });
    c.botoes['data-rg-cancelar'].clicar();
    botao(doc.body, 'Cancelar pedido').emit('click');
    await esperar(); await esperar(); await esperar();
    assert.deepEqual(api.log.find((l) => l[0] === 'cancelar'), ['cancelar', 'p1', '']);
    assert.deepEqual(avisos[0], ['Pedido cancelado', 'A visita continua na data atual.', 'success']);
});

test('montarCartao: quando o servidor recusa, a pessoa le o motivo, a tela nao avisa que mudou e o cartao e remontado', async () => {
    avisos.length = 0;
    const c = containerFalso();
    const api = apiFalsa([estado({ pendente: pedido, podeResponder: true })], { responder: { ok: false, bloqueado: true, codigo: 'CONFLITO', mensagem: 'O técnico já tem outro compromisso nesse horário.' } });
    let mudou = 0;
    await Ui.montarCartao(c, 'ch1', { api, papel: 'tecnico', aviso, aoMudar: () => { mudou++; } });
    c.botoes['data-rg-aceitar'].clicar();
    botao(doc.body, 'Aceitar').emit('click');
    await esperar(); await esperar(); await esperar();
    assert.deepEqual(avisos[0], ['Não concluído', 'O técnico já tem outro compromisso nesse horário.', 'error']);
    assert.equal(mudou, 0);
    assert.equal(api.log.filter((l) => l[0] === 'estado').length, 2, 'remontou para mostrar o estado verdadeiro');

    avisos.length = 0;
    const api2 = apiFalsa([estado({ pendente: pedido, podeResponder: true })], { responder: { ok: false, bloqueado: false, motivo: 'sem conexão' } });
    const c2 = containerFalso();
    await Ui.montarCartao(c2, 'ch1', { api: api2, aviso });
    c2.botoes['data-rg-aceitar'].clicar();
    botao(doc.body, 'Aceitar').emit('click');
    await esperar(); await esperar(); await esperar();
    assert.deepEqual(avisos[0], ['Não concluído', 'Não foi possível concluir agora. Tente de novo.', 'error']);
});

test('montarCartao: resposta atrasada de outro chamado e descartada', async () => {
    const c = containerFalso();
    const soltar = [];
    const api = {
        estado: (id) => new Promise((res) => { soltar.push(() => res({ ok: true, estado: estado({ chamadoId: id, visita: { ...visita, inicio: id === 'ch1' ? '2026-12-30T13:00:00Z' : '2027-01-05T13:00:00Z', fim: '2027-01-05T15:00:00Z' } }) })); })
    };
    const p1 = Ui.montarCartao(c, 'ch1', { api });
    const p2 = Ui.montarCartao(c, 'ch2', { api });
    soltar[1](); await p2;
    assert.match(c.innerHTML, /05\/01\/2027/);
    soltar[0](); assert.equal(await p1, null);
    assert.match(c.innerHTML, /05\/01\/2027/, 'o chamado antigo nao sobrescreve o novo');
});

// ---------- ligacao nas telas ----------

test('telas do escritorio e do tecnico: carregam o modulo, tem onde mostrar o cartao e o abrem com o papel certo', () => {
    for (const [html, pagina, papel] of [['admin/tickets.html', 'js/pages/admin__tickets.js', 'escritorio'], ['tech/tickets.html', 'js/pages/tech__tickets.js', 'tecnico']]) {
        const h = ler(html);
        assert.match(h, /<div id="detailPeca"><\/div>\s*<div id="detailReagendamento"><\/div>/, html);
        assert.match(h, /<script src="\.\.\/js\/espera-peca-ui\.js"><\/script>\s*<script src="\.\.\/js\/reagendamento-ui\.js\?v=20261230"><\/script>/, html);
        const js = pagina === 'js/pages/admin__tickets.js' ? lerTelaTickets() : lerTelaTechTickets();
        const usos = js.match(new RegExp("ReagendamentoUi\\.montarCartao\\(document\\.getElementById\\('detailReagendamento'\\), \\w+(\\.id)?, \\{ papel: '" + papel + "' \\}\\)", 'g')) || [];
        assert.equal(usos.length, 1, `${pagina}: ao abrir o chamado (depois de mudar o status, viewTicket reabre o detalhe inteiro)`);
        assert.equal((js.match(/EsperaPecaUi\.montarCartao/g) || []).length, 1, `${pagina}: o cartao da peca e montado ao abrir o chamado`);
    }
});

test('rotas do cliente da API da tela existem no servidor', () => {
    const rotas = ler('cora-api/routes/chamadosCiclo.js');
    assert.match(rotas, /router\.get\('\/:id\/reagendamento'/);
    assert.match(rotas, /router\.post\('\/:id\/reagendamento'/);
    assert.match(rotas, /router\.post\('\/reagendamentos\/:pid\/responder'/);
    assert.match(rotas, /router\.post\('\/reagendamentos\/:pid\/cancelar'/);
    const ui = ler('js/reagendamento-ui.js');
    assert.match(ui, /'\/api\/chamados\/' \+ encodeURIComponent\(id\) \+ '\/reagendamento'/);
    assert.match(ui, /'\/api\/chamados\/reagendamentos\/' \+ encodeURIComponent\(pid\) \+ '\/' \+ acao/);
});

test('pedirRecusa: sugerir outra data nao exige motivo (so a proposta nova exige)', async () => {
    const p = Ui.pedirRecusa({ agora: AGORA });
    preencher({ inicio: '2027-01-02T08:00' });
    botao(doc.body, 'Recusar').emit('click');
    assert.deepEqual(await p, { ok: true, motivo: '', contraproposta: { inicio: '2027-01-02T08:00:00-03:00', fim: undefined, motivo: undefined } });
});
test('montarCartao: sem visita ou com falha ao carregar, mostra o texto pedido pela tela (e so ele); sem texto, nada', async () => {
    const opts = { textoVazio: 'Sem visita <agendada>', textoFalha: 'Falhou ao carregar' };
    const c = containerFalso();
    await Ui.montarCartao(c, 'ch1', { ...opts, api: apiFalsa([estado({ visita: null })], {}) });
    assert.match(c.innerHTML, /data-rg-aviso/);
    assert.match(c.innerHTML, /Sem visita &lt;agendada&gt;/);
    assert.doesNotMatch(c.innerHTML, /Falhou/);
    await Ui.montarCartao(c, 'ch1', { ...opts, api: apiFalsa([null], {}) });
    assert.match(c.innerHTML, /Falhou ao carregar/);
    assert.doesNotMatch(c.innerHTML, /Sem visita/);
    await Ui.montarCartao(c, 'ch1', { ...opts, api: apiFalsa([estado()], {}) });
    assert.doesNotMatch(c.innerHTML, /data-rg-aviso/, 'com visita mostra o cartao, nao o aviso');
    assert.match(c.innerHTML, /Visita:/);
    await Ui.montarCartao(c, 'ch1', { api: apiFalsa([estado({ visita: null })], {}) });
    assert.equal(c.innerHTML, '');
    await Ui.montarCartao(c, 'ch1', { api: apiFalsa([null], {}) });
    assert.equal(c.innerHTML, '');
});

test('portal do cliente: carrega o modulo antes da pagina, tem o pop-up, libera os nomes da CSP e usa as rotas do portal', () => {
    const h = ler('portal/index.html');
    assert.match(h, /<script src="\.\.\/js\/reagendamento-ui\.js\?v=20261230"><\/script>\s*<script src="\.\.\/js\/pages\/portal__index\.js\?v=20261230"><\/script>/);
    assert.match(h, /<div class="modal-overlay" id="ticketReagendamentoModal">/);
    assert.match(h, /<div id="ticketReagendamentoBody">/);
    assert.match(h, /data-on-click="closeTicketReagendamento\(\)"/);
    assert.match(h, /\.rg-overlay, \.rg-cartao \{ --bg-surface: var\(--bg-card\); --text-primary: var\(--text\); --orange: var\(--primary\); \}/);
    const js = lerTelaPortal();
    for (const nome of ['openTicketReagendamento', 'closeTicketReagendamento']) {
        assert.ok(js.includes(`def('${nome}', function () { return typeof ${nome} !== 'undefined' ? ${nome} : undefined; }, function (v) { ${nome} = v; });`), 'CSP: ' + nome);
        assert.match(js, new RegExp('function ' + nome + '\\('));
    }
    assert.ok(js.includes('chamadoUrl: (id) => `${API}/tickets/${encodeURIComponent(id)}/reagendamento`'));
    assert.ok(js.includes('pedidoUrl: (pid, acao) => `${API}/reagendamentos/${encodeURIComponent(pid)}/${acao}`'));
    assert.ok(js.includes('cabecalhos: () => (authToken ? { Authorization: `Bearer ${authToken}` } : {})'));
    assert.match(js, /papel: 'cliente'/);
    assert.ok(js.includes("showNotification(texto ? `${titulo}: ${texto}` : titulo, tipo === 'error' ? 'error' : 'success')"), 'aviso de erro aparece como erro');
    assert.ok(js.includes("function closeTicketReagendamento() { document.getElementById('ticketReagendamentoModal').classList.remove('active'); }"), 'fechar remove o active');
    assert.ok(js.includes("document.getElementById('ticketReagendamentoModal').classList.add('active');"), 'abrir adiciona o active');
    assert.match(js, /textoVazio: '[^']+'/);
    assert.match(js, /textoFalha: '[^']+'/);
    assert.match(js, /\['Resolvido', 'Fechado', 'Cancelado'\]\.includes\(t\.status\) \? '' : `<button class="btn btn-sm btn-secondary" data-on-click="openTicketReagendamento\('\$\{t\.id\}'\)">/);
    const rotas = ler('cora-api/routes/portal.js');
    assert.match(rotas, /router\.get\('\/tickets\/:id\/reagendamento'/);
    assert.match(rotas, /router\.post\('\/tickets\/:id\/reagendamento'/);
    assert.match(rotas, /router\.post\('\/reagendamentos\/:pid\/responder'/);
    assert.match(rotas, /router\.post\('\/reagendamentos\/:pid\/cancelar'/);
});

test('criarApi: recusa 4xx sem codigo leva codigo null e a mensagem do servidor', async () => {
    const api = Ui.criarApi({ chamadoUrl: (id) => '/x/' + id, pedidoUrl: (p, a) => '/x/' + p + '/' + a, cabecalhos: () => ({}) });
    globalThis.fetch = async () => resp(422, { success: false, error: 'Data no passado.' });
    assert.deepEqual(await api.propor('c1', {}), { ok: false, bloqueado: true, codigo: null, mensagem: 'Data no passado.' });
});
