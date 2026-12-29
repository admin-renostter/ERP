/**
 * IA-3 — Financeiro: resumo da semana com ações sugeridas.
 *
 * Os NÚMEROS vêm do banco (indicadores()); a IA só escreve o resumo e prioriza as ações.
 * Número que a IA citar e não existir nos indicadores vira aviso para conferir.
 *
 *   indicadores(db, { tenant })                   inadimplência, a receber/pagar na semana, recebido, MRR,
 *                                                  contratos vencendo, esteira de contratos, caixa previsto
 *   gerar(db, { tenant, usuario, email })          indicadores + texto da IA, guardado em ia_sugestoes
 *   painel(db, { tenant })                         indicadores de agora + último resumo guardado
 *   rotinaSemanal(db)                              segunda de manhã (cron): gera e manda por e-mail
 */
const crypto = require('crypto');
const IA = require('./cliente');
const Config = require('../../config');

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}
const arred = (n) => Math.round((Number(n) || 0) * 100) / 100;
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const corta = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

function hojeSP(agora = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}
function somaDias(iso, dias) {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
}
const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);
const iso = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);

/** Consulta que não pode derrubar o resumo (tabela ausente numa instalação antiga vira zero). */
async function seguro(fn, padrao) {
    try { return await fn(); } catch (e) { console.warn('[ia-financeiro] consulta ignorada:', e.message); return padrao; }
}

async function indicadores(db, { tenant = 'tnt_default', agora = new Date() } = {}) {
    const hoje = hojeSP(agora), em7 = somaDias(hoje, 7), ha7 = somaDias(hoje, -7), em30 = somaDias(hoje, 30);
    const T = [tenant, tenant];

    const vencidas = await seguro(() => db.dbAll(
        `SELECT cb.id, cb.valor, cb.data_vencimento, c.nome AS cliente
         FROM cobrancas cb LEFT JOIN clientes c ON c.id = cb.client_id
         WHERE COALESCE(cb.tenant_id, ?) = ? AND (cb.status = 'OVERDUE' OR (cb.status IN ('PENDING', 'OPEN') AND cb.data_vencimento < ?))
         ORDER BY cb.valor DESC`, [...T, hoje]), []);
    const contasVencidas = await seguro(() => db.dbAll(
        `SELECT f.id, f.valor_inicial AS valor, f.data_vencimento, COALESCE(c.nome, f.descricao) AS cliente
         FROM fin_contas f LEFT JOIN clientes c ON c.id = f.cliente_id
         WHERE COALESCE(f.tenant_id, ?) = ? AND f.tipo = 'receber' AND f.status IN ('aberto', 'atrasado') AND f.data_vencimento < ?`, [...T, hoje]), []);
    const devedores = {};
    for (const r of [...vencidas, ...contasVencidas]) {
        const nome = r.cliente || 'Sem cliente';
        const d = devedores[nome] || (devedores[nome] = { cliente: nome, valor: 0, titulos: 0, maior_atraso_dias: 0 });
        d.valor = arred(d.valor + Number(r.valor || 0));
        d.titulos += 1;
        d.maior_atraso_dias = Math.max(d.maior_atraso_dias, diasEntre(iso(r.data_vencimento), hoje));
    }
    const listaDevedores = Object.values(devedores).sort((a, b) => b.valor - a.valor);

    const somaLinha = async (sql, params) => seguro(async () => {
        const r = await db.dbGet(sql, params);
        return { valor: arred(r && r.valor), qtd: Number(r && r.qtd) || 0 };
    }, { valor: 0, qtd: 0 });
    const receberCob = await somaLinha(`SELECT COALESCE(SUM(valor), 0) AS valor, COUNT(*) AS qtd FROM cobrancas
        WHERE COALESCE(tenant_id, ?) = ? AND status IN ('PENDING', 'OPEN') AND data_vencimento BETWEEN ? AND ?`, [...T, hoje, em7]);
    const receberContas = await somaLinha(`SELECT COALESCE(SUM(valor_inicial), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
        WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'receber' AND status = 'aberto' AND data_vencimento BETWEEN ? AND ?`, [...T, hoje, em7]);
    const pagar = await somaLinha(`SELECT COALESCE(SUM(valor_inicial), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
        WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'pagar' AND status IN ('aberto', 'atrasado') AND data_vencimento <= ?`, [...T, em7]);
    const pagarAtrasado = await somaLinha(`SELECT COALESCE(SUM(valor_inicial), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
        WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'pagar' AND status IN ('aberto', 'atrasado') AND data_vencimento < ?`, [...T, hoje]);
    const recebidoCob = await somaLinha(`SELECT COALESCE(SUM(valor), 0) AS valor, COUNT(*) AS qtd FROM cobrancas
        WHERE COALESCE(tenant_id, ?) = ? AND status = 'PAID' AND data_pagamento >= ?`, [...T, ha7]);
    const recebidoContas = await somaLinha(`SELECT COALESCE(SUM(COALESCE(valor_final, valor_inicial)), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
        WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'receber' AND status = 'pago' AND data_pagamento >= ?`, [...T, ha7]);

    const rmr = await seguro(() => new (require('../contratos/ContratoManager').ContratoManager)().getRMRMetrics(tenant), {});
    const vencendo = await seguro(() => db.dbAll(
        `SELECT ct.id, ct.data_fim, ct.renovacao_automatica, ct.valor_mensal, ct.frequencia_cobranca, c.nome AS cliente
         FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id
         WHERE COALESCE(ct.tenant_id, ?) = ? AND ct.status = 'Ativo' AND ct.data_fim IS NOT NULL AND ct.data_fim BETWEEN ? AND ?
         ORDER BY ct.data_fim`, [...T, hoje, em30]), []);
    const esteira = await seguro(() => db.dbAll(
        `SELECT status, COUNT(*) AS qtd, SUM(CASE WHEN enviado_em IS NOT NULL AND enviado_em < ? THEN 1 ELSE 0 END) AS parados
         FROM contratos WHERE COALESCE(tenant_id, ?) = ? AND status IN ('Rascunho', 'Aguardando aprovação', 'Pronto para envio', 'Enviado', 'Em assinatura')
         GROUP BY status`, [new Date(agora.getTime() - 5 * 86400000), ...T]), []);
    const caixa = await seguro(() => db.dbAll(
        `SELECT tipo, COALESCE(SUM(valor), 0) AS valor FROM fin_fluxo_caixa
         WHERE COALESCE(tenant_id, ?) = ? AND status = 'previsto' AND data BETWEEN ? AND ? GROUP BY tipo`, [...T, hoje, em30]), []);
    const entradas30 = arred((caixa.find((x) => x.tipo === 'entrada') || {}).valor);
    const saidas30 = arred((caixa.find((x) => x.tipo === 'saida') || {}).valor);
    const Valor = require('../contratos/valor');

    return {
        data: hoje,
        inadimplencia: {
            total: arred(listaDevedores.reduce((s, d) => s + d.valor, 0)),
            titulos: vencidas.length + contasVencidas.length,
            clientes: listaDevedores.length,
            principais: listaDevedores.slice(0, 5),
        },
        semana: {
            a_receber: { valor: arred(receberCob.valor + receberContas.valor), qtd: receberCob.qtd + receberContas.qtd },
            a_pagar: { valor: pagar.valor, qtd: pagar.qtd, ja_atrasado: pagarAtrasado },
            recebido_ultimos_7_dias: { valor: arred(recebidoCob.valor + recebidoContas.valor), qtd: recebidoCob.qtd + recebidoContas.qtd },
        },
        recorrencia: {
            mrr: arred(rmr.mrr), contratos_ativos: Number(rmr.contratosAtivos) || 0,
            novo_no_mes: arred(rmr.novoMes), perdido_no_mes: arred(rmr.churnedMes), churn_pct: Number(rmr.churnRate) || 0,
        },
        contratos_vencendo_30_dias: vencendo.map((v) => ({
            id: v.id, cliente: v.cliente || '—', fim: iso(v.data_fim), renova_sozinho: !!Number(v.renovacao_automatica),
            valor_mensal: Valor.mensal(v.valor_mensal, v.frequencia_cobranca),
        })).slice(0, 10),
        esteira_contratos: Object.fromEntries(esteira.map((e) => [e.status, { qtd: Number(e.qtd) || 0, parados_mais_5_dias: Number(e.parados) || 0 }])),
        caixa_previsto_30_dias: { entradas: entradas30, saidas: saidas30, saldo: arred(entradas30 - saidas30) },
    };
}

/** Texto para a IA: valores já formatados em reais (ela copia, não calcula). */
function paraTexto(ind) {
    const L = [];
    L.push(`Data: ${dataBr(ind.data)}`);
    L.push(`Inadimplência: ${brl(ind.inadimplencia.total)} em ${ind.inadimplencia.titulos} título(s) de ${ind.inadimplencia.clientes} cliente(s).`);
    for (const d of ind.inadimplencia.principais) L.push(`- ${d.cliente}: ${brl(d.valor)}, ${d.titulos} título(s), maior atraso ${d.maior_atraso_dias} dias`);
    L.push(`A receber nos próximos 7 dias: ${brl(ind.semana.a_receber.valor)} (${ind.semana.a_receber.qtd} título(s)).`);
    L.push(`A pagar até 7 dias: ${brl(ind.semana.a_pagar.valor)} (${ind.semana.a_pagar.qtd} conta(s)); já atrasado: ${brl(ind.semana.a_pagar.ja_atrasado.valor)} (${ind.semana.a_pagar.ja_atrasado.qtd}).`);
    L.push(`Recebido nos últimos 7 dias: ${brl(ind.semana.recebido_ultimos_7_dias.valor)} (${ind.semana.recebido_ultimos_7_dias.qtd}).`);
    L.push(`MRR: ${brl(ind.recorrencia.mrr)} com ${ind.recorrencia.contratos_ativos} contrato(s) ativo(s); novo no mês ${brl(ind.recorrencia.novo_no_mes)}; perdido no mês ${brl(ind.recorrencia.perdido_no_mes)}; churn ${String(ind.recorrencia.churn_pct).replace('.', ',')}%.`);
    L.push(`Contratos vencendo em 30 dias: ${ind.contratos_vencendo_30_dias.length}.`);
    for (const v of ind.contratos_vencendo_30_dias) L.push(`- ${v.id} (${v.cliente}) vence ${dataBr(v.fim)}, ${v.renova_sozinho ? 'renova sozinho' : 'NÃO renova sozinho'}, ${brl(v.valor_mensal)}/mês`);
    const est = Object.entries(ind.esteira_contratos);
    L.push(`Esteira de contratos: ${est.length ? est.map(([s, e]) => `${s} ${e.qtd}${e.parados_mais_5_dias ? ` (${e.parados_mais_5_dias} parado(s) há mais de 5 dias)` : ''}`).join('; ') : 'vazia'}.`);
    L.push(`Caixa previsto 30 dias: entradas ${brl(ind.caixa_previsto_30_dias.entradas)}, saídas ${brl(ind.caixa_previsto_30_dias.saidas)}, saldo ${brl(ind.caixa_previsto_30_dias.saldo)}.`);
    return L.join('\n');
}

/** Valores em reais e percentuais citados pela IA que não existem nos indicadores: pedir conferência.
 * (Números pequenos soltos, como "7 dias", são comuns demais para conferir com segurança.) */
function valoresSemFonte(textos, fonte) {
    const norm = (s) => String(s).replace(/\s+/g, '').toLowerCase();
    const base = norm(fonte);
    const avisos = [];
    for (const t of textos) {
        for (const v of String(t).match(/R\$\s?\d{1,3}(?:\.\d{3})*,\d{2}|\d+(?:,\d+)?\s?%/g) || []) {
            if (!base.includes(norm(v))) avisos.push(`o valor ${v.trim()} não aparece nos números do sistema — confira.`);
        }
    }
    return [...new Set(avisos)].slice(0, 10);
}

const AREAS = ['cobranca', 'contas', 'contratos', 'caixa', 'comercial'];
const PRIORIDADES = ['alta', 'media', 'baixa'];

async function gerar(db, { tenant = 'tnt_default', usuario = {}, agora = new Date() } = {}) {
    const ind = await indicadores(db, { tenant, agora });
    const texto = paraTexto(ind);
    const nomes = [...new Set([...ind.inadimplencia.principais.map((d) => d.cliente), ...ind.contratos_vencendo_30_dias.map((v) => v.cliente)])]
        .filter((n) => n && n !== '—' && n !== 'Sem cliente');
    const sistema = [
        'Você é o analista financeiro da Renostter (climatização, contratos de manutenção e PMOC).',
        'Com os indicadores da semana, escreva para o dono da empresa, em português do Brasil, direto e sem jargão:',
        '"resumo": 2 a 3 frases com o que mais importa nesta semana;',
        '"destaques": até 4 frases curtas com fatos relevantes que NÃO repitam o resumo;',
        '"acoes": até 6 ações práticas, cada uma {"prioridade": "alta|media|baixa", "area": "...", "titulo": "...", "detalhe": "..."}:',
        '  - titulo: verbo + o quê, até 8 palavras (ex.: "Cobrar o título vencido da [CLIENTE_1]");',
        '  - detalhe: 1 frase com quanto e até quando;',
        '  - area: "cobranca" (inadimplência e a receber), "contas" (contas a pagar), "contratos" (vencimentos, renovação, esteira),',
        '    "caixa" (saldo previsto), "comercial" (novas vendas).',
        'Regras: use SOMENTE os números dos indicadores, copiados exatamente; não calcule novos valores;',
        'não invente clientes nem fatos; se um indicador estiver zerado, não crie ação para ele.',
        'Formato: {"resumo": "…", "destaques": ["…"], "acoes": [{…}]}',
    ].join('\n');
    const r = await IA.perguntar(db, { tarefa: 'financeiro.resumo', sistema, texto, json: true, mascara: { nomes }, usuario, tenant, maxTokens: 1500, temperatura: 0.2 });
    const j = r.json || {};
    const acoes = (Array.isArray(j.acoes) ? j.acoes : []).map((a) => ({
        prioridade: PRIORIDADES.includes(a && a.prioridade) ? a.prioridade : 'media',
        area: AREAS.includes(a && a.area) ? a.area : 'caixa',
        titulo: corta(a && a.titulo, 100), detalhe: corta(a && a.detalhe, 300),
    })).filter((a) => a.titulo).slice(0, 6)
        .sort((a, b) => PRIORIDADES.indexOf(a.prioridade) - PRIORIDADES.indexOf(b.prioridade));
    const destaques = (Array.isArray(j.destaques) ? j.destaques : []).map((d) => corta(d, 250)).filter(Boolean).slice(0, 4);
    const resumo = corta(j.resumo, 600);
    if (!resumo) throw erro('IA_RESPOSTA_INVALIDA', 'A IA não devolveu o resumo. Tente de novo.', 502);
    const pontos = [{ titulo: 'resumo', texto: resumo }, ...destaques.map((d) => ({ titulo: 'destaque', texto: d })), ...acoes.map((a) => ({ titulo: a.titulo, texto: a.detalhe }))];
    const avisos = valoresSemFonte(pontos.map((p) => `${p.titulo} ${p.texto}`), texto);
    const dados = { indicadores: ind, resumo, destaques, acoes, avisos, gerado_em: agora.toISOString(), modelo: r.modelo || null };
    await db.dbRun(
        `INSERT INTO ia_sugestoes (id, tenant_id, entidade, entidade_id, tarefa, dados_json, modelo, usuario_id, criado_em)
         VALUES (?, ?, 'financeiro', ?, 'financeiro.resumo', ?, ?, ?, ?)`,
        [`ias_${crypto.randomBytes(8).toString('hex')}`, tenant, ind.data, JSON.stringify(dados), r.modelo || null, usuario.id || null, agora],
    );
    return { ...dados, ms: r.ms };
}

async function ultimo(db, tenant) {
    const row = await db.dbGet(
        `SELECT dados_json FROM ia_sugestoes WHERE entidade = 'financeiro' AND COALESCE(tenant_id, ?) = ? ORDER BY criado_em DESC LIMIT 1`, [tenant, tenant],
    );
    if (!row) return null;
    try { return JSON.parse(row.dados_json); } catch (_) { return null; }
}

async function painel(db, { tenant = 'tnt_default' } = {}) {
    return { disponivel: IA.disponivel(), agora: await indicadores(db, { tenant }), ultimo: await ultimo(db, tenant) };
}

function emailDoResumo(d) {
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const i = d.indicadores;
    const cor = { alta: '#d93025', media: '#e37400', baixa: '#188038' };
    const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:640px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter · Financeiro da semana</p>
<p style="font-size:16px">${esc(d.resumo)}</p>
<table style="width:100%;border-collapse:collapse;font-size:14px;margin:12px 0">
<tr><td>Inadimplência</td><td style="text-align:right"><b>${brl(i.inadimplencia.total)}</b> (${i.inadimplencia.titulos} títulos)</td></tr>
<tr><td>A receber em 7 dias</td><td style="text-align:right">${brl(i.semana.a_receber.valor)}</td></tr>
<tr><td>A pagar em 7 dias</td><td style="text-align:right">${brl(i.semana.a_pagar.valor)}</td></tr>
<tr><td>MRR</td><td style="text-align:right">${brl(i.recorrencia.mrr)}</td></tr>
<tr><td>Caixa previsto 30 dias</td><td style="text-align:right">${brl(i.caixa_previsto_30_dias.saldo)}</td></tr></table>
${d.acoes.length ? `<p style="font-weight:700;margin:16px 0 6px">Ações sugeridas</p><ol style="padding-left:20px">${d.acoes.map((a) => `<li style="margin-bottom:6px"><span style="color:${cor[a.prioridade]};font-weight:700">${esc(a.prioridade.toUpperCase())}</span> ${esc(a.titulo)}<br><span style="color:#56707d">${esc(a.detalhe)}</span></li>`).join('')}</ol>` : ''}
<p style="font-size:12px;color:#56707d">Gerado pela IA do ERP a partir dos números do sistema. Confira antes de agir.</p></div>`;
    const text = `${d.resumo}\n\nInadimplência: ${brl(i.inadimplencia.total)}\nA receber 7 dias: ${brl(i.semana.a_receber.valor)}\nA pagar 7 dias: ${brl(i.semana.a_pagar.valor)}\nMRR: ${brl(i.recorrencia.mrr)}\n\n`
        + d.acoes.map((a, n) => `${n + 1}. [${a.prioridade}] ${a.titulo} — ${a.detalhe}`).join('\n');
    return { html, text };
}

/** Cron de segunda-feira: gera e manda para FINANCEIRO_RESUMO_EMAIL (lista separada por vírgula). */
async function rotinaSemanal(db, { enviar = (m) => require('../Mailer').enviarEmail(m) } = {}) {
    if (!IA.disponivel()) return { resultado: 'ia_desligada' };
    const d = await gerar(db, { usuario: { id: 'rotina-financeiro' } });
    const para = String(Config.texto('FINANCEIRO_RESUMO_EMAIL')).split(',').map((x) => x.trim()).filter(Boolean);
    if (!para.length) return { resultado: 'gerado', email: 'sem_destinatario' };
    const { html, text } = emailDoResumo(d);
    for (const to of para) {
        try { await enviar({ to, subject: `Financeiro da semana — ${dataBr(d.indicadores.data)}`, html, text }); }
        catch (e) { console.warn('[ia-financeiro] e-mail do resumo falhou:', e.message); }
    }
    return { resultado: 'gerado', email: para.length };
}

module.exports = { valoresSemFonte, indicadores, paraTexto, gerar, painel, rotinaSemanal, emailDoResumo, hojeSP };
