/**
 * Onda 2 — /api/financeiro/lancamentos: livro único de contas a pagar/receber (fin_contas).
 *   GET  /                          lançamentos no formato da tela Financeiro (cobranças inclusas)
 *   POST /lote                      { upserts, deletes, importar? } — diferença enviada pela tela
 *   GET  /conciliacao?inicio&fim    banco (cobranças) × contas × caixa realizado
 *   POST /conciliacao/corrigir      sincroniza cobranças e lança o caixa que faltar
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Rec = require('../services/financeiro/recebiveis');

const router = express.Router();
const GESTAO = requireRole('admin', 'superadmin', 'financeiro');
const ADMIN = requireRole('admin', 'superadmin');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req), req.auditInfo || {}) }); }
    catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[financeiro-lancamentos]', e);
        res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno no financeiro.' : e.message });
    }
};

router.get('/', GESTAO, rota((req, t) => Rec.listar(db, t)));
router.post('/lote', GESTAO, rota((req, t, u) => Rec.gravarLote(db, t, u, req.body || {})));
router.get('/conciliacao', GESTAO, rota((req, t) => Rec.conciliacao(db, t, { inicio: req.query.inicio, fim: req.query.fim })));
router.post('/conciliacao/corrigir', ADMIN, rota((req, t) => Rec.corrigir(db, t)));

module.exports = router;
