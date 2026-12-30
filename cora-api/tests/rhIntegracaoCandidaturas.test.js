// RH Fase 2 — candidatura enviada pelo site (PostgreSQL real; pula sem TEST_DATABASE_URL).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');
const tsUnico = () => require('./_rhApp').tsUnico();

const SEGREDO = 'c'.repeat(64);
process.env.RH_INTEGRATION_SECRET = SEGREDO;
delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
process.env.RH_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhinteg-'));
const T = disponivel ? test : test.skip;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 0x20), Buffer.from('\n%%EOF')]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 1)]);
let banco, app, db, I;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['j_rh', 'rh']]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, requisitos, tipo_contrato, situacao) VALUES
        ('vag_s', 'Vaga Site', 'd', 'refrigeração\nelétrica', 'CLT', 'aberta'),
        ('vag_p', 'Vaga Pausada', 'd', NULL, 'CLT', 'pausada'),
        ('vag_v', 'Vaga Vencida', 'd', NULL, 'CLT', 'aberta')`);
    await db.dbRun(`UPDATE rh_vagas SET expira_em = CURRENT_DATE - 1 WHERE id = 'vag_v'`);
    app = await startRhApp({ integracao: true });
    I = require('../services/rh/integracao');
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

async function enviar(dados, { arquivo = PDF, nome = 'cv.pdf', chave = 'k-' + Math.random(), assinatura = true, ts } = {}) {
    const json = JSON.stringify(dados);
    const f = new FormData();
    f.append('dados', json);
    if (arquivo) f.append('curriculo', new Blob([arquivo]), nome);
    const url = '/api/rh/integracao/candidaturas';
    const headers = {};
    if (chave) headers['X-Idempotency-Key'] = chave;
    if (assinatura) {
        const t = ts || tsUnico();
        const hashCorpo = I.sha256hex(json + '\n' + I.sha256hex(arquivo || ''));
        headers['X-RH-Timestamp'] = String(t);
        headers['X-RH-Signature'] = I.assinar({ segredo: SEGREDO, ts: t, metodo: 'POST', caminho: url, hashCorpo, chave: chave || '' });
    }
    const r = await fetch(app.base + url, { method: 'POST', headers, body: f });
    return { status: r.status, body: await r.json() };
}
const DADOS = { vaga_id: 'vag_s', nome: 'Bruno Site', email: 'Bruno@Exemplo.com', telefone: '11977776666', cidade: 'São Paulo',
    mensagem: 'Tenho experiência', banco_talentos: true, consentimento_versao: '2026-10', curriculo_texto: 'Trabalhei com refrigeração', origem_ref: 'site:app:7' };

T('3 envios com a mesma chave → 1 candidatura, mesmo id', async () => {
    const chave = 'idem-123';
    const agora = Math.floor(Date.now() / 1000);
    // carimbos diferentes: a mesma assinatura repetida seria recusada como repetição
    const a = await enviar(DADOS, { chave, nome: 'currículo São.pdf', ts: agora - 10 });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const b = await enviar(DADOS, { chave, nome: 'currículo São.pdf', ts: agora - 20 });
    const c = await enviar(DADOS, { chave, nome: 'currículo São.pdf', ts: agora - 30 });
    assert.equal(b.status, 200); assert.equal(c.status, 200);
    assert.equal(b.body.data.id, a.body.data.id); assert.equal(c.body.data.id, a.body.data.id);
    const n = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidaturas WHERE vaga_id = 'vag_s'`);
    assert.equal(Number(n.n), 1);
    const cdt = await db.dbGet(`SELECT * FROM rh_candidaturas WHERE id = ?`, [a.body.data.id]);
    assert.equal(cdt.origem, 'site'); assert.equal(cdt.origem_ref, 'site:app:7');
    assert.equal(Number(cdt.nota_aderencia), 20, '1 requisito encontrado × 20');
    assert.ok(cdt.curriculo_arquivo_id, 'currículo salvo');
    const arq = await db.dbGet(`SELECT nome_original FROM rh_arquivos WHERE id = ?`, [cdt.curriculo_arquivo_id]);
    assert.equal(arq.nome_original, 'currículo São.pdf', 'nome com acento preservado');
    const p = await db.dbGet(`SELECT * FROM rh_candidatos WHERE id = ?`, [cdt.candidato_id]);
    assert.equal(p.email, 'bruno@exemplo.com'); assert.equal(Number(p.banco_talentos), 1); assert.equal(p.consentimento_versao, '2026-10');
    const log = await db.dbGet(`SELECT user_id, detalhes_json FROM logs_auditoria WHERE acao = 'RH_CANDIDATO_CRIADO' AND entidade_id = ?`, [cdt.id]);
    assert.equal(log.user_id, 'site-carreiras');
    const det = typeof log.detalhes_json === 'string' ? JSON.parse(log.detalhes_json) : log.detalhes_json;
    assert.equal(det.via, 'site');
    const ev = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_eventos WHERE candidatura_id = ? AND tipo = 'email_enviado'`, [cdt.id]);
    assert.equal(Number(ev.n), 1, 'e-mail de recebimento sai do ERP');

    // aparece no quadro da Fase 1 com origem site
    const r = await app.call('GET', '/api/rh/vagas/vag_s/candidaturas', { tk: app.token('j_rh', 'rh') });
    assert.equal(r.body.data.find((x) => x.id === cdt.id).origem, 'site');
});

T('vaga pausada ou vencida sem banco de talentos → 409 RH_VAGA_FECHADA; com consentimento → banco de talentos; inexistente → 404', async () => {
    let r = await enviar({ ...DADOS, vaga_id: 'vag_p', email: 'p@exemplo.com', banco_talentos: false });
    assert.equal(r.status, 409); assert.equal(r.body.code, 'RH_VAGA_FECHADA');
    r = await enviar({ ...DADOS, vaga_id: 'vag_v', email: 'v@exemplo.com', banco_talentos: false });
    assert.equal(r.status, 409); assert.equal(r.body.code, 'RH_VAGA_FECHADA');
    assert.equal(await db.dbGet(`SELECT id FROM rh_candidatos WHERE email IN ('p@exemplo.com', 'v@exemplo.com')`), undefined, 'nada gravado sem consentimento');
    // com consentimento: guarda currículo e cadastro no banco de talentos (etapa Excluídos na vaga encerrada)
    r = await enviar({ ...DADOS, vaga_id: 'vag_p', email: 'banco@exemplo.com' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.banco_talentos, true);
    const c = await db.dbGet(`SELECT c.etapa, c.curriculo_arquivo_id, p.banco_talentos FROM rh_candidaturas c JOIN rh_candidatos p ON p.id = c.candidato_id WHERE c.id = ?`, [r.body.data.id]);
    assert.equal(c.etapa, 'excluido');
    assert.ok(c.curriculo_arquivo_id, 'currículo guardado');
    assert.equal(Number(c.banco_talentos), 1);
    const ev = await db.dbGet(`SELECT texto FROM rh_eventos WHERE candidatura_id = ? AND etapa_para = 'excluido'`, [r.body.data.id]);
    assert.match(ev.texto, /banco de talentos/);
    r = await enviar({ ...DADOS, vaga_id: 'vag_nao', email: 'n@exemplo.com' });
    assert.equal(r.status, 404);
});

T('.exe → 400 sem registros; sem e-mail → 400; sem chave → 400; sem assinatura → 401', async () => {
    const antes = Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidatos`)).n);
    let r = await enviar({ ...DADOS, email: 'exe@exemplo.com' }, { arquivo: EXE, nome: 'cv.pdf' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    r = await enviar({ ...DADOS, email: '' });
    assert.equal(r.status, 400);
    r = await enviar({ ...DADOS, email: 'sem-chave@exemplo.com' }, { chave: null });
    assert.equal(r.status, 400); assert.equal(r.body.code, 'RH_IDEMPOTENCIA_AUSENTE');
    r = await enviar({ ...DADOS, email: 'sem-ass@exemplo.com' }, { assinatura: false });
    assert.equal(r.status, 401);
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_candidatos`)).n), antes);
});

T('arquivo trocado depois de assinar → 401', async () => {
    const json = JSON.stringify({ ...DADOS, email: 'troca@exemplo.com' });
    const url = '/api/rh/integracao/candidaturas';
    const ts = Math.floor(Date.now() / 1000);
    const sig = I.assinar({ segredo: SEGREDO, ts, metodo: 'POST', caminho: url, hashCorpo: I.sha256hex(json + '\n' + I.sha256hex(PDF)), chave: 'troca' });
    const f = new FormData();
    f.append('dados', json);
    f.append('curriculo', new Blob([Buffer.concat([PDF, Buffer.from('x')])]), 'cv.pdf');
    const r = await fetch(app.base + url, { method: 'POST', body: f,
        headers: { 'X-Idempotency-Key': 'troca', 'X-RH-Timestamp': String(ts), 'X-RH-Signature': sig } });
    assert.equal(r.status, 401);
});

T('mesmo candidato na mesma vaga com outra chave → 409 duplicada', async () => {
    const r = await enviar(DADOS, { chave: 'outra-chave' });
    assert.equal(r.status, 409); assert.equal(r.body.code, 'RH_CANDIDATURA_DUPLICADA');
});

T('enviar_email:false (migração) não manda o e-mail de recebimento', async () => {
    const r = await enviar({ ...DADOS, email: 'migrado@exemplo.com', enviar_email: false });
    assert.equal(r.status, 201);
    const ev = await db.dbGet(`SELECT COUNT(*) AS n FROM rh_eventos WHERE candidatura_id = ? AND tipo = 'email_enviado'`, [r.body.data.id]);
    assert.equal(Number(ev.n), 0);
});

T('reenvio enquanto a primeira ainda grava o currículo → 409 RH_EM_PROCESSAMENTO (o site tenta de novo)', async () => {
    const chave = 'em-andamento';
    const cand = await db.dbGet(`SELECT id FROM rh_candidatos LIMIT 1`);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, tenant_id, vaga_id, candidato_id, etapa, origem, idempotency_key) VALUES ('cdt_meio', 'tnt_default', 'vag_p', ?, 'recebido', 'site', ?)`, [cand.id, chave]);
    const r = await enviar({ ...DADOS, email: 'meio@exemplo.com' }, { chave });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'RH_EM_PROCESSAMENTO');
});

T('candidatura duplicada não apaga o cadastro que outra requisição criou', async () => {
    const r1 = await enviar({ ...DADOS, email: 'corrida@exemplo.com' }, { chave: 'c1' });
    assert.equal(r1.status, 201);
    const r2 = await enviar({ ...DADOS, email: 'corrida@exemplo.com' }, { chave: 'c2' });
    assert.equal(r2.status, 409);
    const ainda = await db.dbGet(`SELECT id FROM rh_candidaturas WHERE id = ?`, [r1.body.data.id]);
    assert.ok(ainda, 'a candidatura da primeira continua');
});
