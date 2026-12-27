// App do técnico: leitura de código (peça e equipamento) e rota do deslocamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, App;
const tec = { usuarioId: 'u_at1', nome: 'Téc A', papel: 'tech', tenantId: 'tnt_default' };
const outro = { usuarioId: 'u_at2', nome: 'Téc B', papel: 'tech', tenantId: 'tnt_default' };
const adm = { usuarioId: 'u_atadm', nome: 'Admin', papel: 'admin', tenantId: 'tnt_default' };
let n = 0; const uid = () => 'pt_' + (++n) + '_abcdef';
const ponto = (lat, lon, seg, extra) => Object.assign({ uid: uid(), latitude: lat, longitude: lon, em: new Date(Date.now() - 3600000 + seg * 1000).toISOString() }, extra);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    App = require('../services/campo/AppTecnicoService');
    for (const [id, nome] of [['u_at1', 'Téc A'], ['u_at2', 'Téc B'], ['u_atadm', 'Admin']]) {
        await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES (?, ?, ?, ?, 'tech', 'x')`, [id, nome, nome, id + '@x.com']);
    }
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_at1', 'Cliente A Ltda', 'Cliente A', 'Rua A, 10'), ('cli_at2', 'Cliente B Ltda', 'Cliente B', 'Rua B, 20')`);
    await db.dbRun(`INSERT INTO chamados (id, cliente_id, tecnico_id, titulo, status, numero) VALUES ('ch_at1', 'cli_at1', 'u_at1', 'Ar sem gelar', 'Aberto', 9101), ('ch_at2', 'cli_at2', 'u_at2', 'Barulho', 'Aberto', 9102)`);
    await db.dbRun(`INSERT INTO equipamentos (id, cliente_id, marca, modelo, numero_serie, tenant_id) VALUES ('eq_at1', 'cli_at1', 'LG', 'Dual Inverter', 'S123', 'tnt_default'), ('eq_at2', 'cli_at2', 'Samsung', 'Wind', 'S456', 'tnt_default')`);
    const prod = (id, o) => db.dbRun(`INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por) VALUES ('tnt_default', 'inventory', ?, ?::jsonb, 't', 't')`, [id, JSON.stringify(Object.assign({ id }, o))]);
    await prod('inv_at1', { sku: 'CAP-35', barcode: '7891234567895', name: 'Capacitor 35uF', currentStock: 2, minStock: 5, location: 'Prateleira 3' });
    await prod('inv_at2', { sku: 'GAS-R410', name: 'Gás R410A 1kg', currentStock: 12, minStock: 4 });
});
after(async () => { if (banco) await banco.descartar(); });

T('peça: acha por SKU (sem diferenciar maiúscula) e por código de barras, e avisa estoque crítico', async () => {
    const a = await App.buscarPeca(db, tec, 'cap-35');
    const b = await App.buscarPeca(db, tec, '7891234567895');
    assert.equal(a.id, 'inv_at1'); assert.equal(b.id, 'inv_at1');
    assert.equal(a.critico, true); assert.equal(a.local, 'Prateleira 3');
    assert.equal((await App.buscarPeca(db, tec, 'GAS-R410')).critico, false);
});

T('peça: código que não existe volta 404 e código curto volta 400', async () => {
    await assert.rejects(() => App.buscarPeca(db, tec, 'NAO-EXISTE'), (e) => e.status === 404);
    await assert.rejects(() => App.buscarPeca(db, tec, 'x'), (e) => e.status === 400);
});

T('etiqueta: gera uma vez e devolve a mesma depois; QR traz o prefixo', async () => {
    const e1 = await App.etiquetarEquipamento(db, adm, 'eq_at1');
    const e2 = await App.etiquetarEquipamento(db, adm, 'eq_at1');
    assert.match(e1.etiqueta, /^EQ-[A-Z2-9]{6}$/);
    assert.equal(e1.nova, true); assert.equal(e2.nova, false);
    assert.equal(e1.etiqueta, e2.etiqueta);
    assert.equal(e1.qr, 'RENO:EQ:' + e1.etiqueta);
    await assert.rejects(() => App.etiquetarEquipamento(db, adm, 'eq_nao_existe'), (e) => e.status === 404);
});

T('equipamento: técnico só vê o de cliente em que tem chamado aberto; admin vê todos', async () => {
    const et1 = (await App.etiquetarEquipamento(db, adm, 'eq_at1')).etiqueta;
    const et2 = (await App.etiquetarEquipamento(db, adm, 'eq_at2')).etiqueta;
    const ok = await App.buscarEquipamento(db, tec, 'RENO:EQ:' + et1);
    assert.equal(ok.equipamento.id, 'eq_at1'); assert.equal(ok.cliente.nome, 'Cliente A');
    await assert.rejects(() => App.buscarEquipamento(db, tec, et2), (e) => e.status === 403);
    assert.equal((await App.buscarEquipamento(db, adm, et2.toLowerCase())).equipamento.id, 'eq_at2');
});

T('rota: exige consentimento e chamado do próprio técnico; segunda chamada devolve a ativa', async () => {
    await assert.rejects(() => App.iniciarRota(db, tec, { chamadoId: 'ch_at1' }), (e) => e.status === 400);
    await assert.rejects(() => App.iniciarRota(db, tec, { chamadoId: 'ch_at2', consentimento: true }), (e) => e.status === 403);
    const r1 = await App.iniciarRota(db, tec, { chamadoId: 'ch_at1', consentimento: true });
    const r2 = await App.iniciarRota(db, tec, { chamadoId: 'ch_at1', consentimento: true });
    assert.equal(r1.jaAtiva, false); assert.equal(r2.jaAtiva, true); assert.equal(r1.rotaId, r2.rotaId);
});

T('rota: pontos são idempotentes, somam quilômetros e descartam ruído e salto impossível', async () => {
    const { rotaId } = await App.iniciarRota(db, tec, { chamadoId: 'ch_at1', consentimento: true });
    const a = ponto(-23.5500, -46.6300, 0), b = ponto(-23.5600, -46.6300, 600), c = ponto(-23.5700, -46.6300, 1200);
    const ruim = ponto(-23.5650, -46.6300, 900, { precisao: 500 });          // impreciso
    const pulo = ponto(-10.0000, -40.0000, 1250);                              // salto de milhares de km
    const r1 = await App.enviarPontos(db, tec, rotaId, [a, b, ruim, c, pulo]);
    assert.equal(r1.novos, 5);
    assert.ok(r1.distanciaKm > 2.1 && r1.distanciaKm < 2.3, 'km=' + r1.distanciaKm);   // ~1,11 km entre cada par
    const r2 = await App.enviarPontos(db, tec, rotaId, [a, b]);
    assert.equal(r2.repetidos, 2); assert.equal(r2.novos, 0);
    assert.equal(r2.distanciaKm, r1.distanciaKm);
    const inval = await App.enviarPontos(db, tec, rotaId, [{ uid: 'xx', latitude: 200, longitude: 0, em: new Date().toISOString() }, ponto(-23.58, -46.63, 1300)]);
    assert.equal(inval.recusados, 1); assert.equal(inval.novos, 1);
    await assert.rejects(() => App.enviarPontos(db, outro, rotaId, [ponto(-23, -46, 1)]), (e) => e.status === 404);
});

T('rota: finalizar fecha, é idempotente e o dia lista o trajeto e o total de km', async () => {
    const ativa = await db.dbGet(`SELECT id FROM rotas_tecnico WHERE tecnico_id = 'u_at1' AND status = 'ativa'`);
    const f1 = await App.finalizarRota(db, tec, ativa.id);
    const f2 = await App.finalizarRota(db, tec, ativa.id);
    assert.equal(f1.jaFinalizada, false); assert.equal(f2.jaFinalizada, true);
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const d = await App.rotasDoDia(db, tec, hoje);
    assert.ok(d.rotas.length >= 1 && d.totalKm > 2);
    assert.ok(d.rotas[0].trajeto.length >= 4);
    await assert.rejects(() => App.rotasDoDia(db, tec, '22/12/2026'), (e) => e.status === 400);
    const vazio = await App.rotasDoDia(db, outro, hoje);
    assert.equal(vazio.rotas.length, 0);
});

T('limpeza: apaga pontos com mais de 90 dias e mantém o resumo da rota', async () => {
    const ativa = await App.iniciarRota(db, outro, { chamadoId: 'ch_at2', consentimento: true });
    await db.dbRun(`INSERT INTO rota_pontos (rota_id, uid, latitude, longitude, registrado_em) VALUES (?, 'velho_00001', -23.5, -46.6, NOW() - INTERVAL '120 days'), (?, 'novo_000001', -23.5, -46.6, NOW())`, [ativa.rotaId, ativa.rotaId]);
    const r = await App.limparPontosAntigos(db);
    assert.ok(r.pontosApagados >= 1);
    const sobra = await db.dbAll('SELECT uid FROM rota_pontos WHERE rota_id = ?', [ativa.rotaId]);
    assert.deepEqual(sobra.map((x) => x.uid), ['novo_000001']);
    assert.ok(await db.dbGet('SELECT id FROM rotas_tecnico WHERE id = ?', [ativa.rotaId]));
});

T('distância: dois pontos a 1 grau de latitude medem cerca de 111 km', () => {
    const { haversineM } = App._internos;
    const m = haversineM({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 });
    assert.ok(Math.abs(m / 1000 - 111.2) < 0.5);
});

// ---- consentimento da localização (versão do texto, aceite e retirada) ----
const tecC = { usuarioId: 'u_at3', nome: 'Téc C', papel: 'tech', tenantId: 'tnt_default' };
const tecD = { usuarioId: 'u_at4', nome: 'Téc D', papel: 'tech', tenantId: 'tnt_default' };

T('consentimento: o texto atual vem com versão e itens, e o técnico novo ainda não aceitou', async () => {
    const c = await App.consentimentoDe(db, tecC);
    assert.equal(c.versao, '1'); assert.equal(c.aceito, false); assert.equal(c.aceitoEm, null);
    assert.equal(c.itens.length, 6); assert.equal(c.retencaoDias, 90);
});

T('consentimento: versão errada volta 409 e a versão certa grava uma vez só', async () => {
    await assert.rejects(() => App.aceitarConsentimento(db, tecC, { versao: '99' }), (e) => e.status === 409 && e.code === 'CONSENTIMENTO_VERSAO');
    await App.aceitarConsentimento(db, tecC, { versao: '1' });
    await App.aceitarConsentimento(db, tecC, { versao: '1' });
    const linhas = await db.dbAll(`SELECT * FROM consentimentos_localizacao WHERE usuario_id = 'u_at3'`);
    assert.equal(linhas.length, 1); assert.equal(linhas[0].revogado_em, null);
    assert.equal((await App.consentimentoDe(db, tecC)).aceito, true);
});

T('consentimento: rota sem aceite volta 400 com código e o aceite enviado junto grava o registro', async () => {
    await assert.rejects(() => App.iniciarRota(db, tecD, {}), (e) => e.status === 400 && e.code === 'CONSENTIMENTO_NECESSARIO');
    await assert.rejects(() => App.iniciarRota(db, tecD, { consentimento: true, versao: '99' }), (e) => e.code === 'CONSENTIMENTO_NECESSARIO');
    const r = await App.iniciarRota(db, tecD, { consentimento: true, versao: '1' });
    assert.equal(r.jaAtiva, false);
    assert.equal((await db.dbAll(`SELECT * FROM consentimentos_localizacao WHERE usuario_id = 'u_at4'`)).length, 1);
});

T('consentimento: texto novo (outra versão) exige aceitar de novo', async () => {
    await db.dbRun(`INSERT INTO config_sistema (chave, valor) VALUES ('ROTA_CONSENTIMENTO_VERSAO', '2') ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`);
    try {
        const c = await App.consentimentoDe(db, tecC);
        assert.equal(c.versao, '2'); assert.equal(c.aceito, false);
        await assert.rejects(() => App.iniciarRota(db, tecC, { consentimento: true, versao: '1' }), (e) => e.code === 'CONSENTIMENTO_NECESSARIO');
        const r = await App.iniciarRota(db, tecC, { consentimento: true, versao: '2' });
        assert.equal(r.jaAtiva, false);
        assert.equal((await App.consentimentoDe(db, tecC)).aceito, true);
    } finally {
        await db.dbRun(`DELETE FROM config_sistema WHERE chave = 'ROTA_CONSENTIMENTO_VERSAO'`);
    }
});

T('consentimento: retirar encerra a rota ativa e exige aceitar de novo', async () => {
    const r = await App.iniciarRota(db, tecC, { consentimento: true, versao: '1' });
    assert.ok(r.rotaId);
    const rev = await App.revogarConsentimento(db, tecC);
    assert.equal(rev.aceito, false);
    const rota = await db.dbGet('SELECT status, fim_em FROM rotas_tecnico WHERE id = ?', [r.rotaId]);
    assert.equal(rota.status, 'finalizada'); assert.ok(rota.fim_em);
    assert.equal((await App.consentimentoDe(db, tecC)).aceito, false);
    await assert.rejects(() => App.iniciarRota(db, tecC, {}), (e) => e.code === 'CONSENTIMENTO_NECESSARIO');
});
