// Fase 5a: Asaas (cobrança com escolha da forma, parcelado, assinatura no cartão, webhook) + contrato ativo gerando cobrança.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const AsaasGateway = require('../gateways/AsaasGateway');

const T = disponivel ? test : test.skip;
let banco, db, Cobranca, Webhook, Gateways, manager;
const TN = 'tnt_default';
const chamadas = [];
let seq = 0;

/** Asaas simulado no nível HTTP: confere URL, cabeçalho e corpo como a API real recebe. */
function fetchFalso(url, opts = {}) {
    const corpo = opts.body ? JSON.parse(opts.body) : null;
    chamadas.push({ url, metodo: opts.method, corpo, chave: opts.headers && opts.headers.access_token });
    const ok = (j) => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify(j) });
    const caminho = url.replace(AsaasGateway.URLS.sandbox, '');
    if (opts.headers.access_token !== 'chave-teste') return Promise.resolve({ ok: false, status: 401, text: async () => JSON.stringify({ errors: [{ code: 'invalid_access_token', description: 'Chave inválida' }] }) });
    if (caminho.startsWith('/customers?')) return ok({ data: caminho.includes('11222333000181') ? [{ id: 'cus_existente' }] : [] });
    if (caminho === '/customers') return ok({ id: 'cus_novo' });
    if (caminho === '/payments') {
        const id = `pay_${++seq}`;
        return ok({ id, status: 'PENDING', invoiceUrl: `https://sandbox.asaas.com/i/${id}`, bankSlipUrl: `https://sandbox.asaas.com/b/${id}`, installment: corpo.installmentCount ? 'ins_1' : null });
    }
    if (caminho.endsWith('/identificationField')) return ok({ identificationField: '34191.79001 01043.510047', barCode: '34191' });
    if (caminho.endsWith('/pixQrCode')) return ok({ payload: '000201pix', encodedImage: 'iVBOR' });
    if (caminho === '/subscriptions') return ok({ id: 'sub_1', status: 'ACTIVE' });
    if (caminho === '/subscriptions/sub_1/payments') return ok({ data: [{ id: 'pay_sub1', status: 'PENDING', value: 300, dueDate: '2026-12-10', invoiceUrl: 'https://sandbox.asaas.com/i/pay_sub1', billingType: 'CREDIT_CARD' }] });
    if (caminho.startsWith('/subscriptions/')) return ok({ id: 'sub_1' });
    return ok({});
}
const gw = () => new AsaasGateway({ apiKey: 'chave-teste', ambiente: 'sandbox', fetch: fetchFalso });

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    require('../services/ouvintes').registrarOuvintes();
    Cobranca = require('../services/contratos/cobranca');
    Webhook = require('../services/pagamentos/asaasWebhook');
    Gateways = require('../services/pagamentos/gateways');
    Gateways.definir(async () => gw());
    manager = new (require('../services/pagamentos/CobrancaManager'))();
    manager.notifier = { enviarCobranca: async () => ({}) };
    Cobranca._usarManager(manager);
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, celular, tenant_id) VALUES
        ('c1', 'Padaria Boa', 'pb@x.com', '11.222.333/0001-81', '(11) 99999-0000', '${TN}'), ('c2', 'Mercado Bom', 'mb@x.com', '529.982.247-25', null, '${TN}'),
        ('c3', 'Sem Documento', 'sd@x.com', null, null, '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, renovacao_automatica, tenant_id) VALUES
        ('CT-1', 'c1', 'PMOC', 'pmoc', 900, 'quarterly', 'Ativo', '2026-12-01', '2027-11-30', 1, '${TN}'),
        ('CT-2', 'c2', 'Preventiva', 'manutencao_preventiva', 300, 'monthly', 'Ativo', '2026-12-01', '2027-11-30', 0, '${TN}'),
        ('CT-3', 'c3', 'Higienização', 'higienizacao', 200, 'monthly', 'Ativo', '2026-12-01', '2027-11-30', 0, '${TN}')`);
    process.env.CONTRATOS_COBRANCA_ANTECEDENCIA_DIAS = '400';
});
after(async () => {
    delete process.env.CONTRATOS_COBRANCA_ANTECEDENCIA_DIAS;
    if (banco) await banco.descartar();
});

test('AsaasGateway: cliente escolhe a forma; parcelado no cartão; chave errada vira erro claro', async () => {
    chamadas.length = 0;
    const r = await gw().createInvoice({ code: 'CT-9', customer: { name: 'X', document: { identity: '529.982.247-25' } }, services: [{ name: 'PMOC', amount: 90000 }],
        payment_terms: { due_date: '2026-12-10', fine: { value: 2 }, interest: { value: 1 } }, billing_type: 'UNDEFINED' });
    const pay = chamadas.find((c) => c.url.endsWith('/payments'));
    assert.equal(pay.url, 'https://api-sandbox.asaas.com/v3/payments');
    assert.equal(pay.chave, 'chave-teste');
    assert.deepEqual({ ...pay.corpo, description: undefined }, { customer: 'cus_novo', billingType: 'UNDEFINED', dueDate: '2026-12-10', description: undefined, externalReference: 'CT-9', fine: { value: 2, type: 'PERCENTAGE' }, interest: { value: 1 }, value: 900 });
    assert.equal(r.invoiceUrl, 'https://sandbox.asaas.com/i/pay_1');
    assert.equal(r.digitableLine, '34191.79001 01043.510047');
    assert.equal(r.pixQrCode, '000201pix');
    const parc = await gw().createInvoice({ customer: { asaasId: 'cus_x' }, services: [{ name: 'Instalação', amount: 600000 }], payment_terms: { due_date: '2026-12-10' }, billing_type: 'CREDIT_CARD', installments: 6 });
    const c2 = chamadas.filter((c) => c.url.endsWith('/payments')).pop().corpo;
    assert.equal(c2.installmentCount, 6);
    assert.equal(c2.totalValue, 6000);
    assert.equal(c2.value, undefined);
    assert.equal(parc.chargeId, 'ins_1', 'parcelado: a cobrança do ERP aponta para o parcelamento');
    await assert.rejects(new AsaasGateway({ apiKey: 'errada', fetch: fetchFalso }).authenticate(), (e) => e.code === 'ASAAS_CHAVE_INVALIDA' && /Chave inválida/.test(e.message));
    const ev = gw().parseWebhookEvent({ id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', value: 900, netValue: 897.01, billingType: 'PIX', paymentDate: '2026-12-08' } });
    assert.equal(ev.eventType, 'PAID');
    assert.equal(ev.netValue, 897.01);
});

T('contrato ativo: cobrança automática pelo Asaas com o valor do contrato (reajuste vale sozinho) e baixa pelo webhook', async () => {
    const s = await Cobranca.ativar(db, TN, 'CT-1', { gateway: 'asaas', forma: 'escolha', dia: 10 }, { id: 'u1', nome: 'Ana' }, { agora: new Date('2026-11-30T12:00:00Z') });
    assert.equal(s.config.status, 'ativa');
    assert.equal(s.recorrencia.proximo_vencimento, '2026-12-10');
    assert.equal(s.valor_por_cobranca, 900, 'trimestral: valor da cobrança');
    await manager.executarRecorrencias(Gateways.obter);
    let cobs = await db.dbAll(`SELECT * FROM cobrancas WHERE contract_id = 'CT-1' ORDER BY data_vencimento`);
    assert.equal(cobs.length, 1);
    assert.equal(Number(cobs[0].valor), 900);
    assert.equal(cobs[0].gateway_provider, 'asaas');
    assert.equal(cobs[0].forma_pagamento, 'UNDEFINED');
    assert.match(cobs[0].link_pagamento, /sandbox\.asaas\.com\/i\//);
    assert.equal((await db.dbGet(`SELECT asaas_customer_id FROM clientes WHERE id = 'c1'`)).asaas_customer_id, 'cus_existente', 'achou pelo CNPJ');
    const pagCustomer = chamadas.filter((c) => c.url.endsWith('/payments')).pop().corpo;
    assert.equal(pagCustomer.customer, 'cus_existente');
    // reajuste aplicado no contrato: a próxima cobrança já sai com o valor novo
    await db.dbRun(`UPDATE contratos SET valor_mensal = 945 WHERE id = 'CT-1'`);
    await manager.executarRecorrencias(Gateways.obter);
    cobs = await db.dbAll(`SELECT * FROM cobrancas WHERE contract_id = 'CT-1' ORDER BY data_vencimento`);
    assert.equal(cobs.length, 2);
    assert.equal(Number(cobs[1].valor), 945);
    assert.equal(cobs[1].data_vencimento instanceof Date ? cobs[1].data_vencimento.toISOString().slice(0, 10) : String(cobs[1].data_vencimento).slice(0, 10), '2027-03-10');
    // webhook: pago por Pix, valor líquido; repetição ignorada; token confere
    const evento = { id: 'evt_pix_1', event: 'PAYMENT_RECEIVED', payment: { id: cobs[0].gateway_invoice_id, value: 900, netValue: 898.01, billingType: 'PIX', paymentDate: '2026-12-08', status: 'RECEIVED' } };
    const r = await Webhook.processar(db, evento);
    assert.equal(r.status, 'PAID');
    const paga = await db.dbGet('SELECT * FROM cobrancas WHERE id = ?', [cobs[0].id]);
    assert.equal(paga.status, 'PAID');
    assert.equal(paga.metodo_pagamento, 'PIX');
    assert.equal(Number(paga.valor_liquido), 898.01);
    assert.equal((await Webhook.processar(db, evento)).duplicado, true);
    assert.ok((await db.dbGet(`SELECT COUNT(*) AS n FROM contrato_eventos WHERE contrato_id = 'CT-1' AND tipo = 'pagamento_recebido'`)).n >= 1);
    assert.equal(Webhook.tokenConfere('abc', 'abc'), true);
    assert.equal(Webhook.tokenConfere('abd', 'abc'), false);
    // contrato cancelado: a recorrência para
    await db.dbRun(`UPDATE contratos SET status = 'Cancelado' WHERE id = 'CT-1'`);
    const res = await manager.executarRecorrencias(Gateways.obter);
    assert.ok(res.some((x) => x.contractId === 'CT-1' && x.parado));
    assert.equal(Number((await db.dbGet(`SELECT active FROM cobrancas_recorrentes WHERE contract_id = 'CT-1'`)).active), 0);
});

T('cartão recorrente: assinatura no Asaas, 1ª cobrança registrada, valor novo sincronizado, cobranças da assinatura chegam pelo webhook', async () => {
    chamadas.length = 0;
    const s = await Cobranca.ativar(db, TN, 'CT-2', { gateway: 'asaas', forma: 'cartao_recorrente', dia: 10 }, { nome: 'Ana' }, { agora: new Date('2026-11-30T12:00:00Z') });
    assert.equal(s.config.assinatura_id, 'sub_1');
    const sub = chamadas.find((c) => c.url.endsWith('/subscriptions')).corpo;
    assert.equal(sub.billingType, 'CREDIT_CARD');
    assert.equal(sub.cycle, 'MONTHLY');
    assert.equal(sub.value, 300);
    assert.equal(sub.endDate, '2027-11-30', 'não renova sozinho: assinatura termina com o contrato');
    assert.equal(s.cobrancas.length, 1, '1ª cobrança (cadastro do cartão) já aparece');
    assert.equal(s.cobrancas[0].link_pagamento, 'https://sandbox.asaas.com/i/pay_sub1');
    await db.dbRun(`UPDATE contratos SET valor_mensal = 330 WHERE id = 'CT-2'`);
    const r = await Cobranca.sincronizarValor(db, 'CT-2');
    assert.equal(r.resultado, 'assinatura_atualizada');
    const upd = chamadas.filter((c) => c.url.endsWith('/subscriptions/sub_1') && c.metodo === 'POST').pop().corpo;
    assert.equal(upd.value, 330);
    assert.equal(upd.updatePendingPayments, true);
    await Webhook.processar(db, { id: 'evt_sub_2', event: 'PAYMENT_CREATED', payment: { id: 'pay_sub2', subscription: 'sub_1', value: 330, dueDate: '2027-01-10', billingType: 'CREDIT_CARD', invoiceUrl: 'https://sandbox.asaas.com/i/pay_sub2' } });
    const doSub = await db.dbAll(`SELECT * FROM cobrancas WHERE contract_id = 'CT-2' ORDER BY data_vencimento`);
    assert.equal(doSub.length, 2);
    assert.equal(Number(doSub[1].valor), 330);
    const pausa = await Cobranca.pausar(db, TN, 'CT-2', { nome: 'Ana' });
    assert.equal(pausa.config.status, 'pausada');
    assert.ok(chamadas.some((c) => c.url.endsWith('/subscriptions/sub_1') && c.metodo === 'DELETE'));
});

T('ativação automática não derruba o contrato: cliente sem CPF/CNPJ fica pendente com aviso', async () => {
    process.env.CONTRATOS_COBRANCA_GATEWAY = 'asaas';
    const r = await Cobranca.aoAtivarContrato(db, TN, 'CT-3', { nome: 'Assinatura digital' });
    delete process.env.CONTRATOS_COBRANCA_GATEWAY;
    assert.equal(r.resultado, 'falhou');
    const ev = await db.dbGet(`SELECT nota FROM contrato_eventos WHERE contrato_id = 'CT-3' AND tipo = 'cobranca_pendente'`);
    assert.match(ev.nota, /CPF\/CNPJ/);
    await assert.rejects(Cobranca.ativar(db, TN, 'CT-3', { gateway: 'cora', forma: 'escolha' }, {}), /Pelo Cora só sai boleto/);
});
