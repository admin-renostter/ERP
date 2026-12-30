'use strict';
// PR 4.20 (Fase 4): routes/nfse.js e routes/mensagens.js perdem o SQL.
//  - Nfse.cobrancaDoTenant: a busca da cobranca (404 para cobranca de outro tenant);
//  - Mensagens.autorizacaoDoCliente / registrarAutorizacao: o aceite de WhatsApp do cliente (LGPD).
// SQL e ordem dos parametros sao os mesmos que as rotas tinham.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

// database.js direto: trancado (as rotas e os servicos recebem o banco pelo provedor).
const acessosDiretos = [];
const trancado = (nome) => async () => { acessosDiretos.push(nome); throw new Error('database.js acessado direto: ' + nome); };
stub('database', { dbGet: trancado('dbGet'), dbAll: trancado('dbAll'), dbRun: trancado('dbRun'), close: async () => {}, driver: 'postgres' });
stub('middleware/authJWT', new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : () => (req, res, next) => next()) }));

const Nfse = load('services/financeiro/nfse');
const Mensagens = load('services/mensagens');
const Provedor = require('../db/provedor');

const SQL_COBRANCA = "SELECT id FROM cobrancas WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?";
const SQL_AUT = "SELECT id, nome, celular, telefone, whatsapp_autorizado, whatsapp_autorizado_em, whatsapp_autorizado_por FROM clientes WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?";
const SQL_UPD = 'UPDATE clientes SET whatsapp_autorizado = ?, whatsapp_autorizado_em = CURRENT_TIMESTAMP, whatsapp_autorizado_por = ? WHERE id = ?';

/** Banco falso: anota {via, sql, params} e devolve o que `responde(sql, params, via)` mandar. */
function bancoFalso(responde = () => null) {
    const chamadas = [];
    const anota = (via) => async (sql, params) => {
        const limpo = String(sql).replace(/\s+/g, ' ').trim();
        chamadas.push({ via, sql: limpo, params });
        return responde(limpo, params, via);
    };
    return { chamadas, dbGet: anota('dbGet'), dbAll: anota('dbAll'), dbRun: anota('dbRun'), close: async () => {}, driver: 'postgres' };
}
afterEach(() => { Provedor.restaurarBanco(); acessosDiretos.length = 0; });

// ---------- servicos ----------
test('Nfse.cobrancaDoTenant: so o id, so do tenant', async () => {
    const db = bancoFalso(() => ({ id: 'cob_1' }));
    const r = await Nfse.cobrancaDoTenant(db, 'tnt_a', 'cob_1');
    assert.deepEqual(r, { id: 'cob_1' });
    assert.deepEqual(db.chamadas, [{ via: 'dbGet', sql: SQL_COBRANCA, params: ['cob_1', 'tnt_a'] }]);
});

test('Mensagens.autorizacaoDoCliente: monta a resposta e confere o tenant', async () => {
    const db = bancoFalso(() => ({ id: 'cli_1', nome: 'Ana', celular: '11999998888', telefone: null,
        whatsapp_autorizado: 1, whatsapp_autorizado_em: '2026-12-01', whatsapp_autorizado_por: 'Maria (balcao)' }));
    const r = await Mensagens.autorizacaoDoCliente(db, 'tnt_a', 'cli_1');
    assert.deepEqual(r, { cliente_id: 'cli_1', autorizado: true, em: '2026-12-01', por: 'Maria (balcao)', telefone_valido: true });
    assert.deepEqual(db.chamadas, [{ via: 'dbGet', sql: SQL_AUT, params: ['cli_1', 'tnt_a'] }]);
});

test('Mensagens.autorizacaoDoCliente: so "1" autoriza; sem aceite fica falso', async () => {
    for (const [valor, esperado] of [[1, true], ['1', true], [0, false], [null, false], [2, false]]) {
        const db = bancoFalso(() => ({ id: 'c', celular: '11999998888', whatsapp_autorizado: valor }));
        assert.equal((await Mensagens.autorizacaoDoCliente(db, 't', 'c')).autorizado, esperado, `valor=${valor}`);
    }
});

test('Mensagens.autorizacaoDoCliente: o celular vale mais que o telefone, e telefone invalido nao conta', async () => {
    const com = (celular, telefone) => Mensagens.autorizacaoDoCliente(bancoFalso(() => ({ id: 'c', celular, telefone, whatsapp_autorizado: 0 })), 't', 'c');
    assert.equal((await com('11999998888', '123')).telefone_valido, true, 'celular valido, telefone lixo');
    assert.equal((await com(null, '11999998888')).telefone_valido, true, 'sem celular usa o telefone');
    assert.equal((await com('', '11999998888')).telefone_valido, true, 'celular vazio usa o telefone');
    assert.equal((await com('123', '11999998888')).telefone_valido, false, 'celular preenchido e invalido: nao cai no telefone');
    assert.equal((await com(null, null)).telefone_valido, false);
});

test('Mensagens.autorizacaoDoCliente: cliente de outro tenant ou inexistente vira 404', async () => {
    const db = bancoFalso(() => null);
    await assert.rejects(() => Mensagens.autorizacaoDoCliente(db, 'tnt_a', 'cli_x'), (e) => e.status === 404 && e.message === 'Cliente não encontrado.');
});

test('Mensagens.registrarAutorizacao: grava 1 ou 0, quem e o id, nessa ordem', async () => {
    for (const [autorizado, bit] of [[true, 1], [false, 0], [1, 1], [0, 0], [undefined, 0]]) {
        const db = bancoFalso();
        await Mensagens.registrarAutorizacao(db, 'cli_1', autorizado, 'Maria (balcao)');
        assert.deepEqual(db.chamadas, [{ via: 'dbRun', sql: SQL_UPD, params: [bit, 'Maria (balcao)', 'cli_1'] }], `autorizado=${autorizado}`);
    }
});

// ---------- rotas por HTTP ----------
let srv, base, auditInfo;
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.auditInfo = auditInfo; next(); });
    app.use('/api/financeiro/nfse', load('routes/nfse'));
    app.use('/api/mensagens', load('routes/mensagens'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));
const quem = () => { auditInfo = { userId: 'u1', userName: 'Maria', tenantId: 'tnt_a' }; };
const chama = async (metodo, url, corpo) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    return { status: r.status, corpo: await r.json() };
};

test('nfse: emitir uma cobranca de outro tenant da 404 e nao chega a emitir', async () => {
    quem();
    const db = bancoFalso(() => null);
    Provedor.definirBanco(db);
    const original = Nfse.emitir;
    let emitiu = 0;
    Nfse.emitir = async () => { emitiu++; return {}; };
    try {
        const r = await chama('POST', '/api/financeiro/nfse/cobranca/cob_x/emitir');
        assert.equal(r.status, 404);
        assert.equal(r.corpo.error, 'Cobrança não encontrada.');
    } finally { Nfse.emitir = original; }
    assert.equal(emitiu, 0);
    assert.deepEqual(db.chamadas, [{ via: 'dbGet', sql: SQL_COBRANCA, params: ['cob_x', 'tnt_a'] }]);
    assert.deepEqual(acessosDiretos, []);
});

test('nfse: cobranca do tenant e emitida com o id achado e o usuario da sessao', async () => {
    quem();
    // o id achado no banco e diferente do da URL de proposito: a nota sai pela cobranca ACHADA
    const db = bancoFalso(() => ({ id: 'cob_1_achada' }));
    Provedor.definirBanco(db);
    const original = Nfse.emitir;
    const chamadas = [];
    Nfse.emitir = async (banco, id, opcoes) => { chamadas.push({ banco, id, opcoes }); return { nota: 'nf_1', status: 'SCHEDULED' }; };
    try {
        const r = await chama('POST', '/api/financeiro/nfse/cobranca/cob_1/emitir');
        assert.equal(r.status, 200);
        assert.deepEqual(r.corpo.data, { nota: 'nf_1', status: 'SCHEDULED' });
    } finally { Nfse.emitir = original; }
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].id, 'cob_1_achada');
    assert.deepEqual(chamadas[0].opcoes, { usuario: auditInfo });
    assert.equal(chamadas[0].banco, require('../db/provedor'), 'a rota precisa passar o banco do provedor ao servico');
    assert.deepEqual(acessosDiretos, []);
});

test('mensagens: GET da autorizacao devolve o aceite do cliente do tenant', async () => {
    quem();
    const db = bancoFalso(() => ({ id: 'cli_1', celular: '11999998888', whatsapp_autorizado: 1, whatsapp_autorizado_em: 'ontem', whatsapp_autorizado_por: 'Maria (balcao)' }));
    Provedor.definirBanco(db);
    const r = await chama('GET', '/api/mensagens/clientes/cli_1/whatsapp');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.data, { cliente_id: 'cli_1', autorizado: true, em: 'ontem', por: 'Maria (balcao)', telefone_valido: true });
    assert.deepEqual(db.chamadas.map((c) => [c.via, c.sql, c.params]), [['dbGet', SQL_AUT, ['cli_1', 'tnt_a']]]);
    assert.deepEqual(acessosDiretos, []);
});

test('mensagens: PATCH de cliente de outro tenant da 404 e NAO grava nada (LGPD)', async () => {
    quem();
    const db = bancoFalso(() => null);
    Provedor.definirBanco(db);
    const r = await chama('PATCH', '/api/mensagens/clientes/cli_x/whatsapp', { autorizado: true });
    assert.equal(r.status, 404);
    assert.equal(r.corpo.error, 'Cliente não encontrado.');
    assert.equal(db.chamadas.filter((c) => c.via === 'dbRun').length, 0, 'nenhum UPDATE pode sair');
    assert.deepEqual(acessosDiretos, []);
});

test('mensagens: PATCH confere o tenant, grava o aceite com quem e a origem e devolve o estado novo', async () => {
    quem();
    let lidas = 0;
    const db = bancoFalso((sql, params, via) => (via === 'dbGet'
        ? { id: 'cli_1', celular: '11999998888', whatsapp_autorizado: ++lidas > 1 ? 1 : 0, whatsapp_autorizado_em: 'agora', whatsapp_autorizado_por: 'x' }
        : { changes: 1 }));
    Provedor.definirBanco(db);
    const r = await chama('PATCH', '/api/mensagens/clientes/cli_1/whatsapp', { autorizado: true, origem: 'pediu por telefone' });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.data.autorizado, true, 'a resposta e a leitura DEPOIS do UPDATE');
    assert.deepEqual(db.chamadas.map((c) => [c.via, c.sql]), [['dbGet', SQL_AUT], ['dbRun', SQL_UPD], ['dbGet', SQL_AUT]]);
    assert.deepEqual(db.chamadas[1].params, [1, 'Maria (pediu por telefone)', 'cli_1']);
    assert.deepEqual(db.chamadas[0].params, ['cli_1', 'tnt_a']);
    assert.deepEqual(acessosDiretos, []);
});

test('mensagens: PATCH sem origem usa o texto padrao, corta a origem em 80 e revoga com autorizado=false', async () => {
    quem();
    const db = bancoFalso((sql, params, via) => (via === 'dbGet' ? { id: 'c', celular: '11999998888', whatsapp_autorizado: 0 } : {}));
    Provedor.definirBanco(db);
    await chama('PATCH', '/api/mensagens/clientes/cli_1/whatsapp', { autorizado: false });
    const upd1 = db.chamadas.find((c) => c.via === 'dbRun');
    assert.deepEqual(upd1.params, [0, 'Maria (informado pelo cliente à equipe)', 'cli_1']);

    const db2 = bancoFalso((sql, params, via) => (via === 'dbGet' ? { id: 'c', celular: '11999998888', whatsapp_autorizado: 0 } : {}));
    Provedor.definirBanco(db2);
    await chama('PATCH', '/api/mensagens/clientes/cli_1/whatsapp', { autorizado: true, origem: 'a'.repeat(200) });
    const upd2 = db2.chamadas.find((c) => c.via === 'dbRun');
    assert.equal(upd2.params[1], `Maria (${'a'.repeat(80)})`);
});

test('mensagens: sem nome na sessao, o aceite fica no nome do id ou de "equipe"', async () => {
    const roda = async (info) => {
        auditInfo = info;
        const db = bancoFalso((sql, params, via) => (via === 'dbGet' ? { id: 'c', celular: '11999998888', whatsapp_autorizado: 0 } : {}));
        Provedor.definirBanco(db);
        await chama('PATCH', '/api/mensagens/clientes/cli_1/whatsapp', { autorizado: true });
        return db.chamadas.find((c) => c.via === 'dbRun').params[1];
    };
    assert.equal(await roda({ userId: 'u9', tenantId: 'tnt_a' }), 'u9 (informado pelo cliente à equipe)');
    assert.equal(await roda({ tenantId: 'tnt_a' }), 'equipe (informado pelo cliente à equipe)');
});

// ---------- fonte ----------
for (const nome of ['nfse', 'mensagens']) {
    test(`routes/${nome}.js: sem SQL e sem database.js`, () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'routes', nome + '.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        assert.ok(!/\b(SELECT|INSERT|UPDATE|DELETE)\b/.test(src), 'ainda tem SQL na rota');
        assert.ok(!/\bdb\.db(Get|All|Run)\(|\bdb(Get|All|Run)\(/.test(src), 'ainda chama dbGet/dbAll/dbRun na rota');
        assert.ok(!/require\(\s*['"][./]*database(\.js)?['"]\s*\)/.test(src), 'ainda importa database.js');
        assert.ok(/require\(\s*['"]\.\.\/db\/provedor['"]\s*\)/.test(src), 'nao usa o db/provedor');
    });
}
