'use strict';
// Fase 3.1: regras do estoque no servidor (services/estoque.js). Banco falso com transacao de verdade:
// pedidos entram um de cada vez (como o SELECT ... FOR UPDATE) e um erro desfaz tudo (ROLLBACK).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
require('./_stubs');
const Estoque = require('../services/estoque');

const T = 'tnt_a';
const admin = { tenantId: T, usuarioId: 'u_admin', nome: 'Ana Admin', papel: 'admin' };
const tecnico = { tenantId: T, usuarioId: 'u_tec', nome: 'Tiago Tecnico', papel: 'tecnico' };
const financeiro = { tenantId: T, usuarioId: 'u_fin', nome: 'Fabio Fin', papel: 'financeiro' };
const leitor = { tenantId: T, usuarioId: 'u_x', nome: 'Visitante', papel: 'cliente' };
let seq = 0;
const uid = () => `uid-teste-${++seq}-${Math.random().toString(36).slice(2, 8)}`;
const saida = (extra = {}) => ({ produtoId: 'p1', tipo: 'saida', quantidade: 1, origem: { tipo: 'chamado', id: 'ch1' }, uid: uid(), ...extra });

function bancoFalso({ saldo = 5, chamados = ['ch1'], semTransacao = false } = {}) {
    const est = {
        inventory: new Map([[`${T}|p1`, { id: 'p1', name: 'Compressor 12000', sku: 'CMP-12', currentStock: saldo, minStock: 2, costPrice: 100 }]]),
        stock_movements: new Map(),
        chamados: new Set(chamados.map((c) => `${T}|${c}`)),
        auditoria: [], ordem: [], falharInsert: false,
    };
    const clone = () => ({ inventory: new Map([...est.inventory].map(([k, v]) => [k, { ...v }])), stock_movements: new Map([...est.stock_movements]) });
    function exec(sql, p) {
        const s = sql.replace(/\s+/g, ' ');
        if (/logs_auditoria/.test(s)) { est.auditoria.push({ sql: s, p }); est.ordem.push('auditoria'); return { rows: [], changes: 1 }; }
        if (/FROM erp_colecoes/.test(s) && /colecao = 'inventory'/.test(s)) {
            const r = est.inventory.get(`${p[0]}|${p[1]}`);
            return { row: r ? { dados: { ...r } } : undefined };
        }
        if (/FROM erp_colecoes/.test(s) && /colecao = 'stock_movements'/.test(s) && /AND id = \?/.test(s)) {
            const r = est.stock_movements.get(`${p[0]}|${p[1]}`);
            return { row: r ? { dados: r } : undefined };
        }
        if (/FROM erp_colecoes/.test(s) && /colecao = 'stock_movements'/.test(s)) {
            const lista = [...est.stock_movements.entries()].filter(([k, m]) => k.startsWith(p[0] + '|') && m.productId === p[1])
                .map(([, m]) => ({ dados: m })).sort((a, b) => (a.dados.createdAt < b.dados.createdAt ? 1 : -1) * (/ASC\b/.test(s) ? -1 : 1)).slice(0, p[2]);
            return { rows: lista };
        }
        if (/FROM chamados/.test(s)) return { row: est.chamados.has(`${p[1]}|${p[0]}`) ? { id: p[0] } : undefined };
        if (/^UPDATE erp_colecoes SET dados = jsonb_set/.test(s)) {
            const k = `${p[2]}|${p[3]}`; est.inventory.get(k).currentStock = p[0]; est.ordem.push('update'); return { changes: 1 };
        }
        if (/^INSERT INTO erp_colecoes/.test(s) && /stock_movements/.test(s)) {
            if (est.falharInsert) throw new Error('disco cheio');
            est.stock_movements.set(`${p[0]}|${p[1]}`, JSON.parse(p[2])); est.ordem.push('insert'); return { changes: 1 };
        }
        throw new Error('SQL nao previsto no banco falso: ' + s.slice(0, 80));
    }
    const interface_ = (a) => ({
        dbGet: async (sql, p = []) => exec(sql, p).row,
        dbAll: async (sql, p = []) => exec(sql, p).rows || [],
        dbRun: async (sql, p = []) => exec(sql, p),
    });
    let fila = Promise.resolve();
    const db = { ...interface_(), est };
    if (!semTransacao) {
        db.transacao = (fn) => {
            const rodar = async () => {
                const antes = clone();
                try { const r = await fn(interface_()); est.ordem.push('commit'); return r; }
                catch (e) { est.inventory = antes.inventory; est.stock_movements = antes.stock_movements; est.ordem.push('rollback'); throw e; }
            };
            const prox = fila.then(rodar, rodar); fila = prox.catch(() => {}); return prox;
        };
    }
    return db;
}
const saldoDe = (db) => db.est.inventory.get(`${T}|p1`).currentStock;

test('estoque: saida de chamado baixa o saldo e grava origem, quem fez e saldo antes/depois', async () => {
    const db = bancoFalso({ saldo: 5 });
    const r = await Estoque.movimentar(db, tecnico, saida({ quantidade: 2 }));
    assert.equal(r.repetido, false);
    assert.equal(saldoDe(db), 3);
    const m = r.movimentacao;
    assert.equal(m.type, 'saida'); assert.equal(m.quantity, -2);
    assert.equal(m.balanceBefore, 5); assert.equal(m.balanceAfter, 3);
    assert.equal(m.origem, 'chamado'); assert.equal(m.origemId, 'ch1'); assert.equal(m.ticketId, 'ch1');
    assert.equal(m.createdBy, 'u_tec'); assert.equal(m.createdByName, 'Tiago Tecnico');
    assert.equal(m.status, 'pendente'); assert.equal(m.productSku, 'CMP-12');
    assert.equal(db.est.stock_movements.size, 1);
});

test('estoque: o saldo grava junto com o historico e a auditoria vem DEPOIS do commit', async () => {
    const db = bancoFalso();
    await Estoque.movimentar(db, admin, saida());
    assert.deepEqual(db.est.ordem, ['update', 'insert', 'commit', 'auditoria']);
    assert.equal(db.est.auditoria.length, 1);
});

test('estoque: saida maior que o saldo e recusada (409) e nada muda', async () => {
    const db = bancoFalso({ saldo: 2 });
    await assert.rejects(Estoque.movimentar(db, tecnico, saida({ quantidade: 3 })), (e) => e.status === 409 && e.code === 'SALDO_INSUFICIENTE' && /há 2/.test(e.message));
    assert.equal(saldoDe(db), 2);
    assert.equal(db.est.stock_movements.size, 0);
    assert.equal(db.est.auditoria.length, 0);
});

test('estoque: pode zerar o saldo, mas nunca passar de zero', async () => {
    const db = bancoFalso({ saldo: 2 });
    await Estoque.movimentar(db, tecnico, saida({ quantidade: 2 }));
    assert.equal(saldoDe(db), 0);
    await assert.rejects(Estoque.movimentar(db, tecnico, saida({ quantidade: 0.001 })), (e) => e.status === 409);
    assert.equal(saldoDe(db), 0);
});

test('estoque: o mesmo pedido repetido (mesmo uid) nao baixa duas vezes', async () => {
    const db = bancoFalso({ saldo: 5 });
    const pedido = saida({ quantidade: 2 });
    const a = await Estoque.movimentar(db, tecnico, pedido);
    const b = await Estoque.movimentar(db, tecnico, { ...pedido });
    assert.equal(a.repetido, false); assert.equal(b.repetido, true);
    assert.equal(b.movimentacao.id, a.movimentacao.id);
    assert.equal(b.saldoDepois, 3);
    assert.equal(saldoDe(db), 3);
    assert.equal(db.est.stock_movements.size, 1);
    assert.equal(db.est.auditoria.length, 1);
});

test('estoque: dois pedidos iguais ao mesmo tempo baixam uma vez so', async () => {
    const db = bancoFalso({ saldo: 5 });
    const pedido = saida({ quantidade: 2 });
    const rs = await Promise.all([Estoque.movimentar(db, tecnico, pedido), Estoque.movimentar(db, tecnico, { ...pedido })]);
    assert.equal(rs.filter((r) => r.repetido).length, 1);
    assert.equal(saldoDe(db), 3);
    assert.equal(db.est.stock_movements.size, 1);
});

test('estoque: cinco tecnicos disputando tres pecas ao mesmo tempo: tres conseguem, dois recebem 409', async () => {
    const db = bancoFalso({ saldo: 3 });
    const rs = await Promise.allSettled(Array.from({ length: 5 }, () => Estoque.movimentar(db, tecnico, saida())));
    assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 3);
    const recusados = rs.filter((r) => r.status === 'rejected');
    assert.equal(recusados.length, 2);
    assert.ok(recusados.every((r) => r.reason.status === 409));
    assert.equal(saldoDe(db), 0);
    assert.equal(db.est.stock_movements.size, 3);
});

test('estoque: mesmo uid de pessoas diferentes sao pedidos diferentes', async () => {
    const db = bancoFalso({ saldo: 5 });
    const u = uid();
    await Estoque.movimentar(db, tecnico, saida({ uid: u }));
    await Estoque.movimentar(db, admin, saida({ uid: u }));
    assert.equal(saldoDe(db), 3);
    assert.equal(db.est.stock_movements.size, 2);
});

test('estoque: erro ao gravar o historico desfaz o saldo (rollback) e nao audita', async () => {
    const db = bancoFalso({ saldo: 5 });
    db.est.falharInsert = true;
    await assert.rejects(Estoque.movimentar(db, tecnico, saida({ quantidade: 2 })), /disco cheio/);
    assert.equal(saldoDe(db), 5);
    assert.equal(db.est.stock_movements.size, 0);
    assert.equal(db.est.auditoria.length, 0);
    assert.ok(db.est.ordem.includes('rollback'));
});

test('estoque: tecnico so da baixa em chamado; perda, uso interno e entrada sao da gestao', async () => {
    const db = bancoFalso({ saldo: 5 });
    await Estoque.movimentar(db, tecnico, saida());
    await assert.rejects(Estoque.movimentar(db, tecnico, saida({ origem: { tipo: 'perda' } })), (e) => e.status === 403);
    await assert.rejects(Estoque.movimentar(db, tecnico, { produtoId: 'p1', tipo: 'entrada', quantidade: 1, origem: { tipo: 'compra' }, uid: uid() }), (e) => e.status === 403);
    await Estoque.movimentar(db, financeiro, saida({ origem: { tipo: 'perda' } }));
    await Estoque.movimentar(db, financeiro, { produtoId: 'p1', tipo: 'entrada', quantidade: 1, origem: { tipo: 'compra' }, uid: uid() });
    assert.equal(saldoDe(db), 4);
});

test('estoque: ajuste e so do admin e exige motivo', async () => {
    const db = bancoFalso({ saldo: 5 });
    const ajuste = (extra) => ({ produtoId: 'p1', tipo: 'ajuste', quantidade: -2, origem: { tipo: 'inventario' }, motivo: 'contagem física', uid: uid(), ...extra });
    await assert.rejects(Estoque.movimentar(db, financeiro, ajuste()), (e) => e.status === 403);
    await assert.rejects(Estoque.movimentar(db, tecnico, ajuste()), (e) => e.status === 403);
    await assert.rejects(Estoque.movimentar(db, admin, ajuste({ motivo: '' })), (e) => e.code === 'MOTIVO_OBRIGATORIO');
    const r = await Estoque.movimentar(db, admin, ajuste());
    assert.equal(r.movimentacao.type, 'ajuste'); assert.equal(r.movimentacao.quantity, -2); assert.equal(r.movimentacao.notes, 'contagem física');
    assert.equal(saldoDe(db), 3);
    await assert.rejects(Estoque.movimentar(db, admin, ajuste({ quantidade: -4 })), (e) => e.status === 409);
    await Estoque.movimentar(db, admin, ajuste({ quantidade: 7 }));
    assert.equal(saldoDe(db), 10);
});

test('estoque: perfil sem acesso (cliente) e recusado em qualquer movimentacao', async () => {
    const db = bancoFalso();
    await assert.rejects(Estoque.movimentar(db, leitor, saida()), (e) => e.status === 403);
    assert.equal(saldoDe(db), 5);
});

test('estoque: entrada soma, guarda fornecedor, nota e custo; casas decimais nao acumulam erro', async () => {
    const db = bancoFalso({ saldo: 0.1 });
    const r = await Estoque.movimentar(db, financeiro, { produtoId: 'p1', tipo: 'entrada', quantidade: 0.2, origem: { tipo: 'compra', id: 'oc9' },
        fornecedorId: 'f1', notaFiscal: 'NF-123', custoUnitario: 12.5, uid: uid() });
    assert.equal(saldoDe(db), 0.3);
    assert.equal(r.movimentacao.supplierId, 'f1'); assert.equal(r.movimentacao.invoiceNumber, 'NF-123'); assert.equal(r.movimentacao.unitCost, 12.5);
    assert.equal(r.movimentacao.origemId, 'oc9');
});

test('estoque: pedidos invalidos sao recusados antes de tocar no banco', async () => {
    const db = bancoFalso();
    const ruins = [
        [saida({ tipo: 'sumiu' }), 'TIPO_INVALIDO'],
        [saida({ uid: 'curto' }), 'UID_INVALIDO'],
        [saida({ uid: undefined }), 'UID_INVALIDO'],
        [saida({ produtoId: '' }), 'PRODUTO_INVALIDO'],
        [saida({ produtoId: "p1'; DROP TABLE x" }), 'PRODUTO_INVALIDO'],
        [saida({ quantidade: 0 }), 'QUANTIDADE_INVALIDA'],
        [saida({ quantidade: -1 }), 'QUANTIDADE_INVALIDA'],
        [saida({ quantidade: 'muito' }), 'QUANTIDADE_INVALIDA'],
        [saida({ quantidade: 1.0001 }), 'QUANTIDADE_INVALIDA'],
        [saida({ quantidade: 1e9 }), 'QUANTIDADE_INVALIDA'],
        [saida({ origem: { tipo: 'compra' } }), 'ORIGEM_INVALIDA'],
        [saida({ origem: undefined }), 'ORIGEM_INVALIDA'],
        [saida({ origem: { tipo: 'chamado' } }), 'CHAMADO_OBRIGATORIO'],
    ];
    for (const [pedido, codigo] of ruins) {
        await assert.rejects(Estoque.movimentar(db, admin, pedido), (e) => e.status === 400 && e.code === codigo, `esperava ${codigo}`);
    }
    await assert.rejects(Estoque.movimentar(db, admin, null), (e) => e.code === 'PEDIDO_INVALIDO');
    assert.equal(db.est.ordem.length, 0);
    assert.equal(saldoDe(db), 5);
});

test('estoque: peca ou chamado que nao existem dao 404 e nada muda', async () => {
    const db = bancoFalso();
    await assert.rejects(Estoque.movimentar(db, admin, saida({ produtoId: 'p_fantasma' })), (e) => e.status === 404 && e.code === 'PRODUTO_NAO_ENCONTRADO');
    await assert.rejects(Estoque.movimentar(db, admin, saida({ origem: { tipo: 'chamado', id: 'ch_fantasma' } })), (e) => e.status === 404 && e.code === 'CHAMADO_NAO_ENCONTRADO');
    assert.equal(saldoDe(db), 5);
    assert.equal(db.est.stock_movements.size, 0);
});

test('estoque: uma empresa nao mexe na peca de outra', async () => {
    const db = bancoFalso();
    await assert.rejects(Estoque.movimentar(db, { ...admin, tenantId: 'tnt_b' }, saida()), (e) => e.status === 404 && e.code === 'PRODUTO_NAO_ENCONTRADO');
    await assert.rejects(Estoque.movimentar(db, { ...admin, tenantId: 'tnt_b' }, { produtoId: 'p1', tipo: 'entrada', quantidade: 1, origem: { tipo: 'compra' }, uid: uid() }), (e) => e.code === 'PRODUTO_NAO_ENCONTRADO');
    assert.equal(db.est.stock_movements.size, 0);
    assert.equal(saldoDe(db), 5);
});

test('estoque: sem transacao (banco SQLite) o servico recusa com 503, sem gravar', async () => {
    const db = bancoFalso({ semTransacao: true });
    await assert.rejects(Estoque.movimentar(db, admin, saida()), (e) => e.status === 503 && e.code === 'SEM_TRANSACAO');
    assert.equal(saldoDe(db), 5);
});

test('estoque: historico traz o resumo da peca e as movimentacoes, da mais recente para a mais antiga', async () => {
    const db = bancoFalso({ saldo: 4 });
    const mk = (id, em) => db.est.stock_movements.set(`${T}|${id}`, { id, productId: 'p1', type: 'saida', quantity: -1, createdAt: em });
    mk('m1', '2026-12-01T10:00:00Z'); mk('m3', '2026-12-03T10:00:00Z'); mk('m2', '2026-12-02T10:00:00Z');
    db.est.stock_movements.set(`${T}|mx`, { id: 'mx', productId: 'outra', createdAt: '2026-12-09T10:00:00Z' });
    const h = await Estoque.historico(db, tecnico, 'p1');
    assert.deepEqual(h.produto, { id: 'p1', nome: 'Compressor 12000', sku: 'CMP-12', saldo: 4, minimo: 2 });
    assert.deepEqual(h.movimentacoes.map((m) => m.id), ['m3', 'm2', 'm1']);
    const dois = await Estoque.historico(db, tecnico, 'p1', { limite: 2 });
    assert.equal(dois.movimentacoes.length, 2);
    await assert.rejects(Estoque.historico(db, leitor, 'p1'), (e) => e.status === 403);
    await assert.rejects(Estoque.historico(db, tecnico, 'p_fantasma'), (e) => e.status === 404);
    await assert.rejects(Estoque.historico(db, tecnico, ''), (e) => e.status === 400);
});

test('estoque: a rota /api/estoque esta ligada no server.js e nao importa database.js', () => {
    const raiz = path.join(__dirname, '..');
    const server = fs.readFileSync(path.join(raiz, 'server.js'), 'utf8');
    assert.match(server, /app\.use\('\/api\/estoque', require\('\.\/routes\/estoque'\)\)/);
    const rota = fs.readFileSync(path.join(raiz, 'routes', 'estoque.js'), 'utf8');
    assert.doesNotMatch(rota, /require\(['"]\.\.\/database['"]\)/);
    assert.match(rota, /Estoque\.movimentar\(/);
    assert.match(rota, /Estoque\.historico\(/);
});

test('estoque: db/provedor expoe transacao e avisa claramente quando o banco nao tem', () => {
    const Provedor = require('../db/provedor');
    const sem = { dbGet() {}, dbAll() {}, dbRun() {} };
    Provedor.definirBanco(sem);
    try {
        assert.throws(() => Provedor.transacao(async () => {}), /nao tem transacao/);
        const com = { ...sem, transacao: async (fn) => fn('tx') };
        Provedor.definirBanco(com);
        return Provedor.transacao(async (tx) => tx).then((r) => assert.equal(r, 'tx'));
    } finally { Provedor.restaurarBanco(); }
});
