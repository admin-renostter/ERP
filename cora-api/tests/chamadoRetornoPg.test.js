'use strict';
// Chamado de retorno em PostgreSQL de verdade: chave estrangeira do vinculo, numero sequencial por tenant, comentarios e
// auditoria (jsonb). Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Ciclo;
const tenant = 'tnt_rt';
const admin = { tenantId: tenant, usuarioId: 'u_rtadm', nome: 'Admin Retorno', papel: 'admin' };
let n = 9400;
const lerJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

async function criarChamado(status = 'Fechado', numero = '#00041') {
    const id = 'ch_rt' + (++n);
    await db.dbRun(
        `INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero, categoria, prioridade, dados_json, tenant_id)
         VALUES (?, 'cli_rt1', 'u_rt1', 'Ar sem gelar', ?, ?, 'Manutenção Preventiva', 'Alta', ?, ?)`,
        [id, status, numero, JSON.stringify({ contractId: 'ct_1', contractType: 'pmoc' }), tenant]);
    return id;
}
const linha = (id) => db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [id]);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Ciclo = require('../services/chamados/ciclo');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_rt1', 'Cliente Retorno', 'Cliente Retorno', 'Rua R, 1')`);
    for (const [id, nome, role] of [['u_rt1', 'Tec Retorno', 'tech'], ['u_rtadm', 'Admin Retorno', 'admin']]) {
        await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES (?, ?, ?, ?, 1)`, [id, nome, nome, role]);
    }
});
after(async () => { if (banco) await banco.descartar(); });

T('retorno PG: grava o chamado novo ligado ao original, deixa o original como estava e registra comentarios e auditoria', async () => {
    const orig = await criarChamado('Fechado', '#00041');
    const r = await Ciclo.abrirRetorno(db, admin, { id: orig, motivo: 'voltou a pingar' });
    assert.equal(r.numero, '#00042');
    const novo = await linha(r.chamado.id);
    assert.equal(novo.chamado_original_id, orig);
    assert.equal(novo.status, 'Aberto');
    assert.equal(novo.tecnico_id, null);
    assert.equal(novo.cliente_id, 'cli_rt1');
    assert.equal(novo.titulo, '[RETORNO] Ar sem gelar');
    assert.equal(novo.categoria, 'Manutenção Preventiva');
    assert.equal(novo.prioridade, 'Alta');
    assert.equal(novo.tenant_id, tenant);
    assert.equal(novo.numero, '#00042');
    assert.deepEqual(lerJson(novo.dados_json), { retornoDe: orig, retornoDeNumero: '#00041', retornoMotivo: 'voltou a pingar', contractId: 'ct_1', contractType: 'pmoc' });

    const o = await linha(orig);
    assert.equal(o.status, 'Fechado');
    assert.equal(o.tecnico_id, 'u_rt1');
    assert.equal(Number(o.qtd_reaberturas || 0), 0);

    const com = await db.dbAll(`SELECT chamado_id, texto, interno FROM chamado_comentarios WHERE chamado_id IN (?, ?) ORDER BY chamado_id`, [orig, novo.id]);
    assert.equal(com.length, 2);
    assert.ok(com.every((c) => Number(c.interno) === 1));

    const aud = await db.dbAll(`SELECT acao, entidade_id, detalhes_json FROM logs_auditoria WHERE entidade = 'chamado' AND entidade_id IN (?, ?)`, [orig, novo.id]);
    const criado = aud.find((a) => a.acao === 'criar_chamado' && a.entidade_id === novo.id);
    const ligado = aud.find((a) => a.acao === 'retorno_chamado' && a.entidade_id === orig);
    assert.ok(criado && ligado);
    assert.equal(lerJson(criado.detalhes_json).origem, 'retorno');
    assert.equal(lerJson(criado.detalhes_json).original, orig);
    assert.equal(lerJson(ligado.detalhes_json).retorno, novo.id);

    const h = await Ciclo.historico(db, admin, orig);
    assert.ok(h.some((x) => x.acao === 'retorno_chamado'));
});

T('retorno PG: enquanto o retorno esta em aberto nao deixa abrir outro; depois de resolvido deixa, com o numero seguinte', async () => {
    const orig = await criarChamado('Resolvido', '#00050');
    const r1 = await Ciclo.abrirRetorno(db, admin, { id: orig, motivo: 'voltou' });
    await assert.rejects(Ciclo.abrirRetorno(db, admin, { id: orig, motivo: 'voltou de novo' }), (e) => {
        assert.equal(e.status, 409);
        assert.equal(e.code, 'RETORNO_JA_ABERTO');
        assert.equal(e.retornoId, r1.chamado.id);
        return true;
    });
    const total = await db.dbGet(`SELECT COUNT(*) AS c FROM chamados WHERE chamado_original_id = ?`, [orig]);
    assert.equal(Number(total.c), 1);

    await db.dbRun(`UPDATE chamados SET status = 'Resolvido' WHERE id = ?`, [r1.chamado.id]);
    const r2 = await Ciclo.abrirRetorno(db, admin, { id: orig, motivo: 'voltou de novo' });
    assert.equal(Number(r2.numero.slice(1)), Number(r1.numero.slice(1)) + 1);
    assert.equal((await linha(r2.chamado.id)).chamado_original_id, orig);
});

T('retorno PG: chamado que ainda esta em andamento nao ganha retorno', async () => {
    const orig = await criarChamado('Em Andamento', '#00060');
    await assert.rejects(Ciclo.abrirRetorno(db, admin, { id: orig, motivo: 'voltou' }), (e) => { assert.equal(e.code, 'RETORNO_NAO_PERMITIDO'); return true; });
    const filhos = await db.dbGet(`SELECT COUNT(*) AS c FROM chamados WHERE chamado_original_id = ?`, [orig]);
    assert.equal(Number(filhos.c), 0);
});
