// Contratos, fase 4: termo aditivo (aceite no portal), reajuste anual pelo IPCA, renovação, avisos e pedidos do portal.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');
const Alt = require('../services/contratos/alteracoes');

const T = disponivel ? test : test.skip;
let banco, db;
const TN = 'tnt_default';
const ANA = { id: 'usr_ana', nome: 'Ana', role: 'admin' };
const BETO = { id: 'usr_beto', nome: 'Beto', role: 'admin' };
const SUPER = { id: 'usr_s', nome: 'Sol', role: 'superadmin' };
const AGORA = new Date('2026-12-01T13:00:00Z');
const emails = [];
const itens = (q) => JSON.stringify([{ servico: 'manutencao_preventiva', nome: 'Manutenção Preventiva', unidade: 'aparelho', quantidade: q, preco_unitario: 300, desconto_pct: 0, subtotal: 300 * q }]);
const dia = (v) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const para = (txt) => emails.filter((m) => m.to.includes(txt));

async function portalUserDe(cliente) {
    return db.dbGet('SELECT id, email, nome FROM portal_users WHERE cliente_id = ?', [cliente]);
}

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await Catalogo.garantirCatalogo(db, TN, Modelos.CLAUSULAS_INICIAIS);
    await Catalogo.salvar(db, 'servicos', TN, { slug: 'manutencao_preventiva', nome: 'Manutenção Preventiva', unidade: 'aparelho', preco_base: 300, desconto_max_pct: 10 }, 'u');
    await Catalogo.salvar(db, 'servicos', TN, { slug: 'higienizacao', nome: 'Higienização', unidade: 'aparelho', preco_base: 150, desconto_max_pct: 10 }, 'u');
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, tenant_id) VALUES
        ('cli_a', 'Padaria Boa', 'pb@x.com', '11.222.333/0001-81', '${TN}'), ('cli_b', 'Mercado Bom', 'mb@x.com', '529.982.247-25', '${TN}'),
        ('cli_c', 'Clínica Sol', 'cs@x.com', '529.982.247-25', '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, renovacao_automatica, itens_json, tenant_id) VALUES
        ('CT-A', 'cli_a', 'Preventiva', 'manutencao_preventiva', 600, 'monthly', 'Ativo', '2026-06-01', '2027-05-31', 0, ?, '${TN}'),
        ('CT-R', 'cli_b', 'PMOC', 'pmoc', 900, 'quarterly', 'Ativo', '2025-12-20', '2027-12-19', 1, ?, '${TN}'),
        ('CT-AUTO', 'cli_b', 'Higienização', 'higienizacao', 300, 'monthly', 'Ativo', '2025-11-15', '2026-11-14', 1, '[]', '${TN}'),
        ('CT-V', 'cli_c', 'Preventiva', 'manutencao_preventiva', 300, 'monthly', 'Ativo', '2026-01-10', '2026-12-26', 0, ?, '${TN}')`, [itens(2), itens(3), itens(1)]);
    Alt._usarMailer(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    Alt._usarIndice(async () => Array.from({ length: 12 }, (_, i) => ({ data: `01/${String(i + 1).padStart(2, '0')}/2026`, valor: '0.50' })));
    process.env.CONTRATOS_AVISOS_EMAIL = 'equipe@renostter.com';
});
after(async () => {
    Alt._usarMailer(null); Alt._usarIndice(null);
    delete process.env.CONTRATOS_AVISOS_EMAIL;
    if (banco) await banco.descartar();
});

T('aditivo: quem criou não aprova; outro Admin aprova, PDF vai ao portal, cliente aceita e o contrato muda', async () => {
    const a = await Alt.criar(db, TN, 'CT-A', { tipo: 'aditivo', descricao: 'Inclusão de 1 aparelho na sala de reuniões.', itens: JSON.parse(itens(3)) }, ANA);
    assert.equal(a.status, 'aguardando_aprovacao');
    assert.equal(a.numero, 1);
    assert.equal(a.depois.valor, 900);
    await assert.rejects(Alt.criar(db, TN, 'CT-A', { tipo: 'aditivo', itens: JSON.parse(itens(4)) }, ANA), /em andamento/);
    await assert.rejects(Alt.aprovar(db, TN, a.id, ANA), /não pode aprová-la/);
    const ap = await Alt.aprovar(db, TN, a.id, BETO);
    assert.equal(ap.status, 'aguardando_cliente');
    assert.ok(ap.tem_pdf);
    assert.equal(para('pb@x.com').length, 1, 'cliente recebe o e-mail com o portal');
    const portal = await Alt.doCliente(db, 'cli_a');
    assert.equal(portal.alteracoes[0].status, 'aguardando_cliente');
    assert.equal(portal.alteracoes[0].valor_depois, 900);
    const pdf = await Alt.pdfPortal(db, 'cli_a', a.id);
    assert.equal(pdf.pdf.slice(0, 4).toString(), '%PDF');
    await assert.rejects(Alt.pdfPortal(db, 'cli_b', a.id), /não encontrado/, 'outro cliente não vê');
    const pu = await portalUserDe('cli_a');
    const r = await Alt.aceitarPortal(db, { portalUser: pu, clienteId: 'cli_a', id: a.id, ip: '1.2.3.4' });
    assert.equal(r.status, 'aplicado', 'vigência hoje: aplica na hora');
    const c = await db.dbGet('SELECT valor_mensal, itens_json FROM contratos WHERE id = ?', ['CT-A']);
    assert.equal(Number(c.valor_mensal), 900);
    assert.equal(JSON.parse(c.itens_json)[0].quantidade, 3);
    assert.ok(para('equipe@').some((m) => /aceitou/.test(m.subject)));
    const ev = await db.dbAll(`SELECT tipo FROM contrato_eventos WHERE contrato_id = 'CT-A' ORDER BY criado_em`);
    assert.deepEqual(ev.map((e) => e.tipo), ['aditivo_criado', 'aditivo_enviado', 'aditivo_aceito', 'aditivo_aplicado']);
});

T('pedido do portal vira aditivo; recusa do cliente devolve o pedido como recusado', async () => {
    const pu = await portalUserDe('cli_a');
    await assert.rejects(Alt.criarPedido(db, { portalUser: pu, clienteId: 'cli_a', servico: 'inexistente', descricao: 'quero algo' }), /Escolha um serviço/);
    const p = await Alt.criarPedido(db, { portalUser: pu, clienteId: 'cli_a', servico: 'higienizacao', contratoId: 'CT-A', descricao: 'Higienizar os 3 aparelhos a cada trimestre.' });
    assert.ok(para('equipe@').some((m) => /Pedido do cliente: Higienização/.test(m.subject)));
    const lista = await Alt.listarPedidos(db, TN);
    assert.equal(lista[0].cliente_nome, 'Padaria Boa');
    const novos = JSON.parse(itens(3)).concat([{ servico: 'higienizacao', quantidade: 3, preco_unitario: 150 }]);
    const a = await Alt.criar(db, TN, 'CT-A', { tipo: 'aditivo', pedido_id: p.id, itens: novos }, ANA);
    assert.equal(a.numero, 2);
    assert.equal(a.depois.valor, 1350);
    assert.equal((await db.dbGet('SELECT status FROM contrato_pedidos WHERE id = ?', [p.id])).status, 'virou_aditivo');
    await Alt.aprovar(db, TN, a.id, SUPER);
    await Alt.recusarPortal(db, { portalUser: pu, clienteId: 'cli_a', id: a.id, motivo: 'Vou pensar.' });
    assert.equal((await db.dbGet('SELECT status FROM contrato_pedidos WHERE id = ?', [p.id])).status, 'recusado');
    assert.equal(Number((await db.dbGet('SELECT valor_mensal FROM contratos WHERE id = ?', ['CT-A'])).valor_mensal), 900, 'nada muda');
    const p2 = await Alt.criarPedido(db, { portalUser: pu, clienteId: 'cli_a', servico: 'higienizacao', descricao: 'Orçamento para a filial nova.' });
    await Alt.recusarPedido(db, TN, p2.id, ANA, 'Vamos montar um contrato novo para a filial; entraremos em contato.');
    assert.ok(para('pb@x.com').some((m) => /Resposta ao seu pedido/.test(m.subject)));
});

T('rotina: renova automático, cria reajuste pelo IPCA 30 dias antes, avisa vencimento sem repetir', async () => {
    emails.length = 0;
    const r = await Alt.rotinaDiaria(db, { agora: AGORA });
    assert.equal(r.erros.length, 0, r.erros.join(' | '));
    assert.equal(r.renovados, 1);
    assert.equal(dia((await db.dbGet(`SELECT data_fim FROM contratos WHERE id = 'CT-AUTO'`)).data_fim), '2027-11-14');
    assert.equal(r.reajustes_criados, 1, 'só CT-R faz aniversário até 31/12');
    const reaj = (await Alt.listarDoContrato(db, TN, 'CT-R', { agora: AGORA })).alteracoes[0];
    assert.equal(reaj.tipo, 'reajuste');
    assert.equal(reaj.vigencia_em, '2026-12-20');
    assert.equal(reaj.indice.acumulado, 6.17, '12 × 0,5% compostos');
    assert.equal(reaj.depois.valor, 955.53, '3 × R$ 318,51');
    assert.equal(r.avisos_equipe, 1);
    assert.equal(r.avisos_cliente, 1, 'CT-V vence em 25 dias');
    assert.ok(para('cs@x.com').some((m) => /vence em 26\/12\/2026/.test(m.subject)));
    const digest = para('equipe@').find((m) => /aviso\(s\) de hoje/.test(m.subject));
    assert.match(digest.html, /proponha a renovação/);
    assert.match(digest.html, /Aguarda aprovação de Admin/);
    const r2 = await Alt.rotinaDiaria(db, { agora: AGORA });
    assert.equal(r2.reajustes_criados + r2.avisos_equipe + r2.renovados, 0, 'não repete');
});

T('reajuste: Admin aprova, cliente é avisado e o valor muda na data; IPCA negativo não reduz', async () => {
    const reaj = (await Alt.listarDoContrato(db, TN, 'CT-R')).alteracoes[0];
    emails.length = 0;
    const ap = await Alt.aprovar(db, TN, reaj.id, ANA, { agora: AGORA });
    assert.equal(ap.status, 'aprovado', 'rotina criou: qualquer Admin aprova');
    assert.ok(para('mb@x.com').some((m) => /Reajuste anual/.test(m.subject) && /R\$\s955,53/.test(m.html)));
    assert.equal(Number((await db.dbGet(`SELECT valor_mensal FROM contratos WHERE id = 'CT-R'`)).valor_mensal), 900, 'ainda não');
    const r = await Alt.rotinaDiaria(db, { agora: new Date('2026-12-20T12:00:00Z') });
    assert.equal(r.aplicados, 1);
    assert.equal(r.reajustes_criados, 1, 'agora CT-V faz aniversário (10/01) dentro de 30 dias');
    const c = await db.dbGet(`SELECT valor_mensal, reajuste_base_em FROM contratos WHERE id = 'CT-R'`);
    assert.equal(Number(c.valor_mensal), 955.53);
    assert.equal(dia(c.reajuste_base_em), '2026-12-20');
    assert.equal(Alt.proximoAniversario({ reajuste_base_em: '2026-12-20' }, '2026-12-21'), '2027-12-20');
    const doV = (await Alt.listarDoContrato(db, TN, 'CT-V')).alteracoes.find((x) => x.tipo === 'reajuste');
    const neg = await Alt.editar(db, TN, doV.id, { percentual: '-0,8' }, ANA);
    assert.equal(neg.depois.percentual, 0);
    assert.equal(neg.depois.valor, 300);
    await Alt.cancelar(db, TN, neg.id, ANA, 'Teste');
});

T('termo sem resposta em 15 dias expira; contrato não ativo não recebe alteração', async () => {
    // relogio fixo: criar() usa a data real por padrao e empurra a vigencia para hoje quando ela ja passou,
    // entao sem isso o teste so valia ate o dia 27/12/2026
    const a = await Alt.criar(db, TN, 'CT-V', { tipo: 'renovacao' }, ANA, { agora: new Date('2026-12-17T12:00:00Z') });
    assert.equal(a.depois.data_fim, '2027-12-26');
    assert.equal(a.vigencia_em, '2026-12-27');
    await Alt.aprovar(db, TN, a.id, BETO, { agora: AGORA });
    const r = await Alt.rotinaDiaria(db, { agora: new Date('2026-12-17T12:00:00Z') });
    assert.ok(r.expirados >= 1);
    assert.equal((await Alt.buscarAlteracao(db, TN, a.id)).status, 'expirado');
    await db.dbRun(`UPDATE contratos SET status = 'Cancelado' WHERE id = 'CT-V'`);
    await assert.rejects(Alt.criar(db, TN, 'CT-V', { tipo: 'aditivo', itens: JSON.parse(itens(2)) }, ANA), /Só contrato ativo/);
});
