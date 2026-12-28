/**
 * Webhook do CRM comercial (DeskcommCRM): negócio ganho → cliente no ERP.
 * Montado em /api/webhooks/crm, sem JWT (CUSTOM_AUTH_PATHS): a autenticação é a assinatura
 * HMAC do CRM (CRM_WEBHOOK_SECRET), com janela de 5 minutos e deduplicação por X-Webhook-Delivery.
 * Detalhes: services/crm/vendaGanha.js e docs/CRM-INTEGRACAO.md.
 */
const express = require('express');
const db = require('../db/provedor');
const Venda = require('../services/crm/vendaGanha');
const Config = require('../config');

const router = express.Router();

router.post('/', async (req, res) => {
    const segredo = Config.texto('CRM_WEBHOOK_SECRET');
    if (!segredo) return res.status(503).json({ success: false, error: 'Integração com o CRM não configurada (CRM_WEBHOOK_SECRET).' });
    const corpoCru = req.rawBody != null ? req.rawBody : '';
    const motivo = Venda.verificarAssinatura({ segredo, cabecalhos: req.headers, corpoCru });
    if (motivo) {
        console.warn('[crm] webhook recusado:', motivo);
        return res.status(401).json({ success: false, error: 'Assinatura do CRM recusada.' });
    }
    const deliveryId = String(req.headers['x-webhook-delivery']).slice(0, 100);
    const corpo = req.body && typeof req.body === 'object' ? req.body : {};
    // o id da entrega também vem no corpo assinado: os dois precisam bater
    if (corpo.delivery_id && String(corpo.delivery_id) !== deliveryId) {
        return res.status(400).json({ success: false, error: 'delivery_id do corpo diferente do cabeçalho.' });
    }
    try {
        const r = await Venda.processarEntrega(db, { corpo, deliveryId, tenantId: Config.texto('CRM_WEBHOOK_TENANT') });
        if (r.resultado !== 'duplicado' && r.resultado !== 'ignorado') console.log(`[crm] ${corpo.event} → cliente ${r.resultado} (${r.cliente_id})`);
        res.json({ success: true, ...r });
    } catch (e) {
        if (e.status === 422) return res.status(422).json({ success: false, error: e.message });
        console.error('[crm] webhook falhou:', e && e.stack || e);
        res.status(500).json({ success: false, error: 'Erro ao registrar a venda no ERP.' });
    }
});

module.exports = router;
