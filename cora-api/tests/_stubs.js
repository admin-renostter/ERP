// Utilitarios dos testes: substitui banco e log de seguranca por versoes em memoria.
const path = require('path');
const ROOT = path.join(__dirname, '..');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'teste-'.repeat(8);
process.env.BCRYPT_ROUNDS = '4';

function stub(rel, exports) {
    const p = require.resolve(path.join(ROOT, rel));
    require.cache[p] = { id: p, filename: p, loaded: true, exports };
    return exports;
}
const load = (rel) => require(path.join(ROOT, rel));

/** Sobe um app Express com as rotas de auth atras de um "nginx" simulado (trust proxy 1). */
async function startAuthApp() {
    const express = require('express');
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    const { authMiddleware } = load('middleware/authJWT');
    process.env.AUTH_MODE = 'jwt';
    app.use(authMiddleware);
    app.use('/api/auth', load('routes/auth'));
    app.get('/api/protegida', (req, res) => res.json({ ok: true }));
    const srv = await new Promise(r => { const s = app.listen(0, () => r(s)); });
    const base = 'http://127.0.0.1:' + srv.address().port;
    const post = (url, body, headers = {}) => fetch(base + url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    }).then(async r => ({ status: r.status, body: await r.json(), retryAfter: r.headers.get('retry-after') }));
    const get = (url, headers = {}) => fetch(base + url, { headers }).then(r => r.status);
    return { srv, base, post, get, close: () => new Promise(r => srv.close(r)) };
}
module.exports = { ROOT, stub, load, startAuthApp };
