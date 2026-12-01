// Onda 2: NFS-e pelo Asaas — emissão ao pagar (rotina), manual, webhook INVOICE_* e portal.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const AsaasGateway = require('../gateways/AsaasGateway');

const T = disponivel ? test : test.skip;
let banco, db, Nfse;
const TN = 'tnt_default';
const enviados = [];
let falhar = false;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Nfse = require('../services/financeiro/nfse');
    const gw = new AsaasGateway({ forceMock: true });
    const orig = gw.agendarNotaFiscal.bind(gw);
    gw.agendarNotaFiscal = async (c) => { enviados.push(c); if (falhar) throw Object.assign(new Error('Inscrição municipal não cadastrada'), { status: 422 }); return orig(c); };
    Nfse._usarGateway(async () => gw);
    Object.assign(process.env, { NFSE_ATIVO: 'true', NFSE_SERVICO_CODIGO: '14.01', NFSE_SERVICO_NOME: 'Manutenção de ar-condicionado', NFSE_ISS: '3', NFSE_NBS: '1.2001.10.00' });
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('c1', 'Padaria Boa', '${TN}')`);
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, gateway_provider, gateway_charge_id, gateway_invoice_id, valor, data_vencimento, data_pagamento, status, tenant_id) VALUES
        ('cob_p', 'CT-1', 'c1', 'asaas', 'pay_1', 'pay_1', 900, CURRENT_DATE, NOW(), 'PAID', '${TN}'),
        ('cob_a', 'CT-1', 'c1', 'asaas', 'pay_2', 'pay_2', 900, CURRENT_DATE + 30, NULL, 'PENDING', '${TN}'),
        ('cob_c', 'CT-1', 'c1', 'cora', 'cora_1', 'cora_1', 500, CURRENT_DATE, NOW(), 'PAID', '${TN}')`);
});
after(async () => {
    ['NFSE_ATIVO', 'NFSE_SERVICO_CODIGO', 'NFSE_SERVICO_NOME', 'NFSE_ISS', 'NFSE_NBS'].forEach((k) => delete process.env[k]);
    if (Nfse) Nfse._usarGateway(null);
    if (banco) await banco.descartar();
});

T('rotina emite a nota das cobranças pagas do Asaas (uma vez) com serviço, ISS e campos da reforma', async () => {
    const r = await Nfse.emitirPendentes(db);
    assert.deepEqual([r.verificadas, r.emitidas], [1, 1], 'só a paga do Asaas');
    const c = enviados[0];
    assert.equal(c.payment, 'pay_1');
    assert.equal(c.municipalServiceCode, '14.01');
    assert.equal(c.value, 900);
    assert.equal(c.taxes.iss, 3);
    assert.equal(c.taxes.nbsCode, '1.2001.10.00');
    assert.match(c.serviceDescription, /contrato CT-1/);
    const n = await Nfse.notaDaCobranca(db, 'cob_p');
    assert.equal(n.status, 'AUTHORIZED');
    assert.ok(n.numero && n.pdf_url);
    assert.equal((await Nfse.emitirPendentes(db)).verificadas, 0, 'não repete');
    assert.equal((await Nfse.emitir(db, 'cob_p')).id, n.id, 'manual não duplica nota válida');
});

T('erro do Asaas: registra, tenta automático uma vez e libera nova tentativa manual', async () => {
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, gateway_provider, gateway_charge_id, gateway_invoice_id, valor, data_vencimento, data_pagamento, status, tenant_id)
        VALUES ('cob_e', 'CT-1', 'c1', 'asaas', 'pay_3', 'pay_3', 450, CURRENT_DATE, NOW(), 'PAID', '${TN}')`);
    falhar = true;
    const r = await Nfse.emitirPendentes(db);
    assert.equal(r.erros, 1);
    assert.equal((await Nfse.notaDaCobranca(db, 'cob_e')).status, 'ERROR');
    assert.equal((await Nfse.emitirPendentes(db)).verificadas, 0, 'automático não insiste no erro');
    falhar = false;
    const ok = await Nfse.emitir(db, 'cob_e');
    assert.equal(ok.status, 'AUTHORIZED');
    await assert.rejects(Nfse.emitir(db, 'cob_c'), /cobranças do Asaas/);
});

T('webhook INVOICE_* atualiza a nota; portal mostra o link da nota emitida', async () => {
    const n = await Nfse.notaDaCobranca(db, 'cob_p');
    const W = require('../services/pagamentos/asaasWebhook');
    const r = await W.processar(db, { id: 'evt_inv_1', event: 'INVOICE_CANCELED', invoice: { id: n.asaas_invoice_id, status: 'CANCELED' } });
    assert.equal(r.status, 'CANCELED');
    assert.equal((await W.processar(db, { id: 'evt_inv_1', event: 'INVOICE_CANCELED', invoice: { id: n.asaas_invoice_id, status: 'CANCELED' } })).duplicado, true);
    await db.dbRun(`UPDATE notas_fiscais SET status = 'AUTHORIZED' WHERE id = ?`, [n.id]);
    const e = await W.processar(db, { id: 'evt_inv_2', event: 'INVOICE_ERROR', invoice: { id: n.asaas_invoice_id, status: 'ERROR', statusDescription: 'Código de serviço inválido' } });
    assert.equal(e.status, 'ERROR');
    assert.match((await Nfse.notaDaCobranca(db, 'cob_p')).erro, /Código de serviço/);

    await db.dbRun(`INSERT INTO portal_users (id, cliente_id, email, nome, password_hash) VALUES ('pu1', 'c1', 'dono@padaria.com', 'Dono', 'x')`).catch(async () => {
        await db.dbRun(`INSERT INTO portal_users (id, cliente_id, email, nome) VALUES ('pu1', 'c1', 'dono@padaria.com', 'Dono')`);
    });
    const contas = await db.dbAll(`SELECT (SELECT n.pdf_url FROM notas_fiscais n WHERE n.cobranca_id = cobrancas.id AND n.status = 'AUTHORIZED' ORDER BY n.criado_em DESC LIMIT 1) AS nota_fiscal_url, id FROM cobrancas WHERE id = 'cob_e'`);
    assert.ok(contas[0].nota_fiscal_url, 'a consulta do portal acha a nota emitida');
    const s = await Nfse.situacao(db, TN);
    assert.deepEqual([s.configurada, s.automatico], [true, true]);
});
