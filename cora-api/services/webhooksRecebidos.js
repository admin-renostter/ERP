'use strict';
/**
 * Registro dos avisos (webhooks) recebidos, na tabela webhooks_recebidos.
 *
 * Saiu da rota de assinatura (Fase 4, PR 4.21). O Asaas grava a sua propria linha em
 * services/pagamentos/asaasWebhook.js, com id de evento unico; este aqui e o log simples da Autentique.
 */

/**
 * Guarda o aviso da Autentique: tipo do evento e o corpo bruto cortado em 5000 caracteres (o status 200 e a data
 * ja vao no proprio comando). Quem chama trata a falha: o log nunca pode derrubar o processamento do aviso.
 */
function registrarAutentique(db, evento, corpoBruto) {
    return db.dbRun(
        `INSERT INTO webhooks_recebidos (provider, event_type, raw_payload, http_status, received_at)
             VALUES ('autentique', ?, ?, 200, datetime('now'))`,
        [evento, corpoBruto.substring(0, 5000)]
    );
}

module.exports = { registrarAutentique };
