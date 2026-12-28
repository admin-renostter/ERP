'use strict';
// Fase 4 (area rh, PR 4.8): o SQL dos contratos mora em services/rh/contratosDados.js. Banco falso que guarda SQL e parametros.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/rh/contratosDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbGet: async (sql, params) => { chamadas.push({ via: 'dbGet', sql: limpo(sql), params }); return get; },
        dbAll: async (sql, params) => { chamadas.push({ via: 'dbAll', sql: limpo(sql), params }); return all !== undefined ? all : []; },
        dbRun: async (sql, params) => { chamadas.push({ via: 'dbRun', sql: limpo(sql), params }); return { changes: 1 }; },
    };
}
const COLUNAS = 'id, colaborador_id, candidatura_id, template_slug, tipo, situacao, pdf_arquivo_id, assinado_arquivo_id, autentique_link, '
    + 'enviado_em, assinado_em, aprovado_por, ultimo_lembrete_em, erro, created_at, updated_at, origem_id, aditivo_numero, texto_editado_em, '
    + 'CASE WHEN html_personalizado IS NULL THEN 0 ELSE 1 END AS personalizado';

test('COLS_CONTRATO: colunas publicas; o HTML do texto personalizado nunca sai, so o indicador 0 ou 1', () => {
    assert.equal(limpo(Dados.COLS_CONTRATO), COLUNAS);
    assert.doesNotMatch(Dados.COLS_CONTRATO.replace(/html_personalizado IS NULL/, ''), /html_personalizado/);
    assert.doesNotMatch(Dados.COLS_CONTRATO, /\bSELECT\b|\*/);
});

test('buscarContrato: linha inteira, so se for da empresa', async () => {
    const db = bancoFalso({ get: { id: 'k1' } });
    assert.deepEqual(await Dados.buscarContrato(db, { id: 'k1', tenantId: 't1' }), { id: 'k1' });
    assert.equal(db.chamadas[0].via, 'dbGet');
    assert.equal(db.chamadas[0].sql, 'SELECT * FROM rh_contratos WHERE id = ? AND tenant_id = ?');
    assert.deepEqual(db.chamadas[0].params, ['k1', 't1']);
});

test('contratoPublico: so as colunas publicas, pelo id', async () => {
    const db = bancoFalso({ get: { id: 'k1' } });
    assert.deepEqual(await Dados.contratoPublico(db, 'k1'), { id: 'k1' });
    assert.equal(db.chamadas[0].sql, `SELECT ${COLUNAS} FROM rh_contratos WHERE id = ?`);
    assert.deepEqual(db.chamadas[0].params, ['k1']);
});

test('contratosDoColaborador: do colaborador, mais novos primeiro, com quem editou o texto', async () => {
    const db = bancoFalso({ all: [{ id: 'k2' }, { id: 'k1' }] });
    assert.deepEqual(await Dados.contratosDoColaborador(db, 'c1'), [{ id: 'k2' }, { id: 'k1' }]);
    assert.equal(db.chamadas[0].via, 'dbAll');
    assert.equal(db.chamadas[0].sql, `SELECT ${COLUNAS}, texto_editado_por FROM rh_contratos WHERE colaborador_id = ? ORDER BY created_at DESC`);
    assert.deepEqual(db.chamadas[0].params, ['c1']);
});

test('nomeDoUsuario e aprovador: nome vem de name ou nome; o aprovador traz tambem id e e-mail', async () => {
    let db = bancoFalso({ get: { nome: 'Ana' } });
    assert.deepEqual(await Dados.nomeDoUsuario(db, 'u1'), { nome: 'Ana' });
    assert.equal(db.chamadas[0].sql, 'SELECT COALESCE(name, nome) AS nome FROM usuarios WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['u1']);

    db = bancoFalso({ get: { id: 'u1' } });
    assert.deepEqual(await Dados.aprovador(db, 'u1'), { id: 'u1' });
    assert.equal(db.chamadas[0].sql, 'SELECT id, COALESCE(name, nome) AS nome, email FROM usuarios WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['u1']);
});

test('contratoAbertoDoColaborador: so rascunho, aguardando aprovacao, enviando e enviado; assinado ou cancelado nao conta', async () => {
    const db = bancoFalso({ get: { id: 'k1' } });
    assert.deepEqual(await Dados.contratoAbertoDoColaborador(db, 'c1'), { id: 'k1' });
    assert.equal(db.chamadas[0].sql,
        "SELECT id FROM rh_contratos WHERE colaborador_id = ? AND situacao IN ('rascunho', 'aguardando_aprovacao', 'enviando', 'enviado')");
    assert.doesNotMatch(db.chamadas[0].sql, /assinado|cancelado|recusado/);
    assert.deepEqual(db.chamadas[0].params, ['c1']);
});

test('dispensarPendencias: zera so a lista do colaborador pedido', async () => {
    const db = bancoFalso();
    await Dados.dispensarPendencias(db, 'c1');
    assert.equal(db.chamadas[0].via, 'dbRun');
    assert.equal(db.chamadas[0].sql, 'UPDATE rh_colaboradores SET contrato_pendencias = NULL WHERE id = ?');
    assert.deepEqual(db.chamadas[0].params, ['c1']);
});

test('rotas de contrato: o SQL saiu de routes/rh.js e cada rota chama o servico de dados', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    assert.match(src, /require\('\.\.\/services\/rh\/contratosDados'\)/);
    assert.doesNotMatch(src, /COLS_CONTRATO/, 'a lista de colunas voltou para a rota');
    assert.doesNotMatch(src, /FROM rh_contratos/, 'SELECT de contratos voltou para a rota');
    assert.doesNotMatch(src, /COALESCE\(name, nome\) AS nome/, 'SELECT de usuario voltou para a rota');
    assert.doesNotMatch(src, /SET contrato_pendencias = NULL/, 'UPDATE das pendencias voltou para a rota');
    const conta = (trecho) => src.split(trecho).length - 1;
    assert.equal(conta('ContrDados.contratoPublico(db, '), 7, 'a tela deve ler o contrato pelas colunas publicas em 7 respostas');
    assert.equal(conta('ContrDados.aprovador(db, req.auditInfo.userId)'), 2, 'enviar e reenviar buscam o aprovador');
    for (const chamada of [
        'ContrDados.buscarContrato(db, { id, tenantId: tenantOf(req) })',
        'ContrDados.contratosDoColaborador(db, c.id)',
        'ContrDados.nomeDoUsuario(db, ctr.texto_editado_por)',
        'ContrDados.contratoAbertoDoColaborador(db, c.id)',
        'ContrDados.dispensarPendencias(db, c.id)',
        'ContrDados.contratoPublico(db, r.contrato.id)',
        'ContrDados.contratoPublico(db, atual.id)',
    ]) assert.ok(src.includes(chamada), 'rota perdeu a chamada: ' + chamada);
});

test('rotas de contrato: as regras continuam na rota (so staff, so em admissao, so um contrato aberto, auditoria)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'rh.js'), 'utf8');
    for (const rota of [
        "router.get('/colaboradores/:id/contrato', soStaff,",
        "router.get('/contratos/:id/texto', soStaff,",
        "router.put('/contratos/:id/texto', soStaff,",
        "router.delete('/contratos/:id/texto', soStaff,",
        "router.post('/colaboradores/:id/aditivo', soStaff,",
        "router.delete('/colaboradores/:id/contrato/pendencias', soStaff,",
        "router.post('/colaboradores/:id/contrato', soStaff,",
        "router.post('/contratos/:id/gerar', soStaff,",
        "router.post('/contratos/:id/enviar', soStaff,",
        "router.post('/contratos/:id/reenviar', soStaff,",
        "router.post('/contratos/:id/verificar', soStaff,",
        "router.post('/contratos/:id/cancelar', soStaff,",
    ]) assert.ok(src.includes(rota), 'rota sem soStaff ou ausente: ' + rota);
    assert.match(src, /if \(c\.situacao !== 'em_admissao'\) throw new RhError\('RH_TRANSICAO_INVALIDA', 409,/);
    assert.match(src, /if \(aberto\) throw new RhError\('RH_CONTRATO_EXISTENTE', 409,/);
    // o contrato so e carregado se o colaborador dele tambem for visivel para quem pede
    assert.match(src, /await carregarColaborador\(req, c\.colaborador_id\);\s+return c;/);
    assert.match(src, /await auditar\(req, 'RH_CONTRATO_ENVIADO', 'rh_contratos', ctr\.id, \{ colaborador: ctr\.colaborador_id, signatarios: r\.signatarios\.length \}\);/);
    assert.match(src, /await auditar\(req, 'RH_CONTRATO_ENVIADO', 'rh_contratos', ctr\.id, \{ colaborador: ctr\.colaborador_id, signatarios: r\.signatarios\.length, reenvio: true \}\);/);
    assert.match(src, /await auditar\(req, 'RH_CONTRATO_GERADO', 'rh_contratos', ctr\.id,/);
    assert.match(src, /if \(lista\.length\) await auditar\(req, 'RH_CONTRATO_PENDENCIAS_DISPENSADAS',/);
});
