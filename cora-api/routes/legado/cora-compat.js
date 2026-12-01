/**
 * Endpoints antigos /api/cora/* (aliases das cobranças) e webhook da Cora.
 * Rotas antigas que ficavam no meio do server.js — movidas sem mudança de comportamento (Onda 3).
 * O código abaixo é o mesmo de antes; só recebe do server.js os objetos compartilhados.
 */

module.exports = function registrar(app, { requireRole, dbAll, verifyWebhookSignature, getGateway, manager }) {

// ═══════════════════════════════════════════
// COMPAT: Endpoints antigos (/api/cora/*)
// Mantidos para compatibilidade com frontend existente
// ═══════════════════════════════════════════

app.post('/api/cora/boleto', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { contractId, clientId, value, dueDate, services, customerPayload } = req.body;
        if (!contractId || !clientId || !value || !dueDate) {
            return res.status(400).json({ success: false, error: 'Campos obrigatórios: contractId, clientId, value, dueDate' });
        }
        const result = await manager.emitirCobranca({ contractId, clientId, value, dueDate, services, customerPayload });
        // Mapear resposta para formato antigo
        res.json({
            success: true,
            duplicate: result.duplicate || false,
            chargeId: result.chargeId,
            barcode: result.barcode,
            pdf: result.pdfUrl,
            pixQrCode: result.pixQrCode,
            boletoId: result.cobrancaId
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message || 'Erro na emissão' });
    }
});

app.get('/api/cora/extrato', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 0;
        const size = parseInt(req.query.size) || 50;
        const data = await manager.getExtrato(undefined, { page, size });
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message,
            code: error.code || 'INTERNAL_ERROR',
            errors: error.errors || []
        });
    }
});

app.post('/api/cora/notificacoes', requireRole('admin', 'superadmin', 'financeiro', 'tech'), async (req, res) => {
    try {
        const { invoiceId, send_sms, send_whatsapp, send_email } = req.body;
        if (!invoiceId) return res.status(400).json({ success: false, error: 'invoiceId obrigatório' });
        const gw = await getGateway('cora');
        const result = await gw.updateNotifications(invoiceId, {
            sms: send_sms, whatsapp: send_whatsapp, email: send_email
        });
        res.json({ success: true, data: result });
    } catch (error) { res.status(500).json({ success: false, error: error.message }); }
});

app.get('/api/cora/notificacoes/:invoiceId', requireRole('admin', 'superadmin', 'financeiro', 'tech'), async (req, res) => {
    try {
        const gw = await getGateway('cora');
        const data = await gw.getNotificationStatus(req.params.invoiceId);
        res.json({ success: true, data });
    } catch (error) { res.status(500).json({ success: false, error: error.message }); }
});

// Rota canônica de Webhook exigida no Prompt Padrão de Integração Cora
app.post('/api/webhooks/cora', verifyWebhookSignature(), async (req, res) => {
    try {
        const gw = await getGateway('cora');
        const result = await manager.processarWebhook(gw, req.body);
        res.status(200).json(result);
    } catch (error) {
        // A Cora pede que Webhooks sempre retornem 200 para evitar retries desnecessários em erros internos não tratáveis
        console.error('[Cora Webhook] Erro crítico ao processar:', error.message);
        res.status(200).json({ received: true, error: error.message });
    }
});

app.post('/api/cora/webhook/receber', verifyWebhookSignature(), async (req, res) => {
    try {
        const gw = await getGateway('cora');
        const result = await manager.processarWebhook(gw, req.body);
        res.status(200).json(result);
    } catch (error) {
        res.status(200).json({ received: true });
    }
});

app.get('/api/cora/sync', requireRole('admin', 'superadmin', 'financeiro', 'tech'), async (req, res) => {
    try {
        const rows = await dbAll(
            `SELECT id as cobranca_id, contract_id, client_id, gateway_charge_id as charge_id, 
                    gateway_invoice_id as invoice_id, status as cora_status, barcode, pdf_url, pix_qrcode, 
                    valor as value, data_vencimento as due_date, updated_at 
             FROM cobrancas ORDER BY updated_at DESC`
        );
        res.json({ success: true, data: rows });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message,
            code: error.code || 'INTERNAL_ERROR',
            errors: error.errors || []
        });
    }
});

app.get('/api/cora/boletos', requireRole('admin', 'superadmin', 'financeiro', 'tech'), async (req, res) => {
    try {
        const { contractId, status } = req.query;
        const page = parseInt(req.query.page) || 0;
        const size = parseInt(req.query.size) || 50;
        const data = await manager.listarCobrancas({ clientId: contractId, status, page, size });
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message,
            code: error.code || 'INTERNAL_ERROR',
            errors: error.errors || []
        });
    }
});

app.post('/api/cora/recorrencia', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { contractId, clientId, value, frequency, nextDueDate, customerPayload, services } = req.body;
        if (!contractId || !clientId || !value || !nextDueDate) {
            return res.status(400).json({ success: false, error: 'Campos obrigatórios: contractId, clientId, value, nextDueDate' });
        }
        const result = await manager.criarRecorrencia({ contractId, clientId, value, frequency, nextDueDate, customerPayload, services });
        res.json(result);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message,
            code: error.code || 'INTERNAL_ERROR',
            errors: error.errors || []
        });
    }
});

app.get('/api/cora/recorrencia', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const data = await manager.listarRecorrencias();
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message,
            code: error.code || 'INTERNAL_ERROR',
            errors: error.errors || []
        });
    }
});

app.delete('/api/cora/recorrencia/:contractId', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const result = await manager.desativarRecorrencia(req.params.contractId);
        res.json(result);
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message,
            code: error.code || 'INTERNAL_ERROR',
            errors: error.errors || []
        });
    }
});

app.get('/api/cora/logs', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const data = await manager.getLogs({ limit: parseInt(req.query.limit) || 50 });
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

};
