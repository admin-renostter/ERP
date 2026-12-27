/**
 * Chamados (abertura, status, reabertura, comentários).
 * Rotas antigas que ficavam no meio do server.js — movidas sem mudança de comportamento (Onda 3).
 * O código abaixo é o mesmo de antes; só recebe do server.js os objetos compartilhados.
 */

const Auditoria = require('../../services/auditoria');

module.exports = function registrar(app, { requireRole, dbRun, chamadoManager, MOTIVOS_REABERTURA }) {

// ═══════════════════════════════════════════
// MÓDULO CHAMADOS — Rotas REST
// ═══════════════════════════════════════════

// GET /api/chamados — Listar (com filtros)
// SECURITY HARDENING 2 — V02
app.get('/api/chamados', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { clienteId, tecnicoId, status, page, size } = req.query;
        const result = await chamadoManager.listarChamados({ clienteId, tecnicoId, status, page, size });
        res.json({ success: true, ...result });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/chamados/kpis — Dashboard de garantia
app.get('/api/chamados/kpis', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const kpis = await chamadoManager.getGarantiaKPIs();
        res.json({ success: true, data: kpis });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/chamados/alertas — Garantias próximas de vencer
app.get('/api/chamados/alertas', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const dados = await chamadoManager.getGarantiasProximasVencimento();
        res.json({ success: true, data: dados });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/chamados/vencidas — Garantias já vencidas
app.get('/api/chamados/vencidas', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const dados = await chamadoManager.getGarantiasVencidas();
        res.json({ success: true, data: dados });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/chamados/configs — Configurações de garantia
app.get('/api/chamados/configs', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const configs = await chamadoManager.getAllConfigs();
        res.json({ success: true, data: configs });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// PATCH /api/chamados/configs — Atualizar configuração
// SECURITY HARDENING 2 — V02: admin-only (config global)
app.patch('/api/chamados/configs', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        const { nome, valor } = req.body;
        if (!nome || valor === undefined) return res.status(400).json({ success: false, error: 'nome e valor obrigatórios' });
        const result = await chamadoManager.updateConfig(nome, String(valor));
        res.json(result);
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/chamados/:id — Detalhe
// SECURITY HARDENING 2 — V02
app.get('/api/chamados/:id', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const c = await chamadoManager.buscarChamado(req.params.id);
        if (!c) return res.status(404).json({ success: false, error: 'Chamado não encontrado' });
        res.json({ success: true, data: c });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// POST /api/chamados — Criar
app.post('/api/chamados', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { clienteId, tecnicoId, titulo, descricao, categoria, prioridade, userId, userName } = req.body;
        if (!clienteId || !titulo) return res.status(400).json({ success: false, error: 'clienteId e titulo são obrigatórios' });
        const c = await chamadoManager.criarChamado({ clienteId, tecnicoId, titulo, descricao, categoria, prioridade });
        await Auditoria.registrar({ dbRun }, {
            usuarioId: userId, usuarioNome: userName, acao: 'criar_chamado', entidade: 'chamado', entidadeId: c.id,
            detalhes: { titulo, clienteId },
        }, { estrito: true });
        res.status(201).json({ success: true, data: c });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// PATCH /api/chamados/:id — Atualizar
app.patch('/api/chamados/:id', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const c = await chamadoManager.atualizarChamado(req.params.id, req.body);
        res.json({ success: true, data: c });
    } catch (e) { res.status(e.status || 500).json({ success: false, error: e.message }); }
});

// POST /api/chamados/:id/resolve — Resolver
app.post('/api/chamados/:id/resolve', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { userId, userName, observacoes } = req.body;
        const c = await chamadoManager.resolverChamado(req.params.id, userId, observacoes);
        res.json({ success: true, data: c });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/chamados/:id/close — Fechar
app.post('/api/chamados/:id/close', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { userId, userName } = req.body;
        const c = await chamadoManager.fecharChamado(req.params.id, userId);
        res.json({ success: true, data: c });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/chamados/:id/cancel — Cancelar
app.post('/api/chamados/:id/cancel', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { userId, userName, motivo } = req.body;
        const c = await chamadoManager.cancelarChamado(req.params.id, userId, motivo);
        res.json({ success: true, data: c });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// GET /api/chamados/:id/can-reopen — Verificar se pode reabrir
app.get('/api/chamados/:id/can-reopen', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const chamado = await chamadoManager.buscarChamado(req.params.id);
        if (!chamado) return res.status(404).json({ success: false, error: 'Chamado não encontrado' });
        const validacao = await chamadoManager.podeReabrir(chamado);
        const configs = await chamadoManager.getAllConfigs();
        res.json({ success: true, data: { ...validacao, configs } });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// POST /api/chamados/:id/reopen — Reabrir em garantia
app.post('/api/chamados/:id/reopen', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { motivo, descricaoProblema, userId, userName } = req.body;
        if (!motivo) return res.status(400).json({ success: false, error: 'motivo é obrigatório' });
        if (!MOTIVOS_REABERTURA.includes(motivo)) {
            return res.status(400).json({ success: false, error: `Motivo deve ser um de: ${MOTIVOS_REABERTURA.join(', ')}` });
        }
        const novo = await chamadoManager.reabrirChamado(req.params.id, { motivo, descricaoProblema, usuarioId: userId, usuarioNome: userName });
        await Auditoria.registrar({ dbRun }, {
            usuarioId: userId, usuarioNome: userName, acao: 'reabrir_garantia', entidade: 'chamado', entidadeId: novo.id,
            detalhes: { originalId: req.params.id, motivo },
        }, { estrito: true });
        res.status(201).json({ success: true, data: novo });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/chamados/:id/extend — Estender garantia (admin)
app.post('/api/chamados/:id/extend', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        const { novoDias, justificativa, userId, userName } = req.body;
        if (!novoDias) return res.status(400).json({ success: false, error: 'novoDias é obrigatório' });
        const c = await chamadoManager.estenderGarantia(req.params.id, { novoDias, justificativa, usuarioId: userId });
        res.json({ success: true, data: c });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// GET /api/chamados/:id/logs — Logs de garantia
app.get('/api/chamados/:id/logs', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const logs = await chamadoManager.getLogsGarantia(req.params.id);
        res.json({ success: true, data: logs });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/chamados/:id/reaberturas — Histórico de reaberturas
app.get('/api/chamados/:id/reaberturas', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const reaberturas = await chamadoManager.getReaberturas(req.params.id);
        res.json({ success: true, data: reaberturas });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

};
