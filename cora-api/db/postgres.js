/**
 * Driver Postgres — substituto do SQLite
 *
 * Mantém **a mesma API** do driver SQLite (`dbRun`, `dbGet`, `dbAll`) para
 * não exigir mudanças no código de aplicação. Usa `pg.Pool` para gerenciar
 * conexões.
 *
 * Traduções automáticas (pra deixar o código de aplicação o mais portável possível):
 *   `?` (placeholder posicional) → `$1, $2, ...` (numerado)
 *   `datetime('now', '-N units')` → `NOW() - INTERVAL 'N units'`  (não conseguimos 100% — ver nota)
 *   `last_insert_rowid()` → `LASTVAL()`
 *
 * Limitações conhecidas:
 *   - `RAISE(ABORT, 'msg')` em triggers precisa ser ajustado manualmente
 *   - `julianday` e `strftime` precisam ser trocados por `EXTRACT(EPOCH FROM ...)`
 *     e `TO_CHAR()` no código de aplicação (não dá pra fazer regex seguro).
 *   - `INSERT OR REPLACE` precisa virar `ON CONFLICT DO UPDATE` no código.
 *
 * Uso:
 *   const { dbRun, dbGet, dbAll, pool, driver } = require('./db/postgres');
 *   // API idêntica ao SQLite
 */

const pg = require('pg');
const { Pool } = pg;
const Config = require('../config');

// Horários: as colunas TIMESTAMP (sem fuso) guardam a hora UTC (CURRENT_TIMESTAMP/NOW() com o banco em UTC).
// O app roda em America/Sao_Paulo; sem isto, o node-pg lia essas horas como se fossem de Brasília
// (tudo aparecia 3 h adiantado) e gravava Date de JS na hora de Brasília. Agora lê e grava sempre em UTC.
// DATE (dia, sem hora) não muda. Para voltar ao comportamento antigo: DB_TIMESTAMP_UTC=false.
if (Config.texto('DB_TIMESTAMP_UTC') !== 'false') {
    pg.types.setTypeParser(1114, (s) => (s == null ? null : new Date(s.replace(' ', 'T') + 'Z')));
    pg.defaults.parseInputDatesAsUTC = true;
}
const path = require('path');

// Carrega .env do cora-api (silencioso se não tiver).
// Nos testes ele NÃO entra: o .env de cada máquina (chave de cifra, NODE_ENV, SMTP...) contaminava a suíte
// e fazia o mesmo teste passar num PC e falhar em outro. O CI nunca tem .env; sob `node --test` o executor
// marca NODE_TEST_CONTEXT nos arquivos filhos, e NODE_ENV=test cobre quem roda de outro jeito.
function deveCarregarDotenv(env = process.env) {
    if (env.NODE_ENV === 'test') return false;
    if (env.NODE_TEST_CONTEXT) return false;
    return true;
}
try {
    if (deveCarregarDotenv()) require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
} catch (_) { /* dotenv opcional */ }

// Lazy init — só falha se alguém realmente chamar dbRun/dbGet/dbAll
let _pool = null;
function getPool() {
    if (_pool) return _pool;
    const connectionString =
        Config.bruto('DATABASE_URL') ||
        (Config.bruto('PGHOST') && `postgres://${Config.bruto('PGUSER')}:${Config.bruto('PGPASSWORD')}@${Config.bruto('PGHOST')}:${Config.bruto('PGPORT') || 5432}/${Config.bruto('PGDATABASE')}`);
    if (!connectionString) {
        throw new Error('[Postgres] DATABASE_URL não definido. Configure no .env do cora-api.');
    }
    _pool = new Pool({
    connectionString,
    ssl: Config.texto('PGSSLMODE') === 'disable' ? false : { rejectUnauthorized: false },
    max: parseInt(Config.texto('PG_POOL_MAX')) || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000
  });
  _pool.on('error', (err) => {
    console.error('[Postgres] Erro inesperado no pool:', err.message);
  });
  startPoolWatchdog();
  return _pool;
}

// Watchdog: a cada 20s, testa se o pool responde. Se travar (conexoes
// "zumbis" presas depois de uma queda de rede abrupta), derruba o pool
// e deixa o proximo getPool() recriar um novo do zero, sem precisar
// reiniciar o container inteiro.
let _watchdogStarted = false;
function startPoolWatchdog() {
  if (_watchdogStarted) return;
  _watchdogStarted = true;
  setInterval(() => {
    if (!_pool) return;
    const poolRef = _pool;
    const timeout = setTimeout(() => {
      console.error('[Postgres] Watchdog: pool nao respondeu em 5s, recriando...');
      if (_pool === poolRef) {
        _pool = null;
        poolRef.end().catch(() => {});
      }
    }, 5_000);
    poolRef.query('SELECT 1').then(() => {
      clearTimeout(timeout);
    }).catch((err) => {
      clearTimeout(timeout);
      console.error('[Postgres] Watchdog: erro no ping:', err.message);
      if (_pool === poolRef) {
        _pool = null;
        poolRef.end().catch(() => {});
      }
    });
  }, 20_000).unref(); // não segura o processo aberto (scripts e testes terminam sozinhos)
}

// Proxy "pool" lazy — só tenta conectar quando alguém usar.
// Métodos vão AMARRADOS ao pool real: sem o bind, pool.query rodava com this = Proxy e, quando a
// consulta falhava, o pg-pool gravava "this._clients = ..." no objeto do Proxy, não no pool. A
// conexão descartada continuava contando como em uso: cada erro de SQL tomava uma vaga para sempre
// e, depois de 10 erros, toda consulta esperava 10 s até o watchdog recriar o pool.
const pool = new Proxy({}, {
    get(_, prop) {
        const real = getPool();
        const v = real[prop];
        return typeof v === 'function' ? v.bind(real) : v;
    },
    set(_, prop, valor) { getPool()[prop] = valor; return true; },
});

/**
 * Converte placeholders `?` para `$1, $2, ...` numerados.
 */
function convertPlaceholders(sql) {
    let i = 0;
    return sql.replace(/\?/g, () => `$${++i}`);
}

/**
 * Adapta SQL escrito para SQLite para o dialeto Postgres.
 * Transformações automáticas (só aplica se DB_DRIVER for postgres — o driver
 * SQLite não chama este adapter).
 *
 *   INSERT OR REPLACE INTO T (...) VALUES (...)
 *     → INSERT INTO T (...) VALUES (...) ON CONFLICT (id) DO UPDATE SET <all cols>
 *
 *   julianday(x)  → EXTRACT(EPOCH FROM x)/86400.0  (dias; diferenças/comparações funcionam)
 *   date(x) / date('now', '+N days' | 'start of month') → CAST(... AS DATE)
 *
 *   strftime('%Y-%m', d)
 *     → TO_CHAR(d, 'YYYY-MM')
 *
 *   datetime('now', '-N units')
 *     → NOW() - INTERVAL 'N units'
 *
 *   RAISE(ABORT, 'msg')   (em triggers — DDL, não aqui)
 */
function adaptSqliteToPostgres(sql) {
    let out = sql;

    // Converte um modificador SQLite ('+7 days', '-3 months') em "± INTERVAL 'N unit'"
    const MOD = `'\\s*([+-])?\\s*(\\d+)\\s+(\\w+)\\s*'`;
    const interval = (sign, num, unit) => `${sign === '-' ? '-' : '+'} INTERVAL '${num} ${unit}'`;
    // Expressão de coluna/placeholder → cast seguro (string vazia vira NULL em vez de erro)
    const asTs = (x) => `CAST(NULLIF(CAST(${x.trim()} AS TEXT), '') AS TIMESTAMP)`;
    const asDate = (x) => `CAST(NULLIF(CAST(${x.trim()} AS TEXT), '') AS DATE)`;

    // 1) INSERT OR REPLACE INTO tbl (cols) VALUES (...)
    //    → INSERT INTO tbl (cols) VALUES (...) ON CONFLICT (id) DO UPDATE SET col=excluded.col, ...
    out = out.replace(
        /INSERT\s+OR\s+REPLACE\s+INTO\s+(\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/gi,
        (m, table, cols, vals) => {
            const colList = cols.split(',').map(c => c.trim()).filter(Boolean);
            const updateSets = colList
                .filter(c => c.toLowerCase() !== 'id')
                .map(c => `"${c}" = EXCLUDED."${c}"`)
                .join(', ');
            return `INSERT INTO ${table} (${colList.map(c => `"${c}"`).join(', ')}) VALUES (${vals.trim()})` +
                   (updateSets ? ` ON CONFLICT (id) DO UPDATE SET ${updateSets}` : ' ON CONFLICT (id) DO NOTHING');
        }
    );

    // 1b) INSERT OR IGNORE INTO ... → INSERT INTO ... ON CONFLICT DO NOTHING (qualquer restrição única)
    if (/INSERT\s+OR\s+IGNORE\s+INTO/i.test(out)) {
        out = out.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO').replace(/\s*;?\s*$/, '') + ' ON CONFLICT DO NOTHING';
    }

    // 2) julianday(...) → número de dias (fracionário) desde a época Unix.
    //    Diferenças e comparações entre dois julianday() continuam corretas.
    //    LOCALTIMESTAMP (sem fuso) para ficar coerente com colunas TIMESTAMP.
    out = out.replace(new RegExp(`julianday\\(\\s*'now'\\s*,\\s*${MOD}\\s*\\)`, 'gi'),
        (m, sign, num, unit) => `(EXTRACT(EPOCH FROM (LOCALTIMESTAMP ${interval(sign, num, unit)}))/86400.0)`);
    out = out.replace(/julianday\(\s*'now'\s*\)/gi, () => `(EXTRACT(EPOCH FROM LOCALTIMESTAMP)/86400.0)`);
    out = out.replace(/julianday\(\s*([^()']+?)\s*\)/gi, (m, x) => `(EXTRACT(EPOCH FROM ${asTs(x)})/86400.0)`);

    // 3) strftime('%Y-%m', d)  →  TO_CHAR(d, 'YYYY-MM')
    out = out.replace(/strftime\(\s*'([^']+)'\s*,\s*([^)]+)\s*\)/gi,
        (m, fmt, expr) => {
            const fmtMap = {
                '%Y': "'YYYY'",
                '%m': "'MM'",
                '%Y-%m': "'YYYY-MM'",
                '%Y-%m-%d': "'YYYY-MM-DD'",
                '%H:%M:%S': "'HH24:MI:SS'",
                '%Y-%m-%d %H:%M:%S': "'YYYY-MM-DD HH24:MI:SS'"
            };
            const pgFmt = fmtMap[fmt] || `'${fmt}'`;
            const e = expr.trim();
            const src = /^'now'$/i.test(e) ? 'LOCALTIMESTAMP' : asTs(e);
            return `TO_CHAR(${src}, ${pgFmt})`;
        });

    // 4) datetime('now', '±N units') → NOW() ± INTERVAL 'N units' ; datetime('now') → NOW()
    out = out.replace(new RegExp(`datetime\\(\\s*'now'\\s*,\\s*${MOD}\\s*\\)`, 'gi'),
        (m, sign, num, unit) => `NOW() ${interval(sign, num, unit)}`);
    out = out.replace(/datetime\(\s*'now'\s*\)/gi, () => 'NOW()');

    // 5) date('now', 'start of month') → primeiro dia do mês
    //    date('now', '±N units')       → CURRENT_DATE ± INTERVAL (como DATE)
    //    date('now')                   → CURRENT_DATE
    //    date(col)                     → col como DATE (string vazia → NULL)
    out = out.replace(/\bdate\(\s*'now'\s*,\s*'start of month'\s*\)/gi,
        () => `CAST(date_trunc('month', CURRENT_DATE) AS DATE)`);
    out = out.replace(new RegExp(`\\bdate\\(\\s*'now'\\s*,\\s*${MOD}\\s*\\)`, 'gi'),
        (m, sign, num, unit) => `CAST(CURRENT_DATE ${interval(sign, num, unit)} AS DATE)`);
    out = out.replace(/\bdate\(\s*'now'\s*\)/gi, () => 'CURRENT_DATE');
    out = out.replace(/\bdate\(\s*([^()']+?)\s*\)/gi, (m, x) => asDate(x));

    return out;
}

/**
 * dbRun(sql, params) → Promise<{lastID, changes}>
 *   Compatível com a API do sqlite3.
 */
async function dbRun(sql, params = []) {
    // ORDEM IMPORTA: primeiro converte `?` → `$1, $2` (placeholders), DEPOIS adapta
    // sintaxe SQLite → Postgres. Se inverter, o adapter aplica `::date` em `?` que vira
    // `$1::date` (inválido — cast não funciona em placeholder).
    const text = adaptSqliteToPostgres(convertPlaceholders(sql));
    const upper = sql.trim().toUpperCase();
    // SQLite usa RETURNING implícito em algumas queries; Postgres precisa de RETURNING id
    let textWithReturning = text;
    let wantsReturning = false;
    if (upper.startsWith('INSERT') && !upper.includes('RETURNING')) {
        if (/\bid\b/i.test(sql) || /INSERT INTO \w+/i.test(sql)) {
            textWithReturning = `${text} RETURNING id`;
            wantsReturning = true;
        }
    }
    const toResult = (res, returned) => ({
        lastID: returned ? res.rows[0]?.id : null,
        changes: res.rowCount || 0,
        rows: res.rows
    });
    try {
        return toResult(await pool.query(textWithReturning, params), wantsReturning);
    } catch (e) {
        // Tabelas sem coluna "id" (ex.: jwt_revoked, PK = jti): repete sem RETURNING id
        if (wantsReturning && e.code === '42703' && /"id"/.test(e.message || '')) {
            return toResult(await pool.query(text, params), false);
        }
        throw e;
    }
}

async function dbGet(sql, params = []) {
    // Ver nota em dbRun sobre a ordem (convertPlaceholders ANTES de adaptSqliteToPostgres)
    const text = adaptSqliteToPostgres(convertPlaceholders(sql));
    const res = await pool.query(text, params);
    return res.rows[0];
}

async function dbAll(sql, params = []) {
    const text = adaptSqliteToPostgres(convertPlaceholders(sql));
    const res = await pool.query(text, params);
    return res.rows;
}

/**
 * Roda `fn` numa transação, numa conexão só: BEGIN, fn(tx), COMMIT. Qualquer erro desfaz tudo (ROLLBACK) e é repassado.
 *
 * `tx` tem dbGet/dbAll/dbRun com a mesma forma do banco, mas todos na MESMA conexão. Para travar linhas e evitar duas
 * pessoas alterando o mesmo registro ao mesmo tempo, use `SELECT ... FOR UPDATE` dentro de `fn`.
 * Não grave auditoria dentro da transação: uma falha ali aborta a transação inteira; audite depois do COMMIT.
 */
async function transacao(fn) {
    const client = await pool.connect();
    const pronto = (sql) => adaptSqliteToPostgres(convertPlaceholders(sql));
    const tx = {
        dbGet: async (sql, params = []) => (await client.query(pronto(sql), params)).rows[0],
        dbAll: async (sql, params = []) => (await client.query(pronto(sql), params)).rows,
        dbRun: async (sql, params = []) => {
            const res = await client.query(pronto(sql), params);
            return { lastID: null, changes: res.rowCount || 0, rows: res.rows };
        },
        // SQL bruto, sem o adaptador SQLite -> Postgres e com varios comandos de uma vez (usado pelas migracoes, db/migrar.js).
        dbExec: async (sql) => { await client.query(sql); },
    };
    try {
        await client.query('BEGIN');
        const resultado = await fn(tx);
        await client.query('COMMIT');
        return resultado;
    } catch (e) {
        try { await client.query('ROLLBACK'); } catch (_) { /* a conexão já caiu: o banco desfaz sozinho */ }
        throw e;
    } finally {
        client.release();
    }
}

/**
 * Fecha o pool (usar em scripts de migração / shutdown).
 */
async function close() {
    if (!_pool) return;
    const p = _pool;
    _pool = null;
    await p.end();
}

module.exports = {
    pool,
    dbRun,
    dbGet,
    dbAll,
    transacao,
    close,
    adaptSqliteToPostgres,
    convertPlaceholders,
    deveCarregarDotenv,
    driver: 'postgres'
};