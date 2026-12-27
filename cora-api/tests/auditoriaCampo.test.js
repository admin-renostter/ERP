'use strict';
// Modo campo passa a gravar a auditoria pelo servico unico (Fase 1.1, area campo): a mudanca de status
// feita pelo tecnico (services/campo/CampoService.js). Mesmo SQL e mesma ordem de parametros do servico;
// falha ao auditar continua sem derrubar a acao. A linha real no banco ('status_chamado') segue conferida
// em campo.test.js, que roda em PostgreSQL na CI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./_stubs');

const auditorias = [];
const gravados = [];
let falhaAuditoria = false;

const CHAMADO = { id: 'ch_camp1', tenant_id: 't1', tecnico_id: 'usr_tec', status: 'Aberto', dados_json: null, data_conclusao: null };
const banco = () => ({
    dbGet: async (sql) => (/FROM campo_acoes/.test(sql) ? null : (/FROM chamados/.test(sql) ? { ...CHAMADO } : null)),
    dbAll: async () => [],
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            if (falhaAuditoria) throw new Error('banco fora');
            auditorias.push({ sql, p });
        } else gravados.push({ sql, p });
        return { changes: 1 };
    },
});

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const ctx = { usuarioId: 'usr_tec', nome: 'Tadeu', papel: 'tech', tenantId: 't1' };
const mudarStatus = (db, uid, extra = {}) => load('services/campo/CampoService').sincronizar(db, ctx,
    [{ uid, tipo: 'status', chamadoId: 'ch_camp1', statusNovo: 'Em Andamento', statusVisto: 'Aberto', em: '2026-12-20T10:00:00.000Z', ...extra }]);
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

test('mudar status no modo campo grava status_chamado pelo servico com tecnico, nome, entidade e detalhes', async () => {
    const [r] = await mudarStatus(banco(), 'uid_status_ok1');
    assert.equal(r.ok, true);
    assert.equal(r.statusAtual, 'Em Andamento');
    assert.equal(auditorias.length, 1);
    const a = auditorias[0];
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[2], a.p[3], a.p[4], a.p[6]], ['usr_tec', 'Tadeu', 'status_chamado', 'chamado', 'ch_camp1', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { de: 'Aberto', para: 'Em Andamento', origem: 'modo-campo', em: '2026-12-20T10:00:00.000Z' });
});

test('sem nome no contexto grava nome vazio', async () => {
    auditorias.length = 0;
    const db = banco();
    await load('services/campo/CampoService').sincronizar(db, { ...ctx, nome: undefined },
        [{ uid: 'uid_status_sem_nome', tipo: 'status', chamadoId: 'ch_camp1', statusNovo: 'Em Andamento', statusVisto: 'Aberto' }]);
    assert.equal(auditorias[0].p[1], '');
});

test('se a auditoria falhar, a mudanca de status continua valendo e a acao volta ok', async () => {
    auditorias.length = 0;
    gravados.length = 0;
    falhaAuditoria = true;
    let r;
    try { [r] = await calar(() => mudarStatus(banco(), 'uid_status_falha1')); } finally { falhaAuditoria = false; }
    assert.equal(r.ok, true);
    assert.equal(r.statusAtual, 'Em Andamento');
    assert.equal(auditorias.length, 0);
    assert.ok(gravados.some((g) => /UPDATE chamados SET/.test(g.sql)), 'o status foi gravado mesmo sem a auditoria');
});

test('conflito de status (chamado ja mudou) nao grava auditoria de mudanca', async () => {
    auditorias.length = 0;
    const [r] = await mudarStatus(banco(), 'uid_status_conf1', { statusVisto: 'Em Andamento' });
    assert.equal(r.conflito, true);
    assert.equal(auditorias.length, 0);
});

test('o CampoService nao tem mais copia do INSERT e usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services/campo/CampoService.js'), 'utf8');
    assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), 'ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'nao usa Auditoria.registrar');
});
