'use strict';
/**
 * Consultas do painel comercial (BI), getOverview (Fase 4.31, fatia 4a do plano de melhoria continua).
 *
 * Antes, services/AnalyticsService.js escrevia este SQL dentro do getOverview. Aqui ficam as consultas, uma por indicador,
 * recebendo o banco como argumento (o servico passa db/provedor; os testes passam um banco falso). O servico calcula as
 * variacoes, monta a resposta e cuida do cache. O texto do SQL e o de sempre: `sinceExpr` e `prevExpr` sao datas de corte
 * ja entre aspas ('2026-01-01'), `tt` e o filtro de tenant (" AND tenant_id = '...'") ou vazio para todos os tenants.
 */

function cobrancasDoPeriodo(db, { sinceExpr, tt } = {}) {
    return db.dbGet(`SELECT
            COUNT(*) as total,
            SUM(CASE WHEN status = 'PAID' THEN valor ELSE 0 END) as total_recebido,
            SUM(CASE WHEN status = 'OVERDUE' THEN valor ELSE 0 END) as total_vencido,
            SUM(CASE WHEN status IN ('PENDING','OPEN') THEN valor ELSE 0 END) as total_pendente,
            COUNT(CASE WHEN status = 'PAID' THEN 1 END) as qtd_pagas,
            COUNT(CASE WHEN status = 'OVERDUE' THEN 1 END) as qtd_vencidas
         FROM cobrancas WHERE created_at >= ${sinceExpr}${tt}`);
}

function cobrancasPeriodoAnterior(db, { sinceExpr, prevExpr, tt } = {}) {
    return db.dbGet(`SELECT SUM(CASE WHEN status = 'PAID' THEN valor ELSE 0 END) as total_recebido, COUNT(*) as total
         FROM cobrancas WHERE created_at >= ${prevExpr} AND created_at < ${sinceExpr}${tt}`);
}

function manutencoesPreventivas(db, { tt } = {}) {
    return db.dbGet(`SELECT COUNT(*) as total,
            COUNT(CASE WHEN status = 'Concluida' THEN 1 END) as concluidas,
            COUNT(CASE WHEN status = 'Pendente' AND proxima_data < '${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())}' THEN 1 END) as vencidas,
            COUNT(CASE WHEN status = 'Pendente' THEN 1 END) as pendentes
         FROM manutencoes_preventivas WHERE 1=1${tt}`);
}

function chamadosDoPeriodo(db, { sinceExpr, tt } = {}) {
    return db.dbGet(`SELECT COUNT(*) as total,
            COUNT(CASE WHEN status NOT IN ('Resolvido','Fechado','Cancelado') THEN 1 END) as em_aberto,
            COUNT(CASE WHEN status IN ('Resolvido','Fechado') THEN 1 END) as fechados
         FROM chamados WHERE data_abertura >= ${sinceExpr}${tt}`);
}

function chamadosPeriodoAnterior(db, { sinceExpr, prevExpr, tt } = {}) {
    return db.dbGet(`SELECT COUNT(*) as total FROM chamados WHERE data_abertura >= ${prevExpr} AND data_abertura < ${sinceExpr}${tt}`);
}

function cotacoesDoPeriodo(db, { sinceExpr, tt } = {}) {
    return db.dbGet(`SELECT COUNT(*) as total, SUM(custo_total) as valor_total, AVG(custo_total) as ticket_medio,
            COUNT(CASE WHEN status = 'aprovada' THEN 1 END) as aprovadas,
            COUNT(CASE WHEN status = 'convertida' THEN 1 END) as convertidas,
            COUNT(CASE WHEN status = 'enviada' THEN 1 END) as enviadas,
            COUNT(CASE WHEN status = 'rascunho' THEN 1 END) as rascunhos,
            COUNT(CASE WHEN status = 'rejeitada' THEN 1 END) as rejeitadas
         FROM cotacoes WHERE created_at >= ${sinceExpr}${tt}`);
}

function cotacoesPeriodoAnterior(db, { sinceExpr, prevExpr, tt } = {}) {
    return db.dbGet(`SELECT COUNT(*) as total, SUM(custo_total) as valor_total
         FROM cotacoes WHERE created_at >= ${prevExpr} AND created_at < ${sinceExpr}${tt}`);
}

function leadsDoPeriodo(db, { sinceExpr, tt } = {}) {
    return db.dbGet(`SELECT COUNT(*) as total, AVG(pontuacao) as score_medio,
            COUNT(CASE WHEN status = 'novo' THEN 1 END) as novos,
            COUNT(CASE WHEN status = 'qualificado' THEN 1 END) as qualificados,
            COUNT(CASE WHEN status = 'proposta' THEN 1 END) as em_proposta,
            COUNT(CASE WHEN status = 'negociacao' THEN 1 END) as em_negociacao,
            COUNT(CASE WHEN status = 'ganho' THEN 1 END) as ganhos,
            COUNT(CASE WHEN status = 'perdido' THEN 1 END) as perdidos,
            COUNT(CASE WHEN converted_to_cliente_id IS NOT NULL THEN 1 END) as convertidos_cliente
         FROM leads WHERE created_at >= ${sinceExpr}${tt}`);
}

function leadsPeriodoAnterior(db, { sinceExpr, prevExpr, tt } = {}) {
    return db.dbGet(`SELECT COUNT(*) as total FROM leads WHERE created_at >= ${prevExpr} AND created_at < ${sinceExpr}${tt}`);
}

function estoqueResumo(db, { tt } = {}) {
    return db.dbGet(`SELECT COUNT(*) as total_itens,
            SUM(estoque_atual * preco_custo) as valor_estoque_custo,
            SUM(estoque_atual * preco_venda) as valor_estoque_venda,
            COUNT(CASE WHEN estoque_atual <= 5 THEN 1 END) as baixo_estoque,
            COUNT(CASE WHEN categoria = 'equipamento' THEN 1 END) as total_equipamentos,
            SUM(CASE WHEN categoria = 'equipamento' THEN estoque_atual * preco_venda ELSE 0 END) as valor_equipamentos
         FROM inventory WHERE ativo = 1${tt}`);
}

function receitaPorMes(db, { sinceExpr, tt } = {}) {
    return db.dbAll(`SELECT TO_CHAR(CAST(NULLIF(CAST(created_at AS TEXT), '') AS TIMESTAMP), 'YYYY-MM') as mes,
                SUM(CASE WHEN status = 'PAID' THEN valor ELSE 0 END) as receita,
                SUM(CASE WHEN status = 'OVERDUE' THEN valor ELSE 0 END) as vencido,
                COUNT(*) as qtd
         FROM cobrancas WHERE created_at >= ${sinceExpr}${tt}
         GROUP BY mes ORDER BY mes ASC`);
}

function chamadosPorMes(db, { sinceExpr, tt } = {}) {
    return db.dbAll(`SELECT TO_CHAR(CAST(NULLIF(CAST(data_abertura AS TEXT), '') AS TIMESTAMP), 'YYYY-MM') as mes, COUNT(*) as criados,
                COUNT(CASE WHEN status IN ('Resolvido','Fechado') THEN 1 END) as resolvidos
         FROM chamados WHERE data_abertura >= ${sinceExpr}${tt}
         GROUP BY mes ORDER BY mes ASC`);
}

function cotacoesPorMes(db, { sinceExpr, tt } = {}) {
    return db.dbAll(`SELECT TO_CHAR(CAST(NULLIF(CAST(created_at AS TEXT), '') AS TIMESTAMP), 'YYYY-MM') as mes, COUNT(*) as criadas,
                SUM(custo_total) as valor,
                COUNT(CASE WHEN status IN ('aprovada','convertida') THEN 1 END) as convertidas
         FROM cotacoes WHERE created_at >= ${sinceExpr}${tt}
         GROUP BY mes ORDER BY mes ASC`);
}

function equipamentosMaisCotados(db, { sinceExpr, tt } = {}) {
    return db.dbAll(`SELECT ci.sku, ci.descricao, ci.categoria,
                COUNT(*) as vezes_cotado,
                SUM(ci.quantidade) as qtd_total,
                SUM(ci.preco_total) as valor_total
         FROM cotacao_itens ci
         JOIN cotacoes c ON c.id = ci.cotacao_id
         WHERE ci.tipo = 'equipamento' AND c.created_at >= ${sinceExpr}${tt.replace("tenant_id", "c.tenant_id")}
         GROUP BY ci.sku, ci.descricao, ci.categoria ORDER BY vezes_cotado DESC LIMIT 10`);
}

function leadsPorOrigem(db, { sinceExpr, tt } = {}) {
    return db.dbAll(`SELECT origem, COUNT(*) as total,
                COUNT(CASE WHEN status IN ('ganho','convertido') THEN 1 END) as convertidos
         FROM leads WHERE created_at >= ${sinceExpr}${tt}
         GROUP BY origem ORDER BY total DESC`);
}

function melhoresClientes(db, { sinceExpr, tenantId, allTenants } = {}) {
    return db.dbAll(`SELECT c.id, c.nome,
                COUNT(DISTINCT co.id) as qtd_cobrancas,
                SUM(CASE WHEN co.status = 'PAID' THEN co.valor ELSE 0 END) as receita_paga,
                SUM(CASE WHEN co.status = 'OVERDUE' THEN co.valor ELSE 0 END) as valor_vencido,
                COUNT(DISTINCT ch.id) as qtd_chamados
         FROM clientes c
         LEFT JOIN cobrancas co ON co.client_id = c.id AND co.created_at >= ${sinceExpr}
         LEFT JOIN chamados ch ON ch.cliente_id = c.id AND ch.data_abertura >= ${sinceExpr}
         ${allTenants || !tenantId ? '' : `WHERE c.tenant_id = '${tenantId}'`}
         GROUP BY c.id
         HAVING SUM(CASE WHEN co.status = 'PAID' THEN co.valor ELSE 0 END) > 0 OR COUNT(DISTINCT ch.id) > 0
         ORDER BY receita_paga DESC, qtd_chamados DESC
         LIMIT 10`);
}

function desempenhoDosTecnicos(db, { sinceExpr, tt } = {}) {
    return db.dbAll(`SELECT u.id, u.nome,
                COUNT(ch.id) as total_chamados,
                COUNT(CASE WHEN ch.status IN ('Resolvido','Fechado') THEN 1 END) as resolvidos,
                COUNT(CASE WHEN ch.status NOT IN ('Resolvido','Fechado','Cancelado') THEN 1 END) as em_aberto
         FROM usuarios u
         LEFT JOIN chamados ch ON ch.tecnico_id = u.id AND ch.data_abertura >= ${sinceExpr}${tt.replace("tenant_id", "ch.tenant_id")}
         WHERE u.role IN ('tecnico', 'tech') AND u.ativo = 1
         GROUP BY u.id
         ORDER BY total_chamados DESC
         LIMIT 10`);
}

// ---- drillDown, coorte de retencao e anomalias (fatia 4b) ----

function drillCobrancas(db, { sinceExpr, tt, statusFilter, limit } = {}) {
    return db.dbAll(`SELECT id, contract_id, client_id, status, valor, data_vencimento, created_at
                 FROM cobrancas
                 WHERE created_at >= ${sinceExpr}${tt}${statusFilter}
                 ORDER BY created_at DESC LIMIT ?`, [limit]);
}

function drillChamados(db, { sinceExpr, tt, statusFilter, limit } = {}) {
    return db.dbAll(`SELECT id, cliente_id, tecnico_id, titulo, status, prioridade, data_abertura, data_conclusao
                 FROM chamados
                 WHERE data_abertura >= ${sinceExpr}${tt}${statusFilter}
                 ORDER BY data_abertura DESC LIMIT ?`, [limit]);
}

function drillCotacoes(db, { sinceExpr, tt, statusFilter, limit } = {}) {
    return db.dbAll(`SELECT id, cliente_id, lead_id, status, custo_total, titulo, created_at
                 FROM cotacoes
                 WHERE created_at >= ${sinceExpr}${tt}${statusFilter}
                 ORDER BY created_at DESC LIMIT ?`, [limit]);
}

function drillLeads(db, { sinceExpr, tt, statusFilter, limit } = {}) {
    return db.dbAll(`SELECT id, nome, email, telefone, origem, status, pontuacao, created_at
                 FROM leads
                 WHERE created_at >= ${sinceExpr}${tt}${statusFilter}
                 ORDER BY created_at DESC LIMIT ?`, [limit]);
}

function drillClientesTop(db, { sinceExpr, tenantId, allTenants, limit } = {}) {
    return db.dbAll(`SELECT c.id, c.nome, c.email, c.telefone,
                        COUNT(DISTINCT co.id) as qtd_cobrancas,
                        COALESCE(SUM(CASE WHEN co.status = 'PAID' THEN co.valor ELSE 0 END), 0) as receita_paga,
                        COALESCE(SUM(CASE WHEN co.status = 'OVERDUE' THEN co.valor ELSE 0 END), 0) as valor_vencido
                 FROM clientes c
                 LEFT JOIN cobrancas co ON co.client_id = c.id AND co.created_at >= ${sinceExpr}
                 ${allTenants || !tenantId ? '' : `WHERE c.tenant_id = '${tenantId}'`}
                 GROUP BY c.id
                 HAVING COALESCE(SUM(CASE WHEN co.status = 'PAID' THEN co.valor ELSE 0 END), 0) > 0
                 ORDER BY receita_paga DESC
                 LIMIT ?`, [limit]);
}

function cohortNovosClientes(db, { tenantId, inicioMes, fimMes } = {}) {
    return db.dbAll(`SELECT DISTINCT client_id FROM cobrancas
             WHERE status = 'PAID' AND client_id IS NOT NULL
             AND tenant_id ${tenantId ? `= '${tenantId}'` : `IS NOT NULL`}
             AND client_id NOT IN (
                SELECT DISTINCT client_id FROM cobrancas
                WHERE status = 'PAID' AND client_id IS NOT NULL
                AND CAST(NULLIF(CAST(data_pagamento AS TEXT), '') AS DATE) < CAST('${inicioMes}' AS DATE)
             )
             AND CAST(NULLIF(CAST(data_pagamento AS TEXT), '') AS DATE) >= CAST('${inicioMes}' AS DATE)
             AND CAST(NULLIF(CAST(data_pagamento AS TEXT), '') AS DATE) <= CAST('${fimMes}' AS DATE)`, []);
}

function cohortRetidos(db, { ids, targetStart, targetEnd } = {}) {
    const placeholders = ids.map(() => '?').join(',');
    return db.dbGet(`SELECT COUNT(DISTINCT client_id) as n FROM cobrancas
                 WHERE status = 'PAID' AND client_id IN (${placeholders})
                 AND CAST(NULLIF(CAST(data_pagamento AS TEXT), '') AS DATE) >= CAST(NULLIF(CAST(? AS TEXT), '') AS DATE)
                 AND CAST(NULLIF(CAST(data_pagamento AS TEXT), '') AS DATE) <= CAST(NULLIF(CAST(? AS TEXT), '') AS DATE)`, [...ids, targetStart, targetEnd]);
}

function receitaMensalParaAnomalias(db, { tt, desde } = {}) {
    return db.dbAll(`SELECT TO_CHAR(CAST(NULLIF(CAST(created_at AS TEXT), '') AS TIMESTAMP), 'YYYY-MM') as mes,
                    COALESCE(SUM(CASE WHEN status = 'PAID' THEN valor ELSE 0 END), 0) as valor
             FROM cobrancas
             WHERE created_at >= ${desde}${tt}
             GROUP BY mes ORDER BY mes ASC`);
}

function chamadosMensaisParaAnomalias(db, { tt, desde } = {}) {
    return db.dbAll(`SELECT TO_CHAR(CAST(NULLIF(CAST(data_abertura AS TEXT), '') AS TIMESTAMP), 'YYYY-MM') as mes, COUNT(*) as valor
             FROM chamados
             WHERE data_abertura >= ${desde}${tt}
             GROUP BY mes ORDER BY mes ASC`);
}

function leadsMensaisParaAnomalias(db, { tt, desde } = {}) {
    return db.dbAll(`SELECT TO_CHAR(CAST(NULLIF(CAST(created_at AS TEXT), '') AS TIMESTAMP), 'YYYY-MM') as mes, COUNT(*) as valor
             FROM leads
             WHERE created_at >= ${desde}${tt}
             GROUP BY mes ORDER BY mes ASC`);
}

module.exports = {
    cobrancasDoPeriodo,
    cobrancasPeriodoAnterior,
    manutencoesPreventivas,
    chamadosDoPeriodo,
    chamadosPeriodoAnterior,
    cotacoesDoPeriodo,
    cotacoesPeriodoAnterior,
    leadsDoPeriodo,
    leadsPeriodoAnterior,
    estoqueResumo,
    receitaPorMes,
    chamadosPorMes,
    cotacoesPorMes,
    equipamentosMaisCotados,
    leadsPorOrigem,
    melhoresClientes,
    desempenhoDosTecnicos,
    drillCobrancas,
    drillChamados,
    drillCotacoes,
    drillLeads,
    drillClientesTop,
    cohortNovosClientes,
    cohortRetidos,
    receitaMensalParaAnomalias,
    chamadosMensaisParaAnomalias,
    leadsMensaisParaAnomalias,
};
