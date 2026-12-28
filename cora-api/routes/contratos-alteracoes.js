/**
 * Contratos, fase 4 — rotas da equipe (montado em /api/contratos, antes das outras rotas de contratos).
 *   GET  /api/contratos/:id/alteracoes              alterações, pedidos do cliente, serviços, próximo reajuste
 *   POST /api/contratos/:id/alteracoes              { tipo: aditivo|renovacao|reajuste, ... } → aguardando aprovação
 *   PUT  /api/contratos/alteracoes/:altId           editar antes da aprovação
 *   POST /api/contratos/alteracoes/:altId/aprovar   Admin (não pode ser quem criou, salvo Super Admin)
 *   POST /api/contratos/alteracoes/:altId/cancelar  { motivo }
 *   POST /api/contratos/alteracoes/:altId/reenviar-email
 *   GET  /api/contratos/alteracoes/:altId/pdf
 *   GET  /api/contratos/pedidos?status=novo
 *   POST /api/contratos/pedidos/:pedidoId/responder { resposta } → recusa com resposta ao cliente
 *   GET  /api/contratos/indice/ipca                 IPCA acumulado de 12 meses (Banco Central)
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Alt = require('../services/contratos/alteracoes');

const router = express.Router();
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro');
const GESTAO = requireRole('admin', 'superadmin');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const usuarioDe = (req) => ({ id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || null, role: req.auditInfo?.role || null });

function rota(fn) {
    return async (req, res) => {
        try {
            const data = await fn(req, tenantDe(req), usuarioDe(req));
            res.status(req.method === 'POST' && /\/alteracoes$/.test(req.path) ? 201 : 200).json({ success: true, data });
        } catch (e) {
            const status = e.status || 500;
            if (status >= 500) console.error('[contratos-alteracoes]', e);
            res.status(status).json({ success: false, error: status >= 500 ? 'Erro interno no contrato.' : e.message, code: e.code });
        }
    };
}

router.get('/indice/ipca', EQUIPE, rota(() => Alt.indiceIPCA()));
router.get('/pedidos', EQUIPE, rota((req, tenant) => Alt.listarPedidos(db, tenant, { status: String(req.query.status || 'novo') })));
router.post('/pedidos/:pedidoId/responder', EQUIPE, rota((req, tenant, usuario) => Alt.recusarPedido(db, tenant, req.params.pedidoId, usuario, req.body?.resposta)));

router.put('/alteracoes/:altId', EQUIPE, rota((req, tenant, usuario) => Alt.editar(db, tenant, req.params.altId, req.body || {}, usuario)));
router.post('/alteracoes/:altId/aprovar', GESTAO, rota((req, tenant, usuario) => Alt.aprovar(db, tenant, req.params.altId, usuario)));
router.post('/alteracoes/:altId/cancelar', EQUIPE, rota((req, tenant, usuario) => Alt.cancelar(db, tenant, req.params.altId, usuario, req.body?.motivo)));
router.post('/alteracoes/:altId/reenviar-email', EQUIPE, rota((req, tenant, usuario) => Alt.reenviarEmail(db, tenant, req.params.altId, usuario)));
router.get('/alteracoes/:altId/pdf', EQUIPE, async (req, res) => {
    try {
        const a = await Alt.buscarAlteracao(db, tenantDe(req), req.params.altId);
        const d = await Alt.pdfDaAlteracao(db, a);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${d.nome.replace(/[^\w.-]+/g, '_')}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(d.pdf);
    } catch (e) {
        res.status(e.status || 500).json({ success: false, error: (e.status || 500) >= 500 ? 'Erro interno no contrato.' : e.message });
    }
});

router.get('/:id/alteracoes', EQUIPE, rota((req, tenant) => Alt.listarDoContrato(db, tenant, req.params.id)));
router.post('/:id/alteracoes', EQUIPE, rota((req, tenant, usuario) => Alt.criar(db, tenant, req.params.id, req.body || {}, usuario)));

module.exports = router;
