// RH — candidatos, candidaturas, etapas e e-mails.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./_stubs');
const { disponivel, prepararBanco } = require('./_pg');

delete process.env.SMTP_HOST; delete process.env.SMTP_USER;
const T = disponivel ? test : test.skip;
const erroCom = (code, status) => (e) => e.code === code && (status === undefined || e.status === status);
let banco, db, C;

before(async () => {
    if (disponivel) {
        banco = await prepararBanco();
        db = require('../db/postgres');
        await require('../db/ensureSchema').ensureSchema(db.dbRun);
        await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, requisitos) VALUES
            ('vag_a', 'Técnico A', 'desc', 'CLT', 'aberta', '- NR-10\n- Refrigeração'),
            ('vag_b', 'Técnico B', 'desc', 'CLT', 'aberta', NULL),
            ('vag_p', 'Pausada', 'desc', 'CLT', 'pausada', NULL)`);
    }
    C = load('services/rh/candidaturas');
});
after(async () => { if (banco) await banco.descartar(); });

test('nota de aderência: +20 por requisito encontrado, até 5 requisitos', () => {
    assert.equal(C.notaAderencia('- NR-10\n- Refrigeração\n- CNH B', 'Tenho NR-10 e cnh b'), 40);
    assert.equal(C.notaAderencia('- NR-10', ''), null);
    assert.equal(C.notaAderencia('', 'qualquer'), 0);
    assert.equal(C.notaAderencia('aaa1\nbbb2\nccc3\nddd4\neee5\nfff6', 'aaa1 bbb2 ccc3 ddd4 eee5 fff6'), 100, 'só os 5 primeiros contam');
    assert.equal(C.notaAderencia('- ab\n- NR-10', 'ab NR-10'), 20, 'termos de até 2 letras são ignorados');
});

test('normaliza e valida e-mail', () => {
    assert.equal(C.normalizarEmail('  Ana@X.COM '), 'ana@x.com');
    assert.throws(() => C.normalizarEmail('sem-arroba'), erroCom('RH_CANDIDATO_INVALIDO', 400));
});

T('mesmo e-mail com maiúsculas/espaços = mesmo candidato', async () => {
    const a = await C.upsertCandidato(db, 'tnt_default', { nome: 'Ana', email: ' Ana@X.com ' });
    const b = await C.upsertCandidato(db, 'tnt_default', { nome: 'Ana Souza', email: 'ana@x.com', telefone: '11999990000' });
    assert.equal(a.id, b.id);
    assert.equal(b.telefone, '11999990000');
    assert.match(a.id, /^cnd_[0-9a-f]{12}$/);
});

T('candidatura duplicada na mesma vaga é recusada; outra vaga aceita', async () => {
    const cand = await C.upsertCandidato(db, 'tnt_default', { nome: 'Bia', email: 'bia@x.com' });
    const vagaA = await db.dbGet(`SELECT * FROM rh_vagas WHERE id = 'vag_a'`);
    const vagaB = await db.dbGet(`SELECT * FROM rh_vagas WHERE id = 'vag_b'`);
    const c1 = await C.criarCandidatura(db, { tenantId: 'tnt_default', vaga: vagaA, candidato: cand, origem: 'manual', curriculoTexto: 'NR-10', autorId: 'u_rh' });
    assert.equal(c1.etapa, 'recebido');
    assert.equal(Number(c1.nota_aderencia), 20);
    await assert.rejects(C.criarCandidatura(db, { tenantId: 'tnt_default', vaga: vagaA, candidato: cand, origem: 'manual', autorId: 'u_rh' }), erroCom('RH_CANDIDATURA_DUPLICADA', 409));
    const c2 = await C.criarCandidatura(db, { tenantId: 'tnt_default', vaga: vagaB, candidato: cand, origem: 'manual', autorId: 'u_rh' });
    assert.notEqual(c2.id, c1.id);
    const ev = await db.dbAll(`SELECT * FROM rh_eventos WHERE candidatura_id = ?`, [c1.id]);
    assert.equal(ev.length, 1);
    assert.equal(ev[0].etapa_para, 'recebido');
});

T('vaga pausada não recebe candidatura', async () => {
    const cand = await C.upsertCandidato(db, 'tnt_default', { nome: 'Caio', email: 'caio@x.com' });
    const vaga = await db.dbGet(`SELECT * FROM rh_vagas WHERE id = 'vag_p'`);
    await assert.rejects(C.criarCandidatura(db, { tenantId: 'tnt_default', vaga, candidato: cand, origem: 'manual', autorId: 'u' }), erroCom('RH_VAGA_FECHADA', 409));
});

T('mover etapas: regras e histórico', async () => {
    const cand = await C.upsertCandidato(db, 'tnt_default', { nome: 'Davi', email: 'davi@x.com' });
    const vaga = await db.dbGet(`SELECT * FROM rh_vagas WHERE id = 'vag_a'`);
    let cdt = await C.criarCandidatura(db, { tenantId: 'tnt_default', vaga, candidato: cand, origem: 'manual', autorId: 'u' });
    cdt = await C.moverEtapa(db, { candidatura: cdt, para: 'entrevista', autorId: 'u' });
    assert.equal(cdt.etapa, 'entrevista');
    await assert.rejects(C.moverEtapa(db, { candidatura: cdt, para: 'entrevista', autorId: 'u' }), erroCom('RH_TRANSICAO_INVALIDA', 409));
    await assert.rejects(C.moverEtapa(db, { candidatura: cdt, para: 'contratado', autorId: 'u' }), erroCom('RH_USE_CONTRATAR', 409));
    await assert.rejects(C.moverEtapa(db, { candidatura: cdt, para: 'reprovado', autorId: 'u' }), erroCom('RH_CANDIDATURA_INVALIDA', 400));
    await assert.rejects(C.moverEtapa(db, { candidatura: cdt, para: 'xyz', autorId: 'u' }), erroCom('RH_CANDIDATURA_INVALIDA', 400));
    cdt = await C.moverEtapa(db, { candidatura: cdt, para: 'reprovado', motivo: 'Sem NR-35', autorId: 'u' });
    assert.equal(cdt.motivo_reprovacao, 'Sem NR-35');
    await assert.rejects(C.moverEtapa(db, { candidatura: cdt, para: 'proposta', autorId: 'u' }), erroCom('RH_TRANSICAO_INVALIDA', 409));
    cdt = await C.moverEtapa(db, { candidatura: cdt, para: 'triagem', autorId: 'u' });
    assert.equal(cdt.etapa, 'triagem');
    const ev = await db.dbAll(`SELECT etapa_de, etapa_para FROM rh_eventos WHERE candidatura_id = ? AND tipo = 'etapa' ORDER BY created_at, id`, [cdt.id]);
    assert.equal(ev.length, 4, 'recebido, entrevista, reprovado, triagem — sem eventos das tentativas recusadas');
});

T('eventos: entrevista exige data; avaliação exige nota 1–5', async () => {
    const cdt = await db.dbGet(`SELECT * FROM rh_candidaturas LIMIT 1`);
    await assert.rejects(C.registrarEvento(db, { candidaturaId: cdt.id, tipo: 'entrevista_agendada', autorId: 'u' }), erroCom('RH_EVENTO_INVALIDO', 400));
    await assert.rejects(C.registrarEvento(db, { candidaturaId: cdt.id, tipo: 'avaliacao', nota: 6, autorId: 'u' }), erroCom('RH_EVENTO_INVALIDO', 400));
    await assert.rejects(C.registrarEvento(db, { candidaturaId: cdt.id, tipo: 'etapa', autorId: 'u' }), erroCom('RH_EVENTO_INVALIDO', 400));
    const e = await C.registrarEvento(db, { candidaturaId: cdt.id, tipo: 'entrevista_agendada', entrevistaEm: '2026-11-10T14:00:00-03:00', entrevistaLocal: 'Escritório', autorId: 'u' });
    assert.match(e.id, /^evt_/);
    const a = await C.registrarEvento(db, { candidaturaId: cdt.id, tipo: 'avaliacao', nota: 4, texto: 'Boa comunicação', autorId: 'u' });
    assert.equal(Number(a.nota), 4);
});

test('e-mails: escapam HTML e não revelam motivo interno', async () => {
    const E = load('services/rh/emails');
    const m = E.montarRetorno({ nome: '<b>x</b>', email: 'x@x.com' }, { titulo: 'Técnico <script>' });
    assert.doesNotMatch(m.html, /<b>x<\/b>/);
    assert.doesNotMatch(m.html, /<script>/);
    assert.match(m.subject, /Sua candidatura para/);
    const r = await E.candidaturaRecebida({ nome: 'Ana', email: 'ana@x.com' }, { titulo: 'Técnico' });
    assert.equal(r.mode, 'log');
    assert.match(E.montarRecebida({ nome: 'Ana' }, { titulo: 'Técnico' }).subject, /Recebemos sua candidatura — Técnico/);
});
