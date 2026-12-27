'use strict';
// A regua de lembretes passa a gravar a auditoria pelo servico unico (Fase 1.1, area lembretes): o auditLog() de
// services/ReminderService.js (assinatura, renovacao e boleto). Esses registros sao o marcador de "ja enviei este
// estagio", lido pelas consultas de idempotencia da propria regua. O horario NAO e passado de proposito: o banco
// carimba created_at (padrao da coluna), a mesma fonte das consultas "created_at > datetime('now', '-1 day')".
// O SQL antigo usava datetime('now'), que so existia no SQLite; agora o INSERT e portavel.
// Falha ao auditar continua sem derrubar a regua.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const auditorias = [];
let falhaAuditoria = false;
let chamadasDbAll = 0;
const COBRANCA = { id: 'cb_7', valor: 250, data_vencimento: '2026-12-30', cliente_nome: 'Maria', cliente_email: 'maria@exemplo.com', telefone: null };
let falhaEnvio = null;

stub('database', {
    dbAll: async () => (chamadasDbAll++ === 0 ? [COBRANCA] : []),
    dbGet: async () => null,
    dbRun: async (sql, p) => {
        if (/INSERT INTO logs_auditoria/.test(sql)) {
            if (falhaAuditoria) throw new Error('banco fora');
            auditorias.push({ sql, p });
        }
        return { changes: 1 };
    },
});
stub('services/ContractAutomation', {});
stub('WhatsAppService', { isWhatsAppAvailable: () => false });
stub('NotificationService', class { constructor() { this.transporter = {}; } async enviarCobranca() { if (falhaEnvio) throw new Error(falhaEnvio); } });
stub('infra/email', { sendSignatureReminder: async () => ({}) });
const R = load('services/ReminderService');

const calar = async (fn) => {
    const original = console.warn;
    const log = console.log;
    console.warn = () => {};
    console.log = () => {};
    try { return await fn(); } finally { console.warn = original; console.log = log; }
};

test('auditLog grava pelo servico: entidade, id, acao e detalhes, sem usuario, sem IP e sem horario do app', async () => {
    await R.auditLog('reminder', 'cb_7', 'PRE_DUE_5', { cobrancaId: 'cb_7', sentTo: 'maria@exemplo.com' });
    const a = auditorias[auditorias.length - 1];
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.ok(!/datetime\(/i.test(a.sql), 'SQL ainda depende do datetime() do SQLite');
    assert.ok(!/created_at/.test(a.sql), 'o horario deve ficar com o banco');
    assert.deepEqual([a.p[0], a.p[1], a.p[2], a.p[3], a.p[4], a.p[6]], [null, null, 'PRE_DUE_5', 'reminder', 'cb_7', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { cobrancaId: 'cb_7', sentTo: 'maria@exemplo.com' });
});

test('sem detalhes grava objeto vazio e o id numerico passa como veio', async () => {
    await R.auditLog('reminder', 42, 'AUTO_ACTIVATED');
    const a = auditorias[auditorias.length - 1];
    assert.equal(a.p[4], 42);
    assert.deepEqual(JSON.parse(a.p[5]), {});
});

test('se a auditoria falhar, auditLog nao lanca erro', async () => {
    const antes = auditorias.length;
    falhaAuditoria = true;
    try { await calar(() => R.auditLog('reminder', 'cb_7', 'PRE_DUE_5', {})); } finally { falhaAuditoria = false; }
    assert.equal(auditorias.length, antes);
});

test('a regua de boleto grava o marcador do estagio enviado', async () => {
    chamadasDbAll = 0;
    falhaEnvio = null;
    const antes = auditorias.length;
    const r = await calar(() => R.processBoletoReminders());
    assert.equal(r.sent, 1);
    const novas = auditorias.slice(antes);
    assert.equal(novas.length, 1);
    assert.deepEqual([novas[0].p[2], novas[0].p[3], novas[0].p[4]], ['PRE_DUE_5', 'reminder', 'cb_7']);
    assert.deepEqual(JSON.parse(novas[0].p[5]), { cobrancaId: 'cb_7', sentTo: 'maria@exemplo.com' });
});

test('quando o envio falha, a regua grava FAILED com o erro e o estagio', async () => {
    chamadasDbAll = 0;
    falhaEnvio = 'smtp caiu';
    const antes = auditorias.length;
    let r;
    try { r = await calar(() => R.processBoletoReminders()); } finally { falhaEnvio = null; }
    assert.equal(r.failed, 1);
    const f = auditorias.slice(antes).find((a) => a.p[2] === 'FAILED');
    assert.ok(f, 'FAILED nao gravado');
    assert.deepEqual(JSON.parse(f.p[5]), { error: 'smtp caiu', stage: 'PRE_DUE_5' });
});

test('se a auditoria falhar no meio da regua, o boleto e contado como enviado e a regua termina', async () => {
    chamadasDbAll = 0;
    falhaEnvio = null;
    falhaAuditoria = true;
    let r;
    try { r = await calar(() => R.processBoletoReminders()); } finally { falhaAuditoria = false; }
    assert.equal(r.sent, 1);
    assert.equal(r.failed, 0);
});

test('o servico de lembretes nao tem mais copia do INSERT e usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services/ReminderService.js'), 'utf8');
    assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), 'ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'nao usa Auditoria.registrar');
});
