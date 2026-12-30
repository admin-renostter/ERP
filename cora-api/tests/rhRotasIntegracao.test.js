// RH Fase 2 — rotas de vagas da integração com o site (PostgreSQL real; pula sem TEST_DATABASE_URL).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

const SEGREDO = 'b'.repeat(64);
process.env.RH_INTEGRATION_SECRET = SEGREDO;
const T = disponivel ? test : test.skip;
const tsUnico = () => require('./_rhApp').tsUnico();
let banco, app, db, I;
const VAGA = { titulo: 'Auxiliar técnico', descricao: 'Apoio em instalações', tipo_contrato: 'CLT', area: 'Operação', salario_tipo: 'pretensao' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['i_adm', 'admin'], ['i_rh', 'rh'], ['i_tec', 'tecnico']]);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, email, username, role, ativo, excluido_em) VALUES ('i_exc', 'Ex', 'Ex', 'ex@teste.com', 'ex@teste.com', 'admin', 1, CURRENT_TIMESTAMP)`);
    app = await startRhApp({ integracao: true });
    I = require('../services/rh/integracao');
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

/** Chamada assinada como o site faria. */
async function site(method, url, { body, ator, assinatura = true, ts } = {}) {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (ator) headers['X-RH-Ator'] = ator;
    if (assinatura) {
        const t = ts || tsUnico();
        headers['X-RH-Timestamp'] = String(t);
        headers['X-RH-Signature'] = I.assinar({ segredo: SEGREDO, ts: t, metodo: method, caminho: url, hashCorpo: I.sha256hex(raw), ator });
    }
    const r = await fetch(app.base + url, { method, headers, body: body === undefined ? undefined : raw });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, body: ct.includes('application/json') ? await r.json() : await r.text() };
}

T('sem assinatura → 401; assinatura velha → 401; sem ator → 403', async () => {
    let r = await site('GET', '/api/rh/integracao/vagas', { assinatura: false, ator: 'i_rh@teste.com' });
    assert.equal(r.status, 401);
    r = await site('GET', '/api/rh/integracao/vagas', { ator: 'i_rh@teste.com', ts: Math.floor(Date.now() / 1000) - 400 });
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'RH_ASSINATURA_EXPIRADA');
    r = await site('GET', '/api/rh/integracao/vagas');
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'RH_ATOR_SEM_CONTA');
    r = await site('GET', '/api/rh/integracao/vagas', { ator: 'ninguem@teste.com' });
    assert.equal(r.status, 403);
    r = await site('GET', '/api/rh/integracao/vagas', { ator: 'ex@teste.com' });
    assert.equal(r.status, 403, 'usuário excluído não age');
});

T('corpo adulterado com assinatura de outro corpo → 401 sem efeito', async () => {
    const t = Math.floor(Date.now() / 1000);
    const sig = I.assinar({ segredo: SEGREDO, ts: t, metodo: 'POST', caminho: '/api/rh/integracao/vagas', hashCorpo: I.sha256hex(JSON.stringify(VAGA)), ator: 'i_rh@teste.com' });
    const antes = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_vagas`);
    const r = await fetch(app.base + '/api/rh/integracao/vagas', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-RH-Ator': 'i_rh@teste.com', 'X-RH-Timestamp': String(t), 'X-RH-Signature': sig },
        body: JSON.stringify({ ...VAGA, titulo: 'Outro' }) });
    assert.equal(r.status, 401);
    const depois = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_vagas`);
    assert.equal(Number(depois.n), Number(antes.n));
});

T('fluxo pelo site: rh cria, não aprova a própria; admin aprova; aparece na lista pública', async () => {
    let r = await site('POST', '/api/rh/integracao/vagas', { ator: 'I_RH@teste.com ', body: VAGA });
    assert.equal(r.status, 201);
    const id = r.body.data.id;
    assert.equal(r.body.data.salario_tipo, 'pretensao');
    assert.equal(r.body.data.criada_por, 'i_rh');
    const log = await db.dbGet(`SELECT user_id, detalhes_json FROM logs_auditoria WHERE acao = 'RH_VAGA_CRIADA' AND entidade_id = ?`, [id]);
    assert.equal(log.user_id, 'i_rh');
    const det = typeof log.detalhes_json === 'string' ? JSON.parse(log.detalhes_json) : log.detalhes_json;
    assert.equal(det.via, 'site');

    r = await site('POST', '/api/rh/integracao/vagas', { ator: 'i_tec@teste.com', body: VAGA });
    assert.equal(r.status, 403, 'técnico não cria vaga');

    r = await site('POST', `/api/rh/integracao/vagas/${id}/acao`, { ator: 'i_rh@teste.com', body: { acao: 'enviar' } });
    assert.equal(r.status, 200);
    r = await site('POST', `/api/rh/integracao/vagas/${id}/acao`, { ator: 'i_rh@teste.com', body: { acao: 'aprovar' } });
    assert.equal(r.status, 403);
    r = await site('POST', `/api/rh/integracao/vagas/${id}/acao`, { ator: 'i_adm@teste.com', body: { acao: 'aprovar' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.situacao, 'aberta');

    r = await site('GET', '/api/rh/integracao/vagas/publicas');
    assert.equal(r.status, 200);
    const pub = r.body.data.find((v) => v.id === id);
    assert.ok(pub, 'vaga aberta aparece');
    assert.equal(pub.gestor_id, undefined);
    assert.equal(pub.contagens, undefined);

    r = await site('GET', '/api/rh/integracao/vagas', { ator: 'i_adm@teste.com' });
    assert.equal(r.status, 200);
    assert.ok(r.body.data.find((v) => v.id === id).permissoes);

    // a mesma vaga é vista pela API do ERP (fonte única)
    r = await app.call('GET', `/api/rh/vagas/${id}`, { tk: app.token('i_adm', 'admin') });
    assert.equal(r.status, 200);
});

T('lista pública: vencida, pausada e rascunho não aparecem', async () => {
    const criar = async (titulo) => (await site('POST', '/api/rh/integracao/vagas', { ator: 'i_adm@teste.com', body: { ...VAGA, titulo } })).body.data.id;
    const vencida = await criar('Vencida');
    const pausada = await criar('Pausada');
    const rascunho = await criar('Rascunho');
    for (const id of [vencida, pausada]) {
        await site('POST', `/api/rh/integracao/vagas/${id}/acao`, { ator: 'i_adm@teste.com', body: { acao: 'enviar' } });
        const r = await site('POST', `/api/rh/integracao/vagas/${id}/acao`, { ator: 'i_adm@teste.com', body: { acao: 'aprovar' } });
        assert.equal(r.status, 200);
    }
    await db.dbRun(`UPDATE rh_vagas SET expira_em = CURRENT_DATE - 1 WHERE id = ?`, [vencida]);
    const p = await site('POST', `/api/rh/integracao/vagas/${pausada}/acao`, { ator: 'i_adm@teste.com', body: { acao: 'pausar' } });
    assert.equal(p.status, 200);
    const r = await site('GET', '/api/rh/integracao/vagas/publicas');
    const ids = r.body.data.map((v) => v.id);
    for (const id of [vencida, pausada, rascunho]) assert.ok(!ids.includes(id), id);
});

T('origem_ref: repetir a criação devolve a mesma vaga (200)', async () => {
    const body = { ...VAGA, titulo: 'Importada do site', origem_ref: 'site:42' };
    const a = await site('POST', '/api/rh/integracao/vagas', { ator: 'i_adm@teste.com', body });
    assert.equal(a.status, 201);
    const b = await site('POST', '/api/rh/integracao/vagas', { ator: 'i_adm@teste.com', body, ts: Math.floor(Date.now() / 1000) - 15 });
    assert.equal(b.status, 200);
    assert.equal(b.body.data.id, a.body.data.id);
    const n = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_vagas WHERE origem_ref = 'site:42'`);
    assert.equal(Number(n.n), 1);
});

T('só rotas de vaga: candidaturas, arquivos e equipe pela integração → 404', async () => {
    for (const url of ['/api/rh/integracao/candidaturas/x', '/api/rh/integracao/arquivos/x', '/api/rh/integracao/equipe', '/api/rh/integracao/vagas/x/candidaturas']) {
        const r = await site('GET', url, { ator: 'i_adm@teste.com' });
        assert.equal(r.status, 404, url);
    }
});

test('nginx bloqueia /api/rh/integracao/ vindo de fora', () => {
    const conf = fs.readFileSync(path.join(__dirname, '..', '..', 'nginx', 'conf.d', 'default.conf'), 'utf8');
    assert.match(conf, /location \^~ \/api\/rh\/integracao\/ \{\s*return 404;\s*\}/);
});

T('ator trocado depois de assinar → 401; mesma escrita repetida → 401 RH_ASSINATURA_REPETIDA', async () => {
    const t = Math.floor(Date.now() / 1000) - 3;
    const body = JSON.stringify({ ...VAGA, titulo: 'Assinada' });
    const sig = I.assinar({ segredo: SEGREDO, ts: t, metodo: 'POST', caminho: '/api/rh/integracao/vagas', hashCorpo: I.sha256hex(body), ator: 'i_rh@teste.com' });
    const envia = (ator) => fetch(app.base + '/api/rh/integracao/vagas', { method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'X-RH-Ator': ator, 'X-RH-Timestamp': String(t), 'X-RH-Signature': sig } });
    assert.equal((await envia('i_adm@teste.com')).status, 401, 'ator trocado');
    assert.equal((await envia('i_rh@teste.com')).status, 201);
    const r = await envia('i_rh@teste.com');
    assert.equal(r.status, 401);
    assert.equal((await r.json()).code, 'RH_ASSINATURA_REPETIDA');
});

T('e-mail duplicado entre dois usuários ativos não resolve ator', async () => {
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, email, username, role, ativo) VALUES ('i_d1', 'D1', 'D1', 'dup@teste.com', 'dup1', 'admin', 1), ('i_d2', 'D2', 'D2', 'DUP@teste.com', 'dup2', 'rh', 1)`);
    const r = await site('GET', '/api/rh/integracao/vagas', { ator: 'dup@teste.com' });
    assert.equal(r.status, 403);
});
