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

/* ---------- leituras que o "Pergunte ao ERP" faz nos chamados (Fase 4.31, fatia 3b) ---------- */

const { like, SEM_ACENTO_SQL } = require('../sqlBusca');

/**
 * Chamados nao resolvidos (ate 200), do mais antigo para o mais novo. `tecnicoId` (quando informado, mesmo nulo) limita aos
 * chamados daquele tecnico; `abertoAte` e o corte da data de abertura ("2026-11-01 23:59:59").
 */
function abertosParaPergunta(db, tenant, { tecnicoId, prioridade, categoria, abertoAte, semTecnico } = {}) {
    const params = [tenant, tenant];
    let extra = '';
    if (tecnicoId !== undefined) { extra += ' AND ch.tecnico_id = ?'; params.push(tecnicoId); }
    if (prioridade) { extra += ' AND ch.prioridade = ?'; params.push(prioridade); }
    if (categoria) { extra += ` AND ${SEM_ACENTO_SQL('ch.categoria')} LIKE ?`; params.push(like(categoria)); }
    if (abertoAte) { extra += ' AND ch.data_abertura <= ?'; params.push(abertoAte); }
    if (semTecnico) extra += ' AND ch.tecnico_id IS NULL';
    return db.dbAll(`SELECT ch.id, COALESCE(ch.numero, ch.id) AS numero, ch.titulo, c.nome AS cliente, ch.prioridade, ch.status, ch.data_abertura, u.name AS tecnico
        FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id
        WHERE COALESCE(ch.tenant_id, ?) = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status NOT IN ('Resolvido', 'Fechado', 'Cancelado')${extra}
        ORDER BY ch.data_abertura LIMIT 200`, params);
}

/** Chamados abertos do tecnico que nao tem horario marcado na agenda a partir de `desde` (ate 50, os mais urgentes primeiro). */
function semHorarioDoTecnico(db, tenant, tecnicoId, desde) {
    return db.dbAll(`SELECT ch.id AS chamado_id, COALESCE(ch.numero, ch.id) AS chamado, ch.titulo, ch.prioridade, ch.status, c.nome AS cliente
        FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id
        WHERE COALESCE(ch.tenant_id, ?) = ? AND ch.tecnico_id = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status NOT IN ('Resolvido', 'Fechado', 'Cancelado')
          AND NOT EXISTS (SELECT 1 FROM agenda_tecnico a WHERE a.chamado_id = ch.id AND a.tecnico_id = ? AND a.status IN ('agendado', 'em_andamento') AND a.fim >= ?)
        ORDER BY CASE ch.prioridade WHEN 'Crítica' THEN 0 WHEN 'Alta' THEN 1 WHEN 'Média' THEN 2 ELSE 3 END, ch.data_abertura LIMIT 50`, [tenant, tenant, tecnicoId, tecnicoId, desde]);
}

/** Chamados do cliente abertos a partir de `desde` (ate 100), do mais novo para o mais antigo. */
function historicoDoCliente(db, clienteId, desde) {
    return db.dbAll(`SELECT ch.id, COALESCE(ch.numero, ch.id) AS numero, ch.titulo, ch.categoria, ch.status, ch.data_abertura, ch.data_conclusao, COALESCE(ch.qtd_reaberturas, 0) AS reaberturas, COALESCE(u.name, u.nome) AS tecnico
        FROM chamados ch LEFT JOIN usuarios u ON u.id = ch.tecnico_id
        WHERE ch.cliente_id = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.data_abertura >= ? ORDER BY ch.data_abertura DESC LIMIT 100`, [clienteId, desde]);
}

/** Chamados resolvidos ou fechados do tecnico no periodo (ate 200), com as horas registradas na agenda. */
function concluidosDoTecnico(db, tenant, tecnicoId, de, ate) {
    return db.dbAll(`SELECT ch.id, COALESCE(ch.numero, ch.id) AS numero, ch.titulo, c.nome AS cliente, COALESCE(ch.data_conclusao, ch.sla_resolvido_em, ch.updated_at) AS concluido,
            (SELECT COALESCE(SUM(a.horas_trabalhadas), 0) FROM agenda_tecnico a WHERE a.chamado_id = ch.id AND a.tecnico_id = ?) AS horas
        FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id
        WHERE COALESCE(ch.tenant_id, ?) = ? AND ch.tecnico_id = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status IN ('Resolvido', 'Fechado')
          AND COALESCE(ch.data_conclusao, ch.sla_resolvido_em, ch.updated_at) BETWEEN ? AND ?
        ORDER BY 5 DESC LIMIT 200`, [tecnicoId, tenant, tenant, tecnicoId, de, ate]);
}

module.exports = { COLUNAS_EDITAVEIS, listarDoTenant, buscar, doTenant, resumoNoTenant, inserir, atualizar, marcarExcluido, paraIA, abertosDoCliente, abertosParaPergunta, semHorarioDoTecnico, historicoDoCliente, concluidosDoTecnico };
