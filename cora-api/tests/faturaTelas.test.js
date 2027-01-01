'use strict';
// Fatura do chamado — as telas e as ligações (sem banco): o técnico gera a proposta, o cliente aprova e escolhe como pagar no
// portal, o aviso de pagamento marca a fatura como paga. O cartão nunca passa pelo ERP.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..', '..');
const ler = (...p) => fs.readFileSync(path.join(raiz, ...p), 'utf8');
const lerApi = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('portal: a fatura tem janela própria, carrega o script e a lista fica acima das cobranças', () => {
    const html = ler('portal', 'index.html');
    assert.match(html, /id="faturaModal"[^>]*role="dialog"/);
    assert.match(html, /id="faturaCorpo"/);
    assert.match(html, /id="faturaRodape"/);
    assert.match(html, /<script src="\.\.\/js\/pages\/portal-faturas\.js/);
    assert.ok(html.indexOf('id="faturasChamado"') > html.indexOf('id="tab-bills"'), 'a lista de faturas fica dentro da aba de cobranças');
    assert.ok(html.indexOf('id="faturasChamado"') < html.indexOf('id="billsContent"'), 'e acima das cobranças');
    assert.ok(html.indexOf('portal-faturas.js') > html.indexOf('portal__index.js'), 'depois do script que define api()');
});

test('portal: a janela da fatura só fecha pelos botões e nunca pede número de cartão', () => {
    const js = ler('js', 'pages', 'portal-faturas.js');
    assert.equal(/\bon(click|change|input|submit)\s*=/i.test(js), false, 'sem atributos on*= (CSP)');
    assert.equal(/faturaModal['"]\)\.addEventListener\(['"]click/.test(js), false, 'clicar fora não fecha');
    assert.match(js, /data-pf="fechar"/);
    for (const proibido of ['cardNumber', 'cvv', 'numeroCartao', 'ccv', 'securityCode']) assert.equal(js.toLowerCase().includes(proibido.toLowerCase()), false, proibido + ' não pode existir no portal');
    assert.match(js, /página segura da operadora/);
    // só segue link https e abre em aba nova sem vazar a origem
    assert.ok(js.includes('^https:\\/\\/'), 'só links https');
    assert.match(js, /rel="noopener noreferrer"/);
});

test('portal: o cliente vê, aprova, recusa e escolhe a forma de pagamento (Pix, boleto, cartão com parcelas)', () => {
    const js = ler('js', 'pages', 'portal-faturas.js');
    for (const passo of ["api('/faturas')", "'/faturas/' + encodeURIComponent(atual.id) + '/' + caminho"]) assert.ok(js.includes(passo), passo);
    for (const acao of ['aprovar', 'recusar', 'pagar', 'trocar', 'copiar']) assert.ok(js.includes(`data-pf="${acao}"`) || js.includes(`'${acao}'`), acao);
    assert.match(js, /pixCopiaECola/);
    assert.match(js, /linhaDigitavel/);
    assert.match(js, /parcelas/);
    assert.match(js, /Ambiente de teste: este pagamento é simulado/);
});

test('técnico: o botão Gerar Proposta de Fatura agora existe e usa o servidor', () => {
    const html = ler('tech', 'tickets.html');
    assert.match(html, /data-on-click="gerarFaturaProposta\(\)"/);
    assert.ok(html.indexOf('fatura-chamado-ui.js') > 0, 'a tela carrega o script da fatura');
    assert.ok(html.indexOf('fatura-chamado-ui.js') < html.indexOf('pages/tech__tickets.js'), 'antes das telas do chamado');
    const js = ler('js', 'fatura-chamado-ui.js');
    assert.match(js, /^function gerarFaturaProposta\(\)/m);
    assert.match(js, /\/api\/fatura-chamado\/chamado\/.*previa/);
    assert.match(js, /Http\.post\('\/api\/fatura-chamado\/chamado\//);
    assert.equal(/\bon(click|change|input)\s*=/i.test(js), false, 'sem atributos on*= (CSP)');
    assert.equal(/ev\.target\s*===\s*m\)/.test(js), false, 'clicar fora não fecha');
    assert.match(js, /servidor recalcula/i);
});

test('servidor: rotas montadas, webhook avisa a fatura e a migração segue o padrão', () => {
    const server = lerApi('server.js');
    assert.match(server, /app\.use\('\/api\/fatura-chamado', require\('\.\/routes\/faturaChamado'\)\)/);
    const portal = lerApi('routes', 'portal.js');
    for (const rota of ["'/faturas'", "'/faturas/:id'", "'/faturas/:id/aprovar'", "'/faturas/:id/recusar'", "'/faturas/:id/pagar'"]) assert.ok(portal.includes(rota), rota);
    assert.equal((portal.match(/'\/faturas[^']*', portalAuthMiddleware/g) || []).length, 5, 'todas as rotas do cliente exigem o login do portal');
    const rotas = lerApi('routes', 'faturaChamado.js');
    assert.match(rotas, /router\.get\('\/operadoras', GESTAO/);
    assert.match(rotas, /router\.post\('\/chamado\/:id', EQUIPE/);
    assert.match(lerApi('services', 'pagamentos', 'asaasWebhook.js'), /marcarPagaPorCobranca/);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'db', 'migracoes', '005-fatura-aprovacao-pagamento.sql')));
    const { listar } = require('../db/migrar');
    assert.ok(listar().some((m) => m.versao === '005'));
});

test('admin: a tela de operadoras mostra Mercado Pago, PicPay e Payoneer com a configuração pronta', () => {
    const js = ler('js', 'pages', 'admin__gateway-config.js');
    for (const id of ["id: 'mercado_pago'", "id: 'picpay'", "id: 'payoneer'"]) assert.ok(js.includes(id), id);
    assert.match(js, /function mostrarOperadora\(/);
    assert.match(js, /def\('mostrarOperadora'/);
    assert.match(js, /\/api\/fatura-chamado\/operadoras/);
});
