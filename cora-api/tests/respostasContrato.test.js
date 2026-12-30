'use strict';
// Fase 0.2 (parte 2): trava o FORMATO das respostas das rotas que as telas e o app leem,
// antes de mover a regra das rotas para servicos. Sem banco: db e servicos de dominio sao falsos.
//   login  -> chaves e tipos da resposta de sucesso e dos erros
//   crm    -> chamados/clientes/comentarios: {success,data}, tenant do token, papeis, erro sem vazar
//   colecoes (estoque) -> nomes repassados ao servico, papeis, erro 4xx x 5xx
//   cobrancas -> paginacao page/size -> limit/offset e papeis
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const bcrypt = require('bcryptjs');
const { stub, load } = require('./_stubs');

// ---- dublês ----------------------------------------------------------------------------
const LINHAS = [{ id: 'x1', nome: 'Linha 1' }, { id: 'x2', nome: 'Linha 2' }];
const consultas = [];
let erroDoBanco = null;
const ana = { id: 'usr_ana', name: 'Ana', email: 'ana@renostter.com', username: 'ana@renostter.com',
    role: 'admin', ativo: 1, must_change_password: 0, password: bcrypt.hashSync('Correta#2026', 4) };
stub('database', {
    dbGet: async (sql, p) => (/FROM usuarios/.test(sql) && p[0] === ana.email ? { ...ana } : null),
    // Linhas de teste so para as tabelas do CRM; as demais consultas (ex.: tenants do usuario no login) voltam vazias.
    dbAll: async (sql, p) => {
        if (!/FROM (chamados|clientes|chamado_comentarios)\b/.test(sql)) return [];
        consultas.push({ sql, p });
        if (erroDoBanco) throw erroDoBanco;
        return LINHAS;
    },
    dbRun: async () => ({}),
});
stub('services/SecurityLogger', new Proxy({}, { get: () => async () => {} }));
const chamadasColecoes = [];
stub('services/colecoes', {
    carregar: async (...a) => { chamadasColecoes.push(['carregar', a.slice(1)]); return { inventory: [] }; },
    contagem: async () => ({ inventory: 0 }),
    contratosResumo: async () => ({}),
    importar: async () => ({}),
    gravarLote: async (...a) => {
        chamadasColecoes.push(['gravarLote', a.slice(1)]);
        const corpo = a[4] || {};
        if (corpo.falha === 'validacao') { const e = new Error('Campo invalido na linha 3'); e.status = 400; throw e; }
        if (corpo.falha === 'interno') throw new Error('senha do banco = 1234 (nao pode vazar)');
        return { gravados: 1 };
    },
});
const cobrancasListadas = [];
const managerFalso = { listarCobrancas: async (f) => { cobrancasListadas.push(f); return [{ id: 'cb1' }]; } };

let app;
async function subir() {
    process.env.AUTH_MODE = 'jwt';
    const express = require('express');
    const a = express();
    a.set('trust proxy', 1);
    const { authMiddleware, requireRole } = load('middleware/authJWT');
    a.use(authMiddleware);
    a.use(express.json());
    a.use('/api/auth', load('routes/auth'));
    a.use('/api/crm', load('routes/crm'));
    a.use('/api/colecoes', load('routes/colecoes'));
    const passa = (req, res, next) => next();
    const deps = new Proxy({}, { get: (t, k) => (k === 'path' ? path : k === 'requireRole' ? requireRole : k === 'manager' ? managerFalso
        : k === 'verifyWebhookSignature' ? () => passa : () => {}) });
    load('routes/legado/cobrancas')(a, deps);
    const srv = await new Promise((r) => { const s = a.listen(0, () => r(s)); });
    const base = 'http://127.0.0.1:' + srv.address().port;
    const { signAccessToken } = load('middleware/authJWT');
    const token = (role, tenantId = 'tnt_x') => signAccessToken({ userId: 'u_' + role, role, name: 'Teste ' + role, tenantId });
    let ip = 0;
    const call = async (method, url, { role, body } = {}) => {
        const headers = { 'X-Forwarded-For': '10.1.0.' + (++ip) };
        if (role) headers.Authorization = 'Bearer ' + token(role);
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const r = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: r.status, body: await r.json().catch(() => null) };
    };
    return { call, token, close: () => new Promise((r) => srv.close(r)) };
}
test.before(async () => { app = await subir(); });
test.after(async () => { await app.close(); });
test.beforeEach(() => { consultas.length = 0; chamadasColecoes.length = 0; cobrancasListadas.length = 0; erroDoBanco = null; });

const tipos = (obj, esperado) => { for (const [k, t] of Object.entries(esperado)) assert.equal(typeof obj[k], t, `${k} deve ser ${t}`); };

// ---- login -----------------------------------------------------------------------------
test('login: resposta de sucesso mantem as chaves que telas e app leem', async () => {
    const r = await app.call('POST', '/api/auth/login', { body: { email: ana.email, password: 'Correta#2026' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.success, true);
    tipos(r.body, { accessToken: 'string', refreshToken: 'string', deviceToken: 'string', tokenType: 'string', expiresIn: 'string', twofaPendente: 'boolean' });
    assert.equal(r.body.accessToken.split('.').length, 3, 'accessToken e um JWT');
    tipos(r.body.user, { id: 'string', username: 'string', email: 'string', name: 'string', role: 'string', tenantId: 'string', tenantRole: 'string' });
    assert.equal(r.body.user.password, undefined, 'a resposta nunca devolve a senha');
});

test('login: erros mantem {success:false, error, code}', async () => {
    const errada = await app.call('POST', '/api/auth/login', { body: { email: ana.email, password: 'errada' } });
    assert.equal(errada.status, 401);
    assert.equal(errada.body.success, false);
    tipos(errada.body, { error: 'string', code: 'string' });
    const vazio = await app.call('POST', '/api/auth/login', { body: {} });
    assert.equal(vazio.status, 400);
    assert.equal(vazio.body.success, false);
    assert.ok(Array.isArray(vazio.body.details), 'details lista os campos invalidos');
});

// ---- CRM: chamados, clientes, comentarios ----------------------------------------------
const LEITURAS = ['/api/crm/chamados', '/api/crm/clientes', '/api/crm/comentarios'];

test('crm: leituras devolvem {success, data} e filtram pelo tenant do token', async () => {
    for (const url of LEITURAS) {
        consultas.length = 0;
        const r = await app.call('GET', url, { role: 'admin' });
        assert.equal(r.status, 200, url);
        assert.deepEqual(r.body, { success: true, data: LINHAS }, url);
        assert.match(consultas[0].sql, /tenant_id = \?/, url + ' filtra por tenant');
        assert.equal(consultas[0].p[0], 'tnt_x', url + ' usa o tenant do token');
    }
    const ch = await app.call('GET', '/api/crm/chamados', { role: 'admin' });
    assert.equal(ch.status, 200);
    assert.match(consultas[consultas.length - 1].sql, /COALESCE\(deleted, 0\) = 0/, 'chamado excluido nao aparece');
});

test('crm: quem le e quem e barrado (403 com {success, code, requiredRoles, currentRole})', async () => {
    for (const role of ['admin', 'superadmin', 'tech', 'tecnico', 'financeiro']) {
        assert.equal((await app.call('GET', '/api/crm/chamados', { role })).status, 200, role);
    }
    for (const role of ['cliente', 'pending']) {
        const r = await app.call('GET', '/api/crm/chamados', { role });
        assert.equal(r.status, 403, role);
        assert.equal(r.body.success, false);
        assert.equal(r.body.code, 'FORBIDDEN');
        assert.ok(Array.isArray(r.body.requiredRoles));
        assert.equal(r.body.currentRole, role);
    }
});

test('crm: escrever exige admin ou tecnico; financeiro so le', async () => {
    const r = await app.call('POST', '/api/crm/chamados', { role: 'financeiro', body: { titulo: 'x' } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'FORBIDDEN');
});

test('crm: comentario em chamado inexistente responde 404 {success:false, error}', async () => {
    const r = await app.call('POST', '/api/crm/chamados/ch_nao_existe/comentarios', { role: 'tech', body: { texto: 'oi' } });
    assert.equal(r.status, 404);
    assert.equal(r.body.success, false);
    assert.match(r.body.error, /Chamado n.o encontrado/);
});

test('crm: erro do banco responde 500 generico, sem vazar a mensagem original', async () => {
    erroDoBanco = new Error('connection refused to 10.0.0.5:5432 password=segredo');
    const r = await app.call('GET', '/api/crm/chamados', { role: 'admin' });
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, { success: false, error: 'Erro ao acessar o banco.' });
});

test('crm: violacao de chave estrangeira vira 400 e duplicidade (SQLite) vira 409', async () => {
    erroDoBanco = new Error('insert violates foreign key constraint');
    const fk = await app.call('GET', '/api/crm/clientes', { role: 'admin' });
    assert.equal(fk.status, 400);
    assert.match(fk.body.error, /n.o existe/);
    erroDoBanco = new Error('UNIQUE constraint failed: clientes.id');
    assert.equal((await app.call('GET', '/api/crm/clientes', { role: 'admin' })).status, 409);
});

// Corrigido (Fase 4): no Postgres a mensagem de duplicidade e "duplicate key value violates unique
// constraint ...". fail() de routes/crm.js agora testa a duplicidade (e o SQLSTATE 23505) ANTES do ramo
// da chave estrangeira, entao a duplicidade responde 409 e a chave estrangeira (23503) segue em 400.
test('crm: duplicidade no Postgres (mensagem ou SQLSTATE 23505) vira 409; chave estrangeira (23503) segue 400', async () => {
    erroDoBanco = new Error('duplicate key value violates unique constraint "clientes_pkey"');
    assert.equal((await app.call('GET', '/api/crm/clientes', { role: 'admin' })).status, 409);
    erroDoBanco = Object.assign(new Error('falha ao gravar'), { code: '23505' });
    assert.equal((await app.call('GET', '/api/crm/clientes', { role: 'admin' })).status, 409);
    erroDoBanco = Object.assign(new Error('falha ao gravar'), { code: '23503' });
    const fk = await app.call('GET', '/api/crm/clientes', { role: 'admin' });
    assert.equal(fk.status, 400);
    assert.match(fk.body.error, /n.o existe/);
    erroDoBanco = new Error('insert or update on table "chamados" violates foreign key constraint "fk_cliente"');
    assert.equal((await app.call('GET', '/api/crm/clientes', { role: 'admin' })).status, 400);
});
// ---- colecoes (estoque e demais dados das telas) ---------------------------------------
test('colecoes: GET repassa tenant, usuario e a lista de nomes ao servico', async () => {
    const r = await app.call('GET', '/api/colecoes?nomes=inventory,%20suppliers,,stock_movements', { role: 'tech' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true, data: { inventory: [] } });
    const [, args] = chamadasColecoes.find((c) => c[0] === 'carregar');
    assert.equal(args[0], 'tnt_x');
    assert.deepEqual(args[2], ['inventory', 'suppliers', 'stock_movements']);
});

test('colecoes: papeis (equipe le e grava; contagem so admin; cliente barrado)', async () => {
    for (const role of ['admin', 'tech', 'financeiro']) {
        assert.equal((await app.call('GET', '/api/colecoes?nomes=inventory', { role })).status, 200, role);
    }
    assert.equal((await app.call('GET', '/api/colecoes/contagem', { role: 'admin' })).status, 200);
    assert.equal((await app.call('GET', '/api/colecoes/contagem', { role: 'tech' })).status, 403);
    assert.equal((await app.call('GET', '/api/colecoes?nomes=inventory', { role: 'cliente' })).status, 403);
});

test('colecoes: gravar lote repassa a colecao e o corpo; erro 4xx mostra a mensagem, 5xx nao', async () => {
    const ok = await app.call('POST', '/api/colecoes/inventory/lote', { role: 'tech', body: { upserts: [{ id: 'p1' }] } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { success: true, data: { gravados: 1 } });
    const [, args] = chamadasColecoes.find((c) => c[0] === 'gravarLote');
    assert.equal(args[2], 'inventory');
    assert.deepEqual(args[3].upserts, [{ id: 'p1' }]);

    const invalido = await app.call('POST', '/api/colecoes/inventory/lote', { role: 'tech', body: { falha: 'validacao' } });
    assert.equal(invalido.status, 400);
    assert.deepEqual(invalido.body, { success: false, error: 'Campo invalido na linha 3' });

    const interno = await app.call('POST', '/api/colecoes/inventory/lote', { role: 'tech', body: { falha: 'interno' } });
    assert.equal(interno.status, 500);
    assert.deepEqual(interno.body, { success: false, error: 'Erro interno ao gravar os dados.' });
});

// ---- cobrancas (rota legado) -----------------------------------------------------------
test('cobrancas: page/size viram limit/offset e a resposta traz page e size', async () => {
    const r = await app.call('GET', '/api/cobrancas?page=2&size=10&status=Pago', { role: 'financeiro' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true, data: [{ id: 'cb1' }], page: 2, size: 10 });
    assert.deepEqual(cobrancasListadas[0], { clientId: undefined, status: 'Pago', limit: 10, offset: 20 });

    const padrao = await app.call('GET', '/api/cobrancas', { role: 'admin' });
    assert.equal(padrao.body.page, 0);
    assert.equal(padrao.body.size, 50);
    assert.deepEqual(cobrancasListadas[1], { clientId: undefined, status: undefined, limit: 50, offset: 0 });
});

test('cobrancas: tecnico nao lista cobrancas (403)', async () => {
    const r = await app.call('GET', '/api/cobrancas', { role: 'tech' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'FORBIDDEN');
});
