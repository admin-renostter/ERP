'use strict';
// Fase 4 (area auth, PR 4.1): o SQL da tabela `usuarios` mora em services/auth/usuarios.js e routes/auth.js so chama o servico.
// Os testes usam um banco falso que guarda cada chamada (SQL e parametros), sem banco de verdade.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Usuarios = require('../services/auth/usuarios');

function bancoFalso(resposta) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: sql.replace(/\s+/g, ' ').trim(), params }); return resposta; },
        dbRun: async (sql, params) => { chamadas.push({ via: 'dbRun', sql: sql.replace(/\s+/g, ' ').trim(), params }); return { changes: 1 }; },
    };
}

test('buscarPorLogin: procura por e-mail OU usuario e repete o identificador nos dois parametros', async () => {
    const db = bancoFalso({ id: 'u1' });
    const r = await Usuarios.buscarPorLogin(db, 'ana@x.com');
    assert.deepEqual(r, { id: 'u1' });
    assert.equal(db.chamadas.length, 1);
    const c = db.chamadas[0];
    assert.equal(c.via, 'dbGet');
    assert.match(c.sql, /^SELECT \* FROM usuarios WHERE LOWER\(TRIM\(email\)\) = \? OR LOWER\(TRIM\(username\)\) = \? LIMIT 1$/);
    assert.deepEqual(c.params, ['ana@x.com', 'ana@x.com']);
});

test('buscarPorId: linha inteira pelo id', async () => {
    const db = bancoFalso({ id: 'u2' });
    await Usuarios.buscarPorId(db, 'u2');
    assert.match(db.chamadas[0].sql, /^SELECT \* FROM usuarios WHERE id = \? LIMIT 1$/);
    assert.deepEqual(db.chamadas[0].params, ['u2']);
});

test('buscarParaRefresh: traz token_version e ativo, que o refresh confere', async () => {
    const db = bancoFalso(null);
    const r = await Usuarios.buscarParaRefresh(db, 'u3');
    assert.equal(r, null);
    const c = db.chamadas[0];
    assert.match(c.sql, /^SELECT id, username, email, name, role, client_id, token_version, ativo FROM usuarios WHERE id = \?$/);
    assert.deepEqual(c.params, ['u3']);
});

test('buscarParaTrocaDeEmpresa: so os campos do novo token, sem senha', async () => {
    const db = bancoFalso({ id: 'u4' });
    await Usuarios.buscarParaTrocaDeEmpresa(db, 'u4');
    const c = db.chamadas[0];
    assert.match(c.sql, /^SELECT id, username, email, name, role, client_id FROM usuarios WHERE id = \?$/);
    assert.ok(!/password/i.test(c.sql), 'a troca de empresa nao deve ler a senha');
    assert.deepEqual(c.params, ['u4']);
});

test('buscarPorEmail: compara em minusculas e devolve so o id', async () => {
    const db = bancoFalso({ id: 'u5' });
    await Usuarios.buscarPorEmail(db, 'ana@x.com');
    const c = db.chamadas[0];
    assert.match(c.sql, /^SELECT id FROM usuarios WHERE LOWER\(email\) = \? LIMIT 1$/);
    assert.deepEqual(c.params, ['ana@x.com']);
});

test('criarDono: grava admin ativo, nome nas duas colunas e e-mail como usuario, na ordem do INSERT', async () => {
    const db = bancoFalso();
    await Usuarios.criarDono(db, { id: 'usr_1', nome: 'Ana', email: 'ana@x.com', senhaHash: '$2b$hash' });
    const c = db.chamadas[0];
    assert.equal(c.via, 'dbRun');
    assert.match(c.sql, /^INSERT INTO usuarios \(id, nome, name, username, email, password, role, ativo, password_changed_at, created_at, updated_at\) VALUES \(\?, \?, \?, \?, \?, \?, 'admin', 1,/);
    assert.deepEqual(c.params, ['usr_1', 'Ana', 'Ana', 'ana@x.com', 'ana@x.com', '$2b$hash']);
});

test('remover: apaga so o usuario pedido', async () => {
    const db = bancoFalso();
    await Usuarios.remover(db, 'usr_1');
    assert.equal(db.chamadas[0].via, 'dbRun');
    assert.equal(db.chamadas[0].sql, 'DELETE FROM usuarios WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['usr_1']);
});

test('gravarSenha: grava o hash, tira a troca obrigatoria e marca a data, so para o usuario pedido', async () => {
    const db = bancoFalso();
    await Usuarios.gravarSenha(db, 'u6', '$2b$novo');
    const c = db.chamadas[0];
    assert.equal(c.via, 'dbRun');
    assert.match(c.sql, /^UPDATE usuarios SET password = \?, must_change_password = 0, password_changed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = \?$/);
    assert.deepEqual(c.params, ['$2b$novo', 'u6']);
});

test('girarVersaoDoToken: soma 1 na versao (tratando nula como 0) so para o usuario pedido', async () => {
    const db = bancoFalso();
    await Usuarios.girarVersaoDoToken(db, 'u7');
    const c = db.chamadas[0];
    assert.equal(c.via, 'dbRun');
    assert.equal(c.sql, 'UPDATE usuarios SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?');
    assert.deepEqual(c.params, ['u7']);
});

test('as funcoes devolvem o que o banco devolveu (a rota decide o que fazer com isso)', async () => {
    const db = bancoFalso({ id: 'u8', ativo: 0 });
    assert.deepEqual(await Usuarios.buscarPorId(db, 'u8'), { id: 'u8', ativo: 0 });
    assert.deepEqual(await Usuarios.gravarSenha(db, 'u8', 'h'), { changes: 1 });
});

test('routes/auth.js nao escreve mais SQL de usuarios nem importa database.js: usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'auth.js'), 'utf8');
    assert.ok(!/require\((['"])\.\.\/database\1\)/.test(src), 'auth.js ainda importa database.js');
    assert.ok(!/\b(dbGet|dbRun)\b/.test(src), 'auth.js ainda usa dbGet/dbRun solto');
    assert.ok(!/(FROM|UPDATE|INSERT INTO|DELETE FROM)\s+usuarios\b/i.test(src), 'auth.js ainda tem SQL de usuarios');
    assert.ok(/require\((['"])\.\.\/db\/provedor\1\)/.test(src), 'auth.js deve pedir o banco ao provedor');
    for (const fn of ['buscarPorLogin', 'buscarPorId', 'buscarParaRefresh', 'buscarParaTrocaDeEmpresa', 'buscarPorEmail', 'criarDono', 'remover', 'gravarSenha', 'girarVersaoDoToken']) {
        assert.ok(new RegExp(`Usuarios\\.${fn}\\(`).test(src), `auth.js nao chama Usuarios.${fn}`);
    }
});

test('auditoria e 2FA recebem o banco do provedor, nao um objeto montado na rota', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'auth.js'), 'utf8');
    assert.ok(!/Auditoria\.registrar\(\{/.test(src), 'Auditoria.registrar ainda recebe objeto literal');
    assert.ok(/DoisFatores\.conferirLogin\(db,/.test(src));
});
