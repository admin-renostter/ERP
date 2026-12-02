// Configurações do sistema na tela: valida, criptografa segredos, vale na hora e volta ao .env.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Config;
const SUPER = { role: 'superadmin', userId: 'u_s', userName: 'Sol' };
const guardado = {};
const CHAVES = ['CUSTO_HORA_TECNICO', 'AGENDA_HORAS_DIA', 'ALERTAS_EMAIL', 'WHATSAPP_TOKEN', 'WHATSAPP_ATIVO', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'];

before(async () => {
    if (!disponivel) return;
    for (const k of CHAVES) guardado[k] = process.env[k];
    process.env.CUSTO_HORA_TECNICO = '40';          // "valor do .env"
    delete process.env.WHATSAPP_TOKEN;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Config = require('../services/configSistema');
});
after(async () => {
    for (const k of CHAVES) { if (guardado[k] === undefined) delete process.env[k]; else process.env[k] = guardado[k]; }
    if (banco) await banco.descartar();
});

T('salva, normaliza e vale na hora (process.env); segredo fica criptografado e não volta na lista', async () => {
    const r = await Config.salvar(db, { CUSTO_HORA_TECNICO: '62,5', AGENDA_HORAS_DIA: '9', ALERTAS_EMAIL: 'Ana@Renostter.com; ti@renostter.com', WHATSAPP_TOKEN: 'EAAG-token-de-teste-123' }, SUPER);
    assert.deepEqual(r.salvas.sort(), ['AGENDA_HORAS_DIA', 'ALERTAS_EMAIL', 'CUSTO_HORA_TECNICO', 'WHATSAPP_TOKEN']);
    assert.equal(process.env.CUSTO_HORA_TECNICO, '62.5');
    assert.equal(process.env.ALERTAS_EMAIL, 'ana@renostter.com,ti@renostter.com');
    assert.equal(process.env.WHATSAPP_TOKEN, 'EAAG-token-de-teste-123');

    const linha = await db.dbGet(`SELECT valor, segredo FROM config_sistema WHERE chave = 'WHATSAPP_TOKEN'`);
    assert.equal(Number(linha.segredo), 1);
    assert.ok(!linha.valor.includes('token-de-teste'), 'token gravado em texto puro');

    const lista = await Config.listar(db);
    const tok = lista.find((x) => x.chave === 'WHATSAPP_TOKEN');
    assert.equal(tok.valor, null); assert.equal(tok.definido, true); assert.equal(tok.origem, 'tela');
    assert.equal(lista.find((x) => x.chave === 'CUSTO_HORA_TECNICO').valor, '62.5');
    assert.equal(lista.find((x) => x.chave === 'AGENDA_HORAS_SABADO').valor, '4', 'mostra o padrão');
    const aud = await db.dbGet(`SELECT COUNT(*) AS n FROM logs_auditoria WHERE entidade = 'config_sistema' AND acao = 'config_alterada'`);
    assert.equal(Number(aud.n), 4);
});

T('validação: rejeita tudo se um valor for inválido; chave desconhecida e vazio dão 400', async () => {
    const antes = process.env.AGENDA_HORAS_DIA;
    await assert.rejects(Config.salvar(db, { AGENDA_HORAS_DIA: '10', CUSTO_HORA_TECNICO: 'abc' }, SUPER), (e) => e.status === 400);
    assert.equal(process.env.AGENDA_HORAS_DIA, antes, 'nada gravado quando um campo falha');
    await assert.rejects(Config.salvar(db, { DB_ENCRYPTION_KEY: 'x' }, SUPER), (e) => e.status === 400 && /desconhecida/.test(e.message));
    await assert.rejects(Config.salvar(db, {}, SUPER), (e) => e.status === 400);
    await assert.rejects(Config.salvar(db, { ALERTAS_EMAIL: 'nao-e-email' }, SUPER), (e) => e.status === 400);
    await assert.rejects(Config.salvar(db, { WHATSAPP_PHONE_NUMBER_ID: '12ab' }, SUPER), (e) => e.status === 400);
    assert.equal(Config.normalizar('WHATSAPP_ATIVO', 'sim'), 'true');
});

T('partida: carregar aplica o que está no banco; voltar ao .env restaura o valor do arquivo', async () => {
    process.env.CUSTO_HORA_TECNICO = 'mexido';
    const n = await Config.carregar(db);
    assert.ok(n >= 4);
    assert.equal(process.env.CUSTO_HORA_TECNICO, '62.5');
    assert.equal(process.env.WHATSAPP_TOKEN, 'EAAG-token-de-teste-123');
    await Config.voltarAoEnv(db, 'CUSTO_HORA_TECNICO', SUPER);
    assert.equal(process.env.CUSTO_HORA_TECNICO, '40', 'voltou ao .env');
    await Config.voltarAoEnv(db, 'WHATSAPP_TOKEN', SUPER);
    assert.equal(process.env.WHATSAPP_TOKEN, undefined, 'sem valor no .env: fica vazio');
    await assert.rejects(Config.voltarAoEnv(db, 'NAO_EXISTE', SUPER), (e) => e.status === 404);
});

T('verify token gerado e teste do WhatsApp (Meta simulada, sem enviar mensagem)', async () => {
    const g = await Config.gerarVerifyToken(db, SUPER);
    assert.match(g.token, /^renostter-[0-9a-f]{32}$/);
    assert.equal(process.env.WHATSAPP_VERIFY_TOKEN, g.token);
    await Config.salvar(db, { WHATSAPP_PHONE_NUMBER_ID: '123456789012', WHATSAPP_TOKEN: 'EAAG-token-de-teste-123' }, SUPER);
    let pedido = null;
    Config._usarHttp(async (url, op) => { pedido = { url, auth: op.headers.Authorization }; return { ok: true, json: async () => ({ display_phone_number: '+55 11 4000-1000', verified_name: 'Renostter' }) }; });
    const r = await Config.testarWhatsapp();
    assert.equal(r.nome, 'Renostter');
    assert.match(pedido.url, /graph\.facebook\.com\/v[\d.]+\/123456789012\?fields=/);
    assert.equal(pedido.auth, 'Bearer EAAG-token-de-teste-123');
    Config._usarHttp(async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'Invalid OAuth access token' } }) }));
    await assert.rejects(Config.testarWhatsapp(), (e) => e.status === 400 && /Invalid OAuth/.test(e.message));
    Config._usarHttp(null);
});

T('rotas: só superadmin; admin recebe 403', async () => {
    const montar = (papel) => {
        const app = express(); app.use(express.json());
        app.use((req, _r, next) => { req.auditInfo = { role: papel, userId: 'u', userName: 'U', tenantId: 'tnt_default' }; next(); });
        app.use('/api/config-sistema', require('../routes/config-sistema'));
        return new Promise((ok) => { const s = http.createServer(app).listen(0, () => ok(s)); });
    };
    const chamar = async (srv, metodo, corpo) => {
        const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/config-sistema`, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
        return { status: r.status, body: await r.json() };
    };
    const adm = await montar('admin');
    assert.equal((await chamar(adm, 'GET')).status, 403);
    assert.equal((await chamar(adm, 'PUT', { valores: { AGENDA_HORAS_DIA: '8' } })).status, 403);
    adm.close();
    const sup = await montar('superadmin');
    const g = await chamar(sup, 'GET');
    assert.equal(g.status, 200);
    assert.ok(!JSON.stringify(g.body).includes('token-de-teste'), 'segredo não sai na API');
    assert.equal((await chamar(sup, 'PUT', {})).status, 400);
    assert.equal((await chamar(sup, 'PUT', { valores: { AGENDA_HORAS_DIA: '8' } })).status, 200);
    sup.close();
});
