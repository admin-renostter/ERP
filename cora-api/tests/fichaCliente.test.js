// Comercial integrado — Fase C: ficha do cliente (linha do tempo ERP + CRM e resumo do topo).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, F;
const TN = 'tnt_default';
const AGORA = new Date('2026-12-17T15:00:00Z');
const CONTATO = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const LEAD = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
const LEAD_VELHO = '11111111-2222-4333-8444-555555555555';
const pedidos = [];
let crmFora = false;

function resp(status, corpo) { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(corpo) }; }

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    process.env.CRM_API_URL = 'https://crm.teste';
    F = require('../services/clientes/ficha');
    require('../services/crm/propostasCrm')._usarFetch(async (url) => {
        const r = (d) => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: d }) });
        if (crmFora) return { ok: false, status: 503, text: async () => '' };
        if (url.includes(`lead_id=${LEAD}`)) return r([{ id: 'p1', numero: 7, ano: 2026, versao: 1, status: 'aceita', titulo: 'PMOC Jardim', total_cents: 150000, moeda: 'BRL', created_at: '2026-12-11T09:00:00Z' }]);
        return r([]);
    });
    F._usarFetch(async (url, opts) => {
        pedidos.push({ url, opts });
        if (crmFora) return resp(503, {});
        if (/crm-summary$/.test(url)) return resp(200, { data: { leads: [
            { id: LEAD, title: 'PMOC 12 splits', status: 'open', etapa_nome: 'Negociando', funil_nome: 'Orçamentos', created_at: '2026-11-20T13:00:00Z', updated_at: '2026-12-10T13:00:00Z', value_cents: 150000,
                etapas_do_funil: [{ id: 'st-novo', name: 'Pedido novo' }, { id: 'st-neg', name: 'Negociando' }] },
            { id: LEAD_VELHO, title: 'Instalação 2025', status: 'lost', etapa_nome: 'Não fechou', funil_nome: 'Orçamentos', created_at: '2025-05-01T13:00:00Z', updated_at: '2025-06-01T13:00:00Z' },
        ] } });
        if (/\/timeline/.test(url)) return resp(200, { data: [
            { type: 'stage_changed', lead_id: LEAD, performed_at: '2026-12-01T12:00:00Z', payload: { from_stage_id: 'st-novo', to_stage_id: 'st-neg' }, actor_user_name: 'Lucas' },
            { type: 'lead_cooled', lead_id: LEAD, performed_at: '2026-12-02T12:00:00Z', payload: {} },
            { type: 'reactivation_expired', lead_id: LEAD, performed_at: '2026-12-03T12:00:00Z', payload: {} },
        ], meta: {} });
        if (/\/tasks\?lead_id=/.test(url)) {
            if (url.includes(LEAD)) return resp(200, { data: [
                { title: 'Enviar proposta', status: 'done', updated_at: '2026-12-12T12:00:00Z' },
                { title: 'Agendar visita', status: 'open', due_date: '2026-12-15' },
                { title: 'Ligar para a síndica', status: 'open', due_date: '2026-12-30' },
            ] });
            return resp(200, { data: [] });
        }
        return resp(404, {});
    });
    await db.dbRun(`INSERT INTO clientes (id, nome, email, cnpj, cnpj_cpf, celular, cidade, status, tenant_id, crm_contato_id, created_at)
        VALUES ('cli_1', 'Condomínio Jardim das Flores', 'sindica@jardim.test', '12.345.678/0001-90', '12.345.678/0001-90', '11988887777', 'Santo André', 'ativo', ?, ?, '2026-11-25 10:00:00')`, [TN, CONTATO]);
    await db.dbRun(`INSERT INTO clientes (id, nome, email, status, tenant_id) VALUES ('cli_x', 'Condomínio Apagado', 'x@x.test', 'excluido', ?)`, [TN]);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, status, valor_mensal, tenant_id, origem, origem_id, created_at, assinado_em)
        VALUES ('CT-1', 'cli_1', 'PMOC 12 splits', 'Ativo', 1500, ?, 'crm', ?, '2026-12-11 10:00:00', '2026-12-13 15:00:00')`, [TN, LEAD]);
    await db.dbRun(`INSERT INTO contrato_eventos (id, tenant_id, contrato_id, tipo, de_status, para_status, usuario_nome, criado_em)
        VALUES ('ev1', ?, 'CT-1', 'aprovado', 'Aguardando aprovação', 'Pronto para envio', 'Joao', '2026-12-12 10:00:00')`, [TN]);
    await db.dbRun(`INSERT INTO contrato_visitas (id, tenant_id, contrato_id, cliente_id, data_prevista, status) VALUES ('v1', ?, 'CT-1', 'cli_1', '2027-01-08', 'agendada')`, [TN]);
    await db.dbRun(`INSERT INTO fin_contas (tipo, descricao, cliente_id, valor_inicial, data_vencimento, status, tenant_id) VALUES ('receber', 'Mensalidade dez', 'cli_1', 1500, '2026-12-05', 'atrasado', ?)`, [TN]);
    await db.dbRun(`INSERT INTO fin_contas (tipo, descricao, cliente_id, valor_inicial, data_vencimento, status, tenant_id) VALUES ('receber', 'Mensalidade jan', 'cli_1', 1500, '2027-01-05', 'aberto', ?)`, [TN]);
    await db.dbRun(`INSERT INTO fin_contas (tipo, descricao, cliente_id, valor_inicial, valor_pago, data_vencimento, data_pagamento, status, tenant_id) VALUES ('receber', 'Taxa de adesão', 'cli_1', 300, 300, '2026-12-01', '2026-12-02', 'pago', ?)`, [TN]);
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, titulo, status, numero, data_abertura, tenant_id) VALUES ('ch1', 'cli_1', 'Split da academia pingando', 'Aberto', 'CH-0001', '2026-12-14 09:00:00', ?)`, [TN]);
    await db.dbRun(`INSERT INTO reunioes (id, tenant_id, titulo, crm_lead_id, modalidade, data_reuniao, responsavel_nome, status, ata_revisada_json, criado_em)
        VALUES ('reu_1', ?, 'Levantamento PMOC', ?, 'presencial', '2026-12-09', 'Lucas Melo', 'enviada_crm', ?, '2026-12-09 12:00:00')`, [TN, LEAD, JSON.stringify({ resumo: 'Síndica quer PMOC para 12 splits.' })]);
});

after(async () => { if (banco) await banco.descartar(); });

T('localizar: por nome, CNPJ com ou sem pontuação, e-mail e contato do CRM; cliente excluído não aparece', async () => {
    assert.deepEqual((await F.localizar(db, { q: 'jardim' })).map((c) => c.id), ['cli_1']);
    assert.equal((await F.localizar(db, { q: '12345678000190' }))[0].encontrado_por, 'CPF/CNPJ');
    assert.equal((await F.localizar(db, { documento: '12.345.678/0001-90' })).length, 1);
    assert.equal((await F.localizar(db, { email: 'SINDICA@jardim.test' }))[0].id, 'cli_1');
    assert.equal((await F.localizar(db, { contato: CONTATO }))[0].encontrado_por, 'contato do CRM');
    assert.equal((await F.localizar(db, { q: 'Apagado' })).length, 0, 'excluído fica fora');
    await assert.rejects(F.localizar(db, { q: 'ab' }), { code: 'FICHA_BUSCA_VAZIA' });
});

T('ficha completa: linha do tempo do lead ao chamado, mais recente primeiro, sem os registros automáticos do CRM', async () => {
    process.env.CRM_API_TOKEN = 'dsk_teste';
    const f = await F.ficha(db, { id: 'cli_1', agora: AGORA });
    const titulos = f.eventos.map((e) => e.titulo);
    assert.ok(titulos.includes('Lead captado: PMOC 12 splits'));
    assert.ok(titulos.includes('Lead captado: Instalação 2025'), 'negócio antigo e perdido também conta a história');
    assert.ok(titulos.includes('Mudou de etapa no funil'));
    assert.equal(f.eventos.find((e) => e.titulo === 'Mudou de etapa no funil').detalhe, 'Pedido novo → Negociando');
    assert.ok(!f.eventos.some((e) => /esfri|expir/i.test(e.titulo)), 'registros automáticos do CRM ficam de fora');
    assert.ok(titulos.includes('Tarefa concluída: Enviar proposta'));
    assert.ok(titulos.includes('Reunião: Levantamento PMOC'), 'reunião achada pelo negócio do cliente');
    assert.ok(titulos.includes('Contrato CT-1 criado (negócio ganho no CRM)'));
    assert.ok(titulos.includes('Contrato CT-1 assinado'));
    assert.ok(titulos.some((t) => /CT-1: aprovado/.test(t)));
    assert.ok(titulos.some((t) => /Pagamento recebido: R\$\s?300,00/.test(t)));
    assert.ok(titulos.includes('Chamado CH-0001 aberto: Split da academia pingando'));
    assert.ok(titulos.includes('Cliente cadastrado no ERP'));
    const datas = f.eventos.map((e) => e.data);
    assert.deepEqual(datas, [...datas].sort().reverse(), 'mais recente primeiro');
    assert.equal(f.eventos[0].titulo, 'Chamado CH-0001 aberto: Split da academia pingando');
    // resumo do topo
    assert.equal(f.resumo.crm.etapa, 'Negociando');
    assert.equal(f.resumo.contrato.id, 'CT-1');
    assert.equal(f.resumo.proxima_visita.data, '2027-01-08');
    assert.equal(f.resumo.financeiro.em_aberto, 3000);
    assert.equal(f.resumo.financeiro.vencido, 1500);
    assert.equal(f.resumo.financeiro.maior_atraso_dias, 12);
    assert.equal(f.resumo.ultima_reuniao.id, 'reu_1');
    assert.equal(f.resumo.tarefas_abertas, 2);
    assert.equal(f.resumo.tarefas_atrasadas, 1);
    assert.equal(f.resumo.proposta.rotulo, 'Proposta 7/2026');
    assert.equal(f.resumo.proposta.status, 'aceita');
    assert.ok(f.eventos.some((e) => e.titulo === 'Proposta 7/2026 aceita' && /R\$\s?1\.500,00/.test(e.detalhe)));
    assert.deepEqual(f.avisos, []);
    // os dois negócios ficam ligados ao cliente
    const v = await db.dbAll(`SELECT crm_lead_id, status FROM cliente_negocios WHERE cliente_id = 'cli_1' ORDER BY crm_lead_id`);
    assert.deepEqual(v.map((x) => x.crm_lead_id), [LEAD_VELHO, LEAD].sort());
    // só leituras no CRM, com o token de servidor
    assert.ok(pedidos.every((p) => p.opts.method === 'GET' && p.opts.headers.Authorization === 'Bearer dsk_teste'));
});

T('CRM fora do ar ou sem token: a ficha sai só com o ERP e avisa', async () => {
    crmFora = true;
    const f = await F.ficha(db, { id: 'cli_1', agora: AGORA });
    assert.match(f.avisos.join(' '), /CRM indisponível/);
    assert.ok(f.eventos.some((e) => e.titulo === 'Contrato CT-1 assinado'));
    assert.ok(f.eventos.some((e) => e.titulo === 'Reunião: Levantamento PMOC'), 'reunião continua achada pelo vínculo guardado');
    assert.equal(f.resumo.crm, null);
    assert.equal(f.resumo.negocios.length, 2, 'negócios vêm do vínculo guardado');
    crmFora = false;
    delete process.env.CRM_API_TOKEN;
    const g = await F.ficha(db, { id: 'cli_1', agora: AGORA });
    assert.match(g.avisos.join(' '), /CRM não configurado/);
    await assert.rejects(F.ficha(db, { id: 'cli_x', agora: AGORA }), { code: 'FICHA_CLIENTE' });
});

T('negócio ganho (webhook) liga o negócio ao cliente sem duplicar', async () => {
    await F.vincularNegocio(db, { clienteId: 'cli_1', leadId: 'lead-novo', contatoId: CONTATO, titulo: 'Nova unidade' });
    await F.vincularNegocio(db, { clienteId: 'cli_1', leadId: 'lead-novo', contatoId: CONTATO, titulo: 'Nova unidade' });
    const v = await db.dbAll(`SELECT origem, status FROM cliente_negocios WHERE crm_lead_id = 'lead-novo'`);
    assert.equal(v.length, 1);
    assert.equal(v[0].origem, 'negocio_ganho');
    assert.equal(v[0].status, 'won');
});
