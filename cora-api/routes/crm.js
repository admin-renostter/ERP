/**
 * routes/crm.js — Clientes, Chamados e Comentarios para as telas do CRM.
 *
 * As telas de Clientes e Chamados (admin/, tech/) gravavam tudo so no
 * navegador (localStorage). Estas rotas guardam os mesmos dados no banco, nas
 * tabelas que o resto do sistema ja usa (clientes, chamados), para que um
 * chamado criado pelo tecnico apareca para o admin — e para o cliente no
 * portal, que le a mesma tabela chamados.
 *
 * Campos que so a tela usa (SLA, checklists, apontamentos de horas...) ficam
 * em dados_json. As colunas principais seguem os valores que o restante do
 * sistema espera (ex.: status 'Aberto', prioridade 'Média').
 *
 * Autor de comentarios e auditoria vem sempre do token (req.auditInfo), nunca
 * do corpo da requisicao.
 */
const express = require('express');
const crypto = require('crypto');
const { dbAll, dbGet, dbRun } = require('../database');
const { requireRole } = require('../middleware/authJWT');

const router = express.Router();

const ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const MAX_DADOS = 900 * 1024;          // por registro (cabe no limite de 1 MB do express.json; fotos chegam reduzidas)
const STATUS_OK = ['Aberto', 'Em Andamento', 'Aguardando Peça', 'Resolvido', 'Fechado', 'Cancelado', 'Reaberto', 'Em Garantia'];
const PRIORIDADE_OK = ['Baixa', 'Média', 'Alta', 'Crítica'];

const LER = requireRole('admin', 'superadmin', 'tech', 'financeiro');
const ESCREVER = requireRole('admin', 'superadmin', 'tech');
const ADMIN = requireRole('admin', 'superadmin');

function tenantOf(req) { return req.tenantId || (req.auditInfo && req.auditInfo.tenantId) || 'tnt_default'; }
function newId(prefix) { return prefix + '_' + crypto.randomBytes(6).toString('hex'); }
function str(v, max = 2000) {
    if (v === undefined || v === null) return null;
    const s = String(v);
    return s.length > max ? s.slice(0, max) : s;
}
function dadosJson(v) {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    if (s.length > MAX_DADOS) { const e = new Error('Dados muito grandes (limite 900 KB). Anexe fotos menores.'); e.status = 413; throw e; }
    return s;
}
function fail(res, e) {
    const msg = String(e && e.message || e);
    if (e && e.status) return res.status(e.status).json({ success: false, error: msg });
    if (/foreign key|violates|FOREIGN KEY/i.test(msg)) {
        return res.status(400).json({ success: false, error: 'Cliente ou técnico informado não existe no banco.' });
    }
    if (/duplicate key|UNIQUE constraint/i.test(msg)) {
        return res.status(409).json({ success: false, error: 'Já existe um registro com este identificador.' });
    }
    console.error('[crm]', msg);
    return res.status(500).json({ success: false, error: 'Erro ao acessar o banco.' });
}
async function audit(req, acao, entidade, entidadeId, detalhes) {
    try {
        await dbRun(
            `INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json) VALUES (?, ?, ?, ?, ?, ?)`,
            [req.auditInfo.userId, req.auditInfo.userName || '', acao, entidade, entidadeId, JSON.stringify(detalhes || {})]
        );
    } catch (e) { console.warn('[crm] auditoria falhou:', e.message); }
}

// ─────────────────────────── Equipe ───────────────────────────
// Lista de usuarios para atribuir chamados (sem senha nem dados sensiveis).
// ?todos=1 (tela de Usuarios): inclui inativos e o status do primeiro acesso.
async function listarUsuarios() {
    try {
        return await dbAll('SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password, excluido_em, excluido_por FROM usuarios');
    } catch (e0) { /* colunas da lixeira ainda nao existem */ }
    try {
        return await dbAll('SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password FROM usuarios');
    } catch (e) {
        // must_change_password ainda nao existe (ensureSchema nao rodou): lista sem ela
        return dbAll('SELECT id, name, nome, email, role, client_id, ativo, created_at FROM usuarios');
    }
}
function ativoDe(u) { return !(u.ativo === 0 || u.ativo === false || u.ativo === '0'); }
function usuarioPublico(u) {
    return {
        id: u.id,
        name: u.name || u.nome || u.email,
        email: u.email,
        role: u.role,
        clientId: u.client_id || null,
        ativo: ativoDe(u),
        createdAt: u.created_at || null,
        pendingFirstAccess: Number(u.must_change_password) === 1,
        excluidoEm: u.excluido_em || null,
    };
}
function excluidoDe(u) { return !!(u && u.excluido_em); }
// Linha de exclusão do usuário (null se não está na lixeira ou a coluna não existe)
async function infoExclusao(id) {
    try {
        const r = await dbGet('SELECT excluido_em, excluido_por FROM usuarios WHERE id = ?', [id]);
        return r && r.excluido_em ? r : null;
    } catch (e) { return null; }
}

router.get('/equipe', LER, async (req, res) => {
    try {
        const rows = await listarUsuarios();
        // ?excluidos=1 → lixeira (só Super Admin)
        if (req.query.excluidos === '1') {
            if (!req.auditInfo || req.auditInfo.role !== 'superadmin') {
                return res.status(403).json({ success: false, error: 'Só o Super Admin pode ver os usuários excluídos.' });
            }
            const nomes = {}; rows.forEach(u => { nomes[u.id] = u.name || u.nome || u.email; });
            const data = rows.filter(excluidoDe)
                .map(u => ({ ...usuarioPublico(u), excluidoPor: nomes[u.excluido_por] || u.excluido_por || null }))
                .sort((a, b) => String(b.excluidoEm).localeCompare(String(a.excluidoEm)));
            return res.json({ success: true, data });
        }
        const todos = req.query.todos === '1';
        const data = rows.filter(u => !excluidoDe(u) && (todos || ativoDe(u))).map(usuarioPublico);
        res.json({ success: true, data });
    } catch (e) { fail(res, e); }
});

// ─────────────── Usuarios (tela admin/users.html) ───────────────
// Todo usuario novo (ou resetado) recebe a senha inicial e e obrigado a
// troca-la no primeiro login (ver services/PasswordPolicy.js e /api/auth/set-password).
const PasswordPolicy = require('../services/PasswordPolicy');
const AccessInvite = require('../services/AccessInviteService');
const PAPEIS = new Set(['superadmin', 'admin', 'tech', 'financeiro', 'cliente', 'rh']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function papelDe(r) { return r === 'tecnico' ? 'tech' : r; }
function ehSuper(req) { return req.auditInfo && req.auditInfo.role === 'superadmin'; }

router.post('/equipe', ADMIN, async (req, res) => {
    try {
        const b = req.body || {};
        const name = str(b.name, 200) && str(b.name, 200).trim();
        const email = String(b.email || '').trim().toLowerCase();
        const role = papelDe(String(b.role || 'admin'));
        const id = b.id !== undefined ? String(b.id) : newId('usr');
        if (!ID_RE.test(id)) return res.status(400).json({ success: false, error: 'id inválido' });
        if (!name || !EMAIL_RE.test(email)) return res.status(400).json({ success: false, error: 'Informe nome e um e-mail válido.' });
        if (!PAPEIS.has(role)) return res.status(400).json({ success: false, error: 'Perfil inválido.' });
        if (role === 'superadmin' && !ehSuper(req)) return res.status(403).json({ success: false, error: 'Só um Super Admin pode criar outro Super Admin.' });

        const existe = await dbGet('SELECT id FROM usuarios WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1', [email, email]);
        if (existe) {
            const naLixeira = await infoExclusao(existe.id);
            return res.status(409).json({ success: false, error: naLixeira
                ? 'Este e-mail pertence a um usuário excluído. Restaure-o em "Usuários excluídos".'
                : 'Já existe um usuário com este e-mail.' });
        }

        const hash = await PasswordPolicy.hashPassword(PasswordPolicy.DEFAULT_PASSWORD);
        await dbRun(
            `INSERT INTO usuarios (id, nome, name, username, email, password, role, client_id, ativo, must_change_password, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [id, name, name, email, email, hash, role, str(b.clientId, 64)]
        );
        try {
            await dbRun(
                `INSERT INTO tenant_users (id, tenant_id, usuario_id, role, ativo, convidado_por, convidado_em, aceito_em)
                 VALUES (?, ?, ?, ?, 1, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`,
                ['tu_' + id, tenantOf(req), id, role === 'admin' || role === 'superadmin' ? 'owner' : 'user', req.auditInfo.userId || null]
            );
        } catch (e) { console.warn('[crm] vinculo tenant_users falhou:', e.message); }

        const u = await dbGet('SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password, password FROM usuarios WHERE id = ?', [id]);
        // E-mail "acesso liberado" com link de uso único para o usuário criar a senha
        const convite = await AccessInvite.enviarConvite(u, 'novo');
        await audit(req, 'USUARIO_CRIADO', 'usuarios', id, { email, role, conviteEmail: convite.mode });
        res.status(201).json({ success: true, data: { ...usuarioPublico(u), conviteEmail: convite.mode }, senhaInicial: PasswordPolicy.DEFAULT_PASSWORD });
    } catch (e) { fail(res, e); }
});

router.patch('/equipe/:id', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const alvo = await dbGet('SELECT id, role FROM usuarios WHERE id = ?', [id]);
        if (!alvo) return res.status(404).json({ success: false, error: 'Usuário não encontrado.' });
        if (await infoExclusao(id)) return res.status(409).json({ success: false, error: 'Usuário excluído. Restaure-o antes de alterar.' });
        if (alvo.role === 'superadmin' && !ehSuper(req)) return res.status(403).json({ success: false, error: 'Só um Super Admin pode alterar um Super Admin.' });

        const b = req.body || {};
        const sets = []; const vals = [];
        if (b.name !== undefined) { const n = String(b.name).trim().slice(0, 200); if (!n) return res.status(400).json({ success: false, error: 'Nome obrigatório.' }); sets.push('name = ?', 'nome = ?'); vals.push(n, n); }
        if (b.email !== undefined) {
            const em = String(b.email).trim().toLowerCase();
            if (!EMAIL_RE.test(em)) return res.status(400).json({ success: false, error: 'E-mail inválido.' });
            const outro = await dbGet('SELECT id FROM usuarios WHERE LOWER(email) = ? AND id <> ? LIMIT 1', [em, id]);
            if (outro) return res.status(409).json({ success: false, error: 'E-mail já em uso.' });
            sets.push('email = ?', 'username = ?'); vals.push(em, em);
        }
        if (b.role !== undefined) {
            const r = papelDe(String(b.role));
            if (!PAPEIS.has(r)) return res.status(400).json({ success: false, error: 'Perfil inválido.' });
            if (r === 'superadmin' && !ehSuper(req)) return res.status(403).json({ success: false, error: 'Só um Super Admin pode conceder Super Admin.' });
            sets.push('role = ?'); vals.push(r);
        }
        if (b.ativo !== undefined) {
            if (id === req.auditInfo.userId && !b.ativo) return res.status(400).json({ success: false, error: 'Você não pode desativar a própria conta.' });
            sets.push('ativo = ?'); vals.push(b.ativo ? 1 : 0);
        }
        if (b.clientId !== undefined) { sets.push('client_id = ?'); vals.push(str(b.clientId, 64)); }
        if (!sets.length) return res.json({ success: true });
        sets.push('updated_at = CURRENT_TIMESTAMP');
        await dbRun(`UPDATE usuarios SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
        await audit(req, 'USUARIO_ALTERADO', 'usuarios', id, { campos: Object.keys(b).filter(k => k !== 'password') });
        res.json({ success: true });
    } catch (e) { fail(res, e); }
});

// Reseta para a senha inicial e obriga a troca no proximo login.
router.post('/equipe/:id/reset-senha', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const alvo = await dbGet('SELECT id, role, password, name, nome, email FROM usuarios WHERE id = ?', [id]);
        if (!alvo) return res.status(404).json({ success: false, error: 'Usuário não encontrado.' });
        if (await infoExclusao(id)) return res.status(409).json({ success: false, error: 'Usuário excluído. Use "Restaurar" em Usuários excluídos.' });
        if (alvo.role === 'superadmin' && !ehSuper(req)) return res.status(403).json({ success: false, error: 'Só um Super Admin pode resetar a senha de um Super Admin.' });
        if (id === req.auditInfo.userId) return res.status(400).json({ success: false, error: 'Para trocar a sua própria senha, use o seu perfil.' });

        await PasswordPolicy.recordHistory(id, alvo.password);
        const hash = await PasswordPolicy.hashPassword(PasswordPolicy.DEFAULT_PASSWORD);
        await dbRun('UPDATE usuarios SET password = ?, must_change_password = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [hash, id]);
        const convite = await AccessInvite.enviarConvite({ ...alvo, password: hash }, 'reset');
        await audit(req, 'USUARIO_SENHA_RESETADA', 'usuarios', id, { conviteEmail: convite.mode });
        res.json({ success: true, senhaInicial: PasswordPolicy.DEFAULT_PASSWORD, conviteEmail: convite.mode });
    } catch (e) { fail(res, e); }
});

// ───────── Exclusão de usuários (lixeira) — SÓ Super Admin ─────────
// DELETE /equipe/:id            → move para "Usuários excluídos" (reversível)
// POST   /equipe/:id/restaurar  → volta a ser ativo, com nova senha inicial + e-mail de acesso
// DELETE /equipe/:id/definitivo → apaga de vez (só quem já está na lixeira)
// Regras: não exclui a própria conta nem o último Super Admin; a exclusão derruba as sessões.
const SUPER = requireRole('superadmin');

async function revogarSessoes(id, motivo, por) {
    try { await require('../services/JWTBlacklistService').revokeAllForUser(id, motivo, por); }
    catch (e) { console.warn('[crm] revogar sessões falhou:', e.message); }
}
async function validarExclusao(req, res) {
    const id = req.params.id;
    if (id === req.auditInfo.userId) { res.status(400).json({ success: false, error: 'Você não pode excluir a própria conta.' }); return null; }
    const alvo = await dbGet('SELECT id, name, nome, email, role, password FROM usuarios WHERE id = ?', [id]);
    if (!alvo) { res.status(404).json({ success: false, error: 'Usuário não encontrado.' }); return null; }
    if (alvo.role === 'superadmin') {
        const r = await dbGet("SELECT COUNT(*) AS n FROM usuarios WHERE role = 'superadmin' AND ativo = 1 AND id <> ?", [id]);
        if (!r || Number(r.n) < 1) { res.status(400).json({ success: false, error: 'Não é possível excluir o último Super Admin.' }); return null; }
    }
    return alvo;
}

router.delete('/equipe/:id', SUPER, async (req, res) => {
    try {
        const alvo = await validarExclusao(req, res); if (!alvo) return;
        if (await infoExclusao(alvo.id)) return res.status(409).json({ success: false, error: 'Este usuário já está em "Usuários excluídos".' });
        await dbRun('UPDATE usuarios SET ativo = 0, excluido_em = CURRENT_TIMESTAMP, excluido_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [req.auditInfo.userId || null, alvo.id]);
        await revogarSessoes(alvo.id, 'user_deleted', req.auditInfo.userId);
        await audit(req, 'USUARIO_EXCLUIDO', 'usuarios', alvo.id, { email: alvo.email, nome: alvo.name || alvo.nome, role: alvo.role });
        res.json({ success: true, lixeira: true });
    } catch (e) { fail(res, e); }
});

router.post('/equipe/:id/restaurar', SUPER, async (req, res) => {
    try {
        const id = req.params.id;
        const alvo = await dbGet('SELECT id, name, nome, email, role, password FROM usuarios WHERE id = ?', [id]);
        if (!alvo) return res.status(404).json({ success: false, error: 'Usuário não encontrado.' });
        if (!(await infoExclusao(id))) return res.status(409).json({ success: false, error: 'Este usuário não está em "Usuários excluídos".' });
        // Por segurança volta com a senha inicial e troca obrigatória (a senha antiga não vale mais)
        await PasswordPolicy.recordHistory(id, alvo.password);
        const hash = await PasswordPolicy.hashPassword(PasswordPolicy.DEFAULT_PASSWORD);
        await dbRun(`UPDATE usuarios SET ativo = 1, excluido_em = NULL, excluido_por = NULL, password = ?, must_change_password = 1,
                     updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [hash, id]);
        const convite = await AccessInvite.enviarConvite({ ...alvo, password: hash }, 'restaurado');
        await audit(req, 'USUARIO_RESTAURADO', 'usuarios', id, { email: alvo.email, conviteEmail: convite.mode });
        const u = await dbGet('SELECT id, name, nome, email, role, client_id, ativo, created_at, must_change_password FROM usuarios WHERE id = ?', [id]);
        res.json({ success: true, data: usuarioPublico(u), conviteEmail: convite.mode });
    } catch (e) { fail(res, e); }
});

router.delete('/equipe/:id/definitivo', SUPER, async (req, res) => {
    try {
        const alvo = await validarExclusao(req, res); if (!alvo) return;
        if (!(await infoExclusao(alvo.id))) return res.status(409).json({ success: false, error: 'Mova o usuário para "Usuários excluídos" antes de apagar de vez.' });
        await revogarSessoes(alvo.id, 'user_purged', req.auditInfo.userId);
        for (const sql of ['DELETE FROM password_history WHERE usuario_id = ?', 'DELETE FROM tenant_users WHERE usuario_id = ?']) {
            try { await dbRun(sql, [alvo.id]); } catch (e) { /* tabela pode não existir */ }
        }
        await dbRun('DELETE FROM usuarios WHERE id = ?', [alvo.id]);
        await audit(req, 'USUARIO_EXCLUIDO_DEFINITIVO', 'usuarios', alvo.id, { email: alvo.email, nome: alvo.name || alvo.nome, role: alvo.role });
        res.json({ success: true });
    } catch (e) {
        if (e && e.code === '23503') {
            return res.status(409).json({ success: false, error: 'Este usuário tem registros vinculados e não pode ser apagado de vez. Ele pode continuar em "Usuários excluídos".' });
        }
        fail(res, e);
    }
});

// ─────────────────────────── Clientes ───────────────────────────
router.get('/clientes', LER, async (req, res) => {
    try {
        const rows = await dbAll('SELECT * FROM clientes WHERE tenant_id = ? ORDER BY nome ASC LIMIT 5000', [tenantOf(req)]);
        res.json({ success: true, data: rows });
    } catch (e) { fail(res, e); }
});

function clienteCampos(b) {
    return {
        nome: str(b.nome, 200),
        fantasia: str(b.fantasia, 200),
        email: str(b.email, 200),
        telefone: str(b.telefone, 50),
        celular: str(b.celular, 50),
        cnpj_cpf: str(b.cnpj_cpf, 30),
        status: str(b.status, 30),
        endereco: str(b.endereco, 300),
        cidade: str(b.cidade, 100),
        estado: str(b.estado, 30),
        cep: str(b.cep, 20),
        dados_json: dadosJson(b.dados),
    };
}

router.post('/clientes', ADMIN, async (req, res) => {
    try {
        const b = req.body || {};
        const id = b.id !== undefined ? String(b.id) : newId('cli');
        if (!ID_RE.test(id)) return res.status(400).json({ success: false, error: 'id inválido' });
        const c = clienteCampos(b);
        if (!c.nome) return res.status(400).json({ success: false, error: 'nome é obrigatório' });
        await dbRun(
            `INSERT INTO clientes (id, nome, fantasia, email, telefone, celular, cnpj, cnpj_cpf, status,
                                   endereco, cidade, estado, cep, dados_json, tenant_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, c.nome, c.fantasia, c.email, c.telefone, c.celular, c.cnpj_cpf, c.cnpj_cpf, c.status || 'ativo',
             c.endereco, c.cidade, c.estado, c.cep, c.dados_json || null, tenantOf(req)]
        );
        await audit(req, 'criar_cliente', 'cliente', id, { nome: c.nome });
        res.status(201).json({ success: true, data: await dbGet('SELECT * FROM clientes WHERE id = ?', [id]) });
    } catch (e) { fail(res, e); }
});

router.patch('/clientes/:id', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const atual = await dbGet('SELECT id FROM clientes WHERE id = ? AND tenant_id = ?', [id, tenantOf(req)]);
        if (!atual) return res.status(404).json({ success: false, error: 'Cliente não encontrado' });
        const c = clienteCampos(req.body || {});
        const sets = [], params = [];
        for (const [k, v] of Object.entries(c)) {
            if (v === undefined || (k === 'nome' && !v)) continue;
            if (req.body[k === 'dados_json' ? 'dados' : k] === undefined) continue;
            sets.push(`${k} = ?`); params.push(v);
            if (k === 'cnpj_cpf') { sets.push('cnpj = ?'); params.push(v); }
        }
        if (!sets.length) return res.status(400).json({ success: false, error: 'Nada para atualizar' });
        sets.push('updated_at = CURRENT_TIMESTAMP');
        await dbRun(`UPDATE clientes SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
        res.json({ success: true, data: await dbGet('SELECT * FROM clientes WHERE id = ?', [id]) });
    } catch (e) { fail(res, e); }
});

// Exclusao "suave": o cliente sai das listas mas o historico (chamados,
// faturas, garantias ligados a ele) continua no banco.
router.delete('/clientes/:id', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const atual = await dbGet('SELECT id, nome FROM clientes WHERE id = ? AND tenant_id = ?', [id, tenantOf(req)]);
        if (!atual) return res.status(404).json({ success: false, error: 'Cliente não encontrado' });
        await dbRun(`UPDATE clientes SET status = 'excluido', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [id]);
        await audit(req, 'excluir_cliente', 'cliente', id, { nome: atual.nome });
        res.json({ success: true });
    } catch (e) { fail(res, e); }
});

// ─────────────────────────── Chamados ───────────────────────────
router.get('/chamados', LER, async (req, res) => {
    try {
        const rows = await dbAll(
            `SELECT * FROM chamados WHERE tenant_id = ? AND COALESCE(deleted, 0) = 0 ORDER BY data_abertura DESC LIMIT 2000`,
            [tenantOf(req)]
        );
        res.json({ success: true, data: rows });
    } catch (e) { fail(res, e); }
});

function chamadoCampos(b) {
    const c = {
        numero: str(b.numero, 30),
        cliente_id: b.cliente_id === undefined ? undefined : str(b.cliente_id, 64),
        tecnico_id: b.tecnico_id === undefined ? undefined : (b.tecnico_id ? str(b.tecnico_id, 64) : null),
        titulo: str(b.titulo, 300),
        descricao: str(b.descricao, 20000),
        categoria: str(b.categoria, 100),
        prioridade: str(b.prioridade, 30),
        status: str(b.status, 40),
        dados_json: dadosJson(b.dados),
    };
    if (c.prioridade && !PRIORIDADE_OK.includes(c.prioridade)) { const e = new Error('prioridade inválida'); e.status = 400; throw e; }
    if (c.status && !STATUS_OK.includes(c.status)) { const e = new Error('status inválido'); e.status = 400; throw e; }
    return c;
}

async function diasGarantia() {
    try {
        const r = await dbGet(`SELECT valor FROM configuracoes_garantia WHERE nome = 'dias_padrao_garantia'`);
        return parseInt(r && r.valor, 10) || 90;
    } catch (_) { return 90; }
}

router.post('/chamados', ESCREVER, async (req, res) => {
    try {
        const b = req.body || {};
        const id = b.id !== undefined ? String(b.id) : newId('ch');
        if (!ID_RE.test(id)) return res.status(400).json({ success: false, error: 'id inválido' });
        const c = chamadoCampos(b);
        if (!c.cliente_id || !c.titulo) return res.status(400).json({ success: false, error: 'cliente e título são obrigatórios' });
        await dbRun(
            `INSERT INTO chamados (id, numero, cliente_id, tecnico_id, titulo, descricao, categoria, prioridade, status, dados_json, tenant_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, c.numero, c.cliente_id, c.tecnico_id || null, c.titulo, c.descricao || '',
             c.categoria || 'Manutenção Corretiva', c.prioridade || 'Média', c.status || 'Aberto', c.dados_json || null, tenantOf(req)]
        );
        await audit(req, 'criar_chamado', 'chamado', id, { titulo: c.titulo, clienteId: c.cliente_id });
        res.status(201).json({ success: true, data: await dbGet('SELECT * FROM chamados WHERE id = ?', [id]) });
    } catch (e) { fail(res, e); }
});

router.patch('/chamados/:id', ESCREVER, async (req, res) => {
    try {
        const id = req.params.id;
        const atual = await dbGet('SELECT * FROM chamados WHERE id = ? AND tenant_id = ?', [id, tenantOf(req)]);
        if (!atual) return res.status(404).json({ success: false, error: 'Chamado não encontrado' });
        const b = req.body || {};
        const c = chamadoCampos(b);
        const sets = [], params = [];
        for (const [k, v] of Object.entries(c)) {
            if (v === undefined) continue;
            if (b[k === 'dados_json' ? 'dados' : k] === undefined) continue;
            if ((k === 'titulo' || k === 'cliente_id') && !v) continue;
            sets.push(`${k} = ?`); params.push(v);
        }
        // Resolvido pela primeira vez: comeca a garantia (mesma regra do ChamadoManager)
        if (c.status === 'Resolvido' && atual.status !== 'Resolvido' && !atual.data_conclusao) {
            const dias = await diasGarantia();
            const agora = new Date();
            const fim = new Date(agora.getTime() + dias * 86400000);
            sets.push('data_conclusao = ?', 'data_garantia_fim = ?', 'dias_garantia = ?');
            params.push(agora.toISOString(), fim.toISOString(), dias);
        }
        if (!sets.length) return res.status(400).json({ success: false, error: 'Nada para atualizar' });
        sets.push('updated_at = CURRENT_TIMESTAMP');
        await dbRun(`UPDATE chamados SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
        if (c.status && c.status !== atual.status) await audit(req, 'status_chamado', 'chamado', id, { de: atual.status, para: c.status });
        res.json({ success: true, data: await dbGet('SELECT * FROM chamados WHERE id = ?', [id]) });
    } catch (e) { fail(res, e); }
});

// Exclusao "suave" (deleted = 1), a mesma marca que o app mobile ja respeita.
router.delete('/chamados/:id', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const atual = await dbGet('SELECT id, titulo FROM chamados WHERE id = ? AND tenant_id = ?', [id, tenantOf(req)]);
        if (!atual) return res.status(404).json({ success: false, error: 'Chamado não encontrado' });
        await dbRun('UPDATE chamados SET deleted = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
        await audit(req, 'excluir_chamado', 'chamado', id, { titulo: atual.titulo });
        res.json({ success: true });
    } catch (e) { fail(res, e); }
});

// ─────────────────────────── Comentarios ───────────────────────────
router.get('/comentarios', LER, async (req, res) => {
    try {
        const rows = await dbAll(
            'SELECT * FROM chamado_comentarios WHERE tenant_id = ? ORDER BY created_at ASC LIMIT 10000', [tenantOf(req)]
        );
        res.json({ success: true, data: rows });
    } catch (e) { fail(res, e); }
});

router.post('/chamados/:id/comentarios', ESCREVER, async (req, res) => {
    try {
        const chamadoId = req.params.id;
        const ch = await dbGet('SELECT id FROM chamados WHERE id = ? AND tenant_id = ?', [chamadoId, tenantOf(req)]);
        if (!ch) return res.status(404).json({ success: false, error: 'Chamado não encontrado' });
        const b = req.body || {};
        const id = b.id !== undefined ? String(b.id) : newId('cm');
        if (!ID_RE.test(id)) return res.status(400).json({ success: false, error: 'id inválido' });
        const texto = str(b.texto, 20000);
        await dbRun(
            `INSERT INTO chamado_comentarios (id, chamado_id, autor_id, autor_nome, autor_papel, texto, interno, dados_json, tenant_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, chamadoId, req.auditInfo.userId, req.auditInfo.userName || '', req.auditInfo.role || '',
             texto || '', b.interno ? 1 : 0, dadosJson(b.dados) || null, tenantOf(req)]
        );
        res.status(201).json({ success: true, data: await dbGet('SELECT * FROM chamado_comentarios WHERE id = ?', [id]) });
    } catch (e) { fail(res, e); }
});

module.exports = router;
