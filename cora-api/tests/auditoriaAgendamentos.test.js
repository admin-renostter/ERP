'use strict';
// Rotinas agendadas passam a gravar a auditoria pelo servico unico (Fase 1.1, area agendamentos): o auditar()
// que a rotina de retencao LGPD do RH (rh.retencao_lgpd, 03:30) entrega ao rodarRetencao() em services/agendamentos.js.
// Mesma gravacao de antes: usuario "sistema", nome "Rotina de retencao", sem IP, detalhes em JSON e falha silenciosa.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const NOME = 'Rotina de reten\u00e7\u00e3o';
const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';

const rotinasRegistradas = {};
stub('services/rotinas', { agendar: (cron, expr, nome, fn) => { rotinasRegistradas[nome] = { expr, fn }; } });
let chamadaRetencao = null;
stub('services/rh/retencao', {
    rodarRetencao: async (db, opcoes) => {
        chamadaRetencao = { db, opcoes };
        await opcoes.auditar('RH_CANDIDATO_ANONIMIZADO', 'rh_candidatos', 'cand_1', { motivo: 'retencao', candidaturas: 2 });
        await opcoes.auditar('RH_SEM_DETALHES', 'rh_candidatos', 'cand_2');
        return { anonimizados: 2 };
    },
});
load('services/agendamentos').registrar({});

const auditorias = [];
let falhaAuditoria = false;
const banco = () => ({
    dbAll: async () => [],
    dbGet: async () => null,
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            if (falhaAuditoria) throw new Error('banco fora');
            auditorias.push({ sql, p });
        }
        return { changes: 1 };
    },
});
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

test('a rotina de retencao esta registrada e entrega o auditar ao rodarRetencao', async () => {
    const r = rotinasRegistradas['rh.retencao_lgpd'];
    assert.ok(r, 'rotina rh.retencao_lgpd nao registrada');
    assert.equal(r.expr, '30 3 * * *');
    const resultado = await r.fn(banco());
    assert.deepEqual(resultado, { anonimizados: 2 });
    assert.equal(typeof chamadaRetencao.opcoes.auditar, 'function');
    assert.deepEqual(Object.keys(chamadaRetencao.db).sort(), ['dbAll', 'dbGet', 'dbRun']);
});

test('auditar grava pelo servico: usuario "sistema", nome da rotina, entidade, id e detalhes', async () => {
    const a = auditorias.find((x) => x.p[2] === 'RH_CANDIDATO_ANONIMIZADO');
    assert.ok(a, 'auditoria nao gravada');
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['sistema', NOME, 'rh_candidatos', 'cand_1', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { motivo: 'retencao', candidaturas: 2 });
});

test('sem detalhes grava objeto vazio', () => {
    const a = auditorias.find((x) => x.p[2] === 'RH_SEM_DETALHES');
    assert.ok(a);
    assert.deepEqual(JSON.parse(a.p[5]), {});
    assert.equal(a.p[4], 'cand_2');
});

test('se a auditoria falhar, a rotina de retencao continua e termina', async () => {
    const antes = auditorias.length;
    falhaAuditoria = true;
    let r;
    try { r = await calar(() => rotinasRegistradas['rh.retencao_lgpd'].fn(banco())); } finally { falhaAuditoria = false; }
    assert.deepEqual(r, { anonimizados: 2 });
    assert.equal(auditorias.length, antes);
});

test('agendamentos nao tem mais copia do INSERT e usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services/agendamentos.js'), 'utf8');
    assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), 'ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'nao usa Auditoria.registrar');
});
