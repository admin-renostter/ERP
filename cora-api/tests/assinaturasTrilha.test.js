// Trilha de auditoria encadeada: cada evento leva o hash do anterior e qualquer adulteração é apontada.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const pg = require('./_pg');

const skip = !pg.disponivel && 'defina TEST_DATABASE_URL para rodar os testes com banco';
let banco; let db; let A; let Modelos;
const T = 'tnt_default';
const enviados = [];
const mailer = { async enviarEmail(m) { enviados.push(m); return { mode: 'smtp' }; } };
const codigoDoUltimoEmail = () => (enviados.filter((m) => /Código para assinar/.test(m.subject)).pop().text.match(/é (\d{6})/) || [])[1];
const t0 = new Date('2026-12-20T12:00:00Z');
const mais = (seg) => new Date(t0.getTime() + seg * 1000);

before(async () => {
    if (skip) return;
    banco = await pg.prepararBanco();
    db = require('../database');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    A = require('../services/assinaturas');
    Modelos = require('../services/assinaturasModelos');
    for (const [id, nome, email] of [['u_ren', 'Renostter Admin', 'admin@ren.test'], ['u_kev', 'Keven Oliveira Martins', 'keven@ren.test']]) {
        await db.dbRun(`INSERT INTO usuarios (id, nome, username, email, password, role) VALUES (?, ?, ?, ?, 'x', 'admin')`, [id, nome, id, email]);
    }
});
after(async () => { if (banco) await banco.descartar(); });

async function novoDoc() {
    enviados.length = 0;
    const d = await Modelos.criarDoModelo(db, A, 'termo-encarregado', {
        tenant: T, criadoPor: 'u_ren', campos: { encarregado_nome: 'Keven Oliveira Martins', data: '20/12/2026' },
        signatarios: [{ usuario_id: 'u_ren' }, { usuario_id: 'u_kev' }],
    });
    return A.enviar(db, d.id, T, { mailer });
}
async function assinarTudo(id) {
    for (const [uid, nome, seg] of [['u_ren', 'Renostter Admin', 0], ['u_kev', 'Keven Oliveira Martins', 300]]) {
        await A.registrarLeitura(db, id, T, uid, { agora: mais(seg) });
        await A.pedirCodigo(db, id, T, uid, { mailer, agora: mais(seg) });
        await A.assinar(db, id, T, uid, { codigo: codigoDoUltimoEmail(), nomeDigitado: nome, concordo: true, ip: '1.2.3.4', userAgent: 'teste', agora: mais(seg + 30), mailer });
    }
}
const eventos = (id) => db.dbAll(`SELECT * FROM documento_eventos WHERE documento_id = ? ORDER BY seq`, [id]);

test('o fluxo inteiro fica na trilha, encadeado, e o PDF final fecha a cadeia', { skip }, async () => {
    const d = await novoDoc();
    await assinarTudo(d.id);
    const ev = await eventos(d.id);
    const nomes = ev.map((e) => e.evento);
    assert.deepEqual(nomes, ['criado', 'enviado', 'leitura', 'codigo_enviado', 'assinado', 'leitura', 'codigo_enviado', 'assinado', 'concluido']);
    assert.deepEqual(ev.map((e) => Number(e.seq)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.equal(ev[0].hash_anterior, null);
    ev.slice(1).forEach((e, i) => assert.equal(e.hash_anterior, ev[i].hash_evento));
    const r = await A.verificarTrilha(db, d.id, T);
    assert.equal(r.ok, true);
    assert.equal(r.encadeados, 9);
    const { doc } = await A.carregar(db, d.id, T);
    assert.equal(doc.trilha_hash, ev[8].hash_evento, 'o documento guarda o hash do último evento');
    assert.match(ev[8].detalhe, /SHA-256 [0-9a-f]{64}/);
});

test('o código de assinatura nunca vai para a trilha', { skip }, async () => {
    const d = await novoDoc();
    await A.registrarLeitura(db, d.id, T, 'u_ren', { agora: t0 });
    await A.pedirCodigo(db, d.id, T, 'u_ren', { mailer, agora: t0 });
    const codigo = codigoDoUltimoEmail();
    await assert.rejects(A.assinar(db, d.id, T, 'u_ren', { codigo: '000000' === codigo ? '111111' : '000000', nomeDigitado: 'Renostter Admin', concordo: true, agora: mais(5), mailer }), { status: 401 });
    const ev = await eventos(d.id);
    assert.ok(ev.some((e) => e.evento === 'codigo_incorreto'));
    for (const e of ev) assert.ok(!String(e.detalhe || '').includes(codigo), 'detalhe não carrega o código');
});

test('alterar um evento quebra a cadeia nele', { skip }, async () => {
    const d = await novoDoc();
    await assinarTudo(d.id);
    await db.dbRun(`UPDATE documento_eventos SET detalhe = 'outra coisa' WHERE documento_id = ? AND seq = 4`, [d.id]);
    const r = await A.verificarTrilha(db, d.id, T);
    assert.equal(r.ok, false);
    assert.equal(r.quebraEm, 4);
    assert.equal(r.motivo, 'evento alterado');
});

test('apagar um evento do meio ou o último também é apontado', { skip }, async () => {
    const d = await novoDoc();
    await assinarTudo(d.id);
    await db.dbRun(`DELETE FROM documento_eventos WHERE documento_id = ? AND seq = 9`, [d.id]);
    let r = await A.verificarTrilha(db, d.id, T);
    assert.equal(r.ok, false);
    assert.equal(r.motivo, 'eventos finais ausentes');
    const e2 = await novoDoc();
    await assinarTudo(e2.id);
    await db.dbRun(`DELETE FROM documento_eventos WHERE documento_id = ? AND seq = 5`, [e2.id]);
    r = await A.verificarTrilha(db, e2.id, T);
    assert.equal(r.ok, false);
    assert.equal(r.quebraEm, 5);
});

test('eventos antigos, sem hash, ficam fora da conta e não quebram nada', { skip }, async () => {
    const d = await novoDoc();
    await db.dbRun(`INSERT INTO documento_eventos (id, documento_id, quando, usuario_id, evento, detalhe) VALUES ('evt_velho', ?, '2026-12-19T10:00:00.000Z', 'u_ren', 'troca_signatario', 'antes da trilha')`, [d.id]);
    const r = await A.verificarTrilha(db, d.id, T);
    assert.equal(r.ok, true);
    assert.equal(r.anteriores, 1);
    assert.equal(r.encadeados, 2);
});

test('eventos simultâneos ocupam posições diferentes e a cadeia continua válida', { skip }, async () => {
    const d = await novoDoc();
    await Promise.all(Array.from({ length: 6 }, (_, i) => A.registrarEvento(db, d.id, 'u_ren', 'teste', `simultâneo ${i}`)));
    const ev = await eventos(d.id);
    assert.deepEqual(ev.map((e) => Number(e.seq)), Array.from({ length: ev.length }, (_, i) => i + 1));
    assert.equal((await A.verificarTrilha(db, d.id, T)).ok, true);
});

test('editar e cancelar também entram na trilha', { skip }, async () => {
    const d = await novoDoc();
    await A.editar(db, d.id, T, { conteudo: `${d.conteudo}\n\nUm parágrafo novo.` }, { mailer });
    await A.cancelar(db, d.id, T);
    const nomes = (await eventos(d.id)).map((e) => e.evento);
    assert.deepEqual(nomes.slice(-2), ['editado', 'cancelado']);
    assert.equal((await A.verificarTrilha(db, d.id, T)).ok, true);
});
