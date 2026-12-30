'use strict';
// Fase 5 (lote 17): a tela de Contratos fala com o servidor so pelo Http, mas mantem a renovacao silenciosa do token.
// Roda o trecho real de js/pages/admin__contracts.js (api, refresh, aviso de sessao) com um Http de mentira.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..', '..');
const FONTE = fs.readFileSync(path.join(RAIZ, 'js', 'pages', 'admin__contracts.js'), 'utf8').replace(/\r\n/g, '\n');
const ini = FONTE.indexOf('Http.aoExpirar = function () {};');
const fimDoRefresh = FONTE.indexOf('\nasync function ', FONTE.indexOf('async function refreshAccessToken'));
assert.ok(ini > 0 && fimDoRefresh > ini, 'trecho de api() nao encontrado em admin__contracts.js');
const TRECHO = FONTE.slice(ini, fimDoRefresh) + '\n;({ api, refreshAccessToken, ensureLoggedIn, LIMITE_MS });';

function erroHttp(status, corpo, code, mensagem) {
    const e = new Error(mensagem || (corpo && corpo.error) || 'erro');
    e.name = 'ErroHttp'; e.status = status; e.corpo = corpo || null;
    // o Http troca o codigo por SESSAO quando mandou token; o do servidor fica no corpo
    e.code = code || (status === 401 ? 'SESSAO' : 'ERRO');
    return e;
}
const venceu = (codigo) => erroHttp(401, { success: false, code: codigo || 'TOKEN_EXPIRED', error: 'Token vencido' });

function montar({ sessao = { accessToken: 'tok1', refreshToken: 'ref1' }, jwt = null, refresh = null, responder, aoPostar }) {
    const sess = { rcrm_session: sessao ? JSON.stringify(sessao) : null };
    const loc = { jwt, refresh: refresh === undefined ? null : refresh, user_password: 'x' };
    const chamadas = []; const posts = []; let avisos = 0;
    const sandbox = {
        Http: {
            aoExpirar: () => { throw new Error('nao devia chamar o padrao'); },
            requisitar(metodo, url, corpo, opcoes) { chamadas.push({ metodo, url, corpo, opcoes }); return Promise.resolve().then(() => responder(metodo, url, corpo, opcoes, chamadas.length)); },
            post(url, corpo, opcoes) { posts.push({ url, corpo, opcoes }); return Promise.resolve().then(() => aoPostar(url, corpo, opcoes)); },
        },
        sessionStorage: { getItem: (k) => sess[k] || null, setItem: (k, v) => { sess[k] = String(v); } },
        localStorage: {
            getItem: (k) => (loc[k] === undefined ? null : loc[k]),
            setItem: (k, v) => { loc[k] = String(v); },
            removeItem: (k) => { delete loc[k]; },
        },
        window: {},
        document: {
            getElementById: () => ({ prepend() { avisos++; } }),
            createElement: () => ({ append() {}, style: {} }),
        },
        console: { warn() {}, log() {} },
    };
    const api = vm.runInNewContext(TRECHO, sandbox);
    return { api, sandbox, sess, loc, chamadas, posts, avisos: () => avisos };
}

test('contratos: chamada normal manda metodo, url e limite de 20 s pelo Http e devolve o JSON', async () => {
    const t = montar({ responder: () => ({ success: true, data: [1] }) });
    const j = await t.api.api('/api/contratos/rmr');
    assert.equal(j.success, true);
    assert.deepEqual({ ...t.chamadas[0], opcoes: { ...t.chamadas[0].opcoes } }, { metodo: 'GET', url: '/api/contratos/rmr', corpo: null, opcoes: { tempoMs: 20000 } });
    await t.api.api('/api/contratos/c1', { method: 'DELETE' });
    assert.equal(t.chamadas[1].metodo, 'DELETE');
});

test('contratos: a tela troca o aoExpirar do Http (sessao vencida nao manda para o login sozinha)', async () => {
    const t = montar({ responder: () => ({ success: true }) });
    assert.equal(t.sandbox.Http.aoExpirar(), undefined);
});

test('contratos: ensureLoggedIn copia a sessao para o localStorage e apaga senha guardada', async () => {
    const t = montar({ responder: () => ({ success: true }) });
    const tok = await t.api.ensureLoggedIn();
    assert.equal(tok, 'tok1');
    assert.equal(t.loc.jwt, 'tok1');
    assert.equal(t.loc.refresh, 'ref1');
    assert.equal(t.loc.user_password, undefined);
});

test('contratos: token vencido renova pelo refresh e repete a chamada uma vez, sem aviso', async () => {
    const t = montar({
        responder: (m, u, c, o, n) => { if (n === 1) throw venceu('TOKEN_EXPIRED'); return { success: true, data: 'ok' }; },
        aoPostar: () => ({ success: true, accessToken: 'tok2' }),
    });
    const j = await t.api.api('/api/contratos/rmr');
    assert.equal(j.data, 'ok');
    assert.equal(t.chamadas.length, 2);
    assert.equal(t.posts.length, 1);
    assert.equal(t.posts[0].url, '/api/auth/refresh');
    assert.deepEqual({ ...t.posts[0].corpo }, { refreshToken: 'ref1' });
    assert.equal(t.posts[0].opcoes.semSessao, true);
    assert.equal(JSON.parse(t.sess.rcrm_session).accessToken, 'tok2', 'a sessao guardada recebe o token novo (o Http le dela)');
    assert.equal(t.loc.jwt, 'tok2');
    assert.equal(t.avisos(), 0);
});

test('contratos: INVALID_TOKEN tambem renova', async () => {
    const t = montar({
        responder: (m, u, c, o, n) => { if (n === 1) throw venceu('INVALID_TOKEN'); return { success: true }; },
        aoPostar: () => ({ success: true, accessToken: 'tok2' }),
    });
    await t.api.api('/api/clientes');
    assert.equal(t.chamadas.length, 2);
});

test('contratos: sem refresh guardado, token vencido mostra o aviso de sessao e a mensagem de sempre', async () => {
    const t = montar({
        sessao: { accessToken: 'tok1' },
        responder: () => { throw venceu('TOKEN_EXPIRED'); },
        aoPostar: () => { throw new Error('nao devia pedir refresh'); },
    });
    await assert.rejects(() => t.api.api('/api/contratos'), /Sua sessão expirou\. Entre de novo para ver os contratos\./);
    assert.equal(t.avisos(), 1);
    assert.equal(t.posts.length, 0);
});

test('contratos: refresh recusado pelo servidor mostra o aviso de sessao', async () => {
    const t = montar({
        responder: () => { throw venceu('TOKEN_EXPIRED'); },
        aoPostar: () => { throw erroHttp(401, { success: false, error: 'Refresh invalido' }, 'SESSAO'); },
    });
    await assert.rejects(() => t.api.api('/api/contratos'), /Sua sessão expirou/);
    assert.equal(t.avisos(), 1);
    assert.equal(t.chamadas.length, 1, 'sem token novo nao repete');
});

test('contratos: renovou mas a segunda chamada tambem volta 401 -> aviso, sem terceira tentativa', async () => {
    const t = montar({
        responder: () => { throw venceu('TOKEN_EXPIRED'); },
        aoPostar: () => ({ success: true, accessToken: 'tok2' }),
    });
    await assert.rejects(() => t.api.api('/api/contratos'), /Sua sessão expirou/);
    assert.equal(t.chamadas.length, 2);
    assert.equal(t.avisos(), 1);
});

test('contratos: 401 de outro tipo (sem sessao valida) avisa sem tentar renovar', async () => {
    const t = montar({
        responder: () => { throw erroHttp(401, { success: false, error: 'Nao autorizado', code: 'SEM_TOKEN' }); },
        aoPostar: () => { throw new Error('nao devia pedir refresh'); },
    });
    await assert.rejects(() => t.api.api('/api/contratos'), /Sua sessão expirou/);
    assert.equal(t.avisos(), 1);
    assert.equal(t.posts.length, 0);
});

test('contratos: tempo esgotado e falta de rede mantem as mensagens da tela', async () => {
    const tempo = montar({ responder: () => { throw erroHttp(0, null, 'TEMPO_ESGOTADO', 'A chamada demorou demais.'); } });
    await assert.rejects(() => tempo.api.api('/api/contratos'), /O servidor demorou mais de 20 segundos para responder\. Tente de novo\./);
    const rede = montar({ responder: () => { throw erroHttp(0, null, 'FALHA_REDE', 'Sem conexão com o servidor.'); } });
    await assert.rejects(() => rede.api.api('/api/contratos'), /Sem conexão com o servidor\. Verifique a internet e tente de novo\./);
    assert.equal(tempo.avisos() + rede.avisos(), 0);
});

test('contratos: erro do servidor passa com a mensagem dele e sem aviso de sessao', async () => {
    const t = montar({ responder: () => { throw erroHttp(409, { success: false, error: 'Contrato ja ativo.' }); } });
    await assert.rejects(() => t.api.api('/api/contratos/c1/ativar', { method: 'POST' }), /Contrato ja ativo\./);
    assert.equal(t.avisos(), 0);
});

test('contratos: sem sessao do login o jwt antigo vai como reserva; com sessao o Http usa a sessao', async () => {
    const sem = montar({ sessao: null, jwt: 'velho', responder: () => ({ success: true }) });
    await sem.api.api('/api/contratos');
    assert.equal(sem.chamadas[0].opcoes.cabecalhos.Authorization, 'Bearer velho');
    const com = montar({ jwt: 'velho', responder: () => ({ success: true }) });
    await com.api.api('/api/contratos');
    assert.equal(com.chamadas[0].opcoes.cabecalhos, undefined);
});

test('contratos: a tela nao chama fetch direto, o PDF vai por Http.baixar com a mesma renovacao, e a pagina carrega http.js antes dela', () => {
    assert.ok(!/\bfetch\(/.test(FONTE), 'admin__contracts.js ainda chama fetch direto');
    assert.ok(!/fetchComLimite/.test(FONTE));
    assert.match(FONTE, /arq = await Http\.baixar\(rota, opcoesDaChamada\(\)\);\n    \} catch \(e\) \{\n      if \(!\(e && e\.status === 401 && \(await refreshAccessToken\(\)\)\)\) throw traduzirErro\(e\);\n      arq = await Http\.baixar\(rota, opcoesDaChamada\(\)\);/);
    assert.match(FONTE, /Http\.post\('\/api\/contratos', body, \{ tempoMs: 60000 \}\)/);
    const html = fs.readFileSync(path.join(RAIZ, 'admin', 'contracts.html'), 'utf8');
    assert.ok(html.indexOf('js/api-auth.js') < html.indexOf('js/http.js') && html.indexOf('js/http.js') < html.indexOf('pages/admin__contracts.js'));
    assert.match(html, /pages\/admin__contracts\.js\?v=\d+/);
    assert.match(html, /js\/http\.js\?v=\d+/);
});
