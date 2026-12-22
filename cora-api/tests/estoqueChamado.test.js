// Regra de saldo das peças lançadas num chamado (js/estoque-chamado.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../../js/estoque-chamado.js');

function fakeDb(seed) {
    const t = JSON.parse(JSON.stringify(seed));
    let n = 0;
    return {
        t,
        get: c => t[c] || [],
        find: (c, id) => (t[c] || []).find(x => x.id === id),
        update: (c, id, patch) => { Object.assign(t[c].find(x => x.id === id), patch); },
        insert: (c, o) => { (t[c] = t[c] || []).push({ id: 'n' + (++n), ...o }); },
    };
}
const base = () => fakeDb({
    inventory: [{ id: 'p1', name: 'Capacitor', currentStock: 6, costPrice: 10 }],
    tickets: [{ id: 'k1', num: 'CH-1', status: 'andamento' }],
    comments: [],
    stock_movements: [
        { id: 'm1', ticketId: 'k1', productId: 'p1', productName: 'Capacitor', type: 'saida', quantity: -4, status: 'pendente', unitPrice: 25 },
    ],
});

test('reprovar devolve o saldo uma única vez; aprovar de novo baixa outra vez', () => {
    const db = base();
    assert.equal(E.mudar(db, 'm1', 'reprovado').devolvido, 4);
    assert.equal(db.find('inventory', 'p1').currentStock, 10);
    assert.equal(E.mudar(db, 'm1', 'expirado').devolvido, 0, 'reprovado -> expirado não devolve de novo');
    assert.equal(db.find('inventory', 'p1').currentStock, 10);
    assert.equal(E.mudar(db, 'm1', 'aprovado').baixado, 4);
    assert.equal(db.find('inventory', 'p1').currentStock, 6);
});

test('pendente -> aprovado não baixa duas vezes', () => {
    const db = base();
    const r = E.mudar(db, 'm1', 'aprovado');
    assert.deepEqual([r.ok, r.devolvido, r.baixado], [true, 0, 0]);
    assert.equal(db.find('inventory', 'p1').currentStock, 6);
});

test('reativar sem saldo é recusado e nada muda', () => {
    const db = base();
    E.mudar(db, 'm1', 'reprovado');
    db.update('inventory', 'p1', { currentStock: 2 });
    const r = E.mudar(db, 'm1', 'pendente');
    assert.equal(r.ok, false);
    assert.match(r.erro, /Saldo insuficiente/);
    assert.equal(db.find('stock_movements', 'm1').status, 'reprovado');
    assert.equal(db.find('inventory', 'p1').currentStock, 2);
});

test('remoção devolve o saldo da peça pendente e não devolve a já estornada', () => {
    const db = base();
    assert.equal(E.devolverNaRemocao(db, db.find('stock_movements', 'm1')), 4);
    assert.equal(db.find('inventory', 'p1').currentStock, 10);
    E.mudar(db, 'm1', 'reprovado');
    assert.equal(E.devolverNaRemocao(db, db.find('stock_movements', 'm1')), 0);
});

test('fechar com peça pendente: pede confirmação, devolve ao estoque e comenta', () => {
    const db = base();
    const tk = db.find('tickets', 'k1');
    assert.equal(E.aoFechar(db, tk, { userId: 'u', name: 'Ana', role: 'admin' }, () => false), false);
    assert.equal(db.find('inventory', 'p1').currentStock, 6, 'desistiu: nada muda');
    assert.equal(E.aoFechar(db, tk, { userId: 'u', name: 'Ana', role: 'admin' }, () => true), true);
    assert.equal(db.find('inventory', 'p1').currentStock, 10);
    assert.equal(db.find('stock_movements', 'm1').status, 'expirado');
    assert.equal(db.t.comments.length, 1);
});

test('consumo no fechamento: custo e venda só das peças vivas', () => {
    const db = base();
    db.insert('stock_movements', { ticketId: 'k1', productId: 'p1', productName: 'Capacitor', type: 'saida', quantity: -1, status: 'aprovado', unitPrice: 30 });
    E.mudar(db, 'm1', 'reprovado');
    const r = E.registrarConsumo(db, db.find('tickets', 'k1'), { userId: 'u', name: 'Ana', role: 'admin' });
    assert.equal(r.itens, 1);
    assert.deepEqual([db.find('tickets', 'k1').partsCost, db.find('tickets', 'k1').partsTotal], [10, 30]);
    assert.match(db.t.comments[0].text, /Custo R\$ 10,00 · Venda R\$ 30,00/);
});
