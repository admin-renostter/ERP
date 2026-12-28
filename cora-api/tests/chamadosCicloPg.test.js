'use strict';
// Fase 3.2 em PostgreSQL de verdade: a trava otimista do status e do tecnico, a garantia gravada e o fato publicado.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Ciclo, Eventos;
const tenant = 'tnt_default';
const admin = { tenantId: tenant, usuarioId: 'u_cpadm', nome: 'Admin Ciclo', papel: 'admin' };
const tec1 = { tenantId: tenant, usuarioId: 'u_cp1', nome: 'Tec Um', papel: 'tecnico' };
let n = 9300;
const novoId = () => 'ch_cp' + (++n);

async function criarChamado(status = 'Aberto', tecnico = 'u_cp1') {
    const id = novoId();
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero, tenant_id) VALUES (?, 'cli_cp1', ?, 'Ar sem gelar', ?, ?, ?)`, [id, tecnico, status, n, tenant]);
    return id;
}
const linha = (id) => db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [id]);
// jsonb volta como objeto e text volta como string: le os dois do mesmo jeito
const lerJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Ciclo = require('../services/chamados/ciclo');
    Eventos = require('../services/eventos');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_cp1', 'Cliente Ciclo', 'Cliente Ciclo', 'Rua C, 1')`);
    for (const [id, nome, role, ativo] of [['u_cp1', 'Tec Um', 'tech', 1], ['u_cp2', 'Tec Dois', 'tech', 1], ['u_cpoff', 'Tec Inativo', 'tech', 0], ['u_cpadm', 'Admin Ciclo', 'admin', 1]]) {
        await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES (?, ?, ?, ?, ?)`, [id, nome, nome, role, ativo]);
    }
});
beforeEach(() => { if (Eventos) Eventos.limpar(); });
afterEach(() => { if (Eventos) Eventos.limpar(); });
after(async () => { if (banco) await banco.descartar(); });

T('ciclo PG: resolver grava status, conclusao e garantia, audita e publica o fato com o banco completo', async () => {
    const id = await criarChamado('Em Andamento');
    const fatos = [];
    Eventos.ouvir('chamado.resolvido', (f, { db: banco2 }) => { fatos.push({ f, temDbAll: typeof banco2.dbAll === 'function' }); }, { id: 'teste.captura' });
    const r = await Ciclo.mudarStatus(db, tec1, { id, para: 'Resolvido', origem: 'tela' });
    assert.equal(r.para, 'Resolvido');
    const c = await linha(id);
    assert.equal(c.status, 'Resolvido'); assert.ok(c.data_conclusao); assert.ok(c.data_garantia_fim);
    assert.ok(Number(c.dias_garantia) > 0);
    assert.equal(fatos.length, 1); assert.equal(fatos[0].f.chamadoId, id); assert.equal(fatos[0].temDbAll, true);
    const aud = await db.dbGet(`SELECT detalhes_json FROM logs_auditoria WHERE acao = 'status_chamado' AND entidade_id = ?`, [id]);
    assert.deepEqual([lerJson(aud.detalhes_json).de, lerJson(aud.detalhes_json).para], ['Em Andamento', 'Resolvido']);
});

T('ciclo PG: duas mudancas de status ao mesmo tempo, so uma vence e a outra volta 409', async () => {
    const id = await criarChamado('Aberto');
    const tentativas = await Promise.allSettled([
        Ciclo.mudarStatus(db, admin, { id, para: 'Em Andamento', statusVisto: 'Aberto' }),
        Ciclo.mudarStatus(db, admin, { id, para: 'Cancelado', statusVisto: 'Aberto' }),
    ]);
    const ok = tentativas.filter((t) => t.status === 'fulfilled');
    const falhas = tentativas.filter((t) => t.status === 'rejected');
    assert.equal(ok.length + falhas.length, 2);
    assert.ok(ok.length >= 1, 'pelo menos uma precisa vencer');
    for (const f of falhas) assert.equal(f.reason.status, 409);
    const c = await linha(id);
    assert.ok(['Em Andamento', 'Cancelado'].includes(c.status));
    const aud = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'status_chamado' AND entidade_id = ?`, [id]);
    assert.equal(Number(aud.n), ok.length, 'cada mudanca que valeu tem exatamente uma auditoria');
});

T('ciclo PG: o statusVisto desatualizado nao grava nada', async () => {
    const id = await criarChamado('Em Andamento');
    await assert.rejects(Ciclo.mudarStatus(db, tec1, { id, para: 'Resolvido', statusVisto: 'Aberto' }), (e) => e.status === 409 && e.code === 'CONFLITO');
    assert.equal((await linha(id)).status, 'Em Andamento');
});

T('ciclo PG: transferir troca o tecnico, deixa o comentario interno e a auditoria', async () => {
    const id = await criarChamado('Aberto', 'u_cp1');
    const r = await Ciclo.transferir(db, admin, { id, paraTecnicoId: 'u_cp2', motivo: 'Redistribuição da semana' });
    assert.equal(r.para, 'u_cp2');
    assert.equal((await linha(id)).tecnico_id, 'u_cp2');
    const com = await db.dbGet(`SELECT texto, interno, dados_json FROM chamado_comentarios WHERE chamado_id = ?`, [id]);
    assert.match(com.texto, /Tec Dois/); assert.equal(Number(com.interno), 1);
    assert.equal(lerJson(com.dados_json).tipo, 'transferencia');
    const aud = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'transferir_chamado' AND entidade_id = ?`, [id]);
    assert.equal(Number(aud.n), 1);
    const h = await Ciclo.historico(db, admin, id);
    assert.deepEqual(h.map((x) => x.acao), ['transferir_chamado']);
});

T('ciclo PG: duas transferencias ao mesmo tempo, so uma vale e nao sobra comentario orfao', async () => {
    const id = await criarChamado('Aberto', 'u_cp1');
    const tentativas = await Promise.allSettled([
        Ciclo.transferir(db, admin, { id, paraTecnicoId: 'u_cp2', motivo: 'Primeira tentativa' }),
        Ciclo.transferir(db, admin, { id, paraTecnicoId: 'u_cpadm', motivo: 'Segunda tentativa' }),
    ]);
    const ok = tentativas.filter((t) => t.status === 'fulfilled');
    assert.ok(ok.length >= 1);
    for (const f of tentativas.filter((t) => t.status === 'rejected')) assert.equal(f.reason.status, 409);
    const com = await db.dbGet(`SELECT COUNT(*) AS n FROM chamado_comentarios WHERE chamado_id = ?`, [id]);
    const aud = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'transferir_chamado' AND entidade_id = ?`, [id]);
    assert.equal(Number(com.n), ok.length); assert.equal(Number(aud.n), ok.length);
    assert.ok(['u_cp2', 'u_cpadm'].includes((await linha(id)).tecnico_id));
});

T('ciclo PG: transferir para tecnico inativo ou chamado fechado e recusado sem deixar rastro', async () => {
    const id = await criarChamado('Aberto', 'u_cp1');
    await assert.rejects(Ciclo.transferir(db, admin, { id, paraTecnicoId: 'u_cpoff', motivo: 'tentativa' }), (e) => e.code === 'DESTINO_INVALIDO');
    const fechado = await criarChamado('Fechado', 'u_cp1');
    await assert.rejects(Ciclo.transferir(db, admin, { id: fechado, paraTecnicoId: 'u_cp2', motivo: 'tarde demais' }), (e) => e.code === 'CHAMADO_ENCERRADO');
    assert.equal((await linha(id)).tecnico_id, 'u_cp1'); assert.equal((await linha(fechado)).tecnico_id, 'u_cp1');
    const com = await db.dbGet(`SELECT COUNT(*) AS n FROM chamado_comentarios WHERE chamado_id IN (?, ?)`, [id, fechado]);
    assert.equal(Number(com.n), 0);
});

T('ciclo PG: chamado de outra empresa nao e visto', async () => {
    const id = await criarChamado('Aberto');
    await assert.rejects(Ciclo.mudarStatus(db, { ...admin, tenantId: 'tnt_outra' }, { id, para: 'Em Andamento' }), (e) => e.status === 404);
    assert.equal((await linha(id)).status, 'Aberto');
});
