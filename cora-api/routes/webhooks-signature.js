/**
 * Webhook — Autentique
 *
 * Sprint 8 — Recebe notificações da Autentique
 *
 * POST /api/webhooks/autentique
 * Headers:
 *   X-Autentique-Signature: HMAC-SHA256 do body
 *   X-Autentique-Event: signed | refused | expired
 *
 * Eventos:
 *   - document.signed    → todos assinaram
 *   - document.refused   → alguém recusou
 *   - document.expired   → envelope expirou
 *
 * Configurar no painel da Autentique:
 *   Painel → API → Webhooks → URL: https://api.renostter.com/api/webhooks/autentique
 *   Eventos: document.signed, document.refused, document.expired
 *   Secret: AUTENTIQUE_WEBHOOK_SECRET (no .env)
 *
 * IMPORTANTE: este webhook NÃO é público — usa HMAC igual ao webhook da Cora.
 */

const express = require('express');
const router = express.Router();

const ContractAutomation = require('../services/ContractAutomation');
const Webhooks = require('../services/webhooksRecebidos');
const db = require('../db/provedor');
const AssinaturaAut = require('../services/autentiqueAssinatura');

/**
 * Verifica a assinatura HMAC do webhook.
 */
function verifyAutentiqueSignature(rawBody, signature) {
    const r = AssinaturaAut.verificar(rawBody, signature);
    if (!r.ok) return { ok: false, error: r.erro };
    return r.dev ? { ok: true, dev: true } : { ok: true };
}

/**
 * POST /api/webhooks/autentique
 */
router.post('/autentique', async (req, res) => {
    const rawBody = req.rawBody || JSON.stringify(req.body);
    const sigHeader = req.headers['x-autentique-signature'] || req.headers['x-signature'];
    const event = req.headers['x-autentique-event'] || req.body?.event || 'unknown';

    // 1. Verifica assinatura
    const verify = verifyAutentiqueSignature(rawBody, sigHeader);
    if (!verify.ok) {
        return res.status(401).json({ success: false, error: verify.error, code: 'INVALID_SIGNATURE' });
    }

    // 2. Log do webhook
    try {
        await Webhooks.registrarAutentique(db, event, rawBody);
    } catch (_) {}

    // 3. Processa evento
    const envelopeId = req.body?.document?.id || req.body?.id || req.body?.envelope_id;
    if (!envelopeId) {
        return res.status(400).json({ success: false, error: 'envelope_id ausente no payload', code: 'MISSING_ENVELOPE' });
    }

    try {
        if (event === 'document.signed' || event === 'signed') {
            const result = await ContractAutomation.processWebhook(envelopeId, req.body);
            return res.json(result);
        } else if (event === 'document.refused' || event === 'refused') {
            await ContractAutomation.audit(envelopeId, 'CONTRACT_REFUSED', { payload: req.body });
            return res.json({ success: true, status: 'REFUSED' });
        } else if (event === 'document.expired' || event === 'expired') {
            await ContractAutomation.audit(envelopeId, 'CONTRACT_EXPIRED', { payload: req.body });
            return res.json({ success: true, status: 'EXPIRED' });
        } else {
            // Evento desconhecido — loga mas responde OK
            return res.json({ success: true, status: 'IGNORED', event });
        }
    } catch (e) {
        console.error('[Webhook Autentique] Erro:', e.message);
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
