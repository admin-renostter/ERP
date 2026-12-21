/**
 * Contratos, fase 2: esteira do contrato (montado em /api/contratos, antes do roteador principal).
 *
 *   POST /api/contratos/rascunho            cria rascunho { cliente_id, tipo_contrato, itens[], ... }
 *   GET  /api/contratos/:id/esteira         dados, itens, validacao atual e historico
 *   PUT  /api/contratos/:id/esteira         salva o rascunho (editar um contrato submetido volta para rascunho)
 *   POST /api/contratos/:id/submeter        valida; segue para aprovacao ou fica pronto
 *   POST /api/contratos/:id/aprovar         { nota }    Admin (nao quem submeteu) ou Super Admin
 *   POST /api/contratos/:id/devolver        { motivo }  Admin
 *   POST /api/contratos/:id/ativar-papel    { nota }    Admin: assinado em papel
 *   Fase 3 (assinatura digital):
 *   POST /api/contratos/:id/enviar-cliente          disponibiliza no portal do cliente e manda o e-mail
 *   POST /api/contratos/:id/reenviar-email          reenvia o e-mail (novo link de senha se ainda nao entrou)
 *   POST /api/contratos/:id/reabrir-edicao {motivo} cancela envio/assinaturas, avisa o cliente e deixa editar
 *   POST /api/contratos/:id/cancelar-envio {motivo} volta para "Pronto para envio" e cancela na Autentique
 *   POST /api/contratos/:id/verificar-assinatura    confere na Autentique agora
 *   GET  /api/contratos/:id/documento/:tipo         PDF guardado: enviado | assinado
 */
const express = require('express');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');
const Esteira = require('../services/contratos/esteira');
const Assinatura = require('../services/contratos/assinatura');

const router = express.Router();
const EQUIPE = requireRole('admin', 'superadmin', 'financeiro');
const GESTAO = requireRole('admin', 'superadmin');

const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const usuarioDe = (req) => ({ id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || null, role: req.auditInfo?.role || null });

const preparados = new Set();
async function preparar(tenant) {
    if (preparados.has(tenant)) return;
    await Catalogo.garantirCatalogo(db, tenant, Modelos.CLAUSULAS_INICIAIS);
    await Modelos.garantirModeloBase(db);
    await Modelos.atualizarClausulasPadrao(db, tenant);
    preparados.add(tenant);
}

/** Previsao de receita no fluxo de caixa quando o contrato fica ativo (antes era na criacao). */
async function previsaoNoCaixa(painel, tenant) {
    try {
        const Financeiro = require('../services/FinanceiroService');
        const c = painel.contrato;
        await Financeiro.FluxoCaixa.criar({
            tipo: 'entrada', categoria: 'vendas', descricao: `Contrato ${c.id} - ${painel.cliente ? painel.cliente.nome : ''}`.trim(),
            valor: require('../services/contratos/valor').porCobranca(c.valor_mensal, c.frequencia_cobranca), data: c.data_inicio,
            periodo: ({ unique: 'unico', quarterly: 'trimestral', semiannual: 'semestral', annual: 'anual' })[c.frequencia_cobranca] || 'mensal',
            cliente_id: c.cliente_id, status: 'previsto', tenant_id: tenant,
        });
    } catch (e) {
        console.warn('[contratos-esteira] previsão no fluxo de caixa falhou:', e.message);
    }
}

function rota(fn) {
    return async (req, res) => {
        try {
            const tenant = tenantDe(req);
            await preparar(tenant);
            const data = await fn(req, tenant, usuarioDe(req));
            res.status(req.method === 'POST' && req.path === '/rascunho' ? 201 : 200).json({ success: true, data });
        } catch (e) {
            const status = e.status || 500;
            if (status >= 500) console.error('[contratos-esteira]', e);
            res.status(status).json({ success: false, error: status >= 500 ? 'Erro interno no contrato.' : e.message, code: e.code, validacao: e.validacao });
        }
    };
}

router.post('/rascunho', EQUIPE, rota(async (req, tenant, usuario) => {
    const r = await Esteira.criarRascunho(db, tenant, req.body || {}, usuario, { origem: 'manual' });
    return Esteira.painel(db, tenant, r.id);
}));

/** Painel + situacao da assinatura digital (documentos guardados e uso do plano gratis da Autentique). */
async function comAssinatura(p) {
    const docs = await db.dbAll('SELECT tipo, nome, tamanho, criado_em FROM contrato_documentos WHERE contrato_id = ? ORDER BY criado_em', [p.contrato.id]);
    let aceite = null;
    try { aceite = p.contrato.aceite_json ? JSON.parse(p.contrato.aceite_json) : null; } catch { aceite = null; }
    return { ...p, assinatura: { documentos: docs || [], aceite, uso: await Assinatura.usoDoMes(db), prazoDias: Assinatura.prazoDoContrato(p.contrato), prazoPadrao: Assinatura.prazoPadrao() } };
}

router.get('/:id/esteira', EQUIPE, rota(async (req, tenant) => comAssinatura(await Esteira.painel(db, tenant, req.params.id))));
router.put('/:id/esteira', EQUIPE, rota((req, tenant, usuario) => Esteira.salvarRascunho(db, tenant, req.params.id, req.body || {}, usuario)));
router.post('/:id/submeter', EQUIPE, rota((req, tenant, usuario) => Esteira.submeter(db, tenant, req.params.id, usuario)));
router.post('/:id/aprovar', GESTAO, rota((req, tenant, usuario) => Esteira.aprovar(db, tenant, req.params.id, usuario, req.body?.nota)));
router.post('/:id/devolver', GESTAO, rota((req, tenant, usuario) => Esteira.devolver(db, tenant, req.params.id, usuario, req.body?.motivo)));
router.post('/:id/ativar-papel', GESTAO, rota(async (req, tenant, usuario) => {
    const p = await Esteira.ativarAssinadoEmPapel(db, tenant, req.params.id, usuario, req.body?.nota);
    await previsaoNoCaixa(p, tenant);
    await require('../services/contratos/cobranca').aoAtivarContrato(db, tenant, req.params.id, usuario);
    await require('../services/contratos/visitas').aoAtivarContrato(db, tenant, req.params.id, usuario);
    await require('../services/crm/avisarCrm').enfileirar(db, { contrato: p.contrato, evento: 'assinado' });
    await require('../services/contratos/onboarding').aoAtivarContrato(db, tenant, req.params.id, usuario);
    return Esteira.painel(db, tenant, req.params.id);
}));

router.post('/:id/enviar-cliente', EQUIPE, rota(async (req, tenant, usuario) => {
    const r = await Assinatura.enviarAoCliente(db, tenant, req.params.id, usuario, { prazoDias: req.body && req.body.prazoDias });
    return { ...(await comAssinatura(r.painel)), email: r.email, acessoNovo: r.acessoNovo };
}));
router.post('/:id/reenviar-email', EQUIPE, rota(async (req, tenant, usuario) => {
    const r = await Assinatura.reenviarEmail(db, tenant, req.params.id, usuario);
    return { ...(await comAssinatura(r.painel)), email: r.email };
}));
router.post('/:id/cancelar-envio', EQUIPE, rota(async (req, tenant, usuario) => {
    const r = await Assinatura.cancelarEnvio(db, tenant, req.params.id, usuario, req.body?.motivo);
    return comAssinatura(r.painel);
}));
router.post('/:id/reabrir-edicao', EQUIPE, rota(async (req, tenant, usuario) => {
    const r = await Assinatura.reabrirParaEdicao(db, tenant, req.params.id, usuario, req.body?.motivo);
    return { ...(await comAssinatura(r.painel)), email: r.email };
}));
router.post('/:id/corrigir-email', EQUIPE, rota(async (req, tenant, usuario) => {
    const r = await Assinatura.corrigirEmailCliente(db, tenant, req.params.id, req.body?.email, usuario);
    return { ...(await comAssinatura(r.painel)), email: r.email };
}));
router.post('/:id/verificar-assinatura', EQUIPE, rota(async (req, tenant) => {
    const r = await Assinatura.verificar(db, tenant, req.params.id);
    return { ...(await comAssinatura(r.painel)), resultado: r.resultado, assinaram: r.assinaram, total: r.total, motivo: r.motivo };
}));
router.get('/:id/documento/:tipo', EQUIPE, async (req, res) => {
    try {
        const tenant = tenantDe(req);
        await Esteira.painel(db, tenant, req.params.id); // garante o tenant
        if (!['enviado', 'assinado'].includes(req.params.tipo)) return res.status(404).json({ success: false, error: 'Documento não encontrado.' });
        const d = await Assinatura.documento(db, req.params.id, req.params.tipo);
        if (!d) return res.status(404).json({ success: false, error: 'Documento não encontrado.' });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${String(d.nome || 'contrato.pdf').replace(/[^\w.-]+/g, '_')}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(d.pdf);
    } catch (e) {
        res.status(e.status || 500).json({ success: false, error: (e.status || 500) >= 500 ? 'Erro interno no contrato.' : e.message });
    }
});

module.exports = router;
module.exports.previsaoNoCaixa = previsaoNoCaixa;
