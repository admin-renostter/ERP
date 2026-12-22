// Onda 1: coleções que eram só do navegador agora gravadas no banco (erp_colecoes).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, C;
const TN = 'tnt_default';
const ADM = { role: 'admin', userId: 'u_a', userName: 'Ana' };
const TEC = { role: 'tech', userId: 'u_t', userName: 'Tiago' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    C = require('../services/colecoes');
});
after(async () => { if (banco) await banco.descartar(); });

T('lote: inclui, altera e exclui; carga devolve na ordem de inclusão', async () => {
    let r = await C.gravarLote(db, TN, ADM, 'inventory', { upserts: [
        { id: 'p_a1x', sku: 'GS001', name: 'Gás R-410A', quantity: 10 },
        { id: 'p_b2y', sku: 'CP45', name: 'Capacitor 45uF', quantity: 4 },
    ] });
    assert.equal(r.gravados, 2);
    await new Promise(res => setTimeout(res, 15));
    await C.gravarLote(db, TN, TEC, 'inventory', { upserts: [{ id: 'p_a1x', sku: 'GS001', name: 'Gás R-410A', quantity: 7 }] });
    let d = await C.carregar(db, TN, ADM, ['inventory']);
    assert.deepEqual(d.inventory.map(x => [x.id, x.quantity]), [['p_b2y', 4], ['p_a1x', 7]]);

    await assert.rejects(C.gravarLote(db, TN, TEC, 'inventory', { deletes: ['p_b2y'] }), /não pode excluir/);
    r = await C.gravarLote(db, TN, ADM, 'inventory', { deletes: ['p_b2y'] });
    assert.equal(r.excluidos, 1);
    d = await C.carregar(db, TN, ADM, ['inventory']);
    assert.deepEqual(d.inventory.map(x => x.id), ['p_a1x']);
    const linha = await db.dbGet(`SELECT atualizado_por, excluido_em FROM erp_colecoes WHERE id = 'p_b2y'`);
    assert.ok(linha.excluido_em, 'exclusão é lógica (recuperável)');
    assert.equal(linha.atualizado_por, 'Ana');
});

T('permissões: técnico não grava fornecedor nem lê auditoria; auditoria só aceita inclusão', async () => {
    await assert.rejects(C.gravarLote(db, TN, TEC, 'suppliers', { upserts: [{ id: 's_x1', name: 'Frigelar' }] }), /não pode alterar fornecedor/);
    await C.gravarLote(db, TN, TEC, 'auditlog', { upserts: [{ id: 'al_k9', action: 'login', userId: 'u_t' }] });
    const t = await C.carregar(db, TN, TEC, ['auditlog', 'inventory']);
    assert.equal(t.auditlog, undefined, 'técnico não recebe a auditoria');
    assert.ok(Array.isArray(t.inventory));
    await assert.rejects(C.gravarLote(db, TN, ADM, 'auditlog', { upserts: [{ id: 'al_k9', action: 'apagado' }] }), /não pode ser alterado/);
    await assert.rejects(C.gravarLote(db, TN, ADM, 'auditlog', { deletes: ['al_k9'] }), /não pode ser excluído/);
    await assert.rejects(C.gravarLote(db, TN, ADM, 'nao_existe', { upserts: [{ id: 'z' }] }), /desconhecida/);
    await assert.rejects(C.gravarLote(db, TN, ADM, 'inventory', { upserts: [{ name: 'sem id' }] }), /sem id/);
});

T('importação do navegador: ignora demonstração, não sobrescreve o banco, respeita permissão', async () => {
    const r = await C.importar(db, TN, TEC, {
        inventory: [{ id: 'inv1', name: 'demo' }, { id: 'p_a1x', name: 'versão velha do navegador', quantity: 99 }, { id: 'mkq81z2ab', name: 'Filtro G4', quantity: 3 }],
        suppliers: [{ id: 'mkq81z2ac', name: 'Fornecedor local' }],
    });
    assert.deepEqual(r.inventory, { enviados: 3, importados: 1, ja_existiam: 1, demonstracao: 1 });
    assert.equal(r.suppliers.sem_permissao, true);
    const d = await C.carregar(db, TN, ADM, ['inventory']);
    assert.equal(d.inventory.find(x => x.id === 'p_a1x').quantity, 7, 'banco prevalece');
    assert.ok(d.inventory.find(x => x.id === 'mkq81z2ab'));
    assert.ok(!d.inventory.find(x => x.id === 'inv1'));
    const cont = await C.contagem(db, TN);
    assert.equal(cont.inventory, 2);
    assert.equal(cont.suppliers, 0);
});

T('empresas separadas: um tenant não vê o outro', async () => {
    await C.gravarLote(db, 'tnt_outra', ADM, 'inventory', { upserts: [{ id: 'p_out1', name: 'Outra empresa' }] });
    const d = await C.carregar(db, TN, ADM, ['inventory']);
    assert.ok(!d.inventory.find(x => x.id === 'p_out1'));
});

T('contratos para as telas antigas: vêm da tabela contratos; técnico não vê valor', async () => {
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('c_ctr', 'Padaria Boa', '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, sla_resposta_horas, sla_resolucao_horas, itens_json, tenant_id)
        VALUES ('CT-X1', 'c_ctr', 'PMOC mensal', 'pmoc', 900, 'monthly', 'Ativo', '2026-12-01', '2027-11-30', 4, 16, ?, '${TN}')`,
        [JSON.stringify([{ servico: 'pmoc', nome: 'PMOC' }, { servico: 'higienizacao', nome: 'Higienização' }])]);
    const a = (await C.contratosResumo(db, TN, ADM)).find(x => x.id === 'CT-X1');
    assert.deepEqual([a.clientId, a.clientName, a.status, a.type, a.slaH, a.value, a.startDate], ['c_ctr', 'Padaria Boa', 'ativo', 'pmoc', '4/16', 900, '2026-12-01']);
    assert.deepEqual(a.servicos, ['PMOC', 'Higienização']);
    const t = (await C.contratosResumo(db, TN, TEC)).find(x => x.id === 'CT-X1');
    assert.equal(t.value, undefined);
});

T('pedido de compra: gestão grava e lê, técnico não grava nem lê, só admin exclui', async () => {
    const pc = { id: 'pc_x1', number: 'PC-2026-001', status: 'aberto', items: [{ productId: 'p_a1x', qty: 4, recebido: 0 }] };
    await C.gravarLote(db, TN, ADM, 'purchase_orders', { upserts: [pc] });
    await assert.rejects(C.gravarLote(db, TN, TEC, 'purchase_orders', { upserts: [{ ...pc, status: 'recebido' }] }), /não pode alterar/);
    const t = await C.carregar(db, TN, TEC, ['purchase_orders']);
    assert.equal(t.purchase_orders, undefined, 'técnico não recebe pedidos de compra');
    const a = await C.carregar(db, TN, ADM, ['purchase_orders']);
    assert.equal(a.purchase_orders.length, 1);
    await assert.rejects(C.gravarLote(db, TN, TEC, 'purchase_orders', { deletes: ['pc_x1'] }), /não pode excluir/);
});
