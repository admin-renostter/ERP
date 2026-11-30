// IA-3: indicadores financeiros da semana (do banco) + resumo e ações da IA (roteador simulado).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const IA = require('../services/ia/cliente');
const Fin = require('../services/ia/financeiro');

const T = disponivel ? test : test.skip;
let banco, db;
const TN = 'tnt_default';
const AGORA = new Date('2026-12-01T13:00:00Z'); // terça, 10h em São Paulo
const enviados = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('c1', 'Padaria Pão Quente', '${TN}'), ('c2', 'Clínica Bem Estar', '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, renovacao_automatica, tenant_id) VALUES
        ('CT-1', 'c1', 'PMOC', 900, 'quarterly', 'Ativo', '2026-01-01', '2026-12-20', 0, '${TN}'),
        ('CT-2', 'c2', 'Preventiva', 500, 'monthly', 'Ativo', '2026-01-01', '2027-06-30', 1, '${TN}'),
        ('CT-3', 'c2', 'Nova', 300, 'monthly', 'Enviado', '2027-01-01', '2027-12-31', 1, '${TN}')`);
    await db.dbRun(`UPDATE contratos SET enviado_em = ? WHERE id = 'CT-3'`, [new Date('2026-11-20T12:00:00Z')]);
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, valor, data_vencimento, status, data_pagamento, tenant_id) VALUES
        ('b1', 'CT-1', 'c1', 900, '2026-11-10', 'OVERDUE', NULL, '${TN}'),
        ('b2', 'CT-2', 'c2', 500, '2026-11-25', 'PENDING', NULL, '${TN}'),
        ('b3', 'CT-2', 'c2', 500, '2026-12-05', 'PENDING', NULL, '${TN}'),
        ('b4', 'CT-2', 'c2', 500, '2026-11-05', 'PAID', '2026-11-28 10:00:00', '${TN}')`);
    await db.dbRun(`INSERT INTO fin_contas (tipo, descricao, fornecedor, valor_inicial, data_vencimento, status, tenant_id) VALUES
        ('pagar', 'Aluguel', 'Imobiliária', 2000, '2026-12-03', 'aberto', '${TN}'),
        ('pagar', 'Gás refrigerante', 'Fornecedor X', 350, '2026-11-28', 'aberto', '${TN}')`);
    await db.dbRun(`INSERT INTO fin_fluxo_caixa (tipo, categoria, valor, data, status, tenant_id) VALUES
        ('entrada', 'vendas', 1500, '2026-12-10', 'previsto', '${TN}'), ('saida', 'folha', 4000, '2026-12-05', 'previsto', '${TN}')`);
    process.env.IA_ATIVA = 'true';
    process.env.IA_API_KEY = 'teste';
});
after(async () => {
    IA._usarTransporte(null);
    delete process.env.IA_ATIVA; delete process.env.IA_API_KEY; delete process.env.FINANCEIRO_RESUMO_EMAIL;
    if (banco) await banco.descartar();
});

T('indicadores: números saem do banco', async () => {
    const i = await Fin.indicadores(db, { agora: AGORA });
    assert.equal(i.data, '2026-12-01');
    assert.equal(i.inadimplencia.total, 1400, 'vencida OVERDUE + PENDING com vencimento passado');
    assert.equal(i.inadimplencia.titulos, 2);
    assert.deepEqual(i.inadimplencia.principais[0], { cliente: 'Padaria Pão Quente', valor: 900, titulos: 1, maior_atraso_dias: 21 });
    assert.equal(i.semana.a_receber.valor, 500);
    assert.equal(i.semana.a_pagar.valor, 2350);
    assert.equal(i.semana.a_pagar.ja_atrasado.valor, 350);
    assert.equal(i.semana.recebido_ultimos_7_dias.valor, 500);
    assert.equal(i.recorrencia.mrr, 800, 'PMOC trimestral 900 ÷ 3 + 500');
    assert.equal(i.contratos_vencendo_30_dias.length, 1);
    assert.equal(i.contratos_vencendo_30_dias[0].renova_sozinho, false);
    assert.deepEqual(i.esteira_contratos.Enviado, { qtd: 1, parados_mais_5_dias: 1 });
    assert.equal(i.caixa_previsto_30_dias.saldo, -2500);
});

T('resumo: nomes mascarados, ações ordenadas, número inventado vira aviso; rotina manda e-mail', async () => {
    IA._usarTransporte(async (url, opts) => {
        enviados.push(JSON.parse(opts.body));
        return { ok: true, status: 200, json: async () => ({ model: 'teste/modelo', choices: [{ message: { content: JSON.stringify({
            resumo: 'Semana com R$ 1.400,00 em atraso, a maior parte da [CLIENTE_1].',
            destaques: ['Caixa previsto negativo em R$ 2.500,00.'],
            acoes: [
                { prioridade: 'baixa', area: 'contratos', titulo: 'Lembrar o cliente do contrato enviado', detalhe: 'CT-3 está parado há mais de 5 dias.' },
                { prioridade: 'alta', area: 'cobranca', titulo: 'Cobrar a [CLIENTE_1]', detalhe: 'R$ 900,00 vencidos há 21 dias; ofereça desconto de R$ 750,00.' },
            ] }) } }] }) };
    });
    const r = await Fin.gerar(db, { agora: AGORA, usuario: { id: 'usr_f' } });
    const corpo = JSON.stringify(enviados.at(-1));
    assert.ok(!corpo.includes('Padaria Pão Quente') && !corpo.includes('Clínica Bem Estar'), 'nomes dos clientes não saem');
    assert.match(enviados.at(-1).messages[1].content, /R\$\s1\.400,00/, 'IA recebe valores já formatados');
    assert.equal(r.acoes[0].prioridade, 'alta', 'ações em ordem de prioridade');
    assert.equal(r.acoes[0].titulo, 'Cobrar a Padaria Pão Quente');
    assert.equal(r.avisos.length, 1);
    assert.match(r.avisos[0], /R\$ 750,00 não aparece/);
    const p = await Fin.painel(db, {});
    assert.equal(p.ultimo.resumo, 'Semana com R$ 1.400,00 em atraso, a maior parte da Padaria Pão Quente.');

    process.env.FINANCEIRO_RESUMO_EMAIL = 'dono@renostter.com, financeiro@renostter.com';
    const emails = [];
    const rot = await Fin.rotinaSemanal(db, { enviar: async (m) => { emails.push(m); return { mode: 'smtp' }; } });
    assert.equal(rot.email, 2);
    assert.deepEqual(emails.map((m) => m.to), ['dono@renostter.com', 'financeiro@renostter.com']);
    assert.match(emails[0].html, /ALTA/);
});
