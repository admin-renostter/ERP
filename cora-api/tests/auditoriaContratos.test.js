'use strict';
// Contratos passa a gravar a auditoria pelo servico unico (Fase 1.1, area contratos): o webhook
// antigo da Autentique e o fluxo de assinatura (ContractAutomation). Mesmo SQL e mesma ordem de
// parametros do servico; o que muda e quem escreve. Falha ao auditar nao derruba o fluxo.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

delete process.env.AUTENTIQUE_WEBHOOK_SECRET; // o webhook le o segredo ao carregar

const auditorias = [];
let falhaAuditoria = false;
stub('database', {
    dbGet: async () => null,
    dbAll: async () => [],
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            if (falhaAuditoria) throw new Error('banco fora');
            auditorias.push({ sql, p });
            return {};
        }
        return { changes: 1 };
    },
});
stub('services/PdfGenerator', {});
stub('infra/signature', { getDocument: async () => ({ signers_history: [] }) });
stub('infra/email', {});
stub('services/contratos/ContratoManager', {});

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const ultima = (acao) => [...auditorias].reverse().find((a) => a.p[2] === acao);
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

let srv, base;
before(async () => {
    const express = require('express');
    const app = express();
    app.use('/wh', load('routes/autentique-webhook'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));

const chamarWebhook = (body) => fetch(base + '/wh', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('webhook antigo da Autentique grava o status do contrato pelo servico, com usuario system e IP', async () => {
    const r = await chamarWebhook({ event: 'document_signed', document: { id: 'doc-42', name: 'Contrato Alfa' }, signer: { email: 'cli@alfa.com' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'assinado');
    const a = ultima('assinado');
    assert.ok(a, 'auditoria do webhook gravada');
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.equal(a.p[0], 'system');
    assert.equal(a.p[1], null);
    assert.equal(a.p[3], 'autentique_webhook');
    assert.equal(a.p[4], 'doc-42');
    assert.deepEqual(JSON.parse(a.p[5]), { event: 'document_signed', signer: 'cli@alfa.com', document_name: 'Contrato Alfa' });
    assert.ok(a.p[6], 'IP de quem chamou');
});

test('webhook antigo continua respondendo sucesso se o banco recusar a auditoria', async () => {
    falhaAuditoria = true;
    try {
        const r = await calar(() => chamarWebhook({ event: 'document_rejected', document: { id: 'doc-43' } }));
        assert.equal(r.status, 200);
        assert.equal(r.body.success, true);
        assert.equal(r.body.status, 'rejeitado');
    } finally { falhaAuditoria = false; }
});

test('ContractAutomation.audit grava a entidade contrato_automation com o SQL do servico', async () => {
    const { audit } = load('services/ContractAutomation');
    await audit('c-7', 'STATUS_CHANGE', { newStatus: 'Ativo' });
    const a = ultima('STATUS_CHANGE');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.equal(a.p[0], null);
    assert.equal(a.p[1], null);
    assert.equal(a.p[3], 'contrato_automation');
    assert.equal(a.p[4], 'c-7');
    assert.deepEqual(JSON.parse(a.p[5]), { newStatus: 'Ativo' });
    assert.equal(a.p[6], null);
});

test('ContractAutomation.audit aceita contrato nulo e nao lanca erro quando o banco falha', async () => {
    const { audit } = load('services/ContractAutomation');
    await audit(null, 'WEBHOOK_GET_FAILED', { envelopeId: 'e1' });
    assert.equal(ultima('WEBHOOK_GET_FAILED').p[4], null);
    falhaAuditoria = true;
    try { await calar(() => audit('c-8', 'ENVELOPE_CREATED', {})); } finally { falhaAuditoria = false; }
    assert.equal(ultima('ENVELOPE_CREATED'), undefined, 'nada gravado quando o banco falha');
});

test('processWebhook do ContractAutomation audita contrato nao encontrado pelo servico', async () => {
    const { processWebhook } = load('services/ContractAutomation');
    const r = await processWebhook('env-99', {});
    assert.equal(r.success, false);
    const a = ultima('WEBHOOK_CONTRACT_NOT_FOUND');
    assert.ok(a);
    assert.equal(a.p[3], 'contrato_automation');
    assert.equal(JSON.parse(a.p[5]).envelopeId, 'env-99');
});

test('os dois arquivos de contratos nao tem mais copia do INSERT e usam o servico', () => {
    for (const rel of ['routes/autentique-webhook.js', 'services/ContractAutomation.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), `${rel} ainda escreve o INSERT`);
        assert.ok(/Auditoria\.registrar\(/.test(src), `${rel} nao usa Auditoria.registrar`);
    }
});
