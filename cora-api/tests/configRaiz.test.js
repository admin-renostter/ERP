'use strict';
// Fase 1.2, area 13 (server.js, servicos da raiz, camada de banco e crypto): leem a configuracao pelo modulo
// unico e dao EXATAMENTE os mesmos valores que as expressoes antigas. Nada aqui precisa de banco nem de rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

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
const SEM = [undefined, ''];

const NOVAS = [
    'WHATSAPP_PROVIDER', 'WHATSAPP_INSTANCE', 'WHATSAPP_BASE_URL', 'WHATSAPP_FROM', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN',
    'TWILIO_WHATSAPP_FROM', 'ASAAS_AMBIENTE', 'TRUST_PROXY', 'FRONTEND_DIR', 'CRM_FRONTEND_URL', 'PORT', 'CRON_SCHEDULE',
    'DB_DRIVER', 'DB_ENCRYPTION_KEY', 'DATABASE_URL', 'PGHOST', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'PGDATABASE', 'PGSSLMODE',
    'PG_POOL_MAX', 'DB_TIMESTAMP_UTC',
];
const SENSIVEIS = ['TWILIO_AUTH_TOKEN', 'DB_ENCRYPTION_KEY', 'DATABASE_URL', 'PGPASSWORD'];

test('catalogo: as 24 variaveis novas estao declaradas, vazias por padrao, e os 4 segredos sao sensiveis', () => {
    assert.equal(NOVAS.length, 24);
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
    assert.ok(!JSON.stringify(Config.validar(env)).includes('valor-secreto'), 'um segredo apareceu no relatorio');
});

// ---------- crypto ----------
test('crypto: com chave, cifra e decifra; a chave vem de DB_ENCRYPTION_KEY', () => {
    comEnv({ DB_ENCRYPTION_KEY: 'k'.repeat(40), NODE_ENV: 'production' }, () => {
        const { encrypt, decrypt } = carregar('../crypto', {});
        const c = encrypt('segredo');
        assert.notEqual(c, 'segredo');
        assert.equal(decrypt(c), 'segredo');
    });
    // outra chave nao decifra o que a primeira cifrou
    let cifrado;
    comEnv({ DB_ENCRYPTION_KEY: 'a'.repeat(40) }, () => { cifrado = carregar('../crypto', {}).encrypt('x'); });
    comEnv({ DB_ENCRYPTION_KEY: 'b'.repeat(40) }, () => {
        let r; try { r = carregar('../crypto', {}).decrypt(cifrado); } catch (_) { r = null; }
        assert.notEqual(r, 'x');
    });
});

test('crypto: em producao, sem chave, recusa cifrar; fora de producao, usa a chave de desenvolvimento', () => {
    for (const vazio of SEM) {
        comEnv({ DB_ENCRYPTION_KEY: vazio, NODE_ENV: 'production' }, () => {
            assert.throws(() => carregar('../crypto', {}).encrypt('x'), /DB_ENCRYPTION_KEY/);
        });
        comEnv({ DB_ENCRYPTION_KEY: vazio, NODE_ENV: 'test' }, () => {
            const orig = console.warn; console.warn = () => {};
            try { const m = carregar('../crypto', {}); assert.equal(m.decrypt(m.encrypt('x')), 'x'); } finally { console.warn = orig; }
        });
    }
});

// ---------- WhatsApp ----------
test('WhatsApp: provedor, origem e instancia seguem o ambiente, com os padroes de antes', () => {
    for (const p of SEM) {
        const m = carregar('../WhatsAppService', { WHATSAPP_PROVIDER: p, WHATSAPP_FROM: undefined });
        assert.equal(m.WHATSAPP_PROVIDER, 'mock');
        assert.equal(m.WHATSAPP_FROM, null);
    }
    const m = carregar('../WhatsAppService', { WHATSAPP_PROVIDER: 'MOCK', WHATSAPP_FROM: '5511999999999' });
    assert.equal(m.WHATSAPP_PROVIDER, 'mock', 'o nome do provedor e minusculo');
    assert.equal(m.WHATSAPP_FROM, '5511999999999');
});

test('WhatsApp: provedorPermitido continua recebendo o ambiente como parametro', () => {
    const m = carregar('../WhatsAppService', { WHATSAPP_PROVIDER: undefined });
    assert.ok(/env\s*=\s*process\.env/.test(ler('WhatsAppService.js')), 'o parametro env = process.env foi trocado');
    assert.equal(typeof m.provedorPermitido, 'function');
    assert.equal(m.provedorPermitido('mock', {}), true);
});

// ---------- e-mail (SMTP) ----------
test('NotificationService: SMTP so liga com servidor e usuario; porta 465 e conexao segura', () => {
    const log = console.log; console.log = () => {};
    try {
        const NS = () => carregar('../NotificationService', {});
        comEnv({ SMTP_HOST: undefined, SMTP_USER: undefined }, () => assert.equal(new (NS())().smtpConfigured, false));
        comEnv({ SMTP_HOST: 'smtp.x.com', SMTP_USER: '' }, () => assert.equal(new (NS())().smtpConfigured, false));
        comEnv({ SMTP_HOST: 'smtp.x.com', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_PORT: undefined }, () => {
            const n = new (NS())();
            assert.equal(n.smtpConfigured, true);
            assert.equal(n.transporter.options.port, 587);
            assert.equal(n.transporter.options.secure, false);
            assert.equal(n.transporter.options.host, 'smtp.x.com');
        });
        comEnv({ SMTP_HOST: 'smtp.x.com', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_PORT: '465' }, () => {
            const n = new (NS())();
            assert.equal(n.transporter.options.port, 465);
            assert.equal(n.transporter.options.secure, true);
        });
        comEnv({ SMTP_HOST: 'smtp.x.com', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_PORT: 'abc' }, () => {
            assert.equal(new (NS())().transporter.options.port, 587, 'porta invalida volta para 587');
        });
    } finally { console.log = log; }
});

// ---------- Cora ----------
test('cora.service: ambiente desconhecido ou vazio cai no stage, como antes', () => {
    // O dotenv do modulo preenche variaveis AUSENTES a partir do .env local; por isso o "vazio" aqui e a string vazia.
    const stage = carregar('../cora.service', { CORA_ENV: 'stage' }).CORA_API_URL;
    assert.ok(stage, 'sem URL');
    for (const v of ['', 'nao-existe', 'ERP']) {
        assert.equal(carregar('../cora.service', { CORA_ENV: v }).CORA_API_URL, stage, 'CORA_ENV=' + JSON.stringify(v));
    }
});

// ---------- Postgres ----------
// O pool do Postgres nasce na primeira consulta ao Proxy, entao tudo acontece DENTRO do ambiente de teste.
// "Ausente" vira string vazia: o dotenv do modulo so preenche variaveis que nao existem no processo.
function pool(vars) {
    const base = { DATABASE_URL: '', PGHOST: '', PGUSER: '', PGPASSWORD: '', PGPORT: '', PGDATABASE: '', PGSSLMODE: '', PG_POOL_MAX: '', DB_TIMESTAMP_UTC: '' };
    return comEnv({ ...base, ...vars }, () => {
        const m = carregar('../db/postgres', {});
        const o = { ...m.pool.options };
        m.pool.end().catch(() => {});
        return o;
    });
}
test('postgres: DATABASE_URL tem prioridade; senao a conexao se monta com PGHOST, PGUSER, PGPASSWORD, PGPORT e PGDATABASE', () => {
    assert.equal(pool({ DATABASE_URL: 'postgres://a:b@c:1/d', PGHOST: 'x' }).connectionString, 'postgres://a:b@c:1/d');
    assert.equal(pool({ PGHOST: 'h', PGUSER: 'u', PGPASSWORD: 'p', PGDATABASE: 'd' }).connectionString, 'postgres://u:p@h:5432/d');
    assert.equal(pool({ PGHOST: 'h', PGUSER: 'u', PGPASSWORD: 'p', PGDATABASE: 'd', PGPORT: '6543' }).connectionString, 'postgres://u:p@h:6543/d');
    assert.equal(pool({ DATABASE_URL: '', PGHOST: 'h', PGUSER: 'u', PGPASSWORD: 'p', PGDATABASE: 'd' }).connectionString, 'postgres://u:p@h:5432/d');
});
test('postgres: SSL so e desligado com PGSSLMODE=disable; o limite do pool vem de PG_POOL_MAX (padrao 10)', () => {
    const u = { DATABASE_URL: 'postgres://a:b@c:1/d' };
    assert.equal(pool({ ...u, PGSSLMODE: 'disable' }).ssl, false);
    for (const v of ['', 'require', 'DISABLE']) assert.deepEqual(pool({ ...u, PGSSLMODE: v }).ssl, { rejectUnauthorized: false }, `PGSSLMODE=${v}`);
    assert.equal(pool({ ...u, PG_POOL_MAX: '3' }).max, 3);
    for (const v of ['', 'abc', '0']) assert.equal(pool({ ...u, PG_POOL_MAX: v }).max, 10, `PG_POOL_MAX=${v}`);
});

// ---------- guardas de texto (arquivos pesados demais para carregar aqui) ----------
const ARQUIVOS = ['server.js', 'services/pagamentos/CobrancaManager.js', 'cora.service.js', 'GarantiaNotificationService.js', 'NotificationService.js',
    'WhatsAppService.js', 'db/postgres.js', 'database.js', 'crypto.js'];

test('guarda: nenhum desses arquivos le process.env direto (so o parametro env = process.env do WhatsApp)', () => {
    for (const rel of ARQUIVOS) {
        const resto = ler(rel).split('\n').filter((l) => /process\.env/.test(l) && !/env\s*=\s*process\.env/.test(l));
        assert.deepEqual(resto, [], `${rel} ainda le process.env`);
    }
    assert.ok(/const Config = require\('\.\.?\/config'\)/.test(ler('db/postgres.js').replace('../config', './config')), 'db/postgres sem Config');
});

test('guarda: server.js mantem os padroes de porta, rotina, pasta das telas, CORS, proxy e banco', () => {
    const s = ler('server.js');
    for (const trecho of [
        "Config.texto('PORT') || 3000",
        "Config.texto('CRON_SCHEDULE') || '0 3 * * *'",
        "Config.texto('FRONTEND_DIR') || path.join(__dirname, 'public')",
        "Config.texto('CRM_FRONTEND_URL') || 'http://localhost:8080,http://127.0.0.1:8080'",
        "Config.bruto('TRUST_PROXY')",
        "Config.texto('ASAAS_AMBIENTE') || 'sandbox'",
        "Config.texto('CORA_CERT_PATH') || 'certs/certificate.pem'",
        "Config.texto('CORA_KEY_PATH') || 'certs/private-key.key'",
        "Config.bruto('CORA_ENV') || 'stage'",
        "(Config.texto('DB_DRIVER') || 'postgres').toLowerCase() === 'postgres'",
        'isStage: !Config.emProducao()',
        'status >= 500 && Config.emProducao()',
    ]) assert.ok(s.includes(trecho), `server.js perdeu: ${trecho}`);
});

test('guarda: o CSP so libera inline fora de producao', () => {
    assert.ok(/[^!]Config\.emProducao\(\) \? \[\] :/.test(ler('server.js')), 'server.js: a regra do CSP inverteu');
});

test('guarda: database, CobrancaManager, cora.service e db/postgres mantem as expressoes de antes', () => {
    assert.ok(ler('database.js').includes("(Config.texto('DB_DRIVER') || 'postgres').toLowerCase()"));
    assert.ok(ler('services/pagamentos/CobrancaManager.js').includes("Number(Config.bruto('CONTRATOS_COBRANCA_ANTECEDENCIA_DIAS") && ler('services/pagamentos/CobrancaManager.js').includes('?? 10)'), 'CobrancaManager perdeu o ?? 10');
    const c = ler('cora.service.js');
    assert.ok(c.includes("CORA_URLS[Config.bruto('CORA_ENV')] || CORA_URLS.stage"));
    assert.ok(c.includes("Config.texto('CORA_CERT_PATH') || './certs/certificate.pem'"));
    assert.ok(c.includes("Config.texto('CORA_KEY_PATH') || './certs/private-key.key'"));
    assert.ok(c.includes("params.append('client_id', Config.bruto('CORA_CLIENT_ID'))"));
    const p = ler('db/postgres.js');
    assert.ok(p.includes("Config.texto('DB_TIMESTAMP_UTC') !== 'false'"));
    assert.ok(p.indexOf("require('../config')") < p.indexOf("Config.texto('DB_TIMESTAMP_UTC')"), 'Config precisa ser carregado antes do primeiro uso');
});

test('guarda: GarantiaNotificationService e WhatsApp (Twilio, base da API) mantem os padroes', () => {
    const g = ler('GarantiaNotificationService.js');
    for (const t of ["!!(Config.texto('SMTP_HOST') && Config.texto('SMTP_USER'))", "parseInt(Config.texto('SMTP_PORT')) || 587",
        "Config.texto('SMTP_PORT') === '465'", "Config.bruto('SMTP_FROM') || Config.bruto('SMTP_USER')"]) assert.ok(g.includes(t), `Garantia perdeu: ${t}`);
    const w = ler('WhatsAppService.js');
    for (const t of ["Config.texto('WHATSAPP_BASE_URL') || 'https://api.uazapi.com'", "Config.texto('WHATSAPP_TOKEN') || null",
        "Config.texto('WHATSAPP_INSTANCE') || null", "Config.bruto('TWILIO_ACCOUNT_SID')", "Config.bruto('TWILIO_AUTH_TOKEN')",
        "Config.bruto('TWILIO_WHATSAPP_FROM') || WHATSAPP_FROM", 'Config.emProducao()']) assert.ok(w.includes(t), `WhatsApp perdeu: ${t}`);
});

test('crypto: decifrar lixo lanca erro em producao e devolve null fora dela', () => {
    const mudo = console.error; console.error = () => {};
    try {
        comEnv({ DB_ENCRYPTION_KEY: 'k'.repeat(40), NODE_ENV: 'production' }, () => {
            assert.throws(() => carregar('../crypto', {}).decrypt('aa:bb:cc'));
        });
        comEnv({ DB_ENCRYPTION_KEY: 'k'.repeat(40), NODE_ENV: 'test' }, () => {
            assert.equal(carregar('../crypto', {}).decrypt('aa:bb:cc'), null);
        });
    } finally { console.error = mudo; }
});

test('NotificationService: o remetente do e-mail e SMTP_FROM, ou o usuario SMTP quando vazio', async () => {
    const log = console.log; console.log = () => {};
    try {
        for (const [from, esperado] of [['', 'u@x.com'], ['Renostter <nao-responda@x.com>', 'Renostter <nao-responda@x.com>']]) {
            await comEnv({ SMTP_HOST: 'smtp.x.com', SMTP_USER: 'u@x.com', SMTP_PASS: 'p', SMTP_PORT: '587', SMTP_FROM: from }, async () => {
                const n = new (carregar('../NotificationService', {}))();
                let enviado = null;
                n.transporter.sendMail = async (o) => { enviado = o; return { messageId: 'm1' }; };
                await n.enviarCobranca({ to: 'c@x.com', clientName: 'Cliente', valor: 100, vencimento: '2026-12-30', barcode: '1', linhaDigitavel: '2', pdfUrl: 'http://x', pixQrCode: null, cobrancaId: 1 });
                assert.ok(enviado, 'o e-mail nao foi enviado');
                assert.equal(enviado.from, esperado);
            });
        }
    } finally { console.log = log; }
});
