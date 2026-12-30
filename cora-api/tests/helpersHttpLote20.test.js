'use strict';
// Fase 5 (lote 20): approval-banner, approval-flow, cora_integration, assinatura-popup e assinatura-aviso falam com a API so pelo Http.
// Sem rede e sem navegador: o Http e o de verdade (js/http.js); so o fetch, o DOM e a sessao sao falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Http = require('../../js/http.js');

const RAIZ = path.join(__dirname, '..', '..');
const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
const aoExpirarOriginal = Http.aoExpirar;
const TOKEN = { authHeader: () => ({ Authorization: 'Bearer tk' }) };
test.beforeEach(() => { globalThis.auth = TOKEN; Http.aoExpirar = () => {}; if (Http._reiniciar) Http._reiniciar(); });
test.afterEach(() => { globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal; Http.aoExpirar = aoExpirarOriginal; });

const resp = (status, corpo) => ({
    ok: status >= 200 && status < 300, status,
    text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)),
    blob: async () => 'BLOB', headers: { get: () => null },
});
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const SESSAO = { userId: 'u1', name: 'Ana', role: 'admin' };
// objetos criados dentro do vm tem outro prototipo: compara pelo conteudo
const plano = (x) => JSON.parse(JSON.stringify(x));

// Carrega o helper como o navegador carregaria: script solto, com globais proprios. `Http` entra como global (ou nao, para o caso sem http.js).
function carregar(rel, extra = {}, depois = '') {
    const sandbox = {
        console, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {}, URL,
        auth: { authHeader: TOKEN.authHeader, current: () => SESSAO },
        ...extra,
    };
    if (!('Http' in extra)) sandbox.Http = Http;
    else if (extra.Http === undefined) delete sandbox.Http;
    sandbox.window = sandbox.window || sandbox;
    sandbox.window.location = sandbox.window.location || { origin: 'https://erp.test', hostname: 'erp.test', pathname: '/crm/admin/dashboard.html' };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(RAIZ, rel), 'utf8') + '\n' + depois, sandbox);
    return sandbox;
}

// ───────────────────────── approval-banner ─────────────────────────
function paginaBanner(extra = {}) {
    const inseridos = [];
    const ancora = { firstChild: null, insertBefore: (el) => inseridos.push(el) };
    const doc = {
        readyState: 'complete', addEventListener: () => {}, getElementById: () => null,
        querySelector: () => ancora,
        createElement: () => ({ style: {}, setAttribute() {}, innerHTML: '' }),
    };
    return { inseridos, sb: carregar('js/approval-banner.js', { document: doc, ...extra }) };
}

test('approval-banner: pede a contagem pelo Http, com X-User-* e o token, e mostra o banner', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200, { success: true, count: 3 }); };
    const { inseridos, sb } = paginaBanner();
    await sb.window.mountApprovalBanner();
    assert.equal(chamadas.length, 1);
    assert.ok(chamadas[0].url.endsWith('/api/approvals/count'), chamadas[0].url);
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(chamadas[0].op.headers['X-User-Id'], 'u1');
    assert.equal(chamadas[0].op.headers['X-User-Name'], 'Ana');
    assert.equal(chamadas[0].op.headers['X-User-Role'], 'admin');
    assert.equal(inseridos.length, 1);
    assert.match(inseridos[0].innerHTML, /3 pendências financeiras/);
});

test('approval-banner: uma pendência fica no singular', async () => {
    globalThis.fetch = async () => resp(200, { success: true, count: 1 });
    const { inseridos, sb } = paginaBanner();
    await sb.window.mountApprovalBanner();
    assert.match(inseridos[0].innerHTML, /1 pendência financeira/);
    assert.doesNotMatch(inseridos[0].innerHTML, /pendências|financeiras/);
});

test('approval-banner: sem pendência, erro do servidor, falha de rede ou success false nao mostram nada e nao lancam', async () => {
    const casos = [
        async () => resp(200, { success: true, count: 0 }),
        async () => resp(500, { success: false, error: 'falhou' }),
        async () => resp(200, { success: false }),
        async () => resp(200, { count: 5 }),
        async () => { throw new Error('rede'); },
    ];
    for (const caso of casos) {
        globalThis.fetch = caso;
        const { inseridos, sb } = paginaBanner();
        await sb.window.mountApprovalBanner();
        assert.equal(inseridos.length, 0);
    }
});

test('approval-banner: perfil sem acesso a fila nao chama a API', async () => {
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, { success: true, count: 9 }); };
    const { inseridos, sb } = paginaBanner({ auth: { current: () => ({ ...SESSAO, role: 'tecnico' }) } });
    await sb.window.mountApprovalBanner();
    assert.equal(n, 0);
    assert.equal(inseridos.length, 0);
});

test('approval-banner: sem a camada Http carregada nao chama a API nem lanca', async () => {
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, { success: true, count: 9 }); };
    const { inseridos, sb } = paginaBanner({ Http: undefined });
    await sb.window.mountApprovalBanner();
    assert.equal(n, 0);
    assert.equal(inseridos.length, 0);
});

// ───────────────────────── approval-flow ─────────────────────────
const fluxo = (extra = {}) => carregar('js/approval-flow.js', extra).window.ApprovalFlow;

test('approval-flow: findPendingByTicketClient filtra o chamado e manda X-User-* com o token', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => {
        chamadas.push({ url, op });
        return resp(200, { success: true, data: [
            { id: 'a1', ticket_id: 'T9', client_id: 'C9', status: 'APPROVED' },
            { id: 'a2', ticket_id: 'T1', client_id: 'C1', status: 'pending' },
        ] });
    };
    const a = await fluxo().findPendingByTicketClient('T1', 'C1');
    assert.equal(a.id, 'a2');
    assert.ok(chamadas[0].url.includes('/api/approvals?clientId=C1&status=PENDING&limit=20'), chamadas[0].url);
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(chamadas[0].op.headers['X-User-Role'], 'admin');
});

test('approval-flow: findPendingByTicketClient devolve null com erro, corpo estranho, success false, lista vazia ou sem Http', async () => {
    const casos = [
        async () => resp(500, { success: false }),
        async () => resp(200, { success: true, data: 'x' }),
        async () => resp(200, { success: false, data: [] }),
        async () => resp(200, { success: true, data: [] }),
        async () => { throw new Error('rede'); },
    ];
    for (const caso of casos) {
        globalThis.fetch = caso;
        assert.equal(await fluxo().findPendingByTicketClient('T1', 'C1'), null);
    }
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, { success: true, data: [{ id: 'x', ticket_id: 'T1', status: 'PENDING' }] }); };
    assert.equal(await fluxo({ Http: undefined }).findPendingByTicketClient('T1', 'C1'), null);
    assert.equal(n, 0);
});

test('approval-flow: requestApproval cria a aprovacao com POST em JSON e devolve o id e o tier do servidor', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => {
        chamadas.push({ url, op });
        if (op.method === 'GET') return resp(200, { success: true, data: [] });
        return resp(200, { success: true, id: 'ap_7', tier: 'superadmin' });
    };
    const r = await fluxo().requestApproval({ ticketId: 'T1', clientId: 'C1', value: 2500, reason: 'Troca de compressor' });
    assert.equal(r.status, 'created');
    assert.equal(r.tier, 'superadmin');
    assert.deepEqual(plano(r.approval), { id: 'ap_7', tier: 'superadmin', ticket_id: 'T1', client_id: 'C1', request_value: 2500, status: 'PENDING' });
    const post = chamadas.find((c) => c.op.method === 'POST');
    assert.equal(post.url, '/api/approvals');
    assert.equal(post.op.headers['Content-Type'], 'application/json');
    assert.equal(post.op.headers.Authorization, 'Bearer tk');
    assert.equal(post.op.headers['X-User-Role'], 'admin');
    assert.equal(post.op.headers['X-User-Id'], 'u1');
    assert.deepEqual(JSON.parse(post.op.body), { ticketId: 'T1', clientId: 'C1', value: 2500, reason: 'Troca de compressor' });
});

test('approval-flow: requestApproval sem motivo usa o texto padrao com o chamado', async () => {
    let corpo = null;
    globalThis.fetch = async (url, op) => {
        if (op.method === 'POST') { corpo = JSON.parse(op.body); return resp(200, { success: true, id: 'ap_1', tier: 'superadmin' }); }
        return resp(200, { success: true, data: [] });
    };
    await fluxo().requestApproval({ ticketId: 'T55', clientId: 'C1', value: 1500 });
    assert.equal(corpo.reason, 'Aprovação solicitada pelo sistema — Chamado T55');
});

test('approval-flow: requestApproval com falha do servidor, success false ou sem Http vira created_offline com o motivo', async () => {
    const casos = [
        [async (u, op) => (op.method === 'POST' ? resp(500, { success: false, error: 'banco fora' }) : resp(200, { success: true, data: [] })), /banco fora/],
        [async (u, op) => (op.method === 'POST' ? resp(200, { success: false, error: 'regra violada' }) : resp(200, { success: true, data: [] })), /regra violada/],
    ];
    for (const [caso, motivo] of casos) {
        globalThis.fetch = caso;
        const r = await fluxo().requestApproval({ ticketId: 'T1', clientId: 'C1', value: 3000 });
        assert.equal(r.status, 'created_offline');
        assert.equal(r.tier, 'superadmin');
        assert.match(r.error, motivo);
    }
    globalThis.fetch = async () => resp(200, { success: true, data: [] });
    const semHttp = await fluxo({ Http: undefined }).requestApproval({ ticketId: 'T1', clientId: 'C1', value: 3000 });
    assert.equal(semHttp.status, 'created_offline');
    assert.match(semHttp.error, /Http/);
});

test('approval-flow: valor ate R$ 1.000 e auto-aprovado e nao chama a API; pendencia existente nao duplica', async () => {
    let n = 0;
    globalThis.fetch = async (url, op) => { n++; return resp(200, { success: true, data: [{ id: 'ap_old', ticket_id: 'T1', client_id: 'C1', status: 'PENDING' }] }); };
    const auto = await fluxo().requestApproval({ ticketId: 'T1', clientId: 'C1', value: 900 });
    assert.equal(auto.status, 'auto_approved');
    assert.equal(n, 0);
    const dup = await fluxo().requestApproval({ ticketId: 'T1', clientId: 'C1', value: 6000 });
    assert.equal(dup.status, 'already_pending');
    assert.equal(dup.tier, 'compliance');
    assert.equal(dup.approval.id, 'ap_old');
    assert.equal(n, 1);
});

// ───────────────────────── cora_integration ─────────────────────────
const cora = (extra = {}) => carregar('js/cora_integration.js', { document: { addEventListener: () => {} }, ...extra }, 'this.CoraIntegration = CoraIntegration;').CoraIntegration;

test('cora_integration: _fetch usa o Http com x-user-* em minusculas e o token, e devolve o corpo', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200, { success: true, saldo: 10 }); };
    const dados = await cora()._fetch('GET', '/api/cora/extrato');
    assert.deepEqual(dados, { success: true, saldo: 10 });
    assert.equal(chamadas[0].url, '/api/cora/extrato');
    assert.equal(chamadas[0].op.method, 'GET');
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(chamadas[0].op.headers['x-user-id'], 'u1');
    assert.equal(chamadas[0].op.headers['x-user-name'], 'Ana');
    assert.equal(chamadas[0].op.headers['x-user-role'], 'admin');
});

test('cora_integration: _fetch envia o corpo em JSON e, sem sessao, nao manda x-user-*', async () => {
    let op = null;
    globalThis.fetch = async (url, o) => { op = o; return resp(200, { success: true }); };
    const c = cora({ auth: { current: () => null } });
    await c._fetch('POST', '/api/cora/boleto', { valor: 99 });
    assert.equal(op.method, 'POST');
    assert.deepEqual(JSON.parse(op.body), { valor: 99 });
    assert.equal(op.headers['x-user-id'], undefined);
    assert.equal(op.headers['x-user-role'], undefined);
});

test('cora_integration: erro do servidor traz message, code, errors e status', async () => {
    const silencio = console.error; console.error = () => {};
    try {
        globalThis.fetch = async () => resp(422, { success: false, error: 'CNPJ invalido', code: 'CORA_VALIDACAO', errors: ['cnpj', 'valor'] });
        await assert.rejects(() => cora()._fetch('POST', '/api/cora/boleto', {}), (e) => {
            assert.equal(e.message, 'CNPJ invalido');
            assert.equal(e.code, 'CORA_VALIDACAO');
            assert.deepEqual(plano(e.errors), ['cnpj', 'valor']);
            assert.equal(e.status, 422);
            return true;
        });
        globalThis.fetch = async () => resp(502, { success: false, error: 'Cora fora do ar' });
        await assert.rejects(() => cora()._fetch('GET', '/api/cora/extrato'), (e) => {
            assert.equal(e.status, 502);
            assert.equal(e.code, undefined);
            assert.deepEqual(plano(e.errors), []);
            return true;
        });
    } finally { console.error = silencio; }
});

test('cora_integration: sem conexao o erro diz que o servidor esta inacessivel', async () => {
    const silencio = console.error; console.error = () => {};
    try {
        globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
        await assert.rejects(() => cora()._fetch('GET', '/health'), (e) => {
            assert.equal(e.message, 'Servidor inacessível. O backend na porta 3000 está rodando?');
            assert.equal(e.status, 0);
            return true;
        });
    } finally { console.error = silencio; }
});

test('cora_integration: sem a camada Http carregada falha com mensagem clara e sem chamar a rede', async () => {
    const silencio = console.error; console.error = () => {};
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, {}); };
    try {
        await assert.rejects(() => cora({ Http: undefined })._fetch('GET', '/health'), /js\/http\.js/);
        assert.equal(n, 0);
    } finally { console.error = silencio; }
});

test('cora_integration: healthCheck passa pelo _fetch com GET /health', async () => {
    let url = null;
    globalThis.fetch = async (u) => { url = u; return resp(200, { ok: true }); };
    assert.deepEqual(await cora().healthCheck(), { ok: true });
    assert.equal(url, '/health');
});

// ───────────────────────── assinatura-popup ─────────────────────────
const popup = (extra = {}) => carregar('js/assinatura-popup.js', extra).window.AssinaturaPopup;

test('assinatura-popup: api devolve o data, manda o token e usa JSON so quando ha corpo', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200, { success: true, data: { id: 'd1' } }); };
    const p = popup();
    assert.deepEqual(await p.api('GET', '/d1'), { id: 'd1' });
    assert.deepEqual(await p.api('POST', '/d1/assinar', { codigo: '123456' }), { id: 'd1' });
    await p.api('POST', '/d1/leitura');
    assert.equal(chamadas[0].url, '/api/assinaturas/d1');
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(chamadas[0].op.body, undefined);
    assert.equal(chamadas[1].url, '/api/assinaturas/d1/assinar');
    assert.equal(chamadas[1].op.method, 'POST');
    assert.deepEqual(JSON.parse(chamadas[1].op.body), { codigo: '123456' });
    assert.equal(chamadas[1].op.headers['Content-Type'], 'application/json');
    assert.equal(chamadas[2].op.body, undefined);
});

test('assinatura-popup: api devolve undefined quando a resposta nao tem corpo', async () => {
    globalThis.fetch = async () => resp(204);
    assert.equal(await popup().api('POST', '/d1/leitura'), undefined);
});

test('assinatura-popup: api rejeita com a mensagem do servidor, inclusive com 200 e success false', async () => {
    globalThis.fetch = async () => resp(400, { success: false, error: 'Código inválido ou vencido.' });
    await assert.rejects(() => popup().api('POST', '/d1/assinar', {}), (e) => e.message === 'Código inválido ou vencido.');
    globalThis.fetch = async () => resp(200, { success: false, error: 'Documento já assinado.' });
    await assert.rejects(() => popup().api('GET', '/d1'), /Documento já assinado\./);
    globalThis.fetch = async () => resp(500);
    await assert.rejects(() => popup().api('GET', '/d1'), /servidor teve um problema/);
});

function navegador() {
    const dom = { anexados: [], removidos: 0, cliques: 0, revogados: [], abertos: [], fechou: 0 };
    const a = { click() { dom.cliques++; }, remove() { dom.removidos++; } };
    const aba = { location: { href: '' }, close() { dom.fechou++; } };
    dom.a = a; dom.aba = aba;
    dom.extra = {
        document: { createElement: () => a, body: { appendChild: (el) => dom.anexados.push(el) } },
        URL: { createObjectURL: (b) => 'blob:' + b, revokeObjectURL: (u) => dom.revogados.push(u) },
        window: { open: (url) => { dom.abertos.push(url); return url === '' ? aba : null; }, location: { origin: 'https://erp.test', hostname: 'erp.test', pathname: '/' } },
    };
    return dom;
}

test('assinatura-popup: baixarPdf pede o PDF pelo Http e dispara o download com o nome certo', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200); };
    const dom = navegador();
    await popup(dom.extra).baixarPdf('d 1', 'Contrato Alfa');
    assert.equal(chamadas[0].url, '/api/assinaturas/d%201/pdf');
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(chamadas[0].op.headers.Accept, '*/*');
    assert.equal(dom.a.href, 'blob:BLOB');
    assert.equal(dom.a.download, 'Contrato Alfa-assinado.pdf');
    assert.equal(dom.cliques, 1);
    assert.equal(dom.removidos, 1);
    assert.equal(dom.anexados.length, 1);
});

test('assinatura-popup: baixarPdf sem nome usa "documento" e a falha do servidor vira Error com a mensagem', async () => {
    globalThis.fetch = async () => resp(200);
    const dom = navegador();
    await popup(dom.extra).baixarPdf('d1');
    assert.equal(dom.a.download, 'documento-assinado.pdf');
    globalThis.fetch = async () => resp(404, { success: false, error: 'PDF ainda não foi gerado.' });
    await assert.rejects(() => popup(navegador().extra).baixarPdf('d1', 'x'), (e) => e.message === 'PDF ainda não foi gerado.');
});

test('assinatura-popup: abrirContrato abre uma aba, aponta para o arquivo e, se falhar, fecha a aba e repassa o erro', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200); };
    const dom = navegador();
    await popup(dom.extra).abrirContrato('d1');
    assert.equal(chamadas[0].url, '/api/assinaturas/d1/contrato');
    assert.deepEqual(dom.abertos, ['']);
    assert.equal(dom.aba.location.href, 'blob:BLOB');
    assert.equal(dom.fechou, 0);

    globalThis.fetch = async () => resp(403, { success: false, error: 'Sem permissão para este contrato.' });
    const dom2 = navegador();
    await assert.rejects(() => popup(dom2.extra).abrirContrato('d1'), (e) => e.message === 'Sem permissão para este contrato.');
    assert.equal(dom2.fechou, 1);
});

test('assinatura-popup: abrirContrato sem aba aberta (bloqueador de pop-up) abre o arquivo em outra janela', async () => {
    globalThis.fetch = async () => resp(200);
    const dom = navegador();
    dom.extra.window.open = (url) => { dom.abertos.push(url); return null; };
    await popup(dom.extra).abrirContrato('d1');
    assert.deepEqual(dom.abertos, ['', 'blob:BLOB']);
});

// ───────────────────────── assinatura-aviso ─────────────────────────
function paginaAviso({ sessao = { role: 'admin' }, semHttp = false } = {}) {
    const abertos = [];
    const doc = {
        readyState: 'complete', addEventListener: () => {}, head: { appendChild: () => {} },
        querySelector: () => null, createElement: () => ({}),
    };
    const ctx = {
        document: doc, location: { pathname: '/crm/admin/dashboard.html' },
        sessionStorage: { _d: { rcrm_session: sessao ? JSON.stringify(sessao) : null }, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = v; } },
        Http: semHttp ? undefined : Http,
    };
    const sb = carregar('js/assinatura-aviso.js', { ...ctx, window: { AssinaturaPopup: { abrir: (id, op) => abertos.push({ id, op }) }, location: { pathname: '/crm/admin/dashboard.html' } } });
    return { abertos, sb };
}

test('assinatura-aviso: busca os pendentes pelo Http com o token e abre o primeiro documento', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200, { success: true, data: [{ id: 'd1', versao: 2 }, { id: 'd2', versao: 1 }] }); };
    const { abertos } = paginaAviso();
    await tick();
    assert.ok(chamadas.length >= 1);
    assert.equal(chamadas[0].url, '/api/assinaturas/pendentes');
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(abertos.length, 1);
    assert.equal(abertos[0].id, 'd1');
});

test('assinatura-aviso: erro do servidor, success false ou falha de rede nao abrem nada nem lancam', async () => {
    const casos = [
        async () => resp(500, { success: false, error: 'x' }),
        async () => resp(200, { success: false }),
        async () => resp(200, { count: 5 }),
        async () => resp(200, { success: true }),
        async () => { throw new Error('rede'); },
    ];
    for (const caso of casos) {
        globalThis.fetch = caso;
        const { abertos } = paginaAviso();
        await tick();
        assert.equal(abertos.length, 0);
    }
});

test('assinatura-aviso: cliente do portal e sessao ausente nao chamam a API', async () => {
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, { success: true, data: [{ id: 'd1', versao: 1 }] }); };
    paginaAviso({ sessao: { role: 'cliente' } });
    paginaAviso({ sessao: null });
    await tick();
    assert.equal(n, 0);
});

test('assinatura-aviso: sem a camada Http carregada nao chama a API nem lanca', async () => {
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, { success: true, data: [{ id: 'd1', versao: 1 }] }); };
    const { abertos } = paginaAviso({ semHttp: true });
    await tick();
    assert.equal(n, 0);
    assert.equal(abertos.length, 0);
});
