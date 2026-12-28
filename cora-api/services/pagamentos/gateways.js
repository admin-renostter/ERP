/**
 * Ponto único para os serviços pedirem um gateway de pagamento (Cora, Asaas, Itaú).
 * O server.js registra a fábrica getGateway na subida (definir); testes registram um simulado.
 */
const Config = require('../../config');

let fabrica = null;

function definir(f) { fabrica = f; }

async function obter(provedor) {
    if (!fabrica) throw Object.assign(new Error('Gateways de pagamento não inicializados.'), { status: 503, code: 'GATEWAY_INDISPONIVEL' });
    return fabrica(provedor || null);
}

/** Linha do Asaas em Admin > Bancos (ativa). */
async function configAsaas(db) {
    try {
        return await db.dbGet(`SELECT b.* FROM bancos_cadastrados b LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id
            WHERE b.ativo = 1 AND (LOWER(b.nome_exibicao) LIKE '%asaas%' OR LOWER(COALESCE(r.nome_reduzido, '')) LIKE '%asaas%') ORDER BY b.is_primary DESC LIMIT 1`, []);
    } catch (_) { return null; }
}

/** Asaas configurado (chave cadastrada ou ASAAS_API_KEY no .env)? */
async function asaasConfigurado(db) {
    const c = await configAsaas(db);
    return !!((c && c.client_secret_encrypted) || Config.texto('ASAAS_API_KEY'));
}

/** Token que o Asaas manda no cabeçalho asaas-access-token (Admin > Bancos > segredo do webhook, ou .env). */
async function tokenWebhookAsaas(db) {
    const c = await configAsaas(db);
    if (c && c.webhook_secret_encrypted) {
        try { return require('../../crypto').decrypt(c.webhook_secret_encrypted); } catch (_) { /* cai no .env */ }
    }
    return Config.texto('ASAAS_WEBHOOK_TOKEN') || null;
}

/** Gateway padrão das cobranças de contrato: CONTRATOS_COBRANCA_GATEWAY, senão Asaas se configurado, senão Cora. */
async function padraoContratos(db) {
    const env = String(Config.texto('CONTRATOS_COBRANCA_GATEWAY')).toLowerCase();
    if (['asaas', 'cora'].includes(env)) return env;
    return (await asaasConfigurado(db)) ? 'asaas' : 'cora';
}

module.exports = { definir, obter, configAsaas, asaasConfigurado, tokenWebhookAsaas, padraoContratos };
