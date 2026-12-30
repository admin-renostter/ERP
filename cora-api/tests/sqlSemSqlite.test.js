'use strict';
/**
 * Guarda da dívida técnica "SQL no dialeto Postgres".
 * O ERP roda só em Postgres e o driver (db/postgres.js) não traduz mais nada do SQLite.
 * O código de produção e os scripts não podem usar construções do SQLite
 * (datetime('now'), julianday, strftime, date('...'), INSERT OR REPLACE/IGNORE, AUTOINCREMENT,
 * sqlite_master, PRAGMA, códigos SQLITE_*). Este teste varre o código e falha se alguma voltar.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const IGNORAR_DIRS = new Set(['node_modules', 'tests', 'BACKUPS', 'playwright-report', '.git', 'coverage']);

const PADROES = [
    { nome: "datetime('...')", re: /\bdatetime\(\s*\\?['"]/i },
    { nome: 'julianday(', re: /\bjulianday\(/i },
    { nome: 'strftime(', re: /\bstrftime\(/i },
    { nome: 'INSERT OR REPLACE/IGNORE', re: /\bINSERT\s+OR\s+(REPLACE|IGNORE)\b/i },
    { nome: "date('...') / date(?)", re: /(^|[^\w.$])date\(\s*(\\?['"]|\?)/ },
    { nome: 'AUTOINCREMENT', re: /\bAUTOINCREMENT\b/i },
    { nome: 'sqlite_master/sqlite_sequence', re: /\bsqlite_(master|sequence)\b/i },
    { nome: 'PRAGMA', re: /\bPRAGMA\b/ },
    // O SQLite aceita apelido do SELECT no HAVING; o Postgres nao ("column ... does not exist").
    { nome: 'HAVING com apelido do SELECT', re: /\bHAVING\s+[a-z_]\w*\s*(>=|<=|<>|!=|>|<|=)/i },
    { nome: 'código de erro SQLITE_*', re: /\bSQLITE_[A-Z]+\b/ },
];

function arquivosJs(dir, saida = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
            if (!IGNORAR_DIRS.has(e.name)) arquivosJs(path.join(dir, e.name), saida);
        } else if (e.isFile() && e.name.endsWith('.js')) {
            saida.push(path.join(dir, e.name));
        }
    }
    return saida;
}

function ehComentario(linha) {
    return /^\s*(\/\/|\*|\/\*)/.test(linha);
}

test('sql: código de produção e scripts não usam construções do SQLite', () => {
    const achados = [];
    for (const arq of arquivosJs(RAIZ)) {
        const rel = path.relative(RAIZ, arq);
        const linhas = fs.readFileSync(arq, 'utf8').split(/\r?\n/);
        linhas.forEach((linha, i) => {
            if (ehComentario(linha)) return;
            for (const p of PADROES) {
                if (p.re.test(linha)) achados.push(`${rel}:${i + 1} [${p.nome}] ${linha.trim().slice(0, 100)}`);
            }
        });
    }
    assert.deepEqual(achados, [], 'SQL do SQLite no código:\n' + achados.join('\n'));
});

test('sql: o detector reconhece cada construção do SQLite', () => {
    const amostras = [
        "SELECT datetime('now')",
        "updates.push('updated_at = datetime(\\'now\\')')",
        'SELECT DATETIME("now")',
        'WHERE julianday(a) > 1',
        "SELECT strftime('%Y', x)",
        'INSERT OR REPLACE INTO t (a) VALUES (1)',
        'insert or ignore into t (a) values (1)',
        "AND date('now') > x",
        'AND date(?) > x',
        'id INTEGER PRIMARY KEY AUTOINCREMENT',
        "SELECT name FROM sqlite_master WHERE type='table'",
        'PRAGMA table_info(t)',
        'GROUP BY c.id HAVING receita_paga > 0',
        "if (err.code === 'SQLITE_CONSTRAINT') return 409;",
    ];
    for (const s of amostras) {
        assert.ok(PADROES.some((p) => p.re.test(s)), 'não detectou: ' + s);
    }
    const limpas = [
        "NOW() - INTERVAL '1 day'",
        "CAST(NULLIF(CAST(x AS TEXT), '') AS DATE)",
        'const d = new Date(x)',
        "new Date('2026-12-29T02:30:00Z')",
        'update(1)',
        'validate(?)',
        'id BIGSERIAL PRIMARY KEY',
        'HAVING COUNT(*) > 1',
        "HAVING COALESCE(SUM(x), 0) > 0",
        "SELECT table_name FROM information_schema.tables",
    ];
    for (const s of limpas) {
        assert.ok(!PADROES.some((p) => p.re.test(s)), 'falso positivo: ' + s);
    }
});
