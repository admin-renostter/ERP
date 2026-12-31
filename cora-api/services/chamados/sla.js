/**
 * Fase 5b — SLA dos chamados (prazos do contrato do cliente, contados em horário comercial).
 *
 * Prazos: contrato ATIVO do cliente (sla_resposta_horas / sla_resolucao_horas); sem contrato, os padrões
 * SLA_SEM_CONTRATO_RESPOSTA_HORAS (24) e SLA_SEM_CONTRATO_SOLUCAO_HORAS (72) MAIS uma tolerância para imprevistos
 * (SLA_SEM_CONTRATO_TOLERANCIA_RESPOSTA_HORAS = 8 e SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS = 24, em horas úteis):
 * sem contrato não há prioridade de agenda garantida. Prioridade Crítica conta horas corridas.
 * "Resposta" = técnico atribuído ou chamado saiu de Aberto. "Solução" = Resolvido/Fechado.
 * Visitas preventivas abertas pela agenda do contrato não entram no SLA (têm data marcada).
 *
 * A rotina (a cada 15 min) calcula os prazos de quem ainda não tem, registra resposta/solução,
 * marca estouro e manda à equipe um aviso único por chamado aos 80% e ao estourar.
 *
 * Onda 2 — pausa: em "Aguardando Peça" o relógio da SOLUÇÃO para (a espera é do fornecedor/cliente,
 * não da equipe). Ao sair do status, as horas paradas (em horário comercial) são somadas a
 * sla_pausa_horas e o prazo de solução anda para frente. Peça parada há mais de
 * SLA_PAUSA_ALERTA_DIAS (padrão 5) dias corridos gera um aviso único à equipe.
 */
const Relogio = require('./horarioComercial');
const Config = require('../../config');

const ABERTOS_FIM = ['Resolvido', 'Fechado', 'Cancelado'];
const PAUSA = ['Aguardando Peça', 'Aguardando Peca'];
const pausaAlertaDias = () => Config.positivo('SLA_PAUSA_ALERTA_DIAS');
const H = 3600000;

function quando(v) {
    if (!v) return null;
    if (v instanceof Date) return v;
    const s = String(v).trim();
    const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
    return isNaN(d) ? null : d;
}
const critico = (p) => /cr[ií]tic/i.test(String(p || ''));
const json = (s, padrao) => { try { return s ? (typeof s === 'object' ? s : JSON.parse(s)) : padrao; } catch (_) { return padrao; } };
const fmt = (d) => d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—';

let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usarMailer(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }

function ehVisitaPreventiva(ch) {
    const d = json(ch.dados_json, {});
    return d && d.origem === 'visita_contrato';
}

/** Prazo extra para atendimento sem contrato (imprevistos e atrasos intercorrentes), em horas úteis. */
function tolerancia() {
    return { resposta: Config.naoNegativo('SLA_SEM_CONTRATO_TOLERANCIA_RESPOSTA_HORAS'), solucao: Config.naoNegativo('SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS') };
}

/** Prazos que valem para o chamado (contrato ativo mais recente do cliente). */
async function regraDoChamado(db, ch) {
    const c = ch.cliente_id ? await db.dbGet(`SELECT id, sla_resposta_horas, sla_resolucao_horas FROM contratos
        WHERE cliente_id = ? AND status = 'Ativo' AND sla_resposta_horas IS NOT NULL ORDER BY data_inicio DESC LIMIT 1`, [ch.cliente_id]) : null;
    if (c) return { contrato_id: c.id, resposta: Number(c.sla_resposta_horas), solucao: Number(c.sla_resolucao_horas) || 72, tolerancia: 0, corrido: critico(ch.prioridade) };
    const t = tolerancia();
    return {
        contrato_id: null,
        resposta: Config.naoZero('SLA_SEM_CONTRATO_RESPOSTA_HORAS') + t.resposta,
        solucao: Config.naoZero('SLA_SEM_CONTRATO_SOLUCAO_HORAS') + t.solucao,
        tolerancia: t.solucao, tolerancia_resposta: t.resposta,
        corrido: critico(ch.prioridade),
    };
}

function situacaoAgora(ch, agora = new Date()) {
    const corrido = critico(ch.prioridade);
    const abertura = quando(ch.data_abertura);
    const out = {};
    for (const [k, ate, feito, horas] of [['resposta', ch.sla_resposta_ate, ch.sla_respondido_em, ch.sla_resposta_horas], ['solucao', ch.sla_solucao_ate, ch.sla_resolvido_em, ch.sla_solucao_horas]]) {
        const limite = quando(ate);
        if (!limite || !abertura) { out[k] = null; continue; }
        const fim = quando(feito);
        // pausa (só na solução): horas já paradas + a pausa em andamento
        const pausadoDesde = k === 'solucao' && !fim ? quando(ch.sla_pausado_desde) : null;
        const pausa = k === 'solucao' ? (Number(ch.sla_pausa_horas) || 0) + (pausadoDesde ? Relogio.horasEntre(pausadoDesde, agora, { corrido }) : 0) : 0;
        const limiteEfetivo = pausadoDesde ? Relogio.somarHoras(limite, Relogio.horasEntre(pausadoDesde, agora, { corrido }), { corrido }) : limite;
        const usado = Math.max(0, Relogio.horasEntre(abertura, fim || agora, { corrido }) - pausa);
        const pct = Math.round((usado / Math.max(Number(horas) || 1, 0.01)) * 100);
        out[k] = { ate: limiteEfetivo.toISOString(), feito_em: fim ? fim.toISOString() : null, horas: Number(horas), usado: Math.round(usado * 10) / 10, pct,
            pausa_horas: Math.round(pausa * 10) / 10, pausado: !!pausadoDesde,
            estado: fim ? (fim <= limite ? 'cumprido' : 'estourado') : pausadoDesde ? 'pausado' : (agora > limite ? 'estourado' : pct >= 80 ? 'em_risco' : 'no_prazo') };
    }
    return out;
}

async function avisarEquipe(linhas) {
    const para = String(Config.texto('CHAMADOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_REPRESENTANTE_EMAIL'))
        .split(/[,;\s]+/).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
    if (!para.length || !linhas.length) return { mode: 'sem_destinatario' };
    const url = `${String(Config.texto('APP_PUBLIC_URL')).replace(/\/+$/, '')}/crm/admin/tickets.html`;
    const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:600px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">SLA dos chamados</h2><ul>${linhas.map((l) => `<li style="margin-bottom:6px">${l}</li>`).join('')}</ul>
<p><a href="${url}">Abrir os chamados</a></p></div>`;
    try { return (await carteiro({ to: para.join(','), subject: `SLA: ${linhas.length} chamado(s) pedem atenção`, html, text: linhas.map((l) => '- ' + l.replace(/<[^>]+>/g, '')).join('\n') })) || { mode: 'log' }; }
    catch (e) { console.warn('[sla] e-mail falhou:', e.message); return { mode: 'falhou' }; }
}

/**
 * Liga ou desliga a pausa do relógio da solução conforme o status do chamado `ch` (linha de chamados já com o status novo).
 * Usada na hora da mudança de status e pela rotina de 15 min. `marco` é o instante em que o status mudou.
 * Devolve 'pausou', 'retomou' ou null (nada a fazer).
 */
async function ajustarPausa(db, ch, marco) {
    const corridoCh = critico(ch.prioridade);
    if (PAUSA.includes(ch.status) && !ch.sla_pausado_desde) {
        ch.sla_pausado_desde = marco;
        await db.dbRun('UPDATE chamados SET sla_pausado_desde = ? WHERE id = ?', [marco, ch.id]);
        return 'pausou';
    } else if (!PAUSA.includes(ch.status) && ch.sla_pausado_desde) {
        const desde = quando(ch.sla_pausado_desde);
        const parado = desde ? Relogio.horasEntre(desde, marco, { corrido: corridoCh }) : 0;
        const total = (Number(ch.sla_pausa_horas) || 0) + parado;
        const novoAte = ch.sla_solucao_ate ? Relogio.somarHoras(quando(ch.sla_solucao_ate), parado, { corrido: corridoCh }) : null;
        const flags = String(ch.sla_alertas || '').split(',').filter((f) => f && f !== 's80' && f !== 'p');
        await db.dbRun('UPDATE chamados SET sla_pausado_desde = NULL, sla_pausa_horas = ?, sla_solucao_ate = ?, sla_alertas = ? WHERE id = ?',
            [Math.round(total * 100) / 100, novoAte, flags.join(','), ch.id]);
        ch.sla_pausado_desde = null; ch.sla_pausa_horas = total; ch.sla_solucao_ate = novoAte; ch.sla_alertas = flags.join(',');
        return 'retomou';
    }
    return null;
}

async function rotina(db, { agora = new Date() } = {}) {
    const out = { prazos: 0, respondidos: 0, resolvidos: 0, alertas: 0 };
    const alertas = [];
    const desde = new Date(agora.getTime() - 120 * 86400000);
    const lista = await db.dbAll(`SELECT ch.*, c.nome AS cliente_nome FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id
        WHERE COALESCE(ch.deleted, 0) = 0 AND (ch.sla_estado IS NULL OR ch.sla_estado = 'aberto') AND ch.data_abertura >= ? ORDER BY ch.data_abertura LIMIT 2000`, [desde]);
    for (const ch of lista) {
        const abertura = quando(ch.data_abertura);
        if (!abertura) continue;
        if (ehVisitaPreventiva(ch)) { await db.dbRun(`UPDATE chamados SET sla_estado = 'nao_aplica' WHERE id = ?`, [ch.id]); continue; }
        if (!ch.sla_resposta_ate || (!ch.sla_contrato_id && ch.sla_tolerancia_horas == null)) {
            const r = await regraDoChamado(db, ch);
            ch.sla_resposta_horas = r.resposta; ch.sla_solucao_horas = r.solucao; ch.sla_contrato_id = r.contrato_id; ch.sla_tolerancia_horas = r.tolerancia;
            ch.sla_resposta_ate = Relogio.somarHoras(abertura, r.resposta, { corrido: r.corrido });
            ch.sla_solucao_ate = Relogio.somarHoras(abertura, r.solucao, { corrido: r.corrido });
            await db.dbRun(`UPDATE chamados SET sla_contrato_id = ?, sla_resposta_horas = ?, sla_solucao_horas = ?, sla_resposta_ate = ?, sla_solucao_ate = ?, sla_tolerancia_horas = ?, sla_estado = 'aberto' WHERE id = ?`,
                [r.contrato_id, r.resposta, r.solucao, ch.sla_resposta_ate, ch.sla_solucao_ate, r.tolerancia, ch.id]);
            out.prazos++;
        }
        const mudou = quando(ch.updated_at);
        const marco = mudou && mudou >= abertura && mudou <= agora ? mudou : agora;
        // Onda 2: pausa do relógio da solução em "Aguardando Peça" (a mudança de status já aplica na hora; aqui fica o que escapou)
        const pausaAcao = await ajustarPausa(db, ch, marco);
        if (pausaAcao === 'pausou') out.pausados = (out.pausados || 0) + 1;
        else if (pausaAcao === 'retomou') out.retomados = (out.retomados || 0) + 1;
        if (!ch.sla_respondido_em && (ch.tecnico_id || !['Aberto', 'Reaberto'].includes(ch.status))) {
            ch.sla_respondido_em = marco;
            await db.dbRun('UPDATE chamados SET sla_respondido_em = ? WHERE id = ?', [marco, ch.id]);
            out.respondidos++;
        }
        if (ABERTOS_FIM.includes(ch.status)) {
            const fim = ch.status === 'Cancelado' ? null : (quando(ch.data_conclusao) || marco);
            const s = situacaoAgora({ ...ch, sla_resolvido_em: fim }, agora);
            await db.dbRun(`UPDATE chamados SET sla_resolvido_em = ?, sla_estado = ?, sla_resposta_resultado = ?, sla_solucao_resultado = ? WHERE id = ?`,
                [fim, ch.status === 'Cancelado' ? 'cancelado' : 'encerrado', s.resposta && s.resposta.estado, ch.status === 'Cancelado' ? 'cancelado' : s.solucao && s.solucao.estado, ch.id]);
            out.resolvidos++;
            continue;
        }
        // alertas únicos: r80, r100, s80, s100
        const s = situacaoAgora(ch, agora);
        const flags = new Set(String(ch.sla_alertas || '').split(',').filter(Boolean));
        const novos = [];
        const nome = `<b>${ch.numero || ch.id}</b> ${String(ch.titulo || '').slice(0, 60)} (${ch.cliente_nome || 'sem cliente'})`;
        if (s.resposta && !ch.sla_respondido_em) {
            if (s.resposta.estado === 'estourado' && !flags.has('r100')) { novos.push('r100', 'r80'); alertas.push(`${nome}: <b>prazo de resposta estourado</b> (era ${fmt(s.resposta.ate)}). Atribua um técnico.`); }
            else if (s.resposta.estado === 'em_risco' && !flags.has('r80')) { novos.push('r80'); alertas.push(`${nome}: resposta vence ${fmt(s.resposta.ate)} (${s.resposta.pct}% do prazo).`); }
        }
        if (s.solucao && s.solucao.pausado) {
            const desde = quando(ch.sla_pausado_desde);
            if (desde && agora - desde > pausaAlertaDias() * 86400000 && !flags.has('p')) {
                novos.push('p');
                alertas.push(`${nome}: aguardando peça há mais de ${pausaAlertaDias()} dias (desde ${fmt(desde)}). Confira o pedido com o fornecedor.`);
            }
        } else if (s.solucao) {
            if (s.solucao.estado === 'estourado' && !flags.has('s100')) { novos.push('s100', 's80'); alertas.push(`${nome}: <b>prazo de solução estourado</b> (era ${fmt(s.solucao.ate)}).`); }
            else if (s.solucao.estado === 'em_risco' && !flags.has('s80')) { novos.push('s80'); alertas.push(`${nome}: solução vence ${fmt(s.solucao.ate)} (${s.solucao.pct}% do prazo).`); }
        }
        if (novos.length) {
            novos.forEach((f) => flags.add(f));
            await db.dbRun('UPDATE chamados SET sla_alertas = ? WHERE id = ?', [[...flags].join(','), ch.id]);
            if (ch.tecnico_id) {
                const estourou = novos.some((f) => f === 'r100' || f === 's100');
                await require('../PushService').avisarSemErro(db, ch.tecnico_id, {
                    titulo: estourou ? 'Prazo do chamado estourou' : 'Prazo do chamado vencendo',
                    texto: `${ch.numero || ch.id} · ${String(ch.titulo || '').slice(0, 60)} (${ch.cliente_nome || 'sem cliente'})`,
                    url: 'tech/tickets.html', tag: 'sla-' + ch.id,
                });
            }
            out.alertas++;
        }
    }
    if (alertas.length) await avisarEquipe(alertas);
    return out;
}

/** Painel: cumprimento no período e chamados abertos em risco/estourados. */
async function resumo(db, tenant, { dias = 30, agora = new Date() } = {}) {
    const desde = new Date(agora.getTime() - Math.min(Math.max(Number(dias) || 30, 1), 365) * 86400000);
    const rows = await db.dbAll(`SELECT ch.id, ch.numero, ch.titulo, ch.prioridade, ch.status, ch.data_abertura, ch.tecnico_id, ch.cliente_id, ch.sla_resposta_ate, ch.sla_solucao_ate,
            ch.sla_respondido_em, ch.sla_resolvido_em, ch.sla_resposta_horas, ch.sla_solucao_horas, ch.sla_estado, ch.sla_resposta_resultado, ch.sla_solucao_resultado, ch.sla_pausado_desde, ch.sla_pausa_horas,
            c.nome AS cliente, COALESCE(u.name, u.nome) AS tecnico
        FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id
        WHERE COALESCE(ch.tenant_id, ?) = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.sla_resposta_ate IS NOT NULL AND ch.data_abertura >= ?`, [tenant, tenant, desde]);
    const taxa = (lista, campo) => {
        const fechados = lista.filter((r) => r[campo] === 'cumprido' || r[campo] === 'estourado');
        return { medidos: fechados.length, cumpridos: fechados.filter((r) => r[campo] === 'cumprido').length,
            pct: fechados.length ? Math.round(fechados.filter((r) => r[campo] === 'cumprido').length / fechados.length * 100) : null };
    };
    const comEstado = rows.map((r) => {
        const s = situacaoAgora(r, agora);
        return { ...r, resposta: s.resposta, solucao: s.solucao, r_res: r.sla_resposta_resultado || (s.resposta && r.sla_respondido_em ? s.resposta.estado : null), r_sol: r.sla_solucao_resultado || null };
    });
    const agrupa = (chave, rotulo) => {
        const m = new Map();
        for (const r of comEstado) {
            const k = r[chave] || '—';
            if (!m.has(k)) m.set(k, []);
            m.get(k).push(r);
        }
        return [...m.entries()].map(([k, l]) => ({ [rotulo]: k, chamados: l.length, resposta: taxa(l, 'r_res'), solucao: taxa(l, 'r_sol') }))
            .sort((a, b) => b.chamados - a.chamados).slice(0, 15);
    };
    const abertos = comEstado.filter((r) => r.sla_estado === 'aberto' && !ABERTOS_FIM.includes(r.status));
    const atencao = abertos.filter((r) => ['em_risco', 'estourado'].includes(r.solucao && r.solucao.estado) || (!r.sla_respondido_em && ['em_risco', 'estourado'].includes(r.resposta && r.resposta.estado)))
        .map((r) => ({ id: r.id, numero: r.numero || r.id, titulo: r.titulo, cliente: r.cliente, tecnico: r.tecnico, prioridade: r.prioridade, status: r.status,
            resposta: r.sla_respondido_em ? null : r.resposta, solucao: r.solucao }))
        .sort((a, b) => String((a.resposta || a.solucao || {}).ate).localeCompare(String((b.resposta || b.solucao || {}).ate))).slice(0, 30);
    return {
        periodo_dias: Number(dias) || 30, chamados: rows.length, abertos: abertos.length,
        resposta: taxa(comEstado, 'r_res'), solucao: taxa(comEstado, 'r_sol'),
        atencao, por_cliente: agrupa('cliente', 'cliente'), por_tecnico: agrupa('tecnico', 'tecnico'),
        regra: 'Horário comercial: seg–sex 8h–18h, sábado 8h–12h, sem feriados nacionais. Crítica conta 24h.',
        sem_contrato: (() => { const t = tolerancia(); return { resposta: Config.naoZero('SLA_SEM_CONTRATO_RESPOSTA_HORAS') + t.resposta, solucao: Config.naoZero('SLA_SEM_CONTRATO_SOLUCAO_HORAS') + t.solucao, tolerancia: t }; })(),
    };
}

/** Situação do SLA de um chamado já lido do banco: a mesma conta para a ficha de um chamado e para a lista. */
function slaDaLinha(ch, agora) {
    if (ch.sla_estado === 'nao_aplica') return { aplica: false, motivo: 'Visita preventiva agendada pelo contrato.' };
    if (!ch.sla_resposta_ate) return { aplica: true, calculado: false };
    return { aplica: true, calculado: true, contrato_id: ch.sla_contrato_id, tolerancia_horas: ch.sla_tolerancia_horas == null ? null : Number(ch.sla_tolerancia_horas), critico: critico(ch.prioridade), ...situacaoAgora(ch, agora) };
}

async function doChamado(db, tenant, id, { agora = new Date() } = {}) {
    const ch = await db.dbGet(`SELECT * FROM chamados WHERE id = ? AND COALESCE(tenant_id, ?) = ?`, [id, tenant, tenant]);
    if (!ch) { const e = new Error('Chamado não encontrado.'); e.status = 404; e.code = 'NAO_ENCONTRADO'; throw e; }
    return slaDaLinha(ch, agora);
}

const ID_LISTA_RE = /^[A-Za-z0-9_-]{2,64}$/;
const MAX_LISTA = 200;

/**
 * SLA de vários chamados de uma vez (a lista da tela mostra uma página inteira). Devolve { [id]: situação };
 * id inexistente, de outra empresa ou excluído simplesmente não aparece. Mais de 200 ids de uma vez volta 400.
 */
async function dosChamados(db, tenant, ids, { agora = new Date() } = {}) {
    const lista = [...new Set((Array.isArray(ids) ? ids : []).map((i) => String(i).trim()).filter((i) => ID_LISTA_RE.test(i)))];
    if (lista.length > MAX_LISTA) { const e = new Error(`Peça no máximo ${MAX_LISTA} chamados por vez.`); e.status = 400; e.code = 'LISTA_GRANDE'; throw e; }
    if (!lista.length) return {};
    const marcas = lista.map(() => '?').join(', ');
    const linhas = await db.dbAll(`SELECT * FROM chamados WHERE id IN (${marcas}) AND COALESCE(tenant_id, ?) = ? AND COALESCE(deleted, 0) = 0`, [...lista, tenant, tenant]);
    const out = {};
    for (const ch of linhas) out[ch.id] = slaDaLinha(ch, agora);
    return out;
}

module.exports = { rotina, ajustarPausa, resumo, doChamado, dosChamados, situacaoAgora, regraDoChamado, tolerancia, _usarMailer };
