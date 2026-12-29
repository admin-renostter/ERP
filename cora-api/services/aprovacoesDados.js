'use strict';
/**
 * Dados das aprovações financeiras (tabela pending_approvals) — Fase 4, PR 4.24.
 *
 * Saiu de routes/approvals.js: a rota só valida quem pode decidir e responde; todo o SQL fica aqui.
 * Toda função recebe o banco como primeiro argumento ({ dbGet, dbAll, dbRun }).
 *
 * Dois tipos de banco entram aqui, e a rota escolhe qual passar:
 *  - o banco "do tenant" (dbGetTenant/dbAllTenant/dbRunTenant): filtra por tenant_id sozinho.
 *    Vale para as leituras e para o INSERT;
 *  - o banco puro (db/provedor): para os UPDATE. O dbRunTenant desalinha os parâmetros quando o SET
 *    tem `?` (ver aviso em infra/tenantAwareDb.js); por isso a rota confirma o tenant com
 *    buscarPorId() e só então atualiza pelo id (chave primária global).
 */

// Valores aceitos pelos enums approval_status / approval_tier do Postgres.
const STATUS = ['PENDING', 'ESCALATED', 'APPROVED', 'REJECTED', 'EXPIRED'];
const TIERS = ['admin', 'superadmin', 'compliance'];

const ADMIN_LIMIT = 1000; // até R$ 1k → admin; R$ 1k-5k → super; >R$ 5k → compliance

function calcTier(value) {
    if (value > 5000) return 'compliance';
    if (value > ADMIN_LIMIT) return 'superadmin';
    return 'admin';
}

/* ── Leituras (banco do tenant) ── */

async function listarPendentes(db) {
    // Admin e Superadmin veem o mesmo escopo: TODAS as pendências (mesmo direito).
    const sql = `SELECT * FROM pending_approvals WHERE status IN ('PENDING', 'ESCALATED') ORDER BY
            CASE status WHEN 'ESCALATED' THEN 0 ELSE 1 END,
            CASE tier WHEN 'compliance' THEN 0 WHEN 'superadmin' THEN 1 ELSE 2 END,
            created_at ASC`;
    return db.dbAll(sql);
}

async function contarAtivas(db) {
    // Admin e Financeiro veem o mesmo escopo: pendências ativas (qualquer tier).
    const sql = `SELECT COUNT(*) as count FROM pending_approvals WHERE status IN ('PENDING', 'ESCALATED')`;
    const row = await db.dbGet(sql);
    return row.count;
}

async function buscarPorId(db, id) {
    return db.dbGet(`SELECT * FROM pending_approvals WHERE id = ?`, [id]);
}

/**
 * Valida os filtros do histórico. Devolve { erro } quando algum valor não existe nos enums
 * (no Postgres um valor fora da lista derrubava a consulta com erro 500) ou { filtros } pronto
 * para historico().
 */
function filtrosDoHistorico(query) {
    const { status, tier, clientId, limit = 50, offset = 0 } = query || {};
    // A tela usa status=active para "Pendente + Escalada".
    if (status && status !== 'active' && !STATUS.includes(status)) return { erro: 'status inválido' };
    if (tier && !TIERS.includes(tier)) return { erro: 'tier inválido' };
    return {
        filtros: {
            status,
            tier,
            clientId,
            limite: Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500),
            deslocamento: Math.max(parseInt(offset, 10) || 0, 0),
        },
    };
}

async function historico(db, { status, tier, clientId, limite, deslocamento }) {
    let sql = `SELECT * FROM pending_approvals WHERE 1=1`;
    const params = [];
    if (status === 'active') {
        sql += ` AND status IN ('PENDING', 'ESCALATED')`;
    } else if (status) {
        sql += ' AND status = ?'; params.push(status);
    }
    if (tier) { sql += ' AND tier = ?'; params.push(tier); }
    if (clientId) { sql += ' AND client_id = ?'; params.push(clientId); }
    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(limite, deslocamento);
    return db.dbAll(sql, params);
}

/* ── Criação (banco do tenant: o dbRunTenant acrescenta o tenant_id no INSERT) ── */

async function criar(db, { id, ticketId, clientId, solicitante, valor, motivo, tier }) {
    return db.dbRun(
        `INSERT INTO pending_approvals
             (id, ticket_id, client_id, requested_by, request_value, original_value,
              requires_approval_reason, tier, status)
             VALUES (?,?,?,?,?,?,?,?,'PENDING')`,
        [id, ticketId, clientId, solicitante, valor, valor, motivo || 'manual', tier]
    );
}

/* ── Decisões (banco puro: o tenant já foi confirmado por buscarPorId) ── */

async function aprovar(db, { id, decididoPor, motivo }) {
    return db.dbRun(
        `UPDATE pending_approvals
             SET status = 'APPROVED',
                 decided_by = ?,
                 decided_at = CURRENT_TIMESTAMP,
                 decision_type = 'approve',
                 decision_reason = ?
             WHERE id = ?`,
        [decididoPor, motivo || null, id]
    );
}

async function editarValor(db, { id, decididoPor, motivo, novoValor }) {
    return db.dbRun(
        `UPDATE pending_approvals
             SET status = 'APPROVED',
                 decided_by = ?,
                 decided_at = CURRENT_TIMESTAMP,
                 decision_type = 'edit',
                 decision_reason = ?,
                 new_value = ?
             WHERE id = ?`,
        [decididoPor, motivo, novoValor, id]
    );
}

async function rejeitar(db, { id, decididoPor, motivo }) {
    return db.dbRun(
        `UPDATE pending_approvals
             SET status = 'REJECTED',
                 decided_by = ?,
                 decided_at = CURRENT_TIMESTAMP,
                 decision_type = 'reject',
                 decision_reason = ?
             WHERE id = ?`,
        [decididoPor, motivo, id]
    );
}

/** Escalonamento de uma pendência só: o tier novo é o de quem precisa decidir agora. */
async function escalar(db, { id, valor }) {
    const tier = calcTier(valor) === 'compliance' ? 'compliance' : 'superadmin';
    await db.dbRun(
        `UPDATE pending_approvals SET status = 'ESCALATED', tier = ? WHERE id = ?`,
        [tier, id]
    );
    return tier;
}

/* ── Cron: varredura GLOBAL de todos os tenants (banco puro, de propósito) ── */

/** PENDING com tier admin há mais de 24h → ESCALATED com tier superadmin. */
async function escalarVencidas(db) {
    return db.dbRun(
        `UPDATE pending_approvals
             SET status = 'ESCALATED',
                 tier = 'superadmin'
             WHERE status = 'PENDING'
               AND tier = 'admin'
               AND created_at < datetime('now', '-24 hours')`
    );
}

/** PENDING/ESCALATED há mais de 7 dias → EXPIRED. */
async function expirarVencidas(db) {
    return db.dbRun(
        `UPDATE pending_approvals
             SET status = 'EXPIRED'
             WHERE status IN ('PENDING', 'ESCALATED')
               AND created_at < datetime('now', '-7 days')`
    );
}

module.exports = {
    STATUS,
    TIERS,
    calcTier,
    listarPendentes,
    contarAtivas,
    buscarPorId,
    filtrosDoHistorico,
    historico,
    criar,
    aprovar,
    editarValor,
    rejeitar,
    escalar,
    escalarVencidas,
    expirarVencidas,
};
