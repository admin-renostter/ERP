'use strict';
// "Pergunte ao ERP" (problemas) passa a gravar a auditoria pelo servico unico (Fase 1.1, area problemas): o auditar()
// de services/problemas.js (problema.ignorar e problema.acao.*, silencioso) e o marcador do lembrete de cobranca
// (entidade "reminder", acao "MANUAL"), que e ESTRITO: a varredura le esse registro para nao reenviar em 24 h, entao se
// ele nao for gravado o erro sobe, como antes. As linhas reais no banco seguem em problemas.test.js (PostgreSQL na CI).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./_stubs');

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
const PROBLEMA = { id: 'prb_1', registro_tipo: 'cobranca', registro_id: 'cb_7', verificacao: 'cobranca_vencida', status: 'aberto' };
const COBRANCA = { id: 'cb_7', valor: 250, status: 'OVERDUE', data_vencimento: '2026-12-01', email: 'maria@exemplo.com', cliente: 'Maria' };
const USUARIO = { id: 'usr_1', nome: 'Ana' };

const auditorias = [];
let falhaAuditoria = false;
const banco = () => ({
    dbAll: async () => [],
    dbGet: async (sql) => {
        if (/FROM problemas/.test(sql)) return PROBLEMA;
        if (/FROM cobrancas/.test(sql)) return COBRANCA;
        if (/MAX\(created_at\)/.test(sql)) return { em: null };
        return null;
    },
    dbRun: async (sql, p) => {
        if (/INSERT INTO logs_auditoria/.test(sql)) {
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
const ultima = (acao) => [...auditorias].reverse().find((a) => a.p[2] === acao);

test('ignorar grava "problema.ignorar" pelo servico: usuario, entidade do registro, detalhes e horario', async () => {
    const P = load('services/problemas');
    const agora = new Date('2026-12-27T15:00:00Z');
    const antes = Date.now();
    const r = await P.ignorar(banco(), { tenant: 'tnt_x', id: 'prb_1', dias: 3, usuario: USUARIO, agora });
    assert.equal(r.id, 'prb_1');
    const a = ultima('problema.ignorar');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_1', 'Ana', 'cobranca', 'cb_7', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { problema_id: 'prb_1', verificacao: 'cobranca_vencida', origem: 'Pergunte ao ERP', dias: 3 });
    assert.ok(a.p[7] instanceof Date && a.p[7].getTime() >= antes && a.p[7].getTime() <= Date.now());
});

test('ignorar sem usuario grava usuario e nome nulos', async () => {
    const P = load('services/problemas');
    await P.ignorar(banco(), { tenant: 'tnt_x', id: 'prb_1', dias: 1 });
    const a = auditorias[auditorias.length - 1];
    assert.deepEqual([a.p[0], a.p[1]], [null, null]);
});

test('se a auditoria falhar, ignorar o problema continua dando certo', async () => {
    const P = load('services/problemas');
    const antes = auditorias.length;
    falhaAuditoria = true;
    let r;
    try { r = await calar(() => P.ignorar(banco(), { tenant: 'tnt_x', id: 'prb_1', dias: 2, usuario: USUARIO })); } finally { falhaAuditoria = false; }
    assert.equal(r.id, 'prb_1');
    assert.equal(auditorias.length, antes);
});

test('reenviar cobranca grava o marcador "reminder/MANUAL" com e-mail mascarado e horario do contexto', async () => {
    const P = load('services/problemas');
    P._usarCarteiro(async () => ({ mode: 'smtp' }));
    const agora = new Date('2026-12-27T15:00:00Z');
    const r = await P.ACOES.reenviar_cobranca.executar(banco(), 'tnt_x', PROBLEMA, null, USUARIO, { agora, hoje: '2026-12-27' });
    assert.match(r.mensagem, /reenviada por e-mail/i);
    const a = ultima('MANUAL');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_1', 'Ana', 'reminder', 'cb_7', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { cobrancaId: 'cb_7', sentTo: 'm***@exemplo.com', origem: 'Pergunte ao ERP', modo: 'smtp' });
    assert.ok(!JSON.stringify(a.p).includes('maria@exemplo.com'), 'e-mail completo na auditoria');
    assert.equal(a.p[7], agora);
});

test('o marcador do lembrete e estrito: se nao for gravado, o erro sobe como antes', async () => {
    const P = load('services/problemas');
    P._usarCarteiro(async () => ({ mode: 'smtp' }));
    const antes = auditorias.length;
    falhaAuditoria = true;
    try {
        await calar(() => assert.rejects(
            () => P.ACOES.reenviar_cobranca.executar(banco(), 'tnt_x', PROBLEMA, null, USUARIO, { agora: new Date(), hoje: '2026-12-27' }),
            /banco fora/));
    } finally { falhaAuditoria = false; }
    assert.equal(auditorias.length, antes);
});

test('o servico de problemas nao tem mais copia do INSERT e usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services/problemas.js'), 'utf8');
    assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), 'ainda escreve o INSERT');
    assert.equal((src.match(/Auditoria\.registrar\(/g) || []).length, 2, 'esperava os 2 usos do servico');
});
