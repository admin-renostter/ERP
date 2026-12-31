'use strict';
// Tela Usuarios: perfil Cliente sem cliente escolhido abre o pop-up "Cadastrar cliente" e os dois sao criados no mesmo pedido.
// Executa o JS real de js/pages/admin__users-edicao.js com um DOM falso e confere o que vai para db.insert (e dai para o servidor).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const ler = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');
const FONTE = ler('js', 'pages', 'admin__users-edicao.js');

function montar({ role = 'cliente', clientId = '', nome = 'Rebbeca Martins', email = 'Rebbeca@Exemplo.com', usuarios = [], falhaInsert = false, resposta = { conviteEmail: 'log' } } = {}) {
    const el = {};
    const campo = (id, v = '') => { el[id] = { value: v, checked: false, textContent: '', style: {}, innerHTML: '' }; };
    for (const id of ['newName', 'newEmail', 'newRole', 'newClientId', 'ncNome', 'ncFantasia', 'ncDoc', 'ncTelefone', 'ncCelular', 'ncCidade', 'ncUf', 'ncResumo', 'clientFieldGroup']) campo(id);
    el.newName.value = nome; el.newEmail.value = email; el.newRole.value = role; el.newClientId.value = clientId;
    el.new2FA = { checked: true };
    const abertos = new Set(['modalNewUser']);
    const avisos = [];
    const inseridos = [];
    let recarregou = 0;
    const g = {
        document: { getElementById: (id) => { if (!el[id]) throw new Error('id inexistente no DOM falso: ' + id); return el[id]; } },
        db: {
            get: (c) => (c === 'users' ? usuarios : []),
            insert: (c, d) => { if (falhaInsert) throw new Error('servidor recusou'); inseridos.push([c, d]); return d; },
            ultimaResposta: resposta,
        },
        toast: (t, m, tipo) => avisos.push([t, m, tipo]),
        session: { role: 'admin' },
        currentPhotos: { new: null },
        avisoConvite: () => {},
        removePhoto: () => {},
        renderTable: () => {},
        validateEmail: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
        openModal: (id) => abertos.add(id),
        closeModal: (id) => abertos.delete(id),
        window: { dbRemote: { recarregar: () => { recarregou++; } } },
    };
    const nomes = Object.keys(g);
    const fabrica = new Function(...nomes, FONTE + '\nreturn { createUser, abrirNovoCliente, confirmNewClient, voltarNovoUsuario, avisoPortal };');
    const fns = fabrica(...nomes.map((n) => g[n]));
    return { fns, el, abertos, avisos, inseridos, recarregou: () => recarregou };
}

test('perfil Cliente sem cliente escolhido: createUser abre o pop-up do cliente e nao grava ainda', () => {
    const t = montar();
    t.fns.createUser();
    assert.equal(t.inseridos.length, 0);
    assert.ok(t.abertos.has('modalNewClient'));
    assert.ok(!t.abertos.has('modalNewUser'));
    assert.equal(t.el.ncNome.value, 'Rebbeca Martins', 'o nome do usuario vem como sugestao');
    assert.match(t.el.ncResumo.textContent, /Rebbeca Martins \(rebbeca@exemplo\.com\)/);
});

test('perfil Cliente com cliente escolhido: grava so o usuario, ligado a ele, sem pop-up', () => {
    const t = montar({ clientId: 'cli_9' });
    t.fns.createUser();
    assert.equal(t.inseridos.length, 1);
    assert.equal(t.inseridos[0][1].clientId, 'cli_9');
    assert.equal(t.inseridos[0][1].novoCliente, undefined);
    assert.ok(!t.abertos.has('modalNewClient'));
});

test('outros perfis nao abrem o pop-up', () => {
    const t = montar({ role: 'tecnico' });
    t.fns.createUser();
    assert.equal(t.inseridos.length, 1);
    assert.equal(t.inseridos[0][1].novoCliente, undefined);
    assert.ok(!t.abertos.has('modalNewClient'));
});

test('confirmNewClient: manda usuario e cliente juntos, limpa o pop-up e recarrega a lista', () => {
    const t = montar();
    t.fns.createUser();
    Object.assign(t.el.ncFantasia, { value: 'Rebbeca Cia' }); t.el.ncDoc.value = '529.982.247-25'; t.el.ncUf.value = 'sp'; t.el.ncCidade.value = 'Santos';
    t.fns.confirmNewClient();
    assert.equal(t.inseridos.length, 1);
    const [col, d] = t.inseridos[0];
    assert.equal(col, 'users');
    assert.equal(d.email, 'rebbeca@exemplo.com');
    assert.equal(d.role, 'cliente');
    assert.equal(d.clientId, null);
    assert.deepEqual(d.novoCliente, { nome: 'Rebbeca Martins', fantasia: 'Rebbeca Cia', cnpj_cpf: '529.982.247-25', telefone: '', celular: '', cidade: 'Santos', estado: 'sp' });
    assert.ok(!t.abertos.has('modalNewClient'));
    assert.equal(t.el.ncDoc.value, '');
    assert.equal(t.el.newName.value, '');
    assert.equal(t.recarregou(), 1);
});

test('confirmNewClient: sem nome ou com CPF/CNPJ de tamanho errado avisa e nao grava', () => {
    const t = montar();
    t.fns.createUser();
    t.el.ncNome.value = '';
    t.fns.confirmNewClient();
    t.el.ncNome.value = 'Rebbeca';
    t.el.ncDoc.value = '123.456';
    t.fns.confirmNewClient();
    assert.equal(t.inseridos.length, 0);
    assert.deepEqual(t.avisos.map((a) => a[0]), ['Campo obrigatório', 'CPF/CNPJ inválido']);
    assert.ok(t.abertos.has('modalNewClient'));
});

test('confirmNewClient: se o servidor recusar (documento repetido, por exemplo), o pop-up continua aberto', () => {
    const t = montar({ falhaInsert: true });
    t.fns.createUser();
    t.el.ncDoc.value = '11222333000181';
    t.fns.confirmNewClient();
    assert.ok(t.abertos.has('modalNewClient'));
    assert.equal(t.el.ncDoc.value, '11222333000181');
    assert.equal(t.recarregou(), 0);
});

test('voltar do pop-up reabre o formulario do usuario com o que ja foi digitado', () => {
    const t = montar();
    t.fns.createUser();
    t.fns.voltarNovoUsuario();
    assert.ok(t.abertos.has('modalNewUser'));
    assert.ok(!t.abertos.has('modalNewClient'));
    assert.equal(t.el.newName.value, 'Rebbeca Martins');
});

test('e-mail ja cadastrado barra antes de abrir o pop-up', () => {
    const t = montar({ usuarios: [{ email: 'rebbeca@exemplo.com' }] });
    t.fns.createUser();
    assert.ok(!t.abertos.has('modalNewClient'));
    assert.equal(t.avisos[0][0], 'E-mail já cadastrado');
});

test('HTML e escopo CSP: o pop-up existe e as tres funcoes novas estao liberadas para data-on-click', () => {
    const html = ler('admin', 'users.html');
    for (const id of ['modalNewClient', 'ncResumo', 'ncNome', 'ncFantasia', 'ncDoc', 'ncTelefone', 'ncCelular', 'ncCidade', 'ncUf']) assert.match(html, new RegExp(`id="${id}"`));
    const escopo = ler('js', 'pages', 'admin__users.js');
    for (const fn of ['abrirNovoCliente', 'confirmNewClient', 'voltarNovoUsuario']) {
        assert.match(html, new RegExp(`data-on-click="${fn}\\(\\)"`), fn + ' usada no HTML');
        assert.match(escopo, new RegExp(`def\\('${fn}'`), fn + ' liberada no escopo CSP');
    }
});

test('db-remote manda o cliente junto no POST do usuario so quando ha cadastro novo', () => {
    const src = ler('js', 'db-remote.js');
    const m = src.match(/function toUsuario\(u\) \{[\s\S]*?\n  \}/);
    assert.ok(m, 'toUsuario encontrado');
    const toUsuario = new Function(m[0] + '\nreturn toUsuario;')();
    const base = { id: 'u1', name: 'A', email: 'a@x.com', role: 'cliente', clientId: null, deactivated: false };
    assert.equal(toUsuario(base).cliente, undefined);
    assert.deepEqual(toUsuario({ ...base, novoCliente: { nome: 'X' } }).cliente, { nome: 'X' });
});

// ---------- aviso do acesso ao portal ----------

test('portal: o aviso diz o que o servidor fez (criado com e-mail, sem e-mail, ja existia, e-mail em uso, falhou)', () => {
    const { fns, avisos } = montar();
    fns.avisoPortal('Rebbeca', 'r@x.com', { portal: 'criado', portalEmailEnviado: true });
    fns.avisoPortal('Rebbeca', 'r@x.com', { portal: 'criado', portalEmailEnviado: false });
    fns.avisoPortal('Rebbeca', 'r@x.com', { portal: 'ja_existia' });
    fns.avisoPortal('Rebbeca', 'r@x.com', { portal: 'email_em_uso' });
    fns.avisoPortal('Rebbeca', 'r@x.com', { portal: 'falhou' });
    assert.deepEqual(avisos.map((a) => [a[0], a[2]]), [
        ['Acesso ao portal criado', 'success'],
        ['Acesso ao portal criado (e-mail não enviado)', 'warning'],
        ['Portal: acesso já existia', 'info'],
        ['Portal: e-mail em uso', 'warning'],
        ['Acesso ao portal não criado', 'warning'],
    ]);
    assert.match(avisos[0][1], /r@x\.com/);
    assert.match(avisos[4][1], /Acesso ao Portal do Cliente/);
});

test('portal: sem resposta de portal (outros perfis) nao aparece aviso nenhum', () => {
    const { fns, avisos } = montar();
    fns.avisoPortal('Bia', 'b@x.com', {});
    fns.avisoPortal('Bia', 'b@x.com', { portal: 'nao_se_aplica' });
    assert.equal(avisos.length, 0);
});

test('portal: ao criar o usuario Cliente a tela mostra o aviso do portal depois do aviso do convite', () => {
    const { fns, avisos, el } = montar({ clientId: 'cli_9', resposta: { conviteEmail: 'smtp', portal: 'criado', portalEmailEnviado: true } });
    el.newClientId.value = 'cli_9';
    fns.createUser();
    const titulos = avisos.map((a) => a[0]);
    assert.ok(titulos.includes('Usuário criado!'), 'aviso do convite: ' + titulos.join(' | '));
    assert.ok(titulos.includes('Acesso ao portal criado'), 'aviso do portal: ' + titulos.join(' | '));
    assert.ok(titulos.indexOf('Usuário criado!') < titulos.indexOf('Acesso ao portal criado'));
});
