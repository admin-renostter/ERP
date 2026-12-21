/**
 * /api/assinaturas — assinatura eletrônica própria (documentos internos; contratos entram na Fase 3).
 * Qualquer usuário logado: pendentes, abrir, leitura, código e assinar (só quando for a vez dele).
 * Administração: criar, editar, enviar, cancelar, listar todos e baixar qualquer PDF.
 */
const express = require('express');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const A = require('../services/assinaturas');
const Modelos = require('../services/assinaturasModelos');

const router = express.Router();
const admin = requireRole('admin', 'superadmin');
const tenantDe = (req) => req.tenantId || req.auditInfo?.tenantId || 'tnt_default';
const usuarioId = (req) => req.auditInfo?.userId || null;
const ipDe = (req) => String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() || null;

const rota = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req, res) }); }
    catch (e) {
        if (e instanceof A.ErroAssinatura) return res.status(e.status).json({ success: false, error: e.message });
        console.error('[assinaturas]', e);
        res.status(500).json({ success: false, error: 'Erro interno ao tratar a assinatura.' });
    }
};

router.get('/pendentes', rota((req) => A.pendentesDoUsuario(db, tenantDe(req), usuarioId(req))));
router.get('/usuarios', admin, rota(async (req) => db.dbAll(
    `SELECT id, COALESCE(nome, name, username) AS nome, email, role FROM usuarios
     WHERE COALESCE(ativo, 1) = 1 AND role <> 'cliente' AND client_id IS NULL ORDER BY 2`)));
router.get('/modelos', admin, rota(() => Modelos.listar()));
router.get('/', admin, rota((req) => A.listar(db, tenantDe(req), { status: req.query.status || undefined })));
router.post('/', admin, rota((req) => A.criar(db, { ...req.body, tenant: tenantDe(req), criadoPor: usuarioId(req) })));
router.post('/modelo/:chave', admin, rota((req) => Modelos.criarDoModelo(db, A, req.params.chave, { tenant: tenantDe(req), criadoPor: usuarioId(req), ...req.body })));

router.get('/:id', rota((req) => A.abrir(db, req.params.id, tenantDe(req), usuarioId(req))));
router.get('/:id/trilha', admin, rota(async (req) => {
    const tenant = tenantDe(req);
    await A.carregar(db, req.params.id, tenant); // 404 se o documento não for deste tenant
    const eventos = await db.dbAll(
        `SELECT seq, quando, usuario_id, evento, detalhe, hash_evento FROM documento_eventos WHERE documento_id = ? ORDER BY seq ASC, quando ASC`, [req.params.id],
    );
    return { verificacao: await A.verificarTrilha(db, req.params.id, tenant), eventos };
}));
router.put('/:id', admin, rota((req) => A.editar(db, req.params.id, tenantDe(req), req.body || {})));
router.post('/:id/signatarios/:sigId/trocar', admin, rota((req) => A.trocarSignatario(db, req.params.id, tenantDe(req), req.params.sigId,
    { usuarioId: req.body?.usuario_id, nome: req.body?.nome, feitoPor: usuarioId(req) })));
router.post('/:id/enviar', admin, rota((req) => A.enviar(db, req.params.id, tenantDe(req))));
router.post('/:id/cancelar', admin, rota((req) => A.cancelar(db, req.params.id, tenantDe(req))));
router.post('/:id/leitura', rota((req) => A.registrarLeitura(db, req.params.id, tenantDe(req), usuarioId(req))));
router.post('/:id/codigo', rota((req) => A.pedirCodigo(db, req.params.id, tenantDe(req), usuarioId(req))));
router.post('/:id/recusar', rota((req) => A.recusar(db, req.params.id, tenantDe(req), usuarioId(req), { motivo: req.body?.motivo, ip: ipDe(req) })));
router.post('/:id/assinar', rota((req) => A.assinar(db, req.params.id, tenantDe(req), usuarioId(req), {
    codigo: req.body?.codigo, nomeDigitado: req.body?.nome, concordo: req.body?.concordo === true,
    ip: ipDe(req), userAgent: req.headers['user-agent'],
})));

router.get('/:id/contrato', async (req, res) => {
    try {
        const d = await A.abrir(db, req.params.id, tenantDe(req), usuarioId(req));
        const ehAdmin = ['admin', 'superadmin'].includes(req.auditInfo?.role);
        if (!d.envolvido && !ehAdmin) return res.status(403).json({ success: false, error: 'Sem permissão para este documento.' });
        const { buffer, nome } = await A.pdfDoContrato(db, req.params.id, tenantDe(req));
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${nome}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(buffer);
    } catch (e) {
        if (e instanceof A.ErroAssinatura) return res.status(e.status).json({ success: false, error: e.message });
        console.error('[assinaturas/contrato]', e);
        res.status(500).json({ success: false, error: 'Erro ao abrir o contrato.' });
    }
});

router.get('/:id/pdf', async (req, res) => {
    try {
        const d = await A.abrir(db, req.params.id, tenantDe(req), usuarioId(req));
        const ehAdmin = ['admin', 'superadmin'].includes(req.auditInfo?.role);
        if (!d.envolvido && !ehAdmin) return res.status(403).json({ success: false, error: 'Sem permissão para este documento.' });
        const { buffer, nome } = await A.baixarPdf(db, req.params.id, tenantDe(req));
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
        res.send(buffer);
    } catch (e) {
        if (e instanceof A.ErroAssinatura) return res.status(e.status).json({ success: false, error: e.message });
        console.error('[assinaturas/pdf]', e);
        res.status(500).json({ success: false, error: 'Erro interno ao baixar o PDF.' });
    }
});

module.exports = router;
