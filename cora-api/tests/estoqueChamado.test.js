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

// ---------- Fase 3.5: fechar() devolve as pecas pendentes pelo servidor ----------
function nuvem({ resposta, demora = 0 } = {}) {
    const chamadas = [];
    return {
        chamadas,
        devolverPecasPendentes: async (id, motivo) => {
            chamadas.push([id, motivo]);
            if (demora) await new Promise((r) => setTimeout(r, demora));
            if (resposta instanceof Error) throw resposta;
            return resposta;
        },
    };
}
function ambiente() {
    const reg = { recarregou: [], toasts: [] };
    globalThis.dbColecoes = { recarregar: (nomes) => { reg.recarregou.push(nomes); return true; } };
    globalThis.toast = (a, b, c) => { reg.toasts.push([a, b, c]); };
    return reg;
}
function limpar() { delete globalThis.dbColecoes; delete globalThis.toast; }
const quem = { userId: 'u', name: 'Ana', role: 'admin' };

test('fechar: o servidor devolve o saldo; a tela nao soma nada, relê estoque e movimentos, comenta e segue', async () => {
    const reg = ambiente();
    try {
        const db = base(); const api = nuvem({ resposta: { ok: true, dados: { total: 1 } } });
        const ok = await E.fechar(db, db.find('tickets', 'k1'), quem, () => true, api);
        assert.equal(ok, true);
        assert.deepEqual(api.chamadas, [['k1', 'Chamado CH-1 fechado sem aprovação']]);
        assert.equal(db.find('inventory', 'p1').currentStock, 6, 'gravar o saldo daqui sobrescreveria o do servidor');
        assert.equal(db.find('stock_movements', 'm1').status, 'pendente', 'quem expira e o servidor; a tela so relê');
        assert.deepEqual(reg.recarregou, [['inventory', 'stock_movements']]);
        assert.equal(db.t.comments.length, 1);
        assert.match(db.t.comments[0].text, /4x Capacitor/);
    } finally { limpar(); }
});

test('fechar: desistiu na pergunta, ou nao ha peca pendente: o servidor nem e chamado', async () => {
    ambiente();
    try {
        const db = base(); const api = nuvem({ resposta: { ok: true } });
        assert.equal(await E.fechar(db, db.find('tickets', 'k1'), quem, () => false, api), false);
        assert.equal(api.chamadas.length, 0);
        E.mudar(db, 'm1', 'aprovado');
        assert.equal(await E.fechar(db, db.find('tickets', 'k1'), quem, () => { throw new Error('nao devia perguntar'); }, api), true);
        assert.equal(await E.fechar(db, null, quem, () => false, api), true);
        assert.equal(api.chamadas.length, 0);
    } finally { limpar(); }
});

test('fechar: o servidor recusou — avisa, nao fecha e nada muda aqui', async () => {
    const reg = ambiente();
    try {
        const db = base(); const api = nuvem({ resposta: { ok: false, bloqueado: true, codigo: 'SEM_PERMISSAO', mensagem: 'Seu perfil não tem permissão.' } });
        assert.equal(await E.fechar(db, db.find('tickets', 'k1'), quem, () => true, api), false);
        assert.deepEqual(reg.toasts, [['Chamado não fechado', 'Seu perfil não tem permissão.', 'error']]);
        assert.equal(db.find('inventory', 'p1').currentStock, 6);
        assert.equal(db.find('stock_movements', 'm1').status, 'pendente');
        assert.equal(db.t.comments.length, 0);
        assert.deepEqual(reg.recarregou, []);
    } finally { limpar(); }
});

test('fechar: sem rede, sem sessao ou chamado so local — cai no caminho antigo, uma pergunta so', async () => {
    ambiente();
    try {
        for (const resposta of [{ ok: false, bloqueado: false, motivo: 'sem conexão' }, { ok: false, bloqueado: false, motivo: 'HTTP 404' }, null, undefined]) {
            const db = base(); const api = nuvem({ resposta }); let perguntas = 0;
            assert.equal(await E.fechar(db, db.find('tickets', 'k1'), quem, () => { perguntas++; return true; }, api), true);
            assert.equal(perguntas, 1);
            assert.equal(db.find('inventory', 'p1').currentStock, 10, 'o navegador devolveu como antes');
            assert.equal(db.find('stock_movements', 'm1').status, 'expirado');
            assert.equal(db.t.comments.length, 1);
        }
        const db = base(); let perguntas = 0;
        assert.equal(await E.fechar(db, db.find('tickets', 'k1'), quem, () => { perguntas++; return true; }, {}), true);
        assert.equal(perguntas, 1); assert.equal(db.find('inventory', 'p1').currentStock, 10);
    } finally { limpar(); }
});

test('fechar: segundo toque enquanto o primeiro espera e ignorado; depois da resposta (ou de um erro) libera de novo', async () => {
    ambiente();
    try {
        const db = base(); const api = nuvem({ resposta: { ok: true, dados: {} }, demora: 20 });
        const tk = db.find('tickets', 'k1');
        const [a, b] = await Promise.all([E.fechar(db, tk, quem, () => true, api), E.fechar(db, tk, quem, () => true, api)]);
        assert.deepEqual([a, b], [true, false]);
        assert.equal(api.chamadas.length, 1);
        assert.equal(await E.fechar(db, tk, quem, () => true, api), true, 'liberou depois da resposta');
        const quebra = nuvem({ resposta: new Error('rede caiu') });
        await assert.rejects(E.fechar(db, tk, quem, () => true, quebra), /rede caiu/);
        assert.equal(await E.fechar(db, tk, quem, () => true, api), true, 'liberou mesmo depois do erro');
    } finally { limpar(); }
});

test('fechar: a conta de consumo depois do servidor so conta as pecas vivas que ele deixou', async () => {
    ambiente();
    try {
        const db = base();
        db.insert('stock_movements', { ticketId: 'k1', productId: 'p1', productName: 'Capacitor', type: 'saida', quantity: -1, status: 'aprovado', unitPrice: 30 });
        const api = nuvem({ resposta: { ok: true, dados: {} } });
        await E.fechar(db, db.find('tickets', 'k1'), quem, () => true, api);
        // o servidor expirou m1; a tela relê. Simula a releitura:
        db.update('stock_movements', 'm1', { status: 'expirado', estornado: true });
        const r = E.registrarConsumo(db, db.find('tickets', 'k1'), quem);
        assert.equal(r.itens, 1); assert.equal(r.venda, 30);
    } finally { limpar(); }
});

test('fechar: sem cliente informado usa o ChamadosApi da pagina (e e ele que devolve o saldo, nao o navegador)', async () => {
    ambiente();
    const api = nuvem({ resposta: { ok: true, dados: {} } });
    globalThis.ChamadosApi = api;
    try {
        const db = base();
        assert.equal(await E.fechar(db, db.find('tickets', 'k1'), quem, () => true), true);
        assert.equal(api.chamadas.length, 1);
        assert.equal(db.find('inventory', 'p1').currentStock, 6);
    } finally { delete globalThis.ChamadosApi; limpar(); }
});
