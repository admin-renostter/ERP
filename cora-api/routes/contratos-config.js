/**
 * Contratos > Configuracoes (fase 1): tipos, servicos, clausulas e modelos com versao.
 *
 *   GET    /api/contratos-config/:cadastro            tipos | servicos | clausulas  (?arquivados=1)
 *   POST   /api/contratos-config/:cadastro            cria ou atualiza pelo slug          (Admin)
 *   PATCH  /api/contratos-config/:cadastro/:slug/ativo  { ativo }  arquivar / reativar    (Admin)
 *   GET    /api/contratos-config/modelos              modelos de contrato de clientes (sem os do RH)
 *   GET    /api/contratos-config/modelos/:id/versoes
 *   POST   /api/contratos-config/modelos/:id/rascunho { html, observacao }                (Admin)
 *   POST   /api/contratos-config/versoes/:id/aprovar                                    (Admin*)
 *   DELETE /api/contratos-config/versoes/:id           descarta rascunho                  (Admin)
 *   POST   /api/contratos-config/previa                { html, tipo }  dados de exemplo
 *
 * *Super Admin aprova qualquer versao; Admin so a que nao escreveu.
 */
const express = require('express');
const db = require('../db/provedor');
const { requireRole } = require('../middleware/authJWT');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');

const router = express.Router();
const LEITURA = requireRole('admin', 'superadmin', 'financeiro');
const ESCRITA = requireRole('admin', 'superadmin');
const CADASTROS = ['tipos', 'servicos', 'clausulas'];

const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const usuarioDe = (req) => ({
    id: req.auditInfo?.userId || null,
    nome: req.auditInfo?.userName || null,
    role: req.auditInfo?.role || null,
});

/** Carga inicial do catalogo e do modelo-base uma vez por tenant enquanto o processo vive. */
const preparados = new Set();
async function preparar(req) {
    const t = tenantDe(req);
    if (preparados.has(t)) return;
    await Catalogo.garantirCatalogo(db, t, Modelos.CLAUSULAS_INICIAIS);
    await Modelos.garantirModeloBase(db);
    await Modelos.atualizarClausulasPadrao(db, t);
    preparados.add(t);
}

function responder(fn) {
    return async (req, res) => {
        try {
            await preparar(req);
            const data = await fn(req, res);
            if (!res.headersSent) res.json({ success: true, data });
        } catch (e) {
            const status = e.status || (e.code ? 400 : 500);
            if (status >= 500) console.error('[contratos-config]', e);
            res.status(status).json({ success: false, error: status >= 500 ? 'Erro interno ao salvar a configuração.' : e.message, code: e.code });
        }
    };
}

function cadastro(req) {
    const c = req.params.cadastro;
    if (!CADASTROS.includes(c)) {
        const e = new Error('Cadastro desconhecido.');
        e.status = 404;
        e.code = 'CADASTRO_INVALIDO';
        throw e;
    }
    return c;
}

/* ----- modelos e versoes (antes de /:cadastro) ----- */

router.get('/modelos', LEITURA, responder(() => Modelos.listarModelos(db)));
router.get('/modelos/:id/versoes', LEITURA, responder((req) => Modelos.listarVersoes(db, req.params.id)));
router.post('/modelos/:id/rascunho', ESCRITA, responder((req) =>
    Modelos.salvarRascunho(db, req.params.id, req.body?.html, usuarioDe(req), req.body?.observacao)));
router.post('/versoes/:id/aprovar', ESCRITA, responder((req) => Modelos.aprovarVersao(db, req.params.id, usuarioDe(req))));
router.delete('/versoes/:id', ESCRITA, responder((req) => Modelos.descartarRascunho(db, req.params.id)));
router.post('/previa', LEITURA, responder((req) => Modelos.previa(db, tenantDe(req), { html: req.body?.html, tipo: req.body?.tipo || {} })));

/* ----- tipos, servicos, clausulas ----- */

router.get('/:cadastro', LEITURA, responder((req) =>
    Catalogo.listar(db, cadastro(req), tenantDe(req), { incluirArquivados: req.query.arquivados === '1' })));

router.post('/:cadastro', ESCRITA, responder((req) => {
    const c = cadastro(req);
    const dados = { ...(req.body || {}) };
    if (c === 'clausulas') {
        const { sanitizarTexto } = require('../services/rh/textoContrato');
        try { dados.texto_html = sanitizarTexto(dados.texto_html); } catch (e) { e.status = 400; throw e; }
    }
    return Catalogo.salvar(db, c, tenantDe(req), dados, usuarioDe(req).id);
}));

router.patch('/:cadastro/:slug/ativo', ESCRITA, responder((req) =>
    Catalogo.arquivar(db, cadastro(req), tenantDe(req), req.params.slug, !!req.body?.ativo, usuarioDe(req).id)));

module.exports = router;
