'use strict';
// PR 4.17: as rotas de chamados de /api/crm passam a usar services/chamados/chamadosDados. Comportamento HTTP identico ao de
// antes: este arquivo prova isso com banco falso (roda sem Postgres). O ciclo (garantia e evento de resolvido) e o aviso ao
// tecnico sao simulados para provar o que a rota entrega a eles; a integracao real fica em chamadosCicloTela.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

let banco = null;
const ordem = [];
const mudancas = [];
let recusar = null;
const avisos = [];
const delega = (nome) => (...a) => { if (!banco) throw new Error('banco nao definido'); return banco[nome](...a); };
stub('database', { dbGet: delega('dbGet'), dbAll: delega('dbAll'), dbRun: delega('dbRun'), close: async () => {} });
stub('middleware/authJWT', { requireRole: () => (req, res, next) => next() });
// O ciclo (tabela de transicoes, data da peca, garantia, espera, auditoria e fato resolvido) tem testes proprios em
// chamadosCiclo.test.js e chamadosCicloTela.test.js; aqui so se prova o que a ROTA entrega a ele.
stub('services/chamados/ciclo', {
    mudarStatus: async (db, ctx, p) => {
        ordem.push('mudarStatus');
        mudancas.push({ temBanco: ['dbGet', 'dbAll', 'dbRun'].every((f) => typeof db[f] === 'function'), ctx, p });
        if (recusar) throw recusar;
        return { de: 'x', para: p.para };
    },
});
stub('services/PushService', {
    avisarSemErro: (db, tecnicoId, msg) => { avisos.push({ temBanco: typeof db.dbGet === 'function', tecnicoId, msg }); },
});

const express = require('express');
const Provedor = require('../db/provedor');

const norm = (s) => s.replace(/\s+/g, ' ').trim();

/** Banco falso: registra tudo e responde pelo que o teste programar. */
function criarBanco({ get = () => null, all = () => [], run = () => ({ changes: 1 }) } = {}) {
    const b = { chamadas: [] };
    b.dbGet = async (sql, p = []) => { const s = norm(sql); b.chamadas.push({ via: 'dbGet', sql: s, p }); return get(s, p); };
    b.dbAll = async (sql, p = []) => { const s = norm(sql); b.chamadas.push({ via: 'dbAll', sql: s, p }); return all(s, p); };
    b.dbRun = async (sql, p = []) => {
        const s = norm(sql); b.chamadas.push({ via: 'dbRun', sql: s, p });
        if (/^UPDATE chamados SET/.test(s)) ordem.push('update');
        return run(s, p);
    };
    b.escritas = (re) => b.chamadas.filter((c) => c.via === 'dbRun' && re.test(c.sql) && !/logs_auditoria/.test(c.sql));
    b.auditorias = () => b.chamadas.filter((c) => /INSERT INTO logs_auditoria/.test(c.sql)).map((c) => ({ acao: c.p[2], entidade: c.p[3], entidadeId: c.p[4], detalhes: JSON.parse(c.p[5]) }));
    return b;
}

/** Banco de um PATCH: devolve `atual` para a busca com tenant e `final` para a busca por id. */
function bancoDoPatch(atual, final = { id: 'ch_1', final: true }) {
    return criarBanco({ get: (s) => (/AND tenant_id = \?/.test(s) ? atual : final) });
}
const atualPadrao = (extra = {}) => ({ id: 'ch_1', tenant_id: 't1', numero: '77', titulo: 'Ar sem gelar', status: 'Aberto', tecnico_id: 'u_tec', data_conclusao: null, ...extra });

async function chamar(metodo, caminho, corpo) {
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req, res, next) => { req.auditInfo = { userId: 'u_adm', userName: 'Ana', role: 'admin', tenantId: 't1' }; req.tenantId = 't1'; next(); });
    app.use('/api/crm', load('routes/crm'));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    try {
        const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/crm${caminho}`, {
            method: metodo, headers: { 'Content-Type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo),
        });
        return { status: r.status, corpo: await r.json() };
    } finally { await new Promise((r) => srv.close(r)); }
}

test.beforeEach(() => { ordem.length = 0; mudancas.length = 0; recusar = null; avisos.length = 0; });
test.afterEach(() => { banco = null; Provedor.restaurarBanco(); });

// ───────────────────────── listar ─────────────────────────

test('GET /chamados: so os do tenant do token, sem excluidos', async () => {
    banco = criarBanco({ all: () => [{ id: 'ch1' }] });
    const r = await chamar('GET', '/chamados');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo, { success: true, data: [{ id: 'ch1' }] });
    assert.deepEqual(banco.chamadas, [{ via: 'dbAll',
        sql: 'SELECT * FROM chamados WHERE tenant_id = ? AND COALESCE(deleted, 0) = 0 ORDER BY data_abertura DESC LIMIT 2000', p: ['t1'] }]);
});

// ───────────────────────── criar ─────────────────────────

test('POST /chamados: id invalido, sem cliente, sem titulo, prioridade e status invalidos sao 400 e nada e gravado', async () => {
    banco = criarBanco();
    const casos = [
        [{ id: 'a b', cliente_id: 'c', titulo: 'T' }, 'id inválido'],
        [{ titulo: 'T' }, 'cliente e título são obrigatórios'],
        [{ cliente_id: 'c' }, 'cliente e título são obrigatórios'],
        [{ cliente_id: 'c', titulo: 'T', prioridade: 'Urgentissima' }, 'prioridade inválida'],
        [{ cliente_id: 'c', titulo: 'T', status: 'Inventado' }, 'status inválido'],
    ];
    for (const [corpo, erro] of casos) {
        const r = await chamar('POST', '/chamados', corpo);
        assert.equal(r.status, 400, erro);
        assert.equal(r.corpo.error, erro);
    }
    assert.deepEqual(banco.chamadas, []);
    assert.deepEqual(avisos, []);
});

test('POST /chamados: dados maiores que 900 KB dao 413 antes de gravar', async () => {
    banco = criarBanco();
    const r = await chamar('POST', '/chamados', { cliente_id: 'c', titulo: 'T', dados: { foto: 'x'.repeat(950 * 1024) } });
    assert.equal(r.status, 413);
    assert.deepEqual(banco.chamadas, []);
});

test('POST /chamados: grava com tenant do token e padroes, audita, avisa o tecnico e devolve o registro', async () => {
    banco = criarBanco({ get: () => ({ id: 'ch_9', titulo: 'Ar sem gelar' }) });
    const r = await chamar('POST', '/chamados', { id: 'ch_9', numero: '77', cliente_id: 'cli_1', tecnico_id: 'u_tec', titulo: 'Ar sem gelar' });
    assert.equal(r.status, 201);
    assert.deepEqual(r.corpo, { success: true, data: { id: 'ch_9', titulo: 'Ar sem gelar' } });
    const ins = banco.escritas(/^INSERT INTO chamados/);
    assert.equal(ins.length, 1);
    assert.deepEqual(ins[0].p, ['ch_9', '77', 'cli_1', 'u_tec', 'Ar sem gelar', '', 'Manutenção Corretiva', 'Média', 'Aberto', null, 't1']);
    assert.deepEqual(banco.auditorias(), [{ acao: 'criar_chamado', entidade: 'chamado', entidadeId: 'ch_9', detalhes: { titulo: 'Ar sem gelar', clienteId: 'cli_1' } }]);
    assert.equal(avisos.length, 1);
    assert.deepEqual([avisos[0].temBanco, avisos[0].tecnicoId, avisos[0].msg.titulo, avisos[0].msg.texto, avisos[0].msg.url, avisos[0].msg.tag],
        [true, 'u_tec', 'Novo chamado para você', '77 · Ar sem gelar', 'tech/tickets.html', 'chamado-ch_9']);
    assert.deepEqual(banco.chamadas.at(-1), { via: 'dbGet', sql: 'SELECT * FROM chamados WHERE id = ?', p: ['ch_9'] });
});

test('POST /chamados: sem tecnico nao avisa ninguem e grava tecnico null', async () => {
    banco = criarBanco({ get: () => ({ id: 'x' }) });
    const r = await chamar('POST', '/chamados', { id: 'ch_8', cliente_id: 'cli_1', titulo: 'Sem tecnico' });
    assert.equal(r.status, 201);
    assert.equal(banco.escritas(/^INSERT INTO chamados/)[0].p[3], null);
    assert.deepEqual(avisos, []);
});

test('POST /chamados: cliente ou tecnico inexistente (chave estrangeira) vira 400 com a mensagem da tela', async () => {
    banco = criarBanco({ run: (s) => { if (/^INSERT INTO chamados/.test(s)) throw new Error('violates foreign key constraint "chamados_cliente_id_fkey"'); return {}; } });
    const r = await chamar('POST', '/chamados', { id: 'ch_7', cliente_id: 'nao_existe', titulo: 'T' });
    assert.equal(r.status, 400);
    assert.equal(r.corpo.error, 'Cliente ou técnico informado não existe no banco.');
    assert.deepEqual(avisos, []);
});

// ───────────────────────── alterar ─────────────────────────

test('PATCH /chamados/:id: chamado de outro tenant e 404 e nada e feito', async () => {
    banco = bancoDoPatch(null);
    const r = await chamar('PATCH', '/chamados/ch_x', { status: 'Em Andamento' });
    assert.equal(r.status, 404);
    assert.equal(r.corpo.error, 'Chamado não encontrado');
    assert.deepEqual(banco.chamadas, [{ via: 'dbGet', sql: 'SELECT * FROM chamados WHERE id = ? AND tenant_id = ?', p: ['ch_x', 't1'] }]);
});

test('PATCH /chamados/:id: o status vai para o ciclo (mesma regra da API e do app) e nao e gravado pela rota', async () => {
    banco = bancoDoPatch(atualPadrao());
    const r = await chamar('PATCH', '/chamados/ch_1', { status: 'Em Andamento' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.data, { id: 'ch_1', final: true });
    assert.equal(mudancas.length, 1);
    assert.equal(mudancas[0].temBanco, true);
    assert.deepEqual(mudancas[0].ctx, { tenantId: 't1', usuarioId: 'u_adm', nome: 'Ana', papel: 'admin' });
    assert.equal(mudancas[0].p.id, 'ch_1');
    assert.equal(mudancas[0].p.para, 'Em Andamento');
    assert.equal(mudancas[0].p.origem, 'tela');
    assert.deepEqual(banco.escritas(/^UPDATE chamados/), [], 'sem outros campos, a rota nao faz UPDATE nenhum');
    assert.deepEqual(banco.auditorias(), [], 'a auditoria do status e do ciclo');
});

test('PATCH /chamados/:id: mandar o mesmo status nao chama o ciclo nem audita', async () => {
    banco = bancoDoPatch(atualPadrao({ status: 'Em Andamento' }));
    await chamar('PATCH', '/chamados/ch_1', { status: 'Em Andamento', descricao: 'nova' });
    assert.deepEqual(mudancas, []);
    assert.deepEqual(banco.auditorias(), []);
    assert.equal(banco.escritas(/^UPDATE chamados/)[0].sql, 'UPDATE chamados SET descricao = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
});

test('PATCH /chamados/:id: titulo e cliente vazios sao ignorados e, sem outro campo, responde 400 sem UPDATE', async () => {
    banco = bancoDoPatch(atualPadrao());
    const r = await chamar('PATCH', '/chamados/ch_1', { titulo: '', cliente_id: '' });
    assert.equal(r.status, 400);
    assert.equal(r.corpo.error, 'Nada para atualizar');
    assert.deepEqual(banco.escritas(/UPDATE/), []);
});

test('PATCH /chamados/:id: prioridade ou status invalidos sao 400 e dados grandes demais sao 413, sem UPDATE', async () => {
    banco = bancoDoPatch(atualPadrao());
    assert.equal((await chamar('PATCH', '/chamados/ch_1', { prioridade: 'Urgentissima' })).status, 400);
    assert.equal((await chamar('PATCH', '/chamados/ch_1', { status: 'Inventado' })).status, 400);
    assert.equal((await chamar('PATCH', '/chamados/ch_1', { dados: { foto: 'x'.repeat(950 * 1024) } })).status, 413);
    assert.deepEqual(banco.escritas(/UPDATE/), []);
});

test('PATCH /chamados/:id: tirar o tecnico (null) grava null e nao avisa ninguem', async () => {
    banco = bancoDoPatch(atualPadrao());
    await chamar('PATCH', '/chamados/ch_1', { tecnico_id: null });
    const up = banco.escritas(/^UPDATE chamados/)[0];
    assert.equal(up.sql, 'UPDATE chamados SET tecnico_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up.p, [null, 'ch_1']);
    assert.deepEqual(avisos, []);
});

test('PATCH /chamados/:id: resolver entrega ao ciclo a data da peca, o motivo e a versao vista do status', async () => {
    banco = bancoDoPatch(atualPadrao({ status: 'Em Andamento' }));
    const r = await chamar('PATCH', '/chamados/ch_1', { status: 'Aguardando Peça', retornoPrevisto: '2027-01-10', peca: 'Capacitor', motivoEspera: 'peca', statusVisto: 'Em Andamento' });
    assert.equal(r.status, 200);
    assert.deepEqual(mudancas[0].p, {
        id: 'ch_1', para: 'Aguardando Peça', statusVisto: 'Em Andamento', retornoPrevisto: '2027-01-10', peca: 'Capacitor', motivoEspera: 'peca', origem: 'tela',
    });
    assert.deepEqual(banco.escritas(/chamado_espera_peca/), [], 'a espera por peca e do ciclo, nao da rota');
});

test('PATCH /chamados/:id: status e outros campos juntos: o ciclo primeiro, depois o UPDATE dos outros campos, e o aviso ao tecnico novo', async () => {
    banco = bancoDoPatch(atualPadrao({ tecnico_id: 'u_velho' }));
    await chamar('PATCH', '/chamados/ch_1', { status: 'Em Andamento', tecnico_id: 'u_novo' });
    assert.deepEqual(ordem, ['mudarStatus', 'update'], 'se o ciclo recusar, nada mais e salvo');
    const up = banco.escritas(/^UPDATE chamados/)[0];
    assert.equal(up.sql, 'UPDATE chamados SET tecnico_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0].tecnicoId, 'u_novo');
});

test('PATCH /chamados/:id: se o ciclo recusar a troca de status, o erro sai com codigo e nada mais e gravado', async () => {
    banco = bancoDoPatch(atualPadrao({ status: 'Em Andamento', tecnico_id: 'u_velho' }));
    recusar = Object.assign(new Error('Não é possível passar de "Em Andamento" para "Fechado".'), { status: 409, code: 'TRANSICAO_INVALIDA', statusAtual: 'Em Andamento' });
    const r = await chamar('PATCH', '/chamados/ch_1', { status: 'Fechado', titulo: 'Outro', tecnico_id: 'u_novo' });
    assert.equal(r.status, 409);
    assert.deepEqual(r.corpo, { success: false, error: 'Não é possível passar de "Em Andamento" para "Fechado".', code: 'TRANSICAO_INVALIDA', statusAtual: 'Em Andamento' });
    assert.deepEqual(banco.escritas(/UPDATE/), []);
    assert.deepEqual(avisos, []);
});

test('PATCH /chamados/:id: Resolvido para Resolvido nao chama o ciclo (sem garantia, sem fato)', async () => {
    banco = bancoDoPatch(atualPadrao({ status: 'Resolvido', data_conclusao: 'X' }));
    await chamar('PATCH', '/chamados/ch_1', { status: 'Resolvido', descricao: 'ajuste' });
    assert.deepEqual(mudancas, []);
});

test('PATCH /chamados/:id: atribuir a outro tecnico avisa o novo; o mesmo tecnico nao avisa', async () => {
    banco = bancoDoPatch(atualPadrao({ tecnico_id: 'u_velho' }));
    await chamar('PATCH', '/chamados/ch_1', { tecnico_id: 'u_novo' });
    assert.equal(avisos.length, 1);
    assert.deepEqual([avisos[0].tecnicoId, avisos[0].msg.titulo, avisos[0].msg.texto, avisos[0].msg.tag],
        ['u_novo', 'Chamado atribuído a você', '77 · Ar sem gelar', 'chamado-ch_1']);
    avisos.length = 0;
    banco = bancoDoPatch(atualPadrao({ tecnico_id: 'u_novo' }));
    await chamar('PATCH', '/chamados/ch_1', { tecnico_id: 'u_novo' });
    assert.deepEqual(avisos, []);
});

// ───────────────────────── excluir ─────────────────────────

test('DELETE /chamados/:id: outro tenant e 404 e nada e marcado', async () => {
    banco = criarBanco({ get: () => null });
    const r = await chamar('DELETE', '/chamados/ch_x');
    assert.equal(r.status, 404);
    assert.deepEqual(banco.chamadas, [{ via: 'dbGet', sql: 'SELECT id, titulo FROM chamados WHERE id = ? AND tenant_id = ?', p: ['ch_x', 't1'] }]);
});

test('DELETE /chamados/:id: exclusao suave (deleted = 1) e auditoria com o titulo', async () => {
    banco = criarBanco({ get: () => ({ id: 'ch_1', titulo: 'Ar sem gelar' }) });
    const r = await chamar('DELETE', '/chamados/ch_1');
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo, { success: true });
    const up = banco.escritas(/^UPDATE chamados/);
    assert.equal(up.length, 1);
    assert.equal(up[0].sql, 'UPDATE chamados SET deleted = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    assert.deepEqual(up[0].p, ['ch_1']);
    assert.equal(banco.escritas(/DELETE/).length, 0, 'nunca apaga a linha');
    assert.deepEqual(banco.auditorias(), [{ acao: 'excluir_chamado', entidade: 'chamado', entidadeId: 'ch_1', detalhes: { titulo: 'Ar sem gelar' } }]);
});

// ───────────────────────── a rota nao tem mais esse SQL ─────────────────────────

test('routes/crm.js: usa ChamadosDados e nao tem mais SQL da tabela chamados', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'crm.js'), 'utf8');
    assert.match(src, /require\('\.\.\/services\/chamados\/chamadosDados'\)/);
    assert.match(src, /Ciclo\.mudarStatus\(db, ctxDe\(req\), /);
    assert.match(src, /Push\.avisarSemErro\(db, /);
    const sql = src.split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).filter((l) => /FROM chamados|INTO chamados|UPDATE chamados/.test(l));
    assert.deepEqual(sql, []);
});

test('PATCH /chamados/:id: sair de "Aguardando Peça" por esta rota vai para o ciclo, que encerra a espera por peça aberta', async () => {
    banco = bancoDoPatch(atualPadrao({ status: 'Aguardando Peça' }));
    const r = await chamar('PATCH', '/chamados/ch_1', { status: 'Em Andamento' });
    assert.equal(r.status, 200);
    assert.equal(mudancas.length, 1);
    assert.equal(mudancas[0].p.para, 'Em Andamento');
    assert.deepEqual(banco.escritas(/chamado_espera_peca/), [], 'a rota nao mexe na espera: quem encerra e o ciclo');
});

test('PATCH /chamados/:id: continuar em "Aguardando Peça" nao chama o ciclo nem mexe na espera por peça', async () => {
    banco = bancoDoPatch(atualPadrao({ status: 'Aguardando Peça' }));
    await chamar('PATCH', '/chamados/ch_1', { status: 'Aguardando Peça', descricao: 'nova' });
    assert.deepEqual(mudancas, []);
    assert.deepEqual(banco.escritas(/chamado_espera_peca/), []);
});
