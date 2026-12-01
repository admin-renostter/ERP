/**
 * /api/auth/2fa — verificação em duas etapas do próprio usuário (Onda 1).
 * Exige login (JWT). A redefinição de outro usuário é só do superadmin.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../database');
const { requireRole } = require('../middleware/authJWT');
const DoisFatores = require('../services/DoisFatores');
const RateLimiter = require('../middleware/rateLimiter');

const router = express.Router();
const limite = new RateLimiter({ windowMs: 15 * 60_000, max: 20, message: 'Muitas tentativas. Aguarde alguns minutos.' });

async function senhaConfere(plain, stored) {
    if (/^\$2[aby]\$\d{2}\$/.test(String(stored || ''))) return bcrypt.compare(plain, stored);
    return !!stored && plain === stored; // legado
}

function rota(fn) {
    return async (req, res) => {
        const uid = req.auditInfo && req.auditInfo.userId;
        if (!uid) return res.status(401).json({ success: false, error: 'Não autenticado', code: 'NO_AUTH' });
        try { res.json({ success: true, data: await fn(req, uid) }); }
        catch (e) { res.status(e.status || 500).json({ success: false, error: e.message, code: e.code }); }
    };
}

function auditar(req, acao, alvo) {
    const a = req.auditInfo || {};
    return db.dbRun(
        `INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json) VALUES (?, ?, ?, 'usuario', ?, ?)`,
        [a.userId || 'desconhecido', a.userName || '', acao, alvo, JSON.stringify({ ip: req.ip })]).catch(() => {});
}

router.get('/', rota((req, uid) => DoisFatores.situacao(db, uid)));
router.post('/iniciar', limite.middleware(), rota((req, uid) => DoisFatores.iniciar(db, uid)));
router.post('/ativar', limite.middleware(), rota(async (req, uid) => {
    const r = await DoisFatores.ativar(db, uid, req.body && req.body.codigo);
    await auditar(req, '2fa_ativado', uid);
    return r;
}));
router.post('/desativar', limite.middleware(), rota(async (req, uid) => {
    const r = await DoisFatores.desativar(db, uid, req.body || {}, senhaConfere);
    await auditar(req, '2fa_desativado', uid);
    return r;
}));
router.post('/codigos', limite.middleware(), rota((req, uid) => DoisFatores.novosCodigos(db, uid, req.body && req.body.codigo)));

// Situação da equipe (tela de Usuários): quem tem 2FA ativo e quem é obrigado a ter.
router.get('/equipe', requireRole('admin', 'superadmin'), rota(async () => {
    const rows = await db.dbAll(`SELECT id, LOWER(TRIM(email)) AS email, role, twofa_secret IS NOT NULL AS ativo FROM usuarios`);
    return rows.map(r => ({ id: r.id, email: r.email, ativo: r.ativo === true || r.ativo === 1 || r.ativo === 't', obrigatorio: DoisFatores.obrigatorio(r.role) }));
}));

// Celular perdido: o superadmin remove o 2FA; a pessoa ativa de novo depois de entrar.
router.post('/redefinir/:userId', requireRole('superadmin'), rota(async (req) => {
    const alvo = req.params.userId;
    const u = await db.dbGet(`SELECT id FROM usuarios WHERE id = ?`, [alvo]);
    if (!u) throw Object.assign(new Error('Usuário não encontrado.'), { status: 404 });
    await DoisFatores.limpar(db, alvo);
    await auditar(req, '2fa_redefinido', alvo);
    return { redefinido: true };
}));

module.exports = router;
