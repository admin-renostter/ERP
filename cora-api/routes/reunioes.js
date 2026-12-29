/**
 * Comercial integrado — Fase 2: reuniões comerciais (Admin e Super Admin).
 *   GET    /api/reunioes                 últimas reuniões (sem transcrição)
 *   GET    /api/reunioes/crm/negocios    ?q= | email, telefone, nome — contatos do CRM e os negócios de cada um
 *   POST   /api/reunioes                 multipart: audio (opcional, só com consentimento) + campos
 *                                        { titulo, cliente, crm_lead, crm_contato_id, modalidade, data, participantes, consentimento, consentimento_como, anotacoes, duracao_seg }
 *   GET    /api/reunioes/google/status   { configurada } - o Google Agenda está ligado ao ERP?
 *   POST   /api/reunioes/agendar         { titulo, cliente, email_cliente, convidados?, data, hora, duracao_min?, pauta?, crm_lead?, crm_contato_id? }
 *                                        cria o evento no Google Agenda com link do Meet e convida o cliente
 *   POST   /api/reunioes/:id/cancelar-agendamento   cancela o evento e avisa os convidados
 *   GET    /api/reunioes/:id             reunião completa (transcrição e ata)
 *   PUT    /api/reunioes/:id/ata         { ata } correção antes de aprovar
 *   POST   /api/reunioes/:id/aprovar     { ata? } aprova e cria as tarefas no CRM
 *   POST   /api/reunioes/:id/reprocessar volta para a fila depois de um erro
 *   DELETE /api/reunioes/:id             apaga áudio, transcrição e ata
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Reunioes = require('../services/reunioes');
const Config = require('../config');

const router = express.Router();
const LIMITE_MB = () => Math.max(5, Math.min(500, Config.naoZero('REUNIOES_AUDIO_MAX_MB')));
const usuarioDe = (req) => ({ id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || null });
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';

function responder(fn) {
    return async (req, res) => {
        try { res.json({ success: true, data: await fn(req) }); }
        catch (e) {
            const status = e.status || 500;
            if (status >= 500 && !e.code) console.error('[reunioes]', e);
            res.status(status).json({ success: false, error: e.code ? e.message : 'Erro interno ao tratar a reunião.', code: e.code });
        }
    };
}

function receberAudio(req, res, next) {
    const multer = require('multer');
    const limite = LIMITE_MB() * 1024 * 1024;
    multer({ storage: multer.memoryStorage(), limits: { fileSize: limite, files: 1, fields: 20, fieldSize: 200 * 1024 } }).single('audio')(req, res, (err) => {
        if (!err) return next();
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ success: false, error: `Gravação maior que ${LIMITE_MB()} MB. Divida em partes ou reduza a qualidade.`, code: 'REUNIAO_AUDIO_GRANDE' });
        return res.status(400).json({ success: false, error: 'Envio da gravação inválido.', code: 'REUNIAO_ENVIO_INVALIDO' });
    });
}

router.use(requireRole('admin', 'superadmin'));
router.get('/', responder((req) => Reunioes.listar(db, { tenant: tenantDe(req) })));
router.get('/crm/negocios', responder((req) => Reunioes.buscarNegocios({ q: req.query.q, email: req.query.email, telefone: req.query.telefone, nome: req.query.nome })));
router.post('/', receberAudio, responder((req) => Reunioes.criar(db, { tenant: tenantDe(req), usuario: usuarioDe(req), campos: req.body || {}, arquivo: req.file || null })));
router.get('/google/status', responder(() => ({ configurada: require('../services/reunioes/googleMeet').configurada() })));
router.post('/agendar', responder((req) => Reunioes.agendar(db, { tenant: tenantDe(req), usuario: usuarioDe(req), campos: req.body || {} })));
router.post('/:id/cancelar-agendamento', responder((req) => Reunioes.cancelarAgendamento(db, { tenant: tenantDe(req), id: req.params.id, usuario: usuarioDe(req) })));
router.get('/:id', responder((req) => Reunioes.obter(db, { tenant: tenantDe(req), id: req.params.id })));
router.put('/:id/ata', responder((req) => Reunioes.salvarAta(db, { tenant: tenantDe(req), id: req.params.id, ata: req.body && req.body.ata, usuario: usuarioDe(req) })));
router.post('/:id/aprovar', responder((req) => Reunioes.aprovar(db, { tenant: tenantDe(req), id: req.params.id, ata: req.body && req.body.ata, usuario: usuarioDe(req) })));
router.post('/:id/email', responder((req) => require('../services/reunioes/formalizacao').enviar(db, { tenant: tenantDe(req), id: req.params.id, para: (req.body || {}).para, assunto: (req.body || {}).assunto, corpo: (req.body || {}).corpo, campoReuniao: Config.texto('CRM_CAMPO_REUNIAO'), usuario: usuarioDe(req) })));
router.post('/:id/reprocessar', responder((req) => Reunioes.reprocessar(db, { tenant: tenantDe(req), id: req.params.id, usuario: usuarioDe(req) })));
router.delete('/:id', responder((req) => Reunioes.apagar(db, { tenant: tenantDe(req), id: req.params.id, usuario: usuarioDe(req) })));

module.exports = router;
