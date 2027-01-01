/**
 * /api/portal — Endpoints REST do Portal do Cliente (Sprint 15)
 *
 * Autenticação separada (JWT aud='renostter-portal') via middleware `portalAuth`.
 *
 * Endpoints públicos:
 *   POST /api/portal/auth/login     → email + senha → JWT
 *   POST /api/portal/auth/forgot    → gera token de reset
 *   POST /api/portal/auth/reset     → reseta senha com token
 *
 * Endpoints autenticados (requer Bearer token):
 *   POST /api/portal/auth/logout
 *   POST /api/portal/auth/refresh
 *   GET  /api/portal/me
 *   GET  /api/portal/contracts
 *   GET  /api/portal/contracts/:id
 *   GET  /api/portal/bills
 *   GET  /api/portal/bills/:id
 *   GET  /api/portal/tickets
 *   GET  /api/portal/tickets/:id
 *   GET  /api/portal/tickets/:id/location  (Fase 1.2 — localização do técnico, só se "Em Andamento")
 *   POST /api/portal/tickets
 *   GET  /api/portal/equipment
 *   GET  /api/portal/notifications
 *   POST /api/portal/notifications/:id/read
 *   PUT  /api/portal/profile
 *
 * Endpoints admin (criar/gerenciar portal users):
 *   POST /api/portal/admin/users    → cria portal_user para um cliente
 *   GET  /api/portal/admin/users    → lista
 *   PATCH /api/portal/admin/users/:id/disable
 *   PATCH /api/portal/admin/users/:id/enable
 */

const express = require('express');
const router = express.Router();

const PortalService = require('../services/PortalService');
const Assinatura = require('../services/contratos/assinatura');
const LGPDService = require('../services/LGPDService');
const Config = require('../config');
const { portalAuthMiddleware, generateTokensForPortal, verifyToken, signAccessToken } = require('../middleware/portalAuth');
const { requireRole } = require('../middleware/authJWT');
const { validate, schemas } = require('../middleware/validate');
const db = require('../db/provedor');

function getClientIp(req) {
    return req.ip || req.socket.remoteAddress;
}

function asyncHandler(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// ════════════════════════════════════════════════════════════════
// AUTH (público)
// ════════════════════════════════════════════════════════════════

router.post('/auth/login', validate(schemas.portalLogin), asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    try {
        const { portalUser, cliente } = await PortalService.authenticate(email, password, getClientIp(req));
        const tokens = await generateTokensForPortal(portalUser, getClientIp(req), req.headers['user-agent']);
        return res.json({
            success: true,
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            expiresIn: '15m',  // SECURITY FIX V17: alinhado com TTL do token
            portalUser: {
                id: portalUser.id,
                email: portalUser.email,
                nome: portalUser.nome,
                telefone: portalUser.telefone,
            },
            cliente: cliente ? {
                id: cliente.id,
                nome: cliente.nome,
                email: cliente.email,
                telefone: cliente.telefone,
            } : null,
        });
    } catch (e) {
        return res.status(401).json({ success: false, error: e.message, code: 'AUTH_FAILED' });
    }
}));

router.post('/auth/forgot', validate(schemas.portalForgot), asyncHandler(async (req, res) => {
    const { email } = req.body;
    const result = await PortalService.requestPasswordReset(email);
    if (result.token) {
        const base = String(Config.texto('APP_PUBLIC_URL')).replace(/\/+$/, '');
        const link = `${base}/crm/portal/#redefinir=${encodeURIComponent(result.token)}`;
        try {
            await require('../services/Mailer').enviarEmail({
                to: result.email, subject: 'Redefinir sua senha do Portal do Cliente Renostter',
                text: `Para criar uma nova senha, abra o link (vale por 1 hora): ${link}\n\nSe você não pediu, ignore este e-mail.`,
                html: `<p>Para criar uma nova senha do Portal do Cliente Renostter, clique no link abaixo (vale por 1 hora):</p><p><a href="${link}">Criar nova senha</a></p><p style="color:#56707d;font-size:13px">Se você não pediu, ignore este e-mail.</p>`,
            });
        } catch (e) { console.warn('[portal] e-mail de redefinição falhou:', e.message); }
    }
    return res.json({ success: true, message: result.message });
}));

router.post('/auth/reset', validate(schemas.portalReset), asyncHandler(async (req, res) => {
    const { token, newPassword } = req.body;
    try {
        const r = await PortalService.resetPassword(token, newPassword);
        return res.json({ success: true, message: r.message });
    } catch (e) {
        return res.status(400).json({ success: false, error: e.message, code: 'RESET_FAILED' });
    }
}));

// ════════════════════════════════════════════════════════════════
// AUTH (autenticado)
// ════════════════════════════════════════════════════════════════

router.post('/auth/logout', portalAuthMiddleware, asyncHandler(async (req, res) => {
    await PortalService.revokeSession(req.portalSession.jti);
    return res.json({ success: true, message: 'Logout realizado' });
}));

router.post('/auth/refresh', asyncHandler(async (req, res) => {
    const { refreshToken } = req.body || {};
    if (!refreshToken) {
        return res.status(400).json({ success: false, error: 'refreshToken obrigatório' });
    }
    let payload;
    try {
        payload = verifyToken(refreshToken);
    } catch (e) {
        return res.status(401).json({ success: false, error: 'Refresh token inválido', code: 'INVALID_REFRESH' });
    }
    if (payload.aud !== 'renostter-portal-refresh') {
        return res.status(401).json({ success: false, error: 'Token não é refresh', code: 'INVALID_REFRESH_TYPE' });
    }
    // Refresh ja usado (ou sessao revogada no logout) nao vale de novo
    if (await PortalService.isSessionRevoked(payload.jti)) {
        return res.status(401).json({ success: false, error: 'Sessão revogada. Faça login novamente.', code: 'SESSION_REVOKED' });
    }
    // Revoga o refresh usado e devolve um par novo (o refresh gira a cada renovacao)
    await PortalService.revokeSession(payload.jti);
    const tokens = await generateTokensForPortal({ id: payload.portalUserId }, getClientIp(req), req.headers['user-agent']);
    return res.json({ success: true, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresIn: '2h' });
}));

router.get('/me', portalAuthMiddleware, asyncHandler(async (req, res) => {
    return res.json({
        success: true,
        portalUser: {
            id: req.portalUser.id,
            email: req.portalUser.email,
            nome: req.portalUser.nome,
            telefone: req.portalUser.telefone,
        },
        cliente: req.portalCliente,
    });
}));

// ════════════════════════════════════════════════════════════════
// CONTRATOS
// ════════════════════════════════════════════════════════════════

router.get('/contracts', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const contracts = await PortalService.getContracts(req.portalUser.id);
    // o aceite de contrato novo vai por assinatura própria (dentro do ERP) quando há quem assine pela Renostter
    let propria = false;
    try { propria = !!(await Assinatura.representantePropria(db)); } catch (_) { /* usa a Autentique */ }
    const data = contracts.map((c) => (c.status === 'Enviado' ? { ...c, assinatura_propria: propria } : c));
    return res.json({ success: true, data, total: data.length });
}));

/** Fase 3: PDF do contrato (o assinado, ou o enviado para aceite). */
router.get('/contracts/:id/pdf', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try {
        const d = await Assinatura.pdfParaCliente(db, req.portalUser.cliente_id, req.params.id);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${d.nome.replace(/[^\w.-]+/g, '_')}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.send(d.pdf);
    } catch (e) {
        return res.status(e.status || 500).json({ success: false, error: e.status ? e.message : 'Erro ao abrir o documento', code: e.code });
    }
}));

/** IA-2: resumo do contrato em linguagem simples, só se a Renostter aprovou e o contrato não mudou. */
router.get('/contracts/:id/resumo', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const r = await require('../services/ia/contratos').resumoParaPortal(db, { clienteId: req.portalUser.cliente_id, contratoId: req.params.id });
    return res.json({ success: true, data: r });
}));

/** Fase 3: "Aceitar e assinar" → registra o aceite e devolve o link de assinatura na Autentique. */
router.post('/contracts/:id/aceitar', portalAuthMiddleware, asyncHandler(async (req, res) => {
    if (req.body?.concordo !== true) return res.status(400).json({ success: false, error: 'Confirme que leu e concorda com o contrato.', code: 'SEM_CONCORDANCIA' });
    try {
        const r = await Assinatura.aceitar(db, {
            portalUser: req.portalUser, clienteId: req.portalUser.cliente_id, id: req.params.id,
            ip: getClientIp(req), userAgent: req.headers['user-agent'],
        });
        return res.json({ success: true, data: r });
    } catch (e) {
        if (!e.status) console.error('[portal] aceite do contrato falhou:', e);
        return res.status(e.status || 500).json({ success: false, error: e.status ? e.message : 'Não foi possível concluir agora. Tente de novo.', code: e.code });
    }
}));

/* ---------- Assinatura própria do contrato (cliente assina no portal, com código por e-mail) ---------- */
function respostaAssinaturaPropria(res, e) {
    const status = e.status || e.statusCode || 500;
    if (!e.status && !e.statusCode) console.error('[portal] assinatura do contrato falhou:', e);
    return res.status(status).json({ success: false, error: (e.status || e.statusCode) ? e.message : 'Não foi possível concluir agora. Tente de novo.', code: e.code });
}
router.get('/contracts/:id/assinatura', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try { return res.json({ success: true, data: await Assinatura.situacaoPropria(db, req.portalUser.cliente_id, req.params.id) }); }
    catch (e) { return respostaAssinaturaPropria(res, e); }
}));
router.post('/contracts/:id/assinatura/codigo', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try { return res.json({ success: true, data: await Assinatura.pedirCodigoPropria(db, { portalUser: req.portalUser, clienteId: req.portalUser.cliente_id, id: req.params.id }) }); }
    catch (e) { return respostaAssinaturaPropria(res, e); }
}));
router.post('/contracts/:id/assinatura/assinar', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try {
        const b = req.body || {};
        const r = await Assinatura.assinarPropria(db, {
            portalUser: req.portalUser, clienteId: req.portalUser.cliente_id, id: req.params.id,
            codigo: b.codigo, nomeDigitado: b.nome, concordo: b.concordo === true, ip: getClientIp(req), userAgent: req.headers['user-agent'],
        });
        return res.json({ success: true, data: r });
    } catch (e) { return respostaAssinaturaPropria(res, e); }
}));
router.post('/contracts/:id/assinatura/recusar', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try {
        const r = await Assinatura.recusarPropria(db, {
            portalUser: req.portalUser, clienteId: req.portalUser.cliente_id, id: req.params.id, motivo: (req.body || {}).motivo, ip: getClientIp(req),
        });
        return res.json({ success: true, data: r });
    } catch (e) { return respostaAssinaturaPropria(res, e); }
}));

/* ---------- Contratos fase 4: termos aditivos, renovação, reajuste e pedidos de serviço ---------- */
const Alteracoes = require('../services/contratos/alteracoes');
function respostaFase4(res, e) {
    if (!e.status) console.error('[portal] contratos fase 4:', e);
    return res.status(e.status || 500).json({ success: false, error: e.status ? e.message : 'Não foi possível concluir agora. Tente de novo.', code: e.code });
}
router.get('/contracts/alteracoes', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try { return res.json({ success: true, data: await Alteracoes.doCliente(db, req.portalUser.cliente_id) }); } catch (e) { return respostaFase4(res, e); }
}));
// Onda 2: relatórios PMOC das visitas e ART do contrato
router.get('/contracts/pmoc-documentos', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try { return res.json({ success: true, data: await require('../services/contratos/pmocVisita').doCliente(db, req.portalUser.cliente_id) }); } catch (e) { return respostaFase4(res, e); }
}));
router.get('/contracts/pmoc-documentos/:id/pdf', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try {
        const d = await require('../services/contratos/pmocVisita').pdfDoCliente(db, req.portalUser.cliente_id, req.params.id);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${d.nome.replace(/[^\w.-]+/g, '_')}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.send(d.pdf);
    } catch (e) { return res.status(e.status || 500).json({ success: false, error: e.status ? e.message : 'Erro ao abrir o documento', code: e.code }); }
}));
router.get('/contracts/visitas', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try { return res.json({ success: true, data: await require('../services/contratos/visitas').doCliente(db, req.portalUser.cliente_id) }); } catch (e) { return respostaFase4(res, e); }
}));
router.get('/contracts/servicos', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try { return res.json({ success: true, data: await Alteracoes.servicosPortal(db, req.portalUser.cliente_id) }); } catch (e) { return respostaFase4(res, e); }
}));
router.post('/contracts/pedidos', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try {
        const b = req.body || {};
        const r = await Alteracoes.criarPedido(db, { portalUser: req.portalUser, clienteId: req.portalUser.cliente_id, servico: b.servico, contratoId: b.contrato_id || null, descricao: b.descricao });
        return res.status(201).json({ success: true, data: r });
    } catch (e) { return respostaFase4(res, e); }
}));
router.get('/contracts/alteracoes/:altId/pdf', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try {
        const d = await Alteracoes.pdfPortal(db, req.portalUser.cliente_id, req.params.altId);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${d.nome.replace(/[^\w.-]+/g, '_')}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.send(d.pdf);
    } catch (e) { return respostaFase4(res, e); }
}));
router.post('/contracts/alteracoes/:altId/aceitar', portalAuthMiddleware, asyncHandler(async (req, res) => {
    if (req.body?.concordo !== true) return res.status(400).json({ success: false, error: 'Confirme que leu e concorda com o termo.', code: 'SEM_CONCORDANCIA' });
    try {
        const r = await Alteracoes.aceitarPortal(db, { portalUser: req.portalUser, clienteId: req.portalUser.cliente_id, id: req.params.altId, ip: getClientIp(req), userAgent: req.headers['user-agent'] });
        return res.json({ success: true, data: r });
    } catch (e) { return respostaFase4(res, e); }
}));
router.post('/contracts/alteracoes/:altId/recusar', portalAuthMiddleware, asyncHandler(async (req, res) => {
    try {
        const r = await Alteracoes.recusarPortal(db, { portalUser: req.portalUser, clienteId: req.portalUser.cliente_id, id: req.params.altId, motivo: req.body?.motivo });
        return res.json({ success: true, data: r });
    } catch (e) { return respostaFase4(res, e); }
}));

router.get('/contracts/:id', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const contracts = await PortalService.getContracts(req.portalUser.id);
    const found = contracts.find(c => c.id === req.params.id);
    if (!found) {
        return res.status(404).json({ success: false, error: 'Contrato não encontrado', code: 'NOT_FOUND' });
    }
    return res.json({ success: true, data: found });
}));

// ════════════════════════════════════════════════════════════════
// COBRANÇAS
// ════════════════════════════════════════════════════════════════

router.get('/bills', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const bills = await PortalService.getBills(req.portalUser.id, {
        status: req.query.status,
        limit: req.query.limit || 50,
    });
    return res.json({ success: true, data: bills, total: bills.length });
}));

router.get('/bills/:id', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const bills = await PortalService.getBills(req.portalUser.id, { limit: 200 });
    const found = bills.find(b => b.id === req.params.id);
    if (!found) {
        return res.status(404).json({ success: false, error: 'Cobrança não encontrada', code: 'NOT_FOUND' });
    }
    return res.json({ success: true, data: found });
}));

// ════════════════════════════════════════════════════════════════
// CHAMADOS
// ════════════════════════════════════════════════════════════════

router.get('/tickets', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const tickets = await PortalService.getTickets(req.portalUser.id, {
        status: req.query.status,
        limit: req.query.limit || 50,
    });
    return res.json({ success: true, data: tickets, total: tickets.length });
}));

router.get('/tickets/:id', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const tickets = await PortalService.getTickets(req.portalUser.id, { limit: 200 });
    const found = tickets.find(t => t.id === req.params.id);
    if (!found) {
        return res.status(404).json({ success: false, error: 'Chamado não encontrado', code: 'NOT_FOUND' });
    }
    return res.json({ success: true, data: found });
}));

/**
 * GET /api/portal/tickets/:id/location
 * Última posição do técnico designado ao chamado — só enquanto "Em Andamento"
 * e com ping recente (<=30min). Ver PortalService.getTicketTechnicianLocation.
 */
router.get('/tickets/:id/location', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const result = await PortalService.getTicketTechnicianLocation(req.portalUser.id, req.params.id);
    return res.json({ success: true, data: result });
}));

// Reagendamento da visita (cliente): propor, aceitar/recusar o pedido do tecnico ou cancelar o proprio pedido.
// A regra fica em services/chamados/reagendamento.js, que so enxerga chamados do cliente logado.
const reagendamento = () => require('../services/chamados/reagendamento');
const ctxCliente = (req) => ({
    tenantId: (req.portalCliente && req.portalCliente.tenant_id) || req.tenantId || 'tnt_default',
    clienteId: req.portalUser.cliente_id,
    nome: req.portalUser.nome || (req.portalCliente && (req.portalCliente.fantasia || req.portalCliente.nome)) || 'Cliente',
    papel: 'cliente',
});
const rotaReagendamento = (fn) => asyncHandler(async (req, res) => {
    try {
        return res.json({ success: true, data: await fn(req, ctxCliente(req)) });
    } catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[portal] reagendamento falhou:', e);
        return res.status(s).json({ success: false, error: s >= 500 ? 'Não foi possível concluir agora. Tente de novo.' : e.message, code: s >= 500 ? undefined : e.code });
    }
});
router.get('/tickets/:id/reagendamento', portalAuthMiddleware, rotaReagendamento((req, ctx) => reagendamento().doChamado(db, ctx, req.params.id)));
router.post('/tickets/:id/reagendamento', portalAuthMiddleware, rotaReagendamento((req, ctx) => {
    const b = req.body || {};
    return reagendamento().propor(db, ctx, { chamadoId: req.params.id, inicio: b.inicio, fim: b.fim, motivo: b.motivo });
}));
router.post('/reagendamentos/:pid/responder', portalAuthMiddleware, rotaReagendamento((req, ctx) => {
    const b = req.body || {};
    if (typeof b.aceitar !== 'boolean') throw Object.assign(new Error('Informe aceitar: true ou false.'), { status: 400, code: 'ACEITAR' });
    return reagendamento().responder(db, ctx, { id: req.params.pid, aceitar: b.aceitar, motivo: b.motivo, contraproposta: b.contraproposta });
}));
router.post('/reagendamentos/:pid/cancelar', portalAuthMiddleware, rotaReagendamento((req, ctx) => {
    const b = req.body || {};
    return reagendamento().cancelar(db, ctx, { id: req.params.pid, motivo: b.motivo });
}));

// Fatura do chamado: o cliente ve, aprova ou recusa e escolhe como pagar (Pix, boleto ou cartao na pagina segura da operadora).
// A regra fica em services/faturas/faturas.js, que so enxerga faturas do cliente logado.
const faturas = () => require('../services/faturas/faturas');
const rotaFatura = (fn) => asyncHandler(async (req, res) => {
    try {
        return res.json({ success: true, data: await fn(req, { ...ctxCliente(req), usuarioId: req.portalUser.id }) });
    } catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[portal] fatura falhou:', e);
        return res.status(s).json({ success: false, error: s >= 500 ? 'Não foi possível concluir agora. Tente de novo.' : e.message, code: s >= 500 ? undefined : e.code });
    }
});
router.get('/faturas', portalAuthMiddleware, rotaFatura((req, ctx) => faturas().doCliente(db, ctx)));
router.get('/faturas/:id', portalAuthMiddleware, rotaFatura((req, ctx) => faturas().obterDoCliente(db, ctx, req.params.id)));
router.post('/faturas/:id/aprovar', portalAuthMiddleware, rotaFatura((req, ctx) => faturas().aprovar(db, ctx, req.params.id)));
router.post('/faturas/:id/recusar', portalAuthMiddleware, rotaFatura((req, ctx) => faturas().recusar(db, ctx, req.params.id, (req.body || {}).motivo)));
router.post('/faturas/:id/pagar', portalAuthMiddleware, rotaFatura((req, ctx) => {
    const b = req.body || {};
    return faturas().pagar(db, ctx, req.params.id, { forma: b.forma, parcelas: b.parcelas });
}));

router.post('/tickets', portalAuthMiddleware, validate(schemas.portalTicket), asyncHandler(async (req, res) => {
    const { titulo, descricao, categoria, prioridade, equipamento_id } = req.body;
    const result = await PortalService.createTicket(req.portalUser.id, {
        titulo, descricao, categoria, prioridade, equipamento_id,
    });
    // IA-1: sugestão de categoria e prioridade para a equipe (não muda o chamado; não atrasa a resposta)
    require('../services/ia/chamados').classificarEmSegundoPlano(db, { chamadoId: result && result.id });
    return res.status(201).json({ success: true, data: result });
}));

// ════════════════════════════════════════════════════════════════
// EQUIPAMENTOS
// ════════════════════════════════════════════════════════════════

router.get('/equipment', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const equipment = await PortalService.getEquipment(req.portalUser.id);
    return res.json({ success: true, data: equipment, total: equipment.length });
}));

// ════════════════════════════════════════════════════════════════
// NOTIFICAÇÕES
// ════════════════════════════════════════════════════════════════

router.get('/notifications', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const notifs = await PortalService.getNotifications(req.portalUser.id, {
        limit: req.query.limit || 20,
        onlyUnread: req.query.unread === 'true',
    });
    return res.json({ success: true, data: notifs, total: notifs.length });
}));

router.post('/notifications/:id/read', portalAuthMiddleware, asyncHandler(async (req, res) => {
    await PortalService.markNotificationRead(req.portalUser.id, req.params.id);
    return res.json({ success: true });
}));

// ════════════════════════════════════════════════════════════════
// PROFILE
// ════════════════════════════════════════════════════════════════

router.put('/profile', portalAuthMiddleware, validate(schemas.portalProfile), asyncHandler(async (req, res) => {
    await PortalService.updateProfile(req.portalUser.id, req.body || {});
    return res.json({ success: true });
}));

// ════════════════════════════════════════════════════════════════
// ADMIN (criar/gerenciar portal users) — requer role admin+
// ════════════════════════════════════════════════════════════════

router.post('/admin/users', requireRole('admin', 'superadmin'), asyncHandler(async (req, res) => {
    const { clienteId, email, nome, telefone, password } = req.body || {};
    try {
        const result = await PortalService.createPortalUser({ clienteId, email, nome, telefone, password });
        return res.status(201).json({ success: true, data: result });
    } catch (e) {
        // Erros de validacao do PortalService viram mensagem clara (antes: 500).
        const msg = String(e && e.message || '');
        if (/já existe/i.test(msg)) return res.status(409).json({ success: false, error: 'Este e-mail já tem acesso ao portal.' });
        if (/obrigatório|não encontrado/i.test(msg)) return res.status(400).json({ success: false, error: msg });
        throw e;
    }
}));

router.get('/admin/users', requireRole('admin', 'superadmin'), asyncHandler(async (req, res) => {
    const users = await PortalService.listPortalUsers(req.tenantId);
    return res.json({ success: true, data: users, total: users.length });
}));

router.patch('/admin/users/:id/disable', requireRole('admin', 'superadmin'), asyncHandler(async (req, res) => {
    await PortalService.disablePortalUser(req.params.id);
    return res.json({ success: true });
}));

router.patch('/admin/users/:id/enable', requireRole('admin', 'superadmin'), asyncHandler(async (req, res) => {
    await PortalService.enablePortalUser(req.params.id);
    return res.json({ success: true });
}));

// ════════════════════════════════════════════════════════════════
// LGPD — Direitos do Titular
// ════════════════════════════════════════════════════════════════

/**
 * GET /api/portal/lgpd/me
 * Retorna todos os dados pessoais do cliente logado (direito de acesso — LGPD art. 18, I)
 */
router.get('/lgpd/me', portalAuthMiddleware, asyncHandler(async (req, res) => {
    await LGPDService.auditAccess({
        userId: req.portalUser.id,
        userRole: 'portal',
        clienteId: req.portalUser.cliente_id,
        acao: 'export',
        entidade: 'cliente',
        entidadeId: req.portalUser.cliente_id,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'],
        motivo: 'Titular solicitou acesso aos seus dados (LGPD art. 18, I)',
    });
    const data = await LGPDService.exportClienteData(req.portalUser.cliente_id);
    return res.json({ success: true, data });
}));

/**
 * GET /api/portal/lgpd/download
 * Download em arquivo JSON (portabilidade — LGPD art. 18, V)
 */
router.get('/lgpd/download', portalAuthMiddleware, asyncHandler(async (req, res) => {
    await LGPDService.auditAccess({
        userId: req.portalUser.id,
        userRole: 'portal',
        clienteId: req.portalUser.cliente_id,
        acao: 'download',
        entidade: 'cliente',
        entidadeId: req.portalUser.cliente_id,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'],
        motivo: 'Titular baixou seus dados (LGPD art. 18, V)',
    });
    const data = await LGPDService.exportClienteData(req.portalUser.cliente_id);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="meus_dados_${data.titular.id}.json"`);
    return res.send(JSON.stringify(data, null, 2));
}));

/**
 * POST /api/portal/lgpd/dsar
 * Titular abre um DSAR (acesso, portabilidade, correção, exclusão, oposição)
 */
router.post('/lgpd/dsar', portalAuthMiddleware, validate(schemas.lgpdDSAR), asyncHandler(async (req, res) => {
    const { tipo, descricao } = req.body;
    const result = await LGPDService.createDSAR({
        clienteId: req.portalUser.cliente_id,
        tipo,
        descricao,
        ip: getClientIp(req),
    });
    return res.status(201).json({ success: true, data: result });
}));

/**
 * GET /api/portal/lgpd/dsar
 * Lista os DSARs do titular logado.
 */
router.get('/lgpd/dsar', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const dsars = await LGPDService.listDSARs({
        clienteId: req.portalUser.cliente_id,
    });
    return res.json({ success: true, data: dsars, total: dsars.length });
}));

/**
 * GET /api/portal/lgpd/consents
 * Lista consentimentos do titular.
 */
router.get('/lgpd/consents', portalAuthMiddleware, asyncHandler(async (req, res) => {
    const consents = await LGPDService.getConsents(req.portalUser.cliente_id);
    return res.json({ success: true, data: consents });
}));

/**
 * POST /api/portal/lgpd/consents
 * Registra ou atualiza consentimento.
 * Body: { tipo, aceito }
 */
router.post('/lgpd/consents', portalAuthMiddleware, validate(schemas.lgpdConsent), asyncHandler(async (req, res) => {
    const { tipo, aceito } = req.body;
    const result = await LGPDService.recordConsent({
        clienteId: req.portalUser.cliente_id,
        tipo,
        aceito,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'],
        metodoColeta: 'portal',
    });
    return res.json({ success: true, data: result });
}));

module.exports = router;
