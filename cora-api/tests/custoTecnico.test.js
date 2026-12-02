// Custo/hora e jornada por técnico a partir do RH: cálculo, margem do painel executivo e agenda.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const Custo = require('../services/custoTecnico');

const T = disponivel ? test : test.skip;
const TN = 'tnt_default';
let banco, db;
const ENV = ['CUSTO_HORA_TECNICO', 'ENCARGOS_CLT_PCT', 'ENCARGOS_OUTROS_PCT', 'HORAS_MES_TECNICO', 'CUSTO_EXTRA_MENSAL_PADRAO', 'AGENDA_HORAS_DIA', 'AGENDA_HORAS_SABADO'];
const guardado = {};

test('salário em texto livre do RH vira número', () => {
    assert.equal(Custo.lerSalario('R$ 3.500,00'), 3500);
    assert.equal(Custo.lerSalario('3500'), 3500);
    assert.equal(Custo.lerSalario('3.500'), 3500);
    assert.equal(Custo.lerSalario('3500,5'), 3500.5);
    assert.equal(Custo.lerSalario('3,500.50 + comissão'), 3500.5);
    assert.equal(Custo.lerSalario('R$ 1.234.567,89'), 1234567.89);
    assert.equal(Custo.lerSalario('a combinar'), null);
    assert.equal(Custo.lerSalario(null), null);
});

test('prioridade: custo/hora fixo > salário (encargos por tipo + extra ÷ horas do mês proporcionais) > padrão', () => {
    const { encrypt } = require('../crypto');
    const p = { encargosClt: 80, encargosOutros: 0, horasMes: 220, extraPadrao: 200, padrao: 30, jornadaPadrao: 8 };
    // CLT: (3000 × 1,8 + 200 padrão) / 220 = 25,45
    assert.deepEqual(Custo.calcular({ tipo_contrato: 'CLT', salario_cifrado: encrypt('R$ 3.000,00') }, p), { custo_hora: 25.45, origem: 'rh', jornada: null });
    // extra próprio de 0 vale (não usa o padrão); jornada 6 h → 165 h: 3000 × 1,8 / 165 = 32,73
    assert.deepEqual(Custo.calcular({ tipo_contrato: 'CLT', salario_cifrado: encrypt('3000'), custo_extra_mensal: '0', jornada_horas_dia: '6' }, p), { custo_hora: 32.73, origem: 'rh', jornada: 6 });
    // estágio usa os encargos "outros" (0%): (1200 + 200) / 220 = 6,36
    assert.equal(Custo.calcular({ tipo_contrato: 'Estagio', salario_cifrado: encrypt('1200') }, p).custo_hora, 6.36);
    assert.deepEqual(Custo.calcular({ tipo_contrato: 'PJ', salario_cifrado: encrypt('9000'), custo_hora_fixo: '75.5' }, p), { custo_hora: 75.5, origem: 'fixo', jornada: null });
    assert.deepEqual(Custo.calcular({ tipo_contrato: 'CLT', salario_cifrado: encrypt('a combinar') }, p), { custo_hora: 30, origem: 'padrao', jornada: null });
});

before(async () => {
    if (!disponivel) return;
    for (const k of ENV) guardado[k] = process.env[k];
    Object.assign(process.env, { CUSTO_HORA_TECNICO: '30', ENCARGOS_CLT_PCT: '100', ENCARGOS_OUTROS_PCT: '0', HORAS_MES_TECNICO: '200', CUSTO_EXTRA_MENSAL_PADRAO: '0', AGENDA_HORAS_DIA: '8', AGENDA_HORAS_SABADO: '4' });
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { encrypt } = require('../crypto');
    await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES
        ('tsen', 'Sênior', 'Sênior', 'sen@x.com', 'tech', 'x'), ('tjun', 'Júnior', 'Júnior', 'jun@x.com', 'tech', 'x'), ('tsem', 'Sem Ficha', 'Sem Ficha', 'sem@x.com', 'tech', 'x')`);
    // sênior CLT R$ 5.000 → (5000 × 2) / 200 = 50/h; júnior estágio 6 h, R$ 1.500 → 1500 / 150 = 10/h; sem ficha → padrão 30/h
    await db.dbRun(`INSERT INTO rh_colaboradores (id, tenant_id, nome, tipo_contrato, situacao, usuario_id, salario_cifrado, jornada_horas_dia) VALUES
        ('c_sen', ?, 'Sênior', 'CLT', 'ativo', 'tsen', ?, NULL), ('c_jun', ?, 'Júnior', 'Estagio', 'ativo', 'tjun', ?, 6)`, [TN, encrypt('R$ 5.000,00'), TN, encrypt('1500')]);
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('cli1', 'Padaria', ?)`, [TN]);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, tenant_id) VALUES ('CT-1', 'cli1', 'PMOC', 'pmoc', 1000, 'monthly', 'Ativo', '2026-01-01', '2027-12-31', ?)`, [TN]);
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, categoria, prioridade, status, data_abertura, updated_at, tenant_id, sla_contrato_id) VALUES ('chm', '9001', 'cli1', 'Split', 'Corretiva', 'Alta', 'Resolvido', NOW(), NOW(), ?, 'CT-1')`, [TN]);
    // mesmo chamado: 2 h do sênior + 3 h do júnior + 1 h do técnico sem ficha
    for (const [id, tec, h] of [['a1', 'tsen', 2], ['a2', 'tjun', 3], ['a3', 'tsem', 1]]) {
        await db.dbRun(`INSERT INTO agenda_tecnico (id, tenant_id, tecnico_id, chamado_id, tipo, titulo, inicio, fim, status, horas_trabalhadas, check_out_em, criado_em, atualizado_em)
            VALUES (?, ?, ?, 'chm', 'atendimento', 'Split', NOW() - INTERVAL '5 hours', NOW() - INTERVAL '1 hour', 'concluido', ?, NOW() - INTERVAL '1 hour', NOW(), NOW())`, [id, TN, tec, h]);
    }
});
after(async () => {
    for (const k of ENV) { if (guardado[k] === undefined) delete process.env[k]; else process.env[k] = guardado[k]; }
    if (banco) await banco.descartar();
});

T('margem do contrato soma a mão de obra técnico a técnico (sênior, júnior e sem ficha)', async () => {
    const m = await require('../services/executivo').margens(db, TN, {});
    const ct = m.contratos.find((c) => c.contrato_id === 'CT-1');
    assert.equal(ct.horas, 6);
    assert.equal(ct.mao_obra, 2 * 50 + 3 * 10 + 1 * 30); // 160 (com custo único de 30/h seriam 180)
    assert.equal(m.custo_hora_configurado, true);
});

T('agenda: capacidade seg-sex pela jornada da ficha; sábado limitado à jornada; sem ficha usa o padrão', async () => {
    // semana de 07/12/2026 (seg) a 12/12/2026 (sáb)
    const r = await require('../services/agenda').semana(db, TN, { de: '2026-12-07', ate: '2026-12-12' });
    const cap = Object.fromEntries(r.capacidade.map((c) => [c.tecnico_id, c]));
    assert.equal(cap.tjun.dias.find((d) => d.dia === '2026-12-07').capacidade, 6);
    assert.equal(cap.tjun.dias.find((d) => d.dia === '2026-12-12').capacidade, 4);
    assert.equal(cap.tsen.dias.find((d) => d.dia === '2026-12-07').capacidade, 8);
    assert.equal(cap.tsem.capacidade, 5 * 8 + 4);
    assert.equal(cap.tjun.capacidade, 5 * 6 + 4);
});

T('tela do Super Admin: custo/hora e origem de cada técnico, sem salário', async () => {
    const d = await Custo.listar(db, TN);
    const por = Object.fromEntries(d.tecnicos.map((t) => [t.id, t]));
    assert.deepEqual([por.tsen.custo_hora, por.tsen.origem, por.tsen.no_rh], [50, 'rh', true]);
    assert.deepEqual([por.tjun.custo_hora, por.tjun.jornada], [10, 6]);
    assert.deepEqual([por.tsem.custo_hora, por.tsem.origem, por.tsem.no_rh], [30, 'padrao', false]);
    assert.ok(!JSON.stringify(d).includes('5.000'), 'salário não sai');
    assert.equal(d.parametros.encargos_clt_pct, 100);
});

T('ficha do RH: valida jornada e custos; só a equipe do RH vê os custos', async () => {
    const C = require('../services/rh/colaboradores');
    const v = C.validarDadosColaborador({ jornada_horas_dia: '7,5', custo_extra_mensal: '1.200,00', custo_hora_fixo: '' }, { parcial: true }).campos;
    assert.deepEqual([v.jornada_horas_dia, v.custo_extra_mensal, v.custo_hora_fixo], [7.5, 1200, null]);
    assert.throws(() => C.validarDadosColaborador({ jornada_horas_dia: '15' }, { parcial: true }), /Jornada/);
    const linha = { id: 'x', nome: 'X', jornada_horas_dia: 6, custo_extra_mensal: 300, custo_hora_fixo: 40 };
    const gestor = C.colaboradorPublico(linha, { verSensivel: false });
    assert.equal(gestor.jornada_horas_dia, 6);
    assert.equal(gestor.custo_extra_mensal, undefined);
    assert.equal(gestor.custo_hora_fixo, undefined);
    assert.equal(C.colaboradorPublico(linha, { verSensivel: true }).custo_hora_fixo, 40);
});
