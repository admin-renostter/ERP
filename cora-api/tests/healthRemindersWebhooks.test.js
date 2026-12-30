'use strict';
// PR 4.21 (Fase 4): health, reminders e webhooks-signature deixam de importar database.js.
//  - health: so troca o import (o SELECT 1 da sonda continua na rota, e infra);
//  - reminders: as consultas do /status foram para services/lembretes.js;
//  - webhooks-signature: o INSERT do log da Autentique foi para services/webhooksRecebidos.js.
// Em producao nada muda. As rotas sobem por HTTP com o database.js direto TRANCADO: qualquer acesso a ele derruba o teste.
const SEGREDO = 'segredo-de-teste-autentique';
process.env.AUTENTIQUE_WEBHOOK_SECRET = SEGREDO; // antes de qualquer require: a rota le o segredo ao carregar

const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const acessosDiretos = [];
const trancado = (nome) => async () => { acessosDiretos.push(nome); throw new Error('database.js acessado direto: ' + nome); };
stub('database', { dbGet: trancado('dbGet'), dbAll: trancado('dbAll'), dbRun: trancado('dbRun'), close: async () => {}, driver: 'postgres' });
stub('middleware/authJWT', new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : () => (req, res, next) => next()) }));

// redis, cron e integracoes: comandados pelo teste
const redis = { disponivel: false, ping: async () => 'PONG' };
stub('infra/redis', { getRedis: () => ({ ping: () => redis.ping() }), isRedisAvailable: () => redis.disponivel });
stub('jobs/dailyReminders', { CRON_ENABLED: true });
stub('services/ReminderService', {});
stub('WhatsAppService', { isWhatsAppAvailable: () => false });
stub('infra/email', { isEmailAvailable: () => true });
stub('infra/signature', { isSignatureAvailable: () => false });
// dbAllTenant: o teste decide o que cada consulta devolve (a real escopa por tenant sobre o database.js trancado)
const tenant = { chamadas: [], respostas: [], falhaNa: null };
stub('infra/tenantAwareDb', { dbAllTenant: async (sql, params) => {
    const i = tenant.chamadas.length;
    tenant.chamadas.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
    if (tenant.falhaNa === i) throw new Error('banco caiu');
    return tenant.respostas[i] ?? [];
} });
// Autentique: o processamento do contrato e outro assunto (tem testes proprios)
const contrato = { chamadas: [] };
stub('services/ContractAutomation', {
    processWebhook: async (id, corpo) => { contrato.chamadas.push(['processWebhook', id, corpo]); return { success: true, status: 'SIGNED', id }; },
    audit: async (id, acao, det) => { contrato.chamadas.push(['audit', id, acao, det]); },
});

const Provedor = require('../db/provedor');
const Lembretes = require('../services/lembretes');
const Webhooks = require('../services/webhooksRecebidos');

const limpa = (s) => String(s).replace(/\s+/g, ' ').trim();
/** Banco falso que anota o que foi pedido; `respostas` decide o retorno por trecho do SQL. */
function bancoFalso({ dbGet, dbRun } = {}) {
    const chamadas = [];
    return {
        chamadas, close: async () => {}, driver: 'postgres',
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpa(sql), params }); if (dbGet) return dbGet(limpa(sql)); return null; },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpa(sql), params }); return []; },
        dbRun: async (sql, params) => { chamadas.push({ via: 'dbRun', sql: limpa(sql), params }); if (dbRun) return dbRun(limpa(sql)); return { changes: 1 }; },
    };
}

afterEach(() => { Provedor.restaurarBanco(); acessosDiretos.length = 0; redis.disponivel = false; redis.ping = async () => 'PONG'; });
beforeEach(() => { tenant.chamadas = []; tenant.respostas = []; tenant.falhaNa = null; contrato.chamadas = []; });

// ---------- 1. fonte ----------
for (const nome of ['health', 'reminders', 'webhooks-signature']) {
    test(`routes/${nome}.js: usa o provedor e nao importa database.js`, () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'routes', nome + '.js'), 'utf8');
        assert.ok(!/require\(\s*['"][./]*database(\.js)?['"]\s*\)/.test(src), 'ainda importa database.js');
        assert.ok(/require\(\s*['"]\.\.\/db\/provedor['"]\s*\)/.test(src), 'nao importa o db/provedor');
    });
}
for (const nome of ['reminders', 'webhooks-signature']) {
    test(`routes/${nome}.js: sem SQL na rota`, () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'routes', nome + '.js'), 'utf8');
        assert.ok(!/\b(SELECT|INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM)\b/.test(src), 'a rota ainda escreve SQL');
    });
}

// ---------- 2. services/lembretes ----------
test('lembretes.ultimaExecucao: consulta a ultima DAILY_RUN e devolve { at }', async () => {
    const db = bancoFalso({ dbGet: () => ({ created_at: '2026-12-29 08:00:00', detalhes_json: '{}' }) });
    assert.deepEqual(await Lembretes.ultimaExecucao(db), { at: '2026-12-29 08:00:00' });
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].via, 'dbGet');
    assert.equal(db.chamadas[0].sql, "SELECT created_at, detalhes_json FROM logs_auditoria WHERE entidade = 'reminder' AND acao = 'DAILY_RUN' ORDER BY created_at DESC LIMIT 1");
    assert.equal(db.chamadas[0].params, undefined);
});
test('lembretes.ultimaExecucao: sem execucao ou com o banco fora, devolve null (o painel segue abrindo)', async () => {
    assert.equal(await Lembretes.ultimaExecucao(bancoFalso()), null);
    const quebrado = bancoFalso(); quebrado.dbGet = async () => { throw new Error('caiu'); };
    assert.equal(await Lembretes.ultimaExecucao(quebrado), null);
});
test('lembretes.pendentes: tres consultas na ordem (assinatura, renovacao, atraso) pelo dbAllTenant, sem parametros', async () => {
    const vistas = [];
    const respostas = [[{ n: 4 }], [{ n: 5 }], [{ n: 6 }]];
    const r = await Lembretes.pendentes(async (sql, params) => { vistas.push({ sql: limpa(sql), params }); return respostas[vistas.length - 1]; });
    assert.deepEqual(r, { signature: 4, renewal: 5, overdue: 6 });
    assert.equal(vistas.length, 3);
    assert.equal(vistas[0].sql, "SELECT COUNT(*) as n FROM contratos WHERE observacoes LIKE '%envelope_id=%' AND status != 'Ativo' AND created_at < NOW() - INTERVAL '1 day'");
    assert.equal(vistas[1].sql, "SELECT COUNT(*) as n FROM contratos WHERE data_fim IS NOT NULL AND status = 'Ativo' AND CAST(NULLIF(CAST(data_fim AS TEXT), '') AS DATE) IN (CAST(CURRENT_DATE + INTERVAL '30 days' AS DATE), CAST(CURRENT_DATE + INTERVAL '60 days' AS DATE))");
    assert.equal(vistas[2].sql, "SELECT COUNT(*) as n FROM cobrancas WHERE data_vencimento < CURRENT_DATE AND status IN ('PENDING', 'OPEN')");
    for (const v of vistas) assert.equal(v.params, undefined);
});
test('lembretes.pendentes: resposta vazia vira 0; qualquer consulta que falhe zera tudo ({})', async () => {
    assert.deepEqual(await Lembretes.pendentes(async () => []), { signature: 0, renewal: 0, overdue: 0 });
    assert.deepEqual(await Lembretes.pendentes(async () => [{ n: 0 }]), { signature: 0, renewal: 0, overdue: 0 });
    let n = 0;
    assert.deepEqual(await Lembretes.pendentes(async () => { if (++n === 3) throw new Error('caiu'); return [{ n: 9 }]; }), {});
});

// ---------- 3. services/webhooksRecebidos ----------
test('webhooksRecebidos.registrarAutentique: INSERT fixo da Autentique, corpo cortado em 5000', async () => {
    const db = bancoFalso();
    await Webhooks.registrarAutentique(db, 'document.signed', 'x'.repeat(6000));
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].via, 'dbRun');
    assert.equal(db.chamadas[0].sql, "INSERT INTO webhooks_recebidos (provider, event_type, raw_payload, http_status, received_at) VALUES ('autentique', ?, ?, 200, NOW())");
    assert.deepEqual(db.chamadas[0].params, ['document.signed', 'x'.repeat(5000)]);
    await Webhooks.registrarAutentique(db, 'signed', '{"a":1}');
    assert.deepEqual(db.chamadas[1].params, ['signed', '{"a":1}']);
});

// ---------- 4. HTTP ----------
let srv, base;
before(async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/health', load('routes/health'));
    app.use('/api/reminders', load('routes/reminders'));
    app.use('/api/webhooks', load('routes/webhooks-signature'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => srv && srv.close());

const pega = async (url) => { const r = await fetch(base + url); return { status: r.status, body: await r.json() }; };
const assina = (corpo) => crypto.createHmac('sha256', SEGREDO).update(corpo).digest('hex');
async function aviso(body, { evento, assinatura } = {}) {
    const corpo = JSON.stringify(body);
    const headers = { 'Content-Type': 'application/json' };
    if (evento) headers['x-autentique-event'] = evento;
    if (assinatura !== null) headers['x-autentique-signature'] = assinatura === undefined ? 'sha256=' + assina(corpo) : assinatura;
    const r = await fetch(base + '/api/webhooks/autentique', { method: 'POST', headers, body: corpo });
    return { status: r.status, body: await r.json(), corpo };
}

test('HTTP /health/live: 200 sem tocar no banco', async () => {
    Provedor.definirBanco(bancoFalso());
    const r = await pega('/health/live');
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'ok');
    assert.equal(typeof r.body.pid, 'number');
    assert.deepEqual(acessosDiretos, []);
});
test('HTTP /health/ready e /health: o banco e consultado pelo provedor (SELECT 1 as ok)', async () => {
    const db = bancoFalso({ dbGet: (sql) => (sql === 'SELECT 1 as ok' ? { ok: 1 } : null) });
    Provedor.definirBanco(db);

    let r = await pega('/health/ready');                       // sem redis configurado: nao fica pronto
    assert.equal(r.status, 503);
    assert.equal(r.body.status, 'not_ready');
    assert.deepEqual(r.body.checks, { db: 'ok', redis: 'not_configured' });

    redis.disponivel = true;                                   // banco e redis ok: pronto
    r = await pega('/health/ready');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.checks, { db: 'ok', redis: 'ok' });
    r = await pega('/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'ok');
    assert.deepEqual(r.body.services, { database: 'ok', redis: 'ok' });

    redis.ping = async () => { throw new Error('redis fora'); };  // redis configurado mas fora do ar
    r = await pega('/health/ready');
    assert.equal(r.status, 503);
    assert.deepEqual(r.body.checks, { db: 'ok', redis: 'down' });

    assert.ok(db.chamadas.length >= 4 && db.chamadas.every((c) => c.via === 'dbGet' && c.sql === 'SELECT 1 as ok'));
    assert.deepEqual(acessosDiretos, [], 'a sonda nao pode usar o database.js direto');
});
test('HTTP /health: banco fora vira 503 degraded', async () => {
    const db = bancoFalso(); db.dbGet = async () => { throw new Error('banco caiu'); };
    Provedor.definirBanco(db);
    redis.disponivel = true;
    let r = await pega('/health');
    assert.equal(r.status, 503);
    assert.equal(r.body.status, 'degraded');
    assert.deepEqual(r.body.services, { database: 'down', redis: 'ok' });
    r = await pega('/health/ready');
    assert.equal(r.status, 503);
    assert.deepEqual(r.body.checks, { db: 'down', redis: 'ok' });
});

test('HTTP /api/reminders/status: ultima execucao pelo provedor, pendencias pelo dbAllTenant, cron e integracoes', async () => {
    const db = bancoFalso({ dbGet: () => ({ created_at: '2026-12-29 08:00:00', detalhes_json: '{}' }) });
    Provedor.definirBanco(db);
    tenant.respostas = [[{ n: 2 }], [{ n: 3 }], [{ n: 7 }]];
    const r = await pega('/api/reminders/status');
    assert.equal(r.status, 200);
    assert.equal(r.body.success, true);
    assert.deepEqual(r.body.lastRun, { at: '2026-12-29 08:00:00' });
    assert.deepEqual(r.body.pending, { signature: 2, renewal: 3, overdue: 7 });
    assert.equal(r.body.cron.enabled, true);
    assert.equal(typeof r.body.cron.hour, 'number');
    assert.equal(typeof r.body.cron.timezone, 'string');
    assert.deepEqual(r.body.integrations, { whatsapp: false, email: true, signature: false });
    assert.equal(db.chamadas.length, 1);
    assert.match(db.chamadas[0].sql, /FROM logs_auditoria WHERE entidade = 'reminder' AND acao = 'DAILY_RUN'/);
    assert.equal(tenant.chamadas.length, 3);
    assert.deepEqual(acessosDiretos, []);
});
test('HTTP /api/reminders/status: sem execucao anterior e com falha numa contagem, abre mesmo assim (lastRun null, pending {})', async () => {
    Provedor.definirBanco(bancoFalso());          // dbGet devolve null: nunca rodou
    tenant.falhaNa = 1;                            // a segunda consulta cai
    const r = await pega('/api/reminders/status');
    assert.equal(r.status, 200);
    assert.equal(r.body.lastRun, null);
    assert.deepEqual(r.body.pending, {});
    assert.equal(r.body.success, true);
});

test('HTTP webhook Autentique: assinatura valida, evento recusado -> audita, responde REFUSED e registra o aviso', async () => {
    const db = bancoFalso(); Provedor.definirBanco(db);
    const body = { document: { id: 'env_1' }, event: 'document.refused' };
    const r = await aviso(body, { evento: 'document.refused' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true, status: 'REFUSED' });
    assert.deepEqual(contrato.chamadas, [['audit', 'env_1', 'CONTRACT_REFUSED', { payload: body }]]);
    assert.equal(db.chamadas.length, 1);
    assert.match(db.chamadas[0].sql, /^INSERT INTO webhooks_recebidos .* VALUES \('autentique', \?, \?, 200, NOW\(\)\)$/);
    assert.deepEqual(db.chamadas[0].params, ['document.refused', r.corpo]);
    assert.deepEqual(acessosDiretos, []);
});
test('HTTP webhook Autentique: assinado, expirado e evento desconhecido', async () => {
    Provedor.definirBanco(bancoFalso());
    let r = await aviso({ document: { id: 'env_2' } }, { evento: 'signed' });
    assert.deepEqual(r.body, { success: true, status: 'SIGNED', id: 'env_2' });
    assert.equal(contrato.chamadas[0][0], 'processWebhook');
    assert.equal(contrato.chamadas[0][1], 'env_2');
    assert.deepEqual(contrato.chamadas[0][2], { document: { id: 'env_2' } }, 'o contrato recebe o corpo do aviso');
    r = await aviso({ id: 'env_3' }, { evento: 'document.expired' });
    assert.deepEqual(r.body, { success: true, status: 'EXPIRED' });
    assert.deepEqual(contrato.chamadas[1].slice(0, 3), ['audit', 'env_3', 'CONTRACT_EXPIRED']);
    r = await aviso({ envelope_id: 'env_4' }, { evento: 'document.viewed' });
    assert.deepEqual(r.body, { success: true, status: 'IGNORED', event: 'document.viewed' });
    assert.equal(contrato.chamadas.length, 2, 'evento desconhecido nao aciona o contrato');
});
test('HTTP webhook Autentique: aviso sem envelope e 400, mas o log do aviso ja foi gravado', async () => {
    const db = bancoFalso(); Provedor.definirBanco(db);
    const r = await aviso({ nada: 1 }, { evento: 'signed' });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'MISSING_ENVELOPE');
    assert.equal(db.chamadas.length, 1);
    assert.equal(contrato.chamadas.length, 0);
});
test('HTTP webhook Autentique: assinatura errada ou ausente e 401 e nada e gravado nem processado', async () => {
    const db = bancoFalso(); Provedor.definirBanco(db);
    let r = await aviso({ document: { id: 'env_5' } }, { evento: 'signed', assinatura: 'sha256=' + 'ab'.repeat(32) });
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'INVALID_SIGNATURE');
    assert.equal(r.body.error, 'Assinatura inválida');
    r = await aviso({ document: { id: 'env_5' } }, { evento: 'signed', assinatura: null });
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'Signature ausente');
    assert.equal(db.chamadas.length, 0, 'aviso nao autenticado nao pode ser gravado');
    assert.equal(contrato.chamadas.length, 0);
});
test('HTTP webhook Autentique: se o log do aviso falhar, o aviso ainda e processado', async () => {
    const db = bancoFalso({ dbRun: () => { throw new Error('tabela indisponivel'); } }); Provedor.definirBanco(db);
    const r = await aviso({ document: { id: 'env_6' } }, { evento: 'document.signed' });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'SIGNED');
    assert.equal(db.chamadas.length, 1);
});
