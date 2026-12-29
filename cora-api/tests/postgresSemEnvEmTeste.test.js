'use strict';
// db/postgres.js nao carrega o .env do cora-api em testes. O .env de cada maquina (chave de cifra,
// NODE_ENV, SMTP...) contaminava a suite: o mesmo teste passava num PC e falhava em outro, e o CI
// (que nunca tem .env) nao via o problema. Em producao e no servidor o .env continua sendo carregado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const POSTGRES_JS = path.join(__dirname, '..', 'db', 'postgres.js');
const { deveCarregarDotenv } = require('../db/postgres');

test('decisao: producao, desenvolvimento e scripts carregam o .env; teste e executor de testes nao', () => {
    assert.equal(deveCarregarDotenv({}), true, 'sem NODE_ENV (script ou servidor local) carrega');
    assert.equal(deveCarregarDotenv({ NODE_ENV: 'production' }), true);
    assert.equal(deveCarregarDotenv({ NODE_ENV: 'development' }), true);
    assert.equal(deveCarregarDotenv({ NODE_ENV: 'test' }), false);
    assert.equal(deveCarregarDotenv({ NODE_TEST_CONTEXT: 'child-v8' }), false);
    assert.equal(deveCarregarDotenv({ NODE_ENV: 'production', NODE_TEST_CONTEXT: 'child' }), false,
        'sob o executor de testes nem NODE_ENV=production traz o .env');
});

test('o executor `node --test` marca este processo (e o CI roda assim)',
    { skip: !process.env.NODE_TEST_CONTEXT && 'rode com `node --test` para conferir o sinal do executor' },
    () => {
        assert.ok(process.env.NODE_TEST_CONTEXT);
        assert.equal(deveCarregarDotenv(), false, 'neste processo o .env nao pode entrar');
    });

// Comportamento de verdade: um processo novo, fora do executor, so com as variaveis de cada caso.
// O dotenv e trocado por um contador, entao nao depende de existir um .env na maquina.
function chamadasAoDotenv(extra) {
    const script = `
        const Module = require('module');
        let chamadas = 0;
        const original = Module._load;
        Module._load = function (pedido, ...resto) {
            const modulo = original.call(this, pedido, ...resto);
            if (pedido === 'dotenv') return { ...modulo, config: () => { chamadas++; return {}; } };
            return modulo;
        };
        require(${JSON.stringify(POSTGRES_JS)});
        console.log('DOTENV_CHAMADAS=' + chamadas);
    `;
    const env = { ...process.env, ...extra };
    for (const k of ['NODE_ENV', 'NODE_TEST_CONTEXT']) if (!(k in extra)) delete env[k];
    const r = spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, `processo filho falhou: ${r.stderr}`);
    const m = /DOTENV_CHAMADAS=(\d+)/.exec(r.stdout);
    assert.ok(m, `saida inesperada: ${r.stdout}`);
    return Number(m[1]);
}

test('processo real: NODE_ENV=test nao chama o dotenv', () => {
    assert.equal(chamadasAoDotenv({ NODE_ENV: 'test' }), 0);
});

test('processo real: sob o executor de testes nao chama o dotenv, mesmo com NODE_ENV=production', () => {
    assert.equal(chamadasAoDotenv({ NODE_TEST_CONTEXT: 'child-v8' }), 0);
    assert.equal(chamadasAoDotenv({ NODE_TEST_CONTEXT: 'child-v8', NODE_ENV: 'production' }), 0);
});

test('processo real: servidor e scripts (sem NODE_ENV=test) continuam carregando o .env', () => {
    assert.equal(chamadasAoDotenv({}), 1);
    assert.equal(chamadasAoDotenv({ NODE_ENV: 'production' }), 1);
    assert.equal(chamadasAoDotenv({ NODE_ENV: 'development' }), 1);
});

test('codigo: a chamada ao dotenv passa pela decisao e ela e exportada', () => {
    const src = fs.readFileSync(POSTGRES_JS, 'utf8');
    assert.match(src, /if \(deveCarregarDotenv\(\)\) require\('dotenv'\)\.config\(/);
    assert.equal((src.match(/require\('dotenv'\)/g) || []).length, 1, 'so uma chamada ao dotenv no modulo');
    assert.match(src, /module\.exports = \{[\s\S]*deveCarregarDotenv,[\s\S]*\};/);
});
