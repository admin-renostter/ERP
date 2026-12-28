/**
 * Contratos, fase 5a — cobrança automática do contrato (montado em /api/contratos).
 *   GET  /api/contratos/:id/cobranca            como é cobrado, próximas e últimas cobranças
 *   POST /api/contratos/:id/cobranca/ativar     { gateway: asaas|cora, forma: escolha|boleto_pix|cartao_recorrente, dia: 1..28 }
 *   POST /api/contratos/:id/cobranca/pausar     { motivo }
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Cobranca = require('../services/contratos/cobranca');

const router = express.Router();
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const usuarioDe = (req) => ({ id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || null, role: req.auditInfo?.role || null });

function rota(fn) {
    return async (req, res) => {
        try { res.json({ success: true, data: await fn(req, tenantDe(req), usuarioDe(req)) }); }
        catch (e) {
            const status = e.status || 500;
            if (status >= 500) console.error('[contratos-cobranca]', e);
            res.status(status).json({ success: false, error: status >= 500 && !e.code ? 'Erro interno na cobrança.' : e.message, code: e.code });
        }
    };
}

router.get('/:id/cobranca', EQUIPE, rota((req, tenant) => Cobranca.situacao(db, tenant, req.params.id)));
router.post('/:id/cobranca/ativar', EQUIPE, rota((req, tenant, usuario) => Cobranca.ativar(db, tenant, req.params.id, req.body || {}, usuario)));
router.post('/:id/cobranca/pausar', EQUIPE, rota((req, tenant, usuario) => Cobranca.pausar(db, tenant, req.params.id, usuario, req.body?.motivo)));

module.exports = router;
