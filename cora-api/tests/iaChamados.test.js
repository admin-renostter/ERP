// IA-1: classificação e resumo de chamados (roteador simulado, PostgreSQL de verdade).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const IA = require('../services/ia/cliente');
const Chamados = require('../services/ia/chamados');

test('classificação fora das opções é recusada; números e listas são limpos', () => {
    assert.throws(() => Chamados.normalizarClassificacao({ categoria: 'urgente', prioridade: 'alta' }), { code: 'IA_RESPOSTA_INVALIDA' });
    const n = Chamados.normalizarClassificacao({ categoria: 'corretiva', prioridade: 'alta', confianca: 3,
        equipamento: { tipo: 'split', capacidade_btu: '12000', quantidade: 'dois' }, perguntas: ['a', '', 'b', 'c', 'd', 'e'] });
    assert.equal(n.confianca, 1);
    assert.equal(n.equipamento.capacidade_btu, 12000);
    assert.equal(n.equipamento.quantidade, null);
    assert.deepEqual(n.perguntas, ['a', 'b', 'c', 'd']);
});

const T = disponivel ? test : test.skip;
let banco, db;
const enviados = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    process.env.IA_ATIVA = 'true';
    process.env.IA_API_KEY = 'teste';
    await db.dbRun(`INSERT INTO clientes (id, nome, email, telefone, endereco, tenant_id) VALUES ('cli_ia', 'Mercado Bom Preço', 'mb@x.com', '(11) 97777-6666', 'Av. Paulista, 1000', 'tnt_default')`);
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, titulo, descricao, categoria, prioridade, status, tenant_id) VALUES
        ('ch_1', 'cli_ia', 'Ar não gela', 'O split de 12000 BTU do Mercado Bom Preço parou de gelar e está pingando. Ligar no (11) 97777-6666.', 'Manutenção Corretiva', 'Média', 'Aberto', 'tnt_default'),
        ('ch_2', 'cli_ia', 'Orçamento', 'Quero orçamento', 'Suporte Técnico', 'Média', 'Aberto', 'tnt_default')`);
    await db.dbRun(`INSERT INTO chamado_comentarios (id, chamado_id, autor_papel, texto, interno, tenant_id) VALUES
        ('cc_1', 'ch_1', 'tech', 'Limpeza de filtros e serpentina; dreno desentupido. Pressão de sucção 65 psi. Recomendo higienização em 6 meses.', 1, 'tnt_default')`);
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

T('classificar: dados do cliente não saem, sugestão fica guardada e volta na consulta', async () => {
    responde({ categoria: 'corretiva', prioridade: 'alta', motivo: 'Equipamento parado no [CLIENTE_1]', confianca: 0.9,
        equipamento: { tipo: 'split', capacidade_btu: 12000, quantidade: 1 }, perguntas: ['O disjuntor está ligado?'] });
    const r = await Chamados.classificar(db, { chamadoId: 'ch_1', usuario: { id: 'usr_a' } });
    const corpo = JSON.stringify(enviados.at(-1));
    assert.ok(!corpo.includes('Mercado Bom') && !corpo.includes('97777'), 'nome e telefone mascarados');
    assert.equal(r.categoria, 'corretiva');
    assert.equal(r.prioridade, 'alta');
    assert.equal(r.motivo, 'Equipamento parado no Mercado Bom Preço', 'marcador volta com o nome');
    const s = await Chamados.sugestoes(db, { chamadoId: 'ch_1' });
    assert.equal(s.classificacao.prioridade, 'alta');
    assert.equal(s.resumo, null);
    const ch = await db.dbGet(`SELECT prioridade FROM chamados WHERE id = 'ch_1'`);
    assert.equal(ch.prioridade, 'Média', 'a IA não altera o chamado sozinha');
});

T('resumir: usa o histórico do técnico; sem histórico pede para registrar antes', async () => {
    await assert.rejects(Chamados.resumir(db, { chamadoId: 'ch_2' }), { code: 'SEM_REGISTROS' });
    responde({ resumo_cliente: 'Fizemos a limpeza e desentupimos o dreno.', registro_tecnico: {
        servicos_executados: ['Limpeza de filtros e serpentina', 'Desentupimento do dreno'], medicoes: ['Sucção 65 psi'],
        recomendacoes: ['Higienização em 6 meses'], pecas_e_materiais: [], pendencias: 'nenhuma' } });
    const r = await Chamados.resumir(db, { chamadoId: 'ch_1', usuario: { id: 'usr_a' } });
    assert.match(enviados.at(-1).messages[1].content, /65 psi/);
    assert.deepEqual(r.registro_tecnico.medicoes, ['Sucção 65 psi']);
    assert.deepEqual(r.registro_tecnico.pendencias, [], 'texto solto vira lista vazia');
    assert.equal((await Chamados.sugestoes(db, { chamadoId: 'ch_1' })).resumo.resumo_cliente, 'Fizemos a limpeza e desentupimos o dreno.');
});

T('chamado de outra empresa ou inexistente não é lido', async () => {
    await assert.rejects(Chamados.classificar(db, { chamadoId: 'ch_1', tenant: 'tnt_outra' }), { code: 'NAO_ENCONTRADO' });
    await assert.rejects(Chamados.classificar(db, { chamadoId: 'nao_existe' }), { code: 'NAO_ENCONTRADO' });
});
