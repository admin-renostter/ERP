/**
 * IA do ERP — status e teste (Admin).
 *   GET  /api/ia/status   ligada? configurada? uso nas últimas 24h, modelos que responderam
 *   POST /api/ia/teste    pergunta curta para conferir a conexão (dado pessoal de exemplo vai mascarado)
 * IA-1 Chamados (equipe e técnico):
 *   GET  /api/ia/chamados/:id             últimas sugestões guardadas
 *   POST /api/ia/chamados/:id/classificar categoria, prioridade, equipamento, perguntas ao cliente
 *   POST /api/ia/chamados/:id/resumo      resumo para o cliente + registro técnico
 * IA-2 Contratos:
 *   POST /api/ia/contratos/:id/rascunho         { texto } → proposta de tipo, cobrança e itens (preço do catálogo)
 *   GET  /api/ia/contratos/:id/resumo           resumo em linguagem simples (e se está aprovado/atual)
 *   POST /api/ia/contratos/:id/resumo           gera de novo
 *   POST /api/ia/contratos/:id/resumo/aprovar   Admin libera para o portal
 * IA-3 Financeiro:
 *   GET  /api/ia/financeiro          números de agora + último resumo da IA
 *   POST /api/ia/financeiro/resumo   gera o resumo da semana agora
 * IA-4 Pergunte ao ERP:
 *   GET  /api/ia/perguntar   exemplos do seu perfil + suas últimas perguntas
 *   POST /api/ia/perguntar   { pergunta, consulta?, parametros?, comTexto?, soTexto? }
 *                            → a IA (ou o atalho) escolhe uma consulta pronta; volta tabela (+ texto da IA)
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const IA = require('../services/ia/cliente');
const Chamados = require('../services/ia/chamados');
const Contratos = require('../services/ia/contratos');
const Financeiro = require('../services/ia/financeiro');
const Pergunte = require('../services/ia/pergunte');

const router = express.Router();
const GESTAO = requireRole('admin', 'superadmin');
const EQUIPE = requireRole('admin', 'superadmin', 'tech', 'financeiro');
const ATENDE = requireRole('admin', 'superadmin', 'tech');
const PERGUNTA = requireRole('admin', 'superadmin', 'tech', 'financeiro');
const COMERCIAL = requireRole('admin', 'superadmin', 'financeiro');
const usuarioDe = (req) => ({ id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || null });
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';

function responder(fn) {
    return async (req, res) => {
        try { res.json({ success: true, data: await fn(req) }); }
        catch (e) {
            const status = e.status || 500;
            if (status >= 500 && !e.code) console.error('[ia]', e);
            res.status(status).json({ success: false, error: e.code ? e.message : 'Erro interno na IA.', code: e.code });
        }
    };
}

router.get('/status', GESTAO, responder(() => IA.situacao(db)));

router.post('/teste', GESTAO, responder(async (req) => {
    const r = await IA.perguntar(db, {
        tarefa: 'ia.teste', usuario: usuarioDe(req), tenant: tenantDe(req), json: true, maxTokens: 200,
        sistema: 'Você é o assistente do ERP da Renostter (climatização). Responda em português do Brasil.',
        texto: 'Responda {"ok": true, "resumo": "<uma frase>"} resumindo: o cliente Padaria Exemplo (CNPJ 11.222.333/0001-81, '
            + 'fone (11) 98888-7777) pediu higienização de 3 splits de 12.000 BTU.',
        mascara: { nomes: ['Padaria Exemplo'] },
    });
    return { resposta: r.json, modelo: r.modelo, ms: r.ms };
}));

router.get('/chamados/:id', EQUIPE, responder((req) => Chamados.sugestoes(db, { chamadoId: req.params.id, tenant: tenantDe(req) })));
router.post('/chamados/:id/classificar', ATENDE, responder((req) => Chamados.classificar(db, { chamadoId: req.params.id, usuario: usuarioDe(req), tenant: tenantDe(req) })));
router.post('/chamados/:id/resumo', ATENDE, responder((req) => Chamados.resumir(db, { chamadoId: req.params.id, usuario: usuarioDe(req), tenant: tenantDe(req) })));

router.post('/contratos/:id/rascunho', COMERCIAL, responder((req) => Contratos.sugerirRascunho(db, { contratoId: req.params.id, texto: req.body && req.body.texto, usuario: usuarioDe(req), tenant: tenantDe(req) })));
router.get('/contratos/:id/resumo', COMERCIAL, responder((req) => Contratos.obterResumo(db, { contratoId: req.params.id, tenant: tenantDe(req) })));
router.post('/contratos/:id/resumo', COMERCIAL, responder((req) => Contratos.gerarResumo(db, { contratoId: req.params.id, usuario: usuarioDe(req), tenant: tenantDe(req) })));
router.post('/contratos/:id/resumo/aprovar', GESTAO, responder((req) => Contratos.aprovarResumo(db, { contratoId: req.params.id, usuario: usuarioDe(req), tenant: tenantDe(req) })));

router.get('/financeiro', COMERCIAL, responder((req) => Financeiro.painel(db, { tenant: tenantDe(req) })));
router.post('/financeiro/resumo', COMERCIAL, responder((req) => Financeiro.gerar(db, { tenant: tenantDe(req), usuario: usuarioDe(req) })));

const comPapel = (req) => ({ ...usuarioDe(req), role: (req.auditInfo && req.auditInfo.role) || (req.user && req.user.role) || null });
router.get('/perguntar', PERGUNTA, responder((req) => Pergunte.inicio(db, { usuario: comPapel(req), tenant: tenantDe(req) })));
router.post('/perguntar', PERGUNTA, responder((req) => {
    const b = req.body || {};
    return Pergunte.perguntar(db, {
        pergunta: b.pergunta,
        consulta: typeof b.consulta === 'string' ? b.consulta : null,
        parametros: b.parametros && typeof b.parametros === 'object' && !Array.isArray(b.parametros) ? b.parametros : null,
        comTexto: b.comTexto !== false,
        soTexto: b.soTexto === true,
        usuario: comPapel(req), tenant: tenantDe(req),
    });
}));

router.post('/perguntar/feedback', PERGUNTA, responder((req) => {
    const b = req.body || {};
    return Pergunte.feedback(db, { pergunta: b.pergunta, consulta: typeof b.consulta === 'string' ? b.consulta : null, util: b.util, usuario: comPapel(req), tenant: tenantDe(req) });
}));

module.exports = router;
