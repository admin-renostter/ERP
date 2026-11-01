// RH Fase 4 — certificações: situação, validação e API (PostgreSQL real para as rotas).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { load } = require('./_stubs');
const { disponivel, prepararBanco } = require('./_pg');

process.env.RH_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhcert-'));
const Cert = load('services/rh/certificacoes');
const erroCom = (code, status) => (e) => e.code === code && (!status || e.status === status);
const mais = (hoje, d) => new Date(Date.parse(hoje + 'T12:00:00Z') + d * 86400000).toISOString().slice(0, 10);

test('situação pela data de validade', () => {
    const hoje = '2026-11-01';
    assert.deepEqual(Cert.situacaoCertificacao(mais(hoje, 31), hoje), { situacao: 'valida', dias: 31 });
    assert.deepEqual(Cert.situacaoCertificacao(mais(hoje, 30), hoje), { situacao: 'vencendo', dias: 30 });
    assert.deepEqual(Cert.situacaoCertificacao(mais(hoje, 1), hoje), { situacao: 'vencendo', dias: 1 });
    assert.deepEqual(Cert.situacaoCertificacao(hoje, hoje), { situacao: 'vencida', dias: 0 });
    assert.deepEqual(Cert.situacaoCertificacao(mais(hoje, -5), hoje), { situacao: 'vencida', dias: -5 });
    assert.deepEqual(Cert.situacaoCertificacao(null, hoje), { situacao: 'valida', dias: null });
    assert.match(Cert.hojeBrasil(), /^\d{4}-\d{2}-\d{2}$/);
});

test('validação', () => {
    assert.throws(() => Cert.validarCertificacao({ tipo: 'XX' }), erroCom('RH_CERTIFICACAO_INVALIDA', 400));
    assert.throws(() => Cert.validarCertificacao({ tipo: 'OUTRO' }), erroCom('RH_CERTIFICACAO_INVALIDA', 400));
    assert.throws(() => Cert.validarCertificacao({ tipo: 'NR10', valida_ate: '31/12/2026' }), erroCom('RH_CERTIFICACAO_INVALIDA', 400));
    assert.throws(() => Cert.validarCertificacao({ tipo: 'NR10', valida_ate: '2026-02-31' }), erroCom('RH_CERTIFICACAO_INVALIDA', 400), 'dia inexistente');
    const { campos } = Cert.validarCertificacao({ tipo: 'NR35', numero: ' 123 ', emitida_em: '2026-01-10', valida_ate: '2028-01-10' });
    assert.deepEqual([campos.tipo, campos.numero, campos.valida_ate], ['NR35', '123', '2028-01-10']);
});

const T = disponivel ? test : test.skip;
let banco, app, db, tk;
before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['q_rh', 'rh'], ['q_gestor', 'tech'], ['q_tec', 'tech'], ['q_outro', 'tech']]);
    await db.dbRun(`INSERT INTO rh_colaboradores (id, nome, tipo_contrato, situacao, gestor_id, usuario_id) VALUES
        ('col_q1', 'Técnico Q', 'CLT', 'ativo', 'q_gestor', 'q_tec'), ('col_q2', 'Outro', 'CLT', 'ativo', NULL, 'q_outro')`);
    await db.dbRun(`INSERT INTO rh_arquivos (id, dono_tipo, dono_id, categoria, caminho, mime, tamanho, sha256) VALUES
        ('arq_q2', 'colaborador', 'col_q2', 'certificado', '/tmp/x', 'application/pdf', 1, 'x'),
        ('arq_q1', 'colaborador', 'col_q1', 'certificado', '/tmp/y', 'application/pdf', 1, 'y')`);
    app = await startRhApp();
    tk = { rh: app.token('q_rh', 'rh'), gestor: app.token('q_gestor', 'tech'), tec: app.token('q_tec', 'tech'), outro: app.token('q_outro', 'tech') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('API: RH cadastra; gestor lê; técnico vê só as próprias; arquivo de outro colaborador recusado', async () => {
    const hoje = Cert.hojeBrasil();
    let r = await app.call('POST', '/api/rh/colaboradores/col_q1/certificacoes', { tk: tk.gestor, body: { tipo: 'NR10', valida_ate: mais(hoje, 10) } });
    assert.equal(r.status, 403);
    r = await app.call('POST', '/api/rh/colaboradores/col_q1/certificacoes', { tk: tk.rh, body: { tipo: 'NR10', valida_ate: mais(hoje, 10), arquivo_id: 'arq_q2' } });
    assert.equal(r.status, 400);
    r = await app.call('POST', '/api/rh/colaboradores/col_q1/certificacoes', { tk: tk.rh, body: { tipo: 'NR10', valida_ate: mais(hoje, 10), arquivo_id: 'arq_q1' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const cer = r.body.data;
    assert.match(cer.id, /^cer_[0-9a-f]{12}$/);
    assert.equal(cer.situacao, 'vencendo');
    r = await app.call('GET', '/api/rh/colaboradores/col_q1/certificacoes', { tk: tk.gestor });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.length, 1);
    r = await app.call('GET', '/api/rh/minhas-certificacoes', { tk: tk.tec });
    assert.equal(r.body.data.length, 1);
    r = await app.call('GET', '/api/rh/minhas-certificacoes', { tk: tk.outro });
    assert.equal(r.body.data.length, 0);
    r = await app.call('GET', '/api/rh/colaboradores/col_q1/certificacoes', { tk: tk.outro });
    assert.equal(r.status, 404);

    await db.dbRun(`UPDATE rh_certificacoes SET alerta_30_em = CURRENT_TIMESTAMP, alerta_7_em = CURRENT_TIMESTAMP WHERE id = ?`, [cer.id]);
    r = await app.call('PATCH', `/api/rh/certificacoes/${cer.id}`, { tk: tk.rh, body: { valida_ate: mais(hoje, 400) } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.situacao, 'valida');
    const row = await db.dbGet(`SELECT alerta_30_em, alerta_7_em, alerta_0_em FROM rh_certificacoes WHERE id = ?`, [cer.id]);
    assert.deepEqual([row.alerta_30_em, row.alerta_7_em, row.alerta_0_em], [null, null, null], 'nova validade zera os marcos');
    r = await app.call('DELETE', `/api/rh/certificacoes/${cer.id}`, { tk: tk.gestor });
    assert.equal(r.status, 403);
    r = await app.call('DELETE', `/api/rh/certificacoes/${cer.id}`, { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.equal((await app.call('GET', '/api/rh/minhas-certificacoes', { tk: tk.tec })).body.data.length, 0);
});
