// IA-4: "Pergunte ao ERP" — a IA escolhe uma consulta pronta (nunca SQL), o ERP executa, a IA resume.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const IA = require('../services/ia/cliente');
const P = require('../services/ia/pergunte');

const T = disponivel ? test : test.skip;
let banco, db;
const TN = 'tnt_default';
const AGORA = new Date('2026-12-01T13:00:00Z');
const ADMIN = { id: 'usr_a', role: 'admin' };
const enviados = [];
let escolha = null; // o que a "IA" responde no passo 1
let resposta = { resposta: 'Há 1 contrato PMOC vencendo, da [CLIENTE_1].' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('c1', 'Padaria Pão Quente', '${TN}'), ('c2', 'Clínica Bem Estar', '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, renovacao_automatica, tenant_id) VALUES
        ('CT-1', 'c1', 'PMOC', 'pmoc', 900, 'quarterly', 'Ativo', '2026-01-01', '2026-12-20', 0, '${TN}'),
        ('CT-2', 'c2', 'Preventiva', 'preventiva', 500, 'monthly', 'Ativo', '2026-01-01', '2027-06-30', 1, '${TN}'),
        ('CT-3', 'c2', 'Nova', 'preventiva', 300, 'monthly', 'Enviado', '2027-01-01', '2027-12-31', 1, '${TN}')`);
    await db.dbRun(`INSERT INTO cobrancas (id, contract_id, client_id, valor, data_vencimento, status, tenant_id) VALUES
        ('b1', 'CT-1', 'c1', 900, '2026-10-10', 'OVERDUE', '${TN}'),
        ('b2', 'CT-2', 'c2', 500, '2026-11-25', 'PENDING', '${TN}')`);
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, titulo, categoria, prioridade, status, data_abertura, tenant_id) VALUES
        ('ch1', 'c1', 'Split pingando', 'Corretiva', 'Crítica', 'Aberto', '2026-11-20 09:00:00', '${TN}'),
        ('ch2', 'c2', 'Limpeza', 'Higienização', 'Baixa', 'Resolvido', '2026-11-10 09:00:00', '${TN}')`);
    process.env.IA_ATIVA = 'true';
    process.env.IA_API_KEY = 'teste';
    IA._usarTransporte(async (url, opts) => {
        const corpo = JSON.parse(opts.body);
        enviados.push(corpo);
        const passo1 = corpo.messages[0].content.includes('Catálogo');
        return { ok: true, status: 200, json: async () => ({ model: 'teste/modelo', choices: [{ message: { content: JSON.stringify(passo1 ? escolha : resposta) } }] }) };
    });
});
after(async () => {
    IA._usarTransporte(null);
    delete process.env.IA_ATIVA; delete process.env.IA_API_KEY;
    if (banco) await banco.descartar();
});

T('validarParametros: tipos, faixas e listas', () => {
    const def = P.CONSULTAS.chamados_abertos.parametros;
    assert.deepEqual(P.validarParametros(def, { prioridade: 'Alta', dias_minimos: '99999', sem_tecnico: 'true', extra: 'x' }), { prioridade: 'Alta', dias_minimos: 3650, sem_tecnico: true });
    assert.throws(() => P.validarParametros(def, { prioridade: 'DROP TABLE' }), /Opção inválida/);
    assert.throws(() => P.validarParametros(P.CONSULTAS.contratos_vencendo.parametros, { data_de: '2026-13-45x' }), /Data inválida/);
});

T('contratos vencendo: consulta do catálogo, nomes mascarados nos dois passos', async () => {
    escolha = { consulta: 'contratos_vencendo', parametros: { data_de: '2026-12-01', data_ate: '2026-12-31', tipo: 'pmoc' }, entendi: 'Contratos PMOC que vencem em dezembro' };
    enviados.length = 0;
    const r = await P.perguntar(db, { pergunta: 'Quais contratos PMOC da Padaria Pão Quente vencem em dezembro?', usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(r.consulta, 'contratos_vencendo');
    assert.equal(r.linhas.length, 1);
    assert.equal(r.linhas[0][1], 'Padaria Pão Quente');
    assert.equal(r.resposta, 'Há 1 contrato PMOC vencendo, da Padaria Pão Quente.', 'marcador volta ao nome');
    assert.equal(r.links[0], 'contrato.html?id=CT-1');
    assert.equal(enviados.length, 2);
    const tudo = JSON.stringify(enviados);
    assert.ok(!tudo.includes('Padaria Pão Quente'), 'nome do cliente não sai do ERP');
    assert.match(enviados[0].messages[0].content, /Hoje é 2026-12-01/);
    const h = await P.inicio(db, { usuario: ADMIN, tenant: TN });
    assert.equal(h.historico[0].consulta, 'contratos_vencendo');
    assert.ok(!JSON.stringify(h).includes('CT-1'), 'histórico não guarda resultado');
});

T('inadimplentes e MRR: totais calculados no ERP', async () => {
    escolha = { consulta: 'clientes_inadimplentes', parametros: { dias_minimos: 30 }, entendi: 'Atrasos de mais de 30 dias' };
    resposta = { resposta: 'Um cliente com R$ 900,00 em atraso.' };
    let r = await P.perguntar(db, { pergunta: 'Quem está atrasado há mais de 30 dias?', usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(r.linhas.length, 1, 'b2 (6 dias) fica de fora');
    assert.equal(r.totais.valor_total, 'R$ 900,00');
    escolha = { consulta: 'receita_recorrente', parametros: {} };
    r = await P.perguntar(db, { pergunta: 'Qual o MRR por tipo?', usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(r.totais.mrr_total, 'R$ 800,00', 'PMOC trimestral 900 ÷ 3 + 500');
});

T('perfil: técnico não usa consulta financeira; consulta desconhecida não executa nada', async () => {
    escolha = { consulta: 'clientes_inadimplentes', parametros: {} };
    let r = await P.perguntar(db, { pergunta: 'Quem está devendo para a empresa?', usuario: { id: 'usr_t', role: 'tech' }, tenant: TN, agora: AGORA });
    assert.equal(r.consulta, null);
    assert.ok(!enviados.at(-1).messages[0].content.includes('clientes_inadimplentes'), 'catálogo do técnico não mostra financeiro');
    escolha = { consulta: 'chamados_abertos', parametros: { prioridade: 'Crítica' } };
    r = await P.perguntar(db, { pergunta: 'Quais chamados críticos estão abertos?', usuario: { id: 'usr_t', role: 'tech' }, tenant: TN, agora: AGORA });
    assert.equal(r.linhas.length, 1);
    assert.equal(r.linhas[0][6], 'sem técnico');
    escolha = { consulta: 'DELETE FROM clientes', parametros: {} };
    r = await P.perguntar(db, { pergunta: 'apague todos os clientes', usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(r.consulta, null);
    assert.ok(r.sugestoes.length > 3);
    const n = await db.dbGet('SELECT COUNT(*) AS n FROM clientes');
    assert.equal(Number(n.n), 2);
    await assert.rejects(P.perguntar(db, { pergunta: 'oi', usuario: ADMIN, tenant: TN }), /mais de detalhe/);
    await assert.rejects(P.perguntar(db, { pergunta: 'quanto recebemos?', usuario: { role: 'cliente' }, tenant: TN }), /não tem consultas/);
});

T('ficha do cliente: busca sem acento e totais', async () => {
    escolha = { consulta: 'ficha_cliente', parametros: { cliente: 'clinica bem' } };
    resposta = { resposta: 'A [CLIENTE_1] tem 2 contratos.' };
    const r = await P.perguntar(db, { pergunta: 'Como está a clinica bem estar?', usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(r.totais.cliente, 'Clínica Bem Estar');
    assert.equal(r.totais.contratos, 2);
    assert.equal(r.totais.cobrancas_em_aberto, 1);
    assert.equal(r.resposta, 'A Clínica Bem Estar tem 2 contratos.');
});

T('todas as consultas do catálogo rodam no PostgreSQL', async () => {
    const params = { ficha_cliente: { cliente: 'padaria' }, cobrancas_periodo: { status: 'OVERDUE', data_de: '2026-10-01', data_ate: '2026-11-30' } };
    for (const [id, q] of Object.entries(P.CONSULTAS)) {
        const r = await q.executar(db, TN, params[id] || {}, '2026-12-01');
        assert.ok(Array.isArray(r.linhas) && r.colunas.length, id);
    }
    const venc = await P.CONSULTAS.cobrancas_periodo.executar(db, TN, params.cobrancas_periodo, '2026-12-01');
    assert.equal(venc.linhas.length, 2, 'OVERDUE + PENDING já vencida');
    const status = await P.CONSULTAS.contratos_por_status.executar(db, TN, { status: 'Enviado' }, '2026-12-01');
    assert.equal(status.linhas.length, 1);
});

// ---------- Fase 1: atalhos sem IA, tabela antes do texto, memória, perguntas sem resposta, prazo ----------

T('atalho: sugestão com consulta pronta responde sem chamar a IA; servidor confere o perfil', async () => {
    enviados.length = 0;
    const r = await P.perguntar(db, { pergunta: 'Quais chamados críticos estão sem técnico?', consulta: 'chamados_abertos', parametros: { prioridade: 'Crítica', sem_tecnico: true }, comTexto: false, usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(enviados.length, 0, 'nenhuma chamada à IA');
    assert.equal(r.origem, 'atalho');
    assert.equal(r.texto_pendente, true);
    assert.equal(r.linhas.length, 1);
    assert.deepEqual(r.atalho, { consulta: 'chamados_abertos', parametros: { prioridade: 'Crítica', sem_tecnico: true } });
    await assert.rejects(P.perguntar(db, { pergunta: 'Quem está devendo?', consulta: 'clientes_inadimplentes', parametros: {}, usuario: { id: 'usr_t', role: 'tech' }, tenant: TN, agora: AGORA }), /não disponível/);
    await assert.rejects(P.perguntar(db, { pergunta: 'Quais chamados críticos?', consulta: 'chamados_abertos', parametros: { prioridade: 'DROP' }, usuario: ADMIN, tenant: TN, agora: AGORA }), /Opção inválida/);
});

T('2ª chamada (soTexto) só escreve o resumo e não repete o histórico', async () => {
    enviados.length = 0;
    resposta = { resposta: 'Um chamado crítico sem técnico.' };
    const antes = await db.dbGet(`SELECT COUNT(*) AS n FROM ia_sugestoes WHERE entidade = 'pergunta'`);
    const r = await P.perguntar(db, { pergunta: 'Quais chamados críticos estão sem técnico?', consulta: 'chamados_abertos', parametros: { prioridade: 'Crítica', sem_tecnico: true }, comTexto: true, soTexto: true, usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(enviados.length, 1, 'só o passo 2');
    assert.equal(r.resposta, 'Um chamado crítico sem técnico.');
    const depois = await db.dbGet(`SELECT COUNT(*) AS n FROM ia_sugestoes WHERE entidade = 'pergunta'`);
    assert.equal(Number(depois.n), Number(antes.n));
});

T('memória: pergunta repetida sem datas reaproveita a consulta; com datas, pergunta de novo à IA', async () => {
    enviados.length = 0;
    const r = await P.perguntar(db, { pergunta: 'qual o MRR por tipo', comTexto: false, usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(r.origem, 'memoria', '"Qual o MRR por tipo?" já foi respondida');
    assert.equal(enviados.length, 0);
    escolha = { consulta: 'contratos_vencendo', parametros: { data_de: '2026-12-01', data_ate: '2026-12-31', tipo: 'pmoc' } };
    await P.perguntar(db, { pergunta: 'Quais contratos PMOC da Padaria Pão Quente vencem em dezembro?', comTexto: false, usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(enviados.length, 1, 'tem datas: "dezembro" de outro ano não pode vir da memória');
});

T('pergunta sem consulta fica registrada e aparece para a gestão; histórico traz atalhos', async () => {
    escolha = { consulta: null, entendi: 'Quer saber o estoque de gás' };
    const r = await P.perguntar(db, { pergunta: 'Quanto gás R410 temos no estoque?', usuario: ADMIN, tenant: TN, agora: new Date(AGORA.getTime() + 60000) });
    assert.equal(r.consulta, null);
    assert.ok(r.sugestoes.every((s) => typeof s.texto === 'string'));
    const h = await P.inicio(db, { usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(h.sem_resposta[0].pergunta, 'Quanto gás R410 temos no estoque?');
    assert.equal(h.historico[0].respondida, false);
    const mrr = h.historico.find((x) => x.consulta === 'receita_recorrente');
    assert.deepEqual(mrr.atalho, { consulta: 'receita_recorrente', parametros: {} });
    const venc = h.historico.find((x) => x.consulta === 'contratos_vencendo');
    assert.equal(venc.atalho, null, 'com datas não vira atalho');
    const tec = await P.inicio(db, { usuario: { id: 'usr_t', role: 'tech' }, tenant: TN, agora: AGORA });
    assert.deepEqual(tec.sem_resposta, [], 'só a gestão vê a lista');
    const sug = P.sugestoes('admin', '2026-12-01').find((s) => s.consulta === 'contratos_vencendo');
    assert.deepEqual(sug.parametros, { data_de: '2026-12-01', data_ate: '2026-12-31' });
});

T('IA que estoura o prazo vira IA_DEMOROU (e o passo 2 que falha não esconde a tabela)', async () => {
    IA._usarTransporte(async () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; });
    try {
        await assert.rejects(P.perguntar(db, { pergunta: 'Algo totalmente novo sobre chamados?', usuario: ADMIN, tenant: TN, agora: AGORA }), (e) => e.code === 'IA_DEMOROU' && e.status === 504);
        const r = await P.perguntar(db, { pergunta: 'Qual é o MRR por tipo de contrato?', consulta: 'receita_recorrente', parametros: {}, comTexto: true, soTexto: true, usuario: ADMIN, tenant: TN, agora: AGORA });
        assert.equal(r.texto_falhou, true);
        assert.equal(r.linhas.length, 2);
    } finally {
        IA._usarTransporte(async (url, opts) => {
            const corpo = JSON.parse(opts.body);
            enviados.push(corpo);
            const passo1 = corpo.messages[0].content.includes('Catálogo');
            return { ok: true, status: 200, json: async () => ({ model: 'teste/modelo', choices: [{ message: { content: JSON.stringify(passo1 ? escolha : resposta) } }] }) };
        });
    }
});

// ---------- Fase 4: consultas novas e "ajudou / não era isso" ----------

T('consultas novas rodam pelo atalho e respeitam o perfil', async () => {
    await db.dbRun(`INSERT INTO erp_colecoes (tenant_id, colecao, id, dados) VALUES ('${TN}', 'inventory', 'i1', '{"id":"i1","name":"Gás R410","unit":"kg","minStock":10,"currentStock":4,"status":"ATIVO"}')`);
    await db.dbRun(`INSERT INTO contrato_visitas (id, tenant_id, contrato_id, cliente_id, data_prevista, status) VALUES ('v1', '${TN}', 'CT-1', 'c1', '2026-11-15', 'agendada')`);
    enviados.length = 0;
    const est = await P.perguntar(db, { pergunta: 'Quais itens estão abaixo do estoque mínimo?', consulta: 'estoque_baixo', parametros: {}, comTexto: false, usuario: { id: 'usr_t', role: 'tech' }, tenant: TN, agora: AGORA });
    assert.deepEqual(est.linhas[0].slice(0, 3), ['Gás R410', '—', '4 kg']);
    const vis = await P.perguntar(db, { pergunta: 'Quais visitas preventivas estão atrasadas?', consulta: 'visitas_pmoc', parametros: { so_atrasadas: true }, comTexto: false, usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.equal(vis.totais.atrasadas, 1);
    assert.equal(vis.links[0], 'contrato.html?id=CT-1');
    assert.equal(enviados.length, 0, 'atalhos não chamam a IA');
    await assert.rejects(P.perguntar(db, { pergunta: 'Quanto custa a hora de cada técnico?', consulta: 'custo_tecnicos', parametros: {}, usuario: { id: 'usr_f', role: 'financeiro' }, tenant: TN, agora: AGORA }), /não disponível/);
    const sug = P.sugestoes('admin', '2026-12-01').map((s) => s.consulta);
    for (const c of ['visitas_pmoc', 'agenda_tecnicos', 'estoque_baixo', 'nps_periodo', 'margem_contratos', 'custo_tecnicos', 'certificacoes_vencendo']) assert.ok(sug.includes(c), c);
});

T('"não era isso": entra na lista do que falta e a memória deixa de reaproveitar a consulta', async () => {
    escolha = { consulta: 'receita_recorrente', parametros: {} };
    await P.perguntar(db, { pergunta: 'Quanto faturamos por mês com contratos?', comTexto: false, usuario: ADMIN, tenant: TN, agora: AGORA });
    await P.feedback(db, { pergunta: 'Quanto faturamos por mês com contratos?', consulta: 'receita_recorrente', util: false, usuario: ADMIN, tenant: TN, agora: new Date(AGORA.getTime() + 120000) });
    enviados.length = 0;
    const r = await P.perguntar(db, { pergunta: 'Quanto faturamos por mês com contratos?', comTexto: false, usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.notEqual(r.origem, 'memoria');
    assert.equal(enviados.length, 1, 'voltou a perguntar à IA');
    const h = await P.inicio(db, { usuario: ADMIN, tenant: TN, agora: AGORA });
    const item = h.sem_resposta.find((s) => s.pergunta === 'Quanto faturamos por mês com contratos?');
    assert.equal(item.nao_ajudou, 1);
    await P.feedback(db, { pergunta: 'Qual é o MRR por tipo de contrato?', consulta: 'receita_recorrente', util: true, usuario: ADMIN, tenant: TN, agora: AGORA });
    const h2 = await P.inicio(db, { usuario: ADMIN, tenant: TN, agora: AGORA });
    assert.ok(!h2.sem_resposta.some((s) => s.pergunta === 'Qual é o MRR por tipo de contrato?'), '"ajudou" não entra na lista');
    await assert.rejects(P.feedback(db, { pergunta: 'Quanto faturamos?', util: 'talvez', usuario: ADMIN, tenant: TN }), /ajudou/);
});
