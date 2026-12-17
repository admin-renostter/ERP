// Painel comercial: espelho do funil do CRM (MCP), histórico de etapas e os cinco blocos.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Espelho, Painel;
const TN = 'tnt_default';
const sp = (s) => new Date(`${s}-03:00`);
const P = 'pip-orc';
const ETAPAS = [
    { id: 'st1', name: 'Pedido novo', position: 1000 }, { id: 'st2', name: 'Já respondi', position: 2000 },
    { id: 'st3', name: 'Orçamento enviado', position: 3000 }, { id: 'st4', name: 'Negociando', position: 4000 },
];
let leads = [];
const chamadas = [];

function lead(id, extra = {}) {
    return { id, pipeline_id: P, stage_id: 'st1', status: 'open', title: `Negócio ${id}`, source: 'webhook', custom_fields: { origem: 'site' },
        value_cents: 100000, created_at: '2026-12-01T12:00:00Z', stage_changed_at: '2026-12-01T12:00:00Z', closed_at: null, lost_reason: null, ...extra };
}
function sse(obj) { return `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: '1', result: { structuredContent: obj, content: [{ type: 'text', text: JSON.stringify(obj) }] } })}\n\n`; }

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Espelho = require('../services/comercial/espelhoFunil');
    Painel = require('../services/comercial/painel');
    process.env.CRM_API_TOKEN = 'dsk_teste';
    Espelho._usarFetch(async (url, opts) => {
        const corpo = JSON.parse(opts.body);
        const { name, arguments: a } = corpo.params;
        chamadas.push(name);
        let r;
        if (name === 'crm_list_pipelines') r = { pipelines: [{ id: P, name: 'Orçamentos', is_default: true, is_archived: false }] };
        else if (name === 'crm_list_stages') r = { etapas: ETAPAS };
        else if (name === 'crm_list_leads') r = a.cursor ? { leads: leads.slice(3), cursor: null } : { leads: leads.slice(0, 3), cursor: leads.length > 3 ? 'c2' : null };
        return { ok: true, status: 200, text: async () => sse(r) };
    });
});
after(async () => {
    delete process.env.CRM_API_TOKEN;
    if (Espelho) Espelho._usarFetch(null);
    if (banco) await banco.descartar();
});

T('espelho: lê funil, etapas e negócios (com paginação) e registra cada passagem de etapa', async () => {
    leads = [lead('L1'), lead('L2', { custom_fields: { origem: 'email' } }), lead('L3'), lead('L4', { stage_id: 'st2', stage_changed_at: '2026-12-03T12:00:00Z' }),
        lead('L5'), lead('L6', { custom_fields: {}, source: 'manual' })];
    let r = await Espelho.sincronizar(db, { agora: sp('2026-12-05T10:00:00') });
    assert.equal(r.negocios, 6);
    assert.equal(r.etapas, 4);
    assert.ok(chamadas.filter((c) => c === 'crm_list_leads').length >= 2, 'paginou');
    assert.equal((await db.dbGet(`SELECT COUNT(*)::int AS n FROM crm_funil_historico WHERE saiu_em IS NULL`)).n, 6);

    // L1 anda duas etapas, L2 é ganho, L3 perdido em "Já respondi", L4 continua
    leads[0] = lead('L1', { stage_id: 'st2', stage_changed_at: '2026-12-06T12:00:00Z' });
    await Espelho.sincronizar(db, { agora: sp('2026-12-06T10:00:00') });
    leads[0] = lead('L1', { stage_id: 'st3', stage_changed_at: '2026-12-08T12:00:00Z' });
    leads[1] = lead('L2', { custom_fields: { origem: 'email' }, stage_id: 'st4', stage_changed_at: '2026-12-09T12:00:00Z' });
    leads[2] = lead('L3', { stage_id: 'st2', stage_changed_at: '2026-12-04T12:00:00Z' });
    await Espelho.sincronizar(db, { agora: sp('2026-12-09T10:00:00') });
    leads[1] = lead('L2', { custom_fields: { origem: 'email' }, stage_id: 'st4', status: 'won', closed_at: '2026-12-10T15:00:00Z', stage_changed_at: '2026-12-09T12:00:00Z' });
    leads[2] = lead('L3', { stage_id: 'st2', status: 'lost', closed_at: '2026-12-10T15:00:00Z', lost_reason: 'Preço', lost_from_stage_id: 'st2', stage_changed_at: '2026-12-04T12:00:00Z' });
    r = await Espelho.sincronizar(db, { agora: sp('2026-12-10T13:00:00') });
    assert.equal(r.mudancas, 2);
    const h1 = await db.dbAll(`SELECT stage_id, entrou_em, saiu_em, saiu_para FROM crm_funil_historico WHERE lead_id = 'L1' ORDER BY entrou_em`);
    assert.deepEqual(h1.map((h) => [h.stage_id, h.saiu_para]), [['st1', 'st2'], ['st2', 'st3'], ['st3', null]]);
    assert.equal(new Date(h1[0].saiu_em).toISOString(), '2026-12-06T12:00:00.000Z', 'saída = hora em que entrou na etapa seguinte (do CRM)');
    const h2 = await db.dbAll(`SELECT stage_id, saiu_para FROM crm_funil_historico WHERE lead_id = 'L2' ORDER BY entrou_em`);
    assert.deepEqual(h2.map((h) => [h.stage_id, h.saiu_para]), [['st1', 'st4'], ['st4', 'won']]);
    // sumiu do CRM → sai do painel
    leads = leads.filter((l) => l.id !== 'L6');
    await Espelho.sincronizar(db, { agora: sp('2026-12-10T14:00:00') });
    assert.ok((await db.dbGet(`SELECT removido_em FROM crm_funil_espelho WHERE lead_id = 'L6'`)).removido_em);
});

T('sem token do CRM a leitura não roda', async () => {
    const t = process.env.CRM_API_TOKEN;
    delete process.env.CRM_API_TOKEN;
    assert.equal((await Espelho.sincronizar(db)).resultado, 'sem_token');
    process.env.CRM_API_TOKEN = t;
});

T('painel: cinco blocos, com amostra pequena dizendo "sem dado" em vez de taxa', async () => {
    // prospecção: acumulados por dia (Sellbird)
    await db.dbRun(`INSERT INTO prospeccao_diaria (tenant_id, dia, empresas, prospects, emails_enviados, respostas, respostas_positivas, descadastros, envio_status) VALUES
        ('${TN}', '2026-11-25', 100, 0, 0, 0, 0, 0, 'pausado'), ('${TN}', '2026-12-10', 115, 12, 40, 6, 2, 1, 'ativo')`);
    // reuniões: uma com ata aprovada (2 ações da Renostter: uma feita no CRM, outra vencida) e uma aguardando revisão
    const ata = { acoes: [{ descricao: 'Enviar proposta', lado: 'renostter', responsavel: 'Lucas', prazo: '2026-12-08', crm_tarefa_id: 't1' },
        { descricao: 'Levantar fotos', lado: 'renostter', responsavel: 'Lucas', prazo: '2026-12-09', crm_tarefa_id: 't2' },
        { descricao: 'Mandar planta', lado: 'cliente', responsavel: 'Cliente', prazo: '2026-12-08' }] };
    await db.dbRun(`INSERT INTO reunioes (id, tenant_id, titulo, crm_lead_id, data_reuniao, responsavel_nome, status, ata_revisada_json) VALUES
        ('r1', '${TN}', 'Visita clínica', 'L2', ?, 'Lucas', 'enviada_crm', ?), ('r2', '${TN}', 'Call condomínio', 'L1', ?, 'Lucas', 'aguardando_revisao', null)`,
    [sp('2026-12-05T10:00:00'), JSON.stringify(ata), sp('2026-12-07T15:00:00')]);
    // contratos: um recorrente assinado no período, um único; cliente novo com conta vencida há 10 dias
    await db.dbRun(`INSERT INTO clientes (id, nome, tenant_id) VALUES ('cA', 'Clínica A', '${TN}'), ('cB', 'Loja B', '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, assinado_em, origem, tenant_id) VALUES
        ('CT-A', 'cA', 'PMOC', 'pmoc', 1200, 'monthly', 'Ativo', '2026-12-10', ?, 'crm', '${TN}'),
        ('CT-B', 'cB', 'Instalação', 'instalacao', 3000, 'unique', 'Ativo', '2026-12-11', ?, null, '${TN}')`, [sp('2026-12-10T16:00:00'), sp('2026-12-11T09:00:00')]);
    await db.dbRun(`INSERT INTO fin_contas (tipo, descricao, cliente_id, valor_inicial, valor_final, data_vencimento, status, tenant_id) VALUES
        ('receber', 'Mensalidade', 'cA', 1200, 1200, '2026-12-01', 'atrasado', '${TN}')`);

    const crm = {
        listarPropostas: async () => [
            { id: 'p1', lead_id: 'L2', status: 'aceita', total_cents: 120000, created_at: '2026-12-08T12:00:00Z' },
            { id: 'p2', lead_id: 'L1', status: 'enviada', total_cents: 80000, created_at: '2026-12-09T12:00:00Z' },
            { id: 'p0', lead_id: 'L1', status: 'substituida', total_cents: 90000, created_at: '2026-12-08T12:00:00Z' },
        ],
        tarefasDoCrm: async () => new Map([['t1', { feita: true, prazo: '2026-12-08' }], ['t2', { feita: false, prazo: '2026-12-09' }]]),
    };
    const d = await Painel.painel(db, TN, { de: '2026-12-01', ate: '2026-12-11', agora: sp('2026-12-11T18:00:00'), crm });
    assert.deepEqual(d.avisos, []);

    assert.equal(d.prospeccao.empresas_novas, 15);
    assert.equal(d.prospeccao.emails_enviados, 40);
    assert.equal(d.prospeccao.taxa_resposta, 15);
    assert.equal(d.prospeccao.envio, 'ativo');

    const f = d.funil;
    assert.equal(f.funil, 'Orçamentos');
    assert.equal(f.novos, 5, 'L6 removido não conta');
    assert.equal(f.ganhos, 1);
    assert.equal(f.perdidos, 1);
    assert.equal(f.conversao_geral, 20);
    assert.deepEqual(f.por_origem.map((o) => [o.origem, o.novos]), [['site', 4], ['email', 1]]);
    const c = Object.fromEntries(f.conversao.map((x) => [x.etapa, x]));
    assert.equal(c['Pedido novo'].entraram, 5);
    assert.equal(c['Pedido novo'].passaram, 4, 'L1, L2 (ganho), L3 (perdido em Já respondi), L4');
    assert.equal(c['Pedido novo'].taxa, 80);
    assert.equal(c['Já respondi'].entraram, 4);
    assert.equal(c['Já respondi'].taxa, null, 'menos de 5 casos: sem taxa');
    assert.equal(c['Negociando'].passaram, 1, 'última etapa: passou = ganho');
    const t = Object.fromEntries(f.tempos.map((x) => [x.etapa, x]));
    assert.equal(t['Pedido novo'].passagens, 3, 'L1, L2 e L3; L4 já chegou em Já respondi quando o ERP começou a olhar');
    assert.equal(t['Pedido novo'].dias_medio, null, 'amostra < 5');
    assert.equal(t['Pedido novo'].parados_agora, 1, 'L5');
    assert.equal(t['Orçamento enviado'].parados_agora, 1);
    assert.deepEqual(f.motivos_perda.map((m) => [m.motivo, m.quantidade, m.etapas[0].etapa]), [['Preço', 1, 'Já respondi']]);

    assert.equal(d.reunioes.feitas, 2);
    assert.equal(d.reunioes.atas_aprovadas, 1);
    assert.equal(d.reunioes.aguardando_revisao, 1);
    assert.equal(d.reunioes.acoes, 2, 'só as da Renostter');
    assert.equal(d.reunioes.acoes_abertas, 1);
    assert.equal(d.reunioes.acoes_vencidas, 1);
    assert.equal(d.reunioes.por_responsavel[0].responsavel, 'Lucas');

    assert.equal(d.propostas.criadas, 2, 'substituída não conta');
    assert.equal(d.propostas.enviadas, 2);
    assert.equal(d.propostas.valor_aceito, 1200);
    assert.equal(d.propostas.taxa_aceite, null, '1 decidida: sem taxa');
    assert.equal(d.propostas.com_reuniao, 2);

    assert.equal(d.resultado.assinados, 2);
    assert.equal(d.resultado.do_crm, 1);
    assert.equal(d.resultado.receita_recorrente_nova, 1200);
    assert.equal(d.resultado.ticket_medio_mensal, 1200);
    assert.equal(d.resultado.valor_unicos, 3000);
    assert.equal(d.resultado.inadimplentes_novos, 1);
    assert.equal(d.resultado.valor_inadimplente_novos, 1200);
});

T('painel sem CRM e sem Sellbird não quebra: cada bloco diz o que falta', async () => {
    const t = process.env.CRM_API_TOKEN;
    delete process.env.CRM_API_TOKEN;
    await db.dbRun(`DELETE FROM prospeccao_diaria`);
    const d = await Painel.painel(db, 'outro_tenant', { de: '2026-12-01', ate: '2026-12-11', agora: sp('2026-12-11T18:00:00') });
    process.env.CRM_API_TOKEN = t;
    assert.equal(d.prospeccao.disponivel, false);
    assert.equal(d.funil.disponivel, false);
    assert.equal(d.propostas, null);
    assert.ok(d.avisos.some((a) => /token do CRM/.test(a)));
    assert.equal(d.resultado.assinados, 0);
});
