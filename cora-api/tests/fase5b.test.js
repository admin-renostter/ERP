// Fase 5b: relógio de horário comercial, SLA dos chamados, visitas preventivas do contrato e avisos ao CRM.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const Relogio = require('../services/chamados/horarioComercial');

const T = disponivel ? test : test.skip;
let banco, db, Sla, Visitas, Crm;
const TN = 'tnt_default';
const sp = (s) => new Date(`${s}-03:00`); // horário de São Paulo
const iso = (v) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const emails = [];

test('horário comercial: noite, fim de semana, sábado meio período, feriado e crítico corrido', () => {
    // sexta 17h + 2h úteis → segunda 09h? não: sábado 08h–12h conta → sábado 09h
    assert.equal(Relogio.somarHoras(sp('2026-12-04T17:00:00'), 2).toISOString(), sp('2026-12-05T09:00:00').toISOString());
    // sábado 11h + 3h → 1h no sábado, domingo fechado, segunda 10h
    assert.equal(Relogio.somarHoras(sp('2026-12-05T11:00:00'), 3).toISOString(), sp('2026-12-07T10:00:00').toISOString());
    // aberto às 22h de quinta → conta a partir de sexta 08h
    assert.equal(Relogio.somarHoras(sp('2026-12-03T22:00:00'), 4).toISOString(), sp('2026-12-04T12:00:00').toISOString());
    // 24/12 (quinta) 17h + 2h → 25/12 feriado → sábado 26/12 09h
    assert.equal(Relogio.somarHoras(sp('2026-12-24T17:00:00'), 2).toISOString(), sp('2026-12-26T09:00:00').toISOString());
    // Sexta-feira Santa 2027 = 26/03
    assert.ok(Relogio.feriados(2027).has('2027-03-26'));
    assert.equal(Relogio.somarHoras(sp('2026-12-05T11:00:00'), 3, { corrido: true }).toISOString(), sp('2026-12-05T14:00:00').toISOString());
    assert.equal(Relogio.horasEntre(sp('2026-12-04T17:00:00'), sp('2026-12-07T10:00:00')), 7, 'sex 1h + sáb 4h + seg 2h');
});

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Sla = require('../services/chamados/sla');
    Visitas = require('../services/contratos/visitas');
    Crm = require('../services/crm/avisarCrm');
    Sla._usarMailer(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    process.env.CHAMADOS_AVISOS_EMAIL = 'equipe@renostter.com';
    await db.dbRun(`INSERT INTO clientes (id, nome, endereco, tenant_id) VALUES ('c1', 'Padaria Boa', 'Rua A, 1', '${TN}'), ('c2', 'Sem Contrato', null, '${TN}')`);
    await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES ('tec1', 'Carlos Técnico', 'Carlos Técnico', 'c@x.com', 'tech', 'x')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, renovacao_automatica, sla_resposta_horas, sla_resolucao_horas, origem, origem_id, tenant_id) VALUES
        ('CT-P', 'c1', 'PMOC', 'pmoc', 900, 'monthly', 'Ativo', '2026-12-01', '2027-11-30', 0, 4, 16, 'crm', 'lead-123', '${TN}')`);
    await db.dbRun(`INSERT INTO equipamentos (id, cliente_id, contract_id, local_instalacao, marca, modelo, tipo_equipamento, potencia_btu, status_equipamento) VALUES
        ('eq1', 'c1', 'CT-P', 'Cozinha', 'LG', 'Dual', 'Split', 12000, 'ativo'), ('eq2', 'c1', null, 'Salão', 'Daikin', 'SkyAir', 'Cassete', 36000, 'ativo')`);
});
after(async () => {
    delete process.env.CHAMADOS_AVISOS_EMAIL;
    Sla._usarMailer(null);
    if (banco) await banco.descartar();
});

T('SLA: prazos do contrato em horário comercial, resposta registrada, alerta único aos 80% e no estouro', async () => {
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, categoria, prioridade, status, data_abertura, updated_at, tenant_id) VALUES
        ('ch1', '101', 'c1', 'Split pingando', 'Corretiva', 'Alta', 'Aberto', ?, ?, '${TN}'),
        ('ch2', '102', 'c2', 'Barulho', 'Corretiva', 'Média', 'Aberto', ?, ?, '${TN}'),
        ('ch3', '103', 'c1', 'Câmara parou', 'Corretiva', 'Crítica', 'Aberto', ?, ?, '${TN}')`,
    [sp('2026-12-04T16:00:00'), sp('2026-12-04T16:00:00'), sp('2026-12-04T16:00:00'), sp('2026-12-04T16:00:00'), sp('2026-12-05T20:00:00'), sp('2026-12-05T20:00:00')]);
    let r = await Sla.rotina(db, { agora: sp('2026-12-04T16:05:00') });
    assert.equal(r.prazos, 3);
    await Sla.rotina(db, { agora: sp('2026-12-05T20:05:00') });
    const ch1 = await db.dbGet(`SELECT * FROM chamados WHERE id = 'ch1'`);
    assert.equal(ch1.sla_contrato_id, 'CT-P');
    assert.equal(new Date(ch1.sla_resposta_ate).toISOString(), sp('2026-12-05T10:00:00').toISOString(), 'sex 16h + 4h úteis = sáb 10h');
    const ch2 = await db.dbGet(`SELECT * FROM chamados WHERE id = 'ch2'`);
    assert.equal(Number(ch2.sla_resposta_horas), 32, 'sem contrato: 24h + 8h de prazo extra para imprevistos');
    assert.equal(Number(ch2.sla_solucao_horas), 96, 'sem contrato: 72h + 24h de prazo extra');
    assert.equal(Number(ch2.sla_tolerancia_horas), 24);
    assert.equal(new Date(ch2.sla_resposta_ate).toISOString(), sp('2026-12-09T14:00:00').toISOString(), 'sex 2h + sáb 4h + seg 10h + ter 10h + qua 6h = qua 14h');
    assert.equal(Number(ch1.sla_tolerancia_horas), 0, 'com contrato não tem prazo extra');
    const ch3 = await db.dbGet(`SELECT * FROM chamados WHERE id = 'ch3'`);
    assert.equal(new Date(ch3.sla_resposta_ate).toISOString(), sp('2026-12-06T00:00:00').toISOString(), 'crítico: 4h corridas no sábado à noite');
    // ch1 estourou a resposta (sábado 20h > 10h): um aviso só
    assert.ok(emails.some((m) => /prazo de resposta estourado/.test(m.html) && /101/.test(m.html)));
    const n = emails.length;
    await Sla.rotina(db, { agora: sp('2026-12-05T20:20:00') });
    assert.equal(emails.length, n, 'não repete');
    // técnico atribuído → respondido; resolvido → encerrado com resultado
    await db.dbRun(`UPDATE chamados SET tecnico_id = 'tec1', status = 'Em Andamento', updated_at = ? WHERE id = 'ch2'`, [sp('2026-12-07T09:00:00')]);
    await Sla.rotina(db, { agora: sp('2026-12-07T09:10:00') });
    await db.dbRun(`UPDATE chamados SET status = 'Resolvido', data_conclusao = ?, updated_at = ? WHERE id = 'ch2'`, [sp('2026-12-08T11:00:00'), sp('2026-12-08T11:00:00')]);
    await Sla.rotina(db, { agora: sp('2026-12-08T11:10:00') });
    const fim = await db.dbGet(`SELECT * FROM chamados WHERE id = 'ch2'`);
    assert.equal(fim.sla_estado, 'encerrado');
    assert.equal(fim.sla_resposta_resultado, 'cumprido', 'sex 16h → seg 9h = 7h úteis < 24h');
    assert.equal(fim.sla_solucao_resultado, 'cumprido');
    const res = await Sla.resumo(db, TN, { dias: 30, agora: sp('2026-12-08T12:00:00') });
    assert.equal(res.chamados, 3);
    assert.equal(res.solucao.pct, 100);
    assert.ok(res.atencao.some((x) => x.numero === '101'));
    assert.ok(res.por_tecnico.some((t) => t.tecnico === 'Carlos Técnico'));
    const um = await Sla.doChamado(db, TN, 'ch1', { agora: sp('2026-12-08T12:00:00') });
    assert.equal(um.resposta.estado, 'estourado');
});

T('visitas: agenda mensal do PMOC, chamado 7 dias antes (fora do SLA), realizada quando resolvido, contrato encerrado cancela', async () => {
    const c = await db.dbGet(`SELECT * FROM contratos WHERE id = 'CT-P'`);
    const r = await Visitas.gerarAgenda(db, TN, c, { agora: sp('2026-11-30T12:00:00') });
    assert.equal(r.frequencia, 'mensal');
    assert.equal(r.criadas, 12, 'dez/26 a nov/27 (até o fim do contrato)');
    const lista = await Visitas.listar(db, TN, 'CT-P');
    assert.equal(lista.visitas[0].data_prevista, '2026-12-01');
    assert.equal(lista.equipamentos.length, 2, 'do contrato + do cliente sem contrato');
    assert.equal((await Visitas.gerarAgenda(db, TN, c, { agora: sp('2026-11-30T12:00:00') })).criadas, 0, 'não duplica');
    const rot = await Visitas.rotinaDiaria(db, { agora: sp('2026-11-30T12:00:00') });
    assert.equal(rot.chamados, 1, 'só a de 01/12 está a 7 dias');
    const v = (await Visitas.listar(db, TN, 'CT-P')).visitas[0];
    assert.equal(v.status, 'chamado_aberto');
    const ch = await db.dbGet('SELECT * FROM chamados WHERE id = ?', [v.chamado_id]);
    assert.equal(ch.categoria, 'PMOC');
    assert.equal(ch.sla_estado, 'nao_aplica');
    assert.match(ch.descricao, /Split LG Dual — Cozinha — 12000 BTU\/h/);
    assert.match(ch.descricao, /checklist do PMOC/);
    await db.dbRun(`UPDATE chamados SET status = 'Resolvido', data_conclusao = ? WHERE id = ?`, [sp('2026-12-01T15:00:00'), ch.id]);
    const r2 = await Visitas.rotinaDiaria(db, { agora: sp('2026-12-02T06:00:00') });
    assert.equal(r2.realizadas, 1);
    const portal = await Visitas.doCliente(db, 'c1', { agora: sp('2026-12-02T06:00:00') });
    assert.equal(portal.ultimas[0].data, '2026-12-01');
    assert.equal(portal.proximas[0].data, '2027-01-02', '01/01 é feriado: passa para o dia seguinte');
    const cfg = await Visitas.configurar(db, TN, 'CT-P', { frequencia: 'trimestral', dia: 15 }, { nome: 'Ana' }, { agora: sp('2026-12-02T06:00:00') });
    const futuras = cfg.visitas.filter((x) => x.status === 'agendada');
    assert.deepEqual(futuras.slice(0, 3).map((x) => x.data_prevista), ['2026-12-15', '2027-03-15', '2027-06-15']);
    await db.dbRun(`UPDATE contratos SET status = 'Cancelado' WHERE id = 'CT-P'`);
    const r3 = await Visitas.rotinaDiaria(db, { agora: sp('2026-12-03T06:00:00') });
    assert.ok(r3.canceladas >= 3);
    await db.dbRun(`UPDATE contratos SET status = 'Ativo' WHERE id = 'CT-P'`);
});

T('CRM: contrato do negócio ganho atualiza a etapa; fora do ar tenta de novo; 4xx desiste com aviso no contrato', async () => {
    const contrato = await db.dbGet(`SELECT * FROM contratos WHERE id = 'CT-P'`);
    assert.equal((await Crm.enfileirar(db, { contrato, evento: 'assinado' })).resultado, 'crm_nao_configurado');
    process.env.CRM_API_TOKEN = 'dsk_teste';
    process.env.CRM_API_URL = 'https://crm.exemplo';
    process.env.CRM_ETAPA_FECHOU_ID = 'stage-fechou';
    process.env.CRM_ETAPA_NEGOCIANDO_ID = 'stage-negociando';
    process.env.CRM_CAMPO_ERP = 'erp_contrato';
    const pedidos = [];
    let respostas = [503, 200];
    Crm._usarFetch(async (url, opts) => { pedidos.push({ url, opts }); const st = respostas.shift(); return { ok: st < 400, status: st, text: async () => 'x' }; });
    try {
        assert.equal((await Crm.enfileirar(db, { contrato, evento: 'assinado', agora: sp('2026-12-01T10:00:00') })).resultado, 'na_fila');
        assert.equal((await Crm.enfileirar(db, { contrato: { ...contrato, origem: 'manual' }, evento: 'assinado' })).resultado, 'nao_e_do_crm');
        let r = await Crm.enviarPendentes(db, { agora: sp('2026-12-01T10:01:00') });
        assert.equal(r.falhas, 1);
        assert.equal(pedidos[0].url, 'https://crm.exemplo/api/v1/leads/lead-123');
        assert.equal(pedidos[0].opts.method, 'PATCH');
        assert.equal(pedidos[0].opts.headers.Authorization, 'Bearer dsk_teste');
        assert.deepEqual(JSON.parse(pedidos[0].opts.body), { stage_id: 'stage-fechou', custom_fields: { erp_contrato: 'Contrato CT-P assinado em 01/12/2026 (ERP)' } });
        r = await Crm.enviarPendentes(db, { agora: sp('2026-12-01T10:02:00') });
        assert.equal(r.enviados, 0, 'espera antes de tentar de novo');
        r = await Crm.enviarPendentes(db, { agora: sp('2026-12-01T10:10:00') });
        assert.equal(r.enviados, 1);
        assert.ok(await db.dbGet(`SELECT 1 FROM contrato_eventos WHERE contrato_id = 'CT-P' AND tipo = 'crm_avisado'`));
        respostas = [404];
        await Crm.enfileirar(db, { contrato, evento: 'recusado', agora: sp('2026-12-02T10:00:00') });
        r = await Crm.enviarPendentes(db, { agora: sp('2026-12-02T10:01:00') });
        assert.equal(JSON.parse(pedidos.at(-1).opts.body).stage_id, 'stage-negociando');
        assert.equal((await db.dbGet(`SELECT status FROM crm_saida WHERE evento = 'recusado'`)).status, 'falhou');
        assert.ok(await db.dbGet(`SELECT 1 FROM contrato_eventos WHERE contrato_id = 'CT-P' AND tipo = 'crm_falhou'`));
    } finally {
        Crm._usarFetch(null);
        for (const k of ['CRM_API_TOKEN', 'CRM_API_URL', 'CRM_ETAPA_FECHOU_ID', 'CRM_ETAPA_NEGOCIANDO_ID', 'CRM_CAMPO_ERP']) delete process.env[k];
    }
});
