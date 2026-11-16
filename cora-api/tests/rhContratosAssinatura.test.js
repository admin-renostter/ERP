// RH Fase 3b — envio para a Autentique, webhook e contratação desfeita (Autentique simulada, PG real).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { load } = require('./_stubs');
const { disponivel, prepararBanco } = require('./_pg');

process.env.RH_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rhass-'));
process.env.AUTENTIQUE_WEBHOOK_SECRET = 'segredo-webhook-teste';
process.env.RH_REPRESENTANTE_NOME = 'Diretor Renostter';
process.env.RH_REPRESENTANTE_EMAIL = 'diretor@renostter.com';

const T = disponivel ? test : test.skip;
let banco, app, db, tk, Contratos;
const PDF_ASSINADO = Buffer.from('%PDF-1.4\n% assinado\n%%EOF');
const fake = { isMock: false, enviados: [], falhar: false, n: 0, excluidos: [], atraso: 0,
    async deleteDocument(id) { this.excluidos.push(id); return true; },
    async createDocumentFromPdf(a) {
        if (this.falhar) throw new Error('HTTP 503 fora do ar');
        if (this.atraso) await new Promise((r) => setTimeout(r, this.atraso));
        this.enviados.push(a); this.n++;
        return { id: 'doc-' + this.n, signatures: a.signers.map((s, i) => ({ email: s.email, link: `https://assina.test/${this.n}/${i}` })) };
    },
    estado: 'assinado',
    async getDocumentFiles() {
        if (this.erroConsulta) throw new Error('Autentique fora do ar');
        const assinou = this.estado === 'assinado';
        return { signed: assinou ? 'https://arquivos.test/assinado.pdf' : null,
            // como na Autentique: o criador do documento vem na lista, sem ação de assinar
            signatures: [{ email: 'criador@x.com', assinou: false, recusou: false, acao: null },
                { email: 'a', assinou, recusou: this.estado === 'recusado', acao: 'SIGN' }, { email: 'b', assinou, acao: 'SIGN' }] };
    },
    async baixarArquivo() { return PDF_ASSINADO; },
};
const CONTRATO = { cargo: 'Técnico', area: 'Operação', tipo_contrato: 'CLT', admissao: '2026-11-20', cpf: '', perfil_erp: 'tecnico' };
const assinar = (raw) => crypto.createHmac('sha256', 'segredo-webhook-teste').update(raw).digest('hex');
async function webhook(corpo, { assinatura } = {}) {
    const raw = JSON.stringify(corpo);
    const r = await fetch(app.base + '/api/webhooks/autentique', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-autentique-signature': assinatura || assinar(raw) }, body: raw });
    return { status: r.status, body: await r.json() };
}

let seq = 0;
async function novaContratacao({ email = 'pessoa@x.com', perfil = 'tecnico' } = {}) {
    seq++;
    await db.dbRun(`INSERT INTO rh_candidatos (id, nome, email) VALUES (?, ?, ?)`, [`c_${seq}`, `Pessoa ${seq}`, email || `p${seq}@x.com`]);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa) VALUES (?, 'vag_a', ?, 'proposta')`, [`d_${seq}`, `c_${seq}`]);
    const r = await app.call('POST', `/api/rh/candidaturas/d_${seq}/contratar`, { tk: tk.rh, body: { ...CONTRATO, email: email || '', perfil_erp: perfil } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const ctr = r.body.data.contrato_id;
    const g = await app.call('POST', `/api/rh/contratos/${ctr}/gerar`, { tk: tk.rh });
    assert.equal(g.status, 200, JSON.stringify(g.body));
    return { ctr, col: r.body.data.colaborador.id, cand: `d_${seq}` };
}

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    const { startRhApp, criarUsuarios } = require('./_rhApp');
    await criarUsuarios(db.dbRun, [['y_rh', 'rh'], ['y_adm', 'admin']]);
    await db.dbRun(`INSERT INTO rh_vagas (id, titulo, descricao, tipo_contrato, situacao, quantidade) VALUES ('vag_a', 'Técnico', 'd', 'CLT', 'aberta', 50)`);
    Contratos = load('services/rh/contratos');
    Contratos._usarAutentique(fake);
    app = await startRhApp({ webhook: true });
    tk = { rh: app.token('y_rh', 'rh'), adm: app.token('y_adm', 'admin') };
});
after(async () => { if (Contratos) Contratos._usarAutentique(null); if (app) await app.close(); if (banco) await banco.descartar(); });

T('enviar: sem e-mail 400; Autentique fora do ar mantém aguardando com erro; envio com colaborador + representante', async () => {
    const semEmail = await novaContratacao({ email: null, perfil: 'nenhum' });
    await db.dbRun(`UPDATE rh_colaboradores SET email = NULL WHERE id = ?`, [semEmail.col]);
    let r = await app.call('POST', `/api/rh/contratos/${semEmail.ctr}/enviar`, { tk: tk.rh });
    assert.equal(r.status, 400);
    assert.match(r.body.error.message || r.body.error, /e-mail/i);

    const k = await novaContratacao({ email: 'ana@x.com' });
    fake.falhar = true;
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    assert.equal(r.status, 502);
    let row = await db.dbGet(`SELECT situacao, erro FROM rh_contratos WHERE id = ?`, [k.ctr]);
    assert.equal(row.situacao, 'aguardando_aprovacao');
    assert.match(row.erro, /503/);
    fake.falhar = false;
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.situacao, 'enviado');
    assert.equal(r.body.data.erro, null);
    assert.match(r.body.data.autentique_link, /^https:\/\/assina\.test\//);
    assert.deepEqual(fake.enviados.at(-1).signers.map((s) => s.email), ['ana@x.com', 'diretor@renostter.com']);
    assert.equal(fake.enviados.at(-1).pdf.subarray(0, 4).toString(), '%PDF');
    assert.ok(await db.dbGet(`SELECT id FROM rh_eventos_saida WHERE tipo = 'rh.contrato.enviado' AND payload_json LIKE ?`, [`%${k.ctr}%`]));
});

T('acesso RH/Admin: RH não aprova o envio, Admin sim', async () => {
    const k = await novaContratacao({ email: 'gerente@x.com', perfil: 'rh' });
    let r = await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    assert.equal(r.status, 403);
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.adm });
    assert.equal(r.status, 200, JSON.stringify(r.body));
});

T('webhook: assinatura errada 401; finished salva PDF, ativa e cria usuário; repetido não duplica', async () => {
    const k = await novaContratacao({ email: 'bia@x.com' });
    await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    const docId = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k.ctr])).autentique_id;
    const corpo = { event: { type: 'document.finished', data: { object: { id: docId, files: { signed: 'https://arquivos.test/x.pdf' } } } } };
    let r = await webhook(corpo, { assinatura: 'ab'.repeat(32) });
    assert.equal(r.status, 401);
    r = await webhook(corpo);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.resultado, 'assinado');
    const ctr = await db.dbGet(`SELECT * FROM rh_contratos WHERE id = ?`, [k.ctr]);
    assert.equal(ctr.situacao, 'assinado');
    assert.equal(ctr.erro, null);
    const arq = await db.dbGet(`SELECT categoria, caminho FROM rh_arquivos WHERE id = ?`, [ctr.assinado_arquivo_id]);
    assert.equal(arq.categoria, 'contrato_assinado');
    assert.equal(fs.readFileSync(arq.caminho).toString(), PDF_ASSINADO.toString());
    const col = await db.dbGet(`SELECT situacao, usuario_id FROM rh_colaboradores WHERE id = ?`, [k.col]);
    assert.equal(col.situacao, 'ativo');
    const u = await db.dbGet(`SELECT email, role FROM usuarios WHERE id = ?`, [col.usuario_id]);
    assert.deepEqual([u.email, u.role], ['bia@x.com', 'tech']);
    r = await webhook(corpo);
    assert.equal(r.body.resultado, 'duplicado');
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_arquivos WHERE dono_id = ? AND categoria = 'contrato_assinado'`, [k.col])).n), 1);
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_eventos_saida WHERE tipo = 'rh.contrato.assinado' AND payload_json LIKE ?`, [`%${k.ctr}%`])).n), 1);
});

T('webhook formato antigo (signed) e signature.accepted também concluem', async () => {
    const k = await novaContratacao({ email: 'caio@x.com', perfil: 'nenhum' });
    await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    const docId = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k.ctr])).autentique_id;
    const r = await webhook({ event: { type: 'signature.accepted', data: { object: { id: 'sig-1', document: { id: docId } } } } });
    assert.equal(r.body.resultado, 'assinado', JSON.stringify(r.body));
    const k2 = await novaContratacao({ email: 'davi@x.com', perfil: 'nenhum' });
    await app.call('POST', `/api/rh/contratos/${k2.ctr}/enviar`, { tk: tk.rh });
    const doc2 = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k2.ctr])).autentique_id;
    const r2 = await webhook({ event: 'signed', document: { id: doc2 } });
    assert.equal(r2.body.resultado, 'assinado');
});

T('recusado: candidatura volta para proposta; sem documentos o colaborador some, com documentos fica desligado', async () => {
    const k = await novaContratacao({ email: 'eva@x.com' });
    await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    let doc = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k.ctr])).autentique_id;
    let r = await webhook({ event: { type: 'signature.rejected', data: { object: { id: 'sig-x', document: doc } } } });
    assert.equal(r.body.resultado, 'recusado', JSON.stringify(r.body));
    assert.equal(r.body.colaborador, 'apagado');
    assert.equal(await db.dbGet(`SELECT id FROM rh_colaboradores WHERE id = ?`, [k.col]), undefined);
    assert.equal((await db.dbGet(`SELECT etapa FROM rh_candidaturas WHERE id = ?`, [k.cand])).etapa, 'proposta');
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_contratos WHERE id = ?`, [k.ctr])).situacao, 'recusado');
    assert.ok(await db.dbGet(`SELECT id FROM rh_eventos_saida WHERE tipo = 'rh.contrato.recusado' AND payload_json LIKE ?`, [`%${k.ctr}%`]));

    const k2 = await novaContratacao({ email: 'fabi@x.com' });
    await db.dbRun(`INSERT INTO rh_arquivos (id, tenant_id, dono_tipo, dono_id, categoria, nome_original, mime, tamanho, sha256, caminho)
        VALUES ('arq_aso', 'tnt_default', 'colaborador', ?, 'aso', 'aso.pdf', 'application/pdf', 10, 'x', '/nao/existe')`, [k2.col]);
    await app.call('POST', `/api/rh/contratos/${k2.ctr}/enviar`, { tk: tk.rh });
    doc = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k2.ctr])).autentique_id;
    r = await webhook({ event: { type: 'signature.rejected', data: { object: { document: { id: doc } } } } });
    assert.equal(r.body.colaborador, 'desligado');
    const col = await db.dbGet(`SELECT situacao, candidatura_id FROM rh_colaboradores WHERE id = ?`, [k2.col]);
    assert.deepEqual([col.situacao, col.candidatura_id], ['desligado', null]);
    // pode contratar de novo a mesma candidatura
    r = await app.call('POST', `/api/rh/candidaturas/${k2.cand}/contratar`, { tk: tk.rh, body: { ...CONTRATO, email: 'fabi@x.com' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
});

T('expiração: enviado há 11 dias → expirado; há 9 dias continua', async () => {
    const a = await novaContratacao({ email: 'gil@x.com' });
    const b = await novaContratacao({ email: 'hel@x.com' });
    for (const k of [a, b]) await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    await db.dbRun(`UPDATE rh_contratos SET enviado_em = CURRENT_TIMESTAMP - INTERVAL '11 days' WHERE id = ?`, [a.ctr]);
    await db.dbRun(`UPDATE rh_contratos SET enviado_em = CURRENT_TIMESTAMP - INTERVAL '9 days' WHERE id = ?`, [b.ctr]);
    fake.estado = 'pendente';
    const r = await Contratos.expirarVencidos(db);
    fake.estado = 'assinado';
    assert.equal(r.expirados, 1);
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_contratos WHERE id = ?`, [a.ctr])).situacao, 'expirado');
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_contratos WHERE id = ?`, [b.ctr])).situacao, 'enviado');
    fake.estado = 'pendente';
    assert.equal((await Contratos.expirarVencidos(db)).expirados, 0);
    fake.estado = 'assinado';
});

T('webhook de documento que não é do RH segue para o fluxo antigo', async () => {
    const r = await webhook({ event: 'document.signed', document: { id: 'doc-de-cliente' } });
    assert.deepEqual(r.body, { legado: true });
});

T('dois cliques em "Aprovar e enviar" criam um documento só', async () => {
    const k = await novaContratacao({ email: 'ivo@x.com' });
    const antes = fake.n;
    fake.atraso = 300;
    const rs = await Promise.all([1, 2].map(() => app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh })));
    fake.atraso = 0;
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal(fake.n - antes, 1);
});

T('cancelar: link cancelado na Autentique; contrato enviado à mão conta como documento; sem candidatura a ficha fica', async () => {
    const k = await novaContratacao({ email: 'jon@x.com' });
    await db.dbRun(`INSERT INTO rh_arquivos (id, tenant_id, dono_tipo, dono_id, categoria, nome_original, mime, tamanho, sha256, caminho)
        VALUES ('arq_papel', 'tnt_default', 'colaborador', ?, 'contrato', 'papel.pdf', 'application/pdf', 10, 'x', '/nao/existe')`, [k.col]);
    await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    const doc = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k.ctr])).autentique_id;
    let r = await app.call('POST', `/api/rh/contratos/${k.ctr}/cancelar`, { tk: tk.rh });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.colaborador, 'desligado', 'contrato em papel na ficha = tem documento');
    assert.ok(fake.excluidos.includes(doc));
    // assinou depois de cancelado → não ativa, fica registrado
    r = await webhook({ event: { type: 'document.finished', data: { object: { id: doc } } } });
    assert.equal(r.body.resultado, 'apos_encerrar');
    assert.match((await db.dbGet(`SELECT erro FROM rh_contratos WHERE id = ?`, [k.ctr])).erro, /depois de cancelado/);

    await db.dbRun(`INSERT INTO rh_colaboradores (id, nome, email, tipo_contrato, situacao) VALUES ('col_manual', 'Lia Manual', 'lia@x.com', 'PJ', 'em_admissao')`);
    r = await app.call('POST', `/api/rh/colaboradores/col_manual/contrato`, { tk: tk.rh });
    assert.equal(r.status, 201);
    const r2 = await app.call('POST', `/api/rh/colaboradores/col_manual/contrato`, { tk: tk.rh });
    assert.equal(r2.status, 409);
    r = await app.call('POST', `/api/rh/contratos/${r.body.data.id}/cancelar`, { tk: tk.rh });
    assert.equal(r.status, 200);
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_colaboradores WHERE id = 'col_manual'`)).situacao, 'em_admissao');
});

T('recusa reenviada depois de falha no meio completa o que faltou', async () => {
    const k = await novaContratacao({ email: 'kai@x.com' });
    await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    const doc = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k.ctr])).autentique_id;
    // simula: a situação mudou mas o resto não rodou
    await db.dbRun(`UPDATE rh_contratos SET situacao = 'recusado' WHERE id = ?`, [k.ctr]);
    const r = await webhook({ event: { type: 'signature.rejected', data: { object: { document: { id: doc } } } } });
    assert.equal(r.body.resultado, 'recusado', JSON.stringify(r.body));
    assert.equal((await db.dbGet(`SELECT etapa FROM rh_candidaturas WHERE id = ?`, [k.cand])).etapa, 'proposta');
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_eventos_saida WHERE tipo = 'rh.contrato.recusado' AND payload_json LIKE ?`, [`%${k.ctr}%`])).n), 1);
    await webhook({ event: { type: 'signature.rejected', data: { object: { document: { id: doc } } } } });
    assert.equal(Number((await db.dbGet(`SELECT COUNT(*) AS n FROM rh_eventos_saida WHERE tipo = 'rh.contrato.recusado' AND payload_json LIKE ?`, [`%${k.ctr}%`])).n), 1, 'sem evento duplicado');
});

T('corrigir e reenviar: e-mail corrigido na ficha, documento antigo cancelado, novo PDF e novo envio', async () => {
    const k = await novaContratacao({ email: 'errado@x.com' });
    await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    const antes = await db.dbGet(`SELECT autentique_id, pdf_arquivo_id FROM rh_contratos WHERE id = ?`, [k.ctr]);
    let r = await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk: tk.rh, body: { email: 'certo@x.com' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/reenviar`, { tk: tk.rh });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.situacao, 'enviado');
    const depois = await db.dbGet(`SELECT autentique_id, pdf_arquivo_id FROM rh_contratos WHERE id = ?`, [k.ctr]);
    assert.notEqual(depois.autentique_id, antes.autentique_id);
    assert.notEqual(depois.pdf_arquivo_id, antes.pdf_arquivo_id);
    assert.ok(fake.excluidos.includes(antes.autentique_id));
    assert.equal(fake.enviados.at(-1).signers[0].email, 'certo@x.com');
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_colaboradores WHERE id = ?`, [k.col])).situacao, 'em_admissao');
    // webhook do documento antigo não mexe no contrato (segue para o fluxo antigo)
    const w = await webhook({ event: { type: 'document.finished', data: { object: { id: antes.autentique_id } } } });
    assert.deepEqual(w.body, { legado: true });
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/reenviar`, { tk: tk.rh });
    assert.equal(r.status, 200, 'pode reenviar de novo');
});

T('excluir ficha: só contratação desfeita, só Admin; arquivos apagados do disco', async () => {
    const k = await novaContratacao({ email: 'mel@x.com' });
    const fs2 = require('fs');
    let r = await app.call('DELETE', `/api/rh/colaboradores/${k.col}`, { tk: tk.adm });
    assert.equal(r.status, 409, 'em admissão não exclui');
    await db.dbRun(`INSERT INTO rh_arquivos (id, tenant_id, dono_tipo, dono_id, categoria, nome_original, mime, tamanho, sha256, caminho)
        VALUES ('arq_mel', 'tnt_default', 'colaborador', ?, 'aso', 'aso.pdf', 'application/pdf', 10, 'x', '/nao/existe')`, [k.col]);
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/cancelar`, { tk: tk.rh });
    assert.equal(r.body.data.colaborador, 'desligado');
    const pdf = (await db.dbGet(`SELECT a.caminho FROM rh_contratos c JOIN rh_arquivos a ON a.id = c.pdf_arquivo_id WHERE c.id = ?`, [k.ctr])).caminho;
    r = await app.call('GET', `/api/rh/colaboradores/${k.col}`, { tk: tk.adm });
    assert.equal(r.body.data.pode_excluir, true);
    r = await app.call('GET', `/api/rh/colaboradores/${k.col}`, { tk: tk.rh });
    assert.equal(r.body.data.pode_excluir, undefined, 'RH não vê o botão');
    r = await app.call('DELETE', `/api/rh/colaboradores/${k.col}`, { tk: tk.rh });
    assert.equal(r.status, 403);
    r = await app.call('DELETE', `/api/rh/colaboradores/${k.col}`, { tk: tk.adm });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await db.dbGet(`SELECT id FROM rh_colaboradores WHERE id = ?`, [k.col]), undefined);
    assert.equal(fs2.existsSync(pdf), false, 'PDF do contrato apagado do disco');
    assert.ok(await db.dbGet(`SELECT id FROM logs_auditoria WHERE acao = 'RH_COLABORADOR_EXCLUIDO' AND entidade_id = ?`, [k.col]));
    // ficha desligada de quem foi ativado (contrato assinado) não pode ser excluída
    await db.dbRun(`INSERT INTO rh_colaboradores (id, nome, tipo_contrato, situacao) VALUES ('col_real', 'Real', 'CLT', 'desligado')`);
    r = await app.call('DELETE', `/api/rh/colaboradores/col_real`, { tk: tk.adm });
    assert.equal(r.status, 409);
});

T('candidatura excluída: sai do andamento e volta (reativada) ao mudar a etapa', async () => {
    await db.dbRun(`INSERT INTO rh_candidatos (id, nome, email) VALUES ('c_exc', 'Exc', 'exc@x.com')`);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa) VALUES ('d_exc', 'vag_a', 'c_exc', 'proposta')`);
    let r = await app.call('POST', '/api/rh/candidaturas/d_exc/etapa', { tk: tk.rh, body: { para: 'excluido' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await app.call('POST', '/api/rh/candidaturas/d_exc/etapa', { tk: tk.rh, body: { para: 'reprovado', motivo: 'x' } });
    assert.equal(r.status, 409, 'de excluído só volta para etapa em andamento');
    r = await app.call('POST', '/api/rh/candidaturas/d_exc/etapa', { tk: tk.rh, body: { para: 'entrevista' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ev = await db.dbGet(`SELECT texto FROM rh_eventos WHERE candidatura_id = 'd_exc' AND etapa_de = 'excluido'`);
    assert.match(ev.texto, /reativada/);
    // reprovado pode ir para Excluídos
    await app.call('POST', '/api/rh/candidaturas/d_exc/etapa', { tk: tk.rh, body: { para: 'reprovado', motivo: 'perfil' } });
    r = await app.call('POST', '/api/rh/candidaturas/d_exc/etapa', { tk: tk.rh, body: { para: 'excluido' } });
    assert.equal(r.status, 200);
});


T('editar a ficha antes do envio: PDF refeito, candidato corrigido junto, dados de qualificação no contrato', async () => {
    const k = await novaContratacao({ email: 'nina@gmial.com' });
    const antes = await db.dbGet(`SELECT pdf_arquivo_id FROM rh_contratos WHERE id = ?`, [k.ctr]);
    let r = await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk: tk.rh, body: {
        email: 'nina@gmail.com', rg: '12.345.678-9', pis: '120.54321.99-1', ctps: '1234567 série 001', nacionalidade: 'brasileira',
        estado_civil: 'solteiro(a)', endereco: 'Rua A, 10 - São Paulo/SP' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.avisos, { candidato: 'atualizado', contrato: 'regerado' });
    assert.equal(r.body.data.rg, '12.345.678-9', 'staff vê o RG aberto');
    const depois = await db.dbGet(`SELECT pdf_arquivo_id, situacao FROM rh_contratos WHERE id = ?`, [k.ctr]);
    assert.notEqual(depois.pdf_arquivo_id, antes.pdf_arquivo_id);
    assert.equal(depois.situacao, 'aguardando_aprovacao');
    const cand = await db.dbGet(`SELECT p.email FROM rh_candidaturas c JOIN rh_candidatos p ON p.id = c.candidato_id WHERE c.id = ?`, [k.cand]);
    assert.equal(cand.email, 'nina@gmail.com');
    const row = await db.dbGet(`SELECT * FROM rh_colaboradores WHERE id = ?`, [k.col]);
    assert.ok(row.rg_cifrado && !row.rg_cifrado.includes('12.345'), 'RG cifrado no banco');
    const d = Contratos.dadosDoContrato(row);
    assert.deepEqual([d.colaborador.rg, d.colaborador.estado_civil, d.colaborador.endereco], ['12.345.678-9', 'solteiro(a)', 'Rua A, 10 - São Paulo/SP']);
    r = await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk: tk.rh, body: { pis: '123' } });
    assert.equal(r.status, 400, 'PIS com 11 dígitos');
    r = await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk: tk.rh, body: { estado_civil: 'enrolado' } });
    assert.equal(r.status, 400);
    // ficha mudou sem refazer o PDF (simulado): o envio refaz antes de mandar
    await db.dbRun(`UPDATE rh_colaboradores SET cargo = 'Supervisor', updated_at = CURRENT_TIMESTAMP + INTERVAL '1 minute' WHERE id = ?`, [k.col]);
    const pdfAntes = (await db.dbGet(`SELECT pdf_arquivo_id FROM rh_contratos WHERE id = ?`, [k.ctr])).pdf_arquivo_id;
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.notEqual(r.body.data.pdf_arquivo_id, pdfAntes, 'PDF refeito antes do envio');
    // depois de enviado: editar avisa para reenviar; tipo de contrato não muda
    r = await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk: tk.rh, body: { telefone: '11999990000' } });
    assert.equal(r.body.avisos.contrato, 'enviado');
    r = await app.call('PATCH', `/api/rh/colaboradores/${k.col}`, { tk: tk.rh, body: { tipo_contrato: 'PJ' } });
    assert.equal(r.status, 409);
});

T('conferir e-mail: domínio parecido com provedor comum', async () => {
    const C = load('services/rh/conferirEmail');
    assert.equal(C.dominioParecido('gmial.com'), 'gmail.com');
    assert.equal(C.dominioParecido('hotmal.com'), 'hotmail.com');
    assert.equal(C.dominioParecido('gmail.com'), null);
    assert.equal(C.dominioParecido('renostter.com'), null);
    const r = await C.conferirEmail('ana@outlok.com');
    assert.equal(r.suspeito, true);
    assert.equal(r.sugestao, 'ana@outlook.com');
    const semDominio = await C.conferirEmail('ana@nao-existe.invalid', { resolver: {
        resolveMx: async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); },
        resolve4: async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); } } });
    assert.equal(semDominio.suspeito, true);
    const ok = await C.conferirEmail('ana@empresa.com.br', { resolver: { resolveMx: async () => [{ exchange: 'mx' }] } });
    assert.equal(ok.suspeito, false);
});

T('modelo-base sem edição é atualizado para a versão com qualificação; editado fica como está', async () => {
    const M = load('services/rh/modelosContrato');
    const atual = await db.dbGet(`SELECT html_content FROM contract_templates WHERE slug = 'rh-contrato-clt'`);
    assert.match(atual.html_content, /colaborador\.rg/);
    await db.dbRun(`UPDATE contract_templates SET html_content = ? WHERE slug = 'rh-contrato-clt'`, [M.MODELOS.clt.anteriores[0]]);
    await db.dbRun(`UPDATE contract_templates SET html_content = 'meu texto' WHERE slug = 'rh-contrato-pj'`);
    await M.garantirModelos(db);
    assert.match((await db.dbGet(`SELECT html_content FROM contract_templates WHERE slug = 'rh-contrato-clt'`)).html_content, /colaborador\.rg/);
    assert.equal((await db.dbGet(`SELECT html_content FROM contract_templates WHERE slug = 'rh-contrato-pj'`)).html_content, 'meu texto');
});

T('termo de estágio vai para a Autentique com a instituição de ensino como signatária', async () => {
    seq++;
    await db.dbRun(`INSERT INTO rh_candidatos (id, nome, email) VALUES (?, 'Est', 'est@x.com')`, [`c_${seq}`]);
    await db.dbRun(`INSERT INTO rh_candidaturas (id, vaga_id, candidato_id, etapa) VALUES (?, 'vag_a', ?, 'proposta')`, [`d_${seq}`, `c_${seq}`]);
    let r = await app.call('POST', `/api/rh/candidaturas/d_${seq}/contratar`, { tk: tk.rh, body: { ...CONTRATO, tipo_contrato: 'Estagio', email: 'est@x.com', perfil_erp: 'nenhum' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const ctr = r.body.data.contrato_id; const col = r.body.data.colaborador.id;
    r = await app.call('PATCH', `/api/rh/colaboradores/${col}`, { tk: tk.rh, body: { contrato_extras: { instituicao_nome: 'Fac X', instituicao_representante: 'Coord. Ana', instituicao_email: 'estagio@facx.edu.br' } } });
    assert.equal(r.body.avisos.contrato, 'regerado');
    r = await app.call('POST', `/api/rh/contratos/${ctr}/enviar`, { tk: tk.rh });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(fake.enviados.at(-1).signers.map((s) => s.email), ['est@x.com', 'diretor@renostter.com', 'estagio@facx.edu.br']);
});

T('webhook no formato real da Autentique (data.object = "signature", document = id) conclui o contrato', async () => {
    const k = await novaContratacao({ email: 'real@x.com', perfil: 'nenhum' });
    await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    const doc = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k.ctr])).autentique_id;
    const corpo = { id: 'wh_1', object: 'webhook', event: { id: 'ev_1', object: 'event', type: 'signature.accepted',
        data: { object: 'signature', public_id: 'sig_9', email: 'real@x.com', document: doc, signed: '2026-11-16T12:59:48.000000Z' } } };
    const r = await webhook(corpo);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.resultado, 'assinado', JSON.stringify(r.body));
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_colaboradores WHERE id = ?`, [k.col])).situacao, 'ativo');
    const k2 = await novaContratacao({ email: 'real2@x.com', perfil: 'nenhum' });
    await app.call('POST', `/api/rh/contratos/${k2.ctr}/enviar`, { tk: tk.rh });
    const doc2 = (await db.dbGet(`SELECT autentique_id FROM rh_contratos WHERE id = ?`, [k2.ctr])).autentique_id;
    const r2 = await webhook({ event: { type: 'document.finished', data: { object: 'document', id: doc2, files: { signed: 'https://arquivos.test/y.pdf' } } } });
    assert.equal(r2.body.resultado, 'assinado', JSON.stringify(r2.body));
});

T('verificar na Autentique: pendente, assinado (conclui) e rotina horária', async () => {
    const k = await novaContratacao({ email: 'ver@x.com', perfil: 'nenhum' });
    await app.call('POST', `/api/rh/contratos/${k.ctr}/enviar`, { tk: tk.rh });
    fake.estado = 'pendente';
    let r = await app.call('POST', `/api/rh/contratos/${k.ctr}/verificar`, { tk: tk.rh });
    assert.equal(r.body.data.resultado, 'pendente');
    assert.equal(r.body.data.contrato.situacao, 'enviado');
    fake.estado = 'assinado';
    r = await app.call('POST', `/api/rh/contratos/${k.ctr}/verificar`, { tk: tk.rh });
    assert.equal(r.body.data.resultado, 'assinado', JSON.stringify(r.body));
    assert.equal(r.body.data.contrato.situacao, 'assinado');
    // rotina: conclui os enviados já assinados
    const k2 = await novaContratacao({ email: 'ver2@x.com', perfil: 'nenhum' });
    await app.call('POST', `/api/rh/contratos/${k2.ctr}/enviar`, { tk: tk.rh });
    const v = await Contratos.verificarEnviados(db);
    assert.ok(v.concluidos >= 1);
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_contratos WHERE id = ?`, [k2.ctr])).situacao, 'assinado');
    // Autentique fora do ar na expiração: não expira
    const k3 = await novaContratacao({ email: 'ver3@x.com', perfil: 'nenhum' });
    await app.call('POST', `/api/rh/contratos/${k3.ctr}/enviar`, { tk: tk.rh });
    await db.dbRun(`UPDATE rh_contratos SET enviado_em = CURRENT_TIMESTAMP - INTERVAL '11 days' WHERE id = ?`, [k3.ctr]);
    fake.erroConsulta = true;
    await Contratos.expirarVencidos(db);
    fake.erroConsulta = false;
    assert.equal((await db.dbGet(`SELECT situacao FROM rh_contratos WHERE id = ?`, [k3.ctr])).situacao, 'enviado');
});

