'use strict';
// PR 4.16: o SQL dos comentarios de chamado do CRM saiu de routes/crm.js para services/chamados/comentariosDados.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Dados = require('../services/chamados/comentariosDados');

function bancoFalso(respostas = {}) {
    const chamadas = [];
    const reg = (via) => async (sql, params) => {
        chamadas.push({ via, sql: sql.replace(/\s+/g, ' ').trim(), params });
        return respostas[via] === undefined ? (via === 'dbAll' ? [] : null) : respostas[via];
    };
    return { chamadas, dbGet: reg('dbGet'), dbAll: reg('dbAll'), dbRun: reg('dbRun') };
}

const SQL_INSERT = 'INSERT INTO chamado_comentarios (id, chamado_id, autor_id, autor_nome, autor_papel, texto, interno, dados_json, tenant_id) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';

test('listarDoTenant: so do tenant, do mais antigo ao mais novo, limite 10000', async () => {
    const db = bancoFalso({ dbAll: [{ id: 'cm1' }] });
    assert.deepEqual(await Dados.listarDoTenant(db, 't1'), [{ id: 'cm1' }]);
    assert.deepEqual(db.chamadas, [{ via: 'dbAll', sql: 'SELECT * FROM chamado_comentarios WHERE tenant_id = ? ORDER BY created_at ASC LIMIT 10000', params: ['t1'] }]);
});

test('chamadoDoTenant e buscar: texto e parametros', async () => {
    const db = bancoFalso({ dbGet: { id: 'x' } });
    await Dados.chamadoDoTenant(db, 'ch_1', 't1');
    await Dados.buscar(db, 'cm_1');
    assert.deepEqual(db.chamadas, [
        { via: 'dbGet', sql: 'SELECT id FROM chamados WHERE id = ? AND tenant_id = ?', params: ['ch_1', 't1'] },
        { via: 'dbGet', sql: 'SELECT * FROM chamado_comentarios WHERE id = ?', params: ['cm_1'] },
    ]);
});

test('inserir: 9 colunas na ordem certa; o autor vem do objeto autor', async () => {
    const db = bancoFalso();
    await Dados.inserir(db, { id: 'cm_1', chamadoId: 'ch_1', autor: { id: 'u_1', nome: 'Ana', papel: 'admin' },
        texto: 'Liguei para o cliente', interno: true, dadosJson: '{"f":1}', tenantId: 't1' });
    assert.equal(db.chamadas[0].via, 'dbRun');
    assert.equal(db.chamadas[0].sql, SQL_INSERT);
    assert.deepEqual(db.chamadas[0].params, ['cm_1', 'ch_1', 'u_1', 'Ana', 'admin', 'Liguei para o cliente', 1, '{"f":1}', 't1']);
});

test('inserir: faltando nome, papel, texto e dados grava vazio e null; interno falso vira 0', async () => {
    const db = bancoFalso();
    await Dados.inserir(db, { id: 'cm_2', chamadoId: 'ch_1', autor: { id: 'u_1' }, texto: null, interno: undefined, dadosJson: undefined, tenantId: 't1' });
    assert.deepEqual(db.chamadas[0].params, ['cm_2', 'ch_1', 'u_1', '', '', '', 0, null, 't1']);
});

test('inserir: interno so vale 1 quando verdadeiro', async () => {
    for (const [entrada, esperado] of [[true, 1], [1, 1], ['sim', 1], [false, 0], [0, 0], ['', 0], [null, 0]]) {
        const db = bancoFalso();
        await Dados.inserir(db, { id: 'cm', chamadoId: 'ch', autor: { id: 'u' }, interno: entrada, tenantId: 't' });
        assert.equal(db.chamadas[0].params[6], esperado, String(entrada));
    }
});
