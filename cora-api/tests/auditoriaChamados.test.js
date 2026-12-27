'use strict';
// Chamados (legado) passa a gravar a auditoria pelo servico unico (Fase 1.1, area chamados):
// criar_chamado e reabrir_garantia em routes/legado/chamados.js. Mesmo SQL e mesma ordem de
// parametros do servico; as duas rotas continuam devolvendo erro quando a auditoria falha (como antes).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./_stubs');

const auditorias = [];
let falhaAuditoria = false;
const dbRun = async (sql, p) => {
    if (/logs_auditoria/.test(sql)) {
        if (falhaAuditoria) throw new Error('banco fora');
        auditorias.push({ sql, p });
    }
    return { changes: 1 };
};

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const ultima = (acao) => [...auditorias].reverse().find((a) => a.p[2] === acao);

const rotas = {};
const app = {
    get() {}, put() {}, delete() {}, use() {},
    post: (url, ...h) => { rotas['POST ' + url] = h[h.length - 1]; },
    patch: (url, ...h) => { rotas['PATCH ' + url] = h[h.length - 1]; },
};
load('routes/legado/chamados')(app, {
    requireRole: () => (req, res, next) => next(),
    dbRun,
    MOTIVOS_REABERTURA: ['defeito_reincidente'],
    chamadoManager: {
        criarChamado: async () => ({ id: 'ch_novo' }),
        reabrirChamado: async () => ({ id: 'ch_reaberto' }),
    },
});

const resposta = () => {
    const r = { codigo: 200 };
    r.status = (c) => { r.codigo = c; return r; };
    r.json = (j) => { r.corpo = j; return r; };
    return r;
};
const chamar = async (rota, req) => { const r = resposta(); await rotas[rota](req, r); return r; };

test('criar chamado grava criar_chamado pelo servico com usuario, nome, entidade e detalhes', async () => {
    const r = await chamar('POST /api/chamados', {
        params: {}, body: { clienteId: 'cli_1', titulo: 'Split nao gela', userId: 'usr_7', userName: 'Caio' },
    });
    assert.equal(r.codigo, 201);
    const a = ultima('criar_chamado');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_7', 'Caio', 'chamado', 'ch_novo', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { titulo: 'Split nao gela', clienteId: 'cli_1' });
});

test('criar chamado sem usuario no corpo grava usuario e nome nulos', async () => {
    await chamar('POST /api/chamados', { params: {}, body: { clienteId: 'cli_2', titulo: 'Sem usuario' } });
    const a = ultima('criar_chamado');
    assert.equal(a.p[0], null);
    assert.equal(a.p[1], null);
    assert.equal(a.p[4], 'ch_novo');
});

test('reabrir em garantia grava reabrir_garantia com o chamado original e o motivo', async () => {
    const r = await chamar('POST /api/chamados/:id/reopen', {
        params: { id: 'ch_antigo' }, body: { motivo: 'defeito_reincidente', userId: 'usr_8', userName: 'Duda' },
    });
    assert.equal(r.codigo, 201);
    const a = ultima('reabrir_garantia');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_8', 'Duda', 'chamado', 'ch_reaberto', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { originalId: 'ch_antigo', motivo: 'defeito_reincidente' });
});

test('se a auditoria falhar, as duas rotas continuam devolvendo erro (como antes)', async () => {
    falhaAuditoria = true;
    try {
        const criar = await chamar('POST /api/chamados', { params: {}, body: { clienteId: 'cli_3', titulo: 'Falha' } });
        assert.equal(criar.codigo, 500);
        assert.match(criar.corpo.error, /banco fora/);
        const reabrir = await chamar('POST /api/chamados/:id/reopen', {
            params: { id: 'ch_x' }, body: { motivo: 'defeito_reincidente' },
        });
        assert.equal(reabrir.codigo, 400);
        assert.match(reabrir.corpo.error, /banco fora/);
    } finally { falhaAuditoria = false; }
});

test('o legado de chamados nao tem mais copia do INSERT e usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes/legado/chamados.js'), 'utf8');
    assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), 'ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'nao usa Auditoria.registrar');
});
