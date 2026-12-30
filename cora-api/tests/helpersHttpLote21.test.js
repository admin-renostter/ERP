'use strict';
// Fase 5 (lote 21): js/api.js (consultas de CNPJ/CPF/CEP), js/utils.js (menu de RH e relatorio PMOC) e js/push-tecnico.js
// falam com a API so pelo Http. Sem rede e sem navegador: o Http e o de verdade; so o fetch, o DOM e a sessao sao falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Http = require('../../js/http.js');

const RAIZ = path.join(__dirname, '..', '..');
const fetchOriginal = globalThis.fetch;
const authOriginal = globalThis.auth;
const aoExpirarOriginal = Http.aoExpirar;
const TOKEN = { authHeader: () => ({ Authorization: 'Bearer tk' }) };
let expirou = 0;
test.beforeEach(() => { globalThis.auth = TOKEN; expirou = 0; Http.aoExpirar = () => { expirou++; }; if (Http._reiniciar) Http._reiniciar(); });
test.afterEach(() => { globalThis.fetch = fetchOriginal; globalThis.auth = authOriginal; Http.aoExpirar = aoExpirarOriginal; });

const resp = (status, corpo) => ({
    ok: status >= 200 && status < 300, status,
    text: async () => (corpo === undefined ? '' : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo))),
    blob: async () => 'BLOB', headers: { get: () => null },
});
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
// objetos criados dentro do vm tem outro prototipo: compara pelo conteudo
const plano = (x) => JSON.parse(JSON.stringify(x));

function carregar(rel, extra = {}, depois = '') {
    const sandbox = {
        console, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {}, URL, atob,
        auth: { authHeader: TOKEN.authHeader, current: () => ({ userId: 'u1', name: 'Ana', role: 'admin' }) },
        ...extra,
    };
    if (!('Http' in extra)) sandbox.Http = Http;
    else if (extra.Http === undefined) delete sandbox.Http;
    sandbox.window = sandbox.window || sandbox;
    sandbox.window.location = sandbox.window.location || { origin: 'https://erp.test', hostname: 'erp.test', pathname: '/crm/admin/clients.html' };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(RAIZ, rel), 'utf8') + '\n' + depois, sandbox);
    return sandbox;
}
const silencio = (fn) => async () => { const c = [console.error, console.warn]; console.error = () => {}; console.warn = () => {}; try { await fn(); } finally { [console.error, console.warn] = c; } };

// ───────────────────────── js/api.js ─────────────────────────
const memoria = () => ({ _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } });
const apiLoad = (extra = {}) => carregar('js/api.js', { localStorage: memoria(), ...extra }, 'this.api = api;').api;

test('api.consultar: CNPJ vai pelo Http com o token, devolve ok e guarda no cache do navegador', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200, { success: true, data: { razaoSocial: 'ACME' }, cache: false }); };
    const api = apiLoad();
    const r = await api.consultar('cnpj', '12.345.678/0001-90');
    assert.deepEqual(plano(r), { ok: true, data: { razaoSocial: 'ACME' }, cache: false, status: 200 });
    assert.equal(chamadas[0].url, '/api/consulta/cnpj/12345678000190');
    assert.equal(chamadas[0].op.method, 'GET');
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(chamadas[0].op.headers.Accept, 'application/json');
    const r2 = await api.consultar('cnpj', '12345678000190');
    assert.equal(chamadas.length, 1);
    assert.deepEqual(plano(r2), { ok: true, data: { razaoSocial: 'ACME' }, cache: true, status: 200 });
});

test('api.consultar: CPF pede o consentimento na URL e nunca fica guardado', async () => {
    const urls = [];
    globalThis.fetch = async (url) => { urls.push(url); return resp(200, { success: true, data: { nome: 'Fulano' } }); };
    const api = apiLoad();
    await api.consultar('cpf', '123.456.789-09', { consentimento: true });
    await api.consultar('cpf', '12345678909', { consentimento: false });
    await api.consultar('cpf', '12345678909');
    assert.deepEqual(urls, [
        '/api/consulta/cpf/12345678909?consentimento=1',
        '/api/consulta/cpf/12345678909?consentimento=0',
        '/api/consulta/cpf/12345678909?consentimento=0',
    ]);
});

test('api.consultar: erro do servidor volta como { ok:false, status, code, error } sem lancar', async () => {
    const casos = [
        [404, { success: false, code: 'NAO_ENCONTRADO', error: 'CNPJ não encontrado' }, 'NAO_ENCONTRADO', 'CNPJ não encontrado'],
        [401, undefined, 'SESSAO', 'Sua sessão expirou. Entre de novo.'],
        [403, undefined, 'SEM_PERMISSAO', 'Seu usuário não tem permissão para esta consulta.'],
        [500, undefined, 'ERRO', 'Erro 500 na consulta.'],
        [502, '<html>Bad Gateway</html>', 'ERRO', 'Erro 502 na consulta.'],
        [429, { success: false, error: 'Muitas consultas' }, 'ERRO', 'Muitas consultas'],
        [401, { success: false, code: 'TOKEN_INVALIDO', error: 'Token inválido' }, 'TOKEN_INVALIDO', 'Token inválido'],
    ];
    for (const [status, corpo, code, error] of casos) {
        globalThis.fetch = async () => resp(status, corpo);
        const r = await apiLoad().consultar('cnpj', '12345678000190');
        assert.deepEqual(plano(r), { ok: false, status, code, error }, `HTTP ${status}`);
    }
});

test('api.consultar: sessao vencida nao leva ao login (a tela decide e o formulario nao se perde)', async () => {
    globalThis.fetch = async () => resp(401, { success: false });
    const r = await apiLoad().consultar('cnpj', '12345678000190');
    assert.equal(r.code, 'SESSAO');
    assert.equal(expirou, 0);
});

test('api.consultar: 200 com success false ou sem success vira erro com o status 200', async () => {
    globalThis.fetch = async () => resp(200, { success: false, code: 'CPF_INVALIDO', error: 'CPF inválido' });
    assert.deepEqual(plano(await apiLoad().consultar('cpf', '1', { consentimento: true })), { ok: false, status: 200, code: 'CPF_INVALIDO', error: 'CPF inválido' });
    globalThis.fetch = async () => resp(200, {});
    assert.deepEqual(plano(await apiLoad().consultar('cnpj', '12345678000190')), { ok: false, status: 200, code: 'ERRO', error: 'Erro 200 na consulta.' });
    globalThis.fetch = async () => resp(200);
    assert.deepEqual(plano(await apiLoad().consultar('cnpj', '12345678000190')), { ok: false, status: 200, code: 'ERRO', error: 'Erro 200 na consulta.' });
});

test('api.consultar: falha de rede, tempo esgotado ou sem Http viram erro com status 0', async () => {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    assert.deepEqual(plano(await apiLoad().consultar('cep', '01001000')), { ok: false, status: 0, code: 'FALHA_REDE', error: 'Sem conexão com o servidor.' });
    globalThis.fetch = async () => { const e = new Error('abortado'); e.name = 'AbortError'; throw e; };
    assert.deepEqual(plano(await apiLoad().consultar('cep', '01001000')), { ok: false, status: 0, code: 'TEMPO_ESGOTADO', error: 'A consulta demorou demais. Tente de novo.' });
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, { success: true, data: {} }); };
    assert.deepEqual(plano(await apiLoad({ Http: undefined }).consultar('cep', '01001000')), { ok: false, status: 0, code: 'FALHA_REDE', error: 'Sem conexão com o servidor.' });
    assert.equal(n, 0);
});

test('api.consultar: o tempo limite e o do helper (15 s), nao o padrao do Http', async () => {
    globalThis.fetch = async () => resp(200, { success: true, data: {} });
    const original = globalThis.setTimeout; const atrasos = [];
    globalThis.setTimeout = (fn, ms, ...a) => { atrasos.push(ms); return original(fn, ms, ...a); };
    try { await apiLoad().consultar('cep', '01001000'); } finally { globalThis.setTimeout = original; }
    assert.ok(atrasos.includes(15000), `atrasos: ${atrasos}`);
    assert.ok(!atrasos.includes(Http.TEMPO_PADRAO_MS));
});

test('api.getCEP e getCNPJ: mantem o formato antigo e devolvem null quando a consulta falha', silencio(async () => {
    globalThis.fetch = async () => resp(200, { success: true, data: { cep: '01001-000', logradouro: 'Praça da Sé', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP' } });
    assert.deepEqual(plano(await apiLoad().getCEP('01001000')), { cep: '01001-000', street: 'Praça da Sé', neighborhood: 'Sé', city: 'São Paulo', state: 'SP' });
    globalThis.fetch = async () => resp(200, { success: true, data: { cnpj: '1', razaoSocial: 'ACME', fantasia: 'Acme', situacao: 'ATIVA', telefone: '(11) 9999-0000', cidade: 'SP', uf: 'SP' } });
    const c = await apiLoad().getCNPJ('12345678000190');
    assert.equal(c.razao_social, 'ACME');
    assert.equal(c.ddd_telefone_1, '1199990000');
    globalThis.fetch = async () => resp(404, { success: false, error: 'não achei' });
    assert.equal(await apiLoad().getCEP('00000000'), null);
    assert.equal(await apiLoad().getCNPJ('00000000000000'), null);
}));

// ───────────────────────── js/utils.js: menu de RH ─────────────────────────
function paginaRh() {
    const nav = { filhos: [], appendChild(e) { this.filhos.push(e); } };
    const doc = {
        addEventListener: () => {}, getElementById: () => null,
        querySelector: (s) => (s === '.sidebar-nav' ? nav : null),
        createElement: () => ({ classList: { add() {} }, style: {} }),
    };
    return { nav, doc };
}
const utilsLoad = (extra = {}) => carregar('js/utils.js', extra);

test('utils.injetarLinkRh: quem nao e de RH so ve o menu se tiver vagas, e a sondagem vai pelo Http com o token', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200, { success: true, data: [{ id: 'v1' }] }); };
    const { nav, doc } = paginaRh();
    utilsLoad({ document: doc }).injetarLinkRh({ role: 'tecnico' });
    await tick();
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].url, '/api/rh/vagas?minhas=1');
    assert.equal(chamadas[0].op.method, 'GET');
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(nav.filhos.length, 2);
});

test('utils.injetarLinkRh: admin, superadmin e rh veem o menu sem sondar a API', async () => {
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, { success: true, data: [] }); };
    for (const role of ['admin', 'superadmin', 'rh']) {
        const { nav, doc } = paginaRh();
        utilsLoad({ document: doc }).injetarLinkRh({ role });
        await tick(2);
        assert.equal(nav.filhos.length, 4, role);
    }
    assert.equal(n, 0);
});

test('utils.injetarLinkRh: sem vagas, erro, sessao vencida, rede fora ou sem Http o menu nao aparece e nada lanca', async () => {
    const casos = [
        async () => resp(200, { success: true, data: [] }),
        async () => resp(200, { success: true, data: 'x' }),
        async () => resp(200, { success: true }),
        async () => resp(500, { success: false, error: 'x' }),
        async () => resp(401, { success: false }),
        async () => { throw new Error('rede'); },
    ];
    for (const caso of casos) {
        globalThis.fetch = caso;
        const { nav, doc } = paginaRh();
        utilsLoad({ document: doc }).injetarLinkRh({ role: 'tecnico' });
        await tick();
        assert.equal(nav.filhos.length, 0);
    }
    assert.equal(expirou, 0, 'a sondagem silenciosa nao leva ao login');
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, { success: true, data: [{ id: 'v1' }] }); };
    const { nav, doc } = paginaRh();
    utilsLoad({ document: doc, Http: undefined }).injetarLinkRh({ role: 'tecnico' });
    await tick();
    assert.equal(n, 0);
    assert.equal(nav.filhos.length, 0);
});

// ───────────────────────── js/utils.js: relatorio PMOC ─────────────────────────
const relatorio = (extra = {}) => ({
    cliente: 'Alfa Ltda', responsavelTecnico: 'Eng. Beto', crea: '12345',
    equipamentos: [{ equipamento: { marca: 'LG', modelo: 'Dual', local_instalacao: 'Sala 1', potencia_btu: 12000 }, manutencoes: [{ resultado: 'NOK', tipo_manutencao: 'Preventiva', ultima_data: '2026-11-01' }] }],
    ...extra,
});
function paginaPmoc() {
    const dom = { toasts: [], html: '', aberta: 0, fechou: 0 };
    const win = { document: { write: (h) => { dom.html += h; }, close: () => { dom.fechou++; }, getElementById: () => null }, print() {} };
    const sb = utilsLoad({ document: { addEventListener: () => {} }, window: { open: () => { dom.aberta++; return win; }, location: { pathname: '/crm/admin/dashboard.html' } } });
    sb.toast = (t, m, tipo) => dom.toasts.push({ t, m, tipo });
    dom.sb = sb;
    return dom;
}

test('utils.baixarRelatorioPmoc: busca pelo Http com o token, abre o relatorio e devolve o botao ao normal', silencio(async () => {
    const chamadas = []; const btn = { disabled: false, textContent: 'x' }; let durante = null;
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); durante = { disabled: btn.disabled, texto: btn.textContent }; return resp(200, { success: true, data: relatorio() }); };
    const dom = paginaPmoc();
    await dom.sb.baixarRelatorioPmoc('ct_9', btn);
    assert.equal(chamadas[0].url, '/api/pmoc/relatorio/ct_9');
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.deepEqual(durante, { disabled: true, texto: '⏳ Gerando…' });
    assert.equal(dom.aberta, 1);
    assert.match(dom.html, /Alfa Ltda/);
    assert.match(dom.html, /Eng\. Beto/);
    assert.match(dom.html, /Com ressalvas/);
    assert.equal(dom.fechou, 1);
    assert.deepEqual(plano(dom.toasts), [{ t: 'Pronto!', m: 'Relatório aberto em nova janela. Use Ctrl+P para salvar como PDF.', tipo: 'success' }]);
    assert.deepEqual(btn, { disabled: false, textContent: '📥 Baixar Relatório PMOC' });
}));

test('utils.baixarRelatorioPmoc: cliente sem equipamentos mostra o aviso', silencio(async () => {
    globalThis.fetch = async () => resp(200, { success: true, data: relatorio({ equipamentos: [] }) });
    const dom = paginaPmoc();
    await dom.sb.baixarRelatorioPmoc('ct_9', { disabled: false, textContent: '' });
    assert.match(dom.html, /Nenhum equipamento com PMOC obrigatório/);
}));

test('utils.baixarRelatorioPmoc: erro do servidor, rede fora ou resposta sem success avisam e nao abrem janela', silencio(async () => {
    const casos = [
        [async () => resp(404, { success: false, error: 'Contrato sem PMOC' }), 'Contrato sem PMOC'],
        [async () => resp(200, { success: false, error: 'PMOC desativado' }), 'PMOC desativado'],
        [async () => resp(200, {}), 'Erro desconhecido'],
        [async () => resp(200), 'Erro desconhecido'],
        [async () => { throw new TypeError('Failed to fetch'); }, 'Sem conexão com o servidor.'],
    ];
    for (const [caso, mensagem] of casos) {
        globalThis.fetch = caso;
        const btn = { disabled: false, textContent: '' };
        const dom = paginaPmoc();
        await dom.sb.baixarRelatorioPmoc('ct_9', btn);
        assert.deepEqual(plano(dom.toasts), [{ t: 'Erro', m: mensagem, tipo: 'error' }], mensagem);
        assert.equal(dom.aberta, 0);
        assert.deepEqual(btn, { disabled: false, textContent: '📥 Baixar Relatório PMOC' });
    }
}));

// ───────────────────────── js/push-tecnico.js ─────────────────────────
function paginaPush({ semHttp = false, permissao = 'default', assinatura = null } = {}) {
    const dom = { inseridos: [], clique: null, assinaturas: [], cancelados: 0 };
    const msg = { textContent: '', style: {} };
    const botao = { textContent: '', dataset: {}, disabled: false, addEventListener: (ev, fn) => { dom.clique = fn; } };
    const cartao = { style: {}, querySelector: (s) => (s === '#avisosPushMsg' ? msg : botao) };
    const sub = assinatura && {
        endpoint: 'https://push.test/abc', toJSON: () => ({ endpoint: 'https://push.test/abc', keys: { p256dh: 'a', auth: 'b' } }),
        unsubscribe: async () => { dom.cancelados++; return true; },
    };
    const registro = {
        pushManager: { getSubscription: async () => sub || null, subscribe: async (op) => { dom.assinaturas.push(op); return sub || { endpoint: 'https://push.test/novo', toJSON: () => ({ endpoint: 'https://push.test/novo' }) }; } },
    };
    const corpo = { firstChild: null, insertBefore: (el) => dom.inseridos.push(el) };
    Object.assign(dom, { msg, botao, cartao });
    dom.sb = carregar('js/push-tecnico.js', {
        navigator: { serviceWorker: { ready: Promise.resolve(registro) } },
        PushManager: {}, Notification: { permission: permissao, requestPermission: async () => 'granted' },
        document: { querySelector: () => corpo, getElementById: () => null, createElement: () => cartao },
        ...(semHttp ? { Http: undefined } : {}),
    });
    return dom;
}
const chaveAtiva = { success: true, data: { ativo: true, chave: 'AQAB' } };
const rotaPush = (rotas) => async (url, op) => {
    const r = rotas[`${op.method} ${url}`];
    if (!r) return resp(404, { success: false, error: 'rota ' + url });
    return typeof r === 'function' ? r(op) : r;
};

test('push-tecnico: pergunta a chave pelo Http com o token e, com push ativo, mostra o cartao', async () => {
    const chamadas = [];
    globalThis.fetch = async (url, op) => { chamadas.push({ url, op }); return resp(200, chaveAtiva); };
    const dom = paginaPush();
    await tick();
    assert.equal(chamadas[0].url, '/api/push/chave');
    assert.equal(chamadas[0].op.method, 'GET');
    assert.equal(chamadas[0].op.headers.Authorization, 'Bearer tk');
    assert.equal(chamadas[0].op.body, undefined);
    assert.equal(dom.inseridos.length, 1);
    assert.equal(dom.botao.textContent, 'Ativar avisos');
});

test('push-tecnico: servidor sem push, sem login, rede fora ou sem Http: o cartao nao aparece e nada lanca', async () => {
    const casos = [
        async () => resp(200, { success: true, data: { ativo: false } }),
        async () => resp(200, { success: true, data: { ativo: true } }),
        async () => resp(200, { success: true }),
        async () => resp(401, { success: false, error: 'Sem sessão' }),
        async () => { throw new Error('rede'); },
    ];
    for (const caso of casos) {
        globalThis.fetch = caso;
        const dom = paginaPush();
        await tick();
        assert.equal(dom.inseridos.length, 0);
    }
    let n = 0;
    globalThis.fetch = async () => { n++; return resp(200, chaveAtiva); };
    const dom = paginaPush({ semHttp: true });
    await tick();
    assert.equal(n, 0);
    assert.equal(dom.inseridos.length, 0);
});

test('push-tecnico: ativar assina o aparelho e manda a inscricao (com corpo) e o teste (sem corpo)', async () => {
    const chamadas = [];
    globalThis.fetch = rotaPush({
        'GET /api/push/chave': resp(200, chaveAtiva),
        'POST /api/push/inscrever': (op) => { chamadas.push(['inscrever', op]); return resp(200, { success: true }); },
        'POST /api/push/teste': (op) => { chamadas.push(['teste', op]); return resp(200, { success: true }); },
    });
    const dom = paginaPush();
    await tick();
    dom.clique();
    await tick(12);
    assert.deepEqual(chamadas.map((c) => c[0]), ['inscrever', 'teste']);
    assert.equal(chamadas[0][1].headers.Authorization, 'Bearer tk');
    assert.equal(chamadas[0][1].headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(chamadas[0][1].body), { inscricao: { endpoint: 'https://push.test/novo' } });
    assert.equal(chamadas[1][1].body, undefined);
    assert.equal(dom.assinaturas.length, 1);
    assert.equal(dom.assinaturas[0].userVisibleOnly, true);
    assert.equal(dom.assinaturas[0].applicationServerKey.length, 3);
});

test('push-tecnico: erro do servidor ao ativar aparece no cartao, com a mensagem do servidor ou a padrao', async () => {
    globalThis.fetch = rotaPush({ 'GET /api/push/chave': resp(200, chaveAtiva), 'POST /api/push/inscrever': resp(500, { success: false, error: 'Push desativado no servidor' }) });
    let dom = paginaPush();
    await tick();
    dom.clique();
    await tick(12);
    assert.equal(dom.msg.textContent, 'Push desativado no servidor');
    assert.equal(dom.msg.style.color, 'var(--danger, #DA3633)');

    globalThis.fetch = rotaPush({ 'GET /api/push/chave': resp(200, chaveAtiva), 'POST /api/push/inscrever': resp(502) });
    dom = paginaPush();
    await tick();
    dom.clique();
    await tick(12);
    assert.equal(dom.msg.textContent, 'Falha ao falar com o servidor.');
});

test('push-tecnico: desativar cancela a assinatura do aparelho e avisa o servidor com o endpoint', async () => {
    const chamadas = [];
    globalThis.fetch = rotaPush({
        'GET /api/push/chave': resp(200, chaveAtiva),
        'POST /api/push/cancelar': (op) => { chamadas.push(op); return resp(200, { success: true }); },
    });
    const dom = paginaPush({ assinatura: true });
    await tick();
    assert.equal(dom.botao.dataset.ativo, '1');
    assert.equal(dom.botao.textContent, 'Desativar neste aparelho');
    dom.clique();
    await tick(12);
    assert.equal(dom.cancelados, 1);
    assert.equal(chamadas.length, 1);
    assert.deepEqual(JSON.parse(chamadas[0].body), { endpoint: 'https://push.test/abc' });
    assert.equal(chamadas[0].headers.Authorization, 'Bearer tk');
});
