'use strict';
/**
 * Usuarios do login (Fase 4, area auth, PR 4.1 do plano de melhoria continua).
 *
 * Antes, routes/auth.js escrevia o SQL da tabela `usuarios` dentro de cada rota (login, esqueci a senha, troca de senha,
 * refresh, sair de todos os aparelhos, trocar de empresa, cadastro). Aqui fica cada consulta e cada gravacao, uma vez,
 * recebendo o banco como argumento (o servidor passa db/provedor; os testes passam um banco falso). A rota so valida a
 * entrada, decide o que responder e chama estas funcoes. O texto do SQL e a ordem dos parametros nao mudaram.
 *
 * Nao entra aqui: senha (PasswordPolicy), tentativas de login (LoginGuard), 2FA (DoisFatores) e tokens (authJWT).
 */

/** Procura por e-mail OU nome de usuario (o identificador ja vem aparado e em minusculas). Devolve a linha inteira ou undefined. */
function buscarPorLogin(db, identificador) {
    return db.dbGet(
        `SELECT *
             FROM usuarios
             WHERE LOWER(TRIM(email)) = ? OR LOWER(TRIM(username)) = ?
             LIMIT 1`,
        [identificador, identificador]
    );
}

/** Linha inteira do usuario pelo id. */
function buscarPorId(db, id) {
    return db.dbGet(`SELECT * FROM usuarios WHERE id = ? LIMIT 1`, [id]);
}

/** So o que o refresh precisa (inclui token_version e ativo). */
function buscarParaRefresh(db, id) {
    return db.dbGet('SELECT id, username, email, name, role, client_id, token_version, ativo FROM usuarios WHERE id = ?', [id]);
}

/** So o que a troca de empresa precisa para emitir o novo token. */
function buscarParaTrocaDeEmpresa(db, id) {
    return db.dbGet('SELECT id, username, email, name, role, client_id FROM usuarios WHERE id = ?', [id]);
}

/** Ja existe conta com este e-mail? (cadastro). Devolve { id } ou undefined. */
function buscarPorEmail(db, emailNormalizado) {
    return db.dbGet(`SELECT id FROM usuarios WHERE LOWER(email) = ? LIMIT 1`, [emailNormalizado]);
}

/** Cria o dono de uma conta nova (cadastro de teste gratis). `senhaHash` ja e o hash bcrypt. */
function criarDono(db, { id, nome, email, senhaHash }) {
    return db.dbRun(
        `INSERT INTO usuarios (id, nome, name, username, email, password, role, ativo, password_changed_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'admin', 1, datetime('now'), datetime('now'), datetime('now'))`,
        [id, nome, nome, email, email, senhaHash]
    );
}

/** Desfaz o cadastro quando a empresa nao pode ser criada. */
function remover(db, id) {
    return db.dbRun('DELETE FROM usuarios WHERE id = ?', [id]);
}

/** Grava a senha nova (hash) e encerra a troca obrigatoria do primeiro acesso. */
function gravarSenha(db, id, senhaHash) {
    return db.dbRun(
        `UPDATE usuarios SET password = ?, must_change_password = 0, password_changed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [senhaHash, id]
    );
}

/** Invalida todos os refresh tokens do usuario (sair de todos os aparelhos). */
function girarVersaoDoToken(db, id) {
    return db.dbRun(`UPDATE usuarios SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?`, [id]);
}

module.exports = {
    buscarPorLogin, buscarPorId, buscarParaRefresh, buscarParaTrocaDeEmpresa,
    buscarPorEmail, criarDono, remover, gravarSenha, girarVersaoDoToken,
};
