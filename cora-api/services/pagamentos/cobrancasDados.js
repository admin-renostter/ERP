'use strict';
/**
 * Consultas de leitura das cobrancas (Fase 4, PR 4.26): estatisticas para os graficos, sincronizacao
 * paginada do frontend e lista dos ultimos webhooks recebidos. Saiu de routes/legado/cobrancas.js.
 * O SQL e identico ao que estava na rota (os datetime/strftime sao traduzidos pelo adaptador Postgres).
 */

/** Volume por mes (ultimos 6 meses), distribuicao por status e por provedor. */
async function estatisticas(db) {
    const volumeMensal = await db.dbAll(`
        SELECT strftime('%Y-%m', data_vencimento) as mes, 
               SUM(valor) as total,
               COUNT(*) as qtd
        FROM cobrancas 
        WHERE data_vencimento >= date('now', '-6 months')
        GROUP BY mes ORDER BY mes ASC
    `);
    const statusDist = await db.dbAll(`
        SELECT status, COUNT(*) as qtd, SUM(valor) as total
        FROM cobrancas GROUP BY status
    `);
    const providerDist = await db.dbAll(`
        SELECT gateway_provider, COUNT(*) as qtd, SUM(valor) as total
        FROM cobrancas GROUP BY gateway_provider
    `);
    return { volumeMensal, statusDist, providerDist };
}

/** Limite da sincronizacao: padrao 100, maximo 500. */
function limiteSync(valor) {
    return Math.min(parseInt(valor) || 100, 500);
}

/** Sync paginado: antes devolvia TODAS as cobrancas; agora aceita limit e since (updated_at ISO). */
async function sincronizar(db, { limit, since } = {}) {
    const params = [];
    let where = '';
    if (since) { where = 'WHERE updated_at > ?'; params.push(since); }
    params.push(limit);
    return db.dbAll(
        `SELECT id as cobranca_id, contract_id, client_id, gateway_charge_id, gateway_invoice_id,
                status, barcode, linha_digitavel, pix_qrcode, pdf_url, valor, data_vencimento,
                data_pagamento, mock, updated_at
         FROM cobrancas ${where}
         ORDER BY updated_at DESC LIMIT ?`,
        params
    );
}

/** Ultimos 50 webhooks recebidos. */
function webhooksRecebidos(db) {
    return db.dbAll('SELECT * FROM webhooks_recebidos ORDER BY received_at DESC LIMIT 50');
}

/* ---------- leituras que o resumo financeiro da IA faz nas cobrancas (Fase 4.31, fatia 2) ---------- */

/** Cobrancas vencidas (OVERDUE ou em aberto com vencimento antes de `hoje`), da maior para a menor, com o nome do cliente. */
function vencidasParaIA(db, tenant, hoje) {
    return db.dbAll(
        `SELECT cb.id, cb.valor, cb.data_vencimento, c.nome AS cliente
         FROM cobrancas cb LEFT JOIN clientes c ON c.id = cb.client_id
         WHERE COALESCE(cb.tenant_id, ?) = ? AND (cb.status = 'OVERDUE' OR (cb.status IN ('PENDING', 'OPEN') AND cb.data_vencimento < ?))
         ORDER BY cb.valor DESC`,
        [tenant, tenant, hoje],
    );
}

/** Soma e quantidade de cobrancas em aberto com vencimento entre `de` e `ate`. */
function aReceberNoPeriodo(db, tenant, de, ate) {
    return db.dbGet(
        `SELECT COALESCE(SUM(valor), 0) AS valor, COUNT(*) AS qtd FROM cobrancas
         WHERE COALESCE(tenant_id, ?) = ? AND status IN ('PENDING', 'OPEN') AND data_vencimento BETWEEN ? AND ?`,
        [tenant, tenant, de, ate],
    );
}

/** Soma e quantidade de cobrancas pagas desde `desde`. */
function recebidasDesde(db, tenant, desde) {
    return db.dbGet(
        `SELECT COALESCE(SUM(valor), 0) AS valor, COUNT(*) AS qtd FROM cobrancas
         WHERE COALESCE(tenant_id, ?) = ? AND status = 'PAID' AND data_pagamento >= ?`,
        [tenant, tenant, desde],
    );
}

module.exports = { estatisticas, limiteSync, sincronizar, webhooksRecebidos, vencidasParaIA, aReceberNoPeriodo, recebidasDesde };
