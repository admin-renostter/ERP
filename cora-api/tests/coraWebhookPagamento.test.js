// Webhook de pagamento do legado (Cora): baixa uma vez, nao desfaz pagamento e publica pagamento.confirmado
// (o historico do contrato mostra o pagamento, como no Asaas). PostgreSQL real; pula sem TEST_DATABASE_URL.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
const TN = 'tnt_default';
let banco, db, manager, gw, seq = 0;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    require('../services/ouvintes').registrarOuvintes();
    const CoraGateway = require('../gateways/CoraGateway');
    gw = Object.assign(Object.create(CoraGateway.prototype), { providerName: 'cora' });
    manager = new (require('../services/pagamentos/CobrancaManager'))();
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, tenant_id) VALUES ('cw1', 'Padaria Boa', 'pb@x.com', '11.222.333/0001-81', '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, renovacao_automatica, tenant_id)
        VALUES ('CT-CW1', 'cw1', 'PMOC', 'pmoc', 300, 'monthly', 'Ativo', '2026-12-01', '2027-11-30', 0, '${TN}')`);
});
after(async () => { if (banco) await banco.descartar(); });

/** Cobranca pendente do contrato, com um id de cobranca na Cora proprio. */
async function cobranca({ contrato = 'CT-CW1', status = 'PENDING' } = {}) {
    const n = ++seq;
    const id = `cob_cw${n}`, charge = `inv_cora_${n}`;
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, gateway_provider, gateway_charge_id, valor, data_vencimento, status, tenant_id)
        VALUES (?, ?, 'cw1', 'cora', ?, 300, '2026-12-10', ?, ?)`, [id, contrato, charge, status, TN]);
    return { id, charge };
}
const aviso = (charge, tipo) => manager.processarWebhook(gw, { type: tipo, data: { id: charge, amount: 30000 } });
const estado = (id) => db.dbGet('SELECT status, data_pagamento FROM cobrancas WHERE id = ?', [id]);
const eventos = async (contrato = 'CT-CW1') => (await db.dbAll(`SELECT usuario_nome, nota FROM contrato_eventos WHERE contrato_id = ? AND tipo = 'pagamento_recebido' ORDER BY id`, [contrato]));

T('pago na Cora: baixa a cobranca, entra no caixa e o historico do contrato mostra o pagamento', async () => {
    const c = await cobranca();
    const antes = (await eventos()).length;
    const r = await aviso(c.charge, 'INVOICE.PAID');
    assert.deepEqual([r.received, r.eventType, r.chargeId], [true, 'PAID', c.charge]);
    const cob = await estado(c.id);
    assert.equal(cob.status, 'PAID');
    assert.ok(cob.data_pagamento, 'data do pagamento gravada');
    assert.equal((await db.dbGet('SELECT status FROM fin_contas WHERE cobranca_id = ?', [c.id])).status, 'pago');
    const ev = await eventos();
    assert.equal(ev.length, antes + 1);
    assert.equal(ev.at(-1).usuario_nome, 'Cora');
    assert.match(ev.at(-1).nota, /R\$\s?300,00 \(venc\. 2026-12-10\) paga/);
});

T('aviso repetido: nao refaz a baixa, nao muda a data e nao duplica o historico', async () => {
    const c = await cobranca();
    await aviso(c.charge, 'INVOICE.PAID');
    const primeira = (await estado(c.id)).data_pagamento;
    const n = (await eventos()).length;
    await new Promise((r) => setTimeout(r, 15));
    await aviso(c.charge, 'INVOICE.PAID');
    assert.equal((await estado(c.id)).data_pagamento.getTime(), primeira.getTime());
    assert.equal((await eventos()).length, n);
});

T('aviso atrasado de vencida ou cancelada nao desfaz um pagamento', async () => {
    const c = await cobranca();
    await aviso(c.charge, 'INVOICE.PAID');
    await aviso(c.charge, 'INVOICE.OVERDUE');
    assert.equal((await estado(c.id)).status, 'PAID');
    await aviso(c.charge, 'INVOICE.CANCELLED');
    assert.equal((await estado(c.id)).status, 'PAID');
    assert.equal((await db.dbGet('SELECT status FROM fin_contas WHERE cobranca_id = ?', [c.id])).status, 'pago');
});

T('vencida e depois paga: vencida nao gera historico de pagamento; o pagamento gera', async () => {
    const c = await cobranca();
    const n = (await eventos()).length;
    await aviso(c.charge, 'INVOICE.OVERDUE');
    assert.equal((await estado(c.id)).status, 'OVERDUE');
    assert.equal((await eventos()).length, n);
    await aviso(c.charge, 'INVOICE.PAID');
    assert.equal((await estado(c.id)).status, 'PAID');
    assert.equal((await eventos()).length, n + 1);
});

T('cancelada nao vira vencida; cobranca de outro charge nao e tocada', async () => {
    const c = await cobranca(), outra = await cobranca();
    await aviso(c.charge, 'INVOICE.CANCELLED');
    assert.equal((await estado(c.id)).status, 'CANCELLED');
    await aviso(c.charge, 'INVOICE.OVERDUE');
    assert.equal((await estado(c.id)).status, 'CANCELLED');
    assert.equal((await estado(outra.id)).status, 'PENDING');
});

T('dois avisos de pago ao mesmo tempo baixam uma vez so (os dois leem PENDING antes de qualquer baixa)', async () => {
    const c = await cobranca();
    const n = (await eventos()).length;
    // barreira no banco do servico: a leitura das cobrancas so volta quando os DOIS avisos ja leram, entao os dois
    // enxergam PENDING e quem decide quem baixa e o UPDATE condicionado ao status
    const Provedor = require('../db/provedor');
    let chegaram = 0, liberar;
    const todos = new Promise((r) => { liberar = r; });
    Provedor.definirBanco({
        ...db,
        dbAll: async (sql, p) => {
            const linhas = await db.dbAll(sql, p);
            if (/FROM cobrancas WHERE gateway_charge_id/.test(sql)) { if (++chegaram === 2) liberar(); await todos; }
            return linhas;
        },
    });
    try {
        await Promise.all([aviso(c.charge, 'INVOICE.PAID'), aviso(c.charge, 'INVOICE.PAID')]);
    } finally { Provedor.restaurarBanco(); }
    assert.equal(chegaram, 2, 'a barreira valeu para os dois avisos');
    assert.equal((await estado(c.id)).status, 'PAID');
    assert.equal((await eventos()).length, n + 1);
});

T('cobranca de contrato que nao existe mais: baixa normal, sem historico e sem erro; criada nao muda nada', async () => {
    const solta = 'cob_cw_solta';
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, gateway_provider, gateway_charge_id, valor, data_vencimento, status, tenant_id)
        VALUES (?, 'CT-FANTASMA', 'cw1', 'cora', 'inv_cora_solta', 120, '2026-12-10', 'PENDING', ?)`, [solta, TN]);
    const n = (await eventos()).length;
    await aviso('inv_cora_solta', 'INVOICE.CREATED');
    assert.equal((await estado(solta)).status, 'PENDING', 'criada nao muda nada');
    await aviso('inv_cora_solta', 'INVOICE.PAID');
    assert.equal((await estado(solta)).status, 'PAID');
    assert.equal((await eventos()).length, n);
});
