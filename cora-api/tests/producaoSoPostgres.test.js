'use strict';
// A producao roda so Postgres (conferido na VPS em 29/12/2026: DB_DRIVER=postgres, 105 tabelas, nenhum
// arquivo .db). O validador de ambiente precisa recusar o boot em producao com SQLite, ou sem DB_DRIVER
// (que cai no padrao sqlite e abriria um banco vazio). Fora de producao o SQLite segue valendo.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CAMINHO = path.join(__dirname, '..', 'envValidator.js');

const BASE_PROD = {
    NODE_ENV: 'production',
    DB_ENCRYPTION_KEY: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4',
    JWT_SECRET: 'jwt-teste-0123456789-abcdefghijklmnopqrstuvwxyz',
    WEBHOOK_WEBHOOK_SECRET: 'whsec_teste_0123456789',
    CORA_CLIENT_ID: 'int-teste-123',
    CORA_CERT_PATH: '/segredos/cert.pem',
    CORA_KEY_PATH: '/segredos/key.pem',
    CRM_FRONTEND_URL: 'https://erp.exemplo.com',
    DATABASE_URL: 'postgresql://usuario:senha@postgres:5432/erp_db',
    PGSSLMODE: 'disable',
};
const LIMPAR = [...Object.keys(BASE_PROD), 'DB_DRIVER', 'AUTH_MODE', 'ALLOW_MOCK', 'WEBHOOK_SIGNATURE_BYPASS',
    'PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];

// Roda o validador com um ambiente controlado; o process.exit vira excecao para o teste enxergar o bloqueio.
function validar(env) {
    const salvo = {};
    for (const k of LIMPAR) { salvo[k] = process.env[k]; delete process.env[k]; }
    Object.assign(process.env, env);
    const exitOrig = process.exit, errOrig = console.error, warnOrig = console.warn;
    const erros = [];
    process.exit = (codigo) => { throw Object.assign(new Error('exit'), { saida: codigo }); };
    console.error = (...a) => { erros.push(a.join(' ')); };
    console.warn = () => {};
    try {
        delete require.cache[CAMINHO];
        const { validateEnv } = require(CAMINHO);
        const retorno = validateEnv();
        return { saiu: false, retorno, erros };
    } catch (e) {
        if (e && e.message === 'exit') return { saiu: true, codigo: e.saida, erros };
        throw e;
    } finally {
        process.exit = exitOrig; console.error = errOrig; console.warn = warnOrig;
        for (const k of LIMPAR) { if (salvo[k] === undefined) delete process.env[k]; else process.env[k] = salvo[k]; }
    }
}

test('producao com Postgres e DATABASE_URL: o servidor sobe', () => {
    const r = validar({ ...BASE_PROD, DB_DRIVER: 'postgres' });
    assert.equal(r.saiu, false, 'ambiente de producao valido nao pode bloquear: ' + r.erros.join(' | '));
    assert.equal(r.retorno.dbDriver, 'postgres');
    assert.equal(r.retorno.isProd, true);
});

test('producao com DB_DRIVER=sqlite: recusa o boot (codigo 1) e diz que a producao e so Postgres', () => {
    const r = validar({ ...BASE_PROD, DB_DRIVER: 'sqlite' });
    assert.equal(r.saiu, true);
    assert.equal(r.codigo, 1);
    assert.match(r.erros.join('\n'), /só Postgres/);
});

test('producao sem DB_DRIVER (o padrao cairia em sqlite): recusa o boot', () => {
    const r = validar({ ...BASE_PROD });
    assert.equal(r.saiu, true);
    assert.equal(r.codigo, 1);
    assert.match(r.erros.join('\n'), /só Postgres/);
});

test('producao com SQLite em maiusculas tambem e recusada, com a mesma mensagem', () => {
    const r = validar({ ...BASE_PROD, DB_DRIVER: 'SQLITE' });
    assert.equal(r.saiu, true);
    assert.match(r.erros.join('\n'), /só Postgres/);
});

test('fora de producao o SQLite continua valendo (desenvolvimento e testes)', () => {
    const r = validar({ NODE_ENV: 'development', DB_DRIVER: 'sqlite' });
    assert.equal(r.saiu, false);
    assert.equal(r.retorno.dbDriver, 'sqlite');
    assert.equal(r.retorno.isProd, false);
});

test('o validador deixa o ambiente do processo como estava (nao vaza variaveis para outros testes)', () => {
    const antes = { NODE_ENV: process.env.NODE_ENV, DB_DRIVER: process.env.DB_DRIVER, DATABASE_URL: process.env.DATABASE_URL };
    validar({ ...BASE_PROD, DB_DRIVER: 'sqlite' });
    assert.equal(process.env.NODE_ENV, antes.NODE_ENV);
    assert.equal(process.env.DB_DRIVER, antes.DB_DRIVER);
    assert.equal(process.env.DATABASE_URL, antes.DATABASE_URL);
});
