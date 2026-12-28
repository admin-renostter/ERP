/**
 * Comercial integrado — Fase 2: reuniões comerciais com ata automática.
 *
 * Fluxo (tela admin/reunioes.html):
 *   1. Gravar (computador ou celular) ou enviar um arquivo de áudio, SÓ com o consentimento confirmado;
 *      sem consentimento, a reunião entra só com anotações escritas.
 *   2. Rotina (a cada 2 min): transcreve no próprio servidor (transcricao.js) e APAGA O ÁUDIO em seguida;
 *      a IA escreve a ata (ata.js). Status: recebida → transcrita → aguardando_revisao (ou erro, com nova tentativa).
 *   3. A pessoa revisa e corrige a ata na tela e aprova.
 *   4. Aprovada: cada ação da Renostter vira uma tarefa no negócio do CRM (POST /api/v1/tasks, com chave de
 *      idempotência: repetir não duplica); se o cliente pediu proposta e nenhuma ação fala dela, entra a tarefa
 *      "Enviar proposta". O negócio recebe o resumo no campo "Última reunião (ERP)" (PATCH custom_fields, que o CRM
 *      mescla campo a campo). Sem negócio ou sem token do CRM, a ata fica só no ERP.
 * Fase B (CRM comercial): o negócio é escolhido por busca do contato (buscarNegocios) — ou chega pelo atalho
 * "Gravar reunião (ERP)" do card, com e-mail, telefone e nome — em vez de colar o link.
 * Retenção (diária): áudio que sobrou é apagado em REUNIOES_AUDIO_MAX_DIAS (7); transcrição em REUNIOES_TRANSCRICAO_DIAS (365).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Auditoria = require('../auditoria');
const Eventos = require('../eventos');
const Ata = require('./ata');
const Transcricao = require('./transcricao');

const STATUS = ['agendada', 'cancelada', 'recebida', 'transcrita', 'aguardando_revisao', 'aprovada', 'enviada_crm', 'erro'];
const Meet = require('./googleMeet');
const Config = require('../../config');
const MAX_TENTATIVAS = 4;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function erro(codigo, msg, status = 400) { return Object.assign(new Error(msg), { code: codigo, status }); }
const novoId = () => `reu_${crypto.randomBytes(8).toString('hex')}`;
const pasta = () => Config.texto('REUNIOES_DIR') || path.join(__dirname, '..', '..', 'uploads', 'reunioes');
const appUrl = () => String(Config.texto('APP_PUBLIC_URL')).replace(/\/+$/, '');
const crmBase = () => String(Config.texto('CRM_API_URL')).replace(/\/+$/, '');
const txt = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
function hojeSP(agora = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}

/* ---------- envio (os testes trocam) ---------- */
let enviarCrm = (url, opts) => fetch(url, opts);
let carteiro = (m) => require('../Mailer').enviarEmail(m);
function _usar({ fetchCrm, mailer } = {}) {
    enviarCrm = fetchCrm || ((url, opts) => fetch(url, opts));
    carteiro = mailer || ((m) => require('../Mailer').enviarEmail(m));
}

/** Aceita o link do negócio no CRM (…/app/kanban/…?lead=<uuid>, …/leads/<uuid>) ou o próprio id. */
function leadDoTexto(v) {
    const m = String(v || '').match(UUID);
    return m ? m[0].toLowerCase() : null;
}

const EXT = { 'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/aac': '.aac', 'video/webm': '.webm', 'video/mp4': '.m4a' };

/** Nova reunião. `arquivo` = { buffer, mimetype, size } (multer) ou nada (só anotações). */
async function criar(db, { tenant = 'tnt_default', usuario = {}, campos = {}, arquivo = null, agora = new Date() } = {}) {
    const consentiu = ['sim', 'true', '1', true].includes(campos.consentimento);
    const anotacoes = txt(campos.anotacoes, 60000);
    if (arquivo && !consentiu) throw erro('REUNIAO_SEM_CONSENTIMENTO', 'Só é possível enviar a gravação com o consentimento do cliente confirmado. Sem consentimento, registre a reunião com anotações.');
    if (!arquivo && !anotacoes) throw erro('REUNIAO_VAZIA', 'Envie a gravação ou escreva as anotações da reunião.');
    const mime = String((arquivo && arquivo.mimetype) || '').split(';')[0].toLowerCase();
    if (arquivo && !EXT[mime]) throw erro('REUNIAO_FORMATO', 'Formato de áudio não aceito. Use webm, ogg, m4a, mp3 ou wav.');
    if (arquivo && (!arquivo.buffer || arquivo.buffer.length < 1000)) throw erro('REUNIAO_AUDIO_VAZIO', 'A gravação veio vazia. Grave de novo ou envie o arquivo.');
    const crmTexto = txt(campos.crm_lead, 500);
    const lead = leadDoTexto(crmTexto);
    const contato = lead ? leadDoTexto(campos.crm_contato_id) : null;
    if (crmTexto && !lead) throw erro('REUNIAO_NEGOCIO', 'Não reconheci o negócio do CRM. Escolha o negócio na busca (nome, e-mail ou telefone do contato) ou deixe em branco.');

    const id = novoId();
    let caminho = null;
    if (arquivo) {
        await fs.promises.mkdir(pasta(), { recursive: true, mode: 0o700 });
        caminho = path.join(pasta(), `${id}${EXT[mime]}`);
        await fs.promises.writeFile(caminho, arquivo.buffer, { mode: 0o600 });
    }
    const consentimentoTexto = consentiu
        ? `Consentimento confirmado por ${usuario.nome || 'usuário'} em ${agora.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}${campos.consentimento_como ? ` (${txt(campos.consentimento_como, 200)})` : ''}`
        : null;
    await db.dbRun(`INSERT INTO reunioes (id, tenant_id, titulo, cliente, crm_lead_id, crm_contato_id, modalidade, data_reuniao, responsavel_id, responsavel_nome, participantes,
            consentimento, consentimento_texto, anotacoes, audio_caminho, audio_mime, audio_bytes, duracao_seg, status, tentativas, criado_em, atualizado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`, [
        id, tenant, txt(campos.titulo, 200) || 'Reunião comercial', txt(campos.cliente, 200), lead, contato,
        campos.modalidade === 'presencial' ? 'presencial' : 'online', /^\d{4}-\d{2}-\d{2}$/.test(String(campos.data || '')) ? campos.data : hojeSP(agora),
        usuario.id || null, usuario.nome || null, txt(campos.participantes, 1000),
        consentiu ? 1 : 0, consentimentoTexto, anotacoes, caminho, arquivo ? mime : null, arquivo ? arquivo.buffer.length : null,
        Number.isFinite(Number(campos.duracao_seg)) ? Math.round(Number(campos.duracao_seg)) : null,
        arquivo ? 'recebida' : 'transcrita', agora, agora]);
    await auditar(db, tenant, id, 'criada', usuario, arquivo ? 'com gravação' : 'só anotações');
    return obter(db, { tenant, id });
}

async function auditar(db, tenant, id, acao, usuario, detalhe) {
    // auditoria nunca derruba o fluxo: o servico so registra o aviso quando o banco recusa
    await Auditoria.registrar(db, {
        usuarioId: (usuario && usuario.id) || null,
        usuarioNome: (usuario && usuario.nome) || 'sistema',
        acao,
        entidade: 'reuniao',
        entidadeId: id,
        detalhes: { tenant, detalhe: detalhe || null },
        criadoEm: new Date(),
    });
}

function paraTela(r, completo) {
    let ata = null, revisada = null;
    try { ata = r.ata_json ? JSON.parse(r.ata_json) : null; } catch (_) { ata = null; }
    try { revisada = r.ata_revisada_json ? JSON.parse(r.ata_revisada_json) : null; } catch (_) { revisada = null; }
    const base = {
        id: r.id, titulo: r.titulo, cliente: r.cliente, crm_lead_id: r.crm_lead_id, crm_contato_id: r.crm_contato_id || null, modalidade: r.modalidade, data: r.data_reuniao ? String(r.data_reuniao instanceof Date ? r.data_reuniao.toISOString() : r.data_reuniao).slice(0, 10) : null,
        responsavel: r.responsavel_nome, status: r.status, erro: r.erro, consentimento: !!Number(r.consentimento), com_gravacao: !!r.audio_mime,
        duracao_seg: r.duracao_seg == null ? null : Number(r.duracao_seg), criado_em: r.criado_em, aprovada_em: r.aprovada_em, crm_enviado_em: r.crm_enviado_em,
        crm_link: r.crm_lead_id ? `${crmBase()}/app/kanban?lead=${r.crm_lead_id}` : null,
        agendada_para: r.agendada_para || null, duracao_prevista_min: r.duracao_prevista_min == null ? null : Number(r.duracao_prevista_min),
        meet_url: r.meet_url || null, calendar_link: r.calendar_link || null,
        convidados: (() => { try { return r.convidados_json ? JSON.parse(r.convidados_json) : []; } catch (_) { return []; } })(),
    };
    if (!completo) return base;
    let email = null; try { email = r.email_json ? JSON.parse(r.email_json) : null; } catch (_) { email = null; }
    const pp = (revisada || ata || {}).pedido_proposta || {};
    return { ...base, participantes: r.participantes, consentimento_texto: r.consentimento_texto, anotacoes: r.anotacoes, transcricao: r.transcricao,
        ata: revisada || ata, ata_da_ia: ata, editada: !!revisada, ia_modelo: r.ia_modelo, aprovada_por: r.aprovada_por,
        email: email ? { ...email, enviado_em: r.email_enviado_em || null, enviado_para: r.email_enviado_para || null, enviado_por: r.email_enviado_por || null } : null,
        proposta_crm: pp.crm_proposta_id ? { id: pp.crm_proposta_id, nota: pp.proposta_nota || null, link: r.crm_lead_id ? `${crmBase()}/app/kanban?lead=${r.crm_lead_id}` : null } : (pp.proposta_erro ? { erro: pp.proposta_erro } : null) };
}

async function listar(db, { tenant = 'tnt_default', limite = 100 } = {}) {
    const rows = await db.dbAll(`SELECT * FROM reunioes WHERE tenant_id = ? ORDER BY criado_em DESC LIMIT ?`, [tenant, Math.min(200, Number(limite) || 100)]);
    return rows.map((r) => paraTela(r, false));
}

async function obter(db, { tenant = 'tnt_default', id }) {
    const r = await db.dbGet(`SELECT * FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    if (!r) throw erro('REUNIAO_NAO_ENCONTRADA', 'Reunião não encontrada.', 404);
    return paraTela(r, true);
}

/* ---------- agendamento no Google Agenda (link do Meet) ---------- */

const EMAIL_OK = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;
const listaEmails = (v) => String(v == null ? '' : v).split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);

/** Cria o evento no Google Agenda com link do Meet e registra a reunião como "agendada". */
async function agendar(db, { tenant = 'tnt_default', usuario = {}, campos = {}, agora = new Date() } = {}) {
    if (!Meet.configurada()) throw erro('GOOGLE_NAO_CONFIGURADO', 'O Google ainda não está ligado ao ERP. Peça ao administrador para configurar a conta do Google Agenda.', 503);
    const titulo = txt(campos.titulo, 200) || 'Reunião comercial';
    const data = String(campos.data || '');
    const hora = String(campos.hora || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw erro('REUNIAO_DATA', 'Informe a data e a hora da reunião.');
    const duracao = Math.max(15, Math.min(480, Math.round(Number(campos.duracao_min) || 60)));
    const inicio = new Date(`${data}T${hora}:00-03:00`);
    if (Number.isNaN(inicio.getTime())) throw erro('REUNIAO_DATA', 'Data ou hora inválida.');
    if (inicio.getTime() < agora.getTime() - 5 * 60000) throw erro('REUNIAO_PASSADO', 'Essa data e hora já passaram. Escolha um horário a partir de agora.');
    const email = String(campos.email_cliente || '').trim().toLowerCase();
    if (!EMAIL_OK.test(email)) throw erro('REUNIAO_EMAIL', 'Informe o e-mail do cliente para receber o convite com o link do Meet.');
    const extras = listaEmails(campos.convidados);
    if (extras.some((e) => !EMAIL_OK.test(e))) throw erro('REUNIAO_EMAIL', 'Algum e-mail dos convidados extras está inválido.');
    const convidados = [...new Set([email, ...extras])];
    if (convidados.length > 15) throw erro('REUNIAO_CONVIDADOS', 'No máximo 15 convidados por reunião.');
    const crmTexto = txt(campos.crm_lead, 500);
    const lead = leadDoTexto(crmTexto);
    const contato = lead ? leadDoTexto(campos.crm_contato_id) : null;
    if (crmTexto && !lead) throw erro('REUNIAO_NEGOCIO', 'Não reconheci o negócio do CRM. Escolha o negócio na busca ou deixe em branco.');

    const id = novoId();
    const cliente = txt(campos.cliente, 200);
    const pauta = txt(campos.pauta, 1500);
    const descricao = [pauta, cliente ? `Cliente: ${cliente}` : null, 'Reunião comercial - Renostter Climatização.'].filter(Boolean).join('\n\n');
    const ev = await Meet.criarEvento({ titulo, descricao, data, hora, duracaoMin: duracao, convidados, requestId: id });
    try {
        await db.dbRun(`INSERT INTO reunioes (id, tenant_id, titulo, cliente, crm_lead_id, crm_contato_id, modalidade, data_reuniao, responsavel_id, responsavel_nome, participantes,
                consentimento, status, tentativas, agendada_para, duracao_prevista_min, meet_url, calendar_event_id, calendar_link, convidados_json, criado_em, atualizado_em)
            VALUES (?, ?, ?, ?, ?, ?, 'online', ?, ?, ?, ?, 0, 'agendada', 0, ?, ?, ?, ?, ?, ?, ?, ?)`, [
            id, tenant, titulo, cliente, lead, contato, data, usuario.id || null, usuario.nome || null, txt(campos.participantes, 1000),
            inicio, duracao, ev.meetUrl, ev.eventoId, ev.link, JSON.stringify(convidados), agora, agora]);
    } catch (e) {
        await Meet.cancelarEvento(ev.eventoId).catch(() => {}); // sem registro no ERP, o convite não pode ficar solto
        throw e;
    }
    await auditar(db, tenant, id, 'agendada', usuario, `Meet para ${data} ${hora}, ${convidados.length} convidado(s)`);
    return obter(db, { tenant, id });
}

/** Cancela uma reunião agendada: remove o evento do Google Agenda (os convidados são avisados). */
async function cancelarAgendamento(db, { tenant = 'tnt_default', id, usuario = {} } = {}) {
    const r = await db.dbGet(`SELECT status, calendar_event_id FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    if (!r) throw erro('REUNIAO_NAO_ENCONTRADA', 'Reunião não encontrada.', 404);
    if (r.status !== 'agendada') throw erro('REUNIAO_STATUS', 'Só dá para cancelar uma reunião que ainda está agendada.', 409);
    if (r.calendar_event_id) {
        if (!Meet.configurada()) throw erro('GOOGLE_NAO_CONFIGURADO', 'O Google não está ligado ao ERP agora, então não dá para cancelar o convite. Cancele pelo Google Agenda.', 503);
        await Meet.cancelarEvento(r.calendar_event_id);
    }
    await db.dbRun(`UPDATE reunioes SET status = 'cancelada', atualizado_em = ? WHERE tenant_id = ? AND id = ?`, [new Date(), tenant, id]);
    await auditar(db, tenant, id, 'cancelada', usuario);
    return obter(db, { tenant, id });
}

/** Correção da ata na tela (antes de aprovar). */
async function salvarAta(db, { tenant = 'tnt_default', id, ata, usuario = {}, agora = new Date() }) {
    const r = await db.dbGet(`SELECT status FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    if (!r) throw erro('REUNIAO_NAO_ENCONTRADA', 'Reunião não encontrada.', 404);
    if (r.status !== 'aguardando_revisao') throw erro('REUNIAO_STATUS', 'Só dá para corrigir a ata enquanto ela aguarda revisão.', 409);
    const limpa = Ata.normalizar(ata);
    await db.dbRun(`UPDATE reunioes SET ata_revisada_json = ?, atualizado_em = ? WHERE tenant_id = ? AND id = ?`, [JSON.stringify(limpa), agora, tenant, id]);
    await auditar(db, tenant, id, 'ata_corrigida', usuario);
    return obter(db, { tenant, id });
}

/** Aprova a ata (com as correções) e põe as tarefas do CRM na fila da rotina. */
async function aprovar(db, { tenant = 'tnt_default', id, ata, usuario = {}, agora = new Date() }) {
    const r = await db.dbGet(`SELECT * FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    if (!r) throw erro('REUNIAO_NAO_ENCONTRADA', 'Reunião não encontrada.', 404);
    if (r.status !== 'aguardando_revisao') throw erro('REUNIAO_STATUS', 'Esta ata não está aguardando revisão.', 409);
    let final = ata ? Ata.normalizar(ata) : null;
    if (!final) { try { final = JSON.parse(r.ata_revisada_json || r.ata_json); } catch (_) { final = null; } }
    if (!final || !final.resumo) throw erro('REUNIAO_ATA_VAZIA', 'A ata está sem resumo. Escreva o resumo antes de aprovar.');
    await db.dbRun(`UPDATE reunioes SET ata_revisada_json = ?, status = 'aprovada', aprovada_por = ?, aprovada_em = ?, tentativas = 0, erro = NULL, proxima_em = NULL, atualizado_em = ?
        WHERE tenant_id = ? AND id = ?`, [JSON.stringify(final), usuario.nome || usuario.id || null, agora, agora, tenant, id]);
    await auditar(db, tenant, id, 'ata_aprovada', usuario, `${final.acoes.filter((a) => a.lado === 'renostter').length} ação(ões) da Renostter`);
    // o que acontece depois da aprovacao (tarefas no CRM, rascunho do e-mail ao cliente) e de quem escuta: services/ouvintes.js
    await Eventos.publicar(db, 'reuniao.ata_aprovada', { reuniaoId: id, tenantId: tenant, usuario, em: agora.toISOString() });
    return obter(db, { tenant, id });
}

/**
 * Fase 3: rascunho do e-mail de resumo ao cliente (so fica na tela; voce revisa e envia).
 * Ouvinte de reuniao.ata_aprovada. O prazo da proposta e 3 dias uteis depois da reuniao, so se o cliente pediu proposta.
 */
async function prepararRascunhoDaAprovacao(db, { tenant = 'tnt_default', id, agora = new Date() }) {
    const r = await db.dbGet(`SELECT data_reuniao, ata_revisada_json FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    if (!r) return null;
    let ata = null; try { ata = JSON.parse(r.ata_revisada_json); } catch (_) { ata = null; }
    const dataR = r.data_reuniao ? String(r.data_reuniao instanceof Date ? r.data_reuniao.toISOString() : r.data_reuniao).slice(0, 10) : hojeSP(agora);
    const pedeProposta = !!(ata && ata.pedido_proposta && ata.pedido_proposta.pedido);
    return require('./formalizacao').prepararRascunho(db, { tenant, id, prazoProposta: pedeProposta ? diasUteis(dataR, 3) : null });
}

/** Volta uma reunião com erro para a fila. */
async function reprocessar(db, { tenant = 'tnt_default', id, usuario = {}, agora = new Date() }) {
    const r = await db.dbGet(`SELECT status, audio_caminho, transcricao, anotacoes, ata_revisada_json FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    if (!r) throw erro('REUNIAO_NAO_ENCONTRADA', 'Reunião não encontrada.', 404);
    if (r.status !== 'erro') throw erro('REUNIAO_STATUS', 'Só reunião com erro pode ser processada de novo.', 409);
    const volta = r.ata_revisada_json ? 'aprovada' : (r.transcricao || r.anotacoes) ? 'transcrita' : r.audio_caminho ? 'recebida' : null;
    if (!volta) throw erro('REUNIAO_SEM_DADOS', 'Não sobrou áudio nem texto para processar. Registre a reunião de novo.', 409);
    await db.dbRun(`UPDATE reunioes SET status = ?, tentativas = 0, erro = NULL, proxima_em = NULL, atualizado_em = ? WHERE tenant_id = ? AND id = ?`, [volta, agora, tenant, id]);
    await auditar(db, tenant, id, 'reprocessar', usuario);
    return obter(db, { tenant, id });
}

/** Apaga a reunião inteira (áudio, transcrição e ata). As tarefas já criadas no CRM continuam lá. */
async function apagar(db, { tenant = 'tnt_default', id, usuario = {} }) {
    const r = await db.dbGet(`SELECT audio_caminho FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    if (!r) throw erro('REUNIAO_NAO_ENCONTRADA', 'Reunião não encontrada.', 404);
    if (r.audio_caminho) await fs.promises.unlink(r.audio_caminho).catch(() => {});
    await db.dbRun(`DELETE FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    await auditar(db, tenant, id, 'apagada', usuario);
    return { apagada: true };
}

/* ---------- processamento (rotina) ---------- */

async function falhou(db, r, msg, agora) {
    const tentativas = Number(r.tentativas || 0) + 1;
    const desiste = tentativas >= MAX_TENTATIVAS;
    await db.dbRun(`UPDATE reunioes SET tentativas = ?, erro = ?, status = ?, proxima_em = ?, atualizado_em = ? WHERE id = ?`, [
        tentativas, String(msg).slice(0, 500), desiste ? 'erro' : r.status, new Date(agora.getTime() + Math.min(2 ** tentativas, 60) * 60000), agora, r.id]);
    return desiste;
}

async function avisarAtaPronta(db, r) {
    try {
        const u = r.responsavel_id ? await db.dbGet(`SELECT email FROM usuarios WHERE id = ?`, [r.responsavel_id]) : null;
        const para = (u && u.email) || require('../alertas').destinatarios().join(',');
        if (!para) return;
        const link = `${appUrl()}/admin/reunioes.html?id=${encodeURIComponent(r.id)}`;
        await carteiro({ to: para, subject: `[ERP Renostter] Ata pronta para revisar: ${r.titulo}`.slice(0, 180),
            html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937"><p>A ata da reunião <b>${String(r.titulo).replace(/[<>&]/g, '')}</b>${r.cliente ? ` com ${String(r.cliente).replace(/[<>&]/g, '')}` : ''} está pronta.</p><p>Revise, corrija o que precisar e aprove. Nada vai para o CRM antes da aprovação.</p><p><a href="${link}">Abrir a ata</a></p></div>`,
            text: `A ata da reunião "${r.titulo}" está pronta para revisar: ${link}` });
    } catch (_) { /* aviso não derruba o fluxo */ }
}

/** Um passo de uma reunião. Devolve o novo status. */
async function processarUma(db, r, agora) {
    if (r.status === 'recebida') {
        try {
            const texto = await Transcricao.transcrever(r.audio_caminho, { mime: r.audio_mime || 'audio/webm' });
            await db.dbRun(`UPDATE reunioes SET transcricao = ?, transcrito_em = ?, status = 'transcrita', tentativas = 0, erro = NULL, proxima_em = NULL, audio_caminho = NULL, atualizado_em = ? WHERE id = ?`,
                [texto, agora, agora, r.id]);
            await fs.promises.unlink(r.audio_caminho).catch(() => {}); // o áudio sai do servidor assim que vira texto
            await auditar(db, r.tenant_id, r.id, 'transcrita', null, 'áudio apagado');
            r = { ...r, transcricao: texto, status: 'transcrita', tentativas: 0 };
        } catch (e) {
            await falhou(db, r, `Transcrição: ${e.message}`, agora);
            return 'falhou';
        }
    }
    if (r.status === 'transcrita') {
        try {
            const texto = r.transcricao || r.anotacoes;
            const g = await Ata.gerar(texto, { data: r.data_reuniao ? String(r.data_reuniao instanceof Date ? r.data_reuniao.toISOString() : r.data_reuniao).slice(0, 10) : null,
                titulo: r.titulo, cliente: r.cliente, modalidade: r.modalidade, responsavel: r.responsavel_nome, participantes: r.participantes, anotacoes: !r.transcricao });
            await db.dbRun(`UPDATE reunioes SET ata_json = ?, ia_modelo = ?, status = 'aguardando_revisao', tentativas = 0, erro = NULL, proxima_em = NULL, atualizado_em = ? WHERE id = ?`,
                [JSON.stringify(g.ata), g.modelo, agora, r.id]);
            await auditar(db, r.tenant_id, r.id, 'ata_gerada', null, g.modelo);
            await avisarAtaPronta(db, r);
            return 'aguardando_revisao';
        } catch (e) {
            if (e.code === 'ATA_IA_DESLIGADA') { // sem chave: espera configurar, sem gastar tentativas
                await db.dbRun(`UPDATE reunioes SET erro = ?, proxima_em = ?, atualizado_em = ? WHERE id = ?`, [e.message, new Date(agora.getTime() + 30 * 60000), agora, r.id]);
                return 'sem_ia';
            }
            await falhou(db, r, `Ata: ${e.message}`, agora);
            return 'falhou';
        }
    }
    if (r.status === 'aprovada') return (await enviarTarefas(db, { tenant: r.tenant_id, id: r.id, agora })).status;
    return r.status;
}

/** Rotina (a cada 2 min): até 2 reuniões por rodada (a transcrição ocupa a CPU). */
async function rotina(db, { agora = new Date(), limite = 2 } = {}) {
    const fila = await db.dbAll(`SELECT * FROM reunioes WHERE status IN ('recebida', 'transcrita', 'aprovada') AND (proxima_em IS NULL OR proxima_em <= ?)
        ORDER BY criado_em LIMIT ?`, [agora, limite]);
    const out = { processadas: 0, resultados: [] };
    for (const r of fila) { out.resultados.push(await processarUma(db, r, agora)); out.processadas++; }
    return out;
}

/* ---------- CRM: uma tarefa por ação da Renostter ---------- */

function chaveIdempotencia(reuniaoId, i) {
    const h = crypto.createHash('sha256').update(`${reuniaoId}:${i}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const campoReuniao = () => String(Config.texto('CRM_CAMPO_REUNIAO')).trim();
const falaDeProposta = (t) => /proposta|or[çc]amento/i.test(String(t || ''));

/** Data + n dias, pulando sábado e domingo (prazo padrão da tarefa "Enviar proposta"). */
function diasUteis(dataIso, n) {
    const d = new Date(`${dataIso}T12:00:00Z`);
    let falta = n;
    while (falta > 0) { d.setUTCDate(d.getUTCDate() + 1); if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) falta--; }
    return d.toISOString().slice(0, 10);
}

/** Texto do campo "Última reunião (ERP)" do negócio. */
function resumoParaCrm(r, ata, link) {
    const data = r.data_reuniao ? String(r.data_reuniao instanceof Date ? r.data_reuniao.toISOString() : r.data_reuniao).slice(0, 10).split('-').reverse().join('/') : '';
    const proximo = (ata.proximos_passos || [])[0] || (ata.acoes || []).filter((a) => a.lado === 'renostter').map((a) => a.descricao)[0] || null;
    const linhas = [
        `${data}${r.modalidade ? ` · ${r.modalidade}` : ''}${r.responsavel_nome ? ` · ${r.responsavel_nome}` : ''}`,
        ata.resumo,
        (ata.decisoes || []).length ? `Decisões: ${ata.decisoes.slice(0, 5).join('; ')}` : null,
        proximo ? `Próximo passo: ${proximo}` : null,
        ata.pedido_proposta && ata.pedido_proposta.pedido ? 'Cliente pediu proposta.' : null,
        `Ata completa: ${link}`,
    ].filter(Boolean);
    let t = linhas.join('\n');
    if (t.length > 2000) t = `${linhas.slice(0, 2).join('\n').slice(0, 1800)}…\nAta completa: ${link}`;
    return t;
}

async function chamarCrm(url, opts) {
    const resp = await enviarCrm(url, { ...opts, headers: { Authorization: `Bearer ${Config.bruto('CRM_API_TOKEN')}`, 'Content-Type': 'application/json', Accept: 'application/json', ...(opts.headers || {}) } });
    const corpo = await resp.text().catch(() => '');
    if (!resp.ok) throw Object.assign(new Error(`CRM respondeu ${resp.status}: ${corpo.slice(0, 200)}`), { status: resp.status, corpo });
    let j = null; try { j = JSON.parse(corpo); } catch (_) { j = null; }
    return j && j.data !== undefined ? j.data : j;
}
const definitivoCrm = (e) => !!(e && e.status >= 400 && e.status < 500 && ![408, 409, 429].includes(e.status));

async function enviarTarefas(db, { tenant = 'tnt_default', id, agora = new Date() }) {
    const r = await db.dbGet(`SELECT * FROM reunioes WHERE tenant_id = ? AND id = ?`, [tenant, id]);
    if (!r || r.status !== 'aprovada') return { status: r ? r.status : null };
    let ata; try { ata = JSON.parse(r.ata_revisada_json); } catch (_) { ata = null; }
    if (!r.crm_lead_id || !Config.texto('CRM_API_TOKEN') || !ata) {
        const nota = !r.crm_lead_id ? 'sem negócio do CRM' : !Config.texto('CRM_API_TOKEN') ? 'CRM não configurado' : 'ata ilegível';
        await db.dbRun(`UPDATE reunioes SET status = 'enviada_crm', crm_enviado_em = ?, erro = ?, atualizado_em = ? WHERE id = ?`, [agora, `Nada enviado ao CRM (${nota}).`, agora, id]);
        return { status: 'enviada_crm', enviadas: 0, nota };
    }
    const link = `${appUrl()}/admin/reunioes.html?id=${encodeURIComponent(id)}`;
    const dataReuniao = r.data_reuniao ? String(r.data_reuniao instanceof Date ? r.data_reuniao.toISOString() : r.data_reuniao).slice(0, 10) : hojeSP(agora);
    // uma tarefa por ação da Renostter, mais "Enviar proposta" se o cliente pediu e nenhuma ação fala dela
    const tarefas = ata.acoes.map((a, i) => ({ alvo: a, chave: chaveIdempotencia(id, i), titulo: a.descricao, prazo: a.prazo, responsavel: a.responsavel }))
        .filter((t) => t.alvo.lado === 'renostter');
    const pp = ata.pedido_proposta || {};
    // fase 3: proposta em rascunho no negócio, com os itens levantados e o preço em branco
    if (pp.pedido && !pp.crm_proposta_id) {
        const prop = await require('./formalizacao').criarProposta(r, ata);
        if (prop && (prop.id || prop.existente)) pp.crm_proposta_id = prop.id || prop.existente;
        if (prop && prop.erro) pp.proposta_erro = prop.erro;
        if (prop && prop.existente) pp.proposta_nota = 'O negócio já tinha um rascunho de proposta aberto; nada foi criado.';
    }
    const textoProposta = pp.crm_proposta_id && !pp.proposta_nota
        ? 'O rascunho da proposta já está no negócio (Propostas), com os itens da reunião e sem preço: escolha o modelo da Renostter e preencha os preços.'
        : 'Monte a proposta no próprio negócio (Propostas), com o modelo da Renostter; o preço é da tabela de itens.';
    if (pp.pedido && !ata.acoes.some((a) => a.lado === 'renostter' && falaDeProposta(a.descricao))) {
        tarefas.push({ alvo: pp, chave: chaveIdempotencia(id, 'proposta'), titulo: 'Enviar proposta', prazo: diasUteis(dataReuniao, 3), responsavel: r.responsavel_nome,
            extra: [(pp.itens || []).length ? `Itens pedidos: ${pp.itens.join('; ')}.` : null, textoProposta].filter(Boolean).join('\n') });
    }
    let enviadas = 0, ultimoErro = null;
    for (const t of tarefas) {
        if (t.alvo.crm_tarefa_id) continue;
        try {
            const d = await chamarCrm(`${crmBase()}/api/v1/tasks`, {
                method: 'POST', headers: { 'Idempotency-Key': t.chave },
                body: JSON.stringify({
                    title: String(t.titulo).slice(0, 255),
                    description: [`Reunião "${r.titulo}"${r.cliente ? ` com ${r.cliente}` : ''}.`, t.responsavel ? `Responsável: ${t.responsavel}.` : null, t.extra || null, `Ata completa: ${link}`].filter(Boolean).join('\n'),
                    due_date: t.prazo ? `${t.prazo}T12:00:00-03:00` : null,
                    lead_id: r.crm_lead_id,
                }),
            });
            t.alvo.crm_tarefa_id = String((d && (d.id || (d.task && d.task.id))) || 'criada');
            enviadas++;
        } catch (e) {
            ultimoErro = e;
            if (definitivoCrm(e)) break; // erro nosso: não insiste
        }
    }
    await db.dbRun(`UPDATE reunioes SET ata_revisada_json = ?, atualizado_em = ? WHERE id = ?`, [JSON.stringify(ata), agora, id]);
    if (ultimoErro) {
        if (definitivoCrm(ultimoErro)) {
            await db.dbRun(`UPDATE reunioes SET status = 'erro', erro = ?, atualizado_em = ? WHERE id = ?`, [`Tarefas no CRM: ${ultimoErro.message}`.slice(0, 500), agora, id]);
            return { status: 'erro', enviadas };
        }
        const desistiu = await falhou(db, r, `Tarefas no CRM: ${ultimoErro.message}`, agora);
        return { status: desistiu ? 'erro' : 'aprovada', enviadas };
    }
    // resumo no negócio: o CRM mescla custom_fields campo a campo, os outros campos ficam como estão
    let avisoResumo = null;
    try {
        await chamarCrm(`${crmBase()}/api/v1/leads/${encodeURIComponent(r.crm_lead_id)}`, {
            method: 'PATCH', body: JSON.stringify({ custom_fields: { [campoReuniao()]: resumoParaCrm(r, ata, link) } }),
        });
    } catch (e) {
        if (!definitivoCrm(e)) { // CRM fora do ar: tenta de novo (as tarefas já têm id e não se repetem)
            const desistiu = await falhou(db, r, `Resumo no CRM: ${e.message}`, agora);
            return { status: desistiu ? 'erro' : 'aprovada', enviadas };
        }
        avisoResumo = `Tarefas criadas, mas o resumo não foi gravado no negócio (${e.message}).`.slice(0, 500);
    }
    await db.dbRun(`UPDATE reunioes SET status = 'enviada_crm', crm_enviado_em = ?, erro = ?, tentativas = 0, proxima_em = NULL WHERE id = ?`, [agora, avisoResumo, id]);
    await auditar(db, tenant, id, 'tarefas_crm', null, `${enviadas} tarefa(s) criada(s)${avisoResumo ? '; resumo não gravado' : '; resumo no negócio'}`);
    return { status: 'enviada_crm', enviadas, resumo: !avisoResumo };
}

/* ---------- CRM: achar o negócio pelo contato (Fase B) ---------- */

const soDigitos = (v) => String(v || '').replace(/\D/g, '');

/**
 * Busca no CRM os contatos que casam com o texto (nome, e-mail ou telefone) e os negócios de cada um.
 * Usa só o que o token de servidor pode ler nesta versão do CRM: GET /api/v1/contacts?search= e
 * GET /api/v1/contacts/{id}/crm-summary (o negócio isolado, GET /leads/{id}, exige sessão de navegador).
 */
async function buscarNegocios({ q, email, telefone, nome } = {}) {
    if (!Config.texto('CRM_API_TOKEN')) return { configurado: false, contatos: [] };
    const termos = [];
    const add = (v) => { v = String(v || '').trim(); if (v && !termos.includes(v)) termos.push(v); };
    if (email && /@/.test(email)) add(email.toLowerCase());
    const tel = soDigitos(telefone);
    if (tel.length >= 8) add(tel.length > 11 ? tel.slice(-11) : tel);
    if (nome && String(nome).trim().length >= 3) add(String(nome).slice(0, 80));
    if (q) {
        const qq = String(q).trim();
        if (UUID.test(qq)) return { configurado: true, contatos: [], negocio_direto: leadDoTexto(qq) };
        if (soDigitos(qq).length >= 8 && !/[a-z]/i.test(qq)) add(soDigitos(qq).slice(-11)); else if (qq.length >= 2) add(qq.slice(0, 80));
    }
    if (!termos.length) throw erro('CRM_BUSCA_VAZIA', 'Digite o nome, o e-mail ou o telefone do contato (pelo menos 3 letras).');
    const vistos = new Map();
    for (const t of termos.slice(0, 3)) {
        const lista = await chamarCrm(`${crmBase()}/api/v1/contacts?search=${encodeURIComponent(t)}&limit=6`, { method: 'GET' });
        for (const c of Array.isArray(lista) ? lista : []) if (c && c.id && !vistos.has(c.id) && !c.is_merged_into && !c.is_anonymized) vistos.set(c.id, c);
        if (vistos.size >= 6) break;
    }
    const contatos = [];
    for (const c of [...vistos.values()].slice(0, 6)) {
        let leads = [];
        try {
            const resumo = await chamarCrm(`${crmBase()}/api/v1/contacts/${encodeURIComponent(c.id)}/crm-summary`, { method: 'GET' });
            leads = (resumo && Array.isArray(resumo.leads)) ? resumo.leads : [];
        } catch (_) { leads = []; }
        const negocios = leads.map((l) => ({
            id: l.id, titulo: txt(l.title, 200) || 'Negócio sem título', status: l.status || null, aberto: !l.status || l.status === 'open',
            etapa: txt(l.etapa_nome, 120), funil: txt(l.funil_nome, 120), atualizado_em: l.updated_at || l.created_at || null,
        })).filter((n) => n.id).sort((a, b) => (b.aberto - a.aberto) || String(b.atualizado_em || '').localeCompare(String(a.atualizado_em || '')));
        contatos.push({
            id: c.id, nome: txt(c.display_name || c.name || c.address_book_name, 200) || 'Contato sem nome', email: txt(c.email, 200),
            telefone: txt(typeof c.phone_number === 'string' ? c.phone_number : (c.phone_number && (c.phone_number.e164 || c.phone_number.number)) || null, 40),
            negocios,
        });
    }
    return { configurado: true, contatos };
}

/* ---------- retenção (diária) ---------- */

async function retencao(db, { agora = new Date() } = {}) {
    const diasAudio = Math.max(1, Config.naoZero('REUNIOES_AUDIO_MAX_DIAS'));
    const diasTexto = Math.max(30, Config.naoZero('REUNIOES_TRANSCRICAO_DIAS'));
    const velhos = await db.dbAll(`SELECT id, audio_caminho FROM reunioes WHERE audio_caminho IS NOT NULL AND criado_em < ?`, [new Date(agora.getTime() - diasAudio * 86400000)]);
    for (const v of velhos) {
        await fs.promises.unlink(v.audio_caminho).catch(() => {});
        await db.dbRun(`UPDATE reunioes SET audio_caminho = NULL, status = CASE WHEN status = 'recebida' THEN 'erro' ELSE status END,
            erro = CASE WHEN status = 'recebida' THEN 'Áudio apagado pelo prazo de guarda sem ter sido transcrito.' ELSE erro END WHERE id = ?`, [v.id]);
    }
    const r = await db.dbRun(`UPDATE reunioes SET transcricao = NULL, anotacoes = NULL WHERE (transcricao IS NOT NULL OR anotacoes IS NOT NULL) AND criado_em < ?`,
        [new Date(agora.getTime() - diasTexto * 86400000)]);
    return { audios_apagados: velhos.length, transcricoes_apagadas: (r && (r.changes ?? r.rowCount)) || 0 };
}

module.exports = { chamarCrm, criar, agendar, cancelarAgendamento, listar, obter, salvarAta, aprovar, reprocessar, apagar, rotina, processarUma, enviarTarefas, prepararRascunhoDaAprovacao, buscarNegocios, resumoParaCrm, diasUteis, retencao, leadDoTexto, chaveIdempotencia, STATUS, _usar };
