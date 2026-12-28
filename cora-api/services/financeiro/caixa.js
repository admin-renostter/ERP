/**
 * Comercial integrado — Fase 1: caixa projetado, inadimplência e resumo diário.
 *
 * Saldo atual: consultado no banco (Cora/Asaas, pelos gateways já existentes) uma vez por dia e
 * guardado em fin_saldo_banco. Se a consulta falhar, usa o último saldo conhecido e diz isso.
 * Projeção (livro único fin_contas, Onda 2):
 *   saldo em D = saldo atual + a receber em aberto que vence de hoje até D − a pagar em aberto ou atrasado até D.
 *   Recebíveis já vencidos NÃO entram (conservador: dinheiro atrasado não é dinheiro certo).
 * Inadimplente: cliente com conta a receber em aberto/atrasada vencida há INADIMPLENCIA_DIAS dias ou mais (padrão 5).
 * Limite do alerta: CAIXA_ALERTA_MINIMO (padrão R$ 5.000), editável em Configurações do sistema.
 * Resumo diário (07:30): vai para os destinatários dos alertas (ALERTAS_EMAIL).
 */
const Config = require('../../config');
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const arred = (v) => Math.round(Number(v || 0) * 100) / 100;
const isoData = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function hojeSP(agora = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}
function somaDias(iso, dias) { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); }
const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);

function minimo() {
    const v = Config.bruto('CAIXA_ALERTA_MINIMO');
    const n = Number(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) && n >= 0 && String(v ?? '').trim() !== '' ? n : Config.padrao('CAIXA_ALERTA_MINIMO');
}
function diasInadimplencia() {
    const n = Number(Config.bruto('INADIMPLENCIA_DIAS'));
    return Number.isInteger(n) && n >= 1 ? n : Config.padrao('INADIMPLENCIA_DIAS');
}

/* ---------- envio e gateways (os testes trocam) ---------- */
let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usarCarteiro(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }
let gatewayDe = (prov) => require('../pagamentos/gateways').obter(prov);
function _usarGateway(f) { gatewayDe = f || ((prov) => require('../pagamentos/gateways').obter(prov)); }

/** Bancos consultados: CAIXA_SALDO_PROVEDORES (ex.: "asaas,cora"); sem ele, o gateway padrão das cobranças. */
async function provedores(db) {
    const env = String(Config.texto('CAIXA_SALDO_PROVEDORES')).toLowerCase().split(/[,;\s]+/).filter((p) => ['asaas', 'cora'].includes(p));
    if (env.length) return [...new Set(env)];
    try { return [await require('../pagamentos/gateways').padraoContratos(db)]; } catch (_) { return ['cora']; }
}

/* ---------- saldo ---------- */

/** Consulta o saldo em cada banco e grava o resultado (ou o erro). Nunca lança erro. */
async function consultarSaldo(db, { tenant = 'tnt_default', agora = new Date() } = {}) {
    const out = [];
    for (const prov of await provedores(db)) {
        try {
            const g = await gatewayDe(prov);
            const r = await g.getBalance();
            const saldo = Number(r && r.balance);
            if (!Number.isFinite(saldo)) throw new Error('o banco não devolveu um saldo numérico');
            await db.dbRun(`INSERT INTO fin_saldo_banco (tenant_id, provedor, saldo, consultado_em) VALUES (?, ?, ?, ?)`, [tenant, prov, arred(saldo), agora]);
            out.push({ provedor: prov, ok: true, saldo: arred(saldo) });
        } catch (e) {
            const msg = String(e && e.message || e).slice(0, 300);
            await db.dbRun(`INSERT INTO fin_saldo_banco (tenant_id, provedor, saldo, consultado_em, erro) VALUES (?, ?, NULL, ?, ?)`, [tenant, prov, agora, msg]).catch(() => {});
            out.push({ provedor: prov, ok: false, erro: msg });
        }
    }
    return out;
}

/** Saldo atual = soma do último saldo bom de cada banco. `fresco` = todos consultados hoje. */
async function saldoAtual(db, { tenant = 'tnt_default', agora = new Date() } = {}) {
    const hoje = hojeSP(agora);
    const partes = [];
    for (const prov of await provedores(db)) {
        const r = await db.dbGet(`SELECT saldo, consultado_em FROM fin_saldo_banco WHERE tenant_id = ? AND provedor = ? AND saldo IS NOT NULL
            ORDER BY consultado_em DESC LIMIT 1`, [tenant, prov]);
        if (r) partes.push({ provedor: prov, saldo: Number(r.saldo), em: r.consultado_em, de_hoje: hojeSP(new Date(r.consultado_em)) === hoje });
    }
    if (!partes.length) return null;
    return {
        saldo: arred(partes.reduce((s, p) => s + p.saldo, 0)),
        partes,
        fresco: partes.every((p) => p.de_hoje),
        consultado_em: partes.map((p) => new Date(p.em)).sort((a, b) => a - b)[0],
    };
}

/* ---------- projeção ---------- */

async function soma(db, sql, params) {
    const r = await db.dbGet(sql, params);
    return { valor: arred(r && r.valor), qtd: Number(r && r.qtd) || 0 };
}

/** Saldo projetado para 7 e 30 dias (e o que entra e sai hoje). */
async function projecao(db, { tenant = 'tnt_default', agora = new Date(), saldo } = {}) {
    const hoje = hojeSP(agora);
    const base = saldo != null ? Number(saldo) : null;
    const T = [tenant];
    const horiz = {};
    for (const dias of [7, 30]) {
        const ate = somaDias(hoje, dias);
        const entra = await soma(db, `SELECT COALESCE(SUM(COALESCE(valor_final, valor_inicial)), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
            WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tipo = 'receber' AND status = 'aberto' AND data_vencimento BETWEEN ? AND ?`, [...T, hoje, ate]);
        const sai = await soma(db, `SELECT COALESCE(SUM(COALESCE(valor_final, valor_inicial)), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
            WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tipo = 'pagar' AND status IN ('aberto', 'atrasado') AND data_vencimento <= ?`, [...T, ate]);
        horiz[`d${dias}`] = { ate, entradas: entra, saidas: sai, saldo: base == null ? null : arred(base + entra.valor - sai.valor) };
    }
    const hojeEntra = await soma(db, `SELECT COALESCE(SUM(COALESCE(valor_final, valor_inicial)), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tipo = 'receber' AND status = 'aberto' AND data_vencimento = ?`, [...T, hoje]);
    const hojeSai = await soma(db, `SELECT COALESCE(SUM(COALESCE(valor_final, valor_inicial)), 0) AS valor, COUNT(*) AS qtd FROM fin_contas
        WHERE COALESCE(tenant_id, 'tnt_default') = ? AND tipo = 'pagar' AND status IN ('aberto', 'atrasado') AND data_vencimento = ?`, [...T, hoje]);
    const min = minimo();
    const abaixo = (h) => h.saldo != null && h.saldo < min;
    return { data: hoje, saldo_atual: base, minimo: min, hoje: { entradas: hojeEntra, saidas: hojeSai }, ...horiz,
        alerta: abaixo(horiz.d7) ? 'd7' : abaixo(horiz.d30) ? 'd30' : null };
}

/* ---------- inadimplência ---------- */

/** Clientes com recebível em aberto vencido há `dias` dias ou mais, do maior valor para o menor. */
async function inadimplentes(db, { tenant = 'tnt_default', agora = new Date(), dias = diasInadimplencia() } = {}) {
    const hoje = hojeSP(agora);
    const limite = somaDias(hoje, -dias);
    const rows = await db.dbAll(`SELECT fc.cliente_id, c.nome, c.email, COALESCE(fc.valor_final, fc.valor_inicial) AS valor, fc.data_vencimento
        FROM fin_contas fc LEFT JOIN clientes c ON c.id = fc.cliente_id
        WHERE COALESCE(fc.tenant_id, 'tnt_default') = ? AND fc.tipo = 'receber' AND fc.status IN ('aberto', 'atrasado')
          AND fc.cliente_id IS NOT NULL AND fc.data_vencimento <= ?`, [tenant, limite]);
    const por = new Map();
    for (const r of rows) {
        const venc = isoData(r.data_vencimento);
        const d = por.get(r.cliente_id) || { cliente_id: r.cliente_id, nome: r.nome || 'Cliente sem nome', email: r.email || null, valor: 0, titulos: 0, maior_atraso_dias: 0, novo_hoje: false };
        d.valor = arred(d.valor + Number(r.valor || 0));
        d.titulos += 1;
        const atraso = diasEntre(venc, hoje);
        d.maior_atraso_dias = Math.max(d.maior_atraso_dias, atraso);
        if (atraso === dias) d.novo_hoje = true;
        por.set(r.cliente_id, d);
    }
    return [...por.values()].sort((a, b) => b.valor - a.valor);
}

/* ---------- resumo diário ---------- */

function linhaHoriz(nome, h, min) {
    const baixo = h.saldo != null && h.saldo < min;
    return `<tr><td style="padding:4px 8px">${nome} (até ${dataBr(h.ate)})</td>
<td style="padding:4px 8px;text-align:right">${brl(h.entradas.valor)}</td>
<td style="padding:4px 8px;text-align:right">${brl(h.saidas.valor)}</td>
<td style="padding:4px 8px;text-align:right;font-weight:600;color:${baixo ? '#b42318' : '#1f2937'}">${h.saldo == null ? '—' : brl(h.saldo)}${baixo ? ' ⚠' : ''}</td></tr>`;
}

function montarEmail({ saldo, proj, devedores, dias, consulta, implantacao = [], sistema = [] }) {
    const min = proj.minimo;
    const novos = devedores.filter((d) => d.novo_hoje);
    const totalInad = arred(devedores.reduce((s, d) => s + d.valor, 0));
    const falhou = consulta.filter((c) => !c.ok);
    const avisoSaldo = !saldo
        ? '<p style="color:#b42318">Ainda não há saldo do banco gravado: a projeção abaixo mostra só entradas e saídas.</p>'
        : (!saldo.fresco || falhou.length)
            ? `<p style="color:#b54708">A consulta de saldo de hoje falhou${falhou.length ? ` (${falhou.map((f) => escHtml(f.provedor)).join(', ')})` : ''}; usei o último saldo conhecido, de ${escHtml(new Date(saldo.consultado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }))}.</p>`
            : '';
    const alerta = proj.alerta
        ? `<p style="background:#fef3f2;border:1px solid #fecdca;padding:10px;border-radius:6px;color:#b42318"><b>Atenção:</b> o caixa projetado para ${proj.alerta === 'd7' ? '7' : '30'} dias fica abaixo do mínimo de ${brl(min)}.</p>` : '';
    const linhasDev = devedores.slice(0, 5).map((d) => `<tr><td style="padding:4px 8px">${escHtml(d.nome)}${d.novo_hoje ? ' <b>(novo)</b>' : ''}</td><td style="padding:4px 8px;text-align:right">${brl(d.valor)}</td><td style="padding:4px 8px;text-align:right">${d.titulos}</td><td style="padding:4px 8px;text-align:right">${d.maior_atraso_dias} dias</td></tr>`).join('');
    const app = String(Config.texto('APP_PUBLIC_URL')).replace(/\/+$/, '');
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;max-width:640px">
<h2 style="margin:0 0 4px">Resumo financeiro de ${dataBr(proj.data)}</h2>
<p style="margin:0 0 12px;color:#6b7280">Saldo nos bancos: <b style="color:#1f2937">${saldo ? brl(saldo.saldo) : 'sem dado'}</b></p>
${avisoSaldo}${alerta}
<h3 style="margin:16px 0 6px;font-size:15px">Hoje</h3>
<p style="margin:0">Entra: ${brl(proj.hoje.entradas.valor)} (${proj.hoje.entradas.qtd}) · Sai: ${brl(proj.hoje.saidas.valor)} (${proj.hoje.saidas.qtd})</p>
<h3 style="margin:16px 0 6px;font-size:15px">Caixa projetado</h3>
<table style="border-collapse:collapse;font-size:13px"><tr style="color:#6b7280"><td style="padding:4px 8px"></td><td style="padding:4px 8px;text-align:right">Entra</td><td style="padding:4px 8px;text-align:right">Sai</td><td style="padding:4px 8px;text-align:right">Saldo</td></tr>
${linhaHoriz('7 dias', proj.d7, min)}${linhaHoriz('30 dias', proj.d30, min)}</table>
<p style="color:#6b7280;font-size:12px">Mínimo de alerta: ${brl(min)}. Recebíveis já vencidos não entram na projeção.</p>
<h3 style="margin:16px 0 6px;font-size:15px">Inadimplência (${dias} dias ou mais)</h3>
${devedores.length ? `<p style="margin:0 0 6px">${brl(totalInad)} de ${devedores.length} cliente(s)${novos.length ? `; ${novos.length} entraram hoje` : ''}.</p>
<table style="border-collapse:collapse;font-size:13px"><tr style="color:#6b7280"><td style="padding:4px 8px">Cliente</td><td style="padding:4px 8px;text-align:right">Valor</td><td style="padding:4px 8px;text-align:right">Títulos</td><td style="padding:4px 8px;text-align:right">Maior atraso</td></tr>${linhasDev}</table>` : '<p style="margin:0">Nenhum cliente inadimplente.</p>'}
${implantacao.length ? `<h3 style="margin:16px 0 6px;font-size:15px">Implantação atrasada (${implantacao.length})</h3>
<table style="border-collapse:collapse;font-size:13px"><tr style="color:#6b7280"><td style="padding:4px 8px">Cliente</td><td style="padding:4px 8px">Passo</td><td style="padding:4px 8px">Responsável</td><td style="padding:4px 8px;text-align:right">Atraso</td></tr>
${implantacao.slice(0, 10).map((p) => `<tr><td style="padding:4px 8px"><a href="${app}/crm/admin/cliente.html?id=${encodeURIComponent(p.cliente_id)}">${escHtml(p.cliente)}</a></td><td style="padding:4px 8px">${escHtml(p.titulo)}</td><td style="padding:4px 8px">${escHtml(p.responsavel)}</td><td style="padding:4px 8px;text-align:right">${p.dias_atraso} dia(s)</td></tr>`).join('')}</table>` : ''}
${sistema.length ? `<h3 style="margin:16px 0 6px;font-size:15px">Sistema com problema (${sistema.length})</h3>
<table style="border-collapse:collapse;font-size:13px">
${sistema.slice(0, 10).map((i) => `<tr><td style="padding:4px 8px"><strong style="color:${i.estado === 'falha' ? '#b91c1c' : '#b45309'}">${i.estado === 'falha' ? 'Falha' : 'Atenção'}</strong></td><td style="padding:4px 8px">${escHtml(i.nome)}</td><td style="padding:4px 8px;color:#6b7280">${escHtml(i.detalhe)}</td></tr>`).join('')}</table>
<p style="margin:6px 0 0"><a href="${app}/admin/saude.html">Abrir a Saúde do sistema</a></p>` : ''}
<p style="margin-top:16px"><a href="${app}/admin/financeiro.html">Abrir o Financeiro</a> · <a href="${app}/admin/cobrancas.html">Abrir as Cobranças</a></p>
</div>`;
    const text = [
        `Resumo financeiro de ${dataBr(proj.data)}`,
        `Saldo nos bancos: ${saldo ? brl(saldo.saldo) : 'sem dado'}${saldo && !saldo.fresco ? ' (último conhecido)' : ''}`,
        proj.alerta ? `ATENÇÃO: caixa projetado para ${proj.alerta === 'd7' ? '7' : '30'} dias abaixo de ${brl(min)}.` : null,
        `Hoje: entra ${brl(proj.hoje.entradas.valor)}, sai ${brl(proj.hoje.saidas.valor)}`,
        `7 dias: ${proj.d7.saldo == null ? '—' : brl(proj.d7.saldo)} · 30 dias: ${proj.d30.saldo == null ? '—' : brl(proj.d30.saldo)}`,
        `Inadimplência (${dias}+ dias): ${brl(totalInad)} de ${devedores.length} cliente(s)`,
        ...devedores.slice(0, 5).map((d) => `- ${d.nome}: ${brl(d.valor)}, ${d.titulos} título(s), ${d.maior_atraso_dias} dias${d.novo_hoje ? ' (novo)' : ''}`),
        implantacao.length ? `Implantação atrasada (${implantacao.length}):` : null,
        ...implantacao.slice(0, 10).map((p) => `- ${p.cliente}: ${p.titulo} — ${p.responsavel}, ${p.dias_atraso} dia(s)`),
        sistema.length ? `Sistema com problema (${sistema.length}):` : null,
        ...sistema.slice(0, 10).map((i) => `- ${i.estado === 'falha' ? 'FALHA' : 'atenção'}: ${i.nome} — ${i.detalhe}`),
    ].filter(Boolean).join('\n');
    const assunto = `${proj.alerta ? '⚠ Caixa abaixo do mínimo · ' : ''}Resumo financeiro ${dataBr(proj.data)}${novos.length ? ` · ${novos.length} novo(s) inadimplente(s)` : ''}${implantacao.length ? ` · ${implantacao.length} passo(s) de implantação atrasado(s)` : ''}${sistema.length ? ` · ${sistema.length} problema(s) no sistema` : ''}`;
    return { subject: `[ERP Renostter] ${assunto}`.slice(0, 180), html, text };
}

/** Rotina das 07:30: consulta o saldo, monta o resumo e envia. */
async function resumoDiario(db, { tenant = 'tnt_default', agora = new Date() } = {}) {
    const consulta = await consultarSaldo(db, { tenant, agora });
    const saldo = await saldoAtual(db, { tenant, agora });
    const proj = await projecao(db, { tenant, agora, saldo: saldo ? saldo.saldo : null });
    const dias = diasInadimplencia();
    const devedores = await inadimplentes(db, { tenant, agora, dias });
    const implantacao = await require('../contratos/onboarding').atrasados(db, { tenant, agora }).catch(() => []);
    const sistema = await require('../saude').problemas(db).catch(() => []);
    const para = require('../alertas').destinatarios();
    const resultado = { saldo: saldo ? saldo.saldo : null, d7: proj.d7.saldo, d30: proj.d30.saldo, alerta: proj.alerta, inadimplentes: devedores.length, implantacao_atrasada: implantacao.length, sistema_com_problema: sistema.length, enviado: false };
    if (!para.length) return { ...resultado, motivo: 'sem_destinatario' };
    await carteiro({ to: para.join(','), ...montarEmail({ saldo, proj, devedores, dias, consulta, implantacao, sistema }) });
    return { ...resultado, enviado: true };
}

module.exports = { consultarSaldo, saldoAtual, projecao, inadimplentes, resumoDiario, montarEmail, minimo, diasInadimplencia, hojeSP, _usarCarteiro, _usarGateway };
