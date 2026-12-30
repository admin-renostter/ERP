'use strict';
/**
 * Guarda da dívida técnica "SQL no dialeto Postgres".
 * O ERP roda só em Postgres. O SQL do código de produção não pode mais usar construções do SQLite
 * (datetime('now'), julianday, strftime, date('...'), INSERT OR REPLACE/IGNORE), que dependiam do adaptador.
 * Este teste varre o código de produção e falha se alguma voltar.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const IGNORAR_DIRS = new Set(['node_modules', 'tests', 'scripts', 'BACKUPS', 'playwright-report', '.git', 'coverage']);
// O adaptador ainda existe e contém os padrões de propósito (será removido na etapa seguinte).
const IGNORAR_ARQUIVOS = new Set([path.join('db', 'postgres.js')]);

const PADROES = [
    { nome: "datetime('...')", re: /\bdatetime\(\s*'/ },
    { nome: 'julianday(', re: /\bjulianday\(/ },
    { nome: 'strftime(', re: /\bstrftime\(/ },
    { nome: 'INSERT OR REPLACE/IGNORE', re: /\bINSERT\s+OR\s+(REPLACE|IGNORE)\b/i },
    { nome: "date('...') / date(?)", re: /(^|[^\w.$])date\(\s*('|\?)/ },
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

test('sql: código de produção não usa construções do SQLite', () => {
    const achados = [];
    for (const arq of arquivosJs(RAIZ)) {
        const rel = path.relative(RAIZ, arq);
        if (IGNORAR_ARQUIVOS.has(rel)) continue;
        const linhas = fs.readFileSync(arq, 'utf8').split(/\r?\n/);
        linhas.forEach((linha, i) => {
            if (ehComentario(linha)) return;
            for (const p of PADROES) {
                if (p.re.test(linha)) achados.push(`${rel}:${i + 1} [${p.nome}] ${linha.trim().slice(0, 100)}`);
            }
        });
    }
    assert.deepEqual(achados, [], 'SQL do SQLite no código de produção:\n' + achados.join('\n'));
});

test('sql: o detector reconhece cada construção do SQLite', () => {
    const amostras = [
        "SELECT datetime('now')",
        "WHERE julianday(a) > 1",
        "SELECT strftime('%Y', x)",
        'INSERT OR REPLACE INTO t (a) VALUES (1)',
        'insert or ignore into t (a) values (1)',
        "AND date('now') > x",
        'AND date(?) > x',
    ];
    for (const s of amostras) {
        assert.ok(PADROES.some((p) => p.re.test(s)), 'não detectou: ' + s);
    }
    const limpas = [
        'NOW() - INTERVAL \'1 day\'',
        "CAST(NULLIF(CAST(x AS TEXT), '') AS DATE)",
        'const d = new Date(x)',
        'update(1)',
        'validate(?)',
    ];
    for (const s of limpas) {
        assert.ok(!PADROES.some((p) => p.re.test(s)), 'falso positivo: ' + s);
    }
});
