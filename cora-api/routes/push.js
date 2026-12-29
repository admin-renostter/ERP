/**
 * /api/push — inscrição do aparelho para avisos no navegador (Web Push).
 * Equipe interna (admin, financeiro e técnico). A chave pública é a única coisa que o navegador precisa.
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Push = require('../services/PushService');

const router = express.Router();
router.use(requireRole('superadmin', 'admin', 'financeiro', 'tecnico'));

const quem = (req) => (req.auditInfo && req.auditInfo.userId) || null;
const tenant = (req) => (req.auditInfo && req.auditInfo.tenantId) || 'tnt_default';
const falha = (res, e) => res.status(e.status || 500).json({ success: false, error: e.status ? e.message : 'Não foi possível concluir.' });

router.get('/chave', async (req, res) => {
    const ativo = Push.configurado();
    let aparelhos = 0;
    try { if (ativo) aparelhos = (await Push.minhas(db, quem(req))).length; } catch (_) { /* segue sem contagem */ }
    res.json({ success: true, data: { ativo, chave: ativo ? Push.chaves().publica : null, aparelhos } });
});

router.post('/inscrever', async (req, res) => {
    try {
        if (!Push.configurado()) return res.status(503).json({ success: false, error: 'Os avisos no navegador ainda não foram ativados no servidor.' });
        const r = await Push.inscrever(db, { tenantId: tenant(req), usuarioId: quem(req), inscricao: (req.body || {}).inscricao, userAgent: req.get('user-agent') });
        res.status(201).json({ success: true, data: r });
    } catch (e) { falha(res, e); }
});

router.post('/cancelar', async (req, res) => {
    try { res.json({ success: true, data: await Push.cancelar(db, { usuarioId: quem(req), endpoint: (req.body || {}).endpoint }) }); }
    catch (e) { falha(res, e); }
});

router.post('/teste', async (req, res) => {
    try {
        if (!Push.configurado()) return res.status(503).json({ success: false, error: 'Os avisos no navegador ainda não foram ativados no servidor.' });
        const r = await Push.avisarUsuario(db, quem(req), { titulo: 'Renostter', texto: 'Avisos ativados neste aparelho.', url: 'tech/dashboard.html', tag: 'teste' });
        res.json({ success: true, data: r });
    } catch (e) { falha(res, e); }
});

module.exports = router;
