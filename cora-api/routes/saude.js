/**
 * /api/saude — Saúde do sistema (só administração).
 *   GET /   quadro completo: integrações, sinais do servidor e rotinas
 * Os sinais do servidor (backup, deploy) chegam por infra/servidor/erp-sinais.sh, que grava direto
 * em saude_sinais; por isso não há rota de escrita aqui.
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Saude = require('../services/saude');

const router = express.Router();

router.get('/', requireRole('admin', 'superadmin'), async (req, res) => {
    try { res.json({ success: true, data: await Saude.verificar(db) }); }
    catch (e) { console.error('[saude]', e); res.status(500).json({ success: false, error: 'Erro interno ao montar a saúde do sistema.' }); }
});

module.exports = router;
