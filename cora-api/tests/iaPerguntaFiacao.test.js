'use strict';
// Fase 4 (PR 4.31, fatia 3a): o "Pergunte ao ERP" pede contratos, cobrancas, contas a pagar e clientes aos servicos de
// dados dos dominios em vez de montar o SQL nessas tabelas. Roda sem Postgres: banco falso que anota SQL e parametros.
// Prova o SQL e os parametros de cada consulta (inclusive os filtros opcionais) e o desenho das tabelas de resposta.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { CONSULTAS } = require('../services/ia/pergunte');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const T = 'tnt_x';
const HOJE = '2026-12-01';

function bancoFalso(responde = () => undefined) {
    const reg = [];
    const resp = (tipo) => async (sql, params) => {
        const s = norm(sql); reg.push({ tipo, s, params });
        const r = responde(s, params);
        return r === undefined ? (tipo === 'all' ? [] : null) : r;
    };
    return { reg, dbAll: resp('all'), dbGet: resp('get'), dbRun: resp('run') };
}
const roda = (nome, db, p = {}, ctx) => CONSULTAS[nome].executar(db, T, p, HOJE, ctx);

/* ---------- contratos ---------- */

test('contratos_vencendo: filtros opcionais entram na ordem e o padrao e 30 dias a partir de hoje', async () => {
    const db = bancoFalso(() => [{ id: 'CT-1', cliente: 'Padaria', tipo_contrato: 'pmoc', data_fim: '2026-12-20', renovacao_automatica: 0, valor_mensal: 900, frequencia_cobranca: 'monthly' }]);
    const r = await roda('contratos_vencendo', db, { data_de: '2026-12-01', data_ate: '2026-12-31', tipo: 'pmoc', renova_sozinho: true });
    const q = db.reg[0];
    assert.match(q.s, /FROM contratos ct LEFT JOIN clientes c ON c\.id = ct\.cliente_id/);
    assert.match(q.s, /ct\.status = 'Ativo' AND ct\.data_fim BETWEEN \? AND \? AND ct\.tipo_contrato = \? AND COALESCE\(ct\.renovacao_automatica, 0\) = \? ORDER BY ct\.data_fim LIMIT 200/);
    assert.deepEqual(q.params, [T, T, '2026-12-01', '2026-12-31', 'pmoc', 1]);
    assert.equal(r.linhas[0][0], 'CT-1');
    assert.equal(r.linhas[0][4], 'não');
    assert.equal(r.totais.contratos, 1);

    const db2 = bancoFalso();
    await roda('contratos_vencendo', db2, {});
    assert.deepEqual(db2.reg[0].params, [T, T, HOJE, '2026-12-31']);
    assert.ok(!/tipo_contrato = \?/.test(db2.reg[0].s));
    const db3 = bancoFalso();
    await roda('contratos_vencendo', db3, { renova_sozinho: false });
    assert.deepEqual(db3.reg[0].params, [T, T, HOJE, '2026-12-31', 0]);
});

test('contratos_por_status: filtra por situacao e tipo, e soma o MRR so dos ativos', async () => {
    const db = bancoFalso(() => [
        { id: 'CT-1', cliente: 'A', tipo_contrato: 'pmoc', status: 'Ativo', valor_mensal: 300, frequencia_cobranca: 'monthly', data_inicio: '2026-01-01', data_fim: '2026-12-31' },
        { id: 'CT-2', cliente: 'B', tipo_contrato: 'pmoc', status: 'Enviado', valor_mensal: 700, frequencia_cobranca: 'monthly', data_inicio: '2026-12-01', data_fim: '2027-12-01' },
    ]);
    const r = await roda('contratos_por_status', db, { status: 'Ativo', tipo: 'pmoc' });
    assert.match(db.reg[0].s, /WHERE COALESCE\(ct\.tenant_id, \?\) = \? AND ct\.status = \? AND ct\.tipo_contrato = \? ORDER BY ct\.updated_at DESC LIMIT 200/);
    assert.deepEqual(db.reg[0].params, [T, T, 'Ativo', 'pmoc']);
    assert.equal(r.totais.contratos, 2);
    assert.match(r.totais.mrr_equivalente, /300,00/);
    const db2 = bancoFalso();
    await roda('contratos_por_status', db2, {});
    assert.deepEqual(db2.reg[0].params, [T, T]);
});

test('receita_recorrente: agrupa os ativos por tipo e soma o total e a quantidade', async () => {
    const db = bancoFalso(() => [{ tipo_contrato: 'pmoc', qtd: 2, mrr: 800 }, { tipo_contrato: null, qtd: 1, mrr: 200 }]);
    const r = await roda('receita_recorrente', db);
    assert.match(db.reg[0].s, /FROM contratos WHERE COALESCE\(tenant_id, \?\) = \? AND status = 'Ativo' GROUP BY tipo_contrato ORDER BY mrr DESC/);
    assert.match(db.reg[0].s, new RegExp('SUM\\(' + require('../services/contratos/valor').sqlMensal().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\)'), 'o trecho mensal do Valor entra na soma');
    assert.deepEqual(db.reg[0].params, [T, T]);
    assert.equal(r.totais.contratos_ativos, 3);
    assert.match(r.totais.mrr_total, /1\.000,00/);
    assert.match(r.totais.arr, /12\.000,00/);
    assert.equal(r.linhas[1][0], '—');
});

/* ---------- cobrancas e contas ---------- */

test('clientes_inadimplentes: limite pelos dias minimos, filtro pelo valor minimo e atraso em dias', async () => {
    const db = bancoFalso(() => [
        { cliente: 'A', titulos: 2, valor: 900, mais_antigo: '2026-11-01' },
        { cliente: 'B', titulos: 1, valor: 100, mais_antigo: '2026-11-05' },
    ]);
    const r = await roda('clientes_inadimplentes', db, { dias_minimos: 10, valor_minimo: 500 });
    assert.match(db.reg[0].s, /GROUP BY c\.nome ORDER BY valor DESC LIMIT 200/);
    assert.match(db.reg[0].s, /cb\.status = 'OVERDUE' OR \(cb\.status IN \('PENDING', 'OPEN'\) AND cb\.data_vencimento < \?\)\) AND cb\.data_vencimento <= \?/);
    assert.deepEqual(db.reg[0].params, [T, T, HOJE, '2026-11-21']);
    assert.equal(r.linhas.length, 1, 'B fica de fora: valor abaixo de 500');
    assert.equal(r.linhas[0][3], '30 dias');
    assert.equal(r.totais.clientes, 1);
    const db2 = bancoFalso();
    await roda('clientes_inadimplentes', db2, {});
    assert.deepEqual(db2.reg[0].params, [T, T, HOJE, HOJE]);
});

test('cobrancas_periodo: PAID filtra pelo pagamento, OVERDUE inclui as em aberto vencidas, sem situacao so o periodo', async () => {
    const pago = bancoFalso();
    await roda('cobrancas_periodo', pago, { status: 'PAID', data_de: '2026-12-01', data_ate: '2026-12-31' });
    assert.match(pago.reg[0].s, /cb\.data_pagamento BETWEEN \? AND \? AND cb\.status = \? ORDER BY cb\.data_pagamento LIMIT 300/);
    assert.deepEqual(pago.reg[0].params, [T, T, '2026-12-01', '2026-12-31 23:59:59', 'PAID']);

    const atraso = bancoFalso();
    await roda('cobrancas_periodo', atraso, { status: 'OVERDUE', data_de: '2026-11-01', data_ate: '2026-11-30' });
    assert.match(atraso.reg[0].s, /cb\.data_vencimento BETWEEN \? AND \? AND \(cb\.status = 'OVERDUE' OR \(cb\.status IN \('PENDING','OPEN'\) AND cb\.data_vencimento < \?\)\) ORDER BY cb\.data_vencimento/);
    assert.deepEqual(atraso.reg[0].params, [T, T, '2026-11-01', '2026-11-30 23:59:59', HOJE]);

    const livre = bancoFalso(() => [{ id: 'b1', cliente: 'A', valor: 500, data_vencimento: '2026-12-05', data_pagamento: null, status: 'PENDING' }]);
    const r = await roda('cobrancas_periodo', livre, {});
    assert.deepEqual(livre.reg[0].params, [T, T, '2026-12-01', `${HOJE} 23:59:59`]);
    assert.ok(!/AND cb\.status/.test(livre.reg[0].s));
    assert.equal(r.linhas[0][3], '—');
    assert.equal(r.totais.cobrancas, 1);
});

test('contas_a_pagar: ate a data pedida (30 dias por padrao) ou so as atrasadas (ate ontem)', async () => {
    const db = bancoFalso(() => [{ descricao: 'Aluguel', fornecedor: null, valor: 2000, data_vencimento: '2026-11-20', status: 'aberto' }, { descricao: 'Gas', fornecedor: 'X', valor: 350, data_vencimento: '2026-12-10', status: 'aberto' }]);
    const r = await roda('contas_a_pagar', db, {});
    assert.match(db.reg[0].s, /FROM fin_contas WHERE COALESCE\(tenant_id, \?\) = \? AND tipo = 'pagar' AND status IN \('aberto', 'atrasado'\) AND data_vencimento <= \? ORDER BY data_vencimento LIMIT 300/);
    assert.deepEqual(db.reg[0].params, [T, T, '2026-12-31']);
    assert.deepEqual(r.linhas.map((l) => l[4]), ['atrasada', 'a vencer']);
    assert.equal(r.linhas[0][1], '—');
    const atrasadas = bancoFalso();
    await roda('contas_a_pagar', atrasadas, { so_atrasadas: true, data_ate: '2027-06-01' });
    assert.deepEqual(atrasadas.reg[0].params, [T, T, '2026-11-30']);
    const ate = bancoFalso();
    await roda('contas_a_pagar', ate, { data_ate: '2026-12-15' });
    assert.deepEqual(ate.reg[0].params, [T, T, '2026-12-15']);
});

/* ---------- ficha do cliente ---------- */

function bancoFicha(clientes) {
    return bancoFalso((s) => {
        if (/FROM clientes WHERE/.test(s)) return clientes;
        if (/FROM contratos WHERE cliente_id/.test(s)) return [{ id: 'CT-1', tipo_contrato: 'pmoc', status: 'Ativo', valor_mensal: 500, frequencia_cobranca: 'monthly', data_fim: '2027-06-30' }];
        if (/FROM cobrancas WHERE client_id/.test(s)) return { n: 2, v: 900, atrasadas: 1 };
        if (/FROM chamados WHERE cliente_id/.test(s)) return { n: 3 };
        return undefined;
    });
}

test('ficha_cliente: acha o cliente por parte do nome e junta contratos, cobrancas e chamados em aberto dele', async () => {
    const db = bancoFicha([{ id: 'c1', nome: 'Padaria Pao Quente' }]);
    const r = await roda('ficha_cliente', db, { cliente: 'Pão' });
    const cli = db.reg.find((q) => /FROM clientes WHERE/.test(q.s));
    assert.match(cli.s, /lower\(translate\(COALESCE\(nome, ''\)/);
    assert.match(cli.s, /LIKE \? OR .*LIKE \?\) ORDER BY nome LIMIT 5/);
    assert.match(cli.s, /translate\(COALESCE\(fantasia, ''\)/);
    assert.deepEqual(cli.params, [T, T, '%pao%', '%pao%']);
    assert.deepEqual(db.reg.find((q) => /FROM contratos WHERE cliente_id/.test(q.s)).params, ['c1']);
    assert.match(db.reg.find((q) => /FROM contratos WHERE cliente_id/.test(q.s)).s, /status <> 'Cancelado' ORDER BY data_fim DESC LIMIT 20/);
    assert.deepEqual(db.reg.find((q) => /FROM cobrancas WHERE client_id/.test(q.s)).params, [HOJE, 'c1']);
    assert.deepEqual(db.reg.find((q) => /FROM chamados WHERE cliente_id/.test(q.s)).params, ['c1']);
    assert.equal(r.totais.cliente, 'Padaria Pao Quente');
    assert.equal(r.totais.contratos, 1);
    assert.equal(r.totais.cobrancas_em_aberto, 2);
    assert.equal(r.totais.cobrancas_atrasadas, 1);
    assert.match(r.totais.valor_em_aberto, /900,00/);
});

test('ficha_cliente: sem nome, sem resultado e com varios resultados', async () => {
    await assert.rejects(roda('ficha_cliente', bancoFicha([]), {}), { code: 'PARAMETRO_INVALIDO' });
    const nenhum = await roda('ficha_cliente', bancoFicha([]), { cliente: 'Zzz' });
    assert.equal(nenhum.totais.clientes, 0);
    const varios = bancoFicha([{ id: 'c1', nome: 'Clinica A' }, { id: 'c2', nome: 'Clinica B' }]);
    const r = await roda('ficha_cliente', varios, { cliente: 'Clinica' });
    assert.equal(r.totais.clientes, 2);
    assert.equal(varios.reg.length, 1, 'com mais de um cliente nao consulta contratos, cobrancas nem chamados');
});

/* ---------- consultas diretas dos dominios ---------- */

test('Dados dos dominios: SQL e parametros exatos de cliente por nome, chamados abertos e cobrancas em aberto do cliente', async () => {
    const ClientesDados = require('../services/clientes/clientesDados');
    const ChamadosDados = require('../services/chamados/chamadosDados');
    const CobrancasDados = require('../services/pagamentos/cobrancasDados');

    const c = bancoFalso();
    await ClientesDados.porNomeParaPergunta(c, T, 'Pão');
    assert.match(c.reg[0].s, /^SELECT id, nome FROM clientes WHERE COALESCE\(tenant_id, \?\) = \? AND \(.+\) ORDER BY nome LIMIT 5$/);
    assert.deepEqual(c.reg[0].params, [T, T, '%pao%', '%pao%']);

    const ch = bancoFalso(() => ({ n: 4 }));
    await ChamadosDados.abertosDoCliente(ch, 'c1');
    assert.equal(ch.reg[0].s, "SELECT COUNT(*) AS n FROM chamados WHERE cliente_id = ? AND COALESCE(deleted, 0) = 0 AND status NOT IN ('Resolvido', 'Fechado', 'Cancelado')");
    assert.deepEqual(ch.reg[0].params, ['c1']);

    const cb = bancoFalso(() => ({ n: 0, v: 0, atrasadas: 0 }));
    await CobrancasDados.emAbertoDoCliente(cb, 'c1', HOJE);
    assert.match(cb.reg[0].s, /FROM cobrancas WHERE client_id = \? AND status IN \('PENDING', 'OPEN', 'OVERDUE'\)$/);
    assert.match(cb.reg[0].s, /SUM\(CASE WHEN status = 'OVERDUE' OR data_vencimento < \? THEN 1 ELSE 0 END\) AS atrasadas/);
    assert.deepEqual(cb.reg[0].params, [HOJE, 'c1']);
});

test('clientes_inadimplentes: valor exatamente igual ao minimo continua na lista', async () => {
    const db = bancoFalso(() => [{ cliente: 'A', titulos: 1, valor: 500, mais_antigo: '2026-11-01' }, { cliente: 'B', titulos: 1, valor: 499.99, mais_antigo: '2026-11-02' }]);
    const r = await roda('clientes_inadimplentes', db, { valor_minimo: 500 });
    assert.deepEqual(r.linhas.map((l) => l[0]), ['A']);
});

/* ---------- busca sem acento ---------- */

test('sqlBusca: tira acento e maiusculas, remove curingas do usuario e embrulha em %', () => {
    const { semAcento, like, SEM_ACENTO_SQL } = require('../services/sqlBusca');
    assert.equal(semAcento('Ação Café'), 'acao cafe');
    assert.equal(semAcento(null), '');
    assert.equal(like('Ôníbus_%'), '%onibus%');
    assert.equal(like('A%B_C'), '%abc%');
    assert.match(SEM_ACENTO_SQL('fantasia'), /^lower\(translate\(COALESCE\(fantasia, ''\), /);
});

/* ---------- guarda estrutural ---------- */

test('ia/pergunte.js nao le mais contratos, cobrancas nem contas a pagar direto', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'ia', 'pergunte.js'), 'utf8');
    const tabelas = new Set([...src.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_]+)/g)].map((m) => m[1]));
    for (const t of ['contratos', 'cobrancas', 'fin_contas', 'fin_fluxo_caixa']) assert.ok(!tabelas.has(t), `pergunte.js ainda le ${t} direto`);
    for (const chamada of ['ContratosDados.vencendoParaPergunta', 'ContratosDados.porStatusParaPergunta', 'ContratosDados.mrrPorTipo',
        'CobrancasDados.inadimplentesPorCliente', 'CobrancasDados.noPeriodoParaPergunta', 'ContasDados.pagarAteLista', 'ClientesDados.porNomeParaPergunta']) {
        assert.ok(src.includes(chamada), `faltou ${chamada}`);
    }
});
