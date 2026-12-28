'use strict';
// Fase 1.3: os servicos de services/ pedem o banco ao ponto unico (db/provedor.js) e nao importam database.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { stub } = require('./_stubs');
const bancoReal = { dbGet: async () => { throw new Error('database.js usado direto'); }, dbAll: async () => { throw new Error('database.js usado direto'); }, dbRun: async () => { throw new Error('database.js usado direto'); } };
stub('database.js', bancoReal);

const RAIZ = path.join(__dirname, '..');
const IMPORTA_DATABASE = /require\((['"`])(\.\.?\/)+(\.\.\/)*database\1\)/;
const IMPORTA_PROVEDOR = /require\((['"`])(\.\.?\/)+(\.\.\/)*db\/provedor\1\)/;

function js(dir) {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...js(p)); else if (e.name.endsWith('.js')) out.push(p);
    }
    return out;
}

// Servicos migrados: ficam travados aqui; a catraca (arquitetura-medir) segura o total do projeto.
const MIGRADOS = ['AnalyticsService', 'ContractAutomation', 'FinanceiroService', 'JWTBlacklistService', 'LGPDService', 'MobileService',
    'PasswordPolicy', 'PortalService', 'ReminderService', 'rotinas', 'SecurityLogger', 'TemplateService', 'TenantService', 'UsuarioService'];

test('nenhum arquivo de services/ importa database.js direto', () => {
    const culpados = js(path.join(RAIZ, 'services'))
        .filter((f) => IMPORTA_DATABASE.test(fs.readFileSync(f, 'utf8')))
        .map((f) => path.relative(RAIZ, f));
    assert.deepEqual(culpados, [], 'importam database.js: ' + culpados.join(', '));
});

test('os 14 servicos migrados importam o provedor', () => {
    for (const nome of MIGRADOS) {
        const src = fs.readFileSync(path.join(RAIZ, 'services', nome + '.js'), 'utf8');
        assert.ok(IMPORTA_PROVEDOR.test(src), `${nome}.js nao importa db/provedor`);
    }
});

test('UsuarioService fala com o banco definido no provedor, mesmo carregado antes da troca', async () => {
    const prov = require('../db/provedor');
    const Usuarios = require('../services/UsuarioService'); // carrega e desestrutura dbGet/dbRun aqui
    const chamadas = [];
    prov.definirBanco({
        dbGet: async (sql, params) => { chamadas.push([sql, params]); return { id: 'usr_1', ativo: 1 }; },
        dbAll: async () => [],
        dbRun: async () => ({ changes: 1 }),
    });
    try {
        assert.deepEqual(await Usuarios.buscarPorEmail('  Ana@Exemplo.COM '), { id: 'usr_1', ativo: 1 });
        assert.equal(chamadas.length, 1);
        assert.match(chamadas[0][0], /FROM usuarios WHERE LOWER\(email\) = \?/);
        assert.deepEqual(chamadas[0][1], ['ana@exemplo.com', 'ana@exemplo.com']);
        assert.equal(await Usuarios.buscarPorEmail('   '), null, 'e-mail vazio nem consulta o banco');
        assert.equal(chamadas.length, 1);
    } finally { prov.restaurarBanco(); }
    // depois de restaurar, volta ao database.js (aqui o dublê que acusa uso direto)
    await assert.rejects(Usuarios.buscarPorEmail('x@y.com'), /database\.js usado direto/);
});
