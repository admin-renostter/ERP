'use strict';
// Fase 4 (area rh, PR 4.13): o SQL da integracao do RH (site de Carreiras, n8n) e do webhook da
// Autentique mora em services/rh/integracaoDados.js; as duas rotas deixam de importar database.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/integracaoDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpo(sql), params }); return get; },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return all !== undefined ? all : []; },
    };
}

test('vagasPublicas: abertas, nao vencidas, da empresa, mais novas primeiro, ate 500', async () => {
    const db = bancoFalso({ all: [{ id: 'v1' }] });
    assert.deepEqual(await Dados.vagasPublicas(db, { tenantId: 't1' }), [{ id: 'v1' }]);
    assert.equal(db.chamadas[0].via, 'dbAll');
    assert.equal(db.chamadas[0].sql,
        "SELECT * FROM rh_vagas WHERE tenant_id = ? AND situacao = 'aberta' "
        + 'AND (expira_em IS NULL OR expira_em >= CURRENT_DATE) '
        + 'ORDER BY publicada_em DESC, created_at DESC LIMIT 500');
    assert.deepEqual(db.chamadas[0].params, ['t1']);
});

test('contratoPorId: o id vai como texto', async () => {
    const db = bancoFalso({ get: { id: '7' } });
    assert.deepEqual(await Dados.contratoPorId(db, 7), { id: '7' });
    assert.equal(db.chamadas[0].via, 'dbGet');
    assert.equal(db.chamadas[0].sql, 'SELECT * FROM rh_contratos WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['7']);
});

test('colaboradorDoContrato: so os campos que o n8n usa', async () => {
    const db = bancoFalso({ get: { id: 'c1' } });
    assert.deepEqual(await Dados.colaboradorDoContrato(db, 'c1'), { id: 'c1' });
    assert.equal(db.chamadas[0].sql, 'SELECT id, nome, email, cargo, area, admissao, gestor_id, situacao FROM rh_colaboradores WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['c1']);
});

test('gestorDoColaborador: nome (name ou nome) e e-mail do usuario', async () => {
    const db = bancoFalso({ get: { nome: 'Ana' } });
    assert.deepEqual(await Dados.gestorDoColaborador(db, 'u1'), { nome: 'Ana' });
    assert.equal(db.chamadas[0].sql, 'SELECT COALESCE(name, nome) AS nome, email FROM usuarios WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['u1']);
});

test('candidaturaPorChave: pela chave de idempotencia', async () => {
    const db = bancoFalso({ get: { id: 'k1', curriculo_arquivo_id: null } });
    assert.deepEqual(await Dados.candidaturaPorChave(db, 'chave-1'), { id: 'k1', curriculo_arquivo_id: null });
    assert.equal(db.chamadas[0].sql, 'SELECT id, curriculo_arquivo_id FROM rh_candidaturas WHERE idempotency_key = ?');
    assert.deepEqual(db.chamadas[0].params, ['chave-1']);
});

test('vagaDaEmpresa: id e empresa, nessa ordem; id ausente vira texto vazio', async () => {
    const db = bancoFalso({ get: { id: 'v1' } });
    assert.deepEqual(await Dados.vagaDaEmpresa(db, { id: 'v1', tenantId: 't1' }), { id: 'v1' });
    assert.equal(db.chamadas[0].sql, 'SELECT * FROM rh_vagas WHERE id = ? AND tenant_id = ?');
    assert.deepEqual(db.chamadas[0].params, ['v1', 't1']);
    await Dados.vagaDaEmpresa(db, { id: undefined, tenantId: 't1' });
    assert.deepEqual(db.chamadas[1].params, ['', 't1']);
    await Dados.vagaDaEmpresa(db, { id: 12, tenantId: 't1' });
    assert.deepEqual(db.chamadas[2].params, ['12', 't1']);
});

test('vagaVencida: so acha se tem prazo e ele passou', async () => {
    const db = bancoFalso({ get: { x: 1 } });
    assert.deepEqual(await Dados.vagaVencida(db, 'v1'), { x: 1 });
    assert.equal(db.chamadas[0].sql, 'SELECT 1 AS x FROM rh_vagas WHERE id = ? AND expira_em IS NOT NULL AND expira_em < CURRENT_DATE');
    assert.deepEqual(db.chamadas[0].params, ['v1']);
});

test('vagaPorOrigemRef: empresa e referencia, nessa ordem', async () => {
    const db = bancoFalso({ get: { id: 'v9' } });
    assert.deepEqual(await Dados.vagaPorOrigemRef(db, { tenantId: 't1', ref: 'site-123' }), { id: 'v9' });
    assert.equal(db.chamadas[0].sql, 'SELECT id FROM rh_vagas WHERE tenant_id = ? AND origem_ref = ?');
    assert.deepEqual(db.chamadas[0].params, ['t1', 'site-123']);
});

test('contratoPorAutentiqueId: pelo id do documento na Autentique', async () => {
    const db = bancoFalso({ get: { id: 'ct1' } });
    assert.deepEqual(await Dados.contratoPorAutentiqueId(db, 'doc-1'), { id: 'ct1' });
    assert.equal(db.chamadas[0].sql, 'SELECT * FROM rh_contratos WHERE autentique_id = ?');
    assert.deepEqual(db.chamadas[0].params, ['doc-1']);
});

const src = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('routes/rh-integracao.js: sem SQL, sem database.js, banco vem do provedor', () => {
    const s = src('routes/rh-integracao.js');
    assert.ok(!/require\('\.\.\/database'\)/.test(s), 'ainda importa database.js');
    assert.ok(s.includes("const db = require('../db/provedor');"), 'banco do provedor');
    assert.ok(!/\b(dbGet|dbAll|dbRun)\b/.test(s), 'ainda chama o banco direto');
    assert.ok(!/\b(SELECT|INSERT|UPDATE|DELETE)\b\s/.test(s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')), 'ainda tem SQL na rota');
    assert.ok(s.includes("const IntegDados = require('../services/rh/integracaoDados');"));
    for (const chamada of [
        'IntegDados.vagasPublicas(db, { tenantId: TENANT })',
        'IntegDados.contratoPorId(db, id)',
        'IntegDados.colaboradorDoContrato(db, c.colaborador_id)',
        'IntegDados.gestorDoColaborador(db, col.gestor_id)',
        'IntegDados.candidaturaPorChave(db, chave)',
        'IntegDados.vagaDaEmpresa(db, { id: dados.vaga_id, tenantId: TENANT })',
        'IntegDados.vagaVencida(db, vaga.id)',
        'IntegDados.vagaPorOrigemRef(db, { tenantId: TENANT, ref })',
    ]) assert.ok(s.includes(chamada), 'rota perdeu a chamada: ' + chamada);
});

test('routes/rh-integracao.js: regras do fluxo continuam na rota', () => {
    const s = src('routes/rh-integracao.js');
    assert.match(s, /if \(vencida\) vaga\.situacao = 'vencida';/);
    assert.match(s, /if \(!vaga\) throw new RhError\('RH_VAGA_NAO_ENCONTRADA', 404,/);
    assert.match(s, /if \(!c\) throw new RhError\('RH_CONTRATO_NAO_ENCONTRADO', 404,/);
    assert.match(s, /const gestor = col && col\.gestor_id \? await IntegDados\.gestorDoColaborador\(db, col\.gestor_id\) : null;/);
    assert.match(s, /if \(existe\) \{/);
    // a integracao age sempre na empresa padrao
    assert.ok(s.includes("const TENANT = 'tnt_default';"), 'empresa fixa da integracao');
    assert.match(s, /if \(req\.file && !r\.curriculo_arquivo_id\) throw new RhError\('RH_EM_PROCESSAMENTO', 409,/);
});

test('routes/rh-autentique-webhook.js: sem SQL, sem database.js, banco vem do provedor', () => {
    const s = src('routes/rh-autentique-webhook.js');
    assert.ok(!/require\('\.\.\/database'\)/.test(s), 'ainda importa database.js');
    assert.ok(s.includes("const db = require('../db/provedor');"), 'banco do provedor');
    assert.ok(!/db\.dbGet\(/.test(s), 'ainda consulta direto');
    assert.ok(!/\bSELECT\b\s/.test(s.replace(/\/\*[\s\S]*?\*\//g, '')), 'ainda tem SQL na rota');
    assert.ok(s.includes("const IntegDados = require('../services/rh/integracaoDados');"));
    assert.ok(s.includes('contrato = await IntegDados.contratoPorAutentiqueId(db, id);'));
    // o webhook continua seguindo para o fluxo antigo quando o documento nao e do RH
    assert.match(s, /return next\(\); \/\/ n.o . do RH/);
});
