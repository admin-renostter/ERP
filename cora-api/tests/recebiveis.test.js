// Onda 2: recebível único (cobranças + lançamentos em fin_contas) e caixa realizado.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, R;
const TN = 'tnt_default';
const FIN = { role: 'financeiro', userId: 'u_f', userName: 'Bia' };
const caixaDe = (contaId) => db.dbAll(`SELECT tipo, valor, data_realizado, status FROM fin_fluxo_caixa WHERE conta_id = ?`, [contaId]);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    R = require('../services/financeiro/recebiveis');
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('c1', 'Padaria Boa', '${TN}')`);
});
after(async () => { if (banco) await banco.descartar(); });

T('cobrança vira conta a receber; paga no banco → baixa + entrada no caixa pelo valor líquido', async () => {
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, gateway_provider, valor, data_vencimento, status, tenant_id)
        VALUES ('cob_1', 'CT-1', 'c1', 'asaas', 900, '2026-12-10', 'PENDING', '${TN}')`);
    let c = await R.sincronizarCobranca(db, 'cob_1');
    assert.deepEqual([c.tipo, c.status, c.origem, Number(c.valor_inicial), c.contrato_id], ['receber', 'aberto', 'cobranca', 900, 'CT-1']);
    assert.match(c.descricao, /Padaria Boa — contrato CT-1/);
    assert.equal((await caixaDe(c.id)).length, 0);

    await db.dbRun(`UPDATE cobrancas SET status = 'PAID', data_pagamento = '2026-12-09', valor_liquido = 897.01, metodo_pagamento = 'PIX', updated_at = CURRENT_TIMESTAMP WHERE id = 'cob_1'`);
    c = await R.sincronizarCobranca(db, 'cob_1');
    assert.equal(c.status, 'pago');
    const cx = await caixaDe(c.id);
    assert.equal(cx.length, 1);
    assert.deepEqual([cx[0].tipo, Number(cx[0].valor).toFixed(2), String(cx[0].data_realizado instanceof Date ? cx[0].data_realizado.toISOString() : cx[0].data_realizado).slice(0, 10), cx[0].status],
        ['entrada', '897.01', '2026-12-09', 'realizado']);
    await R.sincronizarCobranca(db, 'cob_1'); // repetir não duplica
    assert.equal((await caixaDe(c.id)).length, 1);

    const l = (await R.listar(db, TN)).find(x => x.cobrancaId === 'cob_1');
    assert.deepEqual([l.type, l.status, l.somenteLeitura, l.id], ['receita', 'pago', true, 'fc_' + c.id]);
    await assert.rejects(R.gravarLote(db, TN, FIN, { upserts: [{ ...l, value: 1 }] }), /vem de uma cobrança/);
    await assert.rejects(R.gravarLote(db, TN, FIN, { deletes: [l.id] }), /cancele a cobrança/);
    const r = await R.gravarLote(db, TN, FIN, { upserts: [{ ...l, categoryId: 'fcat4' }] });
    assert.equal(r.alterados, 1, 'categoria pode ser ajustada');
});

T('lançamento manual: despesa paga gera saída; desfazer estorna; excluir cancela', async () => {
    const d = { id: 'mx9k2a', type: 'despesa', description: 'Gás R-410A Frigelar', value: 540, dueDate: '2026-12-15', status: 'pendente', categoryId: 'fcat6', supplierId: 's1', supplierName: 'Frigelar' };
    let r = await R.gravarLote(db, TN, FIN, { upserts: [d] });
    assert.equal(r.incluidos, 1);
    let conta = await db.dbGet(`SELECT * FROM fin_contas WHERE ref_externa = 'mx9k2a'`);
    assert.deepEqual([conta.tipo, conta.status, conta.fornecedor, conta.criado_por], ['pagar', 'aberto', 'Frigelar', 'Bia']);

    await R.gravarLote(db, TN, FIN, { upserts: [{ ...d, status: 'pago', payDate: '2026-12-14' }] });
    let cx = await caixaDe(conta.id);
    assert.deepEqual([cx.length, cx[0] && cx[0].tipo, cx[0] && Number(cx[0].valor)], [1, 'saida', 540]);

    await R.gravarLote(db, TN, FIN, { upserts: [{ ...d, status: 'pendente', payDate: null }] });
    assert.equal((await caixaDe(conta.id)).length, 0, 'baixa desfeita estorna o caixa');

    await R.gravarLote(db, TN, FIN, { upserts: [{ ...d, status: 'pago', payDate: '2026-12-14' }] });
    r = await R.gravarLote(db, TN, FIN, { deletes: ['mx9k2a'] });
    assert.equal(r.cancelados, 1);
    assert.equal((await caixaDe(conta.id)).length, 0);
    assert.ok(!(await R.listar(db, TN)).find(x => x.id === 'mx9k2a'));

    await assert.rejects(R.gravarLote(db, TN, FIN, { upserts: [{ ...d, id: 'zz1q', value: 0 }] }), /maior que zero/);
});

T('importação do navegador: ignora demonstração e o que já existe', async () => {
    const r = await R.gravarLote(db, TN, FIN, { importar: true, upserts: [
        { id: 'ft1', type: 'receita', description: 'demo', value: 10, dueDate: '2026-01-01' },
        { id: 'mkq81zab', type: 'receita', description: 'Venda de peças', value: 330, dueDate: '2026-11-20', status: 'pago', payDate: '2026-11-20', clientId: 'c1' },
        { id: 'mx9k2a', type: 'despesa', description: 'outra versão', value: 1, dueDate: '2026-12-15' },
    ] });
    assert.deepEqual([r.incluidos, r.ignorados], [1, 2]);
});

T('conciliação aponta divergência e a correção automática resolve', async () => {
    let c = await R.conciliacao(db, TN, { inicio: '2026-11-01', fim: '2026-12-31' });
    assert.equal(c.ok, true);
    assert.deepEqual([c.banco.cobrancas_pagas, c.banco.valor_bruto, c.banco.taxas], [1, 900, 2.99]);
    assert.equal(c.caixa.entradas, Math.round((897.01 + 330) * 100) / 100);

    // cobrança paga que o ERP ainda não sincronizou + caixa apagado por engano
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, gateway_provider, valor, data_vencimento, data_pagamento, status, tenant_id)
        VALUES ('cob_2', 'CT-1', 'c1', 'asaas', 900, '2026-12-20', '2026-12-18', 'PAID', '${TN}')`);
    const venda = await db.dbGet(`SELECT id FROM fin_contas WHERE ref_externa = 'mkq81zab'`);
    await db.dbRun(`DELETE FROM fin_fluxo_caixa WHERE conta_id = ?`, [venda.id]);
    c = await R.conciliacao(db, TN, { inicio: '2026-11-01', fim: '2026-12-31' });
    assert.equal(c.ok, false);
    assert.deepEqual(c.divergencias.pagas_no_banco_sem_baixa.map(x => x.cobranca), ['cob_2']);
    assert.equal(c.divergencias.pagas_sem_caixa.length, 1);

    const fx = await R.corrigir(db, TN);
    assert.ok(fx.sincronizadas >= 1);
    c = await R.conciliacao(db, TN, { inicio: '2026-11-01', fim: '2026-12-31' });
    assert.equal(c.ok, true);
});
