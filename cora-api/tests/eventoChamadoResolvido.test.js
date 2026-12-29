'use strict';
// Fase 2.2: chamado.resolvido. Quem resolve (ChamadoManager legado e modo campo) so publica o fato; contratos escuta e
// fecha a visita do chamado + gera o relatorio PMOC. A varredura diaria continua como rede de seguranca.
// Tudo com banco falso: roda sem Postgres.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { stub } = require('./_stubs');
const usadoDireto = async () => { throw new Error('database.js usado direto'); };
stub('database.js', { dbGet: usadoDireto, dbAll: usadoDireto, dbRun: usadoDireto, close: async () => {} });

const Provedor = require('../db/provedor');
const Eventos = require('../services/eventos');
const Ouvintes = require('../services/ouvintes');
const Visitas = require('../services/contratos/visitas');
const Pmoc = require('../services/contratos/pmocVisita');
const Campo = require('../services/campo/CampoService');
const { ChamadoManager } = require('../services/chamados/ChamadoManager');

const RAIZ = path.join(__dirname, '..');
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const relatorioOriginal = Pmoc.aoRealizarVisita;

test.beforeEach(() => { Eventos.limpar(); });
test.afterEach(() => { Provedor.restaurarBanco(); Pmoc.aoRealizarVisita = relatorioOriginal; });

// ---------- ChamadoManager (legado) ----------
function bancoLegado(ordem, { status = 'Em Andamento' } = {}) {
    return {
        dbGet: async (q) => {
            if (/FROM chamados WHERE id/.test(q)) return { id: 'ch_1', status, tecnico_id: 'u_tec', tenant_id: 'tnt_default', data_conclusao: null };
            if (/configuracoes_garantia/.test(q)) return { valor: '30' };
            return null;
        },
        dbAll: async () => [],
        dbRun: async (q, p) => { ordem.push(/^\s*UPDATE chamados/.test(q) ? 'update' : /logs_auditoria/.test(q) ? 'auditoria:' + p[2] : 'outro'); return { changes: 1 }; },
    };
}

test('ChamadoManager.resolverChamado publica chamado.resolvido depois de gravar', async () => {
    const ordem = [];
    Provedor.definirBanco(bancoLegado(ordem));
    let fato = null;
    Eventos.ouvir('chamado.resolvido', (f) => { ordem.push('evento'); fato = f; }, { id: 'teste' });
    const r = await new ChamadoManager().resolverChamado('ch_1', 'u_adm', 'ok');
    assert.ok(r && r.id === 'ch_1');
    assert.ok(ordem.indexOf('update') >= 0 && ordem.indexOf('update') < ordem.indexOf('evento'), 'o evento so pode vir depois do UPDATE: ' + ordem);
    assert.equal(ordem.filter((x) => x === 'evento').length, 1);
    assert.equal(fato.chamadoId, 'ch_1');
    assert.equal(fato.origem, 'legado');
    assert.equal(fato.usuarioId, 'u_adm');
    assert.equal(fato.tecnicoId, 'u_tec');
    assert.equal(fato.tenantId, 'tnt_default');
    assert.ok(fato.em);
});

test('ouvinte com erro nao desfaz a resolucao: o erro vai para a auditoria', async () => {
    const ordem = [];
    Provedor.definirBanco(bancoLegado(ordem));
    Eventos.ouvir('chamado.resolvido', () => { throw new Error('relatorio fora do ar'); }, { id: 'ruim' });
    const r = await new ChamadoManager().resolverChamado('ch_1', 'u_adm');
    assert.equal(r.id, 'ch_1');
    assert.ok(ordem.includes('auditoria:' + Eventos.ACAO_ERRO), 'erro do ouvinte precisa ir para a auditoria: ' + ordem);
});

test('chamado ja fechado nao publica nada', async () => {
    const ordem = [];
    Provedor.definirBanco(bancoLegado(ordem, { status: 'Fechado' }));
    Eventos.ouvir('chamado.resolvido', () => { ordem.push('evento'); }, { id: 'teste' });
    await assert.rejects(new ChamadoManager().resolverChamado('ch_1', 'u_adm'), /já está fechado/);
    assert.ok(!ordem.includes('evento'));
});

// ---------- modo campo ----------
function bancoCampo(statusAtual = 'Em Andamento') {
    const chamado = { id: 'ch_c1', status: statusAtual, tecnico_id: 'u_tec1', tenant_id: 'tnt_default', dados_json: '{}', data_conclusao: null, numero: 'CH-1' };
    return {
        dbGet: async (q) => (/FROM chamados WHERE id/.test(q) ? { ...chamado } : null),
        dbAll: async () => [],
        dbRun: async () => ({ changes: 1 }),
    };
}
const tec = { usuarioId: 'u_tec1', nome: 'Tec Um', papel: 'tech', tenantId: 'tnt_default' };
let seq = 0;
const acaoStatus = (novo, visto) => ({ uid: 'acao_' + (++seq) + '_abcdefgh', tipo: 'status', chamadoId: 'ch_c1', statusNovo: novo, statusVisto: visto, em: new Date(Date.now() - 60000).toISOString() });

test('modo campo: Resolvido publica chamado.resolvido uma vez, com origem modo-campo', async () => {
    const fatos = [];
    Eventos.ouvir('chamado.resolvido', (f) => { fatos.push(f); }, { id: 'teste' });
    const r = await Campo.sincronizar(bancoCampo(), tec, [acaoStatus('Resolvido', 'Em Andamento')]);
    assert.equal(r[0].ok, true);
    assert.equal(fatos.length, 1);
    assert.equal(fatos[0].chamadoId, 'ch_c1');
    assert.equal(fatos[0].origem, 'modo-campo');
    assert.equal(fatos[0].usuarioId, 'u_tec1');
    assert.equal(fatos[0].tecnicoId, 'u_tec1');
});

test('modo campo: outros status e conflito nao publicam', async () => {
    const fatos = [];
    Eventos.ouvir('chamado.resolvido', (f) => { fatos.push(f); }, { id: 'teste' });
    await Campo.sincronizar(bancoCampo(), tec, [acaoStatus('Aguardando Peça', 'Em Andamento')]);
    const conflito = await Campo.sincronizar(bancoCampo('Fechado'), tec, [acaoStatus('Resolvido', 'Em Andamento')]);
    assert.equal(conflito[0].conflito, true);
    assert.equal(fatos.length, 0);
});

test('modo campo: ouvinte com erro nao derruba a acao do tecnico', async () => {
    Eventos.ouvir('chamado.resolvido', () => { throw new Error('x'); }, { id: 'ruim' });
    const r = await Campo.sincronizar(bancoCampo(), tec, [acaoStatus('Resolvido', 'Em Andamento')]);
    assert.equal(r[0].ok, true);
    assert.equal(r[0].statusAtual, 'Resolvido');
});

// ---------- contratos escuta ----------
function bancoVisitas({ visitas = [], changes = 1 } = {}) {
    const chamadas = [];
    return {
        chamadas,
        dbAll: async (q, p) => { chamadas.push({ tipo: 'all', q: norm(q), p }); return visitas; },
        dbRun: async (q, p) => { chamadas.push({ tipo: 'run', q: norm(q), p }); return { changes }; },
    };
}
const visita = { id: 'vis_1', contrato_id: 'ct_1', tenant_id: 'tnt_default', st: 'Resolvido', data_conclusao: '2026-12-28T10:00:00.000Z', updated_at: null };

test('contratos: chamado resolvido fecha a visita e gera o relatorio uma vez', async () => {
    const gerados = [];
    Pmoc.aoRealizarVisita = async (db, id) => { gerados.push(id); return { id: 'doc_1' }; };
    const db = bancoVisitas({ visitas: [visita] });
    const out = await Visitas.aoChamadoResolvido(db, { chamadoId: 'ch_1' });
    assert.deepEqual(out, { realizadas: 1, canceladas: 0, relatorios: 1 });
    assert.deepEqual(gerados, ['vis_1']);
    const busca = db.chamadas.find((c) => c.tipo === 'all');
    assert.ok(busca.q.includes('v.chamado_id = ?'), 'a busca precisa ser so das visitas desse chamado');
    assert.ok(busca.q.includes("v.status = 'chamado_aberto'") && busca.q.includes("ch.status IN ('Resolvido', 'Fechado')"));
    assert.deepEqual(busca.p, ['ch_1']);
    const up = db.chamadas.find((c) => c.tipo === 'run');
    assert.ok(up.q.includes("status = 'realizada'") && up.q.includes("AND status = 'chamado_aberto'"), 'o UPDATE precisa ser a reserva da visita: ' + up.q);
    assert.deepEqual(up.p, ['2026-12-28T10:00:00.000Z', 'vis_1']);
});

test('contratos: visita ja fechada por outro caminho (varredura) nao gera relatorio de novo', async () => {
    const gerados = [];
    Pmoc.aoRealizarVisita = async (db, id) => { gerados.push(id); return true; };
    const out = await Visitas.aoChamadoResolvido(bancoVisitas({ visitas: [visita], changes: 0 }), { chamadoId: 'ch_1' });
    assert.deepEqual(out, { realizadas: 0, canceladas: 0, relatorios: 0 });
    assert.deepEqual(gerados, []);
});

test('contratos: chamado sem visita nao faz nada', async () => {
    Pmoc.aoRealizarVisita = async () => { throw new Error('nao devia gerar'); };
    const db = bancoVisitas({ visitas: [] });
    assert.deepEqual(await Visitas.aoChamadoResolvido(db, { chamadoId: 'ch_9' }), { realizadas: 0, canceladas: 0, relatorios: 0 });
    assert.equal(db.chamadas.filter((c) => c.tipo === 'run').length, 0);
});

test('a varredura diaria usa a mesma reserva (nao duplica o relatorio do evento)', async () => {
    const gerados = [];
    Pmoc.aoRealizarVisita = async (db, id) => { gerados.push(id); return true; };
    const chamadas = [];
    const db = {
        dbGet: async () => null,
        dbAll: async (q) => (/JOIN chamados ch ON ch\.id = v\.chamado_id/.test(q) ? [visita, { ...visita, id: 'vis_2', st: 'Cancelado' }] : []),
        // 'Contrato encerrado' (1o passo da rotina) nao muda nada; a vis_2 ja foi fechada por outro caminho
        dbRun: async (q, p) => { chamadas.push({ q: norm(q), p }); return { changes: /Contrato encerrado/.test(q) || /vis_2/.test(String(p)) ? 0 : 1 }; },
    };
    const out = await Visitas.rotinaDiaria(db, { agora: new Date('2026-12-28T12:00:00Z') });
    assert.equal(out.realizadas, 1);
    assert.equal(out.canceladas, 0, 'a visita cancelada que outro caminho ja fechou nao conta de novo');
    assert.deepEqual(gerados, ['vis_1']);
    assert.ok(chamadas.some((c) => c.q.includes("status = 'cancelada', motivo = 'Chamado cancelado' WHERE id = ? AND status = 'chamado_aberto'")));
    assert.deepEqual(out.erros, []);
});

// ---------- registro dos ouvintes ----------
test('registrarOuvintes liga contratos ao chamado.resolvido e pode ser chamada de novo', async () => {
    assert.equal(Ouvintes.registrarOuvintes(), Ouvintes.OUVINTES.length, 'registra todos os ouvintes de uma vez');
    assert.deepEqual(Eventos.ouvintesDe('chamado.resolvido'), ['contratos.visita_realizada']);
    assert.equal(Ouvintes.registrarOuvintes(), 0);
    assert.deepEqual(Eventos.ouvintesDe('chamado.resolvido'), ['contratos.visita_realizada']);
});

test('de ponta a ponta: publicar chamado.resolvido fecha a visita pelo ouvinte registrado', async () => {
    const gerados = [];
    Pmoc.aoRealizarVisita = async (db, id) => { gerados.push(id); return true; };
    Ouvintes.registrarOuvintes();
    const db = bancoVisitas({ visitas: [visita] });
    const r = await Eventos.publicar(db, 'chamado.resolvido', { chamadoId: 'ch_7' });
    assert.deepEqual(r.falhas, []);
    assert.equal(r.entregues, 1);
    assert.deepEqual(gerados, ['vis_1']);
    assert.deepEqual(db.chamadas.find((c) => c.tipo === 'all').p, ['ch_7']);
});

test('o servidor registra os ouvintes antes das rotinas e das rotas', () => {
    const src = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
    const a = src.indexOf("require('./services/ouvintes').registrarOuvintes()");
    const b = src.indexOf("require('./services/agendamentos').registrar(cron)");
    assert.ok(a > 0, 'server.js nao registra os ouvintes');
    assert.ok(a < b, 'os ouvintes precisam ser registrados antes das rotinas agendadas');
});
