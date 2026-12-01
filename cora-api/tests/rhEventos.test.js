// RH Fase 3b — fila de eventos para o n8n e rotas que o n8n chama (PG real).
const { test, before, after } = require('node:test');
// PDF gerado pelo n8n vai para o disco: pasta temporária (o padrão /app/uploads/rh não existe no CI)
process.env.RH_UPLOAD_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'rhev-'));
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const { load } = require('./_stubs');
const { disponivel, prepararBanco } = require('./_pg');

const Ev = load('services/rh/eventos');

test('esperas: 1, 5, 15, 60 e depois de hora em hora até 24 h', () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(Ev.proximaEspera), [1, 5, 15, 60, 60, 60]);
    let n = 1, total = 0;
    while (Ev.proximaEspera(n) != null) { total += Ev.proximaEspera(n); n++; }
    assert.ok(total < 24 * 60 && total + 60 >= 24 * 60 - 60, `total ${total}`);
});

const T = disponivel ? test : test.skip;
let banco, db, app, srv, recebidos = [], responder = 200, ctrId;
const SEG = 'segredo-eventos-teste';

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    srv = http.createServer((req, res) => {
        let corpo = '';
        req.on('data', (c) => { corpo += c; });
        req.on('end', () => { recebidos.push({ url: req.url, headers: req.headers, corpo }); res.statusCode = responder; res.end('{}'); });
    });
    await new Promise((r) => srv.listen(0, r));
    process.env.N8N_WEBHOOK_URL = `http://127.0.0.1:${srv.address().port}/webhook/rh`;
    process.env.RH_EVENTS_SECRET = SEG;
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['z_rh', 'rh'], ['z_ges', 'tech']]);
    await db.dbRun(`INSERT INTO rh_colaboradores (id, nome, email, tipo_contrato, gestor_id, situacao) VALUES ('col_z', 'Zé', 'ze@x.com', 'CLT', 'z_ges', 'em_admissao')`);
    ctrId = (await load('services/rh/contratos').criarRascunho(db, { colaborador: { id: 'col_z', tipo_contrato: 'CLT' }, tenantId: 'tnt_default' })).id;
    app = await startRhApp({ integracao: true });
});
after(async () => {
    delete process.env.N8N_WEBHOOK_URL;
    if (app) await app.close(); if (srv) srv.close(); if (banco) await banco.descartar();
});

T('entrega assinada; falha reagenda 1 min, depois 5; 24 h sem sucesso → erro definitivo; sem URL nada sai', async () => {
    const t0 = new Date();
    let r = await Ev.entregar(db, { agora: t0 });
    assert.equal(r.enviados, 1, 'evento da contratação');
    const { headers, corpo } = recebidos[0];
    const esperado = crypto.createHmac('sha256', SEG).update(`${headers['x-rh-timestamp']}\n${corpo}`).digest('hex');
    assert.equal(headers['x-rh-signature'], esperado);
    const json = JSON.parse(corpo);
    assert.equal(json.tipo, 'rh.contratacao.confirmada');
    assert.equal(recebidos[0].url, '/webhook/rh/contratacao-confirmada');
    assert.equal(json.dados.contrato_id, ctrId);
    assert.equal((await Ev.entregar(db, { agora: t0 })).enviados, 0, 'entregue não sai de novo');

    responder = 500;
    const id = await Ev.enfileirar(db, { tipo: 'rh.contrato.enviado', payload: { contrato_id: ctrId } });
    r = await Ev.entregar(db, { agora: new Date(t0.getTime() + 1000) });
    assert.equal(r.falhas, 1);
    let row = await db.dbGet(`SELECT * FROM rh_eventos_saida WHERE id = ?`, [id]);
    assert.equal(row.tentativas, 1);
    assert.equal(Math.round((row.proxima_tentativa_em - t0) / 60000), 1);
    assert.equal((await Ev.entregar(db, { agora: new Date(t0.getTime() + 30000) })).falhas, 0, 'antes da hora não tenta');
    await Ev.entregar(db, { agora: new Date(t0.getTime() + 61000) });
    row = await db.dbGet(`SELECT * FROM rh_eventos_saida WHERE id = ?`, [id]);
    assert.equal(row.tentativas, 2);
    assert.equal(Math.round((row.proxima_tentativa_em - t0) / 60000), 6);
    // pula para a última tentativa
    await db.dbRun(`UPDATE rh_eventos_saida SET tentativas = 30 WHERE id = ?`, [id]);
    r = await Ev.entregar(db, { agora: new Date(t0.getTime() + 86400000) });
    assert.equal(r.desistidos, 1);
    row = await db.dbGet(`SELECT * FROM rh_eventos_saida WHERE id = ?`, [id]);
    assert.equal(row.proxima_tentativa_em, null);
    assert.match(row.erro, /24 h.*HTTP 500/);

    responder = 200;
    const url = process.env.N8N_WEBHOOK_URL;
    delete process.env.N8N_WEBHOOK_URL;
    await Ev.enfileirar(db, { tipo: 'rh.contrato.assinado', payload: {} });
    const antes = recebidos.length;
    assert.equal((await Ev.entregar(db, { agora: new Date(t0.getTime() + 2 * 86400000) })).enviados, 0);
    assert.equal(recebidos.length, antes);
    process.env.N8N_WEBHOOK_URL = url;
    assert.equal((await Ev.entregar(db, { agora: new Date(t0.getTime() + 2 * 86400000) })).enviados, 1, 'sai quando o n8n é configurado');
});

async function n8n(method, caminho, { segredo = SEG, body } = {}) {
    const I = require('../services/rh/integracao');
    const raw = body === undefined ? '' : JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000) - Math.floor(Math.random() * 100);
    const sig = I.assinar({ segredo, ts, metodo: method, caminho, hashCorpo: I.sha256hex(raw) });
    const headers = { 'X-RH-Timestamp': String(ts), 'X-RH-Signature': sig };
    if (raw) headers['Content-Type'] = 'application/json';
    const r = await fetch(app.base + caminho, { method, headers, body: raw || undefined });
    return { status: r.status, body: await r.json() };
}

T('rotas do n8n: exigem RH_EVENTS_SECRET; consulta, gerar e lembrete', async () => {
    process.env.RH_INTEGRATION_SECRET = 'outro-segredo-site';
    let r = await n8n('GET', `/api/rh/integracao/n8n/contratos/${ctrId}`, { segredo: 'outro-segredo-site' });
    assert.equal(r.status, 401, 'segredo do site não vale para o n8n');
    r = await n8n('GET', `/api/rh/integracao/n8n/contratos/${ctrId}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.colaborador.email, 'ze@x.com');
    assert.equal(r.body.data.gestor.email, 'z_ges@teste.com');
    assert.deepEqual(r.body.data.rh_emails, ['z_rh@teste.com']);
    r = await n8n('POST', `/api/rh/integracao/n8n/contratos/${ctrId}/gerar`, { body: {} });
    assert.equal(r.body.data.situacao, 'aguardando_aprovacao', JSON.stringify(r.body));
    r = await n8n('POST', `/api/rh/integracao/n8n/contratos/${ctrId}/avisos`, { body: { tipo: 'lembrete' } });
    assert.equal(r.body.data.ignorado, true, 'lembrete só para contrato enviado');
    r = await n8n('POST', `/api/rh/integracao/n8n/contratos/${ctrId}/avisos`, { body: { tipo: 'xyz' } });
    assert.equal(r.status, 400);
    await db.dbRun(`UPDATE rh_contratos SET situacao = 'enviado', autentique_link = 'https://assina.test/1' WHERE id = ?`, [ctrId]);
    r = await n8n('POST', `/api/rh/integracao/n8n/contratos/${ctrId}/avisos`, { body: { tipo: 'lembrete' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.enviados, 1);
    assert.ok((await db.dbGet(`SELECT ultimo_lembrete_em FROM rh_contratos WHERE id = ?`, [ctrId])).ultimo_lembrete_em);
    r = await n8n('GET', `/api/rh/integracao/n8n/contratos/ctr_naoexiste`);
    assert.equal(r.status, 404);
});

test('avisos: destinatários e situação certos; e-mail escapa o nome', async () => {
    const A = load('services/rh/avisosContrato');
    const ctx = { contrato: { autentique_link: 'https://assina.test/9' }, col: { nome: 'Ana <b>', email: 'ana@x.com', cargo: 'Técnica', admissao: '2026-11-20', tipo_contrato: 'CLT' },
        gestor: { nome: 'Carlos', email: 'c@x.com' }, painelUrl: 'https://erp/x', diasDesdeEnvio: 5 };
    const [m] = A.montar('assinatura_pendente', ctx);
    assert.deepEqual(m.to, ['ana@x.com']);
    assert.ok(m.html.includes('https://assina.test/9'));
    assert.ok(!m.html.includes('<b>') && m.html.includes('Ana'));
    assert.equal(A.montar('lembrete_rh', ctx)[0].rh, true);
    assert.deepEqual(A.montar('aviso_gestor', ctx)[0].to, ['c@x.com']);
    assert.deepEqual(A.montar('aviso_gestor', { ...ctx, gestor: null }), []);
    assert.match(A.montar('checklist_rh', ctx)[0].html, /eSocial/);
    assert.match(A.montar('boas_vindas', ctx)[0].html, /20\/11\/2026/);
});

test('avisos: texto da admissão acompanha a data (futura, hoje, passada, sem data) e o tipo de contrato', () => {
    const A = load('services/rh/avisosContrato');
    const base = { contrato: {}, gestor: { nome: 'Carlos', email: 'c@x.com' }, painelUrl: 'https://erp/x', hoje: '2026-11-16' };
    const col = (admissao, tipo_contrato = 'CLT') => ({ nome: 'Ana', email: 'a@x.com', cargo: 'Técnica', admissao, tipo_contrato });
    const html = (tipo, c) => A.montar(tipo, { ...base, col: c })[0].html;
    assert.match(html('boas_vindas', col('2026-11-20')), /prevista para <strong>20\/11\/2026/);
    assert.match(html('boas_vindas', col('2026-11-16')), /admissão é hoje/);
    assert.match(html('boas_vindas', col('2026-11-03')), /registrada em <strong>03\/11\/2026/);
    assert.doesNotMatch(html('boas_vindas', col('2026-11-03')), /prevista/);
    assert.match(html('boas_vindas', col(null)), /combinada com o RH/);
    assert.match(html('aviso_gestor', col('2026-11-03')), /com admissão registrada em/);
    assert.match(html('aviso_gestor', col('2026-11-20')), /e começa em/);
    assert.match(html('checklist_rh', col('2026-11-03')), /já passou/);
    assert.doesNotMatch(html('checklist_rh', col('2026-11-20')), /já passou/);
    assert.match(html('checklist_rh', col('2026-11-20', 'Estagio')), /instituição de ensino/);
    assert.match(html('checklist_rh', col('2026-11-20', 'Freelancer')), /pagamento do serviço/);
    assert.match(html('checklist_rh', col('2026-11-20', 'PJ')), /CNPJ/);
});

