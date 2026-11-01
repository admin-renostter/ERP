// RH Fase 3 — ficha, ativação com usuário do ERP e desligamento (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
const T = disponivel ? test : test.skip;
let banco, app, db, tk;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['m_rh', 'rh'], ['m_gestor', 'tech'], ['m_tec', 'tech']]);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, email, username, role, ativo) VALUES ('m_super', 'Super', 'Super', 'super@x.com', 'super@x.com', 'superadmin', 1)`);
    await criarUsuarios(db.dbRun, [['m_adm', 'admin']]);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, email, username, role, ativo) VALUES ('m_exist', 'Exist', 'Exist', 'existe@x.com', 'existe@x.com', 'tech', 1)`);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, email, username, role, ativo, excluido_em) VALUES ('m_lix', 'Lix', 'Lix', 'lixeira@x.com', 'lixeira@x.com', 'tech', 1, CURRENT_TIMESTAMP)`);
    app = await startRhApp({ revogacao: true });
    tk = { rh: app.token('m_rh', 'rh'), gestor: app.token('m_gestor', 'tech'), tec: app.token('m_tec', 'tech') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

const C = () => require('../services/rh/colaboradores');
async function colaborador(extra = {}) {
    const { campos } = C().validarDadosColaborador({ nome: 'Col', tipo_contrato: 'CLT', admissao: '2026-11-10', cpf: '529.982.247-25', salario: '4000',
        perfil_erp: 'tecnico', gestor_id: 'm_gestor', email: `c${Math.random().toString(16).slice(2, 8)}@x.com`, ...extra });
    const id = 'col_' + Math.random().toString(16).slice(2, 14).padEnd(12, '0');
    const cols = Object.keys(campos);
    await db.dbRun(`INSERT INTO rh_colaboradores (id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`, [id, ...cols.map((k) => campos[k])]);
    return id;
}

T('lista e ficha: RH vê salário e CPF mascarado; gestor vê sem sensíveis; técnico qualquer não', async () => {
    const id = await colaborador();
    let r = await app.call('GET', '/api/rh/colaboradores', { tk: tk.rh });
    assert.equal(r.status, 200);
    const item = r.body.data.find((x) => x.id === id);
    assert.equal(item.cpf_mascarado, '***.***.***-25');
    assert.equal(item.cpf_cifrado, undefined);
    assert.equal(item.salario, undefined, 'lista nunca traz salário');
    assert.match(item.email, /^c\*\*\*@x\.com$/, 'e-mail mascarado na lista');
    assert.equal(item.usuario_id, undefined);
    r = await app.call('GET', `/api/rh/colaboradores/${id}`, { tk: tk.rh });
    assert.equal(r.body.data.salario, '4000');
    r = await app.call('GET', `/api/rh/colaboradores/${id}`, { tk: tk.gestor });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.salario, undefined);
    assert.equal(r.body.data.arquivos, undefined);
    assert.equal(r.body.data.cpf_mascarado, undefined, 'gestor não vê nem o CPF mascarado');
    assert.equal(r.body.data.motivo_desligamento, undefined);
    r = await app.call('GET', '/api/rh/colaboradores', { tk: tk.gestor });
    assert.ok(r.body.data.every((x) => x.gestor_id === 'm_gestor'));
    r = await app.call('GET', `/api/rh/colaboradores/${id}`, { tk: tk.tec });
    assert.equal(r.status, 404);
    r = await app.call('PATCH', `/api/rh/colaboradores/${id}`, { tk: tk.gestor, body: { cargo: 'X' } });
    assert.equal(r.status, 403);
    r = await app.call('PATCH', `/api/rh/colaboradores/${id}`, { tk: tk.rh, body: { cargo: 'Técnico líder', salario: '4500' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.cargo, 'Técnico líder');
    assert.equal(r.body.data.salario, '4500');
});

T('ver CPF completo é auditado', async () => {
    const id = await colaborador({ cpf: '111.444.777-35' });
    let r = await app.call('POST', `/api/rh/colaboradores/${id}/cpf`, { tk: tk.gestor });
    assert.equal(r.status, 403);
    r = await app.call('POST', `/api/rh/colaboradores/${id}/cpf`, { tk: tk.rh });
    assert.equal(r.body.data.cpf, '11144477735');
    const log = await db.dbGet(`SELECT user_id FROM logs_auditoria WHERE acao = 'RH_CPF_VISUALIZADO' AND entidade_id = ?`, [id]);
    assert.equal(log.user_id, 'm_rh');
});

T('ativar cria usuário com convite; e-mail existente vincula; e-mail na lixeira → 409', async () => {
    const id = await colaborador({ email: 'novo.tec@x.com', cpf: '' });
    let r = await app.call('POST', `/api/rh/colaboradores/${id}/ativar`, { tk: tk.rh });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.situacao, 'ativo');
    const u = await db.dbGet(`SELECT id, role, must_change_password FROM usuarios WHERE email = 'novo.tec@x.com'`);
    assert.equal(u.role, 'tech');
    assert.equal(Number(u.must_change_password), 1);
    assert.equal(r.body.data.usuario_id, u.id);
    assert.equal(r.body.conviteEmail, 'log');
    r = await app.call('POST', `/api/rh/colaboradores/${id}/ativar`, { tk: tk.rh });
    assert.equal(r.status, 409, 'já ativo');

    const id2 = await colaborador({ email: 'EXISTE@x.com', cpf: '' });
    const n = Number((await db.dbGet(`SELECT COUNT(*) AS n FROM usuarios`)).n);
    r = await app.call('POST', `/api/rh/colaboradores/${id2}/ativar`, { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.usuario_id, 'm_exist');
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM usuarios`)).n), n);

    const id3 = await colaborador({ email: 'lixeira@x.com', cpf: '' });
    r = await app.call('POST', `/api/rh/colaboradores/${id3}/ativar`, { tk: tk.rh });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /excluído/);
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_colaboradores WHERE id = ?`, [id3])).situacao, 'em_admissao');

    const id4 = await colaborador({ email: '', perfil_erp: 'nenhum', cpf: '' });
    r = await app.call('POST', `/api/rh/colaboradores/${id4}/ativar`, { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.usuario_id, null);
});

T('desligar exige motivo, desativa o usuário e derruba a sessão', async () => {
    const id = await colaborador({ email: 'sai@x.com', cpf: '' });
    let r = await app.call('POST', `/api/rh/colaboradores/${id}/ativar`, { tk: tk.rh });
    const uid = r.body.data.usuario_id;
    const tkDele = app.token(uid, 'tech');
    r = await app.call('GET', '/api/rh/colaboradores', { tk: tkDele });
    assert.notEqual(r.status, 401, 'token vale antes');
    r = await app.call('POST', `/api/rh/colaboradores/${id}/desligar`, { tk: tk.rh, body: { data: '2026-12-01' } });
    assert.equal(r.status, 400);
    r = await app.call('POST', `/api/rh/colaboradores/${id}/desligar`, { tk: tk.rh, body: { data: '2026-12-01', motivo: 'Pedido de demissão' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.situacao, 'desligado');
    assert.equal(String(r.body.data.desligamento).slice(0, 10), '2026-12-01');
    assert.equal(Number((await db.dbGet(`SELECT ativo FROM usuarios WHERE id = ?`, [uid])).ativo), 0);
    r = await app.call('GET', '/api/rh/colaboradores', { tk: tkDele });
    assert.equal(r.status, 401, 'sessão revogada');
    r = await app.call('POST', `/api/rh/colaboradores/${id}/situacao`, { tk: tk.rh, body: { situacao: 'ativo' } });
    assert.equal(r.status, 409, 'desligado não volta por aqui');
});

T('situação: ativo ↔ afastado/férias', async () => {
    const id = await colaborador({ cpf: '', perfil_erp: 'nenhum' });
    await app.call('POST', `/api/rh/colaboradores/${id}/ativar`, { tk: tk.rh });
    let r = await app.call('POST', `/api/rh/colaboradores/${id}/situacao`, { tk: tk.rh, body: { situacao: 'ferias' } });
    assert.equal(r.body.data.situacao, 'ferias');
    r = await app.call('POST', `/api/rh/colaboradores/${id}/situacao`, { tk: tk.rh, body: { situacao: 'desligado' } });
    assert.equal(r.status, 400);
});

T('rh não libera acesso Admin/RH; e-mail de Super Admin nunca é vinculado', async () => {
    const id = await colaborador({ email: 'novo.adm@x.com', perfil_erp: 'admin', cpf: '' });
    let r = await app.call('POST', `/api/rh/colaboradores/${id}/ativar`, { tk: tk.rh });
    assert.equal(r.status, 403);
    r = await app.call('PATCH', `/api/rh/colaboradores/${id}`, { tk: tk.rh, body: { perfil_erp: 'rh' } });
    assert.equal(r.status, 403);
    r = await app.call('POST', `/api/rh/colaboradores/${id}/ativar`, { tk: app.token('m_adm', 'admin') });
    assert.equal(r.status, 200);
    assert.equal((await db.dbGet(`SELECT role FROM usuarios WHERE email = 'novo.adm@x.com'`)).role, 'admin');

    const id2 = await colaborador({ email: 'super@x.com', perfil_erp: 'tecnico', cpf: '' });
    r = await app.call('POST', `/api/rh/colaboradores/${id2}/ativar`, { tk: tk.rh });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'RH_USUARIO_CONFLITO');
    assert.equal(Number((await db.dbGet(`SELECT ativo FROM usuarios WHERE id = 'm_super'`)).ativo), 1);
});

T('acesso criado: e-mail e perfil mudam só em Usuários; gestor precisa existir', async () => {
    const id = await colaborador({ email: 'trava@x.com', cpf: '' });
    await app.call('POST', `/api/rh/colaboradores/${id}/ativar`, { tk: tk.rh });
    let r = await app.call('PATCH', `/api/rh/colaboradores/${id}`, { tk: tk.rh, body: { email: 'outro@x.com' } });
    assert.equal(r.status, 409);
    r = await app.call('PATCH', `/api/rh/colaboradores/${id}`, { tk: tk.rh, body: { email: 'trava@x.com', cargo: 'Ok' } });
    assert.equal(r.status, 200, 'mesmo e-mail passa');
    r = await app.call('PATCH', `/api/rh/colaboradores/${id}`, { tk: tk.rh, body: { gestor_id: 'nao_existe' } });
    assert.equal(r.status, 400);
});

T('recontratação: acesso antigo volta a valer com novo login', async () => {
    const id = await colaborador({ email: 'volta@x.com', cpf: '' });
    let r = await app.call('POST', `/api/rh/colaboradores/${id}/ativar`, { tk: tk.rh });
    const uid = r.body.data.usuario_id;
    await app.call('POST', `/api/rh/colaboradores/${id}/desligar`, { tk: tk.rh, body: { motivo: 'Fim de contrato' } });
    await new Promise((ok) => setTimeout(ok, 1100)); // novo login acontece depois da revogação
    const id2 = await colaborador({ email: 'volta@x.com', cpf: '' });
    r = await app.call('POST', `/api/rh/colaboradores/${id2}/ativar`, { tk: tk.rh });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.usuario_id, uid);
    assert.equal(Number((await db.dbGet(`SELECT ativo FROM usuarios WHERE id = ?`, [uid])).ativo), 1);
    r = await app.call('GET', '/api/rh/colaboradores', { tk: app.token(uid, 'tech') });
    assert.notEqual(r.status, 401, 'token emitido depois da revogação vale');
});
