/**
 * Onda 3 — /api/mensagens: WhatsApp/e-mail ao cliente.
 *   GET   /situacao                      canal ligado, modelos (templates da Meta), envios do mês
 *   GET   /clientes/:id/whatsapp         autorização do cliente
 *   PATCH /clientes/:id/whatsapp         { autorizado: true|false, origem? } — registra quem e quando (LGPD)
 */
const express = require('express');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const Mensagens = require('../services/mensagens');

const router = express.Router();
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, tenantDe(req), req.auditInfo || {}) }); }
    catch (e) { const s = e.status || 500; if (s >= 500) console.error('[mensagens]', e); res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno.' : e.message }); }
};

async function autorizacao(db, tenant, id) {
    const c = await db.dbGet(`SELECT id, nome, celular, telefone, whatsapp_autorizado, whatsapp_autorizado_em, whatsapp_autorizado_por FROM clientes WHERE id = ? AND COALESCE(tenant_id, 'tnt_default') = ?`, [id, tenant]);
    if (!c) throw Object.assign(new Error('Cliente não encontrado.'), { status: 404 });
    return { cliente_id: c.id, autorizado: Number(c.whatsapp_autorizado) === 1, em: c.whatsapp_autorizado_em, por: c.whatsapp_autorizado_por,
        telefone_valido: !!Mensagens.telefoneE164(c.celular || c.telefone) };
}

router.get('/situacao', requireRole('admin', 'superadmin', 'financeiro'), rota((req, t) => Mensagens.situacao(db, t)));
router.get('/clientes/:id/whatsapp', requireRole('admin', 'superadmin', 'financeiro', 'tech'), rota((req, t) => autorizacao(db, t, req.params.id)));
router.patch('/clientes/:id/whatsapp', requireRole('admin', 'superadmin', 'financeiro'), rota(async (req, t, u) => {
    await autorizacao(db, t, req.params.id);
    const sim = !!(req.body && req.body.autorizado);
    const por = `${u.userName || u.userId || 'equipe'} (${String((req.body && req.body.origem) || 'informado pelo cliente à equipe').slice(0, 80)})`;
    await db.dbRun(`UPDATE clientes SET whatsapp_autorizado = ?, whatsapp_autorizado_em = CURRENT_TIMESTAMP, whatsapp_autorizado_por = ? WHERE id = ?`, [sim ? 1 : 0, por, req.params.id]);
    return autorizacao(db, t, req.params.id);
}));

module.exports = router;
