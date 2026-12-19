// LGPD: relatório de retenção (só conta, não apaga) e trava dos provedores de WhatsApp não oficiais.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Ret = require('../services/retencaoLgpd');

test('relatório conta o que passou do prazo e não apaga nada', async () => {
    const chamadas = [];
    const db = {
        async dbGet(sql, params) {
            chamadas.push(sql);
            if (/DELETE|UPDATE|INSERT/i.test(sql)) throw new Error('não deveria alterar dados');
            if (sql.includes('WHERE')) return { n: sql.includes('logs_auditoria') ? 7 : 0 };
            return { n: 20 };
        },
    };
    const r = await Ret.relatorio(db, { agora: new Date('2026-12-21T10:00:00Z'), env: {} });
    assert.equal(r.modo, 'relatorio');
    assert.equal(r.apagou, 0);
    assert.equal(r.itens.length, Ret.MATRIZ.length);
    const aud = r.itens.find((i) => i.tabela === 'logs_auditoria');
    assert.equal(aud.alem_do_prazo, 7);
    assert.equal(aud.prazo_dias, 365);
    assert.equal(r.alem_do_prazo_total, 7);
    assert.ok(chamadas.every((s) => /^\s*SELECT/i.test(s)));
});

test('uma tabela ausente vira erro no item, sem derrubar o relatório', async () => {
    const db = { async dbGet(sql) { if (sql.includes('webhooks_recebidos')) throw new Error('relation does not exist'); return { n: 0 }; } };
    const r = await Ret.relatorio(db, { env: {} });
    const w = r.itens.find((i) => i.tabela === 'webhooks_recebidos');
    assert.match(w.erro, /does not exist/);
    assert.equal(r.itens.length, Ret.MATRIZ.length);
});

test('prazo pode ser ajustado por variável de ambiente', () => {
    const item = Ret.MATRIZ.find((i) => i.nome === 'security_events');
    assert.equal(Ret.prazoEmDias(item, {}), 365);
    assert.equal(Ret.prazoEmDias(item, { RETENCAO_SECURITY_EVENTS_DIAS: '200' }), 200);
    assert.equal(Ret.prazoEmDias(item, { RETENCAO_SECURITY_EVENTS_DIAS: 'abc' }), 365);
});

test('WhatsApp: UAZAPI e Z-API ficam bloqueados sem liberação explícita', () => {
    const W = require('../WhatsAppService');
    assert.equal(W.provedorPermitido('uazapi', {}), false);
    assert.equal(W.provedorPermitido('zapi', {}), false);
    assert.equal(W.provedorPermitido('uazapi', { WHATSAPP_PERMITIR_NAO_OFICIAL: '1' }), true);
    assert.equal(W.provedorPermitido('twilio', {}), true);
    assert.equal(W.provedorPermitido('mock', {}), true);
});

test('WhatsApp: envio com provedor não oficial devolve PROVEDOR_NAO_OFICIAL', async () => {
    const antes = { p: process.env.WHATSAPP_PROVIDER, t: process.env.WHATSAPP_TOKEN, l: process.env.WHATSAPP_PERMITIR_NAO_OFICIAL };
    process.env.WHATSAPP_PROVIDER = 'uazapi'; process.env.WHATSAPP_TOKEN = 'x'; delete process.env.WHATSAPP_PERMITIR_NAO_OFICIAL;
    delete require.cache[require.resolve('../WhatsAppService')];
    const W = require('../WhatsAppService');
    const r = await W.sendMessage({ to: '11958918398', text: 'oi' });
    assert.equal(r.success, false);
    assert.equal(r.code, 'PROVEDOR_NAO_OFICIAL');
    for (const [k, v] of [['WHATSAPP_PROVIDER', antes.p], ['WHATSAPP_TOKEN', antes.t], ['WHATSAPP_PERMITIR_NAO_OFICIAL', antes.l]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    delete require.cache[require.resolve('../WhatsAppService')];
});
