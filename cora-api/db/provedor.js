'use strict';
/**
 * Ponto unico que entrega o banco de dados (Fase 1.3 do plano de melhoria continua).
 *
 * Os servicos passam a pedir o banco aqui em vez de importar database.js direto. Em producao nada muda:
 * por padrao entrega o mesmo banco de database.js (SQLite ou Postgres, conforme DB_DRIVER). Nos testes,
 * definirBanco() troca por um banco em memoria ou um dublê, sem stub de modulo nem mexer em require.cache.
 *
 * Uso nos servicos (mesma forma de antes, so muda o require):
 *   const { dbGet, dbAll, dbRun } = require('../db/provedor');
 *
 * As funcoes abaixo consultam o banco ATUAL a cada chamada, entao a troca vale ate para quem as
 * desestruturou na carga do modulo.
 *
 * Este arquivo e o unico, junto com o proprio database.js, autorizado a importar o database.js:
 * a catraca (scripts/arquitetura-medir.js) nao o conta.
 */

let _banco = null;

/** O banco em uso agora: o definido por definirBanco() ou, na falta dele, o de database.js. */
function obterBanco() {
    // require tardio: carregar este arquivo nao abre conexao nem exige o driver do banco.
    return _banco || require('../database');
}

/** Troca o banco (uso em testes). Precisa ter dbGet, dbAll e dbRun; close e driver sao opcionais. */
function definirBanco(banco) {
    for (const nome of ['dbGet', 'dbAll', 'dbRun']) {
        if (!banco || typeof banco[nome] !== 'function') {
            throw new TypeError(`[db/provedor] o banco precisa ter a funcao ${nome}()`);
        }
    }
    _banco = banco;
}

/** Volta para o banco de database.js. */
function restaurarBanco() {
    _banco = null;
}

module.exports = {
    obterBanco,
    definirBanco,
    restaurarBanco,
    dbGet: (...args) => obterBanco().dbGet(...args),
    dbAll: (...args) => obterBanco().dbAll(...args),
    dbRun: (...args) => obterBanco().dbRun(...args),
    // so o banco PostgreSQL tem transacao
    transacao: (...args) => {
        const banco = obterBanco();
        if (typeof banco.transacao !== 'function') throw new Error('[db/provedor] este banco nao tem transacao (so o PostgreSQL tem)');
        return banco.transacao(...args);
    },
    close: (...args) => obterBanco().close(...args),
    get driver() { return obterBanco().driver; },
};
