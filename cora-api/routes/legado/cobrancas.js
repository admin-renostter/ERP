/**
 * Cobranças, faturas, extrato, recorrência, bancos (BACEN) e configurações de gateway.
 * Rotas antigas que ficavam no meio do server.js — movidas sem mudança de comportamento (Onda 3).
 * O código abaixo é o mesmo de antes; só recebe do server.js os objetos compartilhados.
 */
const RAIZ = require('path').join(__dirname, '..', '..'); // pasta cora-api (era o __dirname do server.js)
const Config = require('../../config');

module.exports = function registrar(app, { path, requireRole, dbAll, dbGet, dbRun, encrypt, decrypt, syncBanks, verifyWebhookSignature, getGateway, limparCacheGateways, manager, CoraGateway, ItauGateway, AsaasGateway }) {

// ═══════════════════════════════════════════
// ENDPOINTS NOVOS (/api/cobrancas/*)
// ═══════════════════════════════════════════

// ── Health ──
// (Movido para routes/health.js — Sprint 4. Suporta /health, /health/live, /health/ready)

// ═══════════════════════════════════════════
// MÓDULO DE FATURAS (Fase 7)
// ═══════════════════════════════════════════

// SECURITY HARDENING 2 — V02: rotas financeiras restritas a admin/financeiro/superadmin
app.post('/api/faturas', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { chamadoId, clienteId, itens, userId } = req.body;
        if (!chamadoId || !clienteId || !itens || !itens.length) {
            return res.status(400).json({ success: false, error: 'Dados incompletos para gerar fatura' });
        }
        const result = await manager.criarFatura({ chamadoId, clienteId, itens, emitidoPor: userId }, req.auditInfo);
        res.json(result);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/faturas', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { clienteId, status, page, size } = req.query;
        const pSize = parseInt(size) || 50;
        const pPage = parseInt(page) || 0;
        const data = await manager.listarFaturas({ clienteId, status, limit: pSize, offset: pPage * pSize });
        res.json({ success: true, data, page: pPage, size: pSize });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/faturas/:id', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const fat = await manager.buscarFatura(req.params.id);
        if (!fat) return res.status(404).json({ success: false, error: 'Fatura não encontrada' });
        res.json({ success: true, data: fat });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.patch('/api/faturas/:id/aprovar', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { userId } = req.body;
        const gw = await getGateway('cora');
        const result = await manager.aprovarFatura(gw, req.params.id, userId, req.auditInfo);
        res.json(result);
    } catch (error) {
        res.status(error.status || 500).json({ success: false, error: error.message });
    }
});

app.patch('/api/faturas/:id/reprovar', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { justificativa, userId } = req.body;
        if (!justificativa) return res.status(400).json({ success: false, error: 'Justificativa é obrigatória para reprovar' });
        const result = await manager.reprovarFatura(req.params.id, justificativa, userId);
        res.json(result);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ── Emitir Cobrança ──
// SECURITY HARDENING 2 — V02: emissão restrita a admin/financeiro/superadmin
app.post('/api/cobrancas/emitir', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { provider = 'cora' } = req.body;
        const gw = await getGateway(provider);
        const corpo = { ...req.body };
        if (gw.providerName === 'asaas' && corpo.clientId) {
            try { corpo.customerPayload = await require('../../services/contratos/cobranca').clienteParaCobranca(require('../../database'), corpo.clientId); } catch (_) { /* usa o que veio da tela */ }
        }
        const result = await manager.emitirCobranca(gw, corpo, req.auditInfo);
        res.json(result);
    } catch (error) {
        // Requisito 5: Retornar erro estruturado para o CRM
        const status = error.status || 500;
        res.status(status).json({
            success: false,
            error: error.message,
            code: error.code || 'INTERNAL_ERROR',
            errors: error.errors || []
        });
    }
});

// ── Listar Cobranças (Requisito 4: page/size) ──
// SECURITY HARDENING 2 — V02: listagem restrita (admin/financeiro/tech)
app.get('/api/cobrancas', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { clientId, status, page, size, limit, offset } = req.query;
        
        // Conversão Page/Size -> Limit/Offset
        const pSize = parseInt(size) || parseInt(limit) || 50;
        const pPage = parseInt(page) || 0;
        const pOffset = offset !== undefined ? parseInt(offset) : (pPage * pSize);

        const data = await manager.listarCobrancas({ 
            clientId, 
            status, 
            limit: pSize, 
            offset: pOffset 
        });
        res.json({ success: true, data, page: pPage, size: pSize });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ── Estatísticas para Gráficos ──
// SECURITY HARDENING 2 — V02
app.get('/api/cobrancas/stats', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        // Volume por mês (últimos 6 meses)
        const volumeMensal = await dbAll(`
            SELECT strftime('%Y-%m', data_vencimento) as mes, 
                   SUM(valor) as total,
                   COUNT(*) as qtd
            FROM cobrancas 
            WHERE data_vencimento >= date('now', '-6 months')
            GROUP BY mes ORDER BY mes ASC
        `);

        // Distribuição por Status
        const statusDist = await dbAll(`
            SELECT status, COUNT(*) as qtd, SUM(valor) as total
            FROM cobrancas GROUP BY status
        `);

        // Volume por Provedor
        const providerDist = await dbAll(`
            SELECT gateway_provider, COUNT(*) as qtd, SUM(valor) as total
            FROM cobrancas GROUP BY gateway_provider
        `);

        res.json({ success: true, data: { volumeMensal, statusDist, providerDist } });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ── Relatórios ──
// SECURITY HARDENING 2 — V02
app.get('/api/cobrancas/aging', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const report = await manager.getAgingReport();
        res.json({ success: true, data: report });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.get('/api/cobrancas/summary', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const summary = await manager.getExecutiveSummary();
        res.json({ success: true, data: summary });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get('/api/cobrancas/kpis', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const kpis = await manager.getKPIs();
        res.json({ success: true, data: kpis });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/cobrancas/:id/reprint', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const cobranca = await manager.getCobranca(req.params.id);
        if (!cobranca) return res.status(404).json({ success: false, error: 'Cobrança não encontrada' });
        res.json({ success: true, data: { 
            pdf_url: cobranca.pdf_url, 
            linha_digitavel: cobranca.linha_digitavel,
            status: cobranca.status 
        } });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ── Cancelar ──
// SECURITY HARDENING 2 — V02
app.delete('/api/cobrancas/:id', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        const { id } = req.params;
        const { userId } = req.body;
        const cob = await manager.buscarCobranca(id);
        if (!cob) return res.json({ success: false, error: 'Não encontrado' });
        
        const gw = await getGateway(cob.gateway_provider || 'cora');
        const result = await manager.cancelarCobranca(gw, id, userId, req.auditInfo);
        res.json(result);
    } catch (e) { res.json({ success: false, error: e.message }); }
});

// ── Extrato ──
// SECURITY HARDENING 2 — V02
app.get('/api/cobrancas/extrato', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { provider = 'cora' } = req.query;
        const gw = await getGateway(provider);
        const data = await manager.getExtrato(gw);
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ── Banking (Cora) — Saldo e Dados da Conta ──
// GET /api/cora/balance → Saldo em conta (third-party/account/balance)
// SECURITY HARDENING 2 — V02: dados bancários restritos a admin/financeiro
app.get('/api/cora/balance', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { provider = 'cora' } = req.query;
        const gw = await getGateway(provider);
        const data = await gw.getBalance();
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// GET /api/cora/account → Dados da conta (third-party/account/)
app.get('/api/cora/account', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { provider = 'cora' } = req.query;
        const gw = await getGateway(provider);
        const data = await gw.getAccountInfo();
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// GET /api/cora/statement → Extrato com filtros (bank-statement/statement)
app.get('/api/cora/statement', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { provider = 'cora', start_date, end_date, page, size } = req.query;
        const gw = await getGateway(provider);
        const data = await gw.getStatement({
            startDate: start_date,
            endDate: end_date,
            page: parseInt(page) || 0,
            size: parseInt(size) || 50
        });
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ── Notificações ──
// SECURITY HARDENING 2 — V02
app.post('/api/cobrancas/notificacoes', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { invoiceId, cobrancaId, send_sms, send_whatsapp, send_email, provider } = req.body;
        const id = cobrancaId || invoiceId;
        if (!id) return res.status(400).json({ success: false, error: 'invoiceId ou cobrancaId obrigatório' });

        const gw = await getGateway(provider || 'cora');
        const result = await manager.ativarNotificacoes(gw, id, {
            sms: send_sms !== undefined ? send_sms : true,
            whatsapp: send_whatsapp !== undefined ? send_whatsapp : true,
            email: send_email !== undefined ? send_email : true
        });
        res.json(result);
    } catch (error) { res.status(500).json({ success: false, error: error.message }); }
});

app.get('/api/cobrancas/notificacoes/:id', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { provider = 'cora' } = req.query;
        const gw = await getGateway(provider);
        const data = await manager.statusNotificacoes(gw, req.params.id);
        res.json({ success: true, data });
    } catch (error) { res.status(500).json({ success: false, error: error.message }); }
});

// ── Webhook ──
// Hotfix Camada 1 (C9): exige assinatura HMAC válida em produção.
// Em dev, comportamento controlado por WEBHOOK_SIGNATURE_BYPASS=true (uso de testes E2E).
app.post('/api/cobrancas/webhook', verifyWebhookSignature(), async (req, res) => {
    try {
        const { provider = 'cora' } = req.query; // Webhook URL deve incluir ?provider=itau etc
        const gw = await getGateway(provider);
        const result = await manager.processarWebhook(gw, req.body);
        res.status(200).json(result);
    } catch (error) {
        console.error('[Webhook] Erro:', error.message);
        res.status(200).json({ received: true, error: error.message });
    }
});

// ── Sync (frontend) ──
// SECURITY HARDENING 2 — V02
app.get('/api/cobrancas/sync', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        // [PERF] Sync paginado — antes retornava TODAS as cobranças num único payload
        // (degrada para 50ms+ com 1000 cobranças e trava memória do navegador).
        // Agora aceita ?limit (default 100, max 500) e ?since (updated_at ISO).
        const limit = Math.min(parseInt(req.query.limit) || 100, 500);
        const since = req.query.since || null;
        const params = [];
        let where = '';
        if (since) { where = 'WHERE updated_at > ?'; params.push(since); }
        params.push(limit);
        const rows = await dbAll(
            `SELECT id as cobranca_id, contract_id, client_id, gateway_charge_id, gateway_invoice_id,
                    status, barcode, linha_digitavel, pix_qrcode, pdf_url, valor, data_vencimento,
                    data_pagamento, mock, updated_at
             FROM cobrancas ${where}
             ORDER BY updated_at DESC LIMIT ?`,
            params
        );
        res.json({ success: true, data: rows, count: rows.length, hasMore: rows.length === limit });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ── Recorrência ──
// SECURITY HARDENING 2 — V02
app.post('/api/cobrancas/recorrencia', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { contractId, clientId, value, frequency, nextDueDate, customerPayload, services, provider = 'cora' } = req.body;
        if (!contractId || !clientId || !value || !nextDueDate) {
            return res.status(400).json({ success: false, error: 'Campos obrigatórios: contractId, clientId, value, nextDueDate' });
        }
        const gw = await getGateway(provider);
        const result = await manager.criarRecorrencia(gw, { contractId, clientId, value, frequency, nextDueDate, customerPayload, services });
        res.json(result);
    } catch (error) { res.status(500).json({ success: false, error: error.message }); }
});

app.get('/api/cobrancas/recorrencia', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const data = await manager.listarRecorrencias();
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.delete('/api/cobrancas/recorrencia/:contractId', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const result = await manager.desativarRecorrencia(req.params.contractId);
        res.json(result);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ── Email Manual ──
// SECURITY HARDENING 2 — V02
app.post('/api/cobrancas/email', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { cobrancaId, email } = req.body;
        if (!cobrancaId || !email) return res.status(400).json({ success: false, error: 'cobrancaId e email obrigatórios' });
        const result = await manager.enviarEmailCobranca(cobrancaId, email);
        res.json(result);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/cobrancas/webhooks', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const data = await dbAll('SELECT * FROM webhooks_recebidos ORDER BY received_at DESC LIMIT 50');
        res.json({ success: true, data });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ── NOVO: Módulo de Bancos Brasileiros (Referência BACEN) ──

// Autocomplete de Bancos de Referência
// SECURITY HARDENING 2 — V02
app.get('/api/bancos/referencia', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    const q = req.query.q || '';
    try {
        const rows = await dbAll(`
            SELECT * FROM bancos_referencia 
            WHERE nome_reduzido LIKE ? OR codigo_comp LIKE ? OR ispb LIKE ?
            LIMIT 20
        `, [`%${q}%`, `%${q}%`, `%${q}%`]);
        res.json({ success: true, data: rows });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Sincronizar Bancos de Referência (Manual)
// SECURITY HARDENING 2 — V02
app.post('/api/bancos/referencia/sync', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const result = await syncBanks();
        res.json(result);
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Listar Bancos Cadastrados
// SECURITY HARDENING 2 — V02: configs bancárias sensíveis
app.get('/api/bancos/cadastrados', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const rows = await dbAll(`
            SELECT b.*, r.nome_reduzido as banco_nome_ref, r.codigo_comp as ref_comp
            FROM bancos_cadastrados b
            LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id
            ORDER BY b.is_primary DESC, b.created_at DESC
        `);
        // Segredos nunca voltam para o navegador (nem criptografados): a tela so precisa saber se existem.
        const seguros = rows.map(({ client_secret_encrypted, webhook_secret_encrypted, ...b }) => ({
            ...b, tem_client_secret: !!client_secret_encrypted, tem_webhook_secret: !!webhook_secret_encrypted,
        }));
        res.json({ success: true, data: seguros });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Salvar/Editar Banco Cadastrado
// SECURITY HARDENING 2 — V02: alteração de config bancária é admin-only
app.post('/api/bancos/cadastrados', requireRole('admin', 'superadmin'), async (req, res) => {
    const { 
        id, banco_referencia_id, nome_exibicao, ambiente, base_url, 
        client_id, client_secret, cert_path, key_path, 
        webhook_url, webhook_secret, is_primary, ativo 
    } = req.body;

    if (!id && !String(nome_exibicao || '').trim()) return res.status(400).json({ success: false, error: 'Informe o nome do banco (nome_exibicao).' });
    try {
        const secretEnc = client_secret ? encrypt(client_secret) : null;
        const webSecretEnc = webhook_secret ? encrypt(webhook_secret) : null;

        if (id) {
            // Update
            await dbRun(`
                UPDATE bancos_cadastrados SET
                    banco_referencia_id = ?, nome_exibicao = ?, ambiente = ?, base_url = ?,
                    client_id = ?, cert_path = ?, key_path = ?, webhook_url = ?, 
                    ativo = ?, updated_at = CURRENT_TIMESTAMP
                    ${client_secret ? ', client_secret_encrypted = ?' : ''}
                    ${webhook_secret ? ', webhook_secret_encrypted = ?' : ''}
                WHERE id = ?
            `, [
                banco_referencia_id, nome_exibicao, ambiente, base_url, 
                client_id, cert_path, key_path, webhook_url, ativo,
                ...(client_secret ? [secretEnc] : []),
                ...(webhook_secret ? [webSecretEnc] : []),
                id
            ]);
            
            if (is_primary == 1) await setPrimaryBank(id);
            limparCacheGateways();
            res.json({ success: true, message: 'Banco atualizado' });
        } else {
            // Insert
            const result = await dbRun(`
                INSERT INTO bancos_cadastrados (
                    banco_referencia_id, nome_exibicao, ambiente, base_url,
                    client_id, client_secret_encrypted, cert_path, key_path,
                    webhook_url, webhook_secret_encrypted, is_primary, ativo
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                banco_referencia_id, nome_exibicao, ambiente, base_url,
                client_id, secretEnc, cert_path, key_path,
                webhook_url, webSecretEnc, is_primary || 0, ativo ?? 1
            ]);
            
            if (is_primary == 1) await setPrimaryBank(result.lastID);
            limparCacheGateways();
            
            res.json({ success: true, id: result.lastID });
        }
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Definir como Principal
// SECURITY HARDENING 2 — V02
app.post('/api/bancos/cadastrados/:id/primario', requireRole('admin', 'superadmin'), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ success: false, error: 'Banco não encontrado' });
    try {
        await setPrimaryBank(req.params.id);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

async function setPrimaryBank(id) {
    await dbRun("UPDATE bancos_cadastrados SET is_primary = 0");
    await dbRun("UPDATE bancos_cadastrados SET is_primary = 1 WHERE id = ?", [id]);
}

app.delete('/api/bancos/cadastrados/:id', requireRole('admin', 'superadmin'), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ success: false, error: 'Banco não encontrado' });
    try {
        await dbRun("DELETE FROM bancos_cadastrados WHERE id = ?", [req.params.id]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Testar Conexão
// SECURITY HARDENING 2 — V02
app.post('/api/bancos/testar', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    const { provider, client_id, client_secret, certificate, key, ambiente } = req.body;
    try {
        let gw;
        const provLower = (provider || '').toLowerCase();
        
        if (provLower.includes('cora')) {
            gw = new CoraGateway({
                clientId: client_id,
                clientSecret: client_secret,
                certPath: certificate ? path.resolve(RAIZ, certificate) : path.resolve(RAIZ, 'certs/certificate.pem'),
                keyPath: key ? path.resolve(RAIZ, key) : path.resolve(RAIZ, 'certs/private-key.key'),
                isStage: ambiente === 'stage'
            });
        } else if (provLower.includes('asaas')) {
            let chave = client_secret;
            if (!chave) {
                const cfg = await require('../../services/pagamentos/gateways').configAsaas(require('../../database'));
                chave = cfg && cfg.client_secret_encrypted ? decrypt(cfg.client_secret_encrypted) : Config.bruto('ASAAS_API_KEY');
            }
            if (!chave) return res.status(400).json({ success: false, error: 'Informe a chave de API do Asaas (Integrações > Chave de API no painel do Asaas).' });
            const r = await new AsaasGateway({ apiKey: chave, ambiente: ambiente || 'sandbox' }).authenticate();
            return res.json({ success: true, message: `Conexão com o Asaas (${(ambiente || 'sandbox')}) OK: ${r.conta}` });
        } else if (provLower.includes('itau')) {
            const ItauGateway = require('../../gateways/ItauGateway');
            gw = new ItauGateway({
                clientId: client_id,
                clientSecret: client_secret,
                ambiente: ambiente
            });
        }

        if (!gw) return res.status(400).json({ success: false, error: 'Provedor não suportado para teste imediato' });

        const authRes = await gw.authenticate();
        // Garantir que pegamos a string do token independente do formato (Cora retorna string, Itau retorna objeto)
        const token = typeof authRes === 'string' ? authRes : (authRes.access_token || JSON.stringify(authRes));
        
        res.json({ 
            success: true, 
            message: 'Conexão estabelecida com sucesso!', 
            token_preview: token.substring(0, 15) + '...' 
        });
    } catch (e) {
        res.status(500).json({ success: false, error: `Falha na conexão: ${e.message}` });
    }
});

// ── Logs ──
// SECURITY HARDENING 2 — V02
app.get('/api/cobrancas/logs', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const data = await manager.getLogs({ limit: parseInt(req.query.limit) || 50 });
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

app.get('/api/cobrancas/auditoria', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const data = await manager.getAuditoria({ limit: parseInt(req.query.limit) || 50 });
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

// --- Configurações de Integração (Legado/Compatibilidade) ---
// SECURITY HARDENING 2 — V02
app.get('/api/configuracoes', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const rows = await dbAll(`
            SELECT b.*, r.nome_reduzido as provider_name 
            FROM bancos_cadastrados b
            LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id
        `);
        // Mapear para o formato que cobrancas.html espera
        const legacyData = rows.map(b => ({
            id: b.id,
            provider: b.nome_exibicao.toLowerCase().includes('cora') ? 'cora' : (b.nome_exibicao.toLowerCase().includes('itau') ? 'itau' : (b.nome_exibicao.toLowerCase().includes('asaas') ? 'asaas' : 'custom')),
            is_primary: b.is_primary,
            ambiente: b.ambiente,
            client_id_encrypted: b.client_id,
            ativo: b.ativo,
            nome_exibicao: b.nome_exibicao
        }));
        res.json({ success: true, data: legacyData });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post('/api/configuracoes', requireRole('admin', 'superadmin'), async (req, res) => {
    const { provider, ambiente, clientId, ativo, userId, userName } = req.body;
    if (!provider || typeof provider !== 'string') return res.status(400).json({ success: false, error: 'Informe o provedor (provider).' });
    try {
        // Tentar encontrar um banco cadastrado que corresponda ao provider
        const existing = await dbGet("SELECT id FROM bancos_cadastrados WHERE nome_exibicao LIKE ?", [`%${provider}%`]);
        
        if (existing) {
            await dbRun(`UPDATE bancos_cadastrados SET 
                ambiente = ?, client_id = ?, ativo = ?, 
                updated_at = CURRENT_TIMESTAMP WHERE id = ?`, 
                [ambiente, clientId, ativo, existing.id]);
        } else {
            // Se não existir, cria um básico (idealmente o usuário usa a tela /admin/bancos para controle total)
            await dbRun(`INSERT INTO bancos_cadastrados (nome_exibicao, ambiente, client_id, ativo) 
                VALUES (?, ?, ?, ?)`, [provider.toUpperCase(), ambiente, clientId, ativo]);
        }

        // Registrar auditoria
        // estrito: a falha da auditoria continua devolvendo erro, como antes da migracao.
        await require('../../services/auditoria').registrar({ dbRun }, {
            usuarioId: userId,
            usuarioNome: userName,
            acao: 'configurar',
            entidade: 'configuracao',
            entidadeId: provider,
            detalhes: { ambiente, ativo },
        }, { estrito: true });

        res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ── Detalhe de cobrança (DEVE ficar depois das rotas nomeadas) ──
// SECURITY HARDENING 2 — V02
app.get('/api/cobrancas/:id', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const cob = await manager.buscarCobranca(req.params.id);
        if (!cob) return res.status(404).json({ success: false, error: 'Cobrança não encontrada' });
        res.json({ success: true, data: cob });
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message,
            code: error.code || 'INTERNAL_ERROR',
            errors: error.errors || []
        });
    }
});

// ── Cobranças por contrato ──
// SECURITY HARDENING 2 — V02
app.get('/api/cobrancas/contrato/:cid', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const data = await manager.buscarPorContrato(req.params.cid);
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

};
