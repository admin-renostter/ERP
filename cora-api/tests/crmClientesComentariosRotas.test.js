'use strict';
// PR 4.16: as rotas de clientes e de comentarios de /api/crm passam a usar services/clientes/clientesDados e
// services/chamados/comentariosDados, e a rota deixa de importar database.js. Comportamento HTTP identico ao de antes:
// este arquivo prova isso com banco falso (roda sem Postgres), incluindo o que antes so tinha cobertura por regex.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

let banco = null;
const delega = (nome) => (...a) => { if (!banco) throw new Error('banco nao definido'); return banco[nome](...a); };
stub('database', { dbGet: delega('dbGet'), dbAll: delega('dbAll'), dbRun: delega('dbRun'), close: async () => {} });
stub('middleware/authJWT', { requireRole: () => (req, res, next) => next() });

const express = require('express');
const Provedor = require('../db/provedor');

const norm = (s) => s.replace(/\s+/g, ' ').trim();

/** Banco falso: registra tudo e responde pelo que o teste programar. */
function criarBanco({ get = () => null, all = () => [], run = () => ({ changes: 1 }) } = {}) {
    const b = { chamadas: [] };
    b.dbGet = async (sql, p = []) => { const s = norm(sql); b.chamadas.push({ via: 'dbGet', sql: s, p }); return get(s, p); };
    b.dbAll = async (sql, p = []) => { const s = norm(sql); b.chamadas.push({ via: 'dbAll', sql: s, p }); return all(s, p); };
    b.dbRun = async (sql, p = []) => { const s = norm(sql); b.chamadas.push({ via: 'dbRun', sql: s, p }); return run(s, p); };
    b.escritas = (re) => b.chamadas.filter((c) => c.via === 'dbRun' && re.test(c.sql) && !/logs_auditoria/.test(c.sql));
    b.auditorias = () => b.chamadas.filter((c) => /INSERT INTO logs_auditoria/.test(c.sql)).map((c) => ({ acao: c.p[2], entidade: c.p[3], entidadeId: c.p[4], detalhes: JSON.parse(c.p[5]) }));
    return b;
}

async function chamar(metodo, caminho, corpo) {
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req, res, next) => { req.auditInfo = { userId: 'u_adm', userName: 'Ana', role: 'admin', tenantId: 't1' }; req.tenantId = 't1'; next(); });
    app.use('/api/crm', load('routes/crm'));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    try {
        const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/crm${caminho}`, {
            method: metodo, headers: { 'Content-Type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo),
        });
        return { status: r.status, corpo: await r.json() };
    } finally { await new Promise((r) => srv.close(r)); }
}

test.afterEach(() => { banco = null; Provedor.restaurarBanco(); });

// ───────────────────────── clientes ─────────────────────────

test('GET /clientes: devolve so os clientes do tenant do token', async () => {
    banco = criarBanco({ all: () => [{ id: 'c1', nome: 'A' }] });
    const r = await chamar('GET', '/clientes');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo, { success: true, data: [{ id: 'c1', nome: 'A' }] });
    assert.deepEqual(banco.chamadas[0], { via: 'dbAll', sql: 'SELECT * FROM clientes WHERE tenant_id = ? ORDER BY nome ASC LIMIT 5000', p: ['t1'] });
});

test('POST /clientes: sem nome e 400 e nada e gravado', async () => {
    banco = criarBanco();
    const r = await chamar('POST', '/clientes', { email: 'a@b.com' });
    assert.equal(r.status, 400);
    assert.equal(r.corpo.error, 'nome é obrigatório');
    assert.deepEqual(banco.chamadas, []);
});

test('POST /clientes: id fora do padrao e 400 e nada e gravado', async () => {
    banco = criarBanco();
    const r = await chamar('POST', '/clientes', { id: 'a b', nome: 'X' });
    assert.equal(r.status, 400);
    assert.equal(r.corpo.error, 'id inválido');
    assert.deepEqual(banco.chamadas, []);
});

test('POST /clientes: grava com tenant do token, cnpj repetido e status ativo, audita e devolve o registro', async () => {
    banco = criarBanco({ get: () => ({ id: 'cli_9', nome: 'Hotel Mar' }) });
    const r = await chamar('POST', '/clientes', { id: 'cli_9', nome: 'Hotel Mar', cnpj_cpf: '123', email: 'a@b.com' });
    assert.equal(r.status, 201);
    assert.deepEqual(r.corpo, { success: true, data: { id: 'cli_9', nome: 'Hotel Mar' } });
    const ins = banco.escritas(/^INSERT INTO clientes/);
    assert.equal(ins.length, 1);
    assert.deepEqual(ins[0].p, ['cli_9', 'Hotel Mar', null, 'a@b.com', null, null, '123', '123', 'ativo', null, null, null, null, null, 't1']);
    assert.deepEqual(banco.auditorias(), [{ acao: 'criar_cliente', entidade: 'cliente', entidadeId: 'cli_9', detalhes: { nome: 'Hotel Mar' } }]);
    assert.deepEqual(banco.chamadas.at(-1), { via: 'dbGet', sql: 'SELECT * FROM clientes WHERE id = ?', p: ['cli_9'] });
});

test('POST /clientes: id repetido (UNIQUE) vira 409', async () => {
    banco = criarBanco({ run: (s) => { if (/^INSERT INTO clientes/.test(s)) throw new Error('UNIQUE constraint failed: clientes.id'); return {}; } });
    const r = await chamar('POST', '/clientes', { id: 'cli_1', nome: 'X' });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.error, 'Já existe um registro com este identificador.');
});

test('POST /clientes: dados maiores que 900 KB sao recusados com 413 antes de gravar', async () => {
    banco = criarBanco();
    const r = await chamar('POST', '/clientes', { id: 'cli_2', nome: 'X', dados: { foto: 'x'.repeat(950 * 1024) } });
    assert.equal(r.status, 413);
    assert.deepEqual(banco.chamadas, []);
});

test('PATCH /clientes/:id: cliente de outro tenant e 404 e nao altera nada', async () => {
    banco = criarBanco({ get: () => null });
    const r = await chamar('PATCH', '/clientes/cli_x', { email: 'a@b.com' });
    assert.equal(r.status, 404);
    assert.equal(r.corpo.error, 'Cliente não encontrado');
    assert.deepEqual(banco.chamadas, [{ via: 'dbGet', sql: 'SELECT id FROM clientes WHERE id = ? AND tenant_id = ?', p: ['cli_x', 't1'] }]);
});

test('PATCH /clientes/:id: altera so o campo enviado e devolve o cliente', async () => {
    banco = criarBanco({ get: (s) => (/^SELECT id FROM/.test(s) ? { id: 'cli_1' } : { id: 'cli_1', email: 'novo@b.com' }) });
    const r = await chamar('PATCH', '/clientes/cli_1', { email: 'novo@b.com' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.data, { id: 'cli_1', email: 'novo@b.com' });
    const up = banco.escritas(/^UPDATE clientes/);
    assert.equal(up.length, 1);
    assert.equal(up[0].sql, 'UPDATE clientes SET email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up[0].p, ['novo@b.com', 'cli_1']);
});

test('PATCH /clientes/:id: trocar cnpj_cpf troca tambem cnpj', async () => {
    banco = criarBanco({ get: () => ({ id: 'cli_1' }) });
    const r = await chamar('PATCH', '/clientes/cli_1', { cnpj_cpf: '999' });
    assert.equal(r.status, 200);
    const up = banco.escritas(/^UPDATE clientes/)[0];
    assert.equal(up.sql, 'UPDATE clientes SET cnpj_cpf = ?, cnpj = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up.p, ['999', '999', 'cli_1']);
});

test('PATCH /clientes/:id: nome vazio e ignorado e, sem outro campo, responde 400 sem UPDATE', async () => {
    banco = criarBanco({ get: () => ({ id: 'cli_1' }) });
    const r = await chamar('PATCH', '/clientes/cli_1', { nome: '' });
    assert.equal(r.status, 400);
    assert.equal(r.corpo.error, 'Nada para atualizar');
    assert.deepEqual(banco.escritas(/UPDATE/), []);
});

test('PATCH /clientes/:id: campo ausente do corpo nao entra no UPDATE (so o enviado)', async () => {
    banco = criarBanco({ get: () => ({ id: 'cli_1' }) });
    await chamar('PATCH', '/clientes/cli_1', { nome: '', cidade: 'RJ' });
    const up = banco.escritas(/^UPDATE clientes/)[0];
    assert.equal(up.sql, 'UPDATE clientes SET cidade = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up.p, ['RJ', 'cli_1']);
});

test('PATCH /clientes/:id: dados grandes demais dao 413 sem UPDATE', async () => {
    banco = criarBanco({ get: () => ({ id: 'cli_1' }) });
    const r = await chamar('PATCH', '/clientes/cli_1', { dados: { foto: 'x'.repeat(950 * 1024) } });
    assert.equal(r.status, 413);
    assert.deepEqual(banco.escritas(/UPDATE/), []);
});

test('DELETE /clientes/:id: outro tenant e 404 e nao marca nada', async () => {
    banco = criarBanco({ get: () => null });
    const r = await chamar('DELETE', '/clientes/cli_x');
    assert.equal(r.status, 404);
    assert.deepEqual(banco.chamadas, [{ via: 'dbGet', sql: 'SELECT id, nome FROM clientes WHERE id = ? AND tenant_id = ?', p: ['cli_x', 't1'] }],
        'a busca usa o tenant do token e nada mais e feito');
    assert.deepEqual(banco.escritas(/UPDATE/), []);
});

test('DELETE /clientes/:id: exclusao suave (status excluido) e auditoria com o nome', async () => {
    banco = criarBanco({ get: () => ({ id: 'cli_1', nome: 'Hotel Mar' }) });
    const r = await chamar('DELETE', '/clientes/cli_1');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo, { success: true });
    const up = banco.escritas(/^UPDATE clientes/);
    assert.equal(up.length, 1);
    assert.equal(up[0].sql, "UPDATE clientes SET status = 'excluido', updated_at = CURRENT_TIMESTAMP WHERE id = ?");
    assert.deepEqual(up[0].p, ['cli_1']);
    assert.equal(banco.escritas(/DELETE/).length, 0, 'nunca apaga a linha');
    assert.deepEqual(banco.auditorias(), [{ acao: 'excluir_cliente', entidade: 'cliente', entidadeId: 'cli_1', detalhes: { nome: 'Hotel Mar' } }]);
});

// ───────────────────────── comentarios ─────────────────────────

test('GET /comentarios: so os do tenant do token', async () => {
    banco = criarBanco({ all: () => [{ id: 'cm1' }] });
    const r = await chamar('GET', '/comentarios');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.data, [{ id: 'cm1' }]);
    assert.deepEqual(banco.chamadas[0].p, ['t1']);
    assert.match(banco.chamadas[0].sql, /^SELECT \* FROM chamado_comentarios WHERE tenant_id = \? ORDER BY created_at ASC LIMIT 10000$/);
});

test('POST /chamados/:id/comentarios: chamado de outro tenant e 404 e nao grava', async () => {
    banco = criarBanco({ get: () => null });
    const r = await chamar('POST', '/chamados/ch_x/comentarios', { texto: 'oi' });
    assert.equal(r.status, 404);
    assert.equal(r.corpo.error, 'Chamado não encontrado');
    assert.deepEqual(banco.chamadas, [{ via: 'dbGet', sql: 'SELECT id FROM chamados WHERE id = ? AND tenant_id = ?', p: ['ch_x', 't1'] }]);
});

test('POST /chamados/:id/comentarios: o autor e do token, mesmo que o corpo tente mandar outro', async () => {
    banco = criarBanco({ get: (s) => (/FROM chamados/.test(s) ? { id: 'ch_1' } : { id: 'cm_1', texto: 'Liguei' }) });
    const r = await chamar('POST', '/chamados/ch_1/comentarios', {
        id: 'cm_1', texto: 'Liguei', interno: true, autor_id: 'u_invasor', autor_nome: 'Invasor', autor_papel: 'superadmin', dados: { a: 1 },
    });
    assert.equal(r.status, 201);
    assert.deepEqual(r.corpo.data, { id: 'cm_1', texto: 'Liguei' });
    const ins = banco.escritas(/^INSERT INTO chamado_comentarios/);
    assert.equal(ins.length, 1);
    assert.deepEqual(ins[0].p, ['cm_1', 'ch_1', 'u_adm', 'Ana', 'admin', 'Liguei', 1, '{"a":1}', 't1']);
});

test('POST /chamados/:id/comentarios: sem texto, interno e dados grava vazio, 0 e null', async () => {
    banco = criarBanco({ get: () => ({ id: 'ch_1' }) });
    await chamar('POST', '/chamados/ch_1/comentarios', { id: 'cm_2' });
    assert.deepEqual(banco.escritas(/^INSERT INTO chamado_comentarios/)[0].p, ['cm_2', 'ch_1', 'u_adm', 'Ana', 'admin', '', 0, null, 't1']);
});

test('POST /chamados/:id/comentarios: id fora do padrao e 400 e dados grandes demais dao 413, ambos sem gravar', async () => {
    banco = criarBanco({ get: () => ({ id: 'ch_1' }) });
    const a = await chamar('POST', '/chamados/ch_1/comentarios', { id: 'a b', texto: 'x' });
    assert.equal(a.status, 400);
    const b = await chamar('POST', '/chamados/ch_1/comentarios', { id: 'cm_3', texto: 'x', dados: { foto: 'x'.repeat(950 * 1024) } });
    assert.equal(b.status, 413);
    assert.deepEqual(banco.escritas(/INSERT/), []);
});

// ───────────────────────── a rota nao tem mais esse SQL ─────────────────────────

test('routes/crm.js: usa o provedor, nao importa database.js e nao tem SQL de clientes nem de comentarios', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'crm.js'), 'utf8');
    assert.match(src, /require\('\.\.\/db\/provedor'\)/);
    assert.doesNotMatch(src, /require\('\.\.\/database'\)/);
    assert.match(src, /require\('\.\.\/services\/clientes\/clientesDados'\)/);
    assert.match(src, /require\('\.\.\/services\/chamados\/comentariosDados'\)/);
    const sql = src.split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).filter((l) => /FROM clientes|INTO clientes|UPDATE clientes|chamado_comentarios/.test(l));
    assert.deepEqual(sql, []);
});
