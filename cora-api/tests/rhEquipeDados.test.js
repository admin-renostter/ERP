'use strict';
// Fase 4 (area rh, PR 4.10): o SQL da lista de equipe mora em services/rh/equipeDados.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/equipeDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso(linhas) {
    const chamadas = [];
    return {
        chamadas,
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return linhas; },
    };
}

test('equipe: so gente ativa, que nao e cliente nem excluida, da empresa pedida, ordenada pelo nome', async () => {
    const db = bancoFalso([{ id: 'u1', name: 'Ana', role: 'rh' }]);
    assert.deepEqual(await Dados.equipe(db, 't1'), [{ id: 'u1', name: 'Ana', role: 'rh' }]);
    assert.equal(db.chamadas.length, 1);
    assert.equal(db.chamadas[0].via, 'dbAll');
    assert.equal(db.chamadas[0].sql,
        'SELECT u.id, COALESCE(u.name, u.nome, u.email) AS name, u.role FROM usuarios u '
        + "WHERE COALESCE(u.ativo, 1) = 1 AND u.role <> 'cliente' AND u.excluido_em IS NULL "
        + 'AND (EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.usuario_id = u.id AND tu.tenant_id = ? AND COALESCE(tu.ativo, 1) = 1) '
        + "OR (? = 'tnt_default' AND NOT EXISTS (SELECT 1 FROM tenant_users t2 WHERE t2.usuario_id = u.id))) "
        + 'ORDER BY 2');
});

test('equipe: a empresa entra duas vezes nos parametros (vinculo e teste da empresa padrao)', async () => {
    const db = bancoFalso([]);
    await Dados.equipe(db, 'tnt_x');
    assert.deepEqual(db.chamadas[0].params, ['tnt_x', 'tnt_x']);
});

test('rota GET /equipe: o SQL saiu de routes/rh.js e a rota chama o servico de dados', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.match(src, /require\('\.\.\/services\/rh\/equipeDados'\)/);
    assert.doesNotMatch(src, /u\.role <> 'cliente'/, 'a consulta da equipe voltou para a rota');
    assert.doesNotMatch(src, /tenant_users tu WHERE tu\.usuario_id/, 'o vinculo com a empresa voltou para a rota');
    assert.ok(src.includes('const rows = await EquipeDados.equipe(db, tenantOf(req));'), 'a rota perdeu a chamada ao servico');
});

test('rota GET /equipe: so equipe interna, e devolve so id, nome e perfil', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.match(src, /router\.get\('\/equipe', soStaff, h\(async \(req, res\) => \{/);
    assert.match(src, /EquipeDados\.equipe\(db, tenantOf\(req\)\);\r?\n\s+res\.json\(\{ success: true, data: rows \}\);/);
});
