'use strict';
// Fase 1.2, area 11 (middleware e rotas): login, tokens, CSRF, cabecalhos, webhooks, saude e lembretes leem
// a configuracao pelo modulo unico e dao EXATAMENTE os mesmos valores que as expressoes antigas.
// Nada aqui precisa de banco nem de rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

const { stub } = require('./_stubs');
stub('database.js', { dbAll: async () => [], dbRun: async () => ({}), dbGet: async () => null });

const Config = require('../config');
const RAIZ = path.join(__dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

function comEnv(vars, fn) {
    const antes = {};
    for (const k of Object.keys(vars)) antes[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined;
    for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    const volta = () => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
    let r;
    try { r = fn(); } catch (e) { volta(); throw e; }
    if (r && typeof r.then === 'function') return r.finally(volta);
    volta();
    return r;
}
// Carrega o modulo de novo, com o ambiente dado (as constantes de arquivo sao lidas na carga).
function carregar(rel, vars) {
    return comEnv(vars, () => {
        const p = require.resolve(rel);
        delete require.cache[p];
        try { return require(rel); } finally { delete require.cache[p]; }
    });
}

const NOVAS = [
    'JWT_ALGO', 'JWT_ACCESS_TTL', 'JWT_REFRESH_TTL', 'AUTH_MODE', 'JWT_SECRET', 'JWT_SECRET_PREVIOUS', 'FORGOT_TOKEN_TTL',
    'TENANT_EXPIRATION_GRACE_DAYS', 'WEBHOOK_REPLAY_WINDOW_SEC', 'WEBHOOK_SIGNATURE_BYPASS', 'WEBHOOK_WEBHOOK_SECRET',
    'APP_VERSION', 'RENOSTTER_API_URL', 'REMINDERS_HOUR', 'TZ', 'S3_TTL_PRESIGN',
];

test('catalogo: as 16 variaveis novas estao declaradas, vazias por padrao, e os segredos sao sensiveis', () => {
    for (const n of NOVAS) {
        assert.ok(Config.CATALOGO[n], `${n} fora do catalogo`);
        assert.equal(Config.CATALOGO[n].padrao, '', `${n}: o padrao de cada ponto fica no codigo (varia entre rotas e middleware)`);
    }
    for (const n of ['JWT_SECRET', 'JWT_SECRET_PREVIOUS', 'WEBHOOK_WEBHOOK_SECRET']) assert.equal(Config.CATALOGO[n].sensivel, true, `${n} precisa ser sensivel`);
});

// ---------- authJWT ----------
const modoAntigo = (e) => e.AUTH_MODE || (e.NODE_ENV === 'production' ? 'jwt' : 'legacy');

test('authJWT.getAuthMode: igual a expressao antiga em todas as combinacoes', () => {
    const { getAuthMode } = require('../middleware/authJWT');
    let n = 0;
    for (const modo of [undefined, '', 'jwt', 'legacy', 'outro']) for (const amb of [undefined, '', 'production', 'development', 'test']) {
        const vars = { AUTH_MODE: modo, NODE_ENV: amb };
        comEnv(vars, () => assert.equal(getAuthMode(), modoAntigo(vars), JSON.stringify(vars)));
        n++;
    }
    assert.equal(n, 25);
});

test('authJWT: validade dos tokens vem do ambiente, com 15m e 7d quando falta (ou vazio)', () => {
    for (const a of [undefined, '', '30m', '1h']) for (const r of [undefined, '', '2d']) {
        const m = carregar('../middleware/authJWT', { JWT_ACCESS_TTL: a, JWT_REFRESH_TTL: r });
        assert.equal(m.ACCESS_TOKEN_TTL, a || '15m');
        assert.equal(m.REFRESH_TOKEN_TTL, r || '7d');
    }
});

test('authJWT: algoritmo so aceita a lista (HS256, HS384, HS512); fora dela, HS256', () => {
    const casos = [[undefined, 'HS256'], ['', 'HS256'], ['HS256', 'HS256'], ['HS384', 'HS384'], ['HS512', 'HS512'], ['RS256', 'HS256'], ['none', 'HS256'], ['hs512', 'HS256']];
    const avisos = [];
    const avisoOriginal = console.warn;
    console.warn = (...a) => avisos.push(a.join(' '));
    try {
        for (const [valor, esperado] of casos) {
            const m = carregar('../middleware/authJWT', { JWT_ALGO: valor, JWT_SECRET: 'x'.repeat(48), NODE_ENV: 'test' });
            const token = comEnv({ JWT_SECRET: 'x'.repeat(48), NODE_ENV: 'test' }, () => m.signAccessToken({ id: 'u1', role: 'admin' }));
            assert.equal(jwt.decode(token, { complete: true }).header.alg, esperado, `JWT_ALGO=${JSON.stringify(valor)}`);
        }
    } finally { console.warn = avisoOriginal; }
    // o aviso so sai quando ha valor e ele nao esta na lista
    assert.equal(avisos.filter((a) => /JWT_ALGO/.test(a)).length, 3, 'RS256, none e hs512 avisam; o vazio e os validos nao');
    assert.ok(avisos.some((a) => a.includes('JWT_ALGO="RS256"')), 'o aviso mostra o valor recusado');
});

test('authJWT.getJwtSecrets: segredo atual e anterior, e a falta de segredo so derruba em producao', () => {
    const { getJwtSecrets } = require('../middleware/authJWT');
    comEnv({ JWT_SECRET: 'a'.repeat(40), JWT_SECRET_PREVIOUS: 'b'.repeat(40), NODE_ENV: 'test' }, () => {
        assert.deepEqual(getJwtSecrets(), { current: 'a'.repeat(40), previous: 'b'.repeat(40) });
    });
    comEnv({ JWT_SECRET: 'a'.repeat(40), JWT_SECRET_PREVIOUS: '', NODE_ENV: 'test' }, () => assert.equal(getJwtSecrets().previous, null));
    comEnv({ JWT_SECRET: 'a'.repeat(40), JWT_SECRET_PREVIOUS: undefined, NODE_ENV: 'test' }, () => assert.equal(getJwtSecrets().previous, null));
    comEnv({ JWT_SECRET: undefined, NODE_ENV: 'production' }, () => assert.throws(() => getJwtSecrets(), /JWT_SECRET não configurado em produção/));
    comEnv({ JWT_SECRET: '', NODE_ENV: 'production' }, () => assert.throws(() => getJwtSecrets(), /JWT_SECRET não configurado em produção/));
    comEnv({ JWT_SECRET: undefined, NODE_ENV: 'development' }, () => assert.doesNotThrow(() => getJwtSecrets()));
});

// ---------- portalAuth ----------
test('portalAuth: validade 2h e 7d por padrao, algoritmo e segredo do ambiente, producao exige segredo', () => {
    for (const a of [undefined, '', '5m']) for (const r of [undefined, '', '3d']) {
        const m = carregar('../middleware/portalAuth', { JWT_ACCESS_TTL: a, JWT_REFRESH_TTL: r });
        assert.equal(m.ACCESS_TOKEN_TTL, a || '2h');
        assert.equal(m.REFRESH_TOKEN_TTL, r || '7d');
    }
    const m = carregar('../middleware/portalAuth', { JWT_ALGO: 'HS512' });
    const t = comEnv({ JWT_SECRET: 'p'.repeat(40), NODE_ENV: 'test' }, () => m.signAccessToken({ id: 'c1' }));
    assert.equal(jwt.decode(t, { complete: true }).header.alg, 'HS512');
    assert.doesNotThrow(() => jwt.verify(t, 'p'.repeat(40), { algorithms: ['HS512'], issuer: 'renostter-crm', audience: 'renostter-portal' }));
    for (const v of [undefined, '']) {
        const mp = carregar('../middleware/portalAuth', { JWT_ALGO: v });
        const tp = comEnv({ JWT_SECRET: 'p'.repeat(40), NODE_ENV: 'test' }, () => mp.signAccessToken({ id: 'c1' }));
        assert.equal(jwt.decode(tp, { complete: true }).header.alg, 'HS256', `JWT_ALGO=${JSON.stringify(v)} usa HS256`);
    }
    const m2 = carregar('../middleware/portalAuth', {});
    comEnv({ JWT_SECRET: undefined, NODE_ENV: 'production' }, () => assert.throws(() => m2.signAccessToken({ id: 'c1' }), /JWT_SECRET não configurado em produção/));
    comEnv({ JWT_SECRET: undefined, NODE_ENV: 'test' }, () => assert.doesNotThrow(() => m2.signAccessToken({ id: 'c1' })));
});

// ---------- tenantLimits ----------
test('tenantLimits.GRACE_PERIOD_DAYS: igual a expressao antiga (parseInt do ambiente, 3 quando falta)', () => {
    for (const v of [undefined, '', '0', '7', '10', 'abc', '5dias']) {
        const m = carregar('../middleware/tenantLimits', { TENANT_EXPIRATION_GRACE_DAYS: v });
        const antigo = parseInt(v || '3', 10);
        assert.ok(Object.is(m.GRACE_PERIOD_DAYS, antigo), `${JSON.stringify(v)}: ${m.GRACE_PERIOD_DAYS} x ${antigo}`);
    }
});

// ---------- webhookSignature ----------
function chamar(mw, { headers = {}, rawBody } = {}) {
    const r = { next: false, status: null, corpo: null };
    const res = { status(c) { r.status = c; return res; }, json(b) { r.corpo = b; return res; } };
    const originais = [console.error, console.warn];
    console.error = () => {}; console.warn = () => {};
    try { mw({ headers, rawBody, method: 'POST' }, res, () => { r.next = true; }); } finally { [console.error, console.warn] = originais; }
    return r;
}

test('webhookSignature: desvio em dev, segredo ausente em producao e assinatura ausente', () => {
    const { verifyWebhookSignature } = require('../middleware/webhookSignature');
    comEnv({ NODE_ENV: 'development', WEBHOOK_SIGNATURE_BYPASS: 'true', WEBHOOK_WEBHOOK_SECRET: 's'.repeat(32) }, () => {
        assert.equal(chamar(verifyWebhookSignature()).next, true, 'dev com desvio deixa passar');
    });
    comEnv({ NODE_ENV: 'production', WEBHOOK_SIGNATURE_BYPASS: 'true', WEBHOOK_WEBHOOK_SECRET: undefined }, () => {
        const r = chamar(verifyWebhookSignature());
        assert.equal(r.next, false, 'em producao o desvio nao vale');
        assert.equal(r.status, 500);
    });
    comEnv({ NODE_ENV: 'development', WEBHOOK_SIGNATURE_BYPASS: undefined, WEBHOOK_WEBHOOK_SECRET: undefined }, () => {
        assert.equal(chamar(verifyWebhookSignature()).next, true, 'dev sem segredo so avisa');
    });
    comEnv({ NODE_ENV: 'development', WEBHOOK_SIGNATURE_BYPASS: 'false', WEBHOOK_WEBHOOK_SECRET: 's'.repeat(32) }, () => {
        const r = chamar(verifyWebhookSignature());
        assert.equal(r.status, 401, 'com segredo e sem assinatura recusa');
        assert.equal(r.next, false);
    });
    comEnv({ NODE_ENV: 'development', WEBHOOK_SIGNATURE_BYPASS: undefined, WEBHOOK_WEBHOOK_SECRET: undefined }, () => {
        assert.equal(chamar(verifyWebhookSignature({ secret: 'do-opts-' + 'x'.repeat(24) })).status, 401, 'o segredo passado por opcao vence o do ambiente');
    });
});

// ---------- guardas estaticas ----------
const ARQUIVOS = [
    ['middleware/authJWT.js', '../config'], ['middleware/portalAuth.js', '../config'], ['middleware/csrf.js', '../config'],
    ['middleware/securityHeaders.js', '../config'], ['middleware/tenantLimits.js', '../config'], ['middleware/webhookSignature.js', '../config'],
    ['routes/auth.js', '../config'], ['services/autentiqueAssinatura.js', '../config'], ['routes/contract-templates.js', '../config'],
    ['routes/health.js', '../config'], ['routes/legado/cobrancas.js', '../../config'], ['routes/mcp.js', '../config'],
    ['routes/portal.js', '../config'], ['routes/reminders.js', '../config'], ['routes/uploads.js', '../config'],
    ['routes/whatsapp-webhook.js', '../config'],
];

test('os 16 arquivos de middleware, rotas e servicos nao leem process.env e importam o modulo de configuracao', () => {
    for (const [rel, req] of ARQUIVOS) {
        const src = ler(rel);
        assert.ok(!/process\.env/.test(src), `${rel} ainda usa process.env`);
        assert.ok(src.includes(`const Config = require('${req}');`), `${rel} nao importa o modulo de configuracao`);
    }
    assert.equal(ARQUIVOS.length, 16);
});

const conta = (src, trecho) => src.split(trecho).length - 1;

test('rotas: cada expressao antiga virou a leitura equivalente, com o padrao de cada ponto no codigo', () => {
    const auth = ler('routes/auth.js');
    assert.equal(conta(auth, "parseInt(Config.texto('BCRYPT_ROUNDS'), 10)"), 2);
    // a validade informada ao navegador e a do token assinado (ACCESS_TOKEN_TTL, padrao 15m): antes o login e o refresh diziam 2h
    assert.equal(conta(auth, "Config.texto('JWT_ACCESS_TTL') || '2h'"), 0, 'nao informar 2h para um token de 15 min');
    assert.equal(conta(auth, 'expiresIn: ACCESS_TOKEN_TTL'), 4);
    assert.equal(conta(auth, "Config.texto('JWT_ACCESS_TTL') || '15m'"), 1, 'o logout usa o mesmo padrao de 15m');
    assert.equal(conta(auth, "Config.texto('FORGOT_TOKEN_TTL') || '1h'"), 1);

    const modelos = ler('routes/contract-templates.js');
    // COMPANY_NAME tem outro padrao no catalogo (Renostter): aqui o texto longo e o do modelo, por isso bruto
    assert.ok(modelos.includes("Config.bruto('COMPANY_NAME') || 'Renostter Climatização'"));
    assert.ok(modelos.includes("Config.texto('COMPANY_CNPJ') || '11.222.333/0001-44'"));
    assert.ok(modelos.includes("Config.texto('COMPANY_STATE') || 'SP'"));

    const saude = ler('routes/health.js');
    assert.equal(conta(saude, "Config.texto('APP_VERSION') || 'dev'"), 2);
    assert.equal(conta(saude, "Config.bruto('NODE_ENV')"), 2);

    assert.ok(ler('routes/portal.js').includes("String(Config.texto('APP_PUBLIC_URL'))"), 'padrao do catalogo ja e https://erp.renostter.com');
    assert.equal(conta(ler('routes/mcp.js'), "Config.texto('RENOSTTER_API_URL') ||"), 2);
    assert.ok(ler('routes/reminders.js').includes("parseInt(Config.texto('REMINDERS_HOUR') || '8', 10)"));
    assert.ok(ler('routes/reminders.js').includes("Config.texto('TZ') || 'America/Sao_Paulo'"));
    assert.equal(conta(ler('routes/uploads.js'), "parseInt(Config.texto('S3_TTL_PRESIGN') || '900', 10)"), 2);
    assert.equal(conta(ler('routes/whatsapp-webhook.js'), "Config.bruto('WHATSAPP_VERIFY_TOKEN')"), 2);
    assert.ok(ler('routes/legado/cobrancas.js').includes(": Config.bruto('ASAAS_API_KEY');"));
    const assinatura = ler('services/autentiqueAssinatura.js');
    assert.ok(assinatura.includes("Config.texto('AUTENTIQUE_WEBHOOK_SECRET') || null"));
    assert.ok(assinatura.includes('Config.emProducao()'));
});

test('middleware: producao e sempre Config.emProducao() e o padrao de cada ponto continua no codigo', () => {
    assert.equal(conta(ler('middleware/authJWT.js'), 'Config.emProducao()'), 4);
    assert.equal(conta(ler('middleware/csrf.js'), 'Config.emProducao()'), 3);
    assert.equal(conta(ler('middleware/portalAuth.js'), 'Config.emProducao()'), 1);
    assert.equal(conta(ler('middleware/securityHeaders.js'), 'Config.emProducao()'), 1);
    assert.equal(conta(ler('middleware/authJWT.js'), "Config.bruto('JWT_ALGO')"), 5);
    assert.ok(ler('middleware/webhookSignature.js').includes("opts.secret || Config.bruto('WEBHOOK_WEBHOOK_SECRET')"));
    assert.ok(ler('middleware/webhookSignature.js').includes("Config.texto('WEBHOOK_SIGNATURE_BYPASS') === 'true'"));
    assert.ok(ler('middleware/webhookSignature.js').includes("parseInt(Config.texto('WEBHOOK_REPLAY_WINDOW_SEC') || '300')"));
});
