/**
 * Comercial integrado — Fase C: Ficha do cliente.
 *
 * Uma linha do tempo única do cliente, do primeiro contato no CRM ao pós-venda no ERP, e um resumo no topo
 * ("como está este cliente?"): etapa no CRM, contrato vigente, próxima visita, situação financeira e última reunião.
 *
 * ERP (direto do banco): cadastro, negócio ganho (webhook do CRM), reuniões, contratos e os eventos deles,
 * cobranças, contas a receber, chamados, visitas, avaliações (NPS) e a etiqueta de inadimplente.
 * CRM (lido na hora, com o token de servidor; nada do histórico é copiado para o ERP):
 *   GET /api/v1/contacts/{id}/crm-summary  negócios do contato (com etapa e funil)
 *   GET /api/v1/proposals?lead_id=         propostas comerciais de cada negócio (fase D)
 *   GET /api/v1/contacts/{id}/timeline     histórico do contato (só os tipos que dizem algo a uma pessoa)
 *   GET /api/v1/tasks?lead_id=             tarefas de cada negócio
 * Sem token ou com o CRM fora do ar, a ficha sai só com o ERP e avisa.
 *
 * cliente_negocios: liga o cliente a TODOS os negócios do CRM (renovação, nova unidade, perdidos). Preenchida
 * pelo negócio ganho (webhook) e sempre que a ficha lê os negócios do contato.
 */
const Config = require('../../config');
let enviarCrm = (url, opts) => fetch(url, opts);
function _usarFetch(f) { enviarCrm = f || ((url, opts) => fetch(url, opts)); }

const crmBase = () => String(Config.texto('CRM_API_URL')).replace(/\/+$/, '');
const crmLink = (lead) => `${crmBase()}/app/kanban?lead=${encodeURIComponent(lead)}`;
function erro(codigo, msg, status = 400) { return Object.assign(new Error(msg), { code: codigo, status }); }
const txt = (v, max = 300) => (v == null ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, max) || null);
const soDigitos = (v) => String(v || '').replace(/\D/g, '');
const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Data de qualquer coluna (Date, timestamp em texto, DATE) em ISO; inválida → null. */
function iso(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : v.toISOString();
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T12:00:00.000Z`; // só a data: meio-dia, para não trocar de dia no fuso
    const d = new Date(s.includes('T') || s.includes('Z') ? s : s.replace(' ', 'T') + (/[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z'));
    return isNaN(d) ? null : d.toISOString();
}
function hojeSP(agora = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}
const dataBr = (v) => { const i = iso(v); return i ? i.slice(0, 10).split('-').reverse().join('/') : ''; };

/** Consulta que não derruba a ficha: tabela ou coluna ausente num banco antigo vira lista vazia. */
async function seguro(db, sql, params, avisos, nome) {
    try { return await db.dbAll(sql, params); } catch (e) { avisos.push(`${nome}: não consegui ler (${String(e.message).slice(0, 80)})`); return []; }
}

/* ---------- localizar o cliente ---------- */

/** Clientes que casam com id, e-mail, documento, contato do CRM ou nome (para a busca da tela e o atalho do CRM). */
async function localizar(db, { tenant = 'tnt_default', id, q, email, documento, nome, contato } = {}) {
    const out = new Map();
    const add = (rows, por) => rows.forEach((r) => { if (!out.has(r.id)) out.set(r.id, { ...r, encontrado_por: por }); });
    const cols = `id, nome, fantasia, email, COALESCE(cnpj_cpf, cnpj) AS documento, COALESCE(celular, telefone) AS telefone, cidade, status, crm_contato_id, created_at`;
    const base = `FROM clientes WHERE (tenant_id = ? OR tenant_id IS NULL) AND COALESCE(status, '') <> 'excluido'`;
    if (id) add(await db.dbAll(`SELECT ${cols} ${base} AND id = ?`, [tenant, String(id)]), 'código');
    if (contato) add(await db.dbAll(`SELECT ${cols} ${base} AND crm_contato_id = ?`, [tenant, String(contato)]), 'contato do CRM');
    const termoQ = String(q || '').trim();
    const em = String(email || (termoQ.includes('@') ? termoQ : '')).trim().toLowerCase();
    if (em && em.includes('@')) add(await db.dbAll(`SELECT ${cols} ${base} AND LOWER(email) = ?`, [tenant, em]), 'e-mail');
    const doc = soDigitos(documento || (/^[\d.\-/ ]+$/.test(termoQ) ? termoQ : ''));
    if (doc.length === 11 || doc.length === 14) {
        add(await db.dbAll(`SELECT ${cols} ${base} AND (regexp_replace(COALESCE(cnpj_cpf, ''), '\\D', '', 'g') = ? OR regexp_replace(COALESCE(cnpj, ''), '\\D', '', 'g') = ?)`, [tenant, doc, doc]), 'CPF/CNPJ');
    }
    const n = String(nome || (!em && doc.length < 11 ? termoQ : '')).trim();
    if (n.length >= 3 && out.size < 20) {
        add(await db.dbAll(`SELECT ${cols} ${base} AND (nome ILIKE ? OR COALESCE(fantasia, '') ILIKE ?) ORDER BY nome LIMIT 20`, [tenant, `%${n}%`, `%${n}%`]), 'nome');
    }
    if (!id && !contato && !em && doc.length < 11 && n.length < 3) throw erro('FICHA_BUSCA_VAZIA', 'Digite o nome (3 letras ou mais), o CPF/CNPJ ou o e-mail do cliente.');
    return [...out.values()].slice(0, 20);
}

/* ---------- CRM ---------- */

async function crmGet(caminho) {
    const r = await enviarCrm(`${crmBase()}${caminho}`, { method: 'GET', headers: { Authorization: `Bearer ${Config.bruto('CRM_API_TOKEN')}`, Accept: 'application/json' } });
    const corpo = await r.text().catch(() => '');
    if (!r.ok) throw Object.assign(new Error(`CRM respondeu ${r.status}`), { status: r.status });
    let j = null; try { j = JSON.parse(corpo); } catch (_) { j = null; }
    return j && j.data !== undefined ? j.data : j;
}

// Tipos do histórico do CRM que contam algo a uma pessoa (os automáticos, como "esfriou", ficam de fora).
const TIPOS_CRM = {
    stage_changed: 'Mudou de etapa no funil',
    lead_won: 'Negócio ganho', won: 'Negócio ganho',
    lead_lost: 'Negócio perdido', lost: 'Negócio perdido',
    demand_classified: 'Demanda classificada',
    lead_reopened: 'Negócio reaberto', reopened: 'Negócio reaberto',
    proposal_sent: 'Proposta enviada', proposal_accepted: 'Proposta aceita', proposal_rejected: 'Proposta recusada',
};

async function lerCrm(contatoId, agora) {
    const resumo = await crmGet(`/api/v1/contacts/${encodeURIComponent(contatoId)}/crm-summary`);
    const leads = resumo && Array.isArray(resumo.leads) ? resumo.leads : [];
    const etapas = new Map();
    leads.forEach((l) => (l.etapas_do_funil || []).forEach((e) => { if (e && e.id) etapas.set(e.id, e.name || e.nome || null); }));
    const eventos = [];
    const negocios = leads.map((l) => ({
        id: l.id, titulo: txt(l.title, 200) || 'Negócio', status: l.status || 'open', aberto: !l.status || l.status === 'open',
        etapa: txt(l.etapa_nome, 120), funil: txt(l.funil_nome, 120), criado_em: iso(l.created_at), atualizado_em: iso(l.updated_at),
        valor: l.value_cents != null ? Number(l.value_cents) / 100 : null, link: crmLink(l.id),
    }));
    negocios.forEach((n) => {
        if (n.criado_em) eventos.push({ data: n.criado_em, area: 'comercial', origem: 'CRM', titulo: `Lead captado: ${n.titulo}`, detalhe: n.funil ? `Funil ${n.funil}` : null, link: n.link });
    });
    let timeline = [];
    try { timeline = await crmGet(`/api/v1/contacts/${encodeURIComponent(contatoId)}/timeline?limit=100`); } catch (_) { timeline = []; }
    (Array.isArray(timeline) ? timeline : []).forEach((a) => {
        const rotulo = TIPOS_CRM[a.type];
        if (!rotulo) return;
        const p = a.payload || {};
        let detalhe = null;
        if (a.type === 'stage_changed') detalhe = [etapas.get(p.from_stage_id), etapas.get(p.to_stage_id)].filter(Boolean).join(' → ') || null;
        else if (a.type === 'demand_classified') detalhe = txt(p.desfecho || p.motivo, 200);
        else detalhe = txt(a.reason, 200);
        eventos.push({ data: iso(a.performed_at), area: 'comercial', origem: 'CRM', titulo: rotulo, detalhe, link: a.lead_id ? crmLink(a.lead_id) : null,
            quem: txt(a.actor_user_name || a.actor_agent_name, 80) });
    });
    let tarefasAbertas = 0, tarefasAtrasadas = 0;
    const hoje = hojeSP(agora);
    for (const n of negocios.slice(0, 5)) {
        let tarefas = [];
        try { tarefas = await crmGet(`/api/v1/tasks?lead_id=${encodeURIComponent(n.id)}&limit=50`); } catch (_) { tarefas = []; }
        (Array.isArray(tarefas) ? tarefas : []).forEach((t) => {
            const feita = ['done', 'completed', 'concluida', 'concluída'].includes(String(t.status || '').toLowerCase());
            if (feita) eventos.push({ data: iso(t.updated_at || t.created_at), area: 'comercial', origem: 'CRM', titulo: `Tarefa concluída: ${txt(t.title, 160)}`, detalhe: null, link: n.link });
            else {
                tarefasAbertas++;
                if (t.due_date && String(iso(t.due_date)).slice(0, 10) < hoje) tarefasAtrasadas++;
            }
        });
    }
    // Fase D: propostas comerciais do CRM (número, situação e total)
    const Propostas = require('../crm/propostasCrm');
    let propostas = [];
    for (const n of negocios.slice(0, 5)) {
        let lista = [];
        try { lista = await Propostas.doNegocio(n.id); } catch (_) { lista = []; }
        lista.forEach((p) => {
            const total = Number(p.total_cents) > 0 ? (Number(p.total_cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: p.moeda || 'BRL' }) : null;
            eventos.push({ data: iso(p.created_at), area: 'comercial', origem: 'CRM', titulo: `${Propostas.rotulo(p)} ${Propostas.SITUACAO[p.status] || p.status}`,
                detalhe: [txt(p.titulo, 160), total].filter(Boolean).join(' · ') || null, link: n.link, destaque: p.status === 'aceita' });
            propostas.push({ id: p.id, rotulo: Propostas.rotulo(p), status: p.status, situacao: Propostas.SITUACAO[p.status] || p.status, total: Number(p.total_cents) / 100 || 0, criada_em: iso(p.created_at), negocio: n.titulo, link: n.link });
        });
    }
    propostas.sort((a, b) => String(b.criada_em || '').localeCompare(String(a.criada_em || '')));
    return { negocios, eventos: eventos.filter((e) => e.data), tarefasAbertas, tarefasAtrasadas, propostas };
}

async function guardarNegocios(db, tenant, clienteId, contatoId, negocios, origem, agora) {
    for (const n of negocios) {
        try {
            await db.dbRun(`INSERT INTO cliente_negocios (tenant_id, cliente_id, crm_lead_id, crm_contato_id, titulo, status, origem, criado_em, atualizado_em)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (tenant_id, cliente_id, crm_lead_id) DO UPDATE SET titulo = EXCLUDED.titulo, status = EXCLUDED.status, atualizado_em = EXCLUDED.atualizado_em`,
            [tenant, clienteId, n.id, contatoId || null, txt(n.titulo, 200), txt(n.status, 30), origem, agora, agora]);
        } catch (_) { /* vínculo é ajuda, não bloqueia a ficha */ }
    }
}

/** Negócio ganho (webhook do CRM): liga o cliente ao negócio. Chamado por vendaGanha. */
async function vincularNegocio(db, { tenant = 'tnt_default', clienteId, leadId, contatoId, titulo, agora = new Date() }) {
    if (!clienteId || !leadId) return;
    await guardarNegocios(db, tenant, clienteId, contatoId, [{ id: String(leadId), titulo, status: 'won' }], 'negocio_ganho', agora);
}

/* ---------- a ficha ---------- */

async function ficha(db, { tenant = 'tnt_default', id, agora = new Date() }) {
    const [c] = await localizar(db, { tenant, id });
    if (!c) throw erro('FICHA_CLIENTE', 'Cliente não encontrado.', 404);
    const avisos = [];
    const eventos = [];
    const hoje = hojeSP(agora);
    const ev = (data, area, titulo, detalhe, link, extra = {}) => { const d = iso(data); if (d) eventos.push({ data: d, area, origem: 'ERP', titulo, detalhe: detalhe || null, link: link || null, ...extra }); };

    // CRM primeiro: os negócios do contato também dizem quais reuniões são deste cliente
    let crm = null;
    if (c.crm_contato_id && Config.texto('CRM_API_TOKEN')) {
        try {
            crm = await lerCrm(c.crm_contato_id, agora);
            await guardarNegocios(db, tenant, c.id, c.crm_contato_id, crm.negocios, 'ficha', agora);
        } catch (e) { avisos.push(`CRM indisponível agora (${e.message}); a ficha mostra só o ERP.`); }
    } else if (!c.crm_contato_id) avisos.push('Cliente sem contato do CRM ligado: o histórico comercial não aparece.');
    else avisos.push('CRM não configurado no ERP: o histórico comercial não aparece.');
    if (crm) eventos.push(...crm.eventos);
    const vinculos = await seguro(db, `SELECT crm_lead_id, titulo, status, origem FROM cliente_negocios WHERE tenant_id = ? AND cliente_id = ?`, [tenant, c.id], avisos, 'negócios ligados');
    const leads = [...new Set([...vinculos.map((v) => v.crm_lead_id), ...(crm ? crm.negocios.map((n) => n.id) : [])])];

    ev(c.created_at, 'comercial', 'Cliente cadastrado no ERP', null, null);
    (await seguro(db, `SELECT evento, processado_em, recebido_em FROM crm_webhook_entregas WHERE cliente_id = ? AND resultado IN ('criado', 'atualizado')`, [c.id], avisos, 'negócio ganho'))
        .forEach((w) => ev(w.processado_em || w.recebido_em, 'comercial', 'Negócio ganho no CRM: cliente criado/atualizado no ERP', null, null));

    // reuniões: do contato ou de qualquer negócio ligado ao cliente
    const reunioes = await seguro(db, `SELECT id, titulo, data_reuniao, status, modalidade, responsavel_nome, ata_revisada_json, crm_enviado_em FROM reunioes
        WHERE tenant_id = ? AND ((crm_contato_id IS NOT NULL AND crm_contato_id = ?) OR crm_lead_id = ANY(?)) ORDER BY data_reuniao DESC`, [tenant, c.crm_contato_id || '-', leads], avisos, 'reuniões');
    reunioes.forEach((r) => {
        let resumo = null; try { resumo = r.ata_revisada_json ? JSON.parse(r.ata_revisada_json).resumo : null; } catch (_) { resumo = null; }
        ev(r.data_reuniao, 'comercial', `Reunião: ${r.titulo}`, [r.modalidade, r.responsavel_nome, resumo ? txt(resumo, 220) : null].filter(Boolean).join(' · '), `reunioes.html?id=${encodeURIComponent(r.id)}`);
    });

    // contratos e o que aconteceu com cada um
    const contratos = await seguro(db, `SELECT id, titulo, status, valor_mensal, data_inicio, data_fim, created_at, assinado_em, origem FROM contratos
        WHERE cliente_id = ? AND (tenant_id = ? OR tenant_id IS NULL) ORDER BY created_at DESC`, [c.id, tenant], avisos, 'contratos');
    contratos.forEach((k) => {
        const link = `contrato.html?id=${encodeURIComponent(k.id)}`;
        ev(k.created_at, 'contrato', `Contrato ${k.id} criado${k.origem === 'crm' ? ' (negócio ganho no CRM)' : ''}`, [txt(k.titulo, 120), k.valor_mensal ? `${brl(k.valor_mensal)}/mês` : null].filter(Boolean).join(' · '), link);
        if (k.assinado_em) ev(k.assinado_em, 'contrato', `Contrato ${k.id} assinado`, null, link, { destaque: true });
    });
    if (contratos.length) {
        const ce = await seguro(db, `SELECT contrato_id, tipo, de_status, para_status, usuario_nome, nota, criado_em FROM contrato_eventos WHERE contrato_id = ANY(?) ORDER BY criado_em DESC LIMIT 200`,
            [contratos.map((k) => k.id)], avisos, 'eventos de contrato');
        const IMPL = { implantacao_iniciada: 'implantação iniciada', implantacao_passo: 'passo da implantação concluído', implantacao_pendencia: 'pendência na implantação',
            implantacao_dispensa: 'passo da implantação dispensado', implantacao_reaberta: 'passo da implantação reaberto', implantacao_concluida: 'implantação concluída' };
        ce.filter((e) => !['criado', 'assinado'].includes(String(e.tipo))).forEach((e) => ev(e.criado_em, 'contrato',
            `Contrato ${e.contrato_id}: ${IMPL[e.tipo] || String(e.tipo).replace(/_/g, ' ')}`, [e.de_status && e.para_status ? `${e.de_status} → ${e.para_status}` : null, txt(e.nota, 160), e.usuario_nome].filter(Boolean).join(' · '),
            `contrato.html?id=${encodeURIComponent(e.contrato_id)}`));
    }

    // dinheiro: cobranças emitidas/pagas e contas a receber sem cobrança
    (await seguro(db, `SELECT id, valor, data_vencimento, data_pagamento, status, created_at FROM cobrancas WHERE client_id = ? AND (tenant_id = ? OR tenant_id IS NULL) ORDER BY created_at DESC LIMIT 120`,
        [c.id, tenant], avisos, 'cobranças')).forEach((b) => {
        ev(b.created_at, 'financeiro', `Cobrança emitida: ${brl(b.valor)}`, b.data_vencimento ? `vence em ${dataBr(b.data_vencimento)}` : null, 'cobrancas.html');
        if (b.data_pagamento) ev(b.data_pagamento, 'financeiro', `Cobrança paga: ${brl(b.valor)}`, null, 'cobrancas.html');
    });
    const contas = await seguro(db, `SELECT id, descricao, valor_inicial, valor_final, valor_pago, data_vencimento, data_pagamento, status, cobranca_id FROM fin_contas
        WHERE tipo = 'receber' AND cliente_id = ? AND (tenant_id = ? OR tenant_id IS NULL)`, [c.id, tenant], avisos, 'contas a receber');
    contas.filter((f) => !f.cobranca_id && f.data_pagamento).forEach((f) => ev(f.data_pagamento, 'financeiro', `Pagamento recebido: ${brl(f.valor_pago || f.valor_final || f.valor_inicial)}`, txt(f.descricao, 120), 'financeiro.html'));
    (await seguro(db, `SELECT marcado, marcado_em, desmarcado_em FROM crm_inadimplencia WHERE tenant_id = ? AND cliente_id = ?`, [tenant, c.id], avisos, 'inadimplência'))
        .forEach((x) => {
            ev(x.marcado_em, 'financeiro', 'Marcado como inadimplente no CRM', null, null, { alerta: true });
            if (x.desmarcado_em) ev(x.desmarcado_em, 'financeiro', 'Etiqueta de inadimplente retirada no CRM', null, null);
        });

    // atendimento: chamados, visitas e avaliações
    (await seguro(db, `SELECT id, numero, titulo, status, data_abertura, data_conclusao FROM chamados WHERE cliente_id = ? AND COALESCE(deleted, 0) = 0 ORDER BY data_abertura DESC LIMIT 150`,
        [c.id], avisos, 'chamados')).forEach((h) => {
        const nome = `Chamado ${h.numero || h.id}`;
        ev(h.data_abertura, 'atendimento', `${nome} aberto: ${txt(h.titulo, 120)}`, h.status, `tickets.html?id=${encodeURIComponent(h.id)}`);
        if (h.data_conclusao) ev(h.data_conclusao, 'atendimento', `${nome} concluído`, null, `tickets.html?id=${encodeURIComponent(h.id)}`);
    });
    const visitas = await seguro(db, `SELECT id, contrato_id, data_prevista, status, realizada_em, motivo FROM contrato_visitas WHERE cliente_id = ? AND (tenant_id = ? OR tenant_id IS NULL) ORDER BY data_prevista`,
        [c.id, tenant], avisos, 'visitas');
    visitas.filter((v) => v.realizada_em).forEach((v) => ev(v.realizada_em, 'atendimento', 'Visita de manutenção realizada', `contrato ${v.contrato_id}`, `contrato.html?id=${encodeURIComponent(v.contrato_id)}`));
    (await seguro(db, `SELECT nps, nota, comentario, created_at FROM avaliacoes WHERE cliente_id = ?`, [c.id], avisos, 'avaliações'))
        .forEach((a) => ev(a.created_at, 'atendimento', `Avaliação respondida${a.nps != null ? `: NPS ${a.nps}` : ''}`, txt(a.comentario, 200), null));

    eventos.sort((a, b) => String(b.data).localeCompare(String(a.data)));

    // resumo do topo
    const aberto = crm ? crm.negocios.find((n) => n.aberto) || crm.negocios[0] || null : null;
    const vigente = contratos.find((k) => k.status === 'Ativo') || contratos.find((k) => !['Cancelado'].includes(k.status)) || null;
    const prox = visitas.find((v) => v.status === 'agendada' && String(iso(v.data_prevista)).slice(0, 10) >= hoje) || null;
    const pendentes = contas.filter((f) => !f.data_pagamento && ['aberto', 'atrasado'].includes(String(f.status)));
    const valorDe = (f) => Number(f.valor_final || f.valor_inicial) || 0;
    const vencidas = pendentes.filter((f) => String(iso(f.data_vencimento)).slice(0, 10) < hoje);
    const maiorAtraso = vencidas.reduce((m, f) => Math.max(m, Math.floor((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(String(iso(f.data_vencimento)))) / 864e5)), 0);
    const ult = reunioes[0] || null;
    let implantacao = null;
    try { implantacao = await require('../contratos/onboarding').doCliente(db, c.id, { tenant, agora }); }
    catch (e) { avisos.push(`Implantação não lida: ${e.message}`); }
    return {
        cliente: { id: c.id, nome: c.nome, fantasia: c.fantasia, documento: c.documento, email: c.email, telefone: c.telefone, cidade: c.cidade, status: c.status, crm_contato_id: c.crm_contato_id },
        resumo: {
            crm: aberto ? { titulo: aberto.titulo, etapa: aberto.etapa, funil: aberto.funil, status: aberto.status, link: aberto.link } : null,
            negocios: crm ? crm.negocios : vinculos.map((v) => ({ id: v.crm_lead_id, titulo: v.titulo, status: v.status, link: crmLink(v.crm_lead_id) })),
            tarefas_abertas: crm ? crm.tarefasAbertas : null, tarefas_atrasadas: crm ? crm.tarefasAtrasadas : null,
            proposta: crm && crm.propostas.length ? crm.propostas[0] : null,
            contrato: vigente ? { id: vigente.id, titulo: vigente.titulo, status: vigente.status, valor_mensal: vigente.valor_mensal != null ? Number(vigente.valor_mensal) : null, fim: vigente.data_fim || null } : null,
            proxima_visita: prox ? { data: String(iso(prox.data_prevista)).slice(0, 10), contrato_id: prox.contrato_id } : null,
            financeiro: { em_aberto: pendentes.reduce((s, f) => s + valorDe(f), 0), vencido: vencidas.reduce((s, f) => s + valorDe(f), 0), contas_vencidas: vencidas.length, maior_atraso_dias: maiorAtraso },
            implantacao,
            ultima_reuniao: ult ? { id: ult.id, titulo: ult.titulo, data: String(iso(ult.data_reuniao)).slice(0, 10), status: ult.status } : null,
        },
        eventos: eventos.slice(0, 300),
        avisos,
        gerado_em: agora.toISOString(),
    };
}

module.exports = { localizar, ficha, vincularNegocio, iso, TIPOS_CRM, _usarFetch };
