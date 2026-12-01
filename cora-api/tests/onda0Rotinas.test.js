// Onda 0: rotinas com registro, trava e recuperação; alertas com limite; certificado HTTPS.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');
const Alertas = require('../services/alertas');

const T = disponivel ? test : test.skip;
let banco, db, Rotinas;
const emails = [];

before(async () => {
    Alertas._usarMailer(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    process.env.ALERTAS_EMAIL = 'ti@renostter.com';
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Rotinas = require('../services/rotinas');
    Rotinas._usarDb(db);
});
after(async () => {
    delete process.env.ALERTAS_EMAIL; delete process.env.APP_PUBLIC_URL;
    Alertas._usarMailer();
    if (banco) await banco.descartar();
});

test('alertas: a mesma falha só gera um e-mail por intervalo', async () => {
    Alertas._limpar(); emails.length = 0;
    const r1 = await Alertas.alertar('x', 'Falhou', 'detalhe <b>');
    const r2 = await Alertas.alertar('x', 'Falhou', 'de novo');
    const r3 = await Alertas.alertar('y', 'Outra', '');
    assert.equal(r1.enviado, true);
    assert.equal(r2.motivo, 'limite');
    assert.equal(r3.enviado, true);
    assert.equal(emails.length, 2);
    assert.match(emails[0].html, /detalhe &lt;b&gt;/);
    assert.equal(emails[0].to, 'ti@renostter.com');
});

test('certificado: avisa quando faltam menos de 20 dias', async () => {
    Alertas._limpar(); emails.length = 0;
    process.env.APP_PUBLIC_URL = 'https://erp.renostter.com.br';
    process.env.CERT_DOMINIOS = 'crm.renostter.com.br, erp.renostter.com.br';
    const agora = Date.parse('2026-12-15T12:00:00Z');
    const venc = { 'erp.renostter.com.br': '2026-12-30T00:00:00Z', 'crm.renostter.com.br': '2027-02-20T00:00:00Z' };
    const C = require('../services/certificado');
    assert.deepEqual(C.dominios(), ['erp.renostter.com.br', 'crm.renostter.com.br']);
    const r = await C.verificar({ agora, ler: async (h) => ({ vence_em: new Date(venc[h]) }) });
    assert.equal(r.find(x => x.host === 'erp.renostter.com.br').dias, 14);
    assert.equal(emails.length, 1);
    assert.match(emails[0].subject, /erp\.renostter\.com\.br vence em 14/);
    delete process.env.CERT_DOMINIOS;
});

T('rotinas: registra sucesso e erro, e o erro vira alerta', async () => {
    Alertas._limpar(); emails.length = 0;
    const ok = await Rotinas.executar('teste.ok', async () => ({ feitos: 2 }));
    assert.equal(ok.status, 'ok');
    const er = await Rotinas.executar('teste.erro', async () => { throw new Error('banco caiu'); });
    assert.equal(er.status, 'erro');
    const linhas = await db.dbAll(`SELECT nome, status, resultado, erro FROM rotinas_execucoes WHERE nome LIKE 'teste.%' ORDER BY nome`);
    assert.deepEqual(linhas.map(l => [l.nome, l.status]), [['teste.erro', 'erro'], ['teste.ok', 'ok']]);
    assert.equal(linhas[1].resultado, '{"feitos":2}');
    assert.match(linhas[0].erro, /banco caiu/);
    assert.equal(emails.length, 1);
    assert.match(emails[0].subject, /teste\.erro/);
});

T('rotinas: a trava impede duas execuções ao mesmo tempo', async () => {
    let liberar, comecou;
    const iniciou = new Promise(r => { comecou = r; });
    const segura = async () => { comecou(); await new Promise(r => { liberar = r; }); return {}; };
    const a = Rotinas.executar('teste.trava', segura);
    await iniciou; // a primeira está rodando com a trava
    const b = await Rotinas.executar('teste.trava', async () => ({}));
    assert.equal(b.status, 'pulada');
    liberar();
    assert.equal((await a).status, 'ok');
    // depois de terminar, a trava é liberada
    assert.equal((await Rotinas.executar('teste.trava', async () => ({}))).status, 'ok');
});

T('rotinas: recupera diária atrasada, mas não dispara no primeiro registro', async () => {
    Rotinas._limpar();
    let vezes = 0;
    const cronFalso = { schedule: () => ({}) };
    Rotinas.agendar(cronFalso, '0 6 * * *', 'teste.diaria', async () => { vezes++; return {}; }, { diaria: true });
    Rotinas.agendar(cronFalso, '*/5 * * * *', 'teste.frequente', async () => { vezes += 100; return {}; });

    await Rotinas.recuperarAtrasadas(db);
    assert.equal(vezes, 0, 'primeira vez só registra');

    // simula último sucesso há 30 h
    await db.dbRun(`UPDATE rotinas_execucoes SET inicio = ? WHERE nome = 'teste.diaria'`, [Date.now() - 30 * 3600000]);
    const r = await Rotinas.recuperarAtrasadas(db);
    assert.deepEqual(r, [{ nome: 'teste.diaria', status: 'ok' }]);
    assert.equal(vezes, 1);

    // acabou de rodar: não repete
    await Rotinas.recuperarAtrasadas(db);
    assert.equal(vezes, 1);

    const sit = await Rotinas.situacao(db);
    const d = sit.find(x => x.nome === 'teste.diaria');
    assert.equal(d.ultima.status, 'ok');
    assert.equal(d.ultima.origem, 'recuperacao');
    assert.equal(sit.length, 2);
});
