'use strict';
// PR 4.18: o SQL dos usuarios da equipe, que saiu de routes/crm.js, roda em PostgreSQL de verdade.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Dados;
const ids = (linhas) => linhas.map((l) => l.id).sort();

async function criar(id, extra = {}) {
    const u = { name: id, nome: id, email: id + '@x.com', username: id + '@x.com', role: 'tech', ativo: 1, ...extra };
    await db.dbRun('INSERT INTO usuarios (id, name, nome, email, username, password, role, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [id, u.name, u.nome, u.email, u.username, 'hash-' + id, u.role, u.ativo]);
}

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    // `usuarios.name` so existe em producao por script de seed (nenhum schema versionado cria a coluna); aqui garantimos.
    await db.dbRun('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS name TEXT');
    Dados = require('../services/usuarios/usuariosDados');
    await criar('pg_ana', { role: 'admin' });
    await criar('pg_beto');
    await criar('pg_sa1', { role: 'superadmin' });
});
after(async () => { if (banco) await banco.descartar(); });

T('PG usuarios: listar traz as colunas publicas e as da lixeira, sem senha', async () => {
    const linhas = await Dados.listar(db);
    assert.deepEqual(ids(linhas).filter((i) => i.startsWith('pg_')), ['pg_ana', 'pg_beto', 'pg_sa1']);
    const ana = linhas.find((l) => l.id === 'pg_ana');
    assert.equal(ana.role, 'admin');
    assert.ok('excluido_em' in ana && 'excluido_por' in ana && 'must_change_password' in ana);
    assert.equal('password' in ana, false);
});

T('PG usuarios: resumo, paraReset, paraExclusao e publicoPorId devolvem a linha certa', async () => {
    assert.deepEqual({ ...(await Dados.resumo(db, 'pg_ana')) }, { id: 'pg_ana', role: 'admin' });
    assert.equal(await Dados.resumo(db, 'nao_existe'), undefined);
    const reset = await Dados.paraReset(db, 'pg_beto');
    assert.equal(reset.password, 'hash-pg_beto');
    assert.equal(reset.email, 'pg_beto@x.com');
    const exclusao = await Dados.paraExclusao(db, 'pg_beto');
    assert.equal(exclusao.password, 'hash-pg_beto');
    const publico = await Dados.publicoPorId(db, 'pg_beto');
    assert.equal(publico.name, 'pg_beto');
    assert.equal('password' in publico, false);
});

T('PG usuarios: emailEmUso ignora o proprio usuario e acha o de outro', async () => {
    assert.equal(await Dados.emailEmUso(db, 'pg_ana@x.com', 'pg_ana'), undefined);
    assert.equal((await Dados.emailEmUso(db, 'pg_ana@x.com', 'pg_beto')).id, 'pg_ana');
    assert.equal(await Dados.emailEmUso(db, 'ninguem@x.com', 'pg_beto'), undefined);
});

T('PG usuarios: atualizar muda so as colunas pedidas e mexe no updated_at', async () => {
    const antes = await Dados.publicoPorId(db, 'pg_beto');
    const n = await Dados.atualizar(db, 'pg_beto', { name: 'Beto Novo', nome: 'Beto Novo', email: 'beto.novo@x.com', username: 'beto.novo@x.com', role: 'financeiro', client_id: 'cli_7' });
    assert.equal(n, 6);
    const depois = await Dados.publicoPorId(db, 'pg_beto');
    assert.equal(depois.name, 'Beto Novo');
    assert.equal(depois.email, 'beto.novo@x.com');
    assert.equal(depois.role, 'financeiro');
    assert.equal(depois.client_id, 'cli_7');
    assert.equal(Number(depois.ativo), Number(antes.ativo), 'ativo nao foi pedido, nao muda');
    assert.equal((await Dados.paraReset(db, 'pg_beto')).password, 'hash-pg_beto', 'senha intacta');
    assert.equal(await Dados.atualizar(db, 'pg_beto', {}), 0);
});

T('PG usuarios: definirSenhaInicial grava o hash e liga a troca obrigatoria', async () => {
    await Dados.definirSenhaInicial(db, 'pg_beto', 'hash-inicial');
    const u = await Dados.paraReset(db, 'pg_beto');
    assert.equal(u.password, 'hash-inicial');
    assert.equal(Number((await Dados.publicoPorId(db, 'pg_beto')).must_change_password), 1);
});

T('PG usuarios: outrosSuperAdminsAtivos conta so Super Admins ativos que nao sao o usuario', async () => {
    assert.equal(await Dados.outrosSuperAdminsAtivos(db, 'pg_sa1'), 0);
    assert.equal(await Dados.outrosSuperAdminsAtivos(db, 'pg_ana'), 1);
    await criar('pg_sa2', { role: 'superadmin' });
    assert.equal(await Dados.outrosSuperAdminsAtivos(db, 'pg_sa1'), 1);
    await Dados.atualizar(db, 'pg_sa2', { ativo: 0 });
    assert.equal(await Dados.outrosSuperAdminsAtivos(db, 'pg_sa1'), 0, 'inativo nao conta');
});

T('PG usuarios: lixeira, restaurar e apagar de vez', async () => {
    await criar('pg_lixo');
    assert.equal(await Dados.infoExclusao(db, 'pg_lixo'), null);
    await Dados.moverParaLixeira(db, 'pg_lixo', 'pg_ana');
    const info = await Dados.infoExclusao(db, 'pg_lixo');
    assert.ok(info && info.excluido_em, 'excluido_em preenchido');
    assert.equal(info.excluido_por, 'pg_ana');
    const linha = (await Dados.listar(db)).find((l) => l.id === 'pg_lixo');
    assert.equal(Number(linha.ativo), 0);
    assert.ok(linha.excluido_em);

    await Dados.restaurar(db, 'pg_lixo', 'hash-restaurado');
    assert.equal(await Dados.infoExclusao(db, 'pg_lixo'), null);
    const volta = await Dados.paraReset(db, 'pg_lixo');
    assert.equal(volta.password, 'hash-restaurado');
    const pub = await Dados.publicoPorId(db, 'pg_lixo');
    assert.equal(Number(pub.ativo), 1);
    assert.equal(Number(pub.must_change_password), 1);

    await db.dbRun('INSERT INTO password_history (usuario_id, password_hash) VALUES (?, ?)', ['pg_lixo', 'h1']);
    await Dados.apagarDefinitivo(db, 'pg_lixo');
    assert.equal(await Dados.resumo(db, 'pg_lixo'), undefined, 'usuario apagado');
    const sobra = await db.dbGet('SELECT COUNT(*) AS n FROM password_history WHERE usuario_id = ?', ['pg_lixo']);
    assert.equal(Number(sobra.n), 0, 'historico de senhas apagado junto');
});
