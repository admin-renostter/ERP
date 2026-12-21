// Verificação pública de documentos assinados: código e/ou SHA-256 do PDF, resposta mínima.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { disponivel, prepararBanco } = require('./_pg');
const Assin = require('../services/assinaturas');

const T = disponivel ? test : test.skip;
let banco, db;
const TN = 'tnt_default';
const emails = [];
const codigos = [];
const mailer = { enviarEmail: async (m) => { emails.push(m); const x = /é (\d{6})\./.exec(m.text || ''); if (x) codigos.push(x[1]); return { mode: 'smtp' }; } };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await db.dbRun(`INSERT INTO usuarios (id, nome, email, username, password, role) VALUES ('usr_a', 'Ana', 'ana@x.com', 'ana@x.com', 'x', 'admin'), ('usr_b', 'Bia', 'bia@x.com', 'bia@x.com', 'x', 'admin')`);
});
after(async () => { if (banco) await banco.descartar(); });

async function assinarTudo(titulo, usuarios) {
    const d = await Assin.criar(db, { tenant: TN, titulo, conteudo: `Texto de ${titulo}`, criadoPor: 'usr_a', signatarios: usuarios.map((u) => ({ usuario_id: u, papel: 'Parte' })) });
    await Assin.enviar(db, d.id, TN, { mailer });
    for (const u of usuarios) {
        await Assin.registrarLeitura(db, d.id, TN, u);
        await Assin.pedirCodigo(db, d.id, TN, u, { mailer });
        await Assin.assinar(db, d.id, TN, u, { codigo: codigos.at(-1), nomeDigitado: `Fulano ${u}`, concordo: true, ip: '10.0.0.9', mailer });
    }
    return db.dbGet('SELECT * FROM documentos_assinatura WHERE id = ?', [d.id]);
}

T('verificação pública: código e hash do PDF confirmam; resposta não expõe nomes, e-mails, IP nem título', async () => {
    const doc = await assinarTudo('Termo confidencial de teste', ['usr_a', 'usr_b']);
    assert.equal(doc.status, 'concluido');
    for (const entrada of [{ codigo: doc.codigo_verificacao }, { codigo: doc.codigo_verificacao.toLowerCase().replace(/-/g, ' ') }, { sha256: doc.pdf_sha256 }, { codigo: doc.codigo_verificacao, sha256: doc.pdf_sha256 }]) {
        const r = await Assin.verificarPublico(db, entrada);
        assert.equal(r.autentico, true);
        assert.equal(r.assinaturas, 2);
        assert.equal(r.trilha_integra, true);
        assert.ok(r.concluido_em);
        const texto = JSON.stringify(r);
        for (const segredo of ['Fulano', 'ana@x.com', 'bia@x.com', '10.0.0.9', 'Termo confidencial', doc.id]) assert.ok(!texto.includes(segredo), `não pode expor "${segredo}"`);
    }
    assert.equal((await Assin.verificarPublico(db, { codigo: doc.codigo_verificacao, sha256: doc.pdf_sha256 })).arquivo_confere, true);
    // PDF diferente com o código certo: não confere
    const outro = crypto.createHash('sha256').update('outro arquivo').digest('hex');
    assert.equal((await Assin.verificarPublico(db, { codigo: doc.codigo_verificacao, sha256: outro })).arquivo_confere, false);
});

T('verificação pública: código ou hash desconhecidos dão a mesma resposta; entradas malformadas são 400', async () => {
    const fake = await Assin.verificarPublico(db, { codigo: '0000-0000-0000-0000' });
    assert.deepEqual(fake, { autentico: false });
    assert.deepEqual(await Assin.verificarPublico(db, { sha256: 'a'.repeat(64) }), { autentico: false });
    await assert.rejects(Assin.verificarPublico(db, {}), { status: 400 });
    await assert.rejects(Assin.verificarPublico(db, { codigo: 'curto' }), { status: 400 });
    await assert.rejects(Assin.verificarPublico(db, { sha256: 'xyz' }), { status: 400 });
});

T('verificação pública: documento ainda não concluído (ou cancelado) não é autêntico', async () => {
    const d = await Assin.criar(db, { tenant: TN, titulo: 'Pendente', conteudo: 'Texto', criadoPor: 'usr_a', signatarios: [{ usuario_id: 'usr_b', papel: 'Parte' }] });
    await db.dbRun(`UPDATE documentos_assinatura SET codigo_verificacao = 'AAAA-BBBB-CCCC-DDDD', pdf_sha256 = ? WHERE id = ?`, ['b'.repeat(64), d.id]);
    assert.deepEqual(await Assin.verificarPublico(db, { codigo: 'AAAA-BBBB-CCCC-DDDD' }), { autentico: false });
    assert.deepEqual(await Assin.verificarPublico(db, { sha256: 'b'.repeat(64) }), { autentico: false });
});

T('verificação pública: trilha adulterada aparece como não íntegra, mas o documento segue autêntico', async () => {
    const doc = await assinarTudo('Termo adulterado', ['usr_a']);
    await db.dbRun(`UPDATE documento_eventos SET detalhe = 'alterado' WHERE documento_id = ? AND evento = 'leitura'`, [doc.id]);
    const r = await Assin.verificarPublico(db, { codigo: doc.codigo_verificacao });
    assert.equal(r.autentico, true);
    assert.equal(r.trilha_integra, false);
});

T('o PDF assinado e o e-mail de conclusão trazem o endereço de verificação', async () => {
    const doc = await assinarTudo('Termo com link', ['usr_b']);
    const url = Assin.urlDeVerificacao(doc.codigo_verificacao);
    assert.match(url, /\/crm\/verificar\.html\?c=/);
    const mail = emails.filter((m) => /Documento assinado: Termo com link/.test(m.subject)).at(-1);
    assert.ok(mail.text.includes(url) && mail.html.includes(url));
    const pdf = Buffer.from(doc.pdf_base64, 'base64');
    assert.ok(pdf.length > 1000);
});

T('rota pública POST /api/verificar: responde sem login, em JSON, sem cache, e limita consultas por IP', async () => {
    const express = require('express');
    const doc = await assinarTudo('Termo pela rota', ['usr_a']);
    const app = express();
    app.set('trust proxy', false);
    app.use('/api/verificar', require('../routes/verificar'));
    const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
    try {
        const url = `http://127.0.0.1:${srv.address().port}/api/verificar`;
        const post = (corpo) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
        const r = await post({ codigo: doc.codigo_verificacao });
        assert.equal(r.status, 200);
        assert.equal(r.headers.get('cache-control'), 'no-store');
        const j = await r.json();
        assert.equal(j.success, true);
        assert.equal(j.data.autentico, true);
        assert.equal((await post({ codigo: 'x' })).status, 400);
        let barrado = false;
        for (let i = 0; i < 40 && !barrado; i++) barrado = (await post({ codigo: '0000-0000-0000-0000' })).status === 429;
        assert.ok(barrado, 'depois de muitas consultas do mesmo IP, a rota barra com 429');
    } finally { srv.close(); }
});
