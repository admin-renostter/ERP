'use strict';
/**
 * Acesso a dados das certificacoes (NR-10, NR-35 e outras) dos colaboradores (Fase 4, area rh, PR 4.5 do plano de melhoria continua).
 *
 * Antes, routes/rh.js escrevia o SQL de rh_certificacoes dentro de cada rota. Aqui ficam as consultas e gravacoes,
 * recebendo o banco como argumento (o servidor passa db/provedor; os testes passam um banco falso). A rota decide quem pode
 * ver ou mudar, valida (services/rh/certificacoes.js), audita e monta a resposta; este arquivo so fala com o banco.
 * O texto do SQL e a ordem dos parametros sao os mesmos de antes.
 */

const SQL_CERT = `SELECT id, colaborador_id, tipo, nome_outro, numero, emitida_em, valida_ate, arquivo_id, created_at, updated_at FROM rh_certificacoes`;

// Colunas que o proprio tecnico ve nas suas certificacoes (sem o arquivo).
const SQL_MINHAS = `SELECT ce.id, ce.colaborador_id, ce.tipo, ce.nome_outro, ce.numero, ce.emitida_em, ce.valida_ate, ce.created_at, ce.updated_at
        FROM rh_certificacoes ce JOIN rh_colaboradores co ON co.id = ce.colaborador_id`;

// Alertas de vencimento (30, 7 e 0 dias): voltam a zero quando a validade muda, para os avisos recomecarem.
const ZERAR_ALERTAS = ['alerta_30_em = NULL', 'alerta_7_em = NULL', 'alerta_0_em = NULL'];

/** Certificacao da empresa pelo id, ou undefined. Quem pode ver e decidido pela rota. */
function buscarCertificacao(db, { id, tenantId }) {
    return db.dbGet(`${SQL_CERT} WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
}

/** Certificacao pelo id (logo depois de criar ou editar, a rota ja conferiu a empresa). */
function buscarPorId(db, id) {
    return db.dbGet(`${SQL_CERT} WHERE id = ?`, [id]);
}

/** Certificacoes do colaborador, as que vencem primeiro vem antes e as sem validade por ultimo. */
function listarDoColaborador(db, colaboradorId) {
    return db.dbAll(`${SQL_CERT} WHERE colaborador_id = ? ORDER BY valida_ate NULLS LAST, tipo`, [colaboradorId]);
}

/** O arquivo e um documento deste colaborador que nao foi removido? Devolve { id } ou undefined. */
function arquivoDoColaborador(db, { arquivoId, colaboradorId }) {
    return db.dbGet(`SELECT id FROM rh_arquivos WHERE id = ? AND dono_tipo = 'colaborador' AND dono_id = ? AND removido_em IS NULL`, [arquivoId, colaboradorId]);
}

/** Cria a certificacao. As colunas saem das chaves de `campos` (ja validado por services/rh/certificacoes.js). */
function inserirCertificacao(db, { id, tenantId, colaboradorId, campos }) {
    const cols = Object.keys(campos);
    return db.dbRun(`INSERT INTO rh_certificacoes (id, tenant_id, colaborador_id, ${cols.join(', ')}) VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')})`,
        [id, tenantId, colaboradorId, ...cols.map((k) => campos[k])]);
}

/** Grava os campos editados; com `zerarAlertas`, tambem zera os tres alertas de vencimento. */
function atualizarCertificacao(db, { id, campos, zerarAlertas }) {
    const cols = Object.keys(campos);
    const sets = cols.map((k) => `${k} = ?`);
    if (zerarAlertas) sets.push(...ZERAR_ALERTAS);
    return db.dbRun(`UPDATE rh_certificacoes SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [...cols.map((k) => campos[k]), id]);
}

/** Apaga a certificacao. */
function removerCertificacao(db, id) {
    return db.dbRun(`DELETE FROM rh_certificacoes WHERE id = ?`, [id]);
}

/** NR-10 e NR-35 do tecnico (usuario do ERP) que nao foi desligado; quem esta vencida a rota decide. */
function nrDoTecnico(db, { usuarioId, tenantId }) {
    return db.dbAll(`SELECT ce.tipo, ce.valida_ate FROM rh_certificacoes ce JOIN rh_colaboradores co ON co.id = ce.colaborador_id
        WHERE co.usuario_id = ? AND co.tenant_id = ? AND co.situacao <> 'desligado' AND ce.tipo IN ('NR10', 'NR35')`, [usuarioId, tenantId]);
}

/** Certificacoes do proprio usuario (sem o arquivo), se ele nao foi desligado. */
function minhasCertificacoes(db, { usuarioId, tenantId }) {
    return db.dbAll(`${SQL_MINHAS}
        WHERE co.usuario_id = ? AND co.tenant_id = ? AND co.situacao <> 'desligado' ORDER BY ce.valida_ate NULLS LAST`, [usuarioId, tenantId]);
}

/* ---------- leituras que o "Pergunte ao ERP" faz nas certificacoes (Fase 4.31, fatia 3b) ---------- */

/** Certificacoes com validade ate `ate` (vencidas ou a vencer) de colaboradores que nao foram desligados (ate 300), por validade. */
function vencendoParaPergunta(db, tenant, ate) {
    return db.dbAll(`SELECT r.nome, k.tipo, k.nome_outro, k.valida_ate FROM rh_certificacoes k JOIN rh_colaboradores r ON r.id = k.colaborador_id
        WHERE COALESCE(k.tenant_id, ?) = ? AND r.situacao <> 'desligado' AND k.valida_ate IS NOT NULL AND k.valida_ate <= ? ORDER BY k.valida_ate LIMIT 300`, [tenant, tenant, ate]);
}

/** Certificacoes do proprio usuario (ate 50), as sem validade por ultimo. */
function doUsuarioParaPergunta(db, tenant, usuarioId) {
    return db.dbAll(`SELECT k.tipo, k.nome_outro, k.numero, k.valida_ate FROM rh_certificacoes k JOIN rh_colaboradores r ON r.id = k.colaborador_id
        WHERE COALESCE(k.tenant_id, ?) = ? AND r.usuario_id = ? AND r.situacao <> 'desligado' ORDER BY k.valida_ate NULLS LAST LIMIT 50`, [tenant, tenant, usuarioId]);
}

module.exports = {
    vencendoParaPergunta, doUsuarioParaPergunta,
    SQL_CERT, ZERAR_ALERTAS,
    buscarCertificacao, buscarPorId, listarDoColaborador, arquivoDoColaborador, inserirCertificacao, atualizarCertificacao,
    removerCertificacao, nrDoTecnico, minhasCertificacoes,
};
