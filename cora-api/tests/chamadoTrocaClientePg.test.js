'use strict';
// Troca de cliente do chamado em PostgreSQL de verdade: contrato e SLA do cliente anterior saem, o pedido de reagendamento
// pendente e cancelado, comentario e auditoria ficam registrados e o UPDATE confere o cliente visto.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Ciclo, Reag, Push, Msgs;
const tenant = 'tnt_default';
const admin = { tenantId: tenant, usuarioId: 'u_tcadm', nome: 'Admin Troca', papel: 'admin' };
const tecnico = { tenantId: tenant, usuarioId: 'u_tc1', nome: 'Tec Troca', papel: 'tech' };
let n = 9800;
const lerJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const AGORA = new Date('2026-12-28T13:00:00Z');
const H = 3600000;
const em = (horas) => new Date(AGORA.getTime() + horas * H);
const originais = {};

async function criarChamado({ status = 'Em Andamento', cliente = 'cli_tc1', contrato = true } = {}) {
    const id = 'ch_tc' + (++n);
    await db.dbRun(
        `INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero, dados_json, tenant_id, sla_contrato_id, sla_resposta_horas, sla_solucao_horas, sla_resposta_ate, sla_solucao_ate, sla_tolerancia_horas)
         VALUES (?, ?, 'u_tc1', 'Split sem gelar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, cliente, status, '#' + n, JSON.stringify(contrato ? { contractId: 'ct_1', contractType: 'pmoc', outro: 'fica', clientName: 'Cliente Um' } : { outro: 'fica', clientName: 'Cliente Um' }), tenant,
            contrato ? 'ct_1' : null, contrato ? 4 : null, contrato ? 24 : null, contrato ? em(4) : null, contrato ? em(24) : null, contrato ? 0 : null]);
    return id;
}
const linha = (id) => db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [id]);
const falha = async (fn, status, code) => {
    await assert.rejects(fn, (e) => { assert.equal(e.status, status, `status ${e.status} ${e.message}`); assert.equal(e.code, code); return true; });
};

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Ciclo = require('../services/chamados/ciclo');
    Reag = require('../services/chamados/reagendamento');
    Push = require('../services/PushService');
    Msgs = require('../services/mensagens');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_tc1', 'Cliente Troca Um', 'Cliente Um', 'Rua A, 1')`);
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_tc2', 'Cliente Troca Dois', 'Cliente Dois', 'Rua B, 2')`);
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco, tenant_id) VALUES ('cli_tcx', 'Cliente de Outro Tenant', 'Outro', 'Rua X, 9', 'tnt_outro')`);
    for (const [id, nome, role] of [['u_tc1', 'Tec Troca', 'tech'], ['u_tcadm', 'Admin Troca', 'admin']]) {
        await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES (?, ?, ?, ?, 1)`, [id, nome, nome, role]);
    }
    originais.avisar = Push.avisarSemErro;
    originais.enviar = Msgs.enviar;
    Push.avisarSemErro = async () => {};
    Msgs.enviar = async () => ({ ok: true });
    Reag._usarMailer(async () => ({ mode: 'teste' }));
});
after(async () => {
    if (originais.avisar) { Push.avisarSemErro = originais.avisar; Msgs.enviar = originais.enviar; }
    if (banco) await banco.descartar();
});

T('troca PG: muda o cliente, tira o contrato e o SLA do anterior, cancela o pedido de reagendamento e registra comentario e auditoria', async () => {
    const id = await criarChamado();
    await db.dbRun(`INSERT INTO agenda_tecnico (id, tenant_id, tecnico_id, chamado_id, tipo, titulo, inicio, fim, status) VALUES (?, ?, 'u_tc1', ?, 'atendimento', 'Visita', ?, ?, 'agendado')`,
        ['ag_' + id, tenant, id, em(50), em(52)]);
    const prop = await Reag.propor(db, tecnico, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });

    const r = await Ciclo.trocarCliente(db, admin, { id, clienteId: 'cli_tc2', motivo: 'aberto no cadastro errado' });
    assert.deepEqual(r.de, { id: 'cli_tc1', nome: 'Cliente Um' });
    assert.deepEqual(r.para, { id: 'cli_tc2', nome: 'Cliente Dois' });
    assert.equal(r.contratoRemovido, true);
    assert.equal(r.pedidoCancelado, true);

    const c = await linha(id);
    assert.equal(c.cliente_id, 'cli_tc2');
    assert.equal(c.status, 'Em Andamento');
    assert.equal(c.tecnico_id, 'u_tc1');
    assert.deepEqual(lerJson(c.dados_json), { outro: 'fica', clientName: 'Cliente Dois' });
    for (const k of ['sla_contrato_id', 'sla_resposta_horas', 'sla_solucao_horas', 'sla_resposta_ate', 'sla_solucao_ate', 'sla_tolerancia_horas']) assert.equal(c[k], null, k);

    const visita = await db.dbGet(`SELECT status, inicio FROM agenda_tecnico WHERE id = ?`, ['ag_' + id]);
    assert.equal(visita.status, 'agendado');
    assert.equal(new Date(visita.inicio).getTime(), em(50).getTime());
    const pedido = await db.dbGet(`SELECT status, resposta_motivo FROM chamado_reagendamentos WHERE id = ?`, [prop.pedido ? prop.pedido.id : prop.id]);
    assert.equal(pedido.status, 'cancelado');
    assert.equal(pedido.resposta_motivo, 'O cliente do chamado foi trocado.');

    const com = await db.dbAll(`SELECT texto, interno, dados_json FROM chamado_comentarios WHERE chamado_id = ? AND texto LIKE 'Cliente trocado%'`, [id]);
    assert.equal(com.length, 1);
    assert.equal(Number(com[0].interno), 1);
    assert.match(com[0].texto, /de Cliente Um para Cliente Dois\. Motivo: aberto no cadastro errado/);
    assert.deepEqual(lerJson(com[0].dados_json), { tipo: 'troca_cliente', de: 'cli_tc1', para: 'cli_tc2' });

    const aud = await db.dbAll(`SELECT user_id, detalhes_json FROM logs_auditoria WHERE acao = 'trocar_cliente_chamado' AND entidade = 'chamado' AND entidade_id = ?`, [id]);
    assert.equal(aud.length, 1);
    assert.equal(aud[0].user_id, 'u_tcadm');
    const d = lerJson(aud[0].detalhes_json);
    assert.equal(d.de, 'cli_tc1'); assert.equal(d.para, 'cli_tc2'); assert.equal(d.motivo, 'aberto no cadastro errado');
    assert.equal(d.contratoRemovido, true); assert.equal(d.pedidoCancelado, true);

    const h = await Ciclo.historico(db, admin, id);
    assert.ok(h.some((x) => x.acao === 'trocar_cliente_chamado'));
});

T('troca PG: chamado sem contrato nao mexe no SLA e o pedido pendente inexistente nao atrapalha', async () => {
    const id = await criarChamado({ status: 'Aberto', contrato: false });
    const r = await Ciclo.trocarCliente(db, admin, { id, clienteId: 'cli_tc2', motivo: 'cliente certo e outro' });
    assert.equal(r.contratoRemovido, false);
    assert.equal(r.pedidoCancelado, false);
    const c = await linha(id);
    assert.equal(c.cliente_id, 'cli_tc2');
    assert.deepEqual(lerJson(c.dados_json), { outro: 'fica', clientName: 'Cliente Dois' });
});

T('troca PG: so o escritorio troca, e so com motivo, cliente valido e chamado ativo; nada muda nas recusas', async () => {
    const id = await criarChamado();
    await falha(() => Ciclo.trocarCliente(db, tecnico, { id, clienteId: 'cli_tc2', motivo: 'quero' }), 403, 'SEM_PERMISSAO');
    await falha(() => Ciclo.trocarCliente(db, admin, { id, clienteId: 'cli_tc2', motivo: '  ' }), 400, 'MOTIVO_OBRIGATORIO');
    await falha(() => Ciclo.trocarCliente(db, admin, { id, clienteId: '', motivo: 'motivo valido' }), 400, 'CLIENTE_INVALIDO');
    await falha(() => Ciclo.trocarCliente(db, admin, { id, clienteId: 'cli_tc1', motivo: 'motivo valido' }), 400, 'MESMO_CLIENTE');
    await falha(() => Ciclo.trocarCliente(db, admin, { id, clienteId: 'cli_nao_existe', motivo: 'motivo valido' }), 404, 'CLIENTE_NAO_ENCONTRADO');
    await falha(() => Ciclo.trocarCliente(db, admin, { id, clienteId: 'cli_tcx', motivo: 'motivo valido' }), 404, 'CLIENTE_NAO_ENCONTRADO');
    await falha(() => Ciclo.trocarCliente(db, admin, { id: 'ch_nao_existe', clienteId: 'cli_tc2', motivo: 'motivo valido' }), 404, 'CHAMADO_NAO_ENCONTRADO');
    for (const status of ['Fechado', 'Cancelado']) {
        const enc = await criarChamado({ status });
        await falha(() => Ciclo.trocarCliente(db, admin, { id: enc, clienteId: 'cli_tc2', motivo: 'motivo valido' }), 409, 'CHAMADO_ENCERRADO');
        assert.equal((await linha(enc)).cliente_id, 'cli_tc1');
    }
    const c = await linha(id);
    assert.equal(c.cliente_id, 'cli_tc1');
    assert.equal(c.sla_contrato_id, 'ct_1');
    const aud = await db.dbAll(`SELECT id FROM logs_auditoria WHERE acao = 'trocar_cliente_chamado' AND entidade_id = ?`, [id]);
    assert.equal(aud.length, 0);
});

T('troca PG: se outra pessoa trocou o cliente no meio, volta 409 e o chamado fica com o cliente dela', async () => {
    const id = await criarChamado();
    const concorrente = {
        ...db,
        dbRun: async (sql, p) => {
            if (/^UPDATE chamados SET cliente_id = \?/.test(String(sql).trim())) await db.dbRun(`UPDATE chamados SET cliente_id = 'cli_tc2' WHERE id = ?`, [id]);
            return db.dbRun(sql, p);
        },
    };
    await falha(() => Ciclo.trocarCliente(concorrente, admin, { id, clienteId: 'cli_tc2', motivo: 'motivo valido' }), 409, 'CONFLITO');
    assert.equal((await linha(id)).cliente_id, 'cli_tc2');
    const aud = await db.dbAll(`SELECT id FROM logs_auditoria WHERE acao = 'trocar_cliente_chamado' AND entidade_id = ?`, [id]);
    assert.equal(aud.length, 0);
});
