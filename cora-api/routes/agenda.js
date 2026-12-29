/**
 * Onda 3 — /api/agenda: agenda e capacidade dos técnicos.
 *   GET   /semana?de=AAAA-MM-DD&ate=&tecnico=   blocos, capacidade e utilização
 *   GET   /a-agendar                            chamados abertos sem compromisso futuro
 *   GET   /sugerir?duracao=2                    próximo horário livre de cada técnico
 *   GET   /minha                                agenda do técnico logado (hoje e próximos 7 dias)
 *   POST  /                                     { tecnico_id, chamado_id?, tipo?, titulo?, inicio, fim, observacao?, forcar?, avisar_cliente? }
 *   PATCH /:id                                  remarcar, trocar técnico ou { status: 'cancelado' }
 *   POST  /:id/checkin  |  POST /:id/checkout   horas trabalhadas
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Agenda = require('../services/agenda');

const router = express.Router();
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro', 'tech');
const GESTAO = requireRole('admin', 'superadmin');
const CAMPO = requireRole('admin', 'superadmin', 'tech');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const rota = (fn, status = 200) => async (req, res) => {
    try { res.status(status).json({ success: true, data: await fn(req, tenantDe(req), req.auditInfo || {}) }); }
    catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[agenda]', e);
        res.status(s).json({ success: false, error: s >= 500 ? 'Erro interno na agenda.' : e.message, code: e.code, conflitos: e.conflitos });
    }
};

router.get('/semana', EQUIPE, rota((req, t) => Agenda.semana(db, t, { de: req.query.de, ate: req.query.ate, tecnicoId: req.query.tecnico || null })));
router.get('/a-agendar', EQUIPE, rota((req, t) => Agenda.aAgendar(db, t)));
router.get('/sugerir', EQUIPE, rota((req, t) => Agenda.sugerir(db, t, { duracao: req.query.duracao })));
router.get('/minha', CAMPO, rota((req, t, u) => {
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const ate = new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    return Agenda.semana(db, t, { de: hoje, ate, tecnicoId: u.userId });
}));
router.post('/', CAMPO, rota((req, t, u) => Agenda.criar(db, t, req.body || {}, u), 201));
router.patch('/:id', CAMPO, rota((req, t, u) => Agenda.atualizar(db, t, req.params.id, req.body || {}, u)));
// Feito sem internet: o app manda o horário real ("em"), aceito até 48 h atrás e nunca no futuro.
function quandoFeito(req) {
    const em = req.body && req.body.em ? new Date(req.body.em) : null;
    const agora = new Date();
    return em && !isNaN(em) && em <= new Date(agora.getTime() + 60000) && agora - em <= 48 * 3600000 ? em : agora;
}
router.post('/:id/checkin', CAMPO, rota((req, t, u) => Agenda.checkin(db, t, req.params.id, u, { agora: quandoFeito(req) })));
router.post('/:id/checkout', CAMPO, rota((req, t, u) => Agenda.checkout(db, t, req.params.id, u, { agora: quandoFeito(req) })));
void GESTAO;

module.exports = router;
