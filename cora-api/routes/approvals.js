/**
 * Approvals Router — Fluxo de Aprovação Financeira Administrativa
 *
 * Endpoints:
 *   GET  /api/approvals/pending          → Admin/Super listam pendentes (mesmo escopo)
 *   GET  /api/approvals/count            → Badge na sidebar
 *   GET  /api/approvals/:id              → Detalhe
 *   GET  /api/approvals?status=...       → Histórico filtrado (Admin/Super/Financeiro)
 *   POST /api/approvals                   → Criar manualmente (uso interno)
 *   POST /api/approvals/:id/approve      → Admin/Super aceitam valor original
 *   POST /api/approvals/:id/edit         → Admin/Super editam valor (precisam motivo)
 *   POST /api/approvals/:id/reject       → Admin/Super rejeitam (precisam motivo)
 *   POST /api/approvals/:id/escalate     → Sistema (cron) escalona PENDING antigas
 *   POST /api/cron/escalate              → Endpoint do cron job
 *
 * REGRA CORPORATIVA (a partir de 2026-07-05):
 *   - Admin e Superadmin têm **as mesmas permissões** neste fluxo.
 *   - Ambos decidem QUALQUER tier (admin, superadmin, compliance).
 *   - A diferença entre Admin e Superadmin é gerencial (usuários, regras de automação),
 *     não financeira.
 */

const express = require('express');
const crypto = require('crypto');
const db = require('../db/provedor');
const { dbGetTenant, dbAllTenant, dbRunTenant } = require('../infra/tenantAwareDb');
const { encrypt, decrypt } = require('../crypto');
const { requireRole } = require('../middleware/authJWT');
const Auditoria = require('../services/auditoria');
const Aprovacoes = require('../services/aprovacoesDados');
const router = express.Router();

// Banco do tenant: filtra por tenant_id sozinho (leituras e INSERT). Os UPDATE usam o `db` puro.
const dbTenant = { dbGet: dbGetTenant, dbAll: dbAllTenant, dbRun: dbRunTenant };

const { calcTier } = Aprovacoes;

function canDecide(requesterRole) {
    // Admin e Superadmin decidem qualquer tier — mesmas permissões
    return ['admin', 'superadmin'].includes(requesterRole);
}

function getAuditInfo(req) {
    return req.auditInfo || {
        ip: req.ip,
        userId: req.headers['x-user-id'] || 'anonymous',
        role: req.headers['x-user-role'] || 'guest'
    };
}

function authorizeAdmin(req, res, next) {
    const role = getAuditInfo(req).role;
    if (!['admin', 'superadmin'].includes(role)) {
        return res.status(403).json({ success: false, error: 'Requer permissão admin/superadmin' });
    }
    next();
}

function authorizeReader(req, res, next) {
    const role = getAuditInfo(req).role;
    if (!['admin', 'superadmin', 'financeiro'].includes(role)) {
        return res.status(403).json({ success: false, error: 'Acesso restrito' });
    }
    next();
}

/* ── Listar pendentes ── */
router.get('/pending', authorizeAdmin, async (req, res) => {
    try {
        const data = await Aprovacoes.listarPendentes(dbTenant);
        res.json({ success: true, data });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Contagem (badge sidebar) ── */
router.get('/count', authorizeReader, async (req, res) => {
    try {
        res.json({ success: true, count: await Aprovacoes.contarAtivas(dbTenant) });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Detalhe ── */
router.get('/:id', authorizeReader, async (req, res) => {
    try {
        const row = await Aprovacoes.buscarPorId(dbTenant, req.params.id);
        if (!row) return res.status(404).json({ success: false, error: 'Não encontrado' });
        res.json({ success: true, data: row });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Histórico filtrado ── */
router.get('/', authorizeReader, async (req, res) => {
    try {
        const { erro, filtros } = Aprovacoes.filtrosDoHistorico(req.query);
        if (erro) return res.status(400).json({ success: false, error: erro });
        const data = await Aprovacoes.historico(dbTenant, filtros);
        res.json({ success: true, data });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Criar manualmente (uso interno ou via endpoint de teste) ── */
router.post('/', authorizeAdmin, async (req, res) => {
    try {
        const audit = getAuditInfo(req);
        const { ticketId, clientId, value, reason } = req.body;
        if (!clientId || !value) {
            return res.status(400).json({ success: false, error: 'clientId e value são obrigatórios' });
        }
        const id = 'appr_' + crypto.randomUUID().split('-')[0];
        const tier = calcTier(value);
        await Aprovacoes.criar(dbTenant, {
            id, ticketId, clientId, solicitante: audit.userId, valor: value, motivo: reason, tier,
        });
        res.json({ success: true, id, tier });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Aprovar (valor original) ── */
router.post('/:id/approve', authorizeAdmin, async (req, res) => {
    try {
        const audit = getAuditInfo(req);
        const pa = await Aprovacoes.buscarPorId(dbTenant, req.params.id);
        if (!pa) return res.status(404).json({ success: false, error: 'Não encontrado' });
        if (!['PENDING', 'ESCALATED'].includes(pa.status)) {
            return res.status(400).json({ success: false, error: 'Esta pendência não pode mais ser aprovada (status: ' + pa.status + ')' });
        }
        if (!canDecide(audit.role)) {
            return res.status(403).json({
                success: false,
                error: 'Apenas Admin ou Superadmin pode decidir esta pendência.'
            });
        }
        // dbRun puro no UPDATE: dbGetTenant acima já validou que este `id`
        // pertence ao tenant do request (id é PK global); dbRunTenant
        // desalinharia os parâmetros aqui (SET tem placeholders próprios —
        // ver aviso em infra/tenantAwareDb.js).
        await Aprovacoes.aprovar(db, { id: req.params.id, decididoPor: audit.userId, motivo: req.body.reason });
        // Audit log (dbRunTenant: sem parênteses aninhados no VALUES, seguro aqui)
        // estrito: a falha da auditoria continua devolvendo erro, como antes da migracao.
        await Auditoria.registrar({ dbRun: dbRunTenant }, {
            usuarioId: audit.userId,
            usuarioNome: '',
            acao: 'aprovar_pendencia',
            entidade: 'pending_approval',
            entidadeId: pa.id,
            detalhes: { value: pa.request_value, tier: pa.tier, role: audit.role },
            ip: audit.ip,
        }, { estrito: true });
        res.json({ success: true, status: 'APPROVED', next: 'Liberar geração de boleto no CobrancaManager' });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Editar valor (precisa motivo) ── */
router.post('/:id/edit', authorizeAdmin, async (req, res) => {
    try {
        const audit = getAuditInfo(req);
        const pa = await Aprovacoes.buscarPorId(dbTenant, req.params.id);
        if (!pa) return res.status(404).json({ success: false, error: 'Não encontrado' });
        if (!['PENDING', 'ESCALATED'].includes(pa.status)) {
            return res.status(400).json({ success: false, error: 'Esta pendência não pode mais ser editada' });
        }
        if (!canDecide(audit.role)) {
            return res.status(403).json({ success: false, error: 'Permissão insuficiente — apenas Admin ou Superadmin pode editar.' });
        }
        const newValue = parseFloat(req.body.newValue);
        const reason = (req.body.reason || '').trim();
        if (isNaN(newValue) || newValue <= 0) {
            return res.status(400).json({ success: false, error: 'newValue inválido' });
        }
        // Compliance: motivo ≥ 200 chars
        const tierNew = calcTier(newValue);
        const minReasonLength = (tierNew === 'compliance' || pa.tier === 'compliance') ? 200 : 30;
        if (reason.length < minReasonLength) {
            return res.status(400).json({
                success: false,
                error: `Motivo deve ter pelo menos ${minReasonLength} caracteres para este tier. Atual: ${reason.length}`
            });
        }
        // dbRun puro — mesma razão do /approve acima.
        await Aprovacoes.editarValor(db, { id: req.params.id, decididoPor: audit.userId, motivo: reason, novoValor: newValue });
        await Auditoria.registrar({ dbRun: dbRunTenant }, {
            usuarioId: audit.userId,
            usuarioNome: '',
            acao: 'editar_valor_pendencia',
            entidade: 'pending_approval',
            entidadeId: pa.id,
            detalhes: { original: pa.request_value, novo: newValue, motivo: reason },
            ip: audit.ip,
        }, { estrito: true });
        res.json({ success: true, status: 'APPROVED', oldValue: pa.request_value, newValue, newTier: tierNew });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Rejeitar (precisa motivo) ── */
router.post('/:id/reject', authorizeAdmin, async (req, res) => {
    try {
        const audit = getAuditInfo(req);
        const pa = await Aprovacoes.buscarPorId(dbTenant, req.params.id);
        if (!pa) return res.status(404).json({ success: false, error: 'Não encontrado' });
        if (!['PENDING', 'ESCALATED'].includes(pa.status)) {
            return res.status(400).json({ success: false, error: 'Esta pendência não pode mais ser rejeitada' });
        }
        if (!canDecide(audit.role)) {
            return res.status(403).json({ success: false, error: 'Permissão insuficiente — apenas Admin ou Superadmin pode rejeitar.' });
        }
        const reason = (req.body.reason || '').trim();
        if (reason.length < 20) {
            return res.status(400).json({ success: false, error: 'Motivo de rejeição deve ter pelo menos 20 caracteres' });
        }
        // dbRun puro — mesma razão dos handlers acima.
        await Aprovacoes.rejeitar(db, { id: req.params.id, decididoPor: audit.userId, motivo: reason });
        await Auditoria.registrar({ dbRun: dbRunTenant }, {
            usuarioId: audit.userId,
            usuarioNome: '',
            acao: 'rejeitar_pendencia',
            entidade: 'pending_approval',
            entidadeId: pa.id,
            detalhes: { motivo: reason },
            ip: audit.ip,
        }, { estrito: true });
        res.json({ success: true, status: 'REJECTED' });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Escalonar (uso interno do cron: PENDING → ESCALATED após 24h) ── */
router.post('/:id/escalate', authorizeAdmin, async (req, res) => {
    try {
        const pa = await Aprovacoes.buscarPorId(dbTenant, req.params.id);
        if (!pa) return res.status(404).json({ success: false, error: 'Não encontrado' });
        if (pa.status !== 'PENDING') {
            return res.status(400).json({ success: false, error: 'Só PENDING pode ser escalada' });
        }
        const newTier = await Aprovacoes.escalar(db, { id: req.params.id, valor: pa.request_value });
        res.json({ success: true, status: 'ESCALATED', tier: newTier });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/* ── Cron: escalar e expirar ── */
// SECURITY HARDENING 2 — V02: cron usa requireRole (futuramente apiKeyAuth)
// NAO usa dbAllTenant/dbGetTenant/dbRunTenant aqui de proposito: é uma
// varredura GLOBAL de cron (escalar/expirar pendências vencidas de TODOS
// os tenants), não uma ação escopada a uma empresa.
router.post('/cron-escalate', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        // Escalar: PENDING > 24h → ESCALATED com tier superadmin
        const escalated = await Aprovacoes.escalarVencidas(db);

        // Expirar: PENDING/ESCALATED > 7 dias → EXPIRED
        const expired = await Aprovacoes.expirarVencidas(db);

        res.json({
            success: true,
            escalated: escalated.changes || 0,
            expired: expired.changes || 0
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
