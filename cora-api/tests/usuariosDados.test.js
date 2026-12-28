'use strict';
// PR 4.18: o SQL dos usuarios da equipe saiu de routes/crm.js para services/usuarios/usuariosDados.js.
// Banco falso que registra cada chamada (via, SQL sem espacos extras, parametros); roda sem Postgres.
const test = require('node:test');
const assert = require('node:assert/strict');
const Dados = require('../services/usuarios/usuariosDados');

const norm = (s) => s.replace(/\s+/g, ' ').trim();

function bancoFalso({ get = () => undefined, all = () => [], run = () => ({ changes: 1 }) } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params = []) => { chamadas.push({ via: 'dbGet', sql: norm(sql), params }); return get(norm(sql), params); },
        dbAll: async (sql, params = []) => { chamadas.push({ via: 'dbAll', sql: norm(sql), params }); return all(norm(sql), params); },
        dbRun: async (sql, params = []) => { chamadas.push({ via: 'dbRun', sql: norm(sql), params }); return run(norm(sql), params); },
    };
}

test('listar: usa a consulta completa quando as colunas da lixeira existem', async () => {
    const db = bancoFalso({ all: () => [{ id: 'u1' }] });
    assert.deepEqual(await Dados.listar(db), [{ id: 'u1' }]);
    assert.deepEqual(db.chamadas, [{ via: 'dbAll', params: [],
        sql: 'SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password, excluido_em, excluido_por FROM usuarios' }]);
});

test('listar: sem as colunas da lixeira tenta a consulta sem elas', async () => {
    const db = bancoFalso({ all: (s) => { if (/excluido_em/.test(s)) throw new Error('sem excluido_em'); return [{ id: 'u1' }]; } });
    assert.deepEqual(await Dados.listar(db), [{ id: 'u1' }]);
    assert.deepEqual(db.chamadas.map((c) => c.sql), [
        'SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password, excluido_em, excluido_por FROM usuarios',
        'SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password FROM usuarios',
    ]);
});

test('listar: sem must_change_password cai na consulta minima; erro dela sobe', async () => {
    const db = bancoFalso({ all: (s) => { if (/must_change_password/.test(s)) throw new Error('sem coluna'); return [{ id: 'u1' }]; } });
    assert.deepEqual(await Dados.listar(db), [{ id: 'u1' }]);
    assert.equal(db.chamadas.length, 3);
    assert.equal(db.chamadas[2].sql, 'SELECT id, name, nome, email, role, client_id, ativo, created_at FROM usuarios');

    const quebrado = bancoFalso({ all: () => { throw new Error('banco fora'); } });
    await assert.rejects(() => Dados.listar(quebrado), /banco fora/);
    assert.equal(quebrado.chamadas.length, 3);
});

test('infoExclusao: devolve a linha so quando excluido_em esta preenchido; erro vira null', async () => {
    const lixeira = bancoFalso({ get: () => ({ excluido_em: '2026-12-01', excluido_por: 'u1' }) });
    assert.deepEqual(await Dados.infoExclusao(lixeira, 'x1'), { excluido_em: '2026-12-01', excluido_por: 'u1' });
    assert.deepEqual(lixeira.chamadas, [{ via: 'dbGet', sql: 'SELECT excluido_em, excluido_por FROM usuarios WHERE id = ?', params: ['x1'] }]);

    assert.equal(await Dados.infoExclusao(bancoFalso({ get: () => ({ excluido_em: null, excluido_por: null }) }), 'x1'), null);
    assert.equal(await Dados.infoExclusao(bancoFalso({ get: () => undefined }), 'x1'), null);
    assert.equal(await Dados.infoExclusao(bancoFalso({ get: () => { throw new Error('coluna nao existe'); } }), 'x1'), null);
});

test('resumo, emailEmUso, paraReset, paraExclusao e publicoPorId: SQL e parametros exatos', async () => {
    const db = bancoFalso();
    await Dados.resumo(db, 'x1');
    await Dados.emailEmUso(db, 'a@x.com', 'x1');
    await Dados.paraReset(db, 'x1');
    await Dados.paraExclusao(db, 'x1');
    await Dados.publicoPorId(db, 'x1');
    assert.deepEqual(db.chamadas, [
        { via: 'dbGet', sql: 'SELECT id, role FROM usuarios WHERE id = ?', params: ['x1'] },
        { via: 'dbGet', sql: 'SELECT id FROM usuarios WHERE LOWER(email) = ? AND id <> ? LIMIT 1', params: ['a@x.com', 'x1'] },
        { via: 'dbGet', sql: 'SELECT id, role, password, name, nome, email FROM usuarios WHERE id = ?', params: ['x1'] },
        { via: 'dbGet', sql: 'SELECT id, name, nome, email, role, password FROM usuarios WHERE id = ?', params: ['x1'] },
        { via: 'dbGet', sql: 'SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password FROM usuarios WHERE id = ?', params: ['x1'] },
    ]);
});

test('atualizar: grava so as colunas pedidas, na ordem, com updated_at, e devolve quantas', async () => {
    const db = bancoFalso();
    const n = await Dados.atualizar(db, 'x1', { name: 'Ana', nome: 'Ana', email: 'a@x.com', username: 'a@x.com', role: 'tech', ativo: 0, client_id: null });
    assert.equal(n, 7);
    assert.deepEqual(db.chamadas, [{ via: 'dbRun', params: ['Ana', 'Ana', 'a@x.com', 'a@x.com', 'tech', 0, null, 'x1'],
        sql: 'UPDATE usuarios SET name = ?, nome = ?, email = ?, username = ?, role = ?, ativo = ?, client_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?' }]);
});

test('atualizar: sem alteracoes nao faz UPDATE e devolve 0', async () => {
    const db = bancoFalso();
    assert.equal(await Dados.atualizar(db, 'x1', {}), 0);
    assert.equal(await Dados.atualizar(db, 'x1', undefined), 0);
    assert.equal(db.chamadas.length, 0);
});

test('atualizar: recusa coluna fora da lista branca (senha, tenant, exclusao, id...)', async () => {
    for (const coluna of ['password', 'id', 'tenant_id', 'excluido_em', 'excluido_por', 'must_change_password', 'created_at', 'updated_at', 'token_version', 'twofa_secret', 'ativo = 1, role']) {
        const db = bancoFalso();
        await assert.rejects(() => Dados.atualizar(db, 'x1', { name: 'Ana', [coluna]: 'x' }), /coluna nao editavel/, coluna);
        assert.equal(db.chamadas.length, 0, 'nao pode ter gravado nada: ' + coluna);
    }
    assert.deepEqual(Dados.COLUNAS_EDITAVEIS, ['name', 'nome', 'email', 'username', 'role', 'ativo', 'client_id']);
});

test('definirSenhaInicial: grava o hash e exige troca de senha', async () => {
    const db = bancoFalso();
    await Dados.definirSenhaInicial(db, 'x1', 'hash-novo');
    assert.deepEqual(db.chamadas, [{ via: 'dbRun', params: ['hash-novo', 'x1'],
        sql: 'UPDATE usuarios SET password = ?, must_change_password = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?' }]);
});

test('outrosSuperAdminsAtivos: conta os outros e trata resposta vazia como zero', async () => {
    const db = bancoFalso({ get: () => ({ n: '2' }) });
    assert.equal(await Dados.outrosSuperAdminsAtivos(db, 'x1'), 2);
    assert.deepEqual(db.chamadas, [{ via: 'dbGet', params: ['x1'],
        sql: "SELECT COUNT(*) AS n FROM usuarios WHERE role = 'superadmin' AND ativo = 1 AND id <> ?" }]);
    assert.equal(await Dados.outrosSuperAdminsAtivos(bancoFalso({ get: () => undefined }), 'x1'), 0);
    assert.equal(await Dados.outrosSuperAdminsAtivos(bancoFalso({ get: () => ({ n: 0 }) }), 'x1'), 0);
});

test('moverParaLixeira: desativa, marca quando e por quem; sem autor grava null', async () => {
    const db = bancoFalso();
    await Dados.moverParaLixeira(db, 'x1', 'u_adm');
    await Dados.moverParaLixeira(db, 'x2', undefined);
    const sql = 'UPDATE usuarios SET ativo = 0, excluido_em = CURRENT_TIMESTAMP, excluido_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?';
    assert.deepEqual(db.chamadas, [{ via: 'dbRun', sql, params: ['u_adm', 'x1'] }, { via: 'dbRun', sql, params: [null, 'x2'] }]);
});

test('restaurar: volta ativo, limpa a exclusao e exige troca de senha', async () => {
    const db = bancoFalso();
    await Dados.restaurar(db, 'x1', 'hash-novo');
    assert.deepEqual(db.chamadas, [{ via: 'dbRun', params: ['hash-novo', 'x1'],
        sql: 'UPDATE usuarios SET ativo = 1, excluido_em = NULL, excluido_por = NULL, password = ?, must_change_password = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?' }]);
});

test('apagarDefinitivo: limpa historico e vinculos, depois apaga; tabela ausente nao impede; erro do DELETE sobe', async () => {
    const db = bancoFalso();
    await Dados.apagarDefinitivo(db, 'x1');
    assert.deepEqual(db.chamadas, [
        { via: 'dbRun', sql: 'DELETE FROM password_history WHERE usuario_id = ?', params: ['x1'] },
        { via: 'dbRun', sql: 'DELETE FROM tenant_users WHERE usuario_id = ?', params: ['x1'] },
        { via: 'dbRun', sql: 'DELETE FROM usuarios WHERE id = ?', params: ['x1'] },
    ]);

    const semTabelas = bancoFalso({ run: (s) => { if (/password_history|tenant_users/.test(s)) throw new Error('relation does not exist'); return { changes: 1 }; } });
    await Dados.apagarDefinitivo(semTabelas, 'x1');
    assert.equal(semTabelas.chamadas.length, 3);

    const vinculado = bancoFalso({ run: (s) => { if (/^DELETE FROM usuarios/.test(s)) { const e = new Error('fk'); e.code = '23503'; throw e; } return { changes: 1 }; } });
    await assert.rejects(() => Dados.apagarDefinitivo(vinculado, 'x1'), (e) => e.code === '23503');
});
