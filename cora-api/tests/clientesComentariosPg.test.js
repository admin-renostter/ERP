'use strict';
// PR 4.16: o SQL de clientes e de comentarios de chamado, que saiu de routes/crm.js, roda em PostgreSQL de verdade.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Clientes, Comentarios;
const ids = (linhas) => linhas.map((l) => l.id).sort();
const objeto = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Clientes = require('../services/clientes/clientesDados');
    Comentarios = require('../services/chamados/comentariosDados');
});
after(async () => { if (banco) await banco.descartar(); });

const campos = (nome, extra = {}) => ({ nome, fantasia: null, email: null, telefone: null, celular: null, cnpj_cpf: null,
    status: null, endereco: null, cidade: null, estado: null, cep: null, dados_json: undefined, ...extra });

T('PG clientes: inserir grava todas as colunas e buscar devolve a linha', async () => {
    await Clientes.inserir(db, { id: 'cpg_1', tenantId: 'tp1',
        c: campos('Hotel Mar', { fantasia: 'Mar', email: 'a@b.com', cnpj_cpf: '123', cidade: 'SP', dados_json: '{"vip":true}' }) });
    const l = await Clientes.buscar(db, 'cpg_1');
    assert.equal(l.nome, 'Hotel Mar');
    assert.equal(l.fantasia, 'Mar');
    assert.equal(l.cnpj, '123');
    assert.equal(l.cnpj_cpf, '123');
    assert.equal(l.status, 'ativo');
    assert.equal(l.tenant_id, 'tp1');
    assert.deepEqual(objeto(l.dados_json), { vip: true });
});

T('PG clientes: listar traz so o tenant pedido, por nome', async () => {
    await Clientes.inserir(db, { id: 'cpg_2', tenantId: 'tp1', c: campos('Alfa') });
    await Clientes.inserir(db, { id: 'cpg_3', tenantId: 'tp2', c: campos('Outro tenant') });
    const dp1 = await Clientes.listar(db, 'tp1');
    assert.deepEqual(ids(dp1), ['cpg_1', 'cpg_2']);
    assert.deepEqual(dp1.map((c) => c.nome), ['Alfa', 'Hotel Mar'], 'em ordem alfabetica');
    assert.deepEqual(ids(await Clientes.listar(db, 'tp2')), ['cpg_3']);
});

T('PG clientes: existeNoTenant e resumoNoTenant respeitam o tenant', async () => {
    assert.deepEqual(await Clientes.existeNoTenant(db, 'cpg_1', 'tp1'), { id: 'cpg_1' });
    assert.equal(await Clientes.existeNoTenant(db, 'cpg_1', 'tp2'), undefined);
    assert.deepEqual(await Clientes.resumoNoTenant(db, 'cpg_1', 'tp1'), { id: 'cpg_1', nome: 'Hotel Mar' });
});

T('PG clientes: atualizar troca so as colunas pedidas; cnpj_cpf leva a coluna cnpj junto', async () => {
    const n = await Clientes.atualizar(db, 'cpg_1', { cnpj_cpf: '999', cidade: 'RJ' });
    assert.equal(n, 2);
    const l = await Clientes.buscar(db, 'cpg_1');
    assert.equal(l.cnpj, '999');
    assert.equal(l.cnpj_cpf, '999');
    assert.equal(l.cidade, 'RJ');
    assert.equal(l.nome, 'Hotel Mar', 'o que nao foi pedido nao muda');
    assert.equal(l.fantasia, 'Mar');
    assert.ok(l.updated_at, 'updated_at preenchido');
});

T('PG clientes: atualizar com null limpa o campo', async () => {
    await Clientes.atualizar(db, 'cpg_1', { email: null });
    assert.equal((await Clientes.buscar(db, 'cpg_1')).email, null);
});

T('PG clientes: marcarExcluido muda o status e mantem a linha', async () => {
    await Clientes.marcarExcluido(db, 'cpg_2');
    const l = await Clientes.buscar(db, 'cpg_2');
    assert.equal(l.status, 'excluido');
    assert.equal(l.nome, 'Alfa');
});

T('PG comentarios: inserir, buscar, listar do tenant e chamadoDoTenant', async () => {
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, titulo, tenant_id) VALUES ('chpg_1', 'cpg_1', 'Ar sem gelar', 'tp1')`);
    assert.deepEqual(await Comentarios.chamadoDoTenant(db, 'chpg_1', 'tp1'), { id: 'chpg_1' });
    assert.equal(await Comentarios.chamadoDoTenant(db, 'chpg_1', 'tp2'), undefined, 'chamado de outro tenant nao aparece');

    await Comentarios.inserir(db, { id: 'cmpg_1', chamadoId: 'chpg_1', autor: { id: 'u_1', nome: 'Ana', papel: 'admin' },
        texto: 'Liguei para o cliente', interno: true, dadosJson: '{"f":1}', tenantId: 'tp1' });
    await Comentarios.inserir(db, { id: 'cmpg_2', chamadoId: 'chpg_1', autor: { id: 'u_2' }, texto: null, interno: false, tenantId: 'tp1' });

    const c1 = await Comentarios.buscar(db, 'cmpg_1');
    assert.equal(c1.chamado_id, 'chpg_1');
    assert.equal(c1.autor_id, 'u_1');
    assert.equal(c1.autor_nome, 'Ana');
    assert.equal(c1.autor_papel, 'admin');
    assert.equal(c1.texto, 'Liguei para o cliente');
    assert.equal(Number(c1.interno), 1);
    assert.deepEqual(objeto(c1.dados_json), { f: 1 });

    const c2 = await Comentarios.buscar(db, 'cmpg_2');
    assert.equal(c2.texto, '');
    assert.equal(c2.autor_nome, '');
    assert.equal(Number(c2.interno), 0);
    assert.equal(c2.dados_json, null);

    assert.deepEqual(ids(await Comentarios.listarDoTenant(db, 'tp1')), ['cmpg_1', 'cmpg_2']);
    assert.deepEqual(await Comentarios.listarDoTenant(db, 'tp2'), []);
});
