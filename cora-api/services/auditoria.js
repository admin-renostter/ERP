/**
 * Auditoria do servidor — leitura e exportação da tabela `logs_auditoria`.
 *
 * A tela antiga lia só o log guardado no navegador; aqui está o registro real:
 * login, RH, contratos, assinaturas, cobranças, rotinas. Só admin/superadmin
 * chegam aqui (rota), e a própria exportação fica registrada.
 */
const POR_PAGINA_PADRAO = 50;
const POR_PAGINA_MAX = 200;
const EXPORTAR_MAX = 50000;

function data(v, fim) {
    const s = String(v || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    return fim ? `${s} 23:59:59` : `${s} 00:00:00`;
}

/** Monta o WHERE a partir dos filtros (sempre com parâmetros, nunca texto solto). */
function montarFiltro(f = {}) {
    const w = []; const p = [];
    const de = data(f.de, false); const ate = data(f.ate, true);
    if (de) { w.push('created_at >= ?'); p.push(de); }
    if (ate) { w.push('created_at <= ?'); p.push(ate); }
    if (f.usuario) { w.push('(user_id = ? OR LOWER(user_name) LIKE ?)'); p.push(String(f.usuario), `%${String(f.usuario).toLowerCase()}%`); }
    if (f.acao) { w.push('acao = ?'); p.push(String(f.acao)); }
    if (f.entidade) { w.push('entidade = ?'); p.push(String(f.entidade)); }
    if (f.busca) {
        const b = `%${String(f.busca).toLowerCase().slice(0, 80)}%`;
        w.push(`(LOWER(acao) LIKE ? OR LOWER(COALESCE(user_name,'')) LIKE ? OR LOWER(COALESCE(entidade_id,'')) LIKE ? OR LOWER(COALESCE(CAST(detalhes_json AS TEXT),'')) LIKE ?)`);
        p.push(b, b, b, b);
    }
    return { where: w.length ? `WHERE ${w.join(' AND ')}` : '', params: p };
}

// detalhes_json é JSONB no PostgreSQL: devolvido como texto para a tela e o CSV.
const COLUNAS = 'id, user_id, user_name, acao, entidade, entidade_id, CAST(detalhes_json AS TEXT) AS detalhes_json, ip_address, created_at';

async function listar(db, f = {}) {
    const pagina = Math.max(1, parseInt(f.pagina, 10) || 1);
    const porPagina = Math.min(POR_PAGINA_MAX, Math.max(1, parseInt(f.por_pagina, 10) || POR_PAGINA_PADRAO));
    const { where, params } = montarFiltro(f);
    const total = Number((await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria ${where}`, params) || {}).n) || 0;
    const itens = await db.dbAll(
        `SELECT ${COLUNAS} FROM logs_auditoria ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
        [...params, porPagina, (pagina - 1) * porPagina]);
    return { total, pagina, por_pagina: porPagina, paginas: Math.max(1, Math.ceil(total / porPagina)), itens };
}

/** Opções dos filtros: ações e entidades que existem de fato no registro. */
async function opcoes(db) {
    const acoes = await db.dbAll(`SELECT acao, COUNT(*) AS n FROM logs_auditoria GROUP BY acao ORDER BY n DESC LIMIT 300`);
    const entidades = await db.dbAll(`SELECT entidade, COUNT(*) AS n FROM logs_auditoria WHERE entidade IS NOT NULL GROUP BY entidade ORDER BY n DESC LIMIT 100`);
    return { acoes: acoes.map(a => a.acao), entidades: entidades.map(e => e.entidade) };
}

/** Célula de CSV: aspas duplicadas e proteção contra fórmula de planilha (=, +, -, @). */
function celula(v) {
    let s = v == null ? '' : (v instanceof Date ? v.toISOString() : String(v));
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
}

const CABECALHO = ['data', 'usuario', 'usuario_id', 'acao', 'entidade', 'entidade_id', 'ip', 'detalhes'];

async function exportarCsv(db, f = {}) {
    const { where, params } = montarFiltro(f);
    const linhas = await db.dbAll(
        `SELECT ${COLUNAS} FROM logs_auditoria ${where} ORDER BY created_at DESC, id DESC LIMIT ?`,
        [...params, EXPORTAR_MAX + 1]);
    const cortado = linhas.length > EXPORTAR_MAX;
    const usadas = cortado ? linhas.slice(0, EXPORTAR_MAX) : linhas;
    const corpo = usadas.map(l => [l.created_at, l.user_name, l.user_id, l.acao, l.entidade, l.entidade_id, l.ip_address, l.detalhes_json]
        .map(celula).join(','));
    return { csv: '\uFEFF' + CABECALHO.join(',') + '\n' + corpo.join('\n') + (corpo.length ? '\n' : ''), linhas: usadas.length, cortado };
}

// ---- escrita: o unico lugar que faz INSERT em logs_auditoria -------------------------------------
// Fase 1.1 do plano de melhoria continua: as copias espalhadas pelas rotas e servicos migram para
// ca, uma area por PR. Os nomes abaixo sao conferidos com o esquema real em tests/auditoriaRegistrar.test.js
// (o login ja gravou em colunas que nao existiam). A ordem dos parametros e a de sempre: user_id,
// user_name, acao, ...; testes antigos leem p[2] como a acao.
const COLUNAS_BASE = ['user_id', 'user_name', 'acao', 'entidade', 'entidade_id', 'detalhes_json', 'ip_address'];
const COLUNAS_OPCIONAIS = ['detalhes_json_full', 'created_at'];

function textoJson(v) {
    if (v === undefined || v === null) return null;
    return typeof v === 'string' ? v : JSON.stringify(v);
}

/**
 * Grava um evento no registro de auditoria.
 *
 * @param db      objeto com dbRun(sql, params) (recebido, nao importado: serviço sem dependencia do banco global)
 * @param evento  { acao (obrigatoria), usuarioId, usuarioNome, entidade, entidadeId, detalhes (objeto ou texto
 *                JSON), ip, detalhesCompleto, criadoEm }; o que faltar vai como NULL (created_at usa o padrao do banco)
 * @param opcoes  { estrito: true } repassa o erro do banco; sem isso a falha so vira aviso no log e o retorno e false,
 *                porque auditar nao pode derrubar a operacao de negocio
 * @returns       true se gravou, false se falhou em modo silencioso
 */
async function registrar(db, evento = {}, opcoes = {}) {
    if (!evento.acao) throw new TypeError('auditoria.registrar: "acao" e obrigatoria');
    const colunas = [...COLUNAS_BASE];
    const params = [
        evento.usuarioId ?? null, evento.usuarioNome ?? null, evento.acao,
        evento.entidade ?? null, evento.entidadeId ?? null, textoJson(evento.detalhes), evento.ip ?? null,
    ];
    if (evento.detalhesCompleto !== undefined) { colunas.push('detalhes_json_full'); params.push(textoJson(evento.detalhesCompleto)); }
    if (evento.criadoEm !== undefined) { colunas.push('created_at'); params.push(evento.criadoEm); }
    try {
        await db.dbRun(
            `INSERT INTO logs_auditoria (${colunas.join(', ')}) VALUES (${colunas.map(() => '?').join(', ')})`, params);
        return true;
    } catch (e) {
        if (opcoes.estrito) throw e;
        console.warn(`[auditoria] falha ao registrar "${evento.acao}": ${e.message}`);
        return false;
    }
}

module.exports = {
    listar, opcoes, exportarCsv, montarFiltro, celula, EXPORTAR_MAX,
    registrar, COLUNAS_INSERT: [...COLUNAS_BASE, ...COLUNAS_OPCIONAIS],
};
