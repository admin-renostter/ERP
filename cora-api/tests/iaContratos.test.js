// IA-2: rascunho de contrato a partir do texto do negócio e resumo em linguagem simples.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const IA = require('../services/ia/cliente');
const IAContratos = require('../services/ia/contratos');
const Esteira = require('../services/contratos/esteira');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');

test('resumo: número citado pela IA que não está no contrato vira aviso', () => {
    const fonte = 'Multa de 2% e juros de 1% ao mês. Aviso prévio de 30 dias.';
    const av = IAContratos.numerosSemFonte([{ titulo: 'Atraso', texto: 'Multa de 2% e juros de 1%.' }, { titulo: 'Cancelamento', texto: 'Avise com 60 dias.' }], fonte);
    assert.equal(av.length, 1);
    assert.match(av[0], /60/);
});

test('texto do contrato: tags e entidades saem, a data do dia não muda a impressão digital', () => {
    assert.equal(IAContratos.htmlParaTexto('<p>A &amp; B</p><script>x()</script><li>C</li>'), 'A & B\nC');
    const html = (d) => `<p>Cláusula 1</p><p>São Paulo, ${Modelos.dataExtenso(d)}.</p>`;
    const ontem = new Date(Date.now() - 86400000), hoje = new Date();
    assert.equal(IAContratos.digital(html(ontem), ontem), IAContratos.digital(html(hoje), hoje));
    assert.notEqual(IAContratos.digital('<p>Cláusula 1</p>'), IAContratos.digital('<p>Cláusula 2</p>'));
});

const T = disponivel ? test : test.skip;
let banco, db, contratoId;
const TN = 'tnt_default';
const ANA = { id: 'usr_ana', nome: 'Ana', role: 'admin' };
const enviados = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await Catalogo.garantirCatalogo(db, TN, Modelos.CLAUSULAS_INICIAIS);
    await Modelos.garantirModeloBase(db);
    await Catalogo.salvar(db, 'servicos', TN, { slug: 'higienizacao', nome: 'Higienização', unidade: 'aparelho', preco_base: 180, desconto_max_pct: 10 }, 'u');
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, telefone, endereco, cidade, estado, tenant_id) VALUES
        ('cli_ia2', 'Restaurante Sabor Caseiro', 'rs@x.com', '11.222.333/0001-81', '(11) 94444-3333', 'Rua B, 20', 'São Paulo', 'SP', '${TN}')`);
    contratoId = (await Esteira.criarRascunho(db, TN, { cliente_id: 'cli_ia2', tipo_contrato: 'pmoc' }, ANA)).id;
    process.env.IA_ATIVA = 'true';
    process.env.IA_API_KEY = 'teste';
});
after(async () => {
    IA._usarTransporte(null);
    delete process.env.IA_ATIVA; delete process.env.IA_API_KEY;
    if (banco) await banco.descartar();
});

function responde(conteudo) {
    IA._usarTransporte(async (url, opts) => {
        enviados.push(JSON.parse(opts.body));
        return { ok: true, status: 200, json: async () => ({ model: 'teste/modelo', choices: [{ message: { content: JSON.stringify(conteudo) } }] }) };
    });
}

T('rascunho: só códigos do catálogo, preço do catálogo (nunca da IA), dados do cliente mascarados', async () => {
    responde({ tipo_contrato: 'higienizacao', frequencia_cobranca: 'quarterly', titulo: 'Higienização trimestral',
        itens: [{ servico: 'higienizacao', nome: 'Higienização de split', quantidade: 6, preco_unitario: 1 },
            { servico: 'inventado', nome: 'Troca de tubulação', quantidade: 1 }],
        observacoes: 'Cozinha do [CLIENTE_1], atendimento antes das 10h', duvidas: ['Confirmar BTU dos aparelhos'] });
    const r = await IAContratos.sugerirRascunho(db, { contratoId, texto: 'Restaurante Sabor Caseiro (11) 94444-3333 quer limpar os 6 splits da cozinha a cada 3 meses, antes das 10h.', usuario: ANA });
    const corpo = JSON.stringify(enviados.at(-1));
    assert.ok(!corpo.includes('Sabor Caseiro') && !corpo.includes('94444'), 'nome e telefone não saem');
    assert.match(enviados.at(-1).messages[0].content, /higienizacao: Higienização, por aparelho/, 'catálogo vai no pedido');
    assert.equal(r.tipo_contrato, 'higienizacao');
    assert.equal(r.frequencia_cobranca, 'quarterly');
    assert.deepEqual(r.itens[0], { servico: 'higienizacao', nome: 'Higienização de split', quantidade: 6, unidade: 'aparelho', preco_unitario: 180, desconto_pct: 0 });
    assert.equal(r.itens[1].servico, null, 'código inventado vira item fora do catálogo');
    assert.equal(r.itens[1].preco_unitario, null, 'sem preço: a conferência pede para definir');
    assert.deepEqual(r.fora_do_catalogo, ['Troca de tubulação']);
    assert.equal(r.observacoes, 'Cozinha do Restaurante Sabor Caseiro, atendimento antes das 10h');
    await assert.rejects(IAContratos.sugerirRascunho(db, { contratoId, texto: 'oi' }), { code: 'TEXTO_CURTO' });
});

T('resumo: gera, aprova, aparece no portal; contrato editado derruba a aprovação', async () => {
    await Esteira.salvarRascunho(db, TN, contratoId, { itens: [{ servico: 'higienizacao', quantidade: 6, preco_unitario: 180 }] }, ANA);
    responde({ pontos: [{ titulo: 'O que está incluso', texto: 'Higienização de 6 aparelhos.' }, { titulo: 'Atraso', texto: 'Multa de 2% sobre o valor em atraso.' }] });
    const g = await IAContratos.gerarResumo(db, { contratoId, usuario: ANA });
    assert.equal(g.aprovado, false);
    assert.equal(g.fatos.valor, 1080, 'valor vem do banco');
    assert.ok(!JSON.stringify(enviados.at(-1)).includes('11.222.333/0001-81'), 'CNPJ mascarado no texto do contrato');
    assert.equal(await IAContratos.resumoParaPortal(db, { clienteId: 'cli_ia2', contratoId }), null, 'sem aprovação não aparece');

    const a = await IAContratos.aprovarResumo(db, { contratoId, usuario: ANA });
    assert.equal(a.resumo.aprovado, true);
    const portal = await IAContratos.resumoParaPortal(db, { clienteId: 'cli_ia2', contratoId });
    assert.equal(portal.pontos.length, 2);
    assert.equal(await IAContratos.resumoParaPortal(db, { clienteId: 'outro', contratoId }), null, 'outro cliente não vê');

    await Esteira.salvarRascunho(db, TN, contratoId, { itens: [{ servico: 'higienizacao', quantidade: 8, preco_unitario: 180 }] }, ANA);
    const depois = await IAContratos.obterResumo(db, { contratoId });
    assert.equal(depois.resumo.atual, false);
    assert.equal(await IAContratos.resumoParaPortal(db, { clienteId: 'cli_ia2', contratoId }), null, 'resumo antigo some do portal');
    await assert.rejects(IAContratos.aprovarResumo(db, { contratoId, usuario: ANA }), { code: 'RESUMO_DESATUALIZADO' });
});
