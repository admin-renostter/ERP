'use strict';
// Fase 5.2: migracoes versionadas do Postgres (db/migrar.js + db/migracoes/*.sql). Aqui com banco falso (sem Postgres);
// o teste contra um Postgres de verdade esta em migrarPg.test.js (so roda na CI).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT } = require('./_stubs');
const { listar, migrar } = require('../db/migrar');

const silencioso = { log() {} };
const ler = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function pastaCom(arquivos) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migr-'));
    for (const [nome, sql] of Object.entries(arquivos)) fs.writeFileSync(path.join(dir, nome), sql);
    return dir;
}

/** Banco falso: guarda as versoes gravadas e desfaz a transacao quando o SQL da migracao falha. */
function bancoFalso({ jaAplicadas = [], falharEm = null, listaVazia = false } = {}) {
    const e = { versoes: new Set(jaAplicadas), executados: [], travas: 0, commits: 0, rollbacks: 0, criouTabela: 0 };
    return {
        e,
        dbRun: async (sql) => { if (/CREATE TABLE IF NOT EXISTS schema_migrations/.test(sql)) e.criouTabela++; return {}; },
        dbAll: async () => (listaVazia ? [] : [...e.versoes].map((versao) => ({ versao }))),
        transacao: async (fn) => {
            const antes = new Set(e.versoes);
            const tx = {
                dbGet: async (sql, params) => {
                    if (/pg_advisory_xact_lock/.test(sql)) { e.travas++; return {}; }
                    return e.versoes.has(params[0]) ? { ok: 1 } : undefined;
                },
                dbExec: async (sql) => { if (falharEm && sql.includes(falharEm)) throw new Error('falhou: ' + falharEm); e.executados.push(sql); },
                dbRun: async (sql, params) => { e.versoes.add(params[0]); return {}; },
            };
            try { const r = await fn(tx); e.commits++; return r; } catch (err) { e.versoes = antes; e.rollbacks++; throw err; }
        },
    };
}

test('listar: devolve as migracoes em ordem de versao e ignora o que nao e .sql', () => {
    const dir = pastaCom({ '010-depois.sql': 'SELECT 10;', '002-meio.sql': 'SELECT 2;', '001-primeira.sql': 'SELECT 1;', 'leia-me.txt': 'x' });
    const lista = listar(dir);
    assert.deepEqual(lista.map((m) => m.versao), ['001', '002', '010']);
    assert.deepEqual(lista.map((m) => m.sql), ['SELECT 1;', 'SELECT 2;', 'SELECT 10;']);
    assert.equal(lista[0].arquivo, '001-primeira.sql');
});

test('listar: nome fora do padrao, versao repetida e pasta que nao existe', () => {
    assert.throws(() => listar(pastaCom({ 'primeira.sql': 'x' })), /nome invalido/);
    assert.throws(() => listar(pastaCom({ '1-curta.sql': 'x' })), /nome invalido/);
    assert.throws(() => listar(pastaCom({ '001-Maiuscula.sql': 'x' })), /nome invalido/);
    assert.throws(() => listar(pastaCom({ '001-a.sql': 'x', '001-b.sql': 'y' })), /duas migracoes com a versao 001/);
    assert.deepEqual(listar(path.join(os.tmpdir(), 'nao-existe-' + Date.now())), []);
});

test('migrar: cria schema_migrations, aplica as pendentes em ordem, cada uma numa transacao com trava', async () => {
    const dir = pastaCom({ '002-b.sql': 'SQL-B', '001-a.sql': 'SQL-A' });
    const db = bancoFalso();
    const n = await migrar(db, { pasta: dir, log: silencioso });
    assert.equal(n, 2);
    assert.equal(db.e.criouTabela, 1);
    assert.deepEqual(db.e.executados, ['SQL-A', 'SQL-B']);
    assert.deepEqual([...db.e.versoes], ['001', '002']);
    assert.equal(db.e.commits, 2);
    assert.equal(db.e.travas, 2, 'cada migracao tem que pegar a trava dentro da transacao');
});

test('migrar: o que ja foi aplicado nao roda de novo, e a segunda chamada nao faz nada', async () => {
    const dir = pastaCom({ '001-a.sql': 'SQL-A', '002-b.sql': 'SQL-B' });
    const db = bancoFalso({ jaAplicadas: ['001'] });
    assert.equal(await migrar(db, { pasta: dir, log: silencioso }), 1);
    assert.deepEqual(db.e.executados, ['SQL-B']);
    assert.equal(db.e.commits, 1, 'a 001, ja aplicada, nao pode abrir transacao');
    assert.equal(db.e.travas, 1, 'a 001, ja aplicada, nao pode pegar a trava');
    assert.equal(await migrar(db, { pasta: dir, log: silencioso }), 0);
    assert.deepEqual(db.e.executados, ['SQL-B'], 'a segunda rodada reaplicou algo');
    assert.equal(db.e.commits, 1, 'a segunda rodada nao pode abrir transacao nenhuma');
    assert.equal(db.e.travas, 1, 'a segunda rodada nao pode pegar trava nenhuma');
});

test('migrar: se outra instancia aplicou entre a leitura e a trava, esta nao aplica de novo', async () => {
    const dir = pastaCom({ '001-a.sql': 'SQL-A' });
    const db = bancoFalso({ jaAplicadas: ['001'], listaVazia: true }); // a leitura inicial "nao viu" a versao
    assert.equal(await migrar(db, { pasta: dir, log: silencioso }), 0);
    assert.deepEqual(db.e.executados, []);
    assert.equal(db.e.travas, 1);
});

test('migrar: migracao que falha desfaz, nao registra a versao, sobe o erro e as seguintes nao rodam', async () => {
    const dir = pastaCom({ '001-ok.sql': 'SQL-OK', '002-ruim.sql': 'SQL-RUIM', '003-depois.sql': 'SQL-DEPOIS' });
    const db = bancoFalso({ falharEm: 'SQL-RUIM' });
    await assert.rejects(migrar(db, { pasta: dir, log: silencioso }), /falhou: SQL-RUIM/);
    assert.deepEqual([...db.e.versoes], ['001'], 'so a primeira ficou registrada');
    assert.deepEqual(db.e.executados, ['SQL-OK']);
    assert.equal(db.e.rollbacks, 1);
});

test('migracoes do repositorio: nomes validos, a 001 traz as colunas de usuarios e nenhuma e destrutiva', () => {
    const lista = listar();
    assert.ok(lista.length >= 1);
    assert.equal(lista[0].versao, '001');
    assert.match(lista[0].sql, /ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS name TEXT/);
    for (const m of lista) {
        assert.doesNotMatch(m.sql, /\bDROP\s+(TABLE|COLUMN|DATABASE)|\bTRUNCATE\b/i, `${m.arquivo} e destrutiva: precisa de revisao e de um nome que diga isso`);
    }
});

test('ligacoes: o server.js migra depois do ensureSchema, so no ramo Postgres; a transacao oferece dbExec', () => {
    const server = ler('server.js');
    const iEnsure = server.indexOf("require('./db/ensureSchema').ensureSchema(dbRun)");
    const iMigrar = server.indexOf("require('./db/migrar').migrar(require('./db/provedor'))");
    const iPg = server.indexOf("=== 'postgres') {");
    assert.ok(iPg > 0 && iEnsure > iPg, 'o ensureSchema saiu do ramo Postgres');
    assert.ok(iMigrar > iEnsure, 'as migracoes tem que rodar depois do ensureSchema');
    assert.match(ler('db/postgres.js'), /dbExec: async \(sql\) => \{ await client\.query\(sql\); \}/);
});
