'use strict';
// Fase 1.2, area do CRM (avisos de contrato, inadimplentes, propostas, espelho do funil, painel comercial e
// webhook de venda ganha): o leitor novo acimaDeZero e os leitores ja existentes equivalem EXATAMENTE as
// expressoes que substituiram, e os servicos migrados continuam se comportando como antes. Sem banco e sem
// rede: cada servico recebe um fetch falso e o teste confere o que ele PEDIRIA (endereco, cabecalho, corpo).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const { stub } = require('./_stubs');

// A rota do webhook carrega o banco ao ser importada. Na CI so existe Postgres (o binario do sqlite3 nao e
// compilado), entao o banco e substituido por um falso ANTES de qualquer import do projeto. Nenhum caso
// deste arquivo consulta o banco: so os caminhos que respondem antes dele (503 e 401).
stub('database', { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({}) });

const Config = require('../config');
const AvisarCrm = require('../services/crm/avisarCrm');
const InadimplentesCrm = require('../services/crm/inadimplentesCrm');
const PropostasCrm = require('../services/crm/propostasCrm');
const EspelhoFunil = require('../services/comercial/espelhoFunil');

const RAIZ = path.join(__dirname, '..');
const VALORES = [undefined, '', ' ', '0', '1', '2', '5', '30', '-3', '2.5', 'abc', '1e1', ' 7 ', 'Infinity', '-Infinity', 'NaN', '0x10', '1,5'];
const TEXTOS = [undefined, '', ' ', 'abc', '0', 'Inadimplente', ' DEVEDOR ', 'x'.repeat(60), 'https://crm.x.com/', 'http://a:1///', 'tnt_x'];

function comEnv(vars, fn) {
    const antes = {};
    for (const k of Object.keys(vars)) antes[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined;
    for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    try { return fn(); } finally {
        for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
}
// versao para funcoes assincronas: o ambiente so volta ao normal depois que a promessa termina
async function comEnvAsync(vars, fn) {
    const antes = {};
    for (const k of Object.keys(vars)) antes[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined;
    for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    try { return await fn(); } finally {
        for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
}
const um = (nome, v, fn) => comEnv({ [nome]: v }, fn);
const rotulo = (v) => (v === undefined ? 'ausente' : JSON.stringify(v));
const mesmo = (a, b, msg) => assert.ok(Object.is(a, b), `${msg}: esperava ${String(b)} e veio ${String(a)}`);
const respostaErro = () => ({ ok: false, status: 500, text: async () => '' });
const falha = async (fn) => { try { await fn(); } catch (_) { /* o fetch falso responde 500 de proposito */ } };

// ---- as expressoes ORIGINAIS, copiadas dos arquivos antes da migracao ----
const TEXTO_ORIGINAL = {
    CRM_API_URL: 'https://crm.renostter.com', CRM_ETIQUETA_INADIMPLENTE: 'inadimplente', CRM_WEBHOOK_TENANT: 'tnt_default',
    // sem padrao no codigo antigo: so a conta de "tem valor ou nao"
    CRM_API_TOKEN: '', CRM_ETAPA_FECHOU_ID: '', CRM_ETAPA_NEGOCIANDO_ID: '', CRM_CAMPO_ERP: '', CRM_WEBHOOK_SECRET: '',
};
const diasAntigo = (v) => (Number(v) > 0 ? Number(v) : 5); // services/comercial/painel.js (INADIMPLENCIA_DIAS)
const etiquetaAntiga = (v) => String(v || 'inadimplente').trim().toLowerCase().slice(0, 40); // inadimplentesCrm.js
function corpoAntigo(evento, contrato, agora, env) { // avisarCrm.js
    const dataBr = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const corpo = {};
    const fechou = evento === 'assinado';
    const etapa = fechou ? env.CRM_ETAPA_FECHOU_ID : env.CRM_ETAPA_NEGOCIANDO_ID;
    if (etapa) corpo.stage_id = etapa;
    if (env.CRM_CAMPO_ERP) {
        const texto = fechou ? `Contrato ${contrato.id} assinado em ${dataBr(agora)} (ERP)`
            : `Contrato ${contrato.id} ${evento === 'recusado' ? 'recusado pelo cliente' : 'sem assinatura no prazo'} em ${dataBr(agora)} (ERP)`;
        corpo.custom_fields = { [env.CRM_CAMPO_ERP]: texto };
    }
    return corpo;
}

test('texto(): cada variavel do CRM equivale a "env || padrao antigo" para todos os valores', () => {
    for (const [nome, padrao] of Object.entries(TEXTO_ORIGINAL)) {
        for (const v of TEXTOS) {
            assert.equal(um(nome, v, () => Config.texto(nome)), v || padrao, `${nome}=${rotulo(v)}`);
        }
    }
});

test('acimaDeZero(): INADIMPLENCIA_DIAS equivale a "Number(v) > 0 ? Number(v) : 5" para todos os valores, inclusive Infinity', () => {
    for (const v of VALORES) {
        mesmo(um('INADIMPLENCIA_DIAS', v, () => Config.acimaDeZero('INADIMPLENCIA_DIAS')), diasAntigo(v), rotulo(v));
    }
    // o motivo de existir um leitor proprio: "positivo" recusa Infinity e a expressao antiga aceitava
    assert.equal(Config.acimaDeZero('INADIMPLENCIA_DIAS', { INADIMPLENCIA_DIAS: 'Infinity' }), Infinity);
});

test('acimaDeZero(): aceita o parametro env, exige tipo certo e validar() avisa so valor preenchido e invalido', () => {
    assert.equal(Config.acimaDeZero('INADIMPLENCIA_DIAS', { INADIMPLENCIA_DIAS: '12' }), 12);
    assert.equal(Config.acimaDeZero('INADIMPLENCIA_DIAS', {}), 5);
    assert.throws(() => Config.positivo('INADIMPLENCIA_DIAS'), /acimaDeZero/);
    assert.throws(() => Config.acimaDeZero('CRM_API_URL'), /"texto"/);
    const avisos = (v) => Config.validar({ INADIMPLENCIA_DIAS: v }).filter((a) => a.nome === 'INADIMPLENCIA_DIAS');
    assert.equal(avisos('abc').length, 1);
    assert.equal(avisos('0').length, 1);
    assert.equal(avisos('-2').length, 1);
    assert.equal(avisos('').length, 0, 'vazio cai no padrao sem aviso');
    assert.equal(avisos('3').length, 0);
});

test('o catalogo repete os padroes do codigo antigo e marca o segredo do webhook e o token como sensiveis', () => {
    for (const [nome, padrao] of Object.entries(TEXTO_ORIGINAL)) {
        assert.equal(Config.CATALOGO[nome].tipo, 'texto', nome);
        assert.equal(Config.CATALOGO[nome].padrao, padrao, `${nome}: padrao do catalogo difere do codigo antigo`);
    }
    assert.equal(Config.CATALOGO.INADIMPLENCIA_DIAS.tipo, 'acimaDeZero');
    assert.equal(Config.CATALOGO.INADIMPLENCIA_DIAS.padrao, 5);
    for (const nome of ['CRM_API_TOKEN', 'CRM_WEBHOOK_SECRET']) assert.equal(Config.CATALOGO[nome].sensivel, true, `${nome} devia ser sensivel`);
});

// ---- avisos de contrato ao CRM ----

test('AvisarCrm.corpoDo: mesmo corpo de antes para todas as combinacoes de etapa, campo e evento', () => {
    const agora = new Date('2026-12-27T15:00:00Z');
    const contrato = { id: 'ctr_1' };
    const op = [undefined, '', 'cf_erp'];
    const etapas = [undefined, '', 'etp_12'];
    for (const evento of ['assinado', 'recusado', 'vencido']) for (const f of etapas) for (const n of etapas) for (const campo of op) {
        const env = { CRM_ETAPA_FECHOU_ID: f, CRM_ETAPA_NEGOCIANDO_ID: n, CRM_CAMPO_ERP: campo };
        const agoraCorpo = comEnv(env, () => AvisarCrm.corpoDo(evento, contrato, agora));
        assert.deepEqual(agoraCorpo, corpoAntigo(evento, contrato, agora, env), `${evento} fechou=${rotulo(f)} negociando=${rotulo(n)} campo=${rotulo(campo)}`);
    }
});

test('AvisarCrm.configurado(): so com token preenchido', () => {
    for (const t of [undefined, '', ' ', 'tok']) assert.equal(um('CRM_API_TOKEN', t, () => AvisarCrm.configurado()), !!t, rotulo(t));
});

test('AvisarCrm.enviarPendentes: sem token nao chama o CRM; com token usa o endereco e o token do ambiente', async () => {
    const pedidos = [];
    AvisarCrm._usarFetch(async (url, opts) => { pedidos.push({ url, opts }); return { ok: true, status: 200, text: async () => '' }; });
    const item = { id: 'crs_1', tenant_id: 't1', contrato_id: 'ctr_1', lead_id: 'L 1', evento: 'assinado', corpo_json: '{"stage_id":"e1"}', tentativas: 0 };
    const db = { dbAll: async () => [item], dbRun: async () => ({ changes: 1 }), dbGet: async () => null };
    try {
        const sem = await comEnvAsync({ CRM_API_TOKEN: undefined }, () => AvisarCrm.enviarPendentes(db));
        assert.deepEqual(sem, { enviados: 0, motivo: 'crm_nao_configurado' });
        assert.equal(pedidos.length, 0);
        await comEnvAsync({ CRM_API_TOKEN: 'tok-1', CRM_API_URL: 'http://crm.teste///' }, () => falha(() => AvisarCrm.enviarPendentes(db)));
        assert.equal(pedidos.length, 1);
        assert.equal(pedidos[0].url, 'http://crm.teste/api/v1/leads/L%201');
        assert.equal(pedidos[0].opts.method, 'PATCH');
        assert.equal(pedidos[0].opts.headers.Authorization, 'Bearer tok-1');
        assert.equal(pedidos[0].opts.body, '{"stage_id":"e1"}');
        await comEnvAsync({ CRM_API_TOKEN: 'tok-2', CRM_API_URL: undefined }, () => falha(() => AvisarCrm.enviarPendentes(db)));
        assert.equal(pedidos[1].url, 'https://crm.renostter.com/api/v1/leads/L%201');
    } finally { AvisarCrm._usarFetch(); }
});

// ---- inadimplentes ----

test('InadimplentesCrm.etiqueta(): mesma etiqueta de antes (minuscula, sem espacos nas pontas, ate 40 letras)', () => {
    for (const v of TEXTOS) assert.equal(um('CRM_ETIQUETA_INADIMPLENTE', v, () => InadimplentesCrm.etiqueta()), etiquetaAntiga(v), rotulo(v));
});

// ---- propostas do CRM ----

test('PropostasCrm: configurado() segue o token; doNegocio sem token devolve [] sem chamar o CRM', async () => {
    for (const t of [undefined, '', 'tok']) assert.equal(um('CRM_API_TOKEN', t, () => PropostasCrm.configurado()), !!t, rotulo(t));
    const pedidos = [];
    PropostasCrm._usarFetch(async (url, opts) => { pedidos.push({ url, opts }); return respostaErro(); });
    try {
        assert.deepEqual(await comEnvAsync({ CRM_API_TOKEN: undefined }, () => PropostasCrm.doNegocio('L1')), []);
        assert.equal(pedidos.length, 0);
        await comEnvAsync({ CRM_API_TOKEN: 'tok-p', CRM_API_URL: 'http://crm.p///' }, () => falha(() => PropostasCrm.doNegocio('L 9', { status: 'aceita' })));
        assert.equal(pedidos[0].url, 'http://crm.p/api/v1/proposals?lead_id=L%209&status=aceita');
        assert.equal(pedidos[0].opts.headers.Authorization, 'Bearer tok-p');
    } finally { PropostasCrm._usarFetch(); }
});

// ---- espelho do funil (MCP do CRM) ----

test('EspelhoFunil.ferramenta: sem token falha com SEM_TOKEN; com token usa o endereco /api/mcp do ambiente', async () => {
    const pedidos = [];
    EspelhoFunil._usarFetch(async (url, opts) => { pedidos.push({ url, opts }); return respostaErro(); });
    try {
        for (const t of [undefined, '']) {
            await comEnvAsync({ CRM_API_TOKEN: t }, async () => {
                await assert.rejects(() => EspelhoFunil.ferramenta('listar', {}), (e) => e.code === 'SEM_TOKEN');
            });
        }
        assert.equal(pedidos.length, 0);
        await comEnvAsync({ CRM_API_TOKEN: 'tok-m', CRM_API_URL: 'http://mcp.crm///' }, () => falha(() => EspelhoFunil.ferramenta('listar', {})));
        assert.equal(pedidos[0].url, 'http://mcp.crm/api/mcp');
        assert.equal(pedidos[0].opts.headers.Authorization, 'Bearer tok-m');
        await comEnvAsync({ CRM_API_TOKEN: 'tok-m', CRM_API_URL: undefined }, () => falha(() => EspelhoFunil.ferramenta('listar', {})));
        assert.equal(pedidos[1].url, 'https://crm.renostter.com/api/mcp');
    } finally { EspelhoFunil._usarFetch(); }
});

test('EspelhoFunil.sincronizar: sem token devolve "sem_token" sem tocar no banco', async () => {
    const db = new Proxy({}, { get() { throw new Error('nao devia usar o banco'); } });
    for (const t of [undefined, '']) {
        assert.deepEqual(await comEnvAsync({ CRM_API_TOKEN: t }, () => EspelhoFunil.sincronizar(db)), { resultado: 'sem_token' }, rotulo(t));
    }
});

// ---- webhook de venda ganha (rota de verdade, sem banco) ----

async function chamarWebhook(env, cabecalhos = {}) {
    const app = express();
    app.use(express.json());
    app.use('/', require('../routes/crm-webhook'));
    const servidor = http.createServer(app);
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
    try {
        return await comEnvAsync(env, async () => {
            const r = await fetch(`http://127.0.0.1:${servidor.address().port}/`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cabecalhos }, body: '{"event":"lead.won"}' });
            return { status: r.status, corpo: await r.json().catch(() => ({})) };
        });
    } finally { await new Promise((ok) => servidor.close(ok)); }
}

test('rota /api/webhooks/crm: sem segredo responde 503; com segredo e sem assinatura valida responde 401', async () => {
    for (const s of [undefined, '']) {
        const r = await chamarWebhook({ CRM_WEBHOOK_SECRET: s });
        assert.equal(r.status, 503, `segredo ${rotulo(s)}`);
        assert.ok(String(r.corpo.error).includes('CRM_WEBHOOK_SECRET'));
    }
    const r = await chamarWebhook({ CRM_WEBHOOK_SECRET: 'segredo-de-teste' });
    assert.equal(r.status, 401, 'o segredo foi lido e a assinatura ausente foi recusada');
});

// ---- guardas de area ----

test('a area do CRM nao le process.env: tudo passa pelo modulo de configuracao', () => {
    const arquivos = ['services/crm/avisarCrm.js', 'services/crm/inadimplentesCrm.js', 'services/crm/propostasCrm.js', 'routes/crm-webhook.js', 'services/comercial/espelhoFunil.js', 'services/comercial/painel.js'];
    for (const rel of arquivos) {
        const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        assert.ok(!/process\.env/.test(src), `${rel} ainda le process.env`);
        assert.ok(/require\('(\.\.\/)+config'\)/.test(src), `${rel} nao importa o modulo de configuracao`);
        assert.ok(/\bConfig\.(texto|acimaDeZero|bruto)\(/.test(src), `${rel} nao usa o modulo de configuracao`);
    }
});

test('pontos que so rodam com banco ou rede real continuam lendo a variavel certa (painel, inadimplentes, webhook)', () => {
    const painel = fs.readFileSync(path.join(RAIZ, 'services/comercial/painel.js'), 'utf8');
    assert.ok(painel.includes("const dias = Config.acimaDeZero('INADIMPLENCIA_DIAS');"), 'dias de inadimplencia do painel');
    assert.ok(painel.includes("String(Config.texto('CRM_API_URL')).replace("), 'endereco do CRM no painel');
    assert.ok(painel.includes("Bearer ${Config.bruto('CRM_API_TOKEN')}"), 'token cru no painel');
    assert.ok(painel.includes("const temToken = !!Config.texto('CRM_API_TOKEN');"), 'checagem do token no painel');
    const inad = fs.readFileSync(path.join(RAIZ, 'services/crm/inadimplentesCrm.js'), 'utf8');
    assert.ok(inad.includes("String(Config.texto('CRM_API_URL')).replace("), 'endereco do CRM nos inadimplentes');
    assert.ok(inad.includes("Bearer ${Config.bruto('CRM_API_TOKEN')}"), 'token cru nos inadimplentes');
    assert.ok(inad.includes("const configurado = () => !!Config.texto('CRM_API_TOKEN');"), 'checagem do token nos inadimplentes');
    const hook = fs.readFileSync(path.join(RAIZ, 'routes/crm-webhook.js'), 'utf8');
    assert.ok(hook.includes("tenantId: Config.texto('CRM_WEBHOOK_TENANT')"), 'tenant do webhook');
    assert.ok(hook.includes("const segredo = Config.texto('CRM_WEBHOOK_SECRET');"), 'segredo do webhook');
});
