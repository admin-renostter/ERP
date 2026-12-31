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
const db = require('../db/provedor');
const { dbRun } = db;
const { requireRole } = require('../middleware/authJWT');
const Auditoria = require('../services/auditoria');
const Ciclo = require('../services/chamados/ciclo');
const ClientesDados = require('../services/clientes/clientesDados');
const ComentariosDados = require('../services/chamados/comentariosDados');
const ChamadosDados = require('../services/chamados/chamadosDados');
const UsuariosDados = require('../services/usuarios/usuariosDados');
const UsuarioCliente = require('../services/usuarios/usuarioCliente');
const UsuarioPortal = require('../services/usuarios/usuarioPortal');

const router = express.Router();

const ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const MAX_DADOS = 900 * 1024;          // por registro (cabe no limite de 1 MB do express.json; fotos chegam reduzidas)
const STATUS_OK = ['Aberto', 'Em Andamento', 'Aguardando Peça', 'Resolvido', 'Fechado', 'Cancelado', 'Reaberto', 'Em Garantia'];
const PRIORIDADE_OK = ['Baixa', 'Média', 'Alta', 'Crítica'];

const LER = requireRole('admin', 'superadmin', 'tech', 'financeiro');
const ESCREVER = requireRole('admin', 'superadmin', 'tech');
const ADMIN = requireRole('admin', 'superadmin');

function tenantOf(req) { return req.tenantId || (req.auditInfo && req.auditInfo.tenantId) || 'tnt_default'; }
/** Quem esta agindo, no formato que os servicos de chamado esperam. */
function ctxDe(req) {
    const u = req.auditInfo || {};
    return { tenantId: tenantOf(req), usuarioId: u.userId, nome: u.userName, papel: u.role };
}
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
    if (e && e.status) {
        const corpo = { success: false, error: msg };
        if (e.code && typeof e.code === 'string') corpo.code = e.code;
        if (e.statusAtual) corpo.statusAtual = e.statusAtual;
        return res.status(e.status).json(corpo);
    }
    // Duplicidade primeiro: a mensagem do Postgres ("duplicate key value violates unique constraint")
    // tambem contem "violates" e antes caia no ramo da chave estrangeira. O codigo SQLSTATE
    // (23505 = unique_violation, 23503 = foreign_key_violation) e a fonte mais confiavel.
    if ((e && e.code === '23505') || /duplicate key|UNIQUE constraint/i.test(msg)) {
        return res.status(409).json({ success: false, error: 'Já existe um registro com este identificador.' });
    }
    if ((e && e.code === '23503') || /foreign key|violates|FOREIGN KEY/i.test(msg)) {
        return res.status(400).json({ success: false, error: 'Cliente ou técnico informado não existe no banco.' });
    }
    console.error('[crm]', msg);
    return res.status(500).json({ success: false, error: 'Erro ao acessar o banco.' });
}
async function audit(req, acao, entidade, entidadeId, detalhes) {
    await Auditoria.registrar({ dbRun }, {
        usuarioId: req.auditInfo.userId,
        usuarioNome: req.auditInfo.userName || '',
        acao,
        entidade,
        entidadeId,
        detalhes: detalhes || {},
    });
}

// ─────────────────────────── Equipe ───────────────────────────
// Lista de usuarios para atribuir chamados (sem senha nem dados sensiveis) vem de UsuariosDados.listar.
// ?todos=1 (tela de Usuarios): inclui inativos e o status do primeiro acesso.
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
router.get('/equipe', LER, async (req, res) => {
    try {
        const rows = await UsuariosDados.listar(db);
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
const UsuarioService = require('../services/UsuarioService');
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

        const tenantId = tenantOf(req);
        const criadoPor = req.auditInfo.userId || null;
        // Perfil Cliente sem cliente escolhido: a tela manda o formulario do cliente junto e os dois nascem ligados.
        if (b.cliente !== undefined && b.clientId) return res.status(400).json({ success: false, error: 'Escolha um cliente existente ou cadastre um novo, não os dois.' });
        const { usuario: u, conviteEmail, cliente } = b.cliente !== undefined
            ? await UsuarioCliente.criarComCliente(db, {
                usuario: { name, email, role, id }, cliente: b.cliente, tenantId, criadoPor,
                criarUsuario: UsuarioService.criarComConvite, novoId: () => newId('cli'),
            })
            : await UsuarioService.criarComConvite({ name, email, role, id, tenantId, criadoPor, clientId: str(b.clientId, 64) });
        const convite = { mode: conviteEmail };
        // Perfil Cliente: o portal tem cadastro proprio, entao o acesso nasce junto (com link por e-mail para criar a senha).
        const portal = await UsuarioPortal.garantirParaUsuario(db, { usuario: u, clienteId: u.client_id || (cliente && cliente.id) })
            .catch((e) => { console.error('[crm] acesso ao portal', e && e.message); return { portal: 'falhou' }; });
        const dePortal = portal.portal !== 'nao_se_aplica' ? { portal: portal.portal, portalEmailEnviado: !!portal.emailEnviado } : {};
        await audit(req, 'USUARIO_CRIADO', 'usuarios', id, { email, role, conviteEmail: convite.mode, ...dePortal, ...(cliente ? { clienteCriado: cliente.id } : {}) });
        if (cliente) await audit(req, 'criar_cliente', 'cliente', cliente.id, { nome: cliente.nome, viaUsuario: id });
        res.status(201).json({ success: true, data: { ...usuarioPublico(u), conviteEmail: convite.mode, ...dePortal, ...(cliente ? { cliente } : {}) }, senhaInicial: PasswordPolicy.DEFAULT_PASSWORD });
    } catch (e) { fail(res, e); }
});

router.patch('/equipe/:id', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const alvo = await UsuariosDados.resumo(db, id);
        if (!alvo) return res.status(404).json({ success: false, error: 'Usuário não encontrado.' });
        if (await UsuariosDados.infoExclusao(db, id)) return res.status(409).json({ success: false, error: 'Usuário excluído. Restaure-o antes de alterar.' });
        if (alvo.role === 'superadmin' && !ehSuper(req)) return res.status(403).json({ success: false, error: 'Só um Super Admin pode alterar um Super Admin.' });

        const b = req.body || {};
        const alteracoes = {};
        if (b.name !== undefined) { const n = String(b.name).trim().slice(0, 200); if (!n) return res.status(400).json({ success: false, error: 'Nome obrigatório.' }); alteracoes.name = n; alteracoes.nome = n; }
        if (b.email !== undefined) {
            const em = String(b.email).trim().toLowerCase();
            if (!EMAIL_RE.test(em)) return res.status(400).json({ success: false, error: 'E-mail inválido.' });
            const outro = await UsuariosDados.emailEmUso(db, em, id);
            if (outro) return res.status(409).json({ success: false, error: 'E-mail já em uso.' });
            alteracoes.email = em; alteracoes.username = em;
        }
        if (b.role !== undefined) {
            const r = papelDe(String(b.role));
            if (!PAPEIS.has(r)) return res.status(400).json({ success: false, error: 'Perfil inválido.' });
            if (r === 'superadmin' && !ehSuper(req)) return res.status(403).json({ success: false, error: 'Só um Super Admin pode conceder Super Admin.' });
            alteracoes.role = r;
        }
        if (b.ativo !== undefined) {
            if (id === req.auditInfo.userId && !b.ativo) return res.status(400).json({ success: false, error: 'Você não pode desativar a própria conta.' });
            alteracoes.ativo = b.ativo ? 1 : 0;
        }
        if (b.clientId !== undefined) { alteracoes.client_id = str(b.clientId, 64); }
        const antes = await UsuarioCliente.fotoDoUsuario(db, id);
        if (!(await UsuariosDados.atualizar(db, id, alteracoes))) return res.json({ success: true });
        await audit(req, 'USUARIO_ALTERADO', 'usuarios', id, { campos: Object.keys(b).filter(k => k !== 'password') });
        // Usuario com perfil Cliente: e-mail e nome acompanham o cadastro do cliente ligado a ele.
        const sinc = await UsuarioCliente.sincronizarDoUsuario(db, tenantOf(req), antes, alteracoes);
        if (sinc) await audit(req, 'cliente_sincronizado', 'cliente', sinc.clienteId, { sentido: sinc.sentido, usuarioId: sinc.usuarioId, campos: sinc.campos });
        res.json({ success: true });
    } catch (e) { fail(res, e); }
});

// Reseta para a senha inicial e obriga a troca no proximo login.
router.post('/equipe/:id/reset-senha', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const alvo = await UsuariosDados.paraReset(db, id);
        if (!alvo) return res.status(404).json({ success: false, error: 'Usuário não encontrado.' });
        if (await UsuariosDados.infoExclusao(db, id)) return res.status(409).json({ success: false, error: 'Usuário excluído. Use "Restaurar" em Usuários excluídos.' });
        if (alvo.role === 'superadmin' && !ehSuper(req)) return res.status(403).json({ success: false, error: 'Só um Super Admin pode resetar a senha de um Super Admin.' });
        if (id === req.auditInfo.userId) return res.status(400).json({ success: false, error: 'Para trocar a sua própria senha, use o seu perfil.' });

        await PasswordPolicy.recordHistory(id, alvo.password);
        const hash = await PasswordPolicy.hashPassword(PasswordPolicy.DEFAULT_PASSWORD);
        await UsuariosDados.definirSenhaInicial(db, id, hash);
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
    const alvo = await UsuariosDados.paraExclusao(db, id);
    if (!alvo) { res.status(404).json({ success: false, error: 'Usuário não encontrado.' }); return null; }
    if (alvo.role === 'superadmin') {
        if ((await UsuariosDados.outrosSuperAdminsAtivos(db, id)) < 1) { res.status(400).json({ success: false, error: 'Não é possível excluir o último Super Admin.' }); return null; }
    }
    return alvo;
}

router.delete('/equipe/:id', SUPER, async (req, res) => {
    try {
        const alvo = await validarExclusao(req, res); if (!alvo) return;
        if (await UsuariosDados.infoExclusao(db, alvo.id)) return res.status(409).json({ success: false, error: 'Este usuário já está em "Usuários excluídos".' });
        await UsuariosDados.moverParaLixeira(db, alvo.id, req.auditInfo.userId);
        await revogarSessoes(alvo.id, 'user_deleted', req.auditInfo.userId);
        await audit(req, 'USUARIO_EXCLUIDO', 'usuarios', alvo.id, { email: alvo.email, nome: alvo.name || alvo.nome, role: alvo.role });
        res.json({ success: true, lixeira: true });
    } catch (e) { fail(res, e); }
});

router.post('/equipe/:id/restaurar', SUPER, async (req, res) => {
    try {
        const id = req.params.id;
        const alvo = await UsuariosDados.paraExclusao(db, id);
        if (!alvo) return res.status(404).json({ success: false, error: 'Usuário não encontrado.' });
        if (!(await UsuariosDados.infoExclusao(db, id))) return res.status(409).json({ success: false, error: 'Este usuário não está em "Usuários excluídos".' });
        // Por segurança volta com a senha inicial e troca obrigatória (a senha antiga não vale mais)
        await PasswordPolicy.recordHistory(id, alvo.password);
        const hash = await PasswordPolicy.hashPassword(PasswordPolicy.DEFAULT_PASSWORD);
        await UsuariosDados.restaurar(db, id, hash);
        const convite = await AccessInvite.enviarConvite({ ...alvo, password: hash }, 'restaurado');
        await audit(req, 'USUARIO_RESTAURADO', 'usuarios', id, { email: alvo.email, conviteEmail: convite.mode });
        const u = await UsuariosDados.publicoPorId(db, id);
        res.json({ success: true, data: usuarioPublico(u), conviteEmail: convite.mode });
    } catch (e) { fail(res, e); }
});

router.delete('/equipe/:id/definitivo', SUPER, async (req, res) => {
    try {
        const alvo = await validarExclusao(req, res); if (!alvo) return;
        if (!(await UsuariosDados.infoExclusao(db, alvo.id))) return res.status(409).json({ success: false, error: 'Mova o usuário para "Usuários excluídos" antes de apagar de vez.' });
        await revogarSessoes(alvo.id, 'user_purged', req.auditInfo.userId);
        await UsuariosDados.apagarDefinitivo(db, alvo.id);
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
        const rows = await ClientesDados.listar(db, tenantOf(req));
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
        await ClientesDados.inserir(db, { id, c, tenantId: tenantOf(req) });
        await audit(req, 'criar_cliente', 'cliente', id, { nome: c.nome });
        res.status(201).json({ success: true, data: await ClientesDados.buscar(db, id) });
    } catch (e) { fail(res, e); }
});

router.patch('/clientes/:id', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const atual = await ClientesDados.existeNoTenant(db, id, tenantOf(req));
        if (!atual) return res.status(404).json({ success: false, error: 'Cliente não encontrado' });
        const c = clienteCampos(req.body || {});
        const alteracoes = {};
        for (const [k, v] of Object.entries(c)) {
            if (v === undefined || (k === 'nome' && !v)) continue;
            if (req.body[k === 'dados_json' ? 'dados' : k] === undefined) continue;
            alteracoes[k] = v;
        }
        // Cliente com usuario ligado: e-mail e responsavel acompanham o usuario (recusa antes de gravar se o e-mail for de outro usuario).
        const plano = await UsuarioCliente.planejarDoCliente(db, tenantOf(req), id, req.body || {});
        if (!(await ClientesDados.atualizar(db, id, alteracoes))) return res.status(400).json({ success: false, error: 'Nada para atualizar' });
        const sinc = await UsuarioCliente.aplicarDoCliente(db, plano);
        if (sinc) await audit(req, 'usuario_sincronizado', 'usuarios', sinc.usuarioId, { sentido: sinc.sentido, clienteId: sinc.clienteId, campos: sinc.campos });
        res.json({ success: true, data: await ClientesDados.buscar(db, id) });
    } catch (e) { fail(res, e); }
});

// Exclusao "suave": o cliente sai das listas mas o historico (chamados,
// faturas, garantias ligados a ele) continua no banco.
router.delete('/clientes/:id', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const atual = await ClientesDados.resumoNoTenant(db, id, tenantOf(req));
        if (!atual) return res.status(404).json({ success: false, error: 'Cliente não encontrado' });
        await ClientesDados.marcarExcluido(db, id);
        await audit(req, 'excluir_cliente', 'cliente', id, { nome: atual.nome });
        res.json({ success: true });
    } catch (e) { fail(res, e); }
});

// ─────────────────────────── Chamados ───────────────────────────
router.get('/chamados', LER, async (req, res) => {
    try {
        const rows = await ChamadosDados.listarDoTenant(db, tenantOf(req));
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

const Push = require('../services/PushService');
/** Aviso no navegador ao técnico; nunca atrasa nem derruba a resposta. */
function avisarTecnico(tecnicoId, ch, titulo) {
    if (!tecnicoId) return;
    Push.avisarSemErro(db, tecnicoId, {
        titulo, texto: [ch.numero, ch.titulo].filter(Boolean).join(' · ').slice(0, 160), url: 'tech/tickets.html', tag: 'chamado-' + (ch.id || ''),
    });
}

router.post('/chamados', ESCREVER, async (req, res) => {
    try {
        const b = req.body || {};
        const id = b.id !== undefined ? String(b.id) : newId('ch');
        if (!ID_RE.test(id)) return res.status(400).json({ success: false, error: 'id inválido' });
        const c = chamadoCampos(b);
        if (!c.cliente_id || !c.titulo) return res.status(400).json({ success: false, error: 'cliente e título são obrigatórios' });
        await ChamadosDados.inserir(db, { id, c, tenantId: tenantOf(req) });
        await audit(req, 'criar_chamado', 'chamado', id, { titulo: c.titulo, clienteId: c.cliente_id });
        avisarTecnico(c.tecnico_id, { id, numero: c.numero, titulo: c.titulo }, 'Novo chamado para você');
        res.status(201).json({ success: true, data: await ChamadosDados.buscar(db, id) });
    } catch (e) { fail(res, e); }
});

router.patch('/chamados/:id', ESCREVER, async (req, res) => {
    try {
        const id = req.params.id;
        const atual = await ChamadosDados.doTenant(db, id, tenantOf(req));
        if (!atual) return res.status(404).json({ success: false, error: 'Chamado não encontrado' });
        const b = req.body || {};
        const c = chamadoCampos(b);
        const alteracoes = {};
        for (const [k, v] of Object.entries(c)) {
            if (v === undefined) continue;
            if (b[k === 'dados_json' ? 'dados' : k] === undefined) continue;
            if ((k === 'titulo' || k === 'cliente_id') && !v) continue;
            alteracoes[k] = v;
        }
        // O status nunca e gravado direto por aqui: passa pela regra unica do ciclo (services/chamados/ciclo.js), a mesma
        // da API nova e do app: tabela de transicoes, data prevista da peca, garantia na primeira resolucao, espera por
        // peca, auditoria e o fato chamado.resolvido. Vem ANTES dos outros campos: se a troca for recusada, nada e salvo.
        delete alteracoes.status;
        const mudouStatus = !!c.status && c.status !== atual.status;
        if (mudouStatus) {
            await Ciclo.mudarStatus(db, ctxDe(req), {
                id, para: c.status, statusVisto: b.statusVisto, retornoPrevisto: b.retornoPrevisto, peca: b.peca,
                motivoEspera: b.motivoEspera, origem: 'tela',
            });
        }
        if (Object.keys(alteracoes).length) {
            if (!(await ChamadosDados.atualizar(db, id, alteracoes)) && !mudouStatus) return res.status(400).json({ success: false, error: 'Nada para atualizar' });
        } else if (!mudouStatus) {
            return res.status(400).json({ success: false, error: 'Nada para atualizar' });
        }
        if (c.tecnico_id && c.tecnico_id !== atual.tecnico_id) avisarTecnico(c.tecnico_id, { id, numero: atual.numero, titulo: atual.titulo }, 'Chamado atribuído a você');
        res.json({ success: true, data: await ChamadosDados.buscar(db, id) });
    } catch (e) { fail(res, e); }
});

// Exclusao "suave" (deleted = 1), a mesma marca que o app mobile ja respeita.
router.delete('/chamados/:id', ADMIN, async (req, res) => {
    try {
        const id = req.params.id;
        const atual = await ChamadosDados.resumoNoTenant(db, id, tenantOf(req));
        if (!atual) return res.status(404).json({ success: false, error: 'Chamado não encontrado' });
        await ChamadosDados.marcarExcluido(db, id);
        await audit(req, 'excluir_chamado', 'chamado', id, { titulo: atual.titulo });
        res.json({ success: true });
    } catch (e) { fail(res, e); }
});

// ─────────────────────────── Comentarios ───────────────────────────
router.get('/comentarios', LER, async (req, res) => {
    try {
        const rows = await ComentariosDados.listarDoTenant(db, tenantOf(req));
        res.json({ success: true, data: rows });
    } catch (e) { fail(res, e); }
});

router.post('/chamados/:id/comentarios', ESCREVER, async (req, res) => {
    try {
        const chamadoId = req.params.id;
        const ch = await ComentariosDados.chamadoDoTenant(db, chamadoId, tenantOf(req));
        if (!ch) return res.status(404).json({ success: false, error: 'Chamado não encontrado' });
        const b = req.body || {};
        const id = b.id !== undefined ? String(b.id) : newId('cm');
        if (!ID_RE.test(id)) return res.status(400).json({ success: false, error: 'id inválido' });
        const texto = str(b.texto, 20000);
        await ComentariosDados.inserir(db, {
            id, chamadoId, texto, interno: b.interno, dadosJson: dadosJson(b.dados), tenantId: tenantOf(req),
            autor: { id: req.auditInfo.userId, nome: req.auditInfo.userName, papel: req.auditInfo.role },
        });
        res.status(201).json({ success: true, data: await ComentariosDados.buscar(db, id) });
    } catch (e) { fail(res, e); }
});

router._internos = { audit };
module.exports = router;
