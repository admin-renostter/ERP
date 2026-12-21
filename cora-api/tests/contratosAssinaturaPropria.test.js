// Contratos, fase 3 (assinatura própria): cliente assina no portal, Renostter no ERP, contrato fica Ativo.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { PDFDocument } = require('pdf-lib');
const { disponivel, prepararBanco } = require('./_pg');
const Esteira = require('../services/contratos/esteira');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');
const Assinatura = require('../services/contratos/assinatura');
const Assin = require('../services/assinaturas');

const T = disponivel ? test : test.skip;
let banco, db, PDF_ENVIADO;
const ANA = { id: 'usr_ana', nome: 'Ana', role: 'admin' };
const TN = 'tnt_default';
const emails = [];
const codigos = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await Catalogo.garantirCatalogo(db, TN, Modelos.CLAUSULAS_INICIAIS);
    await Modelos.garantirModeloBase(db);
    await Catalogo.salvar(db, 'servicos', TN, { slug: 'manutencao_preventiva', nome: 'Manutenção Preventiva', unidade: 'aparelho', preco_base: 300, desconto_max_pct: 10 }, 'u');
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, endereco, cidade, estado, tenant_id) VALUES
        ('cli_a', 'Padaria Boa', 'pb@x.com', '11.222.333/0001-81', 'Rua A, 1', 'São Paulo', 'SP', '${TN}'),
        ('cli_b', 'Mercado Bom', 'mb@x.com', '529.982.247-25', 'Rua B, 2', 'São Paulo', 'SP', '${TN}')`);
    await db.dbRun(`INSERT INTO usuarios (id, nome, email, username, password, role) VALUES ('usr_rep', 'Diretora', 'diretoria@renostter.com', 'diretoria@renostter.com', 'x', 'admin')`);
    const pdf = await PDFDocument.create();
    pdf.addPage([595, 842]).drawText('Contrato de teste');
    PDF_ENVIADO = Buffer.from(await pdf.save());
    Modelos.contratoParaPdf = async (_db, _t, id) => ({ pdf: PDF_ENVIADO, nomeArquivo: `contrato-${id}.pdf` });
    const envio = async (m) => {
        emails.push(m);
        const x = /é (\d{6})\./.exec(m.text || '');
        if (x) codigos.push(x[1]);
        return { mode: 'smtp' };
    };
    Assinatura._usarMailer(envio);
    process.env.CONTRATOS_REPRESENTANTE_EMAIL = 'diretoria@renostter.com';
    process.env.CONTRATOS_ASSINATURA_PROPRIA = 'true';
    process.env.CONTRATOS_COBRANCA_AUTO = 'false';
});
after(async () => {
    Assinatura._usarMailer(null);
    delete process.env.CONTRATOS_REPRESENTANTE_EMAIL;
    if (banco) await banco.descartar();
});

async function contratoEnviado(clienteId) {
    const r = await Esteira.criarRascunho(db, TN, { cliente_id: clienteId, tipo_contrato: 'pmoc', data_inicio: '2027-01-01',
        itens: [{ servico: 'manutencao_preventiva', quantidade: 2, preco_unitario: 300 }] }, ANA);
    await Esteira.submeter(db, TN, r.id, ANA);
    await Assinatura.enviarAoCliente(db, TN, r.id, ANA);
    const pu = await db.dbGet(`SELECT id, cliente_id, email, nome FROM portal_users WHERE cliente_id = ?`, [clienteId]);
    return { id: r.id, pu };
}

T('cliente assina no portal, Renostter assina no ERP e o contrato fica Ativo com PDF assinado', async () => {
    const { id, pu } = await contratoEnviado('cli_a');
    const ac = await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_a', id, ip: '200.1.2.3', userAgent: 'teste' });
    assert.equal(ac.modo, 'propria');
    assert.equal(ac.status, 'Em assinatura');
    const again = await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_a', id });
    assert.equal(again.repetido, true);
    let c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [id]);
    assert.equal(c.assinatura_modo, 'propria');
    assert.ok(c.assinatura_documento_id);
    assert.equal(c.autentique_document_id, null, 'não usa a Autentique');
    const docId = c.assinatura_documento_id;

    const lido = await Assin.pdfDoContrato(db, docId, TN);
    assert.deepEqual(lido.buffer, PDF_ENVIADO, 'quem assina pela Renostter lê o mesmo PDF que o cliente aceitou');

    // a Renostter só assina depois do cliente
    await assert.rejects(Assin.pedirCodigo(db, docId, TN, 'usr_rep', { mailer: { enviarEmail: async () => ({}) } }), { status: 403 });

    // cliente: código por e-mail e assinatura
    const antes = codigos.length;
    const cod = await Assinatura.pedirCodigoPropria(db, { portalUser: pu, clienteId: 'cli_a', id });
    assert.ok(cod.ok);
    assert.equal(codigos.length, antes + 1);
    await assert.rejects(Assinatura.assinarPropria(db, { portalUser: pu, clienteId: 'cli_a', id, codigo: '000000', nomeDigitado: 'Maria da Padaria', concordo: true }), { status: 401 });
    const sit = await Assinatura.assinarPropria(db, { portalUser: pu, clienteId: 'cli_a', id, codigo: codigos.at(-1), nomeDigitado: 'Maria da Padaria', concordo: true, ip: '200.1.2.3' });
    assert.equal(sit.cliente_assinou, true);
    assert.equal(sit.renostter_assinou, false);
    c = await db.dbGet('SELECT status FROM contratos WHERE id = ?', [id]);
    assert.equal(c.status, 'Em assinatura', 'ainda falta a Renostter');
    assert.ok(emails.some((m) => m.to === 'diretoria@renostter.com'), 'a Renostter recebe o aviso depois do cliente');

    // Renostter: lê, pede código e assina no ERP
    await Assin.registrarLeitura(db, docId, TN, 'usr_rep');
    await Assin.pedirCodigo(db, docId, TN, 'usr_rep', { mailer: { enviarEmail: async (m) => { emails.push(m); codigos.push(/é (\d{6})\./.exec(m.text)[1]); return { mode: 'smtp' }; } } });
    await Assin.assinar(db, docId, TN, 'usr_rep', { codigo: codigos.at(-1), nomeDigitado: 'Diretora Renostter', concordo: true, ip: '10.0.0.1', mailer: { enviarEmail: async (m) => { emails.push(m); return { mode: 'smtp' }; } } });

    c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [id]);
    assert.equal(c.status, 'Ativo');
    assert.ok(c.assinado_em);
    const assinado = await Assinatura.documento(db, id, 'assinado');
    assert.ok(assinado, 'PDF assinado guardado no contrato');
    const pdf = await PDFDocument.load(assinado.pdf);
    assert.equal(pdf.getPageCount(), 2, 'PDF enviado + página de registro de assinaturas');
    const portal = await Assinatura.pdfParaCliente(db, 'cli_a', id);
    assert.deepEqual(portal.pdf, assinado.pdf, 'cliente baixa o assinado');
    const ev = await db.dbAll(`SELECT tipo FROM contrato_eventos WHERE contrato_id = ?`, [id]);
    assert.ok(ev.some((e) => e.tipo === 'assinado'));
    const doc = await db.dbGet('SELECT status, hash_conteudo FROM documentos_assinatura WHERE id = ?', [docId]);
    assert.equal(doc.status, 'concluido');
    assert.equal(doc.hash_conteudo, crypto.createHash('sha256').update(PDF_ENVIADO).digest('hex'), 'assina o hash do PDF enviado');
});

T('outro cliente não assina nem vê a assinatura do contrato alheio', async () => {
    const { id } = await contratoEnviado('cli_b');
    const pu = await db.dbGet(`SELECT id, cliente_id, email, nome FROM portal_users WHERE cliente_id = 'cli_b'`);
    await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_b', id });
    const intruso = { id: 'pu_x', email: 'x@x.com', nome: 'X', cliente_id: 'cli_a' };
    await assert.rejects(Assinatura.situacaoPropria(db, 'cli_a', id), { code: 'NAO_ENCONTRADO' });
    await assert.rejects(Assinatura.pedirCodigoPropria(db, { portalUser: intruso, clienteId: 'cli_a', id }), { code: 'NAO_ENCONTRADO' });
});

T('cancelar o envio cancela a assinatura própria e permite enviar de novo', async () => {
    const { id, pu } = await contratoEnviado('cli_b');
    await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_b', id });
    const c = await db.dbGet('SELECT assinatura_documento_id FROM contratos WHERE id = ?', [id]);
    await Assinatura.cancelarEnvio(db, TN, id, ANA, 'cliente pediu ajuste');
    const depois = await db.dbGet('SELECT status, assinatura_modo, assinatura_documento_id FROM contratos WHERE id = ?', [id]);
    assert.equal(depois.status, 'Pronto para envio');
    assert.equal(depois.assinatura_modo, null);
    assert.equal(depois.assinatura_documento_id, null);
    const doc = await db.dbGet('SELECT status FROM documentos_assinatura WHERE id = ?', [c.assinatura_documento_id]);
    assert.equal(doc.status, 'cancelado');
    await Assinatura.enviarAoCliente(db, TN, id, ANA);
    const novo = await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_b', id });
    assert.equal(novo.modo, 'propria');
    assert.notEqual(novo.documento_id, c.assinatura_documento_id, 'novo documento, novo código');
});

T('sem usuário para o e-mail do representante, cai na Autentique', async () => {
    process.env.CONTRATOS_REPRESENTANTE_EMAIL = 'ninguem@renostter.com';
    try { assert.equal(await Assinatura.representantePropria(db), null); }
    finally { process.env.CONTRATOS_REPRESENTANTE_EMAIL = 'diretoria@renostter.com'; }
    process.env.CONTRATOS_ASSINATURA_PROPRIA = 'false';
    try { assert.equal(await Assinatura.representantePropria(db), null); }
    finally { process.env.CONTRATOS_ASSINATURA_PROPRIA = 'true'; }
    assert.equal((await Assinatura.representantePropria(db)).id, 'usr_rep');
});

T('editar contrato em assinatura: exige motivo, cancela as assinaturas, avisa o cliente e deixa editar', async () => {
    const { id, pu } = await contratoEnviado('cli_a');
    await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_a', id });
    const c = await db.dbGet('SELECT assinatura_documento_id FROM contratos WHERE id = ?', [id]);
    // o cliente já assinou, falta a Renostter
    await Assinatura.pedirCodigoPropria(db, { portalUser: pu, clienteId: 'cli_a', id });
    await Assinatura.assinarPropria(db, { portalUser: pu, clienteId: 'cli_a', id, codigo: codigos.at(-1), nomeDigitado: 'Maria da Padaria', concordo: true });

    await assert.rejects(Assinatura.reabrirParaEdicao(db, TN, id, ANA, ' '), { code: 'MOTIVO_OBRIGATORIO' });
    const antes = emails.length;
    const r = await Assinatura.reabrirParaEdicao(db, TN, id, ANA, 'cliente pediu desconto no 2º aparelho');
    assert.equal(r.painel.contrato.status, 'Pronto para envio');
    assert.equal(r.email, 'smtp');
    const aviso = emails.slice(antes).find((m) => m.to === 'pb@x.com');
    assert.ok(aviso, 'cliente avisado');
    assert.match(aviso.text, /não valem mais/);
    assert.match(aviso.text, /desconto no 2º aparelho/);
    const doc = await db.dbGet('SELECT status FROM documentos_assinatura WHERE id = ?', [c.assinatura_documento_id]);
    assert.equal(doc.status, 'cancelado', 'a assinatura que já tinha o cliente não vale mais');
    const ev = await db.dbAll(`SELECT tipo, nota FROM contrato_eventos WHERE contrato_id = ?`, [id]);
    assert.ok(ev.some((e) => e.tipo === 'edicao_reaberta' && /desconto/.test(e.nota)), 'motivo no histórico');

    // agora edita (volta para rascunho) e pode enviar de novo
    const salvo = await Esteira.salvarRascunho(db, TN, id, { observacoes: 'desconto aplicado' }, ANA);
    assert.equal(salvo.contrato.status, 'Rascunho');
    // já editável: não faz nada
    const de_novo = await Assinatura.reabrirParaEdicao(db, TN, id, ANA, '');
    assert.equal(de_novo.jaEditavel, true);
});

T('contrato ativo não é reaberto: a alteração vai por termo aditivo', async () => {
    const ativo = await db.dbGet(`SELECT id FROM contratos WHERE status = 'Ativo' LIMIT 1`);
    assert.ok(ativo, 'o primeiro teste deixou um contrato ativo');
    await assert.rejects(Assinatura.reabrirParaEdicao(db, TN, ativo.id, ANA, 'mudar valor'), { code: 'ESTADO_INVALIDO', message: /termo aditivo/ });
});

// ── prazo configurável de assinatura ─────────────────────────────────────────────────────────────────────
async function pronto(clienteId) {
    const r = await Esteira.criarRascunho(db, TN, { cliente_id: clienteId, tipo_contrato: 'pmoc', data_inicio: '2027-01-01',
        itens: [{ servico: 'manutencao_preventiva', quantidade: 1, preco_unitario: 300 }] }, ANA);
    await Esteira.submeter(db, TN, r.id, ANA);
    return r.id;
}
const statusDe = async (id) => (await db.dbGet(`SELECT status, assinatura_prazo_dias FROM contratos WHERE id = ?`, [id]));

T('prazo: o escolhido no envio vence no dia certo e o padrão de 10 dias continua valendo para os demais', async () => {
    delete process.env.CONTRATOS_PRAZO_ASSINATURA_DIAS;
    const curto = await pronto('cli_a'); const padrao = await pronto('cli_b');
    await Assinatura.enviarAoCliente(db, TN, curto, ANA, { prazoDias: 5 });
    await Assinatura.enviarAoCliente(db, TN, padrao, ANA);
    assert.equal((await statusDe(curto)).assinatura_prazo_dias, 5);
    assert.equal((await statusDe(padrao)).assinatura_prazo_dias, null);
    const enviadoHa = async (id, dias) => db.dbRun(`UPDATE contratos SET enviado_em = ? WHERE id = ?`, [new Date(Date.now() - dias * 86400000).toISOString(), id]);
    await enviadoHa(curto, 4.9); await enviadoHa(padrao, 9);
    await Assinatura.expirarVencidos(db);
    assert.equal((await statusDe(curto)).status, Esteira.ESTADOS.ENVIADO, 'ainda dentro dos 5 dias');
    await enviadoHa(curto, 5.1);
    await Assinatura.expirarVencidos(db);
    assert.equal((await statusDe(curto)).status, Esteira.ESTADOS.PRONTO, 'passou dos 5 dias');
    assert.equal((await statusDe(padrao)).status, Esteira.ESTADOS.ENVIADO, 'o de prazo padrão ainda não passou de 10');
    await enviadoHa(padrao, 10.1);
    await Assinatura.expirarVencidos(db);
    assert.equal((await statusDe(padrao)).status, Esteira.ESTADOS.PRONTO);
});

T('prazo: a chave de configuração muda o padrão e valores inválidos são recusados', async () => {
    const id = await pronto('cli_a');
    for (const ruim of [0, -3, 91, 2.5, 'abc']) {
        await assert.rejects(Assinatura.enviarAoCliente(db, TN, id, ANA, { prazoDias: ruim }), { status: 400 });
    }
    assert.equal((await statusDe(id)).status, Esteira.ESTADOS.PRONTO, 'prazo inválido não envia o contrato');
    process.env.CONTRATOS_PRAZO_ASSINATURA_DIAS = '3';
    assert.equal(Assinatura.prazoPadrao(), 3);
    process.env.CONTRATOS_PRAZO_ASSINATURA_DIAS = '999';
    assert.equal(Assinatura.prazoPadrao(), 10, 'valor fora de 1 a 90 volta para 10');
    delete process.env.CONTRATOS_PRAZO_ASSINATURA_DIAS;
    emails.length = 0;
    await Assinatura.enviarAoCliente(db, TN, id, ANA, { prazoDias: 7 });
    assert.match(emails.find((e) => /disponível para conferência/.test(e.subject)).html, /vence em 7 dias/);
    const painel = await Esteira.painel(db, TN, id);
    assert.equal(Assinatura.prazoDoContrato(painel.contrato), 7);
});
