// Opção A: o valor do contrato é o de cada cobrança (trimestral de R$ 1.690 = "por trimestre", MRR R$ 563,33).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const Valor = require('../services/contratos/valor');

test('opção A (padrão): MRR divide pelo período; pagamento único fica fora; texto "por trimestre"', () => {
    delete process.env.CONTRATOS_VALOR_POR;
    assert.equal(Valor.mensal(1690, 'quarterly'), 563.33);
    assert.equal(Valor.mensal(1200, 'annual'), 100);
    assert.equal(Valor.mensal(500, 'unique'), 0);
    assert.equal(Valor.anual(1690, 'quarterly'), 6759.96);
    assert.equal(Valor.anual(500, 'unique'), 500);
    assert.equal(Valor.porCobranca(1690, 'quarterly'), 1690);
    assert.equal(Valor.periodoTexto('quarterly'), 'por trimestre');
    assert.equal(Valor.periodoTexto('monthly'), 'por mês');
    assert.equal(Valor.periodoTexto('unique'), 'em pagamento único');
});

test('opção B (CONTRATOS_VALOR_POR=mes): valor mensal; a cobrança trimestral junta 3 meses', () => {
    process.env.CONTRATOS_VALOR_POR = 'mes';
    try {
        assert.equal(Valor.mensal(1690, 'quarterly'), 1690);
        assert.equal(Valor.porCobranca(1690, 'quarterly'), 5070);
        assert.equal(Valor.periodoTexto('quarterly'), 'por mês, com cobrança trimestral');
        assert.match(Valor.sqlMensal(), /unique/);
    } finally { delete process.env.CONTRATOS_VALOR_POR; }
});

const T = disponivel ? test : test.skip;
let banco, db;
const TN = 'tnt_default';

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
});
after(async () => { if (banco) await banco.descartar(); });

T('contrato trimestral: texto "por trimestre", valor anual e MRR corretos; cláusula antiga é atualizada', async () => {
    const Catalogo = require('../services/contratos/catalogo');
    const Modelos = require('../services/contratos/modelos');
    const Esteira = require('../services/contratos/esteira');
    // banco "de produção": cláusula semeada com o texto antigo
    const antigas = Modelos.CLAUSULAS_INICIAIS.map((c) => (c.slug === 'valor_pagamento'
        ? { ...c, texto_html: c.texto_html.replace('{{contrato.periodo_texto}},', 'por mês, com cobrança {{contrato.frequencia_texto}}') } : c));
    await Catalogo.garantirCatalogo(db, TN, antigas);
    await Modelos.garantirModeloBase(db);
    const antes = await Catalogo.buscar(db, 'clausulas', TN, 'valor_pagamento');
    assert.match(antes.texto_html, /por mês, com cobrança/);
    await Modelos.atualizarClausulasPadrao(db, TN);
    const depois = await Catalogo.buscar(db, 'clausulas', TN, 'valor_pagamento');
    assert.match(depois.texto_html, /\{\{contrato\.periodo_texto\}\}/);
    assert.equal(Number(depois.versao), Number(antes.versao) + 1);

    // texto editado pela empresa não é sobrescrito
    await Catalogo.salvar(db, 'clausulas', TN, { ...depois, texto_html: '<p>Texto da empresa.</p>' }, 'u');
    await Modelos.atualizarClausulasPadrao(db, TN);
    assert.equal((await Catalogo.buscar(db, 'clausulas', TN, 'valor_pagamento')).texto_html, '<p>Texto da empresa.</p>');
    await Catalogo.salvar(db, 'clausulas', TN, { ...depois }, 'u');

    await Catalogo.salvar(db, 'servicos', TN, { slug: 'higienizacao', nome: 'Higienização', unidade: 'aparelho', preco_base: 180, desconto_max_pct: 10 }, 'u');
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, tenant_id) VALUES ('cli_v', 'Cliente V', 'v@x.com', '11.222.333/0001-81', '${TN}')`);
    const r = await Esteira.criarRascunho(db, TN, { cliente_id: 'cli_v', tipo_contrato: 'higienizacao', frequencia_cobranca: 'quarterly',
        itens: [{ servico: 'higienizacao', quantidade: 8, preco_unitario: 180 }, { nome: 'Relatório', quantidade: 1, preco_unitario: 250 }] }, { id: 'u' });
    const c = await db.dbGet('SELECT valor_mensal, valor_anual, frequencia_cobranca FROM contratos WHERE id = ?', [r.id]);
    assert.equal(c.frequencia_cobranca, 'quarterly', 'o tipo higienização aceita cobrança trimestral');
    assert.equal(Number(c.valor_mensal), 1690);
    assert.equal(Number(c.valor_anual), 6759.96, 'anual = 4 cobranças, não 12');
    const { html } = await Modelos.contratoParaHtml(db, TN, r.id);
    assert.match(html, /R\$\s?1\.690,00 \(mil seiscentos e noventa reais\) por trimestre/);
    assert.doesNotMatch(html, /por mês, com cobrança/);
    await db.dbRun(`UPDATE contratos SET status = 'Ativo', frequencia_cobranca = 'quarterly' WHERE id = ?`, [r.id]);
    const m = await new (require('../services/contratos/ContratoManager').ContratoManager)().getRMRMetrics(TN);
    assert.equal(m.mrr, 563.33, 'MRR = 1.690 ÷ 3');
});
