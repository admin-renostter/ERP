'use strict';
// Fase 1.3: ponto unico do banco (db/provedor.js). Nada aqui abre banco de verdade.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { stub } = require('./_stubs');
const chamadas = [];
const padrao = {
    driver: 'padrao',
    dbGet: async (...a) => { chamadas.push(['get', ...a]); return { de: 'padrao' }; },
    dbAll: async (...a) => { chamadas.push(['all', ...a]); return [{ de: 'padrao' }]; },
    dbRun: async (...a) => { chamadas.push(['run', ...a]); return { changes: 1 }; },
    close: async () => 'fechou-padrao',
};
stub('database.js', padrao);

const prov = require('../db/provedor');
const memoria = () => ({
    driver: 'memoria',
    dbGet: async () => ({ de: 'memoria' }),
    dbAll: async () => [{ de: 'memoria' }],
    dbRun: async () => ({ changes: 7 }),
    close: async () => 'fechou-memoria',
});

test.afterEach(() => { prov.restaurarBanco(); chamadas.length = 0; });

test('sem troca, entrega o banco de database.js e repassa os argumentos', async () => {
    assert.equal(prov.obterBanco(), padrao);
    assert.deepEqual(await prov.dbGet('SELECT 1', [1]), { de: 'padrao' });
    assert.deepEqual(await prov.dbAll('SELECT 2', [2]), [{ de: 'padrao' }]);
    assert.deepEqual(await prov.dbRun('UPDATE t SET a = ?', [3]), { changes: 1 });
    assert.equal(await prov.close(), 'fechou-padrao');
    assert.equal(prov.driver, 'padrao');
    assert.deepEqual(chamadas, [['get', 'SELECT 1', [1]], ['all', 'SELECT 2', [2]], ['run', 'UPDATE t SET a = ?', [3]]]);
});

test('definirBanco troca o banco, inclusive para quem desestruturou as funcoes antes', async () => {
    const { dbGet, dbAll, dbRun } = prov; // como um servico faz na carga do modulo
    prov.definirBanco(memoria());
    assert.deepEqual(await dbGet('x'), { de: 'memoria' });
    assert.deepEqual(await dbAll('x'), [{ de: 'memoria' }]);
    assert.deepEqual(await dbRun('x'), { changes: 7 });
    assert.equal(await prov.close(), 'fechou-memoria');
    assert.equal(prov.driver, 'memoria');
    assert.equal(chamadas.length, 0, 'o banco padrao nao pode ser chamado depois da troca');
});

test('restaurarBanco volta para o banco de database.js', async () => {
    prov.definirBanco(memoria());
    prov.restaurarBanco();
    assert.equal(prov.obterBanco(), padrao);
    assert.deepEqual(await prov.dbGet('x'), { de: 'padrao' });
});

test('definirBanco recusa banco sem dbGet, dbAll ou dbRun', () => {
    for (const faltando of ['dbGet', 'dbAll', 'dbRun']) {
        const ruim = memoria(); delete ruim[faltando];
        assert.throws(() => prov.definirBanco(ruim), new RegExp(faltando));
    }
    for (const invalido of [null, undefined, 42, 'banco']) assert.throws(() => prov.definirBanco(invalido), TypeError);
    assert.equal(prov.obterBanco(), padrao, 'uma troca recusada nao pode deixar o banco pela metade');
});

test('close e driver sao opcionais no banco de teste', () => {
    const minimo = { dbGet: async () => 1, dbAll: async () => [], dbRun: async () => ({}) };
    prov.definirBanco(minimo);
    assert.equal(prov.driver, undefined);
    assert.throws(() => prov.close(), TypeError);
});

test('carregar o provedor nao importa database.js (so na primeira chamada)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'db', 'provedor.js'), 'utf8');
    const antes = src.split('function obterBanco')[0];
    assert.ok(!/require\(['"]\.\.\/database['"]\)/.test(antes), 'database.js importado na carga do provedor');
    assert.ok(/return _banco \|\| require\('\.\.\/database'\)/.test(src));
});
