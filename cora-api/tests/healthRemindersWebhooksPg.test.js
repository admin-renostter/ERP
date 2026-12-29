'use strict';
// PR 4.21: o SQL de lembretes (painel de status) e o INSERT do log da Autentique, que sairam das rotas, rodam em
// PostgreSQL de verdade. Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Lembretes, Webhooks, Auditoria;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Lembretes = require('../services/lembretes');
    Webhooks = require('../services/webhooksRecebidos');
    Auditoria = require('../services/auditoria');
});
after(async () => { if (banco) await banco.descartar(); });

const cobranca = (id, venc, status) => db.dbRun(
    'INSERT INTO cobrancas (id, contract_id, client_id, valor, data_vencimento, status, tenant_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, 'ctr_1', 'cli_1', 100, venc, status, 'tl1']);

T('PG lembretes.ultimaExecucao: null antes de rodar; depois devolve a data da ultima DAILY_RUN', async () => {
    assert.equal(await Lembretes.ultimaExecucao(db), null);
    await Auditoria.registrar(db, { acao: 'OUTRA', entidade: 'reminder' });          // outra acao: nao conta
    assert.equal(await Lembretes.ultimaExecucao(db), null);
    await Auditoria.registrar(db, { acao: 'DAILY_RUN', entidade: 'reminder' }, { estrito: true });
    const r = await Lembretes.ultimaExecucao(db);
    assert.ok(r && r.at, 'achou a execucao');
    assert.ok(!Number.isNaN(new Date(r.at).getTime()), 'a data e valida');
});

T('PG lembretes.pendentes: as tres consultas (com datetime/date do SQLite) funcionam e contam o atraso certo', async () => {
    const vazio = await Lembretes.pendentes((sql, params) => db.dbAll(sql, params));
    assert.deepEqual({ s: Number(vazio.signature), r: Number(vazio.renewal), o: Number(vazio.overdue) }, { s: 0, r: 0, o: 0 });

    await cobranca('pgl_1', '2020-01-01', 'PENDING');     // vencida e em aberto: conta
    await cobranca('pgl_2', '2020-01-02', 'OPEN');        // idem
    await cobranca('pgl_3', '2020-01-03', 'PAID');        // vencida mas paga: nao conta
    await cobranca('pgl_4', '2099-01-01', 'PENDING');     // ainda no prazo: nao conta
    const r = await Lembretes.pendentes((sql, params) => db.dbAll(sql, params));
    assert.equal(Number(r.overdue), 2);
    assert.equal(Number(r.signature), 0);
    assert.equal(Number(r.renewal), 0);
});

// raw_payload e uma coluna JSON no Postgres: o corte em 5000 caracteres (coberto no teste com banco falso) so
// serve para corpos que continuem JSON valido; aqui o aviso e um JSON curto e valido.
T('PG webhooksRecebidos.registrarAutentique: grava provider, evento, status 200 e o corpo (JSON) do aviso', async () => {
    await Webhooks.registrarAutentique(db, 'document.refused', '{"curto":true}');
    const r = await db.dbGet('SELECT provider, event_type, http_status, raw_payload, received_at FROM webhooks_recebidos WHERE event_type = ?', ['document.refused']);
    assert.equal(r.provider, 'autentique');
    assert.equal(Number(r.http_status), 200);
    assert.ok(r.received_at, 'received_at preenchido');
    const corpo = typeof r.raw_payload === 'string' ? JSON.parse(r.raw_payload) : r.raw_payload;
    assert.deepEqual(corpo, { curto: true });
});
