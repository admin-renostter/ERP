/**
 * Comercial integrado — Fase C: Ficha do cliente (Admin e Super Admin).
 *   GET /api/ficha/busca?q=            | id, email, documento, nome, contato   clientes que casam
 *   GET /api/ficha/:clienteId          resumo + linha do tempo (ERP + CRM)
 *   POST /api/ficha/implantacao/:passoId  { acao: concluir|dispensar|reabrir, nota }  (fase E)
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Ficha = require('../services/clientes/ficha');

const router = express.Router();
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';

function responder(fn) {
    return async (req, res) => {
        try { res.json({ success: true, data: await fn(req) }); }
        catch (e) {
            const status = e.status || 500;
            if (status >= 500 && !e.code) console.error('[ficha]', e);
            res.status(status).json({ success: false, error: e.code ? e.message : 'Erro interno ao montar a ficha do cliente.', code: e.code });
        }
    };
}

router.use(requireRole('admin', 'superadmin'));
router.get('/busca', responder((req) => Ficha.localizar(db, { tenant: tenantDe(req), q: req.query.q, id: req.query.id, email: req.query.email,
    documento: req.query.documento, nome: req.query.nome, contato: req.query.contato })));
router.post('/implantacao/:passoId', express.json(), responder((req) => require('../services/contratos/onboarding').acao(db, tenantDe(req), req.params.passoId,
    String((req.body || {}).acao || ''), { id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || 'Equipe' }, (req.body || {}).nota)));
router.get('/:clienteId', responder((req) => Ficha.ficha(db, { tenant: tenantDe(req), id: req.params.clienteId })));

module.exports = router;
