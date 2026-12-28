'use strict';
/**
 * Consultas da integracao do RH (rotas do site de Carreiras e do n8n em routes/rh-integracao.js)
 * e do webhook da Autentique (routes/rh-autentique-webhook.js).
 *
 * Fase 4 do plano de melhoria continua (area rh, PR 4.13): o SQL saiu das rotas, sem mudar
 * o texto das consultas. Cada funcao recebe o banco (`db`) como primeiro argumento; a empresa
 * e passada de forma explicita, como nas rotas de antes (a integracao usa uma empresa fixa).
 */

/** Vagas abertas e nao vencidas, mais novas primeiro (lista publica do site). */
async function vagasPublicas(db, { tenantId }) {
    return db.dbAll(
        `SELECT * FROM rh_vagas WHERE tenant_id = ? AND situacao = 'aberta'
           AND (expira_em IS NULL OR expira_em >= CURRENT_DATE)
         ORDER BY publicada_em DESC, created_at DESC LIMIT 500`, [tenantId]);
}

/** Contrato pelo id (o n8n manda o id como texto). */
async function contratoPorId(db, id) {
    return db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [String(id)]);
}

/** Dados do colaborador que o n8n precisa para montar os avisos do contrato. */
async function colaboradorDoContrato(db, id) {
    return db.dbGet(`SELECT id, nome, email, cargo, area, admissao, gestor_id, situacao FROM rh_colaboradores WHERE id = ?`, [id]);
}

/** Nome e e-mail do gestor (usuario do ERP). */
async function gestorDoColaborador(db, id) {
    return db.dbGet(`SELECT COALESCE(name, nome) AS nome, email FROM usuarios WHERE id = ?`, [id]);
}

/** Candidatura ja gravada com esta chave de idempotencia (o site reenvia ate confirmar). */
async function candidaturaPorChave(db, chave) {
    return db.dbGet(`SELECT id, curriculo_arquivo_id FROM rh_candidaturas WHERE idempotency_key = ?`, [chave]);
}

/** Vaga da empresa pelo id; id ausente vira texto vazio e nao acha nada. */
async function vagaDaEmpresa(db, { id, tenantId }) {
    return db.dbGet(`SELECT * FROM rh_vagas WHERE id = ? AND tenant_id = ?`, [String(id || ''), tenantId]);
}

/** Devolve uma linha so se a vaga tem prazo e ele ja passou. */
async function vagaVencida(db, id) {
    return db.dbGet(`SELECT 1 AS x FROM rh_vagas WHERE id = ? AND expira_em IS NOT NULL AND expira_em < CURRENT_DATE`, [id]);
}

/** Vaga ja importada do site com esta referencia de origem (nao cria outra). */
async function vagaPorOrigemRef(db, { tenantId, ref }) {
    return db.dbGet(`SELECT id FROM rh_vagas WHERE tenant_id = ? AND origem_ref = ?`, [tenantId, ref]);
}

/** Contrato do RH pelo id do documento na Autentique (webhook). */
async function contratoPorAutentiqueId(db, id) {
    return db.dbGet(`SELECT * FROM rh_contratos WHERE autentique_id = ?`, [id]);
}

module.exports = {
    vagasPublicas, contratoPorId, colaboradorDoContrato, gestorDoColaborador, candidaturaPorChave,
    vagaDaEmpresa, vagaVencida, vagaPorOrigemRef, contratoPorAutentiqueId,
};
