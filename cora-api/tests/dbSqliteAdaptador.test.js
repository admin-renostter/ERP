'use strict';
// Fase 5.1: o database.js virou so o seletor de driver; o adaptador SQLite (db/sqlite.js) e o esquema (db/sqliteSchema.js)
// moram em arquivos proprios. Estes testes travam a divisao e provam que o esquema continua sendo criado por inteiro.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load, ROOT } = require('./_stubs');

const ler = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('database.js: so escolhe o driver, sem SQL de esquema nem sqlite3 dentro', () => {
    const src = ler('database.js');
    assert.doesNotMatch(src, /CREATE (TABLE|INDEX|TRIGGER)/i, 'esquema voltou para o database.js');
    assert.doesNotMatch(src, /require\((['"])sqlite3\1\)/, 'o database.js nao deve abrir o sqlite3');
    assert.match(src, /require\((['"])\.\/db\/postgres\1\)/);
    assert.match(src, /require\((['"])\.\/db\/sqlite\1\)/);
    assert.ok(src.split('\n').length < 80, 'database.js deve continuar curto');
});

test('db/sqlite.js: abre o arquivo cora.sqlite na raiz da api, cria o esquema e exporta a mesma API do Postgres', () => {
    const src = ler('db/sqlite.js');
    assert.match(src, /path\.resolve\(__dirname, '\.\.', 'cora\.sqlite'\)/, 'o arquivo do banco mudou de lugar');
    assert.match(src, /criarEsquemaSqlite\(sqliteDb\)/);
    assert.match(src, /module\.exports = \{ dbRun, dbGet, dbAll, close, driver: 'sqlite' \}/);
});

function carregarSeletor(driver) {
    const antes = process.env.DB_DRIVER;
    if (driver === undefined) delete process.env.DB_DRIVER; else process.env.DB_DRIVER = driver;
    const p = require.resolve(path.join(ROOT, 'database.js'));
    delete require.cache[p];
    stub('db/sqlite', { driver: 'sqlite-falso' });
    stub('db/postgres', { driver: 'postgres-falso' });
    const silencia = console.log; console.log = () => {};
    try { return load('database.js'); } finally {
        console.log = silencia;
        delete require.cache[p];
        if (antes === undefined) delete process.env.DB_DRIVER; else process.env.DB_DRIVER = antes;
    }
}

test('seletor: sem DB_DRIVER usa Postgres (Fase 5.11); so com sqlite de proposito usa SQLite (case-insensitive)', () => {
    assert.equal(carregarSeletor(undefined).driver, 'postgres-falso');
    assert.equal(carregarSeletor('').driver, 'postgres-falso');
    assert.equal(carregarSeletor('postgres').driver, 'postgres-falso');
    assert.equal(carregarSeletor('POSTGRES').driver, 'postgres-falso');
    assert.equal(carregarSeletor('sqlite').driver, 'sqlite-falso');
    assert.equal(carregarSeletor('SQLite').driver, 'sqlite-falso');
});

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Na CI as dependencias entram sem compilar o binding nativo do sqlite3 ("Could not locate the bindings file").
// Sem ele nao da para abrir um banco SQLite de verdade, entao o teste abaixo pula; os de cima (estrutura e seletor) rodam sempre.
let sqlite3Disponivel = true;
try { const s = require('sqlite3'); new s.Database(':memory:').close(); } catch (_) { sqlite3Disponivel = false; }

test('criarEsquemaSqlite: cria as tabelas-chave; rodar de novo nao quebra, nao perde nada e converge', { skip: sqlite3Disponivel ? false : 'sqlite3 sem binding nativo neste ambiente' }, async () => {
    const sqlite3 = require('sqlite3');
    const db = new sqlite3.Database(':memory:');
    const todos = (sql) => new Promise((res, rej) => db.all(sql, [], (e, r) => (e ? rej(e) : res(r))));
    const silencia = console.log; const avisa = console.warn;
    console.log = () => {}; console.warn = () => {};
    try {
        const { criarEsquemaSqlite } = load('db/sqliteSchema.js');
        assert.equal(typeof criarEsquemaSqlite, 'function');
        const lista = async () => (await todos("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name")).map((r) => r.name);
        // espera o esquema assentar: duas leituras seguidas iguais (as migracoes internas sao assincronas)
        const assentar = async () => {
            let anterior = null;
            for (let i = 0; i < 40; i++) {
                await esperar(500);
                const atual = JSON.stringify(await lista());
                if (atual === anterior) return JSON.parse(atual);
                anterior = atual;
            }
            throw new Error('esquema nao assentou em 20s');
        };
        criarEsquemaSqlite(db);
        const primeira = await assentar();
        for (const t of ['usuarios', 'cobrancas', 'logs_auditoria', 'bancos_referencia', 'bancos_cadastrados', 'tenant_users', 'configuracoes_integracao']) {
            assert.ok(primeira.includes(t), `tabela ${t} nao foi criada`);
        }
        assert.ok(primeira.length > 150, `esperava mais de 150 objetos no esquema, veio ${primeira.length}`);
        criarEsquemaSqlite(db);
        const segunda = await assentar();
        for (const o of primeira) assert.ok(segunda.includes(o), `segunda execucao perdeu ${o}`);
        criarEsquemaSqlite(db);
        assert.deepEqual(await assentar(), segunda, 'o esquema nao converge: a terceira execucao ainda mudou algo');
    } finally {
        console.log = silencia; console.warn = avisa;
        await new Promise((r) => db.close(r));
    }
});
