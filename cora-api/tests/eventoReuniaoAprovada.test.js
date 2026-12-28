'use strict';
// Fase 2.4: reuniao.ata_aprovada. Aprovar a ata so grava e publica o fato; as tarefas no CRM e o rascunho do e-mail ao cliente
// escutam. Tudo com banco falso: roda sem Postgres. (Os testes de Postgres de reunioes e formalizacao cobrem o fluxo de ponta a ponta.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { stub } = require('./_stubs');
const usadoDireto = async () => { throw new Error('database.js usado direto'); };
stub('database.js', { dbGet: usadoDireto, dbAll: usadoDireto, dbRun: usadoDireto, close: async () => {} });

const Eventos = require('../services/eventos');
const Ouvintes = require('../services/ouvintes');
const Reunioes = require('../services/reunioes');
const Formalizacao = require('../services/reunioes/formalizacao');

const RAIZ = path.join(__dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8').replace(/\r\n/g, '\n');
const AGORA = new Date('2026-12-17T18:00:00Z'); // quinta-feira
const USU = { id: 'usr_adm', nome: 'Lucas Melo' };

const ATA = {
    resumo: 'Sindica quer PMOC para 12 splits.', participantes: [], decisoes: [],
    acoes: [
        { descricao: 'Enviar proposta de PMOC', lado: 'renostter', responsavel: 'Lucas', prazo: '2026-12-18' },
        { descricao: 'Mandar a planta do predio', lado: 'cliente', responsavel: 'Marta', prazo: null },
    ],
    proximos_passos: [], objecoes: [],
    pedido_proposta: { pedido: true, itens: ['PMOC 12 splits'], observacoes: null },
    levantamento: { equipamentos: [], local: null, prazos: null },
};

const originais = { enviarTarefas: Reunioes.enviarTarefas, rascunho: Formalizacao.prepararRascunho };
test.beforeEach(() => { Eventos.limpar(); Reunioes._usar({ fetchCrm: async () => { throw new Error('CRM chamado direto'); } }); });
test.afterEach(() => {
    Reunioes._usar();
    Reunioes.enviarTarefas = originais.enviarTarefas;
    Formalizacao.prepararRascunho = originais.rascunho;
});

/** Banco falso de uma reuniao: guarda o que os UPDATEs mudam e anota a ordem das gravacoes. */
function bancoReuniao(log, linha = {}) {
    const row = {
        id: 'reu_1', tenant_id: 'tnt_x', titulo: 'Visita clinica', cliente: 'Clinica Sorriso', status: 'aguardando_revisao',
        ata_json: JSON.stringify(ATA), ata_revisada_json: null, data_reuniao: '2026-12-16', crm_lead_id: null, crm_contato_id: null,
        email_enviado_em: null, email_json: null, criado_em: new Date('2026-12-16T14:00:00Z'), ...linha,
    };
    return {
        row,
        dbGet: async (q, p) => (/FROM reunioes WHERE tenant_id/.test(q) && p[0] === row.tenant_id && p[1] === row.id ? { ...row } : null),
        dbAll: async () => [],
        dbRun: async (q, p) => {
            if (/^\s*UPDATE reunioes SET ata_revisada_json = \?, status = 'aprovada'/.test(q)) { row.ata_revisada_json = p[0]; row.status = 'aprovada'; log.push('update:aprovada'); return { changes: 1 }; }
            if (/SET status = 'enviada_crm'/.test(q)) { row.status = 'enviada_crm'; row.crm_enviado_em = p[0]; log.push('update:enviada_crm'); return { changes: 1 }; }
            if (/UPDATE reunioes SET email_json/.test(q)) { row.email_json = p[0]; log.push('update:rascunho'); return { changes: 1 }; }
            if (/logs_auditoria/.test(q)) { log.push('auditoria:' + p[2]); return { changes: 1 }; }
            return { changes: 1 };
        },
    };
}
const aprovar = (db, extra = {}) => Reunioes.aprovar(db, { tenant: 'tnt_x', id: 'reu_1', usuario: USU, agora: AGORA, ...extra });

// ---------- quem publica ----------
test('aprovar publica reuniao.ata_aprovada uma vez, depois de gravar e auditar, e nao fala com CRM nem e-mail', async () => {
    const log = [];
    const db = bancoReuniao(log);
    let fato = null;
    Eventos.ouvir('reuniao.ata_aprovada', (f) => { log.push('evento'); fato = f; }, { id: 'teste' });
    const r = await aprovar(db);
    assert.equal(r.status, 'aprovada', 'sem ouvintes de verdade, nada alem da aprovacao acontece');
    assert.deepEqual(log, ['update:aprovada', 'auditoria:ata_aprovada', 'evento'], 'o evento so vem depois de gravar: ' + log);
    assert.equal(fato.reuniaoId, 'reu_1');
    assert.equal(fato.tenantId, 'tnt_x');
    assert.equal(fato.usuario.nome, 'Lucas Melo');
    assert.equal(fato.em, AGORA.toISOString());
    assert.ok(Object.isFrozen(fato), 'o fato chega congelado');
});

test('aprovacao recusada (status errado, ata sem resumo, reuniao inexistente) nao publica nada', async () => {
    const cenarios = [
        [{ status: 'aprovada' }, { code: 'REUNIAO_STATUS' }],
        [{ ata_json: JSON.stringify({ ...ATA, resumo: '' }) }, { code: 'REUNIAO_ATA_VAZIA' }],
    ];
    for (const [linha, esperado] of cenarios) {
        const log = [];
        Eventos.ouvir('reuniao.ata_aprovada', () => { log.push('evento'); }, { id: 'teste' });
        await assert.rejects(aprovar(bancoReuniao(log, linha)), esperado);
        assert.ok(!log.includes('evento'), JSON.stringify(linha) + ' nao pode publicar: ' + log);
        Eventos.limpar();
    }
    const log = [];
    Eventos.ouvir('reuniao.ata_aprovada', () => { log.push('evento'); }, { id: 'teste' });
    const vazio = { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({ changes: 1 }) };
    await assert.rejects(aprovar(vazio), { code: 'REUNIAO_NAO_ENCONTRADA' });
    assert.deepEqual(log, []);
});

// ---------- quem escuta ----------
test('com os ouvintes registrados: tarefas no CRM primeiro, depois o rascunho do e-mail, como antes', async () => {
    const log = [];
    const db = bancoReuniao(log);
    Ouvintes.registrarOuvintes();
    assert.deepEqual(Eventos.ouvintesDe('reuniao.ata_aprovada'), ['reunioes.tarefas_crm', 'reunioes.rascunho_email']);
    const r = await aprovar(db);
    assert.deepEqual(log, ['update:aprovada', 'auditoria:ata_aprovada', 'update:enviada_crm', 'update:rascunho']);
    assert.equal(r.status, 'enviada_crm', 'sem negocio no CRM a reuniao fecha no ERP');
    assert.equal(db.row.crm_enviado_em.getTime(), AGORA.getTime(), 'o horario da aprovacao segue ate o ouvinte');
    const email = JSON.parse(db.row.email_json);
    assert.match(email.corpo, /21\/12\/2026/, 'pediu proposta: 3 dias uteis depois da reuniao de 16/12 (quarta) cai na segunda 21/12');
});

test('reuniao sem data: o prazo da proposta conta do dia da aprovacao, tambem pelo ouvinte', async () => {
    const db = bancoReuniao([], { data_reuniao: null });
    Ouvintes.registrarOuvintes();
    await aprovar(db);
    assert.match(JSON.parse(db.row.email_json).corpo, /22\/12\/2026/, 'aprovada na quinta 17/12 + 3 dias uteis = terca 22/12');
});

test('ouvinte que falha e auditado e nao desfaz a aprovacao nem impede o rascunho', async () => {
    const log = [];
    const db = bancoReuniao(log);
    Reunioes.enviarTarefas = async () => { throw new Error('CRM caiu'); };
    Ouvintes.registrarOuvintes();
    const r = await aprovar(db);
    assert.equal(r.status, 'aprovada', 'a ata continua aprovada e a rotina tenta as tarefas de novo');
    assert.ok(log.includes('auditoria:' + Eventos.ACAO_ERRO), 'a falha fica na auditoria: ' + log);
    assert.ok(log.includes('update:rascunho'), 'o rascunho do e-mail nao depende das tarefas');
    assert.ok(!log.includes('update:enviada_crm'));
});

test('rascunho do e-mail: prazo da proposta so quando o cliente pediu, contado a partir da reuniao', async () => {
    const chamadas = [];
    Formalizacao.prepararRascunho = async (db, args) => { chamadas.push(args.prazoProposta); return null; };
    const ataSem = JSON.stringify({ ...ATA, pedido_proposta: { pedido: false, itens: [] } });
    const casos = [
        [{ ata_revisada_json: JSON.stringify(ATA), data_reuniao: '2026-12-16' }, '2026-12-21'],
        [{ ata_revisada_json: ataSem, data_reuniao: '2026-12-16' }, null],
        [{ ata_revisada_json: JSON.stringify(ATA), data_reuniao: null }, '2026-12-22'], // sem data: vale o dia da aprovacao (quinta 17/12)
        [{ ata_revisada_json: 'nao e json', data_reuniao: '2026-12-16' }, null],
    ];
    for (const [linha, esperado] of casos) {
        chamadas.length = 0;
        await Reunioes.prepararRascunhoDaAprovacao(bancoReuniao([], linha), { tenant: 'tnt_x', id: 'reu_1', agora: AGORA });
        assert.deepEqual(chamadas, [esperado], JSON.stringify(linha));
    }
    chamadas.length = 0;
    const vazio = { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({ changes: 1 }) };
    assert.equal(await Reunioes.prepararRascunhoDaAprovacao(vazio, { tenant: 'tnt_x', id: 'x', agora: AGORA }), null);
    assert.deepEqual(chamadas, [], 'reuniao apagada: nada a preparar');
});

test('registro dos ouvintes: dois novos para reuniao.ata_aprovada, uma vez so', async () => {
    const antes = Ouvintes.OUVINTES.filter((o) => o.evento === 'reuniao.ata_aprovada').map((o) => o.id);
    assert.deepEqual(antes, ['reunioes.tarefas_crm', 'reunioes.rascunho_email']);
    assert.equal(Ouvintes.registrarOuvintes(), Ouvintes.OUVINTES.length);
    assert.equal(Ouvintes.registrarOuvintes(), 0);
});

test('aprovar() nao chama mais o CRM nem a formalizacao por conta propria', () => {
    const src = ler('services/reunioes/index.js');
    const corpo = src.slice(src.indexOf('async function aprovar('), src.indexOf('async function prepararRascunhoDaAprovacao('));
    assert.ok(corpo.length > 200, 'trecho de aprovar() localizado');
    assert.ok(!/enviarTarefas\(/.test(corpo), 'aprovar() chama enviarTarefas direto');
    assert.ok(!/prepararRascunho/.test(corpo), 'aprovar() chama a formalizacao direto');
    assert.ok(/Eventos\.publicar\(db, 'reuniao\.ata_aprovada'/.test(corpo), 'aprovar() nao publica reuniao.ata_aprovada');
});
