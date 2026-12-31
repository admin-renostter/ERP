'use strict';
// Usuario com perfil Cliente ganha acesso ao Portal do Cliente (portal_users), em PostgreSQL de verdade:
// o acesso nasce ligado ao cliente com senha que ninguem conhece, a pessoa recebe o link para criar a propria,
// e os casos de borda (outro cliente, desativado, ja entrou, e-mail que falha) nao derrubam a criacao do usuario.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, UP;
const enviados = [];
let falharEnvio = false;
const portal = (email) => db.dbGet('SELECT * FROM portal_users WHERE email = ?', [email]);
const cliente = async (id, nome = 'Cliente ' + id) => db.dbRun('INSERT INTO clientes (id, nome, fantasia, telefone) VALUES (?, ?, ?, ?)', [id, nome, nome, '(11) 3000-0000']);
const quem = (email, role = 'cliente') => ({ id: 'u_' + email, name: 'Rebbeca Up', nome: 'Rebbeca Up', email, role });

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    UP = require('../services/usuarios/usuarioPortal');
    UP._usarMailer(async (m) => { if (falharEnvio) throw new Error('smtp fora'); enviados.push(m); });
    await cliente('cli_up1'); await cliente('cli_up2');
});
after(async () => { UP && UP._usarMailer(null); if (banco) await banco.descartar(); });

T('cria o acesso ligado ao cliente, com senha desconhecida, e manda o link para a pessoa criar a propria', async () => {
    const r = await UP.garantirParaUsuario(db, { usuario: quem('nova@exemplo.com'), clienteId: 'cli_up1' });
    assert.deepEqual(r, { portal: 'criado', emailEnviado: true });
    const p = await portal('nova@exemplo.com');
    assert.equal(p.cliente_id, 'cli_up1');
    assert.equal(p.nome, 'Rebbeca Up');
    assert.equal(Number(p.ativo), 1);
    assert.match(p.password_hash, /^\$2[aby]\$/);
    // ninguem entra com senha adivinhavel: so pelo link enviado por e-mail
    const bcrypt = require('bcryptjs');
    for (const chute of ['12345678', 'nova@exemplo.com', 'Renostter@2026', '']) assert.equal(await bcrypt.compare(chute, p.password_hash), false, 'senha adivinhavel: ' + chute);
    assert.ok(p.password_reset_token && p.password_reset_token.length === 64);
    assert.ok(new Date(p.password_reset_expira_em) > new Date());

    const m = enviados.at(-1);
    assert.equal(m.to, 'nova@exemplo.com');
    assert.match(m.subject, /Portal do Cliente/);
    assert.ok(m.text.includes('/crm/portal/#redefinir=' + p.password_reset_token), 'o link leva o token gravado');
    assert.ok(m.html.includes('nova@exemplo.com'));
});

T('e-mail maiusculo vira minusculo e o telefone do cliente acompanha', async () => {
    await UP.garantirParaUsuario(db, { usuario: quem('Maiuscula@Exemplo.com'), clienteId: 'cli_up1' });
    const p = await portal('maiuscula@exemplo.com');
    assert.ok(p, 'achou pelo e-mail em minusculas');
    assert.equal(p.telefone, '(11) 3000-0000');
});

T('quem ainda nao entrou recebe o link de novo (token novo); quem ja entrou nao e mexido', async () => {
    const antes = await portal('nova@exemplo.com');
    const r = await UP.garantirParaUsuario(db, { usuario: quem('nova@exemplo.com'), clienteId: 'cli_up1' });
    assert.deepEqual(r, { portal: 'convite_reenviado', emailEnviado: true });
    const depois = await portal('nova@exemplo.com');
    assert.equal(depois.id, antes.id, 'nao duplica o acesso');
    assert.notEqual(depois.password_reset_token, antes.password_reset_token);
    assert.equal(depois.password_hash, antes.password_hash, 'a senha nao muda');

    await db.dbRun(`UPDATE portal_users SET ultimo_login_at = CURRENT_TIMESTAMP WHERE id = ?`, [antes.id]);
    const total = enviados.length;
    assert.deepEqual(await UP.garantirParaUsuario(db, { usuario: quem('nova@exemplo.com'), clienteId: 'cli_up1' }), { portal: 'ja_existia' });
    assert.equal(enviados.length, total, 'ninguem recebe e-mail');
    assert.equal((await portal('nova@exemplo.com')).password_reset_token, depois.password_reset_token);
});

T('e-mail que ja da acesso ao portal de outro cliente nao e tomado', async () => {
    const r = await UP.garantirParaUsuario(db, { usuario: quem('nova@exemplo.com'), clienteId: 'cli_up2' });
    assert.deepEqual(r, { portal: 'email_em_uso' });
    assert.equal((await portal('nova@exemplo.com')).cliente_id, 'cli_up1');
});

T('acesso desativado pelo escritorio continua desativado', async () => {
    await UP.garantirParaUsuario(db, { usuario: quem('bloqueada@exemplo.com'), clienteId: 'cli_up1' });
    await db.dbRun(`UPDATE portal_users SET ativo = 0 WHERE email = ?`, ['bloqueada@exemplo.com']);
    const total = enviados.length;
    assert.deepEqual(await UP.garantirParaUsuario(db, { usuario: quem('bloqueada@exemplo.com'), clienteId: 'cli_up1' }), { portal: 'desativado' });
    assert.equal(Number((await portal('bloqueada@exemplo.com')).ativo), 0);
    assert.equal(enviados.length, total);
});

T('e-mail que falha nao derruba: o acesso fica criado e o resultado diz que o e-mail nao saiu', async () => {
    falharEnvio = true;
    try {
        const r = await UP.garantirParaUsuario(db, { usuario: quem('semsmtp@exemplo.com'), clienteId: 'cli_up2' });
        assert.deepEqual(r, { portal: 'criado', emailEnviado: false });
        assert.ok(await portal('semsmtp@exemplo.com'));
    } finally { falharEnvio = false; }
});

T('so vale para perfil Cliente com cliente ligado, e-mail valido e cliente existente', async () => {
    const total = enviados.length;
    assert.deepEqual(await UP.garantirParaUsuario(db, { usuario: quem('tec@exemplo.com', 'tech'), clienteId: 'cli_up1' }), { portal: 'nao_se_aplica' });
    assert.deepEqual(await UP.garantirParaUsuario(db, { usuario: quem('sem.cliente@exemplo.com'), clienteId: null }), { portal: 'nao_se_aplica' });
    assert.deepEqual(await UP.garantirParaUsuario(db, { usuario: quem('email-ruim'), clienteId: 'cli_up1' }), { portal: 'sem_email' });
    assert.deepEqual(await UP.garantirParaUsuario(db, { usuario: quem('fantasma@exemplo.com'), clienteId: 'cli_nao_existe' }), { portal: 'cliente_nao_encontrado' });
    for (const e of ['tec@exemplo.com', 'sem.cliente@exemplo.com', 'email-ruim', 'fantasma@exemplo.com']) assert.equal(await portal(e), undefined, e);
    assert.equal(enviados.length, total);
});

T('o login do portal aceita a senha criada pelo link e recusa a senha aleatoria', async () => {
    const PortalService = require('../services/PortalService');
    await UP.garantirParaUsuario(db, { usuario: quem('login@exemplo.com'), clienteId: 'cli_up1' });
    await assert.rejects(() => PortalService.authenticate('login@exemplo.com', 'qualquer-senha-123'), /inválidos/);
    const { token } = await PortalService.requestPasswordReset('login@exemplo.com');
    await PortalService.resetPassword(token, 'SenhaNova#2026');
    const ok = await PortalService.authenticate('login@exemplo.com', 'SenhaNova#2026');
    assert.equal(ok.portalUser.email, 'login@exemplo.com');
    assert.equal(ok.cliente.id, 'cli_up1');
});
