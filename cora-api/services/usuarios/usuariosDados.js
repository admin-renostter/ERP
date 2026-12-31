'use strict';
/**
 * Acesso a dados dos usuarios da equipe do CRM (tabela `usuarios`).
 *
 * Saiu de routes/crm.js no PR 4.18 (Fase 4 do plano de melhoria continua). So SQL: as regras
 * (quem pode alterar quem, nao excluir a propria conta, ultimo Super Admin, sessoes, auditoria,
 * senha inicial) continuam na rota e nos servicos de senha/convite.
 *
 * Todas as funcoes recebem o banco (`db` com dbGet/dbAll/dbRun) como primeiro parametro.
 * So paraReset e paraExclusao devolvem o hash da senha, porque a rota precisa dele para o historico.
 */

// Colunas que a tela de Usuarios pode alterar. Nunca: id, password, must_change_password,
// excluido_em, excluido_por, tenant_id, created_at (essas mudam so por funcoes proprias abaixo).
const COLUNAS_EDITAVEIS = ['name', 'nome', 'email', 'username', 'role', 'ativo', 'client_id'];

const COLUNAS_PUBLICAS = 'id, name, nome, email, role, client_id, ativo, created_at, must_change_password';

// Lista tolerante a banco antigo: tenta com as colunas da lixeira, depois sem elas, depois sem
// must_change_password (ensureSchema ainda nao rodou).
async function listar(db) {
    try {
        return await db.dbAll('SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password, excluido_em, excluido_por FROM usuarios');
    } catch (e0) { /* colunas da lixeira ainda nao existem */ }
    try {
        return await db.dbAll('SELECT ' + COLUNAS_PUBLICAS + ' FROM usuarios');
    } catch (e) {
        return db.dbAll('SELECT id, name, nome, email, role, client_id, ativo, created_at FROM usuarios');
    }
}

// Linha de exclusao do usuario (null se nao esta na lixeira ou se a coluna nao existe).
async function infoExclusao(db, id) {
    try {
        const r = await db.dbGet('SELECT excluido_em, excluido_por FROM usuarios WHERE id = ?', [id]);
        return r && r.excluido_em ? r : null;
    } catch (e) { return null; }
}

function resumo(db, id) {
    return db.dbGet('SELECT id, role FROM usuarios WHERE id = ?', [id]);
}

// Usuario como esta agora (nome, e-mail, perfil e cliente ligado): a edicao compara com isto para saber o que mudou.
function vinculo(db, id) {
    return db.dbGet('SELECT id, role, client_id, name, nome, email FROM usuarios WHERE id = ?', [id]);
}

// Usuarios com perfil Cliente ligados a este cliente, fora da lixeira (base da atualizacao automatica 1 para 1).
function doCliente(db, clientId) {
    return db.dbAll("SELECT id, name, nome, email, ativo FROM usuarios WHERE client_id = ? AND role = 'cliente' AND excluido_em IS NULL", [clientId]);
}

// Outro usuario (id diferente) ja usa este e-mail? Devolve a linha ou undefined.
function emailEmUso(db, email, idAtual) {
    return db.dbGet('SELECT id FROM usuarios WHERE LOWER(email) = ? AND id <> ? LIMIT 1', [email, idAtual]);
}

// Grava so as colunas pedidas (lista branca). Devolve quantas colunas gravou (0 = nao fez UPDATE).
async function atualizar(db, id, alteracoes) {
    const colunas = Object.keys(alteracoes || {});
    for (const coluna of colunas) {
        if (!COLUNAS_EDITAVEIS.includes(coluna)) throw new Error('[usuariosDados] coluna nao editavel: ' + coluna);
    }
    if (!colunas.length) return 0;
    const sets = colunas.map((coluna) => coluna + ' = ?');
    sets.push('updated_at = CURRENT_TIMESTAMP');
    await db.dbRun('UPDATE usuarios SET ' + sets.join(', ') + ' WHERE id = ?', [...colunas.map((coluna) => alteracoes[coluna]), id]);
    return colunas.length;
}

// Dados para resetar a senha (traz o hash atual para o historico).
function paraReset(db, id) {
    return db.dbGet('SELECT id, role, password, name, nome, email FROM usuarios WHERE id = ?', [id]);
}

function definirSenhaInicial(db, id, hash) {
    return db.dbRun('UPDATE usuarios SET password = ?, must_change_password = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [hash, id]);
}

// Dados para excluir ou restaurar (mesma consulta nos dois casos).
function paraExclusao(db, id) {
    return db.dbGet('SELECT id, name, nome, email, role, password FROM usuarios WHERE id = ?', [id]);
}

// Quantos Super Admins ativos existem alem deste usuario.
async function outrosSuperAdminsAtivos(db, id) {
    const r = await db.dbGet("SELECT COUNT(*) AS n FROM usuarios WHERE role = 'superadmin' AND ativo = 1 AND id <> ?", [id]);
    return r ? Number(r.n) : 0;
}

function moverParaLixeira(db, id, por) {
    return db.dbRun('UPDATE usuarios SET ativo = 0, excluido_em = CURRENT_TIMESTAMP, excluido_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [por || null, id]);
}

// Volta a ser ativo, sai da lixeira e recebe a senha inicial com troca obrigatoria.
function restaurar(db, id, hash) {
    return db.dbRun(`UPDATE usuarios SET ativo = 1, excluido_em = NULL, excluido_por = NULL, password = ?, must_change_password = 1,
                     updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [hash, id]);
}

function publicoPorId(db, id) {
    return db.dbGet('SELECT ' + COLUNAS_PUBLICAS + ' FROM usuarios WHERE id = ?', [id]);
}

// Apaga de vez. Antes limpa o historico de senhas e o vinculo com tenants (tabelas que podem nao existir).
// Um erro 23503 (registros vinculados) sobe para a rota decidir a mensagem.
async function apagarDefinitivo(db, id) {
    for (const sql of ['DELETE FROM password_history WHERE usuario_id = ?', 'DELETE FROM tenant_users WHERE usuario_id = ?']) {
        try { await db.dbRun(sql, [id]); } catch (e) { /* tabela pode nao existir */ }
    }
    await db.dbRun('DELETE FROM usuarios WHERE id = ?', [id]);
}

module.exports = {
    COLUNAS_EDITAVEIS, listar, infoExclusao, resumo, vinculo, doCliente, emailEmUso, atualizar, paraReset, definirSenhaInicial,
    paraExclusao, outrosSuperAdminsAtivos, moverParaLixeira, restaurar, publicoPorId, apagarDefinitivo,
};
