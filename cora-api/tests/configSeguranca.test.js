'use strict';
// Fase 1.2, area 8 (seguranca e integracoes: senha de primeiro acesso, 2FA, push, Autentique, log de
// seguranca, PDF, lembretes e ficha do cliente): os servicos leem a configuracao pelo modulo unico e
// continuam se comportando como antes. Nada aqui precisa de banco nem de rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// Banco em memoria ANTES de carregar qualquer servico que o importe.
const { stub } = require('./_stubs');
stub('database.js', { dbAll: async () => [], dbRun: async () => ({}), dbGet: async () => null });

const Config = require('../config');
const RAIZ = path.join(__dirname, '..');

function comEnv(vars, fn) {
    const antes = {};
    for (const k of Object.keys(vars)) antes[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined;
    for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    try { return fn(); } finally {
        for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
}
/** Carrega o modulo do zero com o ambiente dado (para constantes lidas ao carregar). */
function recarregar(rel, vars) {
    return comEnv(vars, () => {
        const p = require.resolve(path.join(RAIZ, rel));
        delete require.cache[p];
        try { return require(p); } finally { delete require.cache[p]; }
    });
}
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

// ---- catalogo ----
const NOVAS = {
    NODE_ENV: ['texto', ''],
    ADMIN_EMAIL: ['texto', 'admin@renostter.com.br'],
    PDF_ENGINE: ['texto', 'auto'],
    DEFAULT_FIRST_PASSWORD: ['texto', '12345678', true],
    INVITE_TOKEN_TTL: ['texto', '72h'],
    BCRYPT_ROUNDS: ['texto', '10'],
    TWOFA_EMISSOR: ['texto', 'Renostter ERP'],
    TWOFA_OBRIGATORIO_PAPEIS: ['texto', 'superadmin,admin,financeiro'],
    SECURITY_LOG_DIR: ['texto', ''],
    DISABLE_SECURITY_LOG_FILE: ['texto', ''],
    VAPID_PUBLIC_KEY: ['texto', ''],
    VAPID_PRIVATE_KEY: ['texto', '', true],
    VAPID_SUBJECT: ['texto', 'mailto:contato@renostter.com.br'],
    AUTENTIQUE_ENDPOINT: ['texto', 'https://api.autentique.com.br/v2/graphql'],
    AUTENTIQUE_TOKEN: ['texto', '', true],
    AUTENTIQUE_SANDBOX: ['texto', ''],
};

test('catalogo: as 16 variaveis da area 8 tem tipo, padrao e segredo certos', () => {
    for (const [nome, [tipo, padrao, sensivel]] of Object.entries(NOVAS)) {
        const d = Config.CATALOGO[nome];
        assert.ok(d, `${nome} falta no catalogo`);
        assert.equal(d.tipo, tipo, `${nome}: tipo`);
        assert.equal(d.padrao, padrao, `${nome}: padrao`);
        assert.equal(!!d.sensivel, !!sensivel, `${nome}: sensivel`);
        assert.ok(d.grupo && d.descricao, `${nome}: grupo e descricao`);
    }
});

test('catalogo: validar() nunca mostra o valor de variavel sensivel', () => {
    const avisos = Config.validar({ DEFAULT_FIRST_PASSWORD: 'segredo-muito-secreto', VAPID_PRIVATE_KEY: 'chave-privada-xyz', AUTENTIQUE_TOKEN: 'token-abc-123' });
    assert.ok(!JSON.stringify(avisos).match(/segredo-muito-secreto|chave-privada-xyz|token-abc-123/));
});

// ---- senha de primeiro acesso ----
test('PasswordPolicy: senha provisoria e validade do convite vem da configuracao', () => {
    const padrao = recarregar('services/PasswordPolicy.js', { DEFAULT_FIRST_PASSWORD: undefined, INVITE_TOKEN_TTL: undefined });
    assert.equal(padrao.DEFAULT_PASSWORD, '12345678');
    assert.equal(padrao.INVITE_TOKEN_TTL, '72h');
    const vazio = recarregar('services/PasswordPolicy.js', { DEFAULT_FIRST_PASSWORD: '', INVITE_TOKEN_TTL: '' });
    assert.equal(vazio.DEFAULT_PASSWORD, '12345678', 'vazio usa o padrao, como o || de antes');
    assert.equal(vazio.INVITE_TOKEN_TTL, '72h');
    const custom = recarregar('services/PasswordPolicy.js', { DEFAULT_FIRST_PASSWORD: 'Trocar#1', INVITE_TOKEN_TTL: '1h' });
    assert.equal(custom.DEFAULT_PASSWORD, 'Trocar#1');
    assert.equal(custom.INVITE_TOKEN_TTL, '1h');
});

test('PasswordPolicy: custo do bcrypt continua lido como inteiro do texto, com padrao 10', () => {
    const src = ler('services/PasswordPolicy.js');
    assert.ok(src.includes("parseInt(Config.texto('BCRYPT_ROUNDS'), 10)"));
    for (const [v, esperado] of [[undefined, 10], ['', 10], ['4', 4], ['12', 12], ['abc', NaN], ['7.9', 7]]) {
        const lido = comEnv({ BCRYPT_ROUNDS: v }, () => parseInt(Config.texto('BCRYPT_ROUNDS'), 10));
        const antes = comEnv({ BCRYPT_ROUNDS: v }, () => parseInt(process.env.BCRYPT_ROUNDS || '10', 10));
        assert.ok(Object.is(lido, antes), `BCRYPT_ROUNDS=${JSON.stringify(v)}: ${lido} != ${antes}`);
        assert.ok(Object.is(lido, esperado), `BCRYPT_ROUNDS=${JSON.stringify(v)} deveria dar ${esperado}`);
    }
});

// ---- 2FA ----
test('DoisFatores.obrigatorio: ausente usa a lista padrao, vazio desliga, lista propria vale', () => {
    const D = require('../services/DoisFatores');
    comEnv({ TWOFA_OBRIGATORIO_PAPEIS: undefined }, () => {
        for (const r of ['superadmin', 'admin', 'financeiro']) assert.equal(D.obrigatorio(r), true, r);
        for (const r of ['tecnico', 'cliente', '', undefined]) assert.equal(D.obrigatorio(r), false, String(r));
    });
    comEnv({ TWOFA_OBRIGATORIO_PAPEIS: '' }, () => {
        for (const r of ['superadmin', 'admin', 'financeiro', 'tecnico']) assert.equal(D.obrigatorio(r), false, 'vazio desliga: ' + r);
    });
    comEnv({ TWOFA_OBRIGATORIO_PAPEIS: ' tecnico , cliente ,' }, () => {
        assert.equal(D.obrigatorio('tecnico'), true);
        assert.equal(D.obrigatorio('cliente'), true);
        assert.equal(D.obrigatorio('admin'), false);
    });
});

test('DoisFatores: nome do emissor vem da configuracao', () => {
    const src = ler('services/DoisFatores.js');
    assert.ok(src.includes("const EMISSOR = Config.texto('TWOFA_EMISSOR');"));
    assert.equal(comEnv({ TWOFA_EMISSOR: undefined }, () => Config.texto('TWOFA_EMISSOR')), 'Renostter ERP');
    assert.equal(comEnv({ TWOFA_EMISSOR: '' }, () => Config.texto('TWOFA_EMISSOR')), 'Renostter ERP');
    assert.equal(comEnv({ TWOFA_EMISSOR: 'Outra' }, () => Config.texto('TWOFA_EMISSOR')), 'Outra');
});

// ---- push ----
test('PushService: chaves VAPID aparadas, assunto padrao e desligado sem as duas chaves', () => {
    const P = require('../services/PushService');
    comEnv({ VAPID_PUBLIC_KEY: undefined, VAPID_PRIVATE_KEY: undefined, VAPID_SUBJECT: undefined }, () => {
        assert.deepEqual(P.chaves(), { publica: '', privada: '', assunto: 'mailto:contato@renostter.com.br' });
        assert.equal(P.configurado(), false);
    });
    comEnv({ VAPID_PUBLIC_KEY: '  pub  ', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: ' mailto:x@y.com ' }, () => {
        assert.deepEqual(P.chaves(), { publica: 'pub', privada: '', assunto: 'mailto:x@y.com' });
        assert.equal(P.configurado(), false, 'so uma chave nao liga o push');
    });
    comEnv({ VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: '  priv\n', VAPID_SUBJECT: '' }, () => {
        assert.deepEqual(P.chaves(), { publica: 'pub', privada: 'priv', assunto: 'mailto:contato@renostter.com.br' });
        assert.equal(P.configurado(), true);
    });
});

// ---- Autentique ----
test('AutentiqueService: endereco, token, modo simulado e sandbox vem da configuracao', () => {
    const { AutentiqueService } = require('../services/AutentiqueService');
    comEnv({ AUTENTIQUE_ENDPOINT: undefined, AUTENTIQUE_TOKEN: undefined, AUTENTIQUE_SANDBOX: undefined }, () => {
        const a = new AutentiqueService();
        assert.equal(a.endpoint, 'https://api.autentique.com.br/v2/graphql');
        assert.equal(a.token, null);
        assert.equal(a.mock, true);
        assert.equal(a.isMock, true);
        assert.equal(a.sandbox, false);
    });
    comEnv({ AUTENTIQUE_ENDPOINT: '', AUTENTIQUE_TOKEN: '', AUTENTIQUE_SANDBOX: 'TRUE' }, () => {
        const a = new AutentiqueService();
        assert.equal(a.endpoint, 'https://api.autentique.com.br/v2/graphql', 'vazio usa o padrao');
        assert.equal(a.token, null, 'token vazio continua virando null');
        assert.equal(a.sandbox, false, "so 'true' minusculo liga o sandbox");
    });
    comEnv({ AUTENTIQUE_ENDPOINT: 'http://local/graphql', AUTENTIQUE_TOKEN: 'tk', AUTENTIQUE_SANDBOX: 'true' }, () => {
        const a = new AutentiqueService();
        assert.equal(a.endpoint, 'http://local/graphql');
        assert.equal(a.token, 'tk');
        assert.equal(a.mock, false);
        assert.equal(a.sandbox, true);
    });
});

// ---- log de seguranca, PDF, lembretes, ficha: leituras equivalentes ----
test('SecurityLogger: pasta do log e as duas condicoes de nao gravar arquivo', () => {
    const src = ler('services/SecurityLogger.js');
    assert.ok(src.includes("Config.texto('SECURITY_LOG_DIR') || path.join(__dirname, '..', 'logs')"));
    assert.ok(src.includes("Config.texto('NODE_ENV') === 'test' || Config.texto('DISABLE_SECURITY_LOG_FILE') === '1'"));
    for (const [v, pula] of [[undefined, false], ['', false], ['0', false], ['1', true], [' 1', false], ['true', false]]) {
        assert.equal(comEnv({ DISABLE_SECURITY_LOG_FILE: v }, () => Config.texto('DISABLE_SECURITY_LOG_FILE') === '1'), pula, `DISABLE=${JSON.stringify(v)}`);
    }
    assert.equal(comEnv({ NODE_ENV: 'test' }, () => Config.texto('NODE_ENV') === 'test'), true);
    assert.equal(comEnv({ NODE_ENV: 'production' }, () => Config.texto('NODE_ENV') === 'test'), false);
    assert.equal(comEnv({ SECURITY_LOG_DIR: '' }, () => Config.texto('SECURITY_LOG_DIR') || 'padrao'), 'padrao');
    assert.equal(comEnv({ SECURITY_LOG_DIR: '/var/log/x' }, () => Config.texto('SECURITY_LOG_DIR') || 'padrao'), '/var/log/x');
});

test('PdfGenerator e ReminderService: producao pela configuracao, motor e e-mail do admin com padrao', () => {
    assert.ok(ler('services/PdfGenerator.js').includes("const IS_PROD = Config.emProducao();"));
    assert.ok(ler('services/PdfGenerator.js').includes("const PDF_ENGINE = Config.texto('PDF_ENGINE');"));
    assert.ok(ler('services/ReminderService.js').includes("const IS_PROD = Config.emProducao();"));
    assert.ok(ler('services/ReminderService.js').includes("const adminEmail = Config.texto('ADMIN_EMAIL');"));
    assert.equal(comEnv({ PDF_ENGINE: undefined }, () => Config.texto('PDF_ENGINE')), 'auto');
    assert.equal(comEnv({ PDF_ENGINE: 'pdfkit' }, () => Config.texto('PDF_ENGINE')), 'pdfkit');
    assert.equal(comEnv({ ADMIN_EMAIL: '' }, () => Config.texto('ADMIN_EMAIL')), 'admin@renostter.com.br');
    assert.equal(comEnv({ ADMIN_EMAIL: 'a@b.com' }, () => Config.texto('ADMIN_EMAIL')), 'a@b.com');
    assert.equal(comEnv({ NODE_ENV: 'production' }, () => Config.emProducao()), true);
    assert.equal(comEnv({ NODE_ENV: 'Production' }, () => Config.emProducao()), false);
});

test('ficha do cliente: endereco do CRM sem barra no fim; token ausente continua indefinido na chamada', () => {
    const src = ler('services/clientes/ficha.js');
    assert.ok(src.includes("String(Config.texto('CRM_API_URL')).replace("));
    assert.ok(src.includes("Bearer ${Config.bruto('CRM_API_TOKEN')}"), 'o cabecalho continua usando o valor cru');
    assert.ok(src.includes("c.crm_contato_id && Config.texto('CRM_API_TOKEN')"));
    assert.equal(comEnv({ CRM_API_URL: 'https://crm.x.com///' }, () => String(Config.texto('CRM_API_URL')).replace(/\/+$/, '')), 'https://crm.x.com');
    assert.equal(comEnv({ CRM_API_URL: undefined }, () => String(Config.texto('CRM_API_URL')).replace(/\/+$/, '')), 'https://crm.renostter.com');
    assert.equal(comEnv({ CRM_API_TOKEN: undefined }, () => !!Config.texto('CRM_API_TOKEN')), false);
    assert.equal(comEnv({ CRM_API_TOKEN: 'abc' }, () => !!Config.texto('CRM_API_TOKEN')), true);
});

// ---- guardas estaticas ----
const ARQUIVOS = [
    'services/PasswordPolicy.js', 'services/PdfGenerator.js', 'services/ReminderService.js', 'services/SecurityLogger.js',
    'services/DoisFatores.js', 'services/PushService.js', 'services/AutentiqueService.js', 'services/clientes/ficha.js',
];
test('guarda: os 8 servicos da area 8 nao leem mais process.env e usam o modulo unico', () => {
    for (const rel of ARQUIVOS) {
        const src = ler(rel);
        assert.ok(!/process\.env/.test(src), `${rel} ainda le process.env`);
        assert.ok(/^const Config = require\('(\.\.\/)+config'\);/m.test(src), `${rel} nao importa o modulo unico`);
    }
});
