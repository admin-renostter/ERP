// Comercial integrado — Fase 1: saldo do banco, caixa projetado, inadimplência, resumo diário e etiqueta no CRM.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Caixa, CrmInad, P;
const TN = 'tnt_default';
const AGORA = new Date('2026-12-15T10:30:00Z'); // 15/12/2026 07:30 em São Paulo
const emails = [];
let saldoDoBanco = 12000;
let bancoFalha = false;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    process.env.CAIXA_SALDO_PROVEDORES = 'cora';
    process.env.CAIXA_ALERTA_MINIMO = '5000';
    process.env.INADIMPLENCIA_DIAS = '5';
    process.env.ALERTAS_EMAIL = 'alertas@renostter.test';
    Caixa = require('../services/financeiro/caixa');
    Caixa._usarCarteiro(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    Caixa._usarGateway(async (prov) => ({ async getBalance() { if (bancoFalha) throw new Error('timeout no banco'); return { balance: saldoDoBanco, provider: prov }; } }));
    CrmInad = require('../services/crm/inadimplentesCrm');
    P = require('../services/problemas');
    P._usarCarteiro(async () => ({ mode: 'smtp' }));
    require('../services/alertas')._usarMailer(async () => {});

    await db.dbRun(`INSERT INTO clientes (id, nome, email, tenant_id) VALUES
        ('c1', 'Condomínio Jardim', 'sindico@jardim.test', '${TN}'),
        ('c2', 'Clínica Sorriso', 'adm@sorriso.test', '${TN}'),
        ('c3', 'Padaria Sem Email', NULL, '${TN}'),
        ('c4', 'Escritório Em Dia', 'contato@emdia.test', '${TN}')`);
    // a receber: vencidos há 10 dias (c1), há exatamente 5 dias (c2, entra hoje), há 2 dias (c4, ainda não), sem e-mail (c3)
    // a receber em aberto nos próximos dias; a pagar em 3 e 20 dias
    await db.dbRun(`INSERT INTO fin_contas (tipo, descricao, cliente_id, valor_inicial, data_vencimento, status, tenant_id) VALUES
        ('receber', 'Preventiva nov', 'c1', 1500, '2026-12-05', 'atrasado', '${TN}'),
        ('receber', 'PMOC dez', 'c2', 800, '2026-12-10', 'aberto', '${TN}'),
        ('receber', 'Instalação', 'c4', 300, '2026-12-13', 'aberto', '${TN}'),
        ('receber', 'Manutenção', 'c3', 200, '2026-12-01', 'atrasado', '${TN}'),
        ('receber', 'Contrato jan', 'c4', 2000, '2026-12-18', 'aberto', '${TN}'),
        ('receber', 'Contrato fev', 'c4', 4000, '2027-01-10', 'aberto', '${TN}'),
        ('receber', 'Já pago', 'c1', 999, '2026-12-01', 'pago', '${TN}'),
        ('pagar', 'Aluguel', NULL, 9000, '2026-12-18', 'aberto', '${TN}'),
        ('pagar', 'Fornecedor', NULL, 6000, '2027-01-04', 'aberto', '${TN}')`);
});

after(async () => { if (banco) await banco.descartar(); });

T('saldo: consulta o banco, grava e soma; falha usa o último conhecido', async () => {
    const r = await Caixa.consultarSaldo(db, { agora: AGORA });
    assert.deepEqual(r, [{ provedor: 'cora', ok: true, saldo: 12000 }]);
    const s = await Caixa.saldoAtual(db, { agora: AGORA });
    assert.equal(s.saldo, 12000);
    assert.equal(s.fresco, true);

    bancoFalha = true;
    const amanha = new Date('2026-12-16T10:30:00Z');
    const r2 = await Caixa.consultarSaldo(db, { agora: amanha });
    assert.equal(r2[0].ok, false);
    const s2 = await Caixa.saldoAtual(db, { agora: amanha });
    assert.equal(s2.saldo, 12000, 'mantém o último saldo bom');
    assert.equal(s2.fresco, false, 'avisa que não é de hoje');
    bancoFalha = false;
});

T('projeção: recebíveis vencidos ficam de fora; 7 dias abaixo do mínimo gera alerta', async () => {
    const p = await Caixa.projecao(db, { agora: AGORA, saldo: 12000 });
    // até 22/12: entra 2000 (c4, 18/12); sai 9000 (aluguel 18/12) → 12000 + 2000 − 9000 = 5000
    assert.equal(p.d7.entradas.valor, 2000);
    assert.equal(p.d7.saidas.valor, 9000);
    assert.equal(p.d7.saldo, 5000);
    // até 14/01: entra 2000 + 4000; sai 9000 + 6000 → 12000 + 6000 − 15000 = 3000
    assert.equal(p.d30.saldo, 3000);
    assert.equal(p.alerta, 'd30', '7 dias fica exatamente no mínimo (não alerta); 30 dias fica abaixo');
    const p2 = await Caixa.projecao(db, { agora: AGORA, saldo: 11000 });
    assert.equal(p2.alerta, 'd7');
});

T('inadimplentes: 5 dias ou mais, agrupados por cliente, com quem entrou hoje', async () => {
    const l = await Caixa.inadimplentes(db, { agora: AGORA });
    assert.deepEqual(l.map((d) => d.cliente_id), ['c1', 'c2', 'c3']);
    const c2 = l.find((d) => d.cliente_id === 'c2');
    assert.equal(c2.novo_hoje, true);
    assert.equal(c2.maior_atraso_dias, 5);
    assert.equal(l.find((d) => d.cliente_id === 'c1').novo_hoje, false);
    assert.ok(!l.some((d) => d.cliente_id === 'c4'), 'atraso de 2 dias ainda não conta');
});

T('resumo diário: consulta o saldo e manda o e-mail com projeção e devedores', async () => {
    emails.length = 0;
    saldoDoBanco = 12000;
    const r = await Caixa.resumoDiario(db, { agora: AGORA });
    assert.equal(r.enviado, true);
    assert.equal(r.alerta, 'd30');
    assert.equal(emails.length, 1);
    const m = emails[0];
    assert.equal(m.to, 'alertas@renostter.test');
    assert.match(m.subject, /Caixa abaixo do mínimo/);
    assert.match(m.subject, /1 novo\(s\) inadimplente\(s\)/);
    assert.match(m.text, /Condomínio Jardim: R\$\s?1\.500,00/);
    assert.match(m.html, /Clínica Sorriso <b>\(novo\)<\/b>/);
});

T('problemas: caixa projetado vira cartão e some quando o caixa melhora', async () => {
    await db.dbRun(`INSERT INTO fin_saldo_banco (tenant_id, provedor, saldo, consultado_em) VALUES (?, 'cora', 11000, ?)`, [TN, new Date('2026-12-15T10:31:00Z')]);
    const agora = new Date('2026-12-15T11:00:00Z');
    await P.varrer(db, { tenant: TN, agora });
    let c = await db.dbGet(`SELECT * FROM problemas WHERE verificacao = 'caixa_projetado_baixo'`);
    assert.equal(c.status, 'aberto');
    assert.equal(c.gravidade, 'critica', '7 dias abaixo do mínimo é crítico');
    await db.dbRun(`INSERT INTO fin_saldo_banco (tenant_id, provedor, saldo, consultado_em) VALUES (?, 'cora', 50000, ?)`, [TN, new Date('2026-12-15T11:30:00Z')]);
    await P.varrer(db, { tenant: TN, agora: new Date('2026-12-15T12:00:00Z') });
    c = await db.dbGet(`SELECT * FROM problemas WHERE verificacao = 'caixa_projetado_baixo'`);
    assert.notEqual(c.status, 'aberto', 'fecha sozinho quando o problema some');
});

T('CRM: marca os inadimplentes com e-mail, desmarca quem pagou e não mexe nas outras etiquetas', async () => {
    process.env.CRM_API_TOKEN = 'dsk_teste';
    process.env.CRM_API_URL = 'https://crm.teste';
    const contatos = {
        'k1': { id: 'k1', email: 'sindico@jardim.test', tags: ['condominio'] },
        'k2': { id: 'k2', email: 'ADM@sorriso.test', tags: [] },
    };
    const chamadas = [];
    CrmInad._usarFetch(async (url, opts) => {
        chamadas.push(`${opts.method} ${url.replace('https://crm.teste', '')}`);
        const u = new URL(url);
        const resp = (status, corpo) => ({ ok: status < 300, status, text: async () => JSON.stringify(corpo) });
        if (opts.headers.Authorization !== 'Bearer dsk_teste') return resp(401, { error: { message: 'sem token' } });
        if (opts.method === 'GET' && u.pathname === '/api/v1/contacts') {
            const q = u.searchParams.get('search').toLowerCase();
            return resp(200, { data: Object.values(contatos).filter((c) => c.email.toLowerCase() === q) });
        }
        const id = u.pathname.split('/').pop();
        if (opts.method === 'GET') return resp(200, { data: contatos[id] });
        if (opts.method === 'PATCH') { contatos[id].tags = JSON.parse(opts.body).tags; return resp(200, { data: contatos[id] }); }
        return resp(404, {});
    });

    const r = await CrmInad.sincronizar(db, { agora: AGORA });
    assert.equal(r.marcados, 2);
    assert.equal(r.sem_email, 1, 'Padaria sem e-mail fica de fora');
    assert.deepEqual(contatos.k1.tags, ['condominio', 'inadimplente']);
    assert.deepEqual(contatos.k2.tags, ['inadimplente']);

    // segunda rodada: nada muda, nenhuma chamada nova
    chamadas.length = 0;
    const r2 = await CrmInad.sincronizar(db, { agora: AGORA });
    assert.equal(r2.ja_em_dia, 2);
    assert.equal(chamadas.length, 0);

    // c1 pagou → etiqueta sai, a outra fica
    await db.dbRun(`UPDATE fin_contas SET status = 'pago' WHERE cliente_id = 'c1' AND tipo = 'receber'`);
    const r3 = await CrmInad.sincronizar(db, { agora: AGORA });
    assert.equal(r3.desmarcados, 1);
    assert.deepEqual(contatos.k1.tags, ['condominio']);
    const e = await db.dbGet(`SELECT * FROM crm_inadimplencia WHERE cliente_id = 'c1'`);
    assert.equal(Number(e.marcado), 0);
    assert.ok(e.desmarcado_em);
    delete process.env.CRM_API_TOKEN;
});

T('CRM: sem token não chama nada', async () => {
    delete process.env.CRM_API_TOKEN;
    const r = await CrmInad.sincronizar(db, { agora: AGORA });
    assert.equal(r.motivo, 'crm_nao_configurado');
});
