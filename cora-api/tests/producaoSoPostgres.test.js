'use strict';
// A producao roda so Postgres (conferido na VPS em 29/12/2026: DB_DRIVER=postgres, 105 tabelas, nenhum
// arquivo .db). O validador de ambiente precisa recusar o boot em producao com SQLite escolhido de proposito.
// Sem DB_DRIVER o padrao e postgres (Fase 5.11), que exige a DATABASE_URL. O driver SQLite foi removido (Fase 5): recusa em qualquer ambiente.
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
    const erros = [], avisos = [];
    process.exit = (codigo) => { throw Object.assign(new Error('exit'), { saida: codigo }); };
    console.error = (...a) => { erros.push(a.join(' ')); };
    console.warn = (...a) => { avisos.push(a.join(' ')); };
    try {
        delete require.cache[CAMINHO];
        const { validateEnv } = require(CAMINHO);
        const retorno = validateEnv();
        return { saiu: false, retorno, erros, avisos, envDriver: process.env.DB_DRIVER };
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

test('producao sem DB_DRIVER: o padrao e postgres, entao sobe quando a DATABASE_URL existe', () => {
    const r = validar({ ...BASE_PROD });
    assert.equal(r.saiu, false, 'sem DB_DRIVER mas com DATABASE_URL nao pode bloquear: ' + r.erros.join(' | '));
    assert.equal(r.retorno.dbDriver, 'postgres');
});

test('producao sem DB_DRIVER e sem DATABASE_URL: recusa o boot pedindo a DATABASE_URL (nunca abre um SQLite vazio)', () => {
    const { DATABASE_URL, ...semUrl } = BASE_PROD;
    const r = validar(semUrl);
    assert.equal(r.saiu, true);
    assert.equal(r.codigo, 1);
    assert.match(r.erros.join('\n'), /DATABASE_URL/);
});

test('fora de producao: sem DB_DRIVER assume postgres, e um valor invalido cai em postgres com aviso', () => {
    const a = validar({ NODE_ENV: 'development', DATABASE_URL: BASE_PROD.DATABASE_URL });
    assert.equal(a.saiu, false);
    assert.equal(a.retorno.dbDriver, 'postgres');
    const b = validar({ NODE_ENV: 'development', DB_DRIVER: 'mysql', DATABASE_URL: BASE_PROD.DATABASE_URL });
    assert.equal(b.saiu, false);
    assert.equal(b.retorno.dbDriver, 'postgres');
    assert.equal(b.envDriver, 'postgres', 'o fallback tambem grava postgres no ambiente do processo');
    assert.match(b.avisos.join('\n'), /usando 'postgres' como fallback/);
});

test('producao com SQLite em maiusculas tambem e recusada, com a mesma mensagem', () => {
    const r = validar({ ...BASE_PROD, DB_DRIVER: 'SQLITE' });
    assert.equal(r.saiu, true);
    assert.match(r.erros.join('\n'), /só Postgres/);
});

test('fora de producao o SQLite tambem e recusado: o driver foi removido', () => {
    const r = validar({ NODE_ENV: 'development', DB_DRIVER: 'sqlite', DATABASE_URL: BASE_PROD.DATABASE_URL });
    assert.equal(r.saiu, true);
    assert.equal(r.codigo, 1);
    assert.match(r.erros.join('\n'), /DB_DRIVER=sqlite foi removido/);
    assert.match(r.erros.join('\n'), /só Postgres/);
});

test('driver desconhecido continua valendo o aviso em desenvolvimento e o bloqueio em producao', () => {
    const prod = validar({ ...BASE_PROD, DB_DRIVER: 'mysql' });
    assert.equal(prod.saiu, true);
    assert.match(prod.erros.join('\n'), /DB_DRIVER inválido: "mysql" \(válidos: postgres\)/);
});

// database.js e a ultima barreira: mesmo que o validador seja pulado (script, teste, import direto), um driver
// que nao seja postgres nao pode abrir outro banco em silencio.
const { spawnSync } = require('node:child_process');
function carregarBanco(driver) {
    const env = { ...process.env, NODE_ENV: 'test' };
    delete env.DATABASE_URL; delete env.DB_DRIVER;
    if (driver !== undefined) env.DB_DRIVER = driver;
    const r = spawnSync(process.execPath, ['-e', "require('./database')"], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8', timeout: 20000 });
    return { status: r.status, erro: (r.stderr || '') + (r.stdout || '') };
}

test('database.js recusa DB_DRIVER=sqlite (qualquer caixa) e qualquer outro driver, com a mensagem clara', () => {
    for (const driver of ['sqlite', 'SQLite', 'mysql']) {
        const r = carregarBanco(driver);
        assert.notEqual(r.status, 0, `DB_DRIVER=${driver} deveria falhar`);
        assert.match(r.erro, /não é suportado: o ERP roda só Postgres/, driver);
        assert.match(r.erro, new RegExp(`DB_DRIVER="${driver.toLowerCase()}"`), driver);
    }
});

test('database.js com DB_DRIVER=postgres ou vazio nao recusa o driver (so o pool e que depende da URL)', () => {
    for (const driver of ['postgres', undefined]) {
        const r = carregarBanco(driver);
        assert.doesNotMatch(r.erro, /não é suportado/, String(driver));
    }
});

test('o validador deixa o ambiente do processo como estava (nao vaza variaveis para outros testes)', () => {
    const antes = { NODE_ENV: process.env.NODE_ENV, DB_DRIVER: process.env.DB_DRIVER, DATABASE_URL: process.env.DATABASE_URL };
    validar({ ...BASE_PROD, DB_DRIVER: 'sqlite' });
    assert.equal(process.env.NODE_ENV, antes.NODE_ENV);
    assert.equal(process.env.DB_DRIVER, antes.DB_DRIVER);
    assert.equal(process.env.DATABASE_URL, antes.DATABASE_URL);
});
