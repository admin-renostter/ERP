'use strict';
// O cliente ve no portal a peca e a data prevista de retorno enquanto o chamado esta em "Aguardando Peça".
// Parte 1: o servidor (PostgreSQL de verdade; sem TEST_DATABASE_URL e pulada). Parte 2: a lista do portal (sem navegador).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const { lerTelaPortal } = require('./_telaPortal');

const T = disponivel ? test : test.skip;
let banco, db, Portal;
const tenant = 'tnt_default';

async function chamado(id, { cliente = 'cli_pp1', status = 'Aguardando Peça' } = {}) {
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, titulo, status, numero, tenant_id, deleted) VALUES (?, ?, 'Compressor sem partida', ?, ?, ?, 0)`, [id, cliente, status, id, tenant]);
}
async function espera(id, chamadoId, { peca, retorno, encerrada = false }) {
    await db.dbRun(`INSERT INTO chamado_espera_peca (id, tenant_id, chamado_id, peca, retorno_previsto, informado_por, origem, encerrada_em) VALUES (?, ?, ?, ?, ?, 'u_pp1', 'teste', ${encerrada ? 'CURRENT_TIMESTAMP' : 'NULL'})`, [id, tenant, chamadoId, peca, retorno]);
}
const doChamado = async (id) => (await Portal.getTickets('pu_pp1', { limit: 200 })).find((t) => t.id === id);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Portal = require('../services/PortalService');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_pp1', 'Cliente Portal', 'Cliente Portal', 'Rua A, 1'), ('cli_pp2', 'Outro Cliente', 'Outro Cliente', 'Rua B, 2')`);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES ('u_pp1', 'Tec Portal', 'Tec Portal', 'tech', 1)`);
    await db.dbRun(`INSERT INTO portal_users (id, cliente_id, email, password_hash, nome, ativo) VALUES ('pu_pp1', 'cli_pp1', 'cliente.pp1@exemplo.test', 'x', 'Cliente Portal', 1)`);
});
after(async () => { if (banco) await banco.descartar(); });

T('chamado aguardando peca traz a peca e a data prevista como texto AAAA-MM-DD', async () => {
    await chamado('ch_pp_a');
    await espera('esp_pp_a', 'ch_pp_a', { peca: 'Placa eletronica', retorno: '2027-01-07' });
    const t = await doChamado('ch_pp_a');
    assert.equal(t.retorno_previsto, '2027-01-07');
    assert.equal(t.peca_prevista, 'Placa eletronica');
});

T('com duas esperas, vale a aberta mais recente; espera encerrada nao aparece', async () => {
    await chamado('ch_pp_b');
    await espera('esp_pp_b1', 'ch_pp_b', { peca: 'Capacitor', retorno: '2027-01-05', encerrada: true });
    await espera('esp_pp_b2', 'ch_pp_b', { peca: 'Capacitor 35uF', retorno: '2027-01-12' });
    const t = await doChamado('ch_pp_b');
    assert.equal(t.retorno_previsto, '2027-01-12');
    assert.equal(t.peca_prevista, 'Capacitor 35uF');
    await chamado('ch_pp_c');
    await espera('esp_pp_c', 'ch_pp_c', { peca: 'Valvula', retorno: '2027-01-09', encerrada: true });
    const c = await doChamado('ch_pp_c');
    assert.equal(c.retorno_previsto, null);
    assert.equal(c.peca_prevista, null);
});

T('fora de "Aguardando Peça" nao mostra data, mesmo com espera aberta esquecida', async () => {
    await chamado('ch_pp_d', { status: 'Em Andamento' });
    await espera('esp_pp_d', 'ch_pp_d', { peca: 'Filtro', retorno: '2027-01-08' });
    const t = await doChamado('ch_pp_d');
    assert.equal(t.retorno_previsto, null);
    assert.equal(t.peca_prevista, null);
});

T('o cliente so ve os proprios chamados', async () => {
    await chamado('ch_pp_e', { cliente: 'cli_pp2' });
    await espera('esp_pp_e', 'ch_pp_e', { peca: 'Motor', retorno: '2027-01-10' });
    assert.equal(await doChamado('ch_pp_e'), undefined);
});

// ---------- lista do portal ----------

function montarLista() {
    const fonte = lerTelaPortal();
    const i = fonte.indexOf('function renderTicketsTable(');
    assert.ok(i >= 0, 'renderTicketsTable existe na tela do portal');
    const fim = fonte.indexOf('\n}', i);
    const corpo = fonte.slice(i, fim + 2);
    const escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const statusBadge = (s) => `<badge>${s}</badge>`;
    const fmtDate = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d)); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(d); };
    // eslint-disable-next-line no-new-func
    return new Function('escapeHtml', 'statusBadge', 'fmtDate', corpo + '\nreturn renderTicketsTable;')(escapeHtml, statusBadge, fmtDate);
}

test('portal: chamado aguardando peca mostra "Peça (nome) prevista para dd/mm/aaaa" abaixo do status', () => {
    const render = montarLista();
    const html = render([{ id: 'c1', titulo: 'Compressor', status: 'Aguardando Peça', data_abertura: '2026-12-20', retorno_previsto: '2027-01-07', peca_prevista: 'Placa eletronica' }], false);
    assert.ok(html.includes('Peça (Placa eletronica) prevista para 07/01/2027'), html);
});

test('portal: sem peca informada mostra so a data; sem data nao mostra nada', () => {
    const render = montarLista();
    const so = render([{ id: 'c1', titulo: 'X', status: 'Aguardando Peça', data_abertura: '2026-12-20', retorno_previsto: '2027-01-07', peca_prevista: null }], false);
    assert.ok(so.includes('Peça prevista para 07/01/2027'));
    assert.ok(!so.includes('()'));
    const nada = render([{ id: 'c2', titulo: 'Y', status: 'Em Andamento', data_abertura: '2026-12-20', retorno_previsto: null, peca_prevista: null }], false);
    assert.ok(!nada.includes('prevista'));
});

test('portal: o nome da peca e escapado (nada de HTML vindo do cadastro)', () => {
    const render = montarLista();
    const html = render([{ id: 'c1', titulo: 'X', status: 'Aguardando Peça', data_abertura: '2026-12-20', retorno_previsto: '2027-01-07', peca_prevista: '<img src=x onerror=alert(1)>' }], false);
    assert.ok(!html.includes('<img'));
    assert.ok(html.includes('&lt;img'));
});
