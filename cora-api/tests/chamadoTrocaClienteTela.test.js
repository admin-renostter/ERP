'use strict';
// Troca de cliente do chamado: rota, cliente da API e tela do escritorio (codigo real de js/pages/admin__tickets*.js).
// Fetch e DOM falsos: roda sem Postgres e sem navegador. As regras do servidor ficam em chamadoTrocaClientePg.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lerTelaTickets } = require('./_telaTickets');
require('./_stubs');
const Api = require('../../js/chamados-api.js');
require('../../js/http.js'); // o cliente passa pelo Http de verdade; so o fetch e falso

const raiz = path.join(__dirname, '..', '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

// ---------- rota ----------

test('rota: POST /:id/cliente so para admin e superadmin e passa so clienteId e motivo', () => {
    const fonte = ler('cora-api/routes/chamadosCiclo.js');
    const m = fonte.match(/router\.post\('\/:id\/cliente', ([^,]+(?:\([^)]*\))?), rota\(/);
    assert.ok(m, 'rota /:id/cliente precisa existir');
    assert.equal(m[1], "requireRole('admin', 'superadmin')");
    assert.match(fonte, /Ciclo\.trocarCliente\(db, ctx, \{ id: req\.params\.id, clienteId: b\.clienteId, motivo: b\.motivo \}\)/);
});

// ---------- cliente da API ----------

const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
test.beforeEach(() => { Api._limparCache(); globalThis.auth = { authHeader: () => ({ Authorization: 'Bearer tk' }) }; });
test.afterEach(() => { globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal; });
const resp = (http, corpo) => ({ ok: http >= 200 && http < 300, status: http, json: async () => { if (corpo === undefined) throw new Error('sem corpo'); return corpo; }, text: async () => JSON.stringify(corpo) });

test('trocarCliente: POST com token, id codificado e so clienteId e motivo; devolve de e para', async () => {
    let visto;
    globalThis.fetch = async (url, opts) => { visto = { url, opts }; return resp(200, { success: true, data: { de: { id: 'a', nome: 'A' }, para: { id: 'b', nome: 'B' }, contratoRemovido: true, pedidoCancelado: false } }); };
    const r = await Api.trocarCliente('ch/1', 'cli_b', 'cadastro errado');
    assert.equal(visto.url, '/api/chamados/ch%2F1/cliente');
    assert.equal(visto.opts.method, 'POST');
    assert.equal(visto.opts.headers.Authorization, 'Bearer tk');
    assert.deepEqual(JSON.parse(visto.opts.body), { clienteId: 'cli_b', motivo: 'cadastro errado' });
    assert.equal(r.ok, true);
    assert.equal(r.dados.para.nome, 'B');
});

test('trocarCliente: recusa do servidor (400, 403, 409 com codigo) bloqueia e leva a mensagem; o resto nao e recusa', async () => {
    for (const [http, corpo] of [
        [409, { success: false, error: 'Chamado fechado não pode mudar de cliente.', code: 'CHAMADO_ENCERRADO' }],
        [409, { success: false, error: 'O chamado foi alterado por outra pessoa. Atualize a tela e tente de novo.', code: 'CONFLITO' }],
        [403, { success: false, error: 'Só o escritório troca o cliente do chamado.', code: 'SEM_PERMISSAO' }],
        [400, { success: false, error: 'O chamado já é desse cliente.', code: 'MESMO_CLIENTE' }],
    ]) {
        globalThis.fetch = async () => resp(http, corpo);
        const r = await Api.trocarCliente('ch_1', 'cli_b', 'motivo');
        assert.equal(r.ok, false);
        assert.equal(r.bloqueado, true, corpo.code);
        assert.equal(r.codigo, corpo.code);
        assert.equal(r.mensagem, corpo.error);
    }
    for (const f of [
        () => resp(401, { success: false, error: 'Autenticação necessária.', code: 'NO_AUTH' }),
        () => resp(404, { success: false, error: 'Cliente não encontrado.', code: 'CLIENTE_NAO_ENCONTRADO' }),
        () => resp(500, { success: false, error: 'Erro interno no chamado.' }),
        () => resp(200, null),
        () => { throw new Error('sem rede'); },
    ]) {
        globalThis.fetch = async () => f();
        const r = await Api.trocarCliente('ch_1', 'cli_b', 'motivo');
        assert.equal(r.ok, false);
        assert.equal(r.bloqueado, false);
    }
});

// ---------- tela: o codigo real do escritorio ----------

const fonteTela = lerTelaTickets();
const iniTela = fonteTela.indexOf('let trocandoCliente = false;');
const fimTela = fonteTela.indexOf('// ─── Transfer ───', iniTela);
const trecho = iniTela >= 0 && fimTela > iniTela ? fonteTela.slice(iniTela, fimTela) : '';

const CLIENTES = [
    { id: 'cli_1', fantasia: 'Joao Paulo', doc: '111' },
    { id: 'cli_2', fantasia: 'Rebbeca Martins', doc: '222' },
    { id: 'cli_3', razaoSocial: 'Alfa <b>Ltda</b>' },
];

function montarTela({ ticket = { id: 'ch_4', num: '#00004', title: 'TESTE reagendamento', clientId: 'cli_1', clientName: 'Joao Paulo' }, clienteId = 'cli_2', motivo = 'cadastro errado', api, semRemote = false }) {
    const reg = { toasts: [], fechados: [], abertos: [], recarregou: 0, kpis: 0, tabela: 0, chamadasApi: [] };
    const els = { trocarClienteLabel: { textContent: '' }, trocarClienteSelect: { innerHTML: '', value: clienteId }, trocarClienteMotivo: { value: motivo } };
    const documento = { getElementById: (id) => els[id] };
    const db = { find: (_c, id) => (ticket && id === ticket.id ? ticket : undefined), get: () => CLIENTES };
    const ChamadosApi = { trocarCliente: (id, c, m) => { reg.chamadasApi.push([id, c, m]); return api(id, c, m); } };
    const win = semRemote ? {} : { dbRemote: { recarregar: () => { reg.recarregou++; } } };
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fabrica = new Function('db', 'document', 'openModal', 'closeModal', 'toast', 'ChamadosApi', 'window', 'loadKpis', 'renderTable', 'currentDetailId', 'esc',
        trecho + '\nreturn { openTrocarClienteModal, confirmTrocarCliente };');
    const tela = fabrica(db, documento, (id) => reg.abertos.push(id), (id) => reg.fechados.push(id),
        (t, m, tipo) => reg.toasts.push({ t, m, tipo }), ChamadosApi, win, () => { reg.kpis++; }, () => { reg.tabela++; }, ticket && ticket.id, esc);
    return { tela, reg, els };
}

test('tela: o trecho existe no arquivo da tela e as funcoes estao registradas para os botoes', () => {
    assert.ok(trecho.includes('async function confirmTrocarCliente()') && trecho.includes('function openTrocarClienteModal()'));
    assert.match(fonteTela, /def\('openTrocarClienteModal'/);
    assert.match(fonteTela, /def\('confirmTrocarCliente'/);
});

test('tela: abrir o pop-up lista os outros clientes em ordem, sem o atual, com o nome escapado, e limpa o motivo', () => {
    const { tela, reg, els } = montarTela({ api: async () => ({ ok: true, dados: {} }) });
    els.trocarClienteMotivo.value = 'sobra de antes';
    tela.openTrocarClienteModal();
    assert.equal(els.trocarClienteMotivo.value, '');
    assert.match(els.trocarClienteLabel.textContent, /#00004 — TESTE reagendamento\. Cliente atual: Joao Paulo/);
    const html = els.trocarClienteSelect.innerHTML;
    assert.ok(!html.includes('value="cli_1"'), 'o cliente atual nao aparece');
    assert.ok(html.indexOf('Alfa') < html.indexOf('Rebbeca'), 'ordem alfabetica');
    assert.ok(html.includes('Alfa &lt;b&gt;Ltda&lt;/b&gt;') && !html.includes('<b>'), 'nome escapado');
    assert.ok(html.includes('Rebbeca Martins (222)'));
    assert.deepEqual(reg.abertos, ['modalTrocarCliente']);
});

test('tela: sem cliente escolhido ou com motivo curto nao chama o servidor e avisa', async () => {
    for (const [clienteId, motivo] of [['', 'cadastro errado'], ['cli_2', ''], ['cli_2', '  '], ['cli_2', 'ab']]) {
        const { tela, reg } = montarTela({ clienteId, motivo, api: async () => ({ ok: true, dados: {} }) });
        await tela.confirmTrocarCliente();
        assert.equal(reg.chamadasApi.length, 0);
        assert.equal(reg.toasts.length, 1);
        assert.equal(reg.toasts[0].tipo, 'warning');
        assert.equal(reg.fechados.length, 0);
    }
});

test('tela: sucesso manda o motivo aparado, recarrega, fecha os dois pop-ups, atualiza a lista e avisa com o nome do novo cliente', async () => {
    const { tela, reg } = montarTela({ motivo: '  cadastro errado  ', api: async () => ({ ok: true, dados: { para: { id: 'cli_2', nome: 'Rebbeca Martins' } } }) });
    await tela.confirmTrocarCliente();
    assert.deepEqual(reg.chamadasApi, [['ch_4', 'cli_2', 'cadastro errado']]);
    assert.equal(reg.recarregou, 1);
    assert.deepEqual(reg.fechados, ['modalTrocarCliente', 'modalDetail']);
    assert.equal(reg.kpis, 1);
    assert.equal(reg.tabela, 1);
    assert.equal(reg.toasts[0].tipo, 'success');
    assert.match(reg.toasts[0].m, /#00004 agora é de Rebbeca Martins/);
});

test('tela: recusa do servidor mostra a mensagem dele e deixa o pop-up aberto; sem conexao pede para tentar de novo', async () => {
    const a = montarTela({ api: async () => ({ ok: false, bloqueado: true, codigo: 'CHAMADO_ENCERRADO', mensagem: 'Chamado fechado não pode mudar de cliente.' }) });
    await a.tela.confirmTrocarCliente();
    assert.equal(a.reg.toasts[0].tipo, 'error');
    assert.equal(a.reg.toasts[0].m, 'Chamado fechado não pode mudar de cliente.');
    assert.equal(a.reg.fechados.length, 0);
    assert.equal(a.reg.recarregou, 0);
    const b = montarTela({ api: async () => ({ ok: false, bloqueado: false, motivo: 'sem conexão' }) });
    await b.tela.confirmTrocarCliente();
    assert.match(b.reg.toasts[0].m, /Tente de novo/);
    assert.equal(b.reg.fechados.length, 0);
});

test('tela: sem dbRemote ainda fecha e atualiza; chamado desconhecido nao faz nada; duplo clique manda uma chamada so', async () => {
    const a = montarTela({ semRemote: true, api: async () => ({ ok: true, dados: {} }) });
    await a.tela.confirmTrocarCliente();
    assert.deepEqual(a.reg.fechados, ['modalTrocarCliente', 'modalDetail']);
    const b = montarTela({ ticket: null, api: async () => ({ ok: true, dados: {} }) });
    await b.tela.confirmTrocarCliente();
    b.tela.openTrocarClienteModal();
    assert.equal(b.reg.chamadasApi.length, 0);
    assert.equal(b.reg.abertos.length, 0);

    let solta;
    const espera = new Promise((res) => { solta = res; });
    const { tela, reg } = montarTela({ api: () => espera });
    const p1 = tela.confirmTrocarCliente();
    const p2 = tela.confirmTrocarCliente();
    await Promise.race([p2, new Promise((res) => setTimeout(res, 30))]);
    assert.equal(reg.chamadasApi.length, 1, 'o segundo clique enquanto o primeiro voa nao chama');
    solta({ ok: false, bloqueado: false, motivo: 'sem conexão' });
    await p1;
    await tela.confirmTrocarCliente();
    assert.equal(reg.chamadasApi.length, 2, 'depois de falhar, o botao volta a funcionar');
});

test('tela: o botao Trocar cliente so aparece para admin e superadmin em chamado ativo', () => {
    const m = fonteTela.match(/document\.getElementById\('btnTrocarCliente'\)\.style\.display = (\([\s\S]*?\)) \? '' : 'none';/);
    assert.ok(m, 'viewTicket precisa controlar o botao btnTrocarCliente');
    const aparece = new Function('session', 't', 'return ' + m[1] + ';');
    for (const role of ['admin', 'superadmin']) {
        for (const status of ['aberto', 'andamento', 'aguardando', 'resolvido']) assert.equal(aparece({ role }, { status }), true, role + ' ' + status);
        for (const status of ['fechado', 'cancelado']) assert.equal(aparece({ role }, { status }), false, role + ' ' + status);
    }
    for (const role of ['tecnico', 'financeiro', 'cliente']) assert.equal(aparece({ role }, { status: 'aberto' }), false, role);
});

test('html: botao e pop-up da troca de cliente ligados aos nomes que a tela usa', () => {
    const html = ler('admin/tickets.html');
    assert.match(html, /id="btnTrocarCliente"[^>]*data-on-click="openTrocarClienteModal\(\)"|data-on-click="openTrocarClienteModal\(\)"[^>]*id="btnTrocarCliente"/);
    assert.match(html, /<div class="modal-overlay" id="modalTrocarCliente">/);
    assert.match(html, /id="trocarClienteLabel"/);
    assert.match(html, /<select[^>]*id="trocarClienteSelect"/);
    assert.match(html, /<textarea[^>]*id="trocarClienteMotivo"/);
    assert.match(html, /data-on-click="confirmTrocarCliente\(\)"/);
    assert.match(html, /data-on-click="closeModal\('modalTrocarCliente'\)"/);
    assert.match(html, /id="btnTrocarCliente"[\s\S]{0,160}style="display:none"/);
});

// ---------- nome do cliente na lista ----------

// Executa o trecho real do db-remote que decide o nome do cliente do chamado.
function nomeDoCliente(clientes, linha, copia) {
    const trecho = (ler('js/db-remote.js').match(/(var cl = db\.find\('clients', r\.cliente_id\);[\s\S]*?r\.cliente_id;)/) || [])[1];
    assert.ok(trecho, 'trecho do nome do cliente precisa existir no db-remote');
    const db = { find: (col, id) => (col === 'clients' ? clientes.find((c) => c.id === id) : null) };
    const t = copia === undefined ? {} : { clientName: copia };
    new Function('db', 'r', 't', trecho)(db, linha, t);
    return t.clientName;
}

test('nome: depois da troca a lista mostra o cliente do cadastro, nao a copia velha guardada no chamado', () => {
    const clientes = [{ id: 'cli_novo', fantasia: 'Rebbeca Martins (TESTE)', razaoSocial: 'Rebbeca Martins' }, { id: 'cli_velho', fantasia: 'joao paulo', razaoSocial: 'joao paulo' }];
    assert.equal(nomeDoCliente(clientes, { cliente_id: 'cli_novo' }, 'joao paulo'), 'Rebbeca Martins (TESTE)');
});

test('nome: sem fantasia usa a razao social; sem cadastro carregado mantem a copia do chamado; sem nada mostra o id', () => {
    assert.equal(nomeDoCliente([{ id: 'c1', razaoSocial: 'Empresa Ltda' }], { cliente_id: 'c1' }, 'copia'), 'Empresa Ltda');
    assert.equal(nomeDoCliente([], { cliente_id: 'c9' }, 'copia guardada'), 'copia guardada');
    assert.equal(nomeDoCliente([], { cliente_id: 'c9' }), 'c9');
});
