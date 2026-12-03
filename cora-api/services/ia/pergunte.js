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

/**
 * Técnico só enxerga o que é dele: chamados atribuídos a ele, a própria agenda, as visitas dos chamados dele.
 * `ctx` chega do fluxo (papel + id de quem pergunta); sem ctx (testes, rotinas) vale a visão da gestão.
 * Técnico sem id não vê nada (id impossível) — nunca cai na visão geral.
 */
const ehTecnico = (ctx) => !!ctx && ctx.papel === 'tech';
const meuId = (ctx) => (ctx && ctx.usuarioId) || '__sem_usuario__';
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
        descTecnico: 'os SEUS chamados não resolvidos (atribuídos a você); filtra por prioridade (Baixa, Média, Alta, Crítica), categoria e dias mínimos em aberto',
        parametros: { prioridade: P.lista('prioridade', ['Baixa', 'Média', 'Alta', 'Crítica']), categoria: P.texto('categoria (texto)', 40), dias_minimos: P.inteiro('aberto há pelo menos N dias', 0, 3650), sem_tecnico: P.sim('só os sem técnico atribuído') },
        async executar(db, t, p, hoje, ctx) {
            const params = [t, t];
            let extra = '';
            if (ehTecnico(ctx)) { extra += ' AND ch.tecnico_id = ?'; params.push(meuId(ctx)); p = { ...p, sem_tecnico: false }; }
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
                link: (r, i) => `tickets.html?id=${encodeURIComponent(rows[i].id)}`,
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
    /* ---------- Fase 4: PMOC, agenda, estoque, NPS, margem, custo e RH ---------- */
    visitas_pmoc: {
        titulo: 'Visitas preventivas (PMOC)',
        desc: 'visitas preventivas dos contratos num período, ou só as atrasadas',
        papeis: ['admin', 'superadmin', 'tech'],
        descTecnico: 'as SUAS visitas preventivas (chamados de visita atribuídos a você) num período, ou só as atrasadas',
        parametros: { data_de: P.data('início (AAAA-MM-DD)'), data_ate: P.data('fim (AAAA-MM-DD)'), so_atrasadas: P.sim('só as atrasadas (data passada e não realizadas)') },
        async executar(db, t, p, hoje, ctx) {
            const params = [t, t];
            let filtro;
            if (p.so_atrasadas) { filtro = " AND v.status IN ('agendada', 'chamado_aberto') AND v.data_prevista < ?"; params.push(hoje); }
            else { const de = p.data_de || hoje, ate = p.data_ate || somaDias(de, 30); filtro = ' AND v.data_prevista BETWEEN ? AND ?'; params.push(de, ate); }
            if (ehTecnico(ctx)) { filtro += ' AND ch.tecnico_id = ?'; params.push(meuId(ctx)); }
            const rows = await db.dbAll(`SELECT v.contrato_id, c.nome AS cliente, v.data_prevista, v.status, v.chamado_id, COALESCE(ch.numero, ch.id) AS chamado, COALESCE(u.name, u.nome) AS tecnico
                FROM contrato_visitas v LEFT JOIN clientes c ON c.id = v.cliente_id LEFT JOIN chamados ch ON ch.id = v.chamado_id LEFT JOIN usuarios u ON u.id = ch.tecnico_id
                WHERE COALESCE(v.tenant_id, ?) = ? AND v.status <> 'cancelada'${filtro} ORDER BY v.data_prevista LIMIT 300`, params);
            const SIT = { agendada: 'agendada', chamado_aberto: 'chamado aberto', realizada: 'realizada' };
            return {
                colunas: ['Contrato', 'Cliente', 'Prevista', 'Situação', 'Chamado', 'Técnico'],
                linhas: rows.map((r) => [r.contrato_id, r.cliente || '—', dataBr(isoData(r.data_prevista)), (SIT[r.status] || r.status) + (r.status !== 'realizada' && isoData(r.data_prevista) < hoje ? ' (atrasada)' : ''), r.chamado || '—', r.tecnico || '—']),
                totais: { visitas: rows.length, atrasadas: rows.filter((r) => r.status !== 'realizada' && isoData(r.data_prevista) < hoje).length },
                // no app do técnico o contrato não abre: a visita leva ao checklist PMOC do chamado
                link: ehTecnico(ctx) ? (r, i) => (rows[i].chamado_id ? `pmoc-visita.html?chamado=${encodeURIComponent(rows[i].chamado_id)}` : null) : (r) => `contrato.html?id=${encodeURIComponent(r[0])}`,
            };
        },
    },
    agenda_tecnicos: {
        titulo: 'Agenda dos técnicos',
        desc: 'atendimentos e horas agendadas por técnico num período (padrão: próximos 7 dias); filtra por nome do técnico',
        papeis: ['admin', 'superadmin', 'tech'],
        descTecnico: 'quantos atendimentos e horas VOCÊ tem agendados num período (padrão: próximos 7 dias)',
        parametros: { data_de: P.data('início (AAAA-MM-DD)'), data_ate: P.data('fim (AAAA-MM-DD)'), tecnico: P.texto('nome (ou parte) do técnico', 60) },
        async executar(db, t, p, hoje, ctx) {
            const de = p.data_de || hoje, ate = p.data_ate || somaDias(de, 6);
            const params = [t, `${de}T00:00:00-03:00`, `${ate}T23:59:59-03:00`];
            let extra = '';
            if (ehTecnico(ctx)) { extra = ' AND a.tecnico_id = ?'; params.push(meuId(ctx)); } else if (p.tecnico) { extra = ` AND ${SEM_ACENTO_SQL('COALESCE(u.name, u.nome)')} LIKE ?`; params.push(like(p.tecnico)); }
            const rows = await db.dbAll(`SELECT a.tecnico_id, COALESCE(u.name, u.nome) AS tecnico, a.inicio, a.fim, a.status FROM agenda_tecnico a LEFT JOIN usuarios u ON u.id = a.tecnico_id
                WHERE COALESCE(a.tenant_id, 'tnt_default') = ? AND a.status IN ('agendado', 'em_andamento', 'concluido') AND a.inicio BETWEEN ? AND ?${extra} ORDER BY a.inicio LIMIT 2000`, params);
            const por = new Map();
            for (const r of rows) {
                const k = r.tecnico || 'sem nome';
                if (!por.has(k)) por.set(k, { n: 0, horas: 0, proximo: null });
                const x = por.get(k);
                x.n++; x.horas += Math.max(0, (new Date(r.fim) - new Date(r.inicio)) / 3600000);
                if (!x.proximo && r.status === 'agendado') x.proximo = r.inicio;
            }
            const quando = (v) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');
            const linhas = [...por.entries()].sort((a, b) => b[1].horas - a[1].horas).map(([k, x]) => [k, x.n, `${Math.round(x.horas * 10) / 10} h`, quando(x.proximo)]);
            return {
                colunas: ['Técnico', 'Atendimentos', 'Horas agendadas', 'Próximo'],
                linhas,
                totais: { tecnicos: linhas.length, atendimentos: rows.length, periodo: `${dataBr(de)} a ${dataBr(ate)}` },
            };
        },
    },
    estoque_baixo: {
        titulo: 'Estoque abaixo do mínimo',
        desc: 'produtos do estoque com saldo igual ou abaixo do mínimo (ou todos, com saldo)',
        papeis: ['admin', 'superadmin', 'financeiro', 'tech'],
        parametros: { todos: P.sim('listar todos os produtos, não só os abaixo do mínimo') },
        async executar(db, t, p) {
            const rows = await db.dbAll(`SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'inventory' AND excluido_em IS NULL LIMIT 5000`, [t]);
            const itens = rows.map((r) => (typeof r.dados === 'string' ? JSON.parse(r.dados) : r.dados || {}))
                .filter((d) => String(d.status || 'ATIVO').toUpperCase() === 'ATIVO')
                .filter((d) => p.todos || (Number(d.minStock) > 0 && Number(d.currentStock) <= Number(d.minStock)))
                .sort((a, b) => (Number(a.currentStock) - Number(a.minStock || 0)) - (Number(b.currentStock) - Number(b.minStock || 0)));
            return {
                colunas: ['Produto', 'SKU', 'Saldo', 'Mínimo', 'Segurança', 'Fornecedor'],
                linhas: itens.slice(0, 300).map((d) => [d.name || '—', d.sku || '—', `${Number(d.currentStock) || 0} ${d.unit || 'un'}`, Number(d.minStock) || 0, Number(d.safetyStock) || 0, d.supplierName || '—']),
                totais: { produtos: itens.length, zerados: itens.filter((d) => Number(d.currentStock) <= 0).length },
            };
        },
    },
    nps_periodo: {
        titulo: 'NPS dos atendimentos',
        desc: 'NPS (nota de 0 a 10 dos clientes) num período em dias, geral e por técnico',
        papeis: GESTAO,
        parametros: { dias: P.inteiro('últimos N dias', 1, 730) },
        async executar(db, t, p) {
            const r = await require('../chamados/nps').resumo(db, t, { dias: p.dias || 90 });
            return {
                colunas: ['Técnico', 'Respostas', 'NPS', 'Promotores', 'Detratores'],
                linhas: r.por_tecnico.map((x) => [x.tecnico, x.respostas, x.nps == null ? '—' : x.nps, x.promotores, x.detratores]),
                totais: { nps: r.nps == null ? 'sem respostas' : r.nps, respostas: r.respostas, detratores: r.detratores, taxa_resposta: r.taxa_resposta == null ? '—' : `${r.taxa_resposta}%`, periodo: `${r.periodo_dias} dias` },
            };
        },
    },
    margem_contratos: {
        titulo: 'Margem por contrato',
        desc: 'receita, custo (peças, mão de obra, despesas) e margem de cada contrato num período; pode trazer só os com prejuízo',
        papeis: COMERCIAL,
        parametros: { data_de: P.data('início (AAAA-MM-DD)'), data_ate: P.data('fim (AAAA-MM-DD)'), so_negativas: P.sim('só os contratos com prejuízo') },
        async executar(db, t, p, hoje) {
            const de = p.data_de || somaDias(hoje, -90), ate = p.data_ate || hoje;
            const m = await require('../executivo').margens(db, t, { de, ate });
            const lista = (m.contratos || []).filter((c) => !p.so_negativas || c.margem < 0);
            return {
                colunas: ['Contrato', 'Cliente', 'Receita', 'Custo', 'Margem', 'Margem %'],
                linhas: lista.slice(0, 200).map((c) => [c.contrato_id, c.cliente || '—', brl(c.receita), brl(c.custo), brl(c.margem), c.margem_pct == null ? '—' : `${c.margem_pct}%`]),
                totais: { contratos: lista.length, com_prejuizo: lista.filter((c) => c.margem < 0).length, margem_total: brl(lista.reduce((s, c) => s + c.margem, 0)), periodo: `${dataBr(de)} a ${dataBr(ate)}`, custo_hora_configurado: m.custo_hora_configurado ? 'sim' : 'não' },
                link: (r) => `contrato.html?id=${encodeURIComponent(r[0])}`,
            };
        },
    },
    custo_tecnicos: {
        titulo: 'Custo por hora de cada técnico',
        desc: 'custo/hora e jornada de cada técnico ativo, e de onde vem o valor (ficha do RH ou padrão)',
        papeis: GESTAO,
        parametros: {},
        async executar(db, t) {
            const r = await require('../custoTecnico').listar(db, t);
            const ORIG = { fixo: 'custo/hora fixo da ficha', rh: 'salário do RH', padrao: 'padrão da empresa' };
            return {
                colunas: ['Técnico', 'Contrato', 'Jornada', 'Custo/hora', 'Origem'],
                linhas: r.tecnicos.map((x) => [x.nome, x.tipo_contrato || '—', `${x.jornada} h/dia`, x.custo_hora ? brl(x.custo_hora) : '—', ORIG[x.origem] || x.origem]),
                totais: { tecnicos: r.tecnicos.length, sem_ficha_no_rh: r.tecnicos.filter((x) => !x.no_rh).length, custo_hora_padrao: r.parametros.custo_hora_padrao ? brl(r.parametros.custo_hora_padrao) : 'não definido' },
            };
        },
    },
    certificacoes_vencendo: {
        titulo: 'Certificações (NR) vencendo',
        desc: 'certificações dos colaboradores ativos vencidas ou que vencem até uma data (padrão: 60 dias)',
        papeis: GESTAO,
        parametros: { data_ate: P.data('vence até (AAAA-MM-DD)') },
        async executar(db, t, p, hoje) {
            const ate = p.data_ate || somaDias(hoje, 60);
            const rows = await db.dbAll(`SELECT r.nome, k.tipo, k.nome_outro, k.valida_ate FROM rh_certificacoes k JOIN rh_colaboradores r ON r.id = k.colaborador_id
                WHERE COALESCE(k.tenant_id, ?) = ? AND r.situacao <> 'desligado' AND k.valida_ate IS NOT NULL AND k.valida_ate <= ? ORDER BY k.valida_ate LIMIT 300`, [t, t, ate]);
            return {
                colunas: ['Colaborador', 'Certificação', 'Válida até', 'Situação'],
                linhas: rows.map((r) => { const v = isoData(r.valida_ate); const d = diasEntre(hoje, v); return [r.nome, r.tipo === 'outro' && r.nome_outro ? r.nome_outro : String(r.tipo || '').toUpperCase(), dataBr(v), d < 0 ? `vencida há ${-d} dias` : `vence em ${d} dias`]; }),
                totais: { certificacoes: rows.length, vencidas: rows.filter((r) => isoData(r.valida_ate) < hoje).length, ate: dataBr(ate) },
            };
        },
    },
    /* ---------- Fase 6: o técnico pergunta sobre o próprio trabalho (só os dados dele) ---------- */
    meu_dia: {
        titulo: 'Meu dia',
        desc: 'seus compromissos de um dia (padrão: hoje) na agenda, mais os seus chamados abertos que ainda não têm horário marcado',
        papeis: ['tech'],
        parametros: { data: P.data('dia (AAAA-MM-DD)') },
        async executar(db, t, p, hoje, ctx) {
            const dia = p.data || hoje;
            const eu = meuId(ctx);
            const blocos = await db.dbAll(`SELECT a.id, a.tipo, a.titulo, a.inicio, a.fim, a.status, a.chamado_id, COALESCE(ch.numero, ch.id) AS chamado, ch.prioridade, c.nome AS cliente
                FROM agenda_tecnico a LEFT JOIN chamados ch ON ch.id = a.chamado_id LEFT JOIN clientes c ON c.id = ch.cliente_id
                WHERE COALESCE(a.tenant_id, 'tnt_default') = ? AND a.tecnico_id = ? AND a.status <> 'cancelado' AND a.inicio BETWEEN ? AND ?
                ORDER BY a.inicio LIMIT 100`, [t, eu, `${dia}T00:00:00-03:00`, `${dia}T23:59:59-03:00`]);
            const soltos = await db.dbAll(`SELECT ch.id AS chamado_id, COALESCE(ch.numero, ch.id) AS chamado, ch.titulo, ch.prioridade, ch.status, c.nome AS cliente
                FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id
                WHERE COALESCE(ch.tenant_id, ?) = ? AND ch.tecnico_id = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status NOT IN ('Resolvido', 'Fechado', 'Cancelado')
                  AND NOT EXISTS (SELECT 1 FROM agenda_tecnico a WHERE a.chamado_id = ch.id AND a.tecnico_id = ? AND a.status IN ('agendado', 'em_andamento') AND a.fim >= ?)
                ORDER BY CASE ch.prioridade WHEN 'Crítica' THEN 0 WHEN 'Alta' THEN 1 WHEN 'Média' THEN 2 ELSE 3 END, ch.data_abertura LIMIT 50`, [t, t, eu, eu, `${dia}T00:00:00-03:00`]);
            const hora = (v) => new Date(v).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
            const SIT = { agendado: 'agendado', em_andamento: 'em andamento', concluido: 'concluído' };
            const TIPO = { atendimento: 'Atendimento', visita: 'Visita preventiva', bloqueio: 'Bloqueio' };
            const ids = [];
            const linhas = [];
            for (const b of blocos) {
                ids.push(b.chamado_id);
                linhas.push([`${hora(b.inicio)}–${hora(b.fim)}`, b.titulo || TIPO[b.tipo] || b.tipo, b.cliente || '—', b.chamado || '—', b.prioridade || '—', SIT[b.status] || b.status]);
            }
            for (const s of soltos) {
                ids.push(s.chamado_id);
                linhas.push(['sem horário', s.titulo || 'Chamado', s.cliente || '—', s.chamado, s.prioridade || '—', s.status]);
            }
            const horas = blocos.filter((b) => b.tipo !== 'bloqueio').reduce((x, b) => x + Math.max(0, (new Date(b.fim) - new Date(b.inicio)) / 3600000), 0);
            return {
                colunas: ['Horário', 'O quê', 'Cliente', 'Chamado', 'Prioridade', 'Situação'],
                linhas,
                totais: { dia: dataBr(dia), compromissos: blocos.length, horas_agendadas: `${Math.round(horas * 10) / 10} h`, chamados_sem_horario: soltos.length, concluidos: blocos.filter((b) => b.status === 'concluido').length },
                link: (r, i) => (ids[i] ? `tickets.html?id=${encodeURIComponent(ids[i])}` : null),
            };
        },
    },
    historico_cliente: {
        titulo: 'Histórico de atendimentos do cliente',
        desc: 'chamados de UM cliente (parte do nome) num período em dias (padrão: 365): o que foi feito, quando e por quem — útil antes de uma visita',
        descTecnico: 'chamados de UM cliente que você atende (parte do nome) num período em dias (padrão: 365): o que foi feito, quando e por quem — útil antes de uma visita',
        papeis: ATENDIMENTO,
        parametros: { cliente: P.texto('nome (ou parte) do cliente', 80), dias: P.inteiro('últimos N dias', 1, 1825) },
        async executar(db, t, p, hoje, ctx) {
            if (!p.cliente) throw erro('PARAMETRO_INVALIDO', 'Diga o nome do cliente.');
            const params = [t, t, like(p.cliente), like(p.cliente)];
            let meu = '';
            // técnico: só clientes em que ele já atendeu (tem ou teve chamado atribuído a ele)
            if (ehTecnico(ctx)) { meu = ' AND EXISTS (SELECT 1 FROM chamados x WHERE x.cliente_id = clientes.id AND x.tecnico_id = ?)'; params.push(meuId(ctx)); }
            const clientes = await db.dbAll(`SELECT id, nome FROM clientes WHERE COALESCE(tenant_id, ?) = ?
                AND (${SEM_ACENTO_SQL('nome')} LIKE ? OR ${SEM_ACENTO_SQL('fantasia')} LIKE ?)${meu} ORDER BY nome LIMIT 5`, params);
            if (!clientes.length) return { colunas: ['Aviso'], linhas: [[ehTecnico(ctx) ? `Nenhum cliente seu com "${p.cliente}" no nome.` : `Nenhum cliente com "${p.cliente}" no nome.`]], totais: { clientes: 0 } };
            if (clientes.length > 1) return { colunas: ['Clientes encontrados'], linhas: clientes.map((c) => [c.nome]), totais: { clientes: clientes.length, observacao: 'Mais de um cliente: pergunte de novo com o nome completo.' } };
            const c = clientes[0];
            const desde = somaDias(hoje, -(p.dias || 365));
            const rows = await db.dbAll(`SELECT ch.id, COALESCE(ch.numero, ch.id) AS numero, ch.titulo, ch.categoria, ch.status, ch.data_abertura, ch.data_conclusao, COALESCE(ch.qtd_reaberturas, 0) AS reaberturas, COALESCE(u.name, u.nome) AS tecnico
                FROM chamados ch LEFT JOIN usuarios u ON u.id = ch.tecnico_id
                WHERE ch.cliente_id = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.data_abertura >= ? ORDER BY ch.data_abertura DESC LIMIT 100`, [c.id, `${desde} 00:00:00`]);
            const aberto = (s) => !['Resolvido', 'Fechado', 'Cancelado'].includes(s);
            return {
                colunas: ['Chamado', 'Aberto em', 'O que foi', 'Categoria', 'Situação', 'Concluído em', 'Técnico'],
                linhas: rows.map((r) => [r.numero, dataBr(isoData(r.data_abertura)), r.titulo || '—', r.categoria || '—', r.status, r.data_conclusao ? dataBr(isoData(r.data_conclusao)) : '—', r.tecnico || '—']),
                totais: { cliente: c.nome, atendimentos: rows.length, em_aberto: rows.filter((r) => aberto(r.status)).length, reaberturas: rows.reduce((s, r) => s + Number(r.reaberturas || 0), 0), periodo: `desde ${dataBr(desde)}` },
                link: (r, i) => `tickets.html?id=${encodeURIComponent(rows[i].id)}`,
            };
        },
    },
    meus_concluidos: {
        titulo: 'Meus atendimentos concluídos',
        desc: 'seus chamados resolvidos ou fechados num período (padrão: últimos 30 dias) e as horas registradas no check-in/check-out',
        papeis: ['tech'],
        parametros: { data_de: P.data('início (AAAA-MM-DD)'), data_ate: P.data('fim (AAAA-MM-DD)') },
        async executar(db, t, p, hoje, ctx) {
            const de = p.data_de || somaDias(hoje, -29), ate = p.data_ate || hoje;
            const eu = meuId(ctx);
            const rows = await db.dbAll(`SELECT ch.id, COALESCE(ch.numero, ch.id) AS numero, ch.titulo, c.nome AS cliente, COALESCE(ch.data_conclusao, ch.sla_resolvido_em, ch.updated_at) AS concluido,
                    (SELECT COALESCE(SUM(a.horas_trabalhadas), 0) FROM agenda_tecnico a WHERE a.chamado_id = ch.id AND a.tecnico_id = ?) AS horas
                FROM chamados ch LEFT JOIN clientes c ON c.id = ch.cliente_id
                WHERE COALESCE(ch.tenant_id, ?) = ? AND ch.tecnico_id = ? AND COALESCE(ch.deleted, 0) = 0 AND ch.status IN ('Resolvido', 'Fechado')
                  AND COALESCE(ch.data_conclusao, ch.sla_resolvido_em, ch.updated_at) BETWEEN ? AND ?
                ORDER BY 5 DESC LIMIT 200`, [eu, t, t, eu, `${de} 00:00:00`, `${ate} 23:59:59`]);
            const total = rows.reduce((s, r) => s + Number(r.horas || 0), 0);
            const h = (n) => `${String(Math.round(Number(n || 0) * 10) / 10).replace('.', ',')} h`;
            return {
                colunas: ['Chamado', 'Cliente', 'O que foi', 'Concluído em', 'Horas'],
                linhas: rows.map((r) => [r.numero, r.cliente || '—', r.titulo || '—', dataBr(isoData(r.concluido)), Number(r.horas) ? h(r.horas) : '—']),
                totais: { concluidos: rows.length, horas_registradas: h(total), periodo: `${dataBr(de)} a ${dataBr(ate)}` },
                link: (r, i) => `tickets.html?id=${encodeURIComponent(rows[i].id)}`,
            };
        },
    },
    minhas_certificacoes: {
        titulo: 'Minhas certificações',
        desc: 'suas certificações (NR-10, NR-35 etc.) cadastradas no RH e quando vencem',
        papeis: ['tech'],
        parametros: {},
        async executar(db, t, p, hoje, ctx) {
            const rows = await db.dbAll(`SELECT k.tipo, k.nome_outro, k.numero, k.valida_ate FROM rh_certificacoes k JOIN rh_colaboradores r ON r.id = k.colaborador_id
                WHERE COALESCE(k.tenant_id, ?) = ? AND r.usuario_id = ? AND r.situacao <> 'desligado' ORDER BY k.valida_ate NULLS LAST LIMIT 50`, [t, t, meuId(ctx)]);
            const sit = (v) => { if (!v) return 'sem validade'; const d = diasEntre(hoje, v); return d < 0 ? `vencida há ${-d} dias` : d <= 30 ? `vence em ${d} dias` : 'em dia'; };
            return {
                colunas: ['Certificação', 'Número', 'Válida até', 'Situação'],
                linhas: rows.map((r) => { const v = isoData(r.valida_ate); return [r.tipo === 'outro' && r.nome_outro ? r.nome_outro : String(r.tipo || '').toUpperCase(), r.numero || '—', v ? dataBr(v) : '—', sit(v)]; }),
                totais: { certificacoes: rows.length, vencidas: rows.filter((r) => r.valida_ate && isoData(r.valida_ate) < hoje).length, vencendo_30_dias: rows.filter((r) => { const v = isoData(r.valida_ate); return v && v >= hoje && diasEntre(hoje, v) <= 30; }).length },
            };
        },
    },
};

/* ---------- fluxo ---------- */

/* Prazos da IA nesta tela: a resposta precisa caber no prazo da rota (55 s) com folga. */
const PRAZO_ESCOLHER_MS = 25000;
const PRAZO_RESPONDER_MS = 20000;
const MEMORIA_DIAS = 60;

// parâmetros que não fazem sentido para o técnico (ele só vê o que é dele): nem aparecem no catálogo dele
const SO_GESTAO_PARAM = new Set(['tecnico', 'sem_tecnico']);

function catalogoParaIA(papel) {
    const tec = papel === 'tech';
    return Object.entries(CONSULTAS).filter(([, q]) => q.papeis.includes(papel)).map(([id, q]) => {
        const ps = Object.entries(q.parametros).filter(([n]) => !(tec && SO_GESTAO_PARAM.has(n)))
            .map(([n, p]) => `${n} (${p.tipo}${p.opcoes ? `: ${p.opcoes.join(' | ')}` : ''}) — ${p.desc}`);
        return `- ${id}: ${(tec && q.descTecnico) || q.desc}${ps.length ? `\n    parâmetros: ${ps.join('; ')}` : ''}`;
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
    const ruins = new Set((await db.dbAll(`SELECT dados_json FROM ia_sugestoes WHERE tenant_id = ? AND entidade = 'pergunta_feedback' AND criado_em >= ? LIMIT 500`, [tenant, desde]))
        .map((r) => { try { const d = JSON.parse(r.dados_json); return d.util === false ? `${normalizar(d.pergunta)}|${d.consulta}` : null; } catch (e) { return null; } }).filter(Boolean));
    for (const r of rows) {
        let d; try { d = JSON.parse(r.dados_json); } catch (e) { continue; }
        if (!d || !d.consulta || !CONSULTAS[d.consulta] || !CONSULTAS[d.consulta].papeis.includes(papel)) continue;
        if (normalizar(d.pergunta) !== alvo || temData(d.consulta, d.parametros) || ruins.has(`${alvo}|${d.consulta}`)) continue;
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
    const res = await q.executar(db, tenant, validos, hoje, { papel, usuarioId: usuario.id || null });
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
        visitas_pmoc: { texto: 'Quais visitas preventivas estão atrasadas?', parametros: { so_atrasadas: true } },
        agenda_tecnicos: { texto: 'Como está a agenda dos técnicos nos próximos 7 dias?', parametros: { data_de: hoje, data_ate: somaDias(hoje, 6) } },
        estoque_baixo: { texto: 'Quais itens estão abaixo do estoque mínimo?', parametros: {} },
        nps_periodo: { texto: 'Qual é o NPS dos últimos 90 dias?', parametros: { dias: 90 } },
        margem_contratos: { texto: 'Quais contratos deram prejuízo nos últimos 90 dias?', parametros: { data_de: somaDias(hoje, -90), data_ate: hoje, so_negativas: true } },
        custo_tecnicos: { texto: 'Quanto custa a hora de cada técnico?', parametros: {} },
        certificacoes_vencendo: { texto: 'Quais certificações (NR) vencem nos próximos 60 dias?', parametros: { data_ate: somaDias(hoje, 60) } },
        ficha_cliente: { texto: 'Como está a situação do cliente …? (digite o nome)', parametros: null },
        historico_cliente: { texto: 'O que já foi feito no cliente …? (digite o nome)', parametros: null },
    };
    // o técnico pergunta sobre o próprio trabalho: exemplos na primeira pessoa e na ordem do dia a dia
    const exTecnico = {
        meu_dia: { texto: 'O que eu tenho para hoje?', parametros: {} }, // sem data = hoje (vira atalho no histórico)
        chamados_abertos: { texto: 'Quais chamados meus estão abertos?', parametros: {} },
        visitas_pmoc: { texto: 'Tenho visita preventiva atrasada?', parametros: { so_atrasadas: true } },
        agenda_tecnicos: { texto: 'Quantas horas tenho agendadas nos próximos 7 dias?', parametros: {} }, // padrão: próximos 7 dias
        historico_cliente: { texto: 'O que já foi feito no cliente …? (digite o nome)', parametros: null },
        meus_concluidos: { texto: 'Quantos atendimentos eu concluí nos últimos 30 dias?', parametros: {} }, // padrão: últimos 30 dias
        minhas_certificacoes: { texto: 'Minhas certificações estão em dia?', parametros: {} },
        estoque_baixo: { texto: 'Quais itens estão abaixo do estoque mínimo?', parametros: {} },
    };
    if (papel === 'tech') {
        return Object.entries(exTecnico).filter(([id]) => CONSULTAS[id] && CONSULTAS[id].papeis.includes('tech')).map(([id, e]) => ({
            texto: e.texto, consulta: e.parametros ? id : null, parametros: e.parametros,
        }));
    }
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
        const s = await db.dbAll(`SELECT dados_json FROM ia_sugestoes WHERE tenant_id = ? AND ((entidade = 'pergunta' AND entidade_id = '') OR entidade = 'pergunta_feedback') AND criado_em >= ? ORDER BY criado_em DESC LIMIT 500`, [tenant, desde]);
        const cont = new Map();
        for (const r of s) {
            let d; try { d = JSON.parse(r.dados_json); } catch (e) { continue; }
            if (!d || !d.pergunta || d.util === true) continue;
            const k = normalizar(d.pergunta);
            const atual = cont.get(k) || { pergunta: d.pergunta, vezes: 0, nao_ajudou: 0 };
            atual.vezes++;
            if (d.util === false) atual.nao_ajudou++;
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

/** "Ajudou" / "Não era isso": guarda a opinião; "não era isso" entra na lista do que falta e a memória deixa de usar aquela consulta. */
async function feedback(db, { pergunta, consulta = null, util, usuario = {}, tenant = 'tnt_default', agora = new Date() }) {
    const texto = corta(pergunta, 500);
    if (texto.length < 5) throw erro('PERGUNTA_CURTA', 'Pergunta inválida.', 422);
    if (typeof util !== 'boolean') throw erro('FEEDBACK_INVALIDO', 'Diga se ajudou (true) ou não (false).', 422);
    const id = consulta && Object.prototype.hasOwnProperty.call(CONSULTAS, consulta) ? consulta : null;
    await db.dbRun(`INSERT INTO ia_sugestoes (id, tenant_id, entidade, entidade_id, tarefa, dados_json, modelo, usuario_id, criado_em)
        VALUES (?, ?, 'pergunta_feedback', ?, 'pergunte', ?, NULL, ?, ?)`,
    [`ias_${crypto.randomBytes(8).toString('hex')}`, tenant, id || '', JSON.stringify({ pergunta: texto, consulta: id, util }), usuario.id || null, agora]);
    return { ok: true };
}

module.exports = { feedback, CONSULTAS, perguntar, inicio, validarParametros, sugestoes, catalogoParaIA, hojeSP, somaDias };
