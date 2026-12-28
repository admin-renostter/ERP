'use strict';
/**
 * Acesso a dados dos colaboradores e dos documentos deles (Fase 4, area rh, PR 4.4 do plano de melhoria continua).
 *
 * Antes, routes/rh.js escrevia o SQL de rh_colaboradores e de rh_arquivos (dono 'colaborador') dentro de cada rota.
 * Aqui ficam as consultas e gravacoes, recebendo o banco como argumento (o servidor passa db/provedor; os testes passam
 * um banco falso). A rota decide quem pode ver ou mudar, valida, audita e conversa com os outros servicos; este arquivo so fala
 * com o banco. O texto do SQL e a ordem dos parametros sao os mesmos de antes.
 */

const SQL_COLAB = `SELECT c.*, COALESCE(g.name, g.nome) AS gestor_nome, COALESCE(u.ativo, 1) AS usuario_ativo
                   FROM rh_colaboradores c LEFT JOIN usuarios g ON g.id = c.gestor_id LEFT JOIN usuarios u ON u.id = c.usuario_id`;

// Colunas dos documentos que a tela mostra (nunca o caminho no disco).
const COLS_ARQ = 'id, categoria, nome_original, mime, tamanho, enviado_por, created_at';

// Contrato ainda nao encerrado do colaborador: o mais novo vale.
const SITUACOES_CONTRATO_EM_ANDAMENTO = `'rascunho', 'aguardando_aprovacao', 'enviando', 'enviado'`;

/** Colaborador da empresa pelo id (com gestor e situacao do acesso), ou undefined. Quem pode ver e decidido pela rota. */
function buscarColaborador(db, { id, tenantId }) {
    return db.dbGet(`${SQL_COLAB} WHERE c.id = ? AND c.tenant_id = ?`, [id, tenantId]);
}

/**
 * Colaboradores da empresa por nome (ate 1000). Filtros opcionais ja validados pela rota:
 * `gestorId` (so os do gestor), `situacao` e `busca` (texto minusculo, procurado em nome, cargo e area).
 */
function listarColaboradores(db, { tenantId, gestorId, situacao, busca }) {
    const where = ['c.tenant_id = ?'];
    const params = [tenantId];
    // null ou undefined = sem filtro; qualquer outro valor (inclusive '') filtra, para quem nao tem id nao ver todos
    if (gestorId !== null && gestorId !== undefined) { where.push('c.gestor_id = ?'); params.push(gestorId); }
    if (situacao) { where.push('c.situacao = ?'); params.push(situacao); }
    if (busca) { where.push(`LOWER(c.nome || ' ' || COALESCE(c.cargo, '') || ' ' || COALESCE(c.area, '')) LIKE ?`); params.push('%' + busca + '%'); }
    return db.dbAll(`${SQL_COLAB} WHERE ${where.join(' AND ')} ORDER BY c.nome LIMIT 1000`, params);
}

/** Documentos do colaborador que ainda nao foram removidos, do mais novo para o mais antigo. */
function arquivosDoColaborador(db, colaboradorId) {
    return db.dbAll(`SELECT ${COLS_ARQ} FROM rh_arquivos WHERE dono_tipo = 'colaborador' AND dono_id = ?
        AND removido_em IS NULL ORDER BY created_at DESC`, [colaboradorId]);
}

/** Ultimas 20 vezes em que alguem abriu um destes documentos (trilha de auditoria). Sem ids, nao consulta. */
async function ultimosAcessosAosArquivos(db, ids) {
    if (!ids.length) return [];
    return db.dbAll(
        `SELECT l.user_name, l.created_at, l.ip_address, a.nome_original FROM logs_auditoria l JOIN rh_arquivos a ON a.id = l.entidade_id
             WHERE l.acao = 'RH_ARQUIVO_ABERTO' AND l.entidade_id IN (${ids.map(() => '?').join(',')}) ORDER BY l.created_at DESC LIMIT 20`, ids);
}

/** O usuario existe? Devolve { id } ou undefined (gestor do colaborador). */
function usuarioPorId(db, id) {
    return db.dbGet(`SELECT id FROM usuarios WHERE id = ?`, [id]);
}

/** Perfil (role) do usuario do ERP, ou undefined. */
function perfilDoUsuario(db, id) {
    return db.dbGet(`SELECT role FROM usuarios WHERE id = ?`, [id]);
}

/** Contrato mais novo do colaborador que ainda nao terminou (rascunho ate enviado), ou undefined. */
function contratoEmAndamento(db, colaboradorId) {
    return db.dbGet(`SELECT * FROM rh_contratos WHERE colaborador_id = ? AND situacao IN (${SITUACOES_CONTRATO_EM_ANDAMENTO})
        ORDER BY created_at DESC LIMIT 1`, [colaboradorId]);
}

/** Grava os campos editados do colaborador (as colunas saem das chaves de `campos`, ja validado). */
function atualizarColaborador(db, { id, campos }) {
    const cols = Object.keys(campos);
    return db.dbRun(`UPDATE rh_colaboradores SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [...cols.map((k) => campos[k]), id]);
}

/** Guarda o texto das pendencias do contrato (dado que mudou depois da assinatura). */
function gravarPendenciasDoContrato(db, { id, pendencias }) {
    return db.dbRun(`UPDATE rh_colaboradores SET contrato_pendencias = ? WHERE id = ?`, [pendencias, id]);
}

/** Muda a situacao do colaborador (ativo, afastado ou ferias; a rota valida). */
function mudarSituacaoDoColaborador(db, { id, para }) {
    return db.dbRun(`UPDATE rh_colaboradores SET situacao = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [para, id]);
}

/** Desativa o acesso do usuario ao ERP (primeiro passo do desligamento). */
function desativarUsuario(db, usuarioId) {
    return db.dbRun(`UPDATE usuarios SET ativo = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [usuarioId]);
}

/** Marca a ficha como desligada, com a data e o motivo. */
function registrarDesligamento(db, { id, data, motivo }) {
    return db.dbRun(`UPDATE rh_colaboradores SET situacao = 'desligado', desligamento = ?, motivo_desligamento = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [data, motivo, id]);
}

/** Documento da empresa que ainda nao foi removido (para remover: dono e caminho), ou undefined. */
function buscarArquivoDaEmpresa(db, { id, tenantId }) {
    return db.dbGet(`SELECT id, dono_tipo, dono_id, caminho, categoria FROM rh_arquivos WHERE id = ? AND tenant_id = ? AND removido_em IS NULL`,
        [id, tenantId]);
}

/** Dados publicos de um documento (sem o caminho no disco), ou undefined. */
function arquivoPublico(db, id) {
    return db.dbGet(`SELECT ${COLS_ARQ} FROM rh_arquivos WHERE id = ?`, [id]);
}

/** Tira o documento da ficha; o arquivo fica guardado pelo prazo legal (o descarte e da rotina de retencao). */
function marcarArquivoRemovido(db, id) {
    return db.dbRun(`UPDATE rh_arquivos SET removido_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [id]);
}

module.exports = {
    SQL_COLAB, COLS_ARQ,
    buscarColaborador, listarColaboradores, arquivosDoColaborador, ultimosAcessosAosArquivos, usuarioPorId, perfilDoUsuario,
    contratoEmAndamento, atualizarColaborador, gravarPendenciasDoContrato, mudarSituacaoDoColaborador, desativarUsuario,
    registrarDesligamento, buscarArquivoDaEmpresa, arquivoPublico, marcarArquivoRemovido,
};
