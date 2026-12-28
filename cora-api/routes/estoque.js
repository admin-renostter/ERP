'use strict';
/**
 * Fase 3.1 — /api/estoque: as regras do estoque no servidor (services/estoque.js).
 *   POST /api/estoque/movimentacoes        { produtoId, tipo, quantidade, origem:{tipo,id}, motivo, uid, ... }
 *   GET  /api/estoque/produtos/:id         resumo da peca + ultimas movimentacoes (?limite=50)
 *   POST /api/estoque/chamados/:id/devolver-pendentes   { motivo }  devolve ao estoque as pecas pendentes ao fechar o chamado (PR 3.5)
 *
 * A tela atual continua gravando por /api/colecoes ate as telas migrarem (PR 3.3 a 3.5).
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Estoque = require('../services/estoque');

const router = express.Router();
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro', 'tech');
const ctxDe = (req) => {
    const u = req.auditInfo || {};
    return { tenantId: req.tenantId || u.tenantId || 'tnt_default', usuarioId: u.userId, nome: u.userName, papel: u.role };
};
const rota = (fn, sucesso = 200) => async (req, res) => {
    try {
        const r = await fn(req, ctxDe(req));
        res.status(r && r.repetido ? 200 : sucesso).json({ success: true, data: r });
    } catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[estoque]', e);
        res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno no estoque.' : e.message, code: s >= 500 ? undefined : e.code });
    }
};

router.post('/movimentacoes', EQUIPE, rota((req, ctx) => Estoque.movimentar(db, ctx, req.body || {}), 201));
router.get('/produtos/:id', EQUIPE, rota((req, ctx) => Estoque.historico(db, ctx, req.params.id, { limite: req.query.limite })));
router.post('/chamados/:id/devolver-pendentes', EQUIPE, rota((req, ctx) => Estoque.devolverPendentes(db, ctx, req.params.id, { motivo: (req.body || {}).motivo })));

module.exports = router;
