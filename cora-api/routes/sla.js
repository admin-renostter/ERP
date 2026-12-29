/**
 * Fase 5b — SLA dos chamados.
 *   GET /api/sla/resumo?dias=30      cumprimento de resposta e solução, por cliente e técnico, chamados em risco/estourados
 *   GET /api/sla/chamados/:id        prazos e situação de um chamado
 *   GET /api/sla/chamados?ids=a,b,c  prazos e situação de vários chamados de uma vez (a lista da tela; até 200 ids)
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Sla = require('../services/chamados/sla');

const router = express.Router();
const VER = requireRole('admin', 'superadmin', 'financeiro', 'tech');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req)) }); }
    catch (e) { const s = e.status || 500; if (s >= 500) console.error('[sla]', e); res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno no SLA.' : e.message, code: e.code }); }
};

router.get('/resumo', VER, rota((req, tenant) => Sla.resumo(db, tenant, { dias: req.query.dias })));
router.get('/chamados', VER, rota((req, tenant) => Sla.dosChamados(db, tenant, String(req.query.ids || '').split(','))));
router.get('/chamados/:id', VER, rota((req, tenant) => Sla.doChamado(db, tenant, req.params.id)));

module.exports = router;
