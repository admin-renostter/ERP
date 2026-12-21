/**
 * Contratos, fase 3: envio ao cliente, aceite no portal e assinatura digital (Autentique).
 *
 *   Pronto para envio --enviarAoCliente--> Enviado --aceitar (portal)--> Em assinatura --concluir--> Ativo
 *                     <--cancelarEnvio / recusa / prazo vencido-----------------------------------
 *
 * - O PDF enviado fica guardado (contrato_documentos tipo 'enviado'): o cliente aceita exatamente aquela versão.
 * - O aceite guarda quem aceitou, IP, navegador, hora e o SHA-256 do PDF.
 * - O PDF assinado vem da Autentique e fica guardado (tipo 'assinado'): aparece na área de contratos do portal.
 * - Plano grátis da Autentique: AUTENTIQUE_LIMITE_MENSAL documentos por mês (padrão 10), somando RH e contratos.
 */
const crypto = require('crypto');
const Esteira = require('./esteira');
const Modelos = require('./modelos');

const { ESTADOS } = Esteira;

const PRAZO_DIAS = 10; // padrão de fábrica; a chave CONTRATOS_PRAZO_ASSINATURA_DIAS e o prazo do contrato têm prioridade
const PRAZO_MAX_DIAS = 90;

/** Prazo padrão (1 a 90 dias) vindo da configuração; inválido volta para 10. */
function prazoPadrao() {
    const n = Number(process.env.CONTRATOS_PRAZO_ASSINATURA_DIAS);
    return Number.isInteger(n) && n >= 1 && n <= PRAZO_MAX_DIAS ? n : PRAZO_DIAS;
}
/** Prazo deste contrato: o escolhido no envio, ou o padrão. */
function prazoDoContrato(c) {
    const n = Number(c && c.assinatura_prazo_dias);
    return Number.isInteger(n) && n >= 1 && n <= PRAZO_MAX_DIAS ? n : prazoPadrao();
}
function lerPrazo(valor) {
    if (valor === undefined || valor === null || valor === '') return null;
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 1 || n > PRAZO_MAX_DIAS) throw erro('PRAZO_INVALIDO', `O prazo deve ser de 1 a ${PRAZO_MAX_DIAS} dias.`, 400);
    return n;
}
const RESERVA_TRAVADA_MS = 5 * 60 * 1000;
const CONVITE_DIAS = 7;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

let fornecedor = () => require('../AutentiqueService');
const autentique = () => fornecedor();
/** Testes trocam a Autentique por um simulado. */
function _usarAutentique(f) { fornecedor = f ? () => f : () => require('../AutentiqueService'); }

let carteiro = (m) => require('../Mailer').enviarEmail(m);
/** Testes trocam o envio de e-mail. */
function _usarMailer(f) { carteiro = f || ((m) => require('../Mailer').enviarEmail(m)); }

function erro(codigo, msg, status = 400) {
    const e = new Error(msg);
    e.code = codigo;
    e.status = status;
    return e;
}

const appUrl = () => String(process.env.APP_PUBLIC_URL || 'https://erp.renostter.com').replace(/\/+$/, '');
const portalUrl = () => `${appUrl()}/crm/portal/`;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const novoId = (p) => `${p}_${crypto.randomBytes(8).toString('hex')}`;

/* ---------- documentos guardados ---------- */

async function guardarDocumento(db, tenant, contratoId, tipo, pdf, nome) {
    const id = novoId('cdoc');
    await db.dbRun(
        `INSERT INTO contrato_documentos (id, tenant_id, contrato_id, tipo, nome, tamanho, sha256, conteudo_base64) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, tenant, contratoId, tipo, nome, pdf.length, sha256(pdf), pdf.toString('base64')],
    );
    return { id, sha256: sha256(pdf) };
}

async function documento(db, contratoId, tipo) {
    const d = await db.dbGet(
        `SELECT id, nome, tamanho, sha256, conteudo_base64, criado_em FROM contrato_documentos WHERE contrato_id = ? AND tipo = ? ORDER BY criado_em DESC, id DESC LIMIT 1`,
        [contratoId, tipo],
    );
    return d ? { ...d, pdf: Buffer.from(d.conteudo_base64, 'base64') } : null;
}

/* ---------- limite do plano grátis ---------- */

function inicioDoMesSP(agora = new Date()) {
    return `${Esteira.hojeSP(agora).slice(0, 7)}-01`;
}

async function usoDoMes(db, agora = new Date()) {
    const desde = inicioDoMesSP(agora);
    const ct = await db.dbGet(`SELECT COUNT(*) AS n FROM contrato_eventos WHERE tipo = 'autentique_criado' AND criado_em >= ?`, [desde]);
    let rh = { n: 0 };
    try { rh = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_contratos WHERE enviado_em >= ?`, [desde]); } catch (_) { /* sem RH */ }
    const limite = Math.max(0, Number(process.env.AUTENTIQUE_LIMITE_MENSAL) || 10);
    const usados = (Number(ct && ct.n) || 0) + (Number(rh && rh.n) || 0);
    return { usados, limite, restam: Math.max(0, limite - usados) };
}

/* ---------- acesso do cliente ao portal ---------- */

/** Usuário do portal do cliente; cria um (com convite para criar a senha) se ainda não existir. */
async function garantirAcessoPortal(db, cliente) {
    const email = String(cliente.email || '').trim().toLowerCase();
    let u = await db.dbGet(`SELECT id, email, nome, ativo FROM portal_users WHERE cliente_id = ? ORDER BY ativo DESC, created_at LIMIT 1`, [cliente.id]);
    if (!u && email) {
        const outro = await db.dbGet(`SELECT id, cliente_id FROM portal_users WHERE email = ?`, [email]);
        if (outro && outro.cliente_id !== cliente.id) {
            throw erro('PORTAL_EMAIL_EM_USO', 'O e-mail deste cliente já dá acesso ao portal de outro cliente. Use outro e-mail no cadastro.', 409);
        }
        u = outro ? await db.dbGet(`SELECT id, email, nome, ativo FROM portal_users WHERE id = ?`, [outro.id]) : null;
    }
    let novo = false;
    if (!u) {
        if (!EMAIL_RE.test(email)) throw erro('SEM_EMAIL', 'Cadastre o e-mail do cliente antes de enviar.', 422);
        const bcrypt = require('bcryptjs');
        const hash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
        const id = novoId('pu');
        await db.dbRun(
            `INSERT INTO portal_users (id, cliente_id, email, password_hash, nome, telefone, ativo, email_verificado, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [id, cliente.id, email, hash, cliente.nome || null, cliente.telefone || cliente.celular || null],
        );
        u = { id, email, nome: cliente.nome, ativo: 1 };
        novo = true;
    } else if (!Number(u.ativo)) {
        await db.dbRun(`UPDATE portal_users SET ativo = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [u.id]);
    }
    // quem nunca entrou no portal recebe um link para criar a senha
    const jaEntrou = await db.dbGet(`SELECT ultimo_login_at FROM portal_users WHERE id = ?`, [u.id]);
    let convite = null;
    if (novo || !(jaEntrou && jaEntrou.ultimo_login_at)) {
        convite = crypto.randomBytes(32).toString('hex');
        const expira = new Date(Date.now() + CONVITE_DIAS * 86400000).toISOString();
        await db.dbRun(`UPDATE portal_users SET password_reset_token = ?, password_reset_expira_em = ? WHERE id = ?`, [convite, expira, u.id]);
    }
    return { usuario: u, novo, convite };
}

function emailDoEnvio({ contrato, cliente, acesso, prazo = prazoPadrao() }) {
    const link = acesso.convite ? `${portalUrl()}#redefinir=${encodeURIComponent(acesso.convite)}` : portalUrl();
    const nome = String(cliente.nome || '').trim();
    const subject = `Seu contrato ${contrato.id} está disponível para conferência`;
    const passo = acesso.convite
        ? `Crie sua senha de acesso pelo botão abaixo (o link vale por ${CONVITE_DIAS} dias). Depois, entre com o e-mail <b>${esc(acesso.usuario.email)}</b>.`
        : `Entre no portal com o e-mail <b>${esc(acesso.usuario.email)}</b> e a sua senha.`;
    const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">Seu contrato está pronto</h2>
<p>Olá${nome ? `, ${esc(nome)}` : ''}.</p>
<p>O contrato <b>${esc(contrato.id)}</b> está disponível no Portal do Cliente. Confira o documento e, se estiver de acordo, clique em <b>Aceitar e assinar</b> para fazer a assinatura digital.</p>
<p>${passo}</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#0088cc;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${acesso.convite ? 'Criar senha e ver o contrato' : 'Abrir o portal'}</a></p>
<p style="font-size:13px;color:#56707d">Depois de assinado, o contrato fica disponível para download na área de contratos do portal. O convite vence em ${prazo} dias.</p>
</div>`;
    const text = `Seu contrato ${contrato.id} está disponível no Portal do Cliente Renostter.\n\n`
        + `${acesso.convite ? `Crie sua senha (vale por ${CONVITE_DIAS} dias): ${link}` : `Entre no portal: ${link}`}\nLogin: ${acesso.usuario.email}\n\n`
        + 'Confira o documento e clique em "Aceitar e assinar" para assinar digitalmente.';
    return { to: acesso.usuario.email, subject, html, text };
}

/* ---------- equipe: enviar, reenviar e-mail, cancelar ---------- */

/** "Enviar ao cliente": guarda o PDF desta versão, garante o acesso ao portal e manda o e-mail. */
async function enviarAoCliente(db, tenant, id, usuario = {}, { prazoDias } = {}) {
    const prazoEscolhido = lerPrazo(prazoDias);
    const p = await Esteira.painel(db, tenant, id);
    if (p.contrato.status !== ESTADOS.PRONTO) throw erro('ESTADO_INVALIDO', `Só contrato "Pronto para envio" pode ser enviado (este está "${p.contrato.status}").`, 409);
    if (p.validacao.bloqueios.length) {
        const e = erro('PENDENCIAS', 'Há pendências no contrato.', 422);
        e.validacao = p.validacao;
        throw e;
    }
    if (!p.cliente) throw erro('SEM_CLIENTE', 'O contrato não tem cliente.', 422);
    const { pdf, nomeArquivo } = await Modelos.contratoParaPdf(db, tenant, id);
    const acesso = await garantirAcessoPortal(db, p.cliente);
    // reserva: dois cliques não mandam dois e-mails
    const u = await db.dbRun(
        `UPDATE contratos SET status = ?, enviado_em = CURRENT_TIMESTAMP, enviado_para = ?, aceite_json = NULL, autentique_document_id = NULL,
         autentique_link_cliente = NULL, autentique_criado_em = NULL, assinatura_erro = NULL, assinatura_modo = NULL, assinatura_documento_id = NULL, assinatura_prazo_dias = ?, assinatura_lembretes = 0, assinatura_ultimo_lembrete_em = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?`,
        [ESTADOS.ENVIADO, acesso.usuario.email, prazoEscolhido, id, ESTADOS.PRONTO],
    );
    if (!u.changes) throw erro('ESTADO_INVALIDO', 'O contrato mudou enquanto você agia. Recarregue a página.', 409);
    const doc = await guardarDocumento(db, tenant, id, 'enviado', pdf, nomeArquivo);
    const mail = await enviarEmailSeguro(emailDoEnvio({ contrato: p.contrato, cliente: p.cliente, acesso, prazo: prazoEscolhido || prazoPadrao() }));
    await Esteira.registrarEvento(db, tenant, id, 'enviado', {
        de: ESTADOS.PRONTO, para: ESTADOS.ENVIADO, usuario,
        nota: `Disponível no portal para ${acesso.usuario.email}${acesso.novo ? ' (acesso criado)' : ''}. Prazo de ${prazoEscolhido || prazoPadrao()} dias para assinar. E-mail: ${rotuloEmail(mail)}.`,
        dados: { sha256: doc.sha256, email: mail.mode },
    });
    return { painel: await Esteira.painel(db, tenant, id), email: mail.mode, acessoNovo: acesso.novo };
}

async function enviarEmailSeguro(m) {
    try { return (await carteiro(m)) || { mode: 'log' }; }
    catch (e) { console.warn('[contratos] e-mail ao cliente falhou:', e.message); return { mode: 'falhou' }; }
}
const rotuloEmail = (m) => ({ smtp: 'enviado', log: 'não enviado (SMTP não configurado)', falhou: 'falhou' }[m.mode] || m.mode);

/** Reenvia o e-mail (com novo link de senha se o cliente ainda não entrou). */
async function reenviarEmail(db, tenant, id, usuario = {}) {
    const p = await Esteira.painel(db, tenant, id);
    if (p.contrato.status !== ESTADOS.ENVIADO) throw erro('ESTADO_INVALIDO', 'Só dá para reenviar o e-mail de contrato enviado aguardando o aceite.', 409);
    const acesso = await garantirAcessoPortal(db, p.cliente);
    const mail = await enviarEmailSeguro(emailDoEnvio({ contrato: p.contrato, cliente: p.cliente, acesso, prazo: prazoDoContrato(p.contrato) }));
    await Esteira.registrarEvento(db, tenant, id, 'email_reenviado', { usuario, nota: `Para ${acesso.usuario.email}: ${rotuloEmail(mail)}.` });
    return { painel: await Esteira.painel(db, tenant, id), email: mail.mode };
}

async function cancelarNaAutentique(documentoId) {
    if (!documentoId) return false;
    try { return await autentique().deleteDocument(String(documentoId)); }
    catch (e) { console.warn('[contratos] não foi possível cancelar o documento na Autentique:', documentoId, e.message); return false; }
}

/** Volta para "Pronto para envio" (cancelar envio, recusa, prazo vencido). Cancela o documento na Autentique. */
async function voltarParaPronto(db, tenant, contrato, tipoEvento, { usuario = {}, nota = null } = {}) {
    const u = await db.dbRun(
        `UPDATE contratos SET status = ?, autentique_document_id = NULL, autentique_link_cliente = NULL, assinatura_modo = NULL, assinatura_documento_id = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN (?, ?)`,
        [ESTADOS.PRONTO, contrato.id, ESTADOS.ENVIADO, ESTADOS.ASSINATURA],
    );
    if (!u.changes) return { resultado: 'ignorado' };
    await cancelarNaAutentique(contrato.autentique_document_id);
    await cancelarPropria(db, tenant, contrato);
    if (['recusado', 'expirado'].includes(tipoEvento)) await require('../crm/avisarCrm').enfileirar(db, { contrato, evento: tipoEvento });
    await Esteira.registrarEvento(db, tenant, contrato.id, tipoEvento, { de: contrato.status, para: ESTADOS.PRONTO, usuario, nota });
    return { resultado: tipoEvento };
}

async function cancelarEnvio(db, tenant, id, usuario = {}, motivo = '') {
    const p = await Esteira.painel(db, tenant, id);
    if (![ESTADOS.ENVIADO, ESTADOS.ASSINATURA].includes(p.contrato.status)) throw erro('ESTADO_INVALIDO', 'Este contrato não está enviado ao cliente.', 409);
    await voltarParaPronto(db, tenant, p.contrato, 'envio_cancelado', { usuario, nota: String(motivo || '').trim() || 'Envio cancelado pela equipe.' });
    return { painel: await Esteira.painel(db, tenant, id) };
}

/**
 * "Editar contrato" em qualquer etapa antes de ficar Ativo.
 * Enviado/Em assinatura: cancela o envio e as assinaturas abertas, avisa o cliente e deixa o contrato editável.
 * Rascunho/Aguardando/Pronto: já são editáveis. Ativo: só por termo aditivo.
 */
async function reabrirParaEdicao(db, tenant, id, usuario = {}, motivo = '') {
    const p = await Esteira.painel(db, tenant, id);
    const c = p.contrato;
    if ([ESTADOS.RASCUNHO, ESTADOS.AGUARDANDO, ESTADOS.PRONTO].includes(c.status)) return { painel: p, email: null, jaEditavel: true };
    if (![ESTADOS.ENVIADO, ESTADOS.ASSINATURA].includes(c.status)) {
        throw erro('ESTADO_INVALIDO', c.status === ESTADOS.ATIVO ? 'Contrato ativo é alterado por termo aditivo: o contrato assinado não é sobrescrito.' : `Contrato "${c.status}" não é editado por aqui.`, 409);
    }
    const m = String(motivo || '').trim();
    if (m.length < 5) throw erro('MOTIVO_OBRIGATORIO', 'Conte o motivo da edição (mín. 5 letras): ele fica no histórico e vai no aviso ao cliente.', 422);
    const r = await voltarParaPronto(db, tenant, c, 'edicao_reaberta', { usuario, nota: `Reaberto para edição. Motivo: ${m}` });
    if (r.resultado === 'ignorado') throw erro('ESTADO_INVALIDO', 'O contrato mudou enquanto você agia. Recarregue a página.', 409);
    let mail = { mode: 'sem_email' };
    const para = String(c.enviado_para || '').trim().toLowerCase();
    if (EMAIL_RE.test(para)) {
        const cliente = await db.dbGet(`SELECT nome FROM clientes WHERE id = ?`, [c.cliente_id]);
        const nome = String((cliente && cliente.nome) || '').trim();
        const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">Estamos ajustando o seu contrato</h2>
<p>Olá${nome ? `, ${esc(nome)}` : ''}.</p>
<p>O contrato <b>${esc(c.id)}</b> foi reaberto para ajustes. O aceite e a assinatura que estavam em andamento <b>não valem mais</b>, e não é preciso fazer nada agora.</p>
<p><b>Motivo:</b> ${esc(m)}</p>
<p>Assim que o contrato estiver revisado, você recebe um novo e-mail para conferir e assinar.</p>
</div>`;
        const text = `Olá${nome ? ', ' + nome : ''}. O contrato ${c.id} foi reaberto para ajustes. O aceite e a assinatura em andamento não valem mais; não é preciso fazer nada agora.\nMotivo: ${m}\nAssim que estiver revisado, você recebe um novo e-mail para conferir e assinar.`;
        mail = await enviarEmailSeguro({ to: para, subject: `Contrato ${c.id}: estamos fazendo ajustes`, html, text });
        await Esteira.registrarEvento(db, tenant, id, 'cliente_avisado_edicao', { usuario, nota: `Aviso ao cliente (${para}): ${rotuloEmail(mail)}.` });
    }
    return { painel: await Esteira.painel(db, tenant, id), email: mail.mode };
}

/* ---------- portal: o cliente confere e aceita ---------- */

async function contratoDoCliente(db, clienteId, id) {
    const c = await db.dbGet(`SELECT * FROM contratos WHERE id = ? AND cliente_id = ?`, [id, clienteId]);
    if (!c) throw erro('NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
    return c;
}

/** PDF que o cliente vê: o assinado (se houver) ou o enviado para aceite. */
async function pdfParaCliente(db, clienteId, id) {
    const c = await contratoDoCliente(db, clienteId, id);
    const assinado = await documento(db, id, 'assinado');
    if (assinado) return { pdf: assinado.pdf, nome: `contrato-${id}-assinado.pdf` };
    if ([ESTADOS.ENVIADO, ESTADOS.ASSINATURA].includes(c.status)) {
        const enviado = await documento(db, id, 'enviado');
        if (enviado) return { pdf: enviado.pdf, nome: `contrato-${id}.pdf` };
    }
    throw erro('SEM_DOCUMENTO', 'O documento deste contrato ainda não está disponível.', 404);
}

/**
 * "Aceitar e assinar": registra o aceite, cria o documento na Autentique e devolve o link de assinatura do cliente.
 * Repetir o clique devolve o mesmo link.
 */
async function aceitar(db, { portalUser, clienteId, id, ip = null, userAgent = null, agora = new Date() }) {
    let c = await contratoDoCliente(db, clienteId, id);
    const tenant = c.tenant_id || 'tnt_default';
    if (c.status === ESTADOS.ASSINATURA && c.assinatura_modo === 'propria') return { modo: 'propria', status: c.status, repetido: true };
    if (c.status === ESTADOS.ASSINATURA && c.autentique_link_cliente) return { link: c.autentique_link_cliente, status: c.status, repetido: true };
    const travado = c.status === ESTADOS.ASSINATURA && !c.autentique_document_id && c.autentique_criado_em
        && (agora - new Date(c.autentique_criado_em)) > RESERVA_TRAVADA_MS;
    if (c.status === ESTADOS.ASSINATURA && !travado) throw erro('EM_PROCESSAMENTO', 'Estamos preparando a assinatura. Aguarde alguns segundos e tente de novo.', 409);
    if (c.status !== ESTADOS.ENVIADO && !travado) throw erro('ESTADO_INVALIDO', 'Este contrato não está aguardando o seu aceite.', 409);
    const cliente = await db.dbGet(`SELECT id, nome, email FROM clientes WHERE id = ?`, [clienteId]);
    const emailCliente = String((cliente && cliente.email) || c.enviado_para || portalUser.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(emailCliente)) throw erro('SEM_EMAIL', 'Seu cadastro está sem e-mail. Fale com a Renostter.', 422);
    const enviado = await documento(db, id, 'enviado');
    if (!enviado) throw erro('SEM_DOCUMENTO', 'O documento deste contrato não está disponível. Fale com a Renostter.', 409);
    const rep = c.status === ESTADOS.ENVIADO ? await representantePropria(db) : null;
    if (rep) return aceitarPropria(db, { c, tenant, portalUser, cliente, emailCliente, enviado, rep, ip, userAgent, agora });
    const at = autentique();
    if (at.isMock && process.env.NODE_ENV === 'production') throw erro('AUTENTIQUE_INDISPONIVEL', 'Assinatura digital indisponível no momento. Fale com a Renostter.', 503);
    const uso = await usoDoMes(db, agora);
    if (uso.restam <= 0) {
        await Esteira.registrarEvento(db, tenant, id, 'limite_autentique', { nota: `Cliente aceitou, mas o limite mensal da Autentique (${uso.limite}) acabou. Assine em papel ou aguarde o próximo mês.` });
        throw erro('LIMITE_AUTENTIQUE', 'A assinatura digital está temporariamente indisponível. A Renostter foi avisada e entrará em contato.', 503);
    }
    const repEmail = String(process.env.CONTRATOS_REPRESENTANTE_EMAIL || process.env.RH_REPRESENTANTE_EMAIL || '').trim().toLowerCase();
    const repNome = process.env.CONTRATOS_REPRESENTANTE_NOME || process.env.RH_REPRESENTANTE_NOME || process.env.COMPANY_NAME || 'Renostter';
    if (!EMAIL_RE.test(repEmail)) throw erro('SEM_REPRESENTANTE', 'Assinatura digital indisponível no momento. Fale com a Renostter.', 503);
    const aceite = {
        portal_user_id: portalUser.id, nome: portalUser.nome || null, email: portalUser.email || null,
        ip, user_agent: userAgent ? String(userAgent).slice(0, 300) : null, sha256_pdf: enviado.sha256, em: agora.toISOString(),
    };
    // reserva
    const r = await db.dbRun(
        `UPDATE contratos SET status = ?, aceite_json = ?, autentique_criado_em = ?, assinatura_erro = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND (status = ? OR (status = ? AND autentique_document_id IS NULL AND autentique_criado_em < ?))`,
        [ESTADOS.ASSINATURA, JSON.stringify(aceite), agora, id, ESTADOS.ENVIADO, ESTADOS.ASSINATURA, new Date(agora - RESERVA_TRAVADA_MS)],
    );
    if (!r.changes) throw erro('EM_PROCESSAMENTO', 'Estamos preparando a assinatura. Aguarde alguns segundos e tente de novo.', 409);
    await Esteira.registrarEvento(db, tenant, id, 'aceite', { de: c.status, para: ESTADOS.ASSINATURA, usuario: { nome: portalUser.nome || portalUser.email },
        nota: `Aceite no portal por ${portalUser.email}${ip ? ` (IP ${ip})` : ''}.`, dados: aceite });
    const signers = [{ name: (cliente && cliente.nome) || portalUser.nome || emailCliente, email: emailCliente }];
    if (repEmail !== emailCliente) signers.push({ name: repNome, email: repEmail });
    let doc;
    try {
        doc = await at.createDocumentFromPdf({
            name: `Contrato ${id} — ${(cliente && cliente.nome) || emailCliente}`, pdf: enviado.pdf, signers,
            message: 'Contrato de prestação de serviços Renostter para sua assinatura. Em caso de dúvida, responda este e-mail ou fale com a Renostter.',
        });
    } catch (e) {
        await db.dbRun(`UPDATE contratos SET status = ?, assinatura_erro = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ? AND autentique_document_id IS NULL`,
            [ESTADOS.ENVIADO, String(e.message || e).slice(0, 500), id, ESTADOS.ASSINATURA]);
        console.warn('[contratos] Autentique recusou o envio do contrato', id, e.message);
        throw erro('AUTENTIQUE_FALHOU', 'Não conseguimos abrir a assinatura agora. Tente de novo em alguns minutos.', 502);
    }
    const sig = (doc.signatures || []).find((x) => String(x.email || '').toLowerCase() === emailCliente);
    const link = sig ? sig.link || null : null;
    const u = await db.dbRun(
        `UPDATE contratos SET autentique_document_id = ?, autentique_link_cliente = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ? AND autentique_document_id IS NULL`,
        [String(doc.id), link, id, ESTADOS.ASSINATURA],
    );
    if (!u.changes) {
        await cancelarNaAutentique(doc.id);
        throw erro('ESTADO_INVALIDO', 'O contrato mudou enquanto você agia. Recarregue a página.', 409);
    }
    await Esteira.registrarEvento(db, tenant, id, 'autentique_criado', { nota: `Documento criado na Autentique para ${signers.map((s) => s.email).join(', ')}.`, dados: { documento: String(doc.id) } });
    return { link, status: ESTADOS.ASSINATURA, repetido: false };
}

/* ---------- conclusão (webhook e verificação) ---------- */

/** Documento assinado por todos: guarda o PDF assinado e ativa o contrato. Idempotente. */
async function concluir(db, { contrato, urlAssinado = null }) {
    const tenant = contrato.tenant_id || 'tnt_default';
    if (![ESTADOS.ASSINATURA, ESTADOS.ATIVO].includes(contrato.status)) {
        await Esteira.registrarEvento(db, tenant, contrato.id, 'assinado_fora_do_fluxo', { nota: `A Autentique informou assinatura com o contrato em "${contrato.status}": confira com o cliente.` });
        return { resultado: 'apos_encerrar' };
    }
    const at = autentique();
    const baixar = async () => at.baixarArquivo(urlAssinado || (await at.getDocumentFiles(contrato.autentique_document_id)).signed);
    let primeiraVez = false;
    let pdf = null;
    if (contrato.status === ESTADOS.ASSINATURA) {
        const url = urlAssinado || (await at.getDocumentFiles(contrato.autentique_document_id)).signed;
        if (!url) throw new Error('PDF assinado ainda indisponível na Autentique');
        pdf = await at.baixarArquivo(url);
        const u = await db.dbRun(`UPDATE contratos SET status = ?, assinado_em = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?`,
            [ESTADOS.ATIVO, contrato.id, ESTADOS.ASSINATURA]);
        if (!u.changes) return { resultado: 'duplicado' };
        primeiraVez = true;
    }
    const jaTem = await db.dbGet(`SELECT id FROM contrato_documentos WHERE contrato_id = ? AND tipo = 'assinado'`, [contrato.id]);
    if (!primeiraVez && jaTem) return { resultado: 'duplicado' };
    const problemas = [];
    if (!jaTem) {
        try { await guardarDocumento(db, tenant, contrato.id, 'assinado', pdf || await baixar(), `contrato-${contrato.id}-assinado.pdf`); }
        catch (e) { problemas.push('PDF assinado não foi salvo: ' + e.message); }
    }
    await db.dbRun(`UPDATE contratos SET assinatura_erro = ? WHERE id = ?`, [problemas.length ? problemas.join(' | ').slice(0, 500) : null, contrato.id]);
    if (primeiraVez) {
        await Esteira.registrarEvento(db, tenant, contrato.id, 'assinado', { de: ESTADOS.ASSINATURA, para: ESTADOS.ATIVO,
            nota: problemas.length ? `Assinado por todos. ${problemas.join(' ')}` : 'Assinado por todos na Autentique. Contrato ativo.' });
        await efeitosDaAtivacao(db, tenant, contrato, 'Assinatura digital');
    }
    return { resultado: primeiraVez ? 'assinado' : 'completado', problemas };
}

/** O que acontece quando o contrato vira Ativo (vale para a Autentique e para a assinatura própria). */
async function efeitosDaAtivacao(db, tenant, contrato, origem) {
    try {
        const painel = await Esteira.painel(db, tenant, contrato.id);
        await require('../../routes/contratos-esteira').previsaoNoCaixa(painel, tenant);
    } catch (e) { console.warn('[contratos] previsão no caixa após assinatura falhou:', e.message); }
    // fase 5a: liga a cobrança automática (Asaas/Cora) no padrão da empresa
    await require('./cobranca').aoAtivarContrato(db, tenant, contrato.id, { nome: origem });
    // fase 5b: agenda das visitas preventivas/PMOC e aviso ao CRM (negócio fica em "Fechou")
    await require('./visitas').aoAtivarContrato(db, tenant, contrato.id, { nome: origem });
    await require('../crm/avisarCrm').enfileirar(db, { contrato, evento: 'assinado' });
    // comercial integrado, fase E: passos da implantação (boas-vindas, portal, cobrança, equipamentos, vistoria, PMOC, 1ª visita)
    await require('./onboarding').aoAtivarContrato(db, tenant, contrato.id, { nome: origem });
}

/* ---------- assinatura própria (dentro do ERP) ---------- */

const EMAILS_REP = () => String(process.env.CONTRATOS_REPRESENTANTE_EMAIL || process.env.RH_REPRESENTANTE_EMAIL || '')
    .split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => EMAIL_RE.test(e));

/** Usuário do ERP que assina pela Renostter, ou null (usa a Autentique). */
async function representantePropria(db) {
    if (String(process.env.CONTRATOS_ASSINATURA_PROPRIA || 'true').toLowerCase() === 'false') return null;
    for (const email of EMAILS_REP()) {
        const u = await db.dbGet(
            `SELECT id, COALESCE(nome, name, username) AS nome, email FROM usuarios WHERE LOWER(email) = ? AND excluido_em IS NULL ORDER BY id LIMIT 1`, [email]);
        if (u) return u;
    }
    return null;
}

const mailerDoContrato = () => ({ enviarEmail: (m) => carteiro(m) });
const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function aceitarPropria(db, { c, tenant, portalUser, cliente, emailCliente, enviado, rep, ip, userAgent, agora }) {
    const Assin = require('../assinaturas');
    const id = c.id;
    const aceite = {
        portal_user_id: portalUser.id, nome: portalUser.nome || null, email: portalUser.email || null,
        ip, user_agent: userAgent ? String(userAgent).slice(0, 300) : null, sha256_pdf: enviado.sha256, em: agora.toISOString(), modo: 'propria',
    };
    const r = await db.dbRun(
        `UPDATE contratos SET status = ?, aceite_json = ?, assinatura_modo = 'propria', assinatura_erro = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?`,
        [ESTADOS.ASSINATURA, JSON.stringify(aceite), id, ESTADOS.ENVIADO],
    );
    if (!r.changes) throw erro('EM_PROCESSAMENTO', 'Estamos preparando a assinatura. Aguarde alguns segundos e tente de novo.', 409);
    await Esteira.registrarEvento(db, tenant, id, 'aceite', { de: ESTADOS.ENVIADO, para: ESTADOS.ASSINATURA, usuario: { nome: portalUser.nome || portalUser.email },
        nota: `Aceite no portal por ${portalUser.email}${ip ? ` (IP ${ip})` : ''}. Assinatura própria do ERP.`, dados: aceite });
    const nomeCliente = (cliente && cliente.nome) || portalUser.nome || emailCliente;
    const resumo = [
        `# Contrato ${id}`,
        `Contratante: ${nomeCliente}`,
        'Contratada: Renostter',
        c.valor_mensal != null ? `Valor mensal: ${moeda(c.valor_mensal)}` : null,
        `O texto completo do contrato é o PDF enviado ao cliente (SHA-256 ${enviado.sha256}). Esta assinatura vale para aquele PDF, sem alterações.`,
    ].filter(Boolean).join('\n');
    try {
        const doc = await Assin.criar(db, {
            tenant, titulo: `Contrato ${id} - ${nomeCliente}`, tipo: 'contrato', conteudo: resumo, hashFixo: enviado.sha256,
            referencia: { tipo: 'contrato', id }, criadoPor: null,
            signatarios: [
                { usuario_id: `portal:${portalUser.id}`, nome: nomeCliente, email: emailCliente, papel: 'Contratante (cliente)' },
                { usuario_id: rep.id, nome: rep.nome, email: rep.email, papel: 'Contratada (Renostter)' },
            ],
        });
        await Assin.enviar(db, doc.id, tenant, { mailer: mailerDoContrato() });
        await Assin.registrarLeitura(db, doc.id, tenant, `portal:${portalUser.id}`, { agora });
        await db.dbRun(`UPDATE contratos SET assinatura_documento_id = ? WHERE id = ?`, [doc.id, id]);
        await Esteira.registrarEvento(db, tenant, id, 'assinatura_propria_criada', { nota: `Aguardando a assinatura do cliente (código por e-mail) e depois de ${rep.nome || rep.email}.`, dados: { documento: doc.id } });
        return { modo: 'propria', status: ESTADOS.ASSINATURA, documento_id: doc.id, repetido: false };
    } catch (e) {
        await db.dbRun(`UPDATE contratos SET status = ?, assinatura_modo = NULL, assinatura_erro = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?`,
            [ESTADOS.ENVIADO, String(e.message || e).slice(0, 500), id, ESTADOS.ASSINATURA]);
        console.warn('[contratos] assinatura própria não abriu para o contrato', id, e.message);
        throw erro('ASSINATURA_FALHOU', 'Não conseguimos abrir a assinatura agora. Tente de novo em alguns minutos.', 502);
    }
}

/** Documento de assinatura própria do contrato do cliente (confere que é dele). */
async function documentoPropriaDoCliente(db, clienteId, id) {
    const c = await contratoDoCliente(db, clienteId, id);
    if (c.status !== ESTADOS.ASSINATURA || c.assinatura_modo !== 'propria' || !c.assinatura_documento_id) {
        throw erro('SEM_ASSINATURA', 'Este contrato não está aguardando a sua assinatura.', 409);
    }
    return { c, tenant: c.tenant_id || 'tnt_default', docId: c.assinatura_documento_id };
}

/** Situação da assinatura própria para o portal. */
async function situacaoPropria(db, clienteId, id) {
    const { tenant, docId } = await documentoPropriaDoCliente(db, clienteId, id);
    const { doc, sigs } = await require('../assinaturas').carregar(db, docId, tenant);
    const cli = sigs.find((x) => require('../assinaturas').ehPortal(x.usuario_id));
    const rep = sigs.find((x) => !require('../assinaturas').ehPortal(x.usuario_id));
    return {
        documento_id: doc.id, status: doc.status,
        cliente_assinou: !!(cli && cli.status === 'assinado'), cliente_assinou_em: cli ? cli.assinado_em : null,
        renostter_assinou: !!(rep && rep.status === 'assinado'),
    };
}

async function pedirCodigoPropria(db, { portalUser, clienteId, id, mailer = mailerDoContrato() }) {
    const { tenant, docId } = await documentoPropriaDoCliente(db, clienteId, id);
    return require('../assinaturas').pedirCodigo(db, docId, tenant, `portal:${portalUser.id}`, { mailer });
}

async function assinarPropria(db, { portalUser, clienteId, id, codigo, nomeDigitado, concordo, ip, userAgent, mailer = mailerDoContrato() }) {
    const { tenant, docId } = await documentoPropriaDoCliente(db, clienteId, id);
    await require('../assinaturas').assinar(db, docId, tenant, `portal:${portalUser.id}`, { codigo, nomeDigitado, concordo, ip, userAgent, mailer });
    return situacaoPropria(db, clienteId, id).catch(() => ({ cliente_assinou: true }));
}

/** O cliente recusa assinar no portal (sempre com motivo). */
async function recusarPropria(db, { portalUser, clienteId, id, motivo, ip, mailer = mailerDoContrato() }) {
    const { tenant, docId } = await documentoPropriaDoCliente(db, clienteId, id);
    await require('../assinaturas').recusar(db, docId, tenant, `portal:${portalUser.id}`, { motivo, ip, mailer });
    return { resultado: 'recusado' };
}

/** O contrato foi assinado pelos dois lados no ERP: guarda o PDF assinado e ativa. Idempotente. */
async function concluirPropria(db, { contratoId, pdf, documentoId }) {
    const contrato = await db.dbGet(`SELECT * FROM contratos WHERE id = ?`, [contratoId]);
    if (!contrato) return { resultado: 'sem_contrato' };
    const tenant = contrato.tenant_id || 'tnt_default';
    if (contrato.status !== ESTADOS.ASSINATURA) {
        await Esteira.registrarEvento(db, tenant, contrato.id, 'assinado_fora_do_fluxo', { nota: `A assinatura própria terminou com o contrato em "${contrato.status}": confira com o cliente.` });
        return { resultado: 'apos_encerrar' };
    }
    const u = await db.dbRun(`UPDATE contratos SET status = ?, assinado_em = CURRENT_TIMESTAMP, assinatura_erro = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?`,
        [ESTADOS.ATIVO, contrato.id, ESTADOS.ASSINATURA]);
    if (!u.changes) return { resultado: 'duplicado' };
    const problemas = [];
    try { await guardarDocumento(db, tenant, contrato.id, 'assinado', pdf, `contrato-${contrato.id}-assinado.pdf`); }
    catch (e) { problemas.push('PDF assinado não foi salvo: ' + e.message); }
    if (problemas.length) await db.dbRun(`UPDATE contratos SET assinatura_erro = ? WHERE id = ?`, [problemas.join(' | ').slice(0, 500), contrato.id]);
    await Esteira.registrarEvento(db, tenant, contrato.id, 'assinado', { de: ESTADOS.ASSINATURA, para: ESTADOS.ATIVO,
        nota: problemas.length ? `Assinado por todos. ${problemas.join(' ')}` : 'Assinado pelo cliente e pela Renostter no ERP. Contrato ativo.', dados: { documento: documentoId } });
    await efeitosDaAtivacao(db, tenant, contrato, 'Assinatura digital');
    return { resultado: 'assinado', problemas };
}

/** Cancela o documento de assinatura própria (envio cancelado, recusa, prazo). Não mexe em documento já concluído. */
async function cancelarPropria(db, tenant, contrato) {
    if (!contrato.assinatura_documento_id) return;
    try {
        const r = await db.dbRun(`UPDATE documentos_assinatura SET status = 'cancelado' WHERE id = ? AND status IN ('rascunho', 'aguardando')`, [contrato.assinatura_documento_id]);
        if (r && r.changes) await require('../assinaturas').registrarEvento(db, contrato.assinatura_documento_id, null, 'cancelado', 'Assinatura cancelada: o contrato voltou para "Pronto para envio"');
    } catch (e) { console.warn('[contratos] não foi possível cancelar a assinatura própria:', contrato.assinatura_documento_id, e.message); }
}

/** O cliente (ou a Renostter) recusou assinar no ERP. O contrato volta a "Pronto para envio", o CRM e a equipe são avisados. */
async function recusadoPropria(db, { contratoId, quem, motivo, mailer } = {}) {
    const contrato = await db.dbGet(`SELECT * FROM contratos WHERE id = ?`, [contratoId]);
    if (!contrato || contrato.status !== ESTADOS.ASSINATURA) return { resultado: 'ignorado' };
    const tenant = contrato.tenant_id || 'tnt_default';
    const r = await voltarParaPronto(db, tenant, contrato, 'recusado', { usuario: { nome: quem }, nota: `Recusado por ${quem}. Motivo: ${motivo}` });
    try {
        const para = require('../alertas').destinatarios();
        if (r.resultado === 'recusado' && para.length) {
            const texto = `${quem} recusou assinar o contrato ${contrato.id}.\nMotivo: ${motivo}\n\nO contrato voltou para "Pronto para envio". Converse com o cliente, ajuste e envie de novo.`;
            await (mailer ? mailer.enviarEmail.bind(mailer) : carteiro)({ to: para.join(','), subject: `Contrato ${contrato.id} recusado`, text: texto, html: `<p>${esc(texto).replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>')}</p>` });
        }
    } catch (e) { console.warn('[contratos] aviso de recusa à equipe falhou:', e.message); }
    return r;
}

async function recusado(db, { contrato }) {
    if (contrato.status !== ESTADOS.ASSINATURA) return { resultado: 'ignorado' };
    return voltarParaPronto(db, contrato.tenant_id || 'tnt_default', contrato, 'recusado', { nota: 'Assinatura recusada na Autentique. Converse com o cliente, ajuste e envie de novo.' });
}

/** Confere na Autentique (webhook perdido ou botão "Verificar assinatura"). */
async function verificarNaAutentique(db, { contrato }) {
    if (contrato.status !== ESTADOS.ASSINATURA || !contrato.autentique_document_id) return { resultado: 'ignorado', status: contrato.status };
    const info = await autentique().getDocumentFiles(contrato.autentique_document_id);
    const todas = info.signatures || [];
    const comAcao = todas.filter((s) => s.acao);
    const sigs = comAcao.length ? comAcao.filter((s) => /^SIGN/i.test(String(s.acao))) : todas.filter((s) => s.assinou || s.recusou || s.email);
    if (sigs.some((s) => s.recusou)) return recusado(db, { contrato });
    if (sigs.length && sigs.every((s) => s.assinou)) {
        if (!info.signed) return { resultado: 'pendente', motivo: 'Todos assinaram; a Autentique ainda está gerando o PDF assinado.' };
        return concluir(db, { contrato, urlAssinado: info.signed });
    }
    return { resultado: 'pendente', assinaram: sigs.filter((s) => s.assinou).length, total: sigs.length };
}

async function verificar(db, tenant, id) {
    const c = await db.dbGet('SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?', [id, tenant, tenant]);
    if (!c) throw erro('CONTRATO_NAO_ENCONTRADO', 'Contrato não encontrado.', 404);
    const r = await verificarNaAutentique(db, { contrato: c });
    return { ...r, painel: await Esteira.painel(db, tenant, id) };
}

/** Rotina (a cada hora): contratos em assinatura, caso algum webhook não tenha chegado. */
async function verificarEmAssinatura(db, { limite = 30 } = {}) {
    const lista = await db.dbAll(`SELECT * FROM contratos WHERE status = ? AND autentique_document_id IS NOT NULL ORDER BY autentique_criado_em LIMIT ${Number(limite) | 0}`, [ESTADOS.ASSINATURA]);
    const out = { avaliados: lista.length, concluidos: 0 };
    for (const c of lista) {
        try { const r = await verificarNaAutentique(db, { contrato: c }); if (['assinado', 'recusado'].includes(r.resultado)) out.concluidos++; }
        catch (e) { console.warn('[contratos] verificação do contrato', c.id, 'na Autentique falhou:', e.message); }
    }
    return out;
}

/** Rotina diária: enviado/em assinatura além do prazo do contrato (padrão 10 dias) volta para "Pronto para envio". */
async function expirarVencidos(db, { agora = new Date() } = {}) {
    const candidatos = await db.dbAll(`SELECT * FROM contratos WHERE status IN (?, ?) AND enviado_em IS NOT NULL`, [ESTADOS.ENVIADO, ESTADOS.ASSINATURA]);
    const lista = candidatos.filter((c) => new Date(c.enviado_em).getTime() < agora.getTime() - prazoDoContrato(c) * 86400000);
    let expirados = 0;
    for (const c of lista) {
        try {
            // assinatura própria: se o cliente já assinou, só falta a Renostter — não expira
            if (c.status === ESTADOS.ASSINATURA && c.assinatura_modo === 'propria' && c.assinatura_documento_id) {
                const ja = await db.dbGet(`SELECT 1 AS ok FROM documento_signatarios WHERE documento_id = ? AND usuario_id LIKE 'portal:%' AND status = 'assinado'`, [c.assinatura_documento_id]);
                if (ja) continue;
            }
            // assinou e o webhook não chegou: conclui em vez de expirar
            if (c.status === ESTADOS.ASSINATURA && c.autentique_document_id) {
                const r = await verificarNaAutentique(db, { contrato: c });
                if (r.resultado !== 'pendente') continue;
            }
            const r = await voltarParaPronto(db, c.tenant_id || 'tnt_default', c, 'expirado', { nota: `Sem assinatura em ${prazoDoContrato(c)} dias. Envie de novo se o cliente ainda quiser.` });
            if (r.resultado === 'expirado') expirados++;
        } catch (e) { console.warn('[contratos] expiração do contrato', c.id, 'falhou:', e.message); }
    }
    return { avaliados: lista.length, expirados };
}

/* ---------- corrigir o e-mail do cliente e lembretes ---------- */

/** E-mail digitado errado: troca o e-mail do acesso ao portal enquanto o cliente nunca entrou, gera novo convite e reenvia. */
async function corrigirEmailCliente(db, tenant, id, novoEmail, usuario = {}) {
    const p = await Esteira.painel(db, tenant, id);
    const c = p.contrato;
    if (c.status !== ESTADOS.ENVIADO) throw erro('ESTADO_INVALIDO', 'O e-mail só pode ser corrigido enquanto o contrato está "Enviado" e o cliente ainda não aceitou.', 409);
    const email = String(novoEmail || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw erro('EMAIL_INVALIDO', 'Digite um e-mail válido.', 422);
    const antigo = String(c.enviado_para || '').trim().toLowerCase();
    if (email === antigo) throw erro('EMAIL_IGUAL', 'Este já é o e-mail do envio.', 422);
    const pu = await db.dbGet(`SELECT id, nome, ativo, ultimo_login_at FROM portal_users WHERE cliente_id = ? AND LOWER(email) = ?`, [c.cliente_id, antigo]);
    if (!pu) throw erro('SEM_ACESSO_PORTAL', 'Não achei o acesso do portal que recebeu este contrato.', 409);
    if (pu.ultimo_login_at) throw erro('PORTAL_JA_ACESSOU', 'Este e-mail já entrou no portal. Peça ao cliente para trocar o e-mail pelo próprio portal ou cancele o envio e envie de novo.', 409);
    const emUso = await db.dbGet(`SELECT id FROM portal_users WHERE LOWER(email) = ? AND id <> ?`, [email, pu.id]);
    if (emUso) throw erro('PORTAL_EMAIL_EM_USO', 'Este e-mail já dá acesso ao portal de outro cliente.', 409);
    const convite = crypto.randomBytes(32).toString('hex');
    const expira = new Date(Date.now() + CONVITE_DIAS * 86400000).toISOString();
    await db.dbRun(`UPDATE portal_users SET email = ?, email_verificado = 0, password_reset_token = ?, password_reset_expira_em = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [email, convite, expira, pu.id]);
    await db.dbRun(`UPDATE contratos SET enviado_para = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [email, id]);
    const acesso = { usuario: { id: pu.id, email, nome: pu.nome, ativo: 1 }, novo: false, convite };
    const mail = await enviarEmailSeguro(emailDoEnvio({ contrato: c, cliente: p.cliente || {}, acesso, prazo: prazoDoContrato(c) }));
    await Esteira.registrarEvento(db, tenant, id, 'email_corrigido', { usuario, nota: `E-mail do envio corrigido de ${antigo || '(vazio)'} para ${email}. Novo convite enviado: ${rotuloEmail(mail)}.` });
    return { painel: await Esteira.painel(db, tenant, id), email: mail.mode };
}

function emailDeLembrete({ contrato, cliente, para, link, vence }) {
    const nome = String((cliente && cliente.nome) || '').trim();
    const subject = `Lembrete: o contrato ${contrato.id} aguarda a sua assinatura`;
    const html = `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#12303f">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0088cc;font-weight:700">Renostter</p>
<h2 style="margin:4px 0 12px">Seu contrato aguarda a assinatura</h2>
<p>Olá${nome ? `, ${esc(nome)}` : ''}.</p>
<p>O contrato <b>${esc(contrato.id)}</b> ainda não foi assinado. Entre no Portal do Cliente, confira o documento e conclua a assinatura.</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#0088cc;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Abrir o portal</a></p>
<p style="font-size:13px;color:#56707d">O prazo para assinar termina em ${vence}. Depois disso, o contrato precisa ser enviado de novo.</p>
</div>`;
    const text = `Lembrete: o contrato ${contrato.id} ainda aguarda a sua assinatura.\nEntre no portal: ${link}\nO prazo termina em ${vence}.`;
    return { to: para, subject, html, text };
}

/** Rotina diária: lembra o cliente (e a Renostter) nos dias 3, 6 e 9 do prazo. Nunca duas vezes no mesmo dia, nunca depois de assinar. */
async function lembrarAssinaturas(db, { agora = new Date(), mailer } = {}) {
    const enviar = mailer ? (m) => mailer.enviarEmail(m) : enviarEmailSeguro;
    const Assin = require('../assinaturas');
    const lista = await db.dbAll(
        `SELECT * FROM contratos WHERE enviado_em IS NOT NULL AND (status = ? OR (status = ? AND assinatura_modo = 'propria'))`, [ESTADOS.ENVIADO, ESTADOS.ASSINATURA]);
    let enviados = 0;
    for (const c of lista) {
        try {
            const tenant = c.tenant_id || 'tnt_default';
            const prazo = prazoDoContrato(c);
            const dias = (agora.getTime() - new Date(c.enviado_em).getTime()) / 86400000;
            const devidos = Assin.DIAS_LEMBRETE.filter((d) => d < prazo && dias >= d).length;
            if (devidos <= Number(c.assinatura_lembretes || 0)) continue;
            await db.dbRun(`UPDATE contratos SET assinatura_lembretes = ?, assinatura_ultimo_lembrete_em = ? WHERE id = ?`, [devidos, agora.toISOString(), c.id]);
            const vence = new Date(new Date(c.enviado_em).getTime() + prazo * 86400000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
            const cliente = await db.dbGet(`SELECT id, nome, email FROM clientes WHERE id = ?`, [c.cliente_id]);
            let para = null; let link = portalUrl(); let quem = 'cliente';
            if (c.status === ESTADOS.ENVIADO) {
                para = String(c.enviado_para || '').trim().toLowerCase();
                const pu = await db.dbGet(`SELECT id, ultimo_login_at FROM portal_users WHERE cliente_id = ? AND LOWER(email) = ?`, [c.cliente_id, para]);
                if (pu && !pu.ultimo_login_at) {
                    const convite = crypto.randomBytes(32).toString('hex');
                    await db.dbRun(`UPDATE portal_users SET password_reset_token = ?, password_reset_expira_em = ? WHERE id = ?`, [convite, new Date(Date.now() + CONVITE_DIAS * 86400000).toISOString(), pu.id]);
                    link = `${portalUrl()}#redefinir=${encodeURIComponent(convite)}`;
                }
            } else if (c.assinatura_documento_id) {
                const { sigs } = await Assin.carregar(db, c.assinatura_documento_id, tenant);
                const proximo = sigs.find((x) => x.status !== 'assinado');
                if (!proximo) continue;
                para = String(proximo.email || '').trim().toLowerCase();
                if (!Assin.ehPortal(proximo.usuario_id)) { quem = 'Renostter'; link = `${appUrl()}/crm/`; }
            }
            if (!EMAIL_RE.test(para || '')) { await Esteira.registrarEvento(db, tenant, c.id, 'lembrete_assinatura', { nota: `Lembrete ${devidos} não enviado: sem e-mail válido.` }); continue; }
            const m = emailDeLembrete({ contrato: c, cliente, para, link, vence });
            if (quem === 'Renostter') {
                m.html = `<p>O contrato <b>${esc(c.id)}</b> já foi assinado pelo cliente e aguarda a assinatura da Renostter no ERP (aviso "Documentos para assinar").</p>`;
                m.text = `O contrato ${c.id} já foi assinado pelo cliente e aguarda a assinatura da Renostter no ERP (aviso "Documentos para assinar").`;
                m.subject = `Lembrete: contrato ${c.id} aguarda a assinatura da Renostter`;
            }
            const r = await enviar(m);
            await Esteira.registrarEvento(db, tenant, c.id, 'lembrete_assinatura', { nota: `Lembrete ${devidos} para ${para} (${quem}): ${rotuloEmail(r || { mode: 'log' })}.` });
            if (c.assinatura_documento_id) await Assin.registrarEvento(db, c.assinatura_documento_id, null, 'lembrete', `Lembrete ${devidos} enviado a ${quem}`, { agora });
            enviados++;
        } catch (e) { console.warn('[contratos] lembrete do contrato', c.id, 'falhou:', e.message); }
    }
    return { avaliados: lista.length, enviados };
}

module.exports = {
    ESTADOS, PRAZO_DIAS, PRAZO_MAX_DIAS, prazoPadrao, prazoDoContrato,
    enviarAoCliente, reenviarEmail, cancelarEnvio, reabrirParaEdicao, garantirAcessoPortal, usoDoMes,
    pdfParaCliente, aceitar, concluir, concluirPropria, representantePropria, situacaoPropria, pedirCodigoPropria, assinarPropria, recusarPropria, recusado, verificarNaAutentique, verificar, verificarEmAssinatura, expirarVencidos,
    recusadoPropria, corrigirEmailCliente, lembrarAssinaturas,
    documento, _usarAutentique, _usarMailer,
};
