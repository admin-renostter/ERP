'use strict';
/**
 * Acesso a dados dos clientes do CRM (Fase 4.16 do plano de melhoria continua).
 *
 * Antes, routes/crm.js escrevia este SQL dentro das rotas de /api/crm/clientes. Agora a rota so valida a
 * requisicao e chama estas funcoes; o SQL fica aqui, num lugar so, com teste. Nada de regra nova: o texto
 * das consultas e a ordem dos parametros sao os mesmos que a rota tinha.
 *
 * Todas recebem `db` (qualquer objeto com dbGet/dbAll/dbRun) como primeiro argumento, como os demais
 * servicos de dados; os testes passam um banco falso que registra o SQL e os parametros.
 */

// Colunas que a tela pode alterar (as mesmas chaves que clienteCampos() da rota devolve).
// Fica aqui para o nome da coluna nunca vir de fora: so entra no UPDATE quem esta nesta lista.
const COLUNAS_EDITAVEIS = [
    'nome', 'fantasia', 'email', 'telefone', 'celular', 'cnpj_cpf', 'status',
    'endereco', 'cidade', 'estado', 'cep', 'dados_json',
];

/** Clientes do tenant, em ordem alfabetica (limite de 5000, como a tela sempre teve). */
function listar(db, tenantId) {
    return db.dbAll('SELECT * FROM clientes WHERE tenant_id = ? ORDER BY nome ASC LIMIT 5000', [tenantId]);
}

/** Um cliente pelo id, sem olhar o tenant (usada para devolver o registro recem-gravado). */
function buscar(db, id) {
    return db.dbGet('SELECT * FROM clientes WHERE id = ?', [id]);
}

/** So o id do cliente, e apenas se for do tenant: serve para dizer 404 a quem pede cliente de outro tenant. */
function existeNoTenant(db, id, tenantId) {
    return db.dbGet('SELECT id FROM clientes WHERE id = ? AND tenant_id = ?', [id, tenantId]);
}

/** Id e nome do cliente do tenant (a exclusao grava o nome na auditoria). */
function resumoNoTenant(db, id, tenantId) {
    return db.dbGet('SELECT id, nome FROM clientes WHERE id = ? AND tenant_id = ?', [id, tenantId]);
}

/** Cria o cliente. `c` sao os campos ja validados e truncados pela rota (ver clienteCampos). */
function inserir(db, { id, c, tenantId }) {
    return db.dbRun(
        `INSERT INTO clientes (id, nome, fantasia, email, telefone, celular, cnpj, cnpj_cpf, status,
                               endereco, cidade, estado, cep, dados_json, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, c.nome, c.fantasia, c.email, c.telefone, c.celular, c.cnpj_cpf, c.cnpj_cpf, c.status || 'ativo',
         c.endereco, c.cidade, c.estado, c.cep, c.dados_json || null, tenantId]
    );
}

/**
 * Altera so as colunas informadas em `alteracoes` ({ coluna: valor }). Trocar cnpj_cpf troca tambem a
 * coluna cnpj, que guarda o mesmo valor. Devolve quantas colunas foram alteradas; 0 = nada a fazer
 * (e nenhum UPDATE e enviado). Coluna fora de COLUNAS_EDITAVEIS e erro de programacao: lanca.
 */
async function atualizar(db, id, alteracoes) {
    const sets = [];
    const params = [];
    for (const [coluna, valor] of Object.entries(alteracoes || {})) {
        if (!COLUNAS_EDITAVEIS.includes(coluna)) throw new Error(`[clientesDados] coluna nao editavel: ${coluna}`);
        sets.push(`${coluna} = ?`); params.push(valor);
        if (coluna === 'cnpj_cpf') { sets.push('cnpj = ?'); params.push(valor); }
    }
    if (!sets.length) return 0;
    const quantas = Object.keys(alteracoes).length;
    sets.push('updated_at = CURRENT_TIMESTAMP');
    await db.dbRun(`UPDATE clientes SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    return quantas;
}

/** Exclusao "suave": o cliente sai das listas, mas chamados, faturas e garantias dele continuam no banco. */
function marcarExcluido(db, id) {
    return db.dbRun("UPDATE clientes SET status = 'excluido', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [id]);
}

/** E-mail e dados_json do cliente do tenant: base da atualizacao automatica entre usuario e cliente. */
function paraSincronia(db, id, tenantId) {
    return db.dbGet('SELECT id, nome, email, dados_json FROM clientes WHERE id = ? AND tenant_id = ?', [id, tenantId]);
}

/** Cliente do tenant com este CPF/CNPJ (so os digitos contam; formatado ou nao), fora os excluidos. `digitos` ja vem limpo. */
function porDocumento(db, tenantId, digitos) {
    return db.dbGet(
        `SELECT id, nome FROM clientes
         WHERE tenant_id = ? AND COALESCE(status, 'ativo') <> 'excluido'
           AND REGEXP_REPLACE(COALESCE(cnpj_cpf, ''), '[^0-9]', '', 'g') = ? LIMIT 1`,
        [tenantId, digitos]
    );
}

/**
 * Nome, endereco e contatos do cliente, para a IA montar o contexto de um chamado (Fase 4.31). Sem filtro de tenant:
 * quem chama ja confirmou que o chamado e do tenant e so pede o cliente que ele aponta.
 */
function contatoParaIA(db, id) {
    return db.dbGet('SELECT nome, fantasia, endereco, cidade, telefone, celular, email FROM clientes WHERE id = ?', [id]);
}

/* ---------- leitura que o "Pergunte ao ERP" faz nos clientes (Fase 4.31, fatia 3a) ---------- */

const { like, SEM_ACENTO_SQL } = require('../sqlBusca');

/**
 * Ate 5 clientes do tenant cujo nome ou fantasia contem o texto (sem acento, sem diferenciar maiusculas).
 * Com `tecnicoId` (mesmo nulo), so os clientes em que aquele tecnico tem ou teve chamado atribuido.
 */
function porNomeParaPergunta(db, tenant, termo, { tecnicoId } = {}) {
    const params = [tenant, tenant, like(termo), like(termo)];
    let meu = '';
    if (tecnicoId !== undefined) { meu = ' AND EXISTS (SELECT 1 FROM chamados x WHERE x.cliente_id = clientes.id AND x.tecnico_id = ?)'; params.push(tecnicoId); }
    return db.dbAll(
        `SELECT id, nome FROM clientes WHERE COALESCE(tenant_id, ?) = ?
         AND (${SEM_ACENTO_SQL('nome')} LIKE ? OR ${SEM_ACENTO_SQL('fantasia')} LIKE ?)${meu} ORDER BY nome LIMIT 5`,
        params,
    );
}

/** Nome e fantasia dos clientes do tenant (ate 5000), para achar nomes citados num texto livre. */
function nomesParaBusca(db, tenant) {
    return db.dbAll(`SELECT nome, fantasia FROM clientes WHERE COALESCE(tenant_id, ?) = ? LIMIT 5000`, [tenant, tenant]);
}

module.exports = { COLUNAS_EDITAVEIS, listar, buscar, existeNoTenant, resumoNoTenant, inserir, atualizar, marcarExcluido, paraSincronia, porDocumento, contatoParaIA, porNomeParaPergunta, nomesParaBusca };
