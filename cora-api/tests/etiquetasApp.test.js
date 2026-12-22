// Etiquetas QR dos equipamentos: lista e geração em lote para impressão.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, App;
const tec = { usuarioId: 'u_et1', nome: 'Téc', papel: 'tech', tenantId: 'tnt_default' };
const adm = { usuarioId: 'u_etadm', nome: 'Admin', papel: 'admin', tenantId: 'tnt_default' };

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    App = require('../services/campo/AppTecnicoService');
    await db.dbRun(`INSERT INTO clientes (id, nome, fantasia, endereco) VALUES ('cli_et1', 'Padaria Pão Quente Ltda', 'Padaria Pão Quente', 'Rua A, 10')`);
    await db.dbRun(`INSERT INTO equipamentos (id, cliente_id, marca, modelo, numero_serie, tenant_id) VALUES ('eq_et1', 'cli_et1', 'LG', 'Dual Inverter', 'S123', 'tnt_default'), ('eq_et2', 'cli_et1', 'Samsung', 'Wind Free', 'S456', 'tnt_default')`);
});
after(async () => { if (banco) await banco.descartar(); });

T('etiquetas: só admin lista e gera', async () => {
    await assert.rejects(() => App.listarEquipamentos(db, tec, ''), (e) => e.status === 403);
    await assert.rejects(() => App.gerarEtiquetas(db, tec, ['eq_et1']), (e) => e.status === 403);
});

T('etiquetas: lista com busca por marca, série e cliente e mostra quem ainda não tem etiqueta', async () => {
    assert.equal((await App.listarEquipamentos(db, adm, '')).length, 2);
    assert.equal((await App.listarEquipamentos(db, adm, 'samsung'))[0].id, 'eq_et2');
    assert.equal((await App.listarEquipamentos(db, adm, 's123'))[0].id, 'eq_et1');
    assert.equal((await App.listarEquipamentos(db, adm, 'padaria')).length, 2);
    assert.equal((await App.listarEquipamentos(db, adm, '100%')).length, 0); // % não vira curinga
    assert.equal((await App.listarEquipamentos(db, adm, ''))[0].etiqueta, null);
});

T('etiquetas: gera em lote, devolve QR em PNG e mantém a mesma etiqueta na segunda vez', async () => {
    const a = await App.gerarEtiquetas(db, adm, ['eq_et1', 'eq_et2', 'eq_et1']);
    assert.equal(a.length, 2);
    for (const e of a) {
        assert.match(e.etiqueta, /^EQ-[A-Z2-9]{6}$/); assert.equal(e.qr, 'RENO:EQ:' + e.etiqueta);
        assert.match(e.png, /^data:image\/png;base64,/); assert.equal(e.cliente, 'Padaria Pão Quente');
    }
    const b = await App.gerarEtiquetas(db, adm, ['eq_et1']);
    assert.equal(b[0].etiqueta, a[0].etiqueta); assert.equal(b[0].nova, false);
    await assert.rejects(() => App.gerarEtiquetas(db, adm, []), (e) => e.status === 400);
    await assert.rejects(() => App.gerarEtiquetas(db, adm, ['eq_nao_existe']), (e) => e.status === 404);
});
