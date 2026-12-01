/**
 * Onda 1 — dados que só existiam no navegador (localStorage) passam a morar no banco.
 *
 * Tabela erp_colecoes (uma linha por registro): tenant_id, colecao, id, dados (JSONB),
 * quem criou/alterou e quando, exclusão lógica (excluido_em). As telas continuam usando
 * o objeto `db` do navegador; o js/db-remote.js carrega daqui e envia cada gravação.
 *
 * Cada coleção tem regras de quem lê, quem grava e quem exclui. A trilha de auditoria
 * (auditlog) só recebe inclusões — ninguém altera nem apaga pelo navegador.
 */
const STAFF = ['superadmin', 'admin', 'financeiro', 'tech'];
const GESTAO = ['superadmin', 'admin', 'financeiro'];
const ADMIN = ['superadmin', 'admin'];

// limite: quantos registros mais recentes vão para o navegador
const COLECOES = {
    inventory:            { rotulo: 'produto do estoque', ler: STAFF, gravar: STAFF, excluir: GESTAO },
    stock_movements:      { rotulo: 'movimentação de estoque', ler: STAFF, gravar: STAFF, excluir: ADMIN, limite: 20000 },
    suppliers:            { rotulo: 'fornecedor', ler: STAFF, gravar: GESTAO, excluir: GESTAO },
    inventory_categories: { rotulo: 'categoria de estoque', ler: STAFF, gravar: GESTAO, excluir: GESTAO },
    product_history:      { rotulo: 'histórico do produto', ler: STAFF, gravar: STAFF, excluir: ADMIN, limite: 5000 },
    import_history:       { rotulo: 'histórico de importação', ler: GESTAO, gravar: GESTAO, excluir: ADMIN, limite: 500 },
    import_logs:          { rotulo: 'registro de importação', ler: GESTAO, gravar: GESTAO, excluir: ADMIN, limite: 500 },
    transfers:            { rotulo: 'transferência de chamado', ler: STAFF, gravar: STAFF, excluir: ADMIN, limite: 5000 },
    history:              { rotulo: 'histórico do chamado', ler: STAFF, gravar: STAFF, excluir: ADMIN, limite: 10000 },
    csat:                 { rotulo: 'avaliação', ler: STAFF, gravar: STAFF, excluir: ADMIN },
    documents:            { rotulo: 'documento', ler: STAFF, gravar: GESTAO, excluir: GESTAO },
    knowledge_base:       { rotulo: 'artigo da base de conhecimento', ler: STAFF, gravar: STAFF, excluir: GESTAO },
    notifications:        { rotulo: 'notificação', ler: STAFF, gravar: STAFF, excluir: STAFF, limite: 2000 },
    auditlog:             { rotulo: 'registro de auditoria', ler: ADMIN, gravar: STAFF, excluir: [], soInclusao: true, limite: 5000 },
    proposals:            { rotulo: 'proposta', ler: STAFF, gravar: STAFF, excluir: GESTAO },
};

// ids dos dados de demonstração do js/storage.js (ex.: inv1, sm12, sup3, fcat2): nunca importados
const ID_DEMO = /^[a-z]{1,5}\d{1,3}$/;

function erro(status, msg) { return Object.assign(new Error(msg), { status }); }
function regra(colecao) {
    const r = COLECOES[colecao];
    if (!r) throw erro(404, `Coleção desconhecida: ${colecao}`);
    return r;
}
function papelDe(u) { return u && (u.role === 'tecnico' ? 'tech' : u.role); }
function pode(colecao, acao, usuario) { return regra(colecao)[acao].includes(papelDe(usuario)); }
function exigir(colecao, acao, usuario) {
    if (!pode(colecao, acao, usuario)) {
        const verbo = { ler: 'ver', gravar: 'alterar', excluir: 'excluir' }[acao];
        throw erro(403, `Seu perfil não pode ${verbo} ${regra(colecao).rotulo}.`);
    }
}

function limparRegistro(r) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw erro(400, 'Registro inválido.');
    const id = String(r.id || '').trim();
    if (!id || id.length > 80) throw erro(400, 'Registro sem id válido.');
    return { id, dados: r };
}

function dadosDe(v) { return typeof v === 'string' ? JSON.parse(v) : v; }

/** Carrega várias coleções de uma vez (só as que o perfil pode ver). */
async function carregar(db, tenant, usuario, nomes) {
    const lista = (nomes && nomes.length ? nomes : Object.keys(COLECOES)).filter(n => COLECOES[n]);
    const out = {};
    for (const nome of lista) {
        if (!pode(nome, 'ler', usuario)) continue;
        const lim = COLECOES[nome].limite || 20000;
        const rows = await db.dbAll(
            `SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = ? AND excluido_em IS NULL
             ORDER BY atualizado_em DESC LIMIT ${Number(lim)}`, [tenant, nome]);
        // a tela espera a ordem de inclusão (mais antigos primeiro)
        out[nome] = rows.map(r => dadosDe(r.dados)).reverse();
    }
    return out;
}

/**
 * Grava a diferença enviada pelo navegador: upserts (registros completos) e exclusões.
 * Em PostgreSQL tudo vai em dois comandos (inclusão/alteração em lote atômico).
 */
async function gravarLote(db, tenant, usuario, colecao, { upserts = [], deletes = [] } = {}) {
    const r = regra(colecao);
    if (!Array.isArray(upserts) || !Array.isArray(deletes)) throw erro(400, 'Lote inválido.');
    if (upserts.length + deletes.length > 5000) throw erro(413, 'Lote grande demais (máximo 5.000 registros).');
    const quem = (usuario && (usuario.userName || usuario.userId)) || 'desconhecido';
    let gravados = 0, excluidos = 0;

    if (upserts.length) {
        exigir(colecao, 'gravar', usuario);
        const regs = upserts.map(limparRegistro);
        if (r.soInclusao) {
            const ids = regs.map(x => x.id);
            const ja = await db.dbAll(
                `SELECT id FROM erp_colecoes WHERE tenant_id = ? AND colecao = ? AND id = ANY(?::text[])`, [tenant, colecao, ids]);
            if (ja.length) throw erro(403, `${r.rotulo[0].toUpperCase()}${r.rotulo.slice(1)} não pode ser alterado.`);
        }
        const res = await db.dbRun(
            `INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por, criado_em, atualizado_em)
             SELECT ?, ?, e->>'id', e, ?, ?, NOW(), NOW() FROM jsonb_array_elements(?::jsonb) AS e
             ON CONFLICT (tenant_id, colecao, id) DO UPDATE
               SET dados = EXCLUDED.dados, atualizado_por = EXCLUDED.atualizado_por, atualizado_em = NOW(), excluido_em = NULL`,
            [tenant, colecao, quem, quem, JSON.stringify(regs.map(x => ({ ...x.dados, id: x.id })))]);
        gravados = res && res.changes || regs.length;
    }
    if (deletes.length) {
        if (r.soInclusao) throw erro(403, `${r.rotulo[0].toUpperCase()}${r.rotulo.slice(1)} não pode ser excluído.`);
        exigir(colecao, 'excluir', usuario);
        const ids = deletes.map(x => String(x)).filter(Boolean);
        const res = await db.dbRun(
            `UPDATE erp_colecoes SET excluido_em = NOW(), atualizado_por = ? WHERE tenant_id = ? AND colecao = ? AND id = ANY(?::text[]) AND excluido_em IS NULL`,
            [quem, tenant, colecao, ids]);
        excluidos = res && res.changes || 0;
    }
    return { gravados, excluidos };
}

/**
 * Importa os dados que estavam só neste navegador (feito uma vez, automaticamente, pelo
 * js/db-remote.js). Não sobrescreve o que já existe no banco, ignora os registros de
 * demonstração e só aceita coleções que o perfil pode gravar.
 */
async function importar(db, tenant, usuario, colecoes = {}) {
    const quem = (usuario && (usuario.userName || usuario.userId)) || 'importação';
    const resumo = {};
    for (const [nome, lista] of Object.entries(colecoes || {})) {
        if (!COLECOES[nome] || !Array.isArray(lista)) continue;
        if (!pode(nome, 'gravar', usuario)) { resumo[nome] = { enviados: lista.length, importados: 0, sem_permissao: true }; continue; }
        const regs = [];
        let demo = 0;
        for (const item of lista) {
            let x; try { x = limparRegistro(item); } catch (_) { continue; }
            if (ID_DEMO.test(x.id)) { demo++; continue; }
            regs.push({ ...x.dados, id: x.id });
        }
        let novos = 0;
        if (regs.length) {
            const res = await db.dbRun(
                `INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por, criado_em, atualizado_em)
                 SELECT ?, ?, e->>'id', e, ?, ?, NOW(), NOW() FROM jsonb_array_elements(?::jsonb) AS e
                 ON CONFLICT (tenant_id, colecao, id) DO NOTHING`,
                [tenant, nome, quem, quem, JSON.stringify(regs)]);
            novos = res && res.changes || 0;
        }
        resumo[nome] = { enviados: lista.length, importados: novos, ja_existiam: regs.length - novos, demonstracao: demo };
    }
    return resumo;
}

/** Quantidade por coleção (para a tela de importação e para métricas). */
async function contagem(db, tenant) {
    const rows = await db.dbAll(
        `SELECT colecao, COUNT(*) AS n FROM erp_colecoes WHERE tenant_id = ? AND excluido_em IS NULL GROUP BY colecao`, [tenant]);
    const out = {};
    Object.keys(COLECOES).forEach(k => { out[k] = 0; });
    rows.forEach(r => { out[r.colecao] = Number(r.n); });
    return out;
}

module.exports = { COLECOES, ID_DEMO, carregar, gravarLote, importar, contagem, pode };
