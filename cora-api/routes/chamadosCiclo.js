'use strict';
/**
 * Fase 3.2 — ciclo de vida do chamado no servidor (services/chamados/ciclo.js), em /api/chamados:
 *   POST /api/chamados/:id/status        { status, statusVisto?, retornoPrevisto?, peca? }   muda o status pela tabela de transicoes
 *                                         (para "Aguardando Peça" a data retornoPrevisto, AAAA-MM-DD, e obrigatoria)
 *   POST /api/chamados/:id/peca          { retornoPrevisto, peca? } troca a data prevista de retorno da peca (chamado aguardando peca)
 *   GET  /api/chamados/:id/peca                             espera por peca em aberto e historico das esperas
 *   POST /api/chamados/:id/transferir    { tecnicoId, motivo }      passa o chamado a outro tecnico
 *   POST /api/chamados/:id/cliente       { clienteId, motivo }      troca o cliente do chamado (so o escritorio, chamado ativo)
 *   POST /api/chamados/:id/retorno       { motivo }                 abre um chamado novo ligado a um resolvido/fechado (so o escritorio)
 *   GET  /api/chamados/:id/historico                                 linha do tempo do chamado
 *   GET  /api/chamados/:id/reagendamento                             visita, pedido pendente e historico de reagendamentos
 *   POST /api/chamados/:id/reagendamento { inicio, fim?, motivo }    o tecnico responsavel propoe nova data da visita
 *   POST /api/chamados/reagendamentos/:pid/responder { aceitar, motivo?, contraproposta? }   o tecnico aceita/recusa o pedido do cliente
 *   POST /api/chamados/reagendamentos/:pid/cancelar  { motivo? }     quem pediu (ou o escritorio) desiste do pedido
 *   (o cliente faz o mesmo pelo portal: /api/portal/tickets/:id/reagendamento e /api/portal/reagendamentos/:pid/...)
 *
 * A tela atual continua gravando por /api/crm/chamados ate as telas migrarem (PR 3.3 a 3.5).
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Ciclo = require('../services/chamados/ciclo');

const router = express.Router();
const ESCREVER = requireRole('admin', 'superadmin', 'tech');
const LER = requireRole('admin', 'superadmin', 'tech', 'financeiro');
const ctxDe = (req) => {
    const u = req.auditInfo || {};
    return { tenantId: req.tenantId || u.tenantId || 'tnt_default', usuarioId: u.userId, nome: u.userName, papel: u.role };
};
const rota = (fn) => async (req, res) => {
    try {
        res.json({ success: true, data: await fn(req, ctxDe(req)) });
    } catch (e) {
        const s = e.status || 500;
        if (s >= 500) console.error('[chamados-ciclo]', e);
        res.status(s).json({
            success: false, error: s >= 500 ? 'Erro interno no chamado.' : e.message,
            code: s >= 500 ? undefined : e.code, statusAtual: s < 500 ? e.statusAtual : undefined,
        });
    }
};

router.post('/:id/status', ESCREVER, rota((req, ctx) => {
    const b = req.body || {};
    return Ciclo.mudarStatus(db, ctx, { id: req.params.id, para: b.status, statusVisto: b.statusVisto, retornoPrevisto: b.retornoPrevisto, peca: b.peca, motivoEspera: b.motivoEspera, origem: 'api' });
}));
router.post('/:id/peca', ESCREVER, rota((req, ctx) => {
    const b = req.body || {};
    return Ciclo.atualizarRetornoPeca(db, ctx, { id: req.params.id, retornoPrevisto: b.retornoPrevisto, peca: b.peca, origem: 'api' });
}));
router.get('/:id/peca', LER, rota((req, ctx) => Ciclo.esperaDoChamado(db, ctx, req.params.id)));
router.post('/:id/transferir', ESCREVER, rota((req, ctx) => {
    const b = req.body || {};
    return Ciclo.transferir(db, ctx, { id: req.params.id, paraTecnicoId: b.tecnicoId, motivo: b.motivo });
}));
router.post('/:id/cliente', requireRole('admin', 'superadmin'), rota((req, ctx) => {
    const b = req.body || {};
    return Ciclo.trocarCliente(db, ctx, { id: req.params.id, clienteId: b.clienteId, motivo: b.motivo });
}));
router.post('/:id/retorno', requireRole('admin', 'superadmin'), rota((req, ctx) => {
    const b = req.body || {};
    return Ciclo.abrirRetorno(db, ctx, { id: req.params.id, motivo: b.motivo });
}));
router.get('/:id/historico', LER, rota((req, ctx) => Ciclo.historico(db, ctx, req.params.id)));

// Reagendamento da visita: a regra (quem pode o que, prazos, conflito de agenda) fica em services/chamados/reagendamento.js.
const reagendamento = () => require('../services/chamados/reagendamento');
router.get('/:id/reagendamento', LER, rota((req, ctx) => reagendamento().doChamado(db, ctx, req.params.id)));
router.post('/:id/reagendamento', ESCREVER, rota((req, ctx) => {
    const b = req.body || {};
    return reagendamento().propor(db, ctx, { chamadoId: req.params.id, inicio: b.inicio, fim: b.fim, motivo: b.motivo });
}));
router.post('/reagendamentos/:pid/responder', ESCREVER, rota((req, ctx) => {
    const b = req.body || {};
    if (typeof b.aceitar !== 'boolean') throw Object.assign(new Error('Informe aceitar: true ou false.'), { status: 400, code: 'ACEITAR' });
    return reagendamento().responder(db, ctx, { id: req.params.pid, aceitar: b.aceitar, motivo: b.motivo, contraproposta: b.contraproposta });
}));
router.post('/reagendamentos/:pid/cancelar', ESCREVER, rota((req, ctx) => {
    const b = req.body || {};
    return reagendamento().cancelar(db, ctx, { id: req.params.pid, motivo: b.motivo });
}));

module.exports = router;
