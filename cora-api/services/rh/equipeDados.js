'use strict';
/**
 * Acesso a dados da lista de equipe do RH (Fase 4, PR 4.10).
 * O SQL saiu de routes/rh.js sem mudar o texto. Recebe `db` como primeiro argumento.
 */

/**
 * Equipe da empresa para escolher gestor ou entrevistador: so nome e perfil, nunca contato.
 * Usuario sem vinculo em tenant_users e legado e pertence a empresa padrao (tnt_default).
 * Parametros: empresa duas vezes (o vinculo e o teste da empresa padrao).
 */
async function equipe(db, tenantId) {
    return db.dbAll(
        `SELECT u.id, COALESCE(u.name, u.nome, u.email) AS name, u.role FROM usuarios u
         WHERE COALESCE(u.ativo, 1) = 1 AND u.role <> 'cliente' AND u.excluido_em IS NULL
           AND (EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.usuario_id = u.id AND tu.tenant_id = ? AND COALESCE(tu.ativo, 1) = 1)
                OR (? = 'tnt_default' AND NOT EXISTS (SELECT 1 FROM tenant_users t2 WHERE t2.usuario_id = u.id)))
         ORDER BY 2`, [tenantId, tenantId]);
}

module.exports = { equipe };
