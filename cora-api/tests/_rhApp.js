// App Express mínimo com /api/rh atrás do authMiddleware, para testes de rota em PG real.
// Chamar SÓ depois de prepararBanco() (database.js lê DB_DRIVER/DATABASE_URL ao carregar).
const { load } = require('./_stubs');

async function startRhApp({ integracao = false, revogacao = false, webhook = false } = {}) {
    const express = require('express');
    process.env.AUTH_MODE = 'jwt';
    const app = express();
    app.set('trust proxy', 1);
    app.use(load('middleware/authJWT').authMiddleware);
    if (revogacao) app.use(load('services/JWTBlacklistService').checkRevokedToken);
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); } }));
    if (integracao) app.use('/api/rh/integracao', load('routes/rh-integracao'));
    app.use('/api/rh', load('routes/rh'));
    if (webhook) {
        app.use('/api/webhooks/autentique', load('routes/rh-autentique-webhook'));
        app.post('/api/webhooks/autentique', (req, res) => res.json({ legado: true })); // fluxo antigo simulado
    }
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const base = 'http://127.0.0.1:' + srv.address().port;
    const { signAccessToken } = load('middleware/authJWT');
    const token = (userId, role) => signAccessToken({ userId, role, name: 'Teste ' + role, tenantId: 'tnt_default' });
    const call = async (method, url, { tk, body, form, headers: extra } = {}) => {
        const headers = { ...(tk ? { Authorization: 'Bearer ' + tk } : {}), ...(extra || {}) };
        let payload;
        if (form) payload = form;
        else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
        const r = await fetch(base + url, { method, headers, body: payload });
        const ct = r.headers.get('content-type') || '';
        const data = ct.includes('application/json') ? await r.json() : Buffer.from(await r.arrayBuffer());
        return { status: r.status, body: data, headers: r.headers };
    };
    return { base, token, call, close: () => new Promise((r) => srv.close(r)) };
}

/** Grava usuários de teste (necessários para nomes de gestor e auditoria). */
async function criarUsuarios(dbRun, lista) {
    for (const [id, role] of lista) {
        await dbRun(`INSERT INTO usuarios (id, nome, name, email, username, role, ativo) VALUES (?, ?, ?, ?, ?, ?, 1)`,
            [id, 'Usuário ' + id, 'Usuário ' + id, id + '@teste.com', id + '@teste.com', role]);
    }
}

/**
 * Carimbo de tempo (segundos) para assinar chamadas de escrita nos testes. A integracao recusa a MESMA assinatura de
 * escrita duas vezes (anti-replay), e a assinatura depende do carimbo: com "agora" em segundos, duas escritas iguais no
 * mesmo segundo viravam 401 RH_ASSINATURA_REPETIDA ao acaso. Este e estritamente crescente, entao nunca repete, e fica
 * dentro da tolerancia de 300 s enquanto um teste fizer poucas chamadas.
 */
let ultimoTs = 0;
function tsUnico() {
    ultimoTs = Math.max(ultimoTs + 1, Math.floor(Date.now() / 1000));
    return ultimoTs;
}

module.exports = { startRhApp, criarUsuarios, tsUnico };
