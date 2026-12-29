'use strict';
// R1 em PostgreSQL de verdade: reagendamento da visita do chamado com aceite da outra parte.
// Sem TEST_DATABASE_URL os testes sao pulados.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Reag, Push, Msgs;
const tenant = 'tnt_default';
let n = 7000;
const novoId = () => 'ch_rg' + (++n);
const pushes = [];
const mensagens = [];
const emails = [];
const originais = {};

// 28/12/2026 10:00 em Brasilia
const AGORA = new Date('2026-12-28T13:00:00Z');
const H = 3600000;
const em = (horas) => new Date(AGORA.getTime() + horas * H);
const ctxTec = { tenantId: tenant, usuarioId: 'u_rg1', nome: 'Tec Reag', papel: 'tech' };
const ctxOutroTec = { tenantId: tenant, usuarioId: 'u_rg2', nome: 'Outro Tec', papel: 'tech' };
const ctxCli = { tenantId: tenant, clienteId: 'cli_rg1', nome: 'Maria Cliente', papel: 'cliente' };
const ctxOutroCli = { tenantId: tenant, clienteId: 'cli_rg2', nome: 'Joao Outro', papel: 'cliente' };
const ctxAdmin = { tenantId: tenant, usuarioId: 'u_rgadm', nome: 'Admin Reag', papel: 'admin' };

/** Chamado do cliente 1, tecnico 1, com visita daqui a `daqui` horas (duas horas de duracao). */
async function cenario({ status = 'Aberto', daqui = 50, statusVisita = 'agendado', semVisita = false } = {}) {
    const id = novoId();
    await db.dbRun(`DELETE FROM agenda_tecnico WHERE tecnico_id IN ('u_rg1', 'u_rg2')`);
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero, tenant_id) VALUES (?, 'cli_rg1', 'u_rg1', 'Split sem gelar', ?, ?, ?)`, [id, status, n, tenant]);
    let ag = null;
    if (!semVisita) {
        ag = 'ag_' + id;
        await db.dbRun(`INSERT INTO agenda_tecnico (id, tenant_id, tecnico_id, chamado_id, tipo, titulo, inicio, fim, status) VALUES (?, ?, 'u_rg1', ?, 'atendimento', 'Visita', ?, ?, ?)`,
            [ag, tenant, id, em(daqui), em(daqui + 2), statusVisita]);
    }
    return { id, ag };
}
const visita = (ag) => db.dbGet(`SELECT inicio, fim, status FROM agenda_tecnico WHERE id = ?`, [ag]);
const pedido = (id) => db.dbGet(`SELECT * FROM chamado_reagendamentos WHERE id = ?`, [id]);
const comentarios = (id) => db.dbAll(`SELECT texto FROM chamado_comentarios WHERE chamado_id = ? ORDER BY created_at, id`, [id]);
const auditoria = (id, acao) => db.dbAll(`SELECT user_id FROM logs_auditoria WHERE acao = ? AND entidade_id = ?`, [acao, id]);
const portalNotifs = (cliUser) => db.dbAll(`SELECT titulo, mensagem, link FROM portal_notifications WHERE portal_user_id = ? ORDER BY created_at, id`, [cliUser]);
const pushDe = (id) => pushes.filter((p) => p.payload.tag === 'reagend-' + id);
const msgDe = (id) => mensagens.filter((m) => String(m.referencia).startsWith('reagend:' + id));
const falha = async (fn, status, code) => {
    await assert.rejects(fn, (e) => { assert.equal(e.status, status, `status ${e.status} ${e.message}`); if (code) assert.equal(e.code, code); return true; });
};
const mesmoInstante = (a, b) => assert.equal(new Date(a).getTime(), new Date(b).getTime());

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Reag = require('../services/chamados/reagendamento');
    Push = require('../services/PushService');
    Msgs = require('../services/mensagens');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_rg1', 'Cliente Reag Um', 'Cliente Reag Um', 'Rua A, 1')`);
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_rg2', 'Cliente Reag Dois', 'Cliente Reag Dois', 'Rua B, 2')`);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES ('u_rg1', 'Tec Reag', 'Tec Reag', 'tech', 1)`);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES ('u_rg2', 'Outro Tec', 'Outro Tec', 'tech', 1)`);
    await db.dbRun(`INSERT INTO portal_users (id, cliente_id, email, password_hash, nome) VALUES ('pu_rg1', 'cli_rg1', 'maria@reag.test', 'x', 'Maria Cliente')`);
    await db.dbRun(`INSERT INTO portal_users (id, cliente_id, email, password_hash, nome, ativo) VALUES ('pu_rg1b', 'cli_rg1', 'inativo@reag.test', 'x', 'Inativo', 0)`);
    originais.avisar = Push.avisarSemErro;
    originais.enviar = Msgs.enviar;
    Push.avisarSemErro = async (_db, usuarioId, payload) => { pushes.push({ usuarioId, payload }); };
    Msgs.enviar = async (_db, p) => { mensagens.push(p); return { ok: true }; };
    Reag._usarMailer(async (m) => { emails.push(m); return { mode: 'teste' }; });
    process.env.CHAMADOS_AVISOS_EMAIL = 'equipe@exemplo.test';
});
after(async () => {
    if (Push) Push.avisarSemErro = originais.avisar;
    if (Msgs) Msgs.enviar = originais.enviar;
    Reag && Reag._usarMailer(null);
    delete process.env.CHAMADOS_AVISOS_EMAIL;
    if (banco) await banco.descartar();
});

T('reagendamento PG: o tecnico propoe, a visita nao muda e o cliente, o portal e o escritorio sao avisados', async () => {
    const { id, ag } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });
    assert.equal(r.status, 'pendente');
    assert.equal(r.propostoPorPapel, 'tecnico');
    mesmoInstante(r.novoInicio, em(75));
    mesmoInstante(r.novoFim, em(77)); // mantem a duracao de duas horas
    mesmoInstante(r.expiraEm, em(48));
    const v = await visita(ag);
    mesmoInstante(v.inicio, em(50)); // so muda no aceite
    assert.match((await comentarios(id)).map((c) => c.texto).join('|'), /Reagendamento proposto \(técnico\).*Peca nao chegou/);
    assert.equal((await auditoria(id, 'reagendamento_proposto')).length, 1);
    const notifs = await portalNotifs('pu_rg1');
    assert.equal(notifs.filter((x) => x.link === `tickets.html?id=${id}`).length, 1, 'so o usuario ativo recebe');
    assert.equal((await portalNotifs('pu_rg1b')).length, 0);
    const m = msgDe(r.id);
    assert.equal(m.length, 1);
    assert.equal(m[0].modelo, 'reagendamento_proposta');
    assert.equal(m[0].cliente_id, 'cli_rg1');
    assert.match(m[0].dados.quem, /^O técnico Tec/);
    assert.equal(pushDe(id).length, 0, 'quem propoe nao recebe push');
    const mail = emails.filter((e) => e.html.includes('Split sem gelar') && e.subject.includes('proposto'));
    assert.equal(mail.length, 1);
    assert.equal(mail[0].to, 'equipe@exemplo.test');
});

T('reagendamento PG: o cliente aceita a proposta do tecnico e a visita e remarcada de verdade', async () => {
    const { id, ag } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });
    const antesPush = pushDe(id).length;
    const resp = await Reag.responder(db, ctxCli, { id: r.id, aceitar: true }, { agora: AGORA });
    assert.equal(resp.pedido.status, 'aceito');
    assert.equal(resp.pedido.respostaPorNome, 'Maria Cliente');
    const v = await visita(ag);
    mesmoInstante(v.inicio, em(75));
    mesmoInstante(v.fim, em(77));
    assert.equal((await auditoria(id, 'reagendamento_aceito')).length, 1);
    assert.match((await comentarios(id)).map((c) => c.texto).join('|'), /Reagendamento aceito \(cliente\)/);
    const push = pushDe(id).slice(antesPush);
    assert.equal(push.length, 1);
    assert.equal(push[0].usuarioId, 'u_rg1');
    assert.equal(push[0].payload.titulo, 'Reagendamento aceito');
    assert.equal(msgDe(r.id).filter((x) => x.modelo === 'reagendamento_resposta').length, 0, 'o cliente acabou de responder: nao se avisa de volta');
    // a mesma proposta nao responde duas vezes
    await falha(() => Reag.responder(db, ctxCli, { id: r.id, aceitar: true }, { agora: AGORA }), 409, 'JA_RESPONDIDO');
});

T('reagendamento PG: o cliente propoe e o tecnico responsavel aceita; o cliente e avisado pelo portal e pela mensagem', async () => {
    const { id, ag } = await cenario();
    const r = await Reag.propor(db, ctxCli, { chamadoId: id, inicio: em(100), fim: em(103), motivo: 'Viagem de trabalho' }, { agora: AGORA });
    assert.equal(r.propostoPorPapel, 'cliente');
    mesmoInstante(r.novoFim, em(103));
    assert.equal(pushDe(id).length, 1, 'o tecnico recebe o pedido');
    assert.equal(pushDe(id)[0].payload.titulo, 'Pedido de reagendamento');
    const antes = (await portalNotifs('pu_rg1')).length;
    await Reag.responder(db, ctxTec, { id: r.id, aceitar: true }, { agora: AGORA });
    mesmoInstante((await visita(ag)).inicio, em(100));
    mesmoInstante((await visita(ag)).fim, em(103));
    const resposta = msgDe(r.id).filter((x) => x.modelo === 'reagendamento_resposta');
    assert.equal(resposta.length, 1);
    assert.equal(resposta[0].dados.resultado, 'aceito');
    assert.equal((await portalNotifs('pu_rg1')).length, antes + 1);
});

T('reagendamento PG: so a outra parte responde; quem pediu, o escritorio e quem nao tem a ver com o chamado nao', async () => {
    const { id } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Imprevisto' }, { agora: AGORA });
    await falha(() => Reag.responder(db, ctxTec, { id: r.id, aceitar: true }, { agora: AGORA }), 403, 'MESMA_PARTE');
    await falha(() => Reag.responder(db, ctxAdmin, { id: r.id, aceitar: true }, { agora: AGORA }), 403, 'SO_PARTES');
    await falha(() => Reag.responder(db, ctxOutroCli, { id: r.id, aceitar: true }, { agora: AGORA }), 404, 'CHAMADO');
    const { id: id2 } = await cenario();
    const r2 = await Reag.propor(db, ctxCli, { chamadoId: id2, inicio: em(75), motivo: 'Imprevisto' }, { agora: AGORA });
    await falha(() => Reag.responder(db, ctxOutroTec, { id: r2.id, aceitar: true }, { agora: AGORA }), 403, 'NAO_RESPONSAVEL');
    await falha(() => Reag.propor(db, ctxAdmin, { chamadoId: id, inicio: em(80), motivo: 'Em nome de alguem' }, { agora: AGORA }), 403, 'SO_PARTES');
    await falha(() => Reag.propor(db, ctxOutroTec, { chamadoId: id, inicio: em(80), motivo: 'Nao e meu' }, { agora: AGORA }), 403, 'NAO_RESPONSAVEL');
    await falha(() => Reag.propor(db, ctxOutroCli, { chamadoId: id, inicio: em(80), motivo: 'Nao e meu' }, { agora: AGORA }), 404, 'CHAMADO');
    assert.equal((await pedido(r.id)).status, 'pendente');
});

T('reagendamento PG: recusar mantem a visita e pode trazer contraproposta, que vira o novo pedido pendente', async () => {
    const { id, ag } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });
    const resp = await Reag.responder(db, ctxCli, { id: r.id, aceitar: false, motivo: 'Nao estarei', contraproposta: { inicio: em(120), motivo: 'Prefiro esse dia' } }, { agora: AGORA });
    assert.equal(resp.pedido.status, 'recusado');
    assert.equal(resp.pedido.respostaMotivo, 'Nao estarei');
    mesmoInstante((await visita(ag)).inicio, em(50));
    assert.ok(resp.contraproposta);
    assert.equal(resp.contraproposta.status, 'pendente');
    assert.equal(resp.contraproposta.propostoPorPapel, 'cliente');
    assert.equal(resp.contraproposta.contraDe, r.id);
    mesmoInstante(resp.contraproposta.novoInicio, em(120));
    // o tecnico (quem fez o primeiro pedido) responde a contraproposta
    const fim = await Reag.responder(db, ctxTec, { id: resp.contraproposta.id, aceitar: true }, { agora: AGORA });
    assert.equal(fim.pedido.status, 'aceito');
    mesmoInstante((await visita(ag)).inicio, em(120));
    assert.equal((await auditoria(id, 'reagendamento_recusado')).length, 1);
    // recusa simples, sem contraproposta
    const { id: id2, ag: ag2 } = await cenario();
    const r2 = await Reag.propor(db, ctxCli, { chamadoId: id2, inicio: em(75), motivo: 'Outro dia' }, { agora: AGORA });
    const simples = await Reag.responder(db, ctxTec, { id: r2.id, aceitar: false }, { agora: AGORA });
    assert.equal(simples.contraproposta, null);
    mesmoInstante((await visita(ag2)).inicio, em(50));
    assert.equal(pushDe(id2).filter((p) => p.payload.titulo === 'Reagendamento recusado').length, 0, 'quem recusou nao recebe');
    assert.equal(msgDe(r2.id).filter((x) => x.dados.resultado === 'recusado').length, 1, 'o cliente e avisado da recusa do tecnico');
});

T('reagendamento PG: contraproposta invalida nao desfaz a recusa e explica o problema', async () => {
    const { id } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });
    await assert.rejects(() => Reag.responder(db, ctxCli, { id: r.id, aceitar: false, contraproposta: { inicio: em(1) } }, { agora: AGORA }),
        (e) => { assert.equal(e.status, 400); assert.equal(e.code, 'DATA_PASSADA'); assert.equal(e.recusado, true); return true; });
    assert.equal((await pedido(r.id)).status, 'recusado');
});

T('reagendamento PG: cancelar so por quem pediu ou pelo escritorio, e depois da para pedir de novo', async () => {
    const { id } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Imprevisto' }, { agora: AGORA });
    await falha(() => Reag.cancelar(db, ctxCli, { id: r.id }, { agora: AGORA }), 403, 'NAO_E_SEU');
    const c = await Reag.cancelar(db, ctxTec, { id: r.id, motivo: 'Resolvi' }, { agora: AGORA });
    assert.equal(c.status, 'cancelado');
    await falha(() => Reag.cancelar(db, ctxTec, { id: r.id }, { agora: AGORA }), 409, 'JA_RESPONDIDO');
    const r2 = await Reag.propor(db, ctxCli, { chamadoId: id, inicio: em(90), motivo: 'Mudei de ideia' }, { agora: AGORA });
    const adm = await Reag.cancelar(db, ctxAdmin, { id: r2.id, motivo: 'Parado' }, { agora: AGORA });
    assert.equal(adm.status, 'cancelado');
    assert.match((await comentarios(id)).map((x) => x.texto).join('|'), /cancelado pelo escritório/);
    assert.equal((await auditoria(id, 'reagendamento_cancelado')).length, 2);
});

T('reagendamento PG: regras do pedido (motivo, antecedencia, horizonte, data igual, conflito, um pendente por chamado)', async () => {
    const { id, ag } = await cenario();
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: '  ' }, { agora: AGORA }), 400, 'MOTIVO');
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: id, inicio: null, motivo: 'Motivo valido' }, { agora: AGORA }), 400, 'DATAS');
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(1.5), motivo: 'Motivo valido' }, { agora: AGORA }), 400, 'DATA_PASSADA');
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(24 * 91), motivo: 'Motivo valido' }, { agora: AGORA }), 400, 'DATA_LONGE');
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(50), motivo: 'Motivo valido' }, { agora: AGORA }), 400, 'IGUAL');
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(80), fim: em(79), motivo: 'Motivo valido' }, { agora: AGORA }), 400, 'DATAS');
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(80), fim: em(80.1), motivo: 'Motivo valido' }, { agora: AGORA }), 400, 'DATAS');
    // conflito com outro compromisso do tecnico
    await db.dbRun(`INSERT INTO agenda_tecnico (id, tenant_id, tecnico_id, tipo, titulo, inicio, fim, status) VALUES (?, ?, 'u_rg1', 'bloqueio', 'Treinamento', ?, ?, 'agendado')`, ['ag_bloq_' + id, tenant, em(80), em(84)]);
    await falha(() => Reag.propor(db, ctxCli, { chamadoId: id, inicio: em(81), motivo: 'Motivo valido' }, { agora: AGORA }), 409, 'CONFLITO');
    // a propria visita nao conta como conflito: remarcar para um horario que se sobrepoe a atual funciona
    const ok = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(51), motivo: 'Meia hora depois' }, { agora: AGORA });
    assert.equal(ok.status, 'pendente');
    await assert.rejects(() => Reag.propor(db, ctxCli, { chamadoId: id, inicio: em(90), motivo: 'Outro pedido' }, { agora: AGORA }),
        (e) => { assert.equal(e.code, 'JA_PENDENTE'); assert.match(e.message, /aguardando resposta/); return true; });
    // sem a checagem previa (corrida), o indice unico barra o segundo com a sua propria mensagem
    const cego = { ...db, dbGet: (sql, p) => (/FROM chamado_reagendamentos WHERE chamado_id = \? AND/.test(sql) ? Promise.resolve(undefined) : db.dbGet(sql, p)) };
    await assert.rejects(() => Reag.propor(cego, ctxCli, { chamadoId: id, inicio: em(90), motivo: 'Outro pedido' }, { agora: AGORA }),
        (e) => { assert.equal(e.status, 409); assert.equal(e.code, 'JA_PENDENTE'); assert.match(e.message, /acabou de ser registrado/); return true; });
    assert.equal((await db.dbAll(`SELECT id FROM chamado_reagendamentos WHERE chamado_id = ?`, [id])).length, 1);
    void ag;
});

T('reagendamento PG: dois pedidos ao mesmo tempo, so um vale (indice unico de pendente)', async () => {
    const { id } = await cenario();
    const res = await Promise.allSettled([
        Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Primeiro pedido' }, { agora: AGORA }),
        Reag.propor(db, ctxCli, { chamadoId: id, inicio: em(90), motivo: 'Segundo pedido' }, { agora: AGORA }),
    ]);
    assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
    const rejeitado = res.find((r) => r.status === 'rejected');
    assert.equal(rejeitado.reason.status, 409);
    assert.equal(rejeitado.reason.code, 'JA_PENDENTE');
});

T('reagendamento PG: sem visita, visita iniciada, visita perto demais e chamado encerrado nao reagendam', async () => {
    const sem = await cenario({ semVisita: true });
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: sem.id, inicio: em(75), motivo: 'Motivo valido' }, { agora: AGORA }), 409, 'SEM_VISITA');
    const iniciada = await cenario({ statusVisita: 'em_andamento', daqui: -1 });
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: iniciada.id, inicio: em(75), motivo: 'Motivo valido' }, { agora: AGORA }), 409, 'VISITA_INICIADA');
    const perto = await cenario({ daqui: 1 });
    await falha(() => Reag.propor(db, ctxCli, { chamadoId: perto.id, inicio: em(75), motivo: 'Motivo valido' }, { agora: AGORA }), 409, 'MUITO_CEDO');
    for (const st of ['Resolvido', 'Fechado', 'Cancelado']) {
        const c = await cenario({ status: st });
        await falha(() => Reag.propor(db, ctxTec, { chamadoId: c.id, inicio: em(75), motivo: 'Motivo valido' }, { agora: AGORA }), 409, 'CHAMADO_ENCERRADO');
    }
    await falha(() => Reag.propor(db, ctxTec, { chamadoId: 'ch_nao_existe', inicio: em(75), motivo: 'Motivo valido' }, { agora: AGORA }), 404, 'CHAMADO');
});

T('reagendamento PG: o horario pedido e conferido de novo no aceite; se o tecnico ficou ocupado a proposta continua pendente', async () => {
    const { id, ag } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });
    await db.dbRun(`INSERT INTO agenda_tecnico (id, tenant_id, tecnico_id, tipo, titulo, inicio, fim, status) VALUES (?, ?, 'u_rg1', 'bloqueio', 'Outro compromisso', ?, ?, 'agendado')`, ['ag_bloq_' + id, tenant, em(74), em(78)]);
    await assert.rejects(() => Reag.responder(db, ctxCli, { id: r.id, aceitar: true }, { agora: AGORA }),
        (e) => { assert.equal(e.status, 409); assert.equal(e.code, 'CONFLITO'); assert.match(e.message, /Recuse e proponha outra data/); return true; });
    assert.equal((await pedido(r.id)).status, 'pendente');
    mesmoInstante((await visita(ag)).inicio, em(50));
    // recusar continua possivel
    const resp = await Reag.responder(db, ctxCli, { id: r.id, aceitar: false, motivo: 'Tecnico ocupado' }, { agora: AGORA });
    assert.equal(resp.pedido.status, 'recusado');
});

T('reagendamento PG: se a visita mudou antes da resposta, o pedido cai e pede um novo', async () => {
    const { id, ag } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });
    await db.dbRun(`UPDATE agenda_tecnico SET inicio = ?, fim = ? WHERE id = ?`, [em(60), em(62), ag]);
    await falha(() => Reag.responder(db, ctxCli, { id: r.id, aceitar: true }, { agora: AGORA }), 409, 'VISITA_MUDOU');
    assert.equal((await pedido(r.id)).status, 'cancelado');
    mesmoInstante((await visita(ag)).inicio, em(60));
});

T('reagendamento PG: pedido vence em 48 h ou 1 h antes da visita; responder depois do prazo expira; a rotina avisa quem pediu', async () => {
    const perto = await cenario({ daqui: 10 });
    const r1 = await Reag.propor(db, ctxTec, { chamadoId: perto.id, inicio: em(30), motivo: 'Imprevisto' }, { agora: AGORA });
    mesmoInstante(r1.expiraEm, em(9)); // 1 h antes da visita atual, antes das 48 h
    await falha(() => Reag.responder(db, ctxCli, { id: r1.id, aceitar: true }, { agora: em(9.5) }), 409, 'EXPIRADO');
    assert.equal((await pedido(r1.id)).status, 'expirado');

    const longe = await cenario({ daqui: 200 });
    const r2 = await Reag.propor(db, ctxCli, { chamadoId: longe.id, inicio: em(220), motivo: 'Viagem' }, { agora: AGORA });
    mesmoInstante(r2.expiraEm, em(48));
    const antes = pushDe(longe.id).length;
    const r = await Reag.expirar(db, { agora: em(49) });
    assert.ok(r.expirados >= 1);
    assert.equal((await pedido(r2.id)).status, 'expirado');
    assert.equal((await auditoria(longe.id, 'reagendamento_expirado')).length, 1);
    const novos = pushDe(longe.id).slice(antes);
    assert.equal(novos.length, 0, 'o tecnico nao pediu: quem pediu (o cliente) e que e avisado');
    assert.equal(msgDe(r2.id).filter((x) => x.dados.resultado === 'vencido sem resposta').length, 1);
    // rodar de novo nao repete
    assert.equal((await Reag.expirar(db, { agora: em(50) })).expirados, 0);
    // do tecnico: quem pediu e o tecnico, o aviso vai para ele
    const outra = await cenario({ daqui: 200 });
    await Reag.propor(db, ctxTec, { chamadoId: outra.id, inicio: em(220), motivo: 'Viagem' }, { agora: AGORA });
    await Reag.expirar(db, { agora: em(49) });
    assert.equal(pushDe(outra.id).filter((p) => p.payload.titulo === 'Pedido de reagendamento venceu').length, 1);
});

T('reagendamento PG: doChamado diz a cada parte o que ela pode fazer', async () => {
    const { id } = await cenario();
    let e = await Reag.doChamado(db, ctxTec, id, { agora: AGORA });
    assert.equal(e.podeSolicitar, true);
    assert.equal(e.podeResponder, false);
    assert.equal(e.pendente, null);
    assert.equal(e.visita.status, 'agendado');
    e = await Reag.doChamado(db, ctxOutroTec, id, { agora: AGORA });
    assert.equal(e.podeSolicitar, false, 'tecnico que nao e o responsavel');
    e = await Reag.doChamado(db, ctxAdmin, id, { agora: AGORA });
    assert.equal(e.podeSolicitar, false, 'escritorio nao pede');
    await falha(() => Reag.doChamado(db, ctxOutroCli, id, { agora: AGORA }), 404, 'CHAMADO');

    await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });
    const tec = await Reag.doChamado(db, ctxTec, id, { agora: AGORA });
    assert.deepEqual([tec.podeSolicitar, tec.podeResponder, tec.podeCancelar], [false, false, true]);
    const cli = await Reag.doChamado(db, ctxCli, id, { agora: AGORA });
    assert.deepEqual([cli.podeSolicitar, cli.podeResponder, cli.podeCancelar], [false, true, false]);
    assert.equal(cli.pendente.propostoPorPapel, 'tecnico');
    const adm = await Reag.doChamado(db, ctxAdmin, id, { agora: AGORA });
    assert.deepEqual([adm.podeSolicitar, adm.podeResponder, adm.podeCancelar], [false, false, true]);
    assert.equal(adm.historico.length, 1);
    // depois do prazo ninguem responde mais
    const vencido = await Reag.doChamado(db, ctxCli, id, { agora: em(49) });
    assert.equal(vencido.podeResponder, false);
});

T('reagendamento PG: o pedido e o chamado ficam no tenant certo', async () => {
    const { id } = await cenario();
    const r = await Reag.propor(db, ctxTec, { chamadoId: id, inicio: em(75), motivo: 'Peca nao chegou' }, { agora: AGORA });
    const outro = { ...ctxCli, tenantId: 'tnt_outro' };
    await falha(() => Reag.responder(db, outro, { id: r.id, aceitar: true }, { agora: AGORA }), 404, 'PEDIDO');
    await falha(() => Reag.doChamado(db, outro, id, { agora: AGORA }), 404, 'CHAMADO');
    assert.equal((await pedido(r.id)).status, 'pendente');
});

test('travas no codigo: constantes, quem responde e a migracao 004', () => {
    const ler = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
    const src = ler('services', 'chamados', 'reagendamento.js');
    assert.match(src, /const ANTECEDENCIA_MIN_H = 2;/);
    assert.match(src, /const VALIDADE_H = 48;/);
    assert.match(src, /const HORIZONTE_DIAS = 90;/);
    assert.match(src, /if \(quem === r\.proposto_por_papel\) throw erro\(403,/);
    assert.match(src, /Agenda\.atualizar\(db, tenant, bloco\.id, \{ inicio: r\.novo_inicio, fim: r\.novo_fim, avisar_cliente: false \}, SISTEMA/);
    const sql = ler('db', 'migracoes', '004-reagendamento-chamado.sql');
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS ux_reagendamento_pendente ON chamado_reagendamentos \(chamado_id\) WHERE status = 'pendente'/);
    assert.match(sql, /CHECK \(status IN \('pendente', 'aceito', 'recusado', 'cancelado', 'expirado'\)\)/);
    const ag = ler('services', 'agendamentos.js');
    assert.match(ag, /'chamados\.reagendamento_expira', \(db\) => require\('\.\/chamados\/reagendamento'\)\.expirar\(db\)/);
    const msgs = ler('services', 'mensagens.js');
    assert.match(msgs, /reagendamento_proposta: \{/);
    assert.match(msgs, /reagendamento_resposta: \{/);
});
