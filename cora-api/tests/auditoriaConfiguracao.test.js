'use strict';
// Configuracao do sistema passa a gravar a auditoria pelo servico unico (Fase 1.1, area configuracao): o auditar()
// de services/configSistema.js (config_alterada ao salvar, config_voltou_env ao voltar ao .env, e o token de
// verificacao do webhook gerado). Mesma gravacao de antes: entidade "config_sistema", id = nome da chave e
// detalhes so com o NOME da chave (nunca o valor, que pode ser segredo). Falha ao auditar nao derruba o salvar.
// As linhas reais no banco seguem em configSistema.test.js, que roda em PostgreSQL na CI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./_stubs');

const SQL_DO_SERVICO = 'INSERT INTO logs_auditoria (user_id, user_name, acao, entidade, entidade_id, detalhes_json, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)';
const auditorias = [];
const outros = [];
let falhaAuditoria = false;
const banco = () => ({
    dbAll: async () => [],
    dbGet: async () => null,
    dbRun: async (sql, p) => {
        if (/logs_auditoria/.test(sql)) {
            if (falhaAuditoria) throw new Error('banco fora');
            auditorias.push({ sql, p });
        } else {
            outros.push({ sql, p });
        }
        return { changes: 1 };
    },
});
const calar = async (fn) => {
    const original = console.warn;
    console.warn = () => {};
    try { return await fn(); } finally { console.warn = original; }
};
const ultima = (acao) => [...auditorias].reverse().find((a) => a.p[2] === acao);
const USUARIO = { userId: 'usr_9', userName: 'Admin Geral' };

test('salvar grava "config_alterada" pelo servico, com usuario, nome, entidade, chave e detalhes', async () => {
    const C = load('services/configSistema');
    const r = await C.salvar(banco(), { ENCARGOS_CLT_PCT: '75' }, USUARIO);
    assert.deepEqual(r.salvas, ['ENCARGOS_CLT_PCT']);
    const a = ultima('config_alterada');
    assert.ok(a);
    assert.equal(a.sql, SQL_DO_SERVICO);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4], a.p[6]], ['usr_9', 'Admin Geral', 'config_sistema', 'ENCARGOS_CLT_PCT', null]);
    assert.deepEqual(JSON.parse(a.p[5]), { chave: 'ENCARGOS_CLT_PCT' });
});

test('uma linha de auditoria por chave salva', async () => {
    const C = load('services/configSistema');
    const antes = auditorias.length;
    await C.salvar(banco(), { ENCARGOS_CLT_PCT: '70', HORAS_MES_TECNICO: '200' }, USUARIO);
    const novas = auditorias.slice(antes);
    assert.deepEqual(novas.map((a) => a.p[4]), ['ENCARGOS_CLT_PCT', 'HORAS_MES_TECNICO']);
});

test('o valor de um segredo nunca vai para a auditoria, so o nome da chave', async () => {
    const C = load('services/configSistema');
    const antes = auditorias.length;
    await C.salvar(banco(), { WHATSAPP_TOKEN: 'token-super-secreto-12345' }, USUARIO);
    const a = auditorias.slice(antes)[0];
    assert.equal(a.p[4], 'WHATSAPP_TOKEN');
    assert.ok(!JSON.stringify(a.p).includes('token-super-secreto-12345'));
    assert.deepEqual(JSON.parse(a.p[5]), { chave: 'WHATSAPP_TOKEN' });
});

test('voltarAoEnv grava "config_voltou_env" e usuario ausente vira nulo', async () => {
    const C = load('services/configSistema');
    const r = await C.voltarAoEnv(banco(), 'ENCARGOS_CLT_PCT', {});
    assert.equal(r.chave, 'ENCARGOS_CLT_PCT');
    const a = ultima('config_voltou_env');
    assert.ok(a);
    assert.deepEqual([a.p[0], a.p[1], a.p[3], a.p[4]], [null, null, 'config_sistema', 'ENCARGOS_CLT_PCT']);
    assert.deepEqual(JSON.parse(a.p[5]), { chave: 'ENCARGOS_CLT_PCT' });
});

test('gerarVerifyToken tambem audita pelo servico, sem expor o token', async () => {
    const C = load('services/configSistema');
    const antes = auditorias.length;
    const r = await C.gerarVerifyToken(banco(), USUARIO);
    const a = auditorias.slice(antes)[0];
    assert.equal(a.p[4], 'WHATSAPP_VERIFY_TOKEN');
    assert.ok(!JSON.stringify(a.p).includes(r.token));
});

test('se a auditoria falhar, salvar continua e grava a configuracao', async () => {
    const C = load('services/configSistema');
    const antes = auditorias.length;
    const gravadas = outros.length;
    falhaAuditoria = true;
    let r;
    try { r = await calar(() => C.salvar(banco(), { ENCARGOS_CLT_PCT: '80' }, USUARIO)); } finally { falhaAuditoria = false; }
    assert.deepEqual(r.salvas, ['ENCARGOS_CLT_PCT']);
    assert.equal(auditorias.length, antes);
    assert.ok(outros.length > gravadas, 'a configuracao nao foi gravada');
});

test('o servico de configuracao nao tem mais copia do INSERT e usa o servico', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'services/configSistema.js'), 'utf8');
    assert.ok(!/INSERT\s+INTO\s+logs_auditoria/i.test(src), 'ainda escreve o INSERT');
    assert.ok(/Auditoria\.registrar\(/.test(src), 'nao usa Auditoria.registrar');
});
