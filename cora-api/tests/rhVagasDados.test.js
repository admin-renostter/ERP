'use strict';
// Fase 4 (area rh, PR 4.3): o SQL das vagas mora em services/rh/vagasDados.js. Banco falso que guarda SQL e parametros.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/vagasDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all, run } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpo(sql), params }); return typeof get === 'function' ? get(sql, params) : get; },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return typeof all === 'function' ? all(sql, params) : (all || []); },
        dbRun: async (sql, params) => { chamadas.push({ via: 'dbRun', sql: limpo(sql), params }); return typeof run === 'function' ? run(sql, params) : (run !== undefined ? run : { changes: 1 }); },
    };
}

test('buscarVaga: pelo id e pela empresa, com o nome do gestor', async () => {
    const db = bancoFalso({ get: { id: 'v1' } });
    assert.deepEqual(await Dados.buscarVaga(db, { id: 'v1', tenantId: 't1' }), { id: 'v1' });
    const c = db.chamadas[0];
    assert.equal(c.via, 'dbGet');
    assert.match(c.sql, /^SELECT v\.\*, COALESCE\(g\.name, g\.nome\) AS gestor_nome FROM rh_vagas v LEFT JOIN usuarios g ON g\.id = v\.gestor_id WHERE v\.id = \? AND v\.tenant_id = \?$/);
    assert.deepEqual(c.params, ['v1', 't1']);
});

test('listarVagas: sempre filtra a empresa; gestor e situacao so quando informados, nessa ordem', async () => {
    let db = bancoFalso();
    await Dados.listarVagas(db, { tenantId: 't1', gestorId: null, situacao: null });
    assert.match(db.chamadas[0].sql, /WHERE v\.tenant_id = \? ORDER BY v\.created_at DESC LIMIT 500$/);
    assert.deepEqual(db.chamadas[0].params, ['t1']);

    db = bancoFalso();
    await Dados.listarVagas(db, { tenantId: 't1', gestorId: 'g1', situacao: 'aberta' });
    assert.match(db.chamadas[0].sql, /WHERE v\.tenant_id = \? AND v\.gestor_id = \? AND v\.situacao = \? ORDER BY/);
    assert.deepEqual(db.chamadas[0].params, ['t1', 'g1', 'aberta']);

    db = bancoFalso();
    await Dados.listarVagas(db, { tenantId: 't1', gestorId: null, situacao: 'aberta' });
    assert.match(db.chamadas[0].sql, /WHERE v\.tenant_id = \? AND v\.situacao = \? ORDER BY/);
    assert.deepEqual(db.chamadas[0].params, ['t1', 'aberta']);
});

test('contagensPorVaga: sem ids nao consulta; com ids soma por vaga e etapa como numero', async () => {
    let db = bancoFalso();
    assert.deepEqual(await Dados.contagensPorVaga(db, []), {});
    assert.equal(db.chamadas.length, 0);

    db = bancoFalso({ all: [{ vaga_id: 'v1', etapa: 'recebido', n: '3' }, { vaga_id: 'v1', etapa: 'entrevista', n: 1 }, { vaga_id: 'v2', etapa: 'recebido', n: '2' }] });
    const r = await Dados.contagensPorVaga(db, ['v1', 'v2']);
    assert.deepEqual(r, { v1: { recebido: 3, entrevista: 1 }, v2: { recebido: 2 } });
    assert.match(db.chamadas[0].sql, /WHERE vaga_id IN \(\?,\?\) GROUP BY vaga_id, etapa$/);
    assert.deepEqual(db.chamadas[0].params, ['v1', 'v2']);
});

test('usuarioDaEmpresa: repete a empresa nos dois lugares da regra (vinculo ativo ou tenant padrao sem vinculo)', async () => {
    const db = bancoFalso({ get: { id: 'u1' } });
    assert.deepEqual(await Dados.usuarioDaEmpresa(db, 'u1', 't9'), { id: 'u1' });
    const c = db.chamadas[0];
    assert.match(c.sql, /^SELECT u\.id FROM usuarios u WHERE u\.id = \? AND \(EXISTS \(SELECT 1 FROM tenant_users tu WHERE tu\.usuario_id = u\.id AND tu\.tenant_id = \? AND COALESCE\(tu\.ativo, 1\) = 1\) OR \(\? = 'tnt_default' AND NOT EXISTS/);
    assert.deepEqual(c.params, ['u1', 't9', 't9']);
});

test('inserirVaga: rascunho, colunas na ordem dos campos e valores na mesma ordem', async () => {
    const db = bancoFalso();
    await Dados.inserirVaga(db, { id: 'vag_1', tenantId: 't1', criadaPor: 'u1', campos: { titulo: 'Tecnico', area: 'Operacao', origem_ref: 'site-9' } });
    const c = db.chamadas[0];
    assert.equal(c.via, 'dbRun');
    assert.equal(c.sql, "INSERT INTO rh_vagas (id, tenant_id, criada_por, situacao, titulo, area, origem_ref) VALUES (?, ?, ?, 'rascunho', ?, ?, ?)");
    assert.deepEqual(c.params, ['vag_1', 't1', 'u1', 'Tecnico', 'Operacao', 'site-9']);
});

test('atualizarVaga: grava so os campos enviados, na empresa certa; sem campos nao toca no banco', async () => {
    let db = bancoFalso();
    assert.equal(await Dados.atualizarVaga(db, { id: 'v1', tenantId: 't1', campos: {} }), null);
    assert.equal(db.chamadas.length, 0);

    db = bancoFalso();
    await Dados.atualizarVaga(db, { id: 'v1', tenantId: 't1', campos: { titulo: 'Novo', area: 'RH' } });
    assert.equal(db.chamadas[0].sql, 'UPDATE rh_vagas SET titulo = ?, area = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ?');
    assert.deepEqual(db.chamadas[0].params, ['Novo', 'RH', 'v1', 't1']);
});

test('mudarSituacao: so muda se a vaga ainda esta na situacao lida; devolve o resultado do banco', async () => {
    const db = bancoFalso({ run: { changes: 0 } });
    const r = await Dados.mudarSituacao(db, { id: 'v1', tenantId: 't1', de: 'rascunho', para: 'em_aprovacao', campos: { enviada_em: 'agora' } });
    assert.deepEqual(r, { changes: 0 });
    const c = db.chamadas[0];
    assert.equal(c.sql, 'UPDATE rh_vagas SET situacao = ?, enviada_em = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ? AND situacao = ?');
    assert.deepEqual(c.params, ['em_aprovacao', 'agora', 'v1', 't1', 'rascunho']);

    const db2 = bancoFalso();
    await Dados.mudarSituacao(db2, { id: 'v1', tenantId: 't1', de: 'aberta', para: 'encerrada', campos: {} });
    assert.equal(db2.chamadas[0].sql, 'UPDATE rh_vagas SET situacao = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ? AND situacao = ?');
    assert.deepEqual(db2.chamadas[0].params, ['encerrada', 'v1', 't1', 'aberta']);
});

test('duplicarVaga: copia so os campos da lista, como rascunho novo e da empresa de quem duplica', async () => {
    const db = bancoFalso();
    const origem = { id: 'orig', situacao: 'aberta', origem_ref: 'site-1', created_at: 'x' };
    for (const k of Dados.CAMPOS_DUPLICADOS) origem[k] = 'v_' + k;
    await Dados.duplicarVaga(db, { novoId: 'vag_2', tenantId: 't1', criadaPor: 'u1', origem });
    const c = db.chamadas[0];
    assert.equal(c.sql, `INSERT INTO rh_vagas (id, tenant_id, criada_por, situacao, ${Dados.CAMPOS_DUPLICADOS.join(', ')}) VALUES (?, ?, ?, 'rascunho', ${Dados.CAMPOS_DUPLICADOS.map(() => '?').join(', ')})`);
    assert.deepEqual(c.params, ['vag_2', 't1', 'u1', ...Dados.CAMPOS_DUPLICADOS.map((k) => 'v_' + k)]);
    assert.ok(!Dados.CAMPOS_DUPLICADOS.includes('origem_ref') && !Dados.CAMPOS_DUPLICADOS.includes('situacao'), 'nao copia a origem do site nem a situacao');
});

test('excluirVaga sem candidaturas: so apaga a vaga', async () => {
    const db = bancoFalso({ all: [] });
    const r = await Dados.excluirVaga(db, { id: 'v1', tenantId: 't1' });
    assert.deepEqual(r, { candidaturas: [], arquivos: [] });
    assert.deepEqual(db.chamadas.map((c) => c.via), ['dbAll', 'dbRun']);
    assert.match(db.chamadas[0].sql, /^SELECT id FROM rh_candidaturas WHERE vaga_id = \? AND tenant_id = \?$/);
    assert.deepEqual(db.chamadas[0].params, ['v1', 't1']);
    assert.equal(db.chamadas[1].sql, 'DELETE FROM rh_vagas WHERE id = ? AND tenant_id = ?');
    assert.deepEqual(db.chamadas[1].params, ['v1', 't1']);
});

test('excluirVaga com candidaturas: apaga os registros de arquivo dos curriculos antes da vaga e devolve o que o disco precisa limpar', async () => {
    const db = bancoFalso({
        all: (sql) => (/FROM rh_candidaturas/.test(sql) ? [{ id: 'c1' }, { id: 'c2' }] : [{ id: 'a1', caminho: '/x/a1.pdf' }]),
    });
    const r = await Dados.excluirVaga(db, { id: 'v1', tenantId: 't1' });
    assert.deepEqual(r, { candidaturas: ['c1', 'c2'], arquivos: [{ id: 'a1', caminho: '/x/a1.pdf' }] });
    assert.deepEqual(db.chamadas.map((c) => c.via), ['dbAll', 'dbAll', 'dbRun', 'dbRun']);
    assert.match(db.chamadas[1].sql, /^SELECT id, caminho FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id IN \(\?,\?\)$/);
    assert.deepEqual(db.chamadas[1].params, ['c1', 'c2']);
    assert.match(db.chamadas[2].sql, /^DELETE FROM rh_arquivos WHERE dono_tipo = 'candidatura' AND dono_id IN \(\?,\?\)$/);
    assert.deepEqual(db.chamadas[2].params, ['c1', 'c2']);
    assert.equal(db.chamadas[3].sql, 'DELETE FROM rh_vagas WHERE id = ? AND tenant_id = ?');
});

test('routes/rh.js nao importa database.js nem escreve SQL de rh_vagas: usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.ok(!/require\((['"])\.\.\/database\1\)/.test(src), 'rh.js ainda importa database.js');
    assert.ok(/require\((['"])\.\.\/db\/provedor\1\)/.test(src), 'rh.js deve pedir o banco ao provedor');
    assert.ok(!/(INSERT INTO|UPDATE|DELETE FROM)\s+rh_vagas\b/i.test(src), 'rh.js ainda grava em rh_vagas');
    for (const fn of ['buscarVaga', 'listarVagas', 'contagensPorVaga', 'usuarioDaEmpresa', 'inserirVaga', 'atualizarVaga', 'mudarSituacao', 'duplicarVaga', 'excluirVaga']) {
        assert.ok(new RegExp(`VagasDados\\.${fn}\\(`).test(src), `rh.js nao chama VagasDados.${fn}`);
    }
});
