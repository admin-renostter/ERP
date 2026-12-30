// Contratos, fase 2: esteira (rascunho -> validacao -> aprovacao -> pronto -> ativo) e entradas automaticas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const Esteira = require('../services/contratos/esteira');
const Catalogo = require('../services/contratos/catalogo');
const Modelos = require('../services/contratos/modelos');

/* ---------- regras puras ---------- */

test('CPF e CNPJ conferem os digitos', () => {
    assert.equal(Esteira.cpfValido('529.982.247-25'), true);
    assert.equal(Esteira.cpfValido('529.982.247-26'), false);
    assert.equal(Esteira.cpfValido('111.111.111-11'), false);
    assert.equal(Esteira.cnpjValido('11.222.333/0001-81'), true);
    assert.equal(Esteira.cnpjValido('11.222.333/0001-80'), false);
    assert.equal(Esteira.documentoValido('11222333000181'), true);
});

test('vigencia fecha na vespera do aniversario', () => {
    assert.equal(Esteira.fimDaVigencia('2027-01-01', 12), '2027-12-31');
    assert.equal(Esteira.fimDaVigencia('2027-01-15', 12), '2028-01-14');
    assert.equal(Esteira.fimDaVigencia('2027-03-01', 6), '2027-08-31');
});

const SERV = { prev: { slug: 'prev', nome: 'Preventiva', preco_base: 300, desconto_max_pct: 10, unidade: 'aparelho' } };
const CLIENTE_OK = { nome: 'Padaria', email: 'p@x.com', cnpj_cpf: '11.222.333/0001-81', endereco: 'Rua A', cidade: 'SP' };
const TIPO = { slug: 'pmoc', nome: 'PMOC', frequencias: ['monthly'] };
const base = (extra = {}) => ({ contrato: { valor_mensal: 1080, frequencia_cobranca: 'monthly', data_inicio: '2027-01-01', data_fim: '2027-12-31' },
    cliente: CLIENTE_OK, tipo: TIPO, servicosPorSlug: SERV, hoje: '2026-12-01', ...extra });

test('validacao: bloqueia o que impede assinar, pede aprovacao acima da alcada, avisa o resto', () => {
    const itens = Esteira.normalizarItens([{ servico: 'prev', quantidade: 4, preco_unitario: 300, desconto_pct: 10 }], SERV);
    assert.equal(itens[0].subtotal, 1080);
    let v = Esteira.validar(base({ itens }));
    assert.deepEqual([v.bloqueios.length, v.aprovacao.length, v.avisos.length], [0, 0, 0]);

    const comDesconto = Esteira.normalizarItens([{ servico: 'prev', quantidade: 4, preco_unitario: 300, desconto_pct: 20 }], SERV);
    v = Esteira.validar(base({ itens: comDesconto }));
    assert.deepEqual(v.aprovacao.map((x) => x.codigo), ['DESCONTO_ACIMA']);

    const barato = Esteira.normalizarItens([{ servico: 'prev', quantidade: 1, preco_unitario: 250 }], SERV);
    assert.deepEqual(Esteira.validar(base({ itens: barato })).aprovacao.map((x) => x.codigo), ['PRECO_ABAIXO']);

    v = Esteira.validar(base({
        cliente: { nome: 'X', cnpj_cpf: '11.222.333/0001-80' },
        contrato: { valor_mensal: 0, frequencia_cobranca: 'annual', data_inicio: '2027-12-31', data_fim: '2027-01-01' },
        itens: Esteira.normalizarItens([{ nome: 'Avulso', quantidade: 1 }], SERV),
    }));
    assert.deepEqual(v.bloqueios.map((x) => x.codigo).sort(),
        ['DOCUMENTO_INVALIDO', 'FREQUENCIA_NAO_ACEITA', 'ITEM_SEM_PRECO', 'SEM_EMAIL', 'VALOR_ZERADO', 'VIGENCIA_INVALIDA'].sort());
    assert.deepEqual(v.avisos.map((x) => x.codigo).sort(), ['ITEM_FORA_DO_CATALOGO', 'SEM_ENDERECO']);
    assert.ok(Esteira.validar(base({ itens: [] })).bloqueios.some((x) => x.codigo === 'SEM_ITENS'));
});

test('aprovacao: Admin nao aprova o que ele mesmo submeteu', () => {
    assert.equal(Esteira.podeAprovar({ id: 'a', role: 'admin' }, 'a'), false);
    assert.equal(Esteira.podeAprovar({ id: 'b', role: 'admin' }, 'a'), true);
    assert.equal(Esteira.podeAprovar({ id: 'a', role: 'superadmin' }, 'a'), true);
    assert.equal(Esteira.podeAprovar({ id: 'b', role: 'financeiro' }, 'a'), false);
});

/* ---------- banco de verdade ---------- */

const T = disponivel ? test : test.skip;
let banco, db;
const ANA = { id: 'usr_ana', nome: 'Ana', role: 'admin' };
const BIA = { id: 'usr_bia', nome: 'Bia', role: 'admin' };
const TN = 'tnt_default';

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await Catalogo.garantirCatalogo(db, TN, Modelos.CLAUSULAS_INICIAIS);
    await Modelos.garantirModeloBase(db);
    await Catalogo.salvar(db, 'servicos', TN, { slug: 'manutencao_preventiva', nome: 'Manutenção Preventiva', unidade: 'aparelho', preco_base: 300, desconto_max_pct: 10 }, 'u');
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj_cpf, endereco, cidade, estado, tenant_id) VALUES
        ('cli_ok', 'Padaria Boa', 'pb@x.com', '11.222.333/0001-81', 'Rua A, 1', 'São Paulo', 'SP', '${TN}'),
        ('cli_sem_email', 'Sem Email', NULL, '529.982.247-25', 'Rua B', 'São Paulo', 'SP', '${TN}')`);
});
after(async () => { if (banco) await banco.descartar(); });

T('rascunho -> aprovacao (alcada) -> pronto -> editar volta -> pronto -> ativo', async () => {
    const r = await Esteira.criarRascunho(db, TN, {
        cliente_id: 'cli_ok', tipo_contrato: 'pmoc', data_inicio: '2027-01-01',
        itens: [{ servico: 'manutencao_preventiva', quantidade: 4, preco_unitario: 300, desconto_pct: 20 }],
    }, ANA);
    assert.match(r.id, /^CT-\d{4}-\d{4}$/);
    let p = await Esteira.painel(db, TN, r.id);
    assert.equal(p.contrato.status, 'Rascunho');
    assert.equal(p.contrato.data_fim, '2027-12-31');
    assert.equal(Number(p.contrato.valor_mensal), 960);
    assert.equal(Number(p.contrato.sla_resposta_horas), 4, 'SLA do tipo PMOC');

    p = await Esteira.submeter(db, TN, r.id, ANA);
    assert.equal(p.contrato.status, 'Aguardando aprovação');
    await assert.rejects(Esteira.aprovar(db, TN, r.id, ANA), { code: 'APROVACAO_PROPRIA' });
    p = await Esteira.aprovar(db, TN, r.id, BIA, 'ok, cliente antigo');
    assert.equal(p.contrato.status, 'Pronto para envio');

    p = await Esteira.salvarRascunho(db, TN, r.id, { itens: [{ servico: 'manutencao_preventiva', quantidade: 4, preco_unitario: 300 }] }, ANA);
    assert.equal(p.contrato.status, 'Rascunho', 'editar depois de aprovado volta para rascunho');
    assert.equal(Number(p.contrato.valor_mensal), 1200);
    p = await Esteira.submeter(db, TN, r.id, ANA);
    assert.equal(p.contrato.status, 'Pronto para envio', 'sem desconto nao precisa de aprovacao');

    p = await Esteira.ativarAssinadoEmPapel(db, TN, r.id, BIA);
    assert.equal(p.contrato.status, 'Ativo');
    await assert.rejects(Esteira.salvarRascunho(db, TN, r.id, { titulo: 'x' }, ANA), { code: 'NAO_EDITAVEL' });
    assert.deepEqual(p.eventos.map((e) => e.tipo).reverse(), ['criado', 'submetido', 'aprovado', 'editado', 'submetido', 'ativado']);
});

T('pendencia em vermelho impede submeter e volta a lista; devolver exige motivo', async () => {
    const r = await Esteira.criarRascunho(db, TN, { cliente_id: 'cli_sem_email', tipo_contrato: 'higienizacao',
        itens: [{ servico: 'manutencao_preventiva', quantidade: 1, preco_unitario: 300 }] }, ANA);
    await assert.rejects(Esteira.submeter(db, TN, r.id, ANA), (e) => e.code === 'PENDENCIAS' && e.status === 422
        && e.validacao.bloqueios.some((x) => x.codigo === 'SEM_EMAIL'));
    await db.dbRun(`UPDATE clientes SET email = 'se@x.com' WHERE id = 'cli_sem_email'`);
    const p = await Esteira.submeter(db, TN, r.id, ANA);
    assert.equal(p.contrato.status, 'Pronto para envio');
    await assert.rejects(Esteira.devolver(db, TN, r.id, BIA, '  '), { code: 'MOTIVO_OBRIGATORIO' });
    assert.equal((await Esteira.devolver(db, TN, r.id, BIA, 'Trocar a data de início')).contrato.status, 'Rascunho');
    await assert.rejects(Esteira.painel(db, 'tnt_outra', r.id), { code: 'CONTRATO_NAO_ENCONTRADO' });
});

T('negocio ganho no CRM vira um rascunho so, com tipo provavel e valor do negocio', async () => {
    const lead = { id: 'lead_77', title: 'Higienização loja', value_cents: 84000, custom_fields: { servico: 'Higienização de 3 splits', bairro: 'Penha' } };
    const a = await Esteira.rascunhoDoCrm(db, TN, { clienteId: 'cli_ok', lead });
    const b = await Esteira.rascunhoDoCrm(db, TN, { clienteId: 'cli_ok', lead });
    assert.equal(a.id, b.id);
    assert.equal(b.criado, false);
    const p = await Esteira.painel(db, TN, a.id);
    assert.equal(p.contrato.tipo_contrato, 'higienizacao');
    assert.equal(p.contrato.origem, 'crm');
    assert.equal(Number(p.contrato.valor_mensal), 840);
    assert.equal(p.itens[0].servico, 'higienizacao');
    assert.match(p.contrato.observacoes, /Bairro: Penha/);
    assert.equal(await Esteira.rascunhoDoCrm(db, TN, { clienteId: 'cli_ok', lead: {} }), null);
});

T('cotacao aprovada vira rascunho de instalacao com os itens dela; so uma vez', async () => {
    await db.dbRun(`INSERT INTO cotacoes (id, cliente_id, status, titulo, custo_total, tenant_id) VALUES ('cot_1', 'cli_ok', 'rascunho', 'Loja 2 splits', 5200, '${TN}')`);
    await db.dbRun(`INSERT INTO cotacao_itens (cotacao_id, descricao, quantidade, preco_unitario, ordem) VALUES
        ('cot_1', 'Split 12.000 BTU', 2, 2100, 1), ('cot_1', 'Instalação', 2, 500, 2)`);
    await assert.rejects(Esteira.rascunhoDaCotacao(db, TN, 'cot_1', ANA), { code: 'COTACAO_NAO_APROVADA' });
    await db.dbRun(`UPDATE cotacoes SET status = 'aprovada' WHERE id = 'cot_1'`);
    const r = await Esteira.rascunhoDaCotacao(db, TN, 'cot_1', ANA);
    const p = await Esteira.painel(db, TN, r.id);
    assert.equal(p.contrato.tipo_contrato, 'instalacao');
    assert.equal(p.contrato.frequencia_cobranca, 'unique');
    assert.equal(Number(p.contrato.valor_mensal), 5200);
    assert.deepEqual(p.itens.map((i) => i.nome), ['Split 12.000 BTU', 'Instalação']);
    assert.equal((await db.dbGet(`SELECT status FROM cotacoes WHERE id = 'cot_1'`)).status, 'convertida');
    const de_novo = await Esteira.rascunhoDaCotacao(db, TN, 'cot_1', ANA);
    assert.deepEqual(de_novo, { id: r.id, criado: false });
});

T('Fase D: negócio ganho com proposta ACEITA no CRM: o rascunho nasce dos itens e do total dela', async () => {
    const Propostas = require('../services/crm/propostasCrm');
    process.env.CRM_API_TOKEN = 'dsk_teste';
    process.env.CRM_API_URL = 'https://crm.teste';
    const chamadas = [];
    Propostas._usarFetch(async (url) => {
        chamadas.push(url);
        const r = (st, d) => ({ ok: st === 200, status: st, text: async () => JSON.stringify({ data: d }) });
        if (/\/proposals\?lead_id=lead_pmoc&status=aceita/.test(url)) return r(200, [
            { id: 'p_velha', status: 'aceita', created_at: '2026-12-01T10:00:00Z' }, { id: 'p_nova', status: 'aceita', created_at: '2026-12-10T10:00:00Z' }]);
        if (/\/proposals\/p_nova$/.test(url)) return r(200, { id: 'p_nova', numero: 7, ano: 2026, versao: 2, status: 'aceita', titulo: 'PMOC Jardim', template_slug: 'empresa_contrato_de_manutencao_pmoc',
            total_cents: 162000, decided_at: '2026-12-12T15:00:00Z', pagamento: 'Boleto dia 10', condicoes: 'Reajuste anual pelo IPCA', itens: [
                { descricao: 'Manutenção preventiva mensal (12 splits)', quantidade: 1, preco_unitario_cents: 150000, desconto_cents: 0 },
                { descricao: 'Análise da qualidade do ar', quantidade: 2, preco_unitario_cents: 8000, desconto_cents: 4000 }] });
        if (/lead_falha/.test(url)) return r(503, null);
        return r(200, []);
    });
    try {
        const lead = { id: 'lead_pmoc', title: 'PMOC Jardim', value_cents: 99900, custom_fields: { servico: 'PMOC', bairro: 'Tatuapé' } };
        const a = await Esteira.rascunhoDoCrm(db, TN, { clienteId: 'cli_ok', lead });
        const p = await Esteira.painel(db, TN, a.id);
        assert.equal(p.contrato.tipo_contrato, 'pmoc');
        assert.equal(Number(p.contrato.valor_mensal), 1620, 'total da proposta, não o valor do card (999)');
        assert.deepEqual(p.itens.map((i) => [i.nome, Number(i.quantidade), Number(i.preco_unitario)]),
            [['Manutenção preventiva mensal (12 splits)', 1, 1500], ['Análise da qualidade do ar', 2, 60]], 'desconto do item entra no preço unitário');
        assert.match(p.contrato.observacoes, /Proposta 7\/2026 v2 aceita em 12\/12\/2026/);
        assert.match(p.contrato.observacoes, /Pagamento combinado: Boleto dia 10/);
        assert.match(p.contrato.observacoes, /Bairro: Tatuapé/);
        assert.ok(chamadas.every((u) => !/p_velha/.test(u)), 'só a aceita mais nova é aberta');
        // CRM fora do ar: o rascunho sai do valor do negócio, com aviso
        const b = await Esteira.rascunhoDoCrm(db, TN, { clienteId: 'cli_ok', lead: { id: 'lead_falha', title: 'Higienização', value_cents: 50000, custom_fields: { servico: 'Higienização' } } });
        const pb = await Esteira.painel(db, TN, b.id);
        assert.equal(Number(pb.contrato.valor_mensal), 500);
        assert.match(pb.contrato.observacoes, /Proposta do CRM não lida/);
    } finally {
        delete process.env.CRM_API_TOKEN;
        Propostas._usarFetch(null);
    }
});

T('reativarCancelado: so Cancelado volta a Ativo, com evento; Ativo e outros estados dao 409; so a empresa dona', async () => {
    const r = await Esteira.criarRascunho(db, TN, {
        cliente_id: 'cli_ok', tipo_contrato: 'pmoc', data_inicio: '2027-01-01',
        itens: [{ servico: 'manutencao_preventiva', quantidade: 4, preco_unitario: 300 }],
    }, ANA);
    // fora de Cancelado nao reativa: rascunho e ativo
    await assert.rejects(Esteira.reativarCancelado(db, TN, r.id, BIA), { code: 'ESTADO_INVALIDO', status: 409 });
    await Esteira.submeter(db, TN, r.id, ANA);
    await Esteira.ativarAssinadoEmPapel(db, TN, r.id, BIA);
    await assert.rejects(Esteira.reativarCancelado(db, TN, r.id, BIA), { code: 'JA_ATIVO', status: 409, message: 'Contrato já ativo.' });

    await db.dbRun(`UPDATE contratos SET status = 'Cancelado' WHERE id = ?`, [r.id]);
    await assert.rejects(Esteira.reativarCancelado(db, 'outra_empresa', r.id, BIA), { code: 'NAO_ENCONTRADO', status: 404 });
    assert.equal((await db.dbGet('SELECT status FROM contratos WHERE id = ?', [r.id])).status, 'Cancelado', 'outra empresa nao mexe');

    const ok = await Esteira.reativarCancelado(db, TN, r.id, BIA);
    assert.deepEqual(ok, { id: r.id, status: 'Ativo' });
    assert.equal((await db.dbGet('SELECT status FROM contratos WHERE id = ?', [r.id])).status, 'Ativo');
    const ev = await db.dbAll(`SELECT tipo, de_status, para_status, usuario_id, usuario_nome, nota FROM contrato_eventos WHERE contrato_id = ? AND tipo = 'reativado'`, [r.id]);
    assert.equal(ev.length, 1);
    assert.deepEqual([ev[0].de_status, ev[0].para_status, ev[0].usuario_id, ev[0].usuario_nome], ['Cancelado', 'Ativo', 'usr_bia', 'Bia']);
});

T('reativarCancelado: duas reativacoes ao mesmo tempo gravam um evento so', async () => {
    const r = await Esteira.criarRascunho(db, TN, {
        cliente_id: 'cli_ok', tipo_contrato: 'pmoc', data_inicio: '2027-01-01',
        itens: [{ servico: 'manutencao_preventiva', quantidade: 2, preco_unitario: 300 }],
    }, ANA);
    await Esteira.submeter(db, TN, r.id, ANA);
    await Esteira.ativarAssinadoEmPapel(db, TN, r.id, BIA);
    await db.dbRun(`UPDATE contratos SET status = 'Cancelado' WHERE id = ?`, [r.id]);
    const res = await Promise.allSettled([Esteira.reativarCancelado(db, TN, r.id, ANA), Esteira.reativarCancelado(db, TN, r.id, BIA)]);
    assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1, 'so uma passa');
    assert.equal(res.filter((x) => x.status === 'rejected').length, 1);
    const n = await db.dbGet(`SELECT COUNT(*) AS n FROM contrato_eventos WHERE contrato_id = ? AND tipo = 'reativado'`, [r.id]);
    assert.equal(Number(n.n), 1);
});
