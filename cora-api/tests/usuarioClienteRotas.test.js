'use strict';
// Rotas de /api/crm ligadas ao vinculo usuario <-> cliente (services/usuarios/usuarioCliente): quem chama o que, em que ordem
// e o que a resposta entrega. A regra em si (e o banco de verdade) esta em usuarioClientePg.test.js; aqui o servico e espiao.
const test = require('node:test');
const assert = require('node:assert/strict');
const { stub, load } = require('./_stubs');

let banco = null;
const chamadas = [];
const delega = (nome) => (...a) => { if (!banco) throw new Error('banco nao definido'); return banco[nome](...a); };
stub('database', { dbGet: delega('dbGet'), dbAll: delega('dbAll'), dbRun: delega('dbRun'), close: async () => {} });
stub('middleware/authJWT', { requireRole: () => (req, res, next) => next() });
stub('services/PasswordPolicy', { DEFAULT_PASSWORD: 'Inicial#1', recordHistory: async () => {}, hashPassword: async (s) => 'hash(' + s + ')' });
stub('services/AccessInviteService', { enviarConvite: async () => ({ mode: 'enviado' }) });
stub('services/JWTBlacklistService', { revokeAllForUser: async () => {} });
const criarComConvite = async (args) => {
    chamadas.push(['criarComConvite', args]);
    return { usuario: { id: args.id, name: args.name, email: args.email, role: args.role, client_id: args.clientId, ativo: 1, created_at: 'c', must_change_password: 1 }, conviteEmail: 'enviado' };
};
stub('services/UsuarioService', { criarComConvite });
let planoRetorno = null;
let planejarErro = null;
stub('services/usuarios/usuarioCliente', {
    criarComCliente: async (db, p) => {
        chamadas.push(['criarComCliente', p]);
        const criado = await p.criarUsuario({ name: p.usuario.name, email: p.usuario.email, role: 'cliente', id: p.usuario.id, tenantId: p.tenantId, criadoPor: p.criadoPor, clientId: 'cli_novo' });
        return { ...criado, cliente: { id: 'cli_novo', nome: 'Padaria Teste' } };
    },
    fotoDoUsuario: async (db, id) => { chamadas.push(['foto', id]); return { id, role: 'cliente', client_id: 'cli_9', name: 'Antigo', email: 'antigo@x.com' }; },
    sincronizarDoUsuario: async (db, tenantId, antes, alt) => { chamadas.push(['sincronizarDoUsuario', tenantId, antes, alt]); return { sentido: 'usuario->cliente', clienteId: 'cli_9', usuarioId: antes.id, campos: ['email'] }; },
    planejarDoCliente: async (db, tenantId, id, corpo) => { chamadas.push(['planejarDoCliente', tenantId, id, corpo]); if (planejarErro) throw planejarErro; return planoRetorno; },
    aplicarDoCliente: async (db, plano) => { chamadas.push(['aplicarDoCliente', plano]); return plano ? { sentido: 'cliente->usuario', clienteId: plano.clienteId, usuarioId: plano.usuarioId, campos: plano.campos } : null; },
});
let portalRetorno = { portal: 'nao_se_aplica' };
let portalErro = null;
stub('services/usuarios/usuarioPortal', {
    garantirParaUsuario: async (db, p) => { chamadas.push(['portal', p]); if (portalErro) throw portalErro; return portalRetorno; },
});

const express = require('express');
const Provedor = require('../db/provedor');

function criarBanco(get) {
    const b = { sql: [] };
    b.dbGet = async (sql, p = []) => { const s = sql.replace(/\s+/g, ' ').trim(); b.sql.push(s); return get(s, p); };
    b.dbAll = async () => [];
    b.dbRun = async (sql, p = []) => { const s = sql.replace(/\s+/g, ' ').trim(); b.sql.push(s); chamadas.push(['dbRun', s]); return { changes: 1 }; };
    b.auditorias = () => b.sql.filter((s) => /INSERT INTO logs_auditoria/.test(s));
    return b;
}
const bancoPadrao = () => criarBanco((s) => {
    if (/excluido_em, excluido_por FROM usuarios/.test(s)) return null;
    if (/WHERE LOWER\(email\)/.test(s)) return null;
    if (/FROM usuarios WHERE id = \?$/.test(s)) return { id: 'u9', role: 'cliente' };
    return { id: 'cli_9', nome: 'Cliente Nove' };
});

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
const nomes = () => chamadas.map((c) => c[0]);

test.beforeEach(() => { chamadas.length = 0; planoRetorno = null; planejarErro = null; portalRetorno = { portal: 'nao_se_aplica' }; portalErro = null; banco = bancoPadrao(); });
test.afterEach(() => { banco = null; Provedor.restaurarBanco(); });

const NOVO = { id: 'u_novo', name: 'Rebeca', email: 'rebeca@x.com', role: 'cliente', cliente: { nome: 'Padaria Teste', cnpj_cpf: '11.222.333/0001-81' } };

test('POST /equipe com cliente: cadastra os dois juntos, devolve o cliente e audita os dois', async () => {
    const r = await chamar('POST', '/equipe', NOVO);
    assert.equal(r.status, 201);
    assert.deepEqual(r.corpo.data.cliente, { id: 'cli_novo', nome: 'Padaria Teste' });
    assert.equal(r.corpo.data.clientId, 'cli_novo');
    const [nome, p] = chamadas.find((c) => c[0] === 'criarComCliente');
    assert.equal(nome, 'criarComCliente');
    assert.deepEqual(p.usuario, { name: 'Rebeca', email: 'rebeca@x.com', role: 'cliente', id: 'u_novo' });
    assert.equal(p.cliente.nome, 'Padaria Teste');
    assert.equal(p.tenantId, 't1');
    assert.equal(p.criadoPor, 'u_adm');
    assert.equal(typeof p.novoId(), 'string');
    assert.match(p.novoId(), /^cli_/);
    assert.equal(chamadas.filter((c) => c[0] === 'criarComConvite').length, 1, 'o convite sai pelo mesmo UsuarioService');
    const aud = banco.sql.filter((s) => /logs_auditoria/.test(s));
    assert.equal(aud.length, 2);
});

test('POST /equipe sem cliente continua igual: so cria o usuario, com o cliente escolhido', async () => {
    const r = await chamar('POST', '/equipe', { id: 'u_n2', name: 'Caio', email: 'caio@x.com', role: 'cliente', clientId: 'cli_9' });
    assert.equal(r.status, 201);
    assert.equal(r.corpo.data.cliente, undefined);
    assert.ok(!nomes().includes('criarComCliente'));
    assert.equal(chamadas.find((c) => c[0] === 'criarComConvite')[1].clientId, 'cli_9');
});

test('POST /equipe: escolher cliente existente e cadastrar um novo ao mesmo tempo e 400', async () => {
    const r = await chamar('POST', '/equipe', { ...NOVO, clientId: 'cli_9' });
    assert.equal(r.status, 400);
    assert.deepEqual(nomes().filter((n) => n !== 'dbRun'), []);
});

test('PATCH /equipe/:id: le o usuario antes de gravar e sincroniza o cliente depois, com auditoria', async () => {
    const r = await chamar('PATCH', '/equipe/u9', { email: 'novo@x.com' });
    assert.equal(r.status, 200);
    const ordem = nomes();
    assert.ok(ordem.indexOf('foto') < ordem.findIndex((n, i) => n === 'dbRun' && /UPDATE usuarios/.test(chamadas[i][1])), 'a foto vem antes do UPDATE');
    assert.ok(ordem.indexOf('sincronizarDoUsuario') > ordem.findIndex((n, i) => n === 'dbRun' && /UPDATE usuarios/.test(chamadas[i][1])), 'a sincronia vem depois do UPDATE');
    const [, tenantId, antes, alt] = chamadas.find((c) => c[0] === 'sincronizarDoUsuario');
    assert.equal(tenantId, 't1');
    assert.equal(antes.email, 'antigo@x.com');
    assert.equal(alt.email, 'novo@x.com');
    assert.ok(banco.sql.some((s) => /INSERT INTO logs_auditoria/.test(s)));
});

test('PATCH /clientes/:id: planeja antes de gravar, aplica depois e audita a sincronia', async () => {
    planoRetorno = { usuarioId: 'u9', clienteId: 'cli_9', alteracoes: { email: 'n@x.com' }, campos: ['email'] };
    const r = await chamar('PATCH', '/clientes/cli_9', { email: 'n@x.com' });
    assert.equal(r.status, 200);
    const ordem = nomes();
    const iUpdate = ordem.findIndex((n, i) => n === 'dbRun' && /UPDATE clientes/.test(chamadas[i][1]));
    assert.ok(iUpdate > ordem.indexOf('planejarDoCliente'), 'planeja antes do UPDATE');
    assert.ok(iUpdate < ordem.indexOf('aplicarDoCliente'), 'aplica depois do UPDATE');
    assert.deepEqual(chamadas.find((c) => c[0] === 'planejarDoCliente').slice(1, 3), ['t1', 'cli_9']);
    assert.deepEqual(chamadas.find((c) => c[0] === 'aplicarDoCliente')[1], planoRetorno);
    assert.equal(banco.sql.filter((s) => /INSERT INTO logs_auditoria/.test(s)).length, 1);
});

test('PATCH /clientes/:id: e-mail de outro usuario (409 do plano) recusa antes de gravar o cliente', async () => {
    planejarErro = Object.assign(new Error('Este e-mail já é de outro usuário'), { status: 409, code: 'EMAIL_EM_USO' });
    const r = await chamar('PATCH', '/clientes/cli_9', { email: 'ocupado@x.com' });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.code, 'EMAIL_EM_USO');
    assert.ok(!chamadas.some((c) => c[0] === 'dbRun' && /UPDATE clientes/.test(c[1])), 'o cliente nao foi gravado');
    assert.ok(!nomes().includes('aplicarDoCliente'));
});

// ---------- acesso ao Portal do Cliente ----------

test('POST /equipe com cliente novo: pede o acesso ao portal para o usuario e o cliente recem-ligados e devolve o resultado', async () => {
    portalRetorno = { portal: 'criado', emailEnviado: true };
    const r = await chamar('POST', '/equipe', NOVO);
    assert.equal(r.status, 201);
    const [, p] = chamadas.find((c) => c[0] === 'portal');
    assert.equal(p.usuario.email, 'rebeca@x.com');
    assert.equal(p.usuario.role, 'cliente');
    assert.equal(p.clienteId, 'cli_novo');
    assert.equal(r.corpo.data.portal, 'criado');
    assert.equal(r.corpo.data.portalEmailEnviado, true);
    assert.ok(nomes().indexOf('portal') > nomes().indexOf('criarComConvite'), 'o portal vem depois do usuario criado');
});

test('POST /equipe com cliente existente: o portal e pedido para o cliente escolhido', async () => {
    portalRetorno = { portal: 'convite_reenviado', emailEnviado: false };
    const r = await chamar('POST', '/equipe', { id: 'u_n3', name: 'Caio', email: 'caio@x.com', role: 'cliente', clientId: 'cli_9' });
    assert.equal(r.status, 201);
    assert.equal(chamadas.find((c) => c[0] === 'portal')[1].clienteId, 'cli_9');
    assert.equal(r.corpo.data.portal, 'convite_reenviado');
    assert.equal(r.corpo.data.portalEmailEnviado, false);
});

test('POST /equipe: se o portal falhar o usuario continua criado e a resposta avisa', async () => {
    portalErro = new Error('banco fora');
    const r = await chamar('POST', '/equipe', NOVO);
    assert.equal(r.status, 201);
    assert.equal(r.corpo.data.portal, 'falhou');
    assert.equal(r.corpo.data.portalEmailEnviado, false);
    assert.equal(r.corpo.data.clientId, 'cli_novo');
});

test('POST /equipe de outro perfil: a resposta nao ganha campos de portal', async () => {
    const r = await chamar('POST', '/equipe', { id: 'u_adm2', name: 'Bia', email: 'bia@x.com', role: 'admin' });
    assert.equal(r.status, 201);
    assert.equal(r.corpo.data.portal, undefined);
    assert.equal(r.corpo.data.portalEmailEnviado, undefined);
});
