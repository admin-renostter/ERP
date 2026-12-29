/**
 * Onda 3 — /api/executivo: painel executivo (só gestão).
 *   GET /painel?de=&ate=     KPIs, série mensal (receita, despesas, MRR, churn), vencimentos e destaques de margem
 *   GET /margens?de=&ate=    margem completa por contrato e por cliente
 *   GET /mensagens           situação do WhatsApp/e-mail (modelos, envios do mês, clientes autorizados)
 *   GET /comercial?de=&ate=&funil=   painel comercial: prospecção, funil, reuniões, propostas e resultado
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Executivo = require('../services/executivo');

const router = express.Router();
const GESTAO = requireRole('admin', 'superadmin', 'financeiro');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req)) }); }
    catch (e) { const s = e.status || 500; if (s >= 500) console.error('[executivo]', e); res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno no painel.' : e.message }); }
};

router.get('/painel', GESTAO, rota((req, t) => Executivo.painel(db, t, { de: req.query.de, ate: req.query.ate })));
router.get('/margens', GESTAO, rota((req, t) => Executivo.margens(db, t, { de: req.query.de, ate: req.query.ate })));
router.get('/comercial', GESTAO, rota((req, t) => require('../services/comercial/painel').painel(db, t, { de: req.query.de, ate: req.query.ate, pipeline: req.query.funil })));
router.get('/mensagens', GESTAO, rota((req, t) => require('../services/mensagens').situacao(db, t)));

module.exports = router;
