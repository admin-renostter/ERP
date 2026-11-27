/**
 * Contratos, fase 2: esteira do contrato (montado em /api/contratos, antes do roteador principal).
 *
 *   POST /api/contratos/rascunho            cria rascunho { cliente_id, tipo_contrato, itens[], ... }
 *   GET  /api/contratos/:id/esteira         dados, itens, validacao atual e historico
 *   PUT  /api/contratos/:id/esteira         salva o rascunho (editar um contrato submetido volta para rascunho)
 *   POST /api/contratos/:id/submeter        valida; segue para aprovacao ou fica pronto
 *   POST /api/contratos/:id/aprovar         { nota }    Admin (nao quem submeteu) ou Super Admin
 *   POST /api/contratos/:id/devolver        { motivo }  Admin
 *   POST /api/contratos/:id/ativar-papel    { nota }    Admin: assinado em papel (Autentique chega na fase 3)
 */
const express = require('express');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');
const Esteira = require('../services/contratos/esteira');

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
    preparados.add(tenant);
}

/** Previsao de receita no fluxo de caixa quando o contrato fica ativo (antes era na criacao). */
async function previsaoNoCaixa(painel, tenant) {
    try {
        const Financeiro = require('../services/FinanceiroService');
        const c = painel.contrato;
        await Financeiro.FluxoCaixa.criar({
            tipo: 'entrada', categoria: 'vendas', descricao: `Contrato ${c.id} - ${painel.cliente ? painel.cliente.nome : ''}`.trim(),
            valor: c.valor_mensal, data: c.data_inicio, periodo: c.frequencia_cobranca === 'unique' ? 'unico' : 'mensal',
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

router.get('/:id/esteira', EQUIPE, rota((req, tenant) => Esteira.painel(db, tenant, req.params.id)));
router.put('/:id/esteira', EQUIPE, rota((req, tenant, usuario) => Esteira.salvarRascunho(db, tenant, req.params.id, req.body || {}, usuario)));
router.post('/:id/submeter', EQUIPE, rota((req, tenant, usuario) => Esteira.submeter(db, tenant, req.params.id, usuario)));
router.post('/:id/aprovar', GESTAO, rota((req, tenant, usuario) => Esteira.aprovar(db, tenant, req.params.id, usuario, req.body?.nota)));
router.post('/:id/devolver', GESTAO, rota((req, tenant, usuario) => Esteira.devolver(db, tenant, req.params.id, usuario, req.body?.motivo)));
router.post('/:id/ativar-papel', GESTAO, rota(async (req, tenant, usuario) => {
    const p = await Esteira.ativarAssinadoEmPapel(db, tenant, req.params.id, usuario, req.body?.nota);
    await previsaoNoCaixa(p, tenant);
    return p;
}));

module.exports = router;
module.exports.previsaoNoCaixa = previsaoNoCaixa;
