'use strict';
/**
 * Adaptador SQLite: abre o arquivo cora.sqlite, aplica os PRAGMAs, cria o esquema e entrega dbRun/dbGet/dbAll/close
 * no mesmo formato do adaptador Postgres (db/postgres.js). Antes morava dentro do database.js (Fase 5.1 do plano).
 */
const path = require('path');
const { criarEsquemaSqlite } = require('./sqliteSchema');

console.log('[DB] Driver: SQLITE');
const sqlite3 = require('sqlite3').verbose();

const dbPath = path.resolve(__dirname, '..', 'cora.sqlite');
const sqliteDb = new sqlite3.Database(dbPath, (err) => {
    if (err) console.error('[SQLite] Erro ao conectar:', err.message);
    else {
        console.log('[SQLite] Banco de dados conectado:', dbPath);
        applyPragmas();
        criarEsquemaSqlite(sqliteDb);
    }
});

/**
 * [PERF] PRAGMAs otimizadores — aplicados ANTES de qualquer tabela existir.
 *
 *   journal_mode = WAL      → leituras não bloqueiam escritas
 *   synchronous = NORMAL    → tolera perda de 1 tx em crash (vs FULL); ~3x mais rápido
 *   busy_timeout = 5000     → espera 5s em vez de retornar SQLITE_BUSY em contenção
 *   foreign_keys = ON       → ativa constraints referenciais (off por padrão no SQLite)
 *   temp_store = MEMORY      → tabelas temporárias em RAM
 *   cache_size = -64000     → 64MB de cache negativo (interpretado como KB; 64*1024=64MB)
 *   mmap_size = 268435456   → 256MB memory-mapped I/O para leitura
 *
 * Trade-offs:
 *   - NORMAL (vs FULL): risco de corrupção de 1 transação em crash de OS/hardware.
 *     Em produção single-server é aceitável; em cluster NUNCA usar.
 *   - mmap: leak baixo de memória (~256MB virtual); em Windows às vezes é menor.
 */
function applyPragmas() {
    const pragmas = [
        'PRAGMA journal_mode = WAL',
        'PRAGMA synchronous = NORMAL',
        'PRAGMA busy_timeout = 5000',
        'PRAGMA foreign_keys = ON',
        'PRAGMA temp_store = MEMORY',
        'PRAGMA cache_size = -64000',
        'PRAGMA mmap_size = 268435456'
    ];
    for (const sql of pragmas) {
        sqliteDb.run(sql, (err) => {
            if (err) console.warn(`[SQLite] PRAGMA falhou (${sql}):`, err.message);
        });
    }
    console.log('[SQLite] PRAGMAs aplicados: WAL + busy_timeout=5s + FK + mmap256M');
}

// Wrappers de compat — sqlite3 é callback-based; convertemos para Promise
// para que dbRun/dbGet/dbAll tenham a mesma forma que no Postgres driver.
function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        sqliteDb.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}
function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        sqliteDb.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row);
        });
    });
}
function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        sqliteDb.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows);
        });
    });
}
function close() {
    return new Promise((resolve) => sqliteDb.close(resolve));
}

module.exports = { dbRun, dbGet, dbAll, close, driver: 'sqlite' };
