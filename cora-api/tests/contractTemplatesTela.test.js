'use strict';
// Fase 5 (lote 18): a tela de Modelos de contrato fala com o servidor so pelo Http.
// Roda a propria tela (js/pages/admin__contract-templates.js) num navegador falso e confere cada chamada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..', '..');
const { lerTelaModelos } = require('./_telaModelos');
const SRC = lerTelaModelos();

function erroHttp(status, corpo, mensagem) {
    const e = new Error(mensagem || (corpo && corpo.error) || 'erro');
    e.name = 'ErroHttp'; e.status = status; e.corpo = corpo || null;
    return e;
}

// Abre a tela com um Http de mentira; "responder(metodo, url, corpo, opcoes)" devolve o JSON ou lanca ErroHttp.
async function abrir(responder, { sessao = { userId: 'u1', role: 'admin', name: 'Ana' }, confirmar = true } = {}) {
    const els = {};
    const el = (id) => els[id] || (els[id] = {
        id, value: '', checked: false, textContent: '', innerHTML: '', disabled: false, style: {}, dataset: {}, className: '',
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        addEventListener() {}, appendChild() {}, querySelectorAll: () => [],
    });
    const chamadas = []; const toasts = [];
    const sandbox = {
        Http: {
            requisitar() { throw new Error('use get/post/put/del'); },
            get(url, o) { return this._x('GET', url, null, o); },
            post(url, c, o) { return this._x('POST', url, c === undefined ? {} : c, o); },
            put(url, c, o) { return this._x('PUT', url, c === undefined ? {} : c, o); },
            del(url, o) { return this._x('DELETE', url, null, o); },
            _x(metodo, url, corpo, opcoes) { chamadas.push({ metodo, url, corpo, opcoes: opcoes || {} }); return Promise.resolve().then(() => responder(metodo, url, corpo, opcoes)); },
        },
        document: { getElementById: el, querySelectorAll: () => [], createElement: () => el('x'), addEventListener() {} },
        sessionStorage: { getItem: (k) => (k === 'rcrm_session' && sessao ? JSON.stringify(sessao) : null) },
        window: { location: { href: '' }, open: () => null },
        confirm: () => confirmar,
        alert() {},
        setTimeout: () => 0,
        console: { log() {}, warn() {}, error() {} },
    };
    sandbox.window.__cspScope = {};
    const ctx = vm.createContext(sandbox);
    vm.runInContext(SRC, ctx);
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    // le o que a tela mostrou no aviso (toast) sem depender do DOM
    const toast = el('toast');
    const lerToast = () => toast.textContent;
    return { ctx, els, chamadas, sandbox, lerToast, rodar: (cod) => vm.runInContext(cod, ctx) };
}

const MODELOS = [{ id: 't1', nome: 'Manutencao', slug: 'manutencao', categoria: 'geral', versao: 1 }];

test('modelos: ao abrir lista os modelos pelo Http (sem token na mao) e guarda o resultado', async () => {
    const t = await abrir((m, u) => (u === '/api/contract-templates' ? { success: true, data: MODELOS } : {}));
    assert.deepEqual(t.chamadas.map((c) => `${c.metodo} ${c.url}`), ['GET /api/contract-templates']);
    assert.equal(t.rodar('templates.length'), 1);
});

test('modelos: erro ao listar mostra o aviso com a mensagem do servidor e a lista fica vazia', async () => {
    const t = await abrir(() => { throw erroHttp(500, { error: 'Banco fora do ar' }); });
    assert.match(t.lerToast(), /Erro ao carregar templates: Banco fora do ar/);
    assert.equal(t.rodar('templates.length'), 0);
});

test('modelos: sem sessao de admin nao chama o servidor', async () => {
    const t = await abrir(() => ({ data: [] }), { sessao: { userId: 'u1', role: 'tecnico' } });
    assert.equal(t.chamadas.length, 0);
});

test('modelos: detectar variaveis manda o HTML por POST e mostra o resultado', async () => {
    const t = await abrir((m, u) => (u.endsWith('/extract-vars') ? { variables: ['cliente.nome', 'hoje'] } : { data: [] }));
    t.els['tpl-html'] = Object.assign(t.els['tpl-html'] || {}, { value: '<p>{{cliente.nome}}</p>' });
    t.sandbox.document.getElementById('tpl-html').value = '<p>{{cliente.nome}}</p>';
    await t.rodar('detectVars()');
    const c = t.chamadas.find((x) => x.url.endsWith('/extract-vars'));
    assert.equal(c.metodo, 'POST');
    assert.equal(JSON.stringify(c.corpo), JSON.stringify({ html: '<p>{{cliente.nome}}</p>' }));
    assert.match(t.sandbox.document.getElementById('varsList').innerHTML, /2 variáveis/);
});

test('modelos: salvar novo usa POST e salvar existente usa PUT com o id', async () => {
    const t = await abrir(() => ({ success: true, data: [] }));
    const campos = { 'tpl-nome': 'Novo', 'tpl-slug': 'novo', 'tpl-html': '<p>x</p>', 'tpl-categoria': 'geral', 'tpl-tipo': '', 'tpl-descricao': '', 'tpl-css': '' };
    Object.keys(campos).forEach((k) => { t.sandbox.document.getElementById(k).value = campos[k]; });
    await t.rodar('saveTemplate()');
    const post = t.chamadas.find((c) => c.metodo === 'POST');
    assert.equal(post.url, '/api/contract-templates');
    assert.equal(post.corpo.slug, 'novo');
    assert.match(t.lerToast(), /Template criado!/);
    t.rodar("currentEdit = 't9'");
    await t.rodar('saveTemplate()');
    const put = t.chamadas.find((c) => c.metodo === 'PUT');
    assert.equal(put.url, '/api/contract-templates/t9');
    assert.match(t.lerToast(), /Template atualizado!/);
});

test('modelos: salvar sem nome/slug/html nao chama o servidor', async () => {
    const t = await abrir(() => ({ data: [] }));
    const antes = t.chamadas.length;
    await t.rodar('saveTemplate()');
    assert.equal(t.chamadas.length, antes);
    assert.match(t.lerToast(), /Preencha nome, slug e HTML/);
});

test('modelos: erro ao salvar mostra a mensagem do servidor', async () => {
    const t = await abrir((m) => { if (m === 'POST') throw erroHttp(409, { error: 'Slug ja existe' }); return { data: [] }; });
    ['tpl-nome', 'tpl-slug', 'tpl-html'].forEach((k) => { t.sandbox.document.getElementById(k).value = 'x'; });
    await t.rodar('saveTemplate()');
    assert.match(t.lerToast(), /Erro: Slug ja existe/);
});

test('modelos: duplicar manda POST vazio e avisa o slug novo; desativar usa DELETE', async () => {
    const t = await abrir((m, u) => (u.endsWith('/duplicate') ? { template: { slug: 'copia-1' } } : { success: true, data: [] }));
    await t.rodar("duplicate('t1')");
    const dup = t.chamadas.find((c) => c.url.endsWith('/t1/duplicate'));
    assert.equal(dup.metodo, 'POST');
    assert.equal(JSON.stringify(dup.corpo), '{}');
    assert.match(t.lerToast(), /Duplicado: copia-1/);
    await t.rodar("remove('t1')");
    const del = t.chamadas.find((c) => c.metodo === 'DELETE');
    assert.equal(del.url, '/api/contract-templates/t1');
    assert.match(t.lerToast(), /Template desativado/);
});

test('modelos: sem confirmar nao duplica nem desativa', async () => {
    const t = await abrir(() => ({ data: [] }), { confirmar: false });
    const antes = t.chamadas.length;
    await t.rodar("duplicate('t1')");
    await t.rodar("remove('t1')");
    await t.rodar('seedDefaults()');
    assert.equal(t.chamadas.length, antes);
});

test('modelos: importar padroes usa POST e conta os criados', async () => {
    const t = await abrir((m, u) => (u.endsWith('/seed') ? { results: [{ status: 'criado' }, { status: 'existe' }, { status: 'criado' }] } : { data: [] }));
    await t.rodar('seedDefaults()');
    const c = t.chamadas.find((x) => x.url.endsWith('/seed'));
    assert.equal(c.metodo, 'POST');
    assert.equal(c.opcoes.tempoMs, 60000);
    assert.match(t.lerToast(), /2 templates criados/);
});

test('modelos: gerar contrato manda o corpo certo com 90 s e mostra o resultado', async () => {
    const t = await abrir((m, u) => (u.endsWith('/gerar') ? { success: true, id: 'g1', documento: { status: 'enviado' }, autentique: { short_url: 'https://a/x', id: 'd1' } } : { data: [] }));
    t.rodar("_gerarTemplateId = 't1'; _gerarSigners = [{ email: 'a@b.com', name: 'Ana' }, { email: '', name: '' }]");
    t.sandbox.document.getElementById('ger-cliente').value = 'c1';
    t.sandbox.document.getElementById('ger-contrato').value = 'k1';
    t.sandbox.document.getElementById('ger-enviar').checked = true;
    await t.rodar('submitGerar()');
    const c = t.chamadas.find((x) => x.url.endsWith('/gerar'));
    assert.equal(c.metodo, 'POST');
    assert.equal(c.opcoes.tempoMs, 90000);
    assert.equal(JSON.stringify(c.corpo), JSON.stringify({ template_id: 't1', cliente_id: 'c1', contrato_id: 'k1', enviar_autentique: true, signers: [{ email: 'a@b.com', name: 'Ana' }] }));
    assert.match(t.sandbox.document.getElementById('ger-result').innerHTML, /Contrato gerado: g1/);
    assert.match(t.lerToast(), /Contrato gerado com sucesso!/);
});

test('modelos: gerar sem cliente nao chama o servidor; erro do servidor volta como aviso e o botao reabilita', async () => {
    const t = await abrir((m, u) => { if (u.endsWith('/gerar')) throw erroHttp(502, { error: 'Autentique fora do ar' }); return { data: [] }; });
    t.rodar("_gerarTemplateId = 't1'");
    const antes = t.chamadas.length;
    await t.rodar('submitGerar()');
    assert.equal(t.chamadas.length, antes);
    assert.match(t.lerToast(), /Selecione um cliente/);
    t.sandbox.document.getElementById('ger-cliente').value = 'c1';
    await t.rodar('submitGerar()');
    assert.match(t.lerToast(), /Erro: Autentique fora do ar/);
    assert.equal(t.sandbox.document.getElementById('ger-btn-submit').disabled, false);
});

test('modelos: listas de clientes e contratos do modal de gerar usam GET com o limite', async () => {
    const t = await abrir((m, u) => (u.startsWith('/api/clientes') ? { data: [{ id: 'c1', nome: 'A' }] } : u.startsWith('/api/contratos') ? { data: [{ id: 'k1', titulo: 'T', valor_mensal: 10 }] } : { data: [] }));
    await t.rodar('Promise.all([loadGerarClientes(), loadGerarContratos()])');
    const urls = t.chamadas.map((c) => `${c.metodo} ${c.url}`);
    assert.ok(urls.includes('GET /api/clientes?limit=200'));
    assert.ok(urls.includes('GET /api/contratos?limit=100'));
    assert.match(t.sandbox.document.getElementById('ger-cliente').innerHTML, /value="c1"/);
});

test('modelos: contratos gerados e sincronizar status usam GET e mostram o erro do servidor', async () => {
    const t = await abrir((m, u) => {
        if (u.includes('/contratos-gerados/g1/status')) return { success: true, status: 'assinado' };
        if (u.includes('/contratos-gerados/g2/status')) throw erroHttp(404, { error: 'Documento nao encontrado' });
        if (u.includes('/contratos-gerados')) return { success: true, data: [] };
        return { data: [] };
    });
    await t.rodar('openGeradosModal()');
    assert.ok(t.chamadas.some((c) => c.metodo === 'GET' && c.url === '/api/contract-templates/contratos-gerados?limit=50'));
    assert.match(t.sandbox.document.getElementById('gerados-list').innerHTML, /Nenhum contrato gerado/);
    const listasAntes = t.chamadas.filter((c) => c.url.includes('/contratos-gerados?limit=50')).length;
    await t.rodar("syncStatus('g1')");
    assert.match(t.lerToast(), /Status sincronizado: assinado/);
    await new Promise((r) => setImmediate(r));
    assert.equal(t.chamadas.filter((c) => c.url.includes('/contratos-gerados?limit=50')).length, listasAntes + 1, 'depois de sincronizar a lista e recarregada');
    await t.rodar("syncStatus('g2')");
    assert.match(t.lerToast(), /Erro: Documento nao encontrado/);
});

test('modelos: pre-visualizar manda os dados de exemplo por POST e mostra o HTML; erro aparece na janela como texto', async () => {
    const janela = { document: { write() {}, close() {}, getElementById: () => janela.conteudo } , conteudo: { innerHTML: '', textContent: '' } };
    const t = await abrir((m, u) => (u.endsWith('/t1/render') ? { success: true, html: '<h1>Contrato</h1>' } : { success: true, data: MODELOS }));
    t.sandbox.window.open = () => janela;
    await t.rodar("openPreview('t1')");
    const c = t.chamadas.find((x) => x.url.endsWith('/t1/render'));
    assert.equal(c.metodo, 'POST');
    assert.equal(c.corpo.data.cliente.nome, 'Cliente Exemplo LTDA');
    assert.equal(janela.conteudo.innerHTML, '<h1>Contrato</h1>');
    const t2 = await abrir((m, u) => { if (u.endsWith('/t1/render')) throw erroHttp(400, { error: 'Variavel faltando' }); return { success: true, data: MODELOS }; });
    t2.sandbox.window.open = () => janela;
    await t2.rodar("openPreview('t1')");
    assert.equal(janela.conteudo.textContent, 'Erro: Variavel faltando');
    assert.equal(janela.conteudo.innerHTML, '<h1>Contrato</h1>', 'o erro nao passa mais pelo innerHTML');
    // a mensagem do servidor pode trazer HTML: vai como texto, nunca como marcacao
    const t3 = await abrir((m, u) => { if (u.endsWith('/t1/render')) throw erroHttp(400, { error: '<img src=x onerror=alert(1)>' }); return { success: true, data: MODELOS }; });
    t3.sandbox.window.open = () => janela;
    janela.conteudo.innerHTML = '';
    await t3.rodar("openPreview('t1')");
    assert.equal(janela.conteudo.innerHTML, '');
    assert.equal(janela.conteudo.textContent, 'Erro: <img src=x onerror=alert(1)>');
});

test('modelos: a janela de pre-visualizacao escapa o nome e a versao do modelo no titulo e no cabecalho', async () => {
    const escritos = [];
    const janela = { document: { write: (h) => escritos.push(h), close() {}, getElementById: () => ({ innerHTML: '', textContent: '' }) } };
    const MAL = [{ id: 't9', nome: '<img src=x onerror=alert(1)>Modelo', slug: 'm', categoria: 'geral', versao: '2<script>x</script>' }];
    const t = await abrir((m, u) => (u.endsWith('/t9/render') ? { success: true, html: '<p>ok</p>' } : { success: true, data: MAL }));
    t.sandbox.window.open = () => janela;
    await t.rodar("openPreview('t9')");
    assert.equal(escritos.length, 1);
    assert.ok(!/<img src=x/.test(escritos[0]), 'o nome do modelo foi escrito sem escapar');
    assert.ok(!/<script>x<\/script>/.test(escritos[0]), 'a versao do modelo foi escrita sem escapar');
    assert.match(escritos[0], /&lt;img src=x onerror=alert\(1\)&gt;Modelo/);
});

test('modelos: a tela nao chama fetch direto nem monta cabecalho de token, e a pagina carrega http.js antes dela', () => {
    assert.ok(!/\bfetch\(/.test(SRC), 'admin__contract-templates.js ainda chama fetch direto');
    assert.ok(!/authHeader|rcrm_token/.test(SRC), 'ficou resto do cabecalho de token manual');
    const html = fs.readFileSync(path.join(RAIZ, 'admin', 'contract-templates.html'), 'utf8');
    assert.ok(html.indexOf('js/api-auth.js') < html.indexOf('js/http.js') && html.indexOf('js/http.js') < html.indexOf('pages/admin__contract-templates.js'));
    assert.match(html, /pages\/admin__contract-templates\.js\?v=\d+/);
    assert.match(html, /js\/http\.js\?v=\d+/);
});
