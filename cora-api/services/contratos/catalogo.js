/**
 * Contratos, fase 1: catalogo editavel na tela (Contratos > Configuracoes).
 *
 *   - Tipos de contrato: SLA, valor e vigencia padrao, frequencias aceitas, modelo e forma de assinatura.
 *   - Servicos: unidade de cobranca, preco base e desconto maximo sem aprovacao.
 *   - Clausulas: blocos de texto reutilizaveis nos modelos ({{clausula.<slug>}}), com versao.
 *
 * Antes eram listas fixas em routes/contratos.js. Os valores daquelas listas viram a carga
 * inicial (garantirCatalogo), entao contratos existentes continuam com os mesmos tipos.
 * Nada e apagado: "Arquivar" so tira da lista de escolha.
 *
 * Todas as funcoes recebem `db` ({ dbRun, dbGet, dbAll }) e o tenant, para teste e isolamento.
 */
const crypto = require('crypto');

const TENANT_PADRAO = 'tnt_default';
const FREQUENCIAS = ['monthly', 'quarterly', 'semiannual', 'annual', 'unique'];
const UNIDADES = ['unidade', 'aparelho', 'btu', 'visita', 'mes', 'm2', 'hora'];
const ASSINATURAS = ['autentique', 'manual'];
const SLUG = /^[a-z0-9][a-z0-9_-]{1,59}$/;

const TIPOS_INICIAIS = [
    { slug: 'pmoc', nome: 'PMOC - Plano de Manutenção', valor_padrao: 1800, sla: [4, 24], template_slug: 'contrato-servicos' },
    { slug: 'manutencao_preventiva', nome: 'Manutenção Preventiva', valor_padrao: 1200, sla: [8, 48], template_slug: 'contrato-servicos' },
    { slug: 'manutencao_corretiva', nome: 'Manutenção Corretiva', valor_padrao: 800, sla: [4, 24], template_slug: 'contrato-servicos' },
    { slug: 'instalacao', nome: 'Instalação', valor_padrao: 3500, sla: [24, 168], template_slug: 'contrato-servicos' },
    { slug: 'emergencial', nome: 'Atendimento Emergencial 24/7', valor_padrao: 2500, sla: [1, 4], template_slug: 'contrato-servicos' },
    { slug: 'empresarial', nome: 'Empresarial Completo', valor_padrao: 5000, sla: [2, 8], template_slug: 'contrato-servicos' },
    { slug: 'higienizacao', nome: 'Higienização Trimestral', valor_padrao: 600, sla: [24, 72], template_slug: 'contrato-servicos' },
];

// Precos em branco de proposito: o catalogo nao inventa preco; a tela pede para preencher.
const SERVICOS_INICIAIS = [
    { slug: 'manutencao_preventiva', nome: 'Manutenção Preventiva', unidade: 'aparelho', periodicidade: 'mensal' },
    { slug: 'higienizacao', nome: 'Higienização', unidade: 'aparelho', periodicidade: 'trimestral' },
    { slug: 'instalacao', nome: 'Instalação de Novos Equipamentos', unidade: 'aparelho', periodicidade: 'avulso' },
    { slug: 'pmoc_relatorio', nome: 'PMOC - Relatórios Mensais', unidade: 'mes', periodicidade: 'mensal' },
    { slug: 'atendimento_emergencial', nome: 'Atendimento Emergencial 24/7', unidade: 'mes', periodicidade: 'mensal' },
    { slug: 'limpeza_filtros', nome: 'Limpeza de Filtros', unidade: 'aparelho', periodicidade: 'mensal' },
    { slug: 'substituicao_pecas', nome: 'Substituição de Peças', unidade: 'unidade', periodicidade: 'avulso' },
    { slug: 'auditoria_energetica', nome: 'Auditoria Energética', unidade: 'visita', periodicidade: 'avulso' },
];

const novoId = (p) => `${p}_${crypto.randomBytes(8).toString('hex')}`;
const tenantDe = (t) => (t && String(t).trim()) || TENANT_PADRAO;

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}

const texto = (v, max) => (v == null ? '' : String(v).trim()).slice(0, max);
function numero(v, { min = 0, max = 1e9, inteiro = false, nulo = false } = {}) {
    if (v === '' || v == null) return nulo ? null : undefined;
    const n = Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n) || n < min || n > max) return NaN;
    return inteiro ? Math.round(n) : Math.round(n * 100) / 100;
}
const bool = (v, padrao) => (v === undefined ? padrao : (v === true || v === 1 || v === '1' || v === 'true') ? 1 : 0);

function slugDe(dados, nome) {
    const base = texto(dados.slug, 60) || texto(nome, 60)
        .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!SLUG.test(base)) throw erro('SLUG_INVALIDO', 'Identificador inválido: use letras minúsculas, números, "_" ou "-" (2 a 60).');
    return base;
}

/* ---------- validacao (funcoes puras) ---------- */

function validarTipo(dados = {}) {
    const nome = texto(dados.nome, 120);
    if (!nome) throw erro('NOME_OBRIGATORIO', 'Informe o nome do tipo de contrato.');
    const v = {
        slug: slugDe(dados, nome),
        nome,
        descricao: texto(dados.descricao, 500) || null,
        template_slug: texto(dados.template_slug, 80) || null,
        valor_padrao: numero(dados.valor_padrao, { max: 1e7, nulo: true }),
        sla_resposta_horas: numero(dados.sla_resposta_horas, { min: 1, max: 720, inteiro: true }),
        sla_resolucao_horas: numero(dados.sla_resolucao_horas, { min: 1, max: 2160, inteiro: true }),
        vigencia_meses: numero(dados.vigencia_meses, { min: 1, max: 120, inteiro: true }),
        renovacao_automatica: bool(dados.renovacao_automatica, 1),
        assinatura: texto(dados.assinatura, 20) || 'autentique',
        ativo: bool(dados.ativo, 1),
        ordem: numero(dados.ordem, { min: 0, max: 9999, inteiro: true }) ?? 0,
    };
    for (const k of ['valor_padrao', 'sla_resposta_horas', 'sla_resolucao_horas', 'vigencia_meses', 'ordem']) {
        if (Number.isNaN(v[k])) throw erro('VALOR_INVALIDO', `Valor inválido em ${k.replace(/_/g, ' ')}.`);
    }
    v.sla_resposta_horas = v.sla_resposta_horas ?? 24;
    v.sla_resolucao_horas = v.sla_resolucao_horas ?? 72;
    v.vigencia_meses = v.vigencia_meses ?? 12;
    if (v.sla_resolucao_horas < v.sla_resposta_horas) throw erro('SLA_INVALIDO', 'O prazo de solução não pode ser menor que o de resposta.');
    if (!ASSINATURAS.includes(v.assinatura)) throw erro('ASSINATURA_INVALIDA', 'Assinatura deve ser "autentique" ou "manual".');
    const freq = Array.isArray(dados.frequencias) ? dados.frequencias : (dados.frequencias ? String(dados.frequencias).split(',') : FREQUENCIAS);
    const lista = [...new Set(freq.map((f) => String(f).trim()).filter(Boolean))];
    if (!lista.length || lista.some((f) => !FREQUENCIAS.includes(f))) throw erro('FREQUENCIA_INVALIDA', 'Frequência de cobrança inválida.');
    v.frequencias = JSON.stringify(lista);
    return v;
}

function validarServico(dados = {}) {
    const nome = texto(dados.nome, 120);
    if (!nome) throw erro('NOME_OBRIGATORIO', 'Informe o nome do serviço.');
    const v = {
        slug: slugDe(dados, nome),
        nome,
        descricao: texto(dados.descricao, 500) || null,
        unidade: texto(dados.unidade, 20) || 'unidade',
        preco_base: numero(dados.preco_base, { max: 1e7, nulo: true }),
        desconto_max_pct: numero(dados.desconto_max_pct, { max: 100 }),
        periodicidade: texto(dados.periodicidade, 40) || null,
        ativo: bool(dados.ativo, 1),
        ordem: numero(dados.ordem, { min: 0, max: 9999, inteiro: true }) ?? 0,
    };
    if (!UNIDADES.includes(v.unidade)) throw erro('UNIDADE_INVALIDA', `Unidade inválida. Use: ${UNIDADES.join(', ')}.`);
    for (const k of ['preco_base', 'desconto_max_pct', 'ordem']) {
        if (Number.isNaN(v[k])) throw erro('VALOR_INVALIDO', `Valor inválido em ${k.replace(/_/g, ' ')}.`);
    }
    v.desconto_max_pct = v.desconto_max_pct ?? 10;
    return v;
}

function validarClausula(dados = {}) {
    const titulo = texto(dados.titulo, 160);
    if (!titulo) throw erro('TITULO_OBRIGATORIO', 'Informe o título da cláusula.');
    const html = texto(dados.texto_html, 20000);
    if (!html) throw erro('TEXTO_OBRIGATORIO', 'Escreva o texto da cláusula.');
    if (/\{\{\s*clausula\./.test(html)) throw erro('CLAUSULA_ANINHADA', 'Uma cláusula não pode incluir outra.');
    return {
        slug: slugDe(dados, titulo),
        titulo,
        categoria: texto(dados.categoria, 40) || 'geral',
        texto_html: html,
        obrigatoria: bool(dados.obrigatoria, 0),
        ativo: bool(dados.ativo, 1),
        ordem: numero(dados.ordem, { min: 0, max: 9999, inteiro: true }) ?? 0,
    };
}

/* ---------- banco ---------- */

const TABELAS = {
    tipos: { tabela: 'contrato_tipos', prefixo: 'ctt', validar: validarTipo, ordem: 'ordem, nome' },
    servicos: { tabela: 'contrato_servicos', prefixo: 'cts', validar: validarServico, ordem: 'ordem, nome' },
    clausulas: { tabela: 'contrato_clausulas', prefixo: 'ctc', validar: validarClausula, ordem: 'ordem, titulo' },
};

function cfg(tipo) {
    const c = TABELAS[tipo];
    if (!c) throw erro('CATALOGO_INVALIDO', 'Cadastro desconhecido.', 404);
    return c;
}

function normalizarLinha(tipo, r) {
    if (!r) return r;
    const out = { ...r, ativo: !!Number(r.ativo) };
    if (tipo === 'tipos') {
        out.renovacao_automatica = !!Number(r.renovacao_automatica);
        try { out.frequencias = JSON.parse(r.frequencias || '[]'); } catch { out.frequencias = FREQUENCIAS; }
    }
    if (tipo === 'clausulas') out.obrigatoria = !!Number(r.obrigatoria);
    return out;
}

async function listar(db, tipo, tenant, { incluirArquivados = false } = {}) {
    const c = cfg(tipo);
    const rows = await db.dbAll(
        `SELECT * FROM ${c.tabela} WHERE tenant_id = ?${incluirArquivados ? '' : ' AND ativo = 1'} ORDER BY ${c.ordem}`,
        [tenantDe(tenant)],
    );
    return (rows || []).map((r) => normalizarLinha(tipo, r));
}

async function buscar(db, tipo, tenant, slug) {
    const c = cfg(tipo);
    return normalizarLinha(tipo, await db.dbGet(`SELECT * FROM ${c.tabela} WHERE tenant_id = ? AND slug = ?`, [tenantDe(tenant), slug]));
}

/** Cria (sem slug existente) ou atualiza (mesmo slug). Clausula alterada sobe de versao. */
async function salvar(db, tipo, tenant, dados, usuario = null) {
    const c = cfg(tipo);
    const v = c.validar(dados);
    const t = tenantDe(tenant);
    const atual = await db.dbGet(`SELECT * FROM ${c.tabela} WHERE tenant_id = ? AND slug = ?`, [t, v.slug]);
    const colunas = Object.keys(v).filter((k) => k !== 'slug');
    if (atual) {
        const sets = colunas.map((k) => `${k} = ?`);
        const params = colunas.map((k) => v[k]);
        if (tipo === 'clausulas' && atual.texto_html !== v.texto_html) sets.push('versao = versao + 1');
        sets.push('atualizado_por = ?', 'updated_at = CURRENT_TIMESTAMP');
        params.push(usuario, atual.id);
        await db.dbRun(`UPDATE ${c.tabela} SET ${sets.join(', ')} WHERE id = ?`, params);
    } else {
        const cols = ['id', 'tenant_id', 'slug', ...colunas, 'atualizado_por'];
        const vals = [novoId(c.prefixo), t, v.slug, ...colunas.map((k) => v[k]), usuario];
        await db.dbRun(`INSERT INTO ${c.tabela} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, vals);
    }
    return buscar(db, tipo, t, v.slug);
}

async function arquivar(db, tipo, tenant, slug, ativo = false, usuario = null) {
    const c = cfg(tipo);
    const t = tenantDe(tenant);
    const atual = await db.dbGet(`SELECT id FROM ${c.tabela} WHERE tenant_id = ? AND slug = ?`, [t, slug]);
    if (!atual) throw erro('NAO_ENCONTRADO', 'Cadastro não encontrado.', 404);
    await db.dbRun(`UPDATE ${c.tabela} SET ativo = ?, atualizado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [ativo ? 1 : 0, usuario, atual.id]);
    return buscar(db, tipo, t, slug);
}

/** Carga inicial por tenant, so quando a tabela esta vazia para ele (idempotente). */
async function garantirCatalogo(db, tenant, clausulasIniciais = []) {
    const t = tenantDe(tenant);
    const vazio = async (tabela) => !(await db.dbGet(`SELECT id FROM ${tabela} WHERE tenant_id = ? LIMIT 1`, [t]));
    if (await vazio('contrato_tipos')) {
        for (const [i, x] of TIPOS_INICIAIS.entries()) {
            await salvar(db, 'tipos', t, { ...x, sla_resposta_horas: x.sla[0], sla_resolucao_horas: x.sla[1], ordem: i }, 'sistema');
        }
    }
    if (await vazio('contrato_servicos')) {
        for (const [i, x] of SERVICOS_INICIAIS.entries()) await salvar(db, 'servicos', t, { ...x, ordem: i }, 'sistema');
    }
    if (clausulasIniciais.length && await vazio('contrato_clausulas')) {
        for (const [i, x] of clausulasIniciais.entries()) await salvar(db, 'clausulas', t, { ...x, ordem: i }, 'sistema');
    }
}

module.exports = {
    FREQUENCIAS, UNIDADES, ASSINATURAS, TIPOS_INICIAIS, SERVICOS_INICIAIS,
    validarTipo, validarServico, validarClausula,
    listar, buscar, salvar, arquivar, garantirCatalogo,
};
