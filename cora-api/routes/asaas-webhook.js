/**
 * POST /api/webhooks/asaas — eventos de cobrança do Asaas.
 * No painel do Asaas (Integrações > Webhooks): URL https://erp.renostter.com/api/webhooks/asaas,
 * "Token de autenticação" igual ao "Segredo do webhook" cadastrado em Admin > Bancos (ou ASAAS_WEBHOOK_TOKEN no .env).
 * Responde 200 depois de gravar o evento; token errado → 401 (o Asaas tenta de novo e avisa por e-mail).
 */
const express = require('express');
const db = require('../db/provedor');
const Gateways = require('../services/pagamentos/gateways');
const Webhook = require('../services/pagamentos/asaasWebhook');

const router = express.Router();

router.post('/', async (req, res) => {
    try {
        const esperado = await Gateways.tokenWebhookAsaas(db);
        if (!esperado) {
            console.warn('[asaas] webhook recebido, mas o token não está configurado (Admin > Bancos > Segredo do webhook).');
            return res.status(503).json({ success: false, error: 'Webhook do Asaas não configurado.' });
        }
        if (!Webhook.tokenConfere(req.get('asaas-access-token'), esperado)) return res.status(401).json({ success: false, error: 'Token inválido.' });
        const r = await Webhook.processar(db, req.body || {});
        return res.json({ success: true, ...r });
    } catch (e) {
        console.error('[asaas] webhook falhou:', e.message);
        return res.status(500).json({ success: false, error: 'Erro ao processar o evento.' });
    }
});

module.exports = router;
