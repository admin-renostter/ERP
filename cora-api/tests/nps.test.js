// Onda 2: NPS por e-mail ao encerrar o chamado (link de uso único), aviso de detrator e painel.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Nps;
const TN = 'tnt_default';
const emails = [];
const tokenDe = (m) => (m.html.match(/avaliar\.html#t=([A-Za-z0-9_-]+)/) || [])[1];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Nps = require('../services/chamados/nps');
    Nps._usarMailer(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    process.env.CHAMADOS_AVISOS_EMAIL = 'equipe@renostter.com';
    process.env.APP_PUBLIC_URL = 'https://erp.exemplo.com';
    await db.dbRun(`INSERT INTO clientes (id, nome, email, tenant_id) VALUES ('c1', 'Padaria Boa', 'dono@padaria.com', '${TN}'), ('c2', 'Sem Email', NULL, '${TN}')`);
    await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES ('tec1', 'Carlos Lima', 'Carlos Lima', 'c@x.com', 'tech', 'x')`);
    const agora = new Date();
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, tecnico_id, titulo, categoria, prioridade, status, data_abertura, updated_at, tenant_id) VALUES
        ('ch1', '4001', 'c1', 'tec1', 'Split pingando', 'Corretiva', 'Média', 'Resolvido', ?, ?, '${TN}'),
        ('ch2', '4002', 'c1', 'tec1', 'Ruído no cassete', 'Corretiva', 'Média', 'Fechado', ?, ?, '${TN}'),
        ('ch3', '4003', 'c2', 'tec1', 'Higienização', 'Preventiva', 'Baixa', 'Resolvido', ?, ?, '${TN}'),
        ('ch4', '4004', 'c1', 'tec1', 'Ainda aberto', 'Corretiva', 'Média', 'Em Andamento', ?, ?, '${TN}')`,
        [agora, agora, agora, agora, agora, agora, agora, agora]);
});
after(async () => { delete process.env.CHAMADOS_AVISOS_EMAIL; delete process.env.APP_PUBLIC_URL; if (Nps) Nps._usarMailer(null); if (banco) await banco.descartar(); });

T('convites: um por chamado encerrado, só com e-mail; token só no e-mail', async () => {
    const r = await Nps.convidarEncerrados(db);
    assert.deepEqual(r, { convidados: 2, sem_email: 1 });
    assert.equal(emails.length, 2);
    assert.match(emails[0].html, /https:\/\/erp\.exemplo\.com\/crm\/avaliar\.html#t=/);
    const t = tokenDe(emails[0]);
    const v = await db.dbGet(`SELECT * FROM avaliacao_convites WHERE token_hash = ?`, [Nps.hash(t)]);
    assert.ok(v && v.token_hash !== t, 'no banco só o hash');
    assert.deepEqual((await Nps.convidarEncerrados(db)), { convidados: 0, sem_email: 0 }, 'não repete');
});

T('resposta: dados públicos mínimos, grava uma vez, detrator avisa a equipe', async () => {
    const [t1, t2] = emails.slice(0, 2).map(tokenDe);
    const d = await Nps.dadosPublicos(db, t1);
    assert.equal(d.tecnico, 'Carlos', 'só o primeiro nome do técnico');
    assert.equal(d.respondido, false);
    await assert.rejects(Nps.responder(db, t1, { nps: 11 }), /0 a 10/);
    await assert.rejects(Nps.dadosPublicos(db, 'x'.repeat(30)), /inválido/);

    emails.length = 0;
    const r = await Nps.responder(db, t1, { nps: 10, comentario: 'Rápido e caprichoso' });
    assert.deepEqual([r.nps, r.nota], [10, 5], 'sem estrelas, a nota do técnico vem do NPS');
    await assert.rejects(Nps.responder(db, t1, { nps: 9 }), /já foi enviada/);
    assert.equal(emails.length, 0, 'promotor não gera aviso');

    await Nps.responder(db, t2, { nps: 3, nota: 2, comentario: 'Demorou três dias para voltar' });
    await new Promise((res) => setTimeout(res, 20));
    assert.equal(emails.length, 1);
    assert.match(emails[0].subject, /NPS 3/);
    assert.match(emails[0].html, /Demorou três dias/);
    const av = await db.dbAll(`SELECT nps, nota, origem, tecnico_id FROM avaliacoes ORDER BY nps`);
    assert.deepEqual(av.map((a) => [a.nps, a.nota, a.origem, a.tecnico_id]), [[3, 2, 'email', 'tec1'], [10, 5, 'email', 'tec1']]);
});

T('painel: NPS = %promotores − %detratores, taxa de resposta e por técnico', async () => {
    const r = await Nps.resumo(db, TN, { dias: 30 });
    assert.deepEqual([r.respostas, r.promotores, r.detratores, r.nps, r.taxa_resposta, r.convites], [2, 1, 1, 0, 100, 2]);
    assert.equal(r.por_tecnico[0].tecnico, 'Carlos Lima');
    assert.equal(r.comentarios.length, 2);
});

T('link vencido não aceita resposta', async () => {
    await db.dbRun(`UPDATE chamados SET status = 'Resolvido', updated_at = ? WHERE id = 'ch4'`, [new Date()]);
    emails.length = 0;
    await Nps.convidarEncerrados(db);
    const t = tokenDe(emails[0]);
    await db.dbRun(`UPDATE avaliacao_convites SET expira_em = ? WHERE chamado_id = 'ch4'`, [new Date(Date.now() - 1000)]);
    assert.equal((await Nps.dadosPublicos(db, t)).expirado, true);
    await assert.rejects(Nps.responder(db, t, { nps: 8 }), /expirou/);
});
