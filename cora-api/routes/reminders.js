/**
 * Routes — Lembretes automáticos
 *
 * Sprint 9
 *
 * POST /api/reminders/run-daily       Executa TODOS os lembretes (manual)
 * POST /api/reminders/signature       Só lembretes de assinatura
 * POST /api/reminders/renewals        Só renovações
 * POST /api/reminders/boletos         Só boletos
 * GET  /api/reminders/status          Status do cron + estatísticas
 */

const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/authJWT');
const ReminderService = require('../services/ReminderService');
const Lembretes = require('../services/lembretes');
const db = require('../db/provedor');
const dailyRemindersCron = require('../jobs/dailyReminders');
const Config = require('../config');

// As 4 rotas abaixo (run-daily, signature, renewals, boletos) disparam o
// ReminderService para TODAS as empresas de uma vez só (o serviço não é
// tenant-aware — foi escrito para ser a varredura global do cron). Por isso
// são restritas a 'superadmin' (da plataforma), não 'admin' (de uma empresa):
// com self-signup, todo dono de conta vira 'admin' da própria empresa, e
// deixar 'admin' aqui permitiria que qualquer cliente disparasse manualmente
// um job que manda lembrete/renovação/aviso de assinatura para os clientes de
// TODAS as outras empresas da plataforma.

/**
 * POST /api/reminders/run-daily
 * Roda a rotina completa. Útil pra teste ou execução forçada.
 */
router.post('/run-daily', requireRole('superadmin'), async (req, res) => {
    try {
        const result = await ReminderService.runDaily();
        res.json({ success: true, ...result });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/**
 * POST /api/reminders/signature
 */
router.post('/signature', requireRole('superadmin'), async (req, res) => {
    try {
        const result = await ReminderService.processSignatureReminders();
        res.json({ success: true, ...result });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/**
 * POST /api/reminders/renewals
 */
router.post('/renewals', requireRole('superadmin'), async (req, res) => {
    try {
        const result = await ReminderService.processContractRenewals();
        res.json({ success: true, ...result });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/**
 * POST /api/reminders/boletos
 */
router.post('/boletos', requireRole('superadmin'), async (req, res) => {
    try {
        const result = await ReminderService.processBoletoReminders();
        res.json({ success: true, ...result });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/**
 * GET /api/reminders/status
 * Informa se o cron está ativo e estatísticas rápidas.
 */
router.get('/status', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    const lastRun = await Lembretes.ultimaExecucao(db);

    // Conta pendentes (escopado ao tenant de quem consulta — sem isso, um
    // admin de qualquer empresa via a contagem agregada de TODAS as empresas)
    let pending = {};
    try {
        const { dbAllTenant } = require('../infra/tenantAwareDb');
        pending = await Lembretes.pendentes(dbAllTenant);
    } catch (_) {}

    res.json({
        success: true,
        cron: {
            enabled: dailyRemindersCron.CRON_ENABLED,
            hour: parseInt(Config.texto('REMINDERS_HOUR') || '8', 10),
            timezone: Config.texto('TZ') || 'America/Sao_Paulo',
        },
        lastRun,
        pending,
        integrations: {
            whatsapp: require('../WhatsAppService').isWhatsAppAvailable(),
            email: require('../infra/email').isEmailAvailable(),
            signature: require('../infra/signature').isSignatureAvailable(),
        },
    });
});

module.exports = router;
