// Onda 3: agenda dos técnicos (conflito, check-in/out, capacidade, sugestão), mensagens (e-mail + WhatsApp
// oficial da Meta com fila, autorização e SAIR) e painel executivo (MRR, churn, margem por contrato).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Agenda, Msg, Exec;
const TN = 'tnt_default';
const ADM = { role: 'admin', userId: 'u_a', userName: 'Ana' };
const TEC = { role: 'tech', userId: 'tec1', userName: 'Carlos' };
const emails = [], metas = [];
const sp = (s) => new Date(`${s}-03:00`);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Agenda = require('../services/agenda');
    Msg = require('../services/mensagens');
    Exec = require('../services/executivo');
    Msg._usar({
        mailer: async (m) => { emails.push(m); return { mode: 'smtp' }; },
        fetch: async (url, opt) => { metas.push({ url, corpo: JSON.parse(opt.body) }); return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.' + metas.length }] }) }; },
    });
    Object.assign(process.env, { WHATSAPP_ATIVO: 'true', WHATSAPP_TOKEN: 'tk', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_APP_SECRET: 'segredo', CUSTO_HORA_TECNICO: '50' });
    await db.dbRun(`INSERT INTO clientes (id, nome, email, celular, whatsapp_autorizado, endereco, tenant_id) VALUES
        ('c1', 'Padaria Boa', 'dono@padaria.com', '(11) 98765-4321', 1, 'Rua A, 1', '${TN}'),
        ('c2', 'Sem Autorização', 'x@y.com', '11912345678', 0, null, '${TN}')`);
    await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES ('tec1', 'Carlos Lima', 'Carlos Lima', 'c@x.com', 'tech', 'x'), ('tec2', 'Bia Souza', 'Bia Souza', 'b@x.com', 'tech', 'x')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, assinado_em, tenant_id) VALUES
        ('CT-A', 'c1', 'PMOC', 'pmoc', 1000, 'monthly', 'Ativo', '2026-01-01', '2027-12-31', '2026-01-01', '${TN}'),
        ('CT-B', 'c2', 'Preventiva', 'manutencao_preventiva', 500, 'monthly', 'Cancelado', '2026-01-01', '2026-12-31', '2026-01-01', '${TN}')`);
    await db.dbRun(`INSERT INTO contrato_eventos (id, tenant_id, contrato_id, tipo, de_status, para_status, usuario_nome, criado_em) VALUES ('ev1', '${TN}', 'CT-B', 'cancelado', 'Ativo', 'Cancelado', 'Ana', NOW() - INTERVAL '10 days')`);
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, categoria, prioridade, status, data_abertura, updated_at, tenant_id, sla_contrato_id) VALUES
        ('ch1', '5001', 'c1', 'Split pingando', 'Corretiva', 'Alta', 'Aberto', NOW(), NOW(), '${TN}', 'CT-A'),
        ('ch2', '5002', 'c2', 'Ruído', 'Corretiva', 'Média', 'Aberto', NOW(), NOW(), '${TN}', NULL)`);
});
after(async () => {
    ['WHATSAPP_ATIVO', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET', 'CUSTO_HORA_TECNICO'].forEach((k) => delete process.env[k]);
    if (Msg) Msg._usar({ mailer: null, fetch: null });
    if (banco) await banco.descartar();
});

T('agenda: agenda chamado, avisa o cliente, barra conflito, técnico só na própria agenda', async () => {
    const r = await Agenda.criar(db, TN, { tecnico_id: 'tec1', chamado_id: 'ch1', inicio: sp('2026-12-08T09:00:00'), fim: sp('2026-12-08T11:00:00') }, ADM);
    assert.equal(r.bloco.tipo, 'atendimento');
    assert.equal((await db.dbGet(`SELECT tecnico_id FROM chamados WHERE id = 'ch1'`)).tecnico_id, 'tec1', 'técnico vira responsável');
    assert.equal(emails.length, 1);
    assert.match(emails[0].text, /5001/);
    const fila = await db.dbAll(`SELECT canal, status, destino FROM mensagens_saida ORDER BY canal`);
    assert.deepEqual(fila.map((f) => [f.canal, f.status]), [['email', 'enviado'], ['whatsapp', 'pendente']]);
    assert.equal(fila[1].destino, '5511987654321');

    await assert.rejects(Agenda.criar(db, TN, { tecnico_id: 'tec1', chamado_id: 'ch2', inicio: sp('2026-12-08T10:00:00'), fim: sp('2026-12-08T12:00:00') }, ADM), /já tem compromisso/);
    await assert.rejects(Agenda.criar(db, TN, { tecnico_id: 'tec2', titulo: 'x', inicio: sp('2026-12-08T10:00:00'), fim: sp('2026-12-08T12:00:00') }, TEC), /própria agenda/);
    const b = await Agenda.criar(db, TN, { tecnico_id: 'tec1', chamado_id: 'ch2', inicio: sp('2026-12-08T10:00:00'), fim: sp('2026-12-08T12:00:00'), forcar: true }, ADM);
    assert.equal(b.conflitos.length, 1, 'forçar grava e devolve o conflito');
    await Agenda.atualizar(db, TN, b.bloco.id, { status: 'cancelado' }, ADM);
});

T('agenda: check-in/out gera horas; capacidade, fila a agendar e sugestão de horário', async () => {
    const { blocos } = await Agenda.semana(db, TN, { de: '2026-12-07', ate: '2026-12-13' });
    const b = blocos.find((x) => x.chamado_id === 'ch1');
    await assert.rejects(Agenda.checkout(db, TN, b.id, TEC), /check-in/);
    await Agenda.checkin(db, TN, b.id, TEC, { agora: sp('2026-12-08T09:05:00') });
    assert.equal((await db.dbGet(`SELECT status FROM chamados WHERE id = 'ch1'`)).status, 'Em Andamento');
    const fim = await Agenda.checkout(db, TN, b.id, TEC, { agora: sp('2026-12-08T10:35:00') });
    assert.equal(fim.horas_trabalhadas, 1.5);

    await Agenda.criar(db, TN, { tecnico_id: 'tec2', tipo: 'bloqueio', titulo: 'Férias', inicio: sp('2026-12-07T00:00:00'), fim: sp('2026-12-07T23:00:00') }, ADM);
    const s = await Agenda.semana(db, TN, { de: '2026-12-07', ate: '2026-12-13' });
    const c1 = s.capacidade.find((c) => c.tecnico_id === 'tec1');
    assert.equal(c1.capacidade, 44, 'seg–sex 8h + sábado 4h');
    assert.equal(c1.agendado, 2);
    assert.ok(s.capacidade.find((c) => c.tecnico_id === 'tec2').capacidade < 44, 'férias reduzem a capacidade');

    const fila = await Agenda.aAgendar(db, TN, { agora: sp('2026-12-08T11:00:00') });
    assert.ok(fila.find((f) => f.id === 'ch2'), 'ch2 sem compromisso futuro');
    const sug = await Agenda.sugerir(db, TN, { duracao: 2, desde: sp('2026-12-08T09:00:00') });
    assert.equal(sug.length, 2);
    assert.ok(sug.every((x) => new Date(x.fim) - new Date(x.inicio) === 2 * 3600000));
});

T('mensagens: WhatsApp só autorizado, fila com template, repetição não reenvia, SAIR revoga, webhook assinado', async () => {
    const r1 = await Msg.enviar(db, { modelo: 'cobranca_emitida', cliente_id: 'c2', dados: { cliente: 'X', valor: 'R$ 1', vencimento: '10/12', link: 'https://l' }, referencia: 'cob:z' });
    assert.equal(r1.whatsapp, 'sem_autorizacao');
    const r2 = await Msg.enviar(db, { modelo: 'lembrete_visita', cliente_id: 'c1', dados: { cliente: 'Dono', data: '09/12 09:00', tecnico: 'Carlos' }, referencia: 'lem:1' });
    assert.equal(r2.whatsapp, 'na_fila');
    assert.equal((await Msg.enviar(db, { modelo: 'lembrete_visita', cliente_id: 'c1', dados: {}, referencia: 'lem:1' })).whatsapp, 'repetido');

    const e = await Msg.entregarWhatsapp(db);
    assert.ok(e.enviados >= 2);
    const corpo = metas.find((m) => m.corpo.template.name === 'renostter_lembrete_visita').corpo;
    assert.equal(corpo.to, '5511987654321');
    assert.deepEqual(corpo.template.components[0].parameters.map((p) => p.text), ['Dono', '09/12 09:00', 'Carlos']);
    assert.match(metas[0].url, /graph\.facebook\.com\/v21\.0\/123\/messages/);

    const corpoWh = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'read' }], messages: [{ from: '5511987654321', text: { body: 'SAIR' } }] } }] }] });
    const ass = 'sha256=' + crypto.createHmac('sha256', 'segredo').update(corpoWh).digest('hex');
    assert.equal(Msg.verificarAssinatura(corpoWh, ass), true);
    assert.equal(Msg.verificarAssinatura(corpoWh, 'sha256=errada'), false);
    const w = await Msg.processarWebhook(db, JSON.parse(corpoWh));
    assert.deepEqual(w, { status: 1, saidas: 1 });
    assert.equal(Number((await db.dbGet(`SELECT whatsapp_autorizado FROM clientes WHERE id = 'c1'`)).whatsapp_autorizado), 0, 'SAIR revoga');
    assert.equal((await db.dbGet(`SELECT status FROM mensagens_saida WHERE externo_id = 'wamid.1'`)).status, 'lido');

    // falha temporária reagenda; 4xx é definitiva
    Msg._usar({ fetch: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'Template não aprovado' } }) }) });
    await db.dbRun(`UPDATE clientes SET whatsapp_autorizado = 1 WHERE id = 'c1'`);
    await Msg.enviar(db, { modelo: 'nps_convite', cliente_id: 'c1', canais: ['whatsapp'], dados: { cliente: 'Dono', chamado: '5001', link: 'https://a' }, referencia: 'nps:t' });
    await Msg.entregarWhatsapp(db);
    const falha = await db.dbGet(`SELECT status, erro FROM mensagens_saida WHERE referencia = 'nps:t'`);
    assert.deepEqual([falha.status, falha.erro], ['erro', 'Template não aprovado']);
});

// O painel conta o mes no fuso de Sao Paulo; CURRENT_DATE do Postgres e UTC. Entre 21h e meia-noite em Brasilia (ou no
// ultimo dia do mes em UTC) os dois caem em meses diferentes e o teste falhava so nessa janela. Aqui a data e a de Brasilia.
const HOJE_BR = "(NOW() AT TIME ZONE 'America/Sao_Paulo')::date";
T('painel executivo: MRR, churn do mês, margem do contrato com peças e horas', async () => {
    await db.dbRun(`INSERT INTO fin_contas (tipo, descricao, cliente_id, valor_inicial, data_vencimento, data_pagamento, status, tenant_id, origem, contrato_id, valor_pago)
        VALUES ('receber', 'Mensalidade', 'c1', 1000, ${HOJE_BR}, ${HOJE_BR}, 'pago', '${TN}', 'cobranca', 'CT-A', 990)`);
    await db.dbRun(`INSERT INTO fin_fluxo_caixa (tipo, categoria, descricao, valor, data, data_realizado, status, tenant_id) VALUES ('entrada', 'fcat_cob', 'Mensalidade', 990, ${HOJE_BR}, ${HOJE_BR}, 'realizado', '${TN}')`);
    await db.dbRun(`INSERT INTO erp_colecoes (tenant_id, colecao, id, dados) VALUES
        ('${TN}', 'inventory', 'p_cap', '{"id":"p_cap","costPrice":40}'),
        ('${TN}', 'stock_movements', 'sm_x1', '{"id":"sm_x1","type":"saida","quantity":2,"productId":"p_cap","ticketId":"ch1"}')`);
    await db.dbRun(`UPDATE agenda_tecnico SET check_out_em = NOW() WHERE chamado_id = 'ch1'`);
    const m = await Exec.margens(db, TN, {});
    const a = m.contratos.find((c) => c.contrato_id === 'CT-A');
    assert.deepEqual([a.receita, a.pecas, a.horas, a.mao_obra, a.custo, a.margem], [990, 80, 1.5, 75, 155, 835]);
    assert.equal(m.custo_hora_configurado, true);
    const p = await Exec.painel(db, TN, {});
    assert.equal(p.kpis.mrr, 1000);
    assert.equal(p.kpis.contratos_ativos, 1);
    const ultimo = p.serie[p.serie.length - 1];
    assert.equal(ultimo.receita, 990);
    assert.equal(p.serie.reduce((s, x) => s + x.churn_contratos, 0), 1, 'CT-B saiu de Ativo há 10 dias');
    assert.equal(p.serie.find((x) => x.churn_contratos).churn_valor, 500);
});
