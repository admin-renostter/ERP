'use strict';
/**
 * Acesso a dados dos comentarios de chamado do CRM (Fase 4.16 do plano de melhoria continua).
 *
 * Antes, routes/crm.js escrevia este SQL dentro das rotas /api/crm/comentarios e
 * /api/crm/chamados/:id/comentarios. Aqui fica so o SQL, igual ao que a rota tinha; quem valida o corpo,
 * decide o autor (sempre o do token) e responde continua sendo a rota.
 *
 * Todas recebem `db` (dbGet/dbAll/dbRun) como primeiro argumento; os testes passam um banco falso.
 */

/** Todos os comentarios do tenant, do mais antigo para o mais novo (limite de 10000, como a tela sempre teve). */
function listarDoTenant(db, tenantId) {
    return db.dbAll('SELECT * FROM chamado_comentarios WHERE tenant_id = ? ORDER BY created_at ASC LIMIT 10000', [tenantId]);
}

/** So o id do chamado, e apenas se for do tenant: serve para dizer 404 a quem comenta chamado de outro tenant. */
function chamadoDoTenant(db, chamadoId, tenantId) {
    return db.dbGet('SELECT id FROM chamados WHERE id = ? AND tenant_id = ?', [chamadoId, tenantId]);
}

/** Grava o comentario. O autor (id, nome, papel) vem do token, nunca do corpo da requisicao. */
function inserir(db, { id, chamadoId, autor, texto, interno, dadosJson, tenantId }) {
    return db.dbRun(
        `INSERT INTO chamado_comentarios (id, chamado_id, autor_id, autor_nome, autor_papel, texto, interno, dados_json, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, chamadoId, autor.id, autor.nome || '', autor.papel || '', texto || '', interno ? 1 : 0, dadosJson || null, tenantId]
    );
}

/** Um comentario pelo id (devolve o registro recem-gravado). */
function buscar(db, id) {
    return db.dbGet('SELECT * FROM chamado_comentarios WHERE id = ?', [id]);
}

/** Os primeiros 40 comentarios do chamado, do mais antigo ao mais novo, para a IA ler o historico (Fase 4.31). */
function paraIA(db, chamadoId) {
    return db.dbAll(
        `SELECT autor_papel, texto, interno, created_at FROM chamado_comentarios WHERE chamado_id = ? ORDER BY created_at, id LIMIT 40`, [chamadoId],
    );
}

module.exports = { listarDoTenant, chamadoDoTenant, inserir, buscar, paraIA };
