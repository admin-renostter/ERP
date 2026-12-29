/**
 * Pergunte ao ERP — problemas achados pelo ERP e as correções em dois cliques (Admin e Super Admin).
 *   GET  /api/problemas                              cartões abertos, por gravidade e valor em jogo
 *   GET  /api/problemas/meus                         (Técnico) avisos só dos chamados/visitas/certificações dele, sem ações
 *   GET  /api/problemas/relatorio?mes=AAAA-MM          resumo do mês: abertos, resolvidos, tempo médio, correções, recuperado
 *   POST /api/problemas/verificar                    roda as verificações agora (sem IA)
 *   POST /api/problemas/:id/ignorar                  { dias } esconde o cartão por alguns dias
 *   POST /api/problemas/:id/explicar                 a IA explica a causa provável (nomes mascarados)
 *   POST /api/problemas/:id/acoes/:acao/preparar     1º clique: mostra o que vai mudar (nada é alterado)
 *   POST /api/problemas/:id/acoes/:acao/executar     2º clique: { escolha } confere de novo, executa e audita
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Problemas = require('../services/problemas');

const router = express.Router();
const GESTAO = requireRole('admin', 'superadmin');
const usuarioDe = (req) => ({ id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || null });
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';

function responder(fn) {
    return async (req, res) => {
        try { res.json({ success: true, data: await fn(req) }); }
        catch (e) {
            const status = e.status || 500;
            if (status >= 500 && !e.code) console.error('[problemas]', e);
            res.status(status).json({ success: false, error: e.code ? e.message : 'Erro interno ao tratar o problema.', code: e.code });
        }
    };
}

// técnico: só os avisos dos chamados, visitas e certificações dele (sem ações) — antes da trava da gestão
router.get('/meus', requireRole('tech'), responder((req) => Problemas.meus(db, { tenant: tenantDe(req), usuario: usuarioDe(req) })));

router.use(GESTAO);
router.get('/', responder((req) => Problemas.listar(db, { tenant: tenantDe(req) })));
router.get('/relatorio', responder((req) => Problemas.relatorio(db, { tenant: tenantDe(req), mes: req.query && req.query.mes })));
router.post('/verificar', responder(async (req) => {
    const r = await Problemas.varrer(db, { tenant: tenantDe(req) });
    return { ...(await Problemas.listar(db, { tenant: tenantDe(req) })), varredura: r };
}));
router.post('/:id/ignorar', responder((req) => Problemas.ignorar(db, { tenant: tenantDe(req), id: req.params.id, dias: req.body && req.body.dias, usuario: usuarioDe(req) })));
router.post('/:id/explicar', responder((req) => Problemas.explicar(db, { tenant: tenantDe(req), id: req.params.id, usuario: usuarioDe(req) })));
router.post('/:id/acoes/:acao/preparar', responder((req) => Problemas.prepararAcao(db, { tenant: tenantDe(req), id: req.params.id, acao: req.params.acao })));
router.post('/:id/acoes/:acao/executar', responder((req) => Problemas.executarAcao(db, {
    tenant: tenantDe(req), id: req.params.id, acao: req.params.acao,
    escolha: req.body && typeof req.body.escolha === 'string' ? req.body.escolha : null, usuario: usuarioDe(req),
})));

module.exports = router;
