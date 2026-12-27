/**
 * Onda 2 — PMOC completo na visita preventiva do contrato.
 *
 * - Checklist por equipamento dentro da visita (visita_checklist). Itens: os de checklist_pmoc do tipo
 *   PMOC_CHECKLIST_TIPO (padrão "Mensal"), ou a lista padrão abaixo (Lei 13.589/2018, Portaria MS 3.523/98,
 *   ABNT NBR 13971). Resultado: ok | corrigido | nao_conforme | nao_aplica, com observação/medição.
 * - Relatório PDF da visita, gerado quando o chamado da visita é resolvido (ou na hora, pela equipe),
 *   guardado em contrato_documentos (tipo 'relatorio_pmoc') com responsável técnico e ART.
 * - ART do PMOC por contrato: número, responsável técnico (CREA/CFT), validade e o PDF (tipo 'art').
 * - Portal do cliente: lista e baixa relatórios e ART dos próprios contratos.
 */
const crypto = require('crypto');
const Config = require('../../config');

const RESULTADOS = { ok: 'Conforme', corrigido: 'Corrigido na visita', nao_conforme: 'Não conforme', nao_aplica: 'Não se aplica' };
const ITENS_PADRAO = [
    ['Filtros', 'Limpeza ou troca dos filtros de ar'],
    ['Higiene', 'Limpeza da bandeja de condensado e desobstrução do dreno'],
    ['Higiene', 'Limpeza da serpentina da evaporadora'],
    ['Higiene', 'Limpeza do gabinete, grelhas de insuflamento e retorno'],
    ['Higiene', 'Ausência de odores, umidade e focos de fungos'],
    ['Mecânica', 'Ruídos e vibrações anormais'],
    ['Elétrica', 'Conexões elétricas e aperto de terminais'],
    ['Elétrica', 'Corrente do compressor (anotar em A)'],
    ['Desempenho', 'Temperatura de insuflamento e retorno (anotar em °C)'],
    ['Refrigeração', 'Vazamento de fluido refrigerante'],
    ['Condensadora', 'Limpeza da condensadora (unidade externa)'],
    ['Controle', 'Controle remoto / termostato funcionando'],
];

function erro(status, msg, code) { return Object.assign(new Error(msg), { status, code }); }
const iso = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const dataBr = (v) => { const d = iso(v); return d ? d.split('-').reverse().join('/') : '—'; };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const quem = (u) => (u && (u.userName || u.nome || u.userId)) || 'equipe';

async function itensDoChecklist(db) {
    const tipo = Config.texto('PMOC_CHECKLIST_TIPO');
    const rows = await db.dbAll(`SELECT id, item_descricao, item_categoria FROM checklist_pmoc WHERE tipo_manutencao = ? AND ativo = 1 ORDER BY item_ordem, id`, [tipo]).catch(() => []);
    if (rows.length) return rows.map((r) => ({ chave: `cp${r.id}`, descricao: r.item_descricao, categoria: r.item_categoria || '' }));
    return ITENS_PADRAO.map(([categoria, descricao], i) => ({ chave: `p${i + 1}`, descricao, categoria }));
}

async function visitaDoTenant(db, tenant, visitaId) {
    const v = await db.dbGet(`SELECT * FROM contrato_visitas WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [visitaId, tenant]);
    if (!v) throw erro(404, 'Visita não encontrada.', 'VISITA_NAO_ENCONTRADA');
    return v;
}

async function visitaDoChamado(db, tenant, chamadoId) {
    const v = await db.dbGet(`SELECT id FROM contrato_visitas WHERE chamado_id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [chamadoId, tenant]);
    if (!v) throw erro(404, 'Este chamado não é de visita preventiva do contrato.', 'SEM_VISITA');
    return v.id;
}

function equipamentosDaVisita(v) {
    try { return JSON.parse(v.equipamentos_json || '[]') || []; } catch (_) { return []; }
}

/** Checklist da visita, por equipamento, com o que já foi preenchido. */
async function checklist(db, tenant, visitaId) {
    const v = await visitaDoTenant(db, tenant, visitaId);
    const c = await db.dbGet(`SELECT id, tipo_contrato, cliente_id, pmoc_rt_nome, pmoc_rt_registro, pmoc_art_numero, pmoc_art_validade FROM contratos WHERE id = ?`, [v.contrato_id]);
    const cli = await db.dbGet(`SELECT nome, endereco, cidade FROM clientes WHERE id = ?`, [v.cliente_id]);
    const ch = v.chamado_id ? await db.dbGet(`SELECT ch.numero, ch.status, COALESCE(u.name, u.nome) AS tecnico FROM chamados ch LEFT JOIN usuarios u ON u.id = ch.tecnico_id WHERE ch.id = ?`, [v.chamado_id]) : null;
    const itens = await itensDoChecklist(db);
    const feitos = await db.dbAll(`SELECT * FROM visita_checklist WHERE visita_id = ?`, [visitaId]);
    const mapa = new Map(feitos.map((f) => [`${f.equipamento_id}|${f.item_chave}`, f]));
    const equipamentos = equipamentosDaVisita(v).map((e) => {
        const linhas = itens.map((it) => {
            const f = mapa.get(`${e.id}|${it.chave}`);
            return { chave: it.chave, descricao: it.descricao, categoria: it.categoria, resultado: f ? f.resultado : null, observacao: f ? f.observacao : null,
                executado_por: f ? f.executado_por : null, executado_em: f ? f.executado_em : null };
        });
        const preenchidos = linhas.filter((l) => l.resultado).length;
        return { ...e, itens: linhas, preenchidos, total: linhas.length, nao_conformes: linhas.filter((l) => l.resultado === 'nao_conforme').length };
    });
    const total = equipamentos.reduce((s, e) => s + e.total, 0);
    const preenchidos = equipamentos.reduce((s, e) => s + e.preenchidos, 0);
    const doc = v.relatorio_doc_id ? await db.dbGet(`SELECT id, nome, criado_em FROM contrato_documentos WHERE id = ?`, [v.relatorio_doc_id]) : null;
    return {
        visita: { id: v.id, data_prevista: iso(v.data_prevista), status: v.status, contrato_id: v.contrato_id, chamado_id: v.chamado_id,
            chamado_numero: ch && ch.numero, chamado_status: ch && ch.status, tecnico: ch && ch.tecnico },
        cliente: cli ? { nome: cli.nome, endereco: [cli.endereco, cli.cidade].filter(Boolean).join(', ') } : null,
        pmoc: c && c.tipo_contrato === 'pmoc',
        responsavel: c ? { nome: c.pmoc_rt_nome || null, registro: c.pmoc_rt_registro || null, art: c.pmoc_art_numero || null, art_validade: iso(c.pmoc_art_validade) } : null,
        resultados: RESULTADOS,
        equipamentos,
        progresso: { preenchidos, total, pct: total ? Math.round((preenchidos / total) * 100) : 0 },
        relatorio: doc ? { id: doc.id, nome: doc.nome, gerado_em: doc.criado_em } : null,
    };
}

/** Grava o checklist de um equipamento (substitui o que havia para os itens enviados). */
async function salvar(db, tenant, visitaId, equipamentoId, itens = [], usuario = {}, { agora = new Date() } = {}) {
    const v = await visitaDoTenant(db, tenant, visitaId);
    if (v.status === 'cancelada') throw erro(409, 'Visita cancelada não recebe checklist.', 'VISITA_CANCELADA');
    if (!equipamentosDaVisita(v).some((e) => e.id === equipamentoId)) throw erro(404, 'Equipamento não faz parte desta visita.', 'EQUIPAMENTO_FORA');
    const validos = new Set((await itensDoChecklist(db)).map((i) => i.chave));
    if (!Array.isArray(itens) || !itens.length) throw erro(400, 'Envie ao menos um item do checklist.', 'SEM_ITENS');
    let gravados = 0;
    for (const it of itens) {
        if (!validos.has(it.chave)) throw erro(400, `Item de checklist desconhecido: ${it.chave}.`, 'ITEM_INVALIDO');
        if (it.resultado != null && it.resultado !== '' && !RESULTADOS[it.resultado]) throw erro(400, 'Resultado inválido.', 'RESULTADO_INVALIDO');
        if (it.resultado === 'nao_conforme' && !String(it.observacao || '').trim()) throw erro(400, 'Descreva a não conformidade na observação.', 'OBS_OBRIGATORIA');
        await db.dbRun(`DELETE FROM visita_checklist WHERE visita_id = ? AND equipamento_id = ? AND item_chave = ?`, [visitaId, equipamentoId, it.chave]);
        if (!it.resultado) continue;
        await db.dbRun(`INSERT INTO visita_checklist (id, tenant_id, visita_id, equipamento_id, item_chave, resultado, observacao, executado_por, executado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ['vck_' + crypto.randomBytes(8).toString('hex'), tenant, visitaId, equipamentoId, it.chave, it.resultado, String(it.observacao || '').trim().slice(0, 500) || null, quem(usuario), agora]);
        gravados++;
    }
    return { gravados, ...(await checklist(db, tenant, visitaId)).progresso };
}

/** Gera (ou refaz) o relatório PDF da visita. */
async function gerarRelatorio(db, tenant, visitaId, usuario = {}, { agora = new Date() } = {}) {
    const d = await checklist(db, tenant, visitaId);
    const v = d.visita;
    const realizada = await db.dbGet(`SELECT realizada_em FROM contrato_visitas WHERE id = ?`, [visitaId]);
    const partes = [
        `<h1>Relatório de manutenção preventiva${d.pmoc ? ' — PMOC' : ''}</h1>`,
        `<p>Cliente: ${esc(d.cliente ? d.cliente.nome : '—')}${d.cliente && d.cliente.endereco ? ` — ${esc(d.cliente.endereco)}` : ''}</p>`,
        `<p>Contrato ${esc(v.contrato_id)} · Visita prevista para ${dataBr(v.data_prevista)}${realizada && realizada.realizada_em ? ` · realizada em ${dataBr(realizada.realizada_em)}` : ''}${v.chamado_numero ? ` · chamado ${esc(v.chamado_numero)}` : ''}</p>`,
        `<p>Técnico: ${esc(v.tecnico || '—')}</p>`,
    ];
    if (d.pmoc) {
        const r = d.responsavel || {};
        partes.push(`<p>Responsável técnico: ${esc(r.nome || 'não informado')}${r.registro ? ` (${esc(r.registro)})` : ''} · ART ${esc(r.art || 'não informada')}${r.art_validade ? ` válida até ${dataBr(r.art_validade)}` : ''}</p>`);
        partes.push('<p>Plano conforme a Lei 13.589/2018 e a Portaria MS 3.523/1998 (qualidade do ar interior, ANVISA RE 9/2003).</p>');
    }
    const nc = [];
    for (const e of d.equipamentos) {
        partes.push(`<h2>${esc(e.nome)}${e.local ? ` — ${esc(e.local)}` : ''}${e.btu ? ` — ${esc(e.btu)} BTU/h` : ''}</h2>`);
        for (const l of e.itens) {
            const res = l.resultado ? RESULTADOS[l.resultado] : 'Não executado';
            partes.push(`<li>${esc(l.descricao)}: ${res}${l.observacao ? ` — ${esc(l.observacao)}` : ''}</li>`);
            if (l.resultado === 'nao_conforme') nc.push(`${e.nome}${e.local ? ` (${e.local})` : ''}: ${l.descricao} — ${l.observacao || ''}`);
        }
    }
    if (!d.equipamentos.length) partes.push('<p>Nenhum equipamento cadastrado para esta visita.</p>');
    partes.push('<h2>Resumo</h2>');
    partes.push(`<p>Itens verificados: ${d.progresso.preenchidos} de ${d.progresso.total}. Não conformidades: ${nc.length}.</p>`);
    nc.forEach((t) => partes.push(`<li>${esc(t)}</li>`));
    partes.push(`<p>Documento gerado pelo ERP Renostter em ${new Date(agora).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.</p>`);
    const { htmlParaPdf } = require('../rh/contratoPdf');
    const pdf = Buffer.from(await htmlParaPdf(partes.join('\n'), { titulo: `Relatório PMOC ${dataBr(v.data_prevista)}` }));
    const nome = `Relatorio-${d.pmoc ? 'PMOC' : 'preventiva'}-${v.contrato_id}-${iso(v.data_prevista)}.pdf`;
    const id = 'doc_' + crypto.randomBytes(8).toString('hex');
    await db.dbRun(`INSERT INTO contrato_documentos (id, tenant_id, contrato_id, tipo, nome, tamanho, sha256, conteudo_base64, criado_em)
        VALUES (?, ?, ?, 'relatorio_pmoc', ?, ?, ?, ?, ?)`,
    [id, tenant, v.contrato_id, nome, pdf.length, crypto.createHash('sha256').update(pdf).digest('hex'), pdf.toString('base64'), agora]);
    const antigo = await db.dbGet(`SELECT relatorio_doc_id FROM contrato_visitas WHERE id = ?`, [visitaId]);
    await db.dbRun(`UPDATE contrato_visitas SET relatorio_doc_id = ? WHERE id = ?`, [id, visitaId]);
    if (antigo && antigo.relatorio_doc_id) await db.dbRun(`DELETE FROM contrato_documentos WHERE id = ? AND tipo = 'relatorio_pmoc'`, [antigo.relatorio_doc_id]);
    return { id, nome, tamanho: pdf.length, nao_conformidades: nc.length, por: quem(usuario) };
}

/** ART e responsável técnico do PMOC do contrato. */
async function salvarArt(db, tenant, contratoId, dados = {}, usuario = {}, { agora = new Date() } = {}) {
    const c = await db.dbGet(`SELECT id FROM contratos WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [contratoId, tenant]);
    if (!c) throw erro(404, 'Contrato não encontrado.', 'CONTRATO_NAO_ENCONTRADO');
    const nome = String(dados.rt_nome || '').trim(), numero = String(dados.art_numero || '').trim();
    if (!nome || !numero) throw erro(400, 'Informe o responsável técnico e o número da ART.', 'ART_INCOMPLETA');
    const validade = dados.art_validade ? iso(dados.art_validade) : null;
    if (validade && !/^\d{4}-\d{2}-\d{2}$/.test(validade)) throw erro(400, 'Validade inválida.', 'VALIDADE_INVALIDA');
    await db.dbRun(`UPDATE contratos SET pmoc_rt_nome = ?, pmoc_rt_registro = ?, pmoc_art_numero = ?, pmoc_art_validade = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [nome.slice(0, 120), String(dados.rt_registro || '').trim().slice(0, 60) || null, numero.slice(0, 60), validade, contratoId]);
    let documento = null;
    if (dados.arquivo_base64) {
        const b64 = String(dados.arquivo_base64).replace(/^data:application\/pdf;base64,/, '');
        const buf = Buffer.from(b64, 'base64');
        if (buf.length < 100 || buf.slice(0, 4).toString() !== '%PDF') throw erro(400, 'A ART deve ser um arquivo PDF.', 'ART_NAO_PDF');
        if (buf.length > 5 * 1024 * 1024) throw erro(413, 'O PDF da ART passa de 5 MB.', 'ART_GRANDE');
        await db.dbRun(`DELETE FROM contrato_documentos WHERE contrato_id = ? AND tipo = 'art'`, [contratoId]);
        documento = 'doc_' + crypto.randomBytes(8).toString('hex');
        await db.dbRun(`INSERT INTO contrato_documentos (id, tenant_id, contrato_id, tipo, nome, tamanho, sha256, conteudo_base64, criado_em) VALUES (?, ?, ?, 'art', ?, ?, ?, ?, ?)`,
            [documento, tenant, contratoId, `ART-${numero.replace(/[^\w.-]+/g, '_')}.pdf`, buf.length, crypto.createHash('sha256').update(buf).digest('hex'), buf.toString('base64'), agora]);
    }
    await require('./esteira').registrarEvento(db, tenant, contratoId, 'pmoc_art', { usuario: { nome: quem(usuario) }, nota: `ART ${numero} — RT ${nome}${validade ? ` (válida até ${dataBr(validade)})` : ''}.` }).catch(() => {});
    return documentosDoContrato(db, tenant, contratoId);
}

async function documentosDoContrato(db, tenant, contratoId) {
    const c = await db.dbGet(`SELECT id, pmoc_rt_nome, pmoc_rt_registro, pmoc_art_numero, pmoc_art_validade FROM contratos WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [contratoId, tenant]);
    if (!c) throw erro(404, 'Contrato não encontrado.', 'CONTRATO_NAO_ENCONTRADO');
    const docs = await db.dbAll(`SELECT d.id, d.tipo, d.nome, d.tamanho, d.criado_em, v.data_prevista FROM contrato_documentos d
        LEFT JOIN contrato_visitas v ON v.relatorio_doc_id = d.id
        WHERE d.contrato_id = ? AND d.tipo IN ('relatorio_pmoc', 'art') ORDER BY d.criado_em DESC`, [contratoId]);
    return {
        responsavel: { nome: c.pmoc_rt_nome, registro: c.pmoc_rt_registro, art: c.pmoc_art_numero, art_validade: iso(c.pmoc_art_validade) },
        art: docs.find((d) => d.tipo === 'art') || null,
        relatorios: docs.filter((d) => d.tipo === 'relatorio_pmoc').map((d) => ({ id: d.id, nome: d.nome, tamanho: d.tamanho, visita: iso(d.data_prevista), gerado_em: d.criado_em })),
    };
}

async function pdf(db, tenant, docId) {
    const d = await db.dbGet(`SELECT nome, conteudo_base64 FROM contrato_documentos WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ? AND tipo IN ('relatorio_pmoc', 'art')`, [docId, tenant]);
    if (!d) throw erro(404, 'Documento não encontrado.', 'SEM_DOCUMENTO');
    return { pdf: Buffer.from(d.conteudo_base64, 'base64'), nome: d.nome };
}

/** Portal: relatórios e ART dos contratos do cliente. */
async function doCliente(db, clienteId) {
    const contratos = await db.dbAll(`SELECT id, titulo, tipo_contrato, tenant_id, pmoc_rt_nome, pmoc_rt_registro, pmoc_art_numero, pmoc_art_validade FROM contratos WHERE cliente_id = ? ORDER BY data_inicio DESC`, [clienteId]);
    const out = [];
    for (const c of contratos) {
        const docs = await db.dbAll(`SELECT d.id, d.tipo, d.nome, d.criado_em, v.data_prevista FROM contrato_documentos d LEFT JOIN contrato_visitas v ON v.relatorio_doc_id = d.id
            WHERE d.contrato_id = ? AND d.tipo IN ('relatorio_pmoc', 'art') ORDER BY d.criado_em DESC LIMIT 36`, [c.id]);
        if (!docs.length && !c.pmoc_art_numero) continue;
        out.push({
            contrato_id: c.id, titulo: c.titulo, pmoc: c.tipo_contrato === 'pmoc',
            responsavel: c.pmoc_rt_nome ? { nome: c.pmoc_rt_nome, registro: c.pmoc_rt_registro, art: c.pmoc_art_numero, art_validade: iso(c.pmoc_art_validade) } : null,
            documentos: docs.map((d) => ({ id: d.id, tipo: d.tipo, nome: d.nome, visita: iso(d.data_prevista), gerado_em: d.criado_em })),
        });
    }
    return out;
}

async function pdfDoCliente(db, clienteId, docId) {
    const d = await db.dbGet(`SELECT d.nome, d.conteudo_base64 FROM contrato_documentos d JOIN contratos c ON c.id = d.contrato_id
        WHERE d.id = ? AND c.cliente_id = ? AND d.tipo IN ('relatorio_pmoc', 'art')`, [docId, clienteId]);
    if (!d) throw erro(404, 'Documento não encontrado.', 'SEM_DOCUMENTO');
    return { pdf: Buffer.from(d.conteudo_base64, 'base64'), nome: d.nome };
}

/** Chamado da visita resolvido → relatório automático (não derruba a rotina). */
async function aoRealizarVisita(db, visitaId) {
    try {
        const v = await db.dbGet(`SELECT tenant_id FROM contrato_visitas WHERE id = ?`, [visitaId]);
        return await gerarRelatorio(db, (v && v.tenant_id) || 'tnt_default', visitaId, { nome: 'Rotina automática' });
    } catch (e) {
        console.warn('[pmoc] relatório da visita', visitaId, e.message);
        return null;
    }
}

module.exports = { RESULTADOS, ITENS_PADRAO, checklist, salvar, gerarRelatorio, salvarArt, documentosDoContrato, pdf, doCliente, pdfDoCliente, aoRealizarVisita, visitaDoChamado };
