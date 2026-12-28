'use strict';
/**
 * Acesso a dados das vagas do RH (Fase 4, area rh, PR 4.3 do plano de melhoria continua).
 *
 * Antes, routes/rh.js escrevia o SQL de rh_vagas dentro de cada rota. Aqui ficam as consultas e gravacoes das vagas,
 * recebendo o banco como argumento (o servidor passa db/provedor; os testes passam um banco falso). A rota decide
 * quem pode ver ou mudar (services/rh/permissoes.js e services/rh/vagas.js), audita e avisa o site; este arquivo so fala com o banco.
 * O texto do SQL e a ordem dos parametros sao os mesmos de antes.
 */

const SQL_VAGA = `SELECT v.*, COALESCE(g.name, g.nome) AS gestor_nome
                  FROM rh_vagas v LEFT JOIN usuarios g ON g.id = v.gestor_id`;

// Usuario que pertence a empresa (tenant) informada; no tenant padrao tambem vale quem nao tem vinculo nenhum.
const SQL_DA_EMPRESA = `(EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.usuario_id = u.id AND tu.tenant_id = ? AND COALESCE(tu.ativo, 1) = 1)
    OR (? = 'tnt_default' AND NOT EXISTS (SELECT 1 FROM tenant_users t2 WHERE t2.usuario_id = u.id)))`;

// Campos que a duplicacao copia da vaga original (o resto nasce de novo: id, situacao, datas, origem do site).
const CAMPOS_DUPLICADOS = ['titulo', 'descricao', 'requisitos', 'beneficios', 'area', 'local', 'modalidade', 'tipo_contrato', 'salario_tipo', 'salario_valor', 'quantidade', 'gestor_id'];

/** Vaga da empresa pelo id (com o nome do gestor), ou undefined. Quem pode ver e decidido pela rota. */
function buscarVaga(db, { id, tenantId }) {
    return db.dbGet(`${SQL_VAGA} WHERE v.id = ? AND v.tenant_id = ?`, [id, tenantId]);
}

/** Vagas da empresa, mais novas primeiro (ate 500). `gestorId` e `situacao` sao filtros opcionais ja validados pela rota. */
function listarVagas(db, { tenantId, gestorId, situacao }) {
    const where = ['v.tenant_id = ?'];
    const params = [tenantId];
    // null ou undefined = sem filtro; qualquer outro valor (inclusive '') filtra, para quem nao tem id nao ver todas as vagas
    if (gestorId !== null && gestorId !== undefined) { where.push('v.gestor_id = ?'); params.push(gestorId); }
    if (situacao) { where.push('v.situacao = ?'); params.push(situacao); }
    return db.dbAll(`${SQL_VAGA} WHERE ${where.join(' AND ')} ORDER BY v.created_at DESC LIMIT 500`, params);
}

/** Quantas candidaturas ha por etapa em cada vaga: { vagaId: { etapa: n } }. */
async function contagensPorVaga(db, ids) {
    if (!ids.length) return {};
    const marcas = ids.map(() => '?').join(',');
    const rows = await db.dbAll(`SELECT vaga_id, etapa, COUNT(*) AS n FROM rh_candidaturas WHERE vaga_id IN (${marcas}) GROUP BY vaga_id, etapa`, ids);
    const out = {};
    for (const r of rows) { (out[r.vaga_id] = out[r.vaga_id] || {})[r.etapa] = Number(r.n); }
    return out;
}

/** O usuario existe e e desta empresa? Devolve { id } ou undefined (gestor da vaga, entrevistador). */
function usuarioDaEmpresa(db, id, tenantId) {
    return db.dbGet(`SELECT u.id FROM usuarios u WHERE u.id = ? AND ${SQL_DA_EMPRESA}`, [id, tenantId, tenantId]);
}

/** Cria a vaga como rascunho. `campos` ja vem validado (services/rh/vagas.js); as colunas saem das chaves dele. */
function inserirVaga(db, { id, tenantId, criadaPor, campos }) {
    const cols = Object.keys(campos);
    return db.dbRun(
        `INSERT INTO rh_vagas (id, tenant_id, criada_por, situacao, ${cols.join(', ')}) VALUES (?, ?, ?, 'rascunho', ${cols.map(() => '?').join(', ')})`,
        [id, tenantId, criadaPor, ...cols.map((k) => campos[k])]
    );
}

/** Grava os campos editados da vaga. Nao faz nada se `campos` estiver vazio. */
async function atualizarVaga(db, { id, tenantId, campos }) {
    const cols = Object.keys(campos);
    if (!cols.length) return null;
    return db.dbRun(`UPDATE rh_vagas SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ?`,
        [...cols.map((k) => campos[k]), id, tenantId]);
}

/**
 * Muda a situacao da vaga so se ela ainda estiver em `de` ("WHERE situacao = ?" impede que duas acoes simultaneas
 * passem pela mesma transicao). Devolve o resultado do banco: `changes` 0 quer dizer que a vaga mudou antes.
 */
function mudarSituacao(db, { id, tenantId, de, para, campos }) {
    const cols = Object.keys(campos);
    return db.dbRun(
        `UPDATE rh_vagas SET situacao = ?${cols.map((k) => `, ${k} = ?`).join('')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND tenant_id = ? AND situacao = ?`,
        [para, ...cols.map((k) => campos[k]), id, tenantId, de]
    );
}

/** Cria um rascunho novo com os campos copiados de `origem` (a linha da vaga original). */
function duplicarVaga(db, { novoId, tenantId, criadaPor, origem }) {
    return db.dbRun(
        `INSERT INTO rh_vagas (id, tenant_id, criada_por, situacao, ${CAMPOS_DUPLICADOS.join(', ')}) VALUES (?, ?, ?, 'rascunho', ${CAMPOS_DUPLICADOS.map(() => '?').join(', ')})`,
        [novoId, tenantId, criadaPor, ...CAMPOS_DUPLICADOS.map((k) => origem[k])]
    );
}

/**
 * Exclusao definitiva: apaga os registros de arquivo dos curriculos da vaga e a vaga (candidaturas e eventos vao junto, CASCADE).
 * Devolve { candidaturas: [ids], arquivos: [{ id, caminho }] }; apagar os arquivos do disco fica com quem chamou.
 */
async function excluirVaga(db, { id, tenantId }) {
    const cdts = await db.dbAll(`SELECT id FROM rh_candidaturas WHERE vaga_id = ? AND tenant_id = ?`, [id, tenantId]);
    const ids = cdts.map((c) => c.id);
    let arquivos = [];
    if (ids.length) {
        const marcas = ids.map(() => '?').join(',');
        arquivos = await db.dbAll(`SELECT id, caminho FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id IN (${marcas})`, ids);
        await db.dbRun(`DELETE FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id IN (${marcas})`, ids);
    }
    await db.dbRun(`DELETE FROM rh_vagas WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
    return { candidaturas: ids, arquivos };
}

module.exports = {
    SQL_VAGA, CAMPOS_DUPLICADOS,
    buscarVaga, listarVagas, contagensPorVaga, usuarioDaEmpresa, inserirVaga, atualizarVaga, mudarSituacao, duplicarVaga, excluirVaga,
};
