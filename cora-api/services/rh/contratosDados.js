'use strict';
/**
 * Acesso a dados dos contratos do RH (Fase 4, PR 4.8).
 * Sao as consultas que ainda estavam em routes/rh.js nas rotas de contrato. O texto do SQL
 * e a ordem dos parametros sao os mesmos de antes. As regras do contrato (gerar, enviar,
 * reenviar, cancelar) continuam em services/rh/contratos.js.
 */

// Colunas que a tela pode ver. O HTML do texto personalizado nunca sai: so um indicador (0 ou 1).
const COLS_CONTRATO = `id, colaborador_id, candidatura_id, template_slug, tipo, situacao, pdf_arquivo_id, assinado_arquivo_id, autentique_link,
    enviado_em, assinado_em, aprovado_por, ultimo_lembrete_em, erro, created_at, updated_at, origem_id, aditivo_numero, texto_editado_em,
    CASE WHEN html_personalizado IS NULL THEN 0 ELSE 1 END AS personalizado`;

/** Contrato completo (linha inteira), so se for desta empresa. */
async function buscarContrato(db, { id, tenantId }) {
    return db.dbGet(`SELECT * FROM rh_contratos WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
}

/** Contrato como a tela enxerga (colunas publicas), pelo id. */
async function contratoPublico(db, id) {
    return db.dbGet(`SELECT ${COLS_CONTRATO} FROM rh_contratos WHERE id = ?`, [id]);
}

/** Todos os contratos e aditivos de um colaborador, do mais novo para o mais antigo (com quem editou o texto). */
async function contratosDoColaborador(db, colaboradorId) {
    return db.dbAll(`SELECT ${COLS_CONTRATO}, texto_editado_por FROM rh_contratos WHERE colaborador_id = ? ORDER BY created_at DESC`, [colaboradorId]);
}

/** Nome de quem editou o texto do contrato. */
async function nomeDoUsuario(db, usuarioId) {
    return db.dbGet(`SELECT COALESCE(name, nome) AS nome FROM usuarios WHERE id = ?`, [usuarioId]);
}

/** Quem aprova e envia o contrato (id, nome e e-mail). */
async function aprovador(db, usuarioId) {
    return db.dbGet(`SELECT id, COALESCE(name, nome) AS nome, email FROM usuarios WHERE id = ?`, [usuarioId]);
}

/** Ja existe contrato em andamento (rascunho, aguardando aprovacao, enviando ou enviado) para o colaborador? */
async function contratoAbertoDoColaborador(db, colaboradorId) {
    return db.dbGet(`SELECT id FROM rh_contratos WHERE colaborador_id = ? AND situacao IN ('rascunho', 'aguardando_aprovacao', 'enviando', 'enviado')`, [colaboradorId]);
}

/** "Nao precisa de aditivo": limpa a lista de campos da ficha que mudaram depois da assinatura. */
async function dispensarPendencias(db, colaboradorId) {
    return db.dbRun(`UPDATE rh_colaboradores SET contrato_pendencias = NULL WHERE id = ?`, [colaboradorId]);
}

module.exports = {
    COLS_CONTRATO, buscarContrato, contratoPublico, contratosDoColaborador, nomeDoUsuario,
    aprovador, contratoAbertoDoColaborador, dispensarPendencias,
};
