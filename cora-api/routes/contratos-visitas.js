/**
 * Fase 5b — visitas preventivas/PMOC do contrato (montado em /api/contratos).
 *   GET  /api/contratos/:id/visitas              agenda, equipamentos, frequência
 *   POST /api/contratos/:id/visitas/configurar   { frequencia: mensal|bimestral|trimestral|semestral|anual|nenhuma, dia: 1..28 }
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Visitas = require('../services/contratos/visitas');

const router = express.Router();
const VER = requireRole('admin', 'superadmin', 'financeiro', 'tech');
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const usuarioDe = (req) => ({ id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || null, role: req.auditInfo?.role || null });
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req), usuarioDe(req)) }); }
    catch (e) { const s = e.status || 500; if (s >= 500) console.error('[visitas]', e); res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno nas visitas.' : e.message, code: e.code }); }
};

router.get('/:id/visitas', VER, rota((req, tenant) => Visitas.listar(db, tenant, req.params.id)));
router.post('/:id/visitas/configurar', EQUIPE, rota((req, tenant, usuario) => Visitas.configurar(db, tenant, req.params.id, req.body || {}, usuario)));

module.exports = router;
