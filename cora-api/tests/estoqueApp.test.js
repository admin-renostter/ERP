// Estoque pelo app do técnico: baixa de peça no chamado e entrada por leitura (com pedido de compra).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Campo, App;
const tec = { usuarioId: 'u_es1', nome: 'Téc A', papel: 'tech', tenantId: 'tnt_default' };
const outro = { usuarioId: 'u_es2', nome: 'Téc B', papel: 'tech', tenantId: 'tnt_default' };
const adm = { usuarioId: 'u_esadm', nome: 'Admin', papel: 'admin', tenantId: 'tnt_default' };
let n = 0; const uid = () => 'es_' + (++n) + '_abcdefgh';

const inv = async (id) => { const r = await db.dbGet(`SELECT dados FROM erp_colecoes WHERE tenant_id='tnt_default' AND colecao='inventory' AND id=?`, [id]); return typeof r.dados === 'string' ? JSON.parse(r.dados) : r.dados; };
const movs = async (campo, valor) => (await db.dbAll(`SELECT dados FROM erp_colecoes WHERE tenant_id='tnt_default' AND colecao='stock_movements' AND dados->>'${campo}' = ?`, [valor])).map((r) => (typeof r.dados === 'string' ? JSON.parse(r.dados) : r.dados));
const pedido = async (id) => { const r = await db.dbGet(`SELECT dados FROM erp_colecoes WHERE tenant_id='tnt_default' AND colecao='purchase_orders' AND id=?`, [id]); return typeof r.dados === 'string' ? JSON.parse(r.dados) : r.dados; };
const baixa = (ctx, chamadoId, produtoId, quantidade, extra) => Campo.sincronizar(db, ctx, [Object.assign({ uid: uid(), tipo: 'peca', chamadoId, produtoId, quantidade, em: new Date().toISOString() }, extra)]);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Campo = require('../services/campo/CampoService');
    App = require('../services/campo/AppTecnicoService');
    for (const [id, nome] of [['u_es1', 'Téc A'], ['u_es2', 'Téc B'], ['u_esadm', 'Admin']]) {
        await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES (?, ?, ?, ?, 'tech', 'x')`, [id, nome, nome, id + '@x.com']);
    }
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_es1', 'Cliente A Ltda', 'Cliente A', 'Rua A, 10')`);
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero) VALUES ('ch_es1', 'cli_es1', 'u_es1', 'Ar sem gelar', 'Aberto', 9201), ('ch_es2', 'cli_es1', 'u_es2', 'Barulho', 'Aberto', 9202), ('ch_es3', 'cli_es1', 'u_es1', 'Já fechado', 'Fechado', 9203)`);
    const col = (colecao, id, o) => db.dbRun(`INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por) VALUES ('tnt_default', ?, ?, ?::jsonb, 't', 't')`, [colecao, id, JSON.stringify(Object.assign({ id }, o))]);
    await col('inventory', 'inv_es1', { sku: 'CAP-35', barcode: '7891234567895', name: 'Capacitor 35uF', currentStock: 10, minStock: 3, salePrice: 45 });
    await col('inventory', 'inv_es2', { sku: 'GAS-R410', name: 'Gás R410A 1kg', currentStock: 3, minStock: 2 });
    await col('inventory', 'inv_es3', { sku: 'FIL-01', name: 'Filtro', currentStock: 0, minStock: 1 });
    await col('purchase_orders', 'po_es1', { number: 'PC-2026-0901', supplierId: 'sup1', supplierName: 'Fornecedor X', status: 'aberto',
        items: [{ productId: 'inv_es2', name: 'Gás R410A 1kg', sku: 'GAS-R410', qty: 5, recebido: 0, unitCost: 80 }] });
});
after(async () => { if (banco) await banco.descartar(); });

T('baixa: lança a peça no chamado, desconta o saldo, registra a saída pendente e deixa comentário interno', async () => {
    const [r] = await baixa(tec, 'ch_es1', 'inv_es1', 2);
    assert.equal(r.ok, true); assert.equal(r.saldoApos, 8); assert.equal(r.quantidade, 2);
    assert.equal((await inv('inv_es1')).currentStock, 8);
    const m = (await movs('ticketId', 'ch_es1'))[0];
    assert.equal(m.type, 'saida'); assert.equal(m.quantity, -2); assert.equal(m.status, 'pendente');
    assert.equal(m.unitPrice, 45); assert.equal(m.balanceAfter, 8); assert.equal(m.technicianId, 'u_es1');
    const c = await db.dbAll(`SELECT texto, interno FROM chamado_comentarios WHERE chamado_id = 'ch_es1'`);
    assert.ok(c.some((x) => /Insumo adicionado/.test(x.texto) && String(x.interno) !== '0'));
});

T('baixa: reenviar a mesma ação não baixa duas vezes', async () => {
    const a = { uid: uid(), tipo: 'peca', chamadoId: 'ch_es1', produtoId: 'inv_es1', quantidade: 1 };
    const [r1] = await Campo.sincronizar(db, tec, [a]);
    const [r2] = await Campo.sincronizar(db, tec, [a]);
    assert.equal(r1.ok, true); assert.equal(r2.repetida, true);
    assert.equal((await inv('inv_es1')).currentStock, 7);
});

T('baixa: saldo insuficiente, peça zerada e quantidade inválida são recusados e nada muda', async () => {
    const antes = (await inv('inv_es2')).currentStock;
    for (const [prod, qtd] of [['inv_es2', 99], ['inv_es3', 1], ['inv_es1', 0], ['inv_es1', 1.5], ['inv_es1', 5000], ['inv_es1', -1]]) {
        const [r] = await baixa(tec, 'ch_es1', prod, qtd);
        assert.equal(r.ok, false, `${prod} x ${qtd}`); assert.equal(r.permanente, true);
    }
    assert.equal((await inv('inv_es2')).currentStock, antes);
    assert.equal((await inv('inv_es3')).currentStock, 0);
    assert.equal((await movs('productId', 'inv_es3')).length, 0);
});

T('baixa: chamado de outro técnico, chamado fechado e peça inexistente são recusados', async () => {
    assert.equal((await baixa(tec, 'ch_es2', 'inv_es1', 1))[0].ok, false);
    const fechado = (await baixa(tec, 'ch_es3', 'inv_es1', 1))[0];
    assert.equal(fechado.ok, false); assert.match(fechado.erro, /Fechado/);
    assert.equal((await baixa(tec, 'ch_es1', 'inv_nao_existe', 1))[0].ok, false);
    assert.equal((await inv('inv_es1')).currentStock, 7);
});

T('baixa: duas baixas ao mesmo tempo nunca deixam o saldo negativo', async () => {
    const antes = (await inv('inv_es2')).currentStock; // 3
    const rs = await Promise.all([baixa(tec, 'ch_es1', 'inv_es2', 2), baixa(tec, 'ch_es1', 'inv_es2', 2)]);
    const oks = rs.map((x) => x[0]).filter((x) => x.ok);
    assert.equal(oks.length, 1);
    assert.equal((await inv('inv_es2')).currentStock, antes - 2);
});

T('entrada: só admin; dá entrada, registra movimento e é idempotente', async () => {
    await assert.rejects(() => App.registrarEntrada(db, tec, { uid: uid(), codigo: 'CAP-35', quantidade: 1 }), (e) => e.status === 403);
    const u = uid();
    const r1 = await App.registrarEntrada(db, adm, { uid: u, codigo: '7891234567895', quantidade: 5, nota: 'NF 123' });
    const r2 = await App.registrarEntrada(db, adm, { uid: u, codigo: '7891234567895', quantidade: 5, nota: 'NF 123' });
    assert.equal(r1.saldoApos, 12); assert.equal(r2.repetida, true);
    assert.equal((await inv('inv_es1')).currentStock, 12);
    const m = (await movs('type', 'entrada')).find((x) => x.productId === 'inv_es1');
    assert.equal(m.quantity, 5); assert.equal(m.invoiceNumber, 'NF 123'); assert.equal(m.origem, 'app-tecnico');
    await assert.rejects(() => App.registrarEntrada(db, adm, { uid: uid(), codigo: 'CAP-35', quantidade: 0 }), (e) => e.status === 400);
    await assert.rejects(() => App.registrarEntrada(db, adm, { uid: 'x', codigo: 'CAP-35', quantidade: 1 }), (e) => e.status === 400);
});

T('recebimento: confere contra o pedido, vira parcial e depois recebido, sem passar do que falta', async () => {
    assert.equal((await App.pedidosAbertos(db, adm))[0].numero, 'PC-2026-0901');
    await assert.rejects(() => App.pedidosAbertos(db, tec), (e) => e.status === 403);
    const base = (await inv('inv_es2')).currentStock;
    const r1 = await App.registrarEntrada(db, adm, { uid: uid(), codigo: 'GAS-R410', quantidade: 3, pedidoId: 'po_es1' });
    assert.equal(r1.pedido, 'PC-2026-0901'); assert.equal(r1.saldoApos, base + 3);
    let p = await pedido('po_es1');
    assert.equal(p.status, 'parcial'); assert.equal(p.items[0].recebido, 3);
    await assert.rejects(() => App.registrarEntrada(db, adm, { uid: uid(), codigo: 'GAS-R410', quantidade: 3, pedidoId: 'po_es1' }), (e) => e.status === 409 && /mais 2/.test(e.message));
    await App.registrarEntrada(db, adm, { uid: uid(), codigo: 'GAS-R410', quantidade: 2, pedidoId: 'po_es1' });
    p = await pedido('po_es1');
    assert.equal(p.status, 'recebido'); assert.equal(p.items[0].recebido, 5);
    await assert.rejects(() => App.registrarEntrada(db, adm, { uid: uid(), codigo: 'GAS-R410', quantidade: 1, pedidoId: 'po_es1' }), (e) => e.status === 409);
    assert.equal((await inv('inv_es2')).currentStock, base + 5);
});

T('recebimento: peça que não está no pedido é recusada e o estoque não muda', async () => {
    await db.dbRun(`INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por) VALUES ('tnt_default', 'purchase_orders', 'po_es2', ?::jsonb, 't', 't')`,
        [JSON.stringify({ id: 'po_es2', number: 'PC-2026-0902', status: 'aberto', items: [{ productId: 'inv_es2', name: 'Gás', qty: 1, recebido: 0 }] })]);
    const antes = (await inv('inv_es1')).currentStock;
    await assert.rejects(() => App.registrarEntrada(db, adm, { uid: uid(), codigo: 'CAP-35', quantidade: 1, pedidoId: 'po_es2' }), (e) => e.status === 409 && /não faz parte/.test(e.message));
    assert.equal((await inv('inv_es1')).currentStock, antes);
});

// ---- o app passa pelo servico de estoque (services/estoque.js) ----
const fs = require('fs');
const path = require('path');

test('AppTecnicoService nao mexe mais no saldo nem no historico por conta propria: tudo passa por services/estoque', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services/campo/AppTecnicoService.js'), 'utf8');
    assert.ok(/require\('\.\.\/estoque'\)/.test(src), 'nao importa o servico de estoque');
    assert.ok(!/stock_movements/.test(src), 'ainda grava o historico direto');
    assert.ok(!/jsonb_set\(/.test(src), 'ainda altera o saldo direto');
    assert.equal((src.match(/Estoque\.movimentar\(/g) || []).length, 2, 'baixa e entrada usam o servico');
});

T('baixa: o mesmo lancamento chegando de novo ao servico (queda depois de gravar) nao baixa duas vezes', async () => {
    const antes = (await inv('inv_es1')).currentStock;
    const ch = { id: 'ch_es1', numero: 9201 };
    const a = { uid: uid(), produtoId: 'inv_es1', quantidade: 2 };
    const r1 = await App.baixarPeca(db, tec, ch, a, new Date().toISOString());
    const r2 = await App.baixarPeca(db, tec, ch, a, new Date().toISOString());
    assert.equal(r2.movimentoId, r1.movimentoId); assert.equal(r2.saldoApos, r1.saldoApos);
    assert.equal((await inv('inv_es1')).currentStock, antes - 2);
    assert.equal((await movs('id', r1.movimentoId)).length, 1);
});

T('entrada: se o pedido de compra mudar durante a leitura, o saldo e o movimento nao entram (mesma transacao)', async () => {
    await db.dbRun(`INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por) VALUES ('tnt_default', 'purchase_orders', 'po_es3', ?::jsonb, 't', 't')`,
        [JSON.stringify({ id: 'po_es3', number: 'PC-2026-0903', status: 'aberto', items: [{ productId: 'inv_es2', name: 'Gás', qty: 4, recebido: 0 }] })]);
    const antes = (await inv('inv_es2')).currentStock;
    // outra pessoa mexe no pedido logo depois de o app le-lo
    const mexe = Object.assign({}, db, {
        dbGet: async (sql, p) => {
            const r = await db.dbGet(sql, p);
            if (/purchase_orders/.test(sql)) await db.dbRun(`UPDATE erp_colecoes SET dados = jsonb_set(dados, '{obs}', '"mudou"') WHERE tenant_id = 'tnt_default' AND colecao = 'purchase_orders' AND id = 'po_es3'`);
            return r;
        },
    });
    const u = uid();
    await assert.rejects(() => App.registrarEntrada(mexe, adm, { uid: u, codigo: 'GAS-R410', quantidade: 1, pedidoId: 'po_es3' }), (e) => e.status === 409 && /mudou/.test(e.message));
    assert.equal((await inv('inv_es2')).currentStock, antes);
    assert.equal((await pedido('po_es3')).items[0].recebido, 0);
    assert.equal((await movs('purchaseOrderId', 'po_es3')).length, 0);
});
