'use strict';
/**
 * Acesso a dados de candidatos e LGPD do RH (Fase 4, PR 4.7).
 * Sao as consultas que ainda estavam em routes/rh.js nas rotas de busca, exportacao,
 * anonimizacao e retencao. O texto do SQL e a ordem dos parametros sao os mesmos de antes.
 * A anonimizacao em si continua em services/rh/retencao.js.
 */

/** Busca por nome ou e-mail (termo ja preparado com termoLike). Nao traz anonimizados. */
async function buscarPorTexto(db, { tenantId, termo }) {
    return db.dbAll(`SELECT p.id, p.nome, p.email, p.banco_talentos, p.reter_ate, p.anonimizado_em, p.created_at,
            (SELECT COUNT(*) FROM rh_candidaturas c WHERE c.candidato_id = p.id) AS candidaturas
        FROM rh_candidatos p WHERE p.tenant_id = ? AND p.anonimizado_em IS NULL AND (LOWER(p.nome) LIKE ? ESCAPE '\\' OR LOWER(p.email) LIKE ? ESCAPE '\\')
        ORDER BY p.nome LIMIT 50`, [tenantId, termo, termo]);
}

/** Dados do titular para a copia (pedido LGPD). Nao devolve anonimizado. */
async function dadosDoTitular(db, { id, tenantId }) {
    return db.dbGet(`SELECT id, nome, email, telefone, cidade, linkedin, banco_talentos, consentimento_em, consentimento_versao, reter_ate, created_at
        FROM rh_candidatos WHERE id = ? AND tenant_id = ? AND anonimizado_em IS NULL`, [id, tenantId]);
}

/** Candidaturas do titular, com o titulo da vaga, em ordem de criacao. */
async function candidaturasDoTitular(db, candidatoId) {
    return db.dbAll(`SELECT c.id, v.titulo AS vaga, c.etapa, c.origem, c.origem_ref, c.mensagem, c.curriculo_texto, c.motivo_reprovacao,
            c.nota_aderencia, c.created_at, c.etapa_desde
        FROM rh_candidaturas c JOIN rh_vagas v ON v.id = c.vaga_id WHERE c.candidato_id = ? ORDER BY c.created_at`, [candidatoId]);
}

/** Historico de uma candidatura (para a copia do titular). */
async function eventosDaCandidatura(db, candidaturaId) {
    return db.dbAll(`SELECT tipo, etapa_de, etapa_para, texto, nota, entrevista_em, entrevista_local, created_at FROM rh_eventos WHERE candidatura_id = ? ORDER BY created_at`, [candidaturaId]);
}

/** Arquivos de uma candidatura que nao foram removidos (so metadados, sem o conteudo). */
async function arquivosDaCandidatura(db, candidaturaId) {
    return db.dbAll(`SELECT categoria, nome_original, mime, tamanho, created_at FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id = ? AND removido_em IS NULL`, [candidaturaId]);
}

/** Existe candidato com este id nesta empresa? (inclui anonimizado, para o pedido de exclusao) */
async function candidatoDaEmpresa(db, { id, tenantId }) {
    return db.dbGet(`SELECT id FROM rh_candidatos WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
}

/** Nomes dos candidatos da fila de retencao, para mostrar na tela. */
async function nomesDosCandidatos(db, { tenantId, ids }) {
    return db.dbAll(`SELECT id, nome FROM rh_candidatos WHERE tenant_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
        [tenantId, ...ids]);
}

module.exports = {
    buscarPorTexto, dadosDoTitular, candidaturasDoTitular, eventosDaCandidatura,
    arquivosDaCandidatura, candidatoDaEmpresa, nomesDosCandidatos,
};
