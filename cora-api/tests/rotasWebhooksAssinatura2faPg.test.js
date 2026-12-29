'use strict';
// PR 4.22: o SQL que saiu das rotas autentique-webhook, assinaturas e auth-2fa roda em PostgreSQL de verdade.
// Sem TEST_DATABASE_URL os testes sao pulados (a CI roda com Postgres).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Contratos, DoisFatores, Assinaturas;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Contratos = require('../services/contratosGeradosDados');
    DoisFatores = require('../services/DoisFatores');
    Assinaturas = require('../services/assinaturas');
});
after(async () => { if (banco) await banco.descartar(); });

const gerado = (id, docId, status = 'enviado') => db.dbRun(
    'INSERT INTO contratos_gerados (id, nome_documento, status, autentique_document_id) VALUES (?, ?, ?, ?)',
    [id, 'Contrato ' + id, status, docId]);
const usuario = (id, email, role) => db.dbRun(
    'INSERT INTO usuarios (id, name, nome, email, role, password) VALUES (?, ?, ?, ?, ?, ?)',
    [id, 'Nome ' + id, 'Nome ' + id, email, role, 'x']);

T('PG contratos_gerados: o status muda pelo id do documento da Autentique e so a assinatura grava a data', async () => {
    await gerado('cg_1', 'aut-1');
    await gerado('cg_2', 'aut-2');
    await gerado('cg_3', 'aut-3');
    const a = await Contratos.atualizarStatusPeloDocumentoAutentique(db, { documentoId: 'aut-1', status: 'assinado' });
    assert.equal(Number(a.changes), 1);
    const b = await Contratos.atualizarStatusPeloDocumentoAutentique(db, { documentoId: 'aut-2', status: 'rejeitado' });
    assert.equal(Number(b.changes), 1);
    const c = await Contratos.atualizarStatusPeloDocumentoAutentique(db, { documentoId: 'nao-existe', status: 'assinado' });
    assert.equal(Number(c.changes), 0);

    const l1 = await db.dbGet('SELECT status, data_assinatura, updated_at FROM contratos_gerados WHERE id = ?', ['cg_1']);
    assert.equal(l1.status, 'assinado');
    assert.ok(l1.data_assinatura, 'assinado grava a data da assinatura');
    assert.ok(l1.updated_at);
    const l2 = await db.dbGet('SELECT status, data_assinatura FROM contratos_gerados WHERE id = ?', ['cg_2']);
    assert.equal(l2.status, 'rejeitado');
    assert.equal(l2.data_assinatura, null, 'rejeitado nao grava data de assinatura');
    const l3 = await db.dbGet('SELECT status FROM contratos_gerados WHERE id = ?', ['cg_3']);
    assert.equal(l3.status, 'enviado', 'os outros contratos ficam como estavam');
});

T('PG contratos_gerados: id numerico do documento, passado como numero, acha a coluna de texto', async () => {
    await gerado('cg_4', '987');
    const r = await Contratos.atualizarStatusPeloDocumentoAutentique(db, { documentoId: 987, status: 'cancelado' });
    assert.equal(Number(r.changes), 1);
    assert.equal((await db.dbGet('SELECT status FROM contratos_gerados WHERE id = ?', ['cg_4'])).status, 'cancelado');
});

T('PG 2FA: situacaoDaEquipe devolve booleano de verdade e usuarioExiste acha so quem existe', async () => {
    await usuario('pg_a', 'a@pg.com', 'admin');
    await usuario('pg_b', 'B@PG.com ', 'tech');
    await db.dbRun(`UPDATE usuarios SET twofa_secret = 'segredo' WHERE id = ?`, ['pg_a']);
    const eq = await DoisFatores.situacaoDaEquipe(db);
    const a = eq.find((u) => u.id === 'pg_a');
    const b = eq.find((u) => u.id === 'pg_b');
    assert.equal(a.ativo, true);
    assert.equal(b.ativo, false);
    assert.equal(b.email, 'b@pg.com', 'e-mail em minusculas e sem espacos');
    assert.equal(a.obrigatorio, DoisFatores.obrigatorio('admin'));
    assert.deepEqual(await DoisFatores.usuarioExiste(db, 'pg_a'), { id: 'pg_a' });
    assert.ok(!(await DoisFatores.usuarioExiste(db, 'pg_nao_existe')));
});

T('PG assinaturas.usuariosAssinantes: ativos e nao clientes, sem os que pertencem a um cliente', async () => {
    await usuario('pg_ok', 'ok@pg.com', 'admin');
    await usuario('pg_off', 'off@pg.com', 'admin');
    await usuario('pg_cli', 'cli@pg.com', 'cliente');
    await usuario('pg_port', 'port@pg.com', 'tech');
    await db.dbRun('UPDATE usuarios SET ativo = 0 WHERE id = ?', ['pg_off']);
    await db.dbRun('UPDATE usuarios SET client_id = ? WHERE id = ?', ['cli_1', 'pg_port']);
    const ids = (await Assinaturas.usuariosAssinantes(db)).map((u) => u.id);
    assert.ok(ids.includes('pg_ok'));
    assert.ok(!ids.includes('pg_off'), 'inativo fica de fora');
    assert.ok(!ids.includes('pg_cli'), 'cliente fica de fora');
    assert.ok(!ids.includes('pg_port'), 'usuario de portal fica de fora');
    const u = (await Assinaturas.usuariosAssinantes(db)).find((x) => x.id === 'pg_ok');
    assert.equal(u.nome, 'Nome pg_ok');
});

T('PG assinaturas.eventosDaTrilha: so os eventos do documento, na ordem da cadeia e depois por data', async () => {
    const ev = (id, doc, quando, seq, evento) => db.dbRun(
        'INSERT INTO documento_eventos (id, documento_id, quando, usuario_id, evento, detalhe, seq, hash_anterior, hash_evento) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, doc, quando, 'u1', evento, '', seq, null, seq ? 'h' + seq : null]);
    await ev('pe_1', 'doc_t', '2026-01-01T10:00:00Z', 2, 'enviado');
    await ev('pe_2', 'doc_t', '2026-01-01T09:00:00Z', 1, 'criado');
    await ev('pe_3', 'doc_t', '2026-01-01T11:00:00Z', 3, 'assinado');
    await ev('pe_4', 'outro_doc', '2026-01-01T08:00:00Z', 1, 'criado');
    const r = await Assinaturas.eventosDaTrilha(db, 'doc_t');
    assert.deepEqual(r.map((e) => e.evento), ['criado', 'enviado', 'assinado']);
    assert.deepEqual(r.map((e) => Number(e.seq)), [1, 2, 3]);
    assert.deepEqual(Object.keys(r[0]).sort(), ['detalhe', 'evento', 'hash_evento', 'quando', 'seq', 'usuario_id']);
    assert.deepEqual(await Assinaturas.eventosDaTrilha(db, 'sem_eventos'), []);
});
