// "Esqueci minha senha": resposta igual para e-mail existente ou não; link só para conta ativa.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stub, startAuthApp } = require('./_stubs');

delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
const U = { id: 'usr_f', name: 'Ana', email: 'ana@renostter.com', username: 'ana@renostter.com', role: 'tech', ativo: 1, password: '$2a$04$abcdefghijklmnopqrstuuvwxyzABCDEFGHIJKLMNOPQRSTUVWX' };
const auditorias = [];
stub('database', {
    dbGet: async (sql, p) => (/FROM usuarios/.test(sql) && p && p[0] === U.email ? { ...U } : null),
    dbAll: async () => [],
    dbRun: async (sql, p) => { if (/logs_auditoria/.test(sql)) auditorias.push(p[2]); return {}; },
});
stub('services/SecurityLogger', new Proxy({}, { get: () => async () => {} }));

test('mesma resposta com ou sem conta; auditoria só para conta ativa', async (t) => {
    const app = await startAuthApp();
    t.after(() => app.close());
    const H = { 'X-Forwarded-For': '177.2.2.2' };
    const a = await app.post('/api/auth/forgot-password', { email: U.email }, H);
    const b = await app.post('/api/auth/forgot-password', { email: 'naoexiste@renostter.com' }, H);
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    assert.deepEqual(a.body, b.body, 'não revela se o e-mail existe');
    await new Promise(r => setTimeout(r, 150)); // envio roda em segundo plano
    assert.deepEqual(auditorias, ['SENHA_ESQUECIDA_LINK_ENVIADO'], 'link só para a conta existente');

    // segundo pedido em menos de 2 min para a mesma conta não reenvia
    await app.post('/api/auth/forgot-password', { email: U.email }, H);
    await new Promise(r => setTimeout(r, 100));
    assert.equal(auditorias.length, 1);
});
