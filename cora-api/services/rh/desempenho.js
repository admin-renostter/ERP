/**
 * Painel de desempenho do técnico (Fase 4, spec 4C) — só com dados que o ERP registra:
 * chamados (técnico, abertura, conclusão, reaberturas), contratos (SLA de resolução) e avaliações (CSAT).
 */
const { hojeBrasil, situacaoCertificacao } = require('./certificacoes');

const PERIODOS = { mes: 30, trimestre: 90, '12m': 365 };
const SLA_PADRAO_HORAS = 72;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const ms = (v) => (v instanceof Date ? v.getTime() : Date.parse(v));

async function indicadores(db, { usuarioId, colaboradorId, dias = 30, agora = new Date() }) {
    const corte = new Date(agora.getTime() - dias * 86400000);
    const out = {
        periodo: { de: corte.toISOString().slice(0, 10), ate: agora.toISOString().slice(0, 10), dias },
        atendidos: { n: 0, ids: [] }, concluidos: { n: 0, ids: [] }, tempoMedioHoras: null,
        sla: { pct: null, dentro: 0, foraIds: [] }, csat: { media: null, n: 0 }, reaberturas: { pct: null, n: 0, ids: [] },
        certificacoes: { emDia: 0, total: 0 },
    };
    if (colaboradorId) {
        const certs = await db.dbAll(`SELECT valida_ate FROM rh_certificacoes WHERE colaborador_id = ?`, [colaboradorId]);
        const hoje = hojeBrasil(agora);
        out.certificacoes = { total: certs.length, emDia: certs.filter((c) => situacaoCertificacao(c.valida_ate, hoje).situacao !== 'vencida').length };
    }
    if (!usuarioId) return out;
    const folga = new Date(corte.getTime() - 86400000).toISOString().slice(0, 10);

    const rows = await db.dbAll(
        `SELECT c.id, c.data_abertura, c.data_conclusao, COALESCE(c.qtd_reaberturas, 0) AS qtd_reaberturas,
                COALESCE((SELECT k.sla_resolucao_horas FROM contratos k WHERE k.cliente_id = c.cliente_id AND k.status = 'Ativo'
                          ORDER BY k.created_at DESC LIMIT 1), ?) AS sla_horas
         FROM chamados c
         WHERE c.tecnico_id = ? AND COALESCE(c.deleted, 0) = 0 AND (c.data_abertura >= ? OR c.data_conclusao >= ?)`,
        // filtro largo (1 dia a mais) no SQL; o corte exato é feito abaixo — o banco pode guardar hora local ou UTC
        [SLA_PADRAO_HORAS, usuarioId, folga, folga]);
    const noPeriodo = (v) => v && ms(v) >= corte.getTime() && ms(v) <= agora.getTime();
    const atendidos = rows.filter((r) => noPeriodo(r.data_abertura));
    const concluidos = rows.filter((r) => noPeriodo(r.data_conclusao));
    out.atendidos = { n: atendidos.length, ids: atendidos.map((r) => r.id) };
    out.concluidos = { n: concluidos.length, ids: concluidos.map((r) => r.id) };
    if (concluidos.length) {
        const horas = concluidos.map((r) => Math.max(0, (ms(r.data_conclusao) - ms(r.data_abertura)) / 3600000));
        out.tempoMedioHoras = Math.round((horas.reduce((a, b) => a + b, 0) / horas.length) * 10) / 10;
        const fora = concluidos.filter((r, i) => horas[i] > Number(r.sla_horas));
        out.sla = { pct: pct(concluidos.length - fora.length, concluidos.length), dentro: concluidos.length - fora.length, foraIds: fora.map((r) => r.id) };
        const reab = concluidos.filter((r) => Number(r.qtd_reaberturas) > 0);
        out.reaberturas = { pct: pct(reab.length, concluidos.length), n: reab.length, ids: reab.map((r) => r.id) };
    }
    const av = await db.dbAll(`SELECT nota FROM avaliacoes WHERE tecnico_id = ? AND nota IS NOT NULL AND LEFT(CAST(created_at AS TEXT), 10) >= ?`,
        [usuarioId, out.periodo.de]);
    if (av.length) out.csat = { media: Math.round((av.reduce((a, r) => a + Number(r.nota), 0) / av.length) * 10) / 10, n: av.length };
    return out;
}

module.exports = { PERIODOS, SLA_PADRAO_HORAS, indicadores };
