/**
 * /api/campo — Modo campo do técnico (funciona sem sinal e sincroniza depois).
 *   GET  /meus          chamados abertos do técnico, para guardar no aparelho
 *   POST /sincronizar   { acoes: [{ uid, tipo: comentario|foto|status|peca, chamadoId, ... }] }
 *   GET  /peca?codigo=            peça do estoque pelo SKU ou código de barras
 *   POST /estoque/entrada         { uid, codigo, quantidade, pedidoId?, nota? } (admin)
 *   GET  /pedidos                 pedidos de compra abertos (admin)
 *   GET  /equipamento?codigo=     equipamento pelo código da etiqueta (QR "RENO:EQ:<código>")
 *   GET  /equipamentos?busca=     lista para imprimir etiquetas (admin)
 *   POST /equipamentos/etiquetas  { ids } gera etiquetas e QR em PNG (admin)
 *   POST /equipamentos/:id/etiqueta   gera (ou devolve) a etiqueta do equipamento
 *   GET    /consentimento         texto e versão atuais do aviso da rota + se este técnico já aceitou
 *   POST   /consentimento         { versao } registra o aceite da versão atual
 *   DELETE /consentimento         retira o consentimento (encerra a rota ativa)
 *   POST /rota/iniciar            { chamadoId?, consentimento: true, versao? }
 *   POST /rota/:id/pontos         { pontos: [{ uid, latitude, longitude, precisao?, velocidade?, em }] }
 *   POST /rota/:id/finalizar      { em? }
 *   GET  /rotas?dia=AAAA-MM-DD    rotas do dia (admin pode passar &tecnico=)
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Campo = require('../services/campo/CampoService');
const App = require('../services/campo/AppTecnicoService');

const router = express.Router();
router.use(requireRole('admin', 'superadmin', 'tech'));

const ctxDe = (req) => {
    const u = req.auditInfo || {};
    return { usuarioId: u.userId, nome: u.userName, papel: u.role === 'tecnico' ? 'tech' : u.role, tenantId: u.tenantId || req.tenantId || 'tnt_default' };
};
const falha = (res, e) => {
    if (!e.status) console.error('[campo]', e.message);
    res.status(e.status || 500).json({ success: false, error: e.status ? e.message : 'Não foi possível concluir.', code: e.code });
};

router.get('/meus', async (req, res) => {
    try { res.json({ success: true, data: await Campo.meus(db, ctxDe(req)) }); } catch (e) { falha(res, e); }
});
router.post('/sincronizar', async (req, res) => {
    try { res.json({ success: true, data: { resultados: await Campo.sincronizar(db, ctxDe(req), req.body && req.body.acoes) } }); } catch (e) { falha(res, e); }
});

const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, ctxDe(req)) }); } catch (e) { falha(res, e); }
};
router.get('/peca', rota((req, ctx) => App.buscarPeca(db, ctx, req.query.codigo)));
router.get('/pedidos', rota((req, ctx) => App.pedidosAbertos(db, ctx)));
router.post('/estoque/entrada', rota((req, ctx) => App.registrarEntrada(db, ctx, req.body || {})));
router.get('/equipamento', rota((req, ctx) => App.buscarEquipamento(db, ctx, req.query.codigo)));
router.get('/equipamentos', rota((req, ctx) => App.listarEquipamentos(db, ctx, req.query.busca)));
router.post('/equipamentos/etiquetas', rota((req, ctx) => App.gerarEtiquetas(db, ctx, req.body && req.body.ids)));
router.post('/equipamentos/:id/etiqueta', rota((req, ctx) => App.etiquetarEquipamento(db, ctx, req.params.id)));
router.post('/rota/iniciar', rota((req, ctx) => App.iniciarRota(db, ctx, req.body || {})));
router.post('/rota/:id/pontos', rota((req, ctx) => App.enviarPontos(db, ctx, req.params.id, req.body && req.body.pontos)));
router.post('/rota/:id/finalizar', rota((req, ctx) => App.finalizarRota(db, ctx, req.params.id, req.body || {})));
router.get('/rotas', rota((req, ctx) => App.rotasDoDia(db, ctx, req.query.dia, req.query.tecnico)));
router.get('/consentimento', rota((req, ctx) => App.consentimentoDe(db, ctx)));
router.post('/consentimento', rota((req, ctx) => App.aceitarConsentimento(db, ctx, req.body || {})));
router.delete('/consentimento', rota((req, ctx) => App.revogarConsentimento(db, ctx)));

module.exports = router;
