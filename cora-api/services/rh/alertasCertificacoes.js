/**
 * Alertas de vencimento de certificações (Fase 4, spec 4A): marcos de 30, 7 e 0 dias.
 * Um e-mail por marco e por certificação para RH/Admin ativos da empresa e o gestor do colaborador
 * (cada destinatário recebe o seu, sem ver os demais).
 * Idempotente e seguro com dois processos: o marco é "reservado" antes do envio (UPDATE ... IS NULL);
 * se nenhum e-mail sair (SMTP fora), a reserva é desfeita e a próxima rodada tenta de novo.
 * Marcos maiores já ultrapassados são marcados sem envio (não manda alertas atrasados).
 */
const Config = require('../../config');
const { enviarEmail } = require('../Mailer');
const { hojeBrasil, situacaoCertificacao, ROTULO_TIPO, isoData } = require('./certificacoes');

const MARCOS = [30, 7, 0];
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (d) => { const [a, m, dia] = String(d).split('-'); return `${dia}/${m}/${a}`; };

function marcoDevido(dias) {
    if (dias === null || dias > 30) return null;
    return dias <= 0 ? 0 : (dias <= 7 ? 7 : 30);
}

/** Envio conta como feito: SMTP real; sem SMTP configurado ('log'), só fora de produção. */
const saiu = (r) => !!r && (r.mode === 'smtp' || (r.mode === 'log' && !Config.emProducao()));

async function destinatariosBase(db, tenantId) {
    const sql = (comExcluido) => `SELECT DISTINCT LOWER(TRIM(u.email)) AS email FROM usuarios u
        WHERE u.role IN ('rh', 'admin') AND COALESCE(u.ativo, 1) = 1 ${comExcluido ? 'AND u.excluido_em IS NULL' : ''} AND u.email IS NOT NULL
          AND (EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.usuario_id = u.id AND tu.tenant_id = ? AND COALESCE(tu.ativo, 1) = 1)
               OR (? = 'tnt_default' AND NOT EXISTS (SELECT 1 FROM tenant_users t2 WHERE t2.usuario_id = u.id)))`;
    try { return (await db.dbAll(sql(true), [tenantId, tenantId])).map((r) => r.email); } catch (_) {
        return (await db.dbAll(sql(false), [tenantId, tenantId])).map((r) => r.email);
    }
}

async function rodarAlertas(db, { hoje = hojeBrasil(), enviar = enviarEmail } = {}) {
    const limite = new Date(Date.parse(hoje + 'T00:00:00Z') + 31 * 86400000).toISOString().slice(0, 10);
    const rows = await db.dbAll(
        `SELECT ce.id, ce.tipo, ce.nome_outro, ce.valida_ate, ce.alerta_30_em, ce.alerta_7_em, ce.alerta_0_em, ce.tenant_id,
                co.nome AS colaborador, g.email AS gestor_email, COALESCE(g.ativo, 1) AS gestor_ativo, g.excluido_em AS gestor_excluido
         FROM rh_certificacoes ce JOIN rh_colaboradores co ON co.id = ce.colaborador_id
         LEFT JOIN usuarios g ON g.id = co.gestor_id
         WHERE ce.valida_ate IS NOT NULL AND ce.valida_ate <= ? AND co.situacao <> 'desligado' AND ce.alerta_0_em IS NULL`, [limite]);
    const base = new Map();
    const porMarco = { 30: 0, 7: 0, 0: 0 };
    let enviados = 0;
    for (const r of rows) {
        try {
            const { dias } = situacaoCertificacao(r.valida_ate, hoje);
            const marco = marcoDevido(dias);
            if (marco === null || r[`alerta_${marco}_em`]) continue;
            const reserva = await db.dbRun(`UPDATE rh_certificacoes SET alerta_${marco}_em = CURRENT_TIMESTAMP WHERE id = ? AND alerta_${marco}_em IS NULL`, [r.id]);
            if (!reserva.changes) continue; // outro processo já cuidou
            if (!base.has(r.tenant_id)) base.set(r.tenant_id, await destinatariosBase(db, r.tenant_id));
            const gestor = r.gestor_email && Number(r.gestor_ativo) === 1 && !r.gestor_excluido ? [String(r.gestor_email).trim().toLowerCase()] : [];
            const para = [...new Set([...base.get(r.tenant_id), ...gestor])].filter(Boolean);
            const nomeCert = r.tipo === 'OUTRO' ? (r.nome_outro || 'Certificação') : (ROTULO_TIPO[r.tipo] || r.tipo);
            const validade = fmt(isoData(r.valida_ate));
            const vencida = marco === 0;
            const subject = `${vencida ? 'Certificação vencida' : 'Certificação vencendo'}: ${nomeCert} — ${r.colaborador}`;
            const texto = vencida
                ? `A certificação ${nomeCert} de ${r.colaborador} venceu em ${validade}.`
                : `A certificação ${nomeCert} de ${r.colaborador} vence em ${validade} (faltam ${dias} dia${dias === 1 ? '' : 's'}).`;
            let algum = false;
            for (const to of para) {
                const res = await enviar({ to, subject, text: texto + '\n\nAtualize a certificação na ficha do colaborador no ERP.',
                    html: `<p>${escHtml(texto)}</p><p>Atualize a certificação na ficha do colaborador no ERP (RH → Colaboradores).</p>` });
                if (saiu(res)) algum = true;
            }
            if (para.length && !algum) {
                await db.dbRun(`UPDATE rh_certificacoes SET alerta_${marco}_em = NULL WHERE id = ?`, [r.id]); // tenta de novo na próxima rodada
                continue;
            }
            if (algum) { enviados += 1; porMarco[marco] += 1; }
            const maiores = MARCOS.filter((m) => m > marco && !r[`alerta_${m}_em`]).map((m) => `alerta_${m}_em = CURRENT_TIMESTAMP`);
            if (maiores.length) await db.dbRun(`UPDATE rh_certificacoes SET ${maiores.join(', ')} WHERE id = ?`, [r.id]);
        } catch (e) {
            console.error('[rh] alerta da certificação', r.id, 'falhou:', e.message);
        }
    }
    return { enviados, porMarco };
}

module.exports = { MARCOS, marcoDevido, rodarAlertas, destinatariosBase };
