'use strict';
// Fase 4 (contract-templates, PR 4.12): o SQL dos contratos gerados mora em services/contratosGeradosDados.js.
// O banco falso separa as variantes por empresa (dbGetTenant etc.) do dbRun puro, porque a diferenca importa.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Dados = require('../services/contratosGeradosDados');

const limpo = (s) => s.replace(/\s+/g, ' ').trim();
function bancoFalso({ get, all } = {}) {
    const chamadas = [];
    const reg = (via, ret) => async (sql, params) => { chamadas.push({ via, sql: limpo(sql), params }); return ret; };
    return {
        chamadas,
        dbGetTenant: reg('dbGetTenant', get),
        dbAllTenant: reg('dbAllTenant', all !== undefined ? all : []),
        dbRunTenant: reg('dbRunTenant', { changes: 1 }),
        dbRun: reg('dbRun', { changes: 1 }),
    };
}

test('clienteDaEmpresa e contratoDaEmpresa: por empresa, pela chave', async () => {
    const db = bancoFalso({ get: { id: 'x' } });
    await Dados.clienteDaEmpresa(db, 'c1');
    await Dados.contratoDaEmpresa(db, 'k1');
    assert.deepEqual(db.chamadas.map((c) => c.via), ['dbGetTenant', 'dbGetTenant']);
    assert.deepEqual(db.chamadas.map((c) => c.sql), ['SELECT * FROM clientes WHERE id = ?', 'SELECT * FROM contratos WHERE id = ?']);
    assert.deepEqual(db.chamadas.map((c) => c.params), [['c1'], ['k1']]);
});

test('inserirGerado: por empresa, nasce pendente e os valores entram na ordem das colunas', async () => {
    const db = bancoFalso();
    await Dados.inserirGerado(db, {
        id: 'cgen-1', templateId: 't1', contratoId: null, clienteId: 'c1', nomeDocumento: 'Modelo - Ana',
        html: '<p>oi</p>', signersJson: '[]', criadoPor: 'u1',
    });
    assert.equal(db.chamadas[0].via, 'dbRunTenant');
    assert.equal(db.chamadas[0].sql,
        'INSERT INTO contratos_gerados (id, template_id, contrato_id, cliente_id, nome_documento, status, html_renderizado, signers_json, created_by) '
        + "VALUES (?, ?, ?, ?, ?, 'pendente', ?, ?, ?)");
    assert.deepEqual(db.chamadas[0].params, ['cgen-1', 't1', null, 'c1', 'Modelo - Ana', '<p>oi</p>', '[]', 'u1']);
});

test('marcarEnviadoNaGeracao e marcarErroNaGeracao: dbRun puro, pela chave do documento', async () => {
    const db = bancoFalso();
    await Dados.marcarEnviadoNaGeracao(db, { id: 'cgen-1', autentiqueId: 'a1', shortUrl: 'http://s/1' });
    await Dados.marcarErroNaGeracao(db, { id: 'cgen-1', erro: 'falhou' });
    assert.deepEqual(db.chamadas.map((c) => c.via), ['dbRun', 'dbRun']);
    assert.equal(db.chamadas[0].sql,
        "UPDATE contratos_gerados SET autentique_document_id = ?, autentique_short_url = ?, status = 'enviado', data_envio = datetime('now') WHERE id = ?");
    assert.deepEqual(db.chamadas[0].params, ['a1', 'http://s/1', 'cgen-1']);
    assert.equal(db.chamadas[1].sql, "UPDATE contratos_gerados SET status = 'erro', erro = ? WHERE id = ?");
    assert.deepEqual(db.chamadas[1].params, ['falhou', 'cgen-1']);
});

test('geradoPorId e contatoDoCliente: por empresa, pela chave', async () => {
    const db = bancoFalso({ get: { id: 'x' } });
    await Dados.geradoPorId(db, 'cgen-1');
    await Dados.contatoDoCliente(db, 'c1');
    assert.deepEqual(db.chamadas.map((c) => c.via), ['dbGetTenant', 'dbGetTenant']);
    assert.deepEqual(db.chamadas.map((c) => c.sql), [
        'SELECT * FROM contratos_gerados WHERE id = ?',
        'SELECT email, nome FROM clientes WHERE id = ?',
    ]);
    assert.deepEqual(db.chamadas.map((c) => c.params), [['cgen-1'], ['c1']]);
});

const JUNCOES = 'SELECT cg.*, c.nome as cliente_nome, ct.nome as template_nome, ct.slug as template_slug FROM contratos_gerados cg '
    + 'LEFT JOIN clientes c ON c.id = cg.cliente_id LEFT JOIN contract_templates ct ON ct.id = cg.template_id';

test('listarGerados sem filtro: por empresa, mais novos primeiro e so o limite nos parametros', async () => {
    const db = bancoFalso({ all: [{ id: 'cgen-1' }] });
    assert.deepEqual(await Dados.listarGerados(db, { limite: 50 }), [{ id: 'cgen-1' }]);
    assert.equal(db.chamadas[0].via, 'dbAllTenant');
    assert.equal(db.chamadas[0].sql, `${JUNCOES} ORDER BY cg.created_at DESC LIMIT ?`);
    assert.deepEqual(db.chamadas[0].params, [50]);
});

test('listarGerados com filtros: status, cliente e modelo, nessa ordem, e o limite por ultimo', async () => {
    let db = bancoFalso();
    await Dados.listarGerados(db, { status: 'pendente', clienteId: 'c1', templateId: 't1', limite: 10 });
    assert.equal(db.chamadas[0].sql,
        `${JUNCOES} WHERE cg.status = ? AND cg.cliente_id = ? AND cg.template_id = ? ORDER BY cg.created_at DESC LIMIT ?`);
    assert.deepEqual(db.chamadas[0].params, ['pendente', 'c1', 't1', 10]);

    db = bancoFalso();
    await Dados.listarGerados(db, { clienteId: 'c1', limite: 5 });
    assert.equal(db.chamadas[0].sql, `${JUNCOES} WHERE cg.cliente_id = ? ORDER BY cg.created_at DESC LIMIT ?`);
    assert.deepEqual(db.chamadas[0].params, ['c1', 5]);

    db = bancoFalso();
    await Dados.listarGerados(db, { templateId: 't1', limite: 5 });
    assert.equal(db.chamadas[0].sql, `${JUNCOES} WHERE cg.template_id = ? ORDER BY cg.created_at DESC LIMIT ?`);
    assert.deepEqual(db.chamadas[0].params, ['t1', 5]);
});

test('detalheDoGerado: por empresa, com nomes do cliente e do modelo', async () => {
    const db = bancoFalso({ get: { id: 'cgen-1' } });
    assert.deepEqual(await Dados.detalheDoGerado(db, 'cgen-1'), { id: 'cgen-1' });
    assert.equal(db.chamadas[0].via, 'dbGetTenant');
    assert.equal(db.chamadas[0].sql, `${JUNCOES} WHERE cg.id = ?`);
    assert.deepEqual(db.chamadas[0].params, ['cgen-1']);
});

test('marcarEnviado, marcarErro e atualizarStatus: dbRun puro, com updated_at e a chave por ultimo', async () => {
    const db = bancoFalso();
    await Dados.marcarEnviado(db, { id: 'cgen-1', autentiqueId: 'a1', shortUrl: 'http://s/1', signersJson: '[{"email":"a@b.c"}]' });
    await Dados.marcarErro(db, { id: 'cgen-1', erro: 'falhou' });
    await Dados.atualizarStatus(db, { id: 'cgen-1', status: 'assinado' });
    assert.deepEqual(db.chamadas.map((c) => c.via), ['dbRun', 'dbRun', 'dbRun']);
    assert.equal(db.chamadas[0].sql,
        "UPDATE contratos_gerados SET autentique_document_id = ?, autentique_short_url = ?, status = 'enviado', "
        + "data_envio = datetime('now'), signers_json = ?, updated_at = datetime('now') WHERE id = ?");
    assert.deepEqual(db.chamadas[0].params, ['a1', 'http://s/1', '[{"email":"a@b.c"}]', 'cgen-1']);
    assert.equal(db.chamadas[1].sql,
        "UPDATE contratos_gerados SET status = 'erro', erro = ?, updated_at = datetime('now') WHERE id = ?");
    assert.deepEqual(db.chamadas[1].params, ['falhou', 'cgen-1']);
    assert.equal(db.chamadas[2].sql,
        "UPDATE contratos_gerados SET status = ?, data_assinatura = CASE WHEN ? = 'assinado' THEN datetime('now') ELSE data_assinatura END, "
        + "updated_at = datetime('now') WHERE id = ?");
    assert.deepEqual(db.chamadas[2].params, ['assinado', 'assinado', 'cgen-1']);
});

const src = () => fs.readFileSync(path.join(__dirname, '..', 'routes', 'contract-templates.js'), 'utf8');

test('routes/contract-templates.js: nao importa database.js e nao tem SQL; entrega o banco ao servico', () => {
    const s = src();
    assert.doesNotMatch(s, /require\((['"])\.\.\/database\1\)/, 'a rota voltou a importar database.js');
    assert.match(s, /require\('\.\.\/db\/provedor'\)/);
    assert.match(s, /require\('\.\.\/services\/contratosGeradosDados'\)/);
    assert.ok(s.includes('const db = { dbRun: provedor.dbRun, dbGetTenant, dbAllTenant, dbRunTenant };'));
    assert.doesNotMatch(s, /\bdbGetTenant\(\s*['"`]/, 'dbGetTenant com SQL voltou para a rota');
    assert.doesNotMatch(s, /\bdbAllTenant\(\s*['"`]/, 'dbAllTenant com SQL voltou para a rota');
    assert.doesNotMatch(s, /\bdbRunTenant\(\s*['"`]/, 'dbRunTenant com SQL voltou para a rota');
    assert.doesNotMatch(s, /\bdbRun\(\s*[`'"]/, 'dbRun com SQL voltou para a rota');
    assert.doesNotMatch(s, /\b(SELECT|INSERT INTO|UPDATE)\b[^;\n]*\b(contratos_gerados|clientes|contratos)\b/, 'SQL de contrato voltou para a rota');
});

test('routes/contract-templates.js: cada ponto chama o servico de dados', () => {
    const s = src();
    for (const chamada of [
        'ContratosGerados.clienteDaEmpresa(db, cliente_id)',
        'ContratosGerados.contratoDaEmpresa(db, contrato_id)',
        'ContratosGerados.inserirGerado(db, {',
        'ContratosGerados.marcarEnviadoNaGeracao(db, { id, autentiqueId: autentiqueResult.id, shortUrl: autentiqueResult.short_url })',
        'ContratosGerados.marcarErroNaGeracao(db, { id, erro: e.message })',
        'ContratosGerados.geradoPorId(db, id)',
        'ContratosGerados.listarGerados(db, { status, clienteId: cliente_id, templateId: template_id, limite: parseInt(limit) })',
        'ContratosGerados.detalheDoGerado(db, req.params.id)',
        'ContratosGerados.contatoDoCliente(db, row.cliente_id)',
        'ContratosGerados.marcarEnviado(db, {',
        'ContratosGerados.marcarErro(db, { id: req.params.id, erro: e.message })',
        'ContratosGerados.atualizarStatus(db, { id: req.params.id, status: newStatus })',
    ]) assert.ok(s.includes(chamada), 'rota perdeu a chamada: ' + chamada);
    assert.equal(s.split('ContratosGerados.geradoPorId(db, req.params.id)').length - 1, 2, 'enviar e status leem o gerado pela chave');
    // o envio manual marca o proprio documento, com o retorno do Autentique e os signatarios usados
    assert.match(s, /marcarEnviado\(db, \{\r?\n\s+id: req\.params\.id, autentiqueId: result\.id, shortUrl: result\.short_url, signersJson: JSON\.stringify\(finalSigners\),/);
});

test('routes/contract-templates.js: permissoes, erros e regras do fluxo continuam na rota', () => {
    const s = src();
    // quem pode o que
    assert.match(s, /router\.post\('\/gerar', requireRole\('admin', 'superadmin', 'financeiro', 'tecnico'\),/);
    assert.match(s, /router\.get\('\/contratos-gerados', requireRole\('admin', 'superadmin', 'financeiro', 'tecnico'\),/);
    assert.match(s, /router\.get\('\/contratos-gerados\/:id', requireRole\('admin', 'superadmin', 'financeiro', 'tecnico'\),/);
    assert.match(s, /router\.post\('\/contratos-gerados\/:id\/enviar', requireRole\('admin', 'superadmin'\),/);
    assert.match(s, /router\.get\('\/contratos-gerados\/:id\/status', requireRole\('admin', 'superadmin', 'financeiro', 'tecnico'\),/);
    // entradas obrigatorias e nao encontrados na geracao
    assert.match(s, /code: 'MISSING_TEMPLATE'/);
    assert.match(s, /code: 'MISSING_CLIENTE'/);
    assert.match(s, /code: 'TEMPLATE_NOT_FOUND'/);
    assert.match(s, /code: 'CLIENTE_NOT_FOUND'/);
    // quem cria o documento: o usuario da requisicao, ou "system"
    assert.match(s, /criadoPor: req\.auditInfo\?\.userId \|\| 'system'/);
    assert.match(s, /contratoId: contrato_id \|\| null/);
    // sem signatario informado, usa o e-mail do cliente; sem nenhum, salva e avisa
    assert.match(s, /\(cliente\.email \? \[\{ email: cliente\.email, name: cliente\.nome \}\] : \[\]\)/);
    assert.ok(s.includes('Nenhum signatário informado — contrato salvo mas não enviado'));
    // envio manual: nao reenvia, exige signatario
    assert.match(s, /code: 'ALREADY_SENT'/);
    assert.match(s, /code: 'NO_SIGNERS'/);
    assert.match(s, /signersJson: JSON\.stringify\(finalSigners\)/);
    // detalhe: signatarios lidos do JSON, com lista vazia se estiver quebrado
    assert.match(s, /try \{ row\.signers = JSON\.parse\(row\.signers_json\); \} catch \{ row\.signers = \[\]; \}/);
    // sincronizacao: mapa de status do Autentique e so atualiza se mudou
    assert.ok(s.includes("'signed': 'assinado', 'rejected': 'rejeitado', 'canceled': 'cancelado',"));
    assert.ok(s.includes("'sent': 'enviado', 'pending': 'enviado',"));
    assert.match(s, /if \(newStatus !== row\.status\) \{\r?\n\s+await ContratosGerados\.atualizarStatus/);
});
