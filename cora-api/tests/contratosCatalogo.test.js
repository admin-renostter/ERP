// Contratos, fase 1: catalogo (tipos, servicos, clausulas), modelos com versao e PDF do contrato.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');

/* ---------- regras puras ---------- */

test('tipo: identificador vem do nome, padroes aplicados, SLA e frequencia validados', () => {
    const t = Catalogo.validarTipo({ nome: 'Locação de Equipamento', valor_padrao: '1.250,50'.replace('.', '') });
    assert.equal(t.slug, 'locacao_de_equipamento');
    assert.equal(t.valor_padrao, 1250.5);
    assert.equal(t.sla_resposta_horas, 24);
    assert.equal(t.vigencia_meses, 12);
    assert.deepEqual(JSON.parse(t.frequencias), Catalogo.FREQUENCIAS);
    assert.throws(() => Catalogo.validarTipo({ nome: 'Teste', sla_resposta_horas: 48, sla_resolucao_horas: 8 }), { code: 'SLA_INVALIDO' });
    assert.throws(() => Catalogo.validarTipo({ nome: 'Teste', frequencias: ['weekly'] }), { code: 'FREQUENCIA_INVALIDA' });
    assert.throws(() => Catalogo.validarTipo({ nome: '' }), { code: 'NOME_OBRIGATORIO' });
    assert.throws(() => Catalogo.validarTipo({ nome: 'Teste', slug: 'Com Espaço' }), { code: 'SLUG_INVALIDO' });
});

test('servico: preco pode ficar em branco, unidade precisa ser conhecida', () => {
    const s = Catalogo.validarServico({ nome: 'Higienização', unidade: 'aparelho', preco_base: '' });
    assert.equal(s.preco_base, null);
    assert.equal(s.desconto_max_pct, 10);
    assert.throws(() => Catalogo.validarServico({ nome: 'Teste', unidade: 'litro' }), { code: 'UNIDADE_INVALIDA' });
    assert.throws(() => Catalogo.validarServico({ nome: 'Teste', desconto_max_pct: 150 }), { code: 'VALOR_INVALIDO' });
    assert.throws(() => Catalogo.validarClausula({ titulo: 'Teste', texto_html: '<p>{{clausula.y}}</p>' }), { code: 'CLAUSULA_ANINHADA' });
});

test('valor por extenso', () => {
    assert.equal(Modelos.valorExtenso(1800), 'mil e oitocentos reais');
    assert.equal(Modelos.valorExtenso(1234.5), 'mil duzentos e trinta e quatro reais e cinquenta centavos');
    assert.equal(Modelos.valorExtenso(1), 'um real');
    assert.equal(Modelos.valorExtenso(101), 'cento e um reais');
    assert.equal(Modelos.valorExtenso(2000000), 'dois milhões de reais');
    assert.equal(Modelos.valorExtenso(0.01), 'um centavo');
});

test('preenchimento: escapa dados, expande clausulas, trechos condicionais e itens', () => {
    const dados = Modelos.montarDados({
        contrato: {
            id: 'CT-2026-0009', valor_mensal: 1800, data_inicio: '2027-01-01', data_fim: '2027-12-31', renovacao_automatica: 0,
            itens_json: JSON.stringify([{ servico: 'pmoc_relatorio', nome: 'PMOC', quantidade: 2, unidade: 'mes', preco_unitario: 500, desconto_pct: 10 }]),
        },
        cliente: { nome: 'Ana <script>alert(1)</script>' },
        tipo: { slug: 'manutencao_preventiva', nome: 'Preventiva' },
        empresa: { nome: 'Renostter', cidade: 'São Paulo', estado: 'SP' },
    });
    const r = Modelos.preencher(
        '<p>{{cliente.nome}} - {{contrato.valor_mensal_extenso}} - {{contrato.data_fim_fmt}}</p>{{clausula.a}}{{clausula.sumiu}}'
        + '{{#se pmoc}}<p>COM PMOC</p>{{/se}}{{#se contrato.renovacao_automatica}}<p>RENOVA</p>{{/se}}<p>{{cliente.telefone}}</p>',
        dados, { a: '<p>Itens:</p>{{itens.lista}}' },
    );
    assert.ok(r.html.includes('Ana &lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!r.html.includes('<script>'));
    assert.ok(r.html.includes('mil e oitocentos reais'));
    assert.ok(r.html.includes('31/12/2027'));
    assert.ok(r.html.includes('COM PMOC'), 'item PMOC liga o trecho de PMOC');
    assert.ok(!r.html.includes('RENOVA'));
    assert.match(r.html, /<li>PMOC: 2 × R\$\s?500,00 por mês com 10% de desconto = R\$\s?900,00<\/li>/);
    assert.deepEqual(r.faltando, ['cliente.telefone']);
    assert.deepEqual(r.clausulasFaltando, ['sumiu']);
});

test('aprovacao: Super Admin aprova qualquer versao; Admin so a que nao escreveu', () => {
    const v = { criado_por: 'u1' };
    assert.equal(Modelos.podeAprovar(v, { id: 'u1', role: 'superadmin' }), true);
    assert.equal(Modelos.podeAprovar(v, { id: 'u1', role: 'admin' }), false);
    assert.equal(Modelos.podeAprovar(v, { id: 'u2', role: 'admin' }), true);
    assert.equal(Modelos.podeAprovar(v, { id: 'u2', role: 'financeiro' }), false);
});

/* ---------- banco de verdade (PostgreSQL) ---------- */

const T = disponivel ? test : test.skip;
let banco, db;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
});
after(async () => { if (banco) await banco.descartar(); });

T('carga inicial do catalogo e idempotente e separada por empresa', async () => {
    await Catalogo.garantirCatalogo(db, 'tnt_default', Modelos.CLAUSULAS_INICIAIS);
    await Catalogo.garantirCatalogo(db, 'tnt_default', Modelos.CLAUSULAS_INICIAIS);
    assert.equal((await Catalogo.listar(db, 'tipos', 'tnt_default')).length, Catalogo.TIPOS_INICIAIS.length);
    assert.equal((await Catalogo.listar(db, 'servicos', 'tnt_default')).length, Catalogo.SERVICOS_INICIAIS.length);
    assert.equal((await Catalogo.listar(db, 'clausulas', 'tnt_default')).length, Modelos.CLAUSULAS_INICIAIS.length);
    assert.equal((await Catalogo.listar(db, 'tipos', 'tnt_outra')).length, 0);
    const pmoc = await Catalogo.buscar(db, 'tipos', 'tnt_default', 'pmoc');
    assert.equal(pmoc.sla_resposta_horas, 4);
    assert.deepEqual(pmoc.frequencias, Catalogo.FREQUENCIAS);
});

T('editar clausula sobe a versao; arquivar tira da lista e reativar devolve', async () => {
    const antes = await Catalogo.buscar(db, 'clausulas', 'tnt_default', 'rescisao');
    await Catalogo.salvar(db, 'clausulas', 'tnt_default', { slug: 'rescisao', titulo: 'Rescisão', texto_html: '<p>Aviso de 60 dias.</p>' }, 'u1');
    const depois = await Catalogo.buscar(db, 'clausulas', 'tnt_default', 'rescisao');
    assert.equal(Number(depois.versao), Number(antes.versao) + 1);
    await Catalogo.arquivar(db, 'servicos', 'tnt_default', 'auditoria_energetica', false, 'u1');
    assert.ok(!(await Catalogo.listar(db, 'servicos', 'tnt_default')).some((s) => s.slug === 'auditoria_energetica'));
    assert.ok((await Catalogo.listar(db, 'servicos', 'tnt_default', { incluirArquivados: true })).some((s) => s.slug === 'auditoria_energetica'));
    await Catalogo.arquivar(db, 'servicos', 'tnt_default', 'auditoria_energetica', true, 'u1');
    await Catalogo.salvar(db, 'tipos', 'tnt_default', { nome: 'Locação de equipamento', valor_padrao: 900, frequencias: ['monthly'] }, 'u1');
    assert.equal((await Catalogo.buscar(db, 'tipos', 'tnt_default', 'locacao_de_equipamento')).valor_padrao, 900);
});

T('modelo: rascunho nao muda o que esta em uso; quem escreveu nao aprova; aprovado passa a valer', async () => {
    await Modelos.garantirModeloBase(db);
    await Modelos.garantirModeloBase(db);
    const modelos = await Modelos.listarModelos(db);
    const base = modelos.find((m) => m.slug === Modelos.MODELO_BASE_SLUG);
    assert.ok(base);
    assert.equal((await Modelos.listarVersoes(db, base.id)).filter((v) => v.estado === 'aprovada').length, 1);

    const r1 = await Modelos.salvarRascunho(db, base.id, '<h1>Novo</h1><script>x()</script><p onclick="x">Texto {{cliente.nome}}</p>', { id: 'u1', nome: 'Ana' }, 'teste');
    assert.equal(r1.estado, 'rascunho');
    assert.equal(r1.versao, 2);
    assert.ok(!r1.html_content.includes('script') && !r1.html_content.includes('onclick'));
    const r1b = await Modelos.salvarRascunho(db, base.id, '<h1>Novo 2</h1>', { id: 'u1', nome: 'Ana' });
    assert.equal(r1b.id, r1.id, 'um rascunho aberto por modelo');
    assert.notEqual((await db.dbGet('SELECT html_content FROM contract_templates WHERE id = ?', [base.id])).html_content, '<h1>Novo 2</h1>');

    await assert.rejects(Modelos.aprovarVersao(db, r1.id, { id: 'u1', role: 'admin' }), { code: 'APROVACAO_PROPRIA' });
    const ok = await Modelos.aprovarVersao(db, r1.id, { id: 'u2', nome: 'Bia', role: 'admin' });
    assert.equal(ok.estado, 'aprovada');
    const tpl = await db.dbGet('SELECT html_content, versao FROM contract_templates WHERE id = ?', [base.id]);
    assert.equal(tpl.html_content, '<h1>Novo 2</h1>');
    assert.equal(Number(tpl.versao), 2);
    const estados = (await Modelos.listarVersoes(db, base.id)).map((v) => `${v.versao}:${v.estado}`);
    assert.deepEqual(estados, ['2:aprovada', '1:arquivada']);
    await assert.rejects(Modelos.aprovarVersao(db, r1.id, { id: 'u3', role: 'superadmin' }), { code: 'VERSAO_JA_DECIDIDA' });

    await db.dbRun(`INSERT INTO contract_templates (id, slug, nome, categoria, html_content, ativo, versao) VALUES ('tpl_rh_x', 'rh-x', 'RH', 'rh', '<p>x</p>', 1, 1)`);
    await assert.rejects(Modelos.salvarRascunho(db, 'tpl_rh_x', '<p>y</p>', { id: 'u1' }), { code: 'MODELO_DO_RH' });
    assert.ok(!(await Modelos.listarModelos(db)).some((m) => m.id === 'tpl_rh_x'));

    // volta o modelo-base para o teste do PDF
    const r2 = await Modelos.salvarRascunho(db, base.id, Modelos.MODELO_BASE_HTML, { id: 'u1' });
    await Modelos.aprovarVersao(db, r2.id, { id: 'u9', role: 'superadmin' });
});

T('contrato vira PDF pelo modelo do tipo, com itens, PMOC e valor por extenso', async () => {
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, endereco, cidade, estado, tenant_id)
                    VALUES ('cli_pdf', 'Padaria Boa Ltda', 'pb@x.com', '12.345.678/0001-90', 'Rua A, 1', 'São Paulo', 'SP', 'tnt_default')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, valor_mensal, tipo_contrato, data_inicio, data_fim, frequencia_cobranca,
                    renovacao_automatica, sla_resposta_horas, sla_resolucao_horas, itens_json, tenant_id)
                    VALUES ('CT-2026-0101', 'cli_pdf', 'PMOC - Padaria', 1800, 'pmoc', '2027-01-01', '2027-12-31', 'monthly', 1, 4, 24, ?, 'tnt_default')`,
    [JSON.stringify([{ servico: 'manutencao_preventiva', nome: 'Manutenção Preventiva', quantidade: 4, unidade: 'aparelho', preco_unitario: 300 }])]);

    const h = await Modelos.contratoParaHtml(db, 'tnt_default', 'CT-2026-0101');
    assert.ok(h.html.includes('Padaria Boa Ltda'));
    assert.ok(h.html.includes('mil e oitocentos reais'));
    assert.ok(h.html.includes('Lei 13.589/2018'), 'tipo PMOC traz a clausula de PMOC');
    assert.ok(h.html.includes('Aviso de 60 dias.'), 'usa a clausula editada');
    assert.ok(h.html.includes('renova-se automaticamente'));
    assert.deepEqual(h.clausulasFaltando, []);

    const p = await Modelos.contratoParaPdf(db, 'tnt_default', 'CT-2026-0101');
    assert.equal(Buffer.from(p.pdf).subarray(0, 4).toString(), '%PDF');
    assert.equal(p.nomeArquivo, 'contrato-CT-2026-0101.pdf');
    await assert.rejects(Modelos.contratoParaHtml(db, 'tnt_outra', 'CT-2026-0101'), { code: 'CONTRATO_NAO_ENCONTRADO' });
});
