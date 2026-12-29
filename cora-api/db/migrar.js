'use strict';
/**
 * Migracoes versionadas do Postgres (Fase 5.2 do plano de melhoria continua).
 *
 * Cada arquivo db/migracoes/NNN-descricao.sql roda uma unica vez, em ordem, dentro de uma transacao; a versao
 * aplicada fica em schema_migrations. O ensureSchema continua cuidando dos ajustes idempotentes antigos; mudanca
 * nova de esquema entra aqui, como arquivo novo.
 *
 * Regras: nunca edite uma migracao que ja foi aplicada (crie a proxima); prefira SQL idempotente (IF NOT EXISTS);
 * o SQL roda "como esta", sem o adaptador SQLite -> Postgres dos servicos.
 */
const fs = require('fs');
const path = require('path');

const PASTA = path.join(__dirname, 'migracoes');
const NOME_VALIDO = /^(\d{3})-[a-z0-9-]+\.sql$/;
// pg_advisory_xact_lock: dois processos subindo ao mesmo tempo nao aplicam a mesma migracao duas vezes.
const TRAVA = 7210291;

/** Lista as migracoes da pasta, em ordem de versao. Nome fora do padrao ou versao repetida e erro. */
function listar(pasta = PASTA) {
    const arquivos = fs.existsSync(pasta) ? fs.readdirSync(pasta).filter((f) => f.endsWith('.sql')).sort() : [];
    const vistas = new Set();
    return arquivos.map((arquivo) => {
        const m = NOME_VALIDO.exec(arquivo);
        if (!m) throw new Error(`migracao com nome invalido: ${arquivo} (use NNN-descricao-em-minusculas.sql)`);
        if (vistas.has(m[1])) throw new Error(`duas migracoes com a versao ${m[1]}`);
        vistas.add(m[1]);
        return { versao: m[1], arquivo, sql: fs.readFileSync(path.join(pasta, arquivo), 'utf8') };
    });
}

/**
 * Aplica as migracoes pendentes. `db` e o banco Postgres (dbRun, dbAll, transacao).
 * Se uma migracao falha, ela desfaz tudo, a versao nao e registrada, o erro sobe e as seguintes nao rodam.
 * @returns {Promise<number>} quantas migracoes foram aplicadas agora
 */
async function migrar(db, { pasta = PASTA, log = console } = {}) {
    const todas = listar(pasta);
    await db.dbRun(`CREATE TABLE IF NOT EXISTS schema_migrations (
        versao TEXT PRIMARY KEY,
        arquivo TEXT NOT NULL,
        aplicada_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    const feitas = new Set((await db.dbAll('SELECT versao FROM schema_migrations')).map((r) => r.versao));
    let aplicadas = 0;
    for (const m of todas) {
        if (feitas.has(m.versao)) continue;
        const rodou = await db.transacao(async (tx) => {
            await tx.dbGet(`SELECT pg_advisory_xact_lock(${TRAVA})`);
            // outra instancia pode ter aplicado entre a leitura la em cima e a trava
            if (await tx.dbGet('SELECT 1 AS ok FROM schema_migrations WHERE versao = ?', [m.versao])) return false;
            await tx.dbExec(m.sql);
            await tx.dbRun('INSERT INTO schema_migrations (versao, arquivo) VALUES (?, ?)', [m.versao, m.arquivo]);
            return true;
        });
        if (rodou) { aplicadas++; log.log(`[migrar] ${m.arquivo} aplicada`); }
    }
    log.log(`[migrar] ${aplicadas} migracao(oes) aplicada(s) agora, ${todas.length} no total`);
    return aplicadas;
}

module.exports = { listar, migrar, PASTA };
