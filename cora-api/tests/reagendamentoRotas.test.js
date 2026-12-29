'use strict';
// R2: rotas do reagendamento da visita (escritorio/tecnico em /api/chamados e cliente em /api/portal).
// O servico (services/chamados/reagendamento.js) e trocado por um gravador de chamadas: aqui se confere so a porta de entrada
// (papeis, corpo, contexto passado ao servico, mapeamento de erro). A regra em si e testada em reagendamentoPg.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub, load } = require('./_stubs');

const chamadas = [];
let falhar = null; // erro que o proximo uso do servico deve lancar
const grava = (nome) => async (...args) => {
    chamadas.push({ nome, args });
    if (falhar) { const e = falhar; falhar = null; throw e; }
    return { fn: nome };
};
stub('services/chamados/reagendamento', {
    doChamado: grava('doChamado'), propor: grava('propor'), responder: grava('responder'), cancelar: grava('cancelar'),
});
stub('database', { dbGet: async () => null, dbAll: async () => [], dbRun: async () => ({}) });
stub('services/JWTBlacklistService', new Proxy({}, { get: () => async () => false }));
stub('services/PortalService', {});
stub('services/LGPDService', {});
stub('services/contratos/assinatura', {});
stub('services/contratos/alteracoes', {});
stub('services/contratos/pmocVisita', {});
stub('services/contratos/visitas', {});
stub('services/ia/contratos', {});
stub('services/ia/chamados', { classificarEmSegundoPlano: () => {} });
stub('middleware/portalAuth', {
    portalAuthMiddleware: (req, res, next) => { req.portalUser = { id: 'pu_1', cliente_id: 'cli_1', nome: 'Maria Cliente' }; req.portalSession = { jti: 'j1' }; next(); },
    generateTokensForPortal: () => ({}), verifyToken: () => ({}), signAccessToken: () => 'x',
});
const provedor = load('db/provedor');

async function subir() {
    const express = require('express');
    const app = express();
    app.use(express.json());
    // "login" simulado: o papel vem do cabecalho; sem cabecalho, ninguem autenticado
    app.use((req, res, next) => {
        const role = req.get('x-role');
        if (role) req.auditInfo = { userId: 'u_' + role, userName: 'Fulano ' + role, role };
        req.tenantId = 'tnt_x';
        next();
    });
    app.use('/api/chamados', load('routes/chamadosCiclo'));
    app.use('/api/portal', load('routes/portal'));
    const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    const base = 'http://127.0.0.1:' + srv.address().port;
    const chama = (metodo, url, { role, corpo } = {}) => fetch(base + url, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', ...(role ? { 'x-role': role } : {}) },
        body: corpo ? JSON.stringify(corpo) : undefined,
    }).then(async (r) => ({ status: r.status, corpo: await r.json() }));
    return { chama, close: () => new Promise((r) => srv.close(r)) };
}
const limpa = () => { chamadas.length = 0; falhar = null; };
const erroDe = (status, message, code) => Object.assign(new Error(message), { status, code });

test('escritorio e tecnico: ler o estado do chamado passa o banco do provedor e quem esta logado', async (t) => {
    const app = await subir(); t.after(() => app.close());
    for (const role of ['tech', 'admin', 'financeiro']) {
        limpa();
        const r = await app.chama('GET', '/api/chamados/ch1/reagendamento', { role });
        assert.equal(r.status, 200, role);
        assert.deepEqual(r.corpo, { success: true, data: { fn: 'doChamado' } });
        assert.equal(chamadas.length, 1);
        const [db, ctx, id] = chamadas[0].args;
        assert.equal(db, provedor);
        assert.deepEqual(ctx, { tenantId: 'tnt_x', usuarioId: 'u_' + role, nome: 'Fulano ' + role, papel: role });
        assert.equal(id, 'ch1');
    }
    limpa();
    assert.equal((await app.chama('GET', '/api/chamados/ch1/reagendamento')).status, 401);
    assert.equal(chamadas.length, 0);
});

test('propor, responder e cancelar: so admin e tecnico; o financeiro e quem nao entrou nao passam', async (t) => {
    const app = await subir(); t.after(() => app.close());
    const corpo = { inicio: '2026-12-30T13:00:00Z', motivo: 'Peca nao chegou' };
    const rotas = [
        ['/api/chamados/ch1/reagendamento', corpo],
        ['/api/chamados/reagendamentos/p1/responder', { aceitar: true }],
        ['/api/chamados/reagendamentos/p1/cancelar', {}],
    ];
    for (const [url, c] of rotas) {
        for (const role of ['financeiro', 'cliente']) {
            limpa();
            const r = await app.chama('POST', url, { role, corpo: c });
            assert.equal(r.status, 403, `${role} em ${url}`);
            assert.equal(chamadas.length, 0);
        }
        limpa();
        assert.equal((await app.chama('POST', url, { corpo: c })).status, 401);
        assert.equal(chamadas.length, 0);
        for (const role of ['admin', 'tech', 'tecnico', 'superadmin']) {
            limpa();
            assert.equal((await app.chama('POST', url, { role, corpo: c })).status, 200, `${role} em ${url}`);
            assert.equal(chamadas.length, 1);
        }
    }
});

test('escritorio e tecnico: o corpo vira os argumentos do servico', async (t) => {
    const app = await subir(); t.after(() => app.close());
    limpa();
    await app.chama('POST', '/api/chamados/ch1/reagendamento', { role: 'tech', corpo: { inicio: '2026-12-30T13:00:00Z', fim: '2026-12-30T15:00:00Z', motivo: 'Peca nao chegou', extra: 'ignorado' } });
    assert.equal(chamadas[0].nome, 'propor');
    assert.equal(chamadas[0].args[0], provedor);
    assert.equal(chamadas[0].args[1].papel, 'tech');
    assert.deepEqual(chamadas[0].args[2], { chamadoId: 'ch1', inicio: '2026-12-30T13:00:00Z', fim: '2026-12-30T15:00:00Z', motivo: 'Peca nao chegou' });

    limpa();
    const contra = { inicio: '2027-01-02T13:00:00Z', motivo: 'Prefiro esse dia' };
    await app.chama('POST', '/api/chamados/reagendamentos/p9/responder', { role: 'tech', corpo: { aceitar: false, motivo: 'Nao posso', contraproposta: contra } });
    assert.equal(chamadas[0].nome, 'responder');
    assert.deepEqual(chamadas[0].args[2], { id: 'p9', aceitar: false, motivo: 'Nao posso', contraproposta: contra });

    limpa();
    await app.chama('POST', '/api/chamados/reagendamentos/p9/cancelar', { role: 'admin', corpo: { motivo: 'Parado' } });
    assert.equal(chamadas[0].nome, 'cancelar');
    assert.deepEqual(chamadas[0].args[2], { id: 'p9', motivo: 'Parado' });
});

test('responder exige aceitar verdadeiro ou falso: texto, numero ou ausencia nao viram aceite nem recusa', async (t) => {
    const app = await subir(); t.after(() => app.close());
    const rotas = [
        ['/api/chamados/reagendamentos/p1/responder', { role: 'tech' }],
        ['/api/portal/reagendamentos/p1/responder', {}],
    ];
    for (const [url, opc] of rotas) {
        for (const corpo of [{}, { aceitar: 'true' }, { aceitar: 1 }, { aceitar: null }, { motivo: 'x' }]) {
            limpa();
            const r = await app.chama('POST', url, { ...opc, corpo });
            assert.equal(r.status, 400, `${url} ${JSON.stringify(corpo)}`);
            assert.equal(r.corpo.code, 'ACEITAR');
            assert.equal(r.corpo.success, false);
            assert.equal(chamadas.length, 0, 'o servico nem e chamado');
        }
        limpa();
        assert.equal((await app.chama('POST', url, { ...opc, corpo: { aceitar: false } })).status, 200);
        assert.equal(chamadas[0].args[2].aceitar, false);
    }
});

test('erros do servico saem com o status e o codigo dele; erro inesperado nao vaza a mensagem', async (t) => {
    const app = await subir(); t.after(() => app.close());
    const casos = [
        ['/api/chamados/ch1/reagendamento', { role: 'tech', corpo: { inicio: 'x', motivo: 'x' } }, 'chamado'],
        ['/api/portal/tickets/ch1/reagendamento', { corpo: { inicio: 'x', motivo: 'x' } }, 'portal'],
    ];
    for (const [url, opc, quem] of casos) {
        limpa(); falhar = erroDe(409, 'O técnico já tem outro compromisso nesse horário.', 'CONFLITO');
        const r = await app.chama('POST', url, opc);
        assert.equal(r.status, 409, quem);
        assert.deepEqual(r.corpo, { success: false, error: 'O técnico já tem outro compromisso nesse horário.', code: 'CONFLITO' });

        limpa(); falhar = erroDe(403, 'Só o técnico responsável pelo chamado reagenda a visita.', 'NAO_RESPONSAVEL');
        assert.equal((await app.chama('POST', url, opc)).status, 403, quem);

        limpa(); falhar = new Error('connection refused postgres://user:segredo@host/db');
        const r500 = await app.chama('POST', url, opc);
        assert.equal(r500.status, 500, quem);
        assert.equal(r500.corpo.success, false);
        assert.doesNotMatch(JSON.stringify(r500.corpo), /segredo|postgres/);
        assert.equal(r500.corpo.code, undefined);
    }
});

test('portal: o cliente logado vira o contexto do servico (cliente, nome, papel e tenant)', async (t) => {
    const app = await subir(); t.after(() => app.close());
    limpa();
    let r = await app.chama('GET', '/api/portal/tickets/ch1/reagendamento');
    assert.equal(r.status, 200);
    assert.equal(chamadas[0].nome, 'doChamado');
    assert.equal(chamadas[0].args[0], provedor);
    assert.deepEqual(chamadas[0].args[1], { tenantId: 'tnt_x', clienteId: 'cli_1', nome: 'Maria Cliente', papel: 'cliente' });
    assert.equal(chamadas[0].args[2], 'ch1');

    limpa();
    r = await app.chama('POST', '/api/portal/tickets/ch1/reagendamento', { corpo: { inicio: '2026-12-31T13:00:00Z', fim: '2026-12-31T15:00:00Z', motivo: 'Viagem', chamadoId: 'outro', clienteId: 'cli_2' } });
    assert.equal(r.status, 200);
    assert.deepEqual(chamadas[0].args[2], { chamadoId: 'ch1', inicio: '2026-12-31T13:00:00Z', fim: '2026-12-31T15:00:00Z', motivo: 'Viagem' });
    assert.equal(chamadas[0].args[1].clienteId, 'cli_1', 'o cliente vem do login, nunca do corpo');

    limpa();
    await app.chama('POST', '/api/portal/reagendamentos/p3/responder', { corpo: { aceitar: true, motivo: 'Combinado' } });
    assert.deepEqual(chamadas[0].args[2], { id: 'p3', aceitar: true, motivo: 'Combinado', contraproposta: undefined });
    limpa();
    const contra = { inicio: '2027-01-05T13:00:00Z', motivo: 'Prefiro essa data' };
    await app.chama('POST', '/api/portal/reagendamentos/p3/responder', { corpo: { aceitar: false, motivo: 'Nao posso', contraproposta: contra } });
    assert.deepEqual(chamadas[0].args[2], { id: 'p3', aceitar: false, motivo: 'Nao posso', contraproposta: contra });
    limpa();
    await app.chama('POST', '/api/portal/reagendamentos/p3/cancelar', { corpo: { motivo: 'Desisti' } });
    assert.equal(chamadas[0].nome, 'cancelar');
    assert.deepEqual(chamadas[0].args[2], { id: 'p3', motivo: 'Desisti' });
});

test('travas no codigo: rotas registradas com os papeis certos e servico carregado sob demanda', () => {
    const ler = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const ciclo = ler('routes/chamadosCiclo.js');
    assert.match(ciclo, /router\.get\('\/:id\/reagendamento', LER,/);
    assert.match(ciclo, /router\.post\('\/:id\/reagendamento', ESCREVER,/);
    assert.match(ciclo, /router\.post\('\/reagendamentos\/:pid\/responder', ESCREVER,/);
    assert.match(ciclo, /router\.post\('\/reagendamentos\/:pid\/cancelar', ESCREVER,/);
    assert.match(ciclo, /typeof b\.aceitar !== 'boolean'/);
    const portal = ler('routes/portal.js');
    for (const rota of ["get\\('/tickets/:id/reagendamento'", "post\\('/tickets/:id/reagendamento'", "post\\('/reagendamentos/:pid/responder'", "post\\('/reagendamentos/:pid/cancelar'"]) {
        assert.match(portal, new RegExp(`router\\.${rota}, portalAuthMiddleware,`), rota);
    }
    assert.match(portal, /clienteId: req\.portalUser\.cliente_id,/);
    assert.match(portal, /typeof b\.aceitar !== 'boolean'/);
    for (const [nome, src] of [['chamadosCiclo', ciclo], ['portal', portal]]) {
        assert.doesNotMatch(src, /^const \w+ = require\('\.\.\/services\/chamados\/reagendamento'\)/m, `${nome}: carregar o servico so quando a rota roda`);
        assert.match(src, /const reagendamento = \(\) => require\('\.\.\/services\/chamados\/reagendamento'\);/, `${nome}: carga sob demanda`);
    }
});
