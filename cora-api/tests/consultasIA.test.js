'use strict';
// Fase 4 (PR 4.31, fatia 1): a IA de chamados e de contratos nao escreve mais SQL nas tabelas de outros dominios.
// Quem le/grava chamados, comentarios, clientes e contratos sao os servicos de dados de cada dominio. Este teste
// trava (1) o SQL e a ordem dos parametros de cada funcao nova, igual ao que a IA tinha escrito na mao, e
// (2) que os dois arquivos da IA nao voltam a ter SQL fora da propria tabela da IA (ia_sugestoes).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ChamadosDados = require('../services/chamados/chamadosDados');
const ComentariosDados = require('../services/chamados/comentariosDados');
const ClientesDados = require('../services/clientes/clientesDados');
const ContratosDados = require('../services/contratos/contratosDados');

/** Banco falso: guarda cada chamada (metodo, SQL em uma linha, parametros) e devolve o que for combinado. */
function bancoFalso(resposta = null) {
    const chamadas = [];
    const reg = (metodo) => async (sql, params) => {
        chamadas.push({ metodo, sql: String(sql).replace(/\s+/g, ' ').trim(), params });
        return resposta;
    };
    return { chamadas, dbGet: reg('dbGet'), dbAll: reg('dbAll'), dbRun: reg('dbRun') };
}

test('ChamadosDados.paraIA: so o chamado do tenant e nao excluido, com as colunas que a IA le', async () => {
    const db = bancoFalso({ id: 'ch_1' });
    const r = await ChamadosDados.paraIA(db, 'ch_1', 'tnt_a');
    assert.deepEqual(r, { id: 'ch_1' });
    assert.equal(db.chamadas.length, 1);
    const [c] = db.chamadas;
    assert.equal(c.metodo, 'dbGet');
    assert.match(c.sql, /^SELECT id, numero, cliente_id, titulo, descricao, categoria, prioridade, status, data_abertura, observacoes_garantia, dados_json FROM chamados /);
    assert.match(c.sql, /WHERE id = \? AND COALESCE\(tenant_id, \?\) = \? AND COALESCE\(deleted, 0\) = 0$/);
    assert.deepEqual(c.params, ['ch_1', 'tnt_a', 'tnt_a']);
});

test('ComentariosDados.paraIA: 40 comentarios do chamado, do mais antigo ao mais novo', async () => {
    const db = bancoFalso([]);
    await ComentariosDados.paraIA(db, 'ch_9');
    const [c] = db.chamadas;
    assert.equal(c.metodo, 'dbAll');
    assert.match(c.sql, /^SELECT autor_papel, texto, interno, created_at FROM chamado_comentarios WHERE chamado_id = \? ORDER BY created_at, id LIMIT 40$/);
    assert.deepEqual(c.params, ['ch_9']);
});

test('ClientesDados.contatoParaIA: nome, endereco e contatos pelo id', async () => {
    const db = bancoFalso({ nome: 'Ana' });
    await ClientesDados.contatoParaIA(db, 'cli_1');
    const [c] = db.chamadas;
    assert.equal(c.metodo, 'dbGet');
    assert.equal(c.sql, 'SELECT nome, fantasia, endereco, cidade, telefone, celular, email FROM clientes WHERE id = ?');
    assert.deepEqual(c.params, ['cli_1']);
});

test('ContratosDados.paraIA: contrato inteiro, so se for do tenant (sem tenant conta como o padrao)', async () => {
    const db = bancoFalso({ id: 'ct_1' });
    await ContratosDados.paraIA(db, 'ct_1', 'tnt_a');
    const [c] = db.chamadas;
    assert.equal(c.metodo, 'dbGet');
    assert.equal(c.sql, 'SELECT * FROM contratos WHERE id = ? AND COALESCE(tenant_id, ?) = ?');
    assert.deepEqual(c.params, ['ct_1', 'tnt_a', 'tnt_a']);
});

test('ContratosDados.doCliente: o portal so enxerga contrato do proprio cliente', async () => {
    const db = bancoFalso(null);
    await ContratosDados.doCliente(db, 'ct_1', 'cli_7');
    const [c] = db.chamadas;
    assert.equal(c.metodo, 'dbGet');
    assert.equal(c.sql, 'SELECT * FROM contratos WHERE id = ? AND cliente_id = ?');
    assert.deepEqual(c.params, ['ct_1', 'cli_7']);
});

test('ContratosDados.gravarResumoCliente: grava o resumo e LIMPA a aprovacao (texto novo precisa ser aprovado de novo)', async () => {
    const db = bancoFalso();
    await ContratosDados.gravarResumoCliente(db, 'ct_1', '{"pontos":[]}');
    const [c] = db.chamadas;
    assert.equal(c.metodo, 'dbRun');
    assert.equal(c.sql, 'UPDATE contratos SET resumo_cliente_json = ?, resumo_aprovado_em = NULL, resumo_aprovado_por = NULL WHERE id = ?');
    assert.deepEqual(c.params, ['{"pontos":[]}', 'ct_1']);
});

test('ContratosDados.aprovarResumoCliente: grava quando e quem aprovou, so naquele contrato', async () => {
    const db = bancoFalso();
    const quando = new Date('2026-12-30T10:00:00Z');
    await ContratosDados.aprovarResumoCliente(db, 'ct_1', quando, 'Ana');
    const [c] = db.chamadas;
    assert.equal(c.metodo, 'dbRun');
    assert.equal(c.sql, 'UPDATE contratos SET resumo_aprovado_em = ?, resumo_aprovado_por = ? WHERE id = ?');
    assert.deepEqual(c.params, [quando, 'Ana', 'ct_1']);
});

test('ia/chamados.js e ia/contratos.js: nenhum SQL fora da tabela da propria IA (ia_sugestoes)', () => {
    const TABELAS_DA_IA = new Set(['ia_sugestoes', 'ia_uso']);
    for (const rel of ['services/ia/chamados.js', 'services/ia/contratos.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        const tabelas = [...src.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_][a-z0-9_]*)/gi)].map((m) => m[1].toLowerCase());
        const alheias = tabelas.filter((t) => !TABELAS_DA_IA.has(t));
        assert.deepEqual(alheias, [], `${rel} ainda escreve SQL em tabela de outro dominio: ${alheias.join(', ')}`);
    }
});

test('ia/chamados.js e ia/contratos.js usam os servicos de dados dos dominios', () => {
    const lerSrc = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const ch = lerSrc('services/ia/chamados.js');
    assert.match(ch, /require\('\.\.\/chamados\/chamadosDados'\)/);
    assert.match(ch, /require\('\.\.\/chamados\/comentariosDados'\)/);
    assert.match(ch, /require\('\.\.\/clientes\/clientesDados'\)/);
    assert.match(ch, /ChamadosDados\.paraIA\(db, chamadoId, tenant\)/);
    const ct = lerSrc('services/ia/contratos.js');
    assert.match(ct, /require\('\.\.\/contratos\/contratosDados'\)/);
    assert.match(ct, /require\('\.\.\/clientes\/clientesDados'\)/);
    for (const fn of ['paraIA', 'doCliente', 'gravarResumoCliente', 'aprovarResumoCliente']) {
        assert.ok(ct.includes(`ContratosDados.${fn}(`), `ia/contratos.js nao chama ContratosDados.${fn}`);
    }
});
