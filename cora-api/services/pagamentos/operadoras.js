'use strict';
/**
 * Catálogo das operadoras de pagamento (boleto, Pix e cartão) que a fatura do cliente pode usar.
 *
 * Hoje só o Asaas emite cobrança de verdade. As demais (Mercado Pago, PicPay, Payoneer) ficam com a CONFIGURAÇÃO PRONTA:
 * quais formas oferecem, quais credenciais pedem e em que endereço o ERP recebe o aviso de pagamento. Para ligar uma delas
 * falta só o adaptador (uma classe que estende gateways/PaymentGatewayInterface) e registrá-lo em services/pagamentos/gateways.js;
 * a fatura, o portal e a tela de configuração não mudam.
 *
 * Os campos de credencial abaixo são os sugeridos para a tela de configuração; na hora de escrever o adaptador, confirme os nomes
 * exatos na documentação da operadora. O cartão nunca passa pelo ERP: o cliente paga na página segura da operadora.
 */

const FORMAS = {
    pix: { id: 'pix', rotulo: 'Pix', billing: 'PIX' },
    boleto: { id: 'boleto', rotulo: 'Boleto', billing: 'BOLETO' },
    cartao: { id: 'cartao', rotulo: 'Cartão de crédito', billing: 'CREDIT_CARD' },
};

const OPERADORAS = {
    asaas: {
        id: 'asaas', nome: 'Asaas', icone: '🟦', descricao: 'Boleto, Pix e cartão parcelado na página segura do Asaas.',
        situacao: 'ativa', formas: ['pix', 'boleto', 'cartao'], parcelasMax: 12,
        credenciais: [
            { chave: 'api_key', rotulo: 'Chave da API', segredo: true },
            { chave: 'webhook_token', rotulo: 'Token do webhook', segredo: true },
        ],
        webhook: '/api/webhooks/asaas',
    },
    mercado_pago: {
        id: 'mercado_pago', nome: 'Mercado Pago', icone: '💙', descricao: 'Checkout com Pix, boleto e cartão.',
        situacao: 'configuracao_pronta', formas: ['pix', 'boleto', 'cartao'], parcelasMax: 12,
        credenciais: [
            { chave: 'access_token', rotulo: 'Access token', segredo: true },
            { chave: 'public_key', rotulo: 'Public key', segredo: false },
            { chave: 'webhook_secret', rotulo: 'Segredo do webhook', segredo: true },
        ],
        webhook: '/api/webhooks/mercado_pago',
    },
    picpay: {
        id: 'picpay', nome: 'PicPay', icone: '💚', descricao: 'Pagamento pela carteira PicPay e Pix.',
        situacao: 'configuracao_pronta', formas: ['pix', 'cartao'], parcelasMax: 1,
        credenciais: [
            { chave: 'client_id', rotulo: 'Client ID', segredo: false },
            { chave: 'client_secret', rotulo: 'Client secret', segredo: true },
            { chave: 'webhook_secret', rotulo: 'Segredo do webhook', segredo: true },
        ],
        webhook: '/api/webhooks/picpay',
    },
    payoneer: {
        id: 'payoneer', nome: 'Payoneer', icone: '🟧', descricao: 'Cobrança internacional (clientes no exterior).',
        situacao: 'configuracao_pronta', formas: ['cartao'], parcelasMax: 1,
        credenciais: [
            { chave: 'program_id', rotulo: 'Program ID', segredo: false },
            { chave: 'api_username', rotulo: 'Usuário da API', segredo: false },
            { chave: 'api_token', rotulo: 'Token da API', segredo: true },
            { chave: 'webhook_secret', rotulo: 'Segredo do webhook', segredo: true },
        ],
        webhook: '/api/webhooks/payoneer',
    },
};

const PADRAO = 'asaas';

/** Catálogo sem credenciais (só o que a tela de configuração e o portal precisam mostrar). */
function listar() {
    return Object.values(OPERADORAS).map((o) => ({
        id: o.id, nome: o.nome, icone: o.icone, descricao: o.descricao, situacao: o.situacao,
        implementada: o.situacao === 'ativa', formas: o.formas.map((f) => FORMAS[f].rotulo), formasIds: [...o.formas],
        parcelasMax: o.parcelasMax, credenciais: o.credenciais.map((c) => ({ ...c })), webhook: o.webhook,
    }));
}

function obter(id) {
    return OPERADORAS[String(id || '').toLowerCase()] || null;
}

function forma(id) {
    return FORMAS[String(id || '').toLowerCase()] || null;
}

/** Formas que o cliente pode escolher na operadora ativa, já com o limite de parcelas. */
function opcoesDePagamento(operadoraId = PADRAO) {
    const o = obter(operadoraId) || OPERADORAS[PADRAO];
    return { operadora: o.id, operadoraNome: o.nome, formas: o.formas.map((f) => ({ ...FORMAS[f], parcelasMax: f === 'cartao' ? o.parcelasMax : 1 })) };
}

module.exports = { listar, obter, forma, opcoesDePagamento, PADRAO, FORMAS, OPERADORAS };
