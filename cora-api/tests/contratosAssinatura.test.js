// Contratos, fase 3: envio ao cliente, aceite no portal, Autentique e PDF assinado no portal.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { disponivel, prepararBanco } = require('./_pg');
const Esteira = require('../services/contratos/esteira');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');
const Assinatura = require('../services/contratos/assinatura');

const T = disponivel ? test : test.skip;
let banco, db;
const ANA = { id: 'usr_ana', nome: 'Ana', role: 'admin' };
const TN = 'tnt_default';
const PDF_ENVIADO = Buffer.from('%PDF-1.4 contrato enviado');
const PDF_ASSINADO = Buffer.from('%PDF-1.4 contrato assinado');

/** Autentique simulada: guarda o que recebeu e responde como a real. */
function autentiqueFalsa() {
    const f = {
        isMock: false, criados: [], apagados: [], situacao: {},
        async createDocumentFromPdf({ name, pdf, signers }) {
            const id = 'doc_' + crypto.randomBytes(4).toString('hex');
            f.criados.push({ id, name, pdf, signers });
            f.situacao[id] = signers.map((s) => ({ email: s.email, acao: 'SIGN', assinou: false, recusou: false }));
            return { id, signatures: signers.map((s) => ({ email: s.email, link: `https://assina.ae/${id}/${s.email}` })) };
        },
        async getDocumentFiles(id) {
            const sigs = f.situacao[id] || [];
            return { original: null, signed: sigs.length && sigs.every((s) => s.assinou) ? `https://api.autentique.com.br/${id}/assinado.pdf` : null, signatures: sigs };
        },
        async deleteDocument(id) { f.apagados.push(id); return true; },
        async baixarArquivo() { return PDF_ASSINADO; },
    };
    return f;
}

const emails = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    require('../services/ouvintes').registrarOuvintes();
    await Catalogo.garantirCatalogo(db, TN, Modelos.CLAUSULAS_INICIAIS);
    await Modelos.garantirModeloBase(db);
    await Catalogo.salvar(db, 'servicos', TN, { slug: 'manutencao_preventiva', nome: 'Manutenção Preventiva', unidade: 'aparelho', preco_base: 300, desconto_max_pct: 10 }, 'u');
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, endereco, cidade, estado, tenant_id) VALUES
        ('cli_a', 'Padaria Boa', 'pb@x.com', '11.222.333/0001-81', 'Rua A, 1', 'São Paulo', 'SP', '${TN}'),
        ('cli_b', 'Mercado Bom', 'mb@x.com', '529.982.247-25', 'Rua B, 2', 'São Paulo', 'SP', '${TN}')`);
    // sem navegador nos testes: o PDF do modelo e um PDF fixo
    Modelos.contratoParaPdf = async (_db, _t, id) => ({ pdf: PDF_ENVIADO, nomeArquivo: `contrato-${id}.pdf` });
    Assinatura._usarMailer(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    process.env.CONTRATOS_REPRESENTANTE_EMAIL = 'diretoria@renostter.com';
    process.env.CONTRATOS_REPRESENTANTE_NOME = 'Renostter';
    process.env.CONTRATOS_COBRANCA_AUTO = 'false'; // a cobrança automática (fase 5a) tem os próprios testes (asaas.test.js)
});
after(async () => {
    Assinatura._usarAutentique(null);
    Assinatura._usarMailer(null);
    if (banco) await banco.descartar();
});

async function contratoPronto(clienteId) {
    const r = await Esteira.criarRascunho(db, TN, { cliente_id: clienteId, tipo_contrato: 'pmoc', data_inicio: '2027-01-01',
        itens: [{ servico: 'manutencao_preventiva', quantidade: 2, preco_unitario: 300 }] }, ANA);
    const p = await Esteira.submeter(db, TN, r.id, ANA);
    assert.equal(p.contrato.status, 'Pronto para envio');
    return r.id;
}

async function usuarioDoPortal(clienteId) {
    return db.dbGet(`SELECT id, cliente_id, email, nome, password_reset_token FROM portal_users WHERE cliente_id = ?`, [clienteId]);
}

T('enviar -> aceite no portal -> Autentique -> assinado: ativo e PDF assinado no portal', async () => {
    const at = autentiqueFalsa();
    Assinatura._usarAutentique(at);
    const id = await contratoPronto('cli_a');

    const r = await Assinatura.enviarAoCliente(db, TN, id, ANA);
    assert.equal(r.painel.contrato.status, 'Enviado');
    assert.equal(r.acessoNovo, true, 'cliente sem acesso ganha usuario no portal');
    const pu = await usuarioDoPortal('cli_a');
    assert.equal(pu.email, 'pb@x.com');
    assert.ok(pu.password_reset_token, 'convite para criar a senha');
    const mail = emails.at(-1);
    assert.equal(mail.to, 'pb@x.com');
    assert.ok(mail.html.includes(`#redefinir=${pu.password_reset_token}`), 'link de criar senha no e-mail');
    await assert.rejects(Esteira.salvarRascunho(db, TN, id, { titulo: 'x' }, ANA), { code: 'NAO_EDITAVEL' });

    // o cliente ve o PDF enviado; outro cliente nao
    assert.deepEqual((await Assinatura.pdfParaCliente(db, 'cli_a', id)).pdf, PDF_ENVIADO);
    await assert.rejects(Assinatura.pdfParaCliente(db, 'cli_b', id), { code: 'NAO_ENCONTRADO' });

    const ac = await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_a', id, ip: '200.1.2.3', userAgent: 'teste' });
    assert.equal(ac.status, 'Em assinatura');
    assert.equal(ac.link, `https://assina.ae/${at.criados[0].id}/pb@x.com`);
    assert.equal(at.criados.length, 1);
    assert.deepEqual(at.criados[0].signers.map((s) => s.email), ['pb@x.com', 'diretoria@renostter.com']);
    assert.deepEqual(at.criados[0].pdf, PDF_ENVIADO, 'assina exatamente o PDF enviado');
    const again = await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_a', id });
    assert.equal(again.repetido, true, 'segundo clique devolve o mesmo link');
    assert.equal(at.criados.length, 1, 'sem documento duplicado');

    let c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [id]);
    const aceite = JSON.parse(c.aceite_json);
    assert.equal(aceite.ip, '200.1.2.3');
    assert.equal(aceite.sha256_pdf, crypto.createHash('sha256').update(PDF_ENVIADO).digest('hex'));

    // so o cliente assinou: continua em assinatura
    const doc1 = at.criados[0].id;
    at.situacao[doc1][0].assinou = true;
    assert.equal((await Assinatura.verificarNaAutentique(db, { contrato: c })).resultado, 'pendente');
    at.situacao[doc1][1].assinou = true;
    const fim = await Assinatura.concluir(db, { contrato: c, urlAssinado: `https://api.autentique.com.br/${doc1}/assinado.pdf` });
    assert.equal(fim.resultado, 'assinado');
    c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [id]);
    assert.equal(c.status, 'Ativo');
    assert.ok(c.assinado_em);
    assert.equal((await Assinatura.concluir(db, { contrato: c })).resultado, 'duplicado', 'webhook repetido nao refaz');
    assert.deepEqual((await Assinatura.pdfParaCliente(db, 'cli_a', id)).pdf, PDF_ASSINADO, 'portal entrega o assinado');

    const lista = await require('../services/PortalService').getContracts(pu.id);
    const noPortal = lista.find((x) => x.id === id);
    assert.equal(noPortal.status, 'Ativo');
    assert.equal(Number(noPortal.tem_assinado), 1);

    const eventos = (await Esteira.painel(db, TN, id)).eventos.map((e) => e.tipo).reverse();
    // fase 5b: contrato PMOC ativo já agenda as visitas preventivas
    assert.deepEqual(eventos.filter((t) => !t.startsWith('implantacao')), ['criado', 'submetido', 'enviado', 'aceite', 'autentique_criado', 'assinado', 'visitas_agendadas']);
    assert.ok(eventos.includes('implantacao_iniciada'), 'fase E: a implantação começa na assinatura');
    assert.equal((await Assinatura.usoDoMes(db)).usados >= 1, true);
});

T('recusa, cancelamento e prazo voltam para "Pronto para envio" e invalidam o link', async () => {
    const at = autentiqueFalsa();
    Assinatura._usarAutentique(at);
    const id = await contratoPronto('cli_b');
    await Assinatura.enviarAoCliente(db, TN, id, ANA);
    const pu = await usuarioDoPortal('cli_b');
    await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_b', id });
    let c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [id]);
    const docRecusado = c.autentique_document_id;
    at.situacao[docRecusado][0].recusou = true;
    assert.equal((await Assinatura.verificarNaAutentique(db, { contrato: c })).resultado, 'recusado');
    c = await db.dbGet('SELECT * FROM contratos WHERE id = ?', [id]);
    assert.equal(c.status, 'Pronto para envio');
    assert.equal(c.autentique_document_id, null);
    assert.deepEqual(at.apagados, [docRecusado]);

    // cancelar o envio pela equipe
    await Assinatura.enviarAoCliente(db, TN, id, ANA);
    assert.equal((await Assinatura.cancelarEnvio(db, TN, id, ANA, 'valor errado')).painel.contrato.status, 'Pronto para envio');
    await assert.rejects(Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_b', id }), { code: 'ESTADO_INVALIDO' });

    // prazo vencido
    await Assinatura.enviarAoCliente(db, TN, id, ANA);
    await db.dbRun(`UPDATE contratos SET enviado_em = ? WHERE id = ?`, [new Date(Date.now() - 11 * 86400000), id]);
    const ex = await Assinatura.expirarVencidos(db);
    assert.equal(ex.expirados, 1);
    assert.equal((await db.dbGet('SELECT status FROM contratos WHERE id = ?', [id])).status, 'Pronto para envio');
});

T('Autentique fora do ar ou limite do plano gratis: aceite nao trava o contrato', async () => {
    const at = autentiqueFalsa();
    at.createDocumentFromPdf = async () => { throw new Error('HTTP 503'); };
    Assinatura._usarAutentique(at);
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, endereco, cidade, estado, tenant_id) VALUES
        ('cli_c', 'Loja C', 'lc@x.com', '11.222.333/0001-81', 'Rua C', 'São Paulo', 'SP', '${TN}')`);
    const id = await contratoPronto('cli_c');
    await Assinatura.enviarAoCliente(db, TN, id, ANA);
    const pu = await usuarioDoPortal('cli_c');
    await assert.rejects(Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_c', id }), { code: 'AUTENTIQUE_FALHOU' });
    let c = await db.dbGet('SELECT status, assinatura_erro FROM contratos WHERE id = ?', [id]);
    assert.equal(c.status, 'Enviado', 'volta para o cliente tentar de novo');
    assert.match(c.assinatura_erro, /503/);

    process.env.AUTENTIQUE_LIMITE_MENSAL = '1';
    Assinatura._usarAutentique(autentiqueFalsa());
    await assert.rejects(Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_c', id }), { code: 'LIMITE_AUTENTIQUE' });
    delete process.env.AUTENTIQUE_LIMITE_MENSAL;
    c = await db.dbGet('SELECT status FROM contratos WHERE id = ?', [id]);
    assert.equal(c.status, 'Enviado');
});

T('webhook: passa pelo router do RH, conclui o contrato do cliente e confere o HMAC', async () => {
    const express = require('express');
    const at = autentiqueFalsa();
    Assinatura._usarAutentique(at);
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, endereco, cidade, estado, tenant_id) VALUES
        ('cli_w', 'Loja W', 'lw@x.com', '11.222.333/0001-81', 'Rua W', 'São Paulo', 'SP', '${TN}')`);
    const id = await contratoPronto('cli_w');
    await Assinatura.enviarAoCliente(db, TN, id, ANA);
    await Assinatura.aceitar(db, { portalUser: await usuarioDoPortal('cli_w'), clienteId: 'cli_w', id });
    const docId = (await db.dbGet('SELECT autentique_document_id FROM contratos WHERE id = ?', [id])).autentique_document_id;

    const app = express();
    app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));
    app.use('/wh', require('../routes/rh-autentique-webhook'));
    app.use('/wh', require('../routes/contratos-autentique-webhook'));
    app.use('/wh', (_req, res) => res.json({ antigo: true }));
    const srv = app.listen(0);
    const url = `http://127.0.0.1:${srv.address().port}/wh`;
    process.env.AUTENTIQUE_WEBHOOK_SECRET = 'segredo-teste';
    const enviar = (corpo, assinar = true) => {
        const raw = JSON.stringify(corpo);
        const sig = crypto.createHmac('sha256', assinar ? 'segredo-teste' : 'errado').update(raw).digest('hex');
        return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-autentique-signature': sig }, body: raw });
    };
    try {
        const evento = { event: { type: 'document.finished', data: { object: 'document', id: docId, files: { signed: 'https://api.autentique.com.br/x.pdf' } } } };
        assert.equal((await enviar(evento, false)).status, 401);
        const outro = await (await enviar({ event: { type: 'document.finished', data: { id: 'doc_de_ninguem' } } })).json();
        assert.equal(outro.antigo, true, 'documento desconhecido segue para os webhooks antigos');
        const r = await (await enviar(evento)).json();
        assert.equal(r.resultado, 'assinado');
        assert.equal((await db.dbGet('SELECT status FROM contratos WHERE id = ?', [id])).status, 'Ativo');
    } finally {
        srv.close();
        delete process.env.AUTENTIQUE_WEBHOOK_SECRET;
    }
});

T('e-mail do cliente ja usado no portal de outro cliente bloqueia o envio', async () => {
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, endereco, cidade, estado, tenant_id) VALUES
        ('cli_d', 'Filial', 'pb@x.com', '11.222.333/0001-81', 'Rua D', 'São Paulo', 'SP', '${TN}')`);
    const id = await contratoPronto('cli_d');
    await assert.rejects(Assinatura.enviarAoCliente(db, TN, id, ANA), { code: 'PORTAL_EMAIL_EM_USO' });
    assert.equal((await db.dbGet('SELECT status FROM contratos WHERE id = ?', [id])).status, 'Pronto para envio');
});
