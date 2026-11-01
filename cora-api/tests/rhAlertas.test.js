// RH Fase 4 — alertas de vencimento de certificações (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
const HOJE = '2026-11-01';
const mais = (d) => new Date(Date.parse(HOJE + 'T12:00:00Z') + d * 86400000).toISOString().slice(0, 10);
let banco, db, A;
const enviados = [];
const enviar = async (m) => { enviados.push(m); return { mode: 'log' }; };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['a_rh', 'rh'], ['a_adm', 'admin'], ['a_g', 'tech'], ['a_tec', 'tech']]);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, email, username, role, ativo) VALUES ('a_rh_off', 'Off', 'Off', 'off@teste.com', 'off@teste.com', 'rh', 0)`);
    await db.dbRun(`INSERT INTO rh_colaboradores (id, nome, tipo_contrato, situacao, gestor_id) VALUES
        ('col_a', 'Ana Técnica', 'CLT', 'ativo', 'a_g'), ('col_d', 'Desligado', 'CLT', 'desligado', NULL), ('col_r', 'Gestor é RH', 'CLT', 'ativo', 'a_rh')`);
    A = require('../services/rh/alertasCertificacoes');
});
after(async () => { if (banco) await banco.descartar(); });

async function cert(id, colab, validaAte, tipo = 'NR10') {
    await db.dbRun(`INSERT INTO rh_certificacoes (id, colaborador_id, tipo, valida_ate) VALUES (?, ?, ?, ?)`, [id, colab, tipo, validaAte]);
}
const marcos = async (id) => db.dbGet(`SELECT alerta_30_em IS NOT NULL AS m30, alerta_7_em IS NOT NULL AS m7, alerta_0_em IS NOT NULL AS m0 FROM rh_certificacoes WHERE id = ?`, [id]);

T('marco de 30 dias uma vez só; destinatários sem duplicar', async () => {
    await cert('cer_30', 'col_a', mais(25));
    enviados.length = 0;
    let r = await A.rodarAlertas(db, { hoje: HOJE, enviar });
    assert.equal(r.enviados, 1, 'uma certificação alertada');
    assert.equal(r.porMarco[30], 1);
    assert.match(enviados[0].subject, /^Certificação vencendo: NR-10 — Ana Técnica/);
    assert.deepEqual(enviados.map((e) => e.to).sort(), ['a_adm@teste.com', 'a_g@teste.com', 'a_rh@teste.com'], 'um e-mail por destinatário');
    r = await A.rodarAlertas(db, { hoje: HOJE, enviar });
    assert.equal(r.enviados, 0, 'segunda rodada no mesmo dia');
    assert.deepEqual(await marcos('cer_30'), { m30: true, m7: false, m0: false });
    r = await A.rodarAlertas(db, { hoje: mais(20), enviar }); // faltam 5 dias
    assert.equal(r.porMarco[7], 1);
});

T('já vencida ao cadastrar: só o alerta de vencida, três marcos marcados', async () => {
    await cert('cer_venc', 'col_a', mais(-3), 'NR35');
    enviados.length = 0;
    const r = await A.rodarAlertas(db, { hoje: HOJE, enviar });
    assert.equal(r.porMarco[0], 1);
    assert.equal(r.porMarco[30] + r.porMarco[7], 0);
    assert.match(enviados.find((e) => /NR-35/.test(e.subject)).subject, /^Certificação vencida: NR-35/);
    assert.deepEqual(await marcos('cer_venc'), { m30: true, m7: true, m0: true });
});

T('sem validade e colaborador desligado não geram alerta; gestor RH não duplica', async () => {
    await cert('cer_nunca', 'col_a', null, 'CNH');
    await cert('cer_desl', 'col_d', mais(2));
    await cert('cer_rh', 'col_r', mais(3));
    enviados.length = 0;
    await A.rodarAlertas(db, { hoje: HOJE, enviar });
    assert.ok(!enviados.some((e) => /CNH|Desligado/.test(e.subject)));
    const doRh = enviados.filter((e) => /Gestor é RH/.test(e.subject)).map((e) => e.to);
    assert.deepEqual(doRh.sort(), ['a_adm@teste.com', 'a_rh@teste.com'], 'a_rh (também gestor) recebe uma vez');
});

T('SMTP fora: o marco não é gravado e a próxima rodada tenta de novo', async () => {
    await cert('cer_smtp', 'col_a', mais(6), 'NR12');
    const falha = async () => ({ mode: 'falhou' });
    let r = await A.rodarAlertas(db, { hoje: HOJE, enviar: falha });
    assert.deepEqual(await marcos('cer_smtp'), { m30: false, m7: false, m0: false });
    enviados.length = 0;
    r = await A.rodarAlertas(db, { hoje: HOJE, enviar });
    assert.ok(enviados.some((e) => /NR-12/.test(e.subject)));
    assert.deepEqual(await marcos('cer_smtp'), { m30: true, m7: true, m0: false });
});
