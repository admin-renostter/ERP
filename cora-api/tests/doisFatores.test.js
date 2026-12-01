// Onda 1: verificação em duas etapas conferida no servidor.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const speakeasy = require('speakeasy');
const bcrypt = require('bcryptjs');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, F;
const codigo = (segredo) => speakeasy.totp({ secret: segredo, encoding: 'base32' });
const senhaAte = () => bcrypt.hash('Senha#Forte1', 8);

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    F = require('../services/DoisFatores');
    const h = await senhaAte();
    await db.dbRun(`INSERT INTO usuarios (id, name, nome, email, role, password) VALUES
        ('u_adm', 'Ana Admin', 'Ana Admin', 'ana@x.com', 'admin', ?),
        ('u_tec', 'Tiago Téc', 'Tiago Téc', 'tiago@x.com', 'tech', ?)`, [h, h]);
});
after(async () => { if (banco) await banco.descartar(); });

T('ativação: QR + chave, código errado recusa, código certo ativa e gera 8 códigos de recuperação', async () => {
    const ini = await F.iniciar(db, 'u_tec');
    assert.match(ini.qr, /^data:image\/png;base64,/);
    const segredo = ini.chave.replace(/\s/g, '');
    await assert.rejects(F.ativar(db, 'u_tec', '000000'), /Código incorreto/);
    const r = await F.ativar(db, 'u_tec', codigo(segredo));
    assert.equal(r.codigos_recuperacao.length, 8);
    const u = await db.dbGet(`SELECT * FROM usuarios WHERE id = 'u_tec'`);
    assert.ok(u.twofa_secret && !u.twofa_secret.includes(segredo), 'segredo guardado criptografado');
    assert.equal(u.twofa_pendente, null);
    assert.equal(F.abrir(u.twofa_secret), segredo);
    const s = await F.situacao(db, 'u_tec');
    assert.deepEqual([s.ativo, s.obrigatorio, s.codigos_recuperacao_restantes], [true, false, 8]);

    // login: código do app, código de recuperação (uma vez só), código errado
    assert.equal((await F.conferirLogin(db, u, codigo(segredo))).via, 'app');
    const rec = r.codigos_recuperacao[0];
    const r1 = await F.conferirLogin(db, u, rec.toLowerCase());
    assert.deepEqual([r1.ok, r1.via, r1.restantes], [true, 'recuperacao', 7]);
    const u2 = await db.dbGet(`SELECT * FROM usuarios WHERE id = 'u_tec'`);
    assert.equal((await F.conferirLogin(db, u2, rec)).ok, false, 'código de recuperação não vale duas vezes');
    assert.equal((await F.conferirLogin(db, u2, '123456')).ok, false);
    assert.equal((await F.conferirLogin(db, u2, '')).ok, false);

    // desativar exige senha e código
    const senhaOk = (p, h) => bcrypt.compare(p, h);
    await assert.rejects(F.desativar(db, 'u_tec', { senha: 'errada', codigo: codigo(segredo) }, senhaOk), /Senha incorreta/);
    await F.desativar(db, 'u_tec', { senha: 'Senha#Forte1', codigo: codigo(segredo) }, senhaOk);
    assert.equal((await F.situacao(db, 'u_tec')).ativo, false);
});

T('obrigatório para admin: não deixa desativar; superadmin redefine', async () => {
    const ini = await F.iniciar(db, 'u_adm');
    const segredo = ini.chave.replace(/\s/g, '');
    await F.ativar(db, 'u_adm', codigo(segredo));
    assert.equal(F.obrigatorio('admin'), true);
    assert.equal(F.obrigatorio('tech'), false);
    await assert.rejects(F.desativar(db, 'u_adm', { senha: 'Senha#Forte1', codigo: codigo(segredo) }, async () => true), /obrigatória/);
    await assert.rejects(F.iniciar(db, 'u_adm'), /já está ativa/);
    await F.limpar(db, 'u_adm');
    assert.equal((await F.situacao(db, 'u_adm')).ativo, false);
});

test('segredo legado (base32 puro) continua aceito no login', async () => {
    const F2 = require('../services/DoisFatores');
    const s = speakeasy.generateSecret({ length: 20 }).base32;
    const r = await F2.conferirLogin(null, { id: 'x', twofa_secret: s }, codigo(s));
    assert.equal(r.ok, true);
    assert.equal(F2.ativo({ twofa_secret: null }), false);
});
