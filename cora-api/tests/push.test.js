// Avisos push no navegador: inscrição por aparelho, envio, limpeza de aparelho morto.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Push;
const ins = (n) => ({ endpoint: `https://push.example.com/send/${n}`, keys: { p256dh: 'BPk' + n, auth: 'au' + n } });

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Push = require('../services/PushService');
});
after(async () => { Push && Push._usarRemetente(null); if (banco) await banco.descartar(); });

T('desligado sem chaves VAPID: nada é enviado nem consultado', async () => {
    delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
    assert.equal(Push.configurado(), false);
    assert.deepEqual(await Push.avisarUsuario(db, 'u1', { titulo: 'x' }), { enviados: 0, removidos: 0, falhas: 0 });
});

T('inscrição valida o endpoint, é única por aparelho e muda de dono ao reinscrever', async () => {
    await assert.rejects(Push.inscrever(db, { usuarioId: 'u1', inscricao: { endpoint: 'http://inseguro', keys: { p256dh: 'a', auth: 'b' } } }), /inválida/);
    await assert.rejects(Push.inscrever(db, { usuarioId: 'u1', inscricao: { endpoint: 'https://x.test/1', keys: {} } }), /inválida/);
    await assert.rejects(Push.inscrever(db, { usuarioId: null, inscricao: ins(1) }), /não identificado/);
    const a = await Push.inscrever(db, { usuarioId: 'u1', inscricao: ins(1), userAgent: 'Chrome' });
    const b = await Push.inscrever(db, { usuarioId: 'u2', inscricao: ins(1), userAgent: 'Chrome' });
    assert.equal(a.id, b.id);
    assert.equal((await Push.minhas(db, 'u1')).length, 0, 'o aparelho passou para u2');
    assert.equal((await Push.minhas(db, 'u2')).length, 1);
});

T('envio com remetente falso: texto limpo e limitado, vai para todos os aparelhos do usuário', async () => {
    await Push.inscrever(db, { usuarioId: 'u3', inscricao: ins(31) });
    await Push.inscrever(db, { usuarioId: 'u3', inscricao: ins(32) });
    const chamadas = [];
    Push._usarRemetente(async (i, texto) => { chamadas.push([i.endpoint, JSON.parse(texto)]); });
    const r = await Push.avisarUsuario(db, 'u3', { titulo: 'Novo chamado', texto: 'x'.repeat(500), url: 'tech/tickets.html', tag: 'chamado-1' });
    assert.equal(r.enviados, 2);
    assert.equal(chamadas.length, 2);
    assert.equal(chamadas[0][1].titulo, 'Novo chamado');
    assert.equal(chamadas[0][1].texto.length, 180);
    assert.equal((await db.dbGet(`SELECT ultimo_envio_em FROM push_inscricoes WHERE usuario_id = 'u3' LIMIT 1`)).ultimo_envio_em !== null, true);
});

T('aparelho que o navegador recusa (410) é apagado; erro de rede só conta falha até 5', async () => {
    await Push.inscrever(db, { usuarioId: 'u4', inscricao: ins(41) });
    Push._usarRemetente(async () => { const e = new Error('gone'); e.statusCode = 410; throw e; });
    let r = await Push.avisarUsuario(db, 'u4', { titulo: 'a' });
    assert.deepEqual([r.removidos, r.falhas, r.enviados], [1, 0, 0]);
    assert.equal((await Push.minhas(db, 'u4')).length, 0);

    await Push.inscrever(db, { usuarioId: 'u5', inscricao: ins(51) });
    Push._usarRemetente(async () => { const e = new Error('timeout'); e.statusCode = 503; throw e; });
    for (let i = 1; i <= 4; i++) { r = await Push.avisarUsuario(db, 'u5', { titulo: 'a' }); assert.equal(r.falhas, 1); }
    assert.equal((await Push.minhas(db, 'u5')).length, 1, 'ainda vale depois de 4 falhas');
    r = await Push.avisarUsuario(db, 'u5', { titulo: 'a' });
    assert.equal(r.removidos, 1, 'a 5ª falha seguida apaga o aparelho');
});

T('avisarSemErro nunca lança; cancelar só remove aparelho do próprio usuário', async () => {
    Push._usarRemetente(async () => { throw new Error('boom'); });
    await Push.inscrever(db, { usuarioId: 'u6', inscricao: ins(61) });
    assert.ok(await Push.avisarSemErro(db, 'u6', { titulo: 'a' }));
    assert.deepEqual(await Push.cancelar(db, { usuarioId: 'outro', endpoint: ins(61).endpoint }), { removidas: 0 });
    assert.deepEqual(await Push.cancelar(db, { usuarioId: 'u6', endpoint: ins(61).endpoint }), { removidas: 1 });
});
