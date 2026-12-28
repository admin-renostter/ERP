'use strict';
// PR 4.17: o SQL dos chamados do CRM saiu de routes/crm.js para services/chamados/chamadosDados.js.
// Banco falso que registra via, SQL (espacos normalizados) e parametros: prova o texto e a ordem exatos.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Dados = require('../services/chamados/chamadosDados');

function bancoFalso(respostas = {}) {
    const chamadas = [];
    const reg = (via) => async (sql, params) => {
        chamadas.push({ via, sql: sql.replace(/\s+/g, ' ').trim(), params });
        return respostas[via] === undefined ? (via === 'dbAll' ? [] : null) : respostas[via];
    };
    return { chamadas, dbGet: reg('dbGet'), dbAll: reg('dbAll'), dbRun: reg('dbRun') };
}

test('listarDoTenant: so do tenant, sem excluidos, do mais novo ao mais antigo, limite 2000', async () => {
    const db = bancoFalso({ dbAll: [{ id: 'ch1' }] });
    assert.deepEqual(await Dados.listarDoTenant(db, 't1'), [{ id: 'ch1' }]);
    assert.deepEqual(db.chamadas, [{ via: 'dbAll',
        sql: 'SELECT * FROM chamados WHERE tenant_id = ? AND COALESCE(deleted, 0) = 0 ORDER BY data_abertura DESC LIMIT 2000', params: ['t1'] }]);
});

test('buscar, doTenant e resumoNoTenant: texto e parametros', async () => {
    const db = bancoFalso({ dbGet: { id: 'ch1' } });
    await Dados.buscar(db, 'ch1');
    await Dados.doTenant(db, 'ch1', 't1');
    await Dados.resumoNoTenant(db, 'ch1', 't1');
    assert.deepEqual(db.chamadas, [
        { via: 'dbGet', sql: 'SELECT * FROM chamados WHERE id = ?', params: ['ch1'] },
        { via: 'dbGet', sql: 'SELECT * FROM chamados WHERE id = ? AND tenant_id = ?', params: ['ch1', 't1'] },
        { via: 'dbGet', sql: 'SELECT id, titulo FROM chamados WHERE id = ? AND tenant_id = ?', params: ['ch1', 't1'] },
    ]);
});

test('inserir: 11 colunas na ordem certa e com os padroes de sempre', async () => {
    const db = bancoFalso();
    await Dados.inserir(db, { id: 'ch_1', tenantId: 't1', c: { numero: '77', cliente_id: 'cli_1', tecnico_id: undefined, titulo: 'Ar sem gelar',
        descricao: undefined, categoria: undefined, prioridade: undefined, status: undefined, dados_json: undefined } });
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].via, 'dbRun');
    assert.equal(db.chamadas[0].sql,
        'INSERT INTO chamados (id, numero, cliente_id, tecnico_id, titulo, descricao, categoria, prioridade, status, dados_json, tenant_id) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    assert.deepEqual(db.chamadas[0].params,
        ['ch_1', '77', 'cli_1', null, 'Ar sem gelar', '', 'Manutenção Corretiva', 'Média', 'Aberto', null, 't1']);
});

test('inserir: valores informados vencem os padroes', async () => {
    const db = bancoFalso();
    await Dados.inserir(db, { id: 'ch_2', tenantId: 't9', c: { numero: '1', cliente_id: 'c', tecnico_id: 'u_tec', titulo: 'T',
        descricao: 'D', categoria: 'Instalação', prioridade: 'Alta', status: 'Em Andamento', dados_json: '{"a":1}' } });
    assert.deepEqual(db.chamadas[0].params, ['ch_2', '1', 'c', 'u_tec', 'T', 'D', 'Instalação', 'Alta', 'Em Andamento', '{"a":1}', 't9']);
});

test('atualizar: so as colunas pedidas, na ordem recebida, updated_at no fim e o id por ultimo', async () => {
    const db = bancoFalso();
    const n = await Dados.atualizar(db, 'ch_1', { status: 'Resolvido', titulo: 'Novo' });
    assert.equal(n, 2);
    assert.deepEqual(db.chamadas, [{ via: 'dbRun',
        sql: 'UPDATE chamados SET status = ?, titulo = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', params: ['Resolvido', 'Novo', 'ch_1'] }]);
});

test('atualizar: as tres colunas da garantia entram na lista, depois dos campos da tela', async () => {
    const db = bancoFalso();
    const n = await Dados.atualizar(db, 'ch_1', { status: 'Resolvido', data_conclusao: 'A', data_garantia_fim: 'B', dias_garantia: 30 });
    assert.equal(n, 4);
    assert.equal(db.chamadas[0].sql, 'UPDATE chamados SET status = ?, data_conclusao = ?, data_garantia_fim = ?, dias_garantia = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['Resolvido', 'A', 'B', 30, 'ch_1']);
});

test('atualizar: valor null e gravado (ex.: tirar o tecnico)', async () => {
    const db = bancoFalso();
    await Dados.atualizar(db, 'ch_1', { tecnico_id: null });
    assert.deepEqual(db.chamadas[0].params, [null, 'ch_1']);
});

test('atualizar: sem nada a alterar devolve 0 e nao envia UPDATE', async () => {
    const db = bancoFalso();
    assert.equal(await Dados.atualizar(db, 'ch_1', {}), 0);
    assert.equal(await Dados.atualizar(db, 'ch_1', undefined), 0);
    assert.deepEqual(db.chamadas, []);
});

test('atualizar: coluna fora da lista e recusada antes de qualquer SQL (nome de coluna nunca vem de fora)', async () => {
    const db = bancoFalso();
    for (const ruim of ['status = ?, deleted', 'tenant_id', 'id', 'deleted', 'updated_at', 'data_abertura', 'qtd_reaberturas']) {
        await assert.rejects(() => Dados.atualizar(db, 'ch_1', { status: 'Aberto', [ruim]: 'x' }), /coluna nao editavel/, ruim);
    }
    assert.deepEqual(db.chamadas, []);
});

test('COLUNAS_EDITAVEIS: id, tenant_id, deleted e updated_at nunca estao na lista', () => {
    for (const proibida of ['id', 'tenant_id', 'deleted', 'updated_at', 'data_abertura', 'chamado_original_id']) {
        assert.ok(!Dados.COLUNAS_EDITAVEIS.includes(proibida), proibida);
    }
    assert.equal(Dados.COLUNAS_EDITAVEIS.length, 12);
});

test('marcarExcluido: marca deleted = 1, nao apaga a linha', async () => {
    const db = bancoFalso();
    await Dados.marcarExcluido(db, 'ch_1');
    assert.deepEqual(db.chamadas, [{ via: 'dbRun', sql: 'UPDATE chamados SET deleted = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', params: ['ch_1'] }]);
    assert.ok(!/\bDELETE\b/i.test(db.chamadas[0].sql), 'nao ha DELETE FROM; so a marca deleted = 1');
});
