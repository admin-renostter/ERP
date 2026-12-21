// Assinatura própria: recusa com motivo, lembretes (dias 3, 6 e 9) e correção do e-mail do cliente.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const { disponivel, prepararBanco } = require('./_pg');
const Esteira = require('../services/contratos/esteira');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');
const Assinatura = require('../services/contratos/assinatura');
const Assin = require('../services/assinaturas');

const T = disponivel ? test : test.skip;
let banco, db;
const ANA = { id: 'usr_ana', nome: 'Ana', role: 'admin' };
const TN = 'tnt_default';
const emails = [];
const DIA = 86400000;
const mailer = { enviarEmail: async (m) => { emails.push(m); return { mode: 'smtp' }; } };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await Catalogo.garantirCatalogo(db, TN, Modelos.CLAUSULAS_INICIAIS);
    await Modelos.garantirModeloBase(db);
    await Catalogo.salvar(db, 'servicos', TN, { slug: 'manutencao_preventiva', nome: 'Manutenção Preventiva', unidade: 'aparelho', preco_base: 300, desconto_max_pct: 10 }, 'u');
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, endereco, cidade, estado, tenant_id) VALUES
        ('cli_r1', 'Padaria Um', 'um@x.com', '11.222.333/0001-81', 'Rua A, 1', 'São Paulo', 'SP', '${TN}'),
        ('cli_r2', 'Mercado Dois', 'dois@x.com', '529.982.247-25', 'Rua B, 2', 'São Paulo', 'SP', '${TN}'),
        ('cli_r3', 'Loja Tres', 'tres@x.com', '11.444.777/0001-61', 'Rua C, 3', 'São Paulo', 'SP', '${TN}'),
        ('cli_r4', 'Bar Quatro', 'quatro@x.com', '123.456.789-09', 'Rua D, 4', 'São Paulo', 'SP', '${TN}')`);
    await db.dbRun(`INSERT INTO usuarios (id, nome, email, username, password, role) VALUES ('usr_rep', 'Diretora', 'diretoria@renostter.com', 'diretoria@renostter.com', 'x', 'admin')`);
    const pdf = await PDFDocument.create();
    pdf.addPage([595, 842]).drawText('Contrato de teste');
    const PDF = Buffer.from(await pdf.save());
    Modelos.contratoParaPdf = async (_db, _t, id) => ({ pdf: PDF, nomeArquivo: `contrato-${id}.pdf` });
    Assinatura._usarMailer(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    process.env.CONTRATOS_REPRESENTANTE_EMAIL = 'diretoria@renostter.com';
    process.env.CONTRATOS_ASSINATURA_PROPRIA = 'true';
    process.env.CONTRATOS_COBRANCA_AUTO = 'false';
    process.env.ALERTAS_EMAIL = 'equipe@renostter.com';
});
after(async () => {
    Assinatura._usarMailer(null);
    delete process.env.CONTRATOS_REPRESENTANTE_EMAIL;
    delete process.env.ALERTAS_EMAIL;
    if (banco) await banco.descartar();
});

async function contratoEnviado(clienteId, opts = {}) {
    const r = await Esteira.criarRascunho(db, TN, { cliente_id: clienteId, tipo_contrato: 'pmoc', data_inicio: '2027-01-01',
        itens: [{ servico: 'manutencao_preventiva', quantidade: 2, preco_unitario: 300 }] }, ANA);
    await Esteira.submeter(db, TN, r.id, ANA);
    await Assinatura.enviarAoCliente(db, TN, r.id, ANA, opts);
    const pu = await db.dbGet(`SELECT id, cliente_id, email, nome FROM portal_users WHERE cliente_id = ?`, [clienteId]);
    return { id: r.id, pu };
}
const recuar = (id, dias) => db.dbRun(`UPDATE contratos SET enviado_em = ? WHERE id = ?`, [new Date(Date.now() - dias * DIA).toISOString(), id]);

T('recusa: exige motivo, volta o contrato para Pronto, cancela o documento e avisa equipe e CRM', async () => {
    const { id, pu } = await contratoEnviado('cli_r1');
    await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_r1', id });
    const c0 = await db.dbGet('SELECT assinatura_documento_id FROM contratos WHERE id = ?', [id]);
    await assert.rejects(Assinatura.recusarPropria(db, { portalUser: pu, clienteId: 'cli_r1', id, motivo: '  ', mailer }), { status: 400 });
    await assert.rejects(Assinatura.recusarPropria(db, { portalUser: { id: 'pu_outro' }, clienteId: 'cli_r2', id, motivo: 'não é meu', mailer }), { status: 404 });
    emails.length = 0;
    const r = await Assinatura.recusarPropria(db, { portalUser: pu, clienteId: 'cli_r1', id, motivo: 'O valor precisa de ajuste', ip: '200.1.2.3', mailer });
    assert.equal(r.resultado, 'recusado');
    const c = await db.dbGet('SELECT status, assinatura_documento_id, assinatura_modo FROM contratos WHERE id = ?', [id]);
    assert.equal(c.status, 'Pronto para envio');
    assert.equal(c.assinatura_documento_id, null);
    const doc = await db.dbGet('SELECT status FROM documentos_assinatura WHERE id = ?', [c0.assinatura_documento_id]);
    assert.equal(doc.status, 'cancelado');
    const ev = await db.dbAll(`SELECT evento, detalhe FROM documento_eventos WHERE documento_id = ? ORDER BY seq`, [c0.assinatura_documento_id]);
    assert.ok(ev.some((e) => e.evento === 'recusa' && /valor precisa de ajuste/.test(e.detalhe)));
    assert.equal(ev.filter((e) => e.evento === 'cancelado').length, 0, 'documento já cancelado pela recusa: sem evento duplicado');
    assert.equal((await Assin.verificarTrilha(db, c0.assinatura_documento_id, TN)).ok, true);
    const cev = await db.dbAll(`SELECT tipo, nota FROM contrato_eventos WHERE contrato_id = ?`, [id]);
    assert.ok(cev.some((e) => e.tipo === 'recusado' && /valor precisa de ajuste/.test(e.nota)));
    assert.ok(emails.some((m) => String(m.to).includes('equipe@renostter.com') && /recusado/i.test(m.subject)), 'equipe avisada por e-mail');
    // pode enviar de novo
    await Assinatura.enviarAoCliente(db, TN, id, ANA);
    assert.equal((await db.dbGet('SELECT status FROM contratos WHERE id = ?', [id])).status, 'Enviado');
});

T('recusa de documento interno: cancela e avisa quem criou', async () => {
    await db.dbRun(`INSERT INTO usuarios (id, nome, email, username, password, role) VALUES ('usr_k', 'Keven', 'keven@x.com', 'keven@x.com', 'x', 'admin')`);
    const d = await Assin.criar(db, { tenant: TN, titulo: 'Termo interno', conteudo: 'Texto do termo', criadoPor: 'usr_ana',
        signatarios: [{ usuario_id: 'usr_k', papel: 'Encarregado' }] });
    await Assin.enviar(db, d.id, TN, { mailer });
    await Assin.registrarLeitura(db, d.id, TN, 'usr_k');
    await assert.rejects(Assin.recusar(db, d.id, TN, 'usr_k', { motivo: 'não', mailer }), { status: 400 });
    await assert.rejects(Assin.recusar(db, d.id, TN, 'usr_rep', { motivo: 'não sou eu o signatário', mailer }), { status: 403 });
    await Assin.recusar(db, d.id, TN, 'usr_k', { motivo: 'Preciso revisar a cláusula 3', mailer });
    assert.equal((await db.dbGet('SELECT status FROM documentos_assinatura WHERE id = ?', [d.id])).status, 'cancelado');
    await assert.rejects(Assin.recusar(db, d.id, TN, 'usr_k', { motivo: 'de novo, sem efeito', mailer }), { status: 409 });
});

T('lembretes: dias 3, 6 e 9, uma vez cada, e param quando o cliente assina', async () => {
    const { id, pu } = await contratoEnviado('cli_r2');
    // a rotina varre todos os contratos: conta só os e-mails de lembrete deste cliente
    const rodar = async (dias, dest = 'dois@x.com') => {
        emails.length = 0;
        await Assinatura.lembrarAssinaturas(db, { agora: new Date(Date.now() + dias * DIA), mailer });
        return emails.filter((m) => /Lembrete/.test(m.subject) && m.to === dest).length;
    };
    assert.equal(await rodar(2), 0, 'dia 2: nada');
    assert.equal(await rodar(3.1), 1, 'dia 3: primeiro lembrete');
    assert.equal(await rodar(3.5), 0, 'mesmo dia: não repete');
    assert.equal(await rodar(6.2), 1, 'dia 6');
    assert.equal(await rodar(9.2), 1, 'dia 9');
    assert.equal(await rodar(9.9), 0, 'no máximo 3');
    assert.equal((await db.dbGet('SELECT assinatura_lembretes AS n FROM contratos WHERE id = ?', [id])).n, 3);
    const ev = await db.dbAll(`SELECT tipo FROM contrato_eventos WHERE contrato_id = ? AND tipo = 'lembrete_assinatura'`, [id]);
    assert.equal(ev.length, 3);

    // novo envio zera os lembretes; depois do aceite o lembrete vai ao cliente (Em assinatura)
    await Assinatura.cancelarEnvio(db, TN, id, ANA, 'ajuste');
    await Assinatura.enviarAoCliente(db, TN, id, ANA);
    assert.equal((await db.dbGet('SELECT assinatura_lembretes AS n FROM contratos WHERE id = ?', [id])).n, 0);
    await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_r2', id });
    assert.equal(await rodar(3.1), 1);
});

T('lembretes: depois que o cliente assina, o lembrete vai à Renostter; prazo curto não gera lembrete depois do vencimento', async () => {
    const { id, pu } = await contratoEnviado('cli_r3', { prazoDias: 5 });
    await Assinatura.aceitar(db, { portalUser: pu, clienteId: 'cli_r3', id });
    const c = await db.dbGet('SELECT assinatura_documento_id AS d FROM contratos WHERE id = ?', [id]);
    const cods = [];
    const m2 = { enviarEmail: async (m) => { emails.push(m); const x = /é (\d{6})\./.exec(m.text || ''); if (x) cods.push(x[1]); return { mode: 'smtp' }; } };
    await Assinatura.pedirCodigoPropria(db, { portalUser: pu, clienteId: 'cli_r3', id, mailer: m2 });
    await Assinatura.assinarPropria(db, { portalUser: pu, clienteId: 'cli_r3', id, codigo: cods.at(-1), nomeDigitado: 'Cliente Tres', concordo: true, mailer: m2 });
    const rodar = async (dias) => {
        emails.length = 0;
        await Assinatura.lembrarAssinaturas(db, { agora: new Date(Date.now() + dias * DIA), mailer });
        return emails.filter((m) => /Lembrete/.test(m.subject) && /Renostter/.test(m.subject) && String(m.html).includes(id));
    };
    const dia3 = await rodar(3.1);
    assert.equal(dia3.length, 1);
    assert.equal(dia3[0].to, 'diretoria@renostter.com');
    // prazo de 5 dias: só o lembrete do dia 3 existe (6 e 9 já passam do prazo)
    assert.equal((await rodar(6.5)).length, 0);
    assert.equal((await rodar(9.5)).length, 0);
    assert.equal((await db.dbGet('SELECT assinatura_lembretes AS n FROM contratos WHERE id = ?', [id])).n, 1);
    assert.ok(c.d);
});

T('lembretes de documentos internos: dias 3, 6 e 9 ao signatário da vez', async () => {
    const d = await Assin.criar(db, { tenant: TN, titulo: 'Termo de ciência', conteudo: 'Texto', criadoPor: 'usr_ana',
        signatarios: [{ usuario_id: 'usr_rep', papel: 'Ciente' }] });
    await Assin.enviar(db, d.id, TN, { mailer });
    emails.length = 0;
    assert.equal((await Assin.lembrarPendentes(db, { agora: new Date(Date.now() + 2 * DIA), mailer })).enviados, 0);
    assert.equal((await Assin.lembrarPendentes(db, { agora: new Date(Date.now() + 3.1 * DIA), mailer })).enviados, 1);
    assert.equal((await Assin.lembrarPendentes(db, { agora: new Date(Date.now() + 3.2 * DIA), mailer })).enviados, 0);
    assert.equal(emails.filter((m) => /Lembrete/.test(m.subject))[0].to, 'diretoria@renostter.com');
    assert.equal((await Assin.verificarTrilha(db, d.id, TN)).ok, true);
});

T('corrigir e-mail: só enquanto o cliente nunca entrou; troca o acesso, gera convite e reenvia', async () => {
    const { id, pu } = await contratoEnviado('cli_r4');
    emails.length = 0;
    await assert.rejects(Assinatura.corrigirEmailCliente(db, TN, id, 'invalido', ANA), { status: 422 });
    await assert.rejects(Assinatura.corrigirEmailCliente(db, TN, id, 'quatro@x.com', ANA), { code: 'EMAIL_IGUAL' });
    await assert.rejects(Assinatura.corrigirEmailCliente(db, TN, id, 'um@x.com', ANA), { code: 'PORTAL_EMAIL_EM_USO' });
    const antigoToken = (await db.dbGet('SELECT password_reset_token AS t FROM portal_users WHERE id = ?', [pu.id])).t;
    const r = await Assinatura.corrigirEmailCliente(db, TN, id, ' Correto@X.com ', ANA);
    assert.equal(r.email, 'smtp');
    const novo = await db.dbGet('SELECT email, email_verificado, password_reset_token AS t FROM portal_users WHERE id = ?', [pu.id]);
    assert.equal(novo.email, 'correto@x.com');
    assert.notEqual(novo.t, antigoToken, 'convite novo');
    assert.equal((await db.dbGet('SELECT enviado_para FROM contratos WHERE id = ?', [id])).enviado_para, 'correto@x.com');
    const mail = emails.find((m) => m.to === 'correto@x.com');
    assert.ok(mail && mail.html.includes(novo.t), 'e-mail com o novo convite');
    assert.ok((await db.dbAll('SELECT tipo FROM contrato_eventos WHERE contrato_id = ?', [id])).some((e) => e.tipo === 'email_corrigido'));
    // depois do primeiro login não corrige mais
    await db.dbRun(`UPDATE portal_users SET ultimo_login_at = CURRENT_TIMESTAMP WHERE id = ?`, [pu.id]);
    await assert.rejects(Assinatura.corrigirEmailCliente(db, TN, id, 'outro@x.com', ANA), { code: 'PORTAL_JA_ACESSOU' });
    // fora de "Enviado" não corrige
    await Assinatura.aceitar(db, { portalUser: { ...pu, email: 'correto@x.com' }, clienteId: 'cli_r4', id });
    await assert.rejects(Assinatura.corrigirEmailCliente(db, TN, id, 'outro@x.com', ANA), { code: 'ESTADO_INVALIDO' });
});
