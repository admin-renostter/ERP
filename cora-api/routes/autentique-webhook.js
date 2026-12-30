/**
 * Webhook — Autentique
 *
 * Sprint 21 — Recebe notificações de mudança de status dos documentos
 * (document_signed, document_rejected, document_canceled)
 *
 * Endpoint: POST /api/webhooks/autentique
 *
 * Autenticação: HMAC-SHA256 do corpo bruto no cabeçalho X-Autentique-Signature, com
 * AUTENTIQUE_WEBHOOK_SECRET (regra única em services/autentiqueAssinatura.js, a mesma dos
 * outros webhooks da Autentique). Sem segredo configurado, só passa fora de produção.
 */

const express = require('express');
const router = express.Router();
const db = require('../db/provedor');
const ContratosGerados = require('../services/contratosGeradosDados');
const Auditoria = require('../services/auditoria');
const AssinaturaAut = require('../services/autentiqueAssinatura');

/**
 * Mapeia evento do Autentique → status interno
 */
function mapEventToStatus(event, payload) {
    const e = (event || '').toLowerCase();
    if (e.includes('signed') || e === 'document_signed') return 'assinado';
    if (e.includes('rejected') || e === 'document_rejected') return 'rejeitado';
    if (e.includes('canceled') || e.includes('cancelled') || e === 'document_canceled') return 'cancelado';
    if (e.includes('created') || e.includes('sent') || e === 'document_created') return 'enviado';
    return null;
}

// guarda o corpo bruto (a assinatura vale sobre os bytes recebidos, não sobre o JSON reserializado)
const jsonComCorpoBruto = express.json({
    limit: '1mb',
    verify: (req, res, buf) => { if (req.rawBody == null) req.rawBody = buf.toString('utf8'); },
});

router.post('/', jsonComCorpoBruto, async (req, res) => {
    try {
        // 1. Validar a assinatura (obrigatória em produção)
        const verif = AssinaturaAut.verificar(AssinaturaAut.corpoBruto(req), AssinaturaAut.cabecalho(req));
        if (!verif.ok) {
            console.warn(`[Autentique:Webhook] Assinatura inválida: ${verif.erro}`);
            return res.status(401).json({ success: false, error: 'Invalid signature' });
        }

        // 2. Extrair dados
        const body = req.body || {};
        const event = body.event || body.type || body.action;
        const document = body.document || body.data || body;
        const documentId = document.id || document.document_id;
        const signerInfo = body.signer || null;

        if (!documentId) {
            console.warn('[Autentique:Webhook] Sem document.id no payload');
            return res.json({ success: true, message: 'no document id' });
        }

        // 3. Mapear status
        const newStatus = mapEventToStatus(event, body);
        if (!newStatus) {
            console.log(`[Autentique:Webhook] Evento ignorado: ${event}`);
            return res.json({ success: true, message: 'event ignored', event });
        }

        // 4. Atualizar contrato_gerado
        const result = await ContratosGerados.atualizarStatusPeloDocumentoAutentique(db, { documentoId: documentId, status: newStatus });

        if (result.changes > 0) {
            console.log(`[Autentique:Webhook] ${event} → ${newStatus} (doc ${documentId})`);

            // Audit log
            await Auditoria.registrar(db, {
                usuarioId: 'system',
                acao: newStatus,
                entidade: 'autentique_webhook',
                entidadeId: String(documentId),
                detalhes: { event, signer: signerInfo?.email, document_name: document.name },
                ip: req.ip,
            });
        } else {
            console.log(`[Autentique:Webhook] Nenhum contrato_gerado encontrado para doc ${documentId}`);
        }

        res.json({ success: true, processed: result.changes, status: newStatus });
    } catch (e) {
        console.error('[Autentique:Webhook] Erro:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

/**
 * GET /api/webhooks/autentique/health
 * Healthcheck do webhook
 */
router.get('/health', (req, res) => {
    res.json({
        success: true,
        mode: AssinaturaAut.temSegredo() ? 'live' : 'dev (sem secret — não use em produção)',
        events_supported: ['document_signed', 'document_rejected', 'document_canceled', 'document_created'],
    });
});

module.exports = router;
