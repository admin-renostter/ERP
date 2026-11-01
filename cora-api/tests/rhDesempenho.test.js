// RH Fase 4 — indicadores de desempenho do técnico (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, app, db, tk, D;
const atras = (dias, horas = 0) => new Date(Date.now() - dias * 86400000 - horas * 3600000).toISOString();

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['p_rh', 'rh'], ['p_tec', 'tech'], ['p_gestor', 'tech'], ['p_outro', 'tech']]);
    await db.dbRun(`INSERT INTO clientes (id, nome) VALUES ('cli_a', 'Cliente A'), ('cli_b', 'Cliente B')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, sla_resolucao_horas, status) VALUES ('ctr_b', 'cli_b', 'Contrato B', 24, 'Ativo')`);
    const ch = (id, cli, abertura, conclusao, extra = {}) => db.dbRun(
        `INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, data_abertura, data_conclusao, qtd_reaberturas, deleted) VALUES (?, ?, 'p_tec', 't', ?, ?, ?, ?)`,
        [id, cli, abertura, conclusao, extra.reab || 0, extra.deleted || 0]);
    await ch('ch_1', 'cli_a', atras(10, 50), atras(10)); // 50 h, SLA 72 h → dentro
    await ch('ch_2', 'cli_a', atras(5, 10), atras(5), { reab: 1 }); // 10 h → dentro, reaberto
    await ch('ch_3', 'cli_b', atras(3, 30), atras(3)); // 30 h, SLA 24 h → fora
    await ch('ch_4', 'cli_a', atras(1), null); // aberto
    await ch('ch_5', 'cli_a', atras(2, 5), atras(2), { deleted: 1 }); // excluído: ignora
    await ch('ch_6', 'cli_a', atras(200, 5), atras(200)); // fora do mês
    await db.dbRun(`INSERT INTO avaliacoes (id, chamado_id, tecnico_id, nota, created_at) VALUES ('av_1', 'ch_1', 'p_tec', 5, ?), ('av_2', 'ch_2', 'p_tec', 3, ?), ('av_3', 'ch_6', 'p_tec', 1, ?)`,
        [atras(9), atras(4), atras(199)]);
    await db.dbRun(`INSERT INTO rh_colaboradores (id, nome, tipo_contrato, situacao, usuario_id, gestor_id) VALUES
        ('col_p', 'Paulo Técnico', 'CLT', 'ativo', 'p_tec', 'p_gestor'), ('col_s', 'Sem Usuário', 'CLT', 'ativo', NULL, NULL)`);
    await db.dbRun(`INSERT INTO rh_certificacoes (id, colaborador_id, tipo, valida_ate) VALUES ('cer_p1', 'col_p', 'NR10', '2099-01-01'), ('cer_p2', 'col_p', 'NR35', '2000-01-01')`);
    D = require('../services/rh/desempenho');
    app = await startRhApp();
    tk = { rh: app.token('p_rh', 'rh'), gestor: app.token('p_gestor', 'tech'), outro: app.token('p_outro', 'tech') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('indicadores do mês', async () => {
    const i = await D.indicadores(db, { usuarioId: 'p_tec', colaboradorId: 'col_p', dias: 30 });
    assert.equal(i.atendidos.n, 4);
    assert.deepEqual(i.concluidos.ids.sort(), ['ch_1', 'ch_2', 'ch_3']);
    assert.equal(i.tempoMedioHoras, 30);
    assert.equal(i.sla.dentro, 2);
    assert.equal(i.sla.pct, 67);
    assert.deepEqual(i.sla.foraIds, ['ch_3']);
    assert.deepEqual(i.csat, { media: 4, n: 2 });
    assert.equal(i.reaberturas.pct, 33);
    assert.deepEqual(i.reaberturas.ids, ['ch_2']);
    assert.deepEqual(i.certificacoes, { emDia: 1, total: 2 });
});

T('sem dados ou sem usuário: zeros e percentuais nulos', async () => {
    const i = await D.indicadores(db, { usuarioId: null, colaboradorId: 'col_s', dias: 30 });
    assert.equal(i.concluidos.n, 0);
    assert.equal(i.sla.pct, null);
    assert.equal(i.reaberturas.pct, null);
    assert.equal(i.tempoMedioHoras, null);
    assert.deepEqual(i.csat, { media: null, n: 0 });
});

T('rotas: RH e gestor veem; outro técnico não; equipe só RH', async () => {
    let r = await app.call('GET', '/api/rh/colaboradores/col_p/desempenho?periodo=12m', { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.concluidos.n, 4, '12 meses inclui o de 200 dias');
    r = await app.call('GET', '/api/rh/colaboradores/col_p/desempenho?periodo=mes', { tk: tk.gestor });
    assert.equal(r.status, 200);
    r = await app.call('GET', '/api/rh/colaboradores/col_p/desempenho', { tk: tk.outro });
    assert.equal(r.status, 404);
    r = await app.call('GET', '/api/rh/colaboradores/col_p/desempenho?periodo=xx', { tk: tk.rh });
    assert.equal(r.status, 400);
    r = await app.call('GET', '/api/rh/desempenho/equipe?periodo=mes', { tk: tk.rh });
    assert.equal(r.status, 200);
    const p = r.body.data.find((x) => x.colaborador_id === 'col_p');
    assert.deepEqual([p.nome, p.concluidos, p.slaPct, p.csat], ['Paulo Técnico', 3, 67, 4]);
    assert.ok(!r.body.data.some((x) => x.colaborador_id === 'col_s'), 'sem usuário não entra');
    r = await app.call('GET', '/api/rh/desempenho/equipe', { tk: tk.gestor });
    assert.equal(r.status, 403);
    r = await app.call('GET', '/api/rh/colaboradores/col_p/desempenho/chamados?ids=ch_1,ch_3,ch_x', { tk: tk.rh });
    assert.deepEqual(r.body.data.map((c) => c.id).sort(), ['ch_1', 'ch_3']);
});
