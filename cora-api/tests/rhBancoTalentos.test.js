// RH Fase 5 — banco de talentos e convite para vaga (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
process.env.RH_UPLOAD_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'rhbt-'));
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 0x20)]);

const T = disponivel ? test : test.skip;
let banco, app, db, tk;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['b_rh', 'rh'], ['b_tec', 'tech']]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, area, requisitos) VALUES
        ('vag_velha', 'Técnico antigo', 'd', 'CLT', 'encerrada', 'Operação', NULL), ('vag_nova', 'Técnico novo', 'd', 'CLT', 'aberta', 'Operação', 'VRF'),
        ('vag_fin', 'Analista', 'd', 'CLT', 'encerrada', 'Financeiro', NULL), ('vag_fechada', 'Fechada', 'd', 'CLT', 'pausada', 'Operação', NULL)`);
    await db.dbRun(`INSERT INTO rh_candidatos (id, nome, email, banco_talentos, consentimento_em, anonimizado_em) VALUES
        ('c_sim', 'Rita Alves', 'rita@x.com', 1, CURRENT_TIMESTAMP, NULL), ('c_nao', 'Sem Consentimento', 'nao@x.com', 0, NULL, NULL),
        ('c_anon', 'Candidato removido', 'anon+c@lgpd.invalid', 0, NULL, CURRENT_TIMESTAMP), ('c_fin', 'Fábio Contas', 'fabio@x.com', 1, CURRENT_TIMESTAMP, NULL)`);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa, curriculo_texto, curriculo_arquivo_id) VALUES
        ('d_sim', 'vag_velha', 'c_sim', 'reprovado', 'experiência com VRF e chiller', NULL), ('d_nao', 'vag_velha', 'c_nao', 'reprovado', 'VRF', NULL),
        ('d_fin', 'vag_fin', 'c_fin', 'reprovado', 'contas a pagar', NULL)`);
    const arq = await require('../services/rh/storage').salvarArquivo(db, { buffer: PDF, nomeOriginal: 'cv rita.pdf', categoria: 'curriculo',
        donoTipo: 'candidatura', donoId: 'd_sim', tenantId: 'tnt_default', enviadoPor: 'b_rh' });
    await db.dbRun(`UPDATE rh_candidaturas SET curriculo_arquivo_id = ? WHERE id = 'd_sim'`, [arq.id]);
    app = await startRhApp();
    tk = { rh: app.token('b_rh', 'rh'), tec: app.token('b_tec', 'tech') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('busca só consentidos e não anonimizados; texto do currículo e área', async () => {
    let r = await app.call('GET', '/api/rh/banco-talentos', { tk: tk.rh });
    assert.deepEqual(r.body.data.map((c) => c.id).sort(), ['c_fin', 'c_sim']);
    r = await app.call('GET', '/api/rh/banco-talentos?busca=vrf', { tk: tk.rh });
    assert.deepEqual(r.body.data.map((c) => c.id), ['c_sim']);
    assert.match(r.body.data[0].email, /^r\*\*\*@x\.com$/);
    r = await app.call('GET', '/api/rh/banco-talentos?area=Financeiro', { tk: tk.rh });
    assert.deepEqual(r.body.data.map((c) => c.id), ['c_fin']);
    r = await app.call('GET', '/api/rh/banco-talentos', { tk: tk.tec });
    assert.equal(r.status, 403);
});

T('convite cria candidatura com o currículo anterior; vaga fechada e duplicata → 409', async () => {
    let r = await app.call('POST', '/api/rh/banco-talentos/c_sim/convidar', { tk: tk.rh, body: { vaga_id: 'vag_fechada' } });
    assert.equal(r.status, 409);
    r = await app.call('POST', '/api/rh/banco-talentos/c_nao/convidar', { tk: tk.rh, body: { vaga_id: 'vag_nova' } });
    assert.equal(r.status, 404, 'sem consentimento não está no banco');
    r = await app.call('POST', '/api/rh/banco-talentos/c_sim/convidar', { tk: tk.rh, body: { vaga_id: 'vag_nova' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const cdt = await db.dbGet(`SELECT * FROM rh_candidaturas WHERE id = ?`, [r.body.data.id]);
    assert.deepEqual([cdt.origem, cdt.etapa], ['banco_talentos', 'recebido']);
    const copia = await db.dbGet(`SELECT dono_id, nome_original FROM rh_arquivos WHERE id = ?`, [cdt.curriculo_arquivo_id]);
    assert.deepEqual([copia.dono_id, copia.nome_original], [cdt.id, 'cv rita.pdf'], 'currículo copiado para a nova candidatura');
    assert.equal(Number(cdt.nota_aderencia), 20, 'aderência recalculada para a nova vaga');
    r = await app.call('POST', '/api/rh/banco-talentos/c_sim/convidar', { tk: tk.rh, body: { vaga_id: 'vag_nova' } });
    assert.equal(r.status, 409);
    assert.match(r.body.error.message || r.body.error, /já participa desta vaga \(etapa "Recebido"\)/);
    const log = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'RH_BANCO_TALENTOS_CONVITE'`);
    assert.equal(Number(log.n), 1);
    // lista mostra em que vagas a pessoa já está
    r = await app.call('GET', '/api/rh/banco-talentos', { tk: tk.rh });
    const sim = r.body.data.find((c) => c.id === 'c_sim');
    assert.ok(sim.participacoes.some((x) => x.vaga_id === 'vag_nova' && x.etapa === 'recebido'));
    // candidatura excluída na vaga: o convite reativa em vez de duplicar
    await db.dbRun(`UPDATE rh_candidaturas SET etapa = 'excluido' WHERE id = ?`, [cdt.id]);
    r = await app.call('POST', '/api/rh/banco-talentos/c_sim/convidar', { tk: tk.rh, body: { vaga_id: 'vag_nova' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.data.id, r.body.data.reativada], [cdt.id, true]);
    assert.equal((await db.dbGet(`SELECT etapa FROM rh_candidaturas WHERE id = ?`, [cdt.id])).etapa, 'recebido');
});

T('busca com % não vira coringa', async () => {
    const r = await app.call('GET', '/api/rh/banco-talentos?busca=%25%25', { tk: tk.rh });
    assert.deepEqual(r.body.data, []);
});
