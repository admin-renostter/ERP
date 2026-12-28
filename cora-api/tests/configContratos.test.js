'use strict';
// Fase 1.2, area de contratos e assinaturas: os leitores novos do config/index.js (inteiro, naoZero,
// numeroOuNaN, emProducao e o parametro env) equivalem EXATAMENTE as expressoes que substituiram, e
// os servicos migrados continuam se comportando como antes. Nada aqui precisa de banco: a maior
// parte dos testes de contratos so roda no Postgres da CI, entao esta area e protegida tambem aqui.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const Config = require('../config');
const Assinatura = require('../services/contratos/assinatura');
const Onboarding = require('../services/contratos/onboarding');
const Valor = require('../services/contratos/valor');
const Modelos = require('../services/contratos/modelos');

const RAIZ = path.join(__dirname, '..');
const VALORES = [undefined, '', ' ', '0', '1', '5', '10', '90', '91', '99', '100', '-3', '2.5', '3.0', 'abc', '1e1', ' 7 ', 'Infinity', 'NaN', '0x10', '1,5'];
const TEXTOS = [undefined, '', ' ', 'abc', '0', 'true', 'false', 'FALSE', ' false ', 'mes', 'Mes', ' MES ', 'https://x.com/', 'a, b;c'];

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

// ---- as expressoes ORIGINAIS, copiadas dos arquivos antes da migracao ----
const prazoAntigo = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 90 ? n : 10; }; // assinatura.js
const diasOnboardingAntigo = (v, dias) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 99 && String(v ?? '').trim() !== '' ? n : dias; }; // onboarding.js
const limiteAntigo = (v) => Math.max(0, Number(v) || 10); // assinatura.js (AUTENTIQUE_LIMITE_MENSAL)

test('inteiro(): prazo de assinatura equivale a "inteiro de 1 a 90, senao 10" para todos os valores', () => {
    for (const v of VALORES) {
        assert.equal(um('CONTRATOS_PRAZO_ASSINATURA_DIAS', v, () => Config.inteiro('CONTRATOS_PRAZO_ASSINATURA_DIAS')), prazoAntigo(v), rotulo(v));
    }
});

test('inteiro(): dias do onboarding equivalem a "inteiro de 0 a 99 e nao vazio, senao o padrao do passo"', () => {
    const passos = Onboarding.PASSOS.filter((p) => p.chave);
    assert.equal(passos.length, 4);
    for (const p of passos) {
        for (const v of VALORES) {
            assert.equal(um(p.chave, v, () => Config.inteiro(p.chave)), diasOnboardingAntigo(v, p.dias), `${p.chave}=${rotulo(v)}`);
        }
    }
});

test('o catalogo repete os mesmos numeros do codigo (padrao de cada passo e limites do prazo)', () => {
    for (const p of Onboarding.PASSOS.filter((x) => x.chave)) {
        const d = Config.CATALOGO[p.chave];
        assert.ok(d, `${p.chave} nao esta no catalogo`);
        assert.equal(d.tipo, 'inteiro', p.chave);
        assert.equal(d.padrao, p.dias, `${p.chave}: padrao do catalogo difere do passo`);
        assert.equal(d.min, 0, p.chave);
        assert.equal(d.max, 99, p.chave);
    }
    const prazo = Config.CATALOGO.CONTRATOS_PRAZO_ASSINATURA_DIAS;
    assert.equal(prazo.padrao, Assinatura.PRAZO_DIAS);
    assert.equal(prazo.max, Assinatura.PRAZO_MAX_DIAS);
    assert.equal(prazo.min, 1);
});

test('naoZero(): equivale a Number(v) || 10 (limite mensal da Autentique), para todos os valores', () => {
    for (const v of VALORES) {
        mesmo(um('AUTENTIQUE_LIMITE_MENSAL', v, () => Config.naoZero('AUTENTIQUE_LIMITE_MENSAL')), Number(v) || 10, rotulo(v));
        assert.equal(um('AUTENTIQUE_LIMITE_MENSAL', v, () => Math.max(0, Config.naoZero('AUTENTIQUE_LIMITE_MENSAL'))), limiteAntigo(v), `max ${rotulo(v)}`);
    }
    assert.equal(um('AUTENTIQUE_LIMITE_MENSAL', '-3', () => Math.max(0, Config.naoZero('AUTENTIQUE_LIMITE_MENSAL'))), 0, 'negativo vira 0 no limite');
});

test('numeroOuNaN(): equivale a Number(v ?? padrao): so o ausente usa o padrao, vazio vale 0 e texto vira NaN', () => {
    const nomes = Object.keys(Config.CATALOGO).filter((n) => Config.CATALOGO[n].tipo === 'numeroOuNaN');
    assert.equal(nomes.length, 5, 'multa, juros, antecedencia da cobranca e da visita, e as horas do sabado na agenda');
    for (const nome of nomes) {
        for (const v of VALORES) {
            mesmo(um(nome, v, () => Config.numeroOuNaN(nome)), Number(v ?? Config.CATALOGO[nome].padrao), `${nome}=${rotulo(v)}`);
        }
    }
    assert.ok(Number.isNaN(um('COBRANCA_MULTA_PCT', 'abc', () => Config.numeroOuNaN('COBRANCA_MULTA_PCT'))), 'texto continua virando NaN, como antes');
    assert.equal(um('COBRANCA_MULTA_PCT', '', () => Config.numeroOuNaN('COBRANCA_MULTA_PCT')), 0);
    assert.equal(um('COBRANCA_MULTA_PCT', undefined, () => Config.numeroOuNaN('COBRANCA_MULTA_PCT')), 2);
});

// nome -> padrao ORIGINAL escrito no codigo antes da migracao (`process.env.X || padrao`)
const TEXTOS_ANTIGOS = {
    APP_PUBLIC_URL: 'https://erp.renostter.com',
    COMPANY_NAME: 'Renostter', COMPANY_CNPJ: '', COMPANY_ADDRESS: '', COMPANY_CITY: '', COMPANY_STATE: '',
    CONTRATOS_AVISOS_EMAIL: '', CONTRATOS_REPRESENTANTE_EMAIL: '', CONTRATOS_REPRESENTANTE_NOME: '',
    RH_REPRESENTANTE_EMAIL: '', RH_REPRESENTANTE_NOME: '',
    CONTRATOS_ASSINATURA_PROPRIA: 'true', CONTRATOS_COBRANCA_FORMA: 'escolha', CONTRATOS_COBRANCA_AUTO: 'true',
    ONBOARDING_ATIVO: 'true', PMOC_CHECKLIST_TIPO: 'Mensal', CONTRATOS_VALOR_POR: '',
};

test('texto(): todas as variaveis de texto equivalem a "env || padrao antigo"', () => {
    for (const [nome, padrao] of Object.entries(TEXTOS_ANTIGOS)) {
        assert.equal(Config.CATALOGO[nome] && Config.CATALOGO[nome].tipo, 'texto', `${nome} deveria ser texto no catalogo`);
        for (const v of TEXTOS) {
            assert.equal(um(nome, v, () => Config.texto(nome)), v || padrao, `${nome}=${rotulo(v)}`);
        }
    }
});

test('texto(): o "texto de reserva" de um ponto do codigo (CNPJ do RH, cidade) continua valendo com ||', () => {
    for (const v of TEXTOS) {
        assert.equal(um('COMPANY_CNPJ', v, () => Config.texto('COMPANY_CNPJ') || '__.___.___/____-__'), v || '__.___.___/____-__', `cnpj ${rotulo(v)}`);
        assert.equal(um('COMPANY_CITY', v, () => Config.texto('COMPANY_CITY') || 'São Paulo'), v || 'São Paulo', `cidade ${rotulo(v)}`);
    }
});

test('correntes com || (e-mails do representante e nome) equivalem as expressoes antigas em todas as combinacoes', () => {
    const vals = [undefined, '', 'a@x.com', 'b@y.com, c@z.com'];
    for (const a of vals) for (const b of vals) for (const c of vals) {
        comEnv({ CONTRATOS_AVISOS_EMAIL: a, CONTRATOS_REPRESENTANTE_EMAIL: b, RH_REPRESENTANTE_EMAIL: c }, () => {
            const e = process.env;
            assert.equal(String(Config.texto('CONTRATOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_REPRESENTANTE_EMAIL') || Config.texto('RH_REPRESENTANTE_EMAIL')),
                String(e.CONTRATOS_AVISOS_EMAIL || e.CONTRATOS_REPRESENTANTE_EMAIL || e.RH_REPRESENTANTE_EMAIL || ''), `avisos ${a}|${b}|${c}`);
            assert.equal(String(Config.texto('CONTRATOS_REPRESENTANTE_EMAIL') || Config.texto('RH_REPRESENTANTE_EMAIL')),
                String(e.CONTRATOS_REPRESENTANTE_EMAIL || e.RH_REPRESENTANTE_EMAIL || ''), `representante ${b}|${c}`);
        });
    }
    for (const n1 of vals) for (const n2 of vals) for (const n3 of vals) {
        comEnv({ CONTRATOS_REPRESENTANTE_NOME: n1, RH_REPRESENTANTE_NOME: n2, COMPANY_NAME: n3 }, () => {
            const e = process.env;
            assert.equal(Config.texto('CONTRATOS_REPRESENTANTE_NOME') || Config.texto('RH_REPRESENTANTE_NOME') || Config.texto('COMPANY_NAME'),
                e.CONTRATOS_REPRESENTANTE_NOME || e.RH_REPRESENTANTE_NOME || e.COMPANY_NAME || 'Renostter', `nome ${n1}|${n2}|${n3}`);
        });
    }
});

test('emProducao() equivale a NODE_ENV === "production"', () => {
    for (const v of ['production', 'Production', 'development', 'test', '', ' production', undefined]) {
        assert.equal(um('NODE_ENV', v, () => Config.emProducao()), v === 'production', rotulo(v));
        assert.equal(Config.emProducao({ NODE_ENV: v }), v === 'production', `env passado ${rotulo(v)}`);
    }
});

test('o parametro env: le do objeto passado e nunca do process.env', () => {
    assert.equal(Config.texto('COMPANY_NAME', { COMPANY_NAME: 'Acme' }), 'Acme');
    assert.equal(Config.texto('COMPANY_NAME', {}), 'Renostter');
    assert.equal(um('COMPANY_NAME', 'DoProcesso', () => Config.texto('COMPANY_NAME', {})), 'Renostter', 'env vazio nao cai no process.env');
    assert.equal(um('COMPANY_NAME', 'DoProcesso', () => Config.texto('COMPANY_NAME')), 'DoProcesso', 'sem env, usa o process.env');
    assert.equal(Config.inteiro('ONBOARDING_DIAS_PMOC', { ONBOARDING_DIAS_PMOC: '20' }), 20);
    assert.equal(Config.naoZero('AUTENTIQUE_LIMITE_MENSAL', { AUTENTIQUE_LIMITE_MENSAL: '3' }), 3);
    assert.equal(Config.numeroOuNaN('COBRANCA_JUROS_MES_PCT', {}), 1);
});

test('tipo trocado nos leitores novos tambem da erro', () => {
    assert.throws(() => Config.inteiro('AUTENTIQUE_LIMITE_MENSAL'), /declarada como "naoZero"/);
    assert.throws(() => Config.naoZero('CONTRATOS_PRAZO_ASSINATURA_DIAS'), /declarada como "inteiro"/);
    assert.throws(() => Config.numeroOuNaN('COBRANCA_MULTA_PCT_ERRADA'), /não declarada/);
    assert.throws(() => Config.texto('COBRANCA_MULTA_PCT'), /declarada como "numeroOuNaN"/);
});

// ---- os servicos migrados continuam se comportando como antes ----
test('assinatura.prazoPadrao(): igual a antes para todos os valores da variavel', () => {
    for (const v of VALORES) {
        assert.equal(um('CONTRATOS_PRAZO_ASSINATURA_DIAS', v, () => Assinatura.prazoPadrao()), prazoAntigo(v), rotulo(v));
    }
});

test('assinatura.usoDoMes(): o limite mensal segue a variavel como antes', async () => {
    const db = { dbGet: async () => ({ n: 2 }) };
    for (const v of VALORES) {
        const r = await comEnvAsync({ AUTENTIQUE_LIMITE_MENSAL: v }, () => Assinatura.usoDoMes(db));
        const limite = limiteAntigo(v);
        assert.deepEqual(r, { usados: 4, limite, restam: Math.max(0, limite - 4) }, rotulo(v));
    }
});

test('valor.modo(): "mes" so quando a variavel e "mes" (sem diferenciar maiuscula e espacos)', () => {
    for (const v of TEXTOS) {
        const esperado = String(v || '').trim().toLowerCase() === 'mes' ? 'mes' : 'periodo';
        assert.equal(um('CONTRATOS_VALOR_POR', v, () => Valor.modo()), esperado, rotulo(v));
    }
});

test('modelos.montarDados(): os dados da empresa vem das variaveis, com os mesmos padroes', () => {
    const vazio = comEnv({ COMPANY_NAME: undefined, COMPANY_CNPJ: undefined, COMPANY_ADDRESS: undefined, COMPANY_CITY: undefined, COMPANY_STATE: undefined }, () => Modelos.montarDados({}).empresa);
    assert.deepEqual(vazio, { nome: 'Renostter', cnpj: '', endereco: '', cidade: '', estado: '' });
    const cheio = comEnv({ COMPANY_NAME: 'Acme', COMPANY_CNPJ: '11.111.111/0001-11', COMPANY_ADDRESS: 'Rua A, 1', COMPANY_CITY: 'Santos', COMPANY_STATE: 'SP' }, () => Modelos.montarDados({}).empresa);
    assert.deepEqual(cheio, { nome: 'Acme', cnpj: '11.111.111/0001-11', endereco: 'Rua A, 1', cidade: 'Santos', estado: 'SP' });
    const vazias = comEnv({ COMPANY_NAME: '', COMPANY_CNPJ: '' }, () => Modelos.montarDados({}).empresa);
    assert.equal(vazias.nome, 'Renostter', 'nome vazio cai no padrao (||)');
});

test('a area de contratos e assinaturas nao le mais o ambiente diretamente', () => {
    const arquivos = ['services/assinaturas.js', 'services/contratos/alteracoes.js', 'services/contratos/assinatura.js',
        'services/contratos/cobranca.js', 'services/contratos/modelos.js', 'services/contratos/onboarding.js',
        'services/contratos/pmocVisita.js', 'services/contratos/valor.js', 'services/contratos/visitas.js'];
    for (const rel of arquivos) {
        const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        assert.ok(!/process\.env/.test(src), `${rel} ainda le process.env`);
        assert.ok(/require\('(\.\.\/)+config'\)/.test(src), `${rel} nao usa o modulo config`);
    }
});

test('pontos que so rodam com banco usam o leitor certo para cada variavel (a CI com Postgres cobre o resto)', () => {
    const esperado = {
        'services/assinaturas.js': [["Config.texto('APP_PUBLIC_URL')", 1]],
        'services/contratos/cobranca.js': [
            ["Config.numeroOuNaN('COBRANCA_MULTA_PCT')", 1], ["Config.numeroOuNaN('COBRANCA_JUROS_MES_PCT')", 1],
            ["Config.numeroOuNaN('CONTRATOS_COBRANCA_ANTECEDENCIA_DIAS')", 1], ["Config.texto('CONTRATOS_COBRANCA_FORMA')", 1],
            ["Config.texto('CONTRATOS_COBRANCA_AUTO')", 1],
        ],
        'services/contratos/visitas.js': [["Config.numeroOuNaN('CONTRATOS_VISITA_ANTECEDENCIA_DIAS')", 2]],
        'services/contratos/onboarding.js': [["Config.inteiro(def.chave)", 1], ["Config.texto('ONBOARDING_ATIVO')", 1], ["Config.texto('APP_PUBLIC_URL')", 1]],
        'services/contratos/alteracoes.js': [
            ["Config.texto('CONTRATOS_AVISOS_EMAIL') || Config.texto('CONTRATOS_REPRESENTANTE_EMAIL') || Config.texto('RH_REPRESENTANTE_EMAIL')", 1],
            ["Config.texto('APP_PUBLIC_URL')", 1],
            ["nome: Config.texto('COMPANY_NAME'), cnpj: Config.texto('COMPANY_CNPJ'), cidade: Config.texto('COMPANY_CITY')", 1],
        ],
        'services/contratos/pmocVisita.js': [["Config.texto('PMOC_CHECKLIST_TIPO')", 1]],
        'services/contratos/assinatura.js': [
            ["Config.texto('CONTRATOS_ASSINATURA_PROPRIA')", 1], ["Config.emProducao()", 1],
            ["Config.texto('CONTRATOS_REPRESENTANTE_NOME') || Config.texto('RH_REPRESENTANTE_NOME') || Config.texto('COMPANY_NAME')", 1],
            ["String(Config.texto('CONTRATOS_REPRESENTANTE_EMAIL') || Config.texto('RH_REPRESENTANTE_EMAIL'))", 2],
            ["Config.texto('APP_PUBLIC_URL')", 1],
        ],
    };
    for (const [rel, trechos] of Object.entries(esperado)) {
        const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        for (const [trecho, vezes] of trechos) {
            const achou = src.split(trecho).length - 1;
            assert.equal(achou, vezes, `${rel}: esperava ${vezes}x ${trecho} e achei ${achou}`);
        }
    }
});

test('validar(): avisos dos tipos novos (inteiro, naoZero, numeroOuNaN) e silencio quando esta tudo certo', () => {
    const por = Object.fromEntries(Config.validar({
        CONTRATOS_PRAZO_ASSINATURA_DIAS: '200', ONBOARDING_DIAS_PMOC: '2.5', AUTENTIQUE_LIMITE_MENSAL: '0',
        COBRANCA_MULTA_PCT: 'dois', COBRANCA_JUROS_MES_PCT: '', CONTRATOS_COBRANCA_ANTECEDENCIA_DIAS: '5',
        ONBOARDING_DIAS_VISTORIA: '12', CONTRATOS_VISITA_ANTECEDENCIA_DIAS: '7',
    }).map((a) => [a.nome, a.problema]));
    assert.match(por.CONTRATOS_PRAZO_ASSINATURA_DIAS, /inteiro de 1 a 90.*10/);
    assert.match(por.ONBOARDING_DIAS_PMOC, /inteiro de 0 a 99.*15/);
    assert.match(por.AUTENTIQUE_LIMITE_MENSAL, /diferente de zero.*10/);
    assert.match(por.COBRANCA_MULTA_PCT, /não é um número.*NaN/);
    assert.match(por.COBRANCA_JUROS_MES_PCT, /vazia: vale 0.*1/);
    for (const ok of ['CONTRATOS_COBRANCA_ANTECEDENCIA_DIAS', 'ONBOARDING_DIAS_VISTORIA', 'CONTRATOS_VISITA_ANTECEDENCIA_DIAS']) {
        assert.equal(por[ok], undefined, `${ok} esta certa e nao devia avisar`);
    }
    assert.deepEqual(Config.validar({}), []);
});
