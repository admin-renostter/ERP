/**
 * Retenção LGPD dos candidatos (Fase 5, spec 5).
 *  - contratado: fora da rotina (prazo do colaborador);
 *  - candidatura em andamento numa vaga ativa: guarda sem prazo;
 *  - senão: data-base (reprovação/desistência ou encerramento da vaga) + 30 dias,
 *    ou + 6 meses com banco de talentos consentido.
 */
const fs = require('fs');
const { RhError } = require('./errors');
const { hojeBrasil, isoData } = require('./certificacoes');

const VAGAS_ATIVAS = ['rascunho', 'em_aprovacao', 'ajustes_solicitados', 'aberta', 'pausada'];
const FINAIS = ['contratado', 'reprovado', 'desistiu', 'excluido'];

function somarDias(iso, dias) { return new Date(Date.parse(iso + 'T00:00:00Z') + dias * 86400000).toISOString().slice(0, 10); }
function somarMeses(iso, meses) {
    const [a, m, d] = iso.split('-').map(Number);
    const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
    const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    alvo.setUTCDate(Math.min(d, ultimo));
    return alvo.toISOString().slice(0, 10);
}

async function calcularRetencao(db, { hoje = hojeBrasil(), tenantId = null } = {}) {
    // LEFT JOIN: candidato sem candidatura (vaga excluída, cadastro desfeito) também tem prazo
    const rows = await db.dbAll(
        `SELECT p.id AS candidato_id, p.banco_talentos, p.consentimento_em, p.created_at AS p_criado, p.updated_at AS p_atualizado,
                c.id AS cdt_id, c.etapa, c.etapa_desde, c.updated_at AS c_atualizado, v.situacao AS vaga_situacao, v.encerrada_em, v.updated_at AS v_atualizado
         FROM rh_candidatos p LEFT JOIN rh_candidaturas c ON c.candidato_id = p.id LEFT JOIN rh_vagas v ON v.id = c.vaga_id
         WHERE p.anonimizado_em IS NULL ${tenantId ? 'AND p.tenant_id = ?' : ''}`, tenantId ? [tenantId] : []);
    const por = new Map();
    for (const r of rows) { if (!por.has(r.candidato_id)) por.set(r.candidato_id, []); por.get(r.candidato_id).push(r); }
    const out = [];
    for (const [candidatoId, todas] of por) {
        const cs = todas.filter((c) => c.cdt_id);
        if (cs.some((c) => c.etapa === 'contratado')) { out.push({ candidato_id: candidatoId, reter_ate: null, motivo: 'contratado' }); continue; }
        if (cs.some((c) => !FINAIS.includes(c.etapa) && VAGAS_ATIVAS.includes(c.vaga_situacao))) {
            out.push({ candidato_id: candidatoId, reter_ate: null, motivo: 'em_andamento' }); continue;
        }
        // data em que cada processo terminou para esta pessoa (nunca "hoje": senão o prazo nunca chegaria)
        const datas = cs.map((c) => (['reprovado', 'desistiu', 'excluido'].includes(c.etapa)
            ? isoData(c.etapa_desde || c.c_atualizado)
            : isoData(c.encerrada_em || c.v_atualizado || c.c_atualizado))).filter(Boolean);
        if (!cs.length) datas.push(isoData(todas[0].p_atualizado || todas[0].p_criado));
        const base = datas.length ? datas.sort().pop() : null;
        if (!base) { out.push({ candidato_id: candidatoId, reter_ate: null, motivo: 'sem_data' }); continue; }
        const consentiu = todas.some((c) => Number(c.banco_talentos) === 1 && !!c.consentimento_em);
        out.push({ candidato_id: candidatoId, reter_ate: consentiu ? somarMeses(base, 6) : somarDias(base, 30), motivo: 'prazo' });
    }
    return out;
}

async function anonimizarCandidato(db, { candidatoId, motivo = 'retencao', autorId = null, auditar = null }) {
    const p = await db.dbGet(`SELECT id, anonimizado_em FROM rh_candidatos WHERE id = ?`, [candidatoId]);
    if (!p) throw new RhError('RH_CANDIDATO_NAO_ENCONTRADO', 404, 'Candidato não encontrado.');
    if (p.anonimizado_em) return { arquivos: 0, jaAnonimizado: true };
    if (await db.dbGet(`SELECT 1 AS x FROM rh_candidaturas WHERE candidato_id = ? AND etapa = 'contratado'`, [candidatoId])) {
        throw new RhError('RH_CANDIDATO_CONTRATADO', 409, 'Candidato contratado: os dados seguem o prazo do colaborador.');
    }
    const cdts = (await db.dbAll(`SELECT id FROM rh_candidaturas WHERE candidato_id = ?`, [candidatoId])).map((c) => c.id);
    let arquivos = [];
    if (cdts.length) {
        const marcas = cdts.map(() => '?').join(',');
        // sem filtrar removido_em: numa nova tentativa, apaga do disco o que ficou para trás
        arquivos = await db.dbAll(`SELECT id, caminho FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id IN (${marcas})`, cdts);
        await db.dbRun(`UPDATE rh_arquivos SET removido_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE dono_tipo = 'candidatura' AND dono_id IN (${marcas})`, cdts);
        await db.dbRun(`UPDATE rh_candidaturas SET mensagem = NULL, curriculo_texto = NULL, motivo_reprovacao = NULL, origem_ref = NULL,
            updated_at = CURRENT_TIMESTAMP WHERE id IN (${marcas})`, cdts);
        await db.dbRun(`UPDATE rh_eventos SET texto = NULL, entrevista_local = NULL WHERE candidatura_id IN (${marcas})`, cdts);
    }
    await db.dbRun(`UPDATE rh_candidatos SET nome = 'Candidato removido', email = ?, telefone = NULL, cidade = NULL, linkedin = NULL,
        banco_talentos = 0, anonimizado_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [`anon+${candidatoId}@lgpd.invalid`, candidatoId]);
    for (const a of arquivos) { try { fs.unlinkSync(a.caminho); } catch (_) { /* já não existe */ } }
    if (auditar) await auditar('RH_CANDIDATO_ANONIMIZADO', 'rh_candidatos', candidatoId, { motivo, candidaturas: cdts.length, arquivos: arquivos.length, autor: autorId });
    return { arquivos: arquivos.length };
}

async function rodarRetencao(db, { hoje = hojeBrasil(), simular = false, limite = 500, autorId = null, auditar = null, tenantId = null } = {}) {
    const lista = await calcularRetencao(db, { hoje, tenantId });
    const vencidos = lista.filter((x) => x.reter_ate && x.reter_ate < hoje).slice(0, limite)
        .map(({ candidato_id, reter_ate }) => ({ candidato_id, reter_ate }));
    if (simular) return { avaliados: lista.length, vencidos, proximos: lista.filter((x) => x.reter_ate && x.reter_ate >= hoje && x.reter_ate <= somarDias(hoje, 30)), anonimizados: 0 };
    for (const x of lista) await db.dbRun(`UPDATE rh_candidatos SET reter_ate = ? WHERE id = ?`, [x.reter_ate, x.candidato_id]);
    let anonimizados = 0;
    for (const v of vencidos) {
        try { await anonimizarCandidato(db, { candidatoId: v.candidato_id, motivo: 'retencao', autorId, auditar }); anonimizados += 1; } catch (e) {
            console.error('[rh] retenção: falha ao anonimizar', v.candidato_id, e.message);
        }
    }
    return { avaliados: lista.length, vencidos, anonimizados };
}

module.exports = { somarDias, somarMeses, calcularRetencao, anonimizarCandidato, rodarRetencao };
