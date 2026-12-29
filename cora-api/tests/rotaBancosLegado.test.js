'use strict';
// PR 4.25: o bloco dos bancos de routes/legado/cobrancas.js (bancos_referencia e bancos_cadastrados, mais a tela antiga
// de configuracoes) sai do SQL para services/pagamentos/bancosDados.js, e os dois require('../../database') viram o `db`
// montado com as funcoes que o server.js injeta. Aqui: (1) o servico com banco falso confere SQL e ordem dos parametros;
// (2) a rota, com o database.js trancado, confere o que chega ao banco e o que volta para o navegador.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const chamadas = [];
const resp = { get: null, all: [], run: { lastID: 42, changes: 1 }, falha: null };
const registra = (tipo) => async (sql, params) => {
    chamadas.push({ tipo, sql: norm(sql), params });
    if (resp.falha) throw new Error(resp.falha);
    return tipo === 'get' ? resp.get : tipo === 'all' ? resp.all : resp.run;
};
const bancoFalso = () => ({ dbGet: registra('get'), dbAll: registra('all'), dbRun: registra('run') });
const trancado = async () => { throw new Error('database.js foi chamado direto'); };

stub('database', { dbGet: trancado, dbAll: trancado, dbRun: trancado });
const recebidos = { cobranca: [], gateways: [] };
stub('services/contratos/cobranca', { clienteParaCobranca: async (banco, id) => { recebidos.cobranca.push(banco); return { nome: 'Cliente ' + id }; } });
stub('services/pagamentos/gateways', { configAsaas: async (banco) => { recebidos.gateways.push(banco); return { client_secret_encrypted: 'guardado' }; } });

const Bancos = require('../services/pagamentos/bancosDados');

beforeEach(() => {
    chamadas.length = 0;
    recebidos.cobranca.length = 0;
    recebidos.gateways.length = 0;
    resp.get = null;
    resp.all = [];
    resp.run = { lastID: 42, changes: 1 };
    resp.falha = null;
});

/* ── 1. Servico: SQL e parametros ── */

test('servico: buscarReferencia procura por nome, codigo de compensacao ou ISPB, no maximo 20', async () => {
    await Bancos.buscarReferencia(bancoFalso(), 'ita');
    assert.equal(chamadas[0].sql, 'SELECT * FROM bancos_referencia WHERE nome_reduzido LIKE ? OR codigo_comp LIKE ? OR ispb LIKE ? LIMIT 20');
    assert.deepEqual(chamadas[0].params, ['%ita%', '%ita%', '%ita%']);
});

test('servico: listarCadastrados traz o principal primeiro e listarComProvedor o nome do provedor', async () => {
    await Bancos.listarCadastrados(bancoFalso());
    assert.equal(chamadas[0].sql, 'SELECT b.*, r.nome_reduzido as banco_nome_ref, r.codigo_comp as ref_comp FROM bancos_cadastrados b LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id ORDER BY b.is_primary DESC, b.created_at DESC');
    await Bancos.listarComProvedor(bancoFalso());
    assert.equal(chamadas[1].sql, 'SELECT b.*, r.nome_reduzido as provider_name FROM bancos_cadastrados b LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id');
});

const DADOS = {
    id: 7, bancoReferenciaId: 3, nomeExibicao: 'Cora', ambiente: 'prod', baseUrl: 'https://x', clientId: 'cid',
    certPath: 'c.pem', keyPath: 'k.key', webhookUrl: 'https://w', ativo: 1,
    clientSecretCriptografado: 'ENC-C', webhookSecretCriptografado: 'ENC-W',
};

test('servico: atualizarCadastrado so mexe nos segredos que vieram da tela', async () => {
    const db = bancoFalso();
    await Bancos.atualizarCadastrado(db, { ...DADOS, trocaClientSecret: true, trocaWebhookSecret: true });
    assert.match(chamadas[0].sql, /^UPDATE bancos_cadastrados SET banco_referencia_id = \?, nome_exibicao = \?, ambiente = \?, base_url = \?, client_id = \?, cert_path = \?, key_path = \?, webhook_url = \?, ativo = \?, updated_at = CURRENT_TIMESTAMP , client_secret_encrypted = \? , webhook_secret_encrypted = \? WHERE id = \?$/);
    assert.deepEqual(chamadas[0].params, [3, 'Cora', 'prod', 'https://x', 'cid', 'c.pem', 'k.key', 'https://w', 1, 'ENC-C', 'ENC-W', 7]);

    await Bancos.atualizarCadastrado(db, { ...DADOS, trocaClientSecret: false, trocaWebhookSecret: false });
    assert.ok(!/secret_encrypted/.test(chamadas[1].sql), 'sem segredos novos, o SET nao os toca');
    assert.deepEqual(chamadas[1].params, [3, 'Cora', 'prod', 'https://x', 'cid', 'c.pem', 'k.key', 'https://w', 1, 7]);

    await Bancos.atualizarCadastrado(db, { ...DADOS, trocaClientSecret: false, trocaWebhookSecret: true });
    assert.ok(!/client_secret_encrypted/.test(chamadas[2].sql));
    assert.match(chamadas[2].sql, /webhook_secret_encrypted = \?/);
    assert.deepEqual(chamadas[2].params.slice(-2), ['ENC-W', 7]);
});

test('servico: inserirCadastrado grava os 12 campos na ordem certa, principal 0 e ativo 1 por padrao', async () => {
    const db = bancoFalso();
    const r = await Bancos.inserirCadastrado(db, { ...DADOS, ehPrincipal: 1 });
    assert.deepEqual(r, { lastID: 42, changes: 1 });
    assert.equal(chamadas[0].sql, 'INSERT INTO bancos_cadastrados ( banco_referencia_id, nome_exibicao, ambiente, base_url, client_id, client_secret_encrypted, cert_path, key_path, webhook_url, webhook_secret_encrypted, is_primary, ativo ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    assert.deepEqual(chamadas[0].params, [3, 'Cora', 'prod', 'https://x', 'cid', 'ENC-C', 'c.pem', 'k.key', 'https://w', 'ENC-W', 1, 1]);

    await Bancos.inserirCadastrado(db, { ...DADOS, ativo: undefined });
    assert.deepEqual(chamadas[1].params.slice(-2), [0, 1], 'sem principal e sem ativo: 0 e 1');
    await Bancos.inserirCadastrado(db, { ...DADOS, ativo: 0 });
    assert.equal(chamadas[2].params[11], 0, 'ativo 0 continua 0');
});

test('servico: definirPrincipal zera todos e marca o escolhido, nessa ordem; excluir filtra pelo id', async () => {
    const db = bancoFalso();
    await Bancos.definirPrincipal(db, 9);
    assert.equal(chamadas[0].sql, 'UPDATE bancos_cadastrados SET is_primary = 0');
    assert.equal(chamadas[0].params, undefined);
    assert.equal(chamadas[1].sql, 'UPDATE bancos_cadastrados SET is_primary = 1 WHERE id = ?');
    assert.deepEqual(chamadas[1].params, [9]);
    await Bancos.excluirCadastrado(db, '5');
    assert.equal(chamadas[2].sql, 'DELETE FROM bancos_cadastrados WHERE id = ?');
    assert.deepEqual(chamadas[2].params, ['5']);
});

test('servico: tela antiga de configuracoes acha o banco pelo nome, atualiza ou cria com o nome em maiusculas', async () => {
    const db = bancoFalso();
    resp.get = { id: 4 };
    assert.deepEqual(await Bancos.buscarPorNome(db, 'cora'), { id: 4 });
    assert.equal(chamadas[0].sql, 'SELECT id FROM bancos_cadastrados WHERE nome_exibicao LIKE ?');
    assert.deepEqual(chamadas[0].params, ['%cora%']);
    await Bancos.atualizarConfiguracao(db, { id: 4, ambiente: 'prod', clientId: 'c1', ativo: 1 });
    assert.equal(chamadas[1].sql, 'UPDATE bancos_cadastrados SET ambiente = ?, client_id = ?, ativo = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(chamadas[1].params, ['prod', 'c1', 1, 4]);
    await Bancos.criarConfiguracao(db, { provider: 'asaas', ambiente: 'sandbox', clientId: 'c2', ativo: 0 });
    assert.equal(chamadas[2].sql, 'INSERT INTO bancos_cadastrados (nome_exibicao, ambiente, client_id, ativo) VALUES (?, ?, ?, ?)');
    assert.deepEqual(chamadas[2].params, ['ASAAS', 'sandbox', 'c2', 0]);
});

/* ── 2. Rota ── */

let srv, base, cacheLimpo = 0, emitidas = [];
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    const passa = (req, res, next) => next();
    class AsaasFalso {
        constructor(o) { this.o = o; }
        async authenticate() { return { conta: 'Conta ' + this.o.apiKey }; }
    }
    const db = bancoFalso();
    load('routes/legado/cobrancas')(app, {
        path,
        requireRole: () => passa,
        verifyWebhookSignature: () => passa,
        ...db,
        encrypt: (v) => 'enc(' + v + ')',
        decrypt: (v) => 'dec(' + v + ')',
        syncBanks: async () => ({}),
        getGateway: async () => ({ providerName: 'asaas' }),
        limparCacheGateways: () => { cacheLimpo++; },
        manager: { emitirCobranca: async (gw, corpo) => { emitidas.push(corpo); return { success: true }; } },
        AsaasGateway: AsaasFalso,
    });
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));
beforeEach(() => { cacheLimpo = 0; emitidas = []; });

const pedir = (metodo, url, body) => fetch(base + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('rota: o bloco dos bancos nao tem mais SQL, e o arquivo nao importa mais o database.js', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes/legado/cobrancas.js'), 'utf8');
    assert.ok(!/require\(['"]\.\.\/\.\.\/database['"]\)/.test(src), 'ainda importa database');
    assert.ok(!/bancos_cadastrados|bancos_referencia/.test(src), 'ainda tem SQL dos bancos');
    assert.ok(!/\b(dbRun|dbGet)\(/.test(src), 'ainda chama dbRun/dbGet direto');
    assert.ok(/services\/pagamentos\/bancosDados/.test(src));
});

test('rota GET /api/bancos/referencia: procura pelo texto digitado (vazio vira todos)', async () => {
    resp.all = [{ id: 1, nome_reduzido: 'Itau' }];
    const r = await pedir('GET', '/api/bancos/referencia?q=ita');
    assert.deepEqual(r.body, { success: true, data: [{ id: 1, nome_reduzido: 'Itau' }] });
    assert.deepEqual(chamadas[0].params, ['%ita%', '%ita%', '%ita%']);
    chamadas.length = 0;
    await pedir('GET', '/api/bancos/referencia');
    assert.deepEqual(chamadas[0].params, ['%%', '%%', '%%']);
});

test('rota GET /api/bancos/cadastrados: os segredos nunca voltam para o navegador', async () => {
    resp.all = [{ id: 1, nome_exibicao: 'Cora', client_secret_encrypted: 'SEGREDO', webhook_secret_encrypted: null, client_id: 'cid' }];
    const r = await pedir('GET', '/api/bancos/cadastrados');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data, [{ id: 1, nome_exibicao: 'Cora', client_id: 'cid', tem_client_secret: true, tem_webhook_secret: false }]);
    assert.ok(!JSON.stringify(r.body).includes('SEGREDO'));
});

test('rota POST /api/bancos/cadastrados: sem id e sem nome devolve 400 sem tocar no banco', async () => {
    const r = await pedir('POST', '/api/bancos/cadastrados', { nome_exibicao: '   ' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'Informe o nome do banco (nome_exibicao).');
    assert.equal(chamadas.length, 0);
});

test('rota POST /api/bancos/cadastrados (novo): criptografa os segredos, devolve o id e limpa o cache dos gateways', async () => {
    const r = await pedir('POST', '/api/bancos/cadastrados', {
        banco_referencia_id: 3, nome_exibicao: 'Cora', ambiente: 'prod', base_url: 'https://x', client_id: 'cid',
        client_secret: 'seg', cert_path: 'c.pem', key_path: 'k.key', webhook_url: 'https://w', webhook_secret: 'wseg',
    });
    assert.deepEqual(r.body, { success: true, id: 42 });
    assert.equal(chamadas.length, 1);
    assert.match(chamadas[0].sql, /^INSERT INTO bancos_cadastrados/);
    assert.deepEqual(chamadas[0].params, [3, 'Cora', 'prod', 'https://x', 'cid', 'enc(seg)', 'c.pem', 'k.key', 'https://w', 'enc(wseg)', 0, 1]);
    assert.equal(cacheLimpo, 1);
});

test('rota POST /api/bancos/cadastrados (novo, principal): marca o id recem criado como principal', async () => {
    const r = await pedir('POST', '/api/bancos/cadastrados', { nome_exibicao: 'Itau', is_primary: 1, ativo: 0 });
    assert.deepEqual(r.body, { success: true, id: 42 });
    assert.equal(chamadas[0].params[10], 1);
    assert.equal(chamadas[0].params[11], 0, 'ativo 0 e respeitado');
    assert.deepEqual(chamadas.slice(1).map((c) => c.sql), ['UPDATE bancos_cadastrados SET is_primary = 0', 'UPDATE bancos_cadastrados SET is_primary = 1 WHERE id = ?']);
    assert.deepEqual(chamadas[2].params, [42]);
});

test('rota POST /api/bancos/cadastrados (editar): troca o segredo so se veio um novo, e o id vai por ultimo', async () => {
    const so = await pedir('POST', '/api/bancos/cadastrados', { id: 7, nome_exibicao: 'Cora', client_secret: 'novo' });
    assert.deepEqual(so.body, { success: true, message: 'Banco atualizado' });
    assert.match(chamadas[0].sql, /client_secret_encrypted = \?/);
    assert.ok(!/webhook_secret_encrypted/.test(chamadas[0].sql));
    assert.equal(chamadas[0].params[chamadas[0].params.length - 2], 'enc(novo)');
    assert.equal(chamadas[0].params[chamadas[0].params.length - 1], 7);
    assert.equal(cacheLimpo, 1);

    chamadas.length = 0;
    await pedir('POST', '/api/bancos/cadastrados', { id: 7, nome_exibicao: 'Cora', webhook_secret: 'wnovo' });
    assert.match(chamadas[0].sql, /webhook_secret_encrypted = \?/);
    assert.ok(!/client_secret_encrypted/.test(chamadas[0].sql), 'so o segredo do webhook foi enviado');
    assert.deepEqual(chamadas[0].params.slice(-2), ['enc(wnovo)', 7]);

    chamadas.length = 0;
    await pedir('POST', '/api/bancos/cadastrados', { id: 7, nome_exibicao: 'Cora', is_primary: 1 });
    assert.ok(!/secret_encrypted/.test(chamadas[0].sql), 'sem segredo novo o SET nao o toca');
    assert.deepEqual(chamadas.slice(1).map((c) => c.sql), ['UPDATE bancos_cadastrados SET is_primary = 0', 'UPDATE bancos_cadastrados SET is_primary = 1 WHERE id = ?']);
    assert.deepEqual(chamadas[2].params, [7]);
});

test('rota POST /api/bancos/cadastrados/:id/primario e DELETE: id que nao e numero vira 404 sem banco', async () => {
    assert.equal((await pedir('POST', '/api/bancos/cadastrados/abc/primario')).status, 404);
    assert.equal((await pedir('DELETE', '/api/bancos/cadastrados/abc')).status, 404);
    assert.equal(chamadas.length, 0);
    assert.deepEqual((await pedir('POST', '/api/bancos/cadastrados/7/primario')).body, { success: true });
    assert.deepEqual(chamadas.map((c) => c.params), [undefined, ['7']]);
    chamadas.length = 0;
    assert.deepEqual((await pedir('DELETE', '/api/bancos/cadastrados/7')).body, { success: true });
    assert.equal(chamadas[0].sql, 'DELETE FROM bancos_cadastrados WHERE id = ?');
    assert.deepEqual(chamadas[0].params, ['7']);
});

test('rota GET /api/configuracoes: traduz o nome do banco para cora, itau, asaas ou custom', async () => {
    resp.all = [
        { id: 1, nome_exibicao: 'Banco Cora SCD', is_primary: 1, ambiente: 'prod', client_id: 'a', ativo: 1 },
        { id: 2, nome_exibicao: 'Itau Empresas', is_primary: 0, ambiente: 'stage', client_id: 'b', ativo: 1 },
        { id: 3, nome_exibicao: 'ASAAS', is_primary: 0, ambiente: 'sandbox', client_id: 'c', ativo: 0 },
        { id: 4, nome_exibicao: 'Outro', is_primary: 0, ambiente: 'prod', client_id: 'd', ativo: 1 },
    ];
    const r = await pedir('GET', '/api/configuracoes');
    assert.deepEqual(r.body.data.map((b) => b.provider), ['cora', 'itau', 'asaas', 'custom']);
    assert.deepEqual(r.body.data[0], { id: 1, provider: 'cora', is_primary: 1, ambiente: 'prod', client_id_encrypted: 'a', ativo: 1, nome_exibicao: 'Banco Cora SCD' });
});

test('rota POST /api/configuracoes: sem provider devolve 400; com banco existente atualiza; sem banco cria; sempre audita', async () => {
    const falta = await pedir('POST', '/api/configuracoes', { ambiente: 'prod' });
    assert.equal(falta.status, 400);
    assert.equal(chamadas.length, 0);

    resp.get = { id: 4 };
    const a = await pedir('POST', '/api/configuracoes', { provider: 'cora', ambiente: 'prod', clientId: 'c1', ativo: 1, userId: 'u1', userName: 'Ana' });
    assert.deepEqual(a.body, { success: true });
    assert.deepEqual(chamadas.map((c) => c.tipo), ['get', 'run', 'run']);
    assert.deepEqual(chamadas[0].params, ['%cora%']);
    assert.match(chamadas[1].sql, /^UPDATE bancos_cadastrados SET ambiente = \?, client_id = \?, ativo = \?/);
    assert.deepEqual(chamadas[1].params, ['prod', 'c1', 1, 4]);
    assert.match(chamadas[2].sql, /^INSERT INTO logs_auditoria/);

    chamadas.length = 0;
    resp.get = null;
    await pedir('POST', '/api/configuracoes', { provider: 'asaas', ambiente: 'sandbox', clientId: 'c2', ativo: 0, userId: 'u1', userName: 'Ana' });
    assert.match(chamadas[1].sql, /^INSERT INTO bancos_cadastrados \(nome_exibicao, ambiente, client_id, ativo\)/);
    assert.deepEqual(chamadas[1].params, ['ASAAS', 'sandbox', 'c2', 0]);
});

test('rota: erro do banco vira 500 com a mensagem', async () => {
    resp.falha = 'banco fora';
    for (const [m, u, b] of [['GET', '/api/bancos/cadastrados'], ['GET', '/api/configuracoes'], ['DELETE', '/api/bancos/cadastrados/7'], ['POST', '/api/bancos/cadastrados', { nome_exibicao: 'X' }]]) {
        const r = await pedir(m, u, b);
        assert.equal(r.status, 500, `${m} ${u}`);
        assert.equal(r.body.error, 'banco fora');
    }
});

test('rota: os servicos de cobranca e do Asaas recebem as funcoes injetadas, nao o database.js', async () => {
    const e = await pedir('POST', '/api/cobrancas/emitir', { provider: 'asaas', clientId: 'cli_1', valor: 10 });
    assert.equal(e.status, 200);
    assert.equal(recebidos.cobranca.length, 1);
    assert.deepEqual(Object.keys(recebidos.cobranca[0]).sort(), ['dbAll', 'dbGet', 'dbRun']);
    assert.deepEqual(emitidas[0].customerPayload, { nome: 'Cliente cli_1' });

    const t = await pedir('POST', '/api/bancos/testar', { provider: 'Asaas', ambiente: 'sandbox' });
    assert.equal(t.status, 200);
    assert.equal(recebidos.gateways.length, 1);
    assert.deepEqual(Object.keys(recebidos.gateways[0]).sort(), ['dbAll', 'dbGet', 'dbRun']);
    assert.match(t.body.message, /Conta dec\(guardado\)/, 'a chave guardada e descriptografada');
});
