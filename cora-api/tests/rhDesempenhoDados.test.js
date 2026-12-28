'use strict';
// Fase 4 (area rh, PR 4.6): o SQL do desempenho mora em services/rh/desempenhoDados.js. Banco falso que guarda SQL e parametros.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/desempenhoDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ all } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return all !== undefined ? all : []; },
    };
}

test('chamadosDoTecnico: so os do tecnico, sem excluidos, da empresa, nos ids pedidos, mais recentes primeiro', async () => {
    const db = bancoFalso({ all: [{ id: 'h1' }] });
    assert.deepEqual(await Dados.chamadosDoTecnico(db, { usuarioId: 'u1', tenantId: 't1', ids: ['h1', 'h2', 'h3'] }), [{ id: 'h1' }]);
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].via, 'dbAll');
    assert.equal(db.chamadas[0].sql,
        "SELECT c.id, c.numero, c.titulo, c.status, c.prioridade, c.data_abertura, c.data_conclusao, cl.nome AS cliente "
        + 'FROM chamados c LEFT JOIN clientes cl ON cl.id = c.cliente_id '
        + "WHERE c.tecnico_id = ? AND COALESCE(c.deleted, 0) = 0 AND COALESCE(c.tenant_id, 'tnt_default') = ? "
        + 'AND c.id IN (?,?,?) ORDER BY c.data_abertura DESC');
    // ordem dos parametros: tecnico, empresa e depois os ids
    assert.deepEqual(db.chamadas[0].params, ['u1', 't1', 'h1', 'h2', 'h3']);
});

test('chamadosDoTecnico: um id gera um unico marcador', async () => {
    const db = bancoFalso();
    await Dados.chamadosDoTecnico(db, { usuarioId: 'u1', tenantId: 't1', ids: ['h1'] });
    assert.match(db.chamadas[0].sql, /AND c\.id IN \(\?\) ORDER BY/);
    assert.deepEqual(db.chamadas[0].params, ['u1', 't1', 'h1']);
});

test('colaboradoresDaEquipe: da empresa, com usuario ligado, so ativo, afastado ou ferias, por nome', async () => {
    const db = bancoFalso({ all: [{ id: 'c1' }, { id: 'c2' }] });
    assert.deepEqual(await Dados.colaboradoresDaEquipe(db, 't1'), [{ id: 'c1' }, { id: 'c2' }]);
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].sql,
        'SELECT id, nome, cargo, usuario_id FROM rh_colaboradores '
        + "WHERE tenant_id = ? AND usuario_id IS NOT NULL AND situacao IN ('ativo', 'afastado', 'ferias') ORDER BY nome");
    assert.deepEqual(db.chamadas[0].params, ['t1']);
});

test('rotas de desempenho: o SQL saiu de routes/rh.js e a rota chama o servico de dados', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.doesNotMatch(src, /FROM chamados c LEFT JOIN clientes cl/, 'SELECT de chamados voltou para a rota');
    assert.doesNotMatch(src, /SELECT id, nome, cargo, usuario_id FROM rh_colaboradores/, 'SELECT da equipe voltou para a rota');
    assert.match(src, /require\('\.\.\/services\/rh\/desempenhoDados'\)/);
    assert.match(src, /DesempDados\.chamadosDoTecnico\(db, \{ usuarioId: c\.usuario_id, tenantId: tenantOf\(req\), ids \}\)/);
    assert.match(src, /DesempDados\.colaboradoresDaEquipe\(db, tenantOf\(req\)\)/);
    // os dois usos continuam no lugar certo: detalhe so para quem tem usuario e ids; equipe so para staff
    assert.match(src, /if \(!c\.usuario_id \|\| !ids\.length\) return res\.json\(\{ success: true, data: \[\] \}\);/);
    assert.match(src, /router\.get\('\/desempenho\/equipe', soStaff,/);
    // o detalhe nunca monta um IN com mais de 500 marcadores
    assert.match(src, /\.map\(\(x\) => x\.trim\(\)\)\.filter\(Boolean\)\.slice\(0, 500\);/);
});
