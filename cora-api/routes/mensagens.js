/**
 * Onda 3 — /api/mensagens: WhatsApp/e-mail ao cliente.
 *   GET   /situacao                      canal ligado, modelos (templates da Meta), envios do mês
 *   GET   /clientes/:id/whatsapp         autorização do cliente
 *   PATCH /clientes/:id/whatsapp         { autorizado: true|false, origem? } — registra quem e quando (LGPD)
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Mensagens = require('../services/mensagens');

const router = express.Router();
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req), req.auditInfo || {}) }); }
    catch (e) { const s = e.status || 500; if (s >= 500) console.error('[mensagens]', e); res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno.' : e.message }); }
};

router.get('/situacao', requireRole('admin', 'superadmin', 'financeiro'), rota((req, t) => Mensagens.situacao(db, t)));
router.get('/clientes/:id/whatsapp', requireRole('admin', 'superadmin', 'financeiro', 'tech'), rota((req, t) => Mensagens.autorizacaoDoCliente(db, t, req.params.id)));
router.patch('/clientes/:id/whatsapp', requireRole('admin', 'superadmin', 'financeiro'), rota(async (req, t, u) => {
    await Mensagens.autorizacaoDoCliente(db, t, req.params.id);
    const sim = !!(req.body && req.body.autorizado);
    const por = `${u.userName || u.userId || 'equipe'} (${String((req.body && req.body.origem) || 'informado pelo cliente à equipe').slice(0, 80)})`;
    await Mensagens.registrarAutorizacao(db, req.params.id, sim, por);
    return Mensagens.autorizacaoDoCliente(db, t, req.params.id);
}));

module.exports = router;
