'use strict';
// PR 4.20: o SQL de nfse (busca da cobranca) e de mensagens (aceite de WhatsApp do cliente), que saiu das rotas,
// roda em PostgreSQL de verdade. Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Nfse, Mensagens, Clientes;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Nfse = require('../services/financeiro/nfse');
    Mensagens = require('../services/mensagens');
    Clientes = require('../services/clientes/clientesDados');
});
after(async () => { if (banco) await banco.descartar(); });

const cobranca = (id, tenant) => db.dbRun(
    'INSERT INTO cobrancas (id, contract_id, client_id, valor, data_vencimento, tenant_id) VALUES (?, ?, ?, ?, ?, ?)',
    [id, 'ctr_1', 'cli_1', 100, '2026-12-31', tenant]);
const cliente = (id, tenant, celular) => Clientes.inserir(db, { id, tenantId: tenant,
    c: { nome: 'Cliente ' + id, fantasia: null, email: null, telefone: null, celular, cnpj_cpf: null, status: null,
        endereco: null, cidade: null, estado: null, cep: null, dados_json: undefined } });

T('PG nfse: cobrancaDoTenant acha so a cobranca do tenant, e tenant vazio conta como tnt_default', async () => {
    await cobranca('pgn_1', 'tp1');
    await cobranca('pgn_2', null);
    assert.deepEqual(await Nfse.cobrancaDoTenant(db, 'tp1', 'pgn_1'), { id: 'pgn_1' });
    assert.equal(await Nfse.cobrancaDoTenant(db, 'tp2', 'pgn_1'), undefined, 'cobranca de outro tenant nao aparece');
    assert.deepEqual(await Nfse.cobrancaDoTenant(db, 'tnt_default', 'pgn_2'), { id: 'pgn_2' });
    assert.equal(await Nfse.cobrancaDoTenant(db, 'tp1', 'pgn_2'), undefined);
    assert.equal(await Nfse.cobrancaDoTenant(db, 'tp1', 'nao_existe'), undefined);
});

T('PG mensagens: cliente novo comeca sem aceite, com telefone valido pelo celular', async () => {
    await cliente('pgm_1', 'tp1', '11999998888');
    const r = await Mensagens.autorizacaoDoCliente(db, 'tp1', 'pgm_1');
    assert.equal(r.cliente_id, 'pgm_1');
    assert.equal(r.autorizado, false);
    assert.equal(r.em, null);
    assert.equal(r.por, null);
    assert.equal(r.telefone_valido, true);
});

T('PG mensagens: registrarAutorizacao grava o aceite, a data e quem, e so naquele cliente', async () => {
    await cliente('pgm_2', 'tp1', '11999998888');
    await Mensagens.registrarAutorizacao(db, 'pgm_1', true, 'Maria (balcao)');
    const a = await Mensagens.autorizacaoDoCliente(db, 'tp1', 'pgm_1');
    assert.equal(a.autorizado, true);
    assert.equal(a.por, 'Maria (balcao)');
    assert.ok(a.em, 'a data do aceite precisa ser gravada');
    const outro = await Mensagens.autorizacaoDoCliente(db, 'tp1', 'pgm_2');
    assert.equal(outro.autorizado, false, 'o outro cliente nao pode ser tocado');
    assert.equal(outro.por, null);
});

T('PG mensagens: revogar volta para 0 e troca quem revogou', async () => {
    await Mensagens.registrarAutorizacao(db, 'pgm_1', false, 'Joao (pediu para sair)');
    const r = await Mensagens.autorizacaoDoCliente(db, 'tp1', 'pgm_1');
    assert.equal(r.autorizado, false);
    assert.equal(r.por, 'Joao (pediu para sair)');
});

T('PG mensagens: cliente de outro tenant da 404', async () => {
    await assert.rejects(() => Mensagens.autorizacaoDoCliente(db, 'tp2', 'pgm_1'), (e) => e.status === 404);
});
