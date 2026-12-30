'use strict';
/**
 * Lembretes automaticos: as consultas do painel de status (GET /api/reminders/status).
 *
 * Saiu da rota (Fase 4, PR 4.21): a rota so monta a resposta. As duas consultas sao "melhor esforco": se o
 * banco falhar, o painel continua abrindo (sem a ultima execucao, ou sem as contagens), como sempre foi.
 */

/** Quando a rotina diaria rodou pela ultima vez ({ at } ou null). */
async function ultimaExecucao(db) {
    try {
        const r = await db.dbGet(
            `SELECT created_at, detalhes_json FROM logs_auditoria
             WHERE entidade = 'reminder' AND acao = 'DAILY_RUN'
             ORDER BY created_at DESC LIMIT 1`
        );
        return r ? { at: r.created_at } : null;
    } catch (_) {
        return null;
    }
}

/**
 * Pendencias do tenant de quem consulta. Recebe o dbAllTenant (que escopa por tenant): sem isso, um admin de
 * qualquer empresa veria a contagem agregada de TODAS as empresas. Se qualquer uma das tres falhar, devolve {}.
 */
async function pendentes(dbAllTenant) {
    try {
        const sigPending = await dbAllTenant(
            `SELECT COUNT(*) as n FROM contratos
             WHERE observacoes LIKE '%envelope_id=%'
             AND status != 'Ativo'
             AND created_at < NOW() - INTERVAL '1 day'`
        );
        const renewPending = await dbAllTenant(
            `SELECT COUNT(*) as n FROM contratos
             WHERE data_fim IS NOT NULL
             AND status = 'Ativo'
             AND CAST(NULLIF(CAST(data_fim AS TEXT), '') AS DATE) IN (CAST(CURRENT_DATE + INTERVAL '30 days' AS DATE), CAST(CURRENT_DATE + INTERVAL '60 days' AS DATE))`
        );
        const overdue = await dbAllTenant(
            `SELECT COUNT(*) as n FROM cobrancas
             WHERE data_vencimento < CURRENT_DATE
             AND status IN ('PENDING', 'OPEN')`
        );
        return {
            signature: sigPending[0]?.n || 0,
            renewal: renewPending[0]?.n || 0,
            overdue: overdue[0]?.n || 0,
        };
    } catch (_) {
        return {};
    }
}

module.exports = { ultimaExecucao, pendentes };
