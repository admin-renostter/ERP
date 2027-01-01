// Pergunte ao ERP — Fases 2 e 3: verificações sem IA, cartões e correções em dois cliques (com auditoria).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, P;
const TN = 'tnt_default';
const AGORA = new Date('2026-12-10T15:00:00Z'); // 10/12/2026 12:00 em São Paulo
const ADMIN = { id: 'usr_adm', nome: 'Ana Admin' };
const emails = [];
const alertasEnviados = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    P = require('../services/problemas');
    P._usarCarteiro(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    const Alertas = require('../services/alertas');
    Alertas._usarMailer(async (m) => { alertasEnviados.push(m); });
    Alertas._limpar();
    process.env.ALERTAS_EMAIL = 'alertas@renostter.test';

    await db.dbRun(`INSERT INTO usuarios (id, nome, name, email, role, ativo) VALUES
        ('usr_adm', 'Ana Admin', 'Ana Admin', 'ana@renostter.test', 'admin', 1),
        ('usr_tec', 'Tito Técnico', 'Tito Técnico', 'tito@renostter.test', 'tech', 1)`);
    await db.dbRun(`INSERT INTO clientes (id, nome, email, tenant_id) VALUES
        ('c1', 'Padaria Pão Quente', 'contato@padaria.test', '${TN}'),
        ('c2', 'Clínica Bem Estar', NULL, '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, tenant_id, updated_at) VALUES
        ('CT-MENSAL', 'c1', 'Preventiva', 'preventiva', 650, 'monthly', 'Ativo', '2026-01-01', '2027-12-31', '${TN}', '2026-01-01'),
        ('CT-PAGO', 'c2', 'Preventiva', 'preventiva', 400, 'monthly', 'Ativo', '2026-01-01', '2027-12-31', '${TN}', '2026-01-01'),
        ('CT-APROV', 'c2', 'Nova', 'pmoc', 900, 'quarterly', 'Aguardando aprovação', '2027-01-01', '2027-12-31', '${TN}', '2026-12-01 10:00:00')`);
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, valor, data_vencimento, status, tenant_id) VALUES
        ('b-velha', 'CT-MENSAL', 'c1', 650, '2026-10-30', 'OVERDUE', '${TN}'),
        ('b-dez-pago', 'CT-PAGO', 'c2', 400, '2026-12-05', 'PAID', '${TN}'),
        ('b-recente', 'CT-PAGO', 'c2', 400, '2026-12-09', 'PENDING', '${TN}')`);
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, prioridade, status, data_abertura, tenant_id) VALUES
        ('ch-crit', 'CH-1', 'c1', 'Split parou', 'Crítica', 'Aberto', '2026-12-10 08:00:00', '${TN}'),
        ('ch-baixa', 'CH-2', 'c2', 'Ruído leve', 'Baixa', 'Aberto', '2026-12-09 08:00:00', '${TN}')`);
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, prioridade, status, data_abertura, tenant_id, tecnico_id,
        sla_estado, sla_resposta_horas, sla_solucao_horas, sla_resposta_ate, sla_solucao_ate) VALUES
        ('ch-sla', 'CH-3', 'c2', 'Câmara fria', 'Alta', 'Em Andamento', '2026-12-07 09:00:00', '${TN}', 'usr_tec',
         'aberto', 4, 24, '2026-12-07 13:00:00', '2026-12-08 09:00:00')`);
    await db.dbRun(`INSERT INTO contrato_visitas (id, tenant_id, contrato_id, cliente_id, data_prevista, status) VALUES
        ('vis-1', '${TN}', 'CT-MENSAL', 'c1', '2026-11-20', 'agendada')`);
});
after(async () => {
    if (P) P._usarCarteiro(null);
    delete process.env.ALERTAS_EMAIL;
    if (banco) await banco.descartar();
});

const doTipo = (lista, v) => lista.itens.filter((p) => p.verificacao === v);

T('varredura acha os seis tipos de problema, sem IA, e ordena por gravidade e valor', async () => {
    const r = await P.varrer(db, { tenant: TN, agora: AGORA });
    assert.equal(r.falhas.length, 0, r.falhas.join('; '));
    const l = await P.listar(db, { tenant: TN, agora: AGORA });
    assert.equal(doTipo(l, 'chamado_sem_tecnico').length, 1, 'só o crítico sem técnico (baixa fica de fora)');
    assert.equal(doTipo(l, 'chamado_sem_tecnico')[0].gravidade, 'critica');
    assert.deepEqual(doTipo(l, 'chamado_sem_tecnico')[0].acoes.map((a) => a.id), ['atribuir_tecnico']);
    const sla = doTipo(l, 'sla_em_risco');
    assert.equal(sla.length, 1);
    assert.match(sla[0].titulo, /estourou/);
    assert.equal(sla[0].acoes.length, 0, 'já tem técnico: sem botão de atribuir');
    const cb = doTipo(l, 'cobranca_vencida');
    assert.equal(cb.length, 1, 'a de ontem (1 dia) ainda não entra');
    assert.equal(cb[0].gravidade, 'critica', '41 dias');
    assert.match(cb[0].impacto, /^R\$\s650,00$/);
    assert.match(cb[0].detalhe, /nenhum lembrete registrado/);
    const semCob = doTipo(l, 'contrato_sem_cobranca');
    assert.deepEqual(semCob.map((p) => p.titulo.split(' ')[1]), ['CT-MENSAL'], 'CT-PAGO tem cobrança em dezembro');
    assert.equal(doTipo(l, 'pmoc_visita_atrasada').length, 1);
    const parado = doTipo(l, 'contrato_parado');
    assert.equal(parado.length, 1);
    assert.deepEqual(parado[0].acoes.map((a) => a.id), ['lembrete_contrato']);
    assert.equal(l.itens[0].gravidade, 'critica');
    assert.equal(l.itens.at(-1).gravidade, 'media');
    assert.ok(l.criticos >= 3);
    const n = await db.dbGet(`SELECT COUNT(*) AS n FROM ia_uso`);
    assert.equal(Number(n.n), 0, 'detecção não chama a IA');
});

T('nova varredura não duplica; problema que some fecha sozinho e volta se reaparecer', async () => {
    await P.varrer(db, { tenant: TN, agora: AGORA });
    const n = await db.dbGet(`SELECT COUNT(*) AS n FROM problemas WHERE verificacao = 'pmoc_visita_atrasada'`);
    assert.equal(Number(n.n), 1);
    await db.dbRun(`UPDATE contrato_visitas SET status = 'realizada' WHERE id = 'vis-1'`);
    let r = await P.varrer(db, { tenant: TN, agora: AGORA, apenas: ['pmoc_visita_atrasada'] });
    assert.equal(r.resolvidos, 1);
    let p = await db.dbGet(`SELECT status, resolvido_em FROM problemas WHERE verificacao = 'pmoc_visita_atrasada'`);
    assert.equal(p.status, 'resolvido');
    await db.dbRun(`UPDATE contrato_visitas SET status = 'agendada' WHERE id = 'vis-1'`);
    r = await P.varrer(db, { tenant: TN, agora: AGORA, apenas: ['pmoc_visita_atrasada'] });
    assert.equal(r.novos, 1);
    p = await db.dbGet(`SELECT status FROM problemas WHERE verificacao = 'pmoc_visita_atrasada'`);
    assert.equal(p.status, 'aberto');
});

T('atribuir técnico: 1º clique só mostra, 2º confere, aplica, comenta, audita e fecha o cartão', async () => {
    const l = await P.listar(db, { tenant: TN, agora: AGORA });
    const prob = doTipo(l, 'chamado_sem_tecnico')[0];
    const prep = await P.prepararAcao(db, { tenant: TN, id: prob.id, acao: 'atribuir_tecnico', agora: AGORA });
    assert.deepEqual(prep.opcoes.map((o) => o.id), ['usr_tec']);
    let ch = await db.dbGet(`SELECT tecnico_id FROM chamados WHERE id = 'ch-crit'`);
    assert.equal(ch.tecnico_id, null, 'preparar não altera nada');
    await assert.rejects(P.executarAcao(db, { tenant: TN, id: prob.id, acao: 'atribuir_tecnico', escolha: 'usr_adm', usuario: ADMIN, agora: AGORA }), /Escolha um técnico/);
    await assert.rejects(P.executarAcao(db, { tenant: TN, id: prob.id, acao: 'reenviar_cobranca', usuario: ADMIN, agora: AGORA }), /não vale para este problema/);
    const r = await P.executarAcao(db, { tenant: TN, id: prob.id, acao: 'atribuir_tecnico', escolha: 'usr_tec', usuario: ADMIN, agora: AGORA });
    assert.equal(r.depois, 'Tito Técnico');
    assert.equal(r.status, 'resolvido', 'a reverificação fecha o cartão');
    ch = await db.dbGet(`SELECT tecnico_id FROM chamados WHERE id = 'ch-crit'`);
    assert.equal(ch.tecnico_id, 'usr_tec');
    const cmt = await db.dbGet(`SELECT texto, interno FROM chamado_comentarios WHERE chamado_id = 'ch-crit'`);
    assert.match(cmt.texto, /Tito Técnico/);
    const aud = await db.dbGet(`SELECT user_id, entidade, entidade_id, detalhes_json FROM logs_auditoria WHERE acao = 'problema.acao.atribuir_tecnico'`);
    assert.equal(aud.user_id, 'usr_adm');
    assert.equal(aud.entidade_id, 'ch-crit');
    assert.match(typeof aud.detalhes_json === 'string' ? aud.detalhes_json : JSON.stringify(aud.detalhes_json), /Pergunte ao ERP/);
    await assert.rejects(P.prepararAcao(db, { tenant: TN, id: prob.id, acao: 'atribuir_tecnico', agora: AGORA }), /não está mais aberto/);
});

T('reenviar cobrança: e-mail ao cliente com o valor, registro na régua e trava de 24 h', async () => {
    const l = await P.listar(db, { tenant: TN, agora: AGORA });
    const prob = doTipo(l, 'cobranca_vencida')[0];
    const prep = await P.prepararAcao(db, { tenant: TN, id: prob.id, acao: 'reenviar_cobranca', agora: AGORA });
    assert.match(prep.resumo, /R\$\s650,00/);
    assert.match(prep.resumo, /c\*\*\*@padaria\.test/, 'e-mail mascarado na tela');
    assert.equal(emails.length, 0);
    const r = await P.executarAcao(db, { tenant: TN, id: prob.id, acao: 'reenviar_cobranca', usuario: ADMIN, agora: AGORA });
    assert.equal(emails.length, 1);
    assert.equal(emails[0].to, 'contato@padaria.test');
    assert.match(emails[0].subject, /vencida em 30\/10\/2026/);
    assert.equal(r.status, 'aberto', 'continua vencida: o cartão fica');
    const reg = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE entidade = 'reminder' AND acao = 'MANUAL'`);
    assert.equal(Number(reg.n), 1);
    const l2 = await P.listar(db, { tenant: TN, agora: AGORA });
    assert.match(doTipo(l2, 'cobranca_vencida')[0].detalhe, /último lembrete em/);
    await assert.rejects(P.prepararAcao(db, { tenant: TN, id: prob.id, acao: 'reenviar_cobranca', agora: new Date(AGORA.getTime() + 3600000) }), /últimas 24 horas/);
});

T('lembrete de contrato aguardando aprovação vai para os administradores', async () => {
    const l = await P.listar(db, { tenant: TN, agora: AGORA });
    const prob = doTipo(l, 'contrato_parado')[0];
    emails.length = 0;
    const r = await P.executarAcao(db, { tenant: TN, id: prob.id, acao: 'lembrete_contrato', usuario: ADMIN, agora: AGORA });
    assert.equal(emails.length, 1);
    assert.equal(emails[0].to, 'ana@renostter.test');
    assert.match(emails[0].subject, /CT-APROV/);
    assert.match(r.mensagem, /Aprovadores avisados/);
});

T('ignorar esconde o cartão pelo prazo; críticos novos vão uma vez para o e-mail de alertas', async () => {
    const l = await P.listar(db, { tenant: TN, agora: AGORA });
    const pmoc = doTipo(l, 'pmoc_visita_atrasada')[0];
    await P.ignorar(db, { tenant: TN, id: pmoc.id, dias: 7, usuario: ADMIN, agora: AGORA });
    let l2 = await P.listar(db, { tenant: TN, agora: AGORA });
    assert.equal(doTipo(l2, 'pmoc_visita_atrasada').length, 0);
    await P.varrer(db, { tenant: TN, agora: AGORA });
    l2 = await P.listar(db, { tenant: TN, agora: AGORA });
    assert.equal(doTipo(l2, 'pmoc_visita_atrasada').length, 0, 'varredura respeita o prazo');
    l2 = await P.listar(db, { tenant: TN, agora: new Date(AGORA.getTime() + 8 * 86400000) });
    assert.equal(doTipo(l2, 'pmoc_visita_atrasada').length, 1, 'passado o prazo, volta');

    alertasEnviados.length = 0;
    const a1 = await P.alertarCriticos(db, TN, AGORA);
    assert.ok(a1.enviados >= 1);
    assert.equal(alertasEnviados.length, 1);
    assert.match(alertasEnviados[0].subject, /crítico/);
    const a2 = await P.alertarCriticos(db, TN, AGORA);
    assert.equal(a2.enviados, 0, 'não repete o mesmo problema');
});

T('explicar com IA: nomes mascarados e resposta guardada no cartão', async () => {
    const IA = require('../services/ia/cliente');
    process.env.IA_ATIVA = 'true'; process.env.IA_API_KEY = 'teste';
    const enviados = [];
    IA._usarTransporte(async (url, opts) => {
        enviados.push(opts.body);
        return { ok: true, status: 200, json: async () => ({ model: 'teste', choices: [{ message: { content: JSON.stringify({ explicacao: 'A [CLIENTE_1] não pagou: reenvie o link primeiro.' }) } }] }) };
    });
    try {
        const l = await P.listar(db, { tenant: TN, agora: AGORA });
        const prob = doTipo(l, 'cobranca_vencida')[0];
        const r = await P.explicar(db, { tenant: TN, id: prob.id, usuario: ADMIN });
        assert.equal(r.explicacao, 'A Padaria Pão Quente não pagou: reenvie o link primeiro.');
        assert.ok(!enviados.join('').includes('Padaria Pão Quente'), 'nome não sai do ERP');
        const l2 = await P.listar(db, { tenant: TN, agora: AGORA });
        assert.equal(doTipo(l2, 'cobranca_vencida')[0].explicacao, r.explicacao);
    } finally {
        IA._usarTransporte(null); delete process.env.IA_ATIVA; delete process.env.IA_API_KEY;
    }
});

T('rotina de hora em hora roda todos os tenants', async () => {
    const r = await P.rotina(db, { agora: AGORA });
    assert.ok(r.tenants >= 1);
    assert.equal(r.falhas, 0);
});

// ---------- Fase 4: mais 7 verificações e o relatório mensal ----------

T('Fase 4: estoque, margem, técnico sem ficha, NPS baixo, NR vencida, rotina com falha e conta vencida', async () => {
    await db.dbRun(`INSERT INTO erp_colecoes (tenant_id, colecao, id, dados) VALUES
        ('${TN}', 'inventory', 'inv-cap', '{"id":"inv-cap","name":"Capacitor 45uF","sku":"EL002","unit":"un","minStock":5,"safetyStock":8,"currentStock":2,"costPrice":30,"status":"ATIVO"}'),
        ('${TN}', 'inventory', 'inv-ok', '{"id":"inv-ok","name":"Fusível","minStock":5,"currentStock":40,"status":"ATIVO"}')`);
    await db.dbRun(`INSERT INTO avaliacoes (id, chamado_id, cliente_id, nps, comentario, tenant_id, created_at) VALUES
        ('av-ruim', 'ch-baixa', 'c2', 3, 'Demorou e voltou a pingar', '${TN}', '2026-12-08 10:00:00'),
        ('av-boa', 'ch-baixa', 'c2', 10, NULL, '${TN}', '2026-12-08 11:00:00')`);
    await db.dbRun(`INSERT INTO rh_colaboradores (id, tenant_id, nome, tipo_contrato, situacao) VALUES ('col-1', '${TN}', 'Bruno Lima', 'CLT', 'ativo')`);
    await db.dbRun(`INSERT INTO rh_certificacoes (id, tenant_id, colaborador_id, tipo, valida_ate) VALUES ('nr-1', '${TN}', 'col-1', 'nr35', '2026-12-01'), ('nr-2', '${TN}', 'col-1', 'nr10', '2027-06-01')`);
    await db.dbRun(`INSERT INTO rotinas_execucoes (id, nome, origem, inicio, status, erro) VALUES
        ('rx1', 'financeiro.regua_cobranca', 'agenda', ${AGORA.getTime() - 7200000}, 'erro', 'syntax error at or near "now"'),
        ('rx2', 'chamados.sla', 'agenda', ${AGORA.getTime() - 3600000}, 'ok', NULL)`);
    await db.dbRun(`INSERT INTO fin_contas (tipo, descricao, fornecedor, valor_inicial, data_vencimento, data_pagamento, status, tenant_id, contrato_id, cliente_id, valor_pago) VALUES
        ('receber', 'Mensalidade dez', NULL, 400, '2026-12-05', '2026-12-05', 'pago', '${TN}', 'CT-PAGO', 'c2', 400),
        ('pagar', 'Compressor trocado', 'Frio Peças', 900, '2026-12-03', '2026-12-03', 'pago', '${TN}', 'CT-PAGO', NULL, 900),
        ('pagar', 'Aluguel do galpão', 'Imobiliária X', 2500, '2026-12-01', NULL, 'aberto', '${TN}', NULL, NULL, NULL)`);
    const r = await P.varrer(db, { tenant: TN, agora: AGORA });
    assert.equal(r.falhas.length, 0, r.falhas.join('; '));
    const l = await P.listar(db, { tenant: TN, agora: AGORA });
    const est = doTipo(l, 'estoque_minimo');
    assert.equal(est.length, 1);
    assert.match(est[0].titulo, /Capacitor 45uF: 2 un \(mínimo 5\)/);
    assert.equal(est[0].impacto_valor, 180, 'repor 6 × R$ 30');
    const mg = doTipo(l, 'margem_negativa');
    assert.equal(mg.length, 1);
    assert.match(mg[0].titulo, /CT-PAGO deu prejuízo/);
    assert.equal(mg[0].gravidade, 'alta');
    assert.deepEqual(doTipo(l, 'tecnico_sem_ficha').map((p) => p.titulo), ['Tito Técnico não tem ficha no RH ligada ao usuário']);
    const nps = doTipo(l, 'nps_detrator');
    assert.equal(nps.length, 1, 'nota 10 não entra');
    assert.match(nps[0].detalhe, /voltou a pingar/);
    const nr = doTipo(l, 'certificacao_vencendo');
    assert.equal(nr.length, 1, 'NR-10 de junho fica de fora');
    assert.equal(nr[0].gravidade, 'critica');
    assert.match(nr[0].titulo, /NR35 de Bruno Lima venceu há 9 dias/);
    assert.deepEqual(doTipo(l, 'rotina_com_falha').map((p) => p.titulo), ['A rotina "financeiro.regua_cobranca" falhou na última execução']);
    const conta = doTipo(l, 'conta_pagar_vencida');
    assert.equal(conta.length, 1);
    assert.equal(conta[0].gravidade, 'alta');
});

T('relatório mensal: novos, resolvidos, correções e cobranças recuperadas; e-mail no dia 1', async () => {
    await db.dbRun(`UPDATE cobrancas SET status = 'PAID', data_pagamento = '2026-12-11 09:00:00' WHERE id = 'b-velha'`);
    // as acoes acima gravam a auditoria com o relogio do banco; o relatorio e de dezembro/2026, entao o teste fixa essas datas
    // (sem isso ele so passava durante dezembro e quebrou em 01/01/2027, quando o relogio real saiu do mes)
    await db.dbRun(`UPDATE logs_auditoria SET created_at = '2026-12-10 15:00:00' WHERE acao LIKE 'problema.acao.%'`);
    await db.dbRun(`UPDATE logs_auditoria SET created_at = '2026-12-10 16:00:00' WHERE entidade = 'reminder' AND acao = 'MANUAL'`);
    const r = await P.relatorio(db, { tenant: TN, mes: '2026-12', agora: AGORA });
    assert.ok(r.abertos_no_mes >= 10);
    assert.ok(r.resolvidos_no_mes >= 1, 'o chamado atribuído');
    const rot = Object.fromEntries(r.correcoes.map((c) => [c.acao, c.vezes]));
    assert.equal(rot.atribuir_tecnico, 1);
    assert.equal(rot.reenviar_cobranca, 1);
    assert.equal(r.recuperado.cobrancas, 1, 'b-velha foi reenviada e paga depois');
    assert.match(r.recuperado.valor, /650,00/);
    emails.length = 0;
    const e = await P.rotinaRelatorio(db, { agora: new Date('2027-01-01T11:10:00Z') });
    assert.equal(e.mes, '2026-12');
    assert.equal(emails.length, 1);
    assert.equal(emails[0].to, 'alertas@renostter.test');
    assert.match(emails[0].subject, /relatório de 12\/2026/);
    assert.match(emails[0].text, /cobranças reenviadas/i);
});
