'use strict';
/**
 * Acesso a dados do desempenho do RH (Fase 4, PR 4.6).
 * O calculo dos indicadores continua em services/rh/desempenho.js; aqui ficam so as duas
 * consultas que ainda estavam dentro de routes/rh.js. O texto do SQL e a ordem dos
 * parametros sao os mesmos de antes.
 */

/** Chamados de um tecnico (so os que ele atendeu), a partir de uma lista de ids. */
async function chamadosDoTecnico(db, { usuarioId, tenantId, ids }) {
    return db.dbAll(`SELECT c.id, c.numero, c.titulo, c.status, c.prioridade, c.data_abertura, c.data_conclusao, cl.nome AS cliente
        FROM chamados c LEFT JOIN clientes cl ON cl.id = c.cliente_id
        WHERE c.tecnico_id = ? AND COALESCE(c.deleted, 0) = 0 AND COALESCE(c.tenant_id, 'tnt_default') = ?
          AND c.id IN (${ids.map(() => '?').join(',')}) ORDER BY c.data_abertura DESC`, [usuarioId, tenantId, ...ids]);
}

/** Colaboradores com usuario ligado e em atividade (ativo, afastado ou ferias), para o quadro da equipe. */
async function colaboradoresDaEquipe(db, tenantId) {
    return db.dbAll(`SELECT id, nome, cargo, usuario_id FROM rh_colaboradores
        WHERE tenant_id = ? AND usuario_id IS NOT NULL AND situacao IN ('ativo', 'afastado', 'ferias') ORDER BY nome`, [tenantId]);
}

module.exports = { chamadosDoTecnico, colaboradoresDaEquipe };
