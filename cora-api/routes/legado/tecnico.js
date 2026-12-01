/**
 * Geolocalização dos técnicos.
 * Rotas antigas que ficavam no meio do server.js — movidas sem mudança de comportamento (Onda 3).
 * O código abaixo é o mesmo de antes; só recebe do server.js os objetos compartilhados.
 */

module.exports = function registrar(app, { requireRole, dbAll, dbGet, dbRun }) {

// ═══════════════════════════════════════════
// ROTAS — Geolocalização Técnicos
// ═══════════════════════════════════════════

// POST /api/tecnico/localizacao — Registrar localização (app PWA)
// SECURITY HARDENING 2 — V02: técnico registra a própria localização (autenticação JWT obrigatória)
app.post('/api/tecnico/localizacao', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { tecnicoId, latitude, longitude, precisao, endereco, speed, heading, batteryLevel, appVersion } = req.body;
        if (!tecnicoId || latitude == null || longitude == null)
            return res.status(400).json({ success: false, error: 'tecnicoId, latitude e longitude são obrigatórios' });

        // Técnicos só podem registrar a própria localização
        if (req.auditInfo.role === 'tech' && req.auditInfo.userId !== tecnicoId) {
            return res.status(403).json({ success: false, error: 'Técnico só pode registrar a própria localização' });
        }

        await dbRun(`INSERT INTO tecnico_localizacao
            (tecnico_id, latitude, longitude, precisao, endereco, speed, heading, battery_level, app_version, recorded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
            [tecnicoId, latitude, longitude, precisao || null, endereco || null,
             speed || null, heading || null, batteryLevel || null, appVersion || null]);

        res.status(201).json({ success: true });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/tecnico/localizacao/:tecnicoId — Última localização
// SECURITY HARDENING 2 — V02: técnico vê só a própria, admin vê qualquer
app.get('/api/tecnico/localizacao/:tecnicoId', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        // Técnico só vê a própria localização
        if (req.auditInfo.role === 'tech' && req.auditInfo.userId !== req.params.tecnicoId) {
            return res.status(403).json({ success: false, error: 'Acesso negado' });
        }
        const loc = await dbGet(
            `SELECT * FROM tecnico_localizacao WHERE tecnico_id = ? ORDER BY recorded_at DESC LIMIT 1`,
            [req.params.tecnicoId]
        );
        res.json({ success: true, data: loc || null });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/tecnico/localizacao — Última localização por técnico (para dispatch)
// SECURITY HARDENING 2 — V02: só admin/superadmin veem todas (dispatch centralizado)
app.get('/api/tecnico/localizacao', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        const { since } = req.query; // ex: 30 = últimos 30 min
        // Retorna apenas a última localização de cada técnico
        let sql = `
            SELECT l.*, u.nome as tecnico_nome, u.role as cargo
            FROM tecnico_localizacao l
            INNER JOIN (
                SELECT tecnico_id, MAX(recorded_at) as max_recorded
                FROM tecnico_localizacao
                GROUP BY tecnico_id
            ) latest ON l.tecnico_id = latest.tecnico_id AND l.recorded_at = latest.max_recorded
            LEFT JOIN usuarios u ON u.id = l.tecnico_id
            WHERE 1=1`;
        const params = [];
        if (since) {
            // recorded_at é TEXT (NOW() em UTC): compara com texto no mesmo formato, não com timestamp
            const desde = new Date(Date.now() - (parseInt(since) || 0) * 60000).toISOString().replace('T', ' ').slice(0, 19);
            sql += ` AND l.recorded_at >= '${desde}'`;
        }
        sql += ` ORDER BY l.recorded_at DESC`;
        const locs = await dbAll(sql, params);
        res.json({ success: true, data: locs });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

};
