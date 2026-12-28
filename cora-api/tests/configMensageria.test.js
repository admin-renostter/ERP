'use strict';
// Fase 1.2, area 10 (tela de Configuracoes, WhatsApp e gateway de cobranca): configSistema, mensagens e
// pagamentos/gateways leem e gravam o ambiente pelo modulo unico e dao EXATAMENTE os mesmos valores que as
// expressoes antigas. Nada aqui precisa de banco nem de rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { stub } = require('./_stubs');
stub('database.js', { dbAll: async () => [], dbRun: async () => ({}), dbGet: async () => null });

const Config = require('../config');
const Mensagens = require('../services/mensagens');
const Gateways = require('../services/pagamentos/gateways');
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

const NOVAS = [
    'WHATSAPP_ATIVO', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN',
    'WHATSAPP_API_VERSION', 'WHATSAPP_IDIOMA',
    'WHATSAPP_MODELO_VISITA_AGENDADA', 'WHATSAPP_MODELO_LEMBRETE_VISITA', 'WHATSAPP_MODELO_COBRANCA_EMITIDA', 'WHATSAPP_MODELO_NPS_CONVITE',
    'ASAAS_API_KEY', 'ASAAS_WEBHOOK_TOKEN', 'CONTRATOS_COBRANCA_GATEWAY',
];

test('catalogo: as 14 variaveis novas estao declaradas e as chaves secretas sao sensiveis', () => {
    for (const n of NOVAS) assert.ok(Config.CATALOGO[n], `${n} fora do catalogo`);
    for (const n of ['WHATSAPP_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN', 'ASAAS_API_KEY', 'ASAAS_WEBHOOK_TOKEN']) {
        assert.equal(Config.CATALOGO[n].sensivel, true, `${n} precisa ser sensivel`);
    }
    assert.equal(Config.CATALOGO.WHATSAPP_API_VERSION.padrao, 'v21.0');
    assert.equal(Config.CATALOGO.WHATSAPP_IDIOMA.padrao, 'pt_BR');
    // vazio de proposito: o modelo usa o nome padrao do ERP quando a variavel nao existe
    for (const n of NOVAS.filter((x) => x.startsWith('WHATSAPP_MODELO_'))) assert.equal(Config.CATALOGO[n].padrao, '');
});

test('toda chave da tela de Configuracoes existe no catalogo (senao a tela quebra na partida)', () => {
    const src = ler('services/configSistema.js');
    const ini = src.indexOf('const CHAVES = {');
    const fim = src.indexOf('\n};', ini);
    const nomes = [...src.slice(ini, fim).matchAll(/^    ([A-Z][A-Z0-9_]+): \{/gm)].map((m) => m[1]);
    assert.equal(nomes.length, 23);
    const faltam = nomes.filter((n) => !Config.CATALOGO[n]);
    assert.deepEqual(faltam, []);
});

test('todo modelo de mensagem tem a variavel WHATSAPP_MODELO_<NOME> no catalogo', () => {
    const modelos = Object.keys(Mensagens.MODELOS);
    assert.equal(modelos.length, 4);
    for (const m of modelos) assert.ok(Config.CATALOGO[`WHATSAPP_MODELO_${m.toUpperCase()}`], `modelo ${m} sem variavel no catalogo`);
});

test('Config.definir e Config.remover: so variavel declarada, e respeitam o env recebido', () => {
    comEnv({ WHATSAPP_IDIOMA: undefined }, () => {
        Config.definir('WHATSAPP_IDIOMA', 'en_US');
        assert.equal(process.env.WHATSAPP_IDIOMA, 'en_US');
        assert.equal(Config.texto('WHATSAPP_IDIOMA'), 'en_US');
        Config.remover('WHATSAPP_IDIOMA');
        assert.equal(Object.prototype.hasOwnProperty.call(process.env, 'WHATSAPP_IDIOMA'), false);
        assert.equal(Config.texto('WHATSAPP_IDIOMA'), 'pt_BR');
    });
    assert.throws(() => Config.definir('NOME_QUE_NAO_EXISTE', 'x'), /não declarada/);
    assert.throws(() => Config.remover('NOME_QUE_NAO_EXISTE'), /não declarada/);
    const env = {};
    Config.definir('WHATSAPP_TOKEN', 'abc', env);
    assert.equal(env.WHATSAPP_TOKEN, 'abc');
    assert.equal(Object.prototype.hasOwnProperty.call(process.env, 'WHATSAPP_TOKEN') && process.env.WHATSAPP_TOKEN === 'abc', false);
    Config.remover('WHATSAPP_TOKEN', env);
    assert.deepEqual(env, {});
});

test('definir grava texto como o process.env sempre gravou (numero vira texto)', () => {
    comEnv({ WHATSAPP_PHONE_NUMBER_ID: undefined }, () => {
        Config.definir('WHATSAPP_PHONE_NUMBER_ID', 123456);
        assert.equal(process.env.WHATSAPP_PHONE_NUMBER_ID, '123456');
    });
});

// ---------- mensagens: mesmas respostas que as expressoes antigas ----------
const ativoAntigo = (e) => e.WHATSAPP_ATIVO === 'true' && !!e.WHATSAPP_TOKEN && !!e.WHATSAPP_PHONE_NUMBER_ID;

test('mensagens.whatsappAtivo: igual a expressao antiga em todas as combinacoes', () => {
    const ativos = [undefined, '', 'true', 'TRUE', 'false', '1'];
    const tokens = [undefined, '', 'tk'];
    const ids = [undefined, '', '99'];
    let n = 0;
    for (const a of ativos) for (const t of tokens) for (const i of ids) {
        const vars = { WHATSAPP_ATIVO: a, WHATSAPP_TOKEN: t, WHATSAPP_PHONE_NUMBER_ID: i };
        comEnv(vars, () => {
            assert.equal(Mensagens.whatsappAtivo(), ativoAntigo(vars), JSON.stringify(vars));
        });
        n++;
    }
    assert.equal(n, 54);
});

function assinar(corpo, segredo) { return 'sha256=' + crypto.createHmac('sha256', segredo).update(corpo).digest('hex'); }

test('mensagens.verificarAssinatura: sem segredo recusa, com segredo confere o HMAC', () => {
    const corpo = Buffer.from('{"entry":[]}');
    comEnv({ WHATSAPP_APP_SECRET: undefined }, () => assert.equal(Mensagens.verificarAssinatura(corpo, assinar(corpo, 'x')), false));
    comEnv({ WHATSAPP_APP_SECRET: '' }, () => assert.equal(Mensagens.verificarAssinatura(corpo, assinar(corpo, 'x')), false));
    comEnv({ WHATSAPP_APP_SECRET: 'segredo' }, () => {
        assert.equal(Mensagens.verificarAssinatura(corpo, assinar(corpo, 'segredo')), true);
        assert.equal(Mensagens.verificarAssinatura(corpo, assinar(corpo, 'outro')), false);
        assert.equal(Mensagens.verificarAssinatura(corpo, ''), false);
        assert.equal(Mensagens.verificarAssinatura(null, assinar(corpo, 'segredo')), false);
    });
});

test('mensagens.entregarWhatsapp: usa versao, idioma, modelo, numero e token do ambiente (e os padroes quando faltam)', async () => {
    const chamadas = [];
    const gravacoes = [];
    const msg = { id: 1, canal: 'whatsapp', destino: '5511999999999', modelo: 'visita_agendada', parametros_json: '["Ana"]' };
    const db = { dbAll: async () => [msg], dbRun: async (sql, p) => { gravacoes.push(p); return {}; } };
    Mensagens._usar({ fetch: async (url, opts) => { chamadas.push({ url, opts }); return { ok: true, json: async () => ({ messages: [{ id: 'wamid.1' }] }) }; } });
    try {
        const r1 = await comEnv({
            WHATSAPP_ATIVO: 'true', WHATSAPP_TOKEN: 'tk-123', WHATSAPP_PHONE_NUMBER_ID: '777',
            WHATSAPP_API_VERSION: undefined, WHATSAPP_IDIOMA: undefined, WHATSAPP_MODELO_VISITA_AGENDADA: undefined,
        }, async () => Mensagens.entregarWhatsapp(db));
        const r2 = await comEnv({
            WHATSAPP_ATIVO: 'true', WHATSAPP_TOKEN: 'tk-456', WHATSAPP_PHONE_NUMBER_ID: '888',
            WHATSAPP_API_VERSION: 'v99.0', WHATSAPP_IDIOMA: 'en_US', WHATSAPP_MODELO_VISITA_AGENDADA: 'meu_modelo',
        }, async () => Mensagens.entregarWhatsapp(db));
        assert.deepEqual(r1, { enviados: 1, falhas: 0 });
        assert.deepEqual(r2, { enviados: 1, falhas: 0 });
        const desligado = await comEnv({ WHATSAPP_ATIVO: undefined }, async () => Mensagens.entregarWhatsapp(db));
        assert.deepEqual(desligado, { desligado: true });
    } finally { Mensagens._usar({ fetch: null }); }
    assert.equal(gravacoes.length, 2);
    assert.equal(chamadas.length, 2);
    assert.equal(chamadas[0].url, 'https://graph.facebook.com/v21.0/777/messages');
    assert.equal(chamadas[0].opts.headers.Authorization, 'Bearer tk-123');
    const c0 = JSON.parse(chamadas[0].opts.body);
    assert.equal(c0.template.language.code, 'pt_BR');
    assert.equal(c0.template.name, Mensagens.MODELOS.visita_agendada.template);
    assert.equal(chamadas[1].url, 'https://graph.facebook.com/v99.0/888/messages');
    assert.equal(chamadas[1].opts.headers.Authorization, 'Bearer tk-456');
    const c1 = JSON.parse(chamadas[1].opts.body);
    assert.equal(c1.template.language.code, 'en_US');
    assert.equal(c1.template.name, 'meu_modelo');
});

// ---------- gateways: mesmas respostas que as expressoes antigas ----------
const padraoAntigo = (e, temAsaas) => {
    const env = String(e.CONTRATOS_COBRANCA_GATEWAY || '').toLowerCase();
    if (['asaas', 'cora'].includes(env)) return env;
    return temAsaas ? 'asaas' : 'cora';
};
const dbSemBanco = { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({}) };

test('gateways.padraoContratos e asaasConfigurado: iguais a expressao antiga', async () => {
    const gws = [undefined, '', 'asaas', 'ASAAS', 'Cora', 'cora', 'itau', ' asaas'];
    const chaves = [undefined, '', 'k'];
    for (const g of gws) for (const k of chaves) {
        const vars = { CONTRATOS_COBRANCA_GATEWAY: g, ASAAS_API_KEY: k };
        await comEnv(vars, async () => {
            const temAsaas = !!(vars.ASAAS_API_KEY);
            assert.equal(await Gateways.asaasConfigurado(dbSemBanco), temAsaas, JSON.stringify(vars));
            assert.equal(await Gateways.padraoContratos(dbSemBanco), padraoAntigo(vars, temAsaas), JSON.stringify(vars));
        });
    }
});

test('gateways.tokenWebhookAsaas: token do ambiente, ou null quando vazio', async () => {
    await comEnv({ ASAAS_WEBHOOK_TOKEN: undefined }, async () => assert.equal(await Gateways.tokenWebhookAsaas(dbSemBanco), null));
    await comEnv({ ASAAS_WEBHOOK_TOKEN: '' }, async () => assert.equal(await Gateways.tokenWebhookAsaas(dbSemBanco), null));
    await comEnv({ ASAAS_WEBHOOK_TOKEN: 'tok-1' }, async () => assert.equal(await Gateways.tokenWebhookAsaas(dbSemBanco), 'tok-1'));
});

// ---------- tela de Configuracoes: comportamento com banco falso (o teste com Postgres so roda na CI) ----------
test('configSistema: carregar, salvar, listar e voltarAoEnv mexem no ambiente pelo modulo unico', async () => {
    const ConfigSistema = require('../services/configSistema');
    const { encrypt } = require('../crypto');
    const sqls = [];
    const dbVazio = { dbAll: async () => [], dbRun: async (sql, p) => { sqls.push({ sql, p }); return {}; } };

    await comEnv({ ENCARGOS_CLT_PCT: '80', WHATSAPP_TOKEN: undefined, WHATSAPP_PHONE_NUMBER_ID: undefined }, async () => {
        // 1) partida: o que esta salvo passa por cima do .env; segredo volta decifrado; chave desconhecida e ignorada
        const salvo = [
            { chave: 'ENCARGOS_CLT_PCT', valor: '90', segredo: 0 },
            { chave: 'WHATSAPP_TOKEN', valor: encrypt('token-secreto-1'), segredo: 1 },
            { chave: 'DESCONHECIDA', valor: 'x', segredo: 0 },
        ];
        const aplicadas = await ConfigSistema.carregar({ dbAll: async () => salvo });
        assert.equal(aplicadas, 2);
        assert.equal(process.env.ENCARGOS_CLT_PCT, '90');
        assert.equal(process.env.WHATSAPP_TOKEN, 'token-secreto-1');
        assert.equal(Config.numero('ENCARGOS_CLT_PCT'), 90, 'o leitor enxerga o valor novo na hora');
        assert.equal(process.env.DESCONHECIDA, undefined);

        // 2) listar: segredo nunca volta para o navegador, e a origem diz de onde veio o valor
        const lista = await ConfigSistema.listar({ dbAll: async () => [{ chave: 'ENCARGOS_CLT_PCT', atualizado_em: 'ontem', atualizado_por: 'Sol' }] });
        const encargos = lista.find((l) => l.chave === 'ENCARGOS_CLT_PCT');
        const token = lista.find((l) => l.chave === 'WHATSAPP_TOKEN');
        assert.equal(encargos.origem, 'tela');
        assert.equal(encargos.valor, '90');
        assert.equal(token.valor, null);
        assert.equal(token.definido, true);
        assert.ok(!JSON.stringify(lista).includes('token-secreto-1'));

        // 3) salvar: valida, grava (segredo cifrado), vale na hora e audita so o NOME da chave
        const r = await ConfigSistema.salvar(dbVazio,
            { ENCARGOS_CLT_PCT: '95,5', WHATSAPP_TOKEN: 'token-novo-123', WHATSAPP_PHONE_NUMBER_ID: '123456789' },
            { userId: 'u1', userName: 'Sol' });
        assert.deepEqual(r.salvas, ['ENCARGOS_CLT_PCT', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']);
        assert.equal(process.env.ENCARGOS_CLT_PCT, '95.5');
        assert.equal(process.env.WHATSAPP_TOKEN, 'token-novo-123');
        assert.equal(process.env.WHATSAPP_PHONE_NUMBER_ID, '123456789');
        const gravaToken = sqls.find((s) => /INSERT INTO config_sistema/.test(s.sql) && s.p[0] === 'WHATSAPP_TOKEN');
        assert.notEqual(gravaToken.p[1], 'token-novo-123', 'segredo nao pode ir em claro para o banco');
        assert.equal(gravaToken.p[2], 1);
        const auditorias = sqls.filter((s) => /logs_auditoria/.test(s.sql));
        assert.equal(auditorias.length, 3);
        for (const a of auditorias) assert.ok(!JSON.stringify(a.p).includes('token-novo-123'), 'valor do segredo na auditoria');
        await assert.rejects(() => ConfigSistema.salvar(dbVazio, { ENCARGOS_CLT_PCT: 'abc' }, {}), /número entre/);
        assert.equal(process.env.ENCARGOS_CLT_PCT, '95.5', 'valor invalido nao pode alterar o ambiente');

        // 4) testarWhatsapp usa o ID e o token do ambiente e a versao da API do catalogo
        const vistas = [];
        ConfigSistema._usarHttp(async (url, opts) => { vistas.push({ url, auth: opts.headers.Authorization }); return { ok: true, json: async () => ({ display_phone_number: '+55 11 90000-0000' }) }; });
        try {
            const t = await ConfigSistema.testarWhatsapp();
            assert.equal(t.numero, '+55 11 90000-0000');
        } finally { ConfigSistema._usarHttp(null); }
        assert.match(vistas[0].url, /^https:\/\/graph\.facebook\.com\/v21\.0\/123456789\?fields=/);
        assert.equal(vistas[0].auth, 'Bearer token-novo-123');

        // 5) voltar ao .env: devolve o valor da partida, ou tira a variavel quando nao existia
        const volta1 = await ConfigSistema.voltarAoEnv(dbVazio, 'ENCARGOS_CLT_PCT', { userId: 'u1' });
        assert.equal(process.env.ENCARGOS_CLT_PCT, '80');
        assert.equal(volta1.origem, 'env');
        const volta2 = await ConfigSistema.voltarAoEnv(dbVazio, 'WHATSAPP_TOKEN', { userId: 'u1' });
        assert.equal(Object.prototype.hasOwnProperty.call(process.env, 'WHATSAPP_TOKEN'), false);
        assert.equal(volta2.origem, 'padrao');
        await assert.rejects(() => ConfigSistema.voltarAoEnv(dbVazio, 'NAO_EXISTE', {}), /não encontrada/);
    });
});

// ---------- guardas estaticas ----------
test('os tres servicos nao leem nem gravam process.env direto', () => {
    for (const rel of ['services/configSistema.js', 'services/mensagens.js', 'services/pagamentos/gateways.js']) {
        const src = ler(rel);
        assert.ok(!/process\.env/.test(src), `${rel} ainda usa process.env`);
        assert.ok(/require\('\.\.\/(\.\.\/)?config'\)/.test(src), `${rel} nao importa o modulo de configuracao`);
    }
});

test('configSistema grava e restaura o ambiente so por Config.definir e Config.remover', () => {
    const src = ler('services/configSistema.js');
    assert.equal((src.match(/Config\.definir\(/g) || []).length, 3, 'carregar, salvar e voltarAoEnv');
    assert.equal((src.match(/Config\.remover\(/g) || []).length, 1);
    assert.ok(src.includes('ORIGINAL[k] = Config.bruto(k);'));
    assert.ok(src.includes('const atual = Config.bruto(chave);'));
    assert.ok(src.includes("const v = Config.texto('WHATSAPP_API_VERSION');"));
});

test('mensagens: nome do modelo continua montado pelo nome do modelo, com o nome padrao como reserva', () => {
    const src = ler('services/mensagens.js');
    assert.ok(src.includes('const variavel = `WHATSAPP_MODELO_${modelo.toUpperCase()}`;'));
    assert.ok(src.includes('return Config.texto(variavel) || MODELOS[modelo].template;'));
    assert.ok(src.includes("language: { code: Config.texto('WHATSAPP_IDIOMA') }"));
});
