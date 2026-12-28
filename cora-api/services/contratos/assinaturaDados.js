'use strict';
/**
 * Consultas das rotas de contratos que ainda liam o banco direto:
 * a esteira (documentos guardados do contrato) e o webhook da Autentique (contrato pelo documento).
 *
 * Fase 4 do plano de melhoria continua (PR 4.14): o SQL saiu das rotas, sem mudar o texto das consultas.
 * Cada funcao recebe o banco (`db`) como primeiro argumento.
 */

/** Documentos guardados do contrato (PDF gerado, assinado etc.), em ordem de criacao. */
async function documentosDoContrato(db, contratoId) {
    return db.dbAll('SELECT tipo, nome, tamanho, criado_em FROM contrato_documentos WHERE contrato_id = ? ORDER BY criado_em', [contratoId]);
}

/** Contrato pelo id do documento na Autentique (webhook). */
async function contratoPorDocumentoAutentique(db, id) {
    return db.dbGet(`SELECT * FROM contratos WHERE autentique_document_id = ?`, [id]);
}

module.exports = { documentosDoContrato, contratoPorDocumentoAutentique };
