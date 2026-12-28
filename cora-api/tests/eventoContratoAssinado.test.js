'use strict';
// Fase 2.3: contrato.assinado e pagamento.confirmado. Quem ativa o contrato (assinatura digital, assinatura propria no ERP,
// ativacao em papel) e quem confirma o pagamento (webhook do Asaas) so publica o fato; previsao no caixa, cobranca, visitas,
// aviso ao CRM, implantacao e historico do contrato escutam. Tudo com banco falso: roda sem Postgres.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { stub } = require('./_stubs');
const usadoDireto = async () => { throw new Error('database.js usado direto'); };
stub('database.js', { dbGet: usadoDireto, dbAll: usadoDireto, dbRun: usadoDireto, close: async () => {} });

const Provedor = require('../db/provedor');
const Eventos = require('../services/eventos');
const Ouvintes = require('../services/ouvintes');
const Esteira = require('../services/contratos/esteira');
const Assinatura = require('../services/contratos/assinatura');
const Cobranca = require('../services/contratos/cobranca');
const Visitas = require('../services/contratos/visitas');
const Onboarding = require('../services/contratos/onboarding');
const PrevisaoCaixa = require('../services/contratos/previsaoCaixa');
const Valor = require('../services/contratos/valor');
const AvisarCrm = require('../services/crm/avisarCrm');
const Webhook = require('../services/pagamentos/asaasWebhook');

const RAIZ = path.join(__dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8').replace(/\r\n/g, '\n');

// guarda o que os testes trocam por versoes falsas e devolve tudo no fim
const originais = {
    painel: Esteira.painel, registrarPrevisao: PrevisaoCaixa.registrar, cobranca: Cobranca.aoAtivarContrato,
    visitas: Visitas.aoAtivarContrato, crm: AvisarCrm.enfileirar, onboarding: Onboarding.aoAtivarContrato,
};
test.beforeEach(() => { Eventos.limpar(); });
test.afterEach(() => {
    Provedor.restaurarBanco();
    Esteira.painel = originais.painel; PrevisaoCaixa.registrar = originais.registrarPrevisao; Cobranca.aoAtivarContrato = originais.cobranca;
    Visitas.aoAtivarContrato = originais.visitas; AvisarCrm.enfileirar = originais.crm; Onboarding.aoAtivarContrato = originais.onboarding;
});

// ---------- quem publica: assinatura propria e Autentique ----------
function bancoAtivacao(log, { status = Esteira.ESTADOS.ASSINATURA, changes = 1 } = {}) {
    return {
        dbGet: async (q) => (/FROM contratos WHERE id/.test(q) ? { id: 'CT-1', status, tenant_id: 'tnt_x' } : null),
        dbAll: async () => [],
        dbRun: async (q, p) => {
            if (/^\s*UPDATE contratos SET status/.test(q)) { log.push('update'); return { changes }; }
            if (/INSERT INTO contrato_documentos/.test(q)) { log.push('documento'); return { changes: 1 }; }
            if (/INSERT INTO contrato_eventos/.test(q)) { log.push('esteira:' + p[3]); return { changes: 1 }; }
            if (/logs_auditoria/.test(q)) { log.push('auditoria:' + p[2]); return { changes: 1 }; }
            return { changes: 1 };
        },
    };
}

test('assinatura propria no ERP: publica contrato.assinado uma vez, depois de gravar', async () => {
    const log = [];
    Provedor.definirBanco(bancoAtivacao(log));
    let fato = null;
    Eventos.ouvir('contrato.assinado', (f) => { log.push('evento'); fato = f; }, { id: 'teste' });
    const r = await Assinatura.concluirPropria(Provedor, { contratoId: 'CT-1', pdf: Buffer.from('%PDF-1.4 x'), documentoId: 'doc_1' });
    assert.equal(r.resultado, 'assinado');
    assert.equal(log.filter((x) => x === 'evento').length, 1);
    assert.ok(log.indexOf('update') < log.indexOf('esteira:assinado') && log.indexOf('esteira:assinado') < log.indexOf('evento'), 'o evento so vem depois de gravar: ' + log);
    assert.equal(fato.contratoId, 'CT-1');
    assert.equal(fato.tenantId, 'tnt_x');
    assert.equal(fato.origem, 'assinatura-digital');
    assert.equal(fato.usuario.nome, 'Assinatura digital');
    assert.ok(fato.em);
});

test('assinatura propria repetida (webhook em dobro) ou fora do fluxo nao publica nada', async () => {
    for (const cenario of [{ changes: 0 }, { status: Esteira.ESTADOS.CANCELADO }]) {
        const log = [];
        Provedor.definirBanco(bancoAtivacao(log, cenario));
        Eventos.ouvir('contrato.assinado', () => { log.push('evento'); }, { id: 'teste' });
        await Assinatura.concluirPropria(Provedor, { contratoId: 'CT-1', pdf: Buffer.from('%PDF-1.4 x'), documentoId: 'doc_1' });
        assert.ok(!log.includes('evento'), JSON.stringify(cenario) + ' nao pode publicar: ' + log);
        Eventos.limpar();
    }
});

test('Autentique: concluir publica contrato.assinado na primeira vez e nao no webhook repetido', async () => {
    const log = [];
    Provedor.definirBanco(bancoAtivacao(log));
    Assinatura._usarAutentique({ getDocumentFiles: async () => ({ signed: 'https://x/assinado.pdf' }), baixarArquivo: async () => Buffer.from('%PDF-1.4 assinado') });
    try {
        const fatos = [];
        Eventos.ouvir('contrato.assinado', (f) => { fatos.push(f); }, { id: 'teste' });
        const contrato = { id: 'CT-1', status: Esteira.ESTADOS.ASSINATURA, tenant_id: 'tnt_x', autentique_document_id: 'doc_1' };
        const r = await Assinatura.concluir(Provedor, { contrato, urlAssinado: 'https://x/assinado.pdf' });
        assert.equal(r.resultado, 'assinado');
        assert.equal(fatos.length, 1);
        assert.equal(fatos[0].contratoId, 'CT-1');
        assert.equal(fatos[0].origem, 'assinatura-digital');
        // segundo webhook: o contrato ja nao esta "Em assinatura"
        Provedor.definirBanco(bancoAtivacao(log, { changes: 0 }));
        await Assinatura.concluir(Provedor, { contrato, urlAssinado: 'https://x/assinado.pdf' });
        assert.equal(fatos.length, 1, 'a repeticao nao publica de novo');
    } finally { Assinatura._usarAutentique(null); }
});

// ---------- quem escuta contrato.assinado ----------
function simularDominios(chamadas) {
    Esteira.painel = async (db, t, id) => { chamadas.push(['painel', t, id]); return { contrato: { id }, cliente: { nome: 'Padaria' } }; };
    PrevisaoCaixa.registrar = async (painel, t) => { chamadas.push(['previsao', t, painel.contrato.id]); };
    Cobranca.aoAtivarContrato = async (db, t, id, u) => { chamadas.push(['cobranca', t, id, u.nome]); };
    Visitas.aoAtivarContrato = async (db, t, id, u) => { chamadas.push(['visitas', t, id, u.nome]); };
    AvisarCrm.enfileirar = async (db, { contrato, evento }) => { chamadas.push(['crm', contrato ? contrato.id : null, evento]); };
    Onboarding.aoAtivarContrato = async (db, t, id, u) => { chamadas.push(['onboarding', t, id, u.nome]); };
}
const FATO = { contratoId: 'CT-1', tenantId: 'tnt_x', origem: 'papel', usuario: { nome: 'Bia' }, em: '2026-12-28T10:00:00.000Z' };
function bancoOuvintes(log = []) {
    return {
        dbGet: async (q) => (/FROM contratos WHERE id/.test(q) ? { id: 'CT-1', origem: 'crm', origem_id: 'neg_1', tenant_id: 'tnt_x' } : null),
        dbAll: async () => [],
        dbRun: async (q, p) => { if (/logs_auditoria/.test(q)) log.push('auditoria:' + p[2]); return { changes: 1 }; },
    };
}

test('contrato.assinado: cada dominio recebe o fato, na mesma ordem de antes', async () => {
    const chamadas = [];
    simularDominios(chamadas);
    Provedor.definirBanco(bancoOuvintes());
    Ouvintes.registrarOuvintes();
    const r = await Eventos.publicar(Provedor, 'contrato.assinado', FATO);
    assert.equal(r.falhas.length, 0);
    assert.deepEqual(chamadas, [
        ['painel', 'tnt_x', 'CT-1'],
        ['previsao', 'tnt_x', 'CT-1'],
        ['cobranca', 'tnt_x', 'CT-1', 'Bia'],
        ['visitas', 'tnt_x', 'CT-1', 'Bia'],
        ['crm', 'CT-1', 'assinado'],
        ['onboarding', 'tnt_x', 'CT-1', 'Bia'],
    ]);
});

test('um ouvinte que falha e auditado e nao impede a implantacao (antes o aviso ao CRM derrubava o resto)', async () => {
    const chamadas = [];
    const auditoria = [];
    simularDominios(chamadas);
    AvisarCrm.enfileirar = async () => { throw new Error('crm fora do ar'); };
    Provedor.definirBanco(bancoOuvintes(auditoria));
    Ouvintes.registrarOuvintes();
    const r = await Eventos.publicar(Provedor, 'contrato.assinado', FATO);
    assert.deepEqual(r.falhas.map((f) => f.ouvinte), ['crm.negocio_fechou']);
    assert.ok(chamadas.some((c) => c[0] === 'onboarding'), 'a implantacao ainda roda: ' + JSON.stringify(chamadas));
    assert.ok(auditoria.includes('auditoria:' + Eventos.ACAO_ERRO), 'erro vai para a auditoria: ' + auditoria);
});

test('a falha da previsao no caixa tambem nao impede a cobranca', async () => {
    const chamadas = [];
    simularDominios(chamadas);
    PrevisaoCaixa.registrar = async () => { throw new Error('fluxo de caixa fora'); };
    Provedor.definirBanco(bancoOuvintes());
    Ouvintes.registrarOuvintes();
    const r = await Eventos.publicar(Provedor, 'contrato.assinado', FATO);
    assert.deepEqual(r.falhas.map((f) => f.ouvinte), ['financeiro.previsao_caixa']);
    assert.deepEqual(chamadas.map((c) => c[0]), ['painel', 'cobranca', 'visitas', 'crm', 'onboarding']);
});

test('aviso ao CRM so acontece se o contrato existe', async () => {
    const chamadas = [];
    simularDominios(chamadas);
    Provedor.definirBanco({ dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({ changes: 1 }) });
    Ouvintes.registrarOuvintes();
    await Eventos.publicar(Provedor, 'contrato.assinado', FATO);
    assert.ok(!chamadas.some((c) => c[0] === 'crm'));
});

test('previsao no caixa: mesma regra de antes (valor por cobranca, periodo, previsto)', async () => {
    const Financeiro = require('../services/FinanceiroService');
    const original = Financeiro.FluxoCaixa.criar;
    let gravado = null;
    Financeiro.FluxoCaixa.criar = async (x) => { gravado = x; };
    try {
        const contrato = { id: 'CT-1', valor_mensal: 900, frequencia_cobranca: 'quarterly', data_inicio: '2026-12-01', cliente_id: 'c1' };
        await PrevisaoCaixa.registrar({ contrato, cliente: { nome: 'Padaria Boa' } }, 'tnt_x');
        assert.equal(gravado.tipo, 'entrada');
        assert.equal(gravado.categoria, 'vendas');
        assert.equal(gravado.descricao, 'Contrato CT-1 - Padaria Boa');
        assert.equal(gravado.valor, Valor.porCobranca(900, 'quarterly'));
        assert.equal(gravado.periodo, 'trimestral');
        assert.equal(gravado.status, 'previsto');
        assert.equal(gravado.tenant_id, 'tnt_x');
        assert.equal(gravado.cliente_id, 'c1');
        // cobranca mensal: periodo mensal
        await PrevisaoCaixa.registrar({ contrato: { ...contrato, frequencia_cobranca: 'monthly' }, cliente: null }, 'tnt_x');
        assert.equal(gravado.periodo, 'mensal');
        assert.equal(gravado.descricao, 'Contrato CT-1 -', 'sem cliente a descricao nao deixa espaco sobrando');
        // modo "valor mensal" (CONTRATOS_VALOR_POR=mes): a cobranca trimestral junta 3 meses
        process.env.CONTRATOS_VALOR_POR = 'mes';
        await PrevisaoCaixa.registrar({ contrato, cliente: { nome: 'Padaria Boa' } }, 'tnt_x');
        assert.equal(gravado.valor, 2700);
    } finally { delete process.env.CONTRATOS_VALOR_POR; Financeiro.FluxoCaixa.criar = original; }
});

// ---------- pagamento.confirmado ----------
function bancoWebhook({ statusCobranca = 'PENDING', contrato = 'CT-1' } = {}) {
    const cob = { id: 'cob_1', status: statusCobranca, contract_id: contrato, valor: 900, data_vencimento: '2026-12-10', tenant_id: 'tnt_x', gateway_provider: 'asaas' };
    return {
        dbGet: async (q) => {
            if (/FROM webhooks_recebidos/.test(q)) return null;
            if (/FROM cobrancas WHERE gateway_provider/.test(q) || /FROM cobrancas WHERE id/.test(q)) return cob;
            return null;
        },
        dbAll: async () => [],
        dbRun: async () => ({ changes: 1 }),
    };
}
const pagamento = (id) => ({ id, event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', value: 900, netValue: 898.01, billingType: 'PIX', paymentDate: '2026-12-08', status: 'RECEIVED' } });

test('webhook do Asaas: pagamento confirmado vira o fato pagamento.confirmado, uma vez', async () => {
    Provedor.definirBanco(bancoWebhook());
    const fatos = [];
    Eventos.ouvir('pagamento.confirmado', (f) => { fatos.push(f); }, { id: 'teste' });
    const r = await Webhook.processar(Provedor, pagamento('evt_1'));
    assert.equal(r.status, 'PAID');
    assert.equal(fatos.length, 1);
    assert.equal(fatos[0].cobrancaId, 'cob_1');
    assert.equal(fatos[0].contratoId, 'CT-1');
    assert.equal(fatos[0].valor, 900);
    assert.equal(fatos[0].vencimento, '2026-12-10');
    assert.equal(fatos[0].forma, 'Pix');
    assert.equal(fatos[0].gateway, 'Asaas');
});

test('webhook: cobranca ja paga nao publica de novo; cobranca sem contrato publica com contratoId nulo', async () => {
    const fatos = [];
    Eventos.ouvir('pagamento.confirmado', (f) => { fatos.push(f); }, { id: 'teste' });
    Provedor.definirBanco(bancoWebhook({ statusCobranca: 'PAID' }));
    await Webhook.processar(Provedor, pagamento('evt_2'));
    assert.equal(fatos.length, 0);
    Provedor.definirBanco(bancoWebhook({ contrato: null }));
    await Webhook.processar(Provedor, pagamento('evt_3'));
    assert.equal(fatos.length, 1);
    assert.equal(fatos[0].contratoId, null);
});

test('ouvinte de pagamento: anota pagamento_recebido no historico do contrato, como antes', async () => {
    const eventos = [];
    Provedor.definirBanco({
        dbGet: async (q) => (/FROM contratos WHERE id/.test(q) ? { tenant_id: 'tnt_x' } : null),
        dbAll: async () => [],
        dbRun: async (q, p) => { if (/INSERT INTO contrato_eventos/.test(q)) eventos.push({ tenant: p[1], contrato: p[2], tipo: p[3], usuario: p[7], nota: p[8] }); return { changes: 1 }; },
    });
    Ouvintes.registrarOuvintes();
    const r = await Eventos.publicar(Provedor, 'pagamento.confirmado', { cobrancaId: 'cob_1', contratoId: 'CT-1', valor: 900, vencimento: '2026-12-10', forma: 'Pix', gateway: 'Asaas' });
    assert.equal(r.falhas.length, 0);
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0].tenant, 'tnt_x');
    assert.equal(eventos[0].contrato, 'CT-1');
    assert.equal(eventos[0].tipo, 'pagamento_recebido');
    assert.equal(eventos[0].usuario, 'Asaas');
    assert.match(eventos[0].nota, /^Cobrança de R\$\s900,00 \(venc\. 2026-12-10\) paga por Pix\.$/);
});

test('ouvinte de pagamento: sem contrato ou com contrato que nao existe, nao grava nada', async () => {
    const eventos = [];
    const dbRun = async (q) => { if (/INSERT INTO contrato_eventos/.test(q)) eventos.push(1); return { changes: 1 }; };
    Ouvintes.registrarOuvintes();
    // banco que acharia qualquer contrato: so o contratoId nulo segura a gravacao
    Provedor.definirBanco({ dbGet: async () => ({ tenant_id: 'tnt_x' }), dbAll: async () => [], dbRun });
    await Eventos.publicar(Provedor, 'pagamento.confirmado', { cobrancaId: 'c', contratoId: null, valor: 1, vencimento: '2026-12-10', forma: '', gateway: 'Asaas' });
    assert.equal(eventos.length, 0, 'sem contratoId nao grava');
    // banco sem o contrato
    Provedor.definirBanco({ dbGet: async () => null, dbAll: async () => [], dbRun });
    const r = await Eventos.publicar(Provedor, 'pagamento.confirmado', { cobrancaId: 'c', contratoId: 'CT-404', valor: 1, vencimento: '2026-12-10', forma: '', gateway: 'Asaas' });
    assert.equal(eventos.length, 0, 'contrato inexistente nao grava');
    assert.equal(r.falhas.length, 0, 'contrato inexistente e saida silenciosa, nao erro do ouvinte');
});

// ---------- o acoplamento direto saiu de quem publica ----------
test('quem publica nao conhece mais os dominios que escutam', () => {
    const ass = ler('services/contratos/assinatura.js');
    assert.ok(!/aoAtivarContrato\(/.test(ass), 'assinatura.js ainda chama aoAtivarContrato');
    assert.ok(!/routes\/contratos-esteira/.test(ass), 'um servico nao pode importar uma rota');
    assert.ok(!/avisarCrm'\)\.enfileirar\(db, \{ contrato, evento: 'assinado'/.test(ass), 'assinatura.js ainda avisa o CRM direto');
    assert.match(ass, /Eventos\.publicar\(db, 'contrato\.assinado'/);

    const est = ler('routes/contratos-esteira.js');
    assert.ok(!/aoAtivarContrato\(/.test(est), 'a rota ainda chama aoAtivarContrato');
    assert.ok(!/avisarCrm/.test(est), 'a rota ainda avisa o CRM direto');
    assert.match(est, /Eventos\.publicar\(db, 'contrato\.assinado', \{[^}]*origem: 'papel'/);
    assert.match(est, /module\.exports\.previsaoNoCaixa = previsaoNoCaixa;/, 'a ativacao legada de routes/contratos.js continua usando previsaoNoCaixa');

    const web = ler('services/pagamentos/asaasWebhook.js');
    assert.ok(!/registrarEvento/.test(web), 'o webhook ainda escreve no historico do contrato');
    assert.match(web, /Eventos\.publicar\(db, 'pagamento\.confirmado'/);
});

test('ouvintes: ordem do contrato.assinado e registro sem duplicar', () => {
    assert.deepEqual(Ouvintes.OUVINTES.filter((o) => o.evento === 'contrato.assinado').map((o) => o.id),
        ['financeiro.previsao_caixa', 'contratos.cobranca', 'contratos.visitas_agenda', 'crm.negocio_fechou', 'contratos.onboarding']);
    assert.deepEqual(Ouvintes.OUVINTES.filter((o) => o.evento === 'pagamento.confirmado').map((o) => o.id), ['contratos.pagamento_recebido']);
    assert.equal(Ouvintes.registrarOuvintes(), Ouvintes.OUVINTES.length);
    assert.equal(Ouvintes.registrarOuvintes(), 0);
    assert.deepEqual(Eventos.ouvintesDe('contrato.assinado').length, 5);
});
