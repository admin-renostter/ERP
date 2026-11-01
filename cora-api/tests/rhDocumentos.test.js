// RH Fase 3 — documentos privados do colaborador (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

process.env.RH_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhdocs-'));
const T = disponivel ? test : test.skip;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1000, 0x20)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100, 1)]);
let banco, app, db, tk;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['d_rh', 'rh'], ['d_gestor', 'tech']]);
    await db.dbRun(`INSERT INTO rh_colaboradores (id, nome, tipo_contrato, situacao, gestor_id) VALUES ('col_doc', 'Doc', 'CLT', 'ativo', 'd_gestor')`);
    app = await startRhApp();
    tk = { rh: app.token('d_rh', 'rh'), gestor: app.token('d_gestor', 'tech') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

function form(categoria, buf, nome = 'aso.pdf') {
    const f = new FormData();
    if (categoria) f.append('categoria', categoria);
    if (buf) f.append('arquivo', new Blob([buf]), nome);
    return f;
}

T('envio: tipos, tamanho e categoria', async () => {
    let r = await app.call('POST', '/api/rh/colaboradores/col_doc/arquivos', { tk: tk.gestor, form: form('aso', PDF) });
    assert.equal(r.status, 403);
    r = await app.call('POST', '/api/rh/colaboradores/col_doc/arquivos', { tk: tk.rh, form: form('aso', EXE, 'aso.pdf') });
    assert.equal(r.status, 400);
    r = await app.call('POST', '/api/rh/colaboradores/col_doc/arquivos', { tk: tk.rh, form: form('xyz', PDF) });
    assert.equal(r.status, 400);
    r = await app.call('POST', '/api/rh/colaboradores/col_doc/arquivos', { tk: tk.rh, form: form('aso', Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)])) });
    assert.equal(r.status, 413);
    r = await app.call('POST', '/api/rh/colaboradores/col_doc/arquivos', { tk: tk.rh, form: form('aso', PDF, 'ASO admissão.pdf') });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.caminho, undefined);
    assert.equal(r.body.data.nome_original, 'ASO admissão.pdf');
});

T('download auditado, gestor não acessa, remoção', async () => {
    const lista = await app.call('GET', '/api/rh/colaboradores/col_doc/arquivos', { tk: tk.rh });
    assert.equal(lista.status, 200);
    const arq = lista.body.data[0];
    assert.equal(arq.caminho, undefined);
    let r = await app.call('GET', `/api/rh/arquivos/${arq.id}`, { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.match(r.headers.get('content-disposition'), /^attachment/);
    assert.equal(Buffer.compare(r.body, PDF), 0);
    r = await app.call('GET', `/api/rh/arquivos/${arq.id}`, { tk: tk.gestor });
    assert.equal(r.status, 404);
    r = await app.call('GET', '/api/rh/colaboradores/col_doc/arquivos', { tk: tk.gestor });
    assert.equal(r.status, 403);
    r = await app.call('GET', '/api/rh/colaboradores/col_doc', { tk: tk.rh });
    assert.equal(r.body.data.ultimosAcessos.length, 1);
    assert.equal(r.body.data.ultimosAcessos[0].nome_original, 'ASO admissão.pdf');

    const caminho = (await db.dbGet(`SELECT caminho FROM rh_arquivos WHERE id = ?`, [arq.id])).caminho;
    r = await app.call('DELETE', `/api/rh/arquivos/${arq.id}`, { tk: tk.gestor });
    assert.equal(r.status, 403);
    r = await app.call('DELETE', `/api/rh/arquivos/${arq.id}`, { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.ok(fs.existsSync(caminho), 'arquivo fica guardado pelo prazo legal (só sai da ficha)');
    r = await app.call('GET', `/api/rh/arquivos/${arq.id}`, { tk: tk.rh });
    assert.equal(r.status, 404);
    const log = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'RH_ARQUIVO_REMOVIDO' AND entidade_id = ?`, [arq.id]);
    assert.equal(Number(log.n), 1);
});

test('nginx aceita os uploads do RH (até 10 MB)', () => {
    const conf = fs.readFileSync(path.join(__dirname, '..', '..', 'nginx', 'conf.d', 'default.conf'), 'utf8');
    assert.match(conf, /location \/api\/rh\/ \{\s*client_max_body_size 11m;/);
    assert.match(conf, /location \^~ \/api\/rh\/integracao\/ \{\s*return 404;/, 'integração continua fechada');
});
