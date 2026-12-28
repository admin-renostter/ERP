'use strict';
/**
 * Previsao de receita no fluxo de caixa quando o contrato fica ativo (antes era na criacao).
 *
 * Mora em services/ para que o ouvinte de contrato.assinado nao precise importar uma rota.
 * Quem chama decide o que fazer com o erro: o ouvinte deixa o barramento auditar; a ativacao legada
 * (routes/contratos-esteira.js, previsaoNoCaixa) so avisa no log.
 */
const Valor = require('./valor');

async function registrar(painel, tenant) {
    const Financeiro = require('../FinanceiroService');
    const c = painel.contrato;
    await Financeiro.FluxoCaixa.criar({
        tipo: 'entrada', categoria: 'vendas', descricao: `Contrato ${c.id} - ${painel.cliente ? painel.cliente.nome : ''}`.trim(),
        valor: Valor.porCobranca(c.valor_mensal, c.frequencia_cobranca), data: c.data_inicio,
        periodo: ({ unique: 'unico', quarterly: 'trimestral', semiannual: 'semestral', annual: 'anual' })[c.frequencia_cobranca] || 'mensal',
        cliente_id: c.cliente_id, status: 'previsto', tenant_id: tenant,
    });
}

module.exports = { registrar };
