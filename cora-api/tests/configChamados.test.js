'use strict';
// Fase 1.2, area dos chamados (NPS ao encerrar e SLA): cada leitura migrada equivale EXATAMENTE a expressao
// que substituiu, e o NPS e o SLA continuam se comportando como antes. Sem banco e sem rede: o banco, o
// e-mail e as mensagens por WhatsApp sao falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub } = require('./_stubs');

// Na CI so existe Postgres (o binario do sqlite3 nao e compilado): banco e mensagens viram falsos ANTES de
// qualquer import do projeto.
stub('database', { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({}) });
stub('services/mensagens', { enviar: async () => null });

const Config = require('../config');
const Nps = require('../services/chamados/nps');
const Sla = require('../services/chamados/sla');

const RAIZ = path.join(__dirname, '..');
const H = 3600000;
const NUMEROS = [undefined, '', ' ', 'abc', '0', '-1', '-0.5', '3', '8.5', '72', '1e3', 'Infinity', '0x10', '0.0001'];
const TEXTOS = [undefined, '', ' ', 'false', 'FALSE', 'true', 'a@x.com', 'a@x.com, b@y.com', 'https://x.com/', 'http://a:1///'];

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

// ---- as expressoes ORIGINAIS, copiadas de nps.js e sla.js antes da migracao ----
const ORIGINAL_NAO_ZERO = (v, padrao) => Number(v) || padrao;
const ORIGINAL_POSITIVO = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 5; };
const ORIGINAL_NAO_NEGATIVO = (v, padrao) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : padrao; };

const NAO_ZERO = { NPS_VALIDADE_DIAS: 30, NPS_JANELA_HORAS: 72, SLA_SEM_CONTRATO_RESPOSTA_HORAS: 24, SLA_SEM_CONTRATO_SOLUCAO_HORAS: 72 };
const NAO_NEGATIVO = { SLA_SEM_CONTRATO_TOLERANCIA_RESPOSTA_HORAS: 8, SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS: 24 };

test('naoZero(): cada variavel do NPS e do SLA equivale a "Number(env) || padrao antigo"', () => {
    for (const [nome, padrao] of Object.entries(NAO_ZERO)) {
        for (const v of NUMEROS) assert.equal(um(nome, v, () => Config.naoZero(nome)), ORIGINAL_NAO_ZERO(v, padrao), `${nome}=${rotulo(v)}`);
    }
});

test('positivo(): SLA_PAUSA_ALERTA_DIAS equivale a funcao antiga (finito e maior que zero, senao 5)', () => {
    for (const v of NUMEROS) {
        assert.equal(um('SLA_PAUSA_ALERTA_DIAS', v, () => Config.positivo('SLA_PAUSA_ALERTA_DIAS')), ORIGINAL_POSITIVO(v), rotulo(v));
    }
});

test('naoNegativo(): equivale a regra antiga da tolerancia (finito e >= 0, senao o padrao; o vazio vale 0)', () => {
    for (const [nome, padrao] of Object.entries(NAO_NEGATIVO)) {
        for (const v of NUMEROS) assert.equal(um(nome, v, () => Config.naoNegativo(nome)), ORIGINAL_NAO_NEGATIVO(v, padrao), `${nome}=${rotulo(v)}`);
    }
    assert.equal(um('SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS', '0', () => Config.naoNegativo('SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS')), 0, 'zero explicito vale zero');
    assert.equal(um('SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS', '-3', () => Config.naoNegativo('SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS')), 24, 'negativo cai no padrao');
});

test('naoNegativo() exige variavel declarada com o tipo certo', () => {
    assert.throws(() => Config.naoNegativo('NPS_VALIDADE_DIAS'), /naoNegativo|tipo/i);
    assert.throws(() => Config.naoNegativo('NAO_EXISTE_NO_CATALOGO'));
});

test('e-mails da equipe: a cadeia nova equivale ao "A || B || C || \'\'" antigo, com e sem representante', () => {
    const lista = [undefined, '', 'a@x.com', 'a@x.com,b@y.com'];
    for (const a of lista) for (const b of lista) for (const c of lista) {
        const vars = { CHAMADOS_AVISOS_EMAIL: a, CONTRATOS_AVISOS_EMAIL: b, CONTRATOS_REPRESENTANTE_EMAIL: c };
        comEnv(vars, () => {
            assert.equal(Config.texto('CHAMADOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_AVISOS_EMAIL'), a || b || '', `nps ${rotulo(a)}|${rotulo(b)}`);
            assert.equal(Config.texto('CHAMADOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_REPRESENTANTE_EMAIL'),
                a || b || c || '', `sla ${rotulo(a)}|${rotulo(b)}|${rotulo(c)}`);
        });
    }
});

test('APP_PUBLIC_URL e NPS_ATIVO: leitura equivale a "env || padrao" e ao "=== false" antigo', () => {
    for (const v of TEXTOS) {
        assert.equal(um('APP_PUBLIC_URL', v, () => Config.texto('APP_PUBLIC_URL')), v || 'https://erp.renostter.com', `APP_PUBLIC_URL=${rotulo(v)}`);
        assert.equal(um('NPS_ATIVO', v, () => Config.texto('NPS_ATIVO') === 'false'), v === 'false', `NPS_ATIVO=${rotulo(v)}`);
    }
});

test('catalogo: as 9 variaveis dos chamados estao declaradas, no grupo Chamados e sem segredo', () => {
    const esperadas = {
        CHAMADOS_AVISOS_EMAIL: ['texto', ''], NPS_ATIVO: ['texto', ''], NPS_VALIDADE_DIAS: ['naoZero', 30], NPS_JANELA_HORAS: ['naoZero', 72],
        SLA_PAUSA_ALERTA_DIAS: ['positivo', 5], SLA_SEM_CONTRATO_RESPOSTA_HORAS: ['naoZero', 24], SLA_SEM_CONTRATO_SOLUCAO_HORAS: ['naoZero', 72],
        SLA_SEM_CONTRATO_TOLERANCIA_RESPOSTA_HORAS: ['naoNegativo', 8], SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS: ['naoNegativo', 24],
    };
    for (const [nome, [tipo, padrao]] of Object.entries(esperadas)) {
        const d = Config.CATALOGO[nome];
        assert.ok(d, `${nome} nao esta no catalogo`);
        assert.equal(d.tipo, tipo, `${nome}: tipo`);
        assert.equal(d.padrao, padrao, `${nome}: padrao`);
        assert.equal(d.grupo, 'Chamados', `${nome}: grupo`);
        assert.ok(!d.sensivel, `${nome} nao e segredo`);
        assert.ok(d.descricao && d.descricao.length > 10, `${nome}: descricao`);
    }
    assert.ok(Config.TIPOS.includes('naoNegativo'));
    assert.equal(typeof Config.naoNegativo, 'function');
});

test('validar(): naoNegativo avisa vazio (vale 0), negativo e texto; zero e positivo passam', () => {
    const nome = 'SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS';
    const avisos = (v) => Config.validar({ [nome]: v }).filter((a) => a.nome === nome);
    assert.equal(avisos(undefined).length, 0);
    assert.equal(avisos('0').length, 0);
    assert.equal(avisos('12').length, 0);
    assert.match(avisos('')[0].problema, /vazia|0/);
    assert.match(avisos('-1')[0].problema, /maior ou igual a zero/);
    assert.match(avisos('abc')[0].problema, /maior ou igual a zero/);
    assert.match(avisos('abc')[0].problema, /24/, 'mostra o padrao que passa a valer');
});

test('SLA: tolerancia() e regraDoChamado() sem contrato seguem o padrao e as variaveis', async () => {
    const semVars = {
        SLA_SEM_CONTRATO_TOLERANCIA_RESPOSTA_HORAS: undefined, SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS: undefined,
        SLA_SEM_CONTRATO_RESPOSTA_HORAS: undefined, SLA_SEM_CONTRATO_SOLUCAO_HORAS: undefined,
    };
    await comEnvAsync(semVars, async () => {
        assert.deepEqual(Sla.tolerancia(), { resposta: 8, solucao: 24 });
        const r = await Sla.regraDoChamado({}, { prioridade: 'Normal' });
        assert.equal(r.contrato_id, null);
        assert.equal(r.resposta, 24 + 8);
        assert.equal(r.solucao, 72 + 24);
        assert.equal(r.tolerancia, 24);
        assert.equal(r.tolerancia_resposta, 8);
    });
    await comEnvAsync({
        SLA_SEM_CONTRATO_TOLERANCIA_RESPOSTA_HORAS: '0', SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS: '2',
        SLA_SEM_CONTRATO_RESPOSTA_HORAS: '10', SLA_SEM_CONTRATO_SOLUCAO_HORAS: '40',
    }, async () => {
        assert.deepEqual(Sla.tolerancia(), { resposta: 0, solucao: 2 });
        const r = await Sla.regraDoChamado({}, { prioridade: 'Crítica' });
        assert.equal(r.resposta, 10);
        assert.equal(r.solucao, 42);
        assert.equal(r.corrido, true);
    });
    await comEnvAsync({ SLA_SEM_CONTRATO_RESPOSTA_HORAS: '0', SLA_SEM_CONTRATO_SOLUCAO_HORAS: 'abc' }, async () => {
        const r = await Sla.regraDoChamado({}, { prioridade: 'Normal' });
        assert.equal(r.resposta, 24 + 8, '0 volta ao padrao (naoZero)');
        assert.equal(r.solucao, 72 + 24, 'texto volta ao padrao');
    });
});

function chamadoEncerrado(email = 'cliente@x.com') {
    return { id: 'ch1', numero: 'CH-1', titulo: 'Ar parado', cliente_id: 'c1', tecnico_id: 't1', tenant_id: 'tnt_default',
        cliente_nome: 'Maria Souza', cliente_email: email, tecnico_nome: 'João Silva' };
}
function bancoFalso(lista) {
    const chamadas = { all: [], run: [] };
    return {
        chamadas,
        dbAll: async (sql, params) => { chamadas.all.push({ sql, params }); return lista; },
        dbRun: async (sql, params) => { chamadas.run.push({ sql, params }); return {}; },
        dbGet: async () => null,
    };
}

test('NPS: NPS_ATIVO=false desliga o convite; ligado, a janela e a validade vem das variaveis', async () => {
    const agora = new Date('2026-12-20T12:00:00Z');
    const enviados = [];
    Nps._usarMailer(async (m) => { enviados.push(m); });
    try {
        await comEnvAsync({ NPS_ATIVO: 'false' }, async () => {
            const db = bancoFalso([chamadoEncerrado()]);
            const r = await Nps.convidarEncerrados(db, { agora });
            assert.deepEqual(r, { convidados: 0, desligado: true });
            assert.equal(db.chamadas.all.length, 0, 'nem consulta o banco');
        });
        await comEnvAsync({ NPS_ATIVO: undefined, NPS_JANELA_HORAS: undefined, NPS_VALIDADE_DIAS: undefined, APP_PUBLIC_URL: undefined }, async () => {
            const db = bancoFalso([chamadoEncerrado()]);
            const r = await Nps.convidarEncerrados(db, { agora });
            assert.equal(r.convidados, 1);
            assert.equal(db.chamadas.all[0].params[0].getTime(), agora.getTime() - 72 * H, 'janela padrao: 72 h');
            const insert = db.chamadas.run.find((c) => /INSERT INTO avaliacao_convites/.test(c.sql) && /enviado/.test(c.sql));
            assert.equal(insert.params[8].getTime(), agora.getTime() + 30 * 86400000, 'validade padrao: 30 dias');
            assert.match(enviados.at(-1).html, /vale por 30 dias/);
            assert.match(enviados.at(-1).text, /https:\/\/erp\.renostter\.com\/crm\/avaliar\.html#t=/);
        });
        await comEnvAsync({ NPS_ATIVO: 'true', NPS_JANELA_HORAS: '10', NPS_VALIDADE_DIAS: '7', APP_PUBLIC_URL: 'https://meu.erp.com///' }, async () => {
            const db = bancoFalso([chamadoEncerrado()]);
            await Nps.convidarEncerrados(db, { agora });
            assert.equal(db.chamadas.all[0].params[0].getTime(), agora.getTime() - 10 * H);
            const insert = db.chamadas.run.find((c) => /enviado/.test(c.sql));
            assert.equal(insert.params[8].getTime(), agora.getTime() + 7 * 86400000);
            assert.match(enviados.at(-1).html, /vale por 7 dias/);
            assert.match(enviados.at(-1).text, /^Como foi o nosso atendimento no chamado CH-1 — Ar parado\? Avalie em: https:\/\/meu\.erp\.com\/crm\/avaliar\.html#t=/);
        });
    } finally { Nps._usarMailer(null); }
});

test('NPS: a nota de detrator avisa os e-mails de CHAMADOS_AVISOS_EMAIL, com reserva nos avisos de contratos', async () => {
    const convite = { id: 'cv1', status: 'enviado', expira_em: null, chamado_id: 'ch1', cliente_id: 'c1', tecnico_id: 't1', tenant_id: 'tnt_default' };
    const dbDe = () => ({
        dbGet: async (sql) => (/avaliacao_convites/.test(sql) ? convite : { numero: 'CH-1', titulo: 'Ar parado', cliente: 'Maria' }),
        dbRun: async () => ({}),
    });
    const casos = [
        [{ CHAMADOS_AVISOS_EMAIL: 'a@x.com, b@y.com', CONTRATOS_AVISOS_EMAIL: 'z@z.com' }, 'a@x.com,b@y.com'],
        [{ CHAMADOS_AVISOS_EMAIL: undefined, CONTRATOS_AVISOS_EMAIL: 'z@z.com' }, 'z@z.com'],
        [{ CHAMADOS_AVISOS_EMAIL: 'sem-arroba', CONTRATOS_AVISOS_EMAIL: 'z@z.com' }, null],
        [{ CHAMADOS_AVISOS_EMAIL: undefined, CONTRATOS_AVISOS_EMAIL: undefined }, null],
    ];
    for (const [vars, esperado] of casos) {
        const enviados = [];
        Nps._usarMailer(async (m) => { enviados.push(m); });
        try {
            await comEnvAsync(vars, async () => {
                await Nps.responder(dbDe(), 'x'.repeat(24), { nps: 3, comentario: 'demorou' });
            });
            await new Promise((r) => setImmediate(r));
            if (esperado) {
                assert.equal(enviados.length, 1, JSON.stringify(vars));
                assert.equal(enviados[0].to, esperado);
                assert.match(enviados[0].subject, /^NPS 3: cliente insatisfeito/);
            } else assert.equal(enviados.length, 0, `sem destinatario valido: ${JSON.stringify(vars)}`);
        } finally { Nps._usarMailer(null); }
    }
    const enviados = [];
    Nps._usarMailer(async (m) => { enviados.push(m); });
    try {
        await comEnvAsync({ CHAMADOS_AVISOS_EMAIL: 'a@x.com' }, async () => { await Nps.responder(dbDe(), 'x'.repeat(24), { nps: 9 }); });
        await new Promise((r) => setImmediate(r));
        assert.equal(enviados.length, 0, 'promotor nao dispara aviso');
    } finally { Nps._usarMailer(null); }
});

test('os servicos de chamados nao leem process.env e usam as leituras do modulo de configuracao', () => {
    const exigidos = {
        'services/chamados/nps.js': [
            "Config.texto('APP_PUBLIC_URL')", "Config.texto('CHAMADOS_AVISOS_EMAIL')", "Config.texto('CONTRATOS_AVISOS_EMAIL')",
            "Config.naoZero('NPS_VALIDADE_DIAS')", "Config.texto('NPS_ATIVO')", "Config.naoZero('NPS_JANELA_HORAS')",
        ],
        'services/chamados/sla.js': [
            "Config.positivo('SLA_PAUSA_ALERTA_DIAS')", "Config.naoNegativo('SLA_SEM_CONTRATO_TOLERANCIA_RESPOSTA_HORAS')",
            "Config.naoNegativo('SLA_SEM_CONTRATO_TOLERANCIA_SOLUCAO_HORAS')", "Config.naoZero('SLA_SEM_CONTRATO_RESPOSTA_HORAS')",
            "Config.naoZero('SLA_SEM_CONTRATO_SOLUCAO_HORAS')", "Config.texto('CONTRATOS_REPRESENTANTE_EMAIL')", "Config.texto('APP_PUBLIC_URL')",
        ],
    };
    for (const [rel, trechos] of Object.entries(exigidos)) {
        const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        assert.ok(!/process\.env/.test(src), `${rel} ainda le process.env`);
        for (const t of trechos) assert.ok(src.includes(t), `${rel} nao usa ${t}`);
    }
    const sla = fs.readFileSync(path.join(RAIZ, 'services/chamados/sla.js'), 'utf8');
    assert.equal(sla.split("Config.naoZero('SLA_SEM_CONTRATO_RESPOSTA_HORAS')").length - 1, 2, 'regra e resumo leem o mesmo prazo de resposta');
    assert.equal(sla.split("Config.naoZero('SLA_SEM_CONTRATO_SOLUCAO_HORAS')").length - 1, 2, 'regra e resumo leem o mesmo prazo de solucao');
});
