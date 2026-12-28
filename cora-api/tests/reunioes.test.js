// Comercial integrado — Fase 2: reuniões comerciais (gravação → transcrição no servidor → ata pela IA → revisão → tarefas no CRM).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, R, Ata, Transc;
const TN = 'tnt_default';
const AGORA = new Date('2026-12-16T14:00:00Z');
const LEAD = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
const USU = { id: 'usr_adm', nome: 'Lucas Melo' };
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'reunioes-'));
const emails = [];
const crmChamadas = [];
let crmResposta = () => ({ status: 201, corpo: { data: { id: 'tsk_' + crmChamadas.length } } });
let iaPedidos = [];
let transcPedidos = 0;

const ATA_IA = {
    resumo: 'Síndica quer contrato de PMOC para 12 splits; pediu proposta até sexta.',
    participantes: [{ nome: 'Marta', empresa: 'Condomínio Jardim', papel: 'síndica' }],
    decisoes: ['Fazer levantamento técnico na terça'],
    acoes: [
        { descricao: 'Enviar proposta de PMOC', lado: 'renostter', responsavel: 'Lucas', prazo: '2026-12-18' },
        { descricao: 'Mandar planta do prédio', lado: 'cliente', responsavel: 'Marta', prazo: null },
        { descricao: 'Agendar visita técnica', lado: 'renostter', responsavel: null, prazo: 'semana que vem' },
    ],
    proximos_passos: ['Visita técnica'], objecoes: ['Preço do concorrente'],
    pedido_proposta: { pedido: true, itens: ['PMOC 12 splits'], observacoes: null },
    levantamento: { equipamentos: [{ tipo: 'Split 12.000 BTU', quantidade: 12, observacao: null }], local: 'Santo André', prazos: null },
};

function resp(status, corpo) { return { ok: status >= 200 && status < 300, status, text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) }; }

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    require('../services/ouvintes').registrarOuvintes();
    process.env.REUNIOES_DIR = pasta;
    process.env.APP_PUBLIC_URL = 'https://erp.teste';
    process.env.CRM_API_URL = 'https://crm.teste';
    process.env.ANTHROPIC_API_KEY = 'sk-ant-teste';
    process.env.ALERTAS_EMAIL = 'alertas@renostter.test';
    R = require('../services/reunioes');
    Ata = require('../services/reunioes/ata');
    Transc = require('../services/reunioes/transcricao');
    Transc._usarFetch(async (url, opts) => {
        transcPedidos++;
        assert.match(url, /\/v1\/audio\/transcriptions$/);
        assert.equal(opts.body.get('language'), 'pt');
        return resp(200, { text: 'Marta: queremos o PMOC dos 12 splits. Lucas: mando a proposta até sexta.' });
    });
    Ata._usarFetch(async (url, opts) => {
        iaPedidos.push({ url, headers: opts.headers, corpo: JSON.parse(opts.body) });
        return resp(200, { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: '```json\n' + JSON.stringify(ATA_IA) + '\n```' }], usage: { input_tokens: 900, output_tokens: 400 } });
    });
    R._usar({
        mailer: async (m) => { emails.push(m); },
        fetchCrm: async (url, opts) => { crmChamadas.push({ url, opts, corpo: opts.body ? JSON.parse(opts.body) : null }); const r = crmResposta(url, opts); return resp(r.status, r.corpo); },
    });
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, email, role, ativo) VALUES ('usr_adm', 'Lucas Melo', 'Lucas Melo', 'lucas@renostter.test', 'admin', 1)`);
});

after(async () => { if (banco) await banco.descartar(); fs.rmSync(pasta, { recursive: true, force: true }); });

const audio = () => ({ buffer: Buffer.alloc(5000, 7), mimetype: 'audio/webm;codecs=opus', size: 5000 });

T('link do negócio: acha o id em vários formatos', () => {
    assert.equal(R.leadDoTexto(`https://crm.renostter.com/app/kanban?lead=${LEAD}`), LEAD);
    assert.equal(R.leadDoTexto(LEAD.toUpperCase()), LEAD);
    assert.equal(R.leadDoTexto('negócio 123'), null);
});

T('sem consentimento a gravação é recusada; sem áudio e sem anotações também', async () => {
    await assert.rejects(R.criar(db, { usuario: USU, campos: { titulo: 'X' }, arquivo: audio() }), { code: 'REUNIAO_SEM_CONSENTIMENTO' });
    await assert.rejects(R.criar(db, { usuario: USU, campos: { titulo: 'X', consentimento: 'sim' } }), { code: 'REUNIAO_VAZIA' });
    await assert.rejects(R.criar(db, { usuario: USU, campos: { consentimento: 'sim', crm_lead: 'abc' }, arquivo: audio() }), { code: 'REUNIAO_NEGOCIO' });
    await assert.rejects(R.criar(db, { usuario: USU, campos: { consentimento: 'sim' }, arquivo: { buffer: Buffer.alloc(5000), mimetype: 'application/pdf' } }), { code: 'REUNIAO_FORMATO' });
});

T('gravação: transcreve, apaga o áudio, gera a ata, avisa; aprovação cria só as tarefas da Renostter', async () => {
    const r = await R.criar(db, { usuario: USU, agora: AGORA, arquivo: audio(), campos: {
        titulo: 'PMOC Condomínio Jardim', cliente: 'Condomínio Jardim', crm_lead: `https://crm.renostter.com/app/kanban?lead=${LEAD}`,
        modalidade: 'presencial', data: '2026-12-16', consentimento: 'sim', participantes: 'Marta (síndica)' } });
    assert.equal(r.status, 'recebida');
    assert.equal(r.crm_lead_id, LEAD);
    const linha = await db.dbGet(`SELECT audio_caminho, consentimento_texto FROM reunioes WHERE id = ?`, [r.id]);
    assert.ok(fs.existsSync(linha.audio_caminho), 'áudio gravado na pasta');
    assert.match(linha.consentimento_texto, /Lucas Melo/);

    const out = await R.rotina(db, { agora: AGORA });
    assert.deepEqual(out.resultados, ['aguardando_revisao']);
    assert.equal(transcPedidos, 1);
    assert.ok(!fs.existsSync(linha.audio_caminho), 'áudio apagado logo após a transcrição');
    const depois = await R.obter(db, { id: r.id });
    assert.equal(depois.status, 'aguardando_revisao');
    assert.match(depois.transcricao, /12 splits/);
    assert.equal(depois.ata.acoes.length, 3);
    assert.equal(depois.ata.acoes[2].prazo, null, 'prazo que não é data vira null');
    assert.equal(depois.ia_modelo, 'claude-sonnet-5-5');
    // pedido à IA: chave própria do ERP, contexto e regra de não inventar
    const p = iaPedidos[0];
    assert.equal(p.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(p.headers['x-api-key'], 'sk-ant-teste');
    assert.match(p.corpo.system, /SOMENTE o que está no texto/);
    assert.match(p.corpo.messages[0].content, /Data da reunião: 2026-12-16/);
    assert.equal(emails.length, 1);
    assert.equal(emails[0].to, 'lucas@renostter.test');
    assert.match(emails[0].html, /reunioes\.html\?id=reu_/);

    // correção na tela
    const corrigida = { ...depois.ata, acoes: [...depois.ata.acoes.slice(0, 2), { descricao: 'Agendar visita técnica', lado: 'renostter', prazo: '2026-12-22', responsavel: 'Lucas' }] };
    const salva = await R.salvarAta(db, { id: r.id, ata: corrigida, usuario: USU });
    assert.equal(salva.editada, true);
    assert.equal(salva.ata.acoes[2].prazo, '2026-12-22');

    // aprovação → 2 tarefas (as da Renostter), com idempotência e o negócio certo
    crmChamadas.length = 0;
    process.env.CRM_API_TOKEN = 'dsk_teste';
    const ap = await R.aprovar(db, { id: r.id, usuario: USU, agora: AGORA });
    assert.equal(ap.status, 'enviada_crm');
    assert.equal(crmChamadas.length, 4, 'proposta em rascunho + 2 tarefas + o resumo no negócio');
    assert.equal(crmChamadas.filter((c) => /\/tasks$/.test(c.url)).length, 2, 'a ação já fala da proposta: sem tarefa extra');
    const prop = crmChamadas[0];
    assert.equal(prop.url, 'https://crm.teste/api/v1/proposals');
    assert.equal(prop.corpo.lead_id, LEAD);
    assert.ok(prop.corpo.itens.length >= 1 && prop.corpo.itens.every((i) => i.preco_unitario_cents === null), 'itens sem preço: a IA não põe valor');
    const patch = crmChamadas[3];
    assert.equal(patch.url, `https://crm.teste/api/v1/leads/${LEAD}`);
    assert.equal(patch.opts.method, 'PATCH');
    assert.deepEqual(Object.keys(patch.corpo.custom_fields), ['ultima_reuniao'], 'só o campo da reunião: o CRM mescla e os outros ficam');
    assert.match(patch.corpo.custom_fields.ultima_reuniao, /^16\/12\/2026/);
    assert.match(patch.corpo.custom_fields.ultima_reuniao, /Síndica quer contrato de PMOC/);
    assert.match(patch.corpo.custom_fields.ultima_reuniao, /Cliente pediu proposta\./);
    assert.match(patch.corpo.custom_fields.ultima_reuniao, /Ata completa: https:\/\/erp\.teste\/admin\/reunioes\.html\?id=/);
    const c0 = crmChamadas[1];
    assert.equal(c0.url, 'https://crm.teste/api/v1/tasks');
    assert.equal(c0.opts.headers.Authorization, 'Bearer dsk_teste');
    assert.match(c0.opts.headers['Idempotency-Key'], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(c0.corpo.lead_id, LEAD);
    assert.equal(c0.corpo.title, 'Enviar proposta de PMOC');
    assert.equal(c0.corpo.due_date, '2026-12-18T12:00:00-03:00');
    assert.match(c0.corpo.description, /Ata completa: https:\/\/erp\.teste\/admin\/reunioes\.html\?id=/);
    assert.ok(!crmChamadas.some((c) => c.corpo && /planta/.test(c.corpo.title || '')), 'ação do cliente não vira tarefa');
    const fim = await R.obter(db, { id: r.id });
    assert.ok(fim.ata.acoes.filter((a) => a.lado === 'renostter').every((a) => a.crm_tarefa_id));
    await assert.rejects(R.aprovar(db, { id: r.id, usuario: USU }), { code: 'REUNIAO_STATUS' });
});

T('só anotações: não transcreve; sem negócio do CRM a ata fica no ERP', async () => {
    const antes = transcPedidos;
    const r = await R.criar(db, { usuario: USU, agora: AGORA, campos: { titulo: 'Visita clínica', anotacoes: 'Cliente pediu orçamento de higienização de 4 splits até dia 20.' } });
    assert.equal(r.status, 'transcrita');
    await R.rotina(db, { agora: AGORA });
    assert.equal(transcPedidos, antes, 'anotações não passam pela transcrição');
    assert.match(iaPedidos.at(-1).corpo.messages[0].content, /ANOTAÇÕES feitas à mão/);
    crmChamadas.length = 0;
    const ap = await R.aprovar(db, { id: r.id, usuario: USU, agora: AGORA });
    assert.equal(ap.status, 'enviada_crm');
    assert.equal(crmChamadas.length, 0);
    assert.match(ap.erro, /sem negócio do CRM/);
});

T('CRM fora do ar: tenta de novo sem duplicar; erro de dados para na hora', async () => {
    const r = await R.criar(db, { usuario: USU, agora: AGORA, campos: { titulo: 'Retry', anotacoes: 'Combinado enviar proposta até 18/12.', crm_lead: LEAD } });
    await R.rotina(db, { agora: AGORA });
    let n = 0;
    crmResposta = (url) => (/proposals$/.test(url) ? { status: 201, corpo: { data: { id: 'prop_1' } } } : ++n === 1 ? { status: 201, corpo: { data: { id: 'tsk_ok' } } } : { status: 503, corpo: 'fora' });
    crmChamadas.length = 0;
    const ap = await R.aprovar(db, { id: r.id, usuario: USU, agora: AGORA });
    assert.equal(ap.status, 'aprovada', 'fica na fila para tentar de novo');
    crmResposta = () => ({ status: 201, corpo: { data: { id: 'tsk_2' } } });
    const depois = new Date(AGORA.getTime() + 10 * 60000);
    const out = await R.rotina(db, { agora: depois });
    assert.ok(out.resultados.includes('enviada_crm'));
    assert.equal(crmChamadas.filter((c) => c.corpo && c.corpo.title === 'Enviar proposta de PMOC').length, 1, 'a tarefa que já foi criada não é criada de novo');

    const r2 = await R.criar(db, { usuario: USU, agora: AGORA, campos: { titulo: 'Recusa', anotacoes: 'Proposta até sexta.', crm_lead: LEAD } });
    await R.rotina(db, { agora: AGORA });
    crmResposta = () => ({ status: 422, corpo: { error: { message: 'lead_id inválido' } } });
    const ap2 = await R.aprovar(db, { id: r2.id, usuario: USU, agora: AGORA });
    assert.equal(ap2.status, 'erro');
    assert.match(ap2.erro, /422/);
    crmResposta = () => ({ status: 201, corpo: { data: { id: 'tsk_x' } } });
    const rep = await R.reprocessar(db, { id: r2.id, usuario: USU, agora: AGORA });
    assert.equal(rep.status, 'aprovada');
    delete process.env.CRM_API_TOKEN;
});

T('IA sem chave: espera configurar sem queimar tentativas', async () => {
    const chave = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const r = await R.criar(db, { usuario: USU, agora: AGORA, campos: { titulo: 'Sem IA', anotacoes: 'Texto qualquer da reunião.' } });
    const out = await R.rotina(db, { agora: new Date(AGORA.getTime() + 3600000) });
    assert.ok(out.resultados.includes('sem_ia'));
    const x = await db.dbGet(`SELECT status, tentativas, erro FROM reunioes WHERE id = ?`, [r.id]);
    assert.equal(x.status, 'transcrita');
    assert.equal(Number(x.tentativas), 0);
    assert.match(x.erro, /ANTHROPIC_API_KEY/);
    process.env.ANTHROPIC_API_KEY = chave;
    await R.apagar(db, { id: r.id, usuario: USU });
});

T('retenção: áudio esquecido some em 7 dias; texto some em 365', async () => {
    const r = await R.criar(db, { usuario: USU, agora: new Date('2026-12-01T12:00:00Z'), arquivo: audio(), campos: { titulo: 'Velha', consentimento: 'sim' } });
    const caminho = (await db.dbGet(`SELECT audio_caminho FROM reunioes WHERE id = ?`, [r.id])).audio_caminho;
    await db.dbRun(`UPDATE reunioes SET criado_em = '2026-12-01T12:00:00Z', proxima_em = '2099-01-01' WHERE id = ?`, [r.id]);
    await db.dbRun(`UPDATE reunioes SET criado_em = '2025-11-01T12:00:00Z' WHERE titulo = 'Visita clínica'`);
    const out = await R.retencao(db, { agora: AGORA });
    assert.equal(out.audios_apagados, 1);
    assert.ok(!fs.existsSync(caminho));
    const v = await db.dbGet(`SELECT status, erro FROM reunioes WHERE id = ?`, [r.id]);
    assert.equal(v.status, 'erro');
    const c = await db.dbGet(`SELECT anotacoes, ata_revisada_json FROM reunioes WHERE titulo = 'Visita clínica'`);
    assert.equal(c.anotacoes, null, 'texto da reunião sai depois de 1 ano');
    assert.ok(c.ata_revisada_json, 'a ata aprovada fica');
});

T('normalização da ata: lado, prazo, tamanhos e itens vazios', () => {
    const a = Ata.normalizar({ resumo: '  x  ', acoes: [{ descricao: 'a', lado: 'outro', prazo: '31/12' }, { descricao: '' }], decisoes: ['', 'ok'], pedido_proposta: { pedido: 'sim' } });
    assert.equal(a.resumo, 'x');
    assert.deepEqual(a.acoes, [{ descricao: 'a', lado: 'renostter', responsavel: null, prazo: null }]);
    assert.deepEqual(a.decisoes, ['ok']);
    assert.equal(a.pedido_proposta.pedido, false, 'só true literal conta');
});

T('IA local (ATA_IA_PROVEDOR=local): chama o Ollama da VPS com o formato fixo e sem chave', async () => {
    const chave = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.ATA_IA_PROVEDOR = 'local';
    const pedidos = [];
    Ata._usarFetch(async (url, opts) => {
        pedidos.push({ url, corpo: JSON.parse(opts.body), headers: opts.headers });
        const json = JSON.stringify(ATA_IA), meio = Math.floor(json.length / 2);
        return resp(200, [
            { model: 'qwen2.5:7b-instruct', message: { role: 'assistant', content: json.slice(0, meio) }, done: false },
            { model: 'qwen2.5:7b-instruct', message: { role: 'assistant', content: json.slice(meio) }, done: false },
            { model: 'qwen2.5:7b-instruct', message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 1200, eval_count: 500, total_duration: 95e9 },
        ].map((l) => JSON.stringify(l)).join('\n') + '\n');
    });
    try {
        assert.equal(Ata.configurada(), true);
        const g = await Ata.gerar('Marta: queremos o PMOC.', { data: '2026-12-16', cliente: 'Condomínio Jardim' });
        assert.equal(pedidos.length, 1);
        assert.equal(pedidos[0].url, 'http://erp-ia-local:11434/api/chat');
        assert.equal(pedidos[0].corpo.model, 'qwen2.5:7b-instruct');
        assert.equal(pedidos[0].corpo.stream, true, 'stream: sem isso o Node desiste após 5 min');
        assert.deepEqual(pedidos[0].corpo.format.required.slice(0, 2), ['resumo', 'participantes']);
        assert.equal(pedidos[0].corpo.messages[0].role, 'system');
        assert.match(pedidos[0].corpo.messages[1].content, /Cliente: Condomínio Jardim/);
        assert.ok(!('x-api-key' in pedidos[0].headers), 'nenhuma chave vai para a IA local');
        assert.equal(g.modelo, 'local:qwen2.5:7b-instruct');
        assert.deepEqual(g.uso, { entrada: 1200, saida: 500, segundos: 95 });
        assert.equal(g.ata.acoes[2].prazo, null, 'a mesma validação vale para a IA local');
        // texto longo é cortado no limite do modelo local, com aviso para revisar o final
        await Ata.gerar('x'.repeat(100000), {});
        assert.match(pedidos[1].corpo.messages[1].content, /Texto cortado/);
        assert.ok(pedidos[1].corpo.messages[1].content.length < 92000);
        // modelo não baixado ou fora do ar: erro claro
        Ata._usarFetch(async () => resp(404, JSON.stringify({ error: 'model "qwen2.5:7b-instruct" not found' })));
        await assert.rejects(Ata.gerar('texto', {}), (e) => e.code === 'ATA_IA_ERRO' && /not found/.test(e.message));
    } finally {
        delete process.env.ATA_IA_PROVEDOR;
        process.env.ANTHROPIC_API_KEY = chave;
        Ata._usarFetch(async (url, opts) => {
            iaPedidos.push({ url, headers: opts.headers, corpo: JSON.parse(opts.body) });
            return resp(200, { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: JSON.stringify(ATA_IA) }], usage: { input_tokens: 900, output_tokens: 400 } });
        });
    }
});

T('calendário dos prazos: dia da semana certo a partir da data da reunião', () => {
    const c = Ata.calendario('2026-12-16');
    assert.match(c, /quarta-feira 2026-12-16 \(dia da reunião\)/);
    assert.match(c, /terça-feira 2026-12-22/);
    assert.match(c, /sexta-feira 2026-12-25/);
    assert.equal(Ata.calendario(null), null);
    assert.equal(Ata.calendario('16/12/2026'), null);
});

T('Fase B: pedido de proposta sem ação que fale dela vira a tarefa "Enviar proposta" em 3 dias úteis', async () => {
    const ataSemAcao = { ...ATA_IA, acoes: [{ descricao: 'Agendar visita técnica', lado: 'renostter', responsavel: 'Rafael', prazo: '2026-12-22' }] };
    Ata._usarFetch(async (url, opts) => resp(200, { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: JSON.stringify(ataSemAcao) }], usage: { input_tokens: 1, output_tokens: 1 } }));
    process.env.CRM_API_TOKEN = 'dsk_teste';
    crmResposta = () => ({ status: 201, corpo: { data: { id: 'tsk_p' } } });
    try {
        const r = await R.criar(db, { usuario: USU, agora: AGORA, campos: { titulo: 'Proposta', anotacoes: 'Quer proposta.', crm_lead: LEAD, crm_contato_id: '11111111-2222-4333-8444-555555555555', data: '2026-12-18' } });
        assert.equal(r.crm_contato_id, '11111111-2222-4333-8444-555555555555');
        await R.rotina(db, { agora: AGORA });
        crmChamadas.length = 0;
        const ap = await R.aprovar(db, { id: r.id, usuario: USU, agora: AGORA });
        assert.equal(ap.status, 'enviada_crm');
        const tarefas = crmChamadas.filter((c) => /\/tasks$/.test(c.url));
        assert.deepEqual(tarefas.map((c) => c.corpo.title), ['Agendar visita técnica', 'Enviar proposta']);
        assert.equal(tarefas[1].corpo.due_date, '2026-12-23T12:00:00-03:00', 'sexta 18/12 + 3 dias úteis = quarta 23/12');
        assert.match(tarefas[1].corpo.description, /Itens pedidos: PMOC 12 splits/);
        assert.notEqual(tarefas[0].opts.headers['Idempotency-Key'], tarefas[1].opts.headers['Idempotency-Key']);
        const fim = await R.obter(db, { id: r.id });
        assert.equal(fim.ata.pedido_proposta.crm_tarefa_id, 'tsk_p', 'a tarefa da proposta fica registrada e não se repete');
        // resumo recusado pelo CRM (campo inexistente): as tarefas ficam, a reunião conclui com aviso
        const r2 = await R.criar(db, { usuario: USU, agora: AGORA, campos: { titulo: 'Campo', anotacoes: 'x', crm_lead: LEAD } });
        await R.rotina(db, { agora: AGORA });
        crmResposta = (url, opts) => (opts.method === 'PATCH' ? { status: 422, corpo: { error: { message: 'campo desconhecido' } } } : { status: 201, corpo: { data: { id: 'tsk_y' } } });
        const ap2 = await R.aprovar(db, { id: r2.id, usuario: USU, agora: AGORA });
        assert.equal(ap2.status, 'enviada_crm');
        assert.match(ap2.erro, /resumo não foi gravado/);
    } finally {
        crmResposta = () => ({ status: 201, corpo: { data: { id: 'tsk_' + crmChamadas.length } } });
        delete process.env.CRM_API_TOKEN;
        Ata._usarFetch(async (url, opts) => { iaPedidos.push({ url, headers: opts.headers, corpo: JSON.parse(opts.body) }); return resp(200, { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: JSON.stringify(ATA_IA) }], usage: { input_tokens: 900, output_tokens: 400 } }); });
    }
});

T('Fase B: busca de negócios pelo contato (nome, e-mail, telefone) com os negócios abertos primeiro', async () => {
    process.env.CRM_API_TOKEN = 'dsk_teste';
    const CONTATO = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    crmResposta = (url) => {
        if (/\/contacts\?search=/.test(url)) return { status: 200, corpo: { data: [{ id: CONTATO, name: 'Marta Souza', email: 'marta@condominio.test', phone_number: null, is_merged_into: null, is_anonymized: false }], meta: {} } };
        if (/crm-summary$/.test(url)) return { status: 200, corpo: { data: { leads: [
            { id: 'l-velho', title: 'PMOC 2025', status: 'lost', etapa_nome: 'Não fechou', funil_nome: 'Orçamentos', updated_at: '2026-01-01' },
            { id: LEAD, title: 'PMOC 12 splits', status: 'open', etapa_nome: 'Negociando', funil_nome: 'Orçamentos', updated_at: '2026-12-10' },
        ] } } };
        return { status: 404, corpo: {} };
    };
    try {
        crmChamadas.length = 0;
        const r = await R.buscarNegocios({ email: 'Marta@Condominio.test', telefone: '+55 (11) 98888-7777', nome: 'Marta' });
        assert.equal(r.configurado, true);
        const buscas = crmChamadas.filter((c) => /search=/.test(c.url)).map((c) => decodeURIComponent(c.url.split('search=')[1].split('&')[0]));
        assert.deepEqual(buscas, ['marta@condominio.test', '11988887777', 'Marta']);
        assert.equal(r.contatos.length, 1, 'o mesmo contato achado por 3 caminhos aparece uma vez');
        assert.equal(r.contatos[0].nome, 'Marta Souza');
        assert.deepEqual(r.contatos[0].negocios.map((n) => n.id), [LEAD, 'l-velho'], 'aberto primeiro');
        assert.equal(r.contatos[0].negocios[0].etapa, 'Negociando');
        // link ou id colado: vai direto
        const direto = await R.buscarNegocios({ q: `https://crm.renostter.com/app/kanban?lead=${LEAD}` });
        assert.equal(direto.negocio_direto, LEAD);
        await assert.rejects(R.buscarNegocios({ q: 'a' }), { code: 'CRM_BUSCA_VAZIA' });
        delete process.env.CRM_API_TOKEN;
        assert.deepEqual(await R.buscarNegocios({ q: 'Marta' }), { configurado: false, contatos: [] });
    } finally {
        crmResposta = () => ({ status: 201, corpo: { data: { id: 'tsk_' + crmChamadas.length } } });
        delete process.env.CRM_API_TOKEN;
    }
});

T('Fase B: prazo em dias úteis e texto do resumo limitado', () => {
    assert.equal(R.diasUteis('2026-12-18', 3), '2026-12-23');
    assert.equal(R.diasUteis('2026-12-16', 1), '2026-12-17');
    const t = R.resumoParaCrm({ data_reuniao: '2026-12-16', modalidade: 'presencial', responsavel_nome: 'Lucas' }, { resumo: 'x'.repeat(5000), decisoes: [], acoes: [], proximos_passos: [] }, 'https://erp.teste/a');
    assert.ok(t.length <= 2100);
    assert.match(t, /Ata completa: https:\/\/erp\.teste\/a$/);
});

// ---- agendamento no Google Agenda com link do Meet (Google simulado) ----
const GOOGLE_ENV = { GOOGLE_CLIENT_ID: 'cid-teste', GOOGLE_CLIENT_SECRET: 'segredo-teste', GOOGLE_REFRESH_TOKEN: 'refresh-teste' };
const googleChamadas = [];
let googleEvento = () => ({ status: 200, corpo: { id: 'evt_1', htmlLink: 'https://calendar.google.com/evt_1', hangoutLink: 'https://meet.google.com/abc-defg-hij' } });

function ligarGoogle() {
    Object.assign(process.env, GOOGLE_ENV);
    googleChamadas.length = 0;
    require('../services/reunioes/googleMeet')._usarFetch(async (url, opts) => {
        googleChamadas.push({ url, opts });
        if (url.startsWith('https://oauth2.googleapis.com/token')) return resp(200, { access_token: 'tok-teste', expires_in: 3600 });
        const r = googleEvento(url, opts);
        return resp(r.status, r.corpo);
    });
}
function desligarGoogle() {
    for (const k of Object.keys(GOOGLE_ENV)) delete process.env[k];
    require('../services/reunioes/googleMeet')._usarFetch(null);
}
const CAMPOS_AGENDA = { titulo: 'Levantamento PMOC', cliente: 'Condomínio Jardim', email_cliente: 'Marta@Jardim.test', data: '2026-12-20', hora: '10:00', duracao_min: 45 };

T('agendar: sem credenciais do Google avisa que o Google não está ligado', async () => {
    desligarGoogle();
    await assert.rejects(() => R.agendar(db, { tenant: TN, usuario: USU, campos: CAMPOS_AGENDA, agora: AGORA }), (e) => e.code === 'GOOGLE_NAO_CONFIGURADO' && e.status === 503);
});

T('agendar: valida e-mail, data, hora e horário que já passou antes de chamar o Google', async () => {
    ligarGoogle();
    try {
        const tenta = (campos) => R.agendar(db, { tenant: TN, usuario: USU, campos: { ...CAMPOS_AGENDA, ...campos }, agora: AGORA });
        await assert.rejects(() => tenta({ email_cliente: 'sem-arroba' }), (e) => e.code === 'REUNIAO_EMAIL');
        await assert.rejects(() => tenta({ convidados: 'ok@x.test, quebrado' }), (e) => e.code === 'REUNIAO_EMAIL');
        await assert.rejects(() => tenta({ hora: '25:00' }), (e) => e.code === 'REUNIAO_DATA');
        await assert.rejects(() => tenta({ data: '20/12/2026' }), (e) => e.code === 'REUNIAO_DATA');
        await assert.rejects(() => tenta({ data: '2026-12-10' }), (e) => e.code === 'REUNIAO_PASSADO');
        await assert.rejects(() => tenta({ crm_lead: 'nao-e-um-uuid' }), (e) => e.code === 'REUNIAO_NEGOCIO');
        assert.equal(googleChamadas.length, 0);
    } finally { desligarGoogle(); }
});

T('agendar: cria o evento com Meet, convida o cliente e registra a reunião como agendada', async () => {
    ligarGoogle();
    try {
        const r = await R.agendar(db, { tenant: TN, usuario: USU, campos: { ...CAMPOS_AGENDA, convidados: 'lucas@renostter.test, marta@jardim.test', crm_lead: LEAD }, agora: AGORA });
        assert.equal(r.status, 'agendada');
        assert.equal(r.meet_url, 'https://meet.google.com/abc-defg-hij');
        assert.equal(r.calendar_link, 'https://calendar.google.com/evt_1');
        assert.deepEqual(r.convidados, ['marta@jardim.test', 'lucas@renostter.test']);
        assert.equal(r.duracao_prevista_min, 45);
        assert.equal(r.crm_lead_id, LEAD);
        assert.equal(r.com_gravacao, false);
        const ev = googleChamadas.find((c) => c.url.includes('/calendar/v3/'));
        assert.match(ev.url, /conferenceDataVersion=1/);
        assert.match(ev.url, /sendUpdates=all/);
        assert.equal(ev.opts.headers.Authorization, 'Bearer tok-teste');
        const corpo = JSON.parse(ev.opts.body);
        assert.deepEqual(corpo.attendees, [{ email: 'marta@jardim.test' }, { email: 'lucas@renostter.test' }]);
        assert.equal(corpo.start.dateTime, '2026-12-20T10:00:00');
        assert.equal(corpo.end.dateTime, '2026-12-20T10:45:00');
        assert.equal(corpo.start.timeZone, 'America/Sao_Paulo');
        assert.equal(corpo.conferenceData.createRequest.conferenceSolutionKey.type, 'hangoutsMeet');
        const token = googleChamadas.find((c) => c.url.startsWith('https://oauth2.googleapis.com/token'));
        assert.match(token.opts.body, /grant_type=refresh_token/);
        const linha = await db.dbGet('SELECT agendada_para, calendar_event_id FROM reunioes WHERE id = ?', [r.id]);
        assert.equal(new Date(linha.agendada_para).toISOString(), '2026-12-20T13:00:00.000Z'); // 10:00 em São Paulo
        assert.equal(linha.calendar_event_id, 'evt_1');
        assert.ok((await R.listar(db, { tenant: TN })).some((x) => x.id === r.id && x.status === 'agendada'));
    } finally { desligarGoogle(); }
});

T('agendar: se o Google não devolver o link do Meet, o evento é desfeito e nada fica registrado', async () => {
    ligarGoogle();
    const antes = (await db.dbAll("SELECT id FROM reunioes WHERE status = 'agendada'")).length;
    googleEvento = (url, opts) => (opts.method === 'DELETE' ? { status: 204, corpo: '' } : { status: 200, corpo: { id: 'evt_sem_meet', htmlLink: 'https://calendar.google.com/x' } });
    try {
        await assert.rejects(() => R.agendar(db, { tenant: TN, usuario: USU, campos: CAMPOS_AGENDA, agora: AGORA }), (e) => e.code === 'GOOGLE_SEM_MEET');
        assert.ok(googleChamadas.some((c) => c.opts.method === 'DELETE' && c.url.includes('evt_sem_meet')));
        assert.equal((await db.dbAll("SELECT id FROM reunioes WHERE status = 'agendada'")).length, antes);
    } finally {
        googleEvento = () => ({ status: 200, corpo: { id: 'evt_1', htmlLink: 'https://calendar.google.com/evt_1', hangoutLink: 'https://meet.google.com/abc-defg-hij' } });
        desligarGoogle();
    }
});

T('agendar: erro do Google na criação vira mensagem legível e não registra a reunião', async () => {
    ligarGoogle();
    googleEvento = () => ({ status: 403, corpo: { error: { message: 'forbidden' } } });
    try {
        await assert.rejects(() => R.agendar(db, { tenant: TN, usuario: USU, campos: CAMPOS_AGENDA, agora: AGORA }), (e) => e.code === 'GOOGLE_PERMISSAO' && e.status === 503);
    } finally {
        googleEvento = () => ({ status: 200, corpo: { id: 'evt_1', htmlLink: 'https://calendar.google.com/evt_1', hangoutLink: 'https://meet.google.com/abc-defg-hij' } });
        desligarGoogle();
    }
});

T('cancelar agendamento: remove o evento no Google, muda para cancelada e não deixa cancelar de novo', async () => {
    ligarGoogle();
    try {
        const r = await R.agendar(db, { tenant: TN, usuario: USU, campos: CAMPOS_AGENDA, agora: AGORA });
        googleChamadas.length = 0;
        googleEvento = (url, opts) => (opts.method === 'DELETE' ? { status: 204, corpo: '' } : { status: 200, corpo: {} });
        const c = await R.cancelarAgendamento(db, { tenant: TN, id: r.id, usuario: USU });
        assert.equal(c.status, 'cancelada');
        const del = googleChamadas.find((x) => x.opts.method === 'DELETE');
        assert.match(del.url, /events\/evt_1\?sendUpdates=all/);
        await assert.rejects(() => R.cancelarAgendamento(db, { tenant: TN, id: r.id, usuario: USU }), (e) => e.code === 'REUNIAO_STATUS' && e.status === 409);
    } finally {
        googleEvento = () => ({ status: 200, corpo: { id: 'evt_1', htmlLink: 'https://calendar.google.com/evt_1', hangoutLink: 'https://meet.google.com/abc-defg-hij' } });
        desligarGoogle();
    }
});

T('agendar: reunião agendada fica fora da fila de transcrição (a rotina não mexe nela)', async () => {
    ligarGoogle();
    try {
        const r = await R.agendar(db, { tenant: TN, usuario: USU, campos: CAMPOS_AGENDA, agora: AGORA });
        await R.rotina(db, { agora: AGORA });
        assert.equal((await R.obter(db, { tenant: TN, id: r.id })).status, 'agendada');
    } finally { desligarGoogle(); }
});
