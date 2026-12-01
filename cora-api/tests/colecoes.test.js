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
