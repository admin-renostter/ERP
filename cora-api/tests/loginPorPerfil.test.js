'use strict';
// Entrada por perfil: a pagina inicial (index.html) so escolhe o tipo de acesso, sem formulario.
// Admin e Tecnico tem pagina de login propria; Cliente vai para o login do Portal do Cliente.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..', '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8').replace(/\r\n/g, '\n');

const INDEX = ler('index.html');
const PAGINAS = { 'login-admin.html': 'admin', 'login-tecnico.html': 'tecnico', 'login-cliente.html': 'cliente' };
const LINKS = [['admin', 'login-admin.html'], ['tecnico', 'login-tecnico.html'], ['cliente', 'login-cliente.html']];

function linksDaEscolha(html) {
    return [...html.matchAll(/<a\s+class="portal-tab"\s+href="([^"]+)"\s+data-role="([^"]+)"/g)].map((m) => [m[2], m[1]]);
}

test('pagina inicial: so os tres links Admin, Tecnico e Cliente, sem formulario', () => {
    assert.deepEqual(linksDaEscolha(INDEX), LINKS);
    assert.doesNotMatch(INDEX, /<input\b/i, 'a pagina inicial nao tem campo de e-mail nem de senha');
    assert.doesNotMatch(INDEX, /<form\b/i);
    assert.doesNotMatch(INDEX, /id="btnLogin"|id="loginEmail"|id="loginPassword"|Esqueci minha senha/);
    assert.doesNotMatch(INDEX, /<button\b/i, 'os tipos de acesso sao links, nao botoes que so trocam de aba');
    assert.match(INDEX, /Admin[\s\S]*T[ée]cnico[\s\S]*Cliente/);
});

test('cada link de acesso aponta para uma pagina que existe', () => {
    for (const [, destino] of LINKS) {
        const alvo = destino.endsWith('/') ? destino + 'index.html' : destino;
        assert.ok(fs.existsSync(path.join(RAIZ, alvo)), `${destino} nao existe`);
    }
    assert.match(ler('js/pages/portal__index.js'), /login-cliente\.html/, 'o portal sem sessao volta para o login do /crm/');
});

for (const [arquivo, perfil] of Object.entries(PAGINAS)) {
    test(`${arquivo}: formulario de e-mail e senha, 2FA e volta para a escolha`, () => {
        const h = ler(arquivo);
        assert.match(h, new RegExp(`<body data-portal="${perfil}">`));
        assert.match(h, /<title>Renostter CRM — /);
        for (const id of ['loginEmail', 'loginPassword', 'btnLogin', 'loginError', 'twofaInput', 'btnVerify2FA', 'btnBack2FA', 'step1', 'step2']) {
            assert.equal((h.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `${arquivo}: id ${id} deve aparecer 1 vez`);
        }
        assert.match(h, /<a class="voltar-escolha" href="index\.html">/);
        assert.match(h, /href="forgot-password\.html"/);
        assert.doesNotMatch(h, /portal-tab/, 'sem as abas antigas');
    });
}

test('as tres paginas carregam o mesmo login.js e o auth.js com versao, sem script inline nem onclick (CSP)', () => {
    for (const arquivo of ['index.html', ...Object.keys(PAGINAS)]) {
        const h = ler(arquivo);
        assert.match(h, /<script src="js\/auth\.js\?v=\d+"><\/script>/, arquivo);
        assert.match(h, /<script src="js\/login\.js\?v=\d+"><\/script>/, arquivo);
        assert.doesNotMatch(h, /<script(?![^>]*\bsrc=)[^>]*>/i, `${arquivo}: script inline e bloqueado pela CSP`);
        assert.doesNotMatch(h, /\son(click|keydown|submit|load|input)\s*=/i, `${arquivo}: handler inline e bloqueado pela CSP`);
    }
});

test('auth.js: as paginas de login ficam na raiz do CRM (redirecionamento usa ./)', () => {
    const src = ler('js/auth.js');
    const corpo = src.match(/function rootPath\(\) \{[\s\S]*?\n\}/)[0];
    const rootPath = (arq) => vm.runInNewContext(`${corpo}; rootPath()`, { window: { location: { pathname: `/crm/${arq}` } } });
    for (const arq of ['index.html', 'login-admin.html', 'login-tecnico.html']) assert.equal(rootPath(arq), './', arq);
    assert.equal(rootPath('admin/dashboard.html'), '../');
    assert.equal(rootPath('tech/dashboard.html'), '../');
});

// ---- login.js rodando de verdade, com um documento de mentira ----
function carregarLoginJs({ elementos = {}, sessao = null } = {}) {
    const chamadas = { redirect: [], ouvintes: {} };
    const el = (id) => ({
        id, value: '', placeholder: 'seu@email.com', style: {}, innerHTML: '', classList: { add() {}, remove() {} },
        addEventListener(tipo) { (chamadas.ouvintes[id] = chamadas.ouvintes[id] || []).push(tipo); },
    });
    const document = {
        body: { dataset: {} },
        getElementById: (id) => (elementos[id] ? el(id) : null),
        querySelectorAll: () => [],
    };
    const ctx = {
        document, window: { location: { href: '' } },
        auth: { current: () => sessao, login: async () => { throw new Error('nao deve chamar'); } },
        redirectToDashboard: (role) => chamadas.redirect.push(role),
    };
    vm.runInNewContext(ler('js/login.js'), ctx);
    return chamadas;
}

test('login.js na pagina de escolha (sem campos) nao quebra e nao liga nada', () => {
    const c = carregarLoginJs({ elementos: {} });
    assert.deepEqual(c.redirect, []);
    assert.deepEqual(c.ouvintes, {});
});

test('login.js na pagina de login liga o botao Entrar e o Enter na senha', () => {
    const ids = ['loginEmail', 'loginPassword', 'btnLogin', 'loginError', 'twofaInput', 'btnVerify2FA', 'btnBack2FA', 'step1', 'step2'];
    const c = carregarLoginJs({ elementos: Object.fromEntries(ids.map((i) => [i, true])) });
    assert.deepEqual(c.ouvintes.btnLogin, ['click']);
    assert.deepEqual(c.ouvintes.loginPassword, ['keydown']);
    assert.deepEqual(c.ouvintes.btnVerify2FA, ['click']);
});

test('quem ja esta logado e levado ao painel do seu perfil, de qualquer uma das tres paginas', () => {
    for (const role of ['admin', 'tecnico', 'cliente']) {
        const c = carregarLoginJs({ elementos: {}, sessao: { accessToken: 'x', role } });
        assert.deepEqual(c.redirect, [role]);
    }
    assert.deepEqual(carregarLoginJs({ sessao: { role: 'admin' } }).redirect, [], 'sem accessToken nao conta como logado');
});

test('login.js nao tem mais as abas nem as dicas de e-mail de exemplo', () => {
    const src = ler('js/login.js');
    assert.doesNotMatch(src, /selectPortal|fillCreds|selectedRole|portal-tab/);
    assert.doesNotMatch(src, /admin@renostter\.com|tecnico@renostter\.com|joao@techcorp\.com/);
});

test('o CSS tem o estilo dos links de escolha e do voltar', () => {
    const css = ler('css/login.css');
    for (const seletor of ['a.portal-tab', '.portal-tabs-escolha .portal-tab', '.voltar-escolha']) assert.ok(css.includes(seletor), seletor);
});

test('testes de navegador (smoke do CI e fluxo financeiro): quem digita e-mail e senha esta numa pagina de login, nunca na inicial', () => {
    // Pega, para cada preenchimento de e-mail, a ultima navegacao anterior a ele.
    const verifica = (rel) => {
        const linhas = ler(rel).split('\n');
        let achou = 0;
        linhas.forEach((linha, i) => {
            if (!/fill\([^)]*(loginEmail|input\[type=email\])/.test(linha)) return;
            achou++;
            const antes = linhas.slice(0, i).reverse().find((l) => /\.goto\(/.test(l)) || '';
            assert.match(antes, /login-(admin|tecnico)\.html/, `${rel}:${i + 1} preenche o e-mail depois de: ${antes.trim()}`);
        });
        assert.ok(achou > 0, `${rel}: nenhum preenchimento de e-mail encontrado (o teste ficou cego)`);
    };
    verifica('tests-e2e/smoke/smoke.js');
    verifica('tests-e2e/financial-flow.spec.js');
});

test('Dockerfile: toda pagina HTML solta na raiz do repositorio e copiada para a imagem (senao da 404 em producao)', () => {
    const docker = ler('Dockerfile');
    const linhaCopia = docker.split('\n').find((l) => /^COPY .* index\.html /.test(l));
    assert.ok(linhaCopia, 'linha de COPY das paginas soltas nao encontrada');
    const copiados = linhaCopia.trim().split(/\s+/).filter((x) => /\.html$/.test(x));
    const naRaiz = fs.readdirSync(RAIZ).filter((n) => /\.html$/.test(n));
    assert.ok(naRaiz.includes('login-admin.html') && naRaiz.includes('login-tecnico.html'), 'as paginas novas existem na raiz');
    const faltando = naRaiz.filter((n) => !copiados.includes(n));
    assert.deepEqual(faltando, [], `paginas da raiz fora do Dockerfile: ${faltando.join(', ')}`);
    const sobrando = copiados.filter((n) => !naRaiz.includes(n));
    assert.deepEqual(sobrando, [], `Dockerfile copia pagina que nao existe: ${sobrando.join(', ')}`);
});

test('as paginas novas entram na verificacao de paginas publicas e nos testes de navegador', () => {
    assert.match(ler('tests-e2e/smoke/smoke.js'), /PUBLICAS = \[[^\]]*'login-admin\.html'[^\]]*'login-tecnico\.html'/);
    const fluxo = ler('tests-e2e/financial-flow.spec.js');
    assert.match(fluxo, /login-tecnico\.html/);
    assert.match(fluxo, /login-admin\.html/);
    assert.doesNotMatch(fluxo, /portal-tab/);
    assert.match(fs.readFileSync(path.join(RAIZ, 'tests/renostter.spec.js'), 'latin1'), /PAGINA_LOGIN = '\/login-admin\.html'/);
});
