'use strict';
// Usuario com perfil Cliente <-> cadastro do cliente, em PostgreSQL de verdade: cadastro junto (e desfazer se o usuario falhar),
// CPF/CNPJ invalido ou repetido, e a atualizacao automatica nos dois sentidos (so o que mudou, so com 1 usuario ligado).
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, UC;
const tenant = 'tnt_default';
const CNPJ = '11222333000181';
const CPF = '52998224725';
let n = 0;
const novoId = () => 'cli_uc' + (++n);
const lerJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const cliente = (id) => db.dbGet('SELECT * FROM clientes WHERE id = ?', [id]);
const usuario = (id) => db.dbGet('SELECT * FROM usuarios WHERE id = ?', [id]);

// Cria o usuario direto no banco (o convite por e-mail nao faz parte deste teste).
const criarUsuario = async ({ name, email, role, id, clientId }) => {
    await db.dbRun('INSERT INTO usuarios (id, nome, name, email, username, role, client_id, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, 1)', [id, name, name, email, email, role, clientId || null]);
    return { usuario: { id, name, email, role, client_id: clientId || null }, conviteEmail: 'teste' };
};
const formCliente = (extra = {}) => ({ nome: 'Padaria Uc Ltda', fantasia: 'Padaria Uc', cnpj_cpf: '11.222.333/0001-81', telefone: '(11) 3333-4444', cidade: 'Santos', estado: 'sp', ...extra });
const pedir = (id, email, cli, extra = {}) => ({
    usuario: { name: 'Rebeca Uc', email, role: 'cliente', id }, cliente: cli, tenantId: tenant, criadoPor: null, criarUsuario, novoId, ...extra,
});
const falha = async (fn, status, code) => {
    await assert.rejects(fn, (e) => { assert.equal(e.status, status, `status ${e.status} ${e.message}`); if (code) assert.equal(e.code, code); return true; });
};

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    UC = require('../services/usuarios/usuarioCliente');
});
after(async () => { if (banco) await banco.descartar(); });

T('criarComCliente: o cliente nasce primeiro, ligado ao usuario, com e-mail e responsavel do usuario', async () => {
    const r = await UC.criarComCliente(db, pedir('u_uc1', 'Rebeca.Uc@Exemplo.com', formCliente()));
    assert.equal(r.cliente.nome, 'Padaria Uc Ltda');
    const c = await cliente(r.cliente.id);
    assert.equal(c.email, 'rebeca.uc@exemplo.com');
    assert.equal(c.cnpj_cpf, '11.222.333/0001-81');
    assert.equal(c.cnpj, '11.222.333/0001-81');
    assert.equal(c.estado, 'SP');
    assert.equal(c.tenant_id, tenant);
    const dados = lerJson(c.dados_json);
    assert.equal(dados.contato, 'Rebeca Uc');
    assert.equal(dados.origem, 'usuarios');
    assert.equal((await usuario('u_uc1')).client_id, r.cliente.id);
});

T('criarComCliente: CPF vale e fica formatado', async () => {
    const r = await UC.criarComCliente(db, pedir('u_uc2', 'cpf.uc@exemplo.com', formCliente({ nome: 'Pessoa Fisica Uc', cnpj_cpf: CPF })));
    assert.equal((await cliente(r.cliente.id)).cnpj_cpf, '529.982.247-25');
});

T('criarComCliente: documento invalido, nome vazio e perfil errado sao 400 e nada e gravado', async () => {
    const antes = Number((await db.dbGet('SELECT COUNT(*) AS n FROM clientes')).n);
    await falha(() => UC.criarComCliente(db, pedir('u_uc3', 'a3@exemplo.com', formCliente({ cnpj_cpf: '11.222.333/0001-82' }))), 400, 'CLIENTE_DOCUMENTO');
    await falha(() => UC.criarComCliente(db, pedir('u_uc3', 'a3@exemplo.com', formCliente({ nome: '  ' }))), 400, 'CLIENTE_NOME');
    await falha(() => UC.criarComCliente(db, { ...pedir('u_uc3', 'a3@exemplo.com', formCliente()), usuario: { name: 'X', email: 'a3@exemplo.com', role: 'tech', id: 'u_uc3' } }), 400, 'PERFIL_NAO_CLIENTE');
    assert.equal(Number((await db.dbGet('SELECT COUNT(*) AS n FROM clientes')).n), antes);
    assert.equal(await usuario('u_uc3'), undefined);
});

T('criarComCliente: o mesmo CPF/CNPJ (formatado ou nao) no tenant e 409; em outro tenant vale', async () => {
    await falha(() => UC.criarComCliente(db, pedir('u_uc4', 'a4@exemplo.com', formCliente({ nome: 'Outra Padaria', cnpj_cpf: CNPJ }))), 409, 'CLIENTE_DUPLICADO');
    assert.equal(await usuario('u_uc4'), undefined);
    const r = await UC.criarComCliente(db, pedir('u_uc5', 'a5@exemplo.com', formCliente({ nome: 'Padaria de Outro Tenant' }), { tenantId: 'tnt_outro' }));
    assert.equal((await cliente(r.cliente.id)).tenant_id, 'tnt_outro');
});

T('criarComCliente: cliente excluido nao bloqueia o documento', async () => {
    await db.dbRun("UPDATE clientes SET status = 'excluido' WHERE cnpj_cpf = '529.982.247-25'");
    const r = await UC.criarComCliente(db, pedir('u_uc6', 'a6@exemplo.com', formCliente({ nome: 'Pessoa Fisica Volta', cnpj_cpf: CPF })));
    assert.ok(r.cliente.id);
});

T('criarComCliente: se o usuario falha, o cliente recem-criado vai para excluido', async () => {
    let idCriado;
    const quebrado = async (p) => { idCriado = p.clientId; throw Object.assign(new Error('E-mail ja cadastrado'), { status: 409 }); };
    await falha(() => UC.criarComCliente(db, pedir('u_uc7', 'a7@exemplo.com', formCliente({ nome: 'Padaria Fantasma', cnpj_cpf: '45.723.174/0001-10' }), { criarUsuario: quebrado })), 409);
    assert.ok(idCriado);
    assert.equal((await cliente(idCriado)).status, 'excluido');
});

async function par(sufixo) {
    const r = await UC.criarComCliente(db, pedir('u_ps' + sufixo, `par${sufixo}@exemplo.com`, formCliente({ nome: 'Empresa Par ' + sufixo, cnpj_cpf: require('./_cnpjs')[sufixo] })));
    return { uid: 'u_ps' + sufixo, cid: r.cliente.id };
}

T('usuario -> cliente: e-mail e nome acompanham; so o que mudou', async () => {
    const { uid, cid } = await par(0);
    await db.dbRun("UPDATE clientes SET telefone = '999' WHERE id = ?", [cid]);
    const antes = await UC.fotoDoUsuario(db, uid);
    const alt = { name: 'Nome Novo', nome: 'Nome Novo', email: 'novo.par0@exemplo.com', username: 'novo.par0@exemplo.com' };
    await require('../services/usuarios/usuariosDados').atualizar(db, uid, alt);
    const r = await UC.sincronizarDoUsuario(db, tenant, antes, alt);
    assert.deepEqual(r.campos.sort(), ['contato', 'email']);
    const c = await cliente(cid);
    assert.equal(c.email, 'novo.par0@exemplo.com');
    assert.equal(lerJson(c.dados_json).contato, 'Nome Novo');
    assert.equal(c.telefone, '999');
    assert.equal(c.nome, 'Empresa Par 0');
});

T('usuario -> cliente: editar so o ativo nao mexe no cliente; perfil que nao e cliente nao sincroniza', async () => {
    const { uid, cid } = await par(1);
    const antes = await UC.fotoDoUsuario(db, uid);
    assert.equal(await UC.sincronizarDoUsuario(db, tenant, antes, { ativo: 0 }), null);
    assert.equal(await UC.sincronizarDoUsuario(db, tenant, antes, { role: 'tech', email: 'x@exemplo.com' }), null);
    assert.equal((await cliente(cid)).email, 'par1@exemplo.com');
});

T('usuario -> cliente: a tela manda todos os campos a cada edicao; o que nao mudou nao sobrescreve o cliente', async () => {
    const { uid, cid } = await par(10);
    await db.dbRun("UPDATE clientes SET email = 'financeiro10@exemplo.com' WHERE id = ?", [cid]);
    const antes = await UC.fotoDoUsuario(db, uid);
    const r = await UC.sincronizarDoUsuario(db, tenant, antes, { name: antes.name, email: antes.email, role: 'cliente', ativo: 1 });
    assert.equal(r, null);
    assert.equal((await cliente(cid)).email, 'financeiro10@exemplo.com');
});

T('usuario -> cliente: dois usuarios ligados ao mesmo cliente nao sincronizam (nao ha como saber qual vale)', async () => {
    const { uid, cid } = await par(2);
    await criarUsuario({ name: 'Segundo', email: 'segundo2@exemplo.com', role: 'cliente', id: 'u_ps2b', clientId: cid });
    const antes = await UC.fotoDoUsuario(db, uid);
    assert.equal(await UC.sincronizarDoUsuario(db, tenant, antes, { email: 'mudou2@exemplo.com' }), null);
    assert.equal((await cliente(cid)).email, 'par2@exemplo.com');
});

T('usuario -> cliente: religar a outro cliente nao sobrescreve os dados dele', async () => {
    const { uid, cid } = await par(3);
    const outro = await par(4);
    const antes = await UC.fotoDoUsuario(db, uid);
    assert.equal(await UC.sincronizarDoUsuario(db, tenant, antes, { client_id: outro.cid, email: 'religou@exemplo.com' }), null);
    assert.equal((await cliente(outro.cid)).email, 'par4@exemplo.com');
    assert.equal((await cliente(cid)).email, 'par3@exemplo.com');
});

T('usuario -> cliente: falha ao gravar no cliente nao derruba a edicao do usuario', async () => {
    const { uid } = await par(5);
    const antes = await UC.fotoDoUsuario(db, uid);
    const quebrado = { dbGet: async () => { throw new Error('banco fora'); }, dbAll: async () => { throw new Error('banco fora'); }, dbRun: async () => { throw new Error('banco fora'); } };
    const log = console.error; console.error = () => {};
    try { assert.equal(await UC.sincronizarDoUsuario(quebrado, tenant, antes, { email: 'x5@exemplo.com' }), null); } finally { console.error = log; }
});

T('cliente -> usuario: e-mail e responsavel acompanham o usuario', async () => {
    const { uid, cid } = await par(6);
    const plano = await UC.planejarDoCliente(db, tenant, cid, { email: 'Cliente.Novo6@Exemplo.com', dados: { contato: 'Contato Novo' }, telefone: '1' });
    assert.deepEqual(plano.campos.sort(), ['email', 'nome']);
    const r = await UC.aplicarDoCliente(db, plano);
    assert.equal(r.usuarioId, uid);
    const u = await usuario(uid);
    assert.equal(u.email, 'cliente.novo6@exemplo.com');
    assert.equal(u.username, 'cliente.novo6@exemplo.com');
    assert.equal(u.name, 'Contato Novo');
    assert.equal(u.nome, 'Contato Novo');
});

T('cliente -> usuario: e-mail que ja e de outro usuario e 409 antes de gravar', async () => {
    const { cid } = await par(7);
    await falha(() => UC.planejarDoCliente(db, tenant, cid, { email: 'PAR1@exemplo.com' }), 409, 'EMAIL_EM_USO');
});

T('cliente -> usuario: sem mudanca, sem usuario, ou com e-mail invalido nao ha o que sincronizar', async () => {
    const { cid } = await par(8);
    assert.equal(await UC.planejarDoCliente(db, tenant, cid, { telefone: '1' }), null);
    assert.equal(await UC.planejarDoCliente(db, tenant, cid, { email: 'par8@exemplo.com' }), null);
    assert.equal(await UC.planejarDoCliente(db, tenant, cid, { email: 'nao-e-email' }), null);
    await db.dbRun("INSERT INTO clientes (id, nome, email, tenant_id) VALUES ('cli_sem_user', 'Sem Usuario', 'x@exemplo.com', ?)", [tenant]);
    assert.equal(await UC.planejarDoCliente(db, tenant, 'cli_sem_user', { email: 'y@exemplo.com' }), null);
    assert.equal(await UC.aplicarDoCliente(db, null), null);
});

T('cliente -> usuario: usuario na lixeira nao conta como ligado', async () => {
    const { uid, cid } = await par(9);
    await db.dbRun('UPDATE usuarios SET excluido_em = CURRENT_TIMESTAMP WHERE id = ?', [uid]);
    assert.equal(await UC.planejarDoCliente(db, tenant, cid, { email: 'lixeira9@exemplo.com' }), null);
});
