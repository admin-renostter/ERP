/**
 * Onda 3 — webhook do WhatsApp Cloud API (Meta): /api/webhooks/whatsapp
 *   GET  verificação: hub.mode=subscribe, hub.verify_token = WHATSAPP_VERIFY_TOKEN → devolve hub.challenge
 *   POST eventos: assinatura X-Hub-Signature-256 (HMAC-SHA256 do corpo com WHATSAPP_APP_SECRET);
 *        status das mensagens (enviado, entregue, lido, falhou) e pedidos de SAIR.
 */
const express = require('express');
const db = require('../db/provedor');
const Mensagens = require('../services/mensagens');
const Config = require('../config');

const router = express.Router();

router.get('/', (req, res) => {
    const ok = req.query['hub.mode'] === 'subscribe' && Config.bruto('WHATSAPP_VERIFY_TOKEN') && req.query['hub.verify_token'] === Config.bruto('WHATSAPP_VERIFY_TOKEN');
    if (!ok) return res.sendStatus(403);
    res.status(200).send(String(req.query['hub.challenge'] || ''));
});

router.post('/', async (req, res) => {
    if (!Mensagens.verificarAssinatura(req.rawBody, req.get('x-hub-signature-256'))) return res.sendStatus(401);
    try { await Mensagens.processarWebhook(db, req.body || {}); }
    catch (e) { console.error('[whatsapp] webhook:', e.message); }
    res.sendStatus(200); // a Meta reenvia se não receber 200
});

module.exports = router;
