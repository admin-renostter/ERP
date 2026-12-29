'use strict';
/**
 * Leituras de contas a pagar/receber e do fluxo de caixa previsto (Fase 4, PR 4.31, fatia 2).
 * Saiu de services/ia/financeiro.js: o resumo da semana da IA pede os numeros aqui, em vez de ler fin_contas
 * e fin_fluxo_caixa direto. O SQL e os parametros sao os mesmos que a IA usava. Todas recebem o tenant
 * (`COALESCE(tenant_id, ?)`: registro sem tenant conta como o padrao) e devolvem o que o banco devolver.
 */

/** Contas a receber ja vencidas (abertas ou atrasadas) antes de `hoje`, com o nome do cliente. */
function receberVencidas(db, tenant, hoje) {
    return db.dbAll(
        `SELECT f.id, f.valor_inicial AS valor, f.data_vencimento, COALESCE(c.nome, f.descricao) AS cliente
         FROM fin_contas f LEFT JOIN clientes c ON c.id = f.cliente_id
         WHERE COALESCE(f.tenant_id, ?) = ? AND f.tipo = 'receber' AND f.status IN ('aberto', 'atrasado') AND f.data_vencimento < ?`,
        [tenant, tenant, hoje],
    );
}

/** Soma e quantidade de contas a receber em aberto com vencimento entre `de` e `ate`. */
function receberNoPeriodo(db, tenant, de, ate) {
    return db.dbGet(
        `SELECT COALESCE(SUM(valor_inicial), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
         WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'receber' AND status = 'aberto' AND data_vencimento BETWEEN ? AND ?`,
        [tenant, tenant, de, ate],
    );
}

/** Soma e quantidade de contas a pagar (abertas ou atrasadas) que vencem ate `ate`. */
function pagarAte(db, tenant, ate) {
    return db.dbGet(
        `SELECT COALESCE(SUM(valor_inicial), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
         WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'pagar' AND status IN ('aberto', 'atrasado') AND data_vencimento <= ?`,
        [tenant, tenant, ate],
    );
}

/** Soma e quantidade de contas a pagar (abertas ou atrasadas) que venceram antes de `hoje`. */
function pagarAtrasadas(db, tenant, hoje) {
    return db.dbGet(
        `SELECT COALESCE(SUM(valor_inicial), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
         WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'pagar' AND status IN ('aberto', 'atrasado') AND data_vencimento < ?`,
        [tenant, tenant, hoje],
    );
}

/** Soma e quantidade de contas a receber pagas desde `desde` (usa o valor final quando existe). */
function recebidasDesde(db, tenant, desde) {
    return db.dbGet(
        `SELECT COALESCE(SUM(COALESCE(valor_final, valor_inicial)), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
         WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'receber' AND status = 'pago' AND data_pagamento >= ?`,
        [tenant, tenant, desde],
    );
}

/** Entradas e saidas previstas no fluxo de caixa entre `de` e `ate`, somadas por tipo. */
function caixaPrevisto(db, tenant, de, ate) {
    return db.dbAll(
        `SELECT tipo, COALESCE(SUM(valor), 0) AS valor FROM fin_fluxo_caixa
         WHERE COALESCE(tenant_id, ?) = ? AND status = 'previsto' AND data BETWEEN ? AND ? GROUP BY tipo`,
        [tenant, tenant, de, ate],
    );
}

/** Lista (ate 300) as contas a pagar abertas ou atrasadas que vencem ate `ate`, por vencimento. */
function pagarAteLista(db, tenant, ate) {
    return db.dbAll(
        `SELECT descricao, fornecedor, valor_inicial AS valor, data_vencimento, status FROM fin_contas
         WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'pagar' AND status IN ('aberto', 'atrasado') AND data_vencimento <= ? ORDER BY data_vencimento LIMIT 300`,
        [tenant, tenant, ate],
    );
}

module.exports = { receberVencidas, receberNoPeriodo, pagarAte, pagarAtrasadas, recebidasDesde, caixaPrevisto, pagarAteLista };
