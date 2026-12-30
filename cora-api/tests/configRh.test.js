'use strict';
// Fase 1.2, area do RH (contratos do RH, avisos, eventos para o n8n, integracao com o site de Carreiras,
// armazenamento de arquivos e webhook da Autentique): cada leitura migrada equivale EXATAMENTE a expressao
// que substituiu, e os servicos continuam se comportando como antes. Sem banco e sem rede: fetch, banco e
// pasta de upload sao falsos ou temporarios.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { stub } = require('./_stubs');

// A rota do webhook importa o banco e os contratos do RH ao carregar. Na CI so existe Postgres (o binario do
// sqlite3 nao e compilado), entao os dois viram falsos ANTES de qualquer import do projeto.
stub('database', { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({}) });
stub('services/rh/contratos', {});

const Config = require('../config');
const Eventos = require('../services/rh/eventos');
const Integ = require('../services/rh/integracao');
const Notificar = require('../services/rh/notificarSite');
const Storage = require('../services/rh/storage');
const WebhookAut = require('../routes/rh-autentique-webhook');

const RAIZ = path.join(__dirname, '..');
const TEXTOS = [undefined, '', ' ', 'abc', '0', 'https://x.com/', 'http://a:1///', 'Acme LTDA', 'SP', 'Rio de Janeiro'];
const AMBIENTES = [undefined, '', 'production', 'Production', 'development', 'test'];

function comEnv(vars, fn) {
    const antes = {};
    for (const k of Object.keys(vars)) antes[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined;
    for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    try { return fn(); } finally {
        for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
}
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
const agoraSeg = () => Math.floor(Date.now() / 1000);

// ---- as expressoes ORIGINAIS, copiadas dos arquivos antes da migracao ----
const TEXTO_ORIGINAL = {
    ERP_PUBLIC_URL: 'https://erp.renostter.com', RH_UPLOAD_DIR: '/app/uploads/rh', CARREIRAS_INTERNAL_URL: '',
    N8N_WEBHOOK_URL: '', RH_EVENTS_SECRET: '', RH_INTEGRATION_SECRET: '', AUTENTIQUE_WEBHOOK_SECRET: '',
};
const EMPRESA_ANTIGA = { // contratos.js (RH): "env || reserva"
    COMPANY_NAME: (v) => v || 'Renostter', COMPANY_CNPJ: (v) => v || '__.___.___/____-__', COMPANY_ADDRESS: (v) => v || '',
    COMPANY_CITY: (v) => v || 'São Paulo', COMPANY_STATE: (v) => v || 'SP',
};
const EMPRESA_NOVA = {
    COMPANY_NAME: () => Config.texto('COMPANY_NAME'), COMPANY_CNPJ: () => Config.texto('COMPANY_CNPJ') || '__.___.___/____-__',
    COMPANY_ADDRESS: () => Config.texto('COMPANY_ADDRESS'), COMPANY_CITY: () => Config.texto('COMPANY_CITY') || 'São Paulo',
    COMPANY_STATE: () => Config.texto('COMPANY_STATE') || 'SP',
};

test('texto(): cada variavel do RH equivale a "env || padrao antigo" para todos os valores', () => {
    for (const [nome, padrao] of Object.entries(TEXTO_ORIGINAL)) {
        for (const v of TEXTOS) assert.equal(um(nome, v, () => Config.texto(nome)), v || padrao, `${nome}=${rotulo(v)}`);
    }
});

test('dados da empresa e representante: a leitura nova mais a reserva do ponto de uso equivalem ao "env || reserva" antigo', () => {
    for (const [nome, antiga] of Object.entries(EMPRESA_ANTIGA)) {
        for (const v of TEXTOS) assert.equal(um(nome, v, () => EMPRESA_NOVA[nome]()), antiga(v), `${nome}=${rotulo(v)}`);
    }
    for (const nome of ['RH_REPRESENTANTE_NOME', 'RH_REPRESENTANTE_EMAIL']) {
        for (const v of TEXTOS) assert.equal(um(nome, v, () => Config.texto(nome) || 'aprovador'), v || 'aprovador', `${nome}=${rotulo(v)}`);
    }
});

test('emProducao(): equivale a "NODE_ENV === production" e o webhook usa a negacao exata', () => {
    for (const v of AMBIENTES) {
        assert.equal(um('NODE_ENV', v, () => Config.emProducao()), v === 'production', rotulo(v));
        assert.equal(um('NODE_ENV', v, () => !Config.emProducao()), v !== 'production', rotulo(v));
    }
});

test('o catalogo repete os padroes antigos e marca os segredos do RH como sensiveis', () => {
    for (const [nome, padrao] of Object.entries(TEXTO_ORIGINAL)) {
        assert.equal(Config.CATALOGO[nome].tipo, 'texto', nome);
        assert.equal(Config.CATALOGO[nome].padrao, padrao, `${nome}: padrao do catalogo difere do codigo antigo`);
    }
    for (const nome of ['RH_EVENTS_SECRET', 'RH_INTEGRATION_SECRET', 'AUTENTIQUE_WEBHOOK_SECRET']) {
        assert.equal(Config.CATALOGO[nome].sensivel, true, `${nome} devia ser sensivel`);
    }
    for (const nome of ['ERP_PUBLIC_URL', 'N8N_WEBHOOK_URL', 'CARREIRAS_INTERNAL_URL', 'RH_UPLOAD_DIR']) {
        assert.ok(!Config.CATALOGO[nome].sensivel, `${nome} nao e segredo`);
    }
});

// ---- eventos para o n8n ----

const EVENTO = { id: 'evs_1', tipo: 'rh.contrato.enviado', created_at: '2026-12-27T10:00:00Z', payload_json: '{"contrato":"ctr_1"}', tentativas: 0 };
function dbDeEventos() {
    const chamadas = [];
    return { chamadas, dbAll: async () => [{ ...EVENTO }], dbRun: async (sql, p) => { chamadas.push({ sql, p }); return {}; } };
}
const dbProibido = new Proxy({}, { get() { throw new Error('nao devia tocar no banco'); } });

test('Eventos.entregar: sem endereco do n8n ou sem segredo nao toca no banco nem na rede', async () => {
    const pedidos = [];
    const fetchImpl = async (...a) => { pedidos.push(a); return { ok: true, status: 200 }; };
    for (const [url, segredo] of [[undefined, 'seg'], ['https://n8n.teste', undefined], [undefined, undefined], ['', 'seg'], ['https://n8n.teste', '']]) {
        const r = await comEnvAsync({ N8N_WEBHOOK_URL: url, RH_EVENTS_SECRET: segredo }, () => Eventos.entregar(dbProibido, { fetchImpl }));
        assert.deepEqual(r, { enviados: 0, falhas: 0, desistidos: 0 }, `${rotulo(url)} / ${rotulo(segredo)}`);
    }
    assert.equal(pedidos.length, 0);
});

test('Eventos.entregar: com endereco e segredo do ambiente envia o evento assinado e le o ambiente a cada chamada', async () => {
    const agora = new Date('2026-12-27T12:00:00Z');
    for (const [url, esperado] of [['https://n8n.teste/webhook/rh///', 'https://n8n.teste/webhook/rh/contrato-enviado'], ['http://outro:5678', 'http://outro:5678/contrato-enviado']]) {
        const db = dbDeEventos();
        const pedidos = [];
        const fetchImpl = async (u, opts) => { pedidos.push({ u, opts }); return { ok: true, status: 200 }; };
        const r = await comEnvAsync({ N8N_WEBHOOK_URL: url, RH_EVENTS_SECRET: 'seg-n8n' }, () => Eventos.entregar(db, { agora, fetchImpl }));
        assert.deepEqual(r, { enviados: 1, falhas: 0, desistidos: 0 });
        assert.equal(pedidos[0].u, esperado);
        const ts = Math.floor(agora.getTime() / 1000);
        assert.equal(pedidos[0].opts.headers['X-RH-Timestamp'], String(ts));
        assert.equal(pedidos[0].opts.headers['X-RH-Signature'], Eventos.assinar('seg-n8n', ts, pedidos[0].opts.body));
        assert.equal(pedidos[0].opts.headers['X-RH-Evento'], 'evs_1');
        assert.match(db.chamadas[0].sql, /UPDATE rh_eventos_saida SET entregue_em/);
    }
});

test('Eventos.entregar: falha do n8n reagenda com a espera de sempre (1 minuto na primeira)', async () => {
    const agora = new Date('2026-12-27T12:00:00Z');
    const db = dbDeEventos();
    const r = await comEnvAsync({ N8N_WEBHOOK_URL: 'https://n8n.teste', RH_EVENTS_SECRET: 's' }, () => Eventos.entregar(db, { agora, fetchImpl: async () => ({ ok: false, status: 502 }) }));
    assert.deepEqual(r, { enviados: 0, falhas: 1, desistidos: 0 });
    assert.deepEqual(db.chamadas[0].p.slice(0, 1), [1]);
    assert.equal(db.chamadas[0].p[1].getTime(), agora.getTime() + 60000);
    assert.equal(db.chamadas[0].p[2], 'HTTP 502');
});

// ---- aviso de vagas ao site de Carreiras ----

async function comFetchFalso(fn) {
    const pedidos = [];
    const original = global.fetch;
    global.fetch = async (u, opts) => { pedidos.push({ u, opts }); return { ok: true, status: 200 }; };
    try { await fn(); } finally { global.fetch = original; }
    return pedidos;
}

test('Notificar.avisarVagasMudaram: sem endereco ou sem segredo nao chama o site', async () => {
    for (const [base, segredo] of [[undefined, 'seg'], ['', 'seg'], ['https://site.teste', undefined], ['https://site.teste', ''], [undefined, undefined]]) {
        const pedidos = await comFetchFalso(() => comEnvAsync({ CARREIRAS_INTERNAL_URL: base, RH_INTEGRATION_SECRET: segredo }, () => Notificar.avisarVagasMudaram()));
        assert.equal(pedidos.length, 0, `${rotulo(base)} / ${rotulo(segredo)}`);
    }
});

test('Notificar.avisarVagasMudaram: com os dois, chama o endereco sem barras finais com a assinatura do segredo do ambiente', async () => {
    for (const [base, esperado] of [['https://site.teste///', 'https://site.teste' + Notificar.CAMINHO], ['http://interno:3000', 'http://interno:3000' + Notificar.CAMINHO]]) {
        const pedidos = await comFetchFalso(() => comEnvAsync({ CARREIRAS_INTERNAL_URL: base, RH_INTEGRATION_SECRET: 'seg-site' }, () => Notificar.avisarVagasMudaram()));
        assert.equal(pedidos.length, 1);
        assert.equal(pedidos[0].u, esperado);
        assert.equal(pedidos[0].opts.method, 'POST');
        const ts = Number(pedidos[0].opts.headers['X-RH-Timestamp']);
        assert.equal(pedidos[0].opts.headers['X-RH-Signature'], Integ.assinar({ segredo: 'seg-site', ts, metodo: 'POST', caminho: Notificar.CAMINHO, hashCorpo: Integ.sha256hex('') }));
    }
});

// ---- assinatura da integracao (site e n8n) ----

function pedidoAssinado(segredo, { metodo = 'GET', url = '/api/rh/integracao/vagas', ts = agoraSeg() } = {}) {
    const sig = Integ.assinar({ segredo, ts, metodo, caminho: url, hashCorpo: Integ.sha256hex('') });
    return { method: metodo, originalUrl: url, headers: { 'x-rh-timestamp': String(ts), 'x-rh-signature': sig } };
}
const falhaCom = (codigo, status) => (e) => e.code === codigo && e.status === status;

test('Integ: o segredo padrao e RH_INTEGRATION_SECRET lido a cada chamada; sem ele a integracao fica desativada (503)', () => {
    const req = pedidoAssinado('seg-site');
    comEnv({ RH_INTEGRATION_SECRET: undefined }, () => assert.throws(() => Integ.conferirCabecalhos(req), falhaCom('RH_INTEGRACAO_DESATIVADA', 503)));
    comEnv({ RH_INTEGRATION_SECRET: '' }, () => assert.throws(() => Integ.conferirCabecalhos(req), falhaCom('RH_INTEGRACAO_DESATIVADA', 503)));
    comEnv({ RH_INTEGRATION_SECRET: 'seg-site' }, () => assert.equal(Integ.conferirCabecalhos(req).sig, req.headers['x-rh-signature']));
    comEnv({ RH_INTEGRATION_SECRET: 'seg-site' }, () => Integ.verificarAssinatura(req, Integ.sha256hex('')));
    comEnv({ RH_INTEGRATION_SECRET: 'outro-segredo' }, () => assert.throws(() => Integ.verificarAssinatura(req, Integ.sha256hex('')), falhaCom('RH_ASSINATURA_INVALIDA', 401)));
});

test('Integ: o argumento explicito (segredo do n8n) manda; undefined volta para o segredo do site', () => {
    const doN8n = pedidoAssinado('seg-n8n');
    const doSite = pedidoAssinado('seg-site');
    comEnv({ RH_INTEGRATION_SECRET: 'seg-site', RH_EVENTS_SECRET: 'seg-n8n' }, () => {
        Integ.verificarAssinatura(doN8n, Integ.sha256hex(''), undefined, Config.bruto('RH_EVENTS_SECRET'));
        assert.throws(() => Integ.verificarAssinatura(doSite, Integ.sha256hex(''), undefined, Config.bruto('RH_EVENTS_SECRET')), falhaCom('RH_ASSINATURA_INVALIDA', 401));
    });
    // RH_EVENTS_SECRET ausente: o valor cru e undefined e o parametro padrao cai no segredo do site (comportamento de sempre)
    comEnv({ RH_INTEGRATION_SECRET: 'seg-site', RH_EVENTS_SECRET: undefined }, () => {
        assert.equal(Config.bruto('RH_EVENTS_SECRET'), undefined);
        Integ.verificarAssinatura(doSite, Integ.sha256hex(''), undefined, Config.bruto('RH_EVENTS_SECRET'));
    });
});

// ---- armazenamento de arquivos ----

test('Storage.salvarArquivo: grava dentro de RH_UPLOAD_DIR e registra o caminho no banco', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-upload-'));
    try {
        const gravados = [];
        const db = { dbRun: async (sql, p) => { gravados.push(p); return {}; } };
        const buffer = Buffer.from('%PDF-1.4\nconteudo de teste\n');
        const arq = await comEnvAsync({ RH_UPLOAD_DIR: dir }, () => Storage.salvarArquivo(db, { buffer, nomeOriginal: 'cv.pdf', categoria: 'curriculo', donoTipo: 'candidato', donoId: 'cd_1', tenantId: 'tnt_x' }));
        assert.ok(arq.caminho.startsWith(path.join(dir, 'tnt_x')), arq.caminho);
        assert.ok(fs.existsSync(arq.caminho));
        assert.equal(gravados[0][6], arq.caminho);
        assert.equal(arq.sha256, crypto.createHash('sha256').update(buffer).digest('hex'));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- webhook da Autentique (assinatura) ----

const hmac = (segredo, raw) => crypto.createHmac('sha256', segredo).update(raw).digest('hex');

test('webhook Autentique: sem segredo vale so fora de producao; com segredo exige o HMAC do corpo (com ou sem "sha256=")', () => {
    for (const nodeEnv of AMBIENTES) {
        assert.equal(comEnv({ AUTENTIQUE_WEBHOOK_SECRET: undefined, NODE_ENV: nodeEnv }, () => WebhookAut._assinaturaValida('{}', '')), nodeEnv !== 'production', `sem segredo, NODE_ENV=${rotulo(nodeEnv)}`);
        assert.equal(comEnv({ AUTENTIQUE_WEBHOOK_SECRET: '', NODE_ENV: nodeEnv }, () => WebhookAut._assinaturaValida('{}', '')), nodeEnv !== 'production', `segredo vazio, NODE_ENV=${rotulo(nodeEnv)}`);
    }
    const raw = '{"event":{"type":"document.finished"}}';
    comEnv({ AUTENTIQUE_WEBHOOK_SECRET: 'seg-aut', NODE_ENV: 'production' }, () => {
        assert.equal(WebhookAut._assinaturaValida(raw, hmac('seg-aut', raw)), true);
        assert.equal(WebhookAut._assinaturaValida(raw, 'sha256=' + hmac('seg-aut', raw)), true);
        assert.equal(WebhookAut._assinaturaValida(raw, hmac('outro', raw)), false);
        assert.equal(WebhookAut._assinaturaValida(raw, 'nao-e-hex'), false);
        assert.equal(WebhookAut._assinaturaValida(raw, ''), false);
    });
});

// ---- guardas de area ----

test('a area do RH nao le process.env: tudo passa pelo modulo de configuracao', () => {
    const arquivos = ['services/rh/alertasCertificacoes.js', 'services/rh/avisosContrato.js', 'services/rh/contratos.js', 'services/rh/eventos.js',
        'services/rh/integracao.js', 'services/rh/notificarSite.js', 'services/rh/storage.js', 'services/autentiqueAssinatura.js', 'routes/rh-integracao.js'];
    for (const rel of arquivos) {
        const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        assert.ok(!/process\.env/.test(src), `${rel} ainda le process.env`);
        assert.ok(/require\('(\.\.\/)+config'\)/.test(src), `${rel} nao importa o modulo de configuracao`);
        assert.ok(/\bConfig\.(texto|bruto|emProducao)\(/.test(src), `${rel} nao usa o modulo de configuracao`);
    }
});

test('pontos que so rodam com banco ou e-mail real continuam lendo a variavel certa (contratos, avisos, alertas, rota do n8n)', () => {
    const le = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
    const contratos = le('services/rh/contratos.js');
    for (const trecho of ["esc(Config.texto('COMPANY_NAME'))", "esc(Config.texto('COMPANY_CNPJ') || '__.___.___/____-__')", "esc(Config.texto('COMPANY_ADDRESS'))",
        "esc(Config.texto('COMPANY_CITY') || 'São Paulo')", "esc(Config.texto('COMPANY_STATE') || 'SP')", 'at.isMock && Config.emProducao()',
        "Config.texto('RH_REPRESENTANTE_NOME') || aprovador.nome", "Config.texto('RH_REPRESENTANTE_EMAIL') || aprovador.email"]) {
        assert.ok(contratos.includes(trecho), `contratos.js: faltou ${trecho}`);
    }
    assert.ok(le('services/rh/avisosContrato.js').includes("${Config.texto('ERP_PUBLIC_URL')}/admin/rh-colaborador.html?id="), 'avisosContrato.js: endereco do painel');
    assert.ok(le('services/rh/alertasCertificacoes.js').includes("(r.mode === 'log' && !Config.emProducao())"), 'alertasCertificacoes.js: envio em modo log');
    const rota = le('routes/rh-integracao.js');
    assert.ok(rota.includes("undefined, Config.bruto('RH_EVENTS_SECRET'),"), 'rh-integracao.js: segredo do n8n');
    assert.ok(rota.includes("${Config.texto('ERP_PUBLIC_URL')}/admin/rh-colaborador.html?id="), 'rh-integracao.js: endereco do painel');
});
