'use strict';
// Fase 1.2, area 9 (e-mail, IA, caixa, consulta de documentos, NFS-e e resumo financeiro): os servicos
// leem a configuracao pelo modulo unico e dao EXATAMENTE os mesmos valores que as expressoes antigas.
// Nada aqui precisa de banco nem de rede.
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
    try { return fn(); } finally {
        for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
}
const igual = (a, b, msg) => assert.ok(Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b), `${msg}: novo=${JSON.stringify(a)} antigo=${JSON.stringify(b)}`);
const VALORES = [undefined, '', ' ', '0', '1', '5', '60', '2.5', '-3', '3000', '1,5', '5000', '1.234,56', 'abc', '10abc', ' 7 ', 'true', 'TRUE', 'false'];

// ---- catalogo ----
const NOVAS = {
    SMTP_HOST: ['texto', ''], SMTP_USER: ['texto', ''], SMTP_PASS: ['texto', '', true], SMTP_PORT: ['texto', '587'],
    SMTP_SECURE: ['texto', ''], SMTP_FROM: ['texto', ''],
    IA_ATIVA: ['texto', ''], IA_URL: ['texto', 'http://erp-ia:3001/v1'], IA_API_KEY: ['texto', '', true], IA_MODELO: ['texto', 'auto'],
    IA_LIMITE_HORA: ['naoZero', 60], IA_TIMEOUT_MS: ['naoZero', 60000],
    CAIXA_ALERTA_MINIMO: ['numero', 5000], CAIXA_SALDO_PROVEDORES: ['texto', ''], FINANCEIRO_RESUMO_EMAIL: ['texto', ''],
    CPFHUB_API_URL: ['texto', 'https://api.cpfhub.io'], CPFHUB_API_KEY: ['texto', '', true], CPFHUB_MIN_INTERVAL_MS: ['numero', 2000],
    BRASILAPI_URL: ['texto', 'https://brasilapi.com.br'], VIACEP_URL: ['texto', 'https://viacep.com.br'], CONSULTA_TIMEOUT_MS: ['numero', 8000],
    NFSE_ATIVO: ['texto', ''], NFSE_SERVICO_ID: ['texto', ''], NFSE_SERVICO_CODIGO: ['texto', ''], NFSE_SERVICO_NOME: ['texto', ''],
    NFSE_DESCRICAO: ['texto', 'Serviços de manutenção de sistemas de climatização{contrato}'], NFSE_OBSERVACOES: ['texto', ''],
    NFSE_RETER_ISS: ['texto', ''], NFSE_ISS: ['numero', 0], NFSE_COFINS: ['numero', 0], NFSE_CSLL: ['numero', 0], NFSE_INSS: ['numero', 0],
    NFSE_IR: ['numero', 0], NFSE_PIS: ['numero', 0], NFSE_NBS: ['texto', ''], NFSE_SITUACAO_TRIBUTARIA: ['texto', ''],
    NFSE_CLASSIFICACAO_TRIBUTARIA: ['texto', ''], NFSE_INDICADOR_OPERACAO: ['texto', ''],
};
test('catalogo: as 38 variaveis da area 9 tem tipo, padrao e segredo certos', () => {
    assert.equal(Object.keys(NOVAS).length, 38);
    for (const [nome, [tipo, padrao, sensivel]] of Object.entries(NOVAS)) {
        const d = Config.CATALOGO[nome];
        assert.ok(d, `${nome} falta no catalogo`);
        assert.equal(d.tipo, tipo, `${nome}: tipo`);
        assert.equal(d.padrao, padrao, `${nome}: padrao`);
        assert.equal(!!d.sensivel, !!sensivel, `${nome}: sensivel`);
        assert.ok(d.grupo && d.descricao, `${nome}: grupo e descricao`);
    }
});
test('catalogo: validar() nunca mostra senha do SMTP, chave da IA nem chave do CPF', () => {
    const avisos = Config.validar({ SMTP_PASS: 'senha-smtp-xyz', IA_API_KEY: 'chave-ia-xyz', CPFHUB_API_KEY: 'chave-cpf-xyz', CAIXA_ALERTA_MINIMO: 'abc' });
    assert.ok(avisos.length >= 1, 'o valor invalido do caixa tem que gerar aviso');
    assert.ok(!JSON.stringify(avisos).match(/senha-smtp-xyz|chave-ia-xyz|chave-cpf-xyz/));
});

// ---- Mailer ----
test('Mailer.smtpConfigurado: so com servidor E usuario (vazio vale como ausente)', () => {
    const M = require('../services/Mailer');
    for (const host of [undefined, '', 'smtp.x.com']) for (const user of [undefined, '', 'u@x.com']) {
        const novo = comEnv({ SMTP_HOST: host, SMTP_USER: user }, () => M.smtpConfigurado());
        const antigo = comEnv({ SMTP_HOST: host, SMTP_USER: user }, () => !!(process.env.SMTP_HOST && process.env.SMTP_USER));
        igual(novo, antigo, `host=${host} user=${user}`);
    }
});
test('Mailer: porta, conexao segura, remetente e credenciais valem como antes', () => {
    const src = ler('services/Mailer.js');
    assert.ok(src.includes("parseInt(Config.texto('SMTP_PORT'), 10) || parseInt(Config.padrao('SMTP_PORT'), 10)"));
    assert.ok(src.includes("Config.texto('SMTP_SECURE') === 'true'"));
    assert.ok(src.includes("from: Config.bruto('SMTP_FROM') || Config.bruto('SMTP_USER'),"));
    assert.ok(src.includes("auth: { user: Config.bruto('SMTP_USER'), pass: Config.bruto('SMTP_PASS') },"));
    for (const v of [...VALORES, '465', '25', '587']) {
        const novo = comEnv({ SMTP_PORT: v }, () => parseInt(Config.texto('SMTP_PORT'), 10) || parseInt(Config.padrao('SMTP_PORT'), 10));
        const antigo = comEnv({ SMTP_PORT: v }, () => parseInt(process.env.SMTP_PORT, 10) || 587);
        igual(novo, antigo, `SMTP_PORT=${JSON.stringify(v)}`);
    }
    for (const v of [undefined, '', 'true', 'TRUE', 'false', '1']) {
        igual(comEnv({ SMTP_SECURE: v }, () => Config.texto('SMTP_SECURE') === 'true'), comEnv({ SMTP_SECURE: v }, () => process.env.SMTP_SECURE === 'true'), `SMTP_SECURE=${v}`);
    }
});

// ---- IA ----
test('IA: ligada so com true (qualquer caixa) E chave; limites e prazo com piso', () => {
    const IA = require('../services/ia/cliente');
    for (const ativa of [undefined, '', 'true', 'TRUE', 'True', 'false', '1']) for (const chave of [undefined, '', 'k']) {
        const novo = comEnv({ IA_ATIVA: ativa, IA_API_KEY: chave }, () => IA.disponivel());
        const antigo = comEnv({ IA_ATIVA: ativa, IA_API_KEY: chave }, () => String(process.env.IA_ATIVA || '').toLowerCase() === 'true' && !!(process.env.IA_API_KEY || ''));
        igual(novo, antigo, `ativa=${ativa} chave=${chave}`);
    }
    for (const v of VALORES) {
        igual(comEnv({ IA_LIMITE_HORA: v }, () => Math.max(1, Config.naoZero('IA_LIMITE_HORA'))), comEnv({ IA_LIMITE_HORA: v }, () => Math.max(1, Number(process.env.IA_LIMITE_HORA) || 60)), `IA_LIMITE_HORA=${JSON.stringify(v)}`);
        igual(comEnv({ IA_TIMEOUT_MS: v }, () => Math.max(3000, Config.naoZero('IA_TIMEOUT_MS'))), comEnv({ IA_TIMEOUT_MS: v }, () => Math.max(3000, Number(process.env.IA_TIMEOUT_MS) || 60000)), `IA_TIMEOUT_MS=${JSON.stringify(v)}`);
    }
    const src = ler('services/ia/cliente.js');
    assert.ok(src.includes("String(Config.texto('IA_URL')).replace("));
    assert.ok(src.includes("limiteHora: Math.max(1, Config.naoZero('IA_LIMITE_HORA')),"), 'piso de 1 pedido por hora');
    assert.ok(src.includes("timeoutMs: Math.max(3000, Config.naoZero('IA_TIMEOUT_MS')),"), 'piso de 3 s no prazo');
    assert.ok(src.includes("modelo: Config.texto('IA_MODELO'),"));
    assert.ok(src.includes("chave: Config.texto('IA_API_KEY'),"));
});

// ---- caixa ----
test('caixa.minimo: aceita virgula decimal, nao aceita vazio nem negativo, padrao 5000', () => {
    const C = require('../services/financeiro/caixa');
    for (const v of VALORES) {
        const novo = comEnv({ CAIXA_ALERTA_MINIMO: v }, () => C.minimo());
        const antigo = comEnv({ CAIXA_ALERTA_MINIMO: v }, () => {
            const n = Number(String(process.env.CAIXA_ALERTA_MINIMO ?? '').replace(',', '.'));
            return Number.isFinite(n) && n >= 0 && String(process.env.CAIXA_ALERTA_MINIMO ?? '').trim() !== '' ? n : 5000;
        });
        igual(novo, antigo, `CAIXA_ALERTA_MINIMO=${JSON.stringify(v)}`);
    }
    assert.equal(comEnv({ CAIXA_ALERTA_MINIMO: '1500,50' }, () => C.minimo()), 1500.5);
    assert.equal(comEnv({ CAIXA_ALERTA_MINIMO: '' }, () => C.minimo()), 5000);
});
test('caixa.diasInadimplencia: so inteiro de 1 em diante, senao 5 (diferente do painel, que aceita decimal)', () => {
    const C = require('../services/financeiro/caixa');
    for (const v of VALORES) {
        const novo = comEnv({ INADIMPLENCIA_DIAS: v }, () => C.diasInadimplencia());
        const antigo = comEnv({ INADIMPLENCIA_DIAS: v }, () => { const n = Number(process.env.INADIMPLENCIA_DIAS); return Number.isInteger(n) && n >= 1 ? n : 5; });
        igual(novo, antigo, `INADIMPLENCIA_DIAS=${JSON.stringify(v)}`);
    }
    assert.equal(comEnv({ INADIMPLENCIA_DIAS: '2.5' }, () => C.diasInadimplencia()), 5);
    assert.equal(comEnv({ INADIMPLENCIA_DIAS: '7' }, () => C.diasInadimplencia()), 7);
});
test('caixa: bancos consultados e endereco do ERP no e-mail', () => {
    const src = ler('services/financeiro/caixa.js');
    assert.ok(src.includes("String(Config.texto('CAIXA_SALDO_PROVEDORES')).toLowerCase()"));
    assert.ok(src.includes("String(Config.texto('APP_PUBLIC_URL')).replace("));
});

// ---- consulta de documentos ----
test('consultaDocumentos: enderecos, intervalo e prazo das consultas valem como antes', () => {
    const src = ler('services/consultaDocumentos.js');
    for (const t of ["(Config.texto('CPFHUB_API_URL')).replace(", "(Config.texto('BRASILAPI_URL')).replace(", "(Config.texto('VIACEP_URL')).replace(",
        "parseInt(Config.bruto('CPFHUB_MIN_INTERVAL_MS'), 10) || Config.padrao('CPFHUB_MIN_INTERVAL_MS')",
        "parseInt(Config.bruto('CONSULTA_TIMEOUT_MS'), 10) || Config.padrao('CONSULTA_TIMEOUT_MS')",
        "return Config.texto('CPFHUB_API_KEY').trim();"]) assert.ok(src.includes(t), t);
    for (const v of [...VALORES, '1000ms']) {
        igual(comEnv({ CPFHUB_MIN_INTERVAL_MS: v }, () => parseInt(Config.bruto('CPFHUB_MIN_INTERVAL_MS'), 10) || Config.padrao('CPFHUB_MIN_INTERVAL_MS')),
            comEnv({ CPFHUB_MIN_INTERVAL_MS: v }, () => parseInt(process.env.CPFHUB_MIN_INTERVAL_MS, 10) || 2000), `CPFHUB_MIN_INTERVAL_MS=${JSON.stringify(v)}`);
        igual(comEnv({ CONSULTA_TIMEOUT_MS: v }, () => parseInt(Config.bruto('CONSULTA_TIMEOUT_MS'), 10) || Config.padrao('CONSULTA_TIMEOUT_MS')),
            comEnv({ CONSULTA_TIMEOUT_MS: v }, () => parseInt(process.env.CONSULTA_TIMEOUT_MS, 10) || 8000), `CONSULTA_TIMEOUT_MS=${JSON.stringify(v)}`);
    }
    for (const v of [undefined, '', '  chave  ', 'k']) {
        igual(comEnv({ CPFHUB_API_KEY: v }, () => Config.texto('CPFHUB_API_KEY').trim()), comEnv({ CPFHUB_API_KEY: v }, () => (process.env.CPFHUB_API_KEY || '').trim()), `CPFHUB_API_KEY=${JSON.stringify(v)}`);
    }
});

// ---- NFS-e ----
function nfseAntigo(e) {
    const num = (v, p = 0) => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : p; };
    return {
        automatico: e.NFSE_ATIVO === 'true',
        servicoId: e.NFSE_SERVICO_ID || null,
        servicoCodigo: e.NFSE_SERVICO_CODIGO || null,
        servicoNome: e.NFSE_SERVICO_NOME || null,
        descricao: e.NFSE_DESCRICAO || 'Serviços de manutenção de sistemas de climatização{contrato}',
        observacoes: e.NFSE_OBSERVACOES || '',
        impostos: { retainIss: e.NFSE_RETER_ISS === 'true', iss: num(e.NFSE_ISS), cofins: num(e.NFSE_COFINS), csll: num(e.NFSE_CSLL), inss: num(e.NFSE_INSS), ir: num(e.NFSE_IR), pis: num(e.NFSE_PIS) },
        reforma: { nbsCode: e.NFSE_NBS || null, taxSituationCode: e.NFSE_SITUACAO_TRIBUTARIA || null, taxClassificationCode: e.NFSE_CLASSIFICACAO_TRIBUTARIA || null, operationIndicatorCode: e.NFSE_INDICADOR_OPERACAO || null },
    };
}
const NFSE_VARS = Object.keys(NOVAS).filter((n) => n.startsWith('NFSE_'));
test('nfse.config(): com o ambiente vazio, cheio e com valores estranhos, igual ao codigo antigo', () => {
    const N = require('../services/financeiro/nfse');
    const cenarios = [
        {},
        Object.fromEntries(NFSE_VARS.map((n) => [n, ''])),
        Object.fromEntries(NFSE_VARS.map((n) => [n, n.includes('ATIVO') || n.includes('RETER') ? 'true' : (['NFSE_ISS', 'NFSE_COFINS', 'NFSE_CSLL', 'NFSE_INSS', 'NFSE_IR', 'NFSE_PIS'].includes(n) ? '2,5' : 'x-' + n)])),
        { NFSE_ATIVO: 'TRUE', NFSE_RETER_ISS: 'True', NFSE_ISS: 'abc', NFSE_COFINS: ' 3 ', NFSE_CSLL: '-1', NFSE_INSS: '1e1', NFSE_IR: '0', NFSE_PIS: '7,5', NFSE_SERVICO_ID: '  ' },
    ];
    for (const c of cenarios) {
        const base = Object.fromEntries(NFSE_VARS.map((n) => [n, undefined]));
        const vars = { ...base, ...c };
        const novo = comEnv(vars, () => N.config());
        const antigo = comEnv(vars, () => nfseAntigo(process.env));
        assert.deepEqual(novo, antigo, JSON.stringify(c));
    }
});
test('nfse.configurada: precisa do identificador ou do codigo do servico; descricao padrao mantida', () => {
    const N = require('../services/financeiro/nfse');
    const limpo = Object.fromEntries(NFSE_VARS.map((n) => [n, undefined]));
    assert.equal(comEnv(limpo, () => N.configurada()), false);
    assert.equal(comEnv({ ...limpo, NFSE_SERVICO_CODIGO: '14.01' }, () => N.configurada()), true);
    assert.equal(comEnv({ ...limpo, NFSE_SERVICO_ID: 'svc_1' }, () => N.configurada()), true);
    assert.equal(comEnv(limpo, () => N.config().descricao), 'Serviços de manutenção de sistemas de climatização{contrato}');
    assert.ok(ler('services/financeiro/nfse.js').includes('Number(cob.mock) === 1 && Config.emProducao()'));
});

// ---- resumo financeiro da IA ----
test('ia/financeiro: destinatarios do resumo vem da configuracao', () => {
    assert.ok(ler('services/ia/financeiro.js').includes("String(Config.texto('FINANCEIRO_RESUMO_EMAIL')).split(',')"));
    for (const v of [undefined, '', 'a@x.com', ' a@x.com , b@y.com ,']) {
        const novo = comEnv({ FINANCEIRO_RESUMO_EMAIL: v }, () => String(Config.texto('FINANCEIRO_RESUMO_EMAIL')).split(',').map((x) => x.trim()).filter(Boolean));
        const antigo = comEnv({ FINANCEIRO_RESUMO_EMAIL: v }, () => String(process.env.FINANCEIRO_RESUMO_EMAIL || '').split(',').map((x) => x.trim()).filter(Boolean));
        assert.deepEqual(novo, antigo, String(v));
    }
});

// ---- guarda estatica ----
test('guarda: os 6 servicos da area 9 nao leem mais process.env e usam o modulo unico', () => {
    for (const rel of ['services/Mailer.js', 'services/ia/cliente.js', 'services/ia/financeiro.js', 'services/financeiro/caixa.js', 'services/consultaDocumentos.js', 'services/financeiro/nfse.js']) {
        const src = ler(rel);
        assert.ok(!/process\.env/.test(src), `${rel} ainda le process.env`);
        assert.ok(/^const Config = require\('(\.\.\/)+config'\);/m.test(src), `${rel} nao importa o modulo unico`);
    }
});
