'use strict';
// Fase 4 (PR 4.31, fatia 3b): as consultas de chamados, visitas PMOC, agenda, estoque e certificacoes do "Pergunte ao ERP"
// pedem os dados aos servicos de cada dominio. Roda sem Postgres, com banco falso que anota SQL e parametros.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { CONSULTAS } = require('../services/ia/pergunte');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const T = 'tnt_x';
const HOJE = '2026-12-01';
const ADMIN = { papel: 'admin', usuarioId: 'adm1' };
const TEC = { papel: 'tech', usuarioId: 'u1' };

function bancoFalso(responde = () => undefined) {
    const reg = [];
    const resp = (tipo) => async (sql, params) => {
        const s = norm(sql); reg.push({ tipo, s, params });
        const r = responde(s, params);
        return r === undefined ? (tipo === 'all' ? [] : null) : r;
    };
    return { reg, dbAll: resp('all'), dbGet: resp('get'), dbRun: resp('run') };
}
const roda = (nome, db, p = {}, ctx = ADMIN) => CONSULTAS[nome].executar(db, T, p, HOJE, ctx);
const achar = (db, re) => db.reg.find((q) => re.test(q.s));

/* ---------- chamados ---------- */

test('chamados_abertos: gestor filtra por prioridade, categoria, dias e sem tecnico, nessa ordem', async () => {
    const db = bancoFalso(() => [
        { id: 'k1', numero: 'CH-1', titulo: 'Split nao gela', cliente: 'Padaria', prioridade: 'Alta', status: 'Aberto', data_abertura: '2026-11-01 10:00:00', tecnico: null },
        { id: 'k2', numero: 'CH-2', titulo: 'Ruido', cliente: null, prioridade: 'Alta', status: 'Aberto', data_abertura: '2026-11-11 10:00:00', tecnico: 'Ana' },
    ]);
    const r = await roda('chamados_abertos', db, { prioridade: 'Alta', categoria: 'Ar', dias_minimos: 10, sem_tecnico: true });
    const q = db.reg[0];
    assert.match(q.s, /FROM chamados ch LEFT JOIN clientes c ON c\.id = ch\.cliente_id LEFT JOIN usuarios u ON u\.id = ch\.tecnico_id WHERE COALESCE\(ch\.tenant_id, \?\) = \? AND COALESCE\(ch\.deleted, 0\) = 0 AND ch\.status NOT IN \('Resolvido', 'Fechado', 'Cancelado'\) AND ch\.prioridade = \? AND .*ch\.categoria.* LIKE \? AND ch\.data_abertura <= \? AND ch\.tecnico_id IS NULL ORDER BY ch\.data_abertura LIMIT 200$/);
    assert.deepEqual(q.params, [T, T, 'Alta', '%ar%', '2026-11-21 23:59:59']);
    assert.equal(r.linhas[0][5], '30 dias');
    assert.equal(r.linhas[0][6], 'sem técnico');
    assert.equal(r.linhas[1][2], '—');
    assert.deepEqual(r.totais, { chamados: 2, sem_tecnico: 1 });
});

test('chamados_abertos: sem filtros nao acrescenta nada; tecnico so ve os proprios e o filtro sem tecnico some', async () => {
    const livre = bancoFalso();
    await roda('chamados_abertos', livre, {});
    assert.deepEqual(livre.reg[0].params, [T, T]);
    assert.ok(!/ch\.tecnico_id/.test(livre.reg[0].s.replace(/LEFT JOIN usuarios u ON u\.id = ch\.tecnico_id/, '')));

    const meu = bancoFalso();
    await roda('chamados_abertos', meu, { sem_tecnico: true, prioridade: 'Baixa' }, TEC);
    assert.match(meu.reg[0].s, /AND ch\.tecnico_id = \? AND ch\.prioridade = \? ORDER BY/);
    assert.ok(!/IS NULL/.test(meu.reg[0].s));
    assert.deepEqual(meu.reg[0].params, [T, T, 'u1', 'Baixa']);

    const semId = bancoFalso();
    await roda('chamados_abertos', semId, {}, { papel: 'tech' });
    assert.deepEqual(semId.reg[0].params, [T, T, '__sem_usuario__'], 'tecnico sem id nunca enxerga os chamados dos outros');
});

test('historico_cliente: busca o cliente (tecnico so os que ja atendeu) e lista os chamados desde N dias', async () => {
    const dados = (s) => {
        if (/FROM clientes/.test(s)) return [{ id: 'c1', nome: 'Padaria Pao' }];
        if (/FROM chamados ch/.test(s)) return [{ id: 'k1', numero: 'CH-1', titulo: 'Troca de filtro', categoria: 'Ar', status: 'Resolvido', data_abertura: '2026-10-01 09:00:00', data_conclusao: '2026-10-02 09:00:00', reaberturas: 1, tecnico: 'Ana' }];
        return undefined;
    };
    const adm = bancoFalso(dados);
    const r = await roda('historico_cliente', adm, { cliente: 'Pão' });
    const cli = achar(adm, /FROM clientes/);
    assert.ok(!/EXISTS/.test(cli.s));
    assert.deepEqual(cli.params, [T, T, '%pao%', '%pao%']);
    const ch = achar(adm, /FROM chamados ch/);
    assert.match(ch.s, /WHERE ch\.cliente_id = \? AND COALESCE\(ch\.deleted, 0\) = 0 AND ch\.data_abertura >= \? ORDER BY ch\.data_abertura DESC LIMIT 100$/);
    assert.deepEqual(ch.params, ['c1', '2025-12-01 00:00:00']);
    assert.equal(r.totais.atendimentos, 1);
    assert.equal(r.totais.reaberturas, 1);
    assert.equal(r.totais.em_aberto, 0);

    const tec = bancoFalso(dados);
    await roda('historico_cliente', tec, { cliente: 'Pão', dias: 30 }, TEC);
    const cliT = achar(tec, /FROM clientes/);
    assert.match(cliT.s, /AND EXISTS \(SELECT 1 FROM chamados x WHERE x\.cliente_id = clientes\.id AND x\.tecnico_id = \?\) ORDER BY nome LIMIT 5$/);
    assert.deepEqual(cliT.params, [T, T, '%pao%', '%pao%', 'u1']);
    assert.deepEqual(achar(tec, /FROM chamados ch/).params, ['c1', '2026-11-01 00:00:00']);
});

test('meus_concluidos: periodo padrao de 30 dias e parametros na ordem do SQL', async () => {
    const db = bancoFalso(() => [{ id: 'k1', numero: 'CH-1', titulo: 'Troca', cliente: 'A', concluido: '2026-11-20 10:00:00', horas: 2.5 }]);
    const r = await roda('meus_concluidos', db, {}, TEC);
    assert.match(db.reg[0].s, /WHERE COALESCE\(ch\.tenant_id, \?\) = \? AND ch\.tecnico_id = \? AND COALESCE\(ch\.deleted, 0\) = 0 AND ch\.status IN \('Resolvido', 'Fechado'\) AND COALESCE\(ch\.data_conclusao, ch\.sla_resolvido_em, ch\.updated_at\) BETWEEN \? AND \? ORDER BY 5 DESC LIMIT 200$/);
    assert.deepEqual(db.reg[0].params, ['u1', T, T, 'u1', '2026-11-02 00:00:00', '2026-12-01 23:59:59']);
    assert.equal(r.totais.concluidos, 1);
    assert.equal(r.totais.horas_registradas, '2,5 h');
    const com = bancoFalso();
    await roda('meus_concluidos', com, { data_de: '2026-01-01', data_ate: '2026-01-31' }, TEC);
    assert.deepEqual(com.reg[0].params, ['u1', T, T, 'u1', '2026-01-01 00:00:00', '2026-01-31 23:59:59']);
});

/* ---------- visitas e agenda ---------- */

test('visitas_pmoc: so atrasadas usam a data de hoje; o periodo padrao e de hoje a 30 dias; tecnico limita pelo chamado', async () => {
    const atrasadas = bancoFalso(() => [{ contrato_id: 'CT-1', cliente: 'A', data_prevista: '2026-11-20', status: 'agendada', chamado_id: null, chamado: null, tecnico: null }]);
    const r = await roda('visitas_pmoc', atrasadas, { so_atrasadas: true });
    assert.match(atrasadas.reg[0].s, /WHERE COALESCE\(v\.tenant_id, \?\) = \? AND v\.status <> 'cancelada' AND v\.status IN \('agendada', 'chamado_aberto'\) AND v\.data_prevista < \? ORDER BY v\.data_prevista LIMIT 300$/);
    assert.deepEqual(atrasadas.reg[0].params, [T, T, HOJE]);
    assert.match(r.linhas[0][3], /\(atrasada\)$/);
    assert.equal(r.totais.atrasadas, 1);

    const periodo = bancoFalso();
    await roda('visitas_pmoc', periodo, {});
    assert.match(periodo.reg[0].s, /AND v\.data_prevista BETWEEN \? AND \? ORDER BY/);
    assert.deepEqual(periodo.reg[0].params, [T, T, HOJE, '2026-12-31']);
    const dado = bancoFalso();
    await roda('visitas_pmoc', dado, { data_de: '2026-12-10', data_ate: '2026-12-12' });
    assert.deepEqual(dado.reg[0].params, [T, T, '2026-12-10', '2026-12-12']);

    const tec = bancoFalso();
    await roda('visitas_pmoc', tec, {}, TEC);
    assert.match(tec.reg[0].s, /AND ch\.tecnico_id = \? ORDER BY v\.data_prevista/);
    assert.deepEqual(tec.reg[0].params, [T, T, HOJE, '2026-12-31', 'u1']);
});

test('agenda_tecnicos: janela de 7 dias, nome do tecnico so para o gestor, e soma das horas por tecnico', async () => {
    const db = bancoFalso(() => [
        { tecnico: 'Ana', inicio: '2026-12-02T10:00:00-03:00', fim: '2026-12-02T12:00:00-03:00', status: 'agendado' },
        { tecnico: 'Ana', inicio: '2026-12-03T10:00:00-03:00', fim: '2026-12-03T12:00:00-03:00', status: 'concluido' },
    ]);
    const r = await roda('agenda_tecnicos', db, { tecnico: 'Ana' });
    assert.match(db.reg[0].s, /FROM agenda_tecnico a LEFT JOIN usuarios u ON u\.id = a\.tecnico_id WHERE COALESCE\(a\.tenant_id, 'tnt_default'\) = \? AND a\.status IN \('agendado', 'em_andamento', 'concluido'\) AND a\.inicio BETWEEN \? AND \? AND .*COALESCE\(u\.name, u\.nome\).* LIKE \? ORDER BY a\.inicio LIMIT 2000$/);
    assert.deepEqual(db.reg[0].params, [T, '2026-12-01T00:00:00-03:00', '2026-12-07T23:59:59-03:00', '%ana%']);
    assert.deepEqual(r.linhas[0].slice(0, 3), ['Ana', 2, '4 h']);
    assert.equal(r.totais.atendimentos, 2);

    const tec = bancoFalso();
    await roda('agenda_tecnicos', tec, { tecnico: 'Outro', data_de: '2026-12-05', data_ate: '2026-12-06' }, TEC);
    assert.match(tec.reg[0].s, /AND a\.tecnico_id = \? ORDER BY a\.inicio/);
    assert.ok(!/LIKE/.test(tec.reg[0].s), 'o tecnico nao escolhe o nome de outro');
    assert.deepEqual(tec.reg[0].params, [T, '2026-12-05T00:00:00-03:00', '2026-12-06T23:59:59-03:00', 'u1']);
});

test('meu_dia: compromissos do dia e chamados sem horario, cada um com seus parametros', async () => {
    const db = bancoFalso((s) => {
        if (/FROM agenda_tecnico a LEFT JOIN chamados/.test(s)) return [{ id: 'a1', tipo: 'atendimento', titulo: 'Visita', inicio: '2026-12-01T13:00:00Z', fim: '2026-12-01T15:00:00Z', status: 'agendado', chamado_id: 'k1', chamado: 'CH-1', prioridade: 'Alta', cliente: 'A' }];
        if (/FROM chamados ch LEFT JOIN clientes c/.test(s)) return [{ chamado_id: 'k2', chamado: 'CH-2', titulo: 'Sem horario', prioridade: 'Media', status: 'Aberto', cliente: 'B' }];
        return undefined;
    });
    const r = await roda('meu_dia', db, {}, TEC);
    const blocos = achar(db, /FROM agenda_tecnico a LEFT JOIN chamados/);
    assert.match(blocos.s, /WHERE COALESCE\(a\.tenant_id, 'tnt_default'\) = \? AND a\.tecnico_id = \? AND a\.status <> 'cancelado' AND a\.inicio BETWEEN \? AND \? ORDER BY a\.inicio LIMIT 100$/);
    assert.deepEqual(blocos.params, [T, 'u1', '2026-12-01T00:00:00-03:00', '2026-12-01T23:59:59-03:00']);
    const soltos = achar(db, /FROM chamados ch LEFT JOIN clientes c/);
    assert.match(soltos.s, /AND NOT EXISTS \(SELECT 1 FROM agenda_tecnico a WHERE a\.chamado_id = ch\.id AND a\.tecnico_id = \? AND a\.status IN \('agendado', 'em_andamento'\) AND a\.fim >= \?\) ORDER BY CASE ch\.prioridade/);
    assert.match(soltos.s, /LIMIT 50$/);
    assert.deepEqual(soltos.params, [T, T, 'u1', 'u1', '2026-12-01T00:00:00-03:00']);
    assert.equal(r.totais.compromissos, 1);
    assert.equal(r.totais.chamados_sem_horario, 1);
    assert.equal(r.linhas[1][0], 'sem horário');
    const outroDia = bancoFalso();
    await roda('meu_dia', outroDia, { data: '2026-12-09' }, TEC);
    assert.deepEqual(outroDia.reg[0].params, [T, 'u1', '2026-12-09T00:00:00-03:00', '2026-12-09T23:59:59-03:00']);
});

/* ---------- estoque e RH ---------- */

test('estoque_baixo: le a colecao inventory do tenant e lista so os ativos abaixo do minimo (ou todos)', async () => {
    const itens = [
        { name: 'Gas R410', sku: 'G1', currentStock: 1, minStock: 5, status: 'ATIVO', unit: 'kg' },
        { name: 'Filtro', sku: 'F1', currentStock: 20, minStock: 5, status: 'ATIVO' },
        { name: 'Velho', sku: 'V1', currentStock: 0, minStock: 5, status: 'INATIVO' },
    ];
    const db = bancoFalso(() => itens.map((d, i) => ({ dados: i === 1 ? d : JSON.stringify(d) })));
    const r = await roda('estoque_baixo', db, {}, ADMIN);
    assert.equal(db.reg[0].s, "SELECT dados FROM erp_colecoes WHERE tenant_id = ? AND colecao = 'inventory' AND excluido_em IS NULL LIMIT 5000");
    assert.deepEqual(db.reg[0].params, [T]);
    assert.deepEqual(r.linhas.map((l) => l[0]), ['Gas R410']);
    const todos = await roda('estoque_baixo', db, { todos: true }, ADMIN);
    assert.deepEqual(todos.linhas.map((l) => l[0]).sort(), ['Filtro', 'Gas R410']);
});

test('certificacoes: vencendo (ate 60 dias por padrao) e as do proprio tecnico', async () => {
    const db = bancoFalso(() => [{ nome: 'Joao', tipo: 'NR10', nome_outro: null, valida_ate: '2026-11-20' }]);
    const r = await roda('certificacoes_vencendo', db, {});
    assert.match(db.reg[0].s, /FROM rh_certificacoes k JOIN rh_colaboradores r ON r\.id = k\.colaborador_id WHERE COALESCE\(k\.tenant_id, \?\) = \? AND r\.situacao <> 'desligado' AND k\.valida_ate IS NOT NULL AND k\.valida_ate <= \? ORDER BY k\.valida_ate LIMIT 300$/);
    assert.deepEqual(db.reg[0].params, [T, T, '2027-01-30']);
    assert.equal(r.linhas[0][3], 'vencida há 11 dias');
    const com = bancoFalso();
    await roda('certificacoes_vencendo', com, { data_ate: '2026-12-31' });
    assert.deepEqual(com.reg[0].params, [T, T, '2026-12-31']);

    const minhas = bancoFalso(() => [{ tipo: 'NR35', nome_outro: null, numero: '123', valida_ate: '2027-06-01' }]);
    const m = await roda('minhas_certificacoes', minhas, {}, TEC);
    assert.match(minhas.reg[0].s, /AND r\.usuario_id = \? AND r\.situacao <> 'desligado' ORDER BY k\.valida_ate NULLS LAST LIMIT 50$/);
    assert.deepEqual(minhas.reg[0].params, [T, T, 'u1']);
    assert.equal(m.linhas[0][3], 'em dia');
});

test('clientes: nomes para achar nomes citados num texto livre', async () => {
    const ClientesDados = require('../services/clientes/clientesDados');
    const db = bancoFalso(() => [{ nome: 'Padaria Pao', fantasia: 'Pao Quente' }]);
    const r = await ClientesDados.nomesParaBusca(db, T);
    assert.equal(db.reg[0].s, 'SELECT nome, fantasia FROM clientes WHERE COALESCE(tenant_id, ?) = ? LIMIT 5000');
    assert.deepEqual(db.reg[0].params, [T, T]);
    assert.equal(r.length, 1);
});

test('tecnicoId nulo nao vira "todos": chamados, visitas, agenda e clientes continuam filtrando por ele', async () => {
    const ChamadosDados = require('../services/chamados/chamadosDados');
    const ContratosDados = require('../services/contratos/contratosDados');
    const ClientesDados = require('../services/clientes/clientesDados');
    const Agenda = require('../services/agenda');

    const a = bancoFalso();
    await ChamadosDados.abertosParaPergunta(a, T, { tecnicoId: null });
    assert.match(a.reg[0].s, /AND ch\.tecnico_id = \? ORDER BY/);
    assert.deepEqual(a.reg[0].params, [T, T, null]);

    const b = bancoFalso();
    await ContratosDados.visitasParaPergunta(b, T, { de: '2026-12-01', ate: '2026-12-02', tecnicoId: null });
    assert.match(b.reg[0].s, /AND ch\.tecnico_id = \? ORDER BY/);
    assert.deepEqual(b.reg[0].params, [T, T, '2026-12-01', '2026-12-02', null]);

    const c = bancoFalso();
    await Agenda.blocosParaPergunta(c, T, { de: '2026-12-01', ate: '2026-12-02', tecnicoId: null, nome: 'Ana' });
    assert.match(c.reg[0].s, /AND a\.tecnico_id = \? ORDER BY/);
    assert.ok(!/LIKE/.test(c.reg[0].s));

    const d = bancoFalso();
    await ClientesDados.porNomeParaPergunta(d, T, 'Pao', { tecnicoId: null });
    assert.match(d.reg[0].s, /x\.tecnico_id = \?\) ORDER BY nome/);
    assert.deepEqual(d.reg[0].params, [T, T, '%pao%', '%pao%', null]);

    const e = bancoFalso();
    await ClientesDados.porNomeParaPergunta(e, T, 'Pao');
    assert.ok(!/EXISTS/.test(e.reg[0].s));
});

/* ---------- guarda estrutural ---------- */

test('ia/pergunte.js so le a propria tabela ia_sugestoes; o resto vem dos servicos dos dominios', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'ia', 'pergunte.js'), 'utf8');
    const tabelas = new Set([...src.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_]+)/g)].map((m) => m[1]));
    assert.deepEqual([...tabelas], ['ia_sugestoes']);
    for (const chamada of ['ChamadosDados.abertosParaPergunta', 'ChamadosDados.semHorarioDoTecnico', 'ChamadosDados.historicoDoCliente', 'ChamadosDados.concluidosDoTecnico',
        'ContratosDados.visitasParaPergunta', 'Agenda.blocosParaPergunta', 'Agenda.doDiaDoTecnico', 'Colecoes.inventarioDoTenant',
        'CertificacoesDados.vencendoParaPergunta', 'CertificacoesDados.doUsuarioParaPergunta', 'ClientesDados.nomesParaBusca']) {
        assert.ok(src.includes(chamada), `faltou ${chamada}`);
    }
});
