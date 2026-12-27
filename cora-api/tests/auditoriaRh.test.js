'use strict';
// RH passa a gravar a auditoria pelo servico unico (Fase 1.1, area RH): o auditar() das rotas
// (routes/rh.js) e o registrarAuditoria() dos contratos do colaborador (services/rh/contratos.js).
// Mesmo SQL e mesma ordem de parametros do servico; falha ao auditar continua sem derrubar a acao.
// As consultas ao banco real (RH_VAGA_CRIADA, RH_CPF_VISUALIZADO etc.) seguem nos testes rh*.test.js
// que rodam em PostgreSQL na CI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const auditorias = [];
let falhaAuditoria = false;
const dbRun = async (sql, p) => {
    if (/logs_auditoria/.test(sql)) {
        if (falhaAuditoria) throw new Error('banco fora');
        auditorias.push({ sql, p });
    }
    return { changes: 1 };
};
stub('database', { dbGet: async () => null, dbAll: async () => [], dbRun });

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const ultima = (acao) => [...auditorias].reverse().find((a) => a.p[2] === acao);
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

test('auditar() das rotas de RH grava pelo servico com usuario, nome, entidade e IP', async () => {
    const { auditar } = load('routes/rh')._internos;
    const req = { auditInfo: { userId: 'usr_rh', userName: 'Rita' }, ip: '10.1.1.1' };
    await auditar(req, 'RH_VAGA_CRIADA', 'rh_vagas', 'vg_1', { titulo: 'Tecnico' });
    const a = ultima('RH_VAGA_CRIADA');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_rh', 'Rita', 'rh_vagas', 'vg_1', '10.1.1.1']);
    assert.deepEqual(JSON.parse(a.p[5]), { titulo: 'Tecnico' });
});

test('auditar() acrescenta "via" aos detalhes, usa nome vazio e IP nulo quando faltam', async () => {
    const { auditar } = load('routes/rh')._internos;
    await auditar({ auditInfo: { userId: 'integracao', via: 'site' } }, 'RH_CANDIDATO_CRIADO', 'rh_candidaturas', 'cd_1', { vaga: 'vg_1' });
    const a = ultima('RH_CANDIDATO_CRIADO');
    assert.equal(a.p[1], '');
    assert.equal(a.p[6], null);
    assert.deepEqual(JSON.parse(a.p[5]), { vaga: 'vg_1', via: 'site' });
    await auditar({ auditInfo: { userId: 'u' } }, 'RH_CPF_VISUALIZADO', 'rh_colaboradores', 'cl_1');
    assert.deepEqual(JSON.parse(ultima('RH_CPF_VISUALIZADO').p[5]), {});
});

test('auditar() continua sem lancar erro quando o banco recusa a auditoria', async () => {
    const { auditar } = load('routes/rh')._internos;
    falhaAuditoria = true;
    try { await calar(() => auditar({ auditInfo: { userId: 'u' }, ip: '1.1.1.1' }, 'RH_X', 'rh_vagas', 'v')); } finally { falhaAuditoria = false; }
    assert.equal(ultima('RH_X'), undefined);
});

test('restaurarModelo grava RH_CONTRATO_TEXTO_RESTAURADO pelo servico, entidade rh_contratos e nome do autor', async () => {
    const Contratos = load('services/rh/contratos');
    const db = { dbRun, dbGet: async () => null, dbAll: async () => [] };
    const contrato = { id: 'ct_1', tipo: 'contrato', situacao: 'rascunho', colaborador_id: 'cl_1', html_personalizado: '<p>texto alterado</p>' };
    // o PDF novo depende de modelo, arquivo e armazenamento: aqui interessa so a auditoria, gravada antes
    await Contratos.restaurarModelo(db, { contrato, autorId: 'usr_rh', autorNome: 'Rita' }).catch(() => {});
    const a = ultima('RH_CONTRATO_TEXTO_RESTAURADO');
    assert.ok(a, 'auditoria gravada antes de gerar o PDF');
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_rh', 'Rita', 'rh_contratos', 'ct_1', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { colaborador: 'cl_1', antes: '<p>texto alterado</p>' });
});

test('restaurarModelo nao falha por causa da auditoria quando o banco a recusa', async () => {
    const Contratos = load('services/rh/contratos');
    const db = { dbRun, dbGet: async () => null, dbAll: async () => [] };
    const contrato = { id: 'ct_2', tipo: 'contrato', situacao: 'rascunho', colaborador_id: 'cl_2', html_personalizado: '<p>x</p>' };
    let erro = null;
    falhaAuditoria = true;
    try { await calar(() => Contratos.restaurarModelo(db, { contrato, autorId: 'u' }).catch((e) => { erro = e; })); } finally { falhaAuditoria = false; }
    assert.ok(!erro || !/banco fora/.test(erro.message), 'o erro da auditoria nao pode escapar');
});

test('os dois arquivos de RH nao tem mais copia do INSERT e usam o servico', () => {
    for (const rel of ['routes/rh.js', 'services/rh/contratos.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), `${rel} ainda escreve o INSERT`);
        assert.ok(/Auditoria\.registrar\(/.test(src), `${rel} nao usa Auditoria.registrar`);
    }
});
