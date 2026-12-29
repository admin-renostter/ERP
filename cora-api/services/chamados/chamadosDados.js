'use strict';
/**
 * Acesso a dados dos chamados do CRM (Fase 4.17 do plano de melhoria continua).
 *
 * Antes, routes/crm.js escrevia este SQL dentro das rotas de /api/crm/chamados. Agora a rota valida a requisicao,
 * decide a regra (garantia, evento de resolvido, aviso ao tecnico) e chama estas funcoes; o SQL fica aqui, num
 * lugar so, com teste. O texto das consultas e a ordem dos parametros sao os mesmos que a rota tinha.
 *
 * A regra de garantia e a publicacao de chamado.resolvido continuam em services/chamados/ciclo.js.
 * Todas as funcoes recebem `db` (dbGet/dbAll/dbRun) como primeiro argumento; os testes passam um banco falso.
 */

// Colunas que a rota pode alterar: os campos da tela (mesmas chaves de chamadoCampos() da rota) mais as tres que a
// rota preenche sozinha na primeira vez que o chamado vira Resolvido (inicio da garantia). O nome da coluna nunca
// vem de fora: so entra no UPDATE quem esta nesta lista.
const COLUNAS_EDITAVEIS = [
    'numero', 'cliente_id', 'tecnico_id', 'titulo', 'descricao', 'categoria', 'prioridade', 'status', 'dados_json',
    'data_conclusao', 'data_garantia_fim', 'dias_garantia',
];

/** Chamados do tenant que nao foram excluidos, do mais novo para o mais antigo (limite de 2000, como a tela sempre teve). */
function listarDoTenant(db, tenantId) {
    return db.dbAll(
        'SELECT * FROM chamados WHERE tenant_id = ? AND COALESCE(deleted, 0) = 0 ORDER BY data_abertura DESC LIMIT 2000',
        [tenantId]
    );
}

/** Um chamado pelo id, sem olhar o tenant (usada para devolver o registro recem-gravado). */
function buscar(db, id) {
    return db.dbGet('SELECT * FROM chamados WHERE id = ?', [id]);
}

/** O chamado inteiro, e apenas se for do tenant: serve para dizer 404 a quem pede chamado de outro tenant. */
function doTenant(db, id, tenantId) {
    return db.dbGet('SELECT * FROM chamados WHERE id = ? AND tenant_id = ?', [id, tenantId]);
}

/** Id e titulo do chamado do tenant (a exclusao grava o titulo na auditoria). */
function resumoNoTenant(db, id, tenantId) {
    return db.dbGet('SELECT id, titulo FROM chamados WHERE id = ? AND tenant_id = ?', [id, tenantId]);
}

/** Cria o chamado. `c` sao os campos ja validados e truncados pela rota (ver chamadoCampos). */
function inserir(db, { id, c, tenantId }) {
    return db.dbRun(
        `INSERT INTO chamados (id, numero, cliente_id, tecnico_id, titulo, descricao, categoria, prioridade, status, dados_json, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, c.numero, c.cliente_id, c.tecnico_id || null, c.titulo, c.descricao || '',
         c.categoria || 'Manutenção Corretiva', c.prioridade || 'Média', c.status || 'Aberto', c.dados_json || null, tenantId]
    );
}

/**
 * Altera so as colunas informadas em `alteracoes` ({ coluna: valor }), na ordem em que vieram. Devolve quantas
 * colunas foram alteradas; 0 = nada a fazer (e nenhum UPDATE e enviado). Coluna fora de COLUNAS_EDITAVEIS e erro
 * de programacao: lanca.
 */
async function atualizar(db, id, alteracoes) {
    const colunas = Object.keys(alteracoes || {});
    for (const coluna of colunas) {
        if (!COLUNAS_EDITAVEIS.includes(coluna)) throw new Error(`[chamadosDados] coluna nao editavel: ${coluna}`);
    }
    if (!colunas.length) return 0;
    const sets = colunas.map((coluna) => `${coluna} = ?`);
    sets.push('updated_at = CURRENT_TIMESTAMP');
    await db.dbRun(`UPDATE chamados SET ${sets.join(', ')} WHERE id = ?`, [...colunas.map((coluna) => alteracoes[coluna]), id]);
    return colunas.length;
}

/** Exclusao "suave" (deleted = 1), a mesma marca que o app mobile ja respeita. */
function marcarExcluido(db, id) {
    return db.dbRun('UPDATE chamados SET deleted = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
}

/**
 * O chamado com as colunas que a IA le (Fase 4.31), so se for do tenant e nao estiver excluido.
 * `COALESCE(tenant_id, ?)` mantem o criterio de sempre: chamado sem tenant conta como do tenant padrao.
 */
function paraIA(db, id, tenant) {
    return db.dbGet(
        `SELECT id, numero, cliente_id, titulo, descricao, categoria, prioridade, status, data_abertura, observacoes_garantia, dados_json
         FROM chamados WHERE id = ? AND COALESCE(tenant_id, ?) = ? AND COALESCE(deleted, 0) = 0`, [id, tenant, tenant],
    );
}

/** Quantos chamados do cliente ainda estao em aberto (nao excluidos, nao resolvidos, fechados nem cancelados). */
function abertosDoCliente(db, clienteId) {
    return db.dbGet(
        `SELECT COUNT(*) AS n FROM chamados WHERE cliente_id = ? AND COALESCE(deleted, 0) = 0 AND status NOT IN ('Resolvido', 'Fechado', 'Cancelado')`,
        [clienteId],
    );
}

module.exports = { COLUNAS_EDITAVEIS, listarDoTenant, buscar, doTenant, resumoNoTenant, inserir, atualizar, marcarExcluido, paraIA, abertosDoCliente };
