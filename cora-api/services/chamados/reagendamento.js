'use strict';
/**
 * Reagendamento da visita de um chamado, com aceite da outra parte (R1 da demanda de reagendamento).
 *
 * Quem pode propor: o técnico responsável e o cliente do chamado. Quem responde é sempre a outra parte:
 *  - proposta do técnico  -> aceita ou recusa o cliente (portal);
 *  - proposta do cliente  -> aceita ou recusa o técnico responsável.
 * O escritório recebe aviso de tudo e pode cancelar um pedido parado, mas não decide no lugar de ninguém.
 * A visita (agenda_tecnico) só muda no aceite. Recusar pode trazer contraproposta, que vira um novo pedido
 * pendente para quem fez o primeiro, ligado ao anterior por contra_de.
 *
 * Regras: só visita agendada e ainda não iniciada; antecedência mínima de 2 h; no máximo 90 dias à frente;
 * um pedido pendente por chamado; o horário não pode bater com outro compromisso do técnico (conferido ao
 * propor e de novo ao aceitar); o pedido vence em 48 h ou 1 h antes da visita atual, o que vier primeiro.
 */
const crypto = require('crypto');
const Config = require('../../config');
const Auditoria = require('../auditoria');
const Agenda = require('../agenda');

const STATUS = Object.freeze({ PENDENTE: 'pendente', ACEITO: 'aceito', RECUSADO: 'recusado', CANCELADO: 'cancelado', EXPIRADO: 'expirado' });
const H = 3600000;
const ANTECEDENCIA_MIN_H = 2;
const VALIDADE_H = 48;
const HORIZONTE_DIAS = 90;
const ENCERRADOS = ['Resolvido', 'Fechado', 'Cancelado'];
const SISTEMA = { userId: 'sistema', userName: 'Sistema (reagendamento)', role: 'admin' };

let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usarMailer(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }

function erro(status, msg, code) { return Object.assign(new Error(msg), { status, code }); }
const tenantDe = (ctx) => (ctx && ctx.tenantId) || 'tnt_default';
const quando = (v) => { if (!v) return null; const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? null : d; };
const iso = (v) => { const d = quando(v); return d ? d.toISOString() : null; };
const esc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const dataBR = (v) => quando(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Papel de quem age, no vocabulário deste fluxo. */
function papelDe(ctx) {
    const p = String((ctx && ctx.papel) || '');
    if (p === 'tech' || p === 'tecnico') return 'tecnico';
    if (p === 'cliente') return 'cliente';
    return 'escritorio';
}

function paraTela(r) {
    if (!r) return null;
    return {
        id: r.id, chamadoId: r.chamado_id, agendaId: r.agenda_id, status: r.status, motivo: r.motivo,
        inicioAtual: iso(r.inicio_atual), fimAtual: iso(r.fim_atual), novoInicio: iso(r.novo_inicio), novoFim: iso(r.novo_fim),
        propostoPorPapel: r.proposto_por_papel, propostoPorNome: r.proposto_por_nome || '',
        respostaPorNome: r.resposta_por_nome || '', respostaMotivo: r.resposta_motivo || '', respondidoEm: iso(r.respondido_em),
        contraDe: r.contra_de || null, expiraEm: iso(r.expira_em), criadoEm: iso(r.criado_em),
    };
}

async function chamadoDoTenant(db, tenant, id) {
    const ch = await db.dbGet(`SELECT id, numero, titulo, cliente_id, tecnico_id, status FROM chamados
        WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ? AND COALESCE(deleted, 0) = 0`, [id, tenant]);
    if (!ch) throw erro(404, 'Chamado não encontrado.', 'CHAMADO');
    return ch;
}

/** O cliente só enxerga e age nos chamados do próprio cadastro; o técnico, nos que são dele. */
function conferirParte(ctx, ch) {
    const p = papelDe(ctx);
    if (p === 'cliente' && (!ctx.clienteId || ctx.clienteId !== ch.cliente_id)) throw erro(404, 'Chamado não encontrado.', 'CHAMADO');
    if (p === 'tecnico' && ctx.usuarioId !== ch.tecnico_id) throw erro(403, 'Só o técnico responsável pelo chamado reagenda a visita.', 'NAO_RESPONSAVEL');
    return p;
}

/** A próxima visita agendada do chamado (a que pode ser remarcada). */
async function visitaDoChamado(db, tenant, chamadoId, agora) {
    return db.dbGet(`SELECT * FROM agenda_tecnico
        WHERE chamado_id = ? AND COALESCE(tenant_id, 'tnt_default') = ? AND tipo IN ('atendimento', 'visita')
          AND status IN ('agendado', 'em_andamento') AND fim > ? ORDER BY inicio LIMIT 1`, [chamadoId, tenant, agora]);
}

async function pendenteDoChamado(db, tenant, chamadoId) {
    return db.dbGet(`SELECT * FROM chamado_reagendamentos WHERE chamado_id = ? AND COALESCE(tenant_id, 'tnt_default') = ? AND status = 'pendente'`, [chamadoId, tenant]);
}

function periodoNovo({ inicio, fim }, atual, agora) {
    const ini = quando(inicio);
    if (!ini) throw erro(400, 'Informe a nova data e hora.', 'DATAS');
    const dur = quando(atual.fim) - quando(atual.inicio);
    const f = fim ? quando(fim) : new Date(ini.getTime() + dur);
    if (!f || f <= ini) throw erro(400, 'O fim deve ser depois do início.', 'DATAS');
    if (f - ini < 15 * 60000 || f - ini > 12 * H) throw erro(400, 'A visita deve durar entre 15 minutos e 12 horas.', 'DATAS');
    if (ini < new Date(agora.getTime() + ANTECEDENCIA_MIN_H * H)) throw erro(400, `A nova data precisa ser daqui a pelo menos ${ANTECEDENCIA_MIN_H} horas.`, 'DATA_PASSADA');
    if (ini > new Date(agora.getTime() + HORIZONTE_DIAS * 24 * H)) throw erro(400, `A nova data pode ser no máximo daqui a ${HORIZONTE_DIAS} dias.`, 'DATA_LONGE');
    if (+ini === +quando(atual.inicio) && +f === +quando(atual.fim)) throw erro(400, 'A nova data é igual à atual.', 'IGUAL');
    return { ini, fim: f };
}

async function comentario(db, tenant, chamadoId, ctx, texto, dados) {
    const id = 'cm_' + crypto.createHash('sha256').update(`${chamadoId}:${texto}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 14);
    await db.dbRun(`INSERT INTO chamado_comentarios (id, chamado_id, autor_id, autor_nome, autor_papel, texto, interno, dados_json, tenant_id)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`, [id, chamadoId, ctx.usuarioId || '', ctx.nome || '', ctx.papel || '', texto, JSON.stringify(dados), tenant]);
}

// ── avisos (nunca derrubam a operação) ──────────────────────────────────────────────
async function avisarTecnico(db, tecnicoId, ch, titulo, texto) {
    if (!tecnicoId) return;
    await require('../PushService').avisarSemErro(db, tecnicoId, { titulo, texto: `${[ch.numero, ch.titulo].filter(Boolean).join(' · ').slice(0, 100)} — ${texto}`.slice(0, 190), url: 'tech/tickets.html', tag: 'reagend-' + ch.id });
}

async function avisarCliente(db, ch, { tituloPortal, textoPortal, modelo, dados, referencia }) {
    try {
        const usuarios = await db.dbAll(`SELECT id FROM portal_users WHERE cliente_id = ? AND COALESCE(ativo, 1) = 1`, [ch.cliente_id]);
        for (const u of usuarios) {
            await db.dbRun(`INSERT INTO portal_notifications (id, portal_user_id, tipo, titulo, mensagem, link) VALUES (?, ?, 'reagendamento', ?, ?, ?)`,
                ['pn_' + crypto.randomBytes(8).toString('hex'), u.id, tituloPortal, textoPortal, `tickets.html?id=${ch.id}`]);
        }
    } catch (e) { console.warn('[reagendamento] aviso no portal:', e.message); }
    try {
        const cli = await db.dbGet(`SELECT nome FROM clientes WHERE id = ?`, [ch.cliente_id]);
        await require('../mensagens').enviar(db, { modelo, cliente_id: ch.cliente_id, dados: { cliente: (cli && cli.nome) || '', chamado: ch.numero || ch.id, ...dados }, referencia });
    } catch (e) { console.warn('[reagendamento] mensagem ao cliente:', e.message); }
}

async function avisarEscritorio(ch, assunto, linha) {
    try {
        const para = String(Config.texto('CHAMADOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_REPRESENTANTE_EMAIL'))
            .split(/[,;\s]+/).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
        if (!para.length) return;
        const url = `${String(Config.texto('APP_PUBLIC_URL')).replace(/\/+$/, '')}/crm/admin/tickets.html`;
        const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:600px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">Reagendamento de visita</h2><p><b>${esc(ch.numero || ch.id)}</b> ${esc(String(ch.titulo || '').slice(0, 80))}</p><p>${linha}</p>
<p><a href="${url}">Abrir os chamados</a></p></div>`;
        await carteiro({ to: para.join(','), subject: assunto, html, text: linha.replace(/<[^>]+>/g, '') });
    } catch (e) { console.warn('[reagendamento] e-mail ao escritório:', e.message); }
}

/** Avisa a outra parte e o escritório sobre um acontecimento do pedido. */
async function avisarTodos(db, ch, r, evento, nomeQuem) {
    const resultado = { proposto: 'proposto', aceito: 'aceito', recusado: 'recusado', cancelado: 'cancelado', expirado: 'vencido sem resposta' }[evento];
    const quando_ = dataBR(r.novo_inicio);
    const tituloCurto = { proposto: 'Pedido de reagendamento', aceito: 'Reagendamento aceito', recusado: 'Reagendamento recusado', cancelado: 'Pedido de reagendamento cancelado', expirado: 'Pedido de reagendamento venceu' }[evento];
    const detalhe = evento === 'aceito' ? `Nova visita: ${quando_}.` : `Data pedida: ${quando_}.`;
    // técnico: avisa quando a ação veio do cliente ou do sistema/escritório (nunca de si mesmo)
    const origem = nomeQuem.papel;
    if (origem !== 'tecnico') await avisarTecnico(db, ch.tecnico_id || r.tecnico_id, ch, tituloCurto, `${detalhe}${r.resposta_motivo && evento === 'recusado' ? ' Motivo: ' + r.resposta_motivo : ''}`);
    if (origem !== 'cliente') {
        if (evento === 'proposto') {
            await avisarCliente(db, ch, { tituloPortal: tituloCurto, textoPortal: `${nomeQuem.nome} pediu para remarcar o atendimento para ${quando_}. Responda no chamado.`,
                modelo: 'reagendamento_proposta', dados: { quem: `O técnico ${String(nomeQuem.nome).split(' ')[0]}`, data: quando_ }, referencia: `reagend:${r.id}:proposta` });
        } else {
            await avisarCliente(db, ch, { tituloPortal: tituloCurto, textoPortal: `${detalhe}`,
                modelo: 'reagendamento_resposta', dados: { resultado, data: dataBR(evento === 'aceito' ? r.novo_inicio : r.inicio_atual) }, referencia: `reagend:${r.id}:${evento}` });
        }
    }
    await avisarEscritorio(ch, `Reagendamento ${resultado}: chamado ${ch.numero || ch.id}`,
        `${esc(nomeQuem.nome)} (${esc(nomeQuem.papel === 'escritorio' ? 'escritório' : nomeQuem.papel)}): pedido <b>${esc(resultado)}</b>. De ${esc(dataBR(r.inicio_atual))} para <b>${esc(quando_)}</b>.${r.motivo ? ' Motivo: ' + esc(r.motivo) : ''}`);
}

// ── operações ───────────────────────────────────────────────────────────────────────
async function propor(db, ctx, { chamadoId, inicio, fim = null, motivo, contraDe = null } = {}, { agora = new Date() } = {}) {
    const tenant = tenantDe(ctx);
    const ch = await chamadoDoTenant(db, tenant, chamadoId);
    const quem = conferirParte(ctx, ch);
    if (quem === 'escritorio') throw erro(403, 'Quem pede o reagendamento é o técnico ou o cliente; o escritório acompanha.', 'SO_PARTES');
    if (ENCERRADOS.includes(ch.status)) throw erro(409, 'Chamado já encerrado.', 'CHAMADO_ENCERRADO');
    const motivoLimpo = String(motivo || '').trim().slice(0, 300);
    if (motivoLimpo.length < 3) throw erro(400, 'Conte o motivo do reagendamento.', 'MOTIVO');

    const visita = await visitaDoChamado(db, tenant, ch.id, agora);
    if (!visita) throw erro(409, 'Este chamado ainda não tem visita agendada. Fale com o escritório.', 'SEM_VISITA');
    if (visita.status !== 'agendado') throw erro(409, 'A visita já começou e não pode ser remarcada.', 'VISITA_INICIADA');
    if (quando(visita.inicio) < new Date(agora.getTime() + ANTECEDENCIA_MIN_H * H)) throw erro(409, `Faltam menos de ${ANTECEDENCIA_MIN_H} horas para a visita. Fale com o escritório.`, 'MUITO_CEDO');
    if (await pendenteDoChamado(db, tenant, ch.id)) throw erro(409, 'Já existe um pedido de reagendamento aguardando resposta neste chamado.', 'JA_PENDENTE');

    const { ini, fim: f } = periodoNovo({ inicio, fim }, { inicio: visita.inicio, fim: visita.fim }, agora);
    const choques = await Agenda.conflitos(db, tenant, visita.tecnico_id, ini, f, visita.id);
    if (choques.length) throw erro(409, 'O técnico já tem outro compromisso nesse horário. Escolha outra data.', 'CONFLITO');

    const id = 'rg_' + crypto.randomBytes(8).toString('hex');
    const expira = new Date(Math.min(agora.getTime() + VALIDADE_H * H, quando(visita.inicio).getTime() - H));
    try {
        await db.dbRun(`INSERT INTO chamado_reagendamentos (id, tenant_id, chamado_id, agenda_id, tecnico_id, inicio_atual, fim_atual, novo_inicio, novo_fim, motivo, status,
                proposto_por_papel, proposto_por_id, proposto_por_nome, contra_de, expira_em, criado_em, atualizado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, ?, ?, ?, ?, ?, ?)`,
        [id, tenant, ch.id, visita.id, visita.tecnico_id, visita.inicio, visita.fim, ini, f, motivoLimpo, quem,
            ctx.usuarioId || ctx.clienteId || null, ctx.nome || '', contraDe, expira, agora, agora]);
    } catch (e) {
        // dois pedidos ao mesmo tempo: o índice único de pendente barra o segundo
        if (/ux_reagendamento_pendente|duplicate key|unique/i.test(String(e && e.message))) throw erro(409, 'Outro pedido de reagendamento acabou de ser registrado neste chamado. Atualize a tela e responda a ele.', 'JA_PENDENTE');
        throw e;
    }
    const r = await db.dbGet(`SELECT * FROM chamado_reagendamentos WHERE id = ?`, [id]);
    await comentario(db, tenant, ch.id, ctx, `Reagendamento proposto (${quem === 'tecnico' ? 'técnico' : 'cliente'}): de ${dataBR(r.inicio_atual)} para ${dataBR(r.novo_inicio)}. Motivo: ${motivoLimpo}`, { tipo: 'reagendamento', evento: 'proposto', id });
    await Auditoria.registrar(db, { acao: 'reagendamento_proposto', usuarioId: ctx.usuarioId || ctx.clienteId, usuarioNome: ctx.nome || '', entidade: 'chamado', entidadeId: ch.id,
        detalhes: { id, de: iso(r.inicio_atual), para: iso(r.novo_inicio), motivo: motivoLimpo, por: quem, contraDe } });
    await avisarTodos(db, ch, r, 'proposto', { papel: quem, nome: ctx.nome || '' });
    return paraTela(r);
}

/** A outra parte responde: aceitar muda a visita; recusar pode trazer contraproposta { inicio, fim?, motivo? }. */
async function responder(db, ctx, { id, aceitar, motivo = '', contraproposta = null } = {}, { agora = new Date() } = {}) {
    const tenant = tenantDe(ctx);
    const r = await db.dbGet(`SELECT * FROM chamado_reagendamentos WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [id, tenant]);
    if (!r) throw erro(404, 'Pedido de reagendamento não encontrado.', 'PEDIDO');
    const ch = await chamadoDoTenant(db, tenant, r.chamado_id);
    const quem = conferirParte(ctx, ch);
    if (quem === 'escritorio') throw erro(403, 'Quem responde é a outra parte: o cliente ou o técnico responsável.', 'SO_PARTES');
    if (quem === r.proposto_por_papel) throw erro(403, 'Você fez este pedido; quem responde é a outra parte. Para desistir, cancele o pedido.', 'MESMA_PARTE');
    if (r.status !== STATUS.PENDENTE) throw erro(409, 'Este pedido já foi respondido.', 'JA_RESPONDIDO');
    if (quando(r.expira_em) <= agora) {
        await db.dbRun(`UPDATE chamado_reagendamentos SET status = 'expirado', atualizado_em = ? WHERE id = ? AND status = 'pendente'`, [agora, r.id]);
        throw erro(409, 'Este pedido venceu sem resposta. Faça um novo pedido.', 'EXPIRADO');
    }
    const motivoLimpo = String(motivo || '').trim().slice(0, 300);

    if (aceitar) {
        const bloco = await db.dbGet(`SELECT * FROM agenda_tecnico WHERE id = ?`, [r.agenda_id]);
        if (!bloco || bloco.status !== 'agendado' || +quando(bloco.inicio) !== +quando(r.inicio_atual)) {
            await db.dbRun(`UPDATE chamado_reagendamentos SET status = 'cancelado', resposta_motivo = ?, atualizado_em = ? WHERE id = ? AND status = 'pendente'`, ['A visita mudou antes da resposta.', agora, r.id]);
            throw erro(409, 'A visita mudou antes da sua resposta. Faça um novo pedido.', 'VISITA_MUDOU');
        }
        if (quando(r.novo_inicio) < new Date(agora.getTime() + H)) throw erro(409, 'A data pedida já passou ou está muito perto. Recuse e proponha outra.', 'DATA_PASSADA');
        const choques = await Agenda.conflitos(db, tenant, bloco.tecnico_id, r.novo_inicio, r.novo_fim, bloco.id);
        if (choques.length) throw erro(409, 'O técnico já tem outro compromisso nesse horário. Recuse e proponha outra data.', 'CONFLITO');
        const claim = await db.dbRun(`UPDATE chamado_reagendamentos SET status = 'aceito', resposta_por_id = ?, resposta_por_nome = ?, resposta_motivo = ?, respondido_em = ?, atualizado_em = ?
            WHERE id = ? AND status = 'pendente'`, [ctx.usuarioId || ctx.clienteId || null, ctx.nome || '', motivoLimpo || null, agora, agora, r.id]);
        if (!claim || !claim.changes) throw erro(409, 'Este pedido já foi respondido.', 'JA_RESPONDIDO');
        try {
            await Agenda.atualizar(db, tenant, bloco.id, { inicio: r.novo_inicio, fim: r.novo_fim, avisar_cliente: false }, SISTEMA, { agora });
        } catch (e) {
            await db.dbRun(`UPDATE chamado_reagendamentos SET status = 'pendente', respondido_em = NULL, atualizado_em = ? WHERE id = ? AND status = 'aceito'`, [agora, r.id]);
            throw e;
        }
        const aceito = await db.dbGet(`SELECT * FROM chamado_reagendamentos WHERE id = ?`, [r.id]);
        await comentario(db, tenant, ch.id, ctx, `Reagendamento aceito (${quem === 'tecnico' ? 'técnico' : 'cliente'}): visita remarcada de ${dataBR(r.inicio_atual)} para ${dataBR(r.novo_inicio)}.${motivoLimpo ? ' ' + motivoLimpo : ''}`, { tipo: 'reagendamento', evento: 'aceito', id: r.id });
        await Auditoria.registrar(db, { acao: 'reagendamento_aceito', usuarioId: ctx.usuarioId || ctx.clienteId, usuarioNome: ctx.nome || '', entidade: 'chamado', entidadeId: ch.id,
            detalhes: { id: r.id, de: iso(r.inicio_atual), para: iso(r.novo_inicio), por: quem } });
        await avisarTodos(db, ch, aceito, 'aceito', { papel: quem, nome: ctx.nome || '' });
        return { pedido: paraTela(aceito), contraproposta: null };
    }

    const claim = await db.dbRun(`UPDATE chamado_reagendamentos SET status = 'recusado', resposta_por_id = ?, resposta_por_nome = ?, resposta_motivo = ?, respondido_em = ?, atualizado_em = ?
        WHERE id = ? AND status = 'pendente'`, [ctx.usuarioId || ctx.clienteId || null, ctx.nome || '', motivoLimpo || null, agora, agora, r.id]);
    if (!claim || !claim.changes) throw erro(409, 'Este pedido já foi respondido.', 'JA_RESPONDIDO');
    const recusado = await db.dbGet(`SELECT * FROM chamado_reagendamentos WHERE id = ?`, [r.id]);
    await comentario(db, tenant, ch.id, ctx, `Reagendamento recusado (${quem === 'tecnico' ? 'técnico' : 'cliente'}).${motivoLimpo ? ' Motivo: ' + motivoLimpo : ''}`, { tipo: 'reagendamento', evento: 'recusado', id: r.id });
    await Auditoria.registrar(db, { acao: 'reagendamento_recusado', usuarioId: ctx.usuarioId || ctx.clienteId, usuarioNome: ctx.nome || '', entidade: 'chamado', entidadeId: ch.id,
        detalhes: { id: r.id, motivo: motivoLimpo, por: quem } });
    await avisarTodos(db, ch, recusado, 'recusado', { papel: quem, nome: ctx.nome || '' });
    let contra = null;
    if (contraproposta && contraproposta.inicio) {
        try {
            contra = await propor(db, ctx, { chamadoId: ch.id, inicio: contraproposta.inicio, fim: contraproposta.fim || null,
                motivo: contraproposta.motivo || motivoLimpo || 'Contraproposta', contraDe: r.id }, { agora });
        } catch (e) {
            // a recusa já valeu; a contraproposta inválida volta para a tela explicando o motivo
            e.recusado = true; throw e;
        }
    }
    return { pedido: paraTela(recusado), contraproposta: contra };
}

/** Quem pediu desiste (ou o escritório cancela um pedido parado). */
async function cancelar(db, ctx, { id, motivo = '' } = {}, { agora = new Date() } = {}) {
    const tenant = tenantDe(ctx);
    const r = await db.dbGet(`SELECT * FROM chamado_reagendamentos WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [id, tenant]);
    if (!r) throw erro(404, 'Pedido de reagendamento não encontrado.', 'PEDIDO');
    const ch = await chamadoDoTenant(db, tenant, r.chamado_id);
    const quem = conferirParte(ctx, ch);
    if (quem !== 'escritorio' && quem !== r.proposto_por_papel) throw erro(403, 'Só quem fez o pedido pode cancelá-lo.', 'NAO_E_SEU');
    if (r.status !== STATUS.PENDENTE) throw erro(409, 'Este pedido já foi respondido.', 'JA_RESPONDIDO');
    const motivoLimpo = String(motivo || '').trim().slice(0, 300);
    const claim = await db.dbRun(`UPDATE chamado_reagendamentos SET status = 'cancelado', resposta_por_id = ?, resposta_por_nome = ?, resposta_motivo = ?, respondido_em = ?, atualizado_em = ?
        WHERE id = ? AND status = 'pendente'`, [ctx.usuarioId || ctx.clienteId || null, ctx.nome || '', motivoLimpo || null, agora, agora, r.id]);
    if (!claim || !claim.changes) throw erro(409, 'Este pedido já foi respondido.', 'JA_RESPONDIDO');
    const feito = await db.dbGet(`SELECT * FROM chamado_reagendamentos WHERE id = ?`, [r.id]);
    await comentario(db, tenant, ch.id, ctx, `Pedido de reagendamento cancelado${quem === 'escritorio' ? ' pelo escritório' : ''}.${motivoLimpo ? ' Motivo: ' + motivoLimpo : ''}`, { tipo: 'reagendamento', evento: 'cancelado', id: r.id });
    await Auditoria.registrar(db, { acao: 'reagendamento_cancelado', usuarioId: ctx.usuarioId || ctx.clienteId, usuarioNome: ctx.nome || '', entidade: 'chamado', entidadeId: ch.id, detalhes: { id: r.id, por: quem, motivo: motivoLimpo } });
    await avisarTodos(db, ch, feito, 'cancelado', { papel: quem, nome: ctx.nome || '' });
    return paraTela(feito);
}

/** Estado do reagendamento de um chamado para as telas. */
async function doChamado(db, ctx, chamadoId, { agora = new Date() } = {}) {
    const tenant = tenantDe(ctx);
    const ch = await chamadoDoTenant(db, tenant, chamadoId);
    const quem = papelDe(ctx);
    if (quem === 'cliente' && (!ctx.clienteId || ctx.clienteId !== ch.cliente_id)) throw erro(404, 'Chamado não encontrado.', 'CHAMADO');
    const visita = ENCERRADOS.includes(ch.status) ? null : await visitaDoChamado(db, tenant, ch.id, agora);
    const pendente = await pendenteDoChamado(db, tenant, ch.id);
    const historico = await db.dbAll(`SELECT * FROM chamado_reagendamentos WHERE chamado_id = ? AND COALESCE(tenant_id, 'tnt_default') = ? ORDER BY criado_em DESC, id DESC LIMIT 50`, [ch.id, tenant]);
    const souDono = quem === 'cliente' || (quem === 'tecnico' && ctx.usuarioId === ch.tecnico_id);
    const podeSolicitar = !!visita && visita.status === 'agendado' && !pendente && souDono
        && quando(visita.inicio) >= new Date(agora.getTime() + ANTECEDENCIA_MIN_H * H);
    return {
        chamadoId: ch.id,
        visita: visita ? { id: visita.id, inicio: iso(visita.inicio), fim: iso(visita.fim), status: visita.status } : null,
        pendente: paraTela(pendente),
        historico: historico.map(paraTela),
        podeSolicitar,
        podeResponder: !!pendente && souDono && pendente.proposto_por_papel !== quem && quando(pendente.expira_em) > agora,
        podeCancelar: !!pendente && (quem === 'escritorio' || (souDono && pendente.proposto_por_papel === quem)),
        antecedenciaMinH: ANTECEDENCIA_MIN_H,
    };
}

/** Rotina: pedidos sem resposta que passaram da validade viram "expirado" e quem pediu é avisado. */
async function expirar(db, { agora = new Date() } = {}) {
    const vencidos = await db.dbAll(`SELECT * FROM chamado_reagendamentos WHERE status = 'pendente' AND expira_em <= ? ORDER BY expira_em LIMIT 500`, [agora]);
    let n = 0;
    for (const r of vencidos) {
        try {
            const claim = await db.dbRun(`UPDATE chamado_reagendamentos SET status = 'expirado', atualizado_em = ? WHERE id = ? AND status = 'pendente'`, [agora, r.id]);
            if (!claim || !claim.changes) continue;
            n++;
            const ch = await db.dbGet(`SELECT id, numero, titulo, cliente_id, tecnico_id FROM chamados WHERE id = ?`, [r.chamado_id]);
            if (!ch) continue;
            const atualizado = { ...r, status: 'expirado' };
            await Auditoria.registrar(db, { acao: 'reagendamento_expirado', usuarioId: 'sistema', usuarioNome: 'Sistema', entidade: 'chamado', entidadeId: ch.id, detalhes: { id: r.id } });
            // quem pediu recebe o aviso: o sistema age "como" a outra parte
            await avisarTodos(db, ch, atualizado, 'expirado', { papel: r.proposto_por_papel === 'tecnico' ? 'cliente' : 'tecnico', nome: 'Sistema' });
        } catch (e) { console.warn('[reagendamento] expirar', r.id, e.message); }
    }
    return { expirados: n };
}

module.exports = { STATUS, ANTECEDENCIA_MIN_H, VALIDADE_H, propor, responder, cancelar, doChamado, expirar, _usarMailer };
