/**
 * /api/campo — Modo campo do técnico (funciona sem sinal e sincroniza depois).
 *   GET  /meus          chamados abertos do técnico, para guardar no aparelho
 *   POST /sincronizar   { acoes: [{ uid, tipo: comentario|foto|status, chamadoId, ... }] }
 */
const express = require('express');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const Campo = require('../services/campo/CampoService');

const router = express.Router();
router.use(requireRole('admin', 'superadmin', 'tech'));

const ctxDe = (req) => {
    const u = req.auditInfo || {};
    return { usuarioId: u.userId, nome: u.userName, papel: u.role === 'tecnico' ? 'tech' : u.role, tenantId: u.tenantId || req.tenantId || 'tnt_default' };
};
const falha = (res, e) => {
    if (!e.status) console.error('[campo]', e.message);
    res.status(e.status || 500).json({ success: false, error: e.status ? e.message : 'Não foi possível concluir.' });
};

router.get('/meus', async (req, res) => {
    try { res.json({ success: true, data: await Campo.meus(db, ctxDe(req)) }); } catch (e) { falha(res, e); }
});
router.post('/sincronizar', async (req, res) => {
    try { res.json({ success: true, data: { resultados: await Campo.sincronizar(db, ctxDe(req), req.body && req.body.acoes) } }); } catch (e) { falha(res, e); }
});

module.exports = router;
