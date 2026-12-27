// Itens 8/9 — tradução SQLite → Postgres feita em db/postgres.js.
// As saídas foram validadas contra um PostgreSQL 16 real com schema-postgres*.sql.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { adaptSqliteToPostgres, convertPlaceholders } = require('../db/postgres');

const pg = (sql) => adaptSqliteToPostgres(convertPlaceholders(sql));
const noSqlite = (out) => assert.doesNotMatch(out, /julianday|strftime|datetime\(|\bdate\(\s*'now'/i, out);

test('julianday: diferença e comparação com modificador', () => {
    const a = pg("CAST(julianday(c.data_garantia_fim) - julianday('now') AS INTEGER)");
    noSqlite(a);
    assert.match(a, /EXTRACT\(EPOCH FROM LOCALTIMESTAMP\)\/86400\.0/);
    const b = pg("julianday(data_garantia_fim) <= julianday('now', '+7 days')");
    noSqlite(b);
    assert.match(b, /LOCALTIMESTAMP \+ INTERVAL '7 days'/);
    const c = pg('(julianday(?) - julianday(data_vencimento)) <= 30');
    assert.match(c, /CAST\(\$1 AS TEXT\)/);
});

test("date('now', ...) com sinal +, -, 'start of month' e date(coluna)", () => {
    assert.equal(pg("date('now', '+30 days')"), "CAST(CURRENT_DATE + INTERVAL '30 days' AS DATE)");
    assert.equal(pg("date('now', '-6 months')"), "CAST(CURRENT_DATE - INTERVAL '6 months' AS DATE)");
    assert.equal(pg("date('now', 'start of month')"), "CAST(date_trunc('month', CURRENT_DATE) AS DATE)");
    assert.equal(pg("date('now')"), 'CURRENT_DATE');
    assert.equal(pg('date(ct.data_fim)'), "CAST(NULLIF(CAST(ct.data_fim AS TEXT), '') AS DATE)");
    // não mexe em nomes que só terminam com "date"
    assert.equal(pg('SELECT to_date(x) , update_date(y)'), 'SELECT to_date(x) , update_date(y)');
});

test('datetime e strftime', () => {
    assert.equal(pg("datetime('now')"), 'NOW()');
    assert.equal(pg("datetime('now', '-30 days')"), "NOW() - INTERVAL '30 days'");
    assert.equal(pg("datetime('now', '+1 hours')"), "NOW() + INTERVAL '1 hours'");
    assert.match(pg("strftime('%Y-%m', created_at)"), /^TO_CHAR\(.*created_at.*'YYYY-MM'\)$/);
});

test('auditoria do login usa as colunas reais de logs_auditoria', () => {
    // Desde a Fase 1.1 o login grava pelo servico unico (services/auditoria.js). As colunas dele sao
    // conferidas com o esquema real em auditoriaRegistrar.test.js; aqui basta garantir que auth.js
    // nao voltou a ter copia propria do INSERT, que foi onde as colunas erradas ja apareceram.
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'routes', 'auth.js'), 'utf8');
    assert.doesNotMatch(src, /INSERT INTO logs_auditoria/);
    assert.ok((src.match(/Auditoria\.registrar\(/g) || []).length >= 5);
    const svc = require('fs').readFileSync(require('path').join(__dirname, '..', 'services', 'auditoria.js'), 'utf8');
    const cols = (svc.match(/const COLUNAS_BASE = \[([^\]]+)\]/) || [])[1] || '';
    assert.doesNotMatch(cols, /usuario_id|usuario_nome|\bdetalhes\b|\bip\b(?!_)/, cols);
});

test('INSERT OR IGNORE vira ON CONFLICT DO NOTHING; logout não usa sintaxe SQLite', () => {
    assert.equal(pg('INSERT OR IGNORE INTO leads (id, nome) VALUES (?, ?);'),
        'INSERT INTO leads (id, nome) VALUES ($1, $2) ON CONFLICT DO NOTHING');
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'services', 'JWTBlacklistService.js'), 'utf8');
    assert.doesNotMatch(src, /INSERT OR (IGNORE|REPLACE)|datetime\(/);
    assert.match(src, /ON CONFLICT \(jti\) DO NOTHING/);
});
