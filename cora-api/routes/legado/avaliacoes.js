/**
 * Avaliações CSAT (satisfação pós-serviço).
 * Rotas antigas que ficavam no meio do server.js — movidas sem mudança de comportamento (Onda 3).
 * O código abaixo é o mesmo de antes; só recebe do server.js os objetos compartilhados.
 */

module.exports = function registrar(app, { requireRole, dbAll, dbGet, dbRun }) {

// ═══════════════════════════════════════════
// ROTAS — Avaliações CSAT (Satisfação pós-serviço)
// ═══════════════════════════════════════════

const CSAT_STARS = {
    nota:          { label: 'Nota geral',        min: 1, max: 5 },
    tempo_resposta:{ label: 'Tempo de resposta', min: 1, max: 5 },
    qualidade_equipamento: { label: 'Qualidade do equipamento', min: 1, max: 5 },
    recomendaria:  { label: 'Recomendaria?',     min: 1, max: 5 },
};

const crypto2 = require('crypto');

// GET /api/avaliacoes — Listar avaliações
// SECURITY HARDENING 2 — V02
app.get('/api/avaliacoes', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { chamadoId, limite } = req.query;
        let sql = 'SELECT a.*, c.titulo as chamado_titulo FROM avaliacoes a LEFT JOIN chamados c ON c.id = a.chamado_id WHERE 1=1';
        const params = [];
        if (chamadoId) { sql += ' AND a.chamado_id = ?'; params.push(chamadoId); }
        sql += ' ORDER BY a.created_at DESC';
        if (limite) { sql += ` LIMIT ${parseInt(limite)}`; }
        const rows = await dbAll(sql, params);
        res.json({ success: true, data: rows });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/avaliacoes/stats — KPIs CSAT
// SECURITY HARDENING 2 — V02
app.get('/api/avaliacoes/stats', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const total   = (await dbGet('SELECT COUNT(*) as n FROM avaliacoes')).n || 0;
        const avgNota = (await dbGet('SELECT AVG(nota) as avg FROM avaliacoes')).avg || 0;
        const thisMonth = (await dbGet(
            "SELECT COUNT(*) as n FROM avaliacoes WHERE TO_CHAR(CAST(NULLIF(CAST(created_at AS TEXT), '') AS TIMESTAMP), 'YYYY-MM') = TO_CHAR(LOCALTIMESTAMP, 'YYYY-MM')"
        )).n || 0;
        const promoters = (await dbGet('SELECT COUNT(*) as n FROM avaliacoes WHERE nota >= 4')).n || 0;
        const promotersRate = total > 0 ? Math.round((promoters / total) * 100) : 0;
        const nps = promotersRate - (total > 0 ? Math.round(((total - promoters) / total) * 100) : 0);
        res.json({ success: true, data: { total, avgNota: Math.round(avgNota * 10) / 10, thisMonth, promotersRate, nps } });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// POST /api/avaliacoes — Registrar avaliação (feedback do cliente)
// SECURITY HARDENING 2 — V02: mantém-se público (link único enviado por WhatsApp/email após chamado)
// TODO Sprint 19: rate limit + token único de avaliação para evitar abuso
app.post('/api/avaliacoes', async (req, res) => {
    try {
        const { chamadoId, clienteId, tecnicoId, nota, comentario, tempoResposta, qualidadeEquipamento, recomendaria } = req.body;
        if (!chamadoId) return res.status(400).json({ success: false, error: 'chamadoId é obrigatório' });
        if (!nota || nota < 1 || nota > 5) return res.status(400).json({ success: false, error: 'Nota deve ser entre 1 e 5' });

        const id = crypto2.randomUUID();
        await dbRun(`INSERT INTO avaliacoes
            (id, chamado_id, cliente_id, tecnico_id, nota, comentario, tempo_resposta, qualidade_equipamento, recomendaria, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
            [id, chamadoId, clienteId || null, tecnicoId || null, nota,
             comentario || null, tempoResposta || null, qualidadeEquipamento || null, recomendaria || null]);

        res.status(201).json({ success: true, data: { id } });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/avaliacoes/pendentes — Chamados resolvidos sem avaliação (para pedir feedback)
// SECURITY HARDENING 2 — V02
app.get('/api/avaliacoes/pendentes', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const rows = await dbAll(`
            SELECT c.id, c.titulo, c.cliente_id, cl.nome as cliente_nome, COALESCE(c.data_conclusao, c.updated_at) as data_fechamento
            FROM chamados c
            LEFT JOIN clientes cl ON cl.id = c.cliente_id
            LEFT JOIN avaliacoes a ON a.chamado_id = c.id
            WHERE c.status IN ('Resolvido', 'Fechado')
              AND a.id IS NULL
            ORDER BY COALESCE(c.data_conclusao, c.updated_at) DESC
            LIMIT 50
        `);
        res.json({ success: true, data: rows });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

};
