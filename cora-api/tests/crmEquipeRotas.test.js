'use strict';
// PR 4.18: as rotas de equipe/usuarios de /api/crm passam a usar services/usuarios/usuariosDados. O comportamento HTTP e o
// mesmo de antes; este arquivo prova isso com banco falso (roda sem Postgres). Senha, convite por e-mail, sessoes e
// criacao de usuario sao simulados para provar o que a rota entrega a eles. O papel exigido (requireRole) e testado
// por texto em excluirUsuario.test.js, porque aqui o middleware de papel e substituido por um que deixa passar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

let banco = null;
const historicos = [];
const convites = [];
const criacoes = [];
const revogacoes = [];
const delega = (nome) => (...a) => { if (!banco) throw new Error('banco nao definido'); return banco[nome](...a); };
stub('database', { dbGet: delega('dbGet'), dbAll: delega('dbAll'), dbRun: delega('dbRun'), close: async () => {} });
stub('middleware/authJWT', { requireRole: () => (req, res, next) => next() });
stub('services/PasswordPolicy', {
    DEFAULT_PASSWORD: 'Inicial#1',
    recordHistory: async (id, hash) => { historicos.push({ id, hash }); },
    hashPassword: async (senha) => 'hash(' + senha + ')',
});
stub('services/AccessInviteService', {
    enviarConvite: async (usuario, motivo) => { convites.push({ usuario, motivo }); return { mode: 'enviado' }; },
});
stub('services/UsuarioService', {
    criarComConvite: async (args) => {
        criacoes.push(args);
        return { usuario: { id: args.id, name: args.name, email: args.email, role: args.role, client_id: args.clientId, ativo: 1, created_at: 'c', must_change_password: 1 }, conviteEmail: 'enviado' };
    },
});
stub('services/JWTBlacklistService', {
    revokeAllForUser: async (id, motivo, por) => { revogacoes.push({ id, motivo, por }); },
});

const express = require('express');
const Provedor = require('../db/provedor');

const norm = (s) => s.replace(/\s+/g, ' ').trim();
const SQL_LIXEIRA = 'SELECT excluido_em, excluido_por FROM usuarios WHERE id = ?';
const SQL_PARA_EXCLUSAO = 'SELECT id, name, nome, email, role, password FROM usuarios WHERE id = ?';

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

/** Banco de rotas que mexem em um usuario: `alvo` e a linha encontrada, `lixeira` a marca de exclusao (ou null). */
function bancoDoUsuario({ alvo, lixeira = null, superadmins = 1, final = null, run } = {}) {
    return criarBanco({
        get: (s) => {
            if (s === SQL_LIXEIRA) return lixeira;
            if (/COUNT\(\*\) AS n FROM usuarios/.test(s)) return { n: superadmins };
            if (/WHERE LOWER\(email\)/.test(s)) return null;
            if (/must_change_password FROM usuarios WHERE id = \?$/.test(s)) return final;
            return alvo;
        },
        run,
    });
}

async function chamar(metodo, caminho, corpo, { role = 'admin', userId = 'u_adm' } = {}) {
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req, res, next) => { req.auditInfo = { userId, userName: 'Ana', role, tenantId: 't1' }; req.tenantId = 't1'; next(); });
    app.use('/api/crm', load('routes/crm'));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    try {
        const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/crm${caminho}`, {
            method: metodo, headers: { 'Content-Type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo),
        });
        return { status: r.status, corpo: await r.json() };
    } finally { await new Promise((r) => srv.close(r)); }
}

test.beforeEach(() => { historicos.length = 0; convites.length = 0; criacoes.length = 0; revogacoes.length = 0; });
test.afterEach(() => { banco = null; Provedor.restaurarBanco(); });

const USUARIOS = [
    { id: 'u1', name: 'Ana', nome: 'Ana', email: 'ana@x.com', role: 'admin', client_id: null, ativo: 1, created_at: 'c1', must_change_password: 1, excluido_em: null, excluido_por: null },
    { id: 'u2', name: null, nome: 'Beto', email: 'beto@x.com', role: 'tech', client_id: 'cli_9', ativo: 0, created_at: 'c2', must_change_password: 0, excluido_em: null, excluido_por: null },
    { id: 'u3', name: 'Caio', nome: 'Caio', email: 'caio@x.com', role: 'tech', client_id: null, ativo: 0, created_at: 'c3', must_change_password: 0, excluido_em: '2026-12-01', excluido_por: 'u1' },
    { id: 'u4', name: 'Duda', nome: 'Duda', email: 'duda@x.com', role: 'tech', client_id: null, ativo: 0, created_at: 'c4', must_change_password: 0, excluido_em: '2026-12-20', excluido_por: 'u_sumiu' },
];

// ─────────────────────────── GET /equipe ───────────────────────────
test('GET /equipe: lista so os ativos que nao estao na lixeira, sem senha', async () => {
    banco = criarBanco({ all: () => USUARIOS });
    const r = await chamar('GET', '/equipe');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.data, [{
        id: 'u1', name: 'Ana', email: 'ana@x.com', role: 'admin', clientId: null, ativo: true,
        createdAt: 'c1', pendingFirstAccess: true, excluidoEm: null,
    }]);
    assert.equal(banco.chamadas.length, 1);
    assert.match(banco.chamadas[0].sql, /^SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password, excluido_em, excluido_por FROM usuarios$/);
});

test('GET /equipe?todos=1: inclui inativos (nome cai para o campo nome) mas nao os excluidos', async () => {
    banco = criarBanco({ all: () => USUARIOS });
    const r = await chamar('GET', '/equipe?todos=1');
    assert.deepEqual(r.corpo.data.map((u) => u.id), ['u1', 'u2']);
    const beto = r.corpo.data[1];
    assert.equal(beto.name, 'Beto');
    assert.equal(beto.ativo, false);
    assert.equal(beto.clientId, 'cli_9');
    assert.equal(beto.pendingFirstAccess, false);
});

test('GET /equipe?excluidos=1: so o Super Admin ve a lixeira, mais nova primeiro, com o nome de quem excluiu', async () => {
    banco = criarBanco({ all: () => USUARIOS });
    const negado = await chamar('GET', '/equipe?excluidos=1', undefined, { role: 'admin' });
    assert.equal(negado.status, 403);
    assert.match(negado.corpo.error, /Só o Super Admin/);
    const r = await chamar('GET', '/equipe?excluidos=1', undefined, { role: 'superadmin' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.data.map((u) => [u.id, u.excluidoPor]), [['u4', 'u_sumiu'], ['u3', 'Ana']]);
    assert.equal(r.corpo.data[0].excluidoEm, '2026-12-20');
});

test('GET /equipe: banco antigo sem as colunas da lixeira ainda lista', async () => {
    let n = 0;
    banco = criarBanco({ all: (s) => { n += 1; if (/excluido_em/.test(s)) throw new Error('column "excluido_em" does not exist'); return [USUARIOS[0]]; } });
    const r = await chamar('GET', '/equipe');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.data.map((u) => u.id), ['u1']);
    assert.equal(n, 2);
});

// ─────────────────────────── POST /equipe ───────────────────────────
test('POST /equipe: valida nome, e-mail, perfil e id', async () => {
    banco = criarBanco();
    assert.equal((await chamar('POST', '/equipe', { name: '', email: 'a@x.com' })).status, 400);
    assert.equal((await chamar('POST', '/equipe', { name: 'Ana', email: 'sem-arroba' })).status, 400);
    assert.equal((await chamar('POST', '/equipe', { name: 'Ana', email: 'a@x.com', role: 'dono' })).status, 400);
    assert.equal((await chamar('POST', '/equipe', { name: 'Ana', email: 'a@x.com', id: 'a b' })).status, 400);
    assert.equal(criacoes.length, 0);
});

test('POST /equipe: so Super Admin cria Super Admin', async () => {
    banco = criarBanco();
    const r = await chamar('POST', '/equipe', { name: 'Ana', email: 'a@x.com', role: 'superadmin' }, { role: 'admin' });
    assert.equal(r.status, 403);
    assert.equal(criacoes.length, 0);
    const ok = await chamar('POST', '/equipe', { name: 'Ana', email: 'a@x.com', role: 'superadmin' }, { role: 'superadmin' });
    assert.equal(ok.status, 201);
});

test('POST /equipe: cria pelo servico de usuario, audita e devolve a senha inicial', async () => {
    banco = criarBanco();
    const r = await chamar('POST', '/equipe', { id: 'usr_novo', name: ' Ana ', email: ' ANA@X.com ', role: 'tecnico', clientId: 'cli_1' });
    assert.equal(r.status, 201);
    assert.deepEqual(criacoes, [{ name: 'Ana', email: 'ana@x.com', role: 'tech', id: 'usr_novo', tenantId: 't1', criadoPor: 'u_adm', clientId: 'cli_1' }]);
    assert.equal(r.corpo.senhaInicial, 'Inicial#1');
    assert.equal(r.corpo.data.conviteEmail, 'enviado');
    assert.equal(r.corpo.data.role, 'tech');
    assert.deepEqual(banco.auditorias(), [{ acao: 'USUARIO_CRIADO', entidade: 'usuarios', entidadeId: 'usr_novo', detalhes: { email: 'ana@x.com', role: 'tech', conviteEmail: 'enviado' } }]);
});

// ─────────────────────────── PATCH /equipe/:id ───────────────────────────
test('PATCH /equipe/:id: 404, usuario excluido e Super Admin alheio', async () => {
    banco = bancoDoUsuario({ alvo: null });
    assert.equal((await chamar('PATCH', '/equipe/x1', { name: 'N' })).status, 404);

    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' }, lixeira: { excluido_em: 'd' } });
    const ex = await chamar('PATCH', '/equipe/x1', { name: 'N' });
    assert.equal(ex.status, 409);
    assert.match(ex.corpo.error, /Restaure-o/);

    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'superadmin' } });
    const sa = await chamar('PATCH', '/equipe/x1', { name: 'N' }, { role: 'admin' });
    assert.equal(sa.status, 403);
    assert.equal(banco.escritas(/^UPDATE usuarios/).length, 0);
});

test('PATCH /equipe/:id: valida nome, e-mail, perfil e a propria conta', async () => {
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' } });
    assert.equal((await chamar('PATCH', '/equipe/x1', { name: '   ' })).status, 400);
    assert.equal((await chamar('PATCH', '/equipe/x1', { email: 'ruim' })).status, 400);
    assert.equal((await chamar('PATCH', '/equipe/x1', { role: 'dono' })).status, 400);
    const conceder = await chamar('PATCH', '/equipe/x1', { role: 'superadmin' }, { role: 'admin' });
    assert.equal(conceder.status, 403);
    banco = bancoDoUsuario({ alvo: { id: 'u_adm', role: 'admin' } });
    const propria = await chamar('PATCH', '/equipe/u_adm', { ativo: false });
    assert.equal(propria.status, 400);
    assert.match(propria.corpo.error, /própria conta/);
    assert.equal(banco.escritas(/^UPDATE usuarios/).length, 0);
});

test('PATCH /equipe/:id: e-mail de outro usuario responde 409 e consulta com o e-mail em minusculas', async () => {
    banco = criarBanco({ get: (s) => (/WHERE LOWER\(email\)/.test(s) ? { id: 'outro' } : s === SQL_LIXEIRA ? null : { id: 'x1', role: 'tech' }) });
    const r = await chamar('PATCH', '/equipe/x1', { email: ' Novo@X.com ' });
    assert.equal(r.status, 409);
    const consulta = banco.chamadas.find((c) => /WHERE LOWER\(email\)/.test(c.sql));
    assert.deepEqual(consulta.p, ['novo@x.com', 'x1']);
    assert.equal(banco.escritas(/^UPDATE usuarios/).length, 0);
});

test('PATCH /equipe/:id: grava so o que veio, na ordem, e audita os campos', async () => {
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' } });
    const r = await chamar('PATCH', '/equipe/x1', { name: ' Novo Nome ', email: 'Novo@X.com', role: 'tecnico', ativo: false, clientId: 'cli_2', password: 'nao-grava' });
    assert.equal(r.status, 200);
    const up = banco.escritas(/^UPDATE usuarios/);
    assert.equal(up.length, 1);
    assert.equal(up[0].sql, 'UPDATE usuarios SET name = ?, nome = ?, email = ?, username = ?, role = ?, ativo = ?, client_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up[0].p, ['Novo Nome', 'Novo Nome', 'novo@x.com', 'novo@x.com', 'tech', 0, 'cli_2', 'x1']);
    assert.deepEqual(banco.auditorias(), [{ acao: 'USUARIO_ALTERADO', entidade: 'usuarios', entidadeId: 'x1', detalhes: { campos: ['name', 'email', 'role', 'ativo', 'clientId'] } }]);
});

test('PATCH /equipe/:id: so ativo=true liga o usuario, e nada para alterar nao faz UPDATE', async () => {
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' } });
    await chamar('PATCH', '/equipe/x1', { ativo: true });
    const up = banco.escritas(/^UPDATE usuarios/);
    assert.equal(up[0].sql, 'UPDATE usuarios SET ativo = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up[0].p, [1, 'x1']);

    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' } });
    const vazio = await chamar('PATCH', '/equipe/x1', {});
    assert.equal(vazio.status, 200);
    assert.equal(banco.escritas(/^UPDATE usuarios/).length, 0);
    assert.equal(banco.auditorias().length, 0, 'sem alteracao nao audita');
});

// ─────────────────────────── POST /equipe/:id/reset-senha ───────────────────────────
test('reset-senha: 404, excluido, Super Admin alheio e a propria conta', async () => {
    banco = bancoDoUsuario({ alvo: null });
    assert.equal((await chamar('POST', '/equipe/x1/reset-senha')).status, 404);
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' }, lixeira: { excluido_em: 'd' } });
    const ex = await chamar('POST', '/equipe/x1/reset-senha');
    assert.equal(ex.status, 409);
    assert.match(ex.corpo.error, /Restaurar/);
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'superadmin' } });
    assert.equal((await chamar('POST', '/equipe/x1/reset-senha', undefined, { role: 'admin' })).status, 403);
    banco = bancoDoUsuario({ alvo: { id: 'u_adm', role: 'admin' } });
    assert.equal((await chamar('POST', '/equipe/u_adm/reset-senha')).status, 400);
    assert.equal(historicos.length, 0);
    assert.equal(convites.length, 0);
});

test('reset-senha: guarda a senha antiga, grava a inicial com troca obrigatoria, avisa por e-mail e audita', async () => {
    const alvo = { id: 'x1', role: 'tech', password: 'hash-antigo', name: 'Beto', nome: 'Beto', email: 'beto@x.com' };
    banco = bancoDoUsuario({ alvo });
    const r = await chamar('POST', '/equipe/x1/reset-senha');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo, { success: true, senhaInicial: 'Inicial#1', conviteEmail: 'enviado' });
    assert.deepEqual(historicos, [{ id: 'x1', hash: 'hash-antigo' }]);
    const up = banco.escritas(/^UPDATE usuarios/);
    assert.equal(up[0].sql, 'UPDATE usuarios SET password = ?, must_change_password = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up[0].p, ['hash(Inicial#1)', 'x1']);
    assert.deepEqual(convites, [{ usuario: { ...alvo, password: 'hash(Inicial#1)' }, motivo: 'reset' }]);
    assert.deepEqual(banco.auditorias(), [{ acao: 'USUARIO_SENHA_RESETADA', entidade: 'usuarios', entidadeId: 'x1', detalhes: { conviteEmail: 'enviado' } }]);
});

// ─────────────────────────── DELETE /equipe/:id (lixeira) ───────────────────────────
test('excluir: nao exclui a propria conta, nem usuario inexistente, nem o ultimo Super Admin', async () => {
    banco = bancoDoUsuario({ alvo: { id: 'u_adm', role: 'superadmin' } });
    const propria = await chamar('DELETE', '/equipe/u_adm', undefined, { role: 'superadmin' });
    assert.equal(propria.status, 400);
    assert.match(propria.corpo.error, /própria conta/);

    banco = bancoDoUsuario({ alvo: null });
    assert.equal((await chamar('DELETE', '/equipe/x1')).status, 404);

    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'superadmin' }, superadmins: 0 });
    const ultimo = await chamar('DELETE', '/equipe/x1');
    assert.equal(ultimo.status, 400);
    assert.match(ultimo.corpo.error, /último Super Admin/);
    const contagem = banco.chamadas.find((c) => /COUNT\(\*\)/.test(c.sql));
    assert.equal(contagem.sql, "SELECT COUNT(*) AS n FROM usuarios WHERE role = 'superadmin' AND ativo = 1 AND id <> ?");
    assert.deepEqual(contagem.p, ['x1']);
    assert.equal(banco.escritas(/^UPDATE usuarios/).length, 0);
    assert.equal(revogacoes.length, 0);
});

test('excluir: com outro Super Admin ativo, pode; quem nao e Super Admin nao conta na trava', async () => {
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'superadmin' }, superadmins: 1 });
    assert.equal((await chamar('DELETE', '/equipe/x1')).status, 200);
    banco = bancoDoUsuario({ alvo: { id: 'x2', role: 'tech' }, superadmins: 0 });
    assert.equal((await chamar('DELETE', '/equipe/x2')).status, 200);
    assert.equal(banco.chamadas.some((c) => /COUNT\(\*\)/.test(c.sql)), false, 'so consulta Super Admins ao excluir um Super Admin');
});

test('excluir: ja na lixeira responde 409; senao marca, derruba as sessoes e audita', async () => {
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' }, lixeira: { excluido_em: 'd' } });
    assert.equal((await chamar('DELETE', '/equipe/x1')).status, 409);
    assert.equal(revogacoes.length, 0);

    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech', name: 'Beto', nome: 'Beto', email: 'beto@x.com' } });
    const r = await chamar('DELETE', '/equipe/x1');
    assert.deepEqual(r.corpo, { success: true, lixeira: true });
    const up = banco.escritas(/^UPDATE usuarios/);
    assert.equal(up[0].sql, 'UPDATE usuarios SET ativo = 0, excluido_em = CURRENT_TIMESTAMP, excluido_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up[0].p, ['u_adm', 'x1']);
    assert.deepEqual(revogacoes, [{ id: 'x1', motivo: 'user_deleted', por: 'u_adm' }]);
    assert.deepEqual(banco.auditorias(), [{ acao: 'USUARIO_EXCLUIDO', entidade: 'usuarios', entidadeId: 'x1', detalhes: { email: 'beto@x.com', nome: 'Beto', role: 'tech' } }]);
});

// ─────────────────────────── POST /equipe/:id/restaurar ───────────────────────────
test('restaurar: 404 e usuario que nao esta na lixeira', async () => {
    banco = bancoDoUsuario({ alvo: null });
    assert.equal((await chamar('POST', '/equipe/x1/restaurar')).status, 404);
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' }, lixeira: null });
    const r = await chamar('POST', '/equipe/x1/restaurar');
    assert.equal(r.status, 409);
    assert.equal(historicos.length, 0);
    assert.equal(banco.escritas(/^UPDATE usuarios/).length, 0);
});

test('restaurar: volta ativo, com senha inicial e troca obrigatoria, e devolve o usuario sem senha', async () => {
    const alvo = { id: 'x1', role: 'tech', password: 'hash-antigo', name: 'Beto', nome: 'Beto', email: 'beto@x.com' };
    const final = { id: 'x1', name: 'Beto', nome: 'Beto', email: 'beto@x.com', role: 'tech', client_id: null, ativo: 1, created_at: 'c', must_change_password: 1 };
    banco = bancoDoUsuario({ alvo, lixeira: { excluido_em: 'd' }, final });
    const r = await chamar('POST', '/equipe/x1/restaurar');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.data.id, 'x1');
    assert.equal(r.corpo.data.pendingFirstAccess, true);
    assert.equal(r.corpo.data.ativo, true);
    assert.equal(r.corpo.conviteEmail, 'enviado');
    assert.equal('password' in r.corpo.data, false);
    assert.deepEqual(historicos, [{ id: 'x1', hash: 'hash-antigo' }]);
    const up = banco.escritas(/^UPDATE usuarios/);
    assert.match(up[0].sql, /^UPDATE usuarios SET ativo = 1, excluido_em = NULL, excluido_por = NULL, password = \?, must_change_password = 1, updated_at = CURRENT_TIMESTAMP WHERE id = \?$/);
    assert.deepEqual(up[0].p, ['hash(Inicial#1)', 'x1']);
    assert.deepEqual(convites, [{ usuario: { ...alvo, password: 'hash(Inicial#1)' }, motivo: 'restaurado' }]);
    assert.deepEqual(banco.auditorias(), [{ acao: 'USUARIO_RESTAURADO', entidade: 'usuarios', entidadeId: 'x1', detalhes: { email: 'beto@x.com', conviteEmail: 'enviado' } }]);
});

// ─────────────────────────── DELETE /equipe/:id/definitivo ───────────────────────────
test('apagar de vez: mesmas travas da exclusao e so quem ja esta na lixeira', async () => {
    banco = bancoDoUsuario({ alvo: { id: 'u_adm', role: 'superadmin' } });
    assert.equal((await chamar('DELETE', '/equipe/u_adm/definitivo')).status, 400);
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'superadmin' }, superadmins: 0, lixeira: { excluido_em: 'd' } });
    assert.equal((await chamar('DELETE', '/equipe/x1/definitivo')).status, 400);
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech' }, lixeira: null });
    const fora = await chamar('DELETE', '/equipe/x1/definitivo');
    assert.equal(fora.status, 409);
    assert.match(fora.corpo.error, /Mova o usuário/);
    assert.equal(banco.escritas(/DELETE FROM/).length, 0);
    assert.equal(revogacoes.length, 0);
});

test('apagar de vez: derruba sessoes, limpa historico e vinculos, apaga o usuario e audita', async () => {
    banco = bancoDoUsuario({ alvo: { id: 'x1', role: 'tech', name: 'Beto', nome: 'Beto', email: 'beto@x.com' }, lixeira: { excluido_em: 'd' } });
    const r = await chamar('DELETE', '/equipe/x1/definitivo');
    assert.deepEqual(r.corpo, { success: true });
    assert.deepEqual(banco.escritas(/DELETE FROM/).map((c) => [c.sql, c.p]), [
        ['DELETE FROM password_history WHERE usuario_id = ?', ['x1']],
        ['DELETE FROM tenant_users WHERE usuario_id = ?', ['x1']],
        ['DELETE FROM usuarios WHERE id = ?', ['x1']],
    ]);
    assert.deepEqual(revogacoes, [{ id: 'x1', motivo: 'user_purged', por: 'u_adm' }]);
    assert.deepEqual(banco.auditorias(), [{ acao: 'USUARIO_EXCLUIDO_DEFINITIVO', entidade: 'usuarios', entidadeId: 'x1', detalhes: { email: 'beto@x.com', nome: 'Beto', role: 'tech' } }]);
});

test('apagar de vez: tabela auxiliar inexistente nao impede; registros vinculados viram 409', async () => {
    banco = bancoDoUsuario({
        alvo: { id: 'x1', role: 'tech' }, lixeira: { excluido_em: 'd' },
        run: (s) => { if (/FROM password_history/.test(s)) throw new Error('relation "password_history" does not exist'); return { changes: 1 }; },
    });
    assert.equal((await chamar('DELETE', '/equipe/x1/definitivo')).status, 200);

    banco = bancoDoUsuario({
        alvo: { id: 'x1', role: 'tech' }, lixeira: { excluido_em: 'd' },
        run: (s) => { if (/^DELETE FROM usuarios/.test(s)) { const e = new Error('violates foreign key'); e.code = '23503'; throw e; } return { changes: 1 }; },
    });
    const r = await chamar('DELETE', '/equipe/x1/definitivo');
    assert.equal(r.status, 409);
    assert.match(r.corpo.error, /registros vinculados/);
    assert.equal(banco.auditorias().length, 0, 'se nao apagou, nao audita');
});

// ─────────────────────────── texto do fonte ───────────────────────────
test('routes/crm.js nao tem mais SQL de usuarios nem consulta direta (dbGet/dbAll)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'crm.js'), 'utf8');
    assert.ok(!/FROM usuarios|UPDATE usuarios|INTO usuarios/i.test(src), 'sobrou SQL de usuarios na rota');
    assert.ok(!/\bdbGet\(|\bdbAll\(/.test(src), 'sobrou dbGet/dbAll na rota');
    for (const f of ['listar(db)', 'resumo(db, id)', 'emailEmUso(db, em, id)', 'atualizar(db, id, alteracoes)', 'paraReset(db, id)',
        'definirSenhaInicial(db, id, hash)', 'moverParaLixeira(db, alvo.id, req.auditInfo.userId)', 'restaurar(db, id, hash)',
        'publicoPorId(db, id)', 'apagarDefinitivo(db, alvo.id)', 'outrosSuperAdminsAtivos(db, id)']) {
        assert.ok(src.includes('UsuariosDados.' + f), 'a rota nao chama UsuariosDados.' + f);
    }
});
