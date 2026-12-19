// Assinatura eletrônica própria: código por e-mail, ordem, leitura, invalidação por edição e PDF final.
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
    const { ensureSchema } = require('../db/ensureSchema');
    await ensureSchema(db.dbRun);
    A = require('../services/assinaturas');
    Modelos = require('../services/assinaturasModelos');
    for (const [id, nome, email] of [['u_ren', 'Renostter Admin', 'admin@ren.test'], ['u_kev', 'Keven Oliveira Martins', 'keven@ren.test'], ['u_x', 'Outra Pessoa', 'x@ren.test'], ['u_sem', 'Sem Email', null]]) {
        await db.dbRun(`INSERT INTO usuarios (id, nome, username, email, password, role) VALUES (?, ?, ?, ?, 'x', 'admin')`, [id, nome, id, email]);
    }
});
after(async () => { if (banco) await banco.descartar(); });

async function novoDoc(extra = {}) {
    enviados.length = 0;
    const d = await Modelos.criarDoModelo(db, A, 'termo-encarregado', {
        tenant: T, criadoPor: 'u_ren', campos: { encarregado_nome: 'Keven Oliveira Martins', data: '20/12/2026' },
        signatarios: [{ usuario_id: 'u_ren' }, { usuario_id: 'u_kev' }], ...extra,
    });
    return A.enviar(db, d.id, T, { mailer });
}
async function lerECodigo(id, uid, agora) {
    await A.registrarLeitura(db, id, T, uid, { agora });
    await A.pedirCodigo(db, id, T, uid, { mailer, agora });
    return codigoDoUltimoEmail();
}

test('fluxo completo: dois signatários em ordem, PDF guardado e cópia por e-mail', { skip }, async () => {
    const d = await novoDoc();
    assert.equal(d.status, 'aguardando');
    assert.ok(enviados.some((m) => m.to === 'admin@ren.test' && /Documento para assinar/.test(m.subject)));
    assert.ok(!enviados.some((m) => /http/.test(m.text)), 'e-mail de aviso não leva link de assinatura');

    assert.deepEqual((await A.pendentesDoUsuario(db, T, 'u_ren')).map((x) => x.id), [d.id]);
    assert.deepEqual(await A.pendentesDoUsuario(db, T, 'u_kev'), [], 'Keven só vê depois da vez dele');

    let c = await lerECodigo(d.id, 'u_ren', t0);
    await A.assinar(db, d.id, T, 'u_ren', { codigo: c, nomeDigitado: 'Renostter Admin', concordo: true, ip: '1.2.3.4', userAgent: 'teste', agora: t0, mailer });
    assert.deepEqual((await A.pendentesDoUsuario(db, T, 'u_kev')).map((x) => x.id), [d.id]);

    c = await lerECodigo(d.id, 'u_kev', mais(300));
    const fim = await A.assinar(db, d.id, T, 'u_kev', { codigo: c, nomeDigitado: 'Keven Oliveira Martins', concordo: true, ip: '5.6.7.8', userAgent: 'teste', agora: mais(300), mailer });
    assert.equal(fim.status, 'concluido');
    assert.ok(fim.codigo_verificacao);
    const { buffer } = await A.baixarPdf(db, d.id, T);
    assert.equal(buffer.subarray(0, 5).toString(), '%PDF-');
    const copias = enviados.filter((m) => /Documento assinado/.test(m.subject));
    assert.equal(copias.length, 2);
    assert.ok(copias.every((m) => m.attachments?.[0]?.contentType === 'application/pdf'));
    const ass = await db.dbAll(`SELECT * FROM documento_signatarios WHERE documento_id = ? ORDER BY ordem`, [d.id]);
    assert.ok(ass.every((s) => s.hash_assinado === fim.hash_conteudo && s.codigo_hash === null && s.ip));
});

test('código errado, vencido, limite de tentativas e reaproveitamento', { skip }, async () => {
    const d = await novoDoc();
    const c = await lerECodigo(d.id, 'u_ren', t0);
    const base = { nomeDigitado: 'Renostter Admin', concordo: true, mailer };
    await assert.rejects(A.assinar(db, d.id, T, 'u_ren', { ...base, codigo: '000000', agora: t0 }), /incorreto/);
    await assert.rejects(A.assinar(db, d.id, T, 'u_ren', { ...base, codigo: c, agora: mais(11 * 60) }), /venceu/);
    await assert.rejects(A.pedirCodigo(db, d.id, T, 'u_ren', { mailer, agora: mais(30) }), /Aguarde/);
    const c2 = await (async () => { await A.pedirCodigo(db, d.id, T, 'u_ren', { mailer, agora: mais(11 * 60 + 1) }); return codigoDoUltimoEmail(); })();
    for (let i = 0; i < 5; i++) await assert.rejects(A.assinar(db, d.id, T, 'u_ren', { ...base, codigo: i % 2 ? '111111' : '222222', agora: mais(11 * 60 + 5) }), /incorreto/);
    await assert.rejects(A.assinar(db, d.id, T, 'u_ren', { ...base, codigo: c2, agora: mais(11 * 60 + 6) }), /Muitas tentativas/);
    await A.pedirCodigo(db, d.id, T, 'u_ren', { mailer, agora: mais(11 * 60 + 80) });
    const c3 = codigoDoUltimoEmail();
    await A.assinar(db, d.id, T, 'u_ren', { ...base, codigo: c3, agora: mais(11 * 60 + 81) });
    await assert.rejects(A.assinar(db, d.id, T, 'u_ren', { ...base, codigo: c3, agora: mais(11 * 60 + 90) }), /Não é a sua vez|código/i);
});

test('regras: leitura obrigatória, vez, concordância, nome e pessoa errada', { skip }, async () => {
    const d = await novoDoc();
    await assert.rejects(A.pedirCodigo(db, d.id, T, 'u_ren', { mailer, agora: t0 }), /até o fim/);
    await assert.rejects(A.registrarLeitura(db, d.id, T, 'u_kev', { agora: t0 }), /sua vez/);
    await assert.rejects(A.registrarLeitura(db, d.id, T, 'u_x', { agora: t0 }), /sua vez/);
    const c = await lerECodigo(d.id, 'u_ren', t0);
    await assert.rejects(A.assinar(db, d.id, T, 'u_ren', { codigo: c, nomeDigitado: 'Renostter Admin', concordo: false, agora: t0, mailer }), /concordo/);
    await assert.rejects(A.assinar(db, d.id, T, 'u_ren', { codigo: c, nomeDigitado: 'ab', concordo: true, agora: t0, mailer }), /nome/);
});

test('editar depois do envio invalida as assinaturas e abre nova versão', { skip }, async () => {
    const d = await novoDoc();
    const c = await lerECodigo(d.id, 'u_ren', t0);
    await A.assinar(db, d.id, T, 'u_ren', { codigo: c, nomeDigitado: 'Renostter Admin', concordo: true, agora: t0, mailer });
    const ed = await A.editar(db, d.id, T, { conteudo: `${(await A.abrir(db, d.id, T, 'u_ren')).conteudo}\n\nParágrafo novo.` }, { mailer });
    assert.equal(ed.versao, 2);
    assert.equal(ed.status, 'aguardando');
    assert.ok(ed.signatarios.every((s) => s.status === 'pendente'));
    assert.ok(enviados.some((m) => /invalidadas/.test(m.text)));
    const igual = await A.editar(db, d.id, T, { conteudo: (await A.abrir(db, d.id, T, 'u_ren')).conteudo });
    assert.equal(igual.versao, 2, 'texto igual não abre versão nova');
});

test('envio exige usuário do ERP com e-mail; cancelado e concluído não mudam', { skip }, async () => {
    const d = await Modelos.criarDoModelo(db, A, 'termo-encarregado', {
        tenant: T, criadoPor: 'u_ren', campos: { encarregado_nome: 'Fulano', data: '20/12/2026' }, signatarios: [{ usuario_id: 'u_ren' }, { usuario_id: 'u_sem' }],
    });
    await assert.rejects(A.enviar(db, d.id, T, { mailer }), /e-mail/);
    await assert.rejects(Modelos.criarDoModelo(db, A, 'termo-encarregado', { tenant: T, campos: { encarregado_nome: 'F', data: 'd' }, signatarios: [{ usuario_id: 'u_ren' }] }), /2 signatários/);
    await assert.rejects(Modelos.criarDoModelo(db, A, 'termo-encarregado', { tenant: T, campos: {}, signatarios: [{ usuario_id: 'u_ren' }, { usuario_id: 'u_kev' }] }), /Preencha/);
    const c = await A.cancelar(db, d.id, T);
    assert.equal(c.status, 'cancelado');
    await assert.rejects(A.editar(db, d.id, T, { titulo: 'x' }), /cancelado/);
    await assert.rejects(A.baixarPdf(db, d.id, T), /só existe depois/);
});

test('isolamento por empresa e PDF com acentos e caracteres fora do Latin-1', { skip }, async () => {
    const d = await novoDoc();
    await assert.rejects(A.abrir(db, d.id, 'outro_tenant', 'u_ren'), /não encontrado/);
    const doc = { id: 'x', titulo: 'Título “com” aspas – e emoji 😀', versao: 1, hash_conteudo: 'abc', conteudo: '# Olá\n\nAção, coração e “aspas” — 😀\n- item um\n' + 'palavra '.repeat(900) };
    const sigs = [{ ordem: 1, papel: 'Parte', nome: 'João', email: 'j@x', nome_digitado: 'João', assinado_em: 'agora', ip: '1.1.1.1', leu_ate_fim_em: 'antes' }];
    const buf = await A.gerarPdf(doc, sigs, 'ABCD-1234-EFGH-5678');
    assert.ok(buf.length > 1500);
    const { PDFDocument } = require('pdf-lib');
    const lido = await PDFDocument.load(buf);
    assert.ok(lido.getPageCount() >= 3, 'texto longo quebra em várias páginas e inclui a página de assinaturas');
});
