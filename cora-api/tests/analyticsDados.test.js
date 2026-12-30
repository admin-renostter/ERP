'use strict';
// Painel comercial (BI), getOverview: as consultas moram em services/analytics/analyticsDados.js (Fase 4.31, fatia 4a).
// Aqui o banco e falso: o teste confere o SQL, o filtro de tenant, os cortes de data e que o servico so monta a resposta.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/analytics/analyticsDados');

const SINCE = "'2026-01-01'";
const PREV = "'2025-01-01'";
const TT = " AND tenant_id = 'T1'";

function bancoFalso(respostas = {}) {
    const chamadas = [];
    const responde = (sql) => {
        for (const [re, valor] of Object.entries(respostas)) if (new RegExp(re, 'i').test(sql)) return valor;
        return undefined;
    };
    const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
    return {
        chamadas,
        dbGet: async (sql, ...p) => { chamadas.push({ s: norm(sql), p }); return responde(sql); },
        dbAll: async (sql, ...p) => { chamadas.push({ s: norm(sql), p }); return responde(sql); },
    };
}
const f = (extra = {}) => ({ sinceExpr: SINCE, prevExpr: PREV, tt: TT, tenantId: 'T1', allTenants: false, ...extra });
const sql = async (fn, args) => { const b = bancoFalso(); await fn(b, args); assert.equal(b.chamadas.length, 1); return b.chamadas[0].s; };

test('analytics: o modulo exporta as 17 consultas do getOverview (e as da fatia 4b, testadas em analyticsDados4b)', () => {
    const doOverview = Object.keys(Dados).filter((n) => !/^(drill|cohort)|ParaAnomalias$/.test(n));
    assert.deepEqual(doOverview.sort(), [
        'chamadosDoPeriodo', 'chamadosPeriodoAnterior', 'chamadosPorMes', 'cobrancasDoPeriodo', 'cobrancasPeriodoAnterior',
        'cotacoesDoPeriodo', 'cotacoesPeriodoAnterior', 'cotacoesPorMes', 'desempenhoDosTecnicos', 'equipamentosMaisCotados',
        'estoqueResumo', 'leadsDoPeriodo', 'leadsPeriodoAnterior', 'leadsPorOrigem', 'manutencoesPreventivas', 'melhoresClientes',
        'receitaPorMes',
    ]);
});

test('analytics: devolve a linha do banco sem mexer', async () => {
    const linha = { total: 3 };
    const b = bancoFalso({ 'FROM cobrancas': linha });
    assert.equal(await Dados.cobrancasDoPeriodo(b, f()), linha);
    const lista = [{ mes: '2026-01' }];
    const c = bancoFalso({ 'GROUP BY mes': lista });
    assert.equal(await Dados.receitaPorMes(c, f()), lista);
});

test('analytics: cobrancas do periodo e do periodo anterior', async () => {
    const a = await sql(Dados.cobrancasDoPeriodo, f());
    assert.match(a, /FROM cobrancas WHERE created_at >= '2026-01-01' AND tenant_id = 'T1'$/);
    assert.match(a, /SUM\(CASE WHEN status = 'PAID' THEN valor ELSE 0 END\) as total_recebido/);
    assert.match(a, /SUM\(CASE WHEN status = 'OVERDUE' THEN valor ELSE 0 END\) as total_vencido/);
    assert.match(a, /status IN \('PENDING','OPEN'\) THEN valor ELSE 0 END\) as total_pendente/);
    const p = await sql(Dados.cobrancasPeriodoAnterior, f());
    assert.match(p, /FROM cobrancas WHERE created_at >= '2025-01-01' AND created_at < '2026-01-01' AND tenant_id = 'T1'$/);
});

test('analytics: chamados, cotacoes e leads, periodo atual e anterior', async () => {
    assert.match(await sql(Dados.chamadosDoPeriodo, f()), /FROM chamados WHERE data_abertura >= '2026-01-01' AND tenant_id = 'T1'$/);
    assert.match(await sql(Dados.chamadosDoPeriodo, f()), /status NOT IN \('Resolvido','Fechado','Cancelado'\) THEN 1 END\) as em_aberto/);
    assert.match(await sql(Dados.chamadosPeriodoAnterior, f()), /FROM chamados WHERE data_abertura >= '2025-01-01' AND data_abertura < '2026-01-01' AND tenant_id = 'T1'$/);
    assert.match(await sql(Dados.cotacoesDoPeriodo, f()), /FROM cotacoes WHERE created_at >= '2026-01-01' AND tenant_id = 'T1'$/);
    assert.match(await sql(Dados.cotacoesDoPeriodo, f()), /AVG\(custo_total\) as ticket_medio/);
    assert.match(await sql(Dados.cotacoesPeriodoAnterior, f()), /FROM cotacoes WHERE created_at >= '2025-01-01' AND created_at < '2026-01-01' AND tenant_id = 'T1'$/);
    assert.match(await sql(Dados.leadsDoPeriodo, f()), /FROM leads WHERE created_at >= '2026-01-01' AND tenant_id = 'T1'$/);
    assert.match(await sql(Dados.leadsDoPeriodo, f()), /converted_to_cliente_id IS NOT NULL THEN 1 END\) as convertidos_cliente/);
    assert.match(await sql(Dados.leadsPeriodoAnterior, f()), /FROM leads WHERE created_at >= '2025-01-01' AND created_at < '2026-01-01' AND tenant_id = 'T1'$/);
});

test('analytics: preventivas usam a data de hoje em Sao Paulo e o filtro de tenant', async () => {
    const s = await sql(Dados.manutencoesPreventivas, f());
    assert.match(s, /FROM manutencoes_preventivas WHERE 1=1 AND tenant_id = 'T1'$/);
    assert.match(s, /status = 'Pendente' AND proxima_data < '\d{4}-\d{2}-\d{2}'/);
    assert.match(s, /status = 'Concluida' THEN 1 END\) as concluidas/);
});

test('analytics: estoque so conta item ativo e separa equipamentos', async () => {
    const s = await sql(Dados.estoqueResumo, f());
    assert.match(s, /FROM inventory WHERE ativo = 1 AND tenant_id = 'T1'$/);
    assert.match(s, /estoque_atual <= 5 THEN 1 END\) as baixo_estoque/);
    assert.match(s, /categoria = 'equipamento' THEN estoque_atual \* preco_venda ELSE 0 END\) as valor_equipamentos/);
});

test('analytics: series por mes agrupam e ordenam pelo mes', async () => {
    for (const [fn, tabela, col] of [[Dados.receitaPorMes, 'cobrancas', 'created_at'], [Dados.chamadosPorMes, 'chamados', 'data_abertura'], [Dados.cotacoesPorMes, 'cotacoes', 'created_at']]) {
        const s = await sql(fn, f());
        assert.match(s, new RegExp(`TO_CHAR\\(CAST\\(NULLIF\\(CAST\\(${col} AS TEXT\\), ''\\) AS TIMESTAMP\\), 'YYYY-MM'\\) as mes`));
        assert.match(s, new RegExp(`FROM ${tabela} WHERE ${col} >= '2026-01-01' AND tenant_id = 'T1' GROUP BY mes ORDER BY mes ASC$`));
    }
});

test('analytics: equipamentos mais cotados filtram o tenant pela cotacao (c.tenant_id)', async () => {
    const s = await sql(Dados.equipamentosMaisCotados, f());
    assert.match(s, /FROM cotacao_itens ci JOIN cotacoes c ON c\.id = ci\.cotacao_id/);
    assert.match(s, /WHERE ci\.tipo = 'equipamento' AND c\.created_at >= '2026-01-01' AND c\.tenant_id = 'T1'/);
    assert.doesNotMatch(s, / AND tenant_id = /);
    assert.match(s, /ORDER BY vezes_cotado DESC LIMIT 10$/);
});

test('analytics: leads por origem', async () => {
    const s = await sql(Dados.leadsPorOrigem, f());
    assert.match(s, /FROM leads WHERE created_at >= '2026-01-01' AND tenant_id = 'T1' GROUP BY origem ORDER BY total DESC$/);
    assert.match(s, /status IN \('ganho','convertido'\) THEN 1 END\) as convertidos/);
});

test('analytics: melhores clientes cruzam cobrancas e chamados no periodo e filtram o tenant do cliente', async () => {
    const s = await sql(Dados.melhoresClientes, f());
    assert.match(s, /LEFT JOIN cobrancas co ON co\.client_id = c\.id AND co\.created_at >= '2026-01-01'/);
    assert.match(s, /LEFT JOIN chamados ch ON ch\.cliente_id = c\.id AND ch\.data_abertura >= '2026-01-01'/);
    assert.match(s, /WHERE c\.tenant_id = 'T1' GROUP BY c\.id/);
    assert.match(s, /ORDER BY receita_paga DESC, qtd_chamados DESC LIMIT 10$/);
});

test('analytics: melhores clientes de todos os tenants nao filtram tenant', async () => {
    const s1 = await sql(Dados.melhoresClientes, f({ allTenants: true }));
    assert.doesNotMatch(s1, /c\.tenant_id/);
    const s2 = await sql(Dados.melhoresClientes, f({ tenantId: null }));
    assert.doesNotMatch(s2, /c\.tenant_id/);
});

test('analytics: desempenho dos tecnicos so lista tecnico ativo e filtra o tenant pelo chamado (ch.tenant_id)', async () => {
    const s = await sql(Dados.desempenhoDosTecnicos, f());
    assert.match(s, /LEFT JOIN chamados ch ON ch\.tecnico_id = u\.id AND ch\.data_abertura >= '2026-01-01' AND ch\.tenant_id = 'T1'/);
    assert.match(s, /WHERE u\.role IN \('tecnico', 'tech'\) AND u\.ativo = 1 GROUP BY u\.id ORDER BY total_chamados DESC LIMIT 10$/);
});

test('analytics: sem filtro (todos os tenants) nenhuma consulta fala em tenant', async () => {
    const g = f({ tt: '', allTenants: true });
    for (const nome of Object.keys(Dados).filter((n) => !/^(drill|cohort)|ParaAnomalias$/.test(n))) {
        const b = bancoFalso();
        await Dados[nome](b, g);
        assert.doesNotMatch(b.chamadas[0].s, /tenant_id/, nome);
    }
});

test('analytics: o servico passa as expressoes de data prontas e nao escreve mais SQL do getOverview', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'AnalyticsService.js'), 'utf8');
    const ini = src.indexOf('async function getOverview');
    const fim = src.indexOf('async function', ini + 10);
    const corpo = src.slice(ini, fim < 0 ? undefined : fim);
    assert.match(corpo, /Dados\.cobrancasDoPeriodo\(db, f\)/);
    assert.match(corpo, /Dados\.desempenhoDosTecnicos\(db, f\)/);
    assert.doesNotMatch(corpo, /dbGet\(|dbAll\(/, 'getOverview ainda chama dbGet/dbAll');
    assert.doesNotMatch(corpo, /\bFROM (cobrancas|chamados|cotacoes|leads|inventory|clientes|usuarios)\b/i);
});

test('analytics: o modulo de dados recebe o banco, nao o importa', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'analytics', 'analyticsDados.js'), 'utf8');
    assert.doesNotMatch(src, /require\(/);
});

test('analytics: getOverview pede cada indicador ao banco com o corte e o tenant da requisicao', async () => {
    const prov = require('../db/provedor');
    const { ContratoManager } = require('../services/contratos/ContratoManager');
    const salvo = { g: prov.dbGet, a: prov.dbAll, r: ContratoManager.prototype.getRMRMetrics };
    const vistos = [];
    const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
    prov.dbGet = async (s) => { vistos.push(norm(s)); return {}; };
    prov.dbAll = async (s) => { vistos.push(norm(s)); return []; };
    ContratoManager.prototype.getRMRMetrics = async () => ({});
    try {
        const Analytics = require('../services/AnalyticsService');
        const dados = await Analytics.getOverview({ tenantId: 'T9', query: {} }, { period: '12m', noCache: true });
        assert.equal(dados.tenantId, 'T9');
        assert.equal(vistos.length, 17, 'o getOverview faz 17 consultas (o RMR vem do ContratoManager)');
        const atual = vistos.filter((q) => /FROM chamados WHERE data_abertura >= '\d{4}-\d{2}-\d{2}' AND tenant_id = 'T9'$/.test(q));
        const anterior = vistos.filter((q) => /FROM chamados WHERE data_abertura >= '\d{4}-\d{2}-\d{2}' AND data_abertura < '\d{4}-\d{2}-\d{2}' AND tenant_id = 'T9'$/.test(q));
        assert.equal(atual.length, 1, 'chamados do periodo atual');
        assert.equal(anterior.length, 1, 'chamados do periodo anterior');
        const cortes = (q) => q.match(/'\d{4}-\d{2}-\d{2}'/g);
        assert.notEqual(cortes(atual[0])[0], cortes(anterior[0])[0], 'o periodo anterior comeca antes do atual');
        assert.equal(cortes(anterior[0])[1], cortes(atual[0])[0], 'o anterior termina onde o atual comeca');
        const comTenant = vistos.filter((q) => /tenant_id = 'T9'/.test(q));
        assert.equal(comTenant.length, 17, 'toda consulta carrega o tenant da requisicao');
        const todos = await Analytics.getOverview({ tenantId: 'T9', isSuperadmin: true, query: { allTenants: 'true' } }, { period: '12m', noCache: true });
        assert.equal(todos.scope, 'all');
    } catch (e) { throw e; } finally { prov.dbGet = salvo.g; prov.dbAll = salvo.a; ContratoManager.prototype.getRMRMetrics = salvo.r; }
});
