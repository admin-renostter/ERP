// Login único: o cliente entra pelo /crm/ com a mesma senha (ERP ou portal) e cai no portal.
// Antes eram duas senhas (usuarios x portal_users): redefinir uma não mudava a outra e o portal dava "senha inválida".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { stub, startAuthApp } = require('./_stubs');

const SENHA = 'Senha@2026x';
const HASH = bcrypt.hashSync(SENHA, 4);

const USERS = {
    'cli@exemplo.com': { id: 'u_c', name: 'Cliente ERP', email: 'cli@exemplo.com', username: 'cli@exemplo.com', role: 'cliente', client_id: 'cl_1',
        ativo: 1, must_change_password: 0, password: HASH, twofa_secret: null },
    'outro@exemplo.com': { id: 'u_o', name: 'Outro', email: 'outro@exemplo.com', username: 'outro@exemplo.com', role: 'cliente', client_id: 'cl_2',
        ativo: 1, must_change_password: 0, password: HASH, twofa_secret: null },
    'adm@renostter.com': { id: 'u_a', name: 'Adm', email: 'adm@renostter.com', username: 'adm@renostter.com', role: 'admin', ativo: 1,
        must_change_password: 0, password: HASH, twofa_secret: null },
};
const CLIENTES = {
    cl_1: { id: 'cl_1', nome: 'Cliente Um', email: 'cli@exemplo.com', telefone: '11999990000' },
    cl_2: { id: 'cl_2', nome: 'Cliente Dois', email: 'outro@exemplo.com', telefone: null },
};
const PORTAL = {}; // email -> linha de portal_users
const escritas = [];

stub('database', {
    dbGet: async (sql, p = []) => {
        if (/FROM usuarios/.test(sql)) return USERS[p[0]] ? { ...USERS[p[0]] } : Object.values(USERS).find((u) => u.id === p[0]) || null;
        if (/FROM clientes/.test(sql)) return CLIENTES[p[0]] ? { ...CLIENTES[p[0]] } : null;
        if (/FROM portal_users/.test(sql)) return PORTAL[p[0]] ? { ...PORTAL[p[0]] } : null;
        return null;
    },
    dbAll: async () => [],
    dbRun: async (sql, p = []) => { escritas.push({ sql, p }); return {}; },
});
stub('services/SecurityLogger', new Proxy({}, { get: () => async () => {} }));
stub('middleware/portalAuth', {
    generateTokensForPortal: async (pu) => ({ accessToken: `portal.${pu.id}.token`, refreshToken: `portal.${pu.id}.refresh` }),
});
// acessos só do portal: senha do portal é SENHA_PORTAL
const SENHA_PORTAL = 'PortalSenha@1';
stub('services/PortalService', {
    authenticate: async (email, password) => {
        const pu = PORTAL[email];
        if (!pu || pu.ativo !== 1 || password !== SENHA_PORTAL) throw new Error('Credenciais inválidas');
        return { portalUser: { ...pu }, cliente: CLIENTES[pu.cliente_id] };
    },
    requestPasswordReset: async () => null,
});

test('login único /crm/ entrega a sessão do portal', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    const login = (email, password, ip) => app.post('/api/auth/login', { email, password }, { 'X-Forwarded-For': ip });

    PORTAL['so-portal@exemplo.com'] = { id: 'pu_1', cliente_id: 'cl_1', email: 'so-portal@exemplo.com', nome: 'Só Portal', telefone: null, ativo: 1 };

    // 1. e-mail que só existe no portal entra pelo /crm/ com a senha do portal
    let r = await login('so-portal@exemplo.com', SENHA_PORTAL, '177.1.0.1');
    assert.equal(r.status, 200);
    assert.equal(r.body.destino, 'portal');
    assert.equal(r.body.accessToken, 'portal.pu_1.token');
    assert.equal(r.body.portalUser.email, 'so-portal@exemplo.com');
    assert.equal(r.body.cliente.nome, 'Cliente Um');

    // 2. senha errada no portal e no ERP: continua 401, sem sessão
    r = await login('so-portal@exemplo.com', 'errada-123', '177.1.0.2');
    assert.equal(r.status, 401);
    assert.ok(!r.body.accessToken);
    r = await login('nao-existe@exemplo.com', SENHA, '177.1.0.3');
    assert.equal(r.status, 401);

    // 3. cliente do ERP (perfil cliente): a senha do ERP vale e cria o acesso ao portal com o mesmo hash
    escritas.length = 0;
    r = await login('cli@exemplo.com', SENHA, '177.1.0.4');
    assert.equal(r.status, 200);
    assert.equal(r.body.destino, 'portal');
    assert.equal(r.body.portalUser.email, 'cli@exemplo.com');
    const ins = escritas.find((e) => /INSERT INTO portal_users/.test(e.sql));
    assert.ok(ins, 'cria o portal_users do cliente');
    assert.ok(ins.p.includes(HASH), 'a senha do portal é a mesma do ERP (hash copiado)');
    assert.ok(ins.p.includes('cl_1'), 'vinculado ao cliente certo');

    // 4. já existe portal_users do mesmo cliente: a senha do ERP passa a valer nos dois lados
    PORTAL['cli@exemplo.com'] = { id: 'pu_9', cliente_id: 'cl_1', email: 'cli@exemplo.com', nome: 'Cliente ERP', telefone: null, ativo: 1 };
    escritas.length = 0;
    r = await login('cli@exemplo.com', SENHA, '177.1.0.5');
    assert.equal(r.status, 200);
    assert.equal(r.body.destino, 'portal');
    assert.equal(r.body.accessToken, 'portal.pu_9.token');
    const upd = escritas.find((e) => /UPDATE portal_users SET password_hash/.test(e.sql));
    assert.ok(upd && upd.p[0] === HASH && upd.p[1] === 'pu_9');

    // 5. e-mail do portal que pertence a outro cliente: não mistura (nada de sessão do portal)
    PORTAL['outro@exemplo.com'] = { id: 'pu_x', cliente_id: 'cl_1', email: 'outro@exemplo.com', nome: 'X', telefone: null, ativo: 1 };
    r = await login('outro@exemplo.com', SENHA, '177.1.0.6');
    assert.notEqual(r.body.destino, 'portal');

    // 6. acesso do portal desativado pelo escritório: não entra
    PORTAL['cli@exemplo.com'].ativo = 0;
    r = await login('cli@exemplo.com', SENHA, '177.1.0.7');
    assert.notEqual(r.body.destino, 'portal');

    // 7. admin continua com a sessão normal do ERP
    r = await login('adm@renostter.com', SENHA, '177.1.0.8');
    assert.equal(r.status, 200);
    assert.notEqual(r.body.destino, 'portal');
    assert.ok(r.body.accessToken);
});

test('telas: cliente entra por login-cliente.html e o portal sem sessão volta para lá', () => {
    const fs = require('fs');
    const path = require('path');
    const ler = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8').replace(/\r\n/g, '\n');
    assert.match(ler('js/auth.js'), /data\.destino === 'portal'[\s\S]*portal_token/);
    assert.match(ler('js/login.js'), /session\.destino === 'portal'[\s\S]*portal\//);
    assert.match(ler('js/pages/portal__index.js'), /function showLogin\(\) \{\s*location\.replace\('\.\.\/login-cliente\.html'\)/);
    assert.match(ler('js/pages/portal__index-assinatura.js'), /login-cliente\.html\?senha=criada/);
    assert.match(ler('login-cliente.html'), /<body data-portal="cliente">/);
});
