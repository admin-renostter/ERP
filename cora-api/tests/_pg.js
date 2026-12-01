// Banco PostgreSQL descartável para testes que executam SQL de verdade.
// Use TEST_DATABASE_URL apontando para um servidor onde o usuário pode criar bancos.
// Sem a variável, os testes que dependem dele são pulados (skip).
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const URL_BASE = process.env.TEST_DATABASE_URL || '';
const disponivel = !!URL_BASE;

function urlComBanco(nome) {
    const u = new URL(URL_BASE);
    u.pathname = '/' + nome;
    return u.toString();
}

/**
 * Cria um banco novo com schema-postgres.sql + missing-tables + ensureSchema,
 * aponta process.env.DATABASE_URL / DB_DRIVER para ele e devolve { url, nome, descartar }.
 */
async function prepararBanco() {
    const { Client } = require('pg');
    const nome = 'rhtest_' + crypto.randomBytes(4).toString('hex');
    const admin = new Client({ connectionString: URL_BASE });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${nome}`);
    // Mesmo fuso do banco de produção (container em UTC): NOW()/CURRENT_TIMESTAMP gravam a hora UTC.
    // Sem isto, num Postgres local em America/Sao_Paulo as horas ficavam 3 h atrás (testes instáveis).
    await admin.query(`ALTER DATABASE ${nome} SET timezone TO 'UTC'`);
    await admin.end();

    const url = urlComBanco(nome);
    const c = new Client({ connectionString: url });
    await c.connect();
    for (const f of ['schema-postgres.sql', 'schema-postgres-missing-tables.sql']) {
        await c.query(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
    }
    // Colunas que o banco de produção tem em usuarios e os arquivos de schema não trazem.
    await c.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS name TEXT;
                   ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ativo INTEGER DEFAULT 1;
                   ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
                   ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;`);
    await c.end();

    process.env.DB_DRIVER = 'postgres';
    process.env.DATABASE_URL = url;
    process.env.PGSSLMODE = 'disable';

    const descartar = async () => {
        try { await require('../db/postgres').close(); } catch (_) { /* pool não usado */ }
        const a = new Client({ connectionString: URL_BASE });
        await a.connect();
        await a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
        await a.end();
    };
    return { url, nome, descartar };
}

module.exports = { disponivel, prepararBanco };
