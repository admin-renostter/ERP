'use strict';
// PR 4.22: autentique-webhook, assinaturas e auth-2fa pedem o banco ao provedor (db/provedor) e o SQL que estava
// nas rotas passou para os servicos. Com o database.js trancado, qualquer uso direto derruba o teste.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { stub } = require('./_stubs');

delete process.env.AUTENTIQUE_WEBHOOK_SECRET; // sem segredo por padrao; os testes "com segredo" o ligam so durante a chamada

const trancado = () => { throw new Error('database.js nao deveria ser usado pelas rotas'); };
stub('database', { dbGet: trancado, dbAll: trancado, dbRun: trancado });
stub('middleware/authJWT', new Proxy({}, {
    get: (_, nome) => (nome === 'then' ? undefined : () => (req, res, next) => next()),
}));

const Provedor = require('../db/provedor');
const Contratos = require('../services/contratosGeradosDados');
const DoisFatores = require('../services/DoisFatores');
const Assinaturas = require('../services/assinaturas');

const limpa = (s) => String(s).replace(/\s+/g, ' ').trim();

/** Banco falso: guarda cada chamada (SQL sem quebras de linha + parametros) e responde pelo resolvedor do tipo. */
function bancoFalso(resp = {}) {
    const chamadas = [];
    const f = (tipo) => async (sql, params = []) => {
        chamadas.push({ tipo, sql: limpa(sql), params });
        const r = resp[tipo];
        return typeof r === 'function' ? r(limpa(sql), params) : r;
    };
    return { chamadas, dbGet: f('get'), dbAll: f('all'), dbRun: f('run') };
}
const auditorias = (banco) => banco.chamadas.filter((c) => /INSERT INTO logs_auditoria/.test(c.sql));
const consultas = (banco) => banco.chamadas.filter((c) => !/INSERT INTO logs_auditoria/.test(c.sql));

async function subir(montar) {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const u = req.headers['x-user'];
        if (u) req.auditInfo = { userId: u, userName: 'Nome ' + u, role: req.headers['x-role'] || 'admin', tenantId: req.headers['x-tenant'] || undefined };
        next();
    });
    montar(app);
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    return { base: 'http://127.0.0.1:' + srv.address().port, fechar: () => new Promise((r) => srv.close(r)) };
}
const chamar = (base, metodo, url, corpo, cabecalhos = {}) => fetch(base + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...cabecalhos },
    body: corpo === undefined ? undefined : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

afterEach(() => Provedor.restaurarBanco());

// ---------------------------------------------------------------- fonte
test('as tres rotas pedem o banco ao provedor, sem importar o database.js e sem SQL', () => {
    for (const rel of ['routes/autentique-webhook.js', 'routes/assinaturas.js', 'routes/auth-2fa.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        assert.ok(!/require\(['"]\.\.\/database['"]\)/.test(src), `${rel} ainda importa o database.js`);
        assert.ok(/require\(['"]\.\.\/db\/provedor['"]\)/.test(src), `${rel} nao usa o provedor`);
        assert.ok(!/\b(SELECT |INSERT INTO|UPDATE \w+ SET|DELETE FROM)/.test(src), `${rel} ainda tem SQL`);
        assert.ok(!/\bdb\.(dbGet|dbAll|dbRun)\(/.test(src), `${rel} ainda chama o banco direto`);
    }
});

// ---------------------------------------------------------------- servicos
test('contratosGeradosDados.atualizarStatusPeloDocumentoAutentique: atualiza pelo id do documento e grava a data ao assinar', async () => {
    const banco = bancoFalso({ run: { changes: 1 } });
    const r = await Contratos.atualizarStatusPeloDocumentoAutentique(banco, { documentoId: 123, status: 'assinado' });
    assert.deepEqual(r, { changes: 1 });
    const [c] = banco.chamadas;
    assert.equal(c.tipo, 'run');
    assert.match(c.sql, /^UPDATE contratos_gerados SET status = \?, data_assinatura = CASE WHEN \? = 'assinado' THEN NOW\(\) ELSE data_assinatura END, updated_at = NOW\(\) WHERE autentique_document_id = \?$/);
    assert.deepEqual(c.params, ['assinado', 'assinado', '123'], 'o id numerico vira texto, como na coluna');
});

test('DoisFatores.situacaoDaEquipe: converte o ativo de cada banco e marca quem e obrigado a ter 2FA', async () => {
    const linhas = [
        { id: 'a', email: 'a@x.com', role: 'superadmin', ativo: true },
        { id: 'b', email: 'b@x.com', role: 'tecnico', ativo: 0 },
        { id: 'c', email: 'c@x.com', role: 'admin', ativo: 1 },
        { id: 'd', email: 'd@x.com', role: 'admin', ativo: 't' },
        { id: 'e', email: 'e@x.com', role: 'admin', ativo: null },
    ];
    const banco = bancoFalso({ all: linhas });
    const r = await DoisFatores.situacaoDaEquipe(banco);
    assert.match(banco.chamadas[0].sql, /^SELECT id, LOWER\(TRIM\(email\)\) AS email, role, twofa_secret IS NOT NULL AS ativo FROM usuarios$/);
    assert.deepEqual(r.map((u) => [u.id, u.ativo]), [['a', true], ['b', false], ['c', true], ['d', true], ['e', false]]);
    assert.deepEqual(r.map((u) => u.obrigatorio), linhas.map((l) => DoisFatores.obrigatorio(l.role)));
    assert.equal(r[0].email, 'a@x.com');
});

test('DoisFatores.usuarioExiste: so o id, pelo id do usuario', async () => {
    const banco = bancoFalso({ get: { id: 'u7' } });
    assert.deepEqual(await DoisFatores.usuarioExiste(banco, 'u7'), { id: 'u7' });
    assert.equal(banco.chamadas[0].sql, 'SELECT id FROM usuarios WHERE id = ?');
    assert.deepEqual(banco.chamadas[0].params, ['u7']);
});

test('assinaturas.usuariosAssinantes: so usuarios ativos e que nao sao clientes, em ordem de nome', async () => {
    const banco = bancoFalso({ all: [{ id: 'u1', nome: 'Ana' }] });
    assert.deepEqual(await Assinaturas.usuariosAssinantes(banco), [{ id: 'u1', nome: 'Ana' }]);
    const [c] = banco.chamadas;
    assert.equal(c.sql, "SELECT id, COALESCE(nome, name, username) AS nome, email, role FROM usuarios WHERE COALESCE(ativo, 1) = 1 AND role <> 'cliente' AND client_id IS NULL ORDER BY 2");
    assert.deepEqual(c.params, []);
});

test('assinaturas.eventosDaTrilha: os eventos do documento na ordem da cadeia', async () => {
    const banco = bancoFalso({ all: [{ seq: 1 }] });
    assert.deepEqual(await Assinaturas.eventosDaTrilha(banco, 'd9'), [{ seq: 1 }]);
    const [c] = banco.chamadas;
    assert.equal(c.sql, 'SELECT seq, quando, usuario_id, evento, detalhe, hash_evento FROM documento_eventos WHERE documento_id = ? ORDER BY seq ASC, quando ASC');
    assert.deepEqual(c.params, ['d9']);
});

// ---------------------------------------------------------------- webhook da Autentique (rota antiga)
let semSegredo, comSegredo;
// O segredo e lido a cada chamada (services/autentiqueAssinatura.js): os dois servidores usam a mesma rota e
// "com segredo" quer dizer que a variavel esta ligada enquanto a chamada acontece.
const SEGREDO_TESTE = 'segredo-de-teste';
async function comSegredoLigado(fn) {
    process.env.AUTENTIQUE_WEBHOOK_SECRET = SEGREDO_TESTE;
    try { return await fn(); } finally { delete process.env.AUTENTIQUE_WEBHOOK_SECRET; }
}
before(async () => {
    const rota = require('../routes/autentique-webhook');
    semSegredo = await subir((app) => app.use('/wh', rota));
    comSegredo = await subir((app) => app.use('/wh', rota));
});
after(async () => { await semSegredo.fechar(); await comSegredo.fechar(); });

const calar = async (fn) => {
    const log = console.log; const aviso = console.warn; const erro = console.error;
    console.log = () => {}; console.warn = () => {}; console.error = () => {};
    try { return await fn(); } finally { console.log = log; console.warn = aviso; console.error = erro; }
};
const ehUpdate = (sql) => /UPDATE contratos_gerados/.test(sql);

test('webhook: documento assinado atualiza o contrato pelo provedor e audita como system, com o IP', async () => {
    const banco = bancoFalso({ run: (sql) => (ehUpdate(sql) ? { changes: 1 } : {}) });
    Provedor.definirBanco(banco);
    const r = await calar(() => chamar(semSegredo.base, 'POST', '/wh',
        { event: 'document_signed', document: { id: 'doc-7', name: 'Contrato Alfa' }, signer: { email: 'cli@alfa.com' } }));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { success: true, processed: 1, status: 'assinado' });
    const [up] = consultas(banco);
    assert.deepEqual(up.params, ['assinado', 'assinado', 'doc-7']);
    const [a] = auditorias(banco);
    assert.ok(a, 'a auditoria foi gravada pelo servico');
    assert.equal(a.params[0], 'system');
    assert.equal(a.params[2], 'assinado');
    assert.equal(a.params[3], 'autentique_webhook');
    assert.equal(a.params[4], 'doc-7');
    assert.equal(JSON.parse(a.params[5]).signer, 'cli@alfa.com');
    assert.ok(a.params[6], 'IP gravado');
});

test('webhook: id numerico do documento vai como texto e o evento rejeitado vira rejeitado', async () => {
    const banco = bancoFalso({ run: (sql) => (ehUpdate(sql) ? { changes: 1 } : {}) });
    Provedor.definirBanco(banco);
    const r = await calar(() => chamar(semSegredo.base, 'POST', '/wh', { event: 'document_rejected', document: { id: 555 } }));
    assert.equal(r.body.status, 'rejeitado');
    assert.deepEqual(consultas(banco)[0].params, ['rejeitado', 'rejeitado', '555']);
});

test('webhook: nenhum contrato com esse documento: responde 200 com processed 0 e nao audita', async () => {
    const banco = bancoFalso({ run: () => ({ changes: 0 }) });
    Provedor.definirBanco(banco);
    const r = await calar(() => chamar(semSegredo.base, 'POST', '/wh', { event: 'document_signed', document: { id: 'doc-x' } }));
    assert.equal(r.status, 200);
    assert.equal(r.body.processed, 0);
    assert.equal(auditorias(banco).length, 0);
});

test('webhook: evento que nao interessa e payload sem documento nao tocam no banco', async () => {
    const banco = bancoFalso({ run: { changes: 1 } });
    Provedor.definirBanco(banco);
    const a = await calar(() => chamar(semSegredo.base, 'POST', '/wh', { event: 'algo_novo', document: { id: 'doc-1' } }));
    assert.equal(a.body.message, 'event ignored');
    const b = await calar(() => chamar(semSegredo.base, 'POST', '/wh', { event: 'document_signed' , document: {} }));
    assert.equal(b.body.message, 'no document id');
    assert.equal(banco.chamadas.length, 0);
});

test('webhook: falha ao atualizar responde 500', async () => {
    Provedor.definirBanco(bancoFalso({ run: () => { throw new Error('banco fora'); } }));
    const r = await calar(() => chamar(semSegredo.base, 'POST', '/wh', { event: 'document_signed', document: { id: 'doc-1' } }));
    assert.equal(r.status, 500);
    assert.equal(r.body.success, false);
});

test('webhook com segredo: assinatura errada ou ausente da 401 e nada e gravado', async () => {
    const banco = bancoFalso({ run: { changes: 1 } });
    Provedor.definirBanco(banco);
    const corpo = { event: 'document_signed', document: { id: 'doc-9' } };
    const a = await comSegredoLigado(() => calar(() => chamar(comSegredo.base, 'POST', '/wh', corpo, { 'x-autentique-signature': 'errada' })));
    const b = await comSegredoLigado(() => calar(() => chamar(comSegredo.base, 'POST', '/wh', corpo)));
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(banco.chamadas.length, 0);
});

test('webhook com segredo: assinatura valida (com ou sem o prefixo sha256=) e processada', async () => {
    const banco = bancoFalso({ run: (sql) => (ehUpdate(sql) ? { changes: 1 } : {}) });
    Provedor.definirBanco(banco);
    const corpo = { event: 'document_signed', document: { id: 'doc-9' } };
    const hex = crypto.createHmac('sha256', SEGREDO_TESTE).update(JSON.stringify(corpo)).digest('hex'); // o cliente envia JSON compacto: o corpo bruto e este mesmo
    const a = await comSegredoLigado(() => calar(() => chamar(comSegredo.base, 'POST', '/wh', corpo, { 'x-autentique-signature': hex })));
    const b = await comSegredoLigado(() => calar(() => chamar(comSegredo.base, 'POST', '/wh', corpo, { 'x-signature': 'sha256=' + hex })));
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(consultas(banco).length, 2);
});

test('webhook: o health mostra o modo conforme o segredo', async () => {
    const a = await chamar(semSegredo.base, 'GET', '/wh/health');
    const b = await comSegredoLigado(() => chamar(comSegredo.base, 'GET', '/wh/health'));
    assert.match(a.body.mode, /^dev/);
    assert.equal(b.body.mode, 'live');
});

// ---------------------------------------------------------------- auth-2fa
let r2fa;
before(async () => { r2fa = await subir((app) => app.use('/api/auth/2fa', require('../routes/auth-2fa'))); });
after(async () => { await r2fa.fechar(); });
const u1 = { 'x-user': 'u1' };

test('2fa: sem login nenhuma rota toca no banco e todas respondem 401', async () => {
    const banco = bancoFalso({});
    Provedor.definirBanco(banco);
    const r = await chamar(r2fa.base, 'GET', '/api/auth/2fa');
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'NO_AUTH');
    assert.equal(banco.chamadas.length, 0);
});

test('2fa: a situacao do proprio usuario sai pelo provedor, com o id do login', async () => {
    const banco = bancoFalso({ get: { id: 'u1', role: 'tecnico', twofa_secret: null, twofa_recuperacao: '[]', twofa_ativado_em: null } });
    Provedor.definirBanco(banco);
    const r = await chamar(r2fa.base, 'GET', '/api/auth/2fa', undefined, u1);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.ativo, false);
    assert.deepEqual(banco.chamadas[0].params, ['u1']);
    assert.match(banco.chamadas[0].sql, /FROM usuarios WHERE id = \?$/);
});

test('2fa: /equipe devolve a situacao de todos pelo servico', async () => {
    const banco = bancoFalso({ all: [{ id: 'a', email: 'a@x.com', role: 'superadmin', ativo: true }, { id: 'b', email: 'b@x.com', role: 'tecnico', ativo: false }] });
    Provedor.definirBanco(banco);
    const r = await chamar(r2fa.base, 'GET', '/api/auth/2fa/equipe', undefined, u1);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data.map((u) => [u.id, u.ativo, u.obrigatorio]),
        [['a', true, DoisFatores.obrigatorio('superadmin')], ['b', false, DoisFatores.obrigatorio('tecnico')]]);
});

test('2fa: redefinir um usuario que nao existe da 404 e nao mexe em nada', async () => {
    const banco = bancoFalso({ get: undefined });
    Provedor.definirBanco(banco);
    const r = await chamar(r2fa.base, 'POST', '/api/auth/2fa/redefinir/fantasma', {}, { 'x-user': 'sup1' });
    assert.equal(r.status, 404);
    assert.equal(r.body.error, 'Usuário não encontrado.');
    assert.equal(banco.chamadas.filter((c) => c.tipo === 'run').length, 0);
});

test('2fa: redefinir limpa o 2FA do alvo e audita quem fez e em quem', async () => {
    const banco = bancoFalso({ get: { id: 'u2' }, run: {} });
    Provedor.definirBanco(banco);
    const r = await chamar(r2fa.base, 'POST', '/api/auth/2fa/redefinir/u2', {}, { 'x-user': 'sup1' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data, { redefinido: true });
    const limpar = banco.chamadas.find((c) => /UPDATE usuarios SET twofa_secret = NULL/.test(c.sql));
    assert.ok(limpar, 'o 2FA foi limpo');
    assert.deepEqual(limpar.params, ['u2']);
    const [a] = auditorias(banco);
    assert.equal(a.params[0], 'sup1');
    assert.equal(a.params[2], '2fa_redefinido');
    assert.equal(a.params[3], 'usuario');
    assert.equal(a.params[4], 'u2');
});

// ---------------------------------------------------------------- assinaturas
let rAss;
before(async () => { rAss = await subir((app) => app.use('/api/assinaturas', require('../routes/assinaturas'))); });
after(async () => { await rAss.fechar(); });

test('assinaturas: /usuarios lista os possiveis signatarios pelo servico', async () => {
    const banco = bancoFalso({ all: [{ id: 'u1', nome: 'Ana', email: 'ana@x.com', role: 'admin' }] });
    Provedor.definirBanco(banco);
    const r = await chamar(rAss.base, 'GET', '/api/assinaturas/usuarios', undefined, u1);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data, [{ id: 'u1', nome: 'Ana', email: 'ana@x.com', role: 'admin' }]);
    assert.match(banco.chamadas[0].sql, /FROM usuarios WHERE COALESCE\(ativo, 1\) = 1 AND role <> 'cliente' AND client_id IS NULL ORDER BY 2$/);
});

test('assinaturas: a trilha confere o documento da empresa e devolve os eventos e a verificacao', async () => {
    const banco = bancoFalso({
        get: (sql) => (/FROM documentos_assinatura/.test(sql) ? { id: 'd1', status: 'aguardando', trilha_hash: null } : undefined),
        all: (sql) => (/FROM documento_eventos/.test(sql) ? [{ seq: null, quando: '2026-01-01', usuario_id: 'u1', evento: 'criado', detalhe: '', hash_evento: null }] : []),
    });
    Provedor.definirBanco(banco);
    const r = await chamar(rAss.base, 'GET', '/api/assinaturas/d1/trilha', undefined, { 'x-user': 'u1', 'x-tenant': 'tnt_x' });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.eventos.length, 1);
    assert.equal(r.body.data.eventos[0].evento, 'criado');
    assert.equal(r.body.data.verificacao.ok, true);
    assert.equal(r.body.data.verificacao.anteriores, 1);
    const doc = banco.chamadas.find((c) => /FROM documentos_assinatura/.test(c.sql));
    assert.deepEqual(doc.params, ['d1', 'tnt_x'], 'o documento e buscado na empresa do login');
    const ev = banco.chamadas.filter((c) => /FROM documento_eventos/.test(c.sql));
    assert.ok(ev.length >= 1);
    assert.ok(ev.every((c) => c.params[0] === 'd1'));
});

test('assinaturas: a trilha de um documento de outra empresa da 404 e nao le os eventos', async () => {
    const banco = bancoFalso({ get: undefined, all: [] });
    Provedor.definirBanco(banco);
    const r = await chamar(rAss.base, 'GET', '/api/assinaturas/d1/trilha', undefined, { 'x-user': 'u1', 'x-tenant': 'tnt_y' });
    assert.equal(r.status, 404);
    assert.equal(r.body.error, 'Documento não encontrado.');
    assert.equal(banco.chamadas.filter((c) => /FROM documento_eventos/.test(c.sql)).length, 0);
});
