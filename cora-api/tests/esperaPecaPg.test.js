'use strict';
// PR F1 em PostgreSQL de verdade: "Aguardando Peça" exige a data prevista de retorno, a espera fica gravada e auditada,
// trocar a data altera a mesma linha e sair do status encerra a espera. Sem TEST_DATABASE_URL os testes sao pulados.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Ciclo, Campo, EsperaPeca;
const tenant = 'tnt_default';
const admin = { tenantId: tenant, usuarioId: 'u_epadm', nome: 'Admin Peca', papel: 'admin' };
const tec1 = { tenantId: tenant, usuarioId: 'u_ep1', nome: 'Tec Um', papel: 'tecnico' };
const tec2 = { tenantId: tenant, usuarioId: 'u_ep2', nome: 'Tec Dois', papel: 'tecnico' };
let n = 9700;
const novoId = () => 'ch_ep' + (++n);
const diaSP = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const emDias = (k) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + k); return diaSP(d); };
const lerJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

async function criarChamado(status = 'Em Andamento', tecnico = 'u_ep1') {
    const id = novoId();
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero, tenant_id) VALUES (?, 'cli_ep1', ?, 'Compressor sem partida', ?, ?, ?)`, [id, tecnico, status, n, tenant]);
    return id;
}
const linha = (id) => db.dbGet(`SELECT * FROM chamados WHERE id = ?`, [id]);
const esperas = (id) => db.dbAll(`SELECT * FROM chamado_espera_peca WHERE chamado_id = ? ORDER BY informado_em, id`, [id]);
const auditorias = (id) => db.dbAll(`SELECT detalhes_json FROM logs_auditoria WHERE acao = 'retorno_peca_chamado' AND entidade_id = ? ORDER BY id`, [id]);
const rejeita = (p, status, code) => assert.rejects(p, (e) => e.status === status && e.code === code, `esperava ${status}/${code}`);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Ciclo = require('../services/chamados/ciclo');
    Campo = require('../services/campo/CampoService');
    EsperaPeca = require('../services/chamados/esperaPeca');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_ep1', 'Cliente Peca', 'Cliente Peca', 'Rua P, 1')`);
    for (const [id, nome, role] of [['u_ep1', 'Tec Um', 'tech'], ['u_ep2', 'Tec Dois', 'tech'], ['u_epadm', 'Admin Peca', 'admin']]) {
        await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES (?, ?, ?, ?, 1)`, [id, nome, nome, role]);
    }
});
after(async () => { if (banco) await banco.descartar(); });

T('espera PG: sem a data o chamado nao vai para Aguardando Peca e nada muda', async () => {
    const id = await criarChamado('Em Andamento');
    await rejeita(Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça' }), 400, 'RETORNO_PECA_OBRIGATORIO');
    await rejeita(Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: '   ' }), 400, 'RETORNO_PECA_OBRIGATORIO');
    assert.equal((await linha(id)).status, 'Em Andamento');
    assert.equal((await esperas(id)).length, 0);
    assert.equal((await auditorias(id)).length, 0);
});

T('espera PG: data invalida, no passado ou longe demais e recusada com o codigo certo', async () => {
    const id = await criarChamado('Em Andamento');
    const vai = (retornoPrevisto) => Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto });
    await rejeita(vai('29/12/2026'), 400, 'RETORNO_PECA_INVALIDO');
    await rejeita(vai('2026-02-30'), 400, 'RETORNO_PECA_INVALIDO');
    await rejeita(vai('amanha'), 400, 'RETORNO_PECA_INVALIDO');
    await rejeita(vai(emDias(-1)), 400, 'RETORNO_PECA_PASSADO');
    await rejeita(vai(emDias(400)), 400, 'RETORNO_PECA_LONGE');
    assert.equal((await linha(id)).status, 'Em Andamento');
});

T('espera PG: com a data o chamado passa a aguardar peca, a espera fica aberta e auditada', async () => {
    const id = await criarChamado('Em Andamento');
    const dia = emDias(5);
    const r = await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: dia, peca: '  Placa eletronica  ', origem: 'tela' });
    assert.equal(r.para, 'Aguardando Peça');
    assert.equal(r.espera.retorno_previsto, dia);
    assert.equal(r.espera.peca, 'Placa eletronica');
    assert.equal((await linha(id)).status, 'Aguardando Peça');
    const e = await esperas(id);
    assert.equal(e.length, 1);
    assert.equal(e[0].encerrada_em, null);
    assert.equal(e[0].informado_por, 'u_ep1');
    assert.equal(e[0].origem, 'tela');
    const aud = await auditorias(id);
    assert.equal(aud.length, 1);
    const d = lerJson(aud[0].detalhes_json);
    assert.deepEqual([d.evento, d.de, d.para, d.peca], ['informado', null, dia, 'Placa eletronica']);
});

T('espera PG: aceita a data de hoje e um instante ISO (vira o dia de Brasilia)', async () => {
    const a = await criarChamado('Aberto');
    const r1 = await Ciclo.mudarStatus(db, admin, { id: a, para: 'Aguardando Peça', retornoPrevisto: emDias(0) });
    assert.equal(r1.espera.retorno_previsto, emDias(0));
    const b = await criarChamado('Aberto');
    const instante = new Date(Date.now() + 3 * 86400000).toISOString();
    const r2 = await Ciclo.mudarStatus(db, admin, { id: b, para: 'Aguardando Peça', retornoPrevisto: instante });
    assert.equal(r2.espera.retorno_previsto, diaSP(instante));
});

T('espera PG: ja aguardando peca, mandar o mesmo status com outra data troca a data na mesma linha e audita', async () => {
    const id = await criarChamado('Em Andamento');
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(3), peca: 'Capacitor' });
    const r = await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(9) });
    assert.equal(r.semMudanca, false);
    assert.equal(r.espera.retorno_previsto, emDias(9));
    assert.equal(r.espera.peca, 'Capacitor', 'sem informar a peca, ela continua a mesma');
    assert.equal((await esperas(id)).length, 1, 'continua uma linha so');
    const aud = (await auditorias(id)).map((a) => lerJson(a.detalhes_json));
    assert.equal(aud.length, 2);
    assert.deepEqual([aud[1].evento, aud[1].de, aud[1].para], ['alterado', emDias(3), emDias(9)]);
});

T('espera PG: o mesmo status sem data nao mexe em nada (semMudanca)', async () => {
    const id = await criarChamado('Em Andamento');
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(2) });
    const r = await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça' });
    assert.equal(r.semMudanca, true);
    assert.equal((await auditorias(id)).length, 1);
});

T('espera PG: atualizarRetornoPeca troca a data e exige que o chamado esteja aguardando peca', async () => {
    const id = await criarChamado('Em Andamento');
    await rejeita(Ciclo.atualizarRetornoPeca(db, tec1, { id, retornoPrevisto: emDias(4) }), 409, 'NAO_AGUARDA_PECA');
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(2) });
    const r = await Ciclo.atualizarRetornoPeca(db, tec1, { id, retornoPrevisto: emDias(6), peca: 'Sensor' });
    assert.equal(r.espera.retorno_previsto, emDias(6));
    assert.equal(r.espera.peca, 'Sensor');
    await rejeita(Ciclo.atualizarRetornoPeca(db, tec1, { id, retornoPrevisto: '' }), 400, 'RETORNO_PECA_OBRIGATORIO');
});

T('espera PG: tecnico de outro chamado nao troca a data nem le a espera; o escritorio le', async () => {
    const id = await criarChamado('Em Andamento', 'u_ep1');
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(2) });
    await assert.rejects(Ciclo.atualizarRetornoPeca(db, tec2, { id, retornoPrevisto: emDias(8) }), (e) => e.status === 403);
    await assert.rejects(Ciclo.esperaDoChamado(db, tec2, id), (e) => e.status === 403);
    const meu = await Ciclo.esperaDoChamado(db, tec1, id);
    assert.equal(meu.aberta.retorno_previsto, emDias(2));
    const esc = await Ciclo.esperaDoChamado(db, admin, id);
    assert.equal(esc.historico.length, 1);
    assert.equal(esc.aberta.chamado_id, id);
});

T('espera PG: sair de Aguardando Peca encerra a espera; voltar a aguardar abre outra e o historico guarda as duas', async () => {
    const id = await criarChamado('Em Andamento');
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(2) });
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Em Andamento' });
    let e = await esperas(id);
    assert.equal(e.length, 1);
    assert.ok(e[0].encerrada_em, 'a espera foi encerrada');
    assert.equal(await EsperaPeca.aberta(db, tenant, id), null);
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(7) });
    e = await esperas(id);
    assert.equal(e.length, 2);
    assert.equal(e.filter((x) => x.encerrada_em === null).length, 1, 'so uma aberta por chamado');
    const h = await Ciclo.esperaDoChamado(db, admin, id);
    assert.equal(h.historico.length, 2);
    assert.equal(h.aberta.retorno_previsto, emDias(7));
});

T('espera PG: o banco impede duas esperas abertas do mesmo chamado', async () => {
    const id = await criarChamado('Em Andamento');
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(2) });
    await assert.rejects(db.dbRun(`INSERT INTO chamado_espera_peca (id, tenant_id, chamado_id, retorno_previsto) VALUES ('ep_dup1', ?, ?, CURRENT_DATE)`, [tenant, id]));
});

T('espera PG: o historico do chamado mostra a data informada e a alteracao', async () => {
    const id = await criarChamado('Em Andamento');
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(2) });
    await Ciclo.atualizarRetornoPeca(db, tec1, { id, retornoPrevisto: emDias(5) });
    const h = await Ciclo.historico(db, admin, id);
    const lista = Array.isArray(h) ? h : (h.itens || h.historico || []);
    assert.equal(lista.filter((x) => x.acao === 'retorno_peca_chamado').length, 2);
});

T('espera PG (app tecnico): sem a data a acao e recusada de vez; com a data abre a espera e comenta', async () => {
    const id = await criarChamado('Em Andamento');
    const em = new Date().toISOString();
    const sem = await Campo.sincronizar(db, tec1, [{ uid: 'acao_ep_a1_abcdefgh', tipo: 'status', chamadoId: id, statusVisto: 'Em Andamento', statusNovo: 'Aguardando Peça', em }]);
    assert.equal(sem[0].ok, false);
    assert.equal(sem[0].permanente, true);
    assert.match(sem[0].erro, /data prevista de retorno/i, 'recusou por falta da data, nao por outro motivo');
    assert.equal((await linha(id)).status, 'Em Andamento');
    const com = await Campo.sincronizar(db, tec1, [{ uid: 'acao_ep_a2_abcdefgh', tipo: 'status', chamadoId: id, statusVisto: 'Em Andamento', statusNovo: 'Aguardando Peça', retornoPrevisto: emDias(4), peca: 'Motor', em }]);
    assert.equal(com[0].ok, true, JSON.stringify(com[0]));
    assert.equal((await linha(id)).status, 'Aguardando Peça');
    const e = await EsperaPeca.aberta(db, tenant, id);
    assert.equal(e.retorno_previsto, emDias(4));
    assert.equal(e.origem, 'modo-campo');
    const c = await db.dbAll(`SELECT texto FROM chamado_comentarios WHERE chamado_id = ?`, [id]);
    assert.ok(c.some((x) => /Peça aguardada \(Motor\): retorno previsto para/.test(x.texto)), 'comentario interno com a data');
});

T('espera PG (app tecnico): ja aguardando, so a data nova atualiza; sair encerra a espera', async () => {
    const id = await criarChamado('Em Andamento');
    const em = new Date().toISOString();
    await Campo.sincronizar(db, tec1, [{ uid: 'acao_ep_b1_abcdefgh', tipo: 'status', chamadoId: id, statusVisto: 'Em Andamento', statusNovo: 'Aguardando Peça', retornoPrevisto: emDias(2), em }]);
    const troca = await Campo.sincronizar(db, tec1, [{ uid: 'acao_ep_b2_abcdefgh', tipo: 'status', chamadoId: id, statusVisto: 'Aguardando Peça', statusNovo: 'Aguardando Peça', retornoPrevisto: emDias(6), em }]);
    assert.equal(troca[0].ok, true, JSON.stringify(troca[0]));
    assert.equal((await EsperaPeca.aberta(db, tenant, id)).retorno_previsto, emDias(6));
    const sai = await Campo.sincronizar(db, tec1, [{ uid: 'acao_ep_b3_abcdefgh', tipo: 'status', chamadoId: id, statusVisto: 'Aguardando Peça', statusNovo: 'Em Andamento', em }]);
    assert.equal(sai[0].ok, true, JSON.stringify(sai[0]));
    assert.equal(await EsperaPeca.aberta(db, tenant, id), null);
});

T('espera PG: abrir uma nova espera encerra a anterior que ficou aberta (so uma aberta por chamado)', async () => {
    const id = await criarChamado('Em Andamento');
    const ch = await linha(id);
    const a = await EsperaPeca.abrir(db, tec1, ch, { peca: 'A', retornoPrevisto: emDias(2), origem: 'api' });
    const b = await EsperaPeca.abrir(db, tec1, ch, { peca: 'B', retornoPrevisto: emDias(5), origem: 'api' });
    assert.notEqual(a.id, b.id);
    const e = await esperas(id);
    assert.equal(e.length, 2);
    assert.equal(e.filter((x) => x.encerrada_em === null).length, 1);
    assert.equal((await EsperaPeca.aberta(db, tenant, id)).peca, 'B');
});

T('espera PG: a espera de um tenant nao aparece para outro', async () => {
    const id = await criarChamado('Em Andamento');
    await Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(2) });
    assert.ok(await EsperaPeca.aberta(db, tenant, id));
    assert.equal(await EsperaPeca.aberta(db, 'tnt_outro', id), null);
    assert.equal((await EsperaPeca.historico(db, 'tnt_outro', id)).length, 0);
});

T('espera PG: se gravar a espera falhar, o chamado volta ao status de antes (na tela e no app)', async () => {
    const original = EsperaPeca.abrir;
    EsperaPeca.abrir = async () => { throw Object.assign(new Error('banco indisponivel'), { status: 500 }); };
    try {
        const id = await criarChamado('Em Andamento');
        await assert.rejects(Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', retornoPrevisto: emDias(3) }), /banco indisponivel/);
        assert.equal((await linha(id)).status, 'Em Andamento', 'tela: o status nao pode ficar em Aguardando Peca sem a data');
        assert.equal((await auditorias(id)).length, 0);
        const id2 = await criarChamado('Em Andamento');
        const r = await Campo.sincronizar(db, tec1, [{ uid: 'acao_ep_c1_abcdefgh', tipo: 'status', chamadoId: id2, statusVisto: 'Em Andamento', statusNovo: 'Aguardando Peça', retornoPrevisto: emDias(3), em: new Date().toISOString() }]);
        assert.equal(r[0].ok, false);
        assert.equal((await linha(id2)).status, 'Em Andamento', 'app: idem');
    } finally { EsperaPeca.abrir = original; }
});

T('espera PG: motivoEspera "aprovacao" (aprovacao de orcamento/pecas) dispensa a data e nao abre espera por peca', async () => {
    const id = await criarChamado('Em Andamento');
    const r = await Ciclo.mudarStatus(db, admin, { id, para: 'Aguardando Peça', motivoEspera: 'aprovacao' });
    assert.equal(r.para, 'Aguardando Peça');
    assert.equal((await linha(id)).status, 'Aguardando Peça');
    assert.equal((await esperas(id)).length, 0, 'aprovacao nao e espera por peca');
    assert.equal((await auditorias(id)).length, 0);
    // sair desse status sem espera aberta nao quebra nada
    await Ciclo.mudarStatus(db, admin, { id, para: 'Em Andamento' });
    assert.equal((await linha(id)).status, 'Em Andamento');
    assert.equal((await esperas(id)).length, 0);
});

T('espera PG: qualquer outro motivoEspera continua exigindo a data (so "aprovacao" dispensa)', async () => {
    const id = await criarChamado('Em Andamento');
    for (const motivoEspera of ['peca', 'APROVACAO ', 'sim', '']) {
        await rejeita(Ciclo.mudarStatus(db, tec1, { id, para: 'Aguardando Peça', motivoEspera }), 400, 'RETORNO_PECA_OBRIGATORIO');
    }
    assert.equal((await linha(id)).status, 'Em Andamento');
    assert.equal((await esperas(id)).length, 0);
});
