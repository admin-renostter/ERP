// Comercial integrado, fase E: implantação do cliente depois da assinatura.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Onb;
const TN = 'tnt_default';
const sp = (s) => new Date(`${s}-03:00`);
const emails = [];

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Onb = require('../services/contratos/onboarding');
    Onb._usarCarteiro(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, email, telefone, tenant_id) VALUES
        ('c1', 'Clínica Sorriso Ltda', 'Clínica Sorriso', 'adm@sorriso.com.br', '11999990000', '${TN}'),
        ('c2', 'Loja Sem Email', null, null, null, '${TN}')`);
    await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES ('tec1', 'Carlos Técnico', 'Carlos Técnico', 'c@x.com', 'tech', 'x')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, data_fim, renovacao_automatica, assinado_em, cobranca_status, tenant_id) VALUES
        ('CT-1', 'c1', 'PMOC clínica', 'pmoc', 1200, 'monthly', 'Ativo', '2026-12-17', '2027-12-16', 1, ?, 'ativa', '${TN}'),
        ('CT-2', 'c2', 'Instalação', 'instalacao', 3000, 'unique', 'Ativo', '2026-12-17', '2027-12-16', 0, ?, null, '${TN}')`, [sp('2026-12-17T10:00:00'), sp('2026-12-17T10:00:00')]);
    await db.dbRun(`INSERT INTO contrato_visitas (id, tenant_id, contrato_id, cliente_id, data_prevista, frequencia, equipamentos_json, status) VALUES
        ('v1', '${TN}', 'CT-1', 'c1', '2027-01-15', 'mensal', '[]', 'agendada')`);
});
after(async () => {
    if (Onb) Onb._usarCarteiro(null);
    if (banco) await banco.descartar();
});

T('na assinatura: 7 passos com prazos, boas-vindas com convite ao portal, cobrança já ligada', async () => {
    const agora = sp('2026-12-17T10:05:00');
    const r = await Onb.aoAtivarContrato(db, TN, 'CT-1', { nome: 'Assinatura digital' }, { agora });
    assert.equal(r.resultado, 'iniciado');
    const passos = await db.dbAll(`SELECT passo, status, prazo, quem FROM onboarding_passos WHERE contrato_id = 'CT-1' ORDER BY ordem`);
    assert.deepEqual(passos.map((p) => p.passo), ['boas_vindas', 'portal', 'cobranca', 'equipamentos', 'vistoria', 'pmoc', 'primeira_visita']);
    const por = Object.fromEntries(passos.map((p) => [p.passo, p]));
    assert.equal(por.boas_vindas.status, 'concluido');
    assert.equal(por.portal.status, 'concluido');
    assert.equal(por.cobranca.status, 'concluido', 'cobrança já ativa no contrato');
    assert.equal(por.equipamentos.status, 'pendente');
    const d = (p) => (p.prazo instanceof Date ? p.prazo.toISOString() : String(p.prazo)).slice(0, 10);
    assert.equal(d(por.equipamentos), '2026-12-22');
    assert.equal(d(por.vistoria), '2026-12-27');
    assert.equal(d(por.pmoc), '2027-01-01');
    assert.equal(d(por.primeira_visita), '2027-01-16');
    // e-mail com o link de criar senha; usuário do portal com token de 7 dias
    assert.equal(emails.length, 1);
    assert.equal(emails[0].to, 'adm@sorriso.com.br');
    assert.match(emails[0].html, /#redefinir=[0-9a-f]{64}/);
    assert.match(emails[0].text, /15\/01\/2027/, 'cita a primeira visita');
    assert.match(emails[0].html, /PMOC/);
    const pu = await db.dbGet(`SELECT cliente_id, password_reset_token, password_reset_expira_em FROM portal_users WHERE email = 'adm@sorriso.com.br'`);
    assert.equal(pu.cliente_id, 'c1');
    assert.ok(emails[0].html.includes(pu.password_reset_token));
    assert.ok(new Date(pu.password_reset_expira_em) - agora > 6.9 * 864e5);
    // de novo não duplica nem reenvia
    const r2 = await Onb.aoAtivarContrato(db, TN, 'CT-1', {}, { agora });
    assert.equal(r2.resultado, 'ja_iniciado');
    assert.equal(emails.length, 1);
    const ev = await db.dbAll(`SELECT tipo FROM contrato_eventos WHERE contrato_id = 'CT-1' AND tipo LIKE 'implantacao%'`);
    assert.equal(ev.filter((e) => e.tipo === 'implantacao_iniciada').length, 1);
});

T('cliente sem e-mail e contrato sem PMOC/visitas: passos que não se aplicam e pendências visíveis', async () => {
    await db.dbRun(`INSERT INTO contrato_eventos (id, tenant_id, contrato_id, tipo, nota) VALUES ('cev_x', '${TN}', 'CT-2', 'cobranca_pendente', 'Cobrança automática não foi ligada: cliente sem CPF/CNPJ.')`);
    await Onb.aoAtivarContrato(db, TN, 'CT-2', {}, { agora: sp('2026-12-17T10:05:00') });
    const por = Object.fromEntries((await db.dbAll(`SELECT passo, status, nota FROM onboarding_passos WHERE contrato_id = 'CT-2'`)).map((p) => [p.passo, p]));
    assert.equal(por.pmoc.status, 'nao_se_aplica');
    assert.equal(por.primeira_visita.status, 'nao_se_aplica');
    assert.equal(por.boas_vindas.status, 'falhou');
    assert.equal(por.portal.status, 'falhou');
    assert.equal(por.cobranca.status, 'falhou');
    assert.match(por.cobranca.nota, /sem CPF/);
    assert.equal(emails.length, 1, 'nada enviado');
});

T('rotina conclui pelos fatos do ERP e o técnico da 1ª visita vira o responsável', async () => {
    let f = await Onb.doCliente(db, 'c1', { agora: sp('2026-12-18T09:00:00') });
    assert.equal(f.feitos, 3);
    assert.equal(f.total, 7);
    assert.equal(f.proximo.passo, 'equipamentos');
    assert.equal(f.proximo.responsavel, 'Administrador', 'sem técnico ainda');

    // chamado da 1ª visita com técnico, equipamentos cadastrados
    await db.dbRun(`INSERT INTO chamados (id, numero, cliente_id, titulo, categoria, prioridade, status, data_abertura, tecnico_id, updated_at, tenant_id)
        VALUES ('chv', 'PV-1', 'c1', 'PMOC', 'PMOC', 'Média', 'Em Andamento', ?, 'tec1', ?, '${TN}')`, [sp('2026-12-19T08:00:00'), sp('2026-12-19T08:00:00')]);
    await db.dbRun(`UPDATE contrato_visitas SET chamado_id = 'chv', status = 'chamado_aberto' WHERE id = 'v1'`);
    await db.dbRun(`INSERT INTO equipamentos (id, cliente_id, contract_id, local_instalacao, marca, tipo_equipamento, status_equipamento) VALUES ('eq1', 'c1', 'CT-1', 'Recepção', 'LG', 'Split', 'ativo')`);
    let r = await Onb.rotina(db, { agora: sp('2026-12-19T09:00:00') });
    assert.equal(r.concluidos, 1);
    f = await Onb.doCliente(db, 'c1', { agora: sp('2026-12-19T09:00:00') });
    assert.equal(f.passos.find((p) => p.passo === 'equipamentos').status, 'concluido');
    assert.equal(f.passos.find((p) => p.passo === 'vistoria').responsavel, 'Carlos Técnico');
    assert.equal(f.passos.find((p) => p.passo === 'pmoc').responsavel, 'Carlos Técnico', 'sem RT no contrato: fica com o técnico');

    // chamado concluído + visita realizada + RT/ART preenchidos
    await db.dbRun(`UPDATE chamados SET status = 'Resolvido', data_conclusao = ? WHERE id = 'chv'`, [sp('2026-12-20T11:00:00')]);
    await db.dbRun(`UPDATE contrato_visitas SET status = 'realizada', realizada_em = ? WHERE id = 'v1'`, [sp('2026-12-20T11:00:00')]);
    await db.dbRun(`UPDATE contratos SET pmoc_rt_nome = 'Eng. Ana Lima', pmoc_art_numero = 'SP2026123' WHERE id = 'CT-1'`);
    r = await Onb.rotina(db, { agora: sp('2026-12-20T12:00:00') });
    assert.equal(r.concluidos, 3);
    f = await Onb.doCliente(db, 'c1', { agora: sp('2026-12-20T12:00:00') });
    assert.equal(f.concluida, true);
    assert.equal(f.feitos, 7);
    assert.equal(f.passos.find((p) => p.passo === 'pmoc').responsavel, 'Eng. Ana Lima');
    const fim = await db.dbAll(`SELECT tipo FROM contrato_eventos WHERE contrato_id = 'CT-1' AND tipo = 'implantacao_concluida'`);
    assert.equal(fim.length, 1);
});

T('atrasados vão para o resumo diário; ações manuais concluir, dispensar e reabrir', async () => {
    const agora = sp('2026-12-30T07:30:00');
    const atr = await Onb.atrasados(db, { agora });
    const daLoja = atr.filter((a) => a.cliente_id === 'c2');
    assert.deepEqual(daLoja.map((a) => a.passo).sort(), ['boas_vindas', 'cobranca', 'equipamentos', 'portal', 'vistoria'], 'pendências do dia 0 também atrasam');
    assert.equal(daLoja.find((a) => a.passo === 'equipamentos').dias_atraso, 8);
    assert.ok(!atr.some((a) => a.cliente_id === 'c1'), 'implantação concluída não aparece');
    const noDia = await Onb.atrasados(db, { agora: sp('2026-12-17T18:00:00') });
    assert.ok(!noDia.some((a) => a.passo === 'boas_vindas'), 'no dia da assinatura ainda não está atrasado');

    const Caixa = require('../services/financeiro/caixa');
    const proj = { minimo: 5000, data: '2026-12-30', hoje: { entradas: { valor: 0, qtd: 0 }, saidas: { valor: 0, qtd: 0 } },
        d7: { ate: '2027-01-06', entradas: { valor: 0 }, saidas: { valor: 0 }, saldo: 9000 }, d30: { ate: '2027-01-29', entradas: { valor: 0 }, saidas: { valor: 0 }, saldo: 9000 } };
    const m = Caixa.montarEmail({ saldo: null, proj, devedores: [], dias: 5, consulta: [], implantacao: atr });
    assert.match(m.html, /Implantação atrasada/);
    assert.match(m.html, /Loja Sem Email/);
    assert.match(m.subject, /passo\(s\) de implantação atrasado/);

    const passo = await db.dbGet(`SELECT id FROM onboarding_passos WHERE contrato_id = 'CT-2' AND passo = 'boas_vindas'`);
    await assert.rejects(() => Onb.acao(db, TN, passo.id, 'dispensar', { nome: 'João' }, ''), /por que/);
    let f = await Onb.acao(db, TN, passo.id, 'dispensar', { nome: 'João' }, 'Cliente sem e-mail; boas-vindas feitas por telefone.', { agora });
    assert.equal(f.passos.find((p) => p.passo === 'boas_vindas').status, 'nao_se_aplica');
    const portal = f.passos.find((p) => p.passo === 'portal');
    f = await Onb.acao(db, TN, portal.id, 'concluir', { nome: 'João' }, '', { agora });
    assert.equal(f.passos.find((p) => p.passo === 'portal').status, 'concluido');
    assert.equal(f.passos.find((p) => p.passo === 'portal').concluido_por, 'João');
    f = await Onb.acao(db, TN, portal.id, 'reabrir', { nome: 'João' }, 'cliente pediu outro e-mail', { agora });
    assert.equal(f.passos.find((p) => p.passo === 'portal').status, 'pendente');
    await assert.rejects(() => Onb.acao(db, TN, portal.id, 'reabrir', {}, ''), /já está aberto/);
    await assert.rejects(() => Onb.acao(db, 'outro_tenant', portal.id, 'concluir', {}, ''), /não encontrado/);
});

T('ficha do cliente mostra a implantação no topo e os passos na linha do tempo', async () => {
    const Ficha = require('../services/clientes/ficha');
    delete process.env.CRM_API_TOKEN;
    const f = await Ficha.ficha(db, { tenant: TN, id: 'c1', agora: sp('2026-12-21T10:00:00') });
    assert.equal(f.resumo.implantacao.concluida, true);
    assert.ok(f.eventos.some((e) => /implantação concluída/.test(e.titulo)));
    assert.ok(f.eventos.some((e) => /passo da implantação concluído/.test(e.titulo) && /Equipamentos cadastrados/.test(e.detalhe || '')));
});

T('e-mail que não sai (SMTP desligado) deixa boas-vindas e portal como pendência, sem mentir que enviou', async () => {
    await db.dbRun(`INSERT INTO clientes (id, nome, email, tenant_id) VALUES ('c3', 'Escritório X', 'ti@x.com.br', '${TN}')`);
    await db.dbRun(`INSERT INTO contratos (id, cliente_id, titulo, tipo_contrato, valor_mensal, frequencia_cobranca, status, data_inicio, assinado_em, tenant_id)
        VALUES ('CT-3', 'c3', 'Preventiva', 'manutencao_preventiva', 500, 'monthly', 'Ativo', '2026-12-17', ?, '${TN}')`, [sp('2026-12-17T10:00:00')]);
    Onb._usarCarteiro(async () => ({ mode: 'log' }));
    await Onb.aoAtivarContrato(db, TN, 'CT-3', {}, { agora: sp('2026-12-17T10:05:00') });
    Onb._usarCarteiro(async (m) => { emails.push(m); return { mode: 'smtp' }; });
    const por = Object.fromEntries((await db.dbAll(`SELECT passo, status, nota FROM onboarding_passos WHERE contrato_id = 'CT-3'`)).map((p) => [p.passo, p]));
    assert.equal(por.boas_vindas.status, 'falhou');
    assert.match(por.boas_vindas.nota, /SMTP/);
    assert.equal(por.portal.status, 'falhou');
    assert.match(por.portal.nota, /Esqueci a senha/);
});
