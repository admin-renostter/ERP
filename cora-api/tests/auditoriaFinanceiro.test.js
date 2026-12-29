'use strict';
// Financeiro passa a gravar a auditoria pelo servico unico (Fase 1.1, area financeiro): aprovacoes
// (routes/approvals.js), CobrancaManager._audit e a configuracao de banco do legado de cobrancas.
// Mesmo SQL e mesma ordem de parametros do servico. Aprovacoes e configuracao continuam devolvendo
// erro quando a auditoria falha (como antes); o _audit do CobrancaManager continua silencioso.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const auditorias = [];
const viaTenant = [];
let falhaAuditoria = false;
const gravar = (lista) => async (sql, p) => {
    if (/logs_auditoria/.test(sql)) {
        if (falhaAuditoria) throw new Error('banco fora');
        lista.push({ sql, p });
        return {};
    }
    return { changes: 1 };
};
stub('database', { dbGet: async () => null, dbAll: async () => [], dbRun: gravar(auditorias) });
const PENDENCIA = { id: 'appr_1', status: 'PENDING', request_value: 500, tier: 'admin' };
stub('infra/tenantAwareDb', {
    dbGetTenant: async () => ({ ...PENDENCIA }),
    dbAllTenant: async () => [],
    dbRunTenant: gravar(viaTenant),
    runWithTenant: (req, fn) => fn(),
});
stub('NotificationService', class NotificacaoFalsa {});

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const ultima = (lista, acao) => [...lista].reverse().find((a) => a.p[2] === acao);
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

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

const chamar = (url, body) => fetch(base + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-user-id': 'usr_1', 'x-user-role': 'admin' },
    body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('aprovar pendencia grava pelo servico, pelo caminho do tenant, com o SQL e a ordem de sempre', async () => {
    const r = await chamar('/api/approvals/appr_1/approve', { reason: 'ok' });
    assert.equal(r.status, 200);
    const a = ultima(viaTenant, 'aprovar_pendencia');
    assert.ok(a, 'auditoria gravada via dbRunTenant (mantem a injecao do tenant_id)');
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.equal(a.p[0], 'usr_1');
    assert.equal(a.p[1], '');
    assert.equal(a.p[3], 'pending_approval');
    assert.equal(a.p[4], 'appr_1');
    assert.deepEqual(JSON.parse(a.p[5]), { value: 500, tier: 'admin', role: 'admin' });
    assert.ok(a.p[6], 'IP de quem chamou');
    assert.equal(auditorias.length, 0, 'nada gravado fora do tenant');
});

test('editar valor e rejeitar gravam as acoes e os detalhes de sempre', async () => {
    const motivo = 'Cliente renegociou o valor com o comercial e o financeiro concordou.';
    const e = await chamar('/api/approvals/appr_1/edit', { newValue: 800, reason: motivo });
    assert.equal(e.status, 200);
    const ed = ultima(viaTenant, 'editar_valor_pendencia');
    assert.ok(ed);
    assert.equal(ed.sql, SQL_DO_SERVICO);
    assert.deepEqual(JSON.parse(ed.p[5]), { original: 500, novo: 800, motivo });

    const rejeicao = 'Valor fora da politica e sem justificativa do comercial.';
    const rj = await chamar('/api/approvals/appr_1/reject', { reason: rejeicao });
    assert.equal(rj.status, 200);
    const re = ultima(viaTenant, 'rejeitar_pendencia');
    assert.ok(re);
    assert.deepEqual(JSON.parse(re.p[5]), { motivo: rejeicao });
});

test('se a auditoria falhar, aprovar, editar e rejeitar continuam devolvendo erro (comportamento de antes)', async () => {
    const chamadas = [
        ['/api/approvals/appr_1/approve', { reason: 'ok' }],
        ['/api/approvals/appr_1/edit', { newValue: 800, reason: 'Cliente renegociou o valor com o comercial e o financeiro concordou.' }],
        ['/api/approvals/appr_1/reject', { reason: 'Valor fora da politica e sem justificativa do comercial.' }],
    ];
    falhaAuditoria = true;
    try {
        for (const [url, corpo] of chamadas) {
            const r = await calar(() => chamar(url, corpo));
            assert.equal(r.status, 500, url);
            assert.equal(r.body.success, false, url);
        }
    } finally { falhaAuditoria = false; }
});

test('CobrancaManager._audit grava pelo servico: usuario system por padrao, detalhes e payload completo', async () => {
    const CobrancaManager = require('../services/pagamentos/CobrancaManager');
    await CobrancaManager.prototype._audit.call(null, null, 'COBRANCA_CRIADA', 'cobranca', 'cob_1', { valor: 10 }, null, '10.0.0.1');
    const a = ultima(auditorias, 'COBRANCA_CRIADA');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.equal(a.p[0], 'system');
    assert.equal(a.p[1], '');
    assert.equal(a.p[3], 'cobranca');
    assert.equal(a.p[4], 'cob_1');
    assert.deepEqual(JSON.parse(a.p[5]), { valor: 10 });
    assert.equal(a.p[6], '10.0.0.1');

    await CobrancaManager.prototype._audit.call(null, 'usr_9', 'GATEWAY_RESPOSTA', 'cobranca', 'cob_2', {}, { bruto: true });
    const c = ultima(auditorias, 'GATEWAY_RESPOSTA');
    assert.match(c.sql, /detalhes_json_full/);
    assert.equal(c.p[0], 'usr_9');
    assert.equal(c.p[c.p.length - 1], JSON.stringify({ bruto: true }));
});

test('CobrancaManager._audit continua silencioso quando o banco falha', async () => {
    const CobrancaManager = require('../services/pagamentos/CobrancaManager');
    falhaAuditoria = true;
    try {
        await calar(() => CobrancaManager.prototype._audit.call(null, 'u', 'X', 'cobranca', 'c', {}));
    } finally { falhaAuditoria = false; }
});

test('configurar banco do legado de cobrancas grava a auditoria pelo servico e devolve erro se ela falhar', async () => {
    const rotas = {};
    const app = { get() {}, post: (url, ...h) => { rotas[url] = h[h.length - 1]; }, put() {}, delete() {}, patch() {}, use() {} };
    const dbRun = gravar(auditorias);
    load('routes/legado/cobrancas')(app, {
        requireRole: () => (req, res, next) => next(),
        dbGet: async () => ({ id: 7 }), dbAll: async () => [], dbRun,
        path, encrypt: (v) => v, decrypt: (v) => v, syncBanks: async () => {}, manager: {},
        verifyWebhookSignature: () => (req, res, next) => next(),
        getGateway: async () => ({}), limparCacheGateways: () => {},
    });
    const handler = rotas['/api/configuracoes'];
    assert.equal(typeof handler, 'function', 'rota /api/configuracoes registrada');
    const resposta = () => { const r = { codigo: 200 }; r.status = (c) => { r.codigo = c; return r; }; r.json = (j) => { r.corpo = j; return r; }; return r; };
    const body = { provider: 'cora', ambiente: 'sandbox', clientId: 'cid', ativo: 1, userId: 'usr_2', userName: 'Bia' };

    const ok = resposta();
    await handler({ body }, ok);
    assert.equal(ok.codigo, 200);
    const a = ultima(auditorias, 'configurar');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4]], ['usr_2', 'Bia', 'configuracao', 'cora']);
    assert.deepEqual(JSON.parse(a.p[5]), { ambiente: 'sandbox', ativo: 1 });

    falhaAuditoria = true;
    try {
        const erro = resposta();
        await handler({ body }, erro);
        assert.equal(erro.codigo, 500);
    } finally { falhaAuditoria = false; }
});

test('os tres arquivos do financeiro nao tem mais copia do INSERT e usam o servico', () => {
    for (const rel of ['routes/approvals.js', 'services/pagamentos/CobrancaManager.js', 'routes/legado/cobrancas.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), `${rel} ainda escreve o INSERT`);
        assert.ok(/uditoria['"]?\)?\.registrar\(|Auditoria\.registrar\(/.test(src), `${rel} nao usa o servico`);
    }
});
