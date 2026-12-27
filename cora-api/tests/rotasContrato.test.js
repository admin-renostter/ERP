'use strict';
// Fase 0.2 do plano de melhoria continua: trava a SUPERFICIE PUBLICA das rotas que mais
// mudam (login, chamados, contratos, estoque/colecoes, cobranca, portal, campo) antes de
// qualquer refatoracao. Dois contratos, ambos sem banco:
//   1. Inventario: nenhum endpoint some nem muda de caminho sem decisao explicita.
//      (endpoint novo e liberado; para atualizar o arquivo: ATUALIZAR_ROTAS=1 node --test ...)
//   2. Login: todo endpoint fora da lista de publicos responde 401 sem token, e a lista de
//      publicos so muda de proposito.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

stub('database', { dbGet: async () => null, dbRun: async () => ({}), dbAll: async () => [] });
stub('infra/tenantAwareDb', { dbGetTenant: async () => null, dbAllTenant: async () => [], dbRunTenant: async () => ({}) });

const FIXTURE = path.join(__dirname, 'fixtures', 'rotas-contrato.json');

// Roteadores montados em server.js: arquivo -> prefixo.
const ROTEADORES = [
    ['auth', '/api/auth'], ['auth-2fa', '/api/auth/2fa'], ['crm', '/api/crm'], ['campo', '/api/campo'],
    ['colecoes', '/api/colecoes'], ['contratos', '/api/contratos'], ['contratos-alteracoes', '/api/contratos'],
    ['contratos-cobranca', '/api/contratos'], ['contratos-visitas', '/api/contratos'],
    ['contratos-esteira', '/api/contratos'], ['contratos-config', '/api/contratos-config'], ['portal', '/api/portal'],
];
// Registradores "legado": recebem o app e as dependencias e declaram o caminho completo.
const LEGADOS = ['cobrancas', 'cora-compat', 'pmoc', 'chamados', 'leads', 'cotacoes', 'tecnico', 'avaliacoes'];

function listarRoteador(router, prefixo) {
    const out = [];
    for (const l of router.stack || []) {
        if (l.route) {
            const caminhos = Array.isArray(l.route.path) ? l.route.path : [l.route.path];
            for (const c of caminhos) {
                if (typeof c !== 'string') continue;
                for (const m of Object.keys(l.route.methods)) out.push(`${m.toUpperCase()} ${prefixo}${c === '/' ? '' : c}`);
            }
        }
    }
    return out;
}

function inventario() {
    const lista = [];
    for (const [arq, prefixo] of ROTEADORES) lista.push(...listarRoteador(load('routes/' + arq), prefixo));
    const deps = new Proxy({}, { get: (t, k) => (k === 'path' ? path : () => {}) });
    for (const nome of LEGADOS) {
        const app = { use() {}, all() {}, locals: {} };
        for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
            app[m] = (p) => { if (typeof p === 'string') lista.push(`${m.toUpperCase()} ${p}`); };
        }
        load('routes/legado/' + nome)(app, deps);
    }
    return [...new Set(lista)].sort();
}

const atual = inventario();

test('inventario de endpoints: nenhum sumiu nem mudou de caminho', () => {
    if (process.env.ATUALIZAR_ROTAS === '1') {
        fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
        fs.writeFileSync(FIXTURE, JSON.stringify(atual, null, 2) + '\n');
        return;
    }
    const travado = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
    const sumiram = travado.filter((e) => !atual.includes(e));
    assert.deepEqual(sumiram, [], 'Endpoint removido ou renomeado. Se foi de proposito, rode ATUALIZAR_ROTAS=1 e justifique no PR.');
});

test('o inventario cobre as areas que mais mudam', () => {
    for (const trecho of ['/api/auth/login', '/api/crm/', '/api/colecoes', '/api/contratos', '/api/cobrancas', '/api/portal/', '/api/campo/']) {
        assert.ok(atual.some((e) => e.includes(trecho)), 'sem endpoints de ' + trecho);
    }
    assert.ok(atual.length > 200, 'inventario pequeno demais: ' + atual.length);
});

// --- contrato de login -------------------------------------------------------------------
// Caminhos que NAO exigem token por desenho (espelham PUBLIC_PATHS e CUSTOM_AUTH_PATHS de
// middleware/authJWT.js). Se um endpoint novo ficar publico, este teste falha ate alguem
// adicionar a linha aqui, de proposito.
// O portal do cliente (/api/portal/*) tem login proprio e fica fora desta lista; ele e
// travado pelo inventario do teste 1.
const PUBLICOS_ESPERADOS = [
    'POST /api/auth/forgot-password', 'POST /api/auth/login', 'POST /api/auth/refresh',
    'POST /api/auth/set-password', 'POST /api/auth/signup',
    'POST /api/cobrancas/webhook', 'POST /api/cora/webhook/receber', 'POST /api/webhooks/cora',
];

function ehPublico(caminho) {
    const publicos = new Set(['/health', '/health/live', '/health/ready', '/api/auth/login', '/api/auth/refresh',
        '/api/auth/set-password', '/api/auth/forgot-password', '/api/auth/signup', '/crm', '/crm/']);
    const custom = ['/api/cobrancas/webhook', '/api/webhooks/cora', '/api/cora/webhook/receber', '/api/webhooks/autentique',
        '/api/webhooks/crm', '/api/webhooks/asaas', '/api/portal', '/api/verificar', '/api/avaliar',
        '/api/webhooks/whatsapp', '/api/rh/integracao'];
    const admin = caminho === '/api/portal/admin' || caminho.startsWith('/api/portal/admin/');
    return publicos.has(caminho) || (!admin && custom.some((p) => caminho === p || caminho.startsWith(p + '/')));
}

test('todo endpoint protegido responde 401 sem token (e o handler nunca roda)', async () => {
    process.env.AUTH_MODE = 'jwt';
    const express = require('express');
    const app = express();
    app.set('trust proxy', 1);
    app.use(load('middleware/authJWT').authMiddleware);
    app.use((req, res) => res.status(200).json({ alcancouOHandler: true }));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const base = 'http://127.0.0.1:' + srv.address().port;
    const falhas = [];
    let verificados = 0;
    try {
        for (const e of atual) {
            const [metodo, rota] = e.split(' ');
            const url = rota.replace(/:[A-Za-z0-9_]+\??/g, '1');
            if (/[()*+\\]/.test(url) || ehPublico(url)) continue;
            const r = await fetch(base + url, { method: metodo });
            verificados++;
            if (r.status !== 401) falhas.push(`${e} -> ${r.status}`);
        }
    } finally { await new Promise((r) => srv.close(r)); }
    assert.ok(verificados > 150, 'poucos endpoints verificados: ' + verificados);
    assert.deepEqual(falhas, [], 'Endpoint protegido acessivel sem login');
});

test('lista de endpoints publicos so muda de proposito', () => {
    const publicos = atual
        .filter((e) => !e.split(' ')[1].startsWith('/api/portal/'))
        .filter((e) => ehPublico(e.split(' ')[1].replace(/:[A-Za-z0-9_]+\??/g, '1')));
    assert.deepEqual(publicos, PUBLICOS_ESPERADOS,
        'A lista de endpoints sem JWT mudou. Se for de proposito, atualize PUBLICOS_ESPERADOS e justifique no PR.');
});
