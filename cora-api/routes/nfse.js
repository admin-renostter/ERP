/**
 * Onda 2 — /api/financeiro/nfse: notas fiscais de serviço pelo Asaas.
 *   GET  /situacao                 configuração e notas do mês
 *   GET  /servicos?descricao=      serviços municipais da conta Asaas (para escolher NFSE_SERVICO_ID)
 *   POST /cobranca/:id/emitir      emite (ou tenta de novo) a nota da cobrança
 *   POST /nota/:id/cancelar        pede o cancelamento à prefeitura
 */
const express = require('express');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const Nfse = require('../services/financeiro/nfse');

const router = express.Router();
const GESTAO = requireRole('admin', 'superadmin', 'financeiro');
const ADMIN = requireRole('admin', 'superadmin');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req), req.auditInfo || {}) }); }
    catch (e) {
        const s = e.status || 500;
        if (s >= 500 && s !== 503) console.error('[nfse]', e);
        res.status(s).json({ success: false, error: s >= 500 && s !== 503 ? 'Erro interno na nota fiscal.' : e.message, code: e.code });
    }
};

router.get('/situacao', GESTAO, rota((req, t) => Nfse.situacao(db, t)));
router.get('/servicos', ADMIN, rota(async (req) => {
    const gw = await require('../services/pagamentos/gateways').obter('asaas');
    return gw.servicosMunicipais(String(req.query.descricao || '').slice(0, 80));
}));
router.post('/cobranca/:id/emitir', GESTAO, rota(async (req, t, u) => {
    const cob = await db.dbGet(`SELECT id FROM cobrancas WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [req.params.id, t]);
    if (!cob) throw Object.assign(new Error('Cobrança não encontrada.'), { status: 404 });
    return Nfse.emitir(db, cob.id, { usuario: u });
}));
router.post('/nota/:id/cancelar', ADMIN, rota((req, t) => Nfse.cancelar(db, t, req.params.id)));

module.exports = router;
