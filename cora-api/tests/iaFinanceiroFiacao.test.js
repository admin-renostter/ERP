'use strict';
// Fase 4 (PR 4.31, fatia 2): o resumo financeiro da IA pede os numeros aos servicos de dados dos dominios
// (cobrancas, contas a pagar/receber, contratos) em vez de ler as tabelas direto. Roda sem Postgres: banco falso
// que anota SQL e parametros, e responde pelo SQL. Prova o SQL de cada funcao nova e a fiacao do `indicadores`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub } = require('./_stubs');

stub('services/contratos/ContratoManager', {
    ContratoManager: class { async getRMRMetrics() { return { mrr: 800, contratosAtivos: 2, novoMes: 0, churnedMes: 0, churnRate: 0 }; } },
});

const CobrancasDados = require('../services/pagamentos/cobrancasDados');
const ContasDados = require('../services/financeiro/contasDados');
const ContratosDados = require('../services/contratos/contratosDados');
const Fin = require('../services/ia/financeiro');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const TN = 'tnt_x';

function bancoFalso(responde = () => undefined) {
    const reg = [];
    const resp = (tipo) => async (sql, params) => {
        const s = norm(sql); reg.push({ tipo, s, params });
        const r = responde(s, params);
        if (r instanceof Error) throw r;
        return r === undefined ? (tipo === 'all' ? [] : null) : r;
    };
    return { reg, dbAll: resp('all'), dbGet: resp('get'), dbRun: resp('run') };
}

/* ---------- SQL e parametros das funcoes novas ---------- */

test('cobrancasDados: vencidas, a receber e recebidas levam tenant e datas, na ordem certa', async () => {
    const db = bancoFalso();
    await CobrancasDados.vencidasParaIA(db, TN, '2026-12-01');
    await CobrancasDados.aReceberNoPeriodo(db, TN, '2026-12-01', '2026-12-08');
    await CobrancasDados.recebidasDesde(db, TN, '2026-11-24');
    const [v, a, r] = db.reg;
    assert.match(v.s, /FROM cobrancas cb LEFT JOIN clientes c ON c\.id = cb\.client_id/);
    assert.match(v.s, /cb\.status = 'OVERDUE' OR \(cb\.status IN \('PENDING', 'OPEN'\) AND cb\.data_vencimento < \?\)/);
    assert.match(v.s, /ORDER BY cb\.valor DESC/);
    assert.deepEqual(v.params, [TN, TN, '2026-12-01']);
    assert.match(a.s, /FROM cobrancas WHERE COALESCE\(tenant_id, \?\) = \? AND status IN \('PENDING', 'OPEN'\) AND data_vencimento BETWEEN \? AND \?/);
    assert.deepEqual(a.params, [TN, TN, '2026-12-01', '2026-12-08']);
    assert.match(r.s, /status = 'PAID' AND data_pagamento >= \?/);
    assert.deepEqual(r.params, [TN, TN, '2026-11-24']);
});

test('contasDados: cada funcao filtra tipo, status, tenant e datas como a IA fazia', async () => {
    const db = bancoFalso();
    await ContasDados.receberVencidas(db, TN, '2026-12-01');
    await ContasDados.receberNoPeriodo(db, TN, '2026-12-01', '2026-12-08');
    await ContasDados.pagarAte(db, TN, '2026-12-08');
    await ContasDados.pagarAtrasadas(db, TN, '2026-12-01');
    await ContasDados.recebidasDesde(db, TN, '2026-11-24');
    await ContasDados.caixaPrevisto(db, TN, '2026-12-01', '2026-12-31');
    const [rv, rp, pa, pt, rd, cx] = db.reg;
    assert.match(rv.s, /f\.tipo = 'receber' AND f\.status IN \('aberto', 'atrasado'\) AND f\.data_vencimento < \?/);
    assert.match(rv.s, /COALESCE\(c\.nome, f\.descricao\) AS cliente/);
    assert.deepEqual(rv.params, [TN, TN, '2026-12-01']);
    assert.match(rp.s, /tipo = 'receber' AND status = 'aberto' AND data_vencimento BETWEEN \? AND \?/);
    assert.deepEqual(rp.params, [TN, TN, '2026-12-01', '2026-12-08']);
    assert.match(pa.s, /tipo = 'pagar' AND status IN \('aberto', 'atrasado'\) AND data_vencimento <= \?/);
    assert.deepEqual(pa.params, [TN, TN, '2026-12-08']);
    assert.match(pt.s, /tipo = 'pagar' AND status IN \('aberto', 'atrasado'\) AND data_vencimento < \?/);
    assert.deepEqual(pt.params, [TN, TN, '2026-12-01']);
    assert.match(rd.s, /SUM\(COALESCE\(valor_final, valor_inicial\)\)/);
    assert.match(rd.s, /tipo = 'receber' AND status = 'pago' AND data_pagamento >= \?/);
    assert.deepEqual(rd.params, [TN, TN, '2026-11-24']);
    assert.match(cx.s, /FROM fin_fluxo_caixa/);
    assert.match(cx.s, /status = 'previsto' AND data BETWEEN \? AND \? GROUP BY tipo/);
    assert.deepEqual(cx.params, [TN, TN, '2026-12-01', '2026-12-31']);
});

test('contratosDados: vencendo e esteira levam tenant, datas e o limite de parado', async () => {
    const db = bancoFalso();
    const limite = new Date('2026-11-26T13:00:00Z');
    await ContratosDados.vencendoParaIA(db, TN, '2026-12-01', '2026-12-31');
    await ContratosDados.esteiraParaIA(db, TN, limite);
    const [v, e] = db.reg;
    assert.match(v.s, /ct\.status = 'Ativo' AND ct\.data_fim IS NOT NULL AND ct\.data_fim BETWEEN \? AND \? ORDER BY ct\.data_fim/);
    assert.deepEqual(v.params, [TN, TN, '2026-12-01', '2026-12-31']);
    assert.match(e.s, /enviado_em < \?/);
    assert.match(e.s, /status IN \('Rascunho', 'Aguardando aprovação', 'Pronto para envio', 'Enviado', 'Em assinatura'\) GROUP BY status/);
    assert.deepEqual(e.params, [limite, TN, TN]);
});

/* ---------- fiacao do indicadores ---------- */

const AGORA = new Date('2026-12-01T13:00:00Z'); // 10h em Sao Paulo, hoje = 2026-12-01
function bancoDoResumo({ quebra } = {}) {
    return bancoFalso((s) => {
        if (quebra && quebra.test(s)) return new Error('tabela ausente');
        if (/FROM cobrancas cb LEFT JOIN/.test(s)) return [{ id: 'b1', valor: 900, data_vencimento: '2026-11-10', cliente: 'Padaria Pao Quente' }];
        if (/FROM fin_contas f LEFT JOIN/.test(s)) return [{ id: 1, valor: 100, data_vencimento: '2026-11-20', cliente: 'Clinica Bem Estar' }];
        if (/FROM cobrancas WHERE .*status IN \('PENDING', 'OPEN'\)/.test(s)) return { valor: 500, qtd: 1 };
        if (/FROM cobrancas WHERE .*status = 'PAID'/.test(s)) return { valor: 500, qtd: 1 };
        if (/tipo = 'receber' AND status = 'aberto'/.test(s)) return { valor: 50, qtd: 1 };
        if (/tipo = 'pagar' .*data_vencimento <= \?/.test(s)) return { valor: 2350, qtd: 2 };
        if (/tipo = 'pagar' .*data_vencimento < \?/.test(s)) return { valor: 350, qtd: 1 };
        if (/tipo = 'receber' AND status = 'pago'/.test(s)) return { valor: 70, qtd: 1 };
        if (/FROM fin_fluxo_caixa/.test(s)) return [{ tipo: 'entrada', valor: 1500 }, { tipo: 'saida', valor: 4000 }];
        if (/FROM contratos ct LEFT JOIN/.test(s)) return [{ id: 'CT-1', data_fim: '2026-12-20', renovacao_automatica: 0, valor_mensal: 900, frequencia_cobranca: 'quarterly', cliente: 'Padaria Pao Quente' }];
        if (/FROM contratos WHERE/.test(s)) return [{ status: 'Enviado', qtd: 1, parados: 1 }];
        return undefined;
    });
}

test('indicadores: junta o que os servicos de dados devolvem, no tenant e nas datas certas', async () => {
    const db = bancoDoResumo();
    const i = await Fin.indicadores(db, { tenant: TN, agora: AGORA });
    assert.equal(i.data, '2026-12-01');
    assert.equal(i.inadimplencia.total, 1000);
    assert.equal(i.inadimplencia.titulos, 2);
    assert.equal(i.inadimplencia.clientes, 2);
    assert.deepEqual(i.inadimplencia.principais[0], { cliente: 'Padaria Pao Quente', valor: 900, titulos: 1, maior_atraso_dias: 21 });
    assert.deepEqual(i.semana.a_receber, { valor: 550, qtd: 2 });
    assert.deepEqual(i.semana.a_pagar, { valor: 2350, qtd: 2, ja_atrasado: { valor: 350, qtd: 1 } });
    assert.deepEqual(i.semana.recebido_ultimos_7_dias, { valor: 570, qtd: 2 });
    assert.equal(i.recorrencia.mrr, 800);
    assert.equal(i.contratos_vencendo_30_dias.length, 1);
    assert.equal(i.contratos_vencendo_30_dias[0].renova_sozinho, false);
    assert.deepEqual(i.esteira_contratos, { Enviado: { qtd: 1, parados_mais_5_dias: 1 } });
    assert.deepEqual(i.caixa_previsto_30_dias, { entradas: 1500, saidas: 4000, saldo: -2500 });

    // todas as 11 consultas rodaram, todas no tenant pedido e com as datas da semana
    assert.equal(db.reg.length, 11);
    for (const q of db.reg) assert.ok(q.params.includes(TN), `consulta sem o tenant: ${q.s.slice(0, 60)}`);
    // cada consulta recebe exatamente as datas da sua janela (hoje, +7 dias, -7 dias, +30 dias)
    const params = (re) => { const q = db.reg.filter((x) => re.test(x.s)); assert.equal(q.length, 1, `esperava 1 consulta para ${re}`); return q[0].params; };
    assert.deepEqual(params(/FROM cobrancas cb LEFT JOIN/), [TN, TN, '2026-12-01']);
    assert.deepEqual(params(/FROM fin_contas f LEFT JOIN/), [TN, TN, '2026-12-01']);
    assert.deepEqual(params(/FROM cobrancas WHERE .*status IN \('PENDING', 'OPEN'\)/), [TN, TN, '2026-12-01', '2026-12-08']);
    assert.deepEqual(params(/FROM cobrancas WHERE .*status = 'PAID'/), [TN, TN, '2026-11-24']);
    assert.deepEqual(params(/tipo = 'receber' AND status = 'aberto'/), [TN, TN, '2026-12-01', '2026-12-08']);
    assert.deepEqual(params(/tipo = 'pagar' .*data_vencimento <= \?/), [TN, TN, '2026-12-08']);
    assert.deepEqual(params(/tipo = 'pagar' .*data_vencimento < \?/), [TN, TN, '2026-12-01']);
    assert.deepEqual(params(/tipo = 'receber' AND status = 'pago'/), [TN, TN, '2026-11-24']);
    assert.deepEqual(params(/FROM fin_fluxo_caixa/), [TN, TN, '2026-12-01', '2026-12-31']);
    assert.deepEqual(params(/FROM contratos ct LEFT JOIN/), [TN, TN, '2026-12-01', '2026-12-31']);
    const esteira = db.reg.find((q) => /GROUP BY status/.test(q.s));
    assert.equal(esteira.params[0].toISOString(), '2026-11-26T13:00:00.000Z');
});

test('indicadores: consulta que falha vira zero e nao derruba o resumo', async () => {
    const origWarn = console.warn; console.warn = () => {};
    try {
        const db = bancoDoResumo({ quebra: /tipo = 'pagar' .*data_vencimento <= \?/ });
        const i = await Fin.indicadores(db, { tenant: TN, agora: AGORA });
        assert.deepEqual(i.semana.a_pagar, { valor: 0, qtd: 0, ja_atrasado: { valor: 350, qtd: 1 } });
        assert.equal(i.inadimplencia.total, 1000);
    } finally { console.warn = origWarn; }
});

/* ---------- guarda estrutural ---------- */

test('ia/financeiro.js so toca a tabela da propria IA e pede o resto aos servicos de dados', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'ia', 'financeiro.js'), 'utf8');
    const tabelas = [...src.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN)\s+([a-z_]+)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(tabelas)], ['ia_sugestoes']);
    for (const chamada of ['CobrancasDados.vencidasParaIA(db, tenant, hoje)', 'ContasDados.receberVencidas(db, tenant, hoje)',
        'ContasDados.caixaPrevisto(db, tenant, hoje, em30)', 'ContratosDados.vencendoParaIA(db, tenant, hoje, em30)']) {
        assert.ok(src.includes(chamada), `faltou ${chamada}`);
    }
});
