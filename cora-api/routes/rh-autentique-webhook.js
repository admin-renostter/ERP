/**
 * Webhook da Autentique para os contratos do RH (Fase 3b).
 * Montado em /api/webhooks/autentique ANTES dos webhooks antigos: documento que não é
 * de um contrato do RH segue para eles (next()).
 *
 * Assinatura: HMAC-SHA256 hex do corpo bruto com AUTENTIQUE_WEBHOOK_SECRET no cabeçalho
 * x-autentique-signature (aceita prefixo "sha256="). Formatos aceitos:
 *   novo:   { event: { type: 'document.finished' | 'signature.accepted' | 'signature.rejected' | …, data: { object } } }
 *   antigo: { event: 'document.signed' | 'signed' | 'refused', document: { id } } ou cabeçalho x-autentique-event
 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db/provedor');
const Contratos = require('../services/rh/contratos');
const IntegDados = require('../services/rh/integracaoDados');
const Config = require('../config');

const router = express.Router();

function assinaturaValida(raw, header) {
    const segredo = Config.bruto('AUTENTIQUE_WEBHOOK_SECRET');
    if (!segredo) return !Config.emProducao();
    const recebida = String(header || '').replace(/^sha256=/, '').trim();
    const esperada = crypto.createHmac('sha256', segredo).update(raw).digest('hex');
    const a = Buffer.from(esperada, 'hex');
    const b = Buffer.from(/^[0-9a-f]+$/i.test(recebida) ? recebida : '', 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function lerEvento(req) {
    const body = req.body || {};
    const novo = body.event && typeof body.event === 'object';
    const tipo = String(novo ? body.event.type : (req.headers['x-autentique-event'] || body.event || body.type || '')).toLowerCase();
    // formato atual da Autentique: event.data É o objeto (com data.object = "signature"/"document", uma string);
    // aceita também data.object como objeto aninhado e o formato antigo
    const d = novo ? (body.event.data || {}) : null;
    const obj = novo ? ((d.object && typeof d.object === 'object') ? d.object : d) : (body.document || body.data || body);
    const candidatos = [obj.document && obj.document.id, typeof obj.document === 'string' ? obj.document : null, obj.document_id, obj.id]
        .filter((x) => x != null && x !== '').map(String);
    const urlAssinado = obj.files && typeof obj.files.signed === 'string' ? obj.files.signed : null;
    return { tipo, candidatos, urlAssinado };
}

const ASSINADO = ['document.finished', 'document.signed', 'signed'];
const RECUSADO = ['signature.rejected', 'document.refused', 'document.rejected', 'refused', 'rejected'];

router.post('/', async (req, res, next) => {
    try {
        const { tipo, candidatos, urlAssinado } = lerEvento(req);
        let contrato = null;
        for (const id of candidatos) {
            contrato = await IntegDados.contratoPorAutentiqueId(db, id);
            if (contrato) break;
        }
        if (!contrato) {
            if (/^(signature|document)\./.test(tipo)) console.log(`[rh] webhook Autentique ${tipo} sem contrato do RH (ids: ${candidatos.join(', ') || 'nenhum'})`);
            return next(); // não é do RH: fluxo antigo (contratos_gerados / ContractAutomation)
        }
        console.log(`[rh] webhook Autentique ${tipo} → contrato ${contrato.id}`);
        const raw = req.rawBody != null ? req.rawBody : JSON.stringify(req.body || {});
        if (!assinaturaValida(raw, req.headers['x-autentique-signature'] || req.headers['x-signature'])) {
            return res.status(401).json({ success: false, error: 'Assinatura inválida', code: 'INVALID_SIGNATURE' });
        }
        let r = { resultado: 'ignorado' };
        if (ASSINADO.includes(tipo)) {
            r = await Contratos.concluirAssinatura(db, { contrato, urlAssinado });
        } else if (tipo === 'signature.accepted') {
            // última assinatura aceita = documento concluído (caso o "finished" não venha)
            r = await Contratos.verificarNaAutentique(db, { contrato });
        } else if (RECUSADO.includes(tipo)) {
            r = await Contratos.desfazer(db, { contrato, situacao: 'recusado' });
        }
        res.json({ success: true, contrato: contrato.id, ...r });
    } catch (e) {
        console.error('[rh] webhook Autentique:', e.message);
        // 500 faz a Autentique tentar de novo (o processamento é idempotente)
        res.status(500).json({ success: false, error: 'Falha ao processar; será reenviado.' });
    }
});

module.exports = router;
module.exports._lerEvento = lerEvento;
module.exports._assinaturaValida = assinaturaValida;
