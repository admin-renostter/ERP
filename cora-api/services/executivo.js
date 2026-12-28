/**
 * Onda 3 — painel executivo: receita × custo, MRR e churn, margem por contrato e por cliente.
 *
 * Fontes (tudo já no banco depois das Ondas 1 e 2):
 *   - receita realizada: fin_contas a receber pagas (valor líquido) e o caixa realizado (fin_fluxo_caixa);
 *   - peças: saídas de estoque com chamado (erp_colecoes stock_movements × custo do produto em inventory);
 *   - mão de obra: horas de check-in/check-out da agenda × custo/hora de CADA técnico (services/custoTecnico.js:
 *     salário do RH + encargos + custo extra ÷ horas do mês; sem ficha, o padrão CUSTO_HORA_TECNICO);
 *   - despesas diretas: contas a pagar pagas ligadas ao contrato;
 *   - MRR: valor mensal dos contratos ativos; churn: contrato que saiu de Ativo (contrato_eventos) no mês.
 */
const Config = require('../config');
const H = 3600000;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const mesDe = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
const custoHora = () => Number(Config.bruto('CUSTO_HORA_TECNICO') || 0);

function periodo({ de, ate, agora = new Date() } = {}) {
    // Sem "ate": até agora + 1 min de folga — o relógio do banco (NOW() dos lançamentos) pode estar
    // alguns ms à frente do relógio do Node, e o que acabou de ser gravado ficava fora do período.
    const fim = ate ? new Date(`${String(ate).slice(0, 10)}T23:59:59-03:00`) : new Date(agora.getTime() + 60 * 1000);
    const ini = de ? new Date(`${String(de).slice(0, 10)}T00:00:00-03:00`) : (() => { const d = new Date(fim); d.setUTCMonth(d.getUTCMonth() - 11); d.setUTCDate(1); d.setUTCHours(3, 0, 0, 0); return d; })();
    return { ini, fim };
}

/** Data em que cada contrato deixou de ser Ativo (evento da esteira; sem evento, a data de fim). */
async function contratosComSaida(db, tenant) {
    return db.dbAll(`SELECT c.id, c.cliente_id, c.titulo, c.tipo_contrato, c.status, c.valor_mensal, c.data_inicio, c.data_fim, c.assinado_em, cl.nome AS cliente,
            CASE WHEN c.status = 'Ativo' THEN NULL ELSE COALESCE(
                (SELECT MIN(e.criado_em) FROM contrato_eventos e WHERE e.contrato_id = c.id AND e.de_status = 'Ativo' AND COALESCE(e.para_status, '') <> 'Ativo'),
                CAST(c.data_fim AS TIMESTAMP)) END AS saiu_em
        FROM contratos c LEFT JOIN clientes cl ON cl.id = c.cliente_id
        WHERE COALESCE(c.tenant_id, 'tnt_default') = ? AND (c.status = 'Ativo' OR c.assinado_em IS NOT NULL OR EXISTS (SELECT 1 FROM contrato_eventos e WHERE e.contrato_id = c.id AND e.para_status = 'Ativo'))`, [tenant]);
}

function mrrEm(contratos, momento) {
    return contratos.filter((c) => {
        const entrou = new Date(c.assinado_em || c.data_inicio);
        const saiu = c.saiu_em ? new Date(c.saiu_em) : null;
        return entrou <= momento && (!saiu || saiu > momento);
    }).reduce((s, c) => s + Number(c.valor_mensal || 0), 0);
}

/** Custos por chamado no período: peças (estoque) e mão de obra (agenda). */
async function custosPorChamado(db, tenant, ini, fim) {
    const pecas = await db.dbAll(`SELECT m.dados->>'ticketId' AS chamado_id,
            SUM(ABS(COALESCE((m.dados->>'quantity')::numeric, 0)) * COALESCE(NULLIF(m.dados->>'unitCost', '')::numeric, NULLIF(p.dados->>'costPrice', '')::numeric, 0)) AS custo
        FROM erp_colecoes m
        LEFT JOIN erp_colecoes p ON p.tenant_id = m.tenant_id AND p.colecao = 'inventory' AND p.id = m.dados->>'productId'
        WHERE m.tenant_id = ? AND m.colecao = 'stock_movements' AND m.excluido_em IS NULL AND m.dados->>'type' = 'saida'
          AND COALESCE(m.dados->>'ticketId', '') <> '' AND COALESCE(m.dados->>'status', 'aprovado') <> 'recusado'
          AND m.criado_em BETWEEN ? AND ?
        GROUP BY 1`, [tenant, ini, fim]);
    const horas = await db.dbAll(`SELECT chamado_id, tecnico_id, SUM(horas_trabalhadas) AS horas FROM agenda_tecnico
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND status = 'concluido' AND chamado_id IS NOT NULL AND check_out_em BETWEEN ? AND ? GROUP BY chamado_id, tecnico_id`, [tenant, ini, fim]);
    const Custo = require('./custoTecnico');
    const custos = horas.length ? await Custo.porUsuario(db, tenant) : new Map();
    const mapa = new Map();
    const pega = (id) => { if (!mapa.has(id)) mapa.set(id, { pecas: 0, horas: 0, mao_obra: 0 }); return mapa.get(id); };
    pecas.forEach((p) => { pega(p.chamado_id).pecas += Number(p.custo) || 0; });
    horas.forEach((h) => { const x = pega(h.chamado_id); const hh = Number(h.horas) || 0; x.horas += hh; x.mao_obra += hh * Custo.custoDe(custos, h.tecnico_id); });
    if (!mapa.size) return [];
    const ids = [...mapa.keys()];
    const ch = await db.dbAll(`SELECT id, cliente_id, sla_contrato_id, dados_json FROM chamados WHERE id = ANY(?::text[])`, [ids]);
    const contratoDo = (c) => { if (c.sla_contrato_id) return c.sla_contrato_id; try { const d = JSON.parse(c.dados_json || '{}'); return d.contrato_id || d.contractId || null; } catch (_) { return null; } };
    const info = new Map(ch.map((c) => [c.id, { cliente_id: c.cliente_id, contrato_id: contratoDo(c) }]));
    return ids.map((id) => ({ chamado_id: id, cliente_id: info.get(id) ? info.get(id).cliente_id : null, contrato_id: info.get(id) ? info.get(id).contrato_id : null, ...mapa.get(id) }));
}

/** Margem por contrato e por cliente no período. */
async function margens(db, tenant, opts = {}) {
    const { ini, fim } = periodo(opts);
    const ch = custoHora();
    const comFicha = (await db.dbGet(`SELECT COUNT(*) AS n FROM rh_colaboradores WHERE usuario_id IS NOT NULL AND situacao <> 'desligado' AND (custo_hora_fixo > 0 OR salario_cifrado IS NOT NULL)`)).n;
    const receitas = await db.dbAll(`SELECT contrato_id, cliente_id, SUM(COALESCE(valor_pago, valor_inicial)) AS receita FROM fin_contas
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tipo = 'receber' AND status = 'pago' AND data_pagamento BETWEEN ? AND ? GROUP BY contrato_id, cliente_id`,
    [tenant, ini.toISOString().slice(0, 10), fim.toISOString().slice(0, 10)]);
    const despesas = await db.dbAll(`SELECT contrato_id, SUM(COALESCE(valor_pago, valor_inicial)) AS despesa FROM fin_contas
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tipo = 'pagar' AND status = 'pago' AND contrato_id IS NOT NULL AND data_pagamento BETWEEN ? AND ? GROUP BY contrato_id`,
    [tenant, ini.toISOString().slice(0, 10), fim.toISOString().slice(0, 10)]);
    const custos = await custosPorChamado(db, tenant, ini, fim);
    const contratos = await db.dbAll(`SELECT c.id, c.titulo, c.tipo_contrato, c.status, c.valor_mensal, c.cliente_id, cl.nome AS cliente FROM contratos c
        LEFT JOIN clientes cl ON cl.id = c.cliente_id WHERE COALESCE(c.tenant_id, 'tnt_default') = ?`, [tenant]);
    const clientes = new Map((await db.dbAll(`SELECT id, nome FROM clientes WHERE COALESCE(tenant_id, 'tnt_default') = ?`, [tenant])).map((c) => [c.id, c.nome]));

    const porContrato = new Map(), porCliente = new Map();
    const linha = (mapa, k, base) => { if (!mapa.has(k)) mapa.set(k, { ...base, receita: 0, pecas: 0, horas: 0, mao_obra: 0, despesas: 0, chamados: 0 }); return mapa.get(k); };
    contratos.forEach((c) => linha(porContrato, c.id, { contrato_id: c.id, titulo: c.titulo, tipo: c.tipo_contrato, status: c.status, cliente_id: c.cliente_id, cliente: c.cliente, valor_mensal: Number(c.valor_mensal || 0) }));
    for (const r of receitas) {
        if (r.contrato_id && porContrato.has(r.contrato_id)) porContrato.get(r.contrato_id).receita += Number(r.receita);
        const cli = r.cliente_id || (r.contrato_id && porContrato.get(r.contrato_id) ? porContrato.get(r.contrato_id).cliente_id : null);
        if (cli) linha(porCliente, cli, { cliente_id: cli, cliente: clientes.get(cli) || cli }).receita += Number(r.receita);
    }
    for (const d of despesas) if (porContrato.has(d.contrato_id)) {
        const l = porContrato.get(d.contrato_id); l.despesas += Number(d.despesa);
        if (l.cliente_id) linha(porCliente, l.cliente_id, { cliente_id: l.cliente_id, cliente: clientes.get(l.cliente_id) || l.cliente_id }).despesas += Number(d.despesa);
    }
    for (const c of custos) {
        const mo = c.mao_obra;
        if (c.contrato_id && porContrato.has(c.contrato_id)) { const l = porContrato.get(c.contrato_id); l.pecas += c.pecas; l.horas += c.horas; l.mao_obra += mo; l.chamados++; }
        if (c.cliente_id) { const l = linha(porCliente, c.cliente_id, { cliente_id: c.cliente_id, cliente: clientes.get(c.cliente_id) || c.cliente_id }); l.pecas += c.pecas; l.horas += c.horas; l.mao_obra += mo; l.chamados++; }
    }
    const fecha = (l) => {
        const custo = l.pecas + l.mao_obra + l.despesas;
        const margem = l.receita - custo;
        return { ...l, receita: r2(l.receita), pecas: r2(l.pecas), horas: Math.round(l.horas * 10) / 10, mao_obra: r2(l.mao_obra), despesas: r2(l.despesas),
            custo: r2(custo), margem: r2(margem), margem_pct: l.receita ? Math.round((margem / l.receita) * 1000) / 10 : null };
    };
    const lc = [...porContrato.values()].filter((l) => l.receita || l.pecas || l.horas || l.despesas || l.status === 'Ativo').map(fecha).sort((a, b) => a.margem - b.margem);
    const lcl = [...porCliente.values()].map(fecha).sort((a, b) => b.margem - a.margem);
    return { periodo: { de: ini.toISOString().slice(0, 10), ate: fim.toISOString().slice(0, 10) }, custo_hora: ch, custo_hora_configurado: ch > 0 || Number(comFicha) > 0, contratos: lc, clientes: lcl };
}

/** Painel: KPIs, série mensal, MRR/churn e destaques. */
async function painel(db, tenant, opts = {}) {
    const agora = opts.agora || new Date();
    const { ini, fim } = periodo({ ...opts, agora });
    const meses = [];
    for (let d = new Date(ini); d <= fim; d.setUTCMonth(d.getUTCMonth() + 1)) meses.push(mesDe(d));
    const caixa = await db.dbAll(`SELECT TO_CHAR(data_realizado, 'YYYY-MM') AS mes, tipo, SUM(valor) AS total FROM fin_fluxo_caixa
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND status = 'realizado' AND data_realizado BETWEEN ? AND ? GROUP BY 1, 2`,
    [tenant, ini.toISOString().slice(0, 10), fim.toISOString().slice(0, 10)]);
    const contratos = await contratosComSaida(db, tenant);
    const serie = meses.map((m) => {
        const fimMes = new Date(`${m}-01T00:00:00-03:00`); fimMes.setUTCMonth(fimMes.getUTCMonth() + 1); fimMes.setTime(fimMes.getTime() - 1000);
        const iniMes = new Date(`${m}-01T00:00:00-03:00`);
        const entradas = caixa.filter((c) => c.mes === m && c.tipo === 'entrada').reduce((s, c) => s + Number(c.total), 0);
        const saidas = caixa.filter((c) => c.mes === m && c.tipo === 'saida').reduce((s, c) => s + Number(c.total), 0);
        const mrrIni = mrrEm(contratos, new Date(iniMes.getTime() - 1000));
        const saiu = contratos.filter((c) => c.saiu_em && new Date(c.saiu_em) >= iniMes && new Date(c.saiu_em) <= fimMes);
        const churnValor = saiu.reduce((s, c) => s + Number(c.valor_mensal || 0), 0);
        return { mes: m, receita: r2(entradas), despesas: r2(saidas), resultado: r2(entradas - saidas), mrr: r2(mrrEm(contratos, fimMes)),
            churn_contratos: saiu.length, churn_valor: r2(churnValor), churn_pct: mrrIni ? Math.round((churnValor / mrrIni) * 1000) / 10 : null };
    });
    const ativos = contratos.filter((c) => c.status === 'Ativo');
    const mrr = ativos.reduce((s, c) => s + Number(c.valor_mensal || 0), 0);
    const ult3 = serie.slice(-3);
    const churn3 = ult3.reduce((s, x) => s + (x.churn_pct || 0), 0) / (ult3.length || 1);
    const hoje = agora.toISOString().slice(0, 10);
    const em60 = new Date(agora.getTime() + 60 * 24 * H).toISOString().slice(0, 10);
    const vencendo = await db.dbAll(`SELECT c.id, c.titulo, c.data_fim, c.valor_mensal, c.renovacao_automatica, cl.nome AS cliente FROM contratos c LEFT JOIN clientes cl ON cl.id = c.cliente_id
        WHERE COALESCE(c.tenant_id, 'tnt_default') = ? AND c.status = 'Ativo' AND c.data_fim BETWEEN ? AND ? ORDER BY c.data_fim LIMIT 20`, [tenant, hoje, em60]);
    const inad = await db.dbGet(`SELECT COUNT(*) AS n, COALESCE(SUM(valor_inicial), 0) AS total, COUNT(DISTINCT cliente_id) AS clientes FROM fin_contas
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tipo = 'receber' AND status IN ('aberto', 'atrasado') AND data_vencimento < ?`, [tenant, hoje]);
    const aReceber30 = await db.dbGet(`SELECT COALESCE(SUM(valor_inicial), 0) AS total FROM fin_contas WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tipo = 'receber' AND status IN ('aberto', 'atrasado') AND data_vencimento BETWEEN ? AND ?`,
        [tenant, hoje, new Date(agora.getTime() + 30 * 24 * H).toISOString().slice(0, 10)]);
    const nps = await require('./chamados/nps').resumo(db, tenant, { dias: 90, agora }).catch(() => null);
    const sla = await require('./chamados/sla').resumo(db, tenant, { dias: 30, agora }).catch(() => null);
    const m = await margens(db, tenant, { ...opts, agora });
    const total = m.contratos.reduce((s, l) => ({ receita: s.receita + l.receita, custo: s.custo + l.custo }), { receita: 0, custo: 0 });
    const agenda = await db.dbGet(`SELECT COALESCE(SUM(horas_trabalhadas), 0) AS horas, COUNT(*) AS atendimentos FROM agenda_tecnico
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND status = 'concluido' AND check_out_em >= ?`, [tenant, new Date(agora.getTime() - 30 * 24 * H)]);
    const mesAtual = serie[serie.length - 1] || { receita: 0, despesas: 0, resultado: 0 };
    return {
        periodo: { de: ini.toISOString().slice(0, 10), ate: fim.toISOString().slice(0, 10) },
        kpis: {
            receita_mes: mesAtual.receita, despesas_mes: mesAtual.despesas, resultado_mes: mesAtual.resultado,
            mrr: r2(mrr), contratos_ativos: ativos.length, ticket_medio: ativos.length ? r2(mrr / ativos.length) : null,
            churn_medio_3m: Math.round(churn3 * 10) / 10,
            inadimplencia: { valor: r2(inad.total), contas: Number(inad.n), clientes: Number(inad.clientes) },
            a_receber_30d: r2(aReceber30.total),
            margem_contratos: total.receita ? Math.round(((total.receita - total.custo) / total.receita) * 1000) / 10 : null,
            nps: nps ? nps.nps : null, nps_respostas: nps ? nps.respostas : 0,
            sla_solucao_pct: sla && sla.solucao ? sla.solucao.pct : null,
            horas_tecnicas_30d: Math.round(Number(agenda.horas) * 10) / 10, atendimentos_30d: Number(agenda.atendimentos),
        },
        serie,
        vencendo: vencendo.map((v) => ({ id: v.id, titulo: v.titulo, cliente: v.cliente, data_fim: String(v.data_fim instanceof Date ? v.data_fim.toISOString() : v.data_fim).slice(0, 10), valor_mensal: Number(v.valor_mensal || 0), renova_sozinho: Number(v.renovacao_automatica) === 1 })),
        margens: { custo_hora_configurado: m.custo_hora_configurado, piores_contratos: m.contratos.slice(0, 8), melhores_clientes: m.clientes.slice(0, 8) },
    };
}

module.exports = { painel, margens, periodo, mrrEm };
