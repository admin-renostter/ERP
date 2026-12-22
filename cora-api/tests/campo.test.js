// Modo campo: ações feitas sem sinal chegam em lote, sem duplicar e respeitando conflito.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Campo;
const tec = { usuarioId: 'u_tec1', nome: 'Téc Um', papel: 'tech', tenantId: 'tnt_default' };
const outro = { usuarioId: 'u_tec2', nome: 'Téc Dois', papel: 'tech', tenantId: 'tnt_default' };
const adm = { usuarioId: 'u_adm', nome: 'Admin', papel: 'admin', tenantId: 'tnt_default' };
const FOTO = 'data:image/jpeg;base64,' + 'A'.repeat(200);
let n = 0; const uid = () => 'acao_' + (++n) + '_abcdefgh';

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Campo = require('../services/campo/CampoService');
    for (const [id, nome] of [['u_tec1', 'Téc Um'], ['u_tec2', 'Téc Dois'], ['u_adm', 'Admin']]) {
        await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES (?, ?, ?, ?, 'tech', 'x')`, [id, nome, nome, id + '@x.com']);
    }
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_c1', 'Cliente Campo Ltda', 'Campo', 'Rua A, 10')`);
    for (const [id, tecnico, status] of [['ch_c1', 'u_tec1', 'Aberto'], ['ch_c2', 'u_tec1', 'Em Andamento'], ['ch_c3', 'u_tec2', 'Aberto'], ['ch_c4', 'u_tec1', 'Fechado']]) {
        await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero) VALUES (?, 'cli_c1', ?, ?, ?, ?)`, [id, tecnico, 'Chamado ' + id, status, 'CH-' + id]);
    }
});
after(async () => { if (banco) await banco.descartar(); });

T('meus: só os abertos do técnico, com cliente e comentários', async () => {
    const r = await Campo.meus(db, tec);
    assert.deepEqual(r.chamados.map((c) => c.id).sort(), ['ch_c1', 'ch_c2']);
    assert.equal(r.chamados[0].cliente, 'Campo');
    assert.ok(r.geradoEm);
});

T('comentário entra uma única vez mesmo se o aparelho reenviar', async () => {
    const a = { uid: uid(), tipo: 'comentario', chamadoId: 'ch_c1', texto: 'Cheguei no local', em: new Date(Date.now() - 3600000).toISOString() };
    const r1 = await Campo.sincronizar(db, tec, [a]);
    const r2 = await Campo.sincronizar(db, tec, [a]);
    assert.equal(r1[0].ok, true);
    assert.equal(r2[0].repetida, true);
    const c = await db.dbAll(`SELECT * FROM chamado_comentarios WHERE chamado_id = 'ch_c1'`);
    assert.equal(c.length, 1);
    assert.equal(JSON.parse(c[0].dados_json).origem, 'modo-campo');
});

T('foto vira comentário com anexo; foto inválida ou grande é recusada de vez', async () => {
    const ok = await Campo.sincronizar(db, tec, [{ uid: uid(), tipo: 'foto', chamadoId: 'ch_c1', texto: 'Placa', fotos: [FOTO] }]);
    assert.equal(ok[0].ok, true);
    const c = await db.dbGet(`SELECT dados_json FROM chamado_comentarios WHERE texto = 'Placa'`);
    assert.equal(JSON.parse(c.dados_json).attachment, FOTO);
    const ruim = await Campo.sincronizar(db, tec, [{ uid: uid(), tipo: 'foto', chamadoId: 'ch_c1', fotos: ['http://x/y.jpg'] }]);
    assert.deepEqual([ruim[0].ok, ruim[0].permanente], [false, true]);
    const grande = await Campo.sincronizar(db, tec, [{ uid: uid(), tipo: 'foto', chamadoId: 'ch_c1', fotos: ['data:image/jpeg;base64,' + 'A'.repeat(300 * 1024)] }]);
    assert.deepEqual([grande[0].ok, grande[0].permanente], [false, true]);
});

T('status muda quando o chamado ainda está como o técnico viu; Resolvido inicia a garantia', async () => {
    const r = await Campo.sincronizar(db, tec, [{ uid: uid(), tipo: 'status', chamadoId: 'ch_c2', statusVisto: 'Em Andamento', statusNovo: 'Resolvido', em: new Date(Date.now() - 600000).toISOString(), offline: true }]);
    assert.deepEqual([r[0].ok, r[0].conflito, r[0].statusAtual], [true, undefined, 'Resolvido']);
    const ch = await db.dbGet(`SELECT status, data_conclusao, data_garantia_fim FROM chamados WHERE id = 'ch_c2'`);
    assert.equal(ch.status, 'Resolvido');
    assert.ok(ch.data_conclusao && ch.data_garantia_fim);
    const log = await db.dbGet(`SELECT acao FROM logs_auditoria WHERE entidade_id = 'ch_c2'`);
    assert.equal(log.acao, 'status_chamado');
});

T('conflito: se o escritório já mudou, o status NÃO muda e fica um comentário interno', async () => {
    await db.dbRun(`UPDATE chamados SET status = 'Aguardando Peça' WHERE id = 'ch_c1'`);
    const r = await Campo.sincronizar(db, tec, [{ uid: uid(), tipo: 'status', chamadoId: 'ch_c1', statusVisto: 'Aberto', statusNovo: 'Resolvido' }]);
    assert.deepEqual([r[0].ok, r[0].conflito, r[0].statusAtual], [true, true, 'Aguardando Peça']);
    assert.equal((await db.dbGet(`SELECT status FROM chamados WHERE id = 'ch_c1'`)).status, 'Aguardando Peça');
    const c = await db.dbGet(`SELECT interno, texto FROM chamado_comentarios WHERE texto LIKE 'Sem sinal%'`);
    assert.ok(c && String(c.interno) !== '0');
});

T('segurança: não mexe em chamado de outro técnico nem usa status do escritório', async () => {
    const r = await Campo.sincronizar(db, outro, [{ uid: uid(), tipo: 'comentario', chamadoId: 'ch_c1', texto: 'x' }]);
    assert.deepEqual([r[0].ok, r[0].permanente], [false, true]);
    const f = await Campo.sincronizar(db, tec, [{ uid: uid(), tipo: 'status', chamadoId: 'ch_c1', statusVisto: 'Aguardando Peça', statusNovo: 'Fechado' }]);
    assert.equal(f[0].ok, false);
    const a = await Campo.sincronizar(db, adm, [{ uid: uid(), tipo: 'comentario', chamadoId: 'ch_c3', texto: 'admin pode' }]);
    assert.equal(a[0].ok, true);
});

T('lote: uma ação ruim não impede as outras; uid inválido e lote vazio são recusados', async () => {
    const r = await Campo.sincronizar(db, tec, [
        { uid: uid(), tipo: 'comentario', chamadoId: 'nao_existe', texto: 'x' },
        { uid: uid(), tipo: 'comentario', chamadoId: 'ch_c2', texto: 'segue' },
        { uid: 'curto', tipo: 'comentario', chamadoId: 'ch_c2', texto: 'x' }]);
    assert.deepEqual(r.map((x) => x.ok), [false, true, false]);
    await assert.rejects(Campo.sincronizar(db, tec, []), /Nada/);
    await assert.rejects(Campo.sincronizar(db, tec, Array.from({ length: 51 }, () => ({}))), /Muitas/);
});
