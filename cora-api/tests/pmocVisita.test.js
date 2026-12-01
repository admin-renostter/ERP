// Onda 2: checklist PMOC na visita, relatório PDF automático, ART do contrato e portal.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, P, Visitas;
const TN = 'tnt_default';
const TEC = { role: 'tech', userId: 'tec1', userName: 'Carlos' };
const EQS = [{ id: 'eq1', nome: 'Split LG Dual', local: 'Cozinha', btu: 12000 }, { id: 'eq2', nome: 'Cassete Daikin', local: 'Salão', btu: 36000 }];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    P = require('../services/contratos/pmocVisita');
    Visitas = require('../services/contratos/visitas');
    await db.dbRun(`INSERT INTO clientes (id, nome, endereco, tenant_id) VALUES ('c1', 'Padaria Boa', 'Rua A, 1', '${TN}'), ('c2', 'Outro', null, '${TN}')`);
    await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES ('tec1', 'Carlos Lima', 'Carlos Lima', 'c@x.com', 'tech', 'x')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, tenant_id)
        VALUES ('CT-P', 'c1', 'PMOC mensal', 'pmoc', 900, 'monthly', 'Ativo', '2026-12-01', '2027-11-30', '${TN}')`);
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, tecnico_id, titulo, categoria, prioridade, status, data_abertura, updated_at, tenant_id, sla_estado)
        VALUES ('chV', 'PV-261210-AB12', 'c1', 'tec1', 'PMOC 10/12/2026 — Padaria Boa', 'PMOC', 'Média', 'Em Andamento', NOW(), NOW(), '${TN}', 'nao_aplica')`);
    await db.dbRun(`INSERT INTO contrato_visitas (id, tenant_id, contrato_id, cliente_id, data_prevista, frequencia, equipamentos_json, status, chamado_id)
        VALUES ('vis1', '${TN}', 'CT-P', 'c1', '2026-12-10', 'mensal', ?, 'chamado_aberto', 'chV')`, [JSON.stringify(EQS)]);
});
after(async () => { if (banco) await banco.descartar(); });

T('checklist da visita: itens padrão por equipamento, validações e progresso', async () => {
    const c = await P.checklist(db, TN, await P.visitaDoChamado(db, TN, 'chV'));
    assert.equal(c.pmoc, true);
    assert.equal(c.equipamentos.length, 2);
    assert.equal(c.equipamentos[0].itens.length, P.ITENS_PADRAO.length);
    assert.deepEqual(c.progresso, { preenchidos: 0, total: 2 * P.ITENS_PADRAO.length, pct: 0 });

    await assert.rejects(P.salvar(db, TN, 'vis1', 'eqX', [{ chave: 'p1', resultado: 'ok' }], TEC), /não faz parte/);
    await assert.rejects(P.salvar(db, TN, 'vis1', 'eq1', [{ chave: 'zz', resultado: 'ok' }], TEC), /desconhecido/);
    await assert.rejects(P.salvar(db, TN, 'vis1', 'eq1', [{ chave: 'p2', resultado: 'nao_conforme' }], TEC), /Descreva a não conformidade/);

    const itens = P.ITENS_PADRAO.map((_, i) => ({ chave: `p${i + 1}`, resultado: 'ok' }));
    itens[1] = { chave: 'p2', resultado: 'nao_conforme', observacao: 'Dreno entupido, cliente vai trocar a mangueira' };
    itens[7] = { chave: 'p8', resultado: 'ok', observacao: '6,2 A' };
    const r = await P.salvar(db, TN, 'vis1', 'eq1', itens, TEC);
    assert.equal(r.gravados, P.ITENS_PADRAO.length);
    await P.salvar(db, TN, 'vis1', 'eq2', [{ chave: 'p1', resultado: 'corrigido', observacao: 'Filtro trocado' }], TEC);
    // regravar o mesmo item substitui (não duplica)
    await P.salvar(db, TN, 'vis1', 'eq2', [{ chave: 'p1', resultado: 'ok' }], TEC);
    const c2 = await P.checklist(db, TN, 'vis1');
    assert.equal(c2.progresso.preenchidos, P.ITENS_PADRAO.length + 1);
    assert.equal(c2.equipamentos[0].nao_conformes, 1);
    assert.equal(c2.equipamentos[1].itens[0].resultado, 'ok');
});

T('ART do contrato: dados obrigatórios, só PDF, entra no relatório', async () => {
    await assert.rejects(P.salvarArt(db, TN, 'CT-P', { rt_nome: 'Eng. Ana' }), /número da ART/);
    await assert.rejects(P.salvarArt(db, TN, 'CT-P', { rt_nome: 'Eng. Ana', art_numero: '123', arquivo_base64: Buffer.from('não é pdf'.repeat(20)).toString('base64') }), /PDF/);
    const pdfFalso = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300, 32)]).toString('base64');
    const d = await P.salvarArt(db, TN, 'CT-P', { rt_nome: 'Eng. Ana Souza', rt_registro: 'CREA-SP 5061234567', art_numero: '28027230201234567', art_validade: '2027-11-30', arquivo_base64: pdfFalso }, { userName: 'Sol' });
    assert.equal(d.responsavel.art, '28027230201234567');
    assert.ok(d.art && d.art.nome.startsWith('ART-'));
});

T('chamado resolvido → visita realizada e relatório PDF automático, visível só para o cliente dono', async () => {
    await db.dbRun(`UPDATE chamados SET status = 'Resolvido', data_conclusao = NOW(), updated_at = NOW() WHERE id = 'chV'`);
    const out = await Visitas.rotinaDiaria(db, { agora: new Date('2026-12-10T15:00:00-03:00') });
    assert.equal(out.realizadas, 1);
    assert.equal(out.relatorios, 1);
    const v = await db.dbGet(`SELECT status, relatorio_doc_id FROM contrato_visitas WHERE id = 'vis1'`);
    assert.equal(v.status, 'realizada');
    const doc = await P.pdf(db, TN, v.relatorio_doc_id);
    assert.equal(doc.pdf.slice(0, 4).toString(), '%PDF');
    assert.match(doc.nome, /Relatorio-PMOC-CT-P-2026-12-10\.pdf/);

    // refazer substitui o anterior
    const r2 = await P.gerarRelatorio(db, TN, 'vis1', TEC);
    assert.equal(r2.nao_conformidades, 1);
    const docs = await P.documentosDoContrato(db, TN, 'CT-P');
    assert.equal(docs.relatorios.length, 1);

    const portal = await P.doCliente(db, 'c1');
    assert.equal(portal.length, 1);
    assert.deepEqual(portal[0].documentos.map((d) => d.tipo).sort(), ['art', 'relatorio_pmoc']);
    assert.equal((await P.pdfDoCliente(db, 'c1', r2.id)).pdf.slice(0, 4).toString(), '%PDF');
    await assert.rejects(P.pdfDoCliente(db, 'c2', r2.id), /não encontrado/);
    assert.deepEqual(await P.doCliente(db, 'c2'), []);
});
