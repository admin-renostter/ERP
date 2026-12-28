'use strict';
// Fase 1.2: configuracao unica (config/index.js). O que se garante aqui:
//  - cada leitor devolve EXATAMENTE o mesmo que a expressao antiga que ele substituiu;
//  - le na hora da chamada (a tela de Configuracoes grava process.env em tempo de execucao);
//  - nome fora do catalogo e tipo trocado dao erro, e todo nome usado no codigo esta no catalogo;
//  - validar() so avisa, nunca bloqueia, e nao mostra valor de variavel sensivel;
//  - custoTecnico e LoginGuard continuam com o mesmo comportamento depois de migrados.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const Config = require('../config');

const RAIZ = path.join(__dirname, '..');
const VALORES = [undefined, '', ' ', '0', '5', '-3', '2.5', 'abc', '1e3', ' 7 ', 'Infinity', 'NaN', '0x10', '1,5'];

// ---- as expressoes ORIGINAIS, copiadas dos arquivos antes da migracao ----
const numAntigo = (v, padrao) => { const n = Number(v); return Number.isFinite(n) ? n : padrao; }; // custoTecnico.js
const numPositivoAntigo = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d); // LoginGuard.js

function comEnv(nome, valor, fn) {
    const antes = Object.prototype.hasOwnProperty.call(process.env, nome) ? process.env[nome] : undefined;
    if (valor === undefined) delete process.env[nome]; else process.env[nome] = valor;
    try { return fn(); } finally {
        if (antes === undefined) delete process.env[nome]; else process.env[nome] = antes;
    }
}

const rotulo = (v) => (v === undefined ? 'ausente' : JSON.stringify(v));

test('numero() equivale a Number(v) finito ou padrao, para todos os valores de ambiente', () => {
    const nomes = Object.keys(Config.CATALOGO).filter((n) => Config.CATALOGO[n].tipo === 'numero');
    assert.ok(nomes.length >= 6, 'o catalogo devia ter as variaveis de custo e agenda');
    for (const nome of nomes) {
        for (const v of VALORES) {
            const esperado = numAntigo(v, Config.CATALOGO[nome].padrao);
            const real = comEnv(nome, v, () => Config.numero(nome));
            assert.equal(real, esperado, `${nome}=${rotulo(v)}`);
        }
    }
});

test("numero(): vazio vale 0 (como sempre foi), nao o padrao", () => {
    assert.equal(comEnv('ENCARGOS_CLT_PCT', '', () => Config.numero('ENCARGOS_CLT_PCT')), 0);
    assert.equal(comEnv('ENCARGOS_CLT_PCT', undefined, () => Config.numero('ENCARGOS_CLT_PCT')), 80);
});

test('positivo() equivale a "finito e maior que zero, senao padrao", para todos os valores', () => {
    const nomes = Object.keys(Config.CATALOGO).filter((n) => Config.CATALOGO[n].tipo === 'positivo');
    assert.equal(nomes.length, 8, 'as 7 variaveis do LoginGuard e o alerta de peca parada do SLA');
    for (const nome of nomes) {
        for (const v of VALORES) {
            const esperado = numPositivoAntigo(v, Config.CATALOGO[nome].padrao);
            const real = comEnv(nome, v, () => Config.positivo(nome));
            assert.equal(real, esperado, `${nome}=${rotulo(v)}`);
        }
    }
});

test('positivo(): zero, negativo e texto caem no padrao', () => {
    for (const v of ['0', '-5', 'abc', '']) {
        assert.equal(comEnv('LOGIN_IP_MAX', v, () => Config.positivo('LOGIN_IP_MAX')), 30, rotulo(v));
    }
    assert.equal(comEnv('LOGIN_IP_MAX', '7', () => Config.positivo('LOGIN_IP_MAX')), 7);
});

test('horas do mes: 0 ou texto volta a 220 (o "|| 220" do original)', () => {
    const horas = () => Config.numero('HORAS_MES_TECNICO') || Config.padrao('HORAS_MES_TECNICO');
    const antigo = (v) => numAntigo(v, 220) || 220;
    for (const v of VALORES) {
        assert.equal(comEnv('HORAS_MES_TECNICO', v, horas), antigo(v), rotulo(v));
    }
});

test('texto() equivale a process.env.X || padrao (vazio conta como ausente)', () => {
    // o catalogo ainda nao tem variavel de texto: registra uma so para o teste
    Config.CATALOGO.__TESTE_TEXTO = { tipo: 'texto', padrao: 'padrao-x', grupo: 't', descricao: 't' };
    try {
        for (const v of [undefined, '', 'abc', ' ', '0']) {
            const esperado = v || 'padrao-x';
            assert.equal(comEnv('__TESTE_TEXTO', v, () => Config.texto('__TESTE_TEXTO')), esperado, rotulo(v));
        }
        assert.equal(comEnv('__TESTE_TEXTO', 'x', () => Config.bruto('__TESTE_TEXTO')), 'x');
        assert.equal(comEnv('__TESTE_TEXTO', undefined, () => Config.bruto('__TESTE_TEXTO')), undefined);
    } finally {
        delete Config.CATALOGO.__TESTE_TEXTO;
    }
});

test('le na hora: mudar process.env depois de carregar o modulo vale na chamada seguinte', () => {
    delete process.env.AGENDA_HORAS_DIA;
    assert.equal(Config.numero('AGENDA_HORAS_DIA'), 8);
    process.env.AGENDA_HORAS_DIA = '6';
    try {
        assert.equal(Config.numero('AGENDA_HORAS_DIA'), 6);
        process.env.AGENDA_HORAS_DIA = '9';
        assert.equal(Config.numero('AGENDA_HORAS_DIA'), 9);
    } finally { delete process.env.AGENDA_HORAS_DIA; }
    assert.equal(Config.numero('AGENDA_HORAS_DIA'), 8);
});

test('nome fora do catalogo e tipo trocado dao erro na hora', () => {
    assert.throws(() => Config.numero('AGENDA_HORAS_DIAA'), /não declarada no catálogo/);
    assert.throws(() => Config.texto('ENCARGOS_CLT_PCT'), /declarada como "numero", mas foi lida como "texto"/);
    assert.throws(() => Config.positivo('ENCARGOS_CLT_PCT'), /declarada como "numero"/);
    assert.throws(() => Config.bruto('NAO_EXISTE'), /não declarada/);
    assert.throws(() => Config.padrao('NAO_EXISTE'), /não declarada/);
});

test('catalogo coerente: tipo valido, padrao do tipo certo, descricao e grupo preenchidos', () => {
    for (const [nome, d] of Object.entries(Config.CATALOGO)) {
        assert.ok(/^[A-Z][A-Z0-9_]*$/.test(nome), `${nome}: nome fora do padrao`);
        assert.ok(Config.TIPOS.includes(d.tipo), `${nome}: tipo ${d.tipo}`);
        if (d.tipo === 'texto') assert.equal(typeof d.padrao, 'string', nome);
        else assert.ok(Number.isFinite(d.padrao), `${nome}: padrao nao numerico`);
        if (d.tipo === 'positivo') assert.ok(d.padrao > 0, `${nome}: padrao de "positivo" precisa ser > 0`);
        assert.ok(d.grupo && d.descricao, `${nome}: sem grupo ou descricao`);
    }
});

test('todo Config.<leitor>("NOME") escrito no codigo esta no catalogo e com o tipo certo', () => {
    const achados = [];
    const pastas = ['services', 'routes', 'middleware', 'jobs', 'infra', 'gateways', 'llm', 'mcp', 'openclaw', 'db', 'server.js',
    'CobrancaManager.js', 'cora.service.js', 'GarantiaNotificationService.js', 'NotificationService.js', 'WhatsAppService.js', 'database.js', 'crypto.js'];
    const visitar = (p) => {
        const abs = path.join(RAIZ, p);
        if (!fs.existsSync(abs)) return;
        const st = fs.statSync(abs);
        if (st.isDirectory()) {
            for (const f of fs.readdirSync(abs)) if (f !== 'node_modules') visitar(path.join(p, f));
        } else if (abs.endsWith('.js')) {
            const src = fs.readFileSync(abs, 'utf8');
            const re = /\bConfig\.(texto|numeroOuNaN|acimaDeZero|naoNegativo|numero|positivo|inteiro|naoZero|bruto|padrao)\(\s*(['"`])([^'"`]+)\2/g;
            let m;
            while ((m = re.exec(src))) achados.push({ arq: p.replace(/\\/g, '/'), leitor: m[1], nome: m[3] });
        }
    };
    pastas.forEach(visitar);
    assert.ok(achados.length >= 398, `esperava ao menos as 398 leituras migradas (custo, login, contratos, reunioes, crm, rh, chamados, servicos pequenos, seguranca e integracoes, e-mail, IA, caixa, NFS-e, tela de configurações, WhatsApp e cobrança, middleware e rotas, infra, gateways, lembretes, IA e MCP, servidor, banco, crypto e servicos da raiz), achei ${achados.length}`);
    for (const { arq, leitor, nome } of achados) {
        const d = Config.CATALOGO[nome];
        assert.ok(d, `${arq}: ${nome} nao esta no catalogo`);
        if (leitor !== 'bruto' && leitor !== 'padrao') assert.equal(d.tipo, leitor, `${arq}: ${nome} e "${d.tipo}", lido como "${leitor}"`);
    }
});

test('validar(): avisa valor malformado, nao bloqueia e nao mostra valor sensivel', () => {
    const avisos = Config.validar({ LOGIN_IP_MAX: 'abc', LOGIN_ACCOUNT_MAX: '-1', ENCARGOS_CLT_PCT: '', AGENDA_HORAS_DIA: 'x', HORAS_MES_TECNICO: '176' });
    const por = Object.fromEntries(avisos.map((a) => [a.nome, a.problema]));
    assert.match(por.LOGIN_IP_MAX, /precisa ser um número maior que zero.*30/);
    assert.match(por.LOGIN_ACCOUNT_MAX, /maior que zero.*15/);
    assert.match(por.ENCARGOS_CLT_PCT, /vazia: vale 0, não o padrão 80/);
    assert.match(por.AGENDA_HORAS_DIA, /não é um número.*8/);
    assert.equal(por.HORAS_MES_TECNICO, undefined, 'valor correto nao gera aviso');
    assert.deepEqual(Config.validar({}), [], 'sem nada no ambiente, sem aviso');

    Config.CATALOGO.__SEGREDO = { tipo: 'numero', padrao: 1, grupo: 't', descricao: 't', sensivel: true };
    try {
        const s = Config.validar({ __SEGREDO: 'senha-super-secreta' });
        assert.equal(s.length, 1);
        assert.ok(!JSON.stringify(s).includes('senha-super-secreta'), 'valor sensivel vazou no aviso');
    } finally { delete Config.CATALOGO.__SEGREDO; }
});

test('validar() nunca lanca excecao, mesmo com valores estranhos', () => {
    assert.doesNotThrow(() => Config.validar({ LOGIN_IP_MAX: { a: 1 }, AGENDA_HORAS_DIA: null, ENCARGOS_CLT_PCT: [] }));
});

// ---- as areas migradas continuam se comportando como antes ----
function carregarLoginGuard(env) {
    const antes = {};
    for (const k of Object.keys(env)) { antes[k] = process.env[k]; process.env[k] = env[k]; }
    const caminho = require.resolve('../services/LoginGuard');
    delete require.cache[caminho];
    try { return require('../services/LoginGuard').CFG; } finally {
        for (const k of Object.keys(env)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
        delete require.cache[caminho];
    }
}

test('LoginGuard: padroes iguais aos de antes da migracao', () => {
    const cfg = carregarLoginGuard({});
    assert.deepEqual(cfg, {
        windowSec: 900, ipMax: 30, accountIpMax: 5, accountMax: 15,
        lockBaseSec: 900, lockMaxSec: 14400, deviceTtlDays: 90,
    });
});

test('LoginGuard: valor valido vale, valor invalido (texto, zero, negativo) cai no padrao', () => {
    const cfg = carregarLoginGuard({ LOGIN_IP_MAX: '7', LOGIN_ACCOUNT_MAX: 'abc', LOGIN_LOCK_BASE_SEC: '-5', LOGIN_DEVICE_TTL_DAYS: '0', LOGIN_WINDOW_SEC: '60' });
    assert.equal(cfg.ipMax, 7);
    assert.equal(cfg.accountMax, 15);
    assert.equal(cfg.lockBaseSec, 900);
    assert.equal(cfg.deviceTtlDays, 90);
    assert.equal(cfg.windowSec, 60);
});

test('LoginGuard: continua lendo UMA vez, na carga do arquivo (mudar depois nao afeta)', () => {
    const caminho = require.resolve('../services/LoginGuard');
    delete require.cache[caminho];
    process.env.LOGIN_IP_MAX = '11';
    let cfg;
    try { cfg = require('../services/LoginGuard').CFG; } finally { delete process.env.LOGIN_IP_MAX; }
    assert.equal(cfg.ipMax, 11);
    process.env.LOGIN_IP_MAX = '99';
    try { assert.equal(require('../services/LoginGuard').CFG.ipMax, 11); } finally { delete process.env.LOGIN_IP_MAX; }
    delete require.cache[caminho];
});

test('custoTecnico.parametros(): padroes de antes e leitura a cada chamada', () => {
    const t = require('../services/custoTecnico');
    const nomes = ['ENCARGOS_CLT_PCT', 'ENCARGOS_OUTROS_PCT', 'HORAS_MES_TECNICO', 'CUSTO_EXTRA_MENSAL_PADRAO', 'CUSTO_HORA_TECNICO', 'AGENDA_HORAS_DIA'];
    const salvo = Object.fromEntries(nomes.map((n) => [n, process.env[n]]));
    try {
        nomes.forEach((n) => delete process.env[n]);
        assert.deepEqual(t.parametros(), { encargosClt: 80, encargosOutros: 0, horasMes: 220, extraPadrao: 0, padrao: 0, jornadaPadrao: 8 });
        process.env.ENCARGOS_CLT_PCT = '70';
        process.env.HORAS_MES_TECNICO = '0';
        process.env.CUSTO_HORA_TECNICO = '42.5';
        process.env.AGENDA_HORAS_DIA = '9';
        assert.deepEqual(t.parametros(), { encargosClt: 70, encargosOutros: 0, horasMes: 220, extraPadrao: 0, padrao: 42.5, jornadaPadrao: 9 });
    } finally {
        for (const n of nomes) { if (salvo[n] === undefined) delete process.env[n]; else process.env[n] = salvo[n]; }
    }
});

test('server.js chama Config.validar() logo depois do envValidator, so avisando', () => {
    const src = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
    const iVal = src.indexOf('validateEnv()');
    const iCfg = src.indexOf('Config.validar()');
    assert.ok(iVal > 0 && iCfg > iVal, 'Config.validar() precisa vir depois de validateEnv()');
});
