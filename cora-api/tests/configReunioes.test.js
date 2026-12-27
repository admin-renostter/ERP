'use strict';
// Fase 1.2, area de reunioes (ata com IA, transcricao, Google Meet e CRM): os leitores do config/index.js
// equivalem EXATAMENTE as expressoes que substituiram, e os servicos migrados continuam se comportando
// como antes. Nada aqui precisa de banco nem de rede: cada servico recebe um fetch falso e o teste
// confere o que ele PEDIRIA (endereco, cabecalhos, modelo, prazo), que e onde o ambiente aparece.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const Config = require('../config');
const Ata = require('../services/reunioes/ata');
const Transcricao = require('../services/reunioes/transcricao');
const GoogleMeet = require('../services/reunioes/googleMeet');
const Reunioes = require('../services/reunioes');

const RAIZ = path.join(__dirname, '..');
const VALORES = [undefined, '', ' ', '0', '1', '2', '5', '30', '120', '-3', '2.5', 'abc', '1e1', ' 7 ', 'Infinity', 'NaN', '0x10', '1,5'];
const TEXTOS = [undefined, '', ' ', 'abc', '0', 'true', 'LOCAL', ' Local ', 'local', 'https://x.com/', 'a@b.com', 'a, b;c'];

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

// Grava os prazos pedidos a setTimeout enquanto `fn` roda (os servicos armam um aborto por tempo).
async function comPrazos(fn) {
    const originalSetTimeout = global.setTimeout;
    const prazos = [];
    global.setTimeout = (f, ms, ...resto) => { prazos.push(ms); return originalSetTimeout(f, ms, ...resto); };
    try { await fn(); } finally { global.setTimeout = originalSetTimeout; }
    return prazos;
}
const respostaErro = () => ({ ok: false, status: 500, text: async () => '' });
const falha = async (fn) => { try { await fn(); } catch (_) { /* o fetch falso responde 500 de proposito */ } };

// ---- as expressoes ORIGINAIS, copiadas dos arquivos antes da migracao ----
const TEXTO_ORIGINAL = {
    ATA_IA_PROVEDOR: 'anthropic', ANTHROPIC_VERSION: '2023-06-01', ATA_IA_MODELO: 'claude-sonnet-5-5',
    ATA_IA_LOCAL_URL: 'http://erp-ia-local:11434', ATA_IA_LOCAL_MODELO: 'qwen2.5:7b-instruct',
    TRANSCRICAO_URL: 'http://erp-transcricao:8000', TRANSCRICAO_MODELO: 'Systran/faster-whisper-small',
    GOOGLE_CALENDAR_ID: 'primary', CRM_API_URL: 'https://crm.renostter.com', CRM_CAMPO_REUNIAO: 'ultima_reuniao',
    APP_PUBLIC_URL: 'https://erp.renostter.com',
    // sem padrao no codigo antigo: so a conta de "tem valor ou nao"
    ANTHROPIC_API_KEY: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', GOOGLE_REFRESH_TOKEN: '', CRM_API_TOKEN: '', REUNIOES_DIR: '',
};
const NAO_ZERO_ORIGINAL = {
    ATA_IA_TIMEOUT_S: 120, ATA_IA_LOCAL_CONTEXTO: 32768, ATA_IA_LOCAL_TIMEOUT_MIN: 60, TRANSCRICAO_TIMEOUT_MIN: 45,
    REUNIOES_AUDIO_MAX_MB: 120, REUNIOES_AUDIO_MAX_DIAS: 7, REUNIOES_TRANSCRICAO_DIAS: 365,
};
const limiteMbAntigo = (v) => Math.max(5, Math.min(500, Number(v) || 120)); // routes/reunioes.js
const provedorAntigo = (v) => (String(v || 'anthropic').trim().toLowerCase() === 'local' ? 'local' : 'anthropic'); // ata.js

test('texto(): cada variavel de reunioes equivale a "env || padrao antigo" para todos os valores', () => {
    for (const [nome, padrao] of Object.entries(TEXTO_ORIGINAL)) {
        for (const v of TEXTOS) {
            assert.equal(um(nome, v, () => Config.texto(nome)), v || padrao, `${nome}=${rotulo(v)}`);
        }
    }
});

test('texto(): REUNIOES_DIR vazio deixa o servico escolher a pasta de sempre (|| reserva)', () => {
    const reserva = path.join('x', 'uploads', 'reunioes');
    for (const v of TEXTOS) {
        assert.equal(um('REUNIOES_DIR', v, () => Config.texto('REUNIOES_DIR') || reserva), v || reserva, rotulo(v));
    }
});

test('naoZero(): prazos e limites de reunioes equivalem a "Number(v) || padrao antigo" para todos os valores', () => {
    for (const [nome, padrao] of Object.entries(NAO_ZERO_ORIGINAL)) {
        for (const v of VALORES) {
            mesmo(um(nome, v, () => Config.naoZero(nome)), Number(v) || padrao, `${nome}=${rotulo(v)}`);
        }
    }
});

test('o catalogo repete os mesmos padroes do codigo antigo e marca as credenciais como sensiveis', () => {
    for (const [nome, padrao] of Object.entries(TEXTO_ORIGINAL)) {
        assert.equal(Config.CATALOGO[nome].tipo, 'texto', nome);
        assert.equal(Config.CATALOGO[nome].padrao, padrao, `${nome}: padrao do catalogo difere do codigo antigo`);
    }
    for (const [nome, padrao] of Object.entries(NAO_ZERO_ORIGINAL)) {
        assert.equal(Config.CATALOGO[nome].tipo, 'naoZero', nome);
        assert.equal(Config.CATALOGO[nome].padrao, padrao, `${nome}: padrao do catalogo difere do codigo antigo`);
    }
    for (const nome of ['ANTHROPIC_API_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN', 'CRM_API_TOKEN']) {
        assert.equal(Config.CATALOGO[nome].sensivel, true, `${nome} devia ser sensivel`);
    }
});

test('limite do audio na rota: Math.max(5, Math.min(500, naoZero)) equivale a expressao antiga', () => {
    for (const v of ['0', '1', '4', '5', '120', '499', '500', '501', '9999', '-3', 'abc', '', undefined]) {
        mesmo(um('REUNIOES_AUDIO_MAX_MB', v, () => Math.max(5, Math.min(500, Config.naoZero('REUNIOES_AUDIO_MAX_MB')))), limiteMbAntigo(v), rotulo(v));
    }
});

// ---- ata com IA ----

test('Ata.provedor() e configurada(): mesma resposta de antes para todas as combinacoes', () => {
    for (const p of TEXTOS) {
        assert.equal(um('ATA_IA_PROVEDOR', p, () => Ata.provedor()), provedorAntigo(p), `provedor=${rotulo(p)}`);
        for (const chave of [undefined, '', ' ', 'sk-x']) {
            const antes = provedorAntigo(p) === 'local' || !!chave;
            const agora = comEnv({ ATA_IA_PROVEDOR: p, ANTHROPIC_API_KEY: chave }, () => Ata.configurada());
            assert.equal(agora, antes, `provedor=${rotulo(p)} chave=${rotulo(chave)}`);
        }
    }
});

test('Ata.gerar (nuvem): pede ao endereco certo, com chave bruta, versao e modelo do ambiente ou os padroes', async () => {
    const pedidos = [];
    Ata._usarFetch(async (url, opts) => { pedidos.push({ url, opts }); return respostaErro(); });
    try {
        // padroes
        const prazos1 = await comPrazos(() => comEnvAsync({ ATA_IA_PROVEDOR: undefined, ANTHROPIC_API_KEY: ' sk-bruta ', ANTHROPIC_VERSION: undefined, ATA_IA_MODELO: undefined, ATA_IA_TIMEOUT_S: undefined }, () => falha(() => Ata.gerar('texto da reuniao'))));
        assert.equal(pedidos[0].url, 'https://api.anthropic.com/v1/messages');
        assert.equal(pedidos[0].opts.headers['x-api-key'], ' sk-bruta ', 'a chave vai sem tratamento nenhum');
        assert.equal(pedidos[0].opts.headers['anthropic-version'], '2023-06-01');
        assert.equal(JSON.parse(pedidos[0].opts.body).model, 'claude-sonnet-5-5');
        assert.ok(prazos1.includes(120000), `prazo padrao de 120 s, vieram ${prazos1}`);
        // do ambiente (versao e modelo vazios caem no padrao, prazo 0 tambem)
        const prazos2 = await comPrazos(() => comEnvAsync({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_VERSION: '2030-01-01', ATA_IA_MODELO: 'modelo-x', ATA_IA_TIMEOUT_S: '30' }, () => falha(() => Ata.gerar('texto'))));
        assert.equal(pedidos[1].opts.headers['anthropic-version'], '2030-01-01');
        assert.equal(JSON.parse(pedidos[1].opts.body).model, 'modelo-x');
        assert.ok(prazos2.includes(30000), `prazo de 30 s, vieram ${prazos2}`);
        await comPrazos(() => comEnvAsync({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_VERSION: '', ATA_IA_MODELO: '', ATA_IA_TIMEOUT_S: '0' }, () => falha(() => Ata.gerar('texto'))));
        assert.equal(pedidos[2].opts.headers['anthropic-version'], '2023-06-01');
        assert.equal(JSON.parse(pedidos[2].opts.body).model, 'claude-sonnet-5-5');
    } finally { Ata._usarFetch(); }
});

test('Ata.gerar (sem chave nem provedor local) recusa antes de chamar a rede', async () => {
    let chamou = false;
    Ata._usarFetch(async () => { chamou = true; return respostaErro(); });
    try {
        await comEnvAsync({ ATA_IA_PROVEDOR: undefined, ANTHROPIC_API_KEY: '' }, async () => {
            await assert.rejects(() => Ata.gerar('texto'), (e) => e.code === 'ATA_IA_DESLIGADA');
        });
        assert.equal(chamou, false);
    } finally { Ata._usarFetch(); }
});

test('Ata.gerar (local): endereco sem barra no fim, modelo, contexto e prazo do ambiente ou os padroes', async () => {
    const pedidos = [];
    Ata._usarFetch(async (url, opts) => { pedidos.push({ url, opts }); return respostaErro(); });
    try {
        const prazos1 = await comPrazos(() => comEnvAsync({ ATA_IA_PROVEDOR: 'local', ATA_IA_LOCAL_URL: undefined, ATA_IA_LOCAL_MODELO: undefined, ATA_IA_LOCAL_CONTEXTO: undefined, ATA_IA_LOCAL_TIMEOUT_MIN: undefined }, () => falha(() => Ata.gerar('texto da reuniao'))));
        assert.equal(pedidos[0].url, 'http://erp-ia-local:11434/api/chat');
        let corpo = JSON.parse(pedidos[0].opts.body);
        assert.equal(corpo.model, 'qwen2.5:7b-instruct');
        assert.equal(corpo.options.num_ctx, 32768);
        assert.ok(prazos1.includes(3600000), `prazo padrao de 60 min, vieram ${prazos1}`);

        const prazos2 = await comPrazos(() => comEnvAsync({ ATA_IA_PROVEDOR: 'local', ATA_IA_LOCAL_URL: 'http://ia:1///', ATA_IA_LOCAL_MODELO: 'm2', ATA_IA_LOCAL_CONTEXTO: '4096', ATA_IA_LOCAL_TIMEOUT_MIN: '2' }, () => falha(() => Ata.gerar('texto'))));
        assert.equal(pedidos[1].url, 'http://ia:1/api/chat');
        corpo = JSON.parse(pedidos[1].opts.body);
        assert.equal(corpo.model, 'm2');
        assert.equal(corpo.options.num_ctx, 4096);
        assert.ok(prazos2.includes(120000), `prazo de 2 min (120 s = 120000 ms), vieram ${prazos2}`);

        await comEnvAsync({ ATA_IA_PROVEDOR: 'local', ATA_IA_LOCAL_CONTEXTO: '0', ATA_IA_LOCAL_TIMEOUT_MIN: '0' }, () => falha(() => Ata.gerar('texto')));
        assert.equal(JSON.parse(pedidos[2].opts.body).options.num_ctx, 32768, 'contexto 0 volta ao padrao');
    } finally { Ata._usarFetch(); }
});

// ---- transcricao ----

test('Transcricao.transcrever: endereco, modelo e prazo do ambiente ou os padroes', async () => {
    const arquivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reu-')), 'audio.webm');
    fs.writeFileSync(arquivo, Buffer.from('audio-falso'));
    const pedidos = [];
    Transcricao._usarFetch(async (url, opts) => { pedidos.push({ url, opts }); return respostaErro(); });
    try {
        const prazos1 = await comPrazos(() => comEnvAsync({ TRANSCRICAO_URL: undefined, TRANSCRICAO_MODELO: undefined, TRANSCRICAO_TIMEOUT_MIN: undefined }, () => falha(() => Transcricao.transcrever(arquivo))));
        assert.equal(pedidos[0].url, 'http://erp-transcricao:8000/v1/audio/transcriptions');
        assert.equal(pedidos[0].opts.body.get('model'), 'Systran/faster-whisper-small');
        assert.ok(prazos1.includes(45 * 60000), `prazo padrao de 45 min, vieram ${prazos1}`);

        const prazos2 = await comPrazos(() => comEnvAsync({ TRANSCRICAO_URL: 'http://t:9//', TRANSCRICAO_MODELO: 'grande', TRANSCRICAO_TIMEOUT_MIN: '3' }, () => falha(() => Transcricao.transcrever(arquivo))));
        assert.equal(pedidos[1].url, 'http://t:9/v1/audio/transcriptions');
        assert.equal(pedidos[1].opts.body.get('model'), 'grande');
        assert.ok(prazos2.includes(180000), `prazo de 3 min, vieram ${prazos2}`);

        const prazos3 = await comPrazos(() => comEnvAsync({ TRANSCRICAO_TIMEOUT_MIN: '0' }, () => falha(() => Transcricao.transcrever(arquivo))));
        assert.ok(prazos3.includes(45 * 60000), '0 minuto volta ao padrao de 45');
        const prazos4 = await comPrazos(() => comEnvAsync({ TRANSCRICAO_TIMEOUT_MIN: '-5' }, () => falha(() => Transcricao.transcrever(arquivo))));
        assert.ok(prazos4.includes(60000), 'negativo vale no minimo 1 minuto (Math.max(1, ...))');
    } finally { Transcricao._usarFetch(); fs.rmSync(path.dirname(arquivo), { recursive: true, force: true }); }
});

// ---- Google Meet ----

test('GoogleMeet.configurada(): so com as tres credenciais preenchidas (todas as combinacoes)', () => {
    const op = [undefined, '', 'x'];
    for (const a of op) for (const b of op) for (const c of op) {
        const antes = !!(a && b && c);
        assert.equal(comEnv({ GOOGLE_CLIENT_ID: a, GOOGLE_CLIENT_SECRET: b, GOOGLE_REFRESH_TOKEN: c }, () => GoogleMeet.configurada()), antes, `${rotulo(a)} ${rotulo(b)} ${rotulo(c)}`);
    }
});

test('GoogleMeet.criarEvento: pede o token com as credenciais do ambiente e usa a agenda configurada (ou "primary")', async () => {
    const pedidos = [];
    const fake = async (url, opts) => {
        pedidos.push({ url, opts });
        if (String(url).includes('oauth2.googleapis.com')) return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
        return respostaErro();
    };
    const evento = { titulo: 'Reuniao', data: '2026-12-30', hora: '10:00', duracaoMin: 30, convidados: ['a@b.com'], requestId: 'r1' };
    try {
        GoogleMeet._usarFetch(fake);
        await comEnvAsync({ GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', GOOGLE_REFRESH_TOKEN: 'ref', GOOGLE_CALENDAR_ID: undefined }, () => falha(() => GoogleMeet.criarEvento(evento)));
        const token = pedidos.find((p) => String(p.url).includes('oauth2.googleapis.com'));
        const corpo = new URLSearchParams(token.opts.body);
        assert.equal(corpo.get('client_id'), 'cid');
        assert.equal(corpo.get('client_secret'), 'sec');
        assert.equal(corpo.get('refresh_token'), 'ref');
        assert.equal(corpo.get('grant_type'), 'refresh_token');
        const evt = pedidos.find((p) => String(p.url).includes('/calendars/'));
        assert.ok(evt.url.includes('/calendars/primary/events'), `agenda padrao: ${evt.url}`);

        pedidos.length = 0;
        GoogleMeet._usarFetch(fake); // zera o cache do token
        await comEnvAsync({ GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', GOOGLE_REFRESH_TOKEN: 'ref', GOOGLE_CALENDAR_ID: 'equipe@renostter.com' }, () => falha(() => GoogleMeet.criarEvento(evento)));
        const evt2 = pedidos.find((p) => String(p.url).includes('/calendars/'));
        assert.ok(evt2.url.includes('/calendars/equipe%40renostter.com/events'), `agenda do ambiente: ${evt2.url}`);
    } finally { GoogleMeet._usarFetch(); }
});

// ---- CRM e retencao ----

test('Reunioes.chamarCrm: o token vai como estava no ambiente (ausente continua "Bearer undefined", como antes)', async () => {
    const vistos = [];
    Reunioes._usar({ fetchCrm: async (url, opts) => { vistos.push(opts.headers.Authorization); return { ok: true, status: 200, text: async () => '{"data":{"a":1}}' }; } });
    try {
        await comEnvAsync({ CRM_API_TOKEN: 'abc123' }, () => Reunioes.chamarCrm('http://crm/x', {}));
        await comEnvAsync({ CRM_API_TOKEN: undefined }, () => Reunioes.chamarCrm('http://crm/x', {}));
        assert.deepEqual(vistos, ['Bearer abc123', 'Bearer undefined']);
    } finally { Reunioes._usar(); }
});

test('Reunioes.buscarNegocios: sem token (ausente ou vazio) devolve "nao configurado" sem chamar o CRM', async () => {
    let chamou = false;
    Reunioes._usar({ fetchCrm: async () => { chamou = true; return { ok: true, status: 200, text: async () => '[]' }; } });
    try {
        for (const t of [undefined, '']) {
            const r = await comEnvAsync({ CRM_API_TOKEN: t }, () => Reunioes.buscarNegocios({ q: 'maria' }));
            assert.deepEqual(r, { configurado: false, contatos: [] }, rotulo(t));
        }
        assert.equal(chamou, false);
    } finally { Reunioes._usar(); }
});

test('Reunioes.enviarTarefas: sem token do CRM registra "CRM nao configurado" em vez de enviar', async () => {
    const gravados = [];
    const db = {
        dbGet: async () => ({ id: 'reu_1', status: 'aprovada', crm_lead_id: 'L1', ata_revisada_json: JSON.stringify({ proximos_passos: [] }) }),
        dbRun: async (sql, params) => { gravados.push(params); return { changes: 1 }; },
        dbAll: async () => [],
    };
    await comEnvAsync({ CRM_API_TOKEN: undefined }, () => falha(() => Reunioes.enviarTarefas(db, { id: 'reu_1' })));
    assert.ok(gravados.length >= 1, 'devia ter gravado o motivo');
    assert.ok(String(gravados[0][1]).includes('CRM n') && String(gravados[0][1]).includes('configurado'), `motivo gravado: ${gravados[0][1]}`);
});

test('Reunioes.retencao: dias do audio e da transcricao seguem as mesmas contas de antes', async () => {
    const agora = new Date('2026-12-27T12:00:00Z');
    const antigoAudio = (v) => Math.max(1, Number(v) || 7);
    const antigoTexto = (v) => Math.max(30, Number(v) || 365);
    for (const v of VALORES) {
        const chamadas = { all: [], run: [] };
        const db = { dbAll: async (s, p) => { chamadas.all.push(p); return []; }, dbRun: async (s, p) => { chamadas.run.push(p); return { changes: 0 }; } };
        await comEnvAsync({ REUNIOES_AUDIO_MAX_DIAS: v, REUNIOES_TRANSCRICAO_DIAS: v }, () => Reunioes.retencao(db, { agora }));
        // new Date(...) normaliza: valores como Infinity viram data invalida (NaN) nos dois lados
        mesmo(chamadas.all[0][0].getTime(), new Date(agora.getTime() - antigoAudio(v) * 86400000).getTime(), `audio ${rotulo(v)}`);
        mesmo(chamadas.run[0][0].getTime(), new Date(agora.getTime() - antigoTexto(v) * 86400000).getTime(), `texto ${rotulo(v)}`);
    }
});

// ---- guardas de area ----

test('a area de reunioes nao le process.env: tudo passa pelo modulo de configuracao', () => {
    const arquivos = ['services/reunioes/ata.js', 'services/reunioes/formalizacao.js', 'services/reunioes/googleMeet.js', 'services/reunioes/index.js', 'services/reunioes/transcricao.js', 'routes/reunioes.js'];
    for (const rel of arquivos) {
        const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        assert.ok(!/process\.env/.test(src), `${rel} ainda le process.env`);
        assert.ok(/require\('(\.\.\/)+config'\)/.test(src), `${rel} nao importa o modulo de configuracao`);
        assert.ok(/\bConfig\.(texto|naoZero|bruto)\(/.test(src), `${rel} nao usa o modulo de configuracao`);
    }
});

test('formalizacao.js: link do ERP e endereco do CRM vem do modulo de configuracao (pontos que exigem banco)', () => {
    const src = fs.readFileSync(path.join(RAIZ, 'services/reunioes/formalizacao.js'), 'utf8');
    assert.ok(src.includes("String(Config.texto('APP_PUBLIC_URL')).replace("), 'link publico do ERP');
    assert.ok(src.includes("String(Config.texto('CRM_API_URL')).replace("), 'endereco do CRM');
    assert.equal((src.match(/Config\.texto\('CRM_API_TOKEN'\)/g) || []).length, 3, 'tres checagens do token do CRM');
});

test('pontos que so rodam com arquivo ou banco continuam lendo a variavel certa (rota e pasta dos audios)', () => {
    const rota = fs.readFileSync(path.join(RAIZ, 'routes/reunioes.js'), 'utf8');
    assert.ok(rota.includes("Math.max(5, Math.min(500, Config.naoZero('REUNIOES_AUDIO_MAX_MB')))"), 'limite do audio na rota');
    assert.ok(rota.includes("campoReuniao: Config.texto('CRM_CAMPO_REUNIAO')"), 'campo do CRM enviado pela rota de e-mail');
    const idx = fs.readFileSync(path.join(RAIZ, 'services/reunioes/index.js'), 'utf8');
    assert.ok(idx.includes("Config.texto('REUNIOES_DIR') || path.join(__dirname, '..', '..', 'uploads', 'reunioes')"), 'pasta dos audios');
    assert.ok(idx.includes("String(Config.texto('CRM_CAMPO_REUNIAO')).trim()"), 'campo do CRM do servico');
    assert.ok(idx.includes("String(Config.texto('APP_PUBLIC_URL')).replace("), 'link publico do ERP');
    assert.ok(idx.includes("String(Config.texto('CRM_API_URL')).replace("), 'endereco do CRM');
});