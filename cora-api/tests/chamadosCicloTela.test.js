'use strict';
// Fase 3.2: resolver um chamado pela TELA (PATCH /api/crm/chamados/:id) agora publica chamado.resolvido e usa a mesma regra de
// garantia do app e da API nova. Antes so o legado e o app do tecnico publicavam o fato, entao resolver pela tela nao fechava a
// visita do contrato nem gerava o relatorio PMOC. Tambem cobre o legado (ChamadoManager), que publicava o fato sem dbAll/dbGet
// e por isso o ouvinte falhava. Banco falso: roda sem Postgres.
const test = require('node:test');
const assert = require('node:assert/strict');
const { stub, load } = require('./_stubs');

let banco = null;
const delega = (nome) => (...a) => { if (!banco) throw new Error('banco nao definido'); return banco[nome](...a); };
stub('database', { dbGet: delega('dbGet'), dbAll: delega('dbAll'), dbRun: delega('dbRun'), close: async () => {} });
stub('middleware/authJWT', { requireRole: () => (req, res, next) => next() });

const express = require('express');
const Eventos = require('../services/eventos');
const Ouvintes = require('../services/ouvintes');
const Provedor = require('../db/provedor');
const { ChamadoManager } = require('../services/chamados/ChamadoManager');

function bancoDaTela({ status = 'Em Andamento', conclusao = null, tecnico = 'u_tec' } = {}) {
    const est = { ch: { id: 'ch_1', tenant_id: 't1', numero: '77', titulo: 'Ar sem gelar', status, tecnico_id: tecnico, data_conclusao: conclusao }, ordem: [], updates: [], auditoria: [] };
    est.dbGet = async (sql, p = []) => {
        const s = sql.replace(/\s+/g, ' ');
        if (/FROM chamados WHERE id = \? AND tenant_id = \?/.test(s)) return { ...est.ch };
        if (/^SELECT \* FROM chamados WHERE id = \?$/.test(s)) return { ...est.ch };
        if (/configuracoes_garantia/.test(s)) return { valor: '30' };
        return null;
    };
    est.dbAll = async (sql) => { est.ordem.push('dbAll:' + (/contrato_visitas/.test(sql) ? 'visitas' : 'outro')); return []; };
    est.dbRun = async (sql, p = []) => {
        const s = sql.replace(/\s+/g, ' ');
        if (/^UPDATE chamados SET/.test(s)) {
            const m = s.match(/^UPDATE chamados SET (.*) WHERE id = \?$/);
            let i = 0; const campos = {};
            for (const parte of m[1].split(', ')) { const [col, val] = parte.split(' = '); if (val === '?') campos[col] = p[i++]; }
            Object.assign(est.ch, campos); est.updates.push(campos); est.ordem.push('update');
        }
        if (/INSERT INTO logs_auditoria/.test(s)) est.auditoria.push({ acao: p[2], entidade_id: p[4], detalhes: p[5] });
        return { changes: 1 };
    };
    return est;
}

async function patch(corpo) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.auditInfo = { userId: 'u_adm', userName: 'Ana', role: 'admin', tenantId: 't1' }; req.tenantId = 't1'; next(); });
    app.use('/api/crm', load('routes/crm'));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    try {
        const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/crm/chamados/ch_1`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
        });
        return { status: r.status, corpo: await r.json() };
    } finally { await new Promise((r) => srv.close(r)); }
}

test.beforeEach(() => { Eventos.limpar(); });
test.afterEach(() => { Eventos.limpar(); banco = null; Provedor.restaurarBanco(); });

test('tela: resolver pelo PATCH inicia a garantia e publica chamado.resolvido depois de gravar', async () => {
    banco = bancoDaTela({ status: 'Em Andamento' });
    const fatos = [];
    Eventos.ouvir('chamado.resolvido', (f) => { banco.ordem.push('evento'); fatos.push(f); }, { id: 'teste.captura' });
    const r = await patch({ status: 'Resolvido' });
    assert.equal(r.status, 200);
    const up = banco.updates[0];
    assert.equal(up.status, 'Resolvido'); assert.equal(up.dias_garantia, 30);
    assert.equal(Math.round((new Date(up.data_garantia_fim) - new Date(up.data_conclusao)) / 86400000), 30);
    assert.equal(fatos.length, 1);
    assert.deepEqual([fatos[0].chamadoId, fatos[0].tenantId, fatos[0].tecnicoId, fatos[0].usuarioId, fatos[0].origem], ['ch_1', 't1', 'u_tec', 'u_adm', 'tela']);
    assert.ok(banco.ordem.indexOf('update') < banco.ordem.indexOf('evento'), 'o fato so sai depois do UPDATE: ' + banco.ordem);
    assert.ok(banco.auditoria.some((a) => a.acao === 'status_chamado'));
});

test('tela: o ouvinte real do contrato recebe um banco completo (consulta as visitas sem quebrar)', async () => {
    banco = bancoDaTela({ status: 'Em Andamento' });
    Ouvintes.registrarOuvintes();
    const r = await patch({ status: 'Resolvido' });
    assert.equal(r.status, 200);
    assert.ok(banco.ordem.includes('dbAll:visitas'), 'o ouvinte contratos.visita_realizada deveria ter consultado as visitas: ' + banco.ordem);
    assert.equal(banco.auditoria.filter((a) => a.acao === Eventos.ACAO_ERRO).length, 0, 'nenhum ouvinte pode falhar');
});

test('tela: salvar de novo um chamado ja resolvido nao reinicia a garantia nem publica outra vez', async () => {
    banco = bancoDaTela({ status: 'Resolvido', conclusao: '2026-11-01T10:00:00.000Z' });
    const fatos = [];
    Eventos.ouvir('chamado.resolvido', (f) => { fatos.push(f); }, { id: 'teste.captura' });
    const r = await patch({ status: 'Resolvido', titulo: 'Ar sem gelar (revisado)' });
    assert.equal(r.status, 200);
    assert.equal(banco.updates[0].data_conclusao, undefined);
    assert.equal(banco.updates[0].titulo, 'Ar sem gelar (revisado)');
    assert.equal(fatos.length, 0);
});

test('tela: editar outros campos sem mexer no status nao publica nada', async () => {
    banco = bancoDaTela({ status: 'Em Andamento' });
    const fatos = [];
    Eventos.ouvir('chamado.resolvido', (f) => { fatos.push(f); }, { id: 'teste.captura' });
    const r = await patch({ descricao: 'Trocar o capacitor' });
    assert.equal(r.status, 200);
    assert.equal(fatos.length, 0);
    assert.equal(banco.updates[0].status, undefined);
});

test('tela: um ouvinte com erro nao desfaz a resolucao nem a resposta', async () => {
    banco = bancoDaTela({ status: 'Em Andamento' });
    Eventos.ouvir('chamado.resolvido', () => { throw new Error('ouvinte quebrado'); }, { id: 'teste.quebrado' });
    const aviso = console.warn; console.warn = () => {};
    try {
        const r = await patch({ status: 'Resolvido' });
        assert.equal(r.status, 200);
        assert.equal(banco.ch.status, 'Resolvido');
        assert.ok(banco.auditoria.some((a) => a.acao === Eventos.ACAO_ERRO));
    } finally { console.warn = aviso; }
});

test('legado: ChamadoManager.resolverChamado entrega ao ouvinte um banco com dbRun, dbGet e dbAll', async () => {
    const est = { updates: 0 };
    Provedor.definirBanco({
        dbGet: async (q) => {
            if (/FROM chamados WHERE id/.test(q)) return { id: 'ch_1', status: 'Em Andamento', tecnico_id: 'u_tec', tenant_id: 'tnt_default', data_conclusao: null };
            if (/configuracoes_garantia/.test(q)) return { valor: '30' };
            return null;
        },
        dbAll: async () => [],
        dbRun: async (q) => { if (/^\s*UPDATE chamados/.test(q)) est.updates++; return { changes: 1 }; },
    });
    let recebido = null;
    Eventos.ouvir('chamado.resolvido', (f, { db }) => { recebido = db; }, { id: 'teste.captura' });
    await new ChamadoManager().resolverChamado('ch_1', 'u_adm', 'ok');
    assert.equal(est.updates, 1);
    for (const m of ['dbRun', 'dbGet', 'dbAll']) assert.equal(typeof recebido[m], 'function', `o banco do ouvinte precisa de ${m}`);
});
