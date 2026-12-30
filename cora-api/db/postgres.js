/**
 * Driver Postgres do ERP.
 *
 * Expoe `dbRun`, `dbGet` e `dbAll` sobre um `pg.Pool`. O SQL do codigo ja e Postgres puro; a unica
 * adaptacao que o driver faz e trocar o placeholder `?` pelo numerado (`$1, $2, ...`).
 *
 * Uso:
 *   const { dbRun, dbGet, dbAll, pool, driver } = require('./db/postgres');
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
 * dbRun(sql, params) → Promise<{lastID, changes}>
 *   Devolve { lastID, changes, rows }.
 */
async function dbRun(sql, params = []) {
    const text = convertPlaceholders(sql);
    const upper = sql.trim().toUpperCase();
    // Postgres só devolve o id gerado se o INSERT pedir RETURNING id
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
    const text = convertPlaceholders(sql);
    const res = await pool.query(text, params);
    return res.rows[0];
}

async function dbAll(sql, params = []) {
    const text = convertPlaceholders(sql);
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
    const pronto = convertPlaceholders;
    const tx = {
        dbGet: async (sql, params = []) => (await client.query(pronto(sql), params)).rows[0],
        dbAll: async (sql, params = []) => (await client.query(pronto(sql), params)).rows,
        dbRun: async (sql, params = []) => {
            const res = await client.query(pronto(sql), params);
            return { lastID: null, changes: res.rowCount || 0, rows: res.rows };
        },
        // SQL bruto, sem trocar placeholders e com varios comandos de uma vez (usado pelas migracoes, db/migrar.js).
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
    convertPlaceholders,
    deveCarregarDotenv,
    driver: 'postgres'
};