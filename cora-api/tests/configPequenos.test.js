'use strict';
// Fase 1.2, area dos servicos pequenos (alertas, certificado HTTPS, rotinas, agenda, agendamentos, executivo,
// problemas e convite de acesso): cada leitura migrada equivale EXATAMENTE a expressao que substituiu, e os
// servicos continuam se comportando como antes. Sem banco e sem rede: banco, e-mail, cron e timers sao falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub } = require('./_stubs');

// Na CI so existe Postgres (o binario do sqlite3 nao e compilado): o banco vira falso ANTES de qualquer import.
stub('database', { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({}) });

const Config = require('../config');
const Alertas = require('../services/alertas');
const Cert = require('../services/certificado');
const Rotinas = require('../services/rotinas');
const Agenda = require('../services/agenda');
const Agendamentos = require('../services/agendamentos');

const RAIZ = path.join(__dirname, '..');
const NUMEROS = [undefined, '', ' ', 'abc', '0', '-1', '3', '8.5', '1e3', 'Infinity', '0x10'];
const FLAGS = [undefined, '', 'false', 'FALSE', 'true', '0', 'no'];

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
const igual = (a, b, msg) => (Number.isNaN(a) && Number.isNaN(b) ? assert.ok(true) : assert.equal(a, b, msg));

test('naoZero(): CERT_ALERTA_DIAS, ROTINAS_RECUPERAR_HORAS e ROTINAS_RETENCAO_DIAS equivalem a "Number(env) || padrao antigo"', () => {
    const casos = { CERT_ALERTA_DIAS: 20, ROTINAS_RECUPERAR_HORAS: 26, ROTINAS_RETENCAO_DIAS: 90 };
    for (const [nome, padrao] of Object.entries(casos)) {
        for (const v of NUMEROS) assert.equal(um(nome, v, () => Config.naoZero(nome)), Number(v) || padrao, `${nome}=${rotulo(v)}`);
    }
});

test('naoNegativo(): ALERTAS_INTERVALO_MIN equivale a regra antiga (finito e >= 0, senao 60)', () => {
    for (const v of NUMEROS) {
        const x = Number(v);
        assert.equal(um('ALERTAS_INTERVALO_MIN', v, () => Config.naoNegativo('ALERTAS_INTERVALO_MIN')), Number.isFinite(x) && x >= 0 ? x : 60, rotulo(v));
    }
});

test('agenda: horas do dia e do sabado equivalem a "Number(env ?? padrao)" antigo (vazio vale 0, texto vira NaN)', () => {
    for (const v of NUMEROS) {
        igual(um('AGENDA_HORAS_DIA', v, () => Number(Config.bruto('AGENDA_HORAS_DIA') ?? Config.padrao('AGENDA_HORAS_DIA'))), Number(v ?? 8), `DIA=${rotulo(v)}`);
        igual(um('AGENDA_HORAS_SABADO', v, () => Config.numeroOuNaN('AGENDA_HORAS_SABADO')), Number(v ?? 4), `SABADO=${rotulo(v)}`);
    }
});

test('agenda.horasDoDia(): segunda, sabado, domingo e feriado seguem as variaveis como antes', () => {
    const SEG = '2026-12-14', SAB = '2026-12-19', DOM = '2026-12-20', NATAL = '2026-12-25';
    const antigo = (data, jornada, dia, sab) => {
        const dow = new Date(`${data}T12:00:00-03:00`).getUTCDay();
        if (data === NATAL || dow === 0) return 0;
        const d = jornada || Number(dia ?? 8);
        if (dow === 6) return Math.min(Number(sab ?? 4), d);
        return d;
    };
    for (const dia of [undefined, '', '6', '10', 'abc']) {
        for (const sab of [undefined, '', '2', '9', 'abc']) {
            comEnv({ AGENDA_HORAS_DIA: dia, AGENDA_HORAS_SABADO: sab }, () => {
                for (const data of [SEG, SAB, DOM, NATAL]) {
                    for (const jornada of [null, 7]) {
                        igual(Agenda.horasDoDia(data, jornada), antigo(data, jornada, dia, sab), `${data} jornada=${jornada} dia=${rotulo(dia)} sab=${rotulo(sab)}`);
                    }
                }
            });
        }
    }
    comEnv({ AGENDA_HORAS_DIA: undefined, AGENDA_HORAS_SABADO: undefined }, () => {
        assert.equal(Agenda.horasDoDia(SEG), 8);
        assert.equal(Agenda.horasDoDia(SAB), 4);
        assert.equal(Agenda.horasDoDia(DOM), 0);
        assert.equal(Agenda.horasDoDia(NATAL), 0);
    });
});

test('executivo: Number(CUSTO_HORA_TECNICO || 0) com leitura bruta equivale ao antigo, inclusive o NaN de texto', () => {
    for (const v of NUMEROS) igual(um('CUSTO_HORA_TECNICO', v, () => Number(Config.bruto('CUSTO_HORA_TECNICO') || 0)), Number(v || 0), rotulo(v));
});

test('APP_PUBLIC_URL e CORA_ENV: as correntes do alerta e do certificado equivalem ao "A || B || padrao" antigo', () => {
    const urls = [undefined, '', 'https://x.com/', 'meu.dominio.com'];
    const envs = [undefined, '', 'homolog'];
    for (const a of urls) for (const c of envs) {
        comEnv({ APP_PUBLIC_URL: a, CORA_ENV: c }, () => {
            assert.equal(Config.bruto('APP_PUBLIC_URL') || Config.texto('CORA_ENV'), a || c || 'ERP', `${rotulo(a)}|${rotulo(c)}`);
            assert.equal(String(Config.texto('APP_PUBLIC_URL')), String(a || 'https://erp.renostter.com'), `url ${rotulo(a)}`);
        });
    }
});

test('flags de cron e recuperacao: "!== false" e "=== false" equivalem aos antigos', () => {
    for (const v of FLAGS) {
        for (const nome of ['RH_ALERTAS_CRON_ENABLED', 'RH_CONTRATOS_CRON_ENABLED', 'RH_RETENCAO_CRON_ENABLED']) {
            assert.equal(um(nome, v, () => Config.texto(nome) !== 'false'), v !== 'false', `${nome}=${rotulo(v)}`);
        }
        assert.equal(um('ROTINAS_RECUPERACAO', v, () => Config.texto('ROTINAS_RECUPERACAO') === 'false'), v === 'false', `ROTINAS_RECUPERACAO=${rotulo(v)}`);
    }
});

test('catalogo: as 12 variaveis novas estao declaradas, nos grupos certos e sem segredo', () => {
    const esperadas = {
        AGENDA_HORAS_SABADO: ['numeroOuNaN', 4, 'Agenda'], RH_ALERTAS_CRON_ENABLED: ['texto', '', 'RH'], RH_CONTRATOS_CRON_ENABLED: ['texto', '', 'RH'],
        RH_RETENCAO_CRON_ENABLED: ['texto', '', 'RH'], ALERTAS_EMAIL: ['texto', '', 'Alertas e rotinas'], ALERTAS_INTERVALO_MIN: ['naoNegativo', 60, 'Alertas e rotinas'],
        CORA_ENV: ['texto', 'ERP', 'Alertas e rotinas'], CERT_DOMINIOS: ['texto', '', 'Alertas e rotinas'], CERT_ALERTA_DIAS: ['naoZero', 20, 'Alertas e rotinas'],
        ROTINAS_RECUPERAR_HORAS: ['naoZero', 26, 'Alertas e rotinas'], ROTINAS_RECUPERACAO: ['texto', '', 'Alertas e rotinas'], ROTINAS_RETENCAO_DIAS: ['naoZero', 90, 'Alertas e rotinas'],
    };
    for (const [nome, [tipo, padrao, grupo]] of Object.entries(esperadas)) {
        const d = Config.CATALOGO[nome];
        assert.ok(d, `${nome} nao esta no catalogo`);
        assert.equal(d.tipo, tipo, `${nome}: tipo`);
        assert.equal(d.padrao, padrao, `${nome}: padrao`);
        assert.equal(d.grupo, grupo, `${nome}: grupo`);
        assert.ok(!d.sensivel, `${nome} nao e segredo`);
        assert.ok(d.descricao && d.descricao.length > 10, `${nome}: descricao`);
    }
});

test('alertas.destinatarios(): a ordem ALERTAS_EMAIL, avisos de contratos e de chamados vale como antes', () => {
    const lista = [undefined, '', 'a@x.com', 'a@x.com, b@y.com'];
    for (const a of lista) for (const b of lista) for (const c of lista) {
        comEnv({ ALERTAS_EMAIL: a, CONTRATOS_AVISOS_EMAIL: b, CHAMADOS_AVISOS_EMAIL: c }, () => {
            const bruto = a || b || c || '';
            assert.deepEqual(Alertas.destinatarios(), bruto.split(',').map((s) => s.trim()).filter(Boolean), `${rotulo(a)}|${rotulo(b)}|${rotulo(c)}`);
        });
    }
});

test('alertas.alertar(): o intervalo entre avisos vem de ALERTAS_INTERVALO_MIN e o ambiente aparece no e-mail', async () => {
    const enviados = [];
    Alertas._usarMailer(async (m) => { enviados.push(m); });
    try {
        await comEnvAsync({ ALERTAS_EMAIL: 'a@x.com', ALERTAS_INTERVALO_MIN: undefined, APP_PUBLIC_URL: undefined, CORA_ENV: undefined }, async () => {
            Alertas._limpar();
            const r1 = await Alertas.alertar('t:1', 'Falhou', 'detalhe');
            const r2 = await Alertas.alertar('t:1', 'Falhou', 'detalhe');
            assert.equal(r1.enviado, true);
            assert.deepEqual(r2, { enviado: false, motivo: 'limite' }, 'padrao: 60 min bloqueia o segundo');
            assert.match(enviados.at(-1).html, /ERP · /, 'sem endereco nem CORA_ENV: ERP');
        });
        await comEnvAsync({ ALERTAS_EMAIL: 'a@x.com', ALERTAS_INTERVALO_MIN: '0', APP_PUBLIC_URL: undefined, CORA_ENV: 'homolog' }, async () => {
            Alertas._limpar();
            const r1 = await Alertas.alertar('t:2', 'Falhou', 'detalhe');
            const r2 = await Alertas.alertar('t:2', 'Falhou', 'detalhe');
            assert.equal(r1.enviado, true);
            assert.equal(r2.enviado, true, '0 minuto: avisa sempre');
            assert.match(enviados.at(-1).html, /homolog · /);
        });
        await comEnvAsync({ ALERTAS_EMAIL: 'a@x.com', ALERTAS_INTERVALO_MIN: undefined, APP_PUBLIC_URL: 'https://meu.erp.com', CORA_ENV: 'homolog' }, async () => {
            Alertas._limpar();
            await Alertas.alertar('t:3', 'Falhou', 'detalhe');
            assert.match(enviados.at(-1).html, /https:\/\/meu\.erp\.com · /, 'endereco publico vence o CORA_ENV');
        });
    } finally { Alertas._usarMailer(null); Alertas._limpar(); }
});

test('alertas.alertar(): ALERTAS_INTERVALO_MIN esta em minutos (1 min bloqueia aos 30 s e libera aos 61 s)', async () => {
    const enviados = [];
    Alertas._usarMailer(async (m) => { enviados.push(m); });
    const agoraReal = Date.now;
    let t = Date.parse('2026-12-20T12:00:00Z');
    Date.now = () => t;
    try {
        await comEnvAsync({ ALERTAS_EMAIL: 'a@x.com', ALERTAS_INTERVALO_MIN: '1' }, async () => {
            Alertas._limpar();
            assert.equal((await Alertas.alertar('t:min', 'Falhou', 'x')).enviado, true);
            t += 30000;
            assert.deepEqual(await Alertas.alertar('t:min', 'Falhou', 'x'), { enviado: false, motivo: 'limite' }, '30 s depois: bloqueado');
            t += 31000;
            assert.equal((await Alertas.alertar('t:min', 'Falhou', 'x')).enviado, true, '61 s depois: libera');
        });
    } finally { Date.now = agoraReal; Alertas._usarMailer(null); Alertas._limpar(); }
});

test('certificado.dominios(): junta APP_PUBLIC_URL e CERT_DOMINIOS como antes (sem localhost nem 127.x)', () => {
    comEnv({ APP_PUBLIC_URL: undefined, CERT_DOMINIOS: undefined }, () => assert.deepEqual(Cert.dominios(), []));
    comEnv({ APP_PUBLIC_URL: 'https://erp.renostter.com/crm', CERT_DOMINIOS: undefined }, () => assert.deepEqual(Cert.dominios(), ['erp.renostter.com']));
    comEnv({ APP_PUBLIC_URL: 'https://erp.renostter.com', CERT_DOMINIOS: 'site.com, erp.renostter.com ,localhost,127.0.0.1' },
        () => assert.deepEqual(Cert.dominios(), ['erp.renostter.com', 'site.com']));
    comEnv({ APP_PUBLIC_URL: '', CERT_DOMINIOS: 'a.com,b.com' }, () => assert.deepEqual(Cert.dominios(), ['a.com', 'b.com']));
});

test('certificado.verificar(): avisa quando faltam menos dias que CERT_ALERTA_DIAS (padrao 20)', async () => {
    const enviados = [];
    Alertas._usarMailer(async (m) => { enviados.push(m); });
    const agora = Date.parse('2026-12-20T12:00:00Z');
    const venceEm = (dias) => async () => ({ vence_em: new Date(agora + dias * 86400000 + 3600000) });
    try {
        await comEnvAsync({ ALERTAS_EMAIL: 'a@x.com', APP_PUBLIC_URL: 'https://erp.renostter.com', CERT_DOMINIOS: undefined, CERT_ALERTA_DIAS: undefined }, async () => {
            Alertas._limpar();
            let r = await Cert.verificar({ ler: venceEm(30), agora });
            assert.equal(r[0].dias, 30);
            assert.equal(enviados.length, 0, '30 dias: sem aviso');
            r = await Cert.verificar({ ler: venceEm(19), agora });
            assert.equal(enviados.length, 1, '19 dias: avisa');
        });
        enviados.length = 0;
        await comEnvAsync({ ALERTAS_EMAIL: 'a@x.com', APP_PUBLIC_URL: 'https://erp.renostter.com', CERT_DOMINIOS: undefined, CERT_ALERTA_DIAS: '40' }, async () => {
            Alertas._limpar();
            await Cert.verificar({ ler: venceEm(30), agora });
            assert.equal(enviados.length, 1, 'limite 40: 30 dias ja avisa');
        });
    } finally { Alertas._usarMailer(null); Alertas._limpar(); }
});

test('rotinas.limparAntigas(): apaga o historico mais antigo que ROTINAS_RETENCAO_DIAS (padrao 90)', async () => {
    const dbDe = () => { const c = []; return { c, dbRun: async (sql, p) => { c.push({ sql, p }); return { changes: 2 }; } }; };
    for (const [v, dias] of [[undefined, 90], ['30', 30], ['0', 90], ['abc', 90]]) {
        const db = dbDe();
        const antes = Date.now();
        const r = await comEnvAsync({ ROTINAS_RETENCAO_DIAS: v }, () => Rotinas.limparAntigas(db));
        const depois = Date.now();
        assert.equal(r.apagadas, 2);
        const corte = db.c[0].p[0];
        assert.ok(corte >= antes - dias * 86400000 && corte <= depois - dias * 86400000, `retencao ${rotulo(v)} => ${dias} dias`);
    }
});

test('rotinas.iniciarRecuperacao(): ROTINAS_RECUPERACAO=false nao arma os timers', () => {
    const { setTimeout: st, setInterval: si } = global;
    let armados = 0;
    global.setTimeout = () => { armados++; return { unref() {} }; };
    global.setInterval = () => { armados++; return { unref() {} }; };
    try {
        comEnv({ ROTINAS_RECUPERACAO: 'false' }, () => { Rotinas.iniciarRecuperacao(); });
        assert.equal(armados, 0, 'desligado: nada armado');
        comEnv({ ROTINAS_RECUPERACAO: undefined }, () => { Rotinas.iniciarRecuperacao(); });
        assert.equal(armados, 2, 'ligado: um timeout e um intervalo');
    } finally { global.setTimeout = st; global.setInterval = si; }
});

test('agendamentos.registrar(): as 3 rotinas do RH so saem do ar com a flag igual a false', () => {
    const nomesDoRh = ['rh.alertas_certificacoes', 'rh.expirar_contratos', 'rh.retencao_lgpd'];
    const rodar = (vars) => comEnv(vars, () => {
        Rotinas._limpar();
        Agendamentos.registrar({ schedule: () => ({}) });
        return nomesDoRh.filter((n) => Rotinas.registradas.has(n));
    });
    const tudo = { RH_ALERTAS_CRON_ENABLED: undefined, RH_CONTRATOS_CRON_ENABLED: undefined, RH_RETENCAO_CRON_ENABLED: undefined };
    assert.deepEqual(rodar(tudo), nomesDoRh, 'padrao: as 3 ligadas');
    assert.deepEqual(rodar({ ...tudo, RH_ALERTAS_CRON_ENABLED: 'false' }), ['rh.expirar_contratos', 'rh.retencao_lgpd']);
    assert.deepEqual(rodar({ ...tudo, RH_CONTRATOS_CRON_ENABLED: 'false' }), ['rh.alertas_certificacoes', 'rh.retencao_lgpd']);
    assert.deepEqual(rodar({ ...tudo, RH_RETENCAO_CRON_ENABLED: 'false' }), ['rh.alertas_certificacoes', 'rh.expirar_contratos']);
    assert.deepEqual(rodar({ ...tudo, RH_ALERTAS_CRON_ENABLED: 'true', RH_CONTRATOS_CRON_ENABLED: '', RH_RETENCAO_CRON_ENABLED: 'FALSE' }), nomesDoRh, 'so o texto exato false desliga');
    Rotinas._limpar();
});

test('os servicos pequenos nao leem process.env e usam as leituras do modulo de configuracao', () => {
    const exigidos = {
        'services/AccessInviteService.js': ["Config.texto('APP_PUBLIC_URL')"],
        'services/problemas.js': ["Config.texto('APP_PUBLIC_URL')"],
        'services/executivo.js': ["Number(Config.bruto('CUSTO_HORA_TECNICO') || 0)"],
        'services/agenda.js': ["Config.bruto('AGENDA_HORAS_DIA')", "Config.padrao('AGENDA_HORAS_DIA')", "Config.numeroOuNaN('AGENDA_HORAS_SABADO')"],
        'services/agendamentos.js': ["Config.texto('RH_ALERTAS_CRON_ENABLED')", "Config.texto('RH_CONTRATOS_CRON_ENABLED')", "Config.texto('RH_RETENCAO_CRON_ENABLED')"],
        'services/alertas.js': ["Config.texto('ALERTAS_EMAIL')", "Config.texto('CONTRATOS_AVISOS_EMAIL')", "Config.texto('CHAMADOS_AVISOS_EMAIL')",
            "Config.naoNegativo('ALERTAS_INTERVALO_MIN')", "Config.bruto('APP_PUBLIC_URL')", "Config.texto('CORA_ENV')"],
        'services/certificado.js': ["Config.bruto('APP_PUBLIC_URL')", "Config.texto('CERT_DOMINIOS')", "Config.naoZero('CERT_ALERTA_DIAS')"],
        'services/rotinas.js': ["Config.naoZero('ROTINAS_RECUPERAR_HORAS')", "Config.texto('ROTINAS_RECUPERACAO')", "Config.naoZero('ROTINAS_RETENCAO_DIAS')"],
    };
    for (const [rel, trechos] of Object.entries(exigidos)) {
        const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        assert.ok(!/process\.env/.test(src), `${rel} ainda le process.env`);
        for (const t of trechos) assert.ok(src.includes(t), `${rel} nao usa ${t}`);
    }
});
