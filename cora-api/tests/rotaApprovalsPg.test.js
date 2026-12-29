'use strict';
// PR 4.24: o servico de aprovacoes (services/aprovacoesDados.js), que saiu da rota, roda em PostgreSQL de verdade,
// com os enums approval_status/approval_tier e o datetime('now', ...) do cron traduzido para NOW() - INTERVAL.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Provedor, Aprovacoes;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Provedor = require('../db/provedor');
    Provedor.definirBanco(db);
    Aprovacoes = require('../services/aprovacoesDados');
});
after(async () => {
    if (Provedor) Provedor.restaurarBanco();
    if (banco) await banco.descartar();
});
beforeEach(async () => {
    if (disponivel) await db.dbRun('DELETE FROM pending_approvals');
});

// criado: expressao SQL (sem parametros) para a data de criacao, como NOW() - INTERVAL '3 days'
const inserir = (id, { tier = 'admin', status = 'PENDING', valor = 100, client = 'c1', criado = 'NOW()' } = {}) => db.dbRun(
    `INSERT INTO pending_approvals (id, client_id, requested_by, request_value, original_value, tier, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ${criado})`,
    [id, client, 'u1', valor, valor, tier, status]
);
const ler = (id) => db.dbGet('SELECT * FROM pending_approvals WHERE id = ?', [id]);
const dias = (n) => `NOW() - INTERVAL '${n} days'`;

T('PG listarPendentes e contarAtivas: so PENDING/ESCALATED, escaladas primeiro, depois o tier mais alto e a mais antiga', async () => {
    await inserir('pgap_a', { tier: 'admin', criado: dias(3) });
    await inserir('pgap_b', { tier: 'admin', status: 'ESCALATED', criado: dias(1) });
    await inserir('pgap_c', { tier: 'compliance', criado: dias(1) });
    await inserir('pgap_d', { tier: 'superadmin', criado: dias(2) });
    await inserir('pgap_e', { tier: 'admin', status: 'APPROVED', criado: dias(9) });
    await inserir('pgap_f', { tier: 'admin', criado: dias(5) });
    const r = await Aprovacoes.listarPendentes(db);
    assert.deepEqual(r.map((x) => x.id), ['pgap_b', 'pgap_c', 'pgap_d', 'pgap_f', 'pgap_a']);
    assert.equal(Number(await Aprovacoes.contarAtivas(db)), 5, 'a aprovada nao conta');
});

T('PG historico: filtra por status (inclusive "active"), tier e cliente, do mais novo ao mais antigo, com limite e deslocamento', async () => {
    await inserir('pgap_1', { tier: 'admin', client: 'c1', criado: dias(4) });
    await inserir('pgap_2', { tier: 'compliance', client: 'c2', status: 'APPROVED', criado: dias(3) });
    await inserir('pgap_3', { tier: 'admin', client: 'c1', status: 'ESCALATED', criado: dias(2) });
    await inserir('pgap_4', { tier: 'superadmin', client: 'c1', status: 'REJECTED', criado: dias(1) });
    const ids = async (q) => (await Aprovacoes.historico(db, Aprovacoes.filtrosDoHistorico(q).filtros)).map((x) => x.id);

    assert.deepEqual(await ids({}), ['pgap_4', 'pgap_3', 'pgap_2', 'pgap_1']);
    assert.deepEqual(await ids({ status: 'active' }), ['pgap_3', 'pgap_1']);
    assert.deepEqual(await ids({ status: 'APPROVED' }), ['pgap_2']);
    assert.deepEqual(await ids({ tier: 'admin' }), ['pgap_3', 'pgap_1']);
    assert.deepEqual(await ids({ clientId: 'c1', tier: 'admin', status: 'ESCALATED' }), ['pgap_3']);
    assert.deepEqual(await ids({ limit: '2', offset: '1' }), ['pgap_3', 'pgap_2']);
    // o valor fora do enum nunca chega ao banco (la ele daria erro 500)
    assert.equal(Aprovacoes.filtrosDoHistorico({ status: 'FECHADA' }).erro, 'status inválido');
});

T('PG criar: grava PENDING com o valor original igual ao pedido e o motivo padrao', async () => {
    await Aprovacoes.criar(db, { id: 'pgap_novo', ticketId: 't1', clientId: 'c7', solicitante: 'u9', valor: 800, tier: Aprovacoes.calcTier(800) });
    const r = await ler('pgap_novo');
    assert.equal(r.status, 'PENDING');
    assert.equal(r.tier, 'admin');
    assert.equal(r.ticket_id, 't1');
    assert.equal(r.client_id, 'c7');
    assert.equal(r.requested_by, 'u9');
    assert.equal(Number(r.request_value), 800);
    assert.equal(Number(r.original_value), 800);
    assert.equal(r.requires_approval_reason, 'manual');
    assert.equal(r.decided_at, null);
});

T('PG aprovar, editarValor e rejeitar: gravam o status do enum, quem decidiu, o tipo, o motivo e a data', async () => {
    await inserir('pgap_ok');
    await inserir('pgap_ed', { valor: 500 });
    await inserir('pgap_no');
    await Aprovacoes.aprovar(db, { id: 'pgap_ok', decididoPor: 'u1', motivo: 'ok' });
    await Aprovacoes.editarValor(db, { id: 'pgap_ed', decididoPor: 'u2', motivo: 'renegociado', novoValor: 800 });
    await Aprovacoes.rejeitar(db, { id: 'pgap_no', decididoPor: 'u3', motivo: 'fora da politica' });

    const ok = await ler('pgap_ok');
    assert.deepEqual([ok.status, ok.decided_by, ok.decision_type, ok.decision_reason], ['APPROVED', 'u1', 'approve', 'ok']);
    assert.ok(ok.decided_at);
    const ed = await ler('pgap_ed');
    assert.deepEqual([ed.status, ed.decided_by, ed.decision_type, ed.decision_reason], ['APPROVED', 'u2', 'edit', 'renegociado']);
    assert.equal(Number(ed.new_value), 800);
    assert.equal(Number(ed.original_value), 500, 'o valor original fica guardado');
    const no = await ler('pgap_no');
    assert.deepEqual([no.status, no.decided_by, no.decision_type, no.decision_reason], ['REJECTED', 'u3', 'reject', 'fora da politica']);
    assert.equal(no.new_value, null);
    // sem motivo informado, o motivo fica nulo
    await inserir('pgap_sem');
    await Aprovacoes.aprovar(db, { id: 'pgap_sem', decididoPor: 'u1' });
    assert.equal((await ler('pgap_sem')).decision_reason, null);
});

T('PG escalar: vai para ESCALATED e para o tier superadmin, ou compliance acima de R$ 5.000; so a linha do id muda', async () => {
    await inserir('pgap_e1', { valor: 500 });
    await inserir('pgap_e2', { valor: 7000, tier: 'compliance' });
    await inserir('pgap_e3');
    assert.equal(await Aprovacoes.escalar(db, { id: 'pgap_e1', valor: 500 }), 'superadmin');
    assert.equal(await Aprovacoes.escalar(db, { id: 'pgap_e2', valor: 7000 }), 'compliance');
    const a = await ler('pgap_e1');
    assert.deepEqual([a.status, a.tier], ['ESCALATED', 'superadmin']);
    const b = await ler('pgap_e2');
    assert.deepEqual([b.status, b.tier], ['ESCALATED', 'compliance']);
    const c = await ler('pgap_e3');
    assert.deepEqual([c.status, c.tier], ['PENDING', 'admin'], 'a outra pendencia nao muda');
});

T('PG cron: escala so PENDING de tier admin com mais de 24h e expira PENDING/ESCALATED com mais de 7 dias, contando as linhas', async () => {
    await inserir('pgap_p1', { tier: 'admin', criado: dias(2) });          // escala
    await inserir('pgap_p2', { tier: 'admin', criado: "NOW() - INTERVAL '1 hour'" }); // recente: fica
    await inserir('pgap_p3', { tier: 'superadmin', criado: dias(2) });     // ja e superadmin: fica PENDING
    await inserir('pgap_p4', { tier: 'admin', criado: dias(8) });          // escala e depois expira
    await inserir('pgap_p5', { tier: 'superadmin', status: 'ESCALATED', criado: dias(8) }); // expira
    await inserir('pgap_p6', { tier: 'admin', status: 'APPROVED', criado: dias(30) });      // decidida: fica
    await inserir('pgap_p7', { tier: 'compliance', status: 'ESCALATED', criado: dias(3) }); // fica

    const escaladas = await Aprovacoes.escalarVencidas(db);
    assert.equal(escaladas.changes, 2, 'p1 e p4');
    const expiradas = await Aprovacoes.expirarVencidas(db);
    assert.equal(expiradas.changes, 2, 'p4 (ja escalada) e p5');

    const estado = {};
    for (const x of await db.dbAll("SELECT id, status, tier FROM pending_approvals WHERE id LIKE 'pgap_p%' ORDER BY id")) {
        estado[x.id] = [x.status, x.tier];
    }
    assert.deepEqual(estado, {
        pgap_p1: ['ESCALATED', 'superadmin'],
        pgap_p2: ['PENDING', 'admin'],
        pgap_p3: ['PENDING', 'superadmin'],
        pgap_p4: ['EXPIRED', 'superadmin'],
        pgap_p5: ['EXPIRED', 'superadmin'],
        pgap_p6: ['APPROVED', 'admin'],
        pgap_p7: ['ESCALATED', 'compliance'],
    });
});
