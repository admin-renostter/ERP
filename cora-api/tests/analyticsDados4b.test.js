'use strict';
// Painel comercial (BI), fatia 4b: drillDown, coorte de retencao, exportCSV e anomalias leem por services/analytics/analyticsDados.js.
// O banco e falso (substitui os metodos de db/provedor so durante cada teste): o teste confere o SQL, os parametros e as contas do servico.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const prov = require('../db/provedor');
const Dados = require('../services/analytics/analyticsDados');
const Analytics = require('../services/AnalyticsService');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

async function comBanco({ all = () => [], get = () => ({}) } = {}, fn) {
    const salvo = { g: prov.dbGet, a: prov.dbAll };
    const vistos = [];
    prov.dbAll = async (s, p) => { vistos.push({ s: norm(s), p: p || [] }); return all(norm(s), p || [], vistos.length); };
    prov.dbGet = async (s, p) => { vistos.push({ s: norm(s), p: p || [] }); return get(norm(s), p || [], vistos.length); };
    try { return await fn(vistos); } finally { prov.dbAll = salvo.a; prov.dbGet = salvo.g; }
}
const banco = () => {
    const chamadas = [];
    return { chamadas, dbAll: async (s, p) => { chamadas.push({ s: norm(s), p: p || [] }); return []; }, dbGet: async (s, p) => { chamadas.push({ s: norm(s), p: p || [] }); return {}; } };
};
const SINCE = "'2026-01-01'";
const TT = " AND tenant_id = 'T1'";

// ---------- modulo de dados ----------
test('analytics 4b: o modulo exporta as consultas novas', () => {
    for (const n of ['drillCobrancas', 'drillChamados', 'drillCotacoes', 'drillLeads', 'drillClientesTop', 'cohortNovosClientes', 'cohortRetidos',
        'receitaMensalParaAnomalias', 'chamadosMensaisParaAnomalias', 'leadsMensaisParaAnomalias']) assert.equal(typeof Dados[n], 'function', n);
});

test('analytics 4b: drill por tabela usa corte, tenant, status e limite como parametro', async () => {
    const casos = [
        [Dados.drillCobrancas, 'FROM cobrancas WHERE created_at >= \'2026-01-01\' AND tenant_id = \'T1\' AND status = \'PAID\' ORDER BY created_at DESC LIMIT ?', /SELECT id, contract_id, client_id, status, valor, data_vencimento, created_at/],
        [Dados.drillChamados, 'FROM chamados WHERE data_abertura >= \'2026-01-01\' AND tenant_id = \'T1\' AND status = \'PAID\' ORDER BY data_abertura DESC LIMIT ?', /SELECT id, cliente_id, tecnico_id, titulo, status, prioridade, data_abertura, data_conclusao/],
        [Dados.drillCotacoes, 'FROM cotacoes WHERE created_at >= \'2026-01-01\' AND tenant_id = \'T1\' AND status = \'PAID\' ORDER BY created_at DESC LIMIT ?', /SELECT id, cliente_id, lead_id, status, custo_total, titulo, created_at/],
        [Dados.drillLeads, 'FROM leads WHERE created_at >= \'2026-01-01\' AND tenant_id = \'T1\' AND status = \'PAID\' ORDER BY created_at DESC LIMIT ?', /SELECT id, nome, email, telefone, origem, status, pontuacao, created_at/],
    ];
    for (const [fn, fim, colunas] of casos) {
        const b = banco();
        await fn(b, { sinceExpr: SINCE, tt: TT, statusFilter: " AND status = 'PAID'", limit: 25 });
        assert.equal(b.chamadas.length, 1);
        assert.ok(b.chamadas[0].s.endsWith(fim), b.chamadas[0].s);
        assert.match(b.chamadas[0].s, colunas);
        assert.deepEqual(b.chamadas[0].p, [25]);
    }
});

test('analytics 4b: clientes_top filtra o tenant do cliente, so lista quem pagou e ordena pela receita', async () => {
    const b = banco();
    await Dados.drillClientesTop(b, { sinceExpr: SINCE, tenantId: 'T1', allTenants: false, limit: 7 });
    const s = b.chamadas[0].s;
    assert.match(s, /LEFT JOIN cobrancas co ON co\.client_id = c\.id AND co\.created_at >= '2026-01-01'/);
    assert.match(s, /WHERE c\.tenant_id = 'T1' GROUP BY c\.id HAVING COALESCE\(SUM\(CASE WHEN co\.status = 'PAID' THEN co\.valor ELSE 0 END\), 0\) > 0 ORDER BY receita_paga DESC LIMIT \?$/);
    assert.deepEqual(b.chamadas[0].p, [7]);
    for (const extra of [{ allTenants: true }, { tenantId: null }]) {
        const c = banco();
        await Dados.drillClientesTop(c, { sinceExpr: SINCE, tenantId: 'T1', allTenants: false, limit: 7, ...extra });
        assert.doesNotMatch(c.chamadas[0].s, /c\.tenant_id/);
    }
});

test('analytics 4b: coorte, novos clientes: primeira cobranca paga dentro do mes, no tenant', async () => {
    const b = banco();
    await Dados.cohortNovosClientes(b, { tenantId: 'T1', inicioMes: '2026-03-01', fimMes: '2026-03-31' });
    const s = b.chamadas[0].s;
    assert.match(s, /^SELECT DISTINCT client_id FROM cobrancas WHERE status = 'PAID' AND client_id IS NOT NULL AND tenant_id = 'T1'/);
    assert.match(s, /AND client_id NOT IN \( SELECT DISTINCT client_id FROM cobrancas WHERE status = 'PAID' AND client_id IS NOT NULL AND CAST\(NULLIF\(CAST\(data_pagamento AS TEXT\), ''\) AS DATE\) < CAST\('2026-03-01' AS DATE\) \)/);
    assert.match(s, /AND CAST\(NULLIF\(CAST\(data_pagamento AS TEXT\), ''\) AS DATE\) >= CAST\('2026-03-01' AS DATE\) AND CAST\(NULLIF\(CAST\(data_pagamento AS TEXT\), ''\) AS DATE\) <= CAST\('2026-03-31' AS DATE\)$/);
    assert.deepEqual(b.chamadas[0].p, []);
    const c = banco();
    await Dados.cohortNovosClientes(c, { tenantId: null, inicioMes: '2026-03-01', fimMes: '2026-03-31' });
    assert.match(c.chamadas[0].s, /AND tenant_id IS NOT NULL AND client_id NOT IN/);
});

test('analytics 4b: coorte, retidos: um ? por cliente, depois as duas datas', async () => {
    const b = banco();
    await Dados.cohortRetidos(b, { ids: ['a', 'b', 'c'], targetStart: '2026-04-01', targetEnd: '2026-04-30' });
    assert.match(b.chamadas[0].s, /^SELECT COUNT\(DISTINCT client_id\) as n FROM cobrancas WHERE status = 'PAID' AND client_id IN \(\?,\?,\?\) AND CAST\(NULLIF\(CAST\(data_pagamento AS TEXT\), ''\) AS DATE\) >= CAST\(NULLIF\(CAST\(\? AS TEXT\), ''\) AS DATE\) AND CAST\(NULLIF\(CAST\(data_pagamento AS TEXT\), ''\) AS DATE\) <= CAST\(NULLIF\(CAST\(\? AS TEXT\), ''\) AS DATE\)$/);
    assert.deepEqual(b.chamadas[0].p, ['a', 'b', 'c', '2026-04-01', '2026-04-30']);
});

test('analytics 4b: series mensais das anomalias usam o corte e o tenant', async () => {
    for (const [fn, tabela, col] of [[Dados.receitaMensalParaAnomalias, 'cobrancas', 'created_at'], [Dados.chamadosMensaisParaAnomalias, 'chamados', 'data_abertura'], [Dados.leadsMensaisParaAnomalias, 'leads', 'created_at']]) {
        const b = banco();
        await fn(b, { desde: SINCE, tt: TT });
        assert.match(b.chamadas[0].s, new RegExp(`TO_CHAR\\(CAST\\(NULLIF\\(CAST\\(${col} AS TEXT\\), ''\\) AS TIMESTAMP\\), 'YYYY-MM'\\) as mes`));
        assert.match(b.chamadas[0].s, new RegExp(`FROM ${tabela} WHERE ${col} >= '2026-01-01' AND tenant_id = 'T1' GROUP BY mes ORDER BY mes ASC$`));
        const c = banco();
        await fn(c, { desde: SINCE, tt: '' });
        assert.doesNotMatch(c.chamadas[0].s, /tenant_id/);
    }
});

// ---------- servico ----------
test('analytics 4b: drillDown limita a 500, aplica status e so deixa superadmin ver todos os tenants', async () => {
    await comBanco({ all: () => [{ id: 1 }, { id: 2 }] }, async (vistos) => {
        const r = await Analytics.drillDown({ tenantId: 'T1', isSuperadmin: false }, 'cobrancas', { period: '30d', status: 'PAID', limit: 9999 });
        assert.equal(r.metric, 'cobrancas'); assert.equal(r.period, '30d'); assert.equal(r.total, 2); assert.equal(r.limit, 500);
        assert.equal(r.tenantId, 'T1'); assert.deepEqual(r.data, [{ id: 1 }, { id: 2 }]);
        assert.deepEqual(vistos[0].p, [500]);
        assert.match(vistos[0].s, /FROM cobrancas WHERE created_at >= '\d{4}-\d{2}-\d{2}' AND tenant_id = 'T1' AND status = 'PAID' ORDER BY created_at DESC LIMIT \?$/);
        await Analytics.drillDown({ tenantId: 'T1', isSuperadmin: false }, 'leads', { allTenants: true });
        assert.match(vistos[1].s, /FROM leads WHERE created_at >= '\d{4}-\d{2}-\d{2}' AND tenant_id = 'T1' ORDER BY/);
        const t = await Analytics.drillDown({ tenantId: 'T1', isSuperadmin: true }, 'leads', { allTenants: true });
        assert.equal(t.tenantId, null);
        assert.doesNotMatch(vistos[2].s, /tenant_id/);
        assert.equal(t.limit, 100);
        assert.equal(t.period, '90d');
    });
});

test('analytics 4b: drillDown encaminha cada metrica para a consulta certa e recusa a desconhecida', async () => {
    await comBanco({}, async (vistos) => {
        const req = { tenantId: 'T1', isSuperadmin: false };
        for (const [metrica, tabela] of [['cobrancas', 'cobrancas'], ['tickets', 'chamados'], ['cotacoes', 'cotacoes'], ['leads', 'leads'], ['clientes_top', 'clientes']]) {
            vistos.length = 0;
            await Analytics.drillDown(req, metrica, {});
            assert.equal(vistos.length, 1, metrica);
            assert.match(vistos[0].s, new RegExp(`FROM ${tabela}\\b`), metrica);
        }
        vistos.length = 0;
        await assert.rejects(() => Analytics.drillDown(req, 'xyz', {}), (e) => e.status === 400 && /Métrica desconhecida: xyz/.test(e.message));
        assert.equal(vistos.length, 0);
    });
});

test('analytics 4b: exportCSV pede ate 10000 linhas, escapa virgula, aspas e quebra de linha', async () => {
    const linhas = [{ id: 1, nome: 'Ana, a "boa"', obs: null }, { id: 2, nome: 'linha\ndois', obs: 'x' }];
    await comBanco({ all: () => linhas }, async (vistos) => {
        const r = await Analytics.exportCSV({ tenantId: 'T1' }, 'leads', { period: '30d' });
        assert.deepEqual(vistos[0].p, [500], 'o drillDown limita a 500 mesmo quando o export pede 10000 (comportamento de antes)');
        assert.equal(r.total, 2);
        assert.equal(r.csv, 'id,nome,obs\n1,"Ana, a ""boa""",\n2,"linha\ndois",x');
        assert.match(r.filename, /^renostter_leads_30d_\d{4}-\d{2}-\d{2}\.csv$/);
    });
});

test('analytics 4b: exportCSV sem linhas devolve csv vazio', async () => {
    await comBanco({ all: () => [] }, async () => {
        const r = await Analytics.exportCSV({ tenantId: 'T1' }, 'leads', { period: '30d' });
        assert.deepEqual(r, { csv: '', filename: 'leads_30d.csv', total: 0 });
    });
});

test('analytics 4b: coorte calcula a retencao por mes e o resumo', async () => {
    await comBanco({
        all: (s) => (/SELECT DISTINCT client_id/.test(s) ? [{ client_id: 'c1' }, { client_id: 'c2' }, { client_id: 'c3' }, { client_id: 'c4' }] : []),
        get: () => ({ n: 3 }),
    }, async (vistos) => {
        const r = await Analytics.cohortRetention({ tenantId: 'T1' }, { meses: 3 });
        assert.equal(r.meses, 3);
        assert.equal(r.tenantId, 'T1');
        assert.deepEqual(r.cohorts.map((c) => c.retencao.length), [3, 2, 1]);
        assert.ok(r.cohorts.every((c) => c.total === 4));
        assert.deepEqual(r.cohorts[0].retencao, [75, 75, 75]);
        assert.equal(r.summary.total_cohorts, 3);
        assert.equal(r.summary.retencao_media_m1, 75);
        assert.equal(r.summary.retencao_media_m3, null);
        const retidos = vistos.filter((v) => /COUNT\(DISTINCT client_id\) as n/.test(v.s));
        assert.equal(retidos.length, 6);
        assert.deepEqual(retidos[0].p.slice(0, 4), ['c1', 'c2', 'c3', 'c4']);
        assert.match(retidos[0].p[4], /^\d{4}-\d{2}-01$/);
        assert.match(retidos[0].p[5], /^\d{4}-\d{2}-\d{2}$/);
    });
});

test('analytics 4b: coorte sem clientes novos devolve total 0 e retencao nula, sem consultar retidos', async () => {
    await comBanco({ all: () => [] }, async (vistos) => {
        const r = await Analytics.cohortRetention({ tenantId: 'T1' }, { meses: 2 });
        assert.deepEqual(r.cohorts.map((c) => [c.total, c.retencao]), [[0, [null, null]], [0, [null]]]);
        assert.equal(r.summary.total_cohorts, 0);
        assert.equal(r.summary.retencao_media_m1, null);
        assert.equal(vistos.filter((v) => /as n/.test(v.s)).length, 0);
    });
});

test('analytics 4b: coorte limita a 12 meses e usa 6 por padrao; todos os tenants so para superadmin', async () => {
    await comBanco({ all: () => [] }, async (vistos) => {
        assert.equal((await Analytics.cohortRetention({ tenantId: 'T1' }, { meses: 50 })).meses, 12);
        assert.equal((await Analytics.cohortRetention({ tenantId: 'T1' }, {})).meses, 6);
        assert.equal((await Analytics.cohortRetention({ tenantId: 'T1', isSuperadmin: true }, { meses: 1, allTenants: true })).tenantId, null);
        assert.equal((await Analytics.cohortRetention({ tenantId: 'T1', isSuperadmin: false }, { meses: 1, allTenants: true })).tenantId, 'T1');
    });
});

test('analytics 4b: anomalias marcam a variacao fora do normal, com severidade e direcao', async () => {
    const serie = [10, 12, 11, 13, 10, 40].map((v, i) => ({ mes: `2026-0${i + 1}`, valor: v }));
    await comBanco({ all: () => serie }, async (vistos) => {
        const r = await Analytics.detectAnomalies({ tenantId: 'T1' }, { lookbackMonths: 6 });
        assert.equal(r.tenantId, 'T1');
        assert.equal(r.total, 3);
        assert.deepEqual(r.anomalies.map((a) => a.metric), ['revenue', 'tickets', 'leads']);
        const a = r.anomalies[0];
        assert.equal(a.name, 'Receita mensal'); assert.equal(a.mes, '2026-06'); assert.equal(a.valor_atual, 40);
        assert.equal(a.media_historica, 11.2); assert.equal(a.severity, 'high'); assert.equal(a.direction, 'up');
        assert.ok(a.z_score > 2.5);
        assert.equal(vistos.length, 3);
        assert.ok(vistos.every((v) => /AND tenant_id = 'T1' GROUP BY mes ORDER BY mes ASC$/.test(v.s)));
    });
});

test('analytics 4b: anomalias ignoram serie curta e serie estavel, e marcam queda', async () => {
    await comBanco({ all: () => [{ mes: '1', valor: 5 }, { mes: '2', valor: 6 }] }, async () => {
        assert.equal((await Analytics.detectAnomalies({ tenantId: 'T1' })).total, 0);
    });
    await comBanco({ all: () => [10, 10, 10, 10].map((v, i) => ({ mes: String(i), valor: v })) }, async () => {
        assert.equal((await Analytics.detectAnomalies({ tenantId: 'T1' })).total, 0);
    });
    await comBanco({ all: () => [40, 38, 42, 41, 10].map((v, i) => ({ mes: String(i), valor: v })) }, async () => {
        const r = await Analytics.detectAnomalies({ tenantId: 'T1' });
        assert.equal(r.anomalies[0].direction, 'down');
    });
});

test('analytics 4b: anomalias sem tenant nao filtram tenant', async () => {
    await comBanco({ all: () => [] }, async (vistos) => {
        await Analytics.detectAnomalies({ tenantId: null });
        assert.equal(vistos.length, 3);
        assert.ok(vistos.every((v) => !/tenant_id/.test(v.s)));
    });
});

test('analytics 4b: o servico nao escreve mais SQL nem chama dbAll/dbGet', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'AnalyticsService.js'), 'utf8');
    assert.doesNotMatch(src, /\bdb(Get|All)\(/);
    assert.doesNotMatch(src, /\bFROM (cobrancas|chamados|cotacoes|leads|inventory|clientes|usuarios)\b/i);
});

test('analytics 4b: anomalias consultam receita paga, chamados e leads nessa ordem, olhando os meses pedidos', async () => {
    const serie = [10, 12, 11, 13, 10, 40].map((v, i) => ({ mes: `2026-0${i + 1}`, valor: v }));
    const mesesAtras = (n) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d.getTime(); };
    for (const meses of [6, 3]) {
        await comBanco({ all: () => serie }, async (vistos) => {
            await Analytics.detectAnomalies({ tenantId: 'T1' }, { lookbackMonths: meses });
            assert.match(vistos[0].s, /FROM cobrancas WHERE/);
            assert.match(vistos[0].s, /SUM\(CASE WHEN status = 'PAID' THEN valor ELSE 0 END\)/);
            assert.match(vistos[1].s, /FROM chamados WHERE/);
            assert.match(vistos[2].s, /FROM leads WHERE/);
            for (const v of vistos) {
                const corte = new Date(v.s.match(/>= '(\d{4}-\d{2}-\d{2})'/)[1] + 'T12:00:00').getTime();
                const dias = Math.abs(corte - mesesAtras(meses)) / 86400000;
                assert.ok(dias <= 3, `corte de ${meses} meses fora do esperado (${dias.toFixed(1)} dias de diferenca): ${v.s}`);
            }
        });
    }
});

test('analytics 4b: coorte carrega o tenant da requisicao na consulta de novos clientes', async () => {
    await comBanco({ all: () => [] }, async (vistos) => {
        await Analytics.cohortRetention({ tenantId: 'T7' }, { meses: 1 });
        assert.match(vistos[0].s, /AND tenant_id = 'T7' AND client_id NOT IN/);
        vistos.length = 0;
        await Analytics.cohortRetention({ tenantId: 'T7', isSuperadmin: true }, { meses: 1, allTenants: true });
        assert.match(vistos[0].s, /AND tenant_id = 'T7' AND client_id NOT IN/, 'a coorte de hoje sempre filtra pelo tenant da requisicao (comportamento de antes)');
    });
});
