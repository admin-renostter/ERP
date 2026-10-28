const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stub, load, startAuthApp } = require('./_stubs');

const bcrypt = require('bcryptjs');
const users = {
    'ana@renostter.com': { id: 'usr_ana', name: 'Ana', email: 'ana@renostter.com', username: 'ana@renostter.com',
        role: 'admin', ativo: 1, must_change_password: 0, password: bcrypt.hashSync('Correta#2026', 4) },
};
stub('database', {
    dbGet: async (sql, p) => (/FROM usuarios/.test(sql) && users[p[0]] ? { ...users[p[0]] } : null),
    dbAll: async () => [], dbRun: async () => ({}),
});
const events = [];
stub('services/SecurityLogger', new Proxy({}, { get: (_, k) => async () => { events.push(k); } }));

test('protecao do login por visitante', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    // simula o nginx: acrescenta o IP real ao X-Forwarded-For
    const login = (ip, email, password, extra = {}, spoof) =>
        app.post('/api/auth/login', { email, password, ...extra }, { 'X-Forwarded-For': (spoof ? spoof + ', ' : '') + ip });

    for (let i = 0; i < 5; i++) await login('200.1.1.1', 'ana@renostter.com', 'errada' + i);
    let r = await login('200.1.1.1', 'ana@renostter.com', 'Correta#2026');
    assert.equal(r.status, 429, 'visitante A bloqueado apos 5 erros');
    assert.ok(Number(r.retryAfter) > 0, 'envia Retry-After');

    r = await login('177.9.9.9', 'ana@renostter.com', 'Correta#2026');
    assert.equal(r.status, 200, 'visitante B entra normalmente (bloqueio individual)');
    const device = r.body.deviceToken;
    assert.ok(device, 'emite deviceToken');

    r = await login('200.1.1.1', 'ana@renostter.com', 'Correta#2026', {}, '8.8.8.8');
    assert.equal(r.status, 429, 'X-Forwarded-For forjado nao burla o limite');

    for (let i = 0; i < 15; i++) await login('45.0.0.' + (i + 1), 'ana@renostter.com', 'chute' + i);
    r = await login('91.2.2.2', 'ana@renostter.com', 'Correta#2026');
    assert.equal(r.status, 429, 'conta bloqueada apos ataque distribuido');
    r = await login('91.2.2.3', 'ana@renostter.com', 'Correta#2026', { deviceToken: device });
    assert.equal(r.status, 200, 'dono no dispositivo confiavel continua entrando');

    for (let i = 0; i < 30; i++) await login('66.6.6.6', `pessoa${i}@x.com`, '123456');
    r = await login('66.6.6.6', 'ana@renostter.com', 'Correta#2026', { deviceToken: device });
    assert.equal(r.status, 429, 'IP que testou 30 contas fica bloqueado');

    const a = await login('10.0.0.1', 'naoexiste@x.com', 'qualquer');
    const b = await login('10.0.0.2', 'ana@renostter.com', 'errada');
    assert.equal(a.status, 401); assert.equal(b.status, 401);
    assert.equal(a.body.error, b.body.error, 'mesma resposta para conta inexistente e senha errada');
    assert.ok(events.includes('accountLocked') && events.includes('loginFailed') && events.includes('loginSuccess'));
});

test('deviceToken: assinatura e dono conferidos', () => {
    const G = load('services/LoginGuard');
    const tk = G.issueDeviceToken('usr_ana');
    assert.equal(G.isTrustedDevice(tk, 'usr_ana'), true);
    assert.equal(G.isTrustedDevice(tk, 'usr_outro'), false);
    const p = tk.split('.'); p[4] = (p[4][0] === 'A' ? 'B' : 'A') + p[4].slice(1);
    assert.equal(G.isTrustedDevice(p.join('.'), 'usr_ana'), false, 'assinatura adulterada');
    const q = tk.split('.'); q[3] = String(Number(q[3]) + 999999);
    assert.equal(G.isTrustedDevice(q.join('.'), 'usr_ana'), false, 'validade alterada');
    assert.equal(G.isTrustedDevice(null, 'usr_ana'), false);
    assert.equal(G.isTrustedDevice('lixo', 'usr_ana'), false);
});
