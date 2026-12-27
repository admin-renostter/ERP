'use strict';
// A rota /api/consulta passa a gravar a auditoria da consulta de CPF pelo servico unico (Fase 1.1,
// ultima area): mesmo SQL e mesma ordem de parametros do servico. O CPF vai SEMPRE mascarado
// (LGPD) e falha ao auditar nao derruba a consulta. Sem rede: so as 3 funcoes que vao a APIs
// externas sao trocadas; validacao, mascara e erros sao os do servico de verdade.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const auditorias = [];
let falhaAuditoria = false;
stub('database', {
    dbGet: async () => null,
    dbAll: async () => [],
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            auditorias.push({ sql, p });
            if (falhaAuditoria) throw new Error('banco fora');
            return {};
        }
        return { changes: 1 };
    },
});

const svc = load('services/consultaDocumentos');
let proximaConsulta = async () => ({ dados: { nome: 'Fulano de Tal' }, cache: false });
svc.consultarCpf = (doc) => proximaConsulta(doc);
svc.consultarCnpj = async () => ({ dados: { razao: 'Empresa' }, cache: false });
svc.consultarCep = async () => ({ dados: { cidade: 'Sao Paulo' }, cache: false });

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const CPF = '12345678909';
const CPF_MASCARADO = '***.456.789-**';
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};

let srv, base, quem;
before(async () => {
    const express = require('express');
    const app = express();
    // no sistema real o authMiddleware preenche req.auditInfo; aqui o teste escolhe quem esta logado
    app.use((req, res, next) => { req.auditInfo = quem; next(); });
    app.use('/api/consulta', load('routes/consulta'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));

const get = (url) => fetch(base + '/api/consulta' + url).then(async (r) => ({ status: r.status, body: await r.json() }));
const admin = (id, nome) => ({ userId: id, userName: nome, role: 'admin' });

test('consulta de CPF grava um evento no servico unico, com o CPF mascarado', async () => {
    auditorias.length = 0;
    proximaConsulta = async () => ({ dados: { nome: 'Fulano de Tal' }, cache: false });
    quem = admin('adm1', 'Ana');
    const r = await get(`/cpf/${CPF}?consentimento=1`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true, data: { nome: 'Fulano de Tal' }, cache: false });
    assert.equal(auditorias.length, 1);
    const { sql, p } = auditorias[0];
    assert.equal(sql, SQL_DO_SERVICO);
    assert.deepEqual(p.slice(0, 5), ['adm1', 'Ana', 'consulta_cpf', 'consulta', CPF_MASCARADO]);
    assert.deepEqual(JSON.parse(p[5]), { resultado: 'ok' });
    assert.equal(p[6], null, 'sem ip_address, como antes');
    assert.ok(!JSON.stringify(p).includes(CPF), 'o CPF inteiro nunca pode chegar a auditoria');
});

test('resposta do cache fica registrada como ok_cache', async () => {
    auditorias.length = 0;
    proximaConsulta = async () => ({ dados: { nome: 'Fulano de Tal' }, cache: true });
    quem = admin('adm2', 'Bia');
    const r = await get(`/cpf/${CPF}?consentimento=1`);
    assert.equal(r.status, 200);
    assert.equal(r.body.cache, true);
    assert.deepEqual(JSON.parse(auditorias[0].p[5]), { resultado: 'ok_cache' });
});

test('consulta que falha tambem e auditada, com o codigo do erro', async () => {
    auditorias.length = 0;
    proximaConsulta = async () => { throw new svc.ConsultaError('NAO_ENCONTRADO', 'CPF nao encontrado.'); };
    quem = admin('adm3', 'Caio');
    const r = await get(`/cpf/${CPF}?consentimento=1`);
    assert.equal(r.status, 404);
    assert.equal(r.body.code, 'NAO_ENCONTRADO');
    assert.equal(auditorias.length, 1);
    assert.equal(auditorias[0].p[2], 'consulta_cpf');
    assert.deepEqual(JSON.parse(auditorias[0].p[5]), { resultado: 'NAO_ENCONTRADO' });
    assert.equal(auditorias[0].p[4], CPF_MASCARADO);
});

test('sem consentimento do titular: 400, nada vai a API e o motivo fica auditado', async () => {
    auditorias.length = 0;
    let chamou = false;
    proximaConsulta = async () => { chamou = true; return { dados: {}, cache: false }; };
    quem = admin('adm4', 'Dani');
    const r = await get(`/cpf/${CPF}`);
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'SEM_CONSENTIMENTO');
    assert.equal(chamou, false);
    assert.deepEqual(JSON.parse(auditorias[0].p[5]), { resultado: 'SEM_CONSENTIMENTO' });
});

test('sem nome do usuario: texto vazio, nunca NULL', async () => {
    auditorias.length = 0;
    proximaConsulta = async () => ({ dados: {}, cache: false });
    quem = { userId: 'adm5', role: 'superadmin' };
    const r = await get(`/cpf/${CPF}?consentimento=1`);
    assert.equal(r.status, 200);
    assert.equal(auditorias[0].p[0], 'adm5');
    assert.equal(auditorias[0].p[1], '');
});

test('falha ao gravar a auditoria nao derruba a consulta', async () => {
    auditorias.length = 0;
    proximaConsulta = async () => ({ dados: { nome: 'Fulano de Tal' }, cache: false });
    quem = admin('adm6', 'Eva');
    falhaAuditoria = true;
    try {
        const r = await calar(() => get(`/cpf/${CPF}?consentimento=1`));
        assert.equal(r.status, 200);
        assert.deepEqual(r.body.data, { nome: 'Fulano de Tal' });
    } finally { falhaAuditoria = false; }
    assert.equal(auditorias.length, 1);
});

test('CNPJ e CEP continuam sem registro de auditoria', async () => {
    auditorias.length = 0;
    quem = { userId: 'tec1', userName: 'Tiago', role: 'tech' };
    assert.equal((await get('/cnpj/11222333000181')).status, 200);
    assert.equal((await get('/cep/01310100')).status, 200);
    assert.equal(auditorias.length, 0);
});

test('CPF so para admin: tecnico recebe 403 e nada e gravado', async () => {
    auditorias.length = 0;
    quem = { userId: 'tec2', userName: 'Tiago', role: 'tech' };
    const r = await get(`/cpf/${CPF}?consentimento=1`);
    assert.equal(r.status, 403);
    assert.equal(auditorias.length, 0);
});

test('a rota nao tem mais o INSERT proprio', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'consulta.js'), 'utf8');
    assert.ok(!/INSERT INTO logs_auditoria/i.test(src), 'routes/consulta.js ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'routes/consulta.js nao usa Auditoria.registrar');
});
