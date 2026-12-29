/**
 * Verificação pública de documentos assinados no ERP (sem login; em CUSTOM_AUTH_PATHS).
 *   POST /api/verificar  { codigo?, sha256? }  -> { autentico, concluido_em?, assinaturas?, trilha_integra?, arquivo_confere? }
 * O PDF nunca sobe: a página calcula o SHA-256 no navegador e manda só o hash.
 * Limite por IP para ninguém varrer códigos; resposta mínima, igual para "não existe" e "não confere".
 */
const express = require('express');
const db = require('../db/provedor');
const RateLimiter = require('../middleware/rateLimiter');
const A = require('../services/assinaturas');

const router = express.Router();
const limite = new RateLimiter({ windowMs: 15 * 60_000, max: 30, message: 'Muitas consultas. Aguarde alguns minutos e tente de novo.' });
router.post('/', limite.middleware(), express.json({ limit: '4kb' }), async (req, res) => {
    try {
        const b = req.body || {};
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, data: await A.verificarPublico(db, { codigo: b.codigo, sha256: b.sha256 }) });
    } catch (e) {
        if (e instanceof A.ErroAssinatura) return res.status(e.status).json({ success: false, error: e.message });
        console.error('[verificar]', e);
        res.status(500).json({ success: false, error: 'Não foi possível conferir agora. Tente de novo em instantes.' });
    }
});

module.exports = router;
