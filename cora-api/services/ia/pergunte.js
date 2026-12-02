/**
 * IA-4 — "Pergunte ao ERP".
 *
 * A IA NUNCA escreve SQL. Ela só:
 *   1) escolhe UMA consulta deste catálogo e preenche os parâmetros (validados aqui: tipo, faixa, lista);
 *   2) depois da consulta, escreve a resposta em português a partir do resultado.
 * A tabela do resultado sempre aparece junto: é ela que vale.
 *
 * Cada consulta tem os papéis que podem usá-la (financeiro não vê chamados de técnico etc.).
 * Atalhos sem IA: as sugestões e o histórico já trazem a consulta pronta; pergunta repetida (sem datas) usa a memória.
 * A tabela sai primeiro; o texto da IA vem numa 2ª chamada (a tela não fica esperando a IA para mostrar os dados).
 */
const crypto = require('crypto');
const IA = require('./cliente');
const Valor = require('../contratos/valor');

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}
const arred = (n) => Math.round((Number(n) || 0) * 100) / 100;
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const corta = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const isoData = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function hojeSP(agora = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}
function somaDias(iso, dias) {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
}
const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);

/* ---------- parâmetros ---------- */

const P = {
    data: (desc) => ({ tipo: 'data', desc }),
    texto: (desc, max = 80) => ({ tipo: 'texto', desc, max }),
    inteiro: (desc, min, max) => ({ tipo: 'inteiro', desc, min, max }),
    numero: (desc, min, max) => ({ tipo: 'numero', desc, min, max }),
    lista: (desc, opcoes) => ({ tipo: 'lista', desc, opcoes }),
    sim: (desc) => ({ tipo: 'sim', desc }),
};

function validarParametros(def, entrada = {}) {
    const out = {};
    for (const [nome, p] of Object.entries(def)) {
        const v = entrada[nome];
        if (v === undefined || v === null || v === '') continue;
        if (p.tipo === 'data') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || isNaN(new Date(`${v}T12:00:00Z`))) throw erro('PARAMETRO_INVALIDO', `Data inválida em "${nome}".`);
            out[nome] = String(v);
        } else if (p.tipo === 'texto') {
            const t = corta(v, p.max);
            if (t) out[nome] = t;
        } else if (p.tipo === 'inteiro' || p.tipo === 'numero') {
            const n = Number(String(v).replace(',', '.'));
            if (!Number.isFinite(n)) throw erro('PARAMETRO_INVALIDO', `Número inválido em "${nome}".`);
            out[nome] = Math.min(Math.max(p.tipo === 'inteiro' ? Math.round(n) : n, p.min), p.max);
        } else if (p.tipo === 'lista') {
            if (!p.opcoes.includes(v)) throw erro('PARAMETRO_INVALIDO', `Opção inválida em "${nome}".`);
            out[nome] = v;
        } else if (p.tipo === 'sim') {
            out[nome] = v === true || v === 'true' || v === 1 || v === 'sim';
        }
    }
    return out;
}

/* ---------- catálogo de consultas ---------- */

const GESTAO = ['admin', 'superadmin'];
const COMERCIAL = ['admin', 'superadmin', 'financeiro'];
const ATENDIMENTO = ['admin', 'superadmin', 'tech'];
const STATUS_CONTRATO = ['Rascunho', 'Aguardando aprovação', 'Pronto para envio', 'Enviado', 'Em assinatura', 'Ativo', 'Cancelado'];

const like = (s) => `%${semAcento(s).replace(/[%_]/g, '')}%`;
// busca sem acento e sem diferenciar maiúsculas (translate cobre os acentos do português)
const SEM_ACENTO_SQL = (col) => `lower(translate(COALESCE(${col}, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc'))`;

const CONSULTAS = {
    contratos_vencendo: {
        titulo: 'Contratos ativos que vencem num período',
        desc: 'contratos ativos com data de fim entre duas datas; filtra por tipo (slug, ex.: pmoc, higienizacao) e se renova sozinho',
        papeis: COMERCIAL,
        parametros: { data_de: P.data('início do período (AAAA-MM-DD)'), data_ate: P.data('fim do período (AAAA-MM-DD)'), tipo: P.texto('tipo do contrato (slug)', 40), renova_sozinho: P.sim('só os que renovam (true) ou não renovam (false)') },
        async executar(db, t, p, hoje) {
            const de = p.data_de || hoje, ate = p.data_ate || somaDias(de, 30);
            const params = [t, t, de, ate];
            let extra = '';
            if (p.tipo) { extra += ' AND ct.tipo_contrato = ?'; params.push(p.tipo); }
            if (p.renova_sozinho !== undefined) { extra += ' AND COALESCE(ct.renovacao_automatica, 0) = ?'; params.push(p.renova_sozinho ? 1 : 0); }
            const rows = await db.dbAll(`SELECT ct.id, c.nome AS cliente, ct.tipo_contrato, ct.data_fim, ct.renovacao_automatica, ct.valor_mensal, ct.frequencia_cobranca
                FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id
                WHERE COALESCE(ct.tenant_id, ?) = ? AND ct.status = 'Ativo' AND ct.data_fim BETWEEN ? AND ?${extra} ORDER BY ct.data_fim LIMIT 200`, params);
            return {
                colunas: ['Contrato', 'Cliente', 'Tipo', 'Vence em', 'Renova sozinho', 'Valor'],
                linhas: rows.map((r) => [r.id, r.cliente || '—', r.tipo_contrato, dataBr(isoData(r.data_fim)), Number(r.renovacao_automatica) ? 'sim' : 'não', `${brl(r.valor_mensal)} ${Valor.periodoTexto(r.frequencia_cobranca)}`]),
                totais: { contratos: rows.length, periodo: `${dataBr(de)} a ${dataBr(ate)}` },
                link: (r) => `contrato.html?id=${encodeURIComponent(r[0])}`,
            };
        },
    },
    contratos_por_status: {
        titulo: 'Contratos por situação',
        desc: 'lista contratos numa situação (Rascunho, Aguardando aprovação, Pronto para envio, Enviado, Em assinatura, Ativo, Cancelado); filtra por tipo',
        papeis: COMERCIAL,
        parametros: { status: P.lista('situação', STATUS_CONTRATO), tipo: P.texto('tipo do contrato (slug)', 40) },
        async executar(db, t, p) {
            const params = [t, t];
            let extra = '';
            if (p.status) { extra += ' AND ct.status = ?'; params.push(p.status); }
            if (p.tipo) { extra += ' AND ct.tipo_contrato = ?'; params.push(p.tipo); }
            const rows = await db.dbAll(`SELECT ct.id, c.nome AS cliente, ct.tipo_contrato, ct.status, ct.valor_mensal, ct.frequencia_cobranca, ct.data_inicio, ct.data_fim
                FROM contratos ct LEFT JOIN clientes c ON c.id = ct.cliente_id WHERE COALESCE(ct.tenant_id, ?) = ?${extra} ORDER BY ct.updated_at DESC LIMIT 200`, params);
            return {
                colunas: ['Contrato', 'Cliente', 'Tipo', 'Situação', 'Valor', 'Vigência'],
                linhas: rows.map((r) => [r.id, r.cliente || '—', r.tipo_contrato, r.status, `${brl(r.valor_mensal)} ${Valor.periodoTexto(r.frequencia_cobranca)}`, `${dataBr(isoData(r.data_inicio))} a ${dataBr(isoData(r.data_fim))}`]),
                totais: { contratos: rows.length, mrr_equivalente: brl(rows.filter((r) => r.status === 'Ativo').reduce((s, r) => s + Valor.mensal(r.valor_mensal, r.frequencia_cobranca), 0)) },
                link: (r) => `contrato.html?id=${encodeURIComponent(r[0])}`,
            };
        },
    },
    receita_recorrente: {
        titulo: 'Receita recorrente (MRR) por tipo de contrato',
        desc: 'MRR total e por tipo de contrato, com quantidade de contratos ativos',
        papeis: COMERCIAL,
        parametros: {},
        async executar(db, t) {
            const rows = await db.dbAll(`SELECT tipo_contrato, COUNT(*) AS qtd, COALESCE(SUM(${Valor.sqlMensal()}), 0) AS mrr
                FROM contratos WHERE COALESCE(tenant_id, ?) = ? AND status = 'Ativo' GROUP BY tipo_contrato ORDER BY mrr DESC`, [t, t]);
            const total = rows.reduce((s, r) => s + Number(r.mrr || 0), 0);
            return {
                colunas: ['Tipo', 'Contratos ativos', 'MRR'],
                linhas: rows.map((r) => [r.tipo_contrato || '—', Number(r.qtd), brl(r.mrr)]),
                totais: { mrr_total: brl(total), arr: brl(total * 12), contratos_ativos: rows.reduce((s, r) => s + Number(r.qtd), 0) },
            };
        },
    },
    clientes_inadimplentes: {
        titulo: 'Clientes com cobranças em atraso',
        desc: 'clientes com cobranças vencidas e não pagas; filtra por dias mínimos de atraso e valor mínimo',
        papeis: COMERCIAL,
        parametros: { dias_minimos: P.inteiro('atraso mínimo em dias', 0, 3650), valor_minimo: P.numero('valor mínimo em reais', 0, 10000000) },
        async executar(db, t, p, hoje) {
            const limite = somaDias(hoje, -(p.dias_minimos || 0));
            const rows = await db.dbAll(`SELECT c.nome AS cliente, COUNT(*) AS titulos, COALESCE(SUM(cb.valor), 0) AS valor, MIN(cb.data_vencimento) AS mais_antigo
                FROM cobrancas cb LEFT JOIN clientes c ON c.id = cb.client_id
                WHERE COALESCE(cb.tenant_id, ?) = ? AND (cb.status = 'OVERDUE' OR (cb.status IN ('PENDING', 'OPEN') AND cb.data_vencimento < ?)) AND cb.data_vencimento <= ?
                GROUP BY c.nome ORDER BY valor DESC LIMIT 200`, [t, t, hoje, limite]);
            const filtradas = rows.filter((r) => Number(r.valor) >= (p.valor_minimo || 0));
            return {
                colunas: ['Cliente', 'Títulos', 'Valor em atraso', 'Maior atraso'],
                linhas: filtradas.map((r) => [r.cliente || 'Sem cliente', Number(r.titulos), brl(r.valor), `${diasEntre(isoData(r.mais_antigo), hoje)} dias`]),
                totais: { clientes: filtradas.length, valor_total: brl(filtradas.reduce((s, r) => s + Number(r.valor), 0)) },
            };
        },
    },
    cobrancas_periodo: {
        titulo: 'Cobranças num período',
        desc: 'cobranças por situação (PAID pagas, PENDING a vencer, OVERDUE vencidas) com vencimento — ou pagamento, se PAID — entre duas datas',
        papeis: COMERCIAL,
        parametros: { status: P.lista('situação', ['PAID', 'PENDING', 'OVERDUE']), data_de: P.data('início (AAAA-MM-DD)'), data_ate: P.data('fim (AAAA-MM-DD)') },
        async executar(db, t, p, hoje) {
            const de = p.data_de || hoje.slice(0, 8) + '01', ate = p.data_ate || hoje;
            const col = p.status === 'PAID' ? 'cb.data_pagamento' : 'cb.data_vencimento';
            const params = [t, t, de, `${ate} 23:59:59`];
            let extra = '';
            if (p.status === 'OVERDUE') { extra = " AND (cb.status = 'OVERDUE' OR (cb.status IN ('PENDING','OPEN') AND cb.data_vencimento < ?))"; params.push(hoje); }
            else if (p.status) { extra = ' AND cb.status = ?'; params.push(p.status); }
            const rows = await db.dbAll(`SELECT cb.id, c.nome AS cliente, cb.valor, cb.data_vencimento, cb.data_pagamento, cb.status
                FROM cobrancas cb LEFT JOIN clientes c ON c.id = cb.client_id
                WHERE COALESCE(cb.tenant_id, ?) = ? AND ${col} BETWEEN ? AND ?${extra} ORDER BY ${col} LIMIT 300`, params);
            return {
                colunas: ['Cliente', 'Valor', 'Vencimento', 'Pagamento', 'Situação'],
                linhas: rows.map((r) => [r.cliente || '—', brl(r.valor), dataBr(isoData(r.data_vencimento)), dataBr(isoData(r.data_pagamento)) || '—', String(r.status)]),
                totais: { cobrancas: rows.length, valor_total: brl(rows.reduce((s, r) => s + Number(r.valor || 0), 0)), periodo: `${dataBr(de)} a ${dataBr(ate)}` },
            };
        },
    },
    contas_a_pagar: {
        titulo: 'Contas a pagar',
        desc: 'contas a pagar em aberto (ou atrasadas) com vencimento até uma data',
        papeis: COMERCIAL,
        parametros: { data_ate: P.data('vencimento até (AAAA-MM-DD)'), so_atrasadas: P.sim('só as já vencidas') },
        async executar(db, t, p, hoje) {
            const ate = p.so_atrasadas ? somaDias(hoje, -1) : (p.data_ate || somaDias(hoje, 30));
            const rows = await db.dbAll(`SELECT descricao, fornecedor, valor_inicial AS valor, data_vencimento, status FROM fin_contas
                WHERE COALESCE(tenant_id, ?) = ? AND tipo = 'pagar' AND status IN ('aberto', 'atrasado') AND data_vencimento <= ? ORDER BY data_vencimento LIMIT 300`, [t, t, ate]);
            return {
                colunas: ['Conta', 'Fornecedor', 'Valor', 'Vencimento', 'Situação'],
                linhas: rows.map((r) => [r.descricao, r.fornecedor || '—', brl(r.valor), dataBr(isoData(r.data_vencimento)), isoData(r.data_vencimento) < hoje ? 'atrasada' : 'a vencer']),
                totais: { contas: rows.length, valor_total: brl(rows.reduce((s, r) => s + Number(r.valor || 0), 0)), ate: dataBr(ate) },
            };
        },
    },
    chamados_abertos: {
        titulo: 'Chamados em aberto',
        desc: 'chamados não resolvidos; filtra por prioridade (Baixa, Média, Alta, Crítica), categoria, dias mínimos em aberto e se estão sem técnico',
        papeis: ATENDIMENTO,
        parametros: { prioridade: P.lista('prioridade', ['Baixa', 'Média', 'Alta', 'Crítica']), categoria: P.texto('categoria (texto)', 40), dias_minimos: P.inteiro('aberto há pelo menos N dias', 0, 3650), sem_tecnico: P.sim('só os sem técnico atribuído') },
        async executar(db, t, p, hoje) {
            const params = [t, t];
            let extra = '';
            if (p.prioridade) { extra += ' AND ch.prioridade = ?'; params.push(p.prioridade); }
            if (p.categoria) { extra += ` AND ${SEM_ACENTO_SQL('ch.categoria')} LIKE ?`; params.push(like(p.categoria)); }
            if (p.dias_minimos) { extra += ' AND ch.data_abertura <= ?'; params.push(`${somaDias(hoje, -p.dias_minimos)} 23:59:59`); }
            if (p.sem_tecnico) extra += ' AND ch.tecnico_id IS NULL';
            const rows = await db.dbAll(`SELECT ch.id, COALESCE(ch.numero, ch.id) AS numero, ch.titulo, c.nome AS cliente, ch.prioridade, ch.status, ch.data_abertura, u.name AS tecnico
                FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id
                WHERE COALESCE(ch.tenant_id, ?) = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status NOT IN ('Resolvido', 'Fechado', 'Cancelado')${extra}
                ORDER BY ch.data_abertura LIMIT 200`, params);
            return {
                colunas: ['Chamado', 'Título', 'Cliente', 'Prioridade', 'Situação', 'Aberto há', 'Técnico'],
                linhas: rows.map((r) => [r.numero, r.titulo, r.cliente || '—', r.prioridade, r.status, `${diasEntre(isoData(r.data_abertura), hoje)} dias`, r.tecnico || 'sem técnico']),
                totais: { chamados: rows.length, sem_tecnico: rows.filter((r) => !r.tecnico).length },
            };
        },
    },
    ficha_cliente: {
        titulo: 'Ficha do cliente',
        desc: 'para UM cliente (parte do nome): contratos, cobranças em aberto e chamados em aberto',
        papeis: GESTAO.concat(['financeiro']),
        parametros: { cliente: P.texto('nome (ou parte) do cliente', 80) },
        async executar(db, t, p, hoje) {
            if (!p.cliente) throw erro('PARAMETRO_INVALIDO', 'Diga o nome do cliente.');
            const clientes = await db.dbAll(`SELECT id, nome FROM clientes WHERE COALESCE(tenant_id, ?) = ?
                AND (${SEM_ACENTO_SQL('nome')} LIKE ? OR ${SEM_ACENTO_SQL('fantasia')} LIKE ?) ORDER BY nome LIMIT 5`, [t, t, like(p.cliente), like(p.cliente)]);
            if (!clientes.length) return { colunas: ['Aviso'], linhas: [[`Nenhum cliente com "${p.cliente}" no nome.`]], totais: { clientes: 0 } };
            if (clientes.length > 1) return { colunas: ['Clientes encontrados'], linhas: clientes.map((c) => [c.nome]), totais: { clientes: clientes.length, observacao: 'Mais de um cliente: pergunte de novo com o nome completo.' } };
            const c = clientes[0];
            const contratos = await db.dbAll(`SELECT id, tipo_contrato, status, valor_mensal, frequencia_cobranca, data_fim FROM contratos WHERE cliente_id = ? AND status <> 'Cancelado' ORDER BY data_fim DESC LIMIT 20`, [c.id]);
            const cobr = await db.dbGet(`SELECT COUNT(*) AS n, COALESCE(SUM(valor), 0) AS v, SUM(CASE WHEN status = 'OVERDUE' OR data_vencimento < ? THEN 1 ELSE 0 END) AS atrasadas
                FROM cobrancas WHERE client_id = ? AND status IN ('PENDING', 'OPEN', 'OVERDUE')`, [hoje, c.id]);
            const chamados = await db.dbGet(`SELECT COUNT(*) AS n FROM chamados WHERE cliente_id = ? AND COALESCE(deleted, 0) = 0 AND status NOT IN ('Resolvido', 'Fechado', 'Cancelado')`, [c.id]);
            return {
                colunas: ['Contrato', 'Tipo', 'Situação', 'Valor', 'Vence em'],
                linhas: contratos.map((r) => [r.id, r.tipo_contrato, r.status, `${brl(r.valor_mensal)} ${Valor.periodoTexto(r.frequencia_cobranca)}`, dataBr(isoData(r.data_fim))]),
                totais: { cliente: c.nome, contratos: contratos.length, cobrancas_em_aberto: Number(cobr && cobr.n) || 0, valor_em_aberto: brl(cobr && cobr.v), cobrancas_atrasadas: Number(cobr && cobr.atrasadas) || 0, chamados_abertos: Number(chamados && chamados.n) || 0 },
                link: (r) => `contrato.html?id=${encodeURIComponent(r[0])}`,
            };
        },
    },
};

/* ---------- fluxo ---------- */

/* Prazos da IA nesta tela: a resposta precisa caber no prazo da rota (55 s) com folga. */
const PRAZO_ESCOLHER_MS = 25000;
const PRAZO_RESPONDER_MS = 20000;
const MEMORIA_DIAS = 60;

function catalogoParaIA(papel) {
    return Object.entries(CONSULTAS).filter(([, q]) => q.papeis.includes(papel)).map(([id, q]) => {
        const ps = Object.entries(q.parametros).map(([n, p]) => `${n} (${p.tipo}${p.opcoes ? `: ${p.opcoes.join(' | ')}` : ''}) — ${p.desc}`);
        return `- ${id}: ${q.desc}${ps.length ? `\n    parâmetros: ${ps.join('; ')}` : ''}`;
    }).join('\n');
}

/** Nomes de clientes citados na pergunta saem mascarados (a pergunta é digitada livremente). */
async function nomesNaPergunta(db, tenant, pergunta) {
    const q = semAcento(pergunta);
    const rows = await db.dbAll(`SELECT nome, fantasia FROM clientes WHERE COALESCE(tenant_id, ?) = ? LIMIT 5000`, [tenant, tenant]);
    const nomes = new Set();
    for (const r of rows) for (const n of [r.nome, r.fantasia]) if (n && n.length >= 4 && q.includes(semAcento(n))) nomes.add(n);
    return [...nomes];
}

const normalizar = (s) => semAcento(s).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Parâmetros com data guardados valem para o dia em que foram calculados ("este mês" muda): esses não são reaproveitados. */
const temData = (id, parametros) => Object.keys(parametros || {}).some((n) => CONSULTAS[id] && CONSULTAS[id].parametros[n] && CONSULTAS[id].parametros[n].tipo === 'data');

/** Mesma pergunta já respondida (sem datas) → reaproveita a consulta escolhida, sem chamar a IA. */
async function daMemoria(db, tenant, texto, papel, agora) {
    const alvo = normalizar(texto);
    const desde = new Date(agora.getTime() - MEMORIA_DIAS * 86400000);
    const rows = await db.dbAll(`SELECT dados_json FROM ia_sugestoes WHERE tenant_id = ? AND entidade = 'pergunta' AND criado_em >= ? ORDER BY criado_em DESC LIMIT 300`, [tenant, desde]);
    for (const r of rows) {
        let d; try { d = JSON.parse(r.dados_json); } catch (e) { continue; }
        if (!d || !d.consulta || !CONSULTAS[d.consulta] || !CONSULTAS[d.consulta].papeis.includes(papel)) continue;
        if (normalizar(d.pergunta) !== alvo || temData(d.consulta, d.parametros)) continue;
        return { consulta: d.consulta, parametros: d.parametros || {} };
    }
    return null;
}

async function registrarPergunta(db, { tenant, usuario, texto, consulta, parametros, linhas, entendi, modelo, agora }) {
    await db.dbRun(`INSERT INTO ia_sugestoes (id, tenant_id, entidade, entidade_id, tarefa, dados_json, modelo, usuario_id, criado_em)
        VALUES (?, ?, 'pergunta', ?, 'pergunte', ?, ?, ?, ?)`,
    [`ias_${crypto.randomBytes(8).toString('hex')}`, tenant, consulta || '', JSON.stringify({ pergunta: texto, consulta: consulta || null, parametros: parametros || {}, linhas: linhas == null ? null : linhas, entendi: entendi || null }), modelo || null, usuario.id || null, agora]);
}

/**
 * Pergunta ao ERP.
 *  - `consulta` + `parametros` (atalho das sugestões/histórico): pula a IA do passo 1.
 *  - sem eles: tenta a memória (mesma pergunta já respondida) e só então a IA.
 *  - `comTexto: false`: devolve a tabela na hora; a tela pede o texto da IA numa 2ª chamada (`soTexto: true`).
 */
async function perguntar(db, { pergunta, consulta = null, parametros = null, comTexto = true, soTexto = false, usuario = {}, tenant = 'tnt_default', agora = new Date() }) {
    const texto = corta(pergunta, 500);
    if (texto.length < 5) throw erro('PERGUNTA_CURTA', 'Escreva a pergunta com um pouco mais de detalhe.', 422);
    const papel = usuario.role === 'tecnico' ? 'tech' : usuario.role;
    const hoje = hojeSP(agora);
    const catalogo = catalogoParaIA(papel);
    if (!catalogo) throw erro('SEM_PERMISSAO', 'Seu perfil ainda não tem consultas disponíveis no "Pergunte ao ERP".', 403);
    const nomes = await nomesNaPergunta(db, tenant, texto);

    let id = null, entendi = '', escolhidos = {}, origem = 'ia', ms = null, modelo1 = null;
    if (consulta) {
        // atalho: a consulta vem pronta da tela (sugestão, histórico ou 2ª chamada); o servidor confere tudo de novo
        if (!Object.prototype.hasOwnProperty.call(CONSULTAS, consulta) || !CONSULTAS[consulta].papeis.includes(papel)) throw erro('CONSULTA_INVALIDA', 'Consulta não disponível para o seu perfil.', 403);
        id = consulta; escolhidos = parametros && typeof parametros === 'object' ? parametros : {}; origem = 'atalho';
    } else {
        const mem = await daMemoria(db, tenant, texto, papel, agora);
        if (mem) { id = mem.consulta; escolhidos = mem.parametros; origem = 'memoria'; }
    }
    if (!id) {
        // 1) a IA escolhe a consulta e os parâmetros (nunca SQL)
        const sistema1 = [
            'Você traduz perguntas sobre o ERP da Renostter (climatização) para UMA consulta do catálogo abaixo.',
            `Hoje é ${hoje} (AAAA-MM-DD). Converta datas relativas ("dezembro", "próximo mês", "esta semana") em datas exatas.`,
            'Catálogo (use somente estes códigos e parâmetros):', catalogo,
            'Formato: {"consulta": "código ou null", "parametros": {…}, "entendi": "a pergunta reescrita em 1 frase curta"}',
            'Se nenhuma consulta responder à pergunta, use "consulta": null e explique em "entendi" o que falta.',
        ].join('\n');
        const r1 = await IA.perguntar(db, { tarefa: 'pergunte.escolher', sistema: sistema1, texto, json: true, mascara: { nomes }, usuario, tenant, maxTokens: 500, temperatura: 0, timeoutMs: PRAZO_ESCOLHER_MS });
        const escolha = r1.json || {};
        ms = r1.ms; modelo1 = r1.modelo;
        id = escolha.consulta && Object.prototype.hasOwnProperty.call(CONSULTAS, escolha.consulta) ? escolha.consulta : null;
        entendi = corta(escolha.entendi, 300);
        escolhidos = escolha.parametros && typeof escolha.parametros === 'object' ? escolha.parametros : {};
        if (!id || !CONSULTAS[id].papeis.includes(papel)) {
            // pergunta sem consulta fica registrada: é a lista do que falta no catálogo
            await registrarPergunta(db, { tenant, usuario, texto, consulta: null, entendi, modelo: modelo1, agora });
            return { consulta: null, entendi, resposta: 'Ainda não sei responder a essa pergunta com os dados do ERP.', sugestoes: sugestoes(papel, hoje), ms };
        }
    }
    const q = CONSULTAS[id];
    const validos = validarParametros(q.parametros, escolhidos);

    // 2) o ERP executa a consulta pronta
    const res = await q.executar(db, tenant, validos, hoje);
    const linhas = res.linhas.slice(0, 200);
    const padrao = linhas.length ? `${q.titulo}: ${linhas.length} resultado(s).` : `${q.titulo}: nenhum resultado.`;
    if (!soTexto) await registrarPergunta(db, { tenant, usuario, texto, consulta: id, parametros: validos, linhas: linhas.length, entendi, modelo: modelo1, agora });
    const base = {
        consulta: id, titulo: q.titulo, entendi, parametros: validos, origem,
        colunas: res.colunas, linhas, totais: res.totais,
        links: res.link ? linhas.map(res.link) : null,
        atalho: { consulta: id, parametros: validos },
        ms,
    };
    if (!comTexto) return { ...base, resposta: padrao, texto_pendente: true };

    // 3) a IA escreve a resposta a partir do resultado (nomes do resultado mascarados)
    const nomesResultado = new Set(nomes);
    if (res.colunas.includes('Cliente')) {
        const iCli = res.colunas.indexOf('Cliente');
        for (const l of linhas) if (l[iCli] && l[iCli] !== '—' && String(l[iCli]).length >= 4) nomesResultado.add(String(l[iCli]));
    }
    if (res.totais && res.totais.cliente) nomesResultado.add(res.totais.cliente);
    const amostra = linhas.slice(0, 25).map((l) => l.join(' | ')).join('\n');
    const dados = `Consulta: ${q.titulo}\nTotais: ${JSON.stringify(res.totais)}\nColunas: ${res.colunas.join(' | ')}\n${amostra || '(nenhuma linha)'}${linhas.length > 25 ? `\n(+${linhas.length - 25} linhas)` : ''}`;
    let resposta = '';
    let textoFalhou = false;
    try {
        const r2 = await IA.perguntar(db, {
            tarefa: 'pergunte.responder', json: true, mascara: { nomes: [...nomesResultado] }, usuario, tenant, maxTokens: 500, temperatura: 0.1, timeoutMs: PRAZO_RESPONDER_MS,
            sistema: 'Responda à pergunta em português do Brasil, em 1 a 3 frases, usando SOMENTE os dados abaixo. Copie números e valores exatamente. '
                + 'Se não houver linhas, diga isso claramente. Formato: {"resposta": "…"}',
            texto: `Pergunta: ${texto}\n\n${dados}`,
        });
        resposta = corta(r2.json && r2.json.resposta, 700);
    } catch (e) {
        textoFalhou = true; // a tabela responde sozinha se a IA falhar aqui
    }
    return { ...base, resposta: resposta || padrao, texto_falhou: textoFalhou || !resposta };
}

/** Exemplos do perfil, já com a consulta pronta: um clique responde na hora, sem IA. */
function sugestoes(papel, hoje = hojeSP()) {
    const ex = {
        chamados_abertos: { texto: 'Quais chamados críticos estão sem técnico?', parametros: { prioridade: 'Crítica', sem_tecnico: true } },
        clientes_inadimplentes: { texto: 'Quem está com cobrança atrasada há mais de 30 dias?', parametros: { dias_minimos: 30 } },
        contratos_vencendo: { texto: 'Quais contratos vencem nos próximos 30 dias?', parametros: { data_de: hoje, data_ate: somaDias(hoje, 30) } },
        contratos_por_status: { texto: 'Quais contratos estão aguardando aprovação?', parametros: { status: 'Aguardando aprovação' } },
        receita_recorrente: { texto: 'Qual é o MRR por tipo de contrato?', parametros: {} },
        cobrancas_periodo: { texto: 'Quanto recebemos este mês?', parametros: { status: 'PAID', data_de: `${hoje.slice(0, 8)}01`, data_ate: hoje } },
        contas_a_pagar: { texto: 'Quais contas a pagar vencem nos próximos 7 dias?', parametros: { data_ate: somaDias(hoje, 7) } },
        ficha_cliente: { texto: 'Como está a situação do cliente …? (digite o nome)', parametros: null },
    };
    return Object.entries(CONSULTAS).filter(([, q]) => q.papeis.includes(papel)).map(([id]) => ex[id] && ({
        texto: ex[id].texto, consulta: ex[id].parametros ? id : null, parametros: ex[id].parametros,
    })).filter(Boolean);
}

/** Tela inicial: exemplos do perfil + últimas perguntas da própria pessoa (sem resultados guardados) + o que ficou sem resposta (gestão). */
async function inicio(db, { usuario = {}, tenant = 'tnt_default', agora = new Date() }) {
    const papel = usuario.role === 'tecnico' ? 'tech' : usuario.role;
    const hoje = hojeSP(agora);
    const rows = usuario.id ? await db.dbAll(`SELECT dados_json, criado_em FROM ia_sugestoes
        WHERE tenant_id = ? AND entidade = 'pergunta' AND usuario_id = ? ORDER BY criado_em DESC LIMIT 30`, [tenant, usuario.id]) : [];
    const vistos = new Set();
    const historico = [];
    for (const r of rows) {
        let d; try { d = JSON.parse(r.dados_json); } catch (e) { continue; }
        const chave = normalizar(d.pergunta);
        if (!d.pergunta || vistos.has(chave)) continue;
        vistos.add(chave);
        const atalho = d.consulta && CONSULTAS[d.consulta] && CONSULTAS[d.consulta].papeis.includes(papel) && !temData(d.consulta, d.parametros)
            ? { consulta: d.consulta, parametros: d.parametros || {} } : null;
        historico.push({ pergunta: d.pergunta, consulta: d.consulta || null, respondida: !!d.consulta, atalho, em: r.criado_em });
        if (historico.length >= 10) break;
    }
    let semResposta = [];
    if (['admin', 'superadmin'].includes(papel)) {
        const desde = new Date(agora.getTime() - 90 * 86400000);
        const s = await db.dbAll(`SELECT dados_json FROM ia_sugestoes WHERE tenant_id = ? AND entidade = 'pergunta' AND entidade_id = '' AND criado_em >= ? ORDER BY criado_em DESC LIMIT 500`, [tenant, desde]);
        const cont = new Map();
        for (const r of s) {
            let d; try { d = JSON.parse(r.dados_json); } catch (e) { continue; }
            if (!d || !d.pergunta) continue;
            const k = normalizar(d.pergunta);
            const atual = cont.get(k) || { pergunta: d.pergunta, vezes: 0 };
            atual.vezes++;
            cont.set(k, atual);
        }
        semResposta = [...cont.values()].sort((a, b) => b.vezes - a.vezes).slice(0, 10);
    }
    return {
        sugestoes: sugestoes(papel, hoje),
        consultas: Object.entries(CONSULTAS).filter(([, q]) => q.papeis.includes(papel)).map(([id, q]) => ({ id, titulo: q.titulo })),
        historico,
        sem_resposta: semResposta,
    };
}

module.exports = { CONSULTAS, perguntar, inicio, validarParametros, sugestoes, catalogoParaIA, hojeSP, somaDias };
