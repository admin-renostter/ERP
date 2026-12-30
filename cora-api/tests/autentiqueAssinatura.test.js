'use strict';
// Divida tecnica: uma regra so para a assinatura dos webhooks da Autentique.
// Antes o webhook antigo comparava com JSON.stringify(req.body) e aceitava tudo sem segredo, ate em producao.
process.env.NODE_ENV = 'test';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SEGREDO = 'segredo-da-autentique';
const hmac = (corpo, chave = SEGREDO) => crypto.createHmac('sha256', chave).update(corpo).digest('hex');
const Assinatura = require('../services/autentiqueAssinatura');

const ENV_ORIGINAL = { seg: process.env.AUTENTIQUE_WEBHOOK_SECRET, node: process.env.NODE_ENV };
function comEnv({ segredo, node }, fn) {
    if (segredo === undefined) delete process.env.AUTENTIQUE_WEBHOOK_SECRET; else process.env.AUTENTIQUE_WEBHOOK_SECRET = segredo;
    process.env.NODE_ENV = node;
    return fn();
}
afterEach(() => {
    if (ENV_ORIGINAL.seg === undefined) delete process.env.AUTENTIQUE_WEBHOOK_SECRET; else process.env.AUTENTIQUE_WEBHOOK_SECRET = ENV_ORIGINAL.seg;
    process.env.NODE_ENV = ENV_ORIGINAL.node;
});

// ---------------------------------------------------------------- 1. a regra
test('com segredo: HMAC do corpo bruto passa, com ou sem o prefixo sha256=', () => {
    const raw = '{ "event" :  "signed",\n "document": {"id":"d1"} }';
    comEnv({ segredo: SEGREDO, node: 'production' }, () => {
        assert.deepEqual(Assinatura.verificar(raw, hmac(raw)), { ok: true });
        assert.equal(Assinatura.assinaturaValida(raw, 'sha256=' + hmac(raw)), true);
        assert.equal(Assinatura.assinaturaValida(raw, '  ' + hmac(raw).toUpperCase() + ' '), true, 'hex maiusculo e espacos nas pontas');
    });
});

test('com segredo: assinatura errada, ausente, nao-hex, curta ou de outro corpo falha com o motivo', () => {
    const raw = '{"a":1}';
    comEnv({ segredo: SEGREDO, node: 'production' }, () => {
        assert.deepEqual(Assinatura.verificar(raw, hmac(raw, 'outro')), { ok: false, erro: 'Assinatura inválida' });
        assert.deepEqual(Assinatura.verificar(raw, hmac('{"a":2}')), { ok: false, erro: 'Assinatura inválida' });
        assert.deepEqual(Assinatura.verificar(raw, ''), { ok: false, erro: 'Signature ausente' });
        assert.deepEqual(Assinatura.verificar(raw, undefined), { ok: false, erro: 'Signature ausente' });
        assert.deepEqual(Assinatura.verificar(raw, 'nao-e-hex'), { ok: false, erro: 'Assinatura inválida' });
        assert.deepEqual(Assinatura.verificar(raw, 'abcd'), { ok: false, erro: 'Tamanho inválido' });
        assert.equal(Assinatura.assinaturaValida(raw, hmac(raw).slice(0, -1)), false, 'hex truncado');
    });
});

test('sem segredo: producao recusa e fora de producao deixa passar (dev e testes)', () => {
    for (const segredo of [undefined, '']) {
        comEnv({ segredo, node: 'production' }, () => {
            assert.deepEqual(Assinatura.verificar('{}', ''), { ok: false, erro: 'AUTENTIQUE_WEBHOOK_SECRET não configurado' });
            assert.equal(Assinatura.temSegredo(), false);
        });
        for (const node of ['development', 'test']) {
            comEnv({ segredo, node }, () => assert.deepEqual(Assinatura.verificar('{}', ''), { ok: true, dev: true }));
        }
    }
});

test('o segredo e lido a cada chamada (trocar a variavel vale sem reiniciar)', () => {
    const raw = '{"x":1}';
    comEnv({ segredo: 'primeiro', node: 'production' }, () => assert.equal(Assinatura.assinaturaValida(raw, hmac(raw, 'primeiro')), true));
    comEnv({ segredo: 'segundo', node: 'production' }, () => {
        assert.equal(Assinatura.assinaturaValida(raw, hmac(raw, 'primeiro')), false);
        assert.equal(Assinatura.assinaturaValida(raw, hmac(raw, 'segundo')), true);
        assert.equal(Assinatura.temSegredo(), true);
    });
});

test('cabecalho(): aceita x-autentique-signature e x-signature; corpoBruto(): bruto primeiro, JSON reserializado como reserva', () => {
    assert.equal(Assinatura.cabecalho({ headers: { 'x-autentique-signature': 'a', 'x-signature': 'b' } }), 'a');
    assert.equal(Assinatura.cabecalho({ headers: { 'x-signature': 'b' } }), 'b');
    assert.equal(Assinatura.cabecalho({ headers: {} }), '');
    assert.equal(Assinatura.cabecalho(undefined), '');
    assert.equal(Assinatura.corpoBruto({ rawBody: '{ "a" : 1 }', body: { a: 1 } }), '{ "a" : 1 }');
    assert.equal(Assinatura.corpoBruto({ rawBody: '', body: { a: 1 } }), '', 'corpo vazio recebido continua sendo o bruto');
    assert.equal(Assinatura.corpoBruto({ body: { a: 1 } }), '{"a":1}');
    assert.equal(Assinatura.corpoBruto({}), '{}');
});

// ---------------------------------------------------------------- 2. as quatro rotas usam a regra unica
const src = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('nenhuma rota refaz o HMAC: todas passam por services/autentiqueAssinatura', () => {
    for (const rel of ['routes/rh-autentique-webhook.js', 'routes/autentique-webhook.js', 'routes/webhooks-signature.js']) {
        const s = src(rel);
        assert.ok(/require\(\s*['"]\.\.\/services\/autentiqueAssinatura['"]\s*\)/.test(s), `${rel} nao usa o servico`);
        assert.ok(!/createHmac|timingSafeEqual/.test(s), `${rel} ainda calcula o HMAC`);
        assert.ok(!/AUTENTIQUE_WEBHOOK_SECRET'\)/.test(s), `${rel} ainda le o segredo direto`);
    }
    // o roteador de contratos de clientes reaproveita a funcao do RH, que e a do servico
    assert.ok(/Rh\._assinaturaValida\(/.test(src('routes/contratos-autentique-webhook.js')));
    assert.equal(require('../routes/rh-autentique-webhook')._assinaturaValida, Assinatura.assinaturaValida);
});

// ---------------------------------------------------------------- 3. webhook antigo, de ponta a ponta
const express = require('express');
async function subirAntigo() {
    const app = express();
    app.use('/wh', require('../routes/autentique-webhook'));
    const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    return { base: 'http://127.0.0.1:' + srv.address().port, fechar: () => new Promise((r) => srv.close(r)) };
}
async function enviar(base, corpoTexto, assinatura) {
    const headers = { 'Content-Type': 'application/json' };
    if (assinatura !== undefined) headers['x-autentique-signature'] = assinatura;
    const r = await fetch(base + '/wh', { method: 'POST', headers, body: corpoTexto });
    return { status: r.status, body: await r.json() };
}
const calar = async (fn) => {
    const aviso = console.warn; const log = console.log;
    console.warn = () => {}; console.log = () => {};
    try { return await fn(); } finally { console.warn = aviso; console.log = log; }
};
// corpo sem document.id: se a assinatura passar, a rota responde sem tocar no banco
const CORPO = '{  "event":  "document_signed",\n  "note": "espacos e quebra de linha que o JSON.stringify nao reproduz" }';

test('webhook antigo: assinatura valida sobre o corpo bruto passa (mesmo com formatacao que o JSON.stringify nao reproduz)', async () => {
    const s = await subirAntigo();
    try {
        await comEnv({ segredo: SEGREDO, node: 'production' }, async () => {
            const r = await calar(() => enviar(s.base, CORPO, 'sha256=' + hmac(CORPO)));
            assert.equal(r.status, 200);
            assert.deepEqual(r.body, { success: true, message: 'no document id' });
        });
    } finally { await s.fechar(); }
});

test('webhook antigo: assinatura errada ou ausente volta 401 quando ha segredo', async () => {
    const s = await subirAntigo();
    try {
        await comEnv({ segredo: SEGREDO, node: 'production' }, async () => {
            for (const assinatura of [hmac(CORPO, 'outro'), undefined, 'lixo']) {
                const r = await calar(() => enviar(s.base, CORPO, assinatura));
                assert.equal(r.status, 401, String(assinatura));
                assert.equal(r.body.success, false);
            }
        });
    } finally { await s.fechar(); }
});

test('webhook antigo: sem segredo, producao recusa (antes aceitava qualquer chamada) e dev segue aceitando', async () => {
    const s = await subirAntigo();
    try {
        await comEnv({ segredo: undefined, node: 'production' }, async () => {
            const r = await calar(() => enviar(s.base, CORPO));
            assert.equal(r.status, 401);
        });
        await comEnv({ segredo: undefined, node: 'test' }, async () => {
            const r = await calar(() => enviar(s.base, CORPO));
            assert.equal(r.status, 200);
        });
    } finally { await s.fechar(); }
});

test('webhook antigo: o /health diz se ha segredo configurado', async () => {
    const s = await subirAntigo();
    try {
        const ler = async () => (await (await fetch(s.base + '/wh/health')).json()).mode;
        await comEnv({ segredo: SEGREDO, node: 'test' }, async () => assert.equal(await ler(), 'live'));
        await comEnv({ segredo: undefined, node: 'test' }, async () => assert.match(await ler(), /^dev/));
    } finally { await s.fechar(); }
});
