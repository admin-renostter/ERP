'use strict';
// Fase 5.3: camada unica de chamadas a API do navegador (js/http.js). Sem rede e sem navegador: fetch, sessao e location falsos.
const test = require('node:test');
const assert = require('node:assert/strict');

const Http = require('../../js/http.js');

function resposta(status, corpo) {
    const texto = corpo === undefined ? '' : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
    return { ok: status >= 200 && status < 300, status, text: async () => texto };
}

// Monta o "navegador": fetch que registra as chamadas, sessao opcional e location.
function ambiente({ sessao = true, responder } = {}) {
    const chamadas = [];
    const guardado = {};
    ['fetch', 'sessionStorage', 'auth', 'location'].forEach((k) => { guardado[k] = globalThis[k]; });
    const mem = sessao ? { rcrm_session: JSON.stringify({ accessToken: 'tok123' }) } : {};
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: {
        getItem: (k) => (k in mem ? mem[k] : null), removeItem: (k) => { delete mem[k]; }, setItem: (k, v) => { mem[k] = v; },
    } });
    globalThis.auth = { authHeader: () => (mem.rcrm_session ? { Authorization: 'Bearer tok123' } : {}) };
    globalThis.location = { pathname: '/crm/admin/tickets.html', href: '' };
    globalThis.fetch = (url, init) => { chamadas.push({ url, init }); return Promise.resolve(responder ? responder(url, init) : resposta(200, { success: true })); };
    Http._reiniciar();
    let expirou = 0;
    Http.aoExpirar = () => { expirou++; };
    return {
        chamadas, mem, expirou: () => expirou,
        restaurar() {
            Object.keys(guardado).forEach((k) => {
                if (guardado[k] === undefined) delete globalThis[k];
                else Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: guardado[k] });
            });
        },
    };
}

async function com(opts, fn) {
    const amb = ambiente(opts);
    try { await fn(amb); } finally { amb.restaurar(); }
}

test('http: GET devolve o corpo ja lido e monta a consulta sem os campos vazios', () => com({ responder: () => resposta(200, { success: true, data: [1, 2] }) }, async (amb) => {
    const j = await Http.get('/api/rotinas', { consulta: { q: 'a b', vazio: '', nulo: null, n: 0 } });
    assert.deepEqual(j, { success: true, data: [1, 2] });
    assert.equal(amb.chamadas[0].url, '/api/rotinas?q=a%20b&n=0');
    assert.equal(amb.chamadas[0].init.method, 'GET');
    assert.equal(amb.chamadas[0].init.body, undefined);
}));

test('http: POST manda JSON com Content-Type e o token da sessao', () => com({}, async (amb) => {
    await Http.post('/api/x', { a: 1 });
    const c = amb.chamadas[0].init;
    assert.equal(c.method, 'POST');
    assert.equal(c.body, '{"a":1}');
    assert.equal(c.headers['Content-Type'], 'application/json');
    assert.equal(c.headers.Authorization, 'Bearer tok123');
}));

test('http: PATCH, PUT e DELETE usam o metodo certo; DELETE nao leva corpo', () => com({}, async (amb) => {
    await Http.patch('/api/x', { b: 2 }); await Http.put('/api/x', { c: 3 }); await Http.del('/api/x');
    assert.deepEqual(amb.chamadas.map((c) => c.init.method), ['PATCH', 'PUT', 'DELETE']);
    assert.equal(amb.chamadas[2].init.body, undefined);
}));

test('http: FormData passa direto, sem Content-Type nem JSON', () => com({}, async (amb) => {
    const f = new FormData(); f.append('arq', 'x');
    await Http.post('/api/upload', f);
    assert.equal(amb.chamadas[0].init.body, f);
    assert.equal(amb.chamadas[0].init.headers['Content-Type'], undefined);
}));

test('http: erro do servidor vira ErroHttp com status, code e a mensagem do corpo', () => com({ responder: () => resposta(403, { success: false, error: 'Sem acesso a este chamado.', code: 'NEGADO' }) }, async () => {
    await assert.rejects(Http.get('/api/chamados/1'), (e) => {
        assert.equal(e.name, 'ErroHttp'); assert.equal(e.status, 403); assert.equal(e.code, 'NEGADO');
        assert.equal(e.message, 'Sem acesso a este chamado.'); assert.equal(e.corpo.code, 'NEGADO');
        return true;
    });
}));

test('http: 200 com success false tambem e erro (as rotas respondem assim)', () => com({ responder: () => resposta(200, { success: false, error: 'Estoque insuficiente', code: 'SEM_ESTOQUE' }) }, async () => {
    await assert.rejects(Http.post('/api/estoque/baixa', {}), (e) => e.status === 200 && e.code === 'SEM_ESTOQUE' && e.message === 'Estoque insuficiente');
}));

test('http: erro sem corpo JSON usa a mensagem padrao do status', () => com({ responder: () => resposta(502, '<html>Bad Gateway</html>') }, async () => {
    await assert.rejects(Http.get('/api/x'), (e) => e.status === 502 && e.code === 'ERRO' && /servidor teve um problema/.test(e.message));
}));

test('http: resposta vazia (204) devolve null', () => com({ responder: () => resposta(204) }, async () => {
    assert.equal(await Http.del('/api/x/1'), null);
}));

test('http: 401 com token enviado chama aoExpirar uma unica vez, mesmo com varias chamadas falhando juntas', () => com({ responder: () => resposta(401, { success: false, error: 'Token vencido' }) }, async (amb) => {
    const r = await Promise.allSettled([Http.get('/api/a'), Http.get('/api/b'), Http.post('/api/c', {})]);
    assert.ok(r.every((x) => x.status === 'rejected' && x.reason.code === 'SESSAO' && x.reason.status === 401));
    assert.equal(amb.expirou(), 1);
}));

test('http: 401 sem token (login com senha errada) NAO derruba a sessao: chega como erro normal', () => com({ sessao: false, responder: () => resposta(401, { success: false, error: 'E-mail ou senha incorretos.', code: 'LOGIN_FAILED' }) }, async (amb) => {
    await assert.rejects(Http.post('/api/auth/login', { email: 'a' }), (e) => e.status === 401 && e.code === 'LOGIN_FAILED' && e.message === 'E-mail ou senha incorretos.');
    assert.equal(amb.expirou(), 0);
}));

test('http: semSessao nao envia token e o 401 nao expira a sessao', () => com({ responder: () => resposta(401, { success: false, error: 'Nao autorizado' }) }, async (amb) => {
    await assert.rejects(Http.get('/api/publico', { semSessao: true }), (e) => e.status === 401);
    assert.equal(amb.chamadas[0].init.headers.Authorization, undefined);
    assert.equal(amb.expirou(), 0);
}));

test('http: sem conexao vira FALHA_REDE com status 0', () => com({ responder: () => Promise.reject(new TypeError('fetch failed')) }, async () => {
    await assert.rejects(Http.get('/api/x'), (e) => e.status === 0 && e.code === 'FALHA_REDE' && /Sem conexão/.test(e.message));
}));

test('http: chamada que demora alem do limite vira TEMPO_ESGOTADO', () => com({
    responder: (url, init) => new Promise((_, rej) => { init.signal.addEventListener('abort', () => { const e = new Error('abortada'); e.name = 'AbortError'; rej(e); }); }),
}, async () => {
    await assert.rejects(Http.get('/api/lenta', { tempoMs: 20 }), (e) => e.status === 0 && e.code === 'TEMPO_ESGOTADO');
}));

test('http: cabecalhos da tela vencem os padroes', () => com({}, async (amb) => {
    await Http.get('/api/x', { cabecalhos: { Accept: 'text/csv', 'X-Teste': '1' } });
    assert.equal(amb.chamadas[0].init.headers.Accept, 'text/csv');
    assert.equal(amb.chamadas[0].init.headers['X-Teste'], '1');
}));

test('http: pagina sem auth.js usa o token da sessao guardada e tambem trata o 401', () => com({ responder: () => resposta(401, { success: false, error: 'Token vencido' }) }, async (amb) => {
    delete globalThis.auth; // paginas que so carregam api-auth.js (Cotacoes, Despacho...) nao tem o objeto auth
    await assert.rejects(Http.get('/api/cotacoes'), (e) => e.status === 401 && e.code === 'SESSAO');
    assert.equal(amb.chamadas[0].init.headers.Authorization, 'Bearer tok123');
    assert.equal(amb.expirou(), 1);
}));

test('http: sem auth.js e sem sessao nao manda token e o 401 nao expira nada', () => com({ sessao: false, responder: () => resposta(401, { success: false, error: 'Nao autorizado' }) }, async (amb) => {
    delete globalThis.auth;
    await assert.rejects(Http.get('/api/x'), (e) => e.status === 401);
    assert.equal(amb.chamadas[0].init.headers.Authorization, undefined);
    assert.equal(amb.expirou(), 0);
}));

test('http: saida padrao por sessao vencida apaga a sessao e volta ao login (uma pasta acima)', () => com({}, async (amb) => {
    const padrao = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'js', 'http.js'), 'utf8');
    assert.match(padrao, /aoExpirar: sairPorSessaoVencida/);
    // roda a saida padrao de verdade: recarrega o modulo para pegar a funcao original
    delete require.cache[require.resolve('../../js/http.js')];
    const novo = require('../../js/http.js');
    novo.aoExpirar();
    assert.equal(amb.mem.rcrm_session, undefined);
    assert.equal(globalThis.location.href, '../index.html');
    globalThis.location = { pathname: '/crm/index.html', href: '' };
    novo.aoExpirar();
    assert.equal(globalThis.location.href, '', 'ja no login: nao redireciona de novo');
}));

// Http.baixar: arquivos (PDF, CSV). Resposta falsa com blob() e headers.get().
function arquivo(status, { corpo = 'PDF', cabecalhos = {}, json } = {}) {
    const blob = { corpo };
    return {
        ok: status >= 200 && status < 300, status,
        blob: async () => blob,
        text: async () => (json === undefined ? '' : JSON.stringify(json)),
        headers: { get: (nome) => (String(nome).toLowerCase() in cabecalhos ? cabecalhos[String(nome).toLowerCase()] : null) },
    };
}

test('http: baixar devolve o arquivo (blob) e o cabecalho pedido, com token da sessao e sem pedir JSON', () => com({ responder: () => arquivo(200, { cabecalhos: { 'x-auditoria-cortada': '500' } }) }, async (amb) => {
    const r = await Http.baixar('/api/contratos/alteracoes/9/pdf');
    assert.equal(r.blob.corpo, 'PDF');
    assert.equal(r.cabecalho('X-Auditoria-Cortada'), '500');
    assert.equal(r.cabecalho('x-nao-existe'), null);
    const c = amb.chamadas[0];
    assert.equal(c.url, '/api/contratos/alteracoes/9/pdf');
    assert.equal(c.init.method, 'GET');
    assert.equal(c.init.body, undefined);
    assert.equal(c.init.headers.Accept, '*/*');
    assert.equal(c.init.headers.Authorization, 'Bearer tok123');
}));

test('http: baixar com erro do servidor vira ErroHttp com a mensagem do JSON e nao tenta ler como arquivo', () => com({ responder: () => {
    const r = arquivo(404, { json: { success: false, error: 'Documento nao encontrado.', code: 'NAO_ACHADO' } });
    r.blob = async () => { throw new Error('nao devia ler como blob'); };
    return r;
} }, async () => {
    await assert.rejects(Http.baixar('/api/doc/1/pdf'), (e) => e.name === 'ErroHttp' && e.status === 404 && e.code === 'NAO_ACHADO' && e.message === 'Documento nao encontrado.');
}));

test('http: baixar com erro sem corpo usa a mensagem padrao do status', () => com({ responder: () => arquivo(500) }, async () => {
    await assert.rejects(Http.baixar('/api/doc/1/pdf'), (e) => e.status === 500 && /servidor teve um problema/.test(e.message));
}));

test('http: baixar com 401 e token expira a sessao uma vez; com semSessao usa o token do portal e nao expira nada', () => com({ responder: () => arquivo(401, { json: { success: false, error: 'Token vencido' } }) }, async (amb) => {
    await assert.rejects(Http.baixar('/api/contratos/1/pdf'), (e) => e.status === 401 && e.code === 'SESSAO');
    assert.equal(amb.expirou(), 1);
    await assert.rejects(Http.baixar('/api/portal/contracts/1/pdf', { semSessao: true, cabecalhos: { Authorization: 'Bearer portal123' } }), (e) => e.status === 401);
    assert.equal(amb.expirou(), 1);
    assert.equal(amb.chamadas[1].init.headers.Authorization, 'Bearer portal123');
}));

test('http: baixar sem conexao vira FALHA_REDE e resposta sem headers nao quebra o cabecalho', () => com({ responder: () => Promise.reject(new TypeError('fetch failed')) }, async (amb) => {
    await assert.rejects(Http.baixar('/api/doc/1/pdf'), (e) => e.status === 0 && e.code === 'FALHA_REDE');
    globalThis.fetch = () => Promise.resolve({ ok: true, status: 200, blob: async () => ({ corpo: 'x' }), text: async () => '' });
    const r = await Http.baixar('/api/doc/2/pdf');
    assert.equal(r.cabecalho('qualquer'), null);
}));
