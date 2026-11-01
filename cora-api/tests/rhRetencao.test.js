// RH Fase 5 — retenção e anonimização de candidatos (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
const HOJE = '2026-11-01';
const dia = (d) => new Date(Date.parse(HOJE + 'T12:00:00Z') + d * 86400000).toISOString();
let banco, db, R, arquivoCv;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, encerrada_em) VALUES
        ('vag_ab', 'Aberta', 'd', 'CLT', 'aberta', NULL), ('vag_enc', 'Encerrada', 'd', 'CLT', 'encerrada', ?)`, [dia(-31)]);
    const cand = (id, banco_t = 0) => db.dbRun(`INSERT INTO rh_candidatos (id, nome, email, telefone, linkedin, banco_talentos, consentimento_em)
        VALUES (?, ?, ?, '11999990000', 'linkedin.com/in/x', ?, ${banco_t ? 'CURRENT_TIMESTAMP' : 'NULL'})`, [id, 'Nome ' + id, id + '@x.com', banco_t]);
    const cdt = (id, vaga, candidato, etapa, desde) => db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa, etapa_desde, mensagem, curriculo_texto)
        VALUES (?, ?, ?, ?, ?, 'msg', 'texto do cv')`, [id, vaga, candidato, etapa, desde]);
    await cand('c_31'); await cdt('d_31', 'vag_ab', 'c_31', 'reprovado', dia(-31));
    await cand('c_29'); await cdt('d_29', 'vag_ab', 'c_29', 'reprovado', dia(-29));
    await cand('c_bt', 1); await cdt('d_bt', 'vag_ab', 'c_bt', 'reprovado', dia(-40));
    await cand('c_enc'); await cdt('d_enc', 'vag_enc', 'c_enc', 'triagem', dia(-60));
    await cand('c_mix'); await cdt('d_mix1', 'vag_enc', 'c_mix', 'reprovado', dia(-90)); await cdt('d_mix2', 'vag_ab', 'c_mix', 'entrevista', dia(-90));
    await cand('c_ctr'); await cdt('d_ctr', 'vag_enc', 'c_ctr', 'contratado', dia(-200));
    await cand('c_sem'); // sem candidatura (vaga excluída): conta do cadastro
    await db.dbRun(`UPDATE rh_candidatos SET created_at = ?, updated_at = ? WHERE id = 'c_sem'`, [dia(-45), dia(-45)]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, encerrada_em, updated_at) VALUES ('vag_rej', 'Rejeitada', 'd', 'CLT', 'rejeitada', NULL, ?)`, [dia(-40)]);
    await cand('c_rej'); await cdt('d_rej', 'vag_rej', 'c_rej', 'recebido', dia(-41));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhret-'));
    arquivoCv = path.join(dir, 'cv.pdf'); fs.writeFileSync(arquivoCv, '%PDF-1.4');
    await db.dbRun(`INSERT INTO rh_arquivos (id, dono_tipo, dono_id, categoria, caminho, mime, tamanho, sha256) VALUES ('arq_cv', 'candidatura', 'd_31', 'curriculo', ?, 'application/pdf', 8, 'x')`, [arquivoCv]);
    await db.dbRun(`INSERT INTO rh_eventos (id, candidatura_id, tipo, texto) VALUES ('evt_r', 'd_31', 'anotacao', 'comentário pessoal')`);
    R = require('../services/rh/retencao');
});
after(async () => { if (banco) await banco.descartar(); });

T('cálculo do prazo por candidato', async () => {
    const lista = await R.calcularRetencao(db, { hoje: HOJE });
    const de = Object.fromEntries(lista.map((x) => [x.candidato_id, x]));
    assert.equal(de.c_31.reter_ate, '2026-10-31', 'reprovado em 01/10 + 30 dias');
    assert.ok(de.c_31.reter_ate < HOJE);
    assert.ok(de.c_29.reter_ate > HOJE);
    assert.equal(de.c_bt.reter_ate, '2027-03-22', 'reprovado em 22/09 + 6 meses');
    assert.ok(de.c_enc.reter_ate < HOJE, 'vaga encerrada há 31 dias');
    assert.equal(de.c_mix.motivo, 'em_andamento');
    assert.equal(de.c_mix.reter_ate, null);
    assert.equal(de.c_ctr.motivo, 'contratado');
    assert.ok(de.c_sem.reter_ate < HOJE, 'sem candidatura: prazo pelo cadastro');
    assert.ok(de.c_rej.reter_ate < HOJE, 'vaga rejeitada sem encerrada_em: usa a última atualização');
});

T('simulação não altera; execução anonimiza só vencidos; segunda execução não faz nada', async () => {
    let r = await R.rodarRetencao(db, { hoje: HOJE, simular: true });
    assert.deepEqual(r.vencidos.map((v) => v.candidato_id).sort(), ['c_31', 'c_enc', 'c_rej', 'c_sem']);
    assert.equal(r.anonimizados, 0);
    assert.equal((await db.dbGet(`SELECT nome FROM rh_candidatos WHERE id = 'c_31'`)).nome, 'Nome c_31');

    const auditorias = [];
    r = await R.rodarRetencao(db, { hoje: HOJE, auditar: async (...a) => auditorias.push(a) });
    assert.equal(r.anonimizados, 4);
    const c = await db.dbGet(`SELECT * FROM rh_candidatos WHERE id = 'c_31'`);
    assert.equal(c.nome, 'Candidato removido');
    assert.equal(c.email, 'anon+c_31@lgpd.invalid');
    assert.equal(c.telefone, null); assert.equal(c.linkedin, null);
    assert.ok(c.anonimizado_em);
    const cdt = await db.dbGet(`SELECT etapa, mensagem, curriculo_texto FROM rh_candidaturas WHERE id = 'd_31'`);
    assert.deepEqual([cdt.etapa, cdt.mensagem, cdt.curriculo_texto], ['reprovado', null, null], 'etapa fica para estatística');
    assert.equal((await db.dbGet(`SELECT texto FROM rh_eventos WHERE id = 'evt_r'`)).texto, null);
    assert.ok((await db.dbGet(`SELECT removido_em FROM rh_arquivos WHERE id = 'arq_cv'`)).removido_em);
    assert.ok(!fs.existsSync(arquivoCv), 'currículo apagado');
    assert.ok(!JSON.stringify(auditorias).includes('c_31@x.com'), 'auditoria sem e-mail');
    assert.ok(!JSON.stringify(auditorias).includes('Nome c_31'), 'auditoria sem nome');

    r = await R.rodarRetencao(db, { hoje: HOJE });
    assert.equal(r.anonimizados, 0);
    for (const id of ['c_29', 'c_bt', 'c_mix', 'c_ctr']) {
        assert.equal((await db.dbGet(`SELECT anonimizado_em FROM rh_candidatos WHERE id = ?`, [id])).anonimizado_em, null, id);
    }
});

T('contratado não é anonimizado nem a pedido', async () => {
    await assert.rejects(R.anonimizarCandidato(db, { candidatoId: 'c_ctr', motivo: 'pedido_titular' }), (e) => e.code === 'RH_CANDIDATO_CONTRATADO' && e.status === 409);
});
