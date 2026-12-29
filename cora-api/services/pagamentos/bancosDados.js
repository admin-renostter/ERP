'use strict';
/**
 * Dados dos bancos (tabelas bancos_referencia e bancos_cadastrados) — Fase 4, PR 4.25.
 *
 * Saiu de routes/legado/cobrancas.js: a rota só valida, criptografa os segredos e responde.
 * Toda função recebe o banco como primeiro argumento ({ dbGet, dbAll, dbRun }).
 * Os segredos chegam aqui já criptografados (a rota faz o encrypt).
 */

/** Autocomplete da lista de bancos do BACEN (nome, código de compensação ou ISPB). */
async function buscarReferencia(db, q) {
    return db.dbAll(`
            SELECT * FROM bancos_referencia 
            WHERE nome_reduzido LIKE ? OR codigo_comp LIKE ? OR ispb LIKE ?
            LIMIT 20
        `, [`%${q}%`, `%${q}%`, `%${q}%`]);
}

/** Bancos cadastrados, o principal primeiro. Devolve as colunas dos segredos: quem responde tem que removê-las. */
async function listarCadastrados(db) {
    return db.dbAll(`
            SELECT b.*, r.nome_reduzido as banco_nome_ref, r.codigo_comp as ref_comp
            FROM bancos_cadastrados b
            LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id
            ORDER BY b.is_primary DESC, b.created_at DESC
        `);
}

/** Lista para a tela antiga de configurações (cobrancas.html): traz o nome do provedor de referência. */
async function listarComProvedor(db) {
    return db.dbAll(`
            SELECT b.*, r.nome_reduzido as provider_name 
            FROM bancos_cadastrados b
            LEFT JOIN bancos_referencia r ON b.banco_referencia_id = r.id
        `);
}

/**
 * Atualiza um banco cadastrado. Os segredos só entram no SET quando vieram na tela
 * (trocaClientSecret / trocaWebhookSecret): senão o valor guardado fica como está.
 */
async function atualizarCadastrado(db, d) {
    return db.dbRun(`
                UPDATE bancos_cadastrados SET
                    banco_referencia_id = ?, nome_exibicao = ?, ambiente = ?, base_url = ?,
                    client_id = ?, cert_path = ?, key_path = ?, webhook_url = ?, 
                    ativo = ?, updated_at = CURRENT_TIMESTAMP
                    ${d.trocaClientSecret ? ', client_secret_encrypted = ?' : ''}
                    ${d.trocaWebhookSecret ? ', webhook_secret_encrypted = ?' : ''}
                WHERE id = ?
            `, [
        d.bancoReferenciaId, d.nomeExibicao, d.ambiente, d.baseUrl,
        d.clientId, d.certPath, d.keyPath, d.webhookUrl, d.ativo,
        ...(d.trocaClientSecret ? [d.clientSecretCriptografado] : []),
        ...(d.trocaWebhookSecret ? [d.webhookSecretCriptografado] : []),
        d.id,
    ]);
}

/** Cadastra um banco. Devolve o resultado do banco (com lastID). */
async function inserirCadastrado(db, d) {
    return db.dbRun(`
                INSERT INTO bancos_cadastrados (
                    banco_referencia_id, nome_exibicao, ambiente, base_url,
                    client_id, client_secret_encrypted, cert_path, key_path,
                    webhook_url, webhook_secret_encrypted, is_primary, ativo
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
        d.bancoReferenciaId, d.nomeExibicao, d.ambiente, d.baseUrl,
        d.clientId, d.clientSecretCriptografado, d.certPath, d.keyPath,
        d.webhookUrl, d.webhookSecretCriptografado, d.ehPrincipal || 0, d.ativo ?? 1,
    ]);
}

/** Só um banco é o principal: zera todos e marca o escolhido. */
async function definirPrincipal(db, id) {
    await db.dbRun("UPDATE bancos_cadastrados SET is_primary = 0");
    await db.dbRun("UPDATE bancos_cadastrados SET is_primary = 1 WHERE id = ?", [id]);
}

async function excluirCadastrado(db, id) {
    return db.dbRun("DELETE FROM bancos_cadastrados WHERE id = ?", [id]);
}

/* ── Tela antiga de configurações: acha o banco pelo nome do provedor ── */

async function buscarPorNome(db, provider) {
    return db.dbGet("SELECT id FROM bancos_cadastrados WHERE nome_exibicao LIKE ?", [`%${provider}%`]);
}

async function atualizarConfiguracao(db, { id, ambiente, clientId, ativo }) {
    return db.dbRun(`UPDATE bancos_cadastrados SET 
                ambiente = ?, client_id = ?, ativo = ?, 
                updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [ambiente, clientId, ativo, id]);
}

/** Cria um banco básico (o usuário completa os dados na tela de bancos). */
async function criarConfiguracao(db, { provider, ambiente, clientId, ativo }) {
    return db.dbRun(`INSERT INTO bancos_cadastrados (nome_exibicao, ambiente, client_id, ativo) 
                VALUES (?, ?, ?, ?)`, [provider.toUpperCase(), ambiente, clientId, ativo]);
}

module.exports = {
    buscarReferencia,
    listarCadastrados,
    listarComProvedor,
    atualizarCadastrado,
    inserirCadastrado,
    definirPrincipal,
    excluirCadastrado,
    buscarPorNome,
    atualizarConfiguracao,
    criarConfiguracao,
};
