'use strict';
// Fase 3.1 em PostgreSQL de verdade: a trava da linha (FOR UPDATE), a transacao e o rollback.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Estoque;
const tenant = 'tnt_default';
const tec = { tenantId: tenant, usuarioId: 'u_es1', nome: 'Téc Estoque', papel: 'tecnico' };
const adm = { tenantId: tenant, usuarioId: 'u_esadm', nome: 'Admin Estoque', papel: 'admin' };
let n = 0; const uid = () => 'es_' + (++n) + '_abcdefgh';
const saida = (produtoId, extra = {}) => ({ produtoId, tipo: 'saida', quantidade: 1, origem: { tipo: 'chamado', id: 'ch_es1' }, uid: uid(), ...extra });

async function criarPeca(id, saldo, extra = {}) {
    await db.dbRun(
        `INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por) VALUES (?, 'inventory', ?, ?::jsonb, 't', 't')`,
        [tenant, id, JSON.stringify({ id, name: 'Peça ' + id, sku: 'SKU-' + id, currentStock: saldo, minStock: 1, costPrice: 10, ...extra })]);
}
const saldoDe = async (id) => Number((await db.dbGet(
    `SELECT dados->>'currentStock' AS s FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'inventory' AND id = ?`, [tenant, id])).s);
const contarMov = async (id) => Number((await db.dbGet(
    `SELECT COUNT(*) AS n FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'stock_movements' AND dados->>'productId' = ?`, [tenant, id])).n);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Estoque = require('../services/estoque');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_es1', 'Cliente Estoque', 'Cliente Estoque', 'Rua E, 1')`);
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, titulo, status, numero) VALUES ('ch_es1', 'cli_es1', 'Troca de capacitor', 'Aberto', 9201)`);
});
after(async () => { if (banco) await banco.descartar(); });

T('estoque PG: saida de chamado baixa o saldo, grava o historico e a auditoria', async () => {
    await criarPeca('pg1', 5);
    const r = await Estoque.movimentar(db, tec, saida('pg1', { quantidade: 2 }));
    assert.equal(r.saldoAntes, 5); assert.equal(r.saldoDepois, 3);
    assert.equal(await saldoDe('pg1'), 3);
    const m = (await db.dbGet(`SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'stock_movements' AND id = ?`, [tenant, r.movimentacao.id])).dados;
    assert.equal(m.type, 'saida'); assert.equal(m.quantity, -2); assert.equal(m.balanceAfter, 3); assert.equal(m.ticketId, 'ch_es1');
    const aud = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'estoque_movimentacao'`);
    assert.ok(Number(aud.n) >= 1);
});

T('estoque PG: cinco pedidos ao mesmo tempo para tres pecas: tres passam, dois recebem 409, saldo termina em zero', async () => {
    await criarPeca('pg2', 3);
    const rs = await Promise.allSettled(Array.from({ length: 5 }, () => Estoque.movimentar(db, tec, saida('pg2'))));
    assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 3);
    const recusados = rs.filter((r) => r.status === 'rejected');
    assert.equal(recusados.length, 2);
    assert.ok(recusados.every((r) => r.reason.status === 409 && r.reason.code === 'SALDO_INSUFICIENTE'));
    assert.equal(await saldoDe('pg2'), 0);
    assert.equal(await contarMov('pg2'), 3);
});

T('estoque PG: o mesmo pedido enviado varias vezes ao mesmo tempo baixa o saldo uma vez so', async () => {
    await criarPeca('pg3', 10);
    const pedido = saida('pg3', { quantidade: 4 });
    const rs = await Promise.all(Array.from({ length: 4 }, () => Estoque.movimentar(db, tec, { ...pedido })));
    assert.equal(rs.filter((r) => !r.repetido).length, 1);
    assert.equal(rs.filter((r) => r.repetido).length, 3);
    assert.ok(rs.every((r) => r.saldoDepois === 6));
    assert.equal(await saldoDe('pg3'), 6);
    assert.equal(await contarMov('pg3'), 1);
});

T('estoque PG: se gravar o historico falhar, o saldo volta (rollback de verdade)', async () => {
    await criarPeca('pg4', 5);
    const quebrado = { ...db, transacao: (fn) => db.transacao((tx) => fn({ ...tx,
        dbRun: (sql, p) => (/INSERT INTO erp_colecoes/.test(sql) ? Promise.reject(new Error('falha simulada')) : tx.dbRun(sql, p)) })) };
    await assert.rejects(Estoque.movimentar(quebrado, tec, saida('pg4', { quantidade: 2 })), /falha simulada/);
    assert.equal(await saldoDe('pg4'), 5);
    assert.equal(await contarMov('pg4'), 0);
    // a conexao voltou limpa para o pool: o proximo pedido funciona
    await Estoque.movimentar(db, tec, saida('pg4', { quantidade: 2 }));
    assert.equal(await saldoDe('pg4'), 3);
});

T('estoque PG: entrada com casas decimais, ajuste do admin e recusa sem permissao', async () => {
    await criarPeca('pg5', 0.1);
    await Estoque.movimentar(db, adm, { produtoId: 'pg5', tipo: 'entrada', quantidade: 0.2, origem: { tipo: 'compra', id: 'oc1' }, fornecedorId: 'f1', notaFiscal: 'NF-9', uid: uid() });
    assert.equal(await saldoDe('pg5'), 0.3);
    await Estoque.movimentar(db, adm, { produtoId: 'pg5', tipo: 'ajuste', quantidade: -0.3, origem: { tipo: 'inventario' }, motivo: 'contagem', uid: uid() });
    assert.equal(await saldoDe('pg5'), 0);
    await assert.rejects(Estoque.movimentar(db, tec, { produtoId: 'pg5', tipo: 'entrada', quantidade: 1, origem: { tipo: 'compra' }, uid: uid() }), (e) => e.status === 403);
    assert.equal(await saldoDe('pg5'), 0);
});

T('estoque PG: chamado inexistente e peca de outra empresa nao movimentam nada', async () => {
    await criarPeca('pg6', 5);
    await assert.rejects(Estoque.movimentar(db, tec, saida('pg6', { origem: { tipo: 'chamado', id: 'ch_fantasma' } })), (e) => e.status === 404);
    await assert.rejects(Estoque.movimentar(db, { ...tec, tenantId: 'tnt_outra' }, saida('pg6')), (e) => e.status === 404);
    assert.equal(await saldoDe('pg6'), 5);
    assert.equal(await contarMov('pg6'), 0);
});

T('estoque PG: historico da peca vem do mais recente para o mais antigo', async () => {
    await criarPeca('pg7', 10);
    const a = await Estoque.movimentar(db, tec, saida('pg7'));
    await new Promise((r) => setTimeout(r, 15));
    const b = await Estoque.movimentar(db, tec, saida('pg7'));
    const h = await Estoque.historico(db, tec, 'pg7');
    assert.equal(h.produto.saldo, 8);
    assert.deepEqual(h.movimentacoes.map((m) => m.id), [b.movimentacao.id, a.movimentacao.id]);
});

// ---------- Fase 3.5: devolucao das pecas pendentes ao fechar o chamado (SQL real: FOR UPDATE, ORDER BY, || e ->>) ----------
const novoChamado = (id, numero) => db.dbRun(
    `INSERT INTO chamados (id, cliente_id, titulo, status, numero) VALUES (?, 'cli_es1', 'Chamado de devolucao', 'Aberto', ?)`, [id, numero]);
const movimento = async (id) => (await db.dbGet(
    `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'stock_movements' AND id = ?`, [tenant, id])).dados;

T('estoque PG: devolver pendentes devolve o saldo, expira so as pendentes do chamado e repetir nao devolve de novo', async () => {
    await novoChamado('ch_es2', 9202);
    await criarPeca('pg8', 5); await criarPeca('pg9', 4);
    const origem = { tipo: 'chamado', id: 'ch_es2' };
    const m1 = await Estoque.movimentar(db, tec, saida('pg8', { quantidade: 2, origem }));
    const m2 = await Estoque.movimentar(db, tec, saida('pg9', { quantidade: 1, origem }));
    const m3 = await Estoque.movimentar(db, tec, saida('pg9', { quantidade: 1, origem }));
    const outro = await Estoque.movimentar(db, tec, saida('pg8', { quantidade: 1 })); // chamado ch_es1
    await db.dbRun(
        `UPDATE erp_colecoes SET dados = jsonb_set(dados, '{status}', '"aprovado"') WHERE tenant_id = ? AND colecao = 'stock_movements' AND id = ?`,
        [tenant, m3.movimentacao.id]);
    assert.equal(await saldoDe('pg8'), 2);
    assert.equal(await saldoDe('pg9'), 2);

    const r = await Estoque.devolverPendentes(db, tec, 'ch_es2', { motivo: 'Chamado 9202 fechado sem aprovação' });
    assert.equal(r.total, 2);
    assert.equal(await saldoDe('pg8'), 4, 'voltaram as 2 do chamado; a 1 do outro chamado continua baixada');
    assert.equal(await saldoDe('pg9'), 3, 'voltou a pendente; a aprovada continua baixada');
    const a = await movimento(m1.movimentacao.id);
    assert.equal(a.status, 'expirado'); assert.equal(a.estornado, true); assert.equal(a.quantity, -2);
    assert.equal(a.motivo, 'Chamado 9202 fechado sem aprovação'); assert.ok(a.estornadoEm);
    assert.equal(a.ticketId, 'ch_es2', 'o restante do registro original foi preservado');
    assert.equal((await movimento(m2.movimentacao.id)).status, 'expirado');
    assert.equal((await movimento(m3.movimentacao.id)).status, 'aprovado');
    assert.equal((await movimento(outro.movimentacao.id)).status, 'pendente');
    const aud = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'estoque_devolucao_chamado'`);
    assert.ok(Number(aud.n) >= 1);

    const r2 = await Estoque.devolverPendentes(db, tec, 'ch_es2');
    assert.equal(r2.total, 0);
    assert.equal(await saldoDe('pg8'), 4);
});

T('estoque PG: tres pedidos de devolucao ao mesmo tempo devolvem o saldo uma vez so', async () => {
    await novoChamado('ch_es3', 9203);
    await criarPeca('pg10', 5);
    await Estoque.movimentar(db, tec, saida('pg10', { quantidade: 2, origem: { tipo: 'chamado', id: 'ch_es3' } }));
    assert.equal(await saldoDe('pg10'), 3);
    const rs = await Promise.all([1, 2, 3].map(() => Estoque.devolverPendentes(db, tec, 'ch_es3')));
    assert.equal(rs.reduce((t, r) => t + r.total, 0), 1);
    assert.equal(await saldoDe('pg10'), 5);
});

T('estoque PG: se gravar a movimentacao falhar no meio da devolucao, nenhum saldo muda (rollback de verdade)', async () => {
    await novoChamado('ch_es4', 9204);
    await criarPeca('pg11', 5); await criarPeca('pg12', 5);
    const origem = { tipo: 'chamado', id: 'ch_es4' };
    const a = await Estoque.movimentar(db, tec, saida('pg11', { quantidade: 1, origem }));
    const b = await Estoque.movimentar(db, tec, saida('pg12', { quantidade: 2, origem }));
    const quebrado = { ...db, transacao: (fn) => db.transacao((tx) => fn({ ...tx,
        dbRun: (sql, p) => (/dados = dados \|\|/.test(sql) ? Promise.reject(new Error('falha simulada')) : tx.dbRun(sql, p)) })) };
    await assert.rejects(Estoque.devolverPendentes(quebrado, tec, 'ch_es4'), /falha simulada/);
    assert.equal(await saldoDe('pg11'), 4); assert.equal(await saldoDe('pg12'), 3);
    assert.equal((await movimento(a.movimentacao.id)).status, 'pendente');
    assert.equal((await movimento(b.movimentacao.id)).status, 'pendente');
    // a conexao voltou limpa para o pool: agora funciona
    assert.equal((await Estoque.devolverPendentes(db, tec, 'ch_es4')).total, 2);
    assert.equal(await saldoDe('pg11'), 5); assert.equal(await saldoDe('pg12'), 5);
});

T('estoque PG: devolver pendentes — chamado de outra empresa e perfil sem acesso nao devolvem nada', async () => {
    await assert.rejects(Estoque.devolverPendentes(db, { ...tec, tenantId: 'tnt_outra' }, 'ch_es2'), (e) => e.status === 404);
    await assert.rejects(Estoque.devolverPendentes(db, { ...tec, papel: 'cliente' }, 'ch_es2'), (e) => e.status === 403);
});

// ---- opcoes do servico usadas pelo app do tecnico (precoUnitario, extras, antesDeGravar) ----
T('estoque PG: precoUnitario e extras entram no registro, mas o que e do servico nao se sobrescreve', async () => {
    await criarPeca('pgapp1', 5, { costPrice: 10 });
    const r = await Estoque.movimentar(db, tec, saida('pgapp1', {
        quantidade: 2, precoUnitario: 45, motivo: 'Pelo app',
        extras: { origem: 'app-tecnico', ticketNum: 9201, technicianId: 'u_es1', technicianName: 'Téc', id: 'sm_hack', quantity: 999, balanceAfter: 999, type: 'entrada', createdBy: 'outro' },
    }));
    const m = r.movimentacao;
    assert.equal(m.unitPrice, 45); assert.equal(m.origem, 'app-tecnico'); assert.equal(m.ticketNum, 9201);
    assert.equal(m.technicianId, 'u_es1'); assert.equal(m.technicianName, 'Téc'); assert.equal(m.notes, 'Pelo app');
    assert.notEqual(m.id, 'sm_hack'); assert.equal(m.quantity, -2); assert.equal(m.balanceAfter, 3);
    assert.equal(m.type, 'saida'); assert.equal(m.createdBy, 'u_es1');
    assert.equal(await saldoDe('pgapp1'), 3);
    // sem precoUnitario, a saida de chamado continua usando o custo da peca
    const r2 = await Estoque.movimentar(db, tec, saida('pgapp1'));
    assert.equal(r2.movimentacao.unitPrice, 10);
});

T('estoque PG: antesDeGravar roda dentro da transacao; se falhar nada fica gravado; pedido repetido nao roda de novo', async () => {
    await criarPeca('pgapp2', 5);
    await db.dbRun(`INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por) VALUES (?, 'purchase_orders', 'po_pgapp2', ?::jsonb, 't', 't')`,
        [tenant, JSON.stringify({ id: 'po_pgapp2', recebido: 0 })]);
    const marca = (v) => async (tx) => {
        await tx.dbRun(`UPDATE erp_colecoes SET dados = jsonb_set(dados, '{recebido}', to_jsonb(?::int)) WHERE tenant_id = ? AND colecao = 'purchase_orders' AND id = 'po_pgapp2'`, [v, tenant]);
    };
    const recebido = async () => Number((await db.dbGet(
        `SELECT dados->>'recebido' AS r FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'purchase_orders' AND id = 'po_pgapp2'`, [tenant])).r);
    const entrada = (extra = {}) => ({ produtoId: 'pgapp2', tipo: 'entrada', quantidade: 2, origem: { tipo: 'compra', id: 'po_pgapp2' }, uid: uid(), ...extra });

    // 1) o gancho grava e depois falha: nem o pedido de compra, nem o saldo, nem o historico mudam
    await assert.rejects(Estoque.movimentar(db, adm, entrada({ antesDeGravar: async (tx) => { await marca(7)(tx); throw new Error('gancho falhou'); } })), /gancho falhou/);
    assert.equal(await saldoDe('pgapp2'), 5); assert.equal(await recebido(), 0); assert.equal(await contarMov('pgapp2'), 0);

    // 2) gancho ok: pedido, saldo e historico entram juntos
    const pedido = entrada({ antesDeGravar: marca(2) });
    const r = await Estoque.movimentar(db, adm, pedido);
    assert.equal(r.repetido, false);
    assert.equal(await saldoDe('pgapp2'), 7); assert.equal(await recebido(), 2); assert.equal(await contarMov('pgapp2'), 1);

    // 3) o mesmo pedido de novo: devolve o resultado anterior, nao mexe no saldo e nao roda o gancho
    let rodou = 0;
    const r2 = await Estoque.movimentar(db, adm, { ...pedido, antesDeGravar: async () => { rodou++; } });
    assert.equal(r2.repetido, true); assert.equal(rodou, 0);
    assert.equal(await saldoDe('pgapp2'), 7); assert.equal(await contarMov('pgapp2'), 1);
});
