'use strict';
// Fase 3.5: ao fechar o chamado, as pecas pendentes voltam ao estoque pelo servidor (Estoque.devolverPendentes).
// Banco falso com transacao de verdade: um erro no meio desfaz tudo (ROLLBACK), como no PostgreSQL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
require('./_stubs');
const Estoque = require('../services/estoque');

const T = 'tnt_a';
const admin = { tenantId: T, usuarioId: 'u_admin', nome: 'Ana Admin', papel: 'admin' };
const tecnico = { tenantId: T, usuarioId: 'u_tec', nome: 'Tiago Tecnico', papel: 'tecnico' };
const cliente = { tenantId: T, usuarioId: 'u_cli', nome: 'Cliente', papel: 'cliente' };

const mov = (id, extra = {}) => ({
    id, ticketId: 'ch1', productId: 'p1', productName: 'Compressor', type: 'saida', quantity: -2, status: 'pendente', unitPrice: 50, ...extra,
});

function bancoFalso({ movs, saldos = { p1: 5, p2: 10 }, chamados = ['ch1'], semTransacao = false } = {}) {
    const est = {
        inventory: new Map(Object.entries(saldos).map(([id, s]) => [`${T}|${id}`, { id, name: 'Peca ' + id, currentStock: s }])),
        stock_movements: new Map((movs || [mov('m1')]).map((m) => [`${m.tenant || T}|${m.id}`, { ...m }])),
        chamados: new Set(chamados.map((c) => `${T}|${c}`)),
        auditoria: [], ordem: [], travados: [], falharNoPatch: null,
    };
    const clone = () => ({
        inventory: new Map([...est.inventory].map(([k, v]) => [k, { ...v }])),
        stock_movements: new Map([...est.stock_movements].map(([k, v]) => [k, { ...v }])),
    });
    function exec(sql, p) {
        const s = sql.replace(/\s+/g, ' ');
        if (/logs_auditoria/.test(s)) { est.auditoria.push({ sql: s, p }); est.ordem.push('auditoria'); return { rows: [], changes: 1 }; }
        if (/FROM chamados/.test(s)) return { row: est.chamados.has(`${p[1]}|${p[0]}`) ? { id: p[0] } : undefined };
        if (/^SELECT id, dados FROM erp_colecoes/.test(s) && /stock_movements/.test(s)) {
            assert.match(s, /FOR UPDATE/, 'as pecas pendentes precisam ser travadas');
            for (const cond of ["tenant_id = ?", "colecao = 'stock_movements'", 'excluido_em IS NULL', "dados->>'ticketId' = ?", "dados->>'type' = 'saida'",
                "dados->>'status' = 'pendente'", "COALESCE(dados->>'estornado', 'false') <> 'true'"]) {
                assert.ok(s.includes(cond), 'a consulta das pendentes perdeu a condicao: ' + cond);
            }
            assert.match(s, /ORDER BY dados->>'productId', id/, 'a ordem fixa evita que duas pessoas se travem');
            const rows = [...est.stock_movements.entries()]
                .filter(([k, m]) => k.startsWith(p[0] + '|') && m.ticketId === p[1] && m.type === 'saida' && m.status === 'pendente' && m.estornado !== true)
                .map(([k, m]) => ({ id: k.split('|')[1], dados: { ...m } }))
                .sort((a, b) => (a.dados.productId < b.dados.productId ? -1 : a.dados.productId > b.dados.productId ? 1 : a.id < b.id ? -1 : 1));
            return { rows };
        }
        if (/^SELECT dados FROM erp_colecoes/.test(s) && /colecao = 'inventory'/.test(s)) {
            assert.match(s, /FOR UPDATE/, 'a peca precisa ser travada antes de devolver o saldo');
            est.travados.push(p[1]);
            const r = est.inventory.get(`${p[0]}|${p[1]}`);
            return { row: r ? { dados: { ...r } } : undefined };
        }
        if (/^UPDATE erp_colecoes SET dados = jsonb_set/.test(s)) {
            est.inventory.get(`${p[2]}|${p[3]}`).currentStock = p[0]; est.ordem.push('saldo'); return { changes: 1 };
        }
        if (/^UPDATE erp_colecoes SET dados = dados \|\|/.test(s) && /stock_movements/.test(s)) {
            if (est.falharNoPatch && est.falharNoPatch === p[3]) throw new Error('disco cheio');
            const k = `${p[2]}|${p[3]}`; Object.assign(est.stock_movements.get(k), JSON.parse(p[0])); est.ordem.push('movimentacao'); return { changes: 1 };
        }
        throw new Error('SQL nao previsto no banco falso: ' + s.slice(0, 90));
    }
    const interface_ = () => ({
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
const saldo = (db, id = 'p1') => db.est.inventory.get(`${T}|${id}`).currentStock;
const movDe = (db, id) => db.est.stock_movements.get(`${T}|${id}`);
const falha = async (fn, status, code) => {
    await assert.rejects(fn, (e) => { assert.equal(e.status, status); if (code) assert.equal(e.code, code); return true; });
};

test('devolucao: peca pendente volta ao saldo e a movimentacao vira expirada e estornada', async () => {
    const db = bancoFalso({ saldo: 5 });
    const r = await Estoque.devolverPendentes(db, tecnico, 'ch1', { motivo: 'Chamado 1001 fechado sem aprovação' });
    assert.equal(r.total, 1);
    assert.equal(saldo(db), 7);
    const m = movDe(db, 'm1');
    assert.equal(m.status, 'expirado'); assert.equal(m.estornado, true);
    assert.match(m.estornadoEm, /^\d{4}-\d\d-\d\dT/);
    assert.equal(m.motivo, 'Chamado 1001 fechado sem aprovação');
    assert.equal(m.quantity, -2, 'o registro original da saida continua como foi gravado');
    assert.deepEqual(r.devolvidas[0], { movimentacaoId: 'm1', produtoId: 'p1', produtoNome: 'Compressor', quantidade: 2, saldoAntes: 5, saldoDepois: 7 });
});

test('devolucao: so as pendentes deste chamado voltam; aprovada, outro chamado, entrada e ja estornada ficam como estao', async () => {
    const db = bancoFalso({ movs: [
        mov('m1'), mov('m2', { status: 'aprovado' }), mov('m3', { ticketId: 'outro' }), mov('m4', { type: 'entrada', quantity: 3 }),
        mov('m5', { estornado: true }), mov('m6', { status: 'reprovado' }), mov('m7', { tenant: 'tnt_b' }),
    ] });
    // m7 e do outro tenant: a chave do mapa o separa
    db.est.stock_movements.set('tnt_b|m7', { ...mov('m7'), ticketId: 'ch1' }); db.est.stock_movements.delete(`${T}|m7`);
    const r = await Estoque.devolverPendentes(db, admin, 'ch1');
    assert.equal(r.total, 1);
    assert.equal(saldo(db), 7);
    for (const id of ['m2', 'm3', 'm4', 'm6']) assert.notEqual(movDe(db, id).status, 'expirado', id + ' nao podia ser expirada');
    assert.equal(movDe(db, 'm5').estornado, true); assert.equal(movDe(db, 'm5').status, 'pendente', 'ja estornada: nem tocada');
    assert.equal(db.est.stock_movements.get('tnt_b|m7').status, 'pendente', 'outro tenant nao e tocado');
});

test('devolucao: varias pecas e duas linhas da mesma peca somam; as pecas sao travadas em ordem fixa', async () => {
    const db = bancoFalso({ saldos: { p1: 5, p2: 10 }, movs: [
        mov('m1', { productId: 'p2', quantity: -4 }), mov('m2', { productId: 'p1', quantity: -1 }), mov('m3', { productId: 'p1', quantity: -2.5 }),
    ] });
    const r = await Estoque.devolverPendentes(db, admin, 'ch1');
    assert.equal(r.total, 3);
    assert.equal(saldo(db, 'p1'), 8.5); assert.equal(saldo(db, 'p2'), 14);
    assert.deepEqual(db.est.travados, ['p1', 'p1', 'p2'], 'p1 antes de p2, sempre');
    const p1 = r.devolvidas.filter((d) => d.produtoId === 'p1');
    assert.deepEqual(p1.map((d) => [d.saldoAntes, d.saldoDepois]), [[5, 6], [6, 8.5]], 'a segunda linha da peca parte do saldo ja devolvido');
});

test('devolucao: repetir o pedido nao devolve de novo', async () => {
    const db = bancoFalso({ saldo: 5 });
    await Estoque.devolverPendentes(db, tecnico, 'ch1');
    const r2 = await Estoque.devolverPendentes(db, tecnico, 'ch1');
    assert.equal(r2.total, 0); assert.deepEqual(r2.devolvidas, []);
    assert.equal(saldo(db), 7);
});

test('devolucao: dois pedidos ao mesmo tempo devolvem uma vez so', async () => {
    const db = bancoFalso();
    const [a, b] = await Promise.all([Estoque.devolverPendentes(db, tecnico, 'ch1'), Estoque.devolverPendentes(db, admin, 'ch1')]);
    assert.equal(a.total + b.total, 1);
    assert.equal(saldo(db), 7);
});

test('devolucao: chamado sem pecas pendentes responde total 0, sem mexer em nada e sem auditoria', async () => {
    const db = bancoFalso({ movs: [mov('m1', { status: 'aprovado' })] });
    const r = await Estoque.devolverPendentes(db, tecnico, 'ch1');
    assert.equal(r.total, 0);
    assert.equal(saldo(db), 5);
    assert.equal(db.est.auditoria.length, 0);
});

test('devolucao: erro no meio desfaz tudo (saldo e movimentacoes voltam como estavam) e nao audita', async () => {
    const db = bancoFalso({ movs: [mov('m1', { productId: 'p1' }), mov('m2', { productId: 'p2', quantity: -3 })] });
    db.est.falharNoPatch = 'm2';
    await assert.rejects(Estoque.devolverPendentes(db, admin, 'ch1'), /disco cheio/);
    assert.equal(saldo(db, 'p1'), 5); assert.equal(saldo(db, 'p2'), 10);
    assert.equal(movDe(db, 'm1').status, 'pendente'); assert.equal(movDe(db, 'm1').estornado, undefined);
    assert.equal(db.est.auditoria.length, 0);
    assert.ok(db.est.ordem.includes('rollback') && !db.est.ordem.includes('commit'));
});

test('devolucao: a auditoria vem depois do commit e leva os itens e o motivo', async () => {
    const db = bancoFalso();
    await Estoque.devolverPendentes(db, tecnico, 'ch1', { motivo: 'Chamado 9 fechado sem aprovação' });
    const o = db.est.ordem;
    assert.ok(o.indexOf('auditoria') > o.indexOf('commit'), 'auditoria so depois do COMMIT: ' + o.join(','));
    assert.equal(db.est.auditoria.length, 1);
    const a = db.est.auditoria[0];
    assert.ok(a.p.includes('estoque_devolucao_chamado')); assert.ok(a.p.includes('u_tec'));
    const detalhes = a.p.map((x) => String(x)).find((x) => x.includes('Chamado 9 fechado'));
    assert.ok(detalhes, 'o motivo vai na auditoria'); assert.match(detalhes, /"saldoDepois":7/);
});

test('devolucao: peca que nao existe mais no estoque nao trava o fechamento: a movimentacao expira sem saldo', async () => {
    const db = bancoFalso({ movs: [mov('m1', { productId: 'sumiu' })] });
    const r = await Estoque.devolverPendentes(db, admin, 'ch1');
    assert.equal(r.total, 1);
    assert.deepEqual([r.devolvidas[0].saldoAntes, r.devolvidas[0].saldoDepois], [null, null]);
    assert.equal(movDe(db, 'm1').status, 'expirado');
});

test('devolucao: motivo vem aparado e limitado a 200; sem motivo usa o padrao', async () => {
    const db = bancoFalso({ movs: [mov('m1'), mov('m2')] });
    await Estoque.devolverPendentes(db, admin, 'ch1', { motivo: '  ' + 'x'.repeat(300) + '  ' });
    assert.equal(movDe(db, 'm1').motivo.length, 200);
    const db2 = bancoFalso();
    await Estoque.devolverPendentes(db2, admin, 'ch1');
    assert.equal(movDe(db2, 'm1').motivo, 'Chamado fechado sem aprovação');
});

test('devolucao: recusas — chamado inexistente 404, id invalido 400, perfil sem acesso 403, sem transacao 503', async () => {
    const db = bancoFalso({ chamados: [] });
    await falha(() => Estoque.devolverPendentes(db, admin, 'ch1'), 404, 'CHAMADO_NAO_ENCONTRADO');
    await falha(() => Estoque.devolverPendentes(bancoFalso(), admin, ''), 400, 'CHAMADO_OBRIGATORIO');
    await falha(() => Estoque.devolverPendentes(bancoFalso(), admin, 'a b'), 400, 'CHAMADO_OBRIGATORIO');
    const db2 = bancoFalso();
    await falha(() => Estoque.devolverPendentes(db2, cliente, 'ch1'), 403, 'SEM_PERMISSAO');
    assert.equal(saldo(db2), 5, 'recusado: nada mudou');
    await falha(() => Estoque.devolverPendentes(bancoFalso({ semTransacao: true }), admin, 'ch1'), 503, 'SEM_TRANSACAO');
});

test('devolucao: o chamado de outro tenant nao e visto', async () => {
    const db = bancoFalso({ chamados: [] }); db.est.chamados.add('tnt_b|ch1');
    await falha(() => Estoque.devolverPendentes(db, admin, 'ch1'), 404, 'CHAMADO_NAO_ENCONTRADO');
});

test('rota: POST /api/estoque/chamados/:id/devolver-pendentes existe, so para a equipe, e repassa o motivo', () => {
    const fonte = fs.readFileSync(path.join(__dirname, '..', 'routes', 'estoque.js'), 'utf8');
    assert.match(fonte, /router\.post\('\/chamados\/:id\/devolver-pendentes', EQUIPE,/);
    assert.match(fonte, /Estoque\.devolverPendentes\(db, ctx, req\.params\.id, \{ motivo: \(req\.body \|\| \{\}\)\.motivo \}\)/);
    assert.match(fonte, /const EQUIPE = requireRole\('admin', 'superadmin', 'financeiro', 'tech'\)/);
});
