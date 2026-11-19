// RH Fase 3b — contratos: PDF, rascunho na contratação e geração (PostgreSQL real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PDFDocument } = require('pdf-lib');
const { load } = require('./_stubs');
const { disponivel, prepararBanco } = require('./_pg');

process.env.RH_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhctr-'));
process.env.COMPANY_NAME = 'Renostter Teste';
const Pdf = load('services/rh/contratoPdf');

test('PDF de várias páginas com acentos e caracteres fora do WinAnsi', async () => {
    const longo = '<h1>CONTRATO</h1>' + Array.from({ length: 80 }, (_, i) => `<h2>Cláusula ${i + 1}ª</h2><p>Remuneração, admissão e função — “aspas” ✓ ${'texto '.repeat(30)}</p>`).join('');
    const buf = await Pdf.htmlParaPdf(longo, { titulo: 'Teste' });
    assert.equal(buf.subarray(0, 4).toString(), '%PDF');
    const doc = await PDFDocument.load(buf);
    assert.ok(doc.getPageCount() >= 3);
    const blocos = Pdf.htmlParaBlocos('<p>A &amp; B<br>linha 2</p><li>item</li><h3>Sub</h3>');
    assert.deepEqual(blocos, [{ tipo: 'p', texto: 'A & B\nlinha 2' }, { tipo: 'p', texto: '• item' }, { tipo: 'h2', texto: 'Sub' }]);
});

const T = disponivel ? test : test.skip;
let banco, app, db, tk;
const CONTRATO = { cargo: 'Técnico', area: 'Operação', tipo_contrato: 'CLT', admissao: '2026-11-20', cpf: '529.982.247-25', salario: 'R$ 3.500,00', perfil_erp: 'tecnico' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['x_rh', 'rh']]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, quantidade) VALUES ('vag_x', 'Técnico', 'd', 'CLT', 'aberta', 5)`);
    await db.dbRun(`INSERT INTO rh_candidatos (id, nome, email) VALUES ('c_x1', 'Ana <Souza>', 'ana@x.com'), ('c_x2', 'Eva Estagiária', 'eva@x.com')`);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa) VALUES ('d_x1', 'vag_x', 'c_x1', 'proposta'), ('d_x2', 'vag_x', 'c_x2', 'proposta')`);
    app = await startRhApp();
    tk = { rh: app.token('x_rh', 'rh') };
});
after(async () => { if (app) await app.close(); if (banco) await banco.descartar(); });

T('contratar CLT cria contrato rascunho e evento; Estágio cria termo de estágio', async () => {
    let r = await app.call('POST', '/api/rh/candidaturas/d_x1/contratar', { tk: tk.rh, body: CONTRATO });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.data.contrato_id, /^ctr_/);
    const ev = await db.dbGet(`SELECT payload_json FROM rh_eventos_saida WHERE tipo = 'rh.contratacao.confirmada'`);
    assert.equal(JSON.parse(ev.payload_json).contrato_id, r.body.data.contrato_id);
    r = await app.call('POST', '/api/rh/candidaturas/d_x2/contratar', { tk: tk.rh, body: { ...CONTRATO, tipo_contrato: 'Estagio', cpf: '' } });
    assert.equal(r.status, 201);
    const termo = await db.dbGet(`SELECT tipo, template_slug FROM rh_contratos WHERE id = ?`, [r.body.data.contrato_id]);
    assert.deepEqual([termo.tipo, termo.template_slug], ['estagio', 'rh-termo-estagio']);
});

T('gerar: PDF na ficha, aguardando aprovação, dados preenchidos', async () => {
    const col = await db.dbGet(`SELECT id FROM rh_colaboradores WHERE candidatura_id = 'd_x1'`);
    let r = await app.call('GET', `/api/rh/colaboradores/${col.id}/contrato`, { tk: tk.rh });
    const ctr = r.body.data;
    assert.equal(ctr.situacao, 'rascunho');
    r = await app.call('POST', `/api/rh/contratos/${ctr.id}/gerar`, { tk: tk.rh });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.situacao, 'aguardando_aprovacao');
    const arq = await db.dbGet(`SELECT categoria, dono_id, caminho, nome_original FROM rh_arquivos WHERE id = ?`, [r.body.data.pdf_arquivo_id]);
    assert.deepEqual([arq.categoria, arq.dono_id], ['contrato', col.id]);
    assert.equal(fs.readFileSync(arq.caminho).subarray(0, 4).toString(), '%PDF');
    // texto preenchido (antes de virar PDF)
    const Contratos = require('../services/rh/contratos');
    const colRow = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [col.id]);
    const d = Contratos.dadosDoContrato(colRow);
    assert.equal(d.colaborador.cpf_fmt, '529.982.247-25');
    assert.equal(d.colaborador.nome, 'Ana &lt;Souza&gt;', 'escapado para o HTML do modelo');
    assert.equal(d.colaborador.admissao_fmt, '20/11/2026');
    assert.equal(d.empresa.nome, 'Renostter Teste');
    const modelos = await db.dbAll(`SELECT slug FROM contract_templates WHERE categoria = 'rh' ORDER BY slug`);
    assert.deepEqual(modelos.map((m) => m.slug), ['rh-contrato-clt', 'rh-contrato-freelancer', 'rh-contrato-pj', 'rh-termo-estagio']);
    r = await app.call('POST', `/api/rh/contratos/${ctr.id}/gerar`, { tk: tk.rh });
    assert.equal(r.status, 200, 'pode gerar de novo enquanto aguarda aprovação');
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM contract_templates WHERE categoria = 'rh'`)).n), 4, 'modelos criados uma vez');
});

T('termo de estágio: dados da instituição no texto e validações da Lei 11.788', async () => {
    const col = await db.dbGet(`SELECT id FROM rh_colaboradores WHERE candidatura_id = 'd_x2'`);
    let r = await app.call('PATCH', `/api/rh/colaboradores/${col.id}`, { tk: tk.rh, body: { contrato_extras: { jornada_diaria: '8' } } });
    assert.equal(r.status, 400, 'estágio até 6 h/dia');
    r = await app.call('PATCH', `/api/rh/colaboradores/${col.id}`, { tk: tk.rh, body: { contrato_extras: {
        curso: 'Engenharia Mecânica', periodo: '6º semestre', instituicao_nome: 'Faculdade X', instituicao_email: 'estagios@facx.edu.br',
        jornada_diaria: '6', vigencia_fim: '2027-11-30', seguradora: 'Seguradora Y', apolice: 'AP-123', atividades: 'Apoio em PMOC <script>' } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.contrato_extras.curso, 'Engenharia Mecânica');
    const Contratos = require('../services/rh/contratos');
    const row = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [col.id]);
    const d = Contratos.dadosDoContrato(row, { gestorNome: 'Carlos' });
    assert.equal(d.contrato.vigencia_fim, '30/11/2027');
    assert.equal(d.contrato.supervisor, 'Carlos', 'supervisor = gestor por padrão');
    assert.equal(d.contrato.modalidade, 'não obrigatório');
    assert.match(d.contrato.atividades, /&lt;script&gt;/);
    const M = require('../services/rh/modelosContrato');
    const html = Contratos.preencher(M.MODELOS.estagio.html, d);
    assert.match(html, /Faculdade X/);
    assert.match(html, /Lei nº 11\.788\/2008/);
    assert.ok(!/\{\{/.test(html), 'nenhuma variável sobrando');
    for (const k of ['clt', 'pj', 'freelancer']) assert.ok(!/\{\{/.test(Contratos.preencher(M.MODELOS[k].html, d)), k);
});

