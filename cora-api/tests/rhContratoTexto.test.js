// RH Fase 3c — contrato editável antes do envio, nova assinatura a cada alteração e termo aditivo (Autentique simulada, PG real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { load } = require('./_stubs');
const { disponivel, prepararBanco } = require('./_pg');

process.env.RH_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhtxt-'));
process.env.RH_REPRESENTANTE_NOME = 'Diretor Renostter';
process.env.RH_REPRESENTANTE_EMAIL = 'diretor@renostter.com';

const Texto = load('services/rh/textoContrato');

test('sanitizar: só blocos do PDF, sem atributos, script, imagem ou link; campos {{}} ficam', () => {
    const sujo = '<div class="x" onclick="alert(1)">Olá {{colaborador.nome}}</div><script>alert(1)</script><img src=x onerror=alert(1)>'
        + '<h2 style="color:red">Cláusula</h2><p><a href="javascript:alert(1)">link</a> 3 < 5 &nbsp;</p><p><br></p><ul><li>item</li></ul><iframe src="//x"></iframe>';
    const limpo = Texto.sanitizarTexto(sujo);
    assert.equal(limpo, '<p>Olá {{colaborador.nome}}</p><h2>Cláusula</h2><p>link 3 &lt; 5  </p><ul><li>item</li></ul>');
    assert.throws(() => Texto.sanitizarTexto('x'.repeat(210 * 1024)), /tamanho máximo/);
    const chaves = new Set(['colaborador.nome']);
    assert.doesNotThrow(() => Texto.validarCampos('<p>{{ colaborador.nome }}</p>', chaves));
    assert.throws(() => Texto.validarCampos('<p>{{colaborador.senha}}</p>', chaves), /desconhecido/);
});

test('aditivo: cláusula por dado alterado; CLT cita o art. 468; estágio inclui a instituição', () => {
    const clt = Texto.htmlAditivo({ tipoBase: 'clt', numero: 2, assinadoEm: '2026-11-16T16:17:00Z', pendencias: [{ campo: 'salario' }, 'cargo'] });
    assert.match(clt, /TERMO ADITIVO Nº 2 AO CONTRATO INDIVIDUAL DE TRABALHO/);
    assert.match(clt, /firmado em 16\/11\/2026/);
    assert.match(clt, /<h2>Cláusula 1ª — Remuneração<\/h2>\n<p>A remuneração mensal passa a ser de \{\{colaborador\.salario\}\}/);
    assert.match(clt, /\{\{colaborador\.salario\}\}/);
    assert.match(clt, /Cláusula 2ª — Função/);
    assert.match(clt, /Cláusula 3ª — Ratificação/);
    assert.match(clt, /art\. 468 da CLT/);
    const est = Texto.htmlAditivo({ tipoBase: 'estagio', numero: 1, pendencias: [] });
    assert.match(est, /INSTITUIÇÃO DE ENSINO/);
    assert.match(est, /Descreva aqui a alteração/);
    assert.doesNotMatch(est, /art\. 468/);
});

test('mudança na ficha: salário igual (cifra diferente) não conta; jornada do contrato conta', () => {
    const abrir = (v) => (v ? v.replace('cifra-', '').replace(/-\d$/, '') : '');
    const antes = { salario_cifrado: 'cifra-3000-1', cargo: 'Técnico', admissao: '2026-11-03', contrato_extras: '{"horario":"8h-17h"}' };
    assert.deepEqual(Texto.camposContratuaisAlterados(antes, { salario_cifrado: 'cifra-3000-2', cargo: 'Técnico', admissao: '2026-11-03' }, abrir), []);
    assert.deepEqual(Texto.camposContratuaisAlterados(antes, { salario_cifrado: 'cifra-3500-2', contrato_extras: '{"horario":"9h-18h"}' }, abrir),
        ['salario', 'contrato_extras.horario']);
    const j = Texto.juntarPendencias(Texto.juntarPendencias(null, ['salario']), ['salario', 'cargo']);
    assert.deepEqual(JSON.parse(j).map((p) => p.campo), ['salario', 'cargo']);
    assert.equal(Texto.lerPendencias(j)[0].rotulo, 'Salário / valor');
});

const T = disponivel ? test : test.skip;
let banco, app, db, tk, Contratos;
const PDF_ASSINADO = Buffer.from('%PDF-1.4\n% assinado\n%%EOF');
const fake = { isMock: false, enviados: [], n: 0, excluidos: [], estado: 'assinado',
    async deleteDocument(id) { this.excluidos.push(id); return true; },
    async createDocumentFromPdf(a) { this.enviados.push(a); this.n++; return { id: 'doc-' + this.n, signatures: a.signers.map((s, i) => ({ email: s.email, link: `https://assina.test/${this.n}/${i}` })) }; },
    async getDocumentFiles() {
        const assinou = this.estado === 'assinado';
        return { signed: assinou ? 'https://arquivos.test/assinado.pdf' : null,
            signatures: [{ email: 'a', assinou, recusou: this.estado === 'recusado', acao: 'SIGN' }, { email: 'b', assinou, acao: 'SIGN' }] };
    },
    async baixarArquivo() { return PDF_ASSINADO; },
};
const CONTRATO = { cargo: 'Técnico', area: 'Operação', tipo_contrato: 'CLT', admissao: '2026-11-20', cpf: '', salario: 'R$ 3.000,00', perfil_erp: 'nenhum', email: 'lia@x.com' };
const ctrDe = (id) => db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [id]);
const assinarNaAutentique = async (id) => Contratos.verificarNaAutentique(db, { contrato: await ctrDe(id) });

let k = {};
before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['t_rh', 'rh']]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, quantidade) VALUES ('vag_t', 'Técnico', 'd', 'CLT', 'aberta', 5)`);
    await db.dbRun(`INSERT INTO rh_candidatos (id, nome, email) VALUES ('c_t1', 'Lia Lima', 'lia@x.com')`);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa) VALUES ('d_t1', 'vag_t', 'c_t1', 'proposta')`);
    Contratos = load('services/rh/contratos');
    Contratos._usarAutentique(fake);
    app = await startRhApp();
    tk = app.token('t_rh', 'rh');
    const r = await app.call('POST', '/api/rh/candidaturas/d_t1/contratar', { tk, body: CONTRATO });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    k = { ctr: r.body.data.contrato_id, col: r.body.data.colaborador.id };
    assert.equal((await app.call('POST', `/api/rh/contratos/${k.ctr}/gerar`, { tk })).status, 200);
});
after(async () => { if (Contratos) Contratos._usarAutentique(null); if (app) await app.close(); if (banco) await banco.descartar(); });

T('editar antes do envio: campos automáticos, texto salvo limpo, PDF refeito e auditoria', async () => {
    let r = await app.call('GET', `/api/rh/contratos/${k.ctr}/texto`, { tk });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const t = r.body.data;
    assert.equal(t.personalizado, false);
    assert.equal(t.editavel, true);
    assert.equal(t.html, t.modelo_html);
    assert.match(t.html, /\{\{colaborador\.salario\}\}/);
    assert.equal(t.campos.find((c) => c.chave === 'colaborador.nome').valor, 'Lia Lima');
    assert.equal(t.campos.find((c) => c.chave === 'colaborador.salario').rotulo, 'Salário / valor');

    r = await app.call('PUT', `/api/rh/contratos/${k.ctr}/texto`, { tk, body: { html: t.html + '<p>{{colaborador.senha}}</p>' } });
    assert.equal(r.status, 400, 'campo desconhecido');
    // salvar sem mudança não personaliza
    r = await app.call('PUT', `/api/rh/contratos/${k.ctr}/texto`, { tk, body: { html: t.html } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(Number(r.body.data.personalizado), 0);

    const pdfAntes = (await ctrDe(k.ctr)).pdf_arquivo_id;
    const novo = t.html.replace('<h2>Cláusula 8ª', '<h2>Cláusula 8ª — Vale-refeição</h2><p>A EMPREGADORA fornecerá vale-refeição de R$ 30,00 por dia trabalhado a {{colaborador.nome}}.</p><script>x()</script><h2>Cláusula 9ª');
    r = await app.call('PUT', `/api/rh/contratos/${k.ctr}/texto`, { tk, body: { html: novo } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(Number(r.body.data.personalizado), 1);
    assert.equal(r.body.data.situacao, 'aguardando_aprovacao');
    const row = await ctrDe(k.ctr);
    assert.match(row.html_personalizado, /vale-refeição/);
    assert.doesNotMatch(row.html_personalizado, /script/);
    assert.notEqual(row.pdf_arquivo_id, pdfAntes, 'PDF refeito');
    const aud = await db.dbGet(`SELECT detalhes_json FROM logs_auditoria WHERE acao = 'RH_CONTRATO_TEXTO_EDITADO' AND entidade_id = ? ORDER BY id DESC LIMIT 1`, [k.ctr]);
    const det = typeof aud.detalhes_json === 'string' ? JSON.parse(aud.detalhes_json) : aud.detalhes_json;
    assert.ok(det.antes && det.depois && det.depois.includes('vale-refeição'));

    r = await app.call('GET', `/api/rh/colaboradores/${k.col}/contrato`, { tk });
    assert.equal(r.body.data.personalizado, true);
    assert.equal(r.body.data.editado_por_nome, 'Usuário t_rh');
});

T('aprovar texto alterado exige "revisei"; editar depois do envio cancela a assinatura e pede de novo', async () => {
    let r = await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Revisei/);
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk, body: { revisado: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.situacao, 'enviado');
    const doc = (await ctrDe(k.ctr)).autentique_id;

    const t = (await app.call('GET', `/api/rh/contratos/${k.ctr}/texto`, { tk })).body.data;
    const novo = t.html.replace('R$ 30,00', 'R$ 35,00');
    r = await app.call('PUT', `/api/rh/contratos/${k.ctr}/texto`, { tk, body: { html: novo } });
    assert.equal(r.status, 409, 'precisa confirmar o cancelamento');
    assert.equal((await ctrDe(k.ctr)).situacao, 'enviado');
    r = await app.call('PUT', `/api/rh/contratos/${k.ctr}/texto`, { tk, body: { html: novo, confirmar_cancelamento: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.cancelou_assinatura, true);
    const row = await ctrDe(k.ctr);
    assert.deepEqual([row.situacao, row.autentique_id, row.enviado_em], ['aguardando_aprovacao', null, null]);
    assert.ok(fake.excluidos.includes(doc), 'pedido antigo cancelado na Autentique');
    assert.match(row.html_personalizado, /R\$ 35,00/);

    // voltar ao modelo padrão
    r = await app.call('DELETE', `/api/rh/contratos/${k.ctr}/texto`, { tk });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(Number(r.body.data.personalizado), 0);
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk });
    assert.equal(r.status, 200, 'texto do modelo não pede a confirmação');
    const sig = await assinarNaAutentique(k.ctr);
    assert.equal(sig.resultado, 'assinado', JSON.stringify(sig));
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_colaboradores WHERE id = ?`, [k.col])).situacao, 'ativo');
    r = await app.call('PUT', `/api/rh/contratos/${k.ctr}/texto`, { tk, body: { html: novo } });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /aditivo/);
});

T('ficha alterada depois da assinatura: contrato desatualizado; "não precisa" limpa', async () => {
    let r = await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk, body: { salario: 'R$ 3.000,00', telefone: '11999990000' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.avisos.contrato_desatualizado, undefined, 'mesmo salário: nada muda');
    r = await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk, body: { cargo: 'Técnico Sênior' } });
    assert.deepEqual(r.body.avisos.contrato_desatualizado, ['Cargo']);
    r = await app.call('GET', `/api/rh/colaboradores/${k.col}/contrato`, { tk });
    assert.deepEqual(r.body.data.pendencias.map((p) => p.campo), ['cargo']);
    r = await app.call('DELETE', `/api/rh/colaboradores/${k.col}/contrato/pendencias`, { tk });
    assert.equal(r.body.data.dispensadas, 1);
    assert.equal((await db.dbGet(`SELECT contrato_pendencias FROM rh_colaboradores WHERE id = ?`, [k.col])).contrato_pendencias, null);
    assert.ok(await db.dbGet(`SELECT id FROM logs_auditoria WHERE acao = 'RH_CONTRATO_PENDENCIAS_DISPENSADAS' AND entidade_id = ?`, [k.col]));
});

T('termo aditivo: cláusulas dos dados alterados, aprovação, assinatura; contrato original continua', async () => {
    await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk, body: { salario: 'R$ 3.600,00' } });
    let r = await app.call('POST', `/api/rh/colaboradores/${k.col}/aditivo`, { tk });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const ad = r.body.data;
    assert.deepEqual([ad.tipo, ad.situacao, ad.aditivo_numero, ad.origem_id, Number(ad.personalizado)], ['aditivo', 'rascunho', 1, k.ctr, 1]);
    r = await app.call('POST', `/api/rh/colaboradores/${k.col}/aditivo`, { tk });
    assert.equal(r.status, 409, 'um aditivo em andamento por vez');

    const t = (await app.call('GET', `/api/rh/contratos/${ad.id}/texto`, { tk })).body.data;
    assert.equal(t.aditivo, true);
    assert.equal(t.modelo_html, null);
    assert.match(t.html, /TERMO ADITIVO Nº 1/);
    assert.match(t.html, /Remuneração/);
    assert.equal((await app.call('DELETE', `/api/rh/contratos/${ad.id}/texto`, { tk })).status, 409, 'aditivo não tem modelo padrão');
    r = await app.call('PUT', `/api/rh/contratos/${ad.id}/texto`, { tk, body: { html: t.html.replace('___/___/______.', '01/12/2026.') } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.situacao, 'aguardando_aprovacao');
    r = await app.call('POST', `/api/rh/contratos/${ad.id}/enviar`, { tk, body: { revisado: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(fake.enviados.at(-1).name, /Termo aditivo nº 1/);
    assert.deepEqual(fake.enviados.at(-1).signers.map((s) => s.email), ['lia@x.com', 'diretor@renostter.com']);

    const sig = await assinarNaAutentique(ad.id);
    assert.equal(sig.resultado, 'assinado', JSON.stringify(sig));
    const row = await ctrDe(ad.id);
    const arq = await db.dbGet(`SELECT nome_original FROM rh_arquivos WHERE id = ?`, [row.assinado_arquivo_id]);
    assert.match(arq.nome_original, /Termo aditivo nº 1 assinado/);
    assert.equal((await db.dbGet(`SELECT contrato_pendencias FROM rh_colaboradores WHERE id = ?`, [k.col])).contrato_pendencias, null, 'pendências resolvidas');
    assert.equal((await ctrDe(k.ctr)).situacao, 'assinado', 'contrato original intacto');
    r = await app.call('GET', `/api/rh/colaboradores/${k.col}/contrato`, { tk });
    assert.equal(r.body.data.id, ad.id);
    assert.deepEqual(r.body.data.historico.map((x) => x.tipo), ['aditivo', 'clt']);
    assert.equal(r.body.data.base_assinado, true);
});

T('aditivo recusado ou cancelado não desfaz a contratação; avisos próprios do aditivo', async () => {
    let r = await app.call('POST', `/api/rh/colaboradores/${k.col}/aditivo`, { tk });
    assert.equal(r.status, 201);
    const ad = r.body.data;
    assert.equal(ad.aditivo_numero, 2);
    await app.call('POST', `/api/rh/contratos/${ad.id}/gerar`, { tk });
    await app.call('POST', `/api/rh/contratos/${ad.id}/enviar`, { tk, body: { revisado: true } });
    fake.estado = 'recusado';
    const v = await assinarNaAutentique(ad.id);
    fake.estado = 'assinado';
    assert.equal(v.resultado, 'recusado');
    const pdf = await db.dbGet(`SELECT removido_em FROM rh_arquivos WHERE id = ?`, [(await ctrDe(ad.id)).pdf_arquivo_id]);
    assert.ok(pdf.removido_em, 'PDF do aditivo recusado sai da ficha');
    assert.equal(v.colaborador, null);
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_colaboradores WHERE id = ?`, [k.col])).situacao, 'ativo');
    assert.equal((await db.dbGet(`SELECT etapa FROM rh_candidaturas WHERE id = 'd_t1'`)).etapa, 'contratado');

    const A = load('services/rh/avisosContrato');
    const ctx = { contrato: { tipo: 'aditivo', aditivo_numero: 2, situacao: 'recusado' }, col: { nome: 'Lia Lima', email: 'lia@x.com', tipo_contrato: 'CLT' },
        gestor: { nome: 'G', email: 'g@x.com' }, painelUrl: 'https://erp/x', diasDesdeEnvio: 5 };
    assert.equal(A.montar('boas_vindas', ctx)[0].subject, 'Termo aditivo assinado');
    assert.deepEqual(A.montar('aviso_gestor', ctx), []);
    assert.match(A.montar('checklist_rh', ctx)[0].html, /S-2206/);
    assert.match(A.montar('contratacao_desfeita', ctx)[0].html, /continua valendo/);
    assert.match(A.montar('assinatura_pendente', ctx)[0].subject, /Termo aditivo/);

    // sem contrato assinado no ERP: não há o que aditar
    await db.dbRun(`INSERT INTO rh_colaboradores (id, tenant_id, nome, tipo_contrato, admissao, situacao) VALUES ('col_sem', 'tnt_default', 'Sem Contrato', 'CLT', '2026-01-01', 'ativo')`);
    r = await app.call('POST', `/api/rh/colaboradores/col_sem/aditivo`, { tk });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /Não há contrato assinado/);
});
