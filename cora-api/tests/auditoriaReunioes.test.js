'use strict';
// Reunioes passa a gravar a auditoria pelo servico unico (Fase 1.1, area reunioes): o auditar() de
// services/reunioes/index.js (criada, agendada, cancelada, ata, apagada, tarefas no CRM...).
// Mesma gravacao de antes: entidade "reuniao", usuario "sistema" quando nao ha usuario, horario gravado
// na hora (created_at) e detalhes { tenant, detalhe }. Falha ao auditar continua sem derrubar o fluxo.
// As linhas reais no banco seguem em reunioes.test.js, que roda em PostgreSQL na CI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./_stubs');

const auditorias = [];
let falhaAuditoria = false;
const banco = (reuniao) => ({
    dbGet: async () => reuniao,
    dbAll: async () => [],
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            if (falhaAuditoria) throw new Error('banco fora');
            auditorias.push({ sql, p });
        }
        return { changes: 1 };
    },
});

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
const ultima = (acao) => [...auditorias].reverse().find((a) => a.p[2] === acao);
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

test('apagar reuniao grava "apagada" pelo servico com usuario, nome, entidade, tenant e horario', async () => {
    const R = load('services/reunioes');
    const antes = Date.now();
    const r = await R.apagar(banco({ audio_caminho: null }), { tenant: 'tnt_x', id: 'reu_1', usuario: { id: 'usr_5', nome: 'Vera' } });
    assert.equal(r.apagada, true);
    const a = ultima('apagada');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_5', 'Vera', 'reuniao', 'reu_1', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { tenant: 'tnt_x', detalhe: null });
    assert.ok(a.p[7] instanceof Date, 'created_at gravado explicitamente, como antes');
    assert.ok(a.p[7].getTime() >= antes && a.p[7].getTime() <= Date.now());
});

test('sem usuario (rotina automatica) grava usuario nulo e nome "sistema"', async () => {
    const R = load('services/reunioes');
    await R.apagar(banco({ audio_caminho: null }), { id: 'reu_2' });
    const a = ultima('apagada');
    assert.equal(a.p[0], null);
    assert.equal(a.p[1], 'sistema');
    assert.deepEqual(JSON.parse(a.p[5]), { tenant: 'tnt_default', detalhe: null });
});

test('se a auditoria falhar, apagar a reuniao continua dando certo', async () => {
    const R = load('services/reunioes');
    const antes = auditorias.length;
    falhaAuditoria = true;
    let r;
    try { r = await calar(() => R.apagar(banco({ audio_caminho: null }), { id: 'reu_3', usuario: { id: 'u' } })); } finally { falhaAuditoria = false; }
    assert.equal(r.apagada, true);
    assert.equal(auditorias.length, antes);
});

test('reuniao inexistente nao grava auditoria', async () => {
    const R = load('services/reunioes');
    const antes = auditorias.length;
    await assert.rejects(() => R.apagar(banco(null), { id: 'reu_nao_existe' }), /nao encontrada|não encontrada/i);
    assert.equal(auditorias.length, antes);
});

test('o servico de reunioes nao tem mais copia do INSERT e usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services/reunioes/index.js'), 'utf8');
    assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), 'ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'nao usa Auditoria.registrar');
});
