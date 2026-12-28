'use strict';
// Fase 3.3: SLA de varios chamados de uma vez (services/chamados/sla.js dosChamados + GET /api/sla/chamados?ids=...).
// Banco falso em memoria: roda sem Postgres.
const test = require('node:test');
const assert = require('node:assert/strict');
const { stub, load } = require('./_stubs');

let banco = null;
const delega = (nome) => (...a) => { if (!banco) throw new Error('banco nao definido'); return banco[nome](...a); };
stub('database', { dbGet: delega('dbGet'), dbAll: delega('dbAll'), dbRun: delega('dbRun'), close: async () => {} });
stub('middleware/authJWT', { requireRole: () => (req, res, next) => next() });

const express = require('express');
const Sla = require('../services/chamados/sla');

const ABERTURA = '2026-12-07T08:00:00.000Z';
const horas = (h) => new Date(new Date(ABERTURA).getTime() + h * 3600000).toISOString();
// prioridade Critica conta horas corridas: a conta fica exata e nao depende do horario comercial
const AGORA = (h) => new Date(horas(h));

function chamado(id, extra = {}) {
    return {
        id, tenant_id: 't1', deleted: 0, prioridade: 'Crítica', data_abertura: ABERTURA, sla_contrato_id: null, sla_tolerancia_horas: null,
        sla_resposta_ate: horas(2), sla_respondido_em: horas(1), sla_resposta_horas: 2,
        sla_solucao_ate: horas(10), sla_resolvido_em: null, sla_solucao_horas: 10, sla_pausado_desde: null, sla_pausa_horas: 0, sla_estado: null,
        ...extra,
    };
}
function bancoFalso(linhas) {
    const consultas = [];
    return {
        consultas,
        dbAll: async (sql, p = []) => {
            const s = sql.replace(/\s+/g, ' ');
            consultas.push({ sql: s, p });
            if (!/FROM chamados WHERE id IN \(/.test(s)) throw new Error('SQL nao previsto: ' + s.slice(0, 80));
            const tenant = p[p.length - 1];
            const ids = p.slice(0, p.length - 2);
            // so filtra o que o SQL realmente pede: apagar a clausula do codigo precisa aparecer nos testes
            return linhas.filter((l) => ids.includes(l.id)
                && (!s.includes('COALESCE(tenant_id, ?) = ?') || (l.tenant_id || tenant) === tenant)
                && (!s.includes('COALESCE(deleted, 0) = 0') || !l.deleted));
        },
        dbGet: async (sql, p = []) => {
            const s = sql.replace(/\s+/g, ' ');
            if (!/FROM chamados WHERE id = \? AND COALESCE\(tenant_id, \?\) = \?/.test(s)) throw new Error('SQL nao previsto: ' + s.slice(0, 80));
            return linhas.find((l) => l.id === p[0] && (l.tenant_id || p[1]) === p[2]);
        },
        dbRun: async () => ({ changes: 0 }),
    };
}

test('lote: devolve a situacao de cada chamado achado, com a mesma conta da ficha', async () => {
    const db = bancoFalso([chamado('ch_a'), chamado('ch_b', { sla_solucao_ate: horas(10) })]);
    const m = await Sla.dosChamados(db, 't1', ['ch_a', 'ch_b'], { agora: AGORA(5) });
    assert.deepEqual(Object.keys(m).sort(), ['ch_a', 'ch_b']);
    assert.equal(m.ch_a.aplica, true); assert.equal(m.ch_a.calculado, true);
    assert.equal(m.ch_a.solucao.estado, 'no_prazo'); assert.equal(m.ch_a.solucao.pct, 50);
    const ficha = await Sla.doChamado(db, 't1', 'ch_a', { agora: AGORA(5) });
    assert.deepEqual(m.ch_a, ficha, 'lista e ficha usam a mesma conta');
    assert.equal(db.consultas.length, 1, 'uma consulta para todos os ids');
});

test('lote: estados no prazo, em risco, estourado, cumprido e pausado', async () => {
    const db = bancoFalso([
        chamado('ch_ok'), chamado('ch_risco'), chamado('ch_est'),
        chamado('ch_cumpr', { sla_resolvido_em: horas(6) }),
        chamado('ch_paus', { sla_pausado_desde: horas(4) }),
    ]);
    const em = async (h) => Sla.dosChamados(db, 't1', ['ch_ok', 'ch_risco', 'ch_est', 'ch_cumpr', 'ch_paus'], { agora: AGORA(h) });
    assert.equal((await em(5)).ch_ok.solucao.estado, 'no_prazo');
    const m = await em(8.5);
    assert.equal(m.ch_risco.solucao.estado, 'em_risco'); assert.equal(m.ch_risco.solucao.pct, 85);
    const e = await em(12);
    assert.equal(e.ch_est.solucao.estado, 'estourado');
    assert.equal(e.ch_cumpr.solucao.estado, 'cumprido'); assert.ok(e.ch_cumpr.solucao.feito_em);
    assert.equal(e.ch_paus.solucao.estado, 'pausado'); assert.equal(e.ch_paus.solucao.pausado, true);
});

test('lote: visita preventiva nao tem SLA e chamado sem prazo calculado vem como nao calculado', async () => {
    const db = bancoFalso([chamado('ch_prev', { sla_estado: 'nao_aplica' }), chamado('ch_novo', { sla_resposta_ate: null })]);
    const m = await Sla.dosChamados(db, 't1', ['ch_prev', 'ch_novo'], { agora: AGORA(1) });
    assert.equal(m.ch_prev.aplica, false); assert.match(m.ch_prev.motivo, /preventiva/i);
    assert.deepEqual(m.ch_novo, { aplica: true, calculado: false });
});

test('lote: outra empresa, chamado excluido e id inexistente ficam de fora', async () => {
    const db = bancoFalso([chamado('ch_a'), chamado('ch_outra', { tenant_id: 't2' }), chamado('ch_del', { deleted: 1 })]);
    const m = await Sla.dosChamados(db, 't1', ['ch_a', 'ch_outra', 'ch_del', 'ch_fantasma'], { agora: AGORA(1) });
    assert.deepEqual(Object.keys(m), ['ch_a']);
});

test('lote: ids invalidos nunca chegam ao SQL, repetidos contam uma vez e lista vazia nao consulta', async () => {
    const db = bancoFalso([chamado('ch_a')]);
    const m = await Sla.dosChamados(db, 't1', ['ch_a', 'ch_a', " ch_a'; DROP TABLE chamados;--", '', 'x', '../../etc', 'ch a'], { agora: AGORA(1) });
    assert.deepEqual(Object.keys(m), ['ch_a']);
    assert.deepEqual(db.consultas[0].p, ['ch_a', 't1', 't1']);
    assert.match(db.consultas[0].sql, /IN \(\?\)/);
    const vazio = bancoFalso([]);
    assert.deepEqual(await Sla.dosChamados(vazio, 't1', [], {}), {});
    assert.deepEqual(await Sla.dosChamados(vazio, 't1', undefined, {}), {});
    assert.deepEqual(await Sla.dosChamados(vazio, 't1', ['x', ''], {}), {});
    assert.equal(vazio.consultas.length, 0);
});

test('lote: aceita 200 ids e recusa 201 com 400', async () => {
    const db = bancoFalso([]);
    const ids = (n) => Array.from({ length: n }, (_, i) => 'ch_' + String(i).padStart(4, '0'));
    await Sla.dosChamados(db, 't1', ids(200), {});
    assert.equal(db.consultas[0].p.length, 202);
    await assert.rejects(Sla.dosChamados(db, 't1', ids(201), {}), (e) => e.status === 400 && e.code === 'LISTA_GRANDE');
    assert.equal(db.consultas.length, 1);
});

test('ficha: um chamado inexistente continua voltando 404', async () => {
    const db = bancoFalso([chamado('ch_a')]);
    await assert.rejects(Sla.doChamado(db, 't1', 'ch_nao', {}), (e) => e.status === 404 && e.code === 'NAO_ENCONTRADO');
    await assert.rejects(Sla.doChamado(db, 't2', 'ch_a', {}), (e) => e.status === 404);
});

async function chamar(caminho) {
    const app = express();
    app.use((req, res, next) => { req.tenantId = 't1'; next(); });
    app.use('/api/sla', load('routes/sla'));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    try {
        const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/sla${caminho}`);
        return { status: r.status, corpo: await r.json() };
    } finally { await new Promise((r) => srv.close(r)); }
}
test.afterEach(() => { banco = null; });

test('rota: GET /api/sla/chamados?ids= devolve o lote e a ficha continua funcionando', async () => {
    banco = bancoFalso([chamado('ch_a'), chamado('ch_b')]);
    const r = await chamar('/chamados?ids=ch_a%2Cch_b%2Cch_fantasma');
    assert.equal(r.status, 200); assert.equal(r.corpo.success, true);
    assert.deepEqual(Object.keys(r.corpo.data).sort(), ['ch_a', 'ch_b']);
    assert.equal(r.corpo.data.ch_a.calculado, true);
    const ficha = await chamar('/chamados/ch_a');
    assert.equal(ficha.status, 200); assert.equal(ficha.corpo.data.aplica, true);
    const nao = await chamar('/chamados/ch_nao');
    assert.equal(nao.status, 404);
});

test('rota: sem ids volta vazio e mais de 200 ids volta 400', async () => {
    banco = bancoFalso([chamado('ch_a')]);
    const vazio = await chamar('/chamados');
    assert.equal(vazio.status, 200); assert.deepEqual(vazio.corpo.data, {});
    const muitos = Array.from({ length: 201 }, (_, i) => 'ch_' + String(i).padStart(4, '0')).join(',');
    const r = await chamar('/chamados?ids=' + muitos);
    assert.equal(r.status, 400); assert.equal(r.corpo.success, false);
});
