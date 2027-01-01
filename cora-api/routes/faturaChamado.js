'use strict';
/**
 * Fatura do chamado — lado do escritório e do técnico (services/faturas/faturas.js). O cliente usa /api/portal/faturas.
 *   GET  /api/fatura-chamado/chamado/:id/previa  peças aprovadas que entrariam na fatura + faturas já existentes
 *   GET  /api/fatura-chamado/chamado/:id     faturas do chamado
 *   POST /api/fatura-chamado/chamado/:id     { maoDeObra, observacoes, itens? }  monta a proposta (peças aprovadas + mão de obra)
 *   POST /api/fatura-chamado/:fid/cancelar   cancela a proposta que o cliente ainda não respondeu
 *   GET  /api/fatura-chamado/operadoras      catálogo das operadoras de pagamento (admin/financeiro)
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Faturas = require('../services/faturas/faturas');
const Operadoras = require('../services/pagamentos/operadoras');

const router = express.Router();
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro', 'tech');
const GESTAO = requireRole('admin', 'superadmin', 'financeiro');
const ctxDe = (req) => {
    const u = req.auditInfo || {};
    return { tenantId: req.tenantId || u.tenantId || 'tnt_default', usuarioId: u.userId, nome: u.userName, papel: u.role };
};
const rota = (fn, sucesso = 200) => async (req, res) => {
    try {
        res.status(sucesso).json({ success: true, data: await fn(req, ctxDe(req)) });
    } catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[fatura-chamado]', e);
        res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno na fatura.' : e.message, code: s >= 500 ? undefined : e.code });
    }
};

router.get('/operadoras', GESTAO, rota(() => Operadoras.listar()));
router.get('/chamado/:id/previa', EQUIPE, rota((req, ctx) => Faturas.previa(db, ctx, req.params.id)));
router.get('/chamado/:id', EQUIPE, rota((req, ctx) => Faturas.doChamado(db, ctx, req.params.id)));
router.post('/chamado/:id', EQUIPE, rota((req, ctx) => {
    const b = req.body || {};
    return Faturas.propor(db, ctx, { chamadoId: req.params.id, maoDeObra: b.maoDeObra, observacoes: b.observacoes, itens: b.itens });
}, 201));
router.post('/:fid/cancelar', EQUIPE, rota((req, ctx) => Faturas.cancelar(db, ctx, req.params.fid)));

module.exports = router;
