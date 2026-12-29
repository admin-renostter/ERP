'use strict';
/**
 * Acesso a dados da rota principal de contratos (Fase 4, PR 4.15).
 * O SQL saiu de routes/contratos.js sem mudar o texto.
 *
 * `db` traz dois tipos de acesso, e a diferenca importa:
 *  - as variantes por empresa (dbGetTenant, dbAllTenant), que filtram pela empresa da requisicao;
 *  - o dbGet e o dbRun puros, usados em dois casos de proposito:
 *    1) a numeracao (ultimoNumeroDoAno): o `id` do contrato e chave primaria GLOBAL, nao composta com a
 *       empresa. Se o contador fosse por empresa, duas empresas gerariam o mesmo proximo numero
 *       (ambas CT-2026-0001) e o segundo INSERT quebraria por violacao da chave. O contador e global;
 *       o isolamento por empresa vale nas demais leituras e escritas.
 *    2) as atualizacoes (atualizar, cancelar): so rodam depois de uma leitura por dbGetTenant que ja
 *       provou que o contrato e da empresa (o id e chave global, isso basta). NAO trocar por dbRunTenant:
 *       quando o SET tem placeholders proprios, dbRunTenant desalinha os parametros (o tenant_id extra
 *       entra no inicio do array, nao depois dos valores do SET), grava valor errado na coluna e a
 *       comparacao de empresa nunca bate. Ver o aviso em infra/tenantAwareDb.js.
 */

/** Campos que o PATCH aceita alterar, na ordem em que entram no UPDATE. */
const CAMPOS_EDITAVEIS = ['titulo', 'valor_mensal', 'valor_anual', 'frequencia_cobranca', 'tipo_contrato',
    'renovacao_automatica', 'qtd_equipamentos_inclusos', 'percentual_desconto',
    'sla_resposta_horas', 'sla_resolucao_horas', 'status', 'data_inicio', 'data_fim', 'observacoes'];

/**
 * Lista contratos com o cliente, com filtros opcionais e paginacao.
 * Toda coluna de filtro leva o prefixo `c.` (a tabela de contratos): a consulta faz JOIN com `clientes`,
 * que no Postgres tambem tem a coluna `status`, e sem o prefixo o banco recusa o filtro por coluna ambigua.
 */
async function listar(db, { cliente_id, status, tipo, dataInicio, dataFim, limit = 100, offset = 0 } = {}) {
    const where = [];
    const params = [];
    if (cliente_id) { where.push('c.cliente_id = ?'); params.push(cliente_id); }
    if (status) { where.push('c.status = ?'); params.push(status); }
    if (tipo) { where.push('c.tipo_contrato = ?'); params.push(tipo); }
    if (dataInicio) { where.push('c.data_inicio >= ?'); params.push(dataInicio); }
    if (dataFim) { where.push('c.data_fim <= ?'); params.push(dataFim); }
    const sql = `SELECT c.*, cl.nome as cliente_nome, cl.cnpj as cnpj_cpf, cl.email as cliente_email, cl.telefone as cliente_telefone
                 FROM contratos c
                 LEFT JOIN clientes cl ON cl.id = c.cliente_id
                 ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                 ORDER BY c.created_at DESC LIMIT ? OFFSET ?`;
    params.push(parseInt(limit), parseInt(offset));
    return db.dbAllTenant(sql, params);
}

/** Maior sequencial ja usado no prefixo (ex.: "CT-2026-"), de todas as empresas; 0 se nao houver. */
async function ultimoNumeroDoAno(db, prefixo) {
    const row = await db.dbGet(
        `SELECT MAX(CAST(SUBSTR(id, ?) AS INTEGER)) AS last_num
         FROM contratos WHERE id LIKE ?`,
        [prefixo.length + 1, `${prefixo}%`]
    );
    return row?.last_num || 0;
}

/** Situacao do contrato da empresa (para decidir se pode ativar). */
async function statusDoContrato(db, id) {
    return db.dbGetTenant('SELECT status FROM contratos WHERE id = ?', [id]);
}

/** Todos os contratos do cliente, do mais recente para o mais antigo. */
async function contratosDoCliente(db, clienteId) {
    return db.dbAllTenant(`SELECT * FROM contratos WHERE cliente_id = ? ORDER BY data_inicio DESC`, [clienteId]);
}

/** Cliente da empresa, com todos os campos. */
async function clienteDaEmpresa(db, id) {
    return db.dbGetTenant(`SELECT * FROM clientes WHERE id = ?`, [id]);
}

/** Contratos anteriores do cliente (colunas do historico), do mais recente para o mais antigo. */
async function historicoDeContratos(db, clienteId) {
    return db.dbAllTenant(
        `SELECT id, tipo_contrato, valor_mensal, valor_anual, data_inicio, data_fim, status, observacoes
         FROM contratos WHERE cliente_id = ? ORDER BY data_inicio DESC`,
        [clienteId]
    );
}

/** Quantidade e ticket medio dos chamados resolvidos ou fechados do cliente. */
async function ticketMedioDoCliente(db, clienteId) {
    return db.dbGetTenant(
        `SELECT COUNT(*) as total, AVG(valor) as ticket_medio FROM chamados WHERE cliente_id = ? AND status IN ('Resolvido', 'Fechado')`,
        [clienteId]
    );
}

/** Contrato da empresa com os dados do cliente. */
async function contratoComCliente(db, id) {
    return db.dbGetTenant(
        `SELECT c.*, cl.nome as cliente_nome, cl.cnpj as cnpj_cpf, cl.email as cliente_email
         FROM contratos c LEFT JOIN clientes cl ON cl.id = c.cliente_id
         WHERE c.id = ?`,
        [id]
    );
}

/** Id e nome do cliente da empresa (evita criar contrato para cliente de outra empresa). */
async function clienteResumo(db, id) {
    return db.dbGetTenant(`SELECT id, nome FROM clientes WHERE id = ?`, [id]);
}

/** Contrato ativo do cliente que ainda vigora na data de inicio informada (so da empresa). */
async function contratoAtivoDoCliente(db, clienteId, dataInicio) {
    return db.dbGetTenant(
        `SELECT id FROM contratos WHERE cliente_id = ? AND status = 'Ativo' AND data_fim >= ? LIMIT 1`,
        [clienteId, dataInicio]
    );
}

/** Contrato da empresa, com todos os campos. */
async function contratoDaEmpresa(db, id) {
    return db.dbGetTenant(`SELECT * FROM contratos WHERE id = ?`, [id]);
}

/** Id e situacao do contrato da empresa (para decidir se pode cancelar). */
async function idEStatusDoContrato(db, id) {
    return db.dbGetTenant(`SELECT id, status FROM contratos WHERE id = ?`, [id]);
}

/**
 * Altera so os campos permitidos que vieram no corpo. Boolean vira 0 ou 1.
 * Devolve quantos campos foram alterados (0 = nada foi gravado). Quem chama ja validou a empresa.
 */
async function atualizar(db, id, corpo) {
    const updates = [];
    const params = [];
    for (const k of CAMPOS_EDITAVEIS) {
        if (corpo[k] !== undefined) {
            updates.push(`${k} = ?`);
            params.push(typeof corpo[k] === 'boolean' ? (corpo[k] ? 1 : 0) : corpo[k]);
        }
    }
    if (updates.length === 0) return 0;
    const alterados = updates.length;
    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(id);
    await db.dbRun(`UPDATE contratos SET ${updates.join(', ')} WHERE id = ?`, params);
    return alterados;
}

/** Marca o contrato como Cancelado. Quem chama ja validou a empresa. */
async function cancelar(db, id) {
    return db.dbRun(`UPDATE contratos SET status = 'Cancelado', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [id]);
}

/* ---------- leituras e gravacoes que a IA faz no contrato (Fase 4.31) ---------- */

/** O contrato inteiro, so se for do tenant (`COALESCE(tenant_id, ?)`: sem tenant conta como o padrao). */
function paraIA(db, id, tenant) {
    return db.dbGet('SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [id, tenant, tenant]);
}

/** O contrato inteiro, so se for daquele cliente (o portal do cliente nao ve contrato de outro). */
function doCliente(db, id, clienteId) {
    return db.dbGet('SELECT * FROM contratos WHERE id = ? AND cliente_id = ?', [id, clienteId]);
}

/** Guarda o resumo em linguagem simples e limpa a aprovacao anterior: texto novo precisa ser aprovado de novo. */
function gravarResumoCliente(db, id, resumoJson) {
    return db.dbRun('UPDATE contratos SET resumo_cliente_json = ?, resumo_aprovado_em = NULL, resumo_aprovado_por = NULL WHERE id = ?', [resumoJson, id]);
}

/** Marca o resumo como aprovado por uma pessoa, na data informada. */
function aprovarResumoCliente(db, id, quando, quem) {
    return db.dbRun('UPDATE contratos SET resumo_aprovado_em = ?, resumo_aprovado_por = ? WHERE id = ?', [quando, quem, id]);
}

/* ---------- leituras que o resumo financeiro da IA faz nos contratos (Fase 4.31, fatia 2) ---------- */

/** Contratos ativos com fim entre `de` e `ate`, pelo fim, com o nome do cliente. */
function vencendoParaIA(db, tenant, de, ate) {
    return db.dbAll(
        `SELECT ct.id, ct.data_fim, ct.renovacao_automatica, ct.valor_mensal, ct.frequencia_cobranca, c.nome AS cliente
         FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id
         WHERE COALESCE(ct.tenant_id, ?) = ? AND ct.status = 'Ativo' AND ct.data_fim IS NOT NULL AND ct.data_fim BETWEEN ? AND ?
         ORDER BY ct.data_fim`,
        [tenant, tenant, de, ate],
    );
}

/** Esteira de contratos antes da assinatura: quantos em cada status e quantos enviados antes de `limiteParado`. */
function esteiraParaIA(db, tenant, limiteParado) {
    return db.dbAll(
        `SELECT status, COUNT(*) AS qtd, SUM(CASE WHEN enviado_em IS NOT NULL AND enviado_em < ? THEN 1 ELSE 0 END) AS parados
         FROM contratos WHERE COALESCE(tenant_id, ?) = ? AND status IN ('Rascunho', 'Aguardando aprovação', 'Pronto para envio', 'Enviado', 'Em assinatura')
         GROUP BY status`,
        [limiteParado, tenant, tenant],
    );
}

/* ---------- leituras que o "Pergunte ao ERP" faz nos contratos (Fase 4.31, fatia 3a) ---------- */

/** Contratos ativos com fim no periodo (ate 200); filtra por tipo e por renovacao automatica quando informados. */
function vencendoParaPergunta(db, tenant, { de, ate, tipo, renovaSozinho }) {
    const params = [tenant, tenant, de, ate];
    let extra = '';
    if (tipo) { extra += ' AND ct.tipo_contrato = ?'; params.push(tipo); }
    if (renovaSozinho !== undefined) { extra += ' AND COALESCE(ct.renovacao_automatica, 0) = ?'; params.push(renovaSozinho ? 1 : 0); }
    return db.dbAll(
        `SELECT ct.id, c.nome AS cliente, ct.tipo_contrato, ct.data_fim, ct.renovacao_automatica, ct.valor_mensal, ct.frequencia_cobranca
         FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id
         WHERE COALESCE(ct.tenant_id, ?) = ? AND ct.status = 'Ativo' AND ct.data_fim BETWEEN ? AND ?${extra} ORDER BY ct.data_fim LIMIT 200`,
        params,
    );
}

/** Contratos (ate 200), do mais recentemente alterado; filtra por situacao e por tipo quando informados. */
function porStatusParaPergunta(db, tenant, { status, tipo }) {
    const params = [tenant, tenant];
    let extra = '';
    if (status) { extra += ' AND ct.status = ?'; params.push(status); }
    if (tipo) { extra += ' AND ct.tipo_contrato = ?'; params.push(tipo); }
    return db.dbAll(
        `SELECT ct.id, c.nome AS cliente, ct.tipo_contrato, ct.status, ct.valor_mensal, ct.frequencia_cobranca, ct.data_inicio, ct.data_fim
         FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id WHERE COALESCE(ct.tenant_id, ?) = ?${extra} ORDER BY ct.updated_at DESC LIMIT 200`,
        params,
    );
}

/**
 * Receita recorrente mensal dos contratos ativos, por tipo (quantidade e MRR), do maior para o menor.
 * `sqlMensal` e o trecho SQL que converte o valor do contrato em mensal (Valor.sqlMensal()); o servico recebe o banco e
 * o trecho, nao importa nada.
 */
function mrrPorTipo(db, tenant, sqlMensal) {
    return db.dbAll(
        `SELECT tipo_contrato, COUNT(*) AS qtd, COALESCE(SUM(${sqlMensal}), 0) AS mrr
         FROM contratos WHERE COALESCE(tenant_id, ?) = ? AND status = 'Ativo' GROUP BY tipo_contrato ORDER BY mrr DESC`,
        [tenant, tenant],
    );
}

/** Ate 20 contratos do cliente que nao foram cancelados, pelo fim mais distante. */
function doClienteParaPergunta(db, clienteId) {
    return db.dbAll(
        `SELECT id, tipo_contrato, status, valor_mensal, frequencia_cobranca, data_fim FROM contratos WHERE cliente_id = ? AND status <> 'Cancelado' ORDER BY data_fim DESC LIMIT 20`,
        [clienteId],
    );
}

/**
 * Visitas preventivas dos contratos (ate 300), da mais proxima para a mais distante: so as atrasadas (agendadas ou com chamado
 * aberto e data passada) ou as previstas entre `de` e `ate`. `tecnicoId` (mesmo nulo) limita aos chamados daquele tecnico.
 */
function visitasParaPergunta(db, tenant, { soAtrasadas, hoje, de, ate, tecnicoId } = {}) {
    const params = [tenant, tenant];
    let filtro;
    if (soAtrasadas) { filtro = " AND v.status IN ('agendada', 'chamado_aberto') AND v.data_prevista < ?"; params.push(hoje); }
    else { filtro = ' AND v.data_prevista BETWEEN ? AND ?'; params.push(de, ate); }
    if (tecnicoId !== undefined) { filtro += ' AND ch.tecnico_id = ?'; params.push(tecnicoId); }
    return db.dbAll(`SELECT v.contrato_id, c.nome AS cliente, v.data_prevista, v.status, v.chamado_id, COALESCE(ch.numero, ch.id) AS chamado, COALESCE(u.name, u.nome) AS tecnico
        FROM contrato_visitas v LEFT JOIN clientes c ON c.id = v.cliente_id LEFT JOIN chamados ch ON ch.id = v.chamado_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id
        WHERE COALESCE(v.tenant_id, ?) = ? AND v.status <> 'cancelada'${filtro} ORDER BY v.data_prevista LIMIT 300`, params);
}

module.exports = {
    visitasParaPergunta,
    vencendoParaPergunta, porStatusParaPergunta, mrrPorTipo, doClienteParaPergunta,
    vencendoParaIA, esteiraParaIA,
    CAMPOS_EDITAVEIS,
    listar, ultimoNumeroDoAno, statusDoContrato, contratosDoCliente, clienteDaEmpresa,
    historicoDeContratos, ticketMedioDoCliente, contratoComCliente, clienteResumo,
    contratoAtivoDoCliente, contratoDaEmpresa, idEStatusDoContrato, atualizar, cancelar,
    paraIA, doCliente, gravarResumoCliente, aprovarResumoCliente,
};
