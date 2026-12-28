/**
 * Contratos, fase 3: webhook da Autentique para os contratos de clientes.
 * Montado em /api/webhooks/autentique DEPOIS do router do RH e ANTES dos webhooks antigos:
 * documento que não é de um contrato de cliente segue adiante (next()).
 * Mesmos formatos de evento e mesma verificação HMAC do router do RH.
 */
const express = require('express');
const db = require('../db/provedor');
const AssinaturaDados = require('../services/contratos/assinaturaDados');
const Rh = require('./rh-autentique-webhook');
const Assinatura = require('../services/contratos/assinatura');

const router = express.Router();

const ASSINADO = ['document.finished', 'document.signed', 'signed'];
const RECUSADO = ['signature.rejected', 'document.refused', 'document.rejected', 'refused', 'rejected'];

router.post('/', async (req, res, next) => {
    try {
        const { tipo, candidatos, urlAssinado } = Rh._lerEvento(req);
        let contrato = null;
        for (const id of candidatos) {
            contrato = await AssinaturaDados.contratoPorDocumentoAutentique(db, id);
            if (contrato) break;
        }
        if (!contrato) return next();
        console.log(`[contratos] webhook Autentique ${tipo} → contrato ${contrato.id}`);
        const raw = req.rawBody != null ? req.rawBody : JSON.stringify(req.body || {});
        if (!Rh._assinaturaValida(raw, req.headers['x-autentique-signature'] || req.headers['x-signature'])) {
            return res.status(401).json({ success: false, error: 'Assinatura inválida', code: 'INVALID_SIGNATURE' });
        }
        let r = { resultado: 'ignorado' };
        if (ASSINADO.includes(tipo)) r = await Assinatura.concluir(db, { contrato, urlAssinado });
        else if (tipo === 'signature.accepted') r = await Assinatura.verificarNaAutentique(db, { contrato });
        else if (RECUSADO.includes(tipo)) r = await Assinatura.recusado(db, { contrato });
        res.json({ success: true, contrato: contrato.id, ...r });
    } catch (e) {
        console.error('[contratos] webhook Autentique:', e.message);
        // 500 faz a Autentique tentar de novo (o processamento é idempotente)
        res.status(500).json({ success: false, error: 'Falha ao processar; será reenviado.' });
    }
});

module.exports = router;
