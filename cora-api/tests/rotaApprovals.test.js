'use strict';
// PR 4.24: routes/approvals.js sai do database.js e perde todo o SQL, que foi para services/aprovacoesDados.js.
// Aqui: (1) o servico com banco falso confere SQL e ordem dos parametros; (2) a rota, com o database.js
// trancado, confere quem consulta pelo banco do tenant (leituras e INSERT) e quem usa o banco puro (UPDATE e cron).
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const chamadas = [];
const resp = { get: null, all: [], run: { changes: 1 }, falha: null };
const registra = (via, tipo) => async (sql, params) => {
    chamadas.push({ via, tipo, sql: norm(sql), params });
    if (resp.falha) throw new Error(resp.falha);
    return tipo === 'get' ? resp.get : tipo === 'all' ? resp.all : resp.run;
};
const trancado = async () => { throw new Error('database.js foi chamado direto'); };
const bancoFalso = (via) => ({ dbGet: registra(via, 'get'), dbAll: registra(via, 'all'), dbRun: registra(via, 'run') });

stub('database', { dbGet: trancado, dbAll: trancado, dbRun: trancado });
stub('infra/tenantAwareDb', {
    dbGetTenant: registra('tenant', 'get'),
    dbAllTenant: registra('tenant', 'all'),
    dbRunTenant: registra('tenant', 'run'),
    runWithTenant: (req, fn) => fn(),
});
stub('middleware/authJWT', new Proxy({}, {
    get: (_, nome) => (nome === 'then' ? undefined : () => (req, res, next) => next()),
}));

const Provedor = require('../db/provedor');
const Aprovacoes = require('../services/aprovacoesDados');

const PENDENCIA = { id: 'appr_1', status: 'PENDING', request_value: 500, tier: 'admin' };
const MOTIVO_30 = 'Cliente renegociou o valor com o comercial e o financeiro concordou.';

beforeEach(() => {
    chamadas.length = 0;
    resp.get = { ...PENDENCIA };
    resp.all = [];
    resp.run = { changes: 1 };
    resp.falha = null;
    Provedor.definirBanco(bancoFalso('puro'));
});
afterEach(() => Provedor.restaurarBanco());

const so = (via) => chamadas.filter((c) => c.via === via);
const semAuditoria = (lista) => lista.filter((c) => !/logs_auditoria/.test(c.sql));

/* ── 1. Servico: SQL e parametros ── */

test('servico: calcTier nas bordas de R$ 1.000 e R$ 5.000', () => {
    assert.equal(Aprovacoes.calcTier(0), 'admin');
    assert.equal(Aprovacoes.calcTier(1000), 'admin');
    assert.equal(Aprovacoes.calcTier(1000.01), 'superadmin');
    assert.equal(Aprovacoes.calcTier(5000), 'superadmin');
    assert.equal(Aprovacoes.calcTier(5000.01), 'compliance');
});

test('servico: listarPendentes pega PENDING e ESCALATED, escaladas primeiro, depois o tier mais alto e a mais antiga', async () => {
    resp.all = [{ id: 'a' }];
    const r = await Aprovacoes.listarPendentes(bancoFalso('x'));
    assert.deepEqual(r, [{ id: 'a' }]);
    assert.equal(chamadas[0].sql,
        "SELECT * FROM pending_approvals WHERE status IN ('PENDING', 'ESCALATED') ORDER BY CASE status WHEN 'ESCALATED' THEN 0 ELSE 1 END, CASE tier WHEN 'compliance' THEN 0 WHEN 'superadmin' THEN 1 ELSE 2 END, created_at ASC");
});

test('servico: contarAtivas devolve o numero da linha e buscarPorId filtra pelo id', async () => {
    resp.get = { count: 7 };
    assert.equal(await Aprovacoes.contarAtivas(bancoFalso('x')), 7);
    assert.equal(chamadas[0].sql, "SELECT COUNT(*) as count FROM pending_approvals WHERE status IN ('PENDING', 'ESCALATED')");
    resp.get = { id: 'appr_9' };
    assert.deepEqual(await Aprovacoes.buscarPorId(bancoFalso('x'), 'appr_9'), { id: 'appr_9' });
    assert.equal(chamadas[1].sql, 'SELECT * FROM pending_approvals WHERE id = ?');
    assert.deepEqual(chamadas[1].params, ['appr_9']);
});

test('servico: filtrosDoHistorico recusa status e tier fora dos enums e limita limit/offset', () => {
    assert.deepEqual(Aprovacoes.filtrosDoHistorico({ status: 'FECHADA' }), { erro: 'status inválido' });
    assert.deepEqual(Aprovacoes.filtrosDoHistorico({ tier: 'root' }), { erro: 'tier inválido' });
    assert.deepEqual(Aprovacoes.filtrosDoHistorico({ status: 'banana', tier: 'root' }), { erro: 'status inválido' }, 'status e checado antes');
    for (const status of ['active', 'PENDING', 'ESCALATED', 'APPROVED', 'REJECTED', 'EXPIRED', undefined]) {
        assert.ok(Aprovacoes.filtrosDoHistorico({ status }).filtros, `status ${status} vale`);
    }
    for (const tier of ['admin', 'superadmin', 'compliance']) assert.ok(Aprovacoes.filtrosDoHistorico({ tier }).filtros);

    const f = (q) => Aprovacoes.filtrosDoHistorico(q).filtros;
    assert.equal(f({}).limite, 50);
    assert.equal(f({}).deslocamento, 0);
    assert.equal(f({ limit: '0' }).limite, 50, 'zero cai no padrao');
    assert.equal(f({ limit: '-5' }).limite, 1);
    assert.equal(f({ limit: '9999' }).limite, 500);
    assert.equal(f({ limit: 'abc' }).limite, 50);
    assert.equal(f({ limit: '20' }).limite, 20);
    assert.equal(f({ offset: '-3' }).deslocamento, 0);
    assert.equal(f({ offset: '40' }).deslocamento, 40);
    assert.equal(f({ clientId: 'c1' }).clientId, 'c1');
});

test('servico: historico monta o WHERE so com os filtros informados', async () => {
    const db = bancoFalso('x');
    await Aprovacoes.historico(db, { limite: 50, deslocamento: 0 });
    assert.equal(chamadas[0].sql, 'SELECT * FROM pending_approvals WHERE 1=1 ORDER BY created_at DESC LIMIT ? OFFSET ?');
    assert.deepEqual(chamadas[0].params, [50, 0]);

    await Aprovacoes.historico(db, { status: 'active', limite: 10, deslocamento: 5 });
    assert.equal(chamadas[1].sql, "SELECT * FROM pending_approvals WHERE 1=1 AND status IN ('PENDING', 'ESCALATED') ORDER BY created_at DESC LIMIT ? OFFSET ?");
    assert.deepEqual(chamadas[1].params, [10, 5], 'active nao vira parametro');

    await Aprovacoes.historico(db, { status: 'APPROVED', tier: 'compliance', clientId: 'c9', limite: 20, deslocamento: 40 });
    assert.equal(chamadas[2].sql, 'SELECT * FROM pending_approvals WHERE 1=1 AND status = ? AND tier = ? AND client_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?');
    assert.deepEqual(chamadas[2].params, ['APPROVED', 'compliance', 'c9', 20, 40]);
});

test('servico: criar grava PENDING com o valor duas vezes e o motivo padrao "manual"', async () => {
    const db = bancoFalso('x');
    await Aprovacoes.criar(db, { id: 'appr_x', ticketId: 't1', clientId: 'c1', solicitante: 'u1', valor: 800, tier: 'admin' });
    assert.equal(chamadas[0].sql, "INSERT INTO pending_approvals (id, ticket_id, client_id, requested_by, request_value, original_value, requires_approval_reason, tier, status) VALUES (?,?,?,?,?,?,?,?,'PENDING')");
    assert.deepEqual(chamadas[0].params, ['appr_x', 't1', 'c1', 'u1', 800, 800, 'manual', 'admin']);
    await Aprovacoes.criar(db, { id: 'appr_y', ticketId: 't2', clientId: 'c2', solicitante: 'u2', valor: 6000, motivo: 'desconto', tier: 'compliance' });
    assert.deepEqual(chamadas[1].params, ['appr_y', 't2', 'c2', 'u2', 6000, 6000, 'desconto', 'compliance']);
});

test('servico: aprovar, editarValor e rejeitar gravam quem decidiu, o tipo e o motivo, pelo id', async () => {
    const db = bancoFalso('x');
    await Aprovacoes.aprovar(db, { id: 'appr_1', decididoPor: 'u1', motivo: 'ok' });
    assert.equal(chamadas[0].sql, "UPDATE pending_approvals SET status = 'APPROVED', decided_by = ?, decided_at = CURRENT_TIMESTAMP, decision_type = 'approve', decision_reason = ? WHERE id = ?");
    assert.deepEqual(chamadas[0].params, ['u1', 'ok', 'appr_1']);
    await Aprovacoes.aprovar(db, { id: 'appr_2', decididoPor: 'u1' });
    assert.deepEqual(chamadas[1].params, ['u1', null, 'appr_2'], 'sem motivo vira null');

    await Aprovacoes.editarValor(db, { id: 'appr_1', decididoPor: 'u1', motivo: MOTIVO_30, novoValor: 800 });
    assert.equal(chamadas[2].sql, "UPDATE pending_approvals SET status = 'APPROVED', decided_by = ?, decided_at = CURRENT_TIMESTAMP, decision_type = 'edit', decision_reason = ?, new_value = ? WHERE id = ?");
    assert.deepEqual(chamadas[2].params, ['u1', MOTIVO_30, 800, 'appr_1']);

    await Aprovacoes.rejeitar(db, { id: 'appr_1', decididoPor: 'u1', motivo: 'fora da politica' });
    assert.equal(chamadas[3].sql, "UPDATE pending_approvals SET status = 'REJECTED', decided_by = ?, decided_at = CURRENT_TIMESTAMP, decision_type = 'reject', decision_reason = ? WHERE id = ?");
    assert.deepEqual(chamadas[3].params, ['u1', 'fora da politica', 'appr_1']);
});

test('servico: escalar escolhe compliance so para valor acima de R$ 5.000 e devolve o tier', async () => {
    const db = bancoFalso('x');
    assert.equal(await Aprovacoes.escalar(db, { id: 'appr_1', valor: 500 }), 'superadmin');
    assert.equal(await Aprovacoes.escalar(db, { id: 'appr_2', valor: 5000 }), 'superadmin');
    assert.equal(await Aprovacoes.escalar(db, { id: 'appr_3', valor: 5000.01 }), 'compliance');
    assert.equal(chamadas[0].sql, "UPDATE pending_approvals SET status = 'ESCALATED', tier = ? WHERE id = ?");
    assert.deepEqual(chamadas.map((c) => c.params), [['superadmin', 'appr_1'], ['superadmin', 'appr_2'], ['compliance', 'appr_3']]);
});

test('servico: o cron escala so PENDING de tier admin com mais de 24h e expira PENDING/ESCALATED com mais de 7 dias', async () => {
    const db = bancoFalso('x');
    resp.run = { changes: 4 };
    assert.deepEqual(await Aprovacoes.escalarVencidas(db), { changes: 4 });
    assert.equal(chamadas[0].sql, "UPDATE pending_approvals SET status = 'ESCALATED', tier = 'superadmin' WHERE status = 'PENDING' AND tier = 'admin' AND created_at < datetime('now', '-24 hours')");
    assert.deepEqual(await Aprovacoes.expirarVencidas(db), { changes: 4 });
    assert.equal(chamadas[1].sql, "UPDATE pending_approvals SET status = 'EXPIRED' WHERE status IN ('PENDING', 'ESCALATED') AND created_at < datetime('now', '-7 days')");
    assert.equal(chamadas[0].params, undefined);
    assert.equal(chamadas[1].params, undefined);
});

/* ── 2. Rota ── */

let srv, base;
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/approvals', load('routes/approvals'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));

const pedir = (metodo, url, { role = 'admin', body } = {}) => fetch(base + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'x-user-id': 'usr_1', 'x-user-role': role },
    body: body === undefined ? undefined : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('rota: o codigo da rota nao tem mais database.js, SQL nem chamada direta ao banco', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes/approvals.js'), 'utf8');
    assert.ok(!/require\(['"]\.\.\/database['"]\)/.test(src), 'ainda importa database');
    assert.ok(!/\b(SELECT |INSERT INTO|UPDATE \w+ SET|DELETE FROM)/.test(src), 'ainda tem SQL');
    assert.ok(!/\b(dbGet|dbAll|dbRun)(Tenant)?\(/.test(src), 'ainda chama o banco direto');
    assert.ok(/services\/aprovacoesDados/.test(src));
});

test('rota GET /pending: so admin/superadmin, pelo banco do tenant', async () => {
    resp.all = [{ id: 'appr_1' }];
    const r = await pedir('GET', '/api/approvals/pending');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true, data: [{ id: 'appr_1' }] });
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].via, 'tenant');
    assert.match(chamadas[0].sql, /^SELECT \* FROM pending_approvals WHERE status IN/);

    chamadas.length = 0;
    for (const role of ['financeiro', 'tecnico', 'guest']) {
        const n = await pedir('GET', '/api/approvals/pending', { role });
        assert.equal(n.status, 403, role);
    }
    assert.equal(chamadas.length, 0, 'sem papel de admin nao consulta nada');
});

test('rota GET /count: admin, superadmin e financeiro leem o contador', async () => {
    resp.get = { count: 3 };
    for (const role of ['admin', 'superadmin', 'financeiro']) {
        const r = await pedir('GET', '/api/approvals/count', { role });
        assert.deepEqual(r.body, { success: true, count: 3 }, role);
    }
    assert.equal((await pedir('GET', '/api/approvals/count', { role: 'tecnico' })).status, 403);
    assert.ok(chamadas.every((c) => c.via === 'tenant'));
});

test('rota GET /:id: devolve a pendencia, 404 quando nao existe e 403 para quem nao le', async () => {
    const r = await pedir('GET', '/api/approvals/appr_1', { role: 'financeiro' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data, PENDENCIA);
    assert.deepEqual(chamadas[0].params, ['appr_1']);
    assert.equal(chamadas[0].via, 'tenant', 'o detalhe so enxerga pendencias do tenant');
    resp.get = null;
    assert.equal((await pedir('GET', '/api/approvals/appr_x')).status, 404);
    assert.equal((await pedir('GET', '/api/approvals/appr_1', { role: 'tecnico' })).status, 403);
});

test('rota GET /: filtros invalidos viram 400 sem tocar no banco; validos consultam pelo tenant', async () => {
    const ruim = await pedir('GET', '/api/approvals?status=FECHADA');
    assert.equal(ruim.status, 400);
    assert.deepEqual(ruim.body, { success: false, error: 'status inválido' });
    const ruimTier = await pedir('GET', '/api/approvals?tier=root');
    assert.equal(ruimTier.status, 400);
    assert.equal(ruimTier.body.error, 'tier inválido');
    assert.equal(chamadas.length, 0);

    const ok = await pedir('GET', '/api/approvals?status=APPROVED&tier=admin&clientId=c1&limit=5&offset=10', { role: 'financeiro' });
    assert.equal(ok.status, 200);
    assert.equal(chamadas[0].via, 'tenant');
    assert.deepEqual(chamadas[0].params, ['APPROVED', 'admin', 'c1', 5, 10]);
});

test('rota POST /: cria pelo banco do tenant com o tier pelo valor; exige clientId e value', async () => {
    const falta = await pedir('POST', '/api/approvals', { body: { value: 100 } });
    assert.equal(falta.status, 400);
    assert.equal(falta.body.error, 'clientId e value são obrigatórios');
    assert.equal(chamadas.length, 0);

    const r = await pedir('POST', '/api/approvals', { body: { ticketId: 't1', clientId: 'c1', value: 6000, reason: 'desconto' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.tier, 'compliance');
    assert.match(r.body.id, /^appr_[0-9a-f]{8}$/);
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].via, 'tenant');
    assert.deepEqual(chamadas[0].params, [r.body.id, 't1', 'c1', 'usr_1', 6000, 6000, 'desconto', 'compliance']);
    assert.equal((await pedir('POST', '/api/approvals', { role: 'financeiro', body: { clientId: 'c1', value: 1 } })).status, 403);
});

test('rota POST /:id/approve: confere o tenant pelo banco do tenant, atualiza pelo banco puro e audita', async () => {
    const r = await pedir('POST', '/api/approvals/appr_1/approve', { body: { reason: 'ok' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'APPROVED');
    assert.equal(chamadas[0].via, 'tenant');
    assert.equal(chamadas[0].tipo, 'get');
    const upd = so('puro');
    assert.equal(upd.length, 1);
    assert.match(upd[0].sql, /^UPDATE pending_approvals SET status = 'APPROVED'.*decision_type = 'approve'/);
    assert.deepEqual(upd[0].params, ['usr_1', 'ok', 'appr_1']);
    assert.ok(so('tenant').some((c) => /logs_auditoria/.test(c.sql)), 'auditou');
});

test('rota POST /:id/approve: 404 sem pendencia, 400 se ja decidida e nada e atualizado nesses casos', async () => {
    resp.get = null;
    assert.equal((await pedir('POST', '/api/approvals/appr_x/approve', { body: {} })).status, 404);
    resp.get = { ...PENDENCIA, status: 'APPROVED' };
    const ja = await pedir('POST', '/api/approvals/appr_1/approve', { body: {} });
    assert.equal(ja.status, 400);
    assert.match(ja.body.error, /não pode mais ser aprovada \(status: APPROVED\)/);
    assert.equal(so('puro').length, 0);
    assert.equal((await pedir('POST', '/api/approvals/appr_1/approve', { role: 'financeiro', body: {} })).status, 403);
});

test('rota POST /:id/edit: motivo com 30 caracteres (200 no compliance), valor valido, e grava o novo valor', async () => {
    const semValor = await pedir('POST', '/api/approvals/appr_1/edit', { body: { newValue: 'x', reason: MOTIVO_30 } });
    assert.equal(semValor.status, 400);
    assert.equal(semValor.body.error, 'newValue inválido');
    const curto = await pedir('POST', '/api/approvals/appr_1/edit', { body: { newValue: 800, reason: 'curto' } });
    assert.equal(curto.status, 400);
    assert.match(curto.body.error, /pelo menos 30 caracteres.*Atual: 5/);
    const compliance = await pedir('POST', '/api/approvals/appr_1/edit', { body: { newValue: 9000, reason: MOTIVO_30 } });
    assert.equal(compliance.status, 400);
    assert.match(compliance.body.error, /pelo menos 200 caracteres/);
    assert.equal(so('puro').length, 0);

    const ok = await pedir('POST', '/api/approvals/appr_1/edit', { body: { newValue: 800, reason: `  ${MOTIVO_30}  ` } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { success: true, status: 'APPROVED', oldValue: 500, newValue: 800, newTier: 'admin' });
    assert.deepEqual([chamadas[0].via, chamadas[0].tipo], ['tenant', 'get'], 'a pendencia e confirmada pelo tenant antes do UPDATE');
    assert.deepEqual(so('puro')[0].params, ['usr_1', MOTIVO_30, 800, 'appr_1'], 'o motivo vai sem espacos nas pontas');
});

test('rota POST /:id/reject: exige motivo de 20 caracteres e grava a rejeicao pelo banco puro', async () => {
    const curto = await pedir('POST', '/api/approvals/appr_1/reject', { body: { reason: 'nao' } });
    assert.equal(curto.status, 400);
    assert.equal(curto.body.error, 'Motivo de rejeição deve ter pelo menos 20 caracteres');
    assert.equal(so('puro').length, 0);
    const motivo = 'Valor fora da politica e sem justificativa.';
    const ok = await pedir('POST', '/api/approvals/appr_1/reject', { body: { reason: motivo } });
    assert.deepEqual(ok.body, { success: true, status: 'REJECTED' });
    assert.deepEqual([chamadas[0].via, chamadas[0].tipo], ['tenant', 'get'], 'a pendencia e confirmada pelo tenant antes do UPDATE');
    assert.deepEqual(so('puro')[0].params, ['usr_1', motivo, 'appr_1']);
});

test('rota POST /:id/escalate: so PENDING escala; o tier novo vem do valor', async () => {
    const r = await pedir('POST', '/api/approvals/appr_1/escalate');
    assert.deepEqual(r.body, { success: true, status: 'ESCALATED', tier: 'superadmin' });
    assert.deepEqual([chamadas[0].via, chamadas[0].tipo], ['tenant', 'get'], 'a pendencia e confirmada pelo tenant antes do UPDATE');
    assert.deepEqual(so('puro')[0].params, ['superadmin', 'appr_1']);

    chamadas.length = 0;
    resp.get = { ...PENDENCIA, request_value: 7000 };
    assert.equal((await pedir('POST', '/api/approvals/appr_1/escalate')).body.tier, 'compliance');

    chamadas.length = 0;
    resp.get = { ...PENDENCIA, status: 'ESCALATED' };
    const ja = await pedir('POST', '/api/approvals/appr_1/escalate');
    assert.equal(ja.status, 400);
    assert.equal(ja.body.error, 'Só PENDING pode ser escalada');
    assert.equal(so('puro').length, 0);
    resp.get = null;
    assert.equal((await pedir('POST', '/api/approvals/appr_x/escalate')).status, 404);
});

test('rota POST /cron-escalate: varredura global pelo banco puro, sem passar pelo tenant, devolvendo as contagens', async () => {
    resp.run = { changes: 3 };
    const r = await pedir('POST', '/api/approvals/cron-escalate');
    assert.deepEqual(r.body, { success: true, escalated: 3, expired: 3 });
    assert.equal(chamadas.length, 2);
    assert.ok(chamadas.every((c) => c.via === 'puro'));
    assert.match(chamadas[0].sql, /SET status = 'ESCALATED'/);
    assert.match(chamadas[1].sql, /SET status = 'EXPIRED'/);
    resp.run = {};
    assert.deepEqual((await pedir('POST', '/api/approvals/cron-escalate')).body, { success: true, escalated: 0, expired: 0 });
});

test('rota: erro do banco vira 500 com a mensagem, na leitura pelo tenant e na varredura do cron', async () => {
    resp.falha = 'banco fora';
    const r = await pedir('GET', '/api/approvals/pending');
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, { success: false, error: 'banco fora' });
    assert.equal((await pedir('POST', '/api/approvals/cron-escalate')).status, 500);
    assert.equal(semAuditoria(chamadas).length, 2);
});
