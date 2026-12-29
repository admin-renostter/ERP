/**
 * Onda 2 — NPS dos chamados.
 *   Público (link do e-mail, sem login; em CUSTOM_AUTH_PATHS):
 *     GET  /api/avaliar/:token        dados mínimos do chamado
 *     POST /api/avaliar/:token        { nps 0-10, nota 1-5?, comentario? } — uma vez
 *   Equipe:
 *     GET  /api/nps/resumo?dias=90    NPS, taxa de resposta, por técnico, comentários
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const RateLimiter = require('../middleware/rateLimiter');
const Nps = require('../services/chamados/nps');

const tratar = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req) }); }
    catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[nps]', e);
        res.status(s).json({ success: false, error: s >= 500 ? 'Não foi possível concluir agora. Tente de novo em instantes.' : e.message, code: e.code });
    }
};

const publico = express.Router();
const limite = new RateLimiter({ windowMs: 15 * 60_000, max: 30, message: 'Muitas tentativas. Aguarde alguns minutos.' });
publico.get('/:token', limite.middleware(), tratar((req) => Nps.dadosPublicos(db, req.params.token)));
publico.post('/:token', limite.middleware(), express.json({ limit: '16kb' }), tratar((req) => Nps.responder(db, req.params.token, req.body || {})));

const equipe = express.Router();
equipe.get('/resumo', requireRole('admin', 'superadmin', 'financeiro', 'tech'),
    tratar((req) => Nps.resumo(db, req.tenantId || req.auditInfo?.tenantId || 'tnt_default', { dias: req.query.dias })));

module.exports = { publico, equipe };
