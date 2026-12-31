'use strict';
// Fase 3.4: a troca de status da tela do admin passa pelo servidor (POST /api/chamados/:id/status).
// Sem rede e sem navegador: fetch e DOM falsos; o changeStatus real da tela e extraido do arquivo e rodado com dependencias falsas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lerTelaTickets, lerTelaTechTickets } = require('./_telaTickets');
const Api = require('../../js/chamados-api.js');
require('../../js/http.js'); // o cliente passa pelo Http de verdade; so o fetch e falso

const raiz = path.join(__dirname, '..', '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
test.beforeEach(() => { Api._limparCache(); globalThis.auth = { authHeader: () => ({ Authorization: 'Bearer tk' }) }; });
test.afterEach(() => { globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal; });

const resp = (http, corpo) => ({ ok: http >= 200 && http < 300, status: http, json: async () => { if (corpo === undefined) throw new Error('sem corpo'); return corpo; }, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) });

// ---------- cliente: mudarStatus ----------

test('mudarStatus: manda POST com token, status e o que a tela viu, e devolve ok', async () => {
    let visto;
    globalThis.fetch = async (url, opts) => { visto = { url, opts }; return resp(200, { success: true, data: { de: 'Em Andamento', para: 'Resolvido', semMudanca: false } }); };
    const r = await Api.mudarStatus('ch_1', 'Resolvido', 'Em Andamento');
    assert.equal(visto.url, '/api/chamados/ch_1/status');
    assert.equal(visto.opts.method, 'POST');
    assert.equal(visto.opts.headers.Authorization, 'Bearer tk');
    assert.equal(visto.opts.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(visto.opts.body), { status: 'Resolvido', statusVisto: 'Em Andamento' });
    assert.equal(r.ok, true);
    assert.equal(r.semMudanca, false);
});

test('mudarStatus: sem status visto nao manda o campo; id com caracteres especiais e codificado; semMudanca passa adiante', async () => {
    let visto;
    globalThis.fetch = async (url, opts) => { visto = { url, body: JSON.parse(opts.body) }; return resp(200, { success: true, data: { semMudanca: true } }); };
    const r = await Api.mudarStatus('ch/1 x', 'Aberto', null);
    assert.equal(visto.url, '/api/chamados/ch%2F1%20x/status');
    assert.deepEqual(visto.body, { status: 'Aberto' });
    assert.equal(r.semMudanca, true);
});

test('mudarStatus: quando o servidor recusa (400, 403, 409 com codigo) bloqueia e leva a mensagem e o status atual', async () => {
    const casos = [
        [409, { success: false, error: 'Não é possível passar de "Aberto" para "Fechado".', code: 'TRANSICAO_INVALIDA', statusAtual: 'Aberto' }],
        [409, { success: false, error: 'O chamado já está em "Resolvido".', code: 'CONFLITO', statusAtual: 'Resolvido' }],
        [403, { success: false, error: 'Só o escritório pode.', code: 'SEM_PERMISSAO' }],
        [400, { success: false, error: 'Status inválido.', code: 'STATUS_INVALIDO' }],
    ];
    for (const [http, corpo] of casos) {
        globalThis.fetch = async () => resp(http, corpo);
        const r = await Api.mudarStatus('ch_1', 'Fechado', null);
        assert.equal(r.ok, false);
        assert.equal(r.bloqueado, true, corpo.code);
        assert.equal(r.codigo, corpo.code);
        assert.equal(r.mensagem, corpo.error);
        assert.equal(r.statusAtual, corpo.statusAtual || null);
    }
});

test('mudarStatus: sem sessao, chamado so local, erro do servidor, proxy ou rede caida NAO bloqueiam: a tela segue pelo caminho antigo', async () => {
    const falhas = [
        () => resp(401, { success: false, error: 'Autenticação necessária.', code: 'NO_AUTH' }),
        () => resp(404, { success: false, error: 'Chamado não encontrado.', code: 'CHAMADO_NAO_ENCONTRADO' }),
        () => resp(500, { success: false, error: 'Erro interno no chamado.' }),
        () => resp(502, undefined),
        () => resp(400, { success: false, error: 'pedido ruim vindo de um proxy' }), // sem "code": nao e recusa do ciclo
        () => resp(200, null),
        () => { throw new Error('sem rede'); },
    ];
    for (const f of falhas) {
        globalThis.fetch = async () => f();
        const r = await Api.mudarStatus('ch_1', 'Resolvido', null);
        assert.equal(r.ok, false);
        assert.equal(r.bloqueado, false);
    }
});

test('mudarStatus: depois de mudar, o SLA em cache do chamado e descartado (ele muda junto com o status)', async () => {
    let n = 0;
    globalThis.fetch = async (url) => {
        if (url.startsWith('/api/sla/')) { n++; return resp(200, { success: true, data: { ch_1: { aplica: true, calculado: true, solucao: { estado: 'no_prazo', pct: 5, ate: '2026-12-30T10:00:00Z' } } } }); }
        return resp(200, { success: true, data: {} });
    };
    await Api.slaDe(['ch_1']); await Api.slaDe(['ch_1']);
    assert.equal(n, 1);
    await Api.mudarStatus('ch_1', 'Resolvido', null);
    await Api.slaDe(['ch_1']);
    assert.equal(n, 2);
});

test('vistoSeguro: so devolve o status do banco quando a tela o identifica sem duvida', () => {
    for (const s of ['Aguardando Peça', 'Resolvido', 'Fechado', 'Cancelado']) assert.equal(Api.vistoSeguro(s), s);
    // "aberto" na tela pode ser Aberto ou Reaberto; "andamento" pode ser Em Andamento ou Em Garantia
    for (const s of ['Aberto', 'Em Andamento', 'Reaberto', 'Em Garantia', null, undefined, '']) assert.equal(Api.vistoSeguro(s), null);
});

// ---------- tela: o changeStatus real, extraido de js/pages/admin__tickets.js ----------

const fonteTela = lerTelaTickets();
const ini = fonteTela.indexOf('async function changeStatus()');
const fim = fonteTela.indexOf('function updatePartStatus(');
const corpoChangeStatus = ini >= 0 && fim > ini ? fonteTela.slice(ini, fim) : '';
const literalMapa = (ler('js/db-remote.js').match(/var STATUS_UI_DB = (\{[\s\S]*?\});/) || [])[1];
const STATUS_UI_DB = literalMapa ? new Function('return ' + literalMapa)() : {};

/** Monta a tela falsa: devolve { rodar, reg } onde reg registra tudo o que a funcao fez, na ordem. */
function montar({ ticket, escolhido, mudarStatus, aoFechar = () => true, comEstoque = true, semApi = false, falharGravacao = false }) {
    const reg = { ordem: [], toasts: [], inseridos: [], atualizados: [], mudancas: [], recarregou: 0, detalhes: [], seletor: { value: escolhido } };
    const t = Object.assign({ id: 'ch_1', num: '1001', title: 'Ar sem gelar', clientId: 'cli_1' }, ticket);
    const db = {
        find: (col, id) => (col === 'tickets' && id === t.id ? t : null),
        get: () => [],
        insert: (col, d) => { reg.ordem.push('insert:' + col); reg.inseridos.push([col, d]); return d; },
        update: (col, id, d) => {
            reg.ordem.push('update:' + col); reg.atualizados.push([col, id, d]);
            if (falharGravacao) throw new Error('nao salvou'); // o db-remote avisa na tela e relanca
            Object.assign(t, d); return t;
        },
    };
    const ChamadosApi = semApi ? undefined : {
        vistoSeguro: Api.vistoSeguro,
        mudarStatus: async (id, para, visto) => { reg.ordem.push('servidor'); reg.mudancas.push([id, para, visto]); return mudarStatus(id, para, visto); },
    };
    const janela = {
        dbRemote: { map: { statusUiParaDb: (s) => STATUS_UI_DB[s] || null }, recarregar: () => { reg.recarregou++; } },
        ChamadosApi,
        EstoqueChamado: comEstoque ? { fechar: async () => { reg.ordem.push('aoFechar'); return aoFechar(); }, registrarConsumo: () => { reg.ordem.push('consumo'); } } : undefined,
    };
    const dom = { getElementById: (id) => (id === 'detailStatusSelect' ? reg.seletor : null) };
    const fabrica = new Function('db', 'session', 'toast', 'confirm', 'document', 'window', 'ChamadosApi', 'EstoqueChamado', 'loadKpis', 'renderTable',
        'TICKET_STATUS', 'logAudit', 'currentDetailId', 'viewTicket', corpoChangeStatus + '\nreturn changeStatus;');
    const fn = fabrica(db, { name: 'Ana' }, (a, b, c) => { reg.toasts.push([a, b, c]); }, () => true, dom, janela, ChamadosApi, janela.EstoqueChamado,
        () => { reg.ordem.push('kpis'); }, () => { reg.ordem.push('tabela'); },
        { aberto: { label: 'Aberto' }, andamento: { label: 'Em Andamento' }, resolvido: { label: 'Resolvido' }, fechado: { label: 'Fechado' }, aguardando: { label: 'Aguardando' } },
        () => {}, t.id, (id) => { reg.detalhes.push(id); }); // viewTicket: relê o detalhe depois de mudar o status
    return { rodar: () => fn(), reg, t };
}

test('tela: extrai o changeStatus real e o mapa de status do db-remote (se isto falhar, os testes abaixo nao valem)', () => {
    assert.ok(corpoChangeStatus.length > 400, 'changeStatus nao encontrado em admin__tickets.js');
    assert.ok(/^async function changeStatus\(\)/.test(corpoChangeStatus));
    assert.equal(STATUS_UI_DB.andamento, 'Em Andamento');
    assert.equal(STATUS_UI_DB.resolvido, 'Resolvido');
});

test('tela: resolver passa pelo servidor com o status que a tela viu, e so depois grava e avisa o cliente', async () => {
    // "aguardando" e Aguardando Peca no banco: identificavel, entao a tela o informa como visto
    const m = montar({ ticket: { status: 'aguardando' }, escolhido: 'resolvido', mudarStatus: async () => ({ ok: true, semMudanca: false }) });
    await m.rodar();
    assert.deepEqual(m.reg.mudancas, [['ch_1', 'Resolvido', 'Aguardando Peça']]);
    assert.deepEqual(m.reg.ordem.slice(0, 4), ['aoFechar', 'servidor', 'insert:notifications', 'update:tickets']);
    assert.equal(m.t.status, 'resolvido');
    assert.ok(m.reg.ordem.includes('consumo'));
    assert.equal(m.reg.toasts.length, 1);
    assert.equal(m.reg.toasts[0][0], 'Status atualizado');
});

test('tela: de "aberto" ou "andamento" a tela nao diz o que viu (pode ser Reaberto ou Em Garantia); o servidor decide', async () => {
    for (const status of ['aberto', 'andamento']) {
        const m = montar({ ticket: { status }, escolhido: 'resolvido', mudarStatus: async () => ({ ok: true }) });
        await m.rodar();
        assert.equal(m.reg.mudancas[0][2], null, status);
    }
});

test('tela: se o servidor recusa, nada muda: sem gravacao, sem aviso ao cliente, sem consumo de pecas, e o seletor volta', async () => {
    const m = montar({
        ticket: { status: 'aberto' }, escolhido: 'fechado',
        mudarStatus: async () => ({ ok: false, bloqueado: true, codigo: 'TRANSICAO_INVALIDA', mensagem: 'Não é possível passar de "Aberto" para "Fechado".', statusAtual: 'Aberto' }),
    });
    await m.rodar();
    assert.deepEqual(m.reg.ordem, ['aoFechar', 'servidor']);
    assert.equal(m.reg.seletor.value, 'aberto');
    assert.equal(m.t.status, 'aberto');
    assert.equal(m.reg.toasts.length, 1);
    assert.equal(m.reg.toasts[0][0], 'Status não alterado');
    assert.match(m.reg.toasts[0][1], /Fechado/);
    assert.equal(m.reg.toasts[0][2], 'error');
    assert.equal(m.reg.recarregou, 0);
});

test('tela: conflito (alguem mexeu antes) recusa e recarrega os chamados do servidor', async () => {
    const m = montar({
        ticket: { status: 'andamento' }, escolhido: 'resolvido',
        mudarStatus: async () => ({ ok: false, bloqueado: true, codigo: 'CONFLITO', mensagem: 'O chamado já está em "Resolvido".', statusAtual: 'Resolvido' }),
    });
    await m.rodar();
    assert.equal(m.reg.recarregou, 1);
    assert.ok(!m.reg.ordem.includes('update:tickets'));
    assert.deepEqual(m.reg.ordem.slice(-2), ['kpis', 'tabela']);
});

test('tela: servidor fora do ar, sem sessao ou chamado so local: segue pelo caminho de sempre e grava', async () => {
    const m = montar({ ticket: { status: 'aberto' }, escolhido: 'andamento', mudarStatus: async () => ({ ok: false, bloqueado: false, motivo: 'sem conexão' }) });
    await m.rodar();
    assert.deepEqual(m.reg.ordem.filter((x) => x !== 'kpis' && x !== 'tabela'), ['servidor', 'update:tickets']);
    assert.equal(m.t.status, 'andamento');
    assert.equal(m.reg.toasts[0][0], 'Status atualizado');
    // sem o cliente da API na pagina: tambem segue
    const s = montar({ ticket: { status: 'aberto' }, escolhido: 'andamento', mudarStatus: async () => ({ ok: true }), semApi: true });
    await s.rodar();
    assert.equal(s.t.status, 'andamento');
    assert.ok(!s.reg.ordem.includes('servidor'));
});

test('tela: opcoes que o banco ve como o mesmo status (agendado e aberto, aguardando e aprovacao de pecas) nao vao ao servidor', async () => {
    const m = montar({ ticket: { status: 'aberto' }, escolhido: 'agendado', mudarStatus: async () => { throw new Error('nao devia chamar'); } });
    await m.rodar();
    assert.equal(m.reg.mudancas.length, 0);
    assert.equal(m.t.status, 'agendado');
});

test('tela: a pergunta do estoque vem antes de tudo; cancelar nao chama o servidor nem grava nada', async () => {
    const m = montar({ ticket: { status: 'andamento' }, escolhido: 'resolvido', aoFechar: () => false, mudarStatus: async () => { throw new Error('nao devia chamar'); } });
    await m.rodar();
    assert.deepEqual(m.reg.ordem, ['aoFechar']);
    assert.equal(m.reg.seletor.value, 'andamento');
    assert.equal(m.t.status, 'andamento');
    assert.equal(m.reg.inseridos.length, 0);
});

test('tela: se a gravacao local falhar depois do servidor mudar, recarrega do servidor em vez de deixar a tela mentindo', async () => {
    const m = montar({ ticket: { status: 'aguardando' }, escolhido: 'resolvido', mudarStatus: async () => ({ ok: true }), falharGravacao: true });
    await m.rodar(); // nao pode estourar: o aviso de erro ja foi dado pelo db-remote
    assert.equal(m.reg.recarregou, 1);
    assert.ok(!m.reg.ordem.includes('consumo'), 'nao baixa pecas de um chamado que nao salvou');
    assert.equal(m.reg.toasts.length, 0, 'nao diz "Status atualizado" quando nao salvou');
    assert.deepEqual(m.reg.ordem.slice(-2), ['kpis', 'tabela']);
});

test('tela: o db-remote expoe o mapa de status e a pagina carrega o cliente da API depois dele', () => {
    assert.ok(/statusUiParaDb: function \(s\) \{ return STATUS_UI_DB\[s\] \|\| null; \}/.test(ler('js/db-remote.js')));
    const html = ler('admin/tickets.html');
    assert.ok(html.indexOf('js/db-remote.js') < html.indexOf('js/chamados-api.js'));
    assert.ok(html.indexOf('js/chamados-api.js') < html.indexOf('js/pages/admin__tickets.js'));
});

// ---------- cliente: devolverPecasPendentes (PR 3.5) ----------

test('devolverPecasPendentes: manda POST com token e o motivo, id codificado, e devolve ok com os dados', async () => {
    let visto;
    globalThis.fetch = async (url, opts) => { visto = { url, opts }; return resp(200, { success: true, data: { chamadoId: 'ch/1', total: 2, devolvidas: [] } }); };
    const r = await Api.devolverPecasPendentes('ch/1', 'Chamado 1001 fechado sem aprovação');
    assert.equal(visto.url, '/api/estoque/chamados/ch%2F1/devolver-pendentes');
    assert.equal(visto.opts.method, 'POST');
    assert.equal(visto.opts.headers.Authorization, 'Bearer tk');
    assert.equal(visto.opts.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(visto.opts.body), { motivo: 'Chamado 1001 fechado sem aprovação' });
    assert.equal(r.ok, true);
    assert.equal(r.dados.total, 2);
});

test('devolverPecasPendentes: recusa do servidor (400, 403, 409 com codigo) bloqueia e leva a mensagem', async () => {
    const casos = [
        [403, { success: false, error: 'Seu perfil não tem permissão para mexer no estoque do chamado.', code: 'SEM_PERMISSAO' }],
        [400, { success: false, error: 'Informe o chamado.', code: 'CHAMADO_OBRIGATORIO' }],
        [409, { success: false, error: 'Conflito.', code: 'CONFLITO' }],
    ];
    for (const [http, corpo] of casos) {
        globalThis.fetch = async () => resp(http, corpo);
        const r = await Api.devolverPecasPendentes('ch_1', 'm');
        assert.equal(r.ok, false);
        assert.equal(r.bloqueado, true, corpo.code);
        assert.equal(r.codigo, corpo.code);
        assert.equal(r.mensagem, corpo.error);
    }
    globalThis.fetch = async () => resp(403, { success: false, code: 'SEM_PERMISSAO' });
    assert.match((await Api.devolverPecasPendentes('ch_1', 'm')).mensagem, /recusou/);
});

test('devolverPecasPendentes: sem sessao, chamado so local, 503, erro do servidor, proxy ou rede caida NAO bloqueiam (a tela cai no caminho antigo)', async () => {
    const falhas = [
        () => resp(401, { success: false, error: 'Autenticação necessária.', code: 'NO_AUTH' }),
        () => resp(404, { success: false, error: 'Chamado não encontrado.', code: 'CHAMADO_NAO_ENCONTRADO' }),
        () => resp(503, { success: false, error: 'O estoque no servidor exige o banco PostgreSQL.', code: 'SEM_TRANSACAO' }),
        () => resp(500, { success: false, error: 'Erro interno no estoque.' }),
        () => resp(502, undefined),
        () => resp(400, { success: false, error: 'pedido ruim vindo de um proxy' }),
        () => resp(200, null),
        () => { throw new Error('sem rede'); },
    ];
    for (const f of falhas) {
        globalThis.fetch = async () => f();
        const r = await Api.devolverPecasPendentes('ch_1', 'm');
        assert.equal(r.ok, false);
        assert.equal(r.bloqueado, false);
    }
});

// ---------- telas: todas as saidas do chamado para resolvido/fechado passam por EstoqueChamado.fechar ----------

test('telas: admin e tecnico fecham pelo servidor (await EstoqueChamado.fechar) e nenhuma ainda usa o aoFechar do navegador', () => {
    for (const [nome, rel] of [['admin', 'js/pages/admin__tickets.js'], ['tecnico', 'js/pages/tech__tickets.js']]) {
        const fonte = rel === 'js/pages/admin__tickets.js' ? lerTelaTickets() : lerTelaTechTickets();
        assert.ok(!/EstoqueChamado\.aoFechar\(/.test(fonte), nome + ': ainda chama o aoFechar do navegador');
        assert.match(fonte, /if \(fechando && window\.EstoqueChamado && !\(await EstoqueChamado\.fechar\(db, t, session, confirm\)\)\) \{/, nome + ': changeStatus');
        assert.match(fonte, /if \(fechandoC && window\.EstoqueChamado && !\(await EstoqueChamado\.fechar\(db, t, session, confirm\)\)\) return;/, nome + ': addComment');
        assert.match(fonte, /async function changeStatus\(\) \{/, nome + ': changeStatus async');
        assert.match(fonte, /async function addComment\(\) \{/, nome + ': addComment async');
    }
});

test('telas: a pergunta e o servidor vem antes de qualquer gravacao do comentario (cancelar ou recusar nao deixa rastro)', () => {
    for (const rel of ['js/pages/admin__tickets.js', 'js/pages/tech__tickets.js']) {
        const f = rel === 'js/pages/admin__tickets.js' ? lerTelaTickets() : lerTelaTechTickets();
        const iniC = f.indexOf('async function addComment() {');
        const corpoC = f.slice(iniC, iniC + 6000);
        const pos = corpoC.indexOf('await EstoqueChamado.fechar');
        assert.ok(pos > 0, rel);
        assert.ok(pos < corpoC.indexOf("db.update('tickets'"), rel + ': addComment grava o chamado antes de perguntar');
        assert.ok(pos < corpoC.indexOf("db.insert('comments'"), rel + ': comenta antes de perguntar');
    }
});

test('telas: a tela do tecnico carrega o cliente da API (chamados-api.js) depois da regra do estoque e antes do script da pagina', () => {
    const html = ler('tech/tickets.html');
    const a = html.indexOf('js/estoque-chamado.js'), b = html.indexOf('js/chamados-api.js'), c = html.indexOf('js/pages/tech__tickets.js');
    assert.ok(a > 0 && b > a && c > b, 'ordem dos scripts: ' + [a, b, c].join(','));
    const adm = ler('admin/tickets.html');
    assert.ok(adm.indexOf('js/chamados-api.js') > 0 && adm.indexOf('js/estoque-chamado.js') > 0);
});

test('200 sem corpo legivel nunca conta como sucesso, em nenhuma chamada de escrita', async () => {
    globalThis.fetch = async () => resp(200);
    const esperado = { ok: false, bloqueado: false, motivo: 'HTTP 200' };
    assert.deepEqual(await Api.mudarStatus('ch1', 'Resolvido', null), esperado);
    assert.deepEqual(await Api.abrirRetorno('ch1', 'motivo'), esperado);
    assert.deepEqual(await Api.devolverPecasPendentes('ch1', 'motivo'), esperado);
    assert.deepEqual(await Api.trocarRetornoPeca('ch1', '2027-01-10', 'peca'), esperado);
});

test('recusa do servidor sem texto: cada chamada cai na sua mensagem padrao', async () => {
    globalThis.fetch = async () => resp(409, { success: false, code: 'X' });
    assert.equal((await Api.mudarStatus('ch1', 'Resolvido', null)).mensagem, 'O servidor recusou a mudança de status.');
    assert.equal((await Api.abrirRetorno('ch1', 'm')).mensagem, 'O servidor recusou o retorno.');
    assert.equal((await Api.devolverPecasPendentes('ch1', 'm')).mensagem, 'O servidor recusou a devolução das peças ao estoque.');
    assert.equal((await Api.trocarRetornoPeca('ch1', '2027-01-10')).mensagem, 'O servidor recusou a nova data.');
});

test('esperaPeca: resposta sem historico devolve lista vazia, com ou sem espera em aberto', async () => {
    globalThis.fetch = async () => resp(200, { success: true, data: { aberta: { id: 'e1' } } });
    assert.deepEqual(await Api.esperaPeca('ch1'), { ok: true, aberta: { id: 'e1' }, historico: [] });
    globalThis.fetch = async () => resp(200, { success: true, data: {} });
    assert.deepEqual(await Api.esperaPeca('ch1'), { ok: true, aberta: null, historico: [] });
});