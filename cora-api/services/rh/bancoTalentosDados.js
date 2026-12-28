'use strict';
/**
 * Acesso a dados do banco de talentos do RH (Fase 4, PR 4.9).
 * Sao as consultas que ainda estavam em routes/rh.js nas rotas do banco de talentos.
 * O texto do SQL e a ordem dos parametros sao os mesmos de antes. A criacao da candidatura
 * e o historico continuam em services/rh/candidaturas.js.
 */

// Banco de talentos (spec 3C): so quem consentiu, dentro do prazo e nao anonimizado.
// parametros: tenant, hoje (Brasilia)
const SQL_BANCO = `FROM rh_candidatos p WHERE p.tenant_id = ? AND p.banco_talentos = 1 AND p.consentimento_em IS NOT NULL
    AND p.anonimizado_em IS NULL AND (p.reter_ate IS NULL OR p.reter_ate >= ?)`;

/**
 * Lista o banco de talentos (ate 100, consentimento mais recente primeiro).
 * `termo` ja vem preparado com termoLike (ou null); `area` e o texto em minusculas (ou vazio).
 */
async function listar(db, { tenantId, hoje, termo, area }) {
    const params = [tenantId, hoje];
    let filtro = '';
    if (termo) {
        filtro += ` AND (LOWER(p.nome) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM rh_candidaturas c WHERE c.candidato_id = p.id AND LOWER(COALESCE(c.curriculo_texto, '')) LIKE ? ESCAPE '\\'))`;
        params.push(termo, termo);
    }
    if (area) {
        filtro += ` AND EXISTS (SELECT 1 FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = p.id AND LOWER(COALESCE(v.area, '')) = ?)`;
        params.push(area);
    }
    return db.dbAll(`SELECT p.id, p.nome, p.email, p.cidade, p.consentimento_em, p.reter_ate,
            (SELECT STRING_AGG(DISTINCT v.titulo, ', ') FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = p.id) AS vagas
        ${SQL_BANCO}${filtro} ORDER BY p.consentimento_em DESC LIMIT 100`, params);
}

/** Em quais vagas cada pessoa da lista ja esta (o convite mostra "ja participa" ou "reativar"). */
async function participacoes(db, ids) {
    if (!ids.length) return [];
    return db.dbAll(`SELECT candidato_id, vaga_id, etapa FROM rh_candidaturas WHERE candidato_id IN (${ids.map(() => '?').join(',')})`, ids);
}

/** Candidato que esta no banco de talentos (consentiu, no prazo, nao anonimizado), da empresa. */
async function candidatoDoBanco(db, { tenantId, hoje, id }) {
    return db.dbGet(`SELECT p.* ${SQL_BANCO} AND p.id = ?`, [tenantId, hoje, id]);
}

/** Candidatura que a pessoa ja tem nesta vaga (se houver). */
async function candidaturaNaVaga(db, { vagaId, candidatoId }) {
    return db.dbGet(`SELECT id, etapa FROM rh_candidaturas WHERE vaga_id = ? AND candidato_id = ?`, [vagaId, candidatoId]);
}

/** Reativa a candidatura encerrada, so se ela ainda estiver na etapa que a tela viu (`changes` diz se valeu). */
async function reativarCandidatura(db, { id, etapaAtual }) {
    return db.dbRun(`UPDATE rh_candidaturas SET etapa = 'recebido', etapa_desde = CURRENT_TIMESTAMP, motivo_reprovacao = NULL, updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND etapa = ?`, [id, etapaAtual]);
}

/** Curriculo mais util da pessoa: o que tem arquivo primeiro, e entre eles o mais recente. */
async function ultimaCandidaturaComCurriculo(db, candidatoId) {
    return db.dbGet(`SELECT curriculo_arquivo_id, curriculo_texto FROM rh_candidaturas WHERE candidato_id = ?
        ORDER BY (curriculo_arquivo_id IS NULL), created_at DESC LIMIT 1`, [candidatoId]);
}

module.exports = {
    SQL_BANCO, listar, participacoes, candidatoDoBanco, candidaturaNaVaga,
    reativarCandidatura, ultimaCandidaturaComCurriculo,
};
