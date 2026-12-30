// SQL em dialeto Postgres puro: o driver (db/postgres.js) só troca o placeholder `?` pelo numerado.
// Antes ele também traduzia datetime/julianday/strftime/date/INSERT OR REPLACE do SQLite; essas regras
// foram removidas depois que todo o SQL do código passou a ser escrito direto em Postgres
// (o teste sqlSemSqlite.test.js impede a volta).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postgres = require('../db/postgres');

const { convertPlaceholders } = postgres;

test('placeholders: ? vira $1, $2, ... na ordem', () => {
    assert.equal(convertPlaceholders('SELECT * FROM t WHERE a = ? AND b = ?'), 'SELECT * FROM t WHERE a = $1 AND b = $2');
    assert.equal(convertPlaceholders('SELECT 1'), 'SELECT 1');
    assert.equal(convertPlaceholders('INSERT INTO t (a, b, c) VALUES (?, ?, ?)'), 'INSERT INTO t (a, b, c) VALUES ($1, $2, $3)');
});

test('o driver não traduz mais SQL do SQLite', () => {
    assert.equal(postgres.adaptSqliteToPostgres, undefined);
    // SQL em Postgres passa intacto (só o placeholder muda)
    const sql = "SELECT * FROM t WHERE created_at < NOW() - INTERVAL '1 day' AND d >= CURRENT_DATE AND k = ?";
    assert.equal(convertPlaceholders(sql), sql.replace('?', '$1'));
});

test('o código do driver não menciona mais as funções do SQLite', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'db', 'postgres.js'), 'utf8');
    assert.doesNotMatch(src, /julianday|strftime|datetime\(|INSERT\s+OR\s+(REPLACE|IGNORE)|adaptSqlite/i);
});

test('auditoria do login usa as colunas reais de logs_auditoria', () => {
    // Desde a Fase 1.1 o login grava pelo servico unico (services/auditoria.js). As colunas dele sao
    // conferidas com o esquema real em auditoriaRegistrar.test.js; aqui basta garantir que auth.js
    // nao voltou a ter copia propria do INSERT, que foi onde as colunas erradas ja apareceram.
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'auth.js'), 'utf8');
    assert.doesNotMatch(src, /INSERT INTO logs_auditoria/);
    assert.ok((src.match(/Auditoria\.registrar\(/g) || []).length >= 5);
    const svc = fs.readFileSync(path.join(__dirname, '..', 'services', 'auditoria.js'), 'utf8');
    const cols = (svc.match(/const COLUNAS_BASE = \[([^\]]+)\]/) || [])[1] || '';
    assert.doesNotMatch(cols, /usuario_id|usuario_nome|\bdetalhes\b|\bip\b(?!_)/, cols);
});

test('logout não usa sintaxe SQLite', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'JWTBlacklistService.js'), 'utf8');
    assert.doesNotMatch(src, /INSERT OR (IGNORE|REPLACE)|datetime\(/);
    assert.match(src, /ON CONFLICT \(jti\) DO NOTHING/);
});
