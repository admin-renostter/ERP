'use strict';
/**
 * Acesso a dados dos contratos gerados a partir de templates (Fase 4, PR 4.12).
 * O SQL saiu de routes/contract-templates.js sem mudar o texto.
 *
 * `db` traz as variantes por empresa (dbGetTenant, dbAllTenant, dbRunTenant), que filtram pela
 * empresa da requisicao, e o dbRun puro. As atualizacoes usam dbRun de proposito: so rodam depois
 * de uma leitura por dbGetTenant que ja provou que o documento e da empresa (o id e chave global,
 * e dbRunTenant desalinharia os parametros dos SET).
 */

/** Cliente da empresa (para preencher o contrato). */
async function clienteDaEmpresa(db, id) {
    return db.dbGetTenant('SELECT * FROM clientes WHERE id = ?', [id]);
}

/** Contrato da empresa (para preencher o contrato gerado). */
async function contratoDaEmpresa(db, id) {
    return db.dbGetTenant('SELECT * FROM contratos WHERE id = ?', [id]);
}

/** Grava o contrato gerado como pendente. Quem chama decide o criador e o JSON dos signatarios. */
async function inserirGerado(db, { id, templateId, contratoId, clienteId, nomeDocumento, html, signersJson, criadoPor }) {
    return db.dbRunTenant(
        `INSERT INTO contratos_gerados
                (id, template_id, contrato_id, cliente_id, nome_documento, status, html_renderizado, signers_json, created_by)
             VALUES (?, ?, ?, ?, ?, 'pendente', ?, ?, ?)`,
        [id, templateId, contratoId, clienteId, nomeDocumento, html, signersJson, criadoPor]
    );
}

/** Marca como enviado logo na geracao (envio imediato ao Autentique). */
async function marcarEnviadoNaGeracao(db, { id, autentiqueId, shortUrl }) {
    return db.dbRun(
        `UPDATE contratos_gerados
                            SET autentique_document_id = ?, autentique_short_url = ?, status = 'enviado', data_envio = datetime('now')
                          WHERE id = ?`,
        [autentiqueId, shortUrl, id]
    );
}

/** Marca erro quando o envio imediato falha na geracao. */
async function marcarErroNaGeracao(db, { id, erro }) {
    return db.dbRun(`UPDATE contratos_gerados SET status = 'erro', erro = ? WHERE id = ?`, [erro, id]);
}

/** Contrato gerado da empresa pela chave. */
async function geradoPorId(db, id) {
    return db.dbGetTenant('SELECT * FROM contratos_gerados WHERE id = ?', [id]);
}

/** Lista contratos gerados da empresa, mais novos primeiro, com filtros opcionais e limite. */
async function listarGerados(db, { status, clienteId, templateId, limite }) {
    const where = [];
    const params = [];
    if (status) { where.push('cg.status = ?'); params.push(status); }
    if (clienteId) { where.push('cg.cliente_id = ?'); params.push(clienteId); }
    if (templateId) { where.push('cg.template_id = ?'); params.push(templateId); }
    const sql = `SELECT cg.*, c.nome as cliente_nome, ct.nome as template_nome, ct.slug as template_slug
                     FROM contratos_gerados cg
                     LEFT JOIN clientes c ON c.id = cg.cliente_id
                     LEFT JOIN contract_templates ct ON ct.id = cg.template_id
                     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                     ORDER BY cg.created_at DESC LIMIT ?`;
    params.push(limite);
    return db.dbAllTenant(sql, params);
}

/** Detalhe do contrato gerado, com nome do cliente e do template. */
async function detalheDoGerado(db, id) {
    return db.dbGetTenant(
        `SELECT cg.*, c.nome as cliente_nome, ct.nome as template_nome, ct.slug as template_slug
             FROM contratos_gerados cg
             LEFT JOIN clientes c ON c.id = cg.cliente_id
             LEFT JOIN contract_templates ct ON ct.id = cg.template_id
             WHERE cg.id = ?`,
        [id]
    );
}

/** E-mail e nome do cliente, para sugerir o signatario no envio. */
async function contatoDoCliente(db, id) {
    return db.dbGetTenant('SELECT email, nome FROM clientes WHERE id = ?', [id]);
}

/** Marca como enviado depois do envio manual, guardando os signatarios. */
async function marcarEnviado(db, { id, autentiqueId, shortUrl, signersJson }) {
    return db.dbRun(
        `UPDATE contratos_gerados
                SET autentique_document_id = ?, autentique_short_url = ?, status = 'enviado',
                    data_envio = datetime('now'), signers_json = ?, updated_at = datetime('now')
              WHERE id = ?`,
        [autentiqueId, shortUrl, signersJson, id]
    );
}

/** Marca erro quando o envio manual falha. */
async function marcarErro(db, { id, erro }) {
    return db.dbRun(
        `UPDATE contratos_gerados SET status = 'erro', erro = ?, updated_at = datetime('now') WHERE id = ?`,
        [erro, id]
    );
}

/** Atualiza o status vindo do Autentique; ao assinar, grava a data da assinatura. */
async function atualizarStatus(db, { id, status }) {
    return db.dbRun(
        `UPDATE contratos_gerados SET status = ?, data_assinatura = CASE WHEN ? = 'assinado' THEN datetime('now') ELSE data_assinatura END, updated_at = datetime('now') WHERE id = ?`,
        [status, status, id]
    );
}

/** Atualiza o status pelo id do documento no Autentique (webhook); ao assinar, grava a data da assinatura. Devolve { changes }. */
async function atualizarStatusPeloDocumentoAutentique(db, { documentoId, status }) {
    return db.dbRun(
        `UPDATE contratos_gerados
                SET status = ?,
                    data_assinatura = CASE WHEN ? = 'assinado' THEN datetime('now') ELSE data_assinatura END,
                    updated_at = datetime('now')
              WHERE autentique_document_id = ?`,
        [status, status, String(documentoId)]
    );
}

module.exports = {
    clienteDaEmpresa, contratoDaEmpresa, inserirGerado, marcarEnviadoNaGeracao, marcarErroNaGeracao,
    geradoPorId, listarGerados, detalheDoGerado, contatoDoCliente, marcarEnviado, marcarErro, atualizarStatus,
    atualizarStatusPeloDocumentoAutentique,
};
