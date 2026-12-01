/**
 * Onda 1 — /api/colecoes: dados das telas que antes ficavam só no navegador.
 *   GET  /api/colecoes?nomes=inventory,suppliers     carrega (só o que o perfil pode ver)
 *   POST /api/colecoes/:colecao/lote                 { upserts: [...], deletes: [ids] }
 *   GET  /api/colecoes/contagem                      registros por coleção (admin)
 *   POST /api/colecoes/importar                      { colecoes: { nome: [...] } } (uma vez por navegador; não sobrescreve)
 */
const express = require('express');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const Colecoes = require('../services/colecoes');

const router = express.Router();
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro', 'tech');
const ADMIN = requireRole('admin', 'superadmin');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const usuarioDe = (req) => req.auditInfo || {};
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req), usuarioDe(req)) }); }
    catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[colecoes]', e);
        res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno ao gravar os dados.' : e.message });
    }
};

router.get('/', EQUIPE, rota((req, t, u) => Colecoes.carregar(db, t, u, String(req.query.nomes || '').split(',').map(s => s.trim()).filter(Boolean))));
router.get('/contagem', ADMIN, rota((req, t) => Colecoes.contagem(db, t)));
router.get('/contratos', EQUIPE, rota((req, t, u) => Colecoes.contratosResumo(db, t, u)));
router.post('/importar', EQUIPE, rota(async (req, t, u) => {
    const r = await Colecoes.importar(db, t, u, (req.body && req.body.colecoes) || {});
    db.dbRun(`INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json) VALUES (?, ?, 'importacao_navegador', 'erp_colecoes', ?, ?)`,
        [u.userId || 'desconhecido', u.userName || '', t, JSON.stringify(r)]).catch(() => {});
    return r;
}));
router.post('/:colecao/lote', EQUIPE, rota((req, t, u) => Colecoes.gravarLote(db, t, u, req.params.colecao, req.body || {})));

module.exports = router;
