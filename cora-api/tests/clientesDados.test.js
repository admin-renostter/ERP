'use strict';
// PR 4.16: o SQL dos clientes do CRM saiu de routes/crm.js para services/clientes/clientesDados.js.
// Banco falso que registra via, SQL (espacos normalizados) e parametros: prova o texto e a ordem exatos.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Dados = require('../services/clientes/clientesDados');

function bancoFalso(respostas = {}) {
    const chamadas = [];
    const reg = (via) => async (sql, params) => {
        chamadas.push({ via, sql: sql.replace(/\s+/g, ' ').trim(), params });
        return respostas[via] === undefined ? (via === 'dbAll' ? [] : null) : respostas[via];
    };
    return { chamadas, dbGet: reg('dbGet'), dbAll: reg('dbAll'), dbRun: reg('dbRun') };
}

test('listar: so os clientes do tenant, por nome, limite 5000', async () => {
    const db = bancoFalso({ dbAll: [{ id: 'c1' }] });
    const r = await Dados.listar(db, 't1');
    assert.deepEqual(r, [{ id: 'c1' }]);
    assert.deepEqual(db.chamadas, [{ via: 'dbAll', sql: 'SELECT * FROM clientes WHERE tenant_id = ? ORDER BY nome ASC LIMIT 5000', params: ['t1'] }]);
});

test('buscar, existeNoTenant e resumoNoTenant: texto e parametros', async () => {
    const db = bancoFalso({ dbGet: { id: 'c1' } });
    await Dados.buscar(db, 'c1');
    await Dados.existeNoTenant(db, 'c1', 't1');
    await Dados.resumoNoTenant(db, 'c1', 't1');
    assert.deepEqual(db.chamadas, [
        { via: 'dbGet', sql: 'SELECT * FROM clientes WHERE id = ?', params: ['c1'] },
        { via: 'dbGet', sql: 'SELECT id FROM clientes WHERE id = ? AND tenant_id = ?', params: ['c1', 't1'] },
        { via: 'dbGet', sql: 'SELECT id, nome FROM clientes WHERE id = ? AND tenant_id = ?', params: ['c1', 't1'] },
    ]);
});

test('inserir: 15 colunas na ordem certa, cnpj repete cnpj_cpf e o status padrao e ativo', async () => {
    const db = bancoFalso();
    const c = { nome: 'Hotel Mar', fantasia: 'Mar', email: 'a@b.com', telefone: '1', celular: '2', cnpj_cpf: '123',
        status: null, endereco: 'Rua', cidade: 'SP', estado: 'SP', cep: '0100', dados_json: undefined };
    await Dados.inserir(db, { id: 'cli_1', c, tenantId: 't1' });
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].via, 'dbRun');
    assert.equal(db.chamadas[0].sql,
        'INSERT INTO clientes (id, nome, fantasia, email, telefone, celular, cnpj, cnpj_cpf, status, endereco, cidade, estado, cep, dados_json, tenant_id) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    assert.deepEqual(db.chamadas[0].params,
        ['cli_1', 'Hotel Mar', 'Mar', 'a@b.com', '1', '2', '123', '123', 'ativo', 'Rua', 'SP', 'SP', '0100', null, 't1']);
});

test('inserir: status informado e dados_json gravado como veio', async () => {
    const db = bancoFalso();
    await Dados.inserir(db, { id: 'cli_2', c: { nome: 'X', status: 'inativo', dados_json: '{"a":1}' }, tenantId: 't9' });
    const p = db.chamadas[0].params;
    assert.equal(p[8], 'inativo');
    assert.equal(p[13], '{"a":1}');
    assert.equal(p[14], 't9');
});

test('atualizar: so as colunas pedidas, updated_at no fim e o id por ultimo', async () => {
    const db = bancoFalso();
    const n = await Dados.atualizar(db, 'cli_1', { email: 'novo@b.com', telefone: '99' });
    assert.equal(n, 2);
    assert.deepEqual(db.chamadas, [{ via: 'dbRun',
        sql: 'UPDATE clientes SET email = ?, telefone = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        params: ['novo@b.com', '99', 'cli_1'] }]);
});

test('atualizar: trocar cnpj_cpf troca tambem a coluna cnpj, logo depois', async () => {
    const db = bancoFalso();
    const n = await Dados.atualizar(db, 'cli_1', { nome: 'Novo', cnpj_cpf: '555', cidade: 'RJ' });
    assert.equal(n, 3, 'conta as colunas pedidas, nao a coluna extra cnpj');
    assert.equal(db.chamadas[0].sql, 'UPDATE clientes SET nome = ?, cnpj_cpf = ?, cnpj = ?, cidade = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['Novo', '555', '555', 'RJ', 'cli_1']);
});

test('atualizar: valor null e gravado (limpa o campo) e undefined nao entra', async () => {
    const db = bancoFalso();
    await Dados.atualizar(db, 'cli_1', { email: null });
    assert.deepEqual(db.chamadas[0].params, [null, 'cli_1']);
});

test('atualizar: sem nada a alterar devolve 0 e nao envia UPDATE', async () => {
    const db = bancoFalso();
    assert.equal(await Dados.atualizar(db, 'cli_1', {}), 0);
    assert.equal(await Dados.atualizar(db, 'cli_1', undefined), 0);
    assert.deepEqual(db.chamadas, []);
});

test('atualizar: coluna fora da lista e recusada antes de qualquer SQL (nome de coluna nunca vem de fora)', async () => {
    const db = bancoFalso();
    await assert.rejects(() => Dados.atualizar(db, 'cli_1', { 'email = ?, role': 'x' }), /coluna nao editavel/);
    await assert.rejects(() => Dados.atualizar(db, 'cli_1', { tenant_id: 'outro' }), /coluna nao editavel/);
    await assert.rejects(() => Dados.atualizar(db, 'cli_1', { id: 'trocado' }), /coluna nao editavel/);
    assert.deepEqual(db.chamadas, []);
});

test('COLUNAS_EDITAVEIS: id, tenant_id, cnpj e updated_at nunca estao na lista', () => {
    for (const proibida of ['id', 'tenant_id', 'cnpj', 'updated_at', 'created_at']) {
        assert.ok(!Dados.COLUNAS_EDITAVEIS.includes(proibida), proibida);
    }
    assert.equal(Dados.COLUNAS_EDITAVEIS.length, 12);
});

test('marcarExcluido: marca status excluido, nao apaga a linha', async () => {
    const db = bancoFalso();
    await Dados.marcarExcluido(db, 'cli_1');
    assert.deepEqual(db.chamadas, [{ via: 'dbRun',
        sql: "UPDATE clientes SET status = 'excluido', updated_at = CURRENT_TIMESTAMP WHERE id = ?", params: ['cli_1'] }]);
    assert.ok(!/DELETE/i.test(db.chamadas[0].sql));
});
