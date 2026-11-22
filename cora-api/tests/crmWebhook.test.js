// CRM comercial (DeskcommCRM) → ERP: negócio ganho vira cliente (PG real para o fluxo; assinatura em unidade).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { load } = require('./_stubs');
const { disponivel, prepararBanco } = require('./_pg');

const Venda = load('services/crm/vendaGanha');

test('assinatura: vetor de referência do CRM, janela de 5 min, legado e adulteração recusados', () => {
    // vetor publicado em docs/integracao/webhooks-de-saida.md do DeskcommCRM
    const segredo = 'segredo-de-exemplo-nao-use-em-producao';
    const corpoCru = '{"event":"lead.created","occurred_at":"2026-01-01T00:00:00.000Z","happened_at":"2025-12-31T21:00:00.000Z","delivery_id":"209f529f-3a34-5ccb-9486-5e20cd48fb45","data":{"lead":{"id":"lead-1"}}}';
    const cabecalhos = { 'x-webhook-delivery': '209f529f-3a34-5ccb-9486-5e20cd48fb45',
        'x-webhook-signature': 't=1767225600,v1=bccb00c040649c7e2618d9cd4a3bc79ade96d5dd939c0fb11f26064c538e57a5' };
    assert.equal(Venda.verificarAssinatura({ segredo, cabecalhos, corpoCru, agoraSeg: 1767225610 }), null);
    assert.match(Venda.verificarAssinatura({ segredo, cabecalhos, corpoCru, agoraSeg: 1767225901 }), /janela/);
    assert.match(Venda.verificarAssinatura({ segredo, cabecalhos, corpoCru: corpoCru.replace('lead-1', 'lead-2'), agoraSeg: 1767225610 }), /inválida/);
    assert.match(Venda.verificarAssinatura({ segredo, cabecalhos: { ...cabecalhos, 'x-webhook-delivery': 'outro' }, corpoCru, agoraSeg: 1767225610 }), /inválida/);
    assert.match(Venda.verificarAssinatura({ segredo, corpoCru, agoraSeg: 1767225610,
        cabecalhos: { 'x-webhook-delivery': cabecalhos['x-webhook-delivery'], 'x-deskcomm-signature': '6aa08c69080a291fadcdd6913d78e79dbd2705a95b3cf87c8a0018491a1a8dab' } }), /ausente/);
    assert.match(Venda.verificarAssinatura({ segredo: '', cabecalhos, corpoCru }), /não configurada/);
});

test('dados do evento: nome, e-mail, documento do campo personalizado e telefone comparável', () => {
    const c = Venda.clienteDoEvento({ lead: { id: 'l1', title: 'Instalação split', value_cents: 450000, currency: 'BRL', custom_fields: { CNPJ: '12.345.678/0001-90' }, tags: ['split'] },
        contact: { id: 'c1', name: 'Maria', display_name: 'Maria Souza', email: 'Maria@X.com ', phone_number: '+55 11 98888-7777' } });
    assert.equal(c.nome, 'Maria Souza');
    assert.equal(c.email, 'maria@x.com');
    assert.equal(c.documento, '12345678000190');
    assert.equal(c.crm.valor_cents, 450000);
    assert.equal(Venda.telefoneComparavel('+55 (11) 98888-7777'), '11988887777');
    assert.equal(Venda.telefoneComparavel('9888'), null);
    assert.equal(Venda.clienteDoEvento({ lead: { title: 'Só título' }, contact: { email: 'invalido' } }).email, null);
});

const T = disponivel ? test : test.skip;
let banco, db, srv, base;
const SEGREDO = 'segredo-teste-crm-' + 'x'.repeat(20);

function assinado(corpo, { delivery = crypto.randomUUID(), t = Math.floor(Date.now() / 1000), segredo = SEGREDO } = {}) {
    const raw = JSON.stringify({ ...corpo, delivery_id: delivery });
    const v1 = crypto.createHmac('sha256', segredo).update(`${t}.${delivery}.`).update(raw).digest('hex');
    return { raw, headers: { 'Content-Type': 'application/json', 'X-Webhook-Delivery': delivery, 'X-Webhook-Signature': `t=${t},v1=${v1}`, 'X-Deskcomm-Event': corpo.event }, delivery };
}
async function enviar(corpo, opcoes) {
    const a = assinado(corpo, opcoes);
    const r = await fetch(base + '/api/webhooks/crm', { method: 'POST', headers: a.headers, body: a.raw });
    return { status: r.status, body: await r.json(), delivery: a.delivery };
}
const ganho = (contato, lead = {}) => ({ event: 'lead.won', occurred_at: new Date().toISOString(), happened_at: new Date().toISOString(),
    data: { lead: { id: 'lead-' + crypto.randomBytes(3).toString('hex'), title: 'Contrato PMOC', value_cents: 120000, currency: 'BRL', won_reason: 'preço', ...lead }, contact: contato } });

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    process.env.CRM_WEBHOOK_SECRET = SEGREDO;
    process.env.AUTH_MODE = 'jwt';
    const express = require('express');
    const app = express();
    app.use(load('middleware/authJWT').authMiddleware);
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); } }));
    app.use('/api/webhooks/crm', load('routes/crm-webhook'));
    srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = 'http://127.0.0.1:' + srv.address().port;
});
after(async () => { if (srv) await new Promise((r) => srv.close(r)); if (banco) await banco.descartar(); delete process.env.CRM_WEBHOOK_SECRET; });

T('negócio ganho cria o cliente (sem JWT, só a assinatura) e o Reenviar não duplica', async () => {
    const corpo = ganho({ id: 'ct-1', name: 'Padaria Sol', email: 'contato@padariasol.com', phone_number: '+5511977776666' }, { custom_fields: { cnpj: '11.222.333/0001-81' } });
    const r = await enviar(corpo, { delivery: 'dlv-1' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.resultado, 'criado');
    const cli = await db.dbGet(`SELECT * FROM clientes WHERE id = ?`, [r.body.cliente_id]);
    assert.deepEqual([cli.nome, cli.email, cli.celular, cli.cnpj_cpf, cli.status, cli.crm_contato_id, cli.tenant_id],
        ['Padaria Sol', 'contato@padariasol.com', '+5511977776666', '11222333000181', 'ativo', 'ct-1', 'tnt_default']);
    const crm = JSON.parse(cli.dados_json).crm;
    assert.deepEqual([crm.valor_cents, crm.motivo_ganho, crm.contato_id], [120000, 'preço', 'ct-1']);
    const rep = await enviar(corpo, { delivery: 'dlv-1' });
    assert.equal(rep.body.resultado, 'duplicado');
    assert.equal(rep.body.cliente_id, r.body.cliente_id);
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM clientes WHERE crm_contato_id = 'ct-1'`)).n), 1);
    assert.ok(await db.dbGet(`SELECT id FROM logs_auditoria WHERE acao = 'CRM_VENDA_GANHA_CLIENTE_CRIADO' AND entidade_id = ?`, [cli.id]));
});

T('cliente já cadastrado no ERP: acha por e-mail ou telefone, só completa o vazio e reativa excluído', async () => {
    await db.dbRun(`INSERT INTO clientes (id, nome, email, telefone, status, tenant_id) VALUES ('cli_erp1', 'Hotel Mar (cadastro ERP)', 'compras@hotelmar.com', NULL, 'ativo', 'tnt_default'),
        ('cli_erp2', 'Clínica Vida', NULL, '(11) 3333-4444', 'excluido', 'tnt_default')`);
    let r = await enviar(ganho({ id: 'ct-2', name: 'Hotel Mar', email: 'COMPRAS@hotelmar.com', phone_number: '11966665555' }));
    assert.deepEqual([r.body.resultado, r.body.cliente_id, r.body.encontrado_por], ['atualizado', 'cli_erp1', 'email']);
    let cli = await db.dbGet(`SELECT * FROM clientes WHERE id = 'cli_erp1'`);
    assert.equal(cli.nome, 'Hotel Mar (cadastro ERP)', 'nome do ERP não é sobrescrito');
    assert.equal(cli.celular, '11966665555', 'telefone vazio é completado');
    assert.equal(cli.crm_contato_id, 'ct-2');
    // próximo ganho do mesmo contato acha pelo vínculo
    r = await enviar(ganho({ id: 'ct-2', name: 'Hotel Mar', email: 'outro@hotelmar.com' }));
    assert.equal(r.body.encontrado_por, 'crm');
    assert.equal((await db.dbGet(`SELECT email FROM clientes WHERE id = 'cli_erp1'`)).email, 'compras@hotelmar.com');

    r = await enviar(ganho({ id: 'ct-3', name: 'Clínica Vida Ltda', phone_number: '+55 11 3333-4444' }));
    assert.deepEqual([r.body.cliente_id, r.body.encontrado_por, r.body.reativado], ['cli_erp2', 'telefone', true]);
    cli = await db.dbGet(`SELECT status FROM clientes WHERE id = 'cli_erp2'`);
    assert.equal(cli.status, 'ativo');
});

T('recusas: sem assinatura, segredo errado, fora da janela, corpo e cabeçalho com ids diferentes; outros eventos ignorados', async () => {
    let r = await fetch(base + '/api/webhooks/crm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ganho({ name: 'X' })) });
    assert.equal(r.status, 401);
    assert.equal((await enviar(ganho({ name: 'X' }), { segredo: 'errado' })).status, 401);
    assert.equal((await enviar(ganho({ name: 'X' }), { t: Math.floor(Date.now() / 1000) - 400 })).status, 401);
    const a = assinado(ganho({ name: 'X' }), { delivery: 'dlv-a' });
    const corpoOutro = a.raw.replace('"delivery_id":"dlv-a"', '"delivery_id":"dlv-b"');
    const t = Math.floor(Date.now() / 1000);
    const v1 = crypto.createHmac('sha256', SEGREDO).update(`${t}.dlv-a.`).update(corpoOutro).digest('hex');
    r = await fetch(base + '/api/webhooks/crm', { method: 'POST', headers: { ...a.headers, 'X-Webhook-Signature': `t=${t},v1=${v1}` }, body: corpoOutro });
    assert.equal(r.status, 400);
    const ig = await enviar({ event: 'lead.stage_changed', data: { lead: { id: 'l' } } });
    assert.deepEqual([ig.status, ig.body.resultado], [200, 'ignorado']);
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM clientes WHERE nome = 'X'`)).n), 0);
});

T('negócio sem nome: 422 e a entrega fica como falhou (o Reenviar tenta de novo)', async () => {
    const corpo = { event: 'lead.won', data: { lead: { id: 'l9' }, contact: { id: 'c9' } } };
    let r = await enviar(corpo, { delivery: 'dlv-9' });
    assert.equal(r.status, 422);
    assert.equal((await db.dbGet(`SELECT resultado FROM crm_webhook_entregas WHERE delivery_id = 'dlv-9'`)).resultado, 'falhou');
    r = await enviar({ event: 'lead.won', data: { lead: { id: 'l9', title: 'Agora com título' }, contact: { id: 'c9' } } }, { delivery: 'dlv-9' });
    assert.equal(r.body.resultado, 'criado', 'Reenviar com os dados atuais processa');
});

T('sem CRM_WEBHOOK_SECRET a integração fica fechada (503)', async () => {
    const s = process.env.CRM_WEBHOOK_SECRET;
    delete process.env.CRM_WEBHOOK_SECRET;
    try { assert.equal((await enviar(ganho({ name: 'Y' }))).status, 503); }
    finally { process.env.CRM_WEBHOOK_SECRET = s; }
});
