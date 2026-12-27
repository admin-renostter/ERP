'use strict';
// CRM passa a gravar a auditoria pelo servico unico (Fase 1.1, area CRM): audit() das rotas do CRM
// (routes/crm.js: usuarios, chamados, comentarios) e auditar() da venda ganha (services/crm/vendaGanha.js).
// Mesmo SQL e mesma ordem de parametros do servico; falha ao auditar continua sem derrubar a acao.
// As linhas reais no banco (CRM_VENDA_GANHA_CLIENTE_CRIADO etc.) seguem em crmWebhook.test.js, que roda
// em PostgreSQL na CI.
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
stub('middleware/authJWT', { requireRole: () => (req, res, next) => next() });

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const ultima = (acao) => [...auditorias].reverse().find((a) => a.p[2] === acao);
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

const DADOS = { lead: { id: 'lead_1', title: 'Hotel Mar', value_cents: 150000 }, contact: { id: 'ct_1', display_name: 'Hotel Mar', email: 'compras@hotelmar.com' } };
const bancoDaVenda = (existente) => ({
    dbGet: async (sql) => (existente && /crm_contato_id/.test(sql) ? existente : null),
    dbAll: async () => [],
    dbRun,
});

test('audit() das rotas do CRM grava pelo servico com usuario, nome, entidade e detalhes', async () => {
    const { audit } = load('routes/crm')._internos;
    await audit({ auditInfo: { userId: 'usr_3', userName: 'Lia' } }, 'USUARIO_CRIADO', 'usuarios', 'usr_9', { email: 'a@b.com', role: 'tech' });
    const a = ultima('USUARIO_CRIADO');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_3', 'Lia', 'usuarios', 'usr_9', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { email: 'a@b.com', role: 'tech' });
});

test('audit() usa nome vazio e detalhes vazios quando faltam', async () => {
    const { audit } = load('routes/crm')._internos;
    await audit({ auditInfo: { userId: 'usr_4' } }, 'USUARIO_EXCLUIDO', 'usuarios', 'usr_10');
    const a = ultima('USUARIO_EXCLUIDO');
    assert.equal(a.p[1], '');
    assert.deepEqual(JSON.parse(a.p[5]), {});
});

test('audit() continua sem lancar erro quando o banco recusa a auditoria', async () => {
    const { audit } = load('routes/crm')._internos;
    falhaAuditoria = true;
    try { await calar(() => audit({ auditInfo: { userId: 'u' } }, 'CRM_X', 'usuarios', 'x')); } finally { falhaAuditoria = false; }
    assert.equal(ultima('CRM_X'), undefined);
});

test('venda ganha de cliente novo grava CRM_VENDA_GANHA_CLIENTE_CRIADO como usuario crm', async () => {
    const { registrarVendaGanha } = load('services/crm/vendaGanha');
    const r = await registrarVendaGanha(bancoDaVenda(null), { data: DADOS, tenantId: 't1', deliveryId: 'dl_1' });
    assert.equal(r.resultado, 'criado');
    const a = ultima('CRM_VENDA_GANHA_CLIENTE_CRIADO');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['crm', 'CRM comercial', 'cliente', r.cliente_id, null]);
    assert.deepEqual(JSON.parse(a.p[5]), { entrega: 'dl_1', lead: 'lead_1', valor_cents: 150000 });
});

test('venda ganha de cliente existente grava CRM_VENDA_GANHA_CLIENTE_ATUALIZADO com o cliente achado', async () => {
    const { registrarVendaGanha } = load('services/crm/vendaGanha');
    const existente = { id: 'cli_erp1', status: 'ativo', email: null, dados_json: null };
    const r = await registrarVendaGanha(bancoDaVenda(existente), { data: DADOS, tenantId: 't1', deliveryId: 'dl_2' });
    assert.equal(r.resultado, 'atualizado');
    const a = ultima('CRM_VENDA_GANHA_CLIENTE_ATUALIZADO');
    assert.ok(a);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4]], ['crm', 'CRM comercial', 'cliente', 'cli_erp1']);
    assert.deepEqual(JSON.parse(a.p[5]), { entrega: 'dl_2', lead: 'lead_1', encontrado_por: 'crm', reativado: false, valor_cents: 150000 });
});

test('a venda ganha nao falha por causa da auditoria quando o banco a recusa', async () => {
    const { registrarVendaGanha } = load('services/crm/vendaGanha');
    falhaAuditoria = true;
    let r;
    try { r = await calar(() => registrarVendaGanha(bancoDaVenda(null), { data: DADOS, tenantId: 't1', deliveryId: 'dl_3' })); } finally { falhaAuditoria = false; }
    assert.equal(r.resultado, 'criado');
});

test('os dois arquivos do CRM nao tem mais copia do INSERT e usam o servico', () => {
    for (const rel of ['routes/crm.js', 'services/crm/vendaGanha.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), `${rel} ainda escreve o INSERT`);
        assert.ok(/Auditoria\.registrar\(/.test(src), `${rel} nao usa Auditoria.registrar`);
    }
});
