/**
 * Fila de eventos do RH para o n8n (Fase 3b, spec 2 e 9). O ERP nunca depende do n8n:
 * grava o evento na mesma operação e um entregador tenta enviar depois, com retentativa.
 */
const crypto = require('crypto');

const TIPOS = ['rh.contratacao.confirmada', 'rh.contrato.enviado', 'rh.contrato.assinado', 'rh.contrato.recusado', 'rh.contrato.expirado'];

async function enfileirar(db, { tipo, payload, tenantId = 'tnt_default' }) {
    if (!TIPOS.includes(tipo)) throw new Error('tipo de evento desconhecido: ' + tipo);
    const id = 'evs_' + crypto.randomBytes(6).toString('hex');
    await db.dbRun(`INSERT INTO rh_eventos_saida (id, tenant_id, tipo, payload_json) VALUES (?, ?, ?, ?)`, [id, tenantId, tipo, JSON.stringify(payload || {})]);
    return id;
}

module.exports = { TIPOS, enfileirar };
