/**
 * /api/auditoria — registro de auditoria do servidor (somente leitura).
 * Papéis: superadmin e admin. Exportar também fica registrado na auditoria.
 */
const express = require('express');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const Auditoria = require('../services/auditoria');

const router = express.Router();
router.use(requireRole('admin', 'superadmin'));

const FILTROS = ['de', 'ate', 'usuario', 'acao', 'entidade', 'busca', 'pagina', 'por_pagina'];
const filtrosDe = (q) => FILTROS.reduce((o, k) => { if (q[k] !== undefined && q[k] !== '') o[k] = String(q[k]); return o; }, {});

function falha(res, e) {
    return res.status(e.status || 500).json({ success: false, error: 'Não foi possível consultar a auditoria.', code: 'AUDITORIA_ERRO' });
}

router.get('/', async (req, res) => {
    try { res.json({ success: true, data: await Auditoria.listar(db, filtrosDe(req.query)) }); }
    catch (e) { falha(res, e); }
});

router.get('/opcoes', async (req, res) => {
    try { res.json({ success: true, data: await Auditoria.opcoes(db) }); }
    catch (e) { falha(res, e); }
});

router.get('/exportar.csv', async (req, res) => {
    try {
        const f = filtrosDe(req.query);
        const r = await Auditoria.exportarCsv(db, f);
        const a = req.auditInfo || {};
        await db.dbRun(
            `INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json) VALUES (?, ?, 'auditoria_exportada', 'auditoria', NULL, ?)`,
            [a.userId || 'desconhecido', a.userName || '', JSON.stringify({ ip: req.ip, filtros: f, linhas: r.linhas, cortado: r.cortado })]).catch(() => {});
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="auditoria-${new Date().toISOString().slice(0, 10)}.csv"`);
        res.setHeader('Cache-Control', 'no-store');
        if (r.cortado) res.setHeader('X-Auditoria-Cortada', String(Auditoria.EXPORTAR_MAX));
        res.send(r.csv);
    } catch (e) { falha(res, e); }
});

module.exports = router;
