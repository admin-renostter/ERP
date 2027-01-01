'use strict';
// Sessao do ERP: o token de acesso dura 15 min, mas quem esta usando o sistema nao pode ser mandado para o login.
// O Http renova sozinho com o refresh token (uso nos ultimos 30 min), repete a chamada uma vez e so sai se nao der.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const Http = require('../../js/http.js');

function resposta(status, corpo) {
    const texto = corpo === undefined ? '' : JSON.stringify(corpo);
    return { ok: status >= 200 && status < 300, status, text: async () => texto };
}

function ambiente(sessao, responder) {
    const chamadas = [];
    const guardado = {};
    ['fetch', 'sessionStorage', 'auth', 'location'].forEach((k) => { guardado[k] = globalThis[k]; });
    const mem = { rcrm_session: JSON.stringify(sessao) };
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: {
        getItem: (k) => (k in mem ? mem[k] : null), removeItem: (k) => { delete mem[k]; }, setItem: (k, v) => { mem[k] = v; },
    } });
    globalThis.auth = { authHeader: () => { const s = JSON.parse(mem.rcrm_session || 'null'); return s && s.accessToken ? { Authorization: 'Bearer ' + s.accessToken } : {}; } };
    globalThis.location = { pathname: '/crm/admin/tickets.html', href: '' };
    globalThis.fetch = (url, init) => { chamadas.push({ url, init }); return Promise.resolve(responder(url, init, chamadas.length)); };
    Http._reiniciar();
    let expirou = 0;
    Http.aoExpirar = () => { expirou++; };
    return {
        chamadas, expirou: () => expirou, sessao: () => JSON.parse(mem.rcrm_session || 'null'),
        restaurar() {
            Object.keys(guardado).forEach((k) => {
                if (guardado[k] === undefined) delete globalThis[k];
                else Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: guardado[k] });
            });
        },
    };
}
async function com(sessao, responder, fn) {
    const amb = ambiente(sessao, responder);
    try { await fn(amb); } finally { amb.restaurar(); }
}

// Servidor de mentira: token velho => 401; refresh => token novo; token novo => 200.
const servidor = (renova = true) => (url, init) => {
    if (url === '/api/auth/refresh') return renova ? resposta(200, { success: true, accessToken: 'NOVO', expiresIn: '15m' }) : resposta(401, { success: false, code: 'REFRESH_EXPIRED' });
    const auth = (init.headers || {}).Authorization;
    return auth === 'Bearer NOVO' ? resposta(200, { success: true, data: 'ok' }) : resposta(401, { success: false, error: 'Token inválido ou expirado' });
};

test('sessao: 401 com refresh token renova, repete a chamada e nao manda para o login', () => com(
    { accessToken: 'VELHO', refreshToken: 'REF' }, servidor(), async (amb) => {
        const j = await Http.get('/api/chamados');
        assert.equal(j.data, 'ok');
        assert.equal(amb.expirou(), 0);
        assert.deepEqual(amb.chamadas.map((c) => c.url), ['/api/chamados', '/api/auth/refresh', '/api/chamados']);
        assert.equal(JSON.parse(amb.chamadas[1].init.body).refreshToken, 'REF');
        assert.equal(amb.sessao().accessToken, 'NOVO');
        assert.equal(amb.sessao().refreshToken, 'REF', 'sem refresh novo na resposta, mantem o atual');
    }));

test('sessao: POST repetido depois da renovacao leva o mesmo corpo', () => com(
    { accessToken: 'VELHO', refreshToken: 'REF' }, servidor(), async (amb) => {
        await Http.post('/api/chamados/1/status', { status: 'Em Andamento' });
        const [primeira, , segunda] = amb.chamadas;
        assert.equal(primeira.init.body, segunda.init.body);
        assert.equal(segunda.init.headers.Authorization, 'Bearer NOVO');
    }));

test('sessao: refresh recusado leva ao login uma unica vez', () => com(
    { accessToken: 'VELHO', refreshToken: 'REF' }, servidor(false), async (amb) => {
        await assert.rejects(() => Http.get('/api/chamados'), (e) => e.code === 'SESSAO' && e.status === 401);
        assert.equal(amb.expirou(), 1);
    }));

test('sessao: sem refresh token continua saindo no 401, como antes', () => com(
    { accessToken: 'VELHO' }, servidor(), async (amb) => {
        await assert.rejects(() => Http.get('/api/chamados'), (e) => e.code === 'SESSAO');
        assert.equal(amb.expirou(), 1);
        assert.ok(!amb.chamadas.some((c) => c.url === '/api/auth/refresh'));
    }));

test('sessao: parada ha mais de 30 minutos nao renova', () => com(
    { accessToken: 'VELHO', refreshToken: 'REF', ultimaAtividade: Date.now() - 31 * 60 * 1000 }, servidor(), async (amb) => {
        await assert.rejects(() => Http.get('/api/chamados'), (e) => e.code === 'SESSAO');
        assert.equal(amb.expirou(), 1);
        assert.ok(!amb.chamadas.some((c) => c.url === '/api/auth/refresh'));
    }));

test('sessao: usada ha menos de 30 minutos renova, e cada chamada boa marca a atividade', () => com(
    { accessToken: 'VELHO', refreshToken: 'REF', ultimaAtividade: Date.now() - 20 * 60 * 1000 }, servidor(), async (amb) => {
        await Http.get('/api/chamados');
        assert.ok(Date.now() - amb.sessao().ultimaAtividade < 5000);
    }));

test('sessao: varias chamadas vencidas juntas fazem uma so renovacao', () => com(
    { accessToken: 'VELHO', refreshToken: 'REF' }, servidor(), async (amb) => {
        const r = await Promise.all([Http.get('/api/a'), Http.get('/api/b'), Http.get('/api/c')]);
        assert.ok(r.every((x) => x.data === 'ok'));
        assert.equal(amb.chamadas.filter((c) => c.url === '/api/auth/refresh').length, 1);
    }));

test('sessao: se mesmo apos renovar vier 401, sai (nao fica em laco)', () => com(
    { accessToken: 'VELHO', refreshToken: 'REF' },
    (url) => (url === '/api/auth/refresh' ? resposta(200, { success: true, accessToken: 'NOVO' }) : resposta(401, { success: false })),
    async (amb) => {
        await assert.rejects(() => Http.get('/api/x'), (e) => e.code === 'SESSAO');
        assert.equal(amb.expirou(), 1);
        assert.equal(amb.chamadas.filter((c) => c.url === '/api/x').length, 2);
    }));

test('sessao: o servidor informa a mesma validade do token que assina (nada de "2h" para um token de 15 min)', () => {
    const rota = fs.readFileSync(path.join(__dirname, '../routes/auth.js'), 'latin1');
    assert.ok(!/expiresIn:\s*Config\.texto\('JWT_ACCESS_TTL'\)\s*\|\|\s*'2h'/.test(rota));
    assert.equal((rota.match(/expiresIn: ACCESS_TOKEN_TTL/g) || []).length, 4, 'login, login com 2FA, refresh e troca de senha');
});

test('sessao: a tela nao expulsa quem tem refresh token so porque o token de acesso venceu', () => {
    const auth = fs.readFileSync(path.join(__dirname, '../../js/auth.js'), 'utf8');
    assert.match(auth, /Date\.now\(\) > session\.expiresAt && !session\.refreshToken/);
});
