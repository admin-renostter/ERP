'use strict';
// PR 4.19 (Fase 4): as 20 rotas que so repassam o banco para um servico (sem SQL proprio) passam a pedi-lo
// ao db/provedor, em vez de importar database.js. Em producao nada muda: o provedor entrega o mesmo banco.
//
//  1. fonte: nenhuma das 20 rotas importa database.js; todas usam o provedor;
//  2. todas carregam (nenhuma importacao quebrada);
//  3. por HTTP, sla, saude e consulta consultam o banco DEFINIDO NO PROVEDOR. O database.js direto fica
//     trancado: qualquer acesso a ele derruba o teste.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const ROTAS = ['saude', 'sla', 'executivo', 'verificar', 'whatsapp-webhook', 'asaas-webhook', 'financeiro-lancamentos', 'nps', 'ficha',
    'config-sistema', 'colecoes', 'push', 'pmoc-visitas', 'auditoria', 'agenda', 'problemas', 'reunioes', 'campo', 'consulta', 'ia'];

// database.js direto: trancado. Se alguma rota ainda o usar, a consulta falha e fica registrada aqui.
const acessosDiretos = [];
const trancado = (nome) => async () => { acessosDiretos.push(nome); throw new Error('database.js acessado direto: ' + nome); };
stub('database', { dbGet: trancado('dbGet'), dbAll: trancado('dbAll'), dbRun: trancado('dbRun'), close: async () => {}, driver: 'postgres' });
// autenticacao simulada: so o necessario para as rotas montarem (requireRole e qualquer outra funcao viram "deixa passar").
stub('middleware/authJWT', new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : () => (req, res, next) => next()) }));

// consulta captura as funcoes do servico ao carregar: troca antes de carregar a rota (sem rede).
const consultaSvc = load('services/consultaDocumentos');
consultaSvc.consultarCpf = async () => ({ dados: { nome: 'Fulano de Tal' }, cache: false });

const Provedor = require('../db/provedor');

/** Banco falso que anota o que a rota pediu. */
function bancoFalso() {
    const chamadas = [];
    const anota = (via, vazio) => async (sql, params) => { chamadas.push({ via, sql: String(sql).replace(/\s+/g, ' ').trim(), params }); return vazio; };
    return { chamadas, dbGet: anota('dbGet', null), dbAll: anota('dbAll', []), dbRun: anota('dbRun', { changes: 1 }), close: async () => {}, driver: 'postgres' };
}

afterEach(() => { Provedor.restaurarBanco(); acessosDiretos.length = 0; });

// ---------- 1. fonte ----------
for (const nome of ROTAS) {
    test(`routes/${nome}.js: usa o provedor e nao importa database.js`, () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'routes', nome + '.js'), 'utf8');
        assert.ok(!/require\(\s*['"][./]*database(\.js)?['"]\s*\)/.test(src), 'ainda importa database.js');
        assert.ok(/require\(\s*['"]\.\.\/db\/provedor['"]\s*\)/.test(src), 'nao importa o db/provedor');
    });
}

// ---------- 2. todas carregam ----------
test('as 20 rotas carregam como roteadores do Express', () => {
    for (const nome of ROTAS) {
        const r = load('routes/' + nome);
        if (nome === 'nps') {
            // unica que exporta dois roteadores: o publico (link do cliente) e o da equipe
            assert.deepEqual(Object.keys(r).sort(), ['equipe', 'publico']);
            assert.equal(typeof r.publico, 'function', 'nps.publico nao e um roteador');
            assert.equal(typeof r.equipe, 'function', 'nps.equipe nao e um roteador');
        } else {
            assert.equal(typeof r, 'function', `routes/${nome}.js nao exporta um roteador`);
        }
    }
});

// ---------- 3. HTTP pelo provedor ----------
let srv, base;
before(async () => {
    const express = require('express');
    const app = express();
    app.use((req, res, next) => {
        req.auditInfo = { userId: 'u1', userName: 'Teste', tenantId: 'tnt_default', role: 'admin' };
        next();
    });
    app.use('/api/sla', load('routes/sla'));
    app.use('/api/saude', load('routes/saude'));
    app.use('/api/consulta', load('routes/consulta'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(() => new Promise((r) => srv.close(r)));

test('sla: o chamado e buscado no banco do provedor, nunca no database.js', async () => {
    const banco = bancoFalso();
    Provedor.definirBanco(banco);
    const r = await fetch(base + '/api/sla/chamados/ch_1');
    await r.text();
    assert.ok(banco.chamadas.length >= 1, 'a rota nao consultou o banco do provedor');
    assert.ok(banco.chamadas.some((c) => /chamados/i.test(c.sql)), 'nenhuma consulta de chamados: ' + JSON.stringify(banco.chamadas));
    assert.deepEqual(acessosDiretos, []);
});

test('sla: o resumo tambem passa pelo provedor', async () => {
    const banco = bancoFalso();
    Provedor.definirBanco(banco);
    const r = await fetch(base + '/api/sla/resumo?dias=30');
    await r.text();
    assert.ok(banco.chamadas.length >= 1, 'o resumo nao consultou o banco do provedor');
    assert.deepEqual(acessosDiretos, []);
});

test('saude: o quadro e montado com o banco do provedor', async () => {
    const banco = bancoFalso();
    Provedor.definirBanco(banco);
    const antes = console.error;
    console.error = () => {};
    try { const r = await fetch(base + '/api/saude'); await r.text(); } finally { console.error = antes; }
    assert.ok(banco.chamadas.length >= 1, 'a saude nao consultou o banco do provedor');
    assert.deepEqual(acessosDiretos, []);
});

test('consulta: a auditoria do CPF e gravada pelo provedor, com o CPF mascarado', async () => {
    const banco = bancoFalso();
    Provedor.definirBanco(banco);
    const r = await fetch(base + '/api/consulta/cpf/12345678909?consentimento=1');
    assert.equal(r.status, 200);
    const aud = banco.chamadas.filter((c) => c.via === 'dbRun' && /INSERT INTO logs_auditoria/.test(c.sql));
    assert.equal(aud.length, 1, 'esperava 1 auditoria no banco do provedor');
    assert.equal(aud[0].params[2], 'consulta_cpf');
    assert.equal(aud[0].params[4], '***.456.789-**', 'o CPF precisa ir mascarado');
    assert.deepEqual(acessosDiretos, []);
});

test('consulta: sem consentimento nao consulta nem audita erro de banco', async () => {
    const banco = bancoFalso();
    Provedor.definirBanco(banco);
    const r = await fetch(base + '/api/consulta/cpf/12345678909');
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, 'SEM_CONSENTIMENTO');
    assert.deepEqual(acessosDiretos, []);
});
