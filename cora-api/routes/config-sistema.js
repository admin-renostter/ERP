/**
 * /api/config-sistema — configurações do sistema na tela (só superadmin).
 *   GET  /                      lista (segredos só "definido")
 *   GET  /custos-tecnicos       custo/hora e jornada de cada técnico (origem: RH, fixo ou padrão)
 *   PUT  /                      { valores: { CHAVE: valor } } valida tudo e grava (vale na hora)
 *   DELETE /:chave              volta ao valor do .env
 *   POST /whatsapp/verify-token gera o token do webhook (mostra uma vez)
 *   POST /whatsapp/testar       confere token + ID do número na Meta (não envia mensagem)
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Config = require('../services/configSistema');

const router = express.Router();
const SUPER = requireRole('superadmin');
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, req.auditInfo || {}) }); }
    catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[config-sistema]', e);
        res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno nas configurações.' : e.message });
    }
};

router.get('/', SUPER, rota(() => Config.listar(db)));
// custo/hora calculado de cada técnico (sem salário), para conferência
router.get('/custos-tecnicos', SUPER, rota((req) => require('../services/custoTecnico').listar(db, req.tenantId || (req.auditInfo && req.auditInfo.tenantId) || 'tnt_default')));
router.put('/', SUPER, rota((req, u) => Config.salvar(db, req.body && req.body.valores, u)));
router.delete('/:chave', SUPER, rota((req, u) => Config.voltarAoEnv(db, req.params.chave, u)));
router.post('/whatsapp/verify-token', SUPER, rota((req, u) => Config.gerarVerifyToken(db, u)));
router.post('/whatsapp/testar', SUPER, rota(() => Config.testarWhatsapp()));

module.exports = router;
