/**
 * Webhook do Asaas (POST /api/webhooks/asaas).
 * - Autenticidade: cabeçalho asaas-access-token igual ao token cadastrado (Admin > Bancos > segredo do webhook ou ASAAS_WEBHOOK_TOKEN).
 * - Entrega "pelo menos uma vez": o id do evento é gravado em webhooks_recebidos.evento_id (único) e repetição é ignorada.
 * - Baixa: PAYMENT_CONFIRMED/RECEIVED → PAID (com forma usada e valor líquido); OVERDUE; DELETED/REFUNDED → CANCELLED;
 *   RESTORED → PENDING; UPDATED → novo valor/vencimento. Cobranças geradas pela assinatura (cartão recorrente) são criadas aqui.
 */
const crypto = require('crypto');
const AsaasGateway = require('../../gateways/AsaasGateway');
const Eventos = require('../eventos');

const parser = new AsaasGateway({ forceMock: true });
const iso = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);

function tokenConfere(recebido, esperado) {
    if (!recebido || !esperado) return false;
    const a = Buffer.from(String(recebido)), b = Buffer.from(String(esperado));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function acharCobranca(db, ev) {
    return db.dbGet(`SELECT * FROM cobrancas WHERE gateway_provider = 'asaas' AND (gateway_invoice_id = ? OR gateway_charge_id = ? OR gateway_charge_id = ?) ORDER BY created_at LIMIT 1`,
        [ev.paymentId, ev.paymentId, ev.chargeId]);
}

/** Cobrança nascida no Asaas (assinatura de cartão): registra no ERP ligada ao contrato. */
async function registrarCobrancaDaAssinatura(db, raw, { avisarCliente = false } = {}) {
    const p = raw.payment || {};
    if (!p.id) return null;
    const ja = await db.dbGet(`SELECT * FROM cobrancas WHERE gateway_provider = 'asaas' AND gateway_invoice_id = ?`, [p.id]);
    if (ja) return ja;
    let contrato = p.subscription ? await db.dbGet('SELECT * FROM contratos WHERE cobranca_assinatura_id = ?', [p.subscription]) : null;
    if (!contrato && p.externalReference) contrato = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [p.externalReference]);
    if (!contrato) return null;
    const id = 'cob_' + crypto.randomUUID().split('-')[0];
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, gateway_provider, gateway_charge_id, gateway_invoice_id, valor, data_vencimento, status,
            pdf_url, link_pagamento, forma_pagamento, parcelas, idempotency_key, emitido_por, observacoes, mock, tenant_id)
        VALUES (?, ?, ?, 'asaas', ?, ?, ?, ?, 'PENDING', ?, ?, ?, 1, ?, 'asaas_assinatura', ?, 0, ?)`,
    [id, contrato.id, contrato.cliente_id, p.id, p.id, Number(p.value), iso(p.dueDate), p.invoiceUrl || null, p.invoiceUrl || null, p.billingType || 'CREDIT_CARD', p.id,
        p.subscription ? `Assinatura ${p.subscription}` : null, contrato.tenant_id || 'tnt_default']);
    if (avisarCliente) {
        const cli = await db.dbGet('SELECT nome, email FROM clientes WHERE id = ?', [contrato.cliente_id]);
        if (cli && cli.email) {
            const N = require('../../NotificationService');
            new N().enviarCobranca({ to: cli.email, clientName: cli.nome, valor: Number(p.value), vencimento: iso(p.dueDate), cobrancaId: id,
                linkPagamento: p.invoiceUrl || null, formas: 'Cartão de crédito — cadastre o cartão uma vez e as próximas são debitadas sozinhas' })
                .catch((e) => console.warn('[asaas] e-mail da 1ª cobrança:', e.message));
        }
    }
    return db.dbGet('SELECT * FROM cobrancas WHERE id = ?', [id]);
}

async function processar(db, body = {}) {
    const ev = parser.parseWebhookEvent(body);
    // idempotência pelo id do evento
    if (ev.eventId) {
        const ja = await db.dbGet('SELECT id FROM webhooks_recebidos WHERE evento_id = ?', [ev.eventId]);
        if (ja) return { recebido: true, duplicado: true, evento: ev.evento };
    }
    try {
        await db.dbRun(`INSERT INTO webhooks_recebidos (provider, event_type, gateway_charge_id, http_status, raw_payload, processed, evento_id) VALUES ('asaas', ?, ?, 200, ?, 'sim', ?)`,
            [ev.evento || 'desconhecido', ev.chargeId, JSON.stringify(body).slice(0, 20000), ev.eventId]);
    } catch (e) {
        if (/unique|duplicate/i.test(e.message)) return { recebido: true, duplicado: true, evento: ev.evento };
        throw e;
    }
    // Onda 2: eventos de nota fiscal (INVOICE_*) atualizam notas_fiscais
    if (/^INVOICE_/.test(String(body.event || ''))) return { recebido: true, evento: ev.evento, ...(await require('../financeiro/nfse').processarWebhook(db, body)) };
    if (!ev.paymentId || ev.eventType === 'UNKNOWN') return { recebido: true, ignorado: true, evento: ev.evento };

    let cob = await acharCobranca(db, ev);
    if (!cob && (ev.subscriptionId || ev.externalReference)) cob = await registrarCobrancaDaAssinatura(db, body);
    if (!cob) return { recebido: true, ignorado: true, motivo: 'cobrança não encontrada no ERP', evento: ev.evento };
    if (ev.eventId) await db.dbRun('UPDATE webhooks_recebidos SET cobranca_id = ? WHERE evento_id = ?', [cob.id, ev.eventId]).catch(() => {});

    const sets = ['updated_at = CURRENT_TIMESTAMP'], vals = [];
    const set = (c, v) => { sets.push(`${c} = ?`); vals.push(v); };
    let novo = null;
    if (ev.eventType === 'PAID') {
        novo = 'PAID';
        set('data_pagamento', ev.paymentDate || new Date().toISOString().slice(0, 10));
        if (ev.billingType) set('metodo_pagamento', ev.billingType);
        if (ev.netValue != null) set('valor_liquido', ev.netValue);
    } else if (ev.eventType === 'OVERDUE' && ['PENDING', 'OPEN'].includes(cob.status)) novo = 'OVERDUE';
    else if (ev.eventType === 'CANCELLED' && cob.status !== 'PAID') novo = 'CANCELLED';
    else if (ev.eventType === 'REFUNDED') { novo = 'CANCELLED'; set('observacoes', `${cob.observacoes ? cob.observacoes + ' | ' : ''}Estornado no Asaas em ${new Date().toISOString().slice(0, 10)}`); }
    else if (ev.eventType === 'PENDING' && cob.status !== 'PAID') novo = 'PENDING';
    else if (ev.eventType === 'UPDATED' && cob.status !== 'PAID' && !(Number(cob.parcelas) > 1)) {
        if (ev.amount != null) set('valor', ev.amount);
        if (ev.dueDate) set('data_vencimento', ev.dueDate);
    }
    if (ev.invoiceUrl && !cob.link_pagamento) set('link_pagamento', ev.invoiceUrl);
    if (novo) set('status', novo);
    if (vals.length) await db.dbRun(`UPDATE cobrancas SET ${sets.join(', ')} WHERE id = ?`, [...vals, cob.id]);
    // Onda 2: conta a receber + caixa realizado acompanham a cobrança
    await require('../financeiro/recebiveis').sincronizarCobranca(db, cob.id);

    if (novo === 'PAID' && cob.status !== 'PAID') {
        // fatura do chamado ligada a esta cobranca fica paga (o portal e o chamado passam a mostrar "Paga")
        try { await require('../faturas/faturas').marcarPagaPorCobranca(db, cob.id); }
        catch (e) { console.warn('[asaas-webhook] marcar fatura paga:', e.message); }
        const forma = { BOLETO: 'boleto', PIX: 'Pix', CREDIT_CARD: 'cartão', DEBIT_CARD: 'débito' }[ev.billingType] || ev.billingType || '';
        // o historico do contrato (pagamento_recebido) e de quem escuta pagamento.confirmado (services/ouvintes.js)
        await Eventos.publicar(db, 'pagamento.confirmado', { cobrancaId: cob.id, contratoId: cob.contract_id || null, valor: Number(cob.valor), vencimento: iso(cob.data_vencimento), forma, gateway: 'Asaas', em: new Date().toISOString() });
    }
    return { recebido: true, evento: ev.evento, cobranca: cob.id, status: novo || cob.status };
}

module.exports = { processar, tokenConfere, registrarCobrancaDaAssinatura };
