/**
 * Leads (pipeline comercial antigo).
 * Rotas antigas que ficavam no meio do server.js — movidas sem mudança de comportamento (Onda 3).
 * O código abaixo é o mesmo de antes; só recebe do server.js os objetos compartilhados.
 */

module.exports = function registrar(app, { requireRole, dbAll, leadManager }) {

// ═══════════════════════════════════════════
// ROTAS — Leads (CRM Pipeline)
// ═══════════════════════════════════════════

// GET /api/clientes — Listar clientes (consumido pelo wizard de cotação)
// SECURITY HARDENING 2 — V02
app.get('/api/clientes', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { search, limite = 200 } = req.query;
        let sql = 'SELECT * FROM clientes WHERE 1=1';
        const params = [];
        if (search) { sql += ' AND (nome LIKE ? OR fantasia LIKE ? OR cnpj_cpf LIKE ? OR email LIKE ?)'; params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
        sql += ' ORDER BY nome ASC LIMIT ?';
        params.push(parseInt(limite));
        const rows = await dbAll(sql, params);
        res.json({ success: true, data: rows });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/leads — Listar leads
// SECURITY HARDENING 2 — V02
app.get('/api/leads', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { status, origem, search, sort, limit } = req.query;
        const [leads, total] = await Promise.all([
            leadManager.listLeads({ status, origem, search, sort, limit }),
            leadManager.countLeads({ status }),
        ]);
        res.json({ success: true, data: leads, total });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/leads/stats — KPIs de funil
app.get('/api/leads/stats', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const stats = await leadManager.getLeadStats();
        res.json({ success: true, data: stats });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// POST /api/leads — Criar lead
app.post('/api/leads', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const lead = await leadManager.createLead(req.body);
        res.status(201).json({ success: true, data: lead });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// GET /api/leads/origins — Lista de origens (para dropdowns)
app.get('/api/leads/origins', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    res.json({ success: true, data: leadManager.ORIGINS });
});

// GET /api/leads/statuses — Lista de status
app.get('/api/leads/statuses', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    res.json({ success: true, data: leadManager.STATUSES });
});

// GET /api/leads/:id — Detalhe de lead
app.get('/api/leads/:id', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const lead = await leadManager.getLeadById(req.params.id);
        if (!lead) return res.status(404).json({ success: false, error: 'Lead não encontrado' });
        res.json({ success: true, data: lead });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// PATCH /api/leads/:id — Atualizar lead
app.patch('/api/leads/:id', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const lead = await leadManager.updateLead(req.params.id, req.body);
        res.json({ success: true, data: lead });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// DELETE /api/leads/:id — Excluir lead
app.delete('/api/leads/:id', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        await leadManager.deleteLead(req.params.id);
        res.json({ success: true });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/leads/:id/convert — Converter em cliente
app.post('/api/leads/:id/convert', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { clienteId } = req.body;
        const lead = await leadManager.convertLead(req.params.id, clienteId);
        res.json({ success: true, data: lead });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/leads/import — Bulk import (CSV-like)
app.post('/api/leads/import', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        const { rows } = req.body;
        if (!Array.isArray(rows)) return res.status(400).json({ success: false, error: 'rows deve ser array' });
        const result = await leadManager.importLeads(rows);
        res.json({ success: true, data: result });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/leads/score — Calcular score sem salvar (preview)
app.post('/api/leads/score', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const score = leadManager.calculateScore(req.body);
        const status = leadManager.deriveStatus(score, 'novo');
        res.json({ success: true, data: { score, status } });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

};
