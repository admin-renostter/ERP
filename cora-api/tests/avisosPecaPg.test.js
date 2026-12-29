'use strict';
// F3 em PostgreSQL de verdade: aviso na vespera da data de retorno da peca e, no dia, o chamado volta para "Em andamento".
// Sem TEST_DATABASE_URL os testes sao pulados.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Avisos, Push;
const tenant = 'tnt_default';
let n = 9800;
const novoId = () => 'ch_av' + (++n);
const enviosPush = [];
const emails = [];

// 28/12/2026 10:00 em Brasilia
const AGORA = new Date('2026-12-28T13:00:00Z');

async function chamadoComEspera({ status = 'Aguardando Peça', retorno, peca = 'Placa eletronica', tecnico = 'u_av1', tenantId = tenant, deleted = 0, avisada = false } = {}) {
    const id = novoId();
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero, tenant_id, deleted) VALUES (?, 'cli_av1', ?, 'Compressor sem partida', ?, ?, ?, ?)`, [id, tecnico, status, n, tenantId, deleted]);
    await db.dbRun(`INSERT INTO chamado_espera_peca (id, tenant_id, chamado_id, peca, retorno_previsto, informado_por, origem, avisado_vespera_em) VALUES (?, ?, ?, ?, ?, 'u_av1', 'teste', ${avisada ? 'CURRENT_TIMESTAMP' : 'NULL'})`, ['ep_' + id, tenantId, id, peca, retorno]);
    return id;
}
const chamado = (id) => db.dbGet(`SELECT status FROM chamados WHERE id = ?`, [id]);
const espera = (id) => db.dbGet(`SELECT * FROM chamado_espera_peca WHERE chamado_id = ? ORDER BY informado_em DESC LIMIT 1`, [id]);
const auditoria = (id) => db.dbAll(`SELECT user_id AS usuario_id, detalhes_json FROM logs_auditoria WHERE acao = 'status_chamado' AND entidade_id = ?`, [id]);
const pushesDe = (id) => enviosPush.filter((p) => p.tag === 'peca-' + id);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Avisos = require('../services/chamados/avisosPeca');
    Push = require('../services/PushService');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_av1', 'Cliente Aviso', 'Cliente Aviso', 'Rua A, 1')`);
    await db.dbRun(`INSERT INTO usuarios (id, nome, name, role, ativo) VALUES ('u_av1', 'Tec Aviso', 'Tec Aviso', 'tech', 1)`);
    await Push.inscrever(db, { tenantId: tenant, usuarioId: 'u_av1', inscricao: { endpoint: 'https://push.exemplo.test/av1', keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(10) } }, userAgent: 'teste' });
    Push._usarRemetente(async (ins, corpo) => { enviosPush.push(JSON.parse(corpo)); });
    Avisos._usarMailer(async (m) => { emails.push(m); return { mode: 'teste' }; });
    process.env.CHAMADOS_AVISOS_EMAIL = 'equipe@exemplo.test';
});
after(async () => {
    Push && Push._usarRemetente(null);
    Avisos && Avisos._usarMailer(null);
    delete process.env.CHAMADOS_AVISOS_EMAIL;
    if (banco) await banco.descartar();
});

T('avisos PG: na vespera avisa o tecnico e o escritorio uma vez so e o chamado continua aguardando', async () => {
    const id = await chamadoComEspera({ retorno: '2026-12-29' });
    const r1 = await Avisos.rotina(db, { agora: AGORA });
    assert.equal(r1.vesperas >= 1, true);
    assert.equal((await chamado(id)).status, 'Aguardando Peça');
    const e = await espera(id);
    assert.ok(e.avisado_vespera_em, 'marca o aviso');
    assert.equal(e.encerrada_em, null, 'a espera continua aberta');
    const push = pushesDe(id);
    assert.equal(push.length, 1);
    assert.equal(push[0].titulo, 'A peça chega amanhã');
    assert.match(push[0].texto, /Compressor sem partida/);
    assert.match(push[0].texto, /Placa eletronica/);
    const mail = emails.filter((m) => m.html.includes('Compressor sem partida'));
    assert.equal(mail.length, 1);
    assert.match(mail[0].html, /está prevista para <b>amanhã<\/b> \(29\/12\/2026\)/);
    assert.equal(mail[0].to, 'equipe@exemplo.test');
    // segunda passada no mesmo dia: nada se repete
    const antes = { push: enviosPush.length, mail: emails.length };
    const r2 = await Avisos.rotina(db, { agora: AGORA });
    assert.equal(r2.vesperas, 0);
    assert.equal(enviosPush.length, antes.push);
    assert.equal(emails.length, antes.mail);
});

T('avisos PG: no dia previsto o chamado volta para Em andamento, a espera e encerrada e fica auditado em nome do sistema', async () => {
    const id = await chamadoComEspera({ retorno: '2026-12-28' });
    const antesPush = pushesDe(id).length;
    const r = await Avisos.rotina(db, { agora: AGORA });
    assert.equal(r.chegadas >= 1, true);
    assert.equal(r.erros, 0);
    assert.equal((await chamado(id)).status, 'Em Andamento');
    assert.ok((await espera(id)).encerrada_em, 'espera encerrada');
    const aud = await auditoria(id);
    assert.equal(aud.length, 1);
    assert.equal(aud[0].usuario_id, 'sistema');
    const det = typeof aud[0].detalhes_json === 'string' ? JSON.parse(aud[0].detalhes_json) : aud[0].detalhes_json;
    assert.deepEqual({ de: det.de, para: det.para }, { de: 'Aguardando Peça', para: 'Em Andamento' });
    const push = pushesDe(id).slice(antesPush);
    assert.equal(push.length, 1);
    assert.equal(push[0].titulo, 'Chegou o dia da peça');
    const mail = emails.filter((m) => m.html.includes('chegou o dia previsto') && m.html.includes('Compressor sem partida'));
    assert.equal(mail.length >= 1, true);
    // de novo: ja voltou, nada a fazer
    const r2 = await Avisos.rotina(db, { agora: AGORA });
    assert.equal(r2.chegadas, 0);
    assert.equal((await auditoria(id)).length, 1);
});

T('avisos PG: data que ficou para tras (rotina parada) tambem devolve o chamado', async () => {
    const id = await chamadoComEspera({ retorno: '2026-12-20' });
    await Avisos.rotina(db, { agora: AGORA });
    assert.equal((await chamado(id)).status, 'Em Andamento');
    assert.ok((await espera(id)).encerrada_em);
});

T('avisos PG: data ainda longe nao mexe em nada', async () => {
    const id = await chamadoComEspera({ retorno: '2026-12-31' });
    const antes = { push: enviosPush.length, mail: emails.length };
    await Avisos.rotina(db, { agora: AGORA });
    assert.equal((await chamado(id)).status, 'Aguardando Peça');
    const e = await espera(id);
    assert.equal(e.avisado_vespera_em, null);
    assert.equal(e.encerrada_em, null);
    assert.equal(pushesDe(id).length, 0);
    assert.equal(emails.slice(antes.mail).filter((m) => m.html.includes('Compressor')).length, 0);
});

T('avisos PG: o dia e o de Brasilia, nao o de Greenwich', async () => {
    // 29/12 02:30 UTC ainda e 28/12 em Brasilia: a peca de 29/12 e para amanha, nao para hoje
    const id = await chamadoComEspera({ retorno: '2026-12-29' });
    await Avisos.rotina(db, { agora: new Date('2026-12-29T02:30:00Z') });
    assert.equal((await chamado(id)).status, 'Aguardando Peça', 'ainda nao chegou o dia');
    assert.ok((await espera(id)).avisado_vespera_em, 'foi avisado como vespera');
});

T('avisos PG: espera ja avisada na vespera nao avisa de novo, mas no dia ainda devolve o chamado', async () => {
    const vespera = await chamadoComEspera({ retorno: '2026-12-29', avisada: true });
    const dia = await chamadoComEspera({ retorno: '2026-12-28', avisada: true });
    const antes = enviosPush.length;
    await Avisos.rotina(db, { agora: AGORA });
    assert.equal(pushesDe(vespera).length, 0, 'sem segundo aviso de vespera');
    assert.equal((await chamado(vespera)).status, 'Aguardando Peça');
    assert.equal((await chamado(dia)).status, 'Em Andamento');
    assert.equal(enviosPush.length - antes, 1, 'so o aviso do dia');
});

T('avisos PG: chamado excluido, em outro status ou sem espera aberta fica de fora', async () => {
    const excluido = await chamadoComEspera({ retorno: '2026-12-28', deleted: 1 });
    const andamento = await chamadoComEspera({ retorno: '2026-12-28', status: 'Em Andamento' });
    const encerrada = await chamadoComEspera({ retorno: '2026-12-28' });
    await db.dbRun(`UPDATE chamado_espera_peca SET encerrada_em = CURRENT_TIMESTAMP WHERE chamado_id = ?`, [encerrada]);
    // aprovacao de orcamento: mesmo status do banco, mas sem linha de espera
    const aprovacao = novoId();
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero, tenant_id) VALUES (?, 'cli_av1', 'u_av1', 'Aprovacao de orcamento', 'Aguardando Peça', ?, ?)`, [aprovacao, n, tenant]);
    await Avisos.rotina(db, { agora: AGORA });
    assert.equal((await chamado(excluido)).status, 'Aguardando Peça');
    assert.equal((await chamado(andamento)).status, 'Em Andamento');
    assert.equal((await chamado(encerrada)).status, 'Aguardando Peça');
    assert.equal((await chamado(aprovacao)).status, 'Aguardando Peça');
    assert.equal((await auditoria(aprovacao)).length, 0);
});

T('avisos PG: respeita o tenant do chamado ao devolver o status', async () => {
    const id = await chamadoComEspera({ retorno: '2026-12-28', tenantId: 'tnt_outro' });
    await Avisos.rotina(db, { agora: AGORA });
    assert.equal((await chamado(id)).status, 'Em Andamento');
    assert.ok((await espera(id)).encerrada_em, 'a espera do outro tenant tambem foi encerrada');
    assert.equal((await auditoria(id)).length, 1);
});

T('avisos PG: duas rotinas ao mesmo tempo avisam a vespera uma vez so (a marca e conferida no proprio UPDATE)', async () => {
    const id = await chamadoComEspera({ retorno: '2026-12-29', avisada: true });
    // a segunda rotina leu a lista antes de a primeira marcar: enxerga a espera ainda sem marca
    const defasado = { ...db, dbAll: async (...a) => (await db.dbAll(...a)).map((r) => ({ ...r, avisado_vespera_em: null })) };
    const antes = { push: enviosPush.length, mail: emails.length };
    const r = await Avisos.rotina(defasado, { agora: AGORA });
    assert.equal(r.vesperas, 0);
    assert.equal(pushesDe(id).length, 0);
    assert.equal(enviosPush.length, antes.push);
    assert.equal(emails.slice(antes.mail).filter((m) => m.html.includes('Compressor')).length, 0);
});

T('avisos PG: sem tecnico no chamado so o escritorio e avisado e nada quebra', async () => {
    const id = await chamadoComEspera({ retorno: '2026-12-29', tecnico: null });
    const antes = enviosPush.length;
    const original = Push.avisarSemErro;
    const chamadas = [];
    Push.avisarSemErro = async (...a) => { chamadas.push(a); };
    let r;
    try { r = await Avisos.rotina(db, { agora: AGORA }); } finally { Push.avisarSemErro = original; }
    assert.equal(r.erros, 0);
    assert.equal(chamadas.filter((c) => c[2] && c[2].tag === 'peca-' + id).length, 0, 'sem tecnico nao chama o push');
    assert.equal(enviosPush.length, antes);
    assert.ok((await espera(id)).avisado_vespera_em);
});

test('travas no codigo: rotina agendada as 07:05, migracao 003 e o dia do aviso', () => {
    const ler = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
    assert.match(ler('services', 'agendamentos.js'), /Rotinas\.agendar\(cron, '5 7 \* \* \*', 'chamados\.avisos_peca', \(db\) => require\('\.\/chamados\/avisosPeca'\)\.rotina\(db\), \{ \.\.\.TZ, diaria: true \}\);/);
    assert.match(ler('db', 'migracoes', '003-aviso-espera-peca.sql'), /ADD COLUMN IF NOT EXISTS avisado_vespera_em TIMESTAMPTZ/);
    const src = ler('services', 'chamados', 'avisosPeca.js');
    assert.match(src, /new Intl\.DateTimeFormat\('en-US', \{ timeZone: 'America\/Sao_Paulo'/);
    assert.match(src, /FORMATO_SP\.formatToParts\(new Date\(d\)\)/);
    assert.doesNotMatch(src, /toLocaleDateString/);
    assert.match(src, /v instanceof Date\r?\n\s*\? `\$\{v\.getFullYear\(\)\}-\$\{dois\(v\.getMonth\(\) \+ 1\)\}-\$\{dois\(v\.getDate\(\)\)\}`/);
    assert.match(src, /if \(faltam <= 0\) \{/);
    assert.match(src, /\} else if \(faltam === 1 && !e\.avisado_vespera_em\) \{/);
});
