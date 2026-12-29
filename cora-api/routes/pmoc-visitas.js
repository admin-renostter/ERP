/**
 * Onda 2 — /api/pmoc-visitas: checklist PMOC da visita, relatório PDF e ART do contrato.
 *   GET  /visita/:id                         checklist por equipamento + progresso
 *   GET  /chamado/:chamadoId                 o mesmo, a partir do chamado da visita
 *   POST /visita/:id/equipamento/:eqId       { itens: [{ chave, resultado, observacao }] }
 *   POST /visita/:id/relatorio               gera (ou refaz) o PDF
 *   GET  /contrato/:id                       responsável técnico, ART e relatórios
 *   POST /contrato/:id/art                   { rt_nome, rt_registro, art_numero, art_validade, arquivo_base64? }
 *   GET  /documento/:docId/pdf               baixa relatório ou ART
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const P = require('../services/contratos/pmocVisita');

const router = express.Router();
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro', 'tech');
const CAMPO = requireRole('admin', 'superadmin', 'tech');
const GESTAO = requireRole('admin', 'superadmin');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req), req.auditInfo || {}) }); }
    catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[pmoc-visitas]', e);
        res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno no PMOC.' : e.message, code: e.code });
    }
};

router.get('/visita/:id', EQUIPE, rota((req, t) => P.checklist(db, t, req.params.id)));
router.get('/chamado/:chamadoId', EQUIPE, rota(async (req, t) => P.checklist(db, t, await P.visitaDoChamado(db, t, req.params.chamadoId))));
router.post('/visita/:id/equipamento/:eqId', CAMPO, rota((req, t, u) => P.salvar(db, t, req.params.id, req.params.eqId, (req.body || {}).itens, u)));
router.post('/visita/:id/relatorio', CAMPO, rota((req, t, u) => P.gerarRelatorio(db, t, req.params.id, u)));
router.get('/contrato/:id', EQUIPE, rota((req, t) => P.documentosDoContrato(db, t, req.params.id)));
router.post('/contrato/:id/art', GESTAO, rota((req, t, u) => P.salvarArt(db, t, req.params.id, req.body || {}, u)));
router.get('/documento/:docId/pdf', EQUIPE, async (req, res) => {
    try {
        const d = await P.pdf(db, tenantDe(req), req.params.docId);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${d.nome.replace(/[^\w.-]+/g, '_')}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(d.pdf);
    } catch (e) { res.status(e.status || 500).json({ success: false, error: e.status ? e.message : 'Erro ao abrir o documento' }); }
});

module.exports = router;
