// RH — acesso total do Super Admin às vagas (PostgreSQL real; pula sem TEST_DATABASE_URL).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

process.env.RH_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhsuper-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
const T = disponivel ? test : test.skip;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 0x20), Buffer.from('\n%%EOF')]);
let banco, app, db, tk;
const VAGA = { titulo: 'Vaga do super', descricao: 'd', tipo_contrato: 'CLT' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['s_sup', 'superadmin'], ['s_adm', 'admin'], ['s_rh', 'rh']]);
    app = await startRhApp();
    tk = { sup: app.token('s_sup', 'superadmin'), adm: app.token('s_adm', 'admin'), rh: app.token('s_rh', 'rh') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

async function vagaAberta(titulo) {
    const c = await app.call('POST', '/api/rh/vagas', { tk: tk.rh, body: { ...VAGA, titulo } });
    await app.call('POST', `/api/rh/vagas/${c.body.data.id}/acao`, { tk: tk.rh, body: { acao: 'enviar' } });
    const r = await app.call('POST', `/api/rh/vagas/${c.body.data.id}/acao`, { tk: tk.adm, body: { acao: 'aprovar' } });
    assert.equal(r.body.data.situacao, 'aberta');
    return r.body.data;
}

T('super edita vaga aberta; admin e rh não', async () => {
    const v = await vagaAberta('Aberta editável');
    assert.equal(v.permissoes.editar, false, 'para quem aprovou (admin) não é editável');
    let r = await app.call('GET', `/api/rh/vagas/${v.id}`, { tk: tk.sup });
    assert.deepEqual([r.body.data.permissoes.editar, r.body.data.permissoes.excluir, r.body.data.permissoes.enviar], [true, true, false]);
    r = await app.call('PATCH', `/api/rh/vagas/${v.id}`, { tk: tk.adm, body: { titulo: 'X' } });
    assert.equal(r.status, 409);
    r = await app.call('PATCH', `/api/rh/vagas/${v.id}`, { tk: tk.sup, body: { titulo: 'Título corrigido', expira_em: '2099-12-31' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.titulo, 'Título corrigido');
    assert.equal(r.body.data.situacao, 'aberta', 'continua publicada');
});

T('super reativa vaga encerrada; admin não', async () => {
    const v = await vagaAberta('Para reativar');
    await app.call('POST', `/api/rh/vagas/${v.id}/acao`, { tk: tk.adm, body: { acao: 'encerrar' } });
    let r = await app.call('POST', `/api/rh/vagas/${v.id}/acao`, { tk: tk.adm, body: { acao: 'reativar' } });
    assert.equal(r.status, 403);
    r = await app.call('POST', `/api/rh/vagas/${v.id}/acao`, { tk: tk.sup, body: { acao: 'reativar' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.situacao, 'aberta');
    assert.equal(r.body.data.encerrada_em, null);
});

T('só super exclui; exclusão leva candidaturas e currículos', async () => {
    const v = await vagaAberta('Para excluir');
    const f = new FormData();
    f.append('nome', 'Ana'); f.append('email', 'ana@x.com'); f.append('curriculo', new Blob([PDF]), 'cv.pdf');
    const c = await app.call('POST', `/api/rh/vagas/${v.id}/candidaturas`, { tk: tk.rh, form: f });
    assert.equal(c.status, 201);
    const arq = await db.dbGet(`SELECT caminho FROM rh_arquivos WHERE dono_id = ?`, [c.body.data.id]);
    assert.ok(fs.existsSync(arq.caminho));

    let r = await app.call('DELETE', `/api/rh/vagas/${v.id}`, { tk: tk.adm });
    assert.equal(r.status, 403);
    r = await app.call('DELETE', `/api/rh/vagas/${v.id}`, { tk: tk.sup });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.candidaturas, 1);
    assert.equal(await db.dbGet(`SELECT id FROM rh_vagas WHERE id = ?`, [v.id]), undefined);
    assert.equal(await db.dbGet(`SELECT id FROM rh_candidaturas WHERE id = ?`, [c.body.data.id]), undefined);
    assert.ok(!fs.existsSync(arq.caminho), 'currículo apagado do disco');
    const log = await db.dbGet(`SELECT user_id FROM logs_auditoria WHERE acao = 'RH_VAGA_EXCLUIDA' AND entidade_id = ?`, [v.id]);
    assert.equal(log.user_id, 's_sup');
    r = await app.call('DELETE', `/api/rh/vagas/${v.id}`, { tk: tk.sup });
    assert.equal(r.status, 404);
});
