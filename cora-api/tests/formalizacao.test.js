// Fase 3: e-mail de resumo ao cliente (rascunho → revisão → envio) e proposta em rascunho sem preço no CRM.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, R, F;
const TN = 'tnt_default';
const LEAD = '5b28005f-298d-45ac-ad7e-7d07863e7806';
const CONTATO = 'c65cf411-645f-44ea-8102-d89ac2f06c90';
const crm = [];
const emails = [];
let respostaCrm = () => ({ status: 201, corpo: { data: { id: 'x' } } });
let modoEmail = 'smtp';
const resp = (status, corpo) => ({ ok: status < 400, status, text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) });

const ATA = {
    resumo: 'Clínica quer PMOC para 8 splits; levantamento na terça.',
    participantes: [{ nome: 'Lucas Melo', empresa: 'Renostter' }, { nome: 'Dra. Ana Souza', empresa: 'Clínica Sorriso' }],
    decisoes: ['Contrato mensal com visita técnica', 'Início em janeiro'],
    acoes: [
        { descricao: 'Fazer o levantamento técnico', lado: 'renostter', responsavel: 'Lucas', prazo: '2026-12-22' },
        { descricao: 'Enviar a planta das salas', lado: 'cliente', responsavel: 'Ana', prazo: '2026-12-21' },
    ],
    proximos_passos: ['Levantamento técnico'], objecoes: [],
    pedido_proposta: { pedido: true, itens: ['8 splits 12000 BTU', 'Análise do ar'], observacoes: null },
    levantamento: { equipamentos: [{ tipo: 'Split 12.000 BTU', quantidade: 8, observacao: 'salas de atendimento' }, { tipo: 'Cassete 36.000 BTU', quantidade: null, observacao: null }], local: 'Tatuapé', prazos: null },
};

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    require('../services/ouvintes').registrarOuvintes();
    R = require('../services/reunioes');
    F = require('../services/reunioes/formalizacao');
    process.env.CRM_API_URL = 'https://crm.teste';
    process.env.APP_PUBLIC_URL = 'https://erp.teste';
    process.env.CRM_API_TOKEN = 'dsk_teste';
    R._usar({ fetchCrm: async (url, opts) => { crm.push({ url, metodo: opts.method || 'GET', corpo: opts.body ? JSON.parse(opts.body) : null }); const r = respostaCrm(url, opts); return resp(r.status, r.corpo); } });
    F._usarCarteiro(async (m) => { emails.push(m); return modoEmail === 'smtp' ? { mode: 'smtp' } : { mode: modoEmail, error: 'auth' }; });
});
after(async () => {
    ['CRM_API_URL', 'APP_PUBLIC_URL', 'CRM_API_TOKEN'].forEach((k) => delete process.env[k]);
    if (R) R._usar({});
    if (F) F._usarCarteiro(null);
    if (banco) await banco.descartar();
});

async function reuniao(id, extra = {}) {
    await db.dbRun(`INSERT INTO reunioes (id, tenant_id, titulo, cliente, crm_lead_id, crm_contato_id, modalidade, data_reuniao, responsavel_nome, status, ata_revisada_json, consentimento)
        VALUES (?, ?, ?, ?, ?, ?, 'presencial', '2026-12-17', 'Lucas Melo', ?, ?, 1)`,
    [id, TN, 'PMOC clínica', 'Clínica Sorriso', extra.lead === undefined ? LEAD : extra.lead, extra.contato === undefined ? CONTATO : extra.contato, extra.status || 'aguardando_revisao', JSON.stringify(extra.ata || ATA)]);
}

T('rascunho do e-mail: sem IA, com o que foi aprovado, ações de cada lado e prazo da proposta', () => {
    const e = F.montar({ data_reuniao: '2026-12-17', cliente: 'Clínica Sorriso', responsavel_nome: 'Lucas Melo' }, ATA, { para: 'ana@sorriso.com.br', prazoProposta: '2026-12-22' });
    assert.equal(e.assunto, 'Resumo da nossa reunião de 17/12 — Renostter Climatização');
    assert.match(e.corpo, /^Olá, Ana,/, 'cumprimenta quem é do cliente pelo primeiro nome, sem o título');
    assert.match(e.corpo, /O que ficou combinado\n- Contrato mensal com visita técnica\n- Início em janeiro/);
    assert.match(e.corpo, /Próximos passos da Renostter\n- Fazer o levantamento técnico \(até 22\/12\)/);
    assert.match(e.corpo, /Do seu lado\n- Enviar a planta das salas \(até 21\/12\)/);
    assert.match(e.corpo, /Vamos enviar a proposta até 22\/12\/2026\./);
    assert.match(e.corpo, /Próximo contato: até 22\/12\/2026, para fazer o levantamento técnico\./);
    assert.match(e.corpo, /Lucas Melo\nRenostter Climatização\nWhatsApp \(11\) 95273-0593$/);
    const html = F.paraHtml(e.corpo + '\n\n<script>x</script>');
    assert.match(html, /<ul[^>]*><li>Contrato mensal com visita técnica<\/li>/);
    assert.ok(!html.includes('<script>'), 'texto escapado');
});

T('itens da proposta: do levantamento (quantidade ou 1) ou das linhas do pedido; preço sempre em branco', () => {
    const a = F.itensDaAta(ATA);
    assert.deepEqual(a.map((i) => [i.descricao, i.quantidade, i.preco_unitario_cents]), [['Split 12.000 BTU — salas de atendimento', 8, null], ['Cassete 36.000 BTU', 1, null]]);
    const b = F.itensDaAta({ ...ATA, levantamento: { equipamentos: [] } });
    assert.deepEqual(b.map((i) => [i.descricao, i.quantidade]), [['splits 12000 BTU', 8], ['Análise do ar', 1]]);
});

T('aprovação: proposta em rascunho no negócio, tarefa avisa, e-mail fica como rascunho com o e-mail do contato', async () => {
    await reuniao('ra');
    crm.length = 0;
    respostaCrm = (url, opts) => {
        if (/\/contacts\//.test(url)) return { status: 200, corpo: { data: { id: CONTATO, email: 'Ana@Sorriso.com.br' } } };
        if (/proposals$/.test(url)) return { status: 201, corpo: { data: { id: 'prop_1' } } };
        return { status: 201, corpo: { data: { id: 'tsk_' + crm.length } } };
    };
    const r = await R.aprovar(db, { id: 'ra', usuario: { nome: 'Lucas Melo' }, agora: new Date('2026-12-17T18:00:00Z') });
    assert.equal(r.status, 'enviada_crm');
    const p = crm.find((c) => /proposals$/.test(c.url));
    assert.equal(p.corpo.titulo, 'Proposta — Clínica Sorriso (Tatuapé)');
    assert.equal(p.corpo.itens.length, 2);
    assert.ok(!('condicoes' in p.corpo), 'condições padrão do CRM');
    const tarefa = crm.find((c) => c.corpo && c.corpo.title === 'Enviar proposta');
    assert.match(tarefa.corpo.description, /rascunho da proposta já está no negócio/);
    assert.equal(r.proposta_crm.id, 'prop_1');
    assert.equal(r.email.para, 'ana@sorriso.com.br');
    assert.match(r.email.corpo, /Vamos enviar a proposta até 22\/12\/2026/);
    assert.equal(r.email.enviado_em, null);
    assert.equal(emails.length, 0, 'nada vai ao cliente sem você clicar em Enviar');
});

T('negócio que já tem rascunho aberto: não cria outro e avisa', async () => {
    await reuniao('rb');
    respostaCrm = (url) => (/proposals$/.test(url) ? { status: 409, corpo: { error: { message: 'já tem', details: { rascunho_aberto_id: 'prop_velha' } } } }
        : /\/contacts\//.test(url) ? { status: 404, corpo: {} } : { status: 201, corpo: { data: { id: 't' } } });
    const r = await R.aprovar(db, { id: 'rb', usuario: {}, agora: new Date('2026-12-17T18:00:00Z') });
    assert.equal(r.proposta_crm.id, 'prop_velha');
    assert.match(r.proposta_crm.nota, /já tinha um rascunho/);
    assert.equal(r.email.para, '', 'contato sem e-mail: você digita');
});

T('envio: valida, não finge que enviou sem SMTP, registra no negócio e não envia duas vezes', async () => {
    const r = await R.obter(db, { id: 'ra' });
    await assert.rejects(F.enviar(db, { id: 'ra', para: 'não é e-mail', assunto: 'x', corpo: 'y' }), { code: 'EMAIL_INVALIDO' });
    modoEmail = 'log';
    await assert.rejects(F.enviar(db, { id: 'ra', para: 'ana@sorriso.com.br', assunto: r.email.assunto, corpo: r.email.corpo }), { code: 'EMAIL_NAO_SAIU' });
    assert.equal((await R.obter(db, { id: 'ra' })).email.enviado_em, null);
    modoEmail = 'smtp';
    crm.length = 0;
    respostaCrm = () => ({ status: 200, corpo: { data: {} } });
    const out = await F.enviar(db, { id: 'ra', para: 'ana@sorriso.com.br, financeiro@sorriso.com.br', assunto: r.email.assunto, corpo: r.email.corpo + '\n\nP.S. editado', usuario: { nome: 'Lucas Melo' }, agora: new Date('2026-12-17T19:00:00Z') });
    assert.equal(out.registro, 'registrado no negócio do CRM');
    const m = emails.at(-1);
    assert.equal(m.to, 'ana@sorriso.com.br,financeiro@sorriso.com.br');
    assert.match(m.text, /P\.S\. editado/);
    assert.match(m.html, /<ul/);
    const patch = crm.find((c) => c.metodo === 'PATCH');
    assert.match(patch.corpo.custom_fields.ultima_reuniao, /^E-mail de resumo enviado em 17\/12\/2026 para ana@sorriso\.com\.br, financeiro@sorriso\.com\.br: "Resumo da nossa reunião de 17\/12/);
    const depois = await R.obter(db, { id: 'ra' });
    assert.ok(depois.email.enviado_em);
    assert.equal(depois.email.enviado_por, 'Lucas Melo');
    await assert.rejects(F.enviar(db, { id: 'ra', para: 'ana@sorriso.com.br', assunto: 'a', corpo: 'b' }), { code: 'EMAIL_JA_ENVIADO' });
    await reuniao('rc', { status: 'aguardando_revisao' });
    await assert.rejects(F.enviar(db, { id: 'rc', para: 'ana@sorriso.com.br', assunto: 'a', corpo: 'b' }), { code: 'REUNIAO_STATUS' });
});
