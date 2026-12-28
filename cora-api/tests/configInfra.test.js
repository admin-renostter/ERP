'use strict';
// Fase 1.2, area 12 (infra, gateways, rotina de lembretes, IA e MCP): leem a configuracao pelo modulo unico
// e dao EXATAMENTE os mesmos valores que as expressoes antigas. Nada aqui precisa de banco nem de rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { stub } = require('./_stubs');
stub('database.js', { dbAll: async () => [], dbRun: async () => ({}), dbGet: async () => null });
stub('services/ReminderService.js', { runDaily: async () => {} });
stub('mcp/audit.js', { auditMcpInvocation: async () => {} });
stub('mcp/tools.js', { TOOLS: [], handleToolCall: async () => { throw Object.assign(new Error('stub'), { code: 'STUB' }); } });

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
const SEM = [undefined, ''];

const NOVAS = [
    'RESEND_API_KEY', 'RESEND_FROM', 'RESEND_REPLY_TO', 'REDIS_URL', 'REDIS_CONNECTION_STRING', 'REDIS_PREFIX',
    'S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_FORCE_PATH_STYLE', 'S3_PUBLIC_BASE_URL',
    'AUTENTIQUE_API_URL', 'AUTENTIQUE_FOLDER_ID', 'SLOW_QUERY_THRESHOLD_MS', 'CORA_CLIENT_ID', 'CORA_CERT_PATH', 'CORA_KEY_PATH',
    'CORA_FORCE_MOCK', 'REMINDERS_CRON_ENABLED', 'LLM_PROVIDER', 'LLM_API_KEY', 'LLM_MODEL', 'LLM_MAX_TOKENS', 'LLM_TEMPERATURE',
    'LLM_DAILY_BUDGET_USD', 'EMBEDDING_PROVIDER', 'EMBEDDING_MODEL', 'EMBEDDING_API_KEY', 'RAG_TOP_K', 'RAG_MIN_SIMILARITY',
    'MCP_SERVICE_TOKEN',
];
const SENSIVEIS = ['RESEND_API_KEY', 'REDIS_URL', 'REDIS_CONNECTION_STRING', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'LLM_API_KEY', 'EMBEDDING_API_KEY', 'MCP_SERVICE_TOKEN'];

test('catalogo: as 33 variaveis novas estao declaradas, vazias por padrao, e os 8 segredos sao sensiveis', () => {
    assert.equal(NOVAS.length, 33);
    for (const n of NOVAS) {
        assert.ok(Config.CATALOGO[n], `${n} fora do catalogo`);
        assert.equal(Config.CATALOGO[n].tipo, 'texto', `${n}`);
        assert.equal(Config.CATALOGO[n].padrao, '', `${n}: o padrao de cada ponto fica no codigo`);
        assert.equal(Boolean(Config.CATALOGO[n].sensivel), SENSIVEIS.includes(n), `${n}: sensivel`);
    }
});

test('catalogo: validar nunca mostra o valor das variaveis sensiveis novas', () => {
    const env = {};
    for (const n of SENSIVEIS) env[n] = 'valor-secreto-' + n;
    const texto = JSON.stringify(Config.validar(env));
    assert.ok(!texto.includes('valor-secreto'), 'um segredo apareceu no relatorio da validacao');
});

// ---------- infra/email ----------
test('email: remetente, resposta e disponibilidade seguem o ambiente, com os padroes de antes', () => {
    for (const f of [...SEM, 'Loja <loja@x.com>']) for (const r of [...SEM, 'ajuda@x.com']) for (const k of [...SEM, 're_123']) {
        const m = carregar('../infra/email', { RESEND_FROM: f, RESEND_REPLY_TO: r, RESEND_API_KEY: k });
        assert.equal(m.RESEND_FROM, f || 'Renostter CRM <onboarding@resend.dev>');
        assert.equal(m.RESEND_REPLY_TO, r || 'suporte@renostter.com.br');
        assert.equal(m.isEmailAvailable(), !!k);
    }
});

// ---------- infra/redis ----------
test('redis: endereco (com o nome alternativo) e prefixo por ambiente, igual a expressao antiga', () => {
    for (const u of [...SEM, 'redis://a']) for (const c of [...SEM, 'redis://b']) for (const p of [...SEM, 'app:']) for (const e of [...SEM, 'production', 'test']) {
        const vars = { REDIS_URL: u, REDIS_CONNECTION_STRING: c, REDIS_PREFIX: p, NODE_ENV: e };
        const m = carregar('../infra/redis', vars);
        assert.equal(m.REDIS_URL, u || c || null, JSON.stringify(vars));
        assert.equal(m.REDIS_PREFIX, (p || 'renostter:') + (e || 'dev') + ':', JSON.stringify(vars));
    }
});

// ---------- infra/s3 ----------
const S3_OK = { S3_BUCKET: 'bk', S3_ACCESS_KEY: 'ak', S3_SECRET_KEY: 'sk' };

test('s3: so esta disponivel com bucket e as duas chaves', () => {
    for (const b of [...SEM, 'bk']) for (const a of [...SEM, 'ak']) for (const s of [...SEM, 'sk']) {
        const m = carregar('../infra/s3', { S3_BUCKET: b, S3_ACCESS_KEY: a, S3_SECRET_KEY: s });
        assert.equal(m.isS3Available(), !!b && !!a && !!s);
    }
});

test('s3: endereco publico, endpoint e AWS, nessa ordem; regiao padrao us-east-1', () => {
    let m = carregar('../infra/s3', { ...S3_OK, S3_PUBLIC_BASE_URL: 'https://cdn.x.com/', S3_ENDPOINT: 'https://minio.x.com', S3_REGION: undefined });
    assert.equal(m.getPublicUrl('a/b.pdf'), 'https://cdn.x.com/a/b.pdf');
    m = carregar('../infra/s3', { ...S3_OK, S3_PUBLIC_BASE_URL: '', S3_ENDPOINT: 'https://minio.x.com/', S3_REGION: undefined });
    assert.equal(m.getPublicUrl('a/b.pdf'), 'https://minio.x.com/bk/a/b.pdf');
    m = carregar('../infra/s3', { ...S3_OK, S3_PUBLIC_BASE_URL: undefined, S3_ENDPOINT: undefined, S3_REGION: undefined });
    assert.equal(m.getPublicUrl('a/b.pdf'), 'https://bk.s3.us-east-1.amazonaws.com/a/b.pdf');
    m = carregar('../infra/s3', { ...S3_OK, S3_PUBLIC_BASE_URL: undefined, S3_ENDPOINT: undefined, S3_REGION: 'sa-east-1' });
    assert.equal(m.getPublicUrl('a/b.pdf'), 'https://bk.s3.sa-east-1.amazonaws.com/a/b.pdf');
});

test('s3: validade do link assinado vem de S3_TTL_PRESIGN (900 quando falta)', () => {
    for (const t of [...SEM, '60', '3600']) {
        const m = carregar('../infra/s3', { ...S3_OK, S3_TTL_PRESIGN: t, S3_ENDPOINT: undefined });
        const url = m.getPresignedDownloadUrl('a/b.pdf');
        assert.match(url, new RegExp(`X-Amz-Expires=${t || '900'}(&|$)`), `S3_TTL_PRESIGN=${JSON.stringify(t)}: ${url}`);
    }
});

test('s3: sem configuracao, fora de producao devolve nulo e em producao falha', () => {
    let m = carregar('../infra/s3', { S3_BUCKET: undefined, S3_ACCESS_KEY: undefined, S3_SECRET_KEY: undefined, NODE_ENV: 'test' });
    assert.equal(m.getClient(), null);
    m = carregar('../infra/s3', { S3_BUCKET: undefined, S3_ACCESS_KEY: undefined, S3_SECRET_KEY: undefined, NODE_ENV: 'production' });
    assert.throws(() => m.getClient(), /S3 não configurado em produção/);
    m = carregar('../infra/s3', { ...S3_OK, S3_ENDPOINT: 'https://minio.x.com', S3_REGION: 'sa-east-1', NODE_ENV: 'production' });
    assert.deepEqual(m.getClient(), { configured: true, bucket: 'bk', endpoint: 'https://minio.x.com', region: 'sa-east-1' });
});

// ---------- infra/signature ----------
test('signature: endereco da API, token e modo de testes (sandbox) como antes', () => {
    for (const u of [...SEM, 'https://api.x.com/graphql']) for (const t of [...SEM, 'tok']) for (const sb of [...SEM, 'true', 'false']) for (const e of [...SEM, 'production', 'test']) {
        const vars = { AUTENTIQUE_API_URL: u, AUTENTIQUE_TOKEN: t, AUTENTIQUE_SANDBOX: sb, NODE_ENV: e };
        const m = carregar('../infra/signature', vars);
        assert.equal(m.AUTENTIQUE_API_URL, u || 'https://api.autentique.com.br/v2/graphql', JSON.stringify(vars));
        assert.equal(m.isSignatureAvailable(), !!t, JSON.stringify(vars));
        assert.equal(m.IS_SANDBOX, sb === 'true' || e !== 'production', JSON.stringify(vars));
    }
});

// ---------- infra/slowQueryLogger ----------
test('slowQueryLogger: limite de lentidao igual a parseInt(valor || 100), inclusive texto invalido', () => {
    for (const v of [...SEM, '250', '0', 'abc', '75.9']) {
        const m = carregar('../infra/slowQueryLogger', { SLOW_QUERY_THRESHOLD_MS: v });
        const antigo = parseInt(v || '100');
        if (Number.isNaN(antigo)) assert.ok(Number.isNaN(m.SLOW_THRESHOLD_MS), `valor ${JSON.stringify(v)}`);
        else assert.equal(m.SLOW_THRESHOLD_MS, antigo, `valor ${JSON.stringify(v)}`);
    }
});

// ---------- gateways ----------
test('AsaasGateway: sem chave e fora de producao usa o modo simulado; em producao nao', () => {
    const AsaasGateway = require('../gateways/AsaasGateway');
    for (const e of [...SEM, 'production', 'test']) for (const apiKey of [undefined, 'k']) for (const forceMock of [undefined, true]) {
        const g = comEnv({ NODE_ENV: e }, () => new AsaasGateway({ apiKey, forceMock }));
        assert.equal(g.isMock, !!forceMock || (!apiKey && e !== 'production'), JSON.stringify({ e, apiKey, forceMock }));
    }
});

test('CoraGateway: ambiente, cliente, certificados e modo simulado seguem o ambiente e a configuracao passada', () => {
    const CoraGateway = require('../gateways/CoraGateway');
    const novo = (vars, cfg) => comEnv(vars, () => new CoraGateway(cfg));
    const limpo = { CORA_ENV: undefined, CORA_CLIENT_ID: undefined, CORA_CERT_PATH: undefined, CORA_KEY_PATH: undefined, CORA_FORCE_MOCK: undefined };
    // CORA_ENV tambem existe no catalogo como "nome do ambiente nos alertas" (padrao ERP): aqui o padrao e stage.
    let g = novo(limpo, {});
    assert.equal(g.env, 'stage');
    assert.equal(g.clientId, undefined);
    assert.equal(g.certPath, './certs/certificate.pem');
    assert.equal(g.keyPath, './certs/private-key.key');
    assert.equal(g._forceMock, false);
    g = novo({ ...limpo, CORA_ENV: 'production', CORA_CLIENT_ID: 'cid', CORA_CERT_PATH: '/c.pem', CORA_KEY_PATH: '/k.key', CORA_FORCE_MOCK: 'true' }, {});
    assert.equal(g.env, 'production');
    assert.equal(g.baseUrl, 'https://matls-clients.api.cora.com.br');
    assert.equal(g.clientId, 'cid');
    assert.equal(g.certPath, '/c.pem');
    assert.equal(g.keyPath, '/k.key');
    assert.equal(g._forceMock, true);
    g = novo({ ...limpo, CORA_ENV: 'production', CORA_CLIENT_ID: 'cid', CORA_CERT_PATH: '/c.pem' }, { env: 'stage', clientId: 'outro', certPath: '/x.pem', keyPath: '/y.key' });
    assert.deepEqual([g.env, g.clientId, g.certPath, g.keyPath], ['stage', 'outro', '/x.pem', '/y.key']);
    assert.equal(novo({ ...limpo, CORA_FORCE_MOCK: 'TRUE' }, {})._forceMock, false, 'so "true" minusculo liga o simulado');
    // (new CoraGateway(null) ja quebrava antes da migracao: le config.env antes de checar null. Nao faz parte desta troca.)
});

test('CoraGateway: sem certificado, fora de producao cai no simulado e em producao bloqueia', () => {
    const CoraGateway = require('../gateways/CoraGateway');
    const log = console.log; const warn = console.warn; const err = console.error;
    console.log = console.warn = console.error = () => {};
    try {
        const vars = { CORA_CERT_PATH: path.join(RAIZ, 'nao-existe.pem'), CORA_KEY_PATH: path.join(RAIZ, 'nao-existe.key') };
        comEnv({ ...vars, NODE_ENV: 'test' }, () => assert.ok(new CoraGateway({})._getAgent()));
        comEnv({ ...vars, NODE_ENV: 'production' }, () => assert.throws(() => new CoraGateway({})._getAgent(), /Certificados mTLS não encontrados/));
    } finally { console.log = log; console.warn = warn; console.error = err; }
});

// ---------- jobs ----------
test('dailyReminders: so desliga com o texto exato false', () => {
    for (const v of [...SEM, 'false', 'FALSE', 'true', '0']) {
        const m = carregar('../jobs/dailyReminders', { REMINDERS_CRON_ENABLED: v });
        assert.equal(m.CRON_ENABLED, v !== 'false', `valor ${JSON.stringify(v)}`);
    }
});

// ---------- llm ----------
test('llm/client: provedor, modelo, chave e orcamento diario como antes', () => {
    for (const p of [...SEM, 'openai']) for (const md of [...SEM, 'gpt-4o']) for (const k of [...SEM, 'sk-1']) {
        const m = carregar('../llm/client', { LLM_PROVIDER: p, LLM_MODEL: md, LLM_API_KEY: k });
        assert.equal(m.LLM_PROVIDER, p || 'anthropic');
        assert.equal(m.LLM_MODEL, md || 'claude-sonnet-4-5-20250929');
        assert.equal(m.isLlmAvailable(), !!k);
    }
    for (const b of [...SEM, '5', '0', 'abc']) {
        const m = carregar('../llm/client', { LLM_DAILY_BUDGET_USD: b });
        const limite = parseFloat(b || '10.00');
        for (const custo of [0, 4.99, 5, 5.01, 10, 10.01]) {
            assert.equal(m.checkDailyBudget(custo), custo <= limite, `orcamento ${JSON.stringify(b)}, custo ${custo}`);
        }
    }
});

test('llm/rag: trechos e similaridade minima como antes; sem nenhuma chave, o vetor falha', async () => {
    for (const k of [...SEM, '3', 'abc']) for (const s of [...SEM, '0.8', 'abc']) {
        const m = carregar('../llm/rag', { RAG_TOP_K: k, RAG_MIN_SIMILARITY: s });
        const topK = parseInt(k || '4', 10); const sim = parseFloat(s || '0.65', 10);
        if (Number.isNaN(topK)) assert.ok(Number.isNaN(m.RAG_TOP_K)); else assert.equal(m.RAG_TOP_K, topK);
        if (Number.isNaN(sim)) assert.ok(Number.isNaN(m.RAG_MIN_SIMILARITY)); else assert.equal(m.RAG_MIN_SIMILARITY, sim);
    }
    const m = carregar('../llm/rag', { EMBEDDING_API_KEY: undefined, LLM_API_KEY: undefined });
    await comEnv({ EMBEDDING_API_KEY: undefined, LLM_API_KEY: undefined }, () => assert.rejects(() => m.embed('oi'), /EMBEDDING_API_KEY não configurado/));
});

// ---------- openclaw ----------
test('openclaw: token de servico vale o da carga ou o atual do ambiente; outro e recusado', async () => {
    const { executeFromOpenClaw } = carregar('../openclaw/adapter', { MCP_SERVICE_TOKEN: 'segredo' });
    // Passou da conferencia do token: a ferramenta (aqui, a de teste) e chamada e o erro dela volta como resultado.
    const passou = { success: false, error: 'stub', code: 'STUB' };
    await assert.rejects(() => executeFromOpenClaw('t', {}, 'errado'), (e) => e.code === 'AUTH_FAILED');
    assert.deepEqual(await executeFromOpenClaw('t', {}, 'segredo'), passou, 'o token da carga passa da conferencia');
    // Trocado depois da carga: o token novo tambem passa, porque a segunda conferencia le o ambiente na hora.
    await comEnv({ MCP_SERVICE_TOKEN: 'novo' }, async () => assert.deepEqual(await executeFromOpenClaw('t', {}, 'novo'), passou));
    await comEnv({ MCP_SERVICE_TOKEN: 'novo' }, () => assert.rejects(() => executeFromOpenClaw('t', {}, 'errado'), (e) => e.code === 'AUTH_FAILED'));
});

// ---------- guardas estaticas ----------
const ARQUIVOS = [
    'infra/email.js', 'infra/redis.js', 'infra/s3.js', 'infra/signature.js', 'infra/slowQueryLogger.js',
    'gateways/AsaasGateway.js', 'gateways/CoraGateway.js', 'jobs/dailyReminders.js', 'llm/client.js', 'llm/rag.js',
    'mcp/server.js', 'mcp/tools.js', 'openclaw/adapter.js',
];

test('guarda: os 13 arquivos nao leem process.env e usam o modulo unico', () => {
    assert.equal(ARQUIVOS.length, 13);
    for (const rel of ARQUIVOS) {
        const src = ler(rel);
        assert.ok(!/process\.env/.test(src), `${rel} voltou a ler process.env`);
        assert.ok(/const Config = require\('\.\.\/config'\);/.test(src), `${rel} nao importa o modulo unico`);
    }
});

test('guarda: as expressoes trocadas continuam as mesmas (padroes, leitura crua e producao)', () => {
    const tem = (rel, trecho) => assert.ok(ler(rel).includes(trecho), `${rel}: faltou ${trecho}`);
    tem('llm/client.js', "parseInt(Config.texto('LLM_MAX_TOKENS') || '4096', 10)");
    tem('llm/client.js', "parseFloat(Config.texto('LLM_TEMPERATURE') || '0.3')");
    tem('llm/client.js', "Config.texto('LLM_API_KEY') || null");
    tem('llm/rag.js', "Config.bruto('EMBEDDING_API_KEY') || Config.bruto('LLM_API_KEY')");
    tem('llm/rag.js', "Config.texto('EMBEDDING_PROVIDER') || 'openai'");
    tem('llm/rag.js', "Config.texto('EMBEDDING_MODEL') || 'text-embedding-3-small'");
    tem('jobs/dailyReminders.js', "parseInt(Config.texto('REMINDERS_HOUR') || '8', 10)");
    tem('jobs/dailyReminders.js', "Config.texto('TZ') || 'America/Sao_Paulo'");
    tem('mcp/server.js', "Config.texto('MCP_SERVICE_TOKEN') || null");
    tem('mcp/server.js', 'if (!SERVICE_TOKEN && Config.emProducao())');
    tem('mcp/tools.js', "Config.texto('RENOSTTER_API_URL') || 'http://localhost:3000'");
    tem('mcp/tools.js', "Config.texto('MCP_SERVICE_TOKEN') || ''");
    tem('openclaw/adapter.js', "Config.texto('RENOSTTER_API_URL') || 'http://localhost:3000'");
    tem('openclaw/adapter.js', "Config.texto('MCP_SERVICE_TOKEN') || ''");
    tem('openclaw/adapter.js', "serviceToken !== Config.bruto('MCP_SERVICE_TOKEN')");
    tem('gateways/CoraGateway.js', "config.env || Config.bruto('CORA_ENV') || 'stage'");
    tem('gateways/CoraGateway.js', "config.clientId || Config.bruto('CORA_CLIENT_ID')");
    tem('gateways/AsaasGateway.js', '!Config.emProducao()');
    tem('infra/s3.js', "Config.texto('S3_FORCE_PATH_STYLE') === 'true'");
    tem('infra/signature.js', "Config.texto('AUTENTIQUE_FOLDER_ID') || null");
});
