'use strict';
/**
 * Acesso a dados das candidaturas do RH (Fase 4, PR 4.11).
 * O SQL saiu de routes/rh.js sem mudar o texto. Recebe `db` como primeiro argumento.
 * Quem pode ver o que (vaga visivel, dono do arquivo, etc.) continua na rota.
 */

/** Candidatura da empresa pela chave (a rota decide depois se a vaga e visivel). */
async function candidaturaDaEmpresa(db, { id, tenantId }) {
    return db.dbGet(`SELECT * FROM rh_candidaturas WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
}

/** Candidaturas de uma vaga, mais novas primeiro, sem quem ja foi anonimizado. */
async function listarDaVaga(db, { vagaId, tenantId }) {
    return db.dbAll(
        `SELECT c.id, c.etapa, c.etapa_desde, c.nota_aderencia, c.origem, c.created_at,
                p.id AS candidato_id, p.nome, p.email, p.telefone, p.cidade
         FROM rh_candidaturas c JOIN rh_candidatos p ON p.id = c.candidato_id
         WHERE c.vaga_id = ? AND c.tenant_id = ? AND p.anonimizado_em IS NULL ORDER BY c.created_at DESC`,
        [vagaId, tenantId]
    );
}

/** Dados do candidato mostrados no detalhe da candidatura. */
async function candidatoDoDetalhe(db, candidatoId) {
    return db.dbGet(`SELECT id, nome, email, telefone, cidade, linkedin, banco_talentos FROM rh_candidatos WHERE id = ?`, [candidatoId]);
}

/** Linha do tempo da candidatura, com o nome de quem registrou e do entrevistador. */
async function eventosComNomes(db, candidaturaId) {
    return db.dbAll(
        `SELECT e.*, COALESCE(u.name, u.nome) AS autor_nome, COALESCE(i.name, i.nome) AS entrevistador_nome
         FROM rh_eventos e LEFT JOIN usuarios u ON u.id = e.autor_id LEFT JOIN usuarios i ON i.id = e.entrevistador_id
         WHERE e.candidatura_id = ? ORDER BY e.created_at, e.id`, [candidaturaId]);
}

/** Arquivos da candidatura que nao foram removidos, do mais antigo para o mais novo. */
async function arquivosDaCandidatura(db, candidaturaId) {
    return db.dbAll(
        `SELECT id, categoria, nome_original, mime, tamanho, created_at FROM rh_arquivos
         WHERE dono_tipo = 'candidatura' AND dono_id = ? AND removido_em IS NULL ORDER BY created_at`, [candidaturaId]);
}

/** Nome e e-mail para o retorno ao candidato reprovado. */
async function contatoDoCandidato(db, candidatoId) {
    return db.dbGet(`SELECT nome, email FROM rh_candidatos WHERE id = ?`, [candidatoId]);
}

/** Titulo da vaga para o e-mail de retorno. */
async function tituloDaVaga(db, vagaId) {
    return db.dbGet(`SELECT titulo FROM rh_vagas WHERE id = ?`, [vagaId]);
}

/** Vaga inteira, usada na contratacao. */
async function vagaPorId(db, vagaId) {
    return db.dbGet(`SELECT * FROM rh_vagas WHERE id = ?`, [vagaId]);
}

/** Nome, e-mail e telefone para criar o colaborador na contratacao. */
async function candidatoParaContratar(db, candidatoId) {
    return db.dbGet(`SELECT nome, email, telefone FROM rh_candidatos WHERE id = ?`, [candidatoId]);
}

/** Dono de um arquivo da empresa que nao foi removido (para decidir quem pode abrir). */
async function donoDoArquivo(db, { id, tenantId }) {
    return db.dbGet(`SELECT dono_tipo, dono_id FROM rh_arquivos WHERE id = ? AND tenant_id = ? AND removido_em IS NULL`, [id, tenantId]);
}

module.exports = {
    candidaturaDaEmpresa, listarDaVaga, candidatoDoDetalhe, eventosComNomes, arquivosDaCandidatura,
    contatoDoCandidato, tituloDaVaga, vagaPorId, candidatoParaContratar, donoDoArquivo,
};
