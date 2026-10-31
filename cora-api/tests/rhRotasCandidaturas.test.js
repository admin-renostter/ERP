// RH — API de candidaturas, eventos e currículos (PostgreSQL real; pula sem TEST_DATABASE_URL).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
process.env.RH_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhrotas-'));
const T = disponivel ? test : test.skip;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 0x20), Buffer.from('\n%%EOF')]);
let banco, app, tk, db;

function form(campos, arquivo, nome = 'cv.pdf') {
    const f = new FormData();
    for (const [k, v] of Object.entries(campos)) f.append(k, v);
    if (arquivo) f.append('curriculo', new Blob([arquivo]), nome);
    return f;
}

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['u_rh', 'rh'], ['u_tec', 'tecnico'], ['u_fin', 'financeiro']]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, gestor_id) VALUES
        ('vag_a', 'Vaga A', 'd', 'CLT', 'aberta', 'u_tec'), ('vag_b', 'Vaga B', 'd', 'CLT', 'aberta', 'u_rh')`);
    app = await startRhApp();
    tk = { rh: app.token('u_rh', 'rh'), tec: app.token('u_tec', 'tecnico'), fin: app.token('u_fin', 'financeiro') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('cadastro manual com currículo e download auditado', async () => {
    let r = await app.call('POST', '/api/rh/vagas/vag_a/candidaturas', { tk: tk.rh,
        form: form({ nome: 'Ana Lima', email: 'Ana@Exemplo.com', telefone: '11988887777', origem: 'indicacao', enviarEmail: '1' }, PDF) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const cdtId = r.body.data.id;
    assert.ok(r.body.data.curriculo_arquivo_id);

    r = await app.call('GET', '/api/rh/vagas/vag_a/candidaturas', { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.equal(r.body.data[0].candidato.email, 'a***@exemplo.com', 'lista mascara e-mail');

    r = await app.call('GET', `/api/rh/candidaturas/${cdtId}`, { tk: tk.rh });
    assert.equal(r.body.data.candidato.email, 'ana@exemplo.com', 'detalhe mostra completo');
    assert.deepEqual(r.body.data.eventos.map((e) => e.tipo), ['etapa', 'email_enviado'], 'recebido + confirmação por e-mail');
    assert.equal(r.body.data.curriculo_texto, undefined, 'texto do currículo não vai na resposta');
    const arqId = r.body.data.arquivos[0].id;

    r = await app.call('GET', `/api/rh/arquivos/${arqId}`, { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.deepEqual(Buffer.from(r.body), PDF);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-disposition'), /^attachment/);
    const log = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'RH_ARQUIVO_ABERTO' AND entidade_id = ?`, [arqId]);
    assert.equal(Number(log.n), 1);
});

T('arquivo inválido: nada é criado', async () => {
    const antes = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidatos`);
    const r = await app.call('POST', '/api/rh/vagas/vag_a/candidaturas', { tk: tk.rh,
        form: form({ nome: 'Exe', email: 'exe@x.com' }, Buffer.from('MZ\x90\x00 programa'), 'cv.pdf') });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'RH_ARQUIVO_INVALIDO');
    const depois = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidatos`);
    assert.equal(Number(depois.n), Number(antes.n));
});

T('gestor só acessa a própria vaga; financeiro nada', async () => {
    const b = await app.call('POST', '/api/rh/vagas/vag_b/candidaturas', { tk: tk.rh, form: form({ nome: 'Beto', email: 'beto@x.com' }, PDF) });
    assert.equal(b.status, 201);
    const det = await app.call('GET', `/api/rh/candidaturas/${b.body.data.id}`, { tk: tk.rh });
    const arqB = det.body.data.arquivos[0].id;

    assert.equal((await app.call('GET', `/api/rh/candidaturas/${b.body.data.id}`, { tk: tk.tec })).status, 404);
    assert.equal((await app.call('GET', `/api/rh/arquivos/${arqB}`, { tk: tk.tec })).status, 404);
    assert.equal((await app.call('GET', '/api/rh/vagas/vag_b/candidaturas', { tk: tk.tec })).status, 404);

    const a = await app.call('POST', '/api/rh/vagas/vag_a/candidaturas', { tk: tk.rh, form: form({ nome: 'Caio', email: 'caio@x.com' }) });
    let r = await app.call('POST', `/api/rh/candidaturas/${a.body.data.id}/etapa`, { tk: tk.tec, body: { para: 'triagem' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.etapa, 'triagem');
    r = await app.call('POST', '/api/rh/vagas/vag_a/candidaturas', { tk: tk.tec, form: form({ nome: 'X', email: 'x@x.com' }) });
    assert.equal(r.status, 403, 'gestor não cria candidatura');

    assert.equal((await app.call('GET', '/api/rh/vagas/vag_a/candidaturas', { tk: tk.fin })).status, 404);
    assert.equal((await app.call('GET', `/api/rh/candidaturas/${a.body.data.id}`, { tk: tk.fin })).status, 404);
});

T('reprovar com retorno registra e-mail; eventos de entrevista', async () => {
    const a = await app.call('POST', '/api/rh/vagas/vag_a/candidaturas', { tk: tk.rh, form: form({ nome: 'Davi', email: 'davi@x.com' }) });
    const id = a.body.data.id;
    let r = await app.call('POST', `/api/rh/candidaturas/${id}/eventos`, { tk: tk.tec,
        body: { tipo: 'entrevista_agendada', entrevistaEm: '2026-11-12T10:00:00-03:00', entrevistaLocal: 'Meet' } });
    assert.equal(r.status, 201);
    r = await app.call('POST', `/api/rh/candidaturas/${id}/etapa`, { tk: tk.rh, body: { para: 'reprovado', motivo: 'Perfil júnior', enviarRetorno: true } });
    assert.equal(r.status, 200);
    const ev = await db.dbAll(`SELECT tipo FROM rh_eventos WHERE candidatura_id = ? ORDER BY created_at`, [id]);
    assert.ok(ev.some((e) => e.tipo === 'email_enviado'));
    r = await app.call('POST', `/api/rh/candidaturas/${id}/etapa`, { tk: tk.rh, body: { para: 'contratado' } });
    assert.equal(r.status, 409, 'reprovado não vai direto para contratado');
    const log = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE acao = 'RH_ETAPA_MOVIDA' AND entidade_id = ?`, [id]);
    assert.equal(Number(log.n), 1);
});

T('duplicata na mesma vaga: 409', async () => {
    await app.call('POST', '/api/rh/vagas/vag_b/candidaturas', { tk: tk.rh, form: form({ nome: 'Eva', email: 'eva@x.com' }) });
    const r = await app.call('POST', '/api/rh/vagas/vag_b/candidaturas', { tk: tk.rh, form: form({ nome: 'Eva', email: ' EVA@x.com' }) });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'RH_CANDIDATURA_DUPLICADA');
});

T('lista da equipe para escolher gestor/entrevistador (sem e-mail)', async () => {
    let r = await app.call('GET', '/api/rh/equipe', { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.ok(r.body.data.some((u) => u.id === 'u_tec' && u.name));
    assert.ok(r.body.data.every((u) => u.email === undefined), 'sem dados de contato');
    r = await app.call('GET', '/api/rh/equipe', { tk: tk.fin });
    assert.equal(r.status, 403);
});

T('duplicata recusada não altera os dados do candidato existente', async () => {
    await app.call('POST', '/api/rh/vagas/vag_b/candidaturas', { tk: tk.rh, form: form({ nome: 'Fabi', email: 'fabi@x.com', telefone: '11911112222' }) });
    const r = await app.call('POST', '/api/rh/vagas/vag_b/candidaturas', { tk: tk.rh, form: form({ nome: 'Fabi', email: 'fabi@x.com', telefone: '11900000000' }) });
    assert.equal(r.status, 409);
    const c = await db.dbGet(`SELECT telefone FROM rh_candidatos WHERE email = 'fabi@x.com'`);
    assert.equal(c.telefone, '11911112222', 'telefone original preservado');
});

T('falha ao gravar o currículo não deixa candidatura pela metade', async () => {
    const original = process.env.RH_UPLOAD_DIR;
    const arquivoNoLugarDaPasta = path.join(os.tmpdir(), 'rh-nao-e-pasta-' + Date.now());
    fs.writeFileSync(arquivoNoLugarDaPasta, 'x');
    process.env.RH_UPLOAD_DIR = arquivoNoLugarDaPasta; // mkdir falha (ENOTDIR)
    try {
        const r = await app.call('POST', '/api/rh/vagas/vag_b/candidaturas', { tk: tk.rh, form: form({ nome: 'Gil', email: 'gil@x.com' }, PDF) });
        assert.equal(r.status, 500);
    } finally { process.env.RH_UPLOAD_DIR = original; }
    const cdt = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidaturas c JOIN rh_candidatos p ON p.id = c.candidato_id WHERE p.email = 'gil@x.com'`);
    assert.equal(Number(cdt.n), 0, 'candidatura desfeita');
    const cand = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidatos WHERE email = 'gil@x.com'`);
    assert.equal(Number(cand.n), 0, 'candidato novo desfeito');
    const ok = await app.call('POST', '/api/rh/vagas/vag_b/candidaturas', { tk: tk.rh, form: form({ nome: 'Gil', email: 'gil@x.com' }, PDF) });
    assert.equal(ok.status, 201, 'nova tentativa funciona');
});
