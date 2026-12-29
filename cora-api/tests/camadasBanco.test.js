'use strict';
// Fases 1.3 (passos 3 e 4): fora das rotas, so o provedor (db/provedor.js) importa o database.js.
// Gateways, infra, llm, mcp, middleware, gerenciadores da raiz, server.js e os scripts avulsos pedem o banco
// ao provedor, o que deixa os testes trocarem o banco com definirBanco(). Fica de fora, por enquanto,
// so routes/ (Fase 3).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { stub } = require('./_stubs');

const bancoReal = {
    dbGet: async () => { throw new Error('database.js usado direto'); },
    dbAll: async () => { throw new Error('database.js usado direto'); },
    dbRun: async () => { throw new Error('database.js usado direto'); },
};
stub('database.js', bancoReal);

const RAIZ = path.join(__dirname, '..');
const IMPORTA_DATABASE = /require\((['"`])(\.\.?\/)+(\.\.\/)*database\1\)/;
const MIGRADOS = [
    'gateways/CoraGateway.js', 'infra/tenantAwareDb.js', 'llm/rag.js', 'mcp/audit.js',
    'middleware/bruteForce.js', 'middleware/errorHandler.js', 'middleware/portalAuth.js',
    'services/chamados/ChamadoManager.js', 'services/pagamentos/CobrancaManager.js', 'services/contratos/ContratoManager.js', 'services/comercial/CotacaoManager.js',
    'services/pmoc/PmocManager.js', 'services/crm/LeadManager.js', 'ReminderService.js',
    'server.js', 'sync_banks.js', 'test_cora_token.js',
];
const AINDA_FORA = new Set(['database.js', path.join('db', 'provedor.js')]);

function arquivosJs(dir, acc = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['node_modules', 'tests', 'routes', 'scripts', 'data', 'uploads'].includes(e.name) && dir === RAIZ) continue;
        if (e.name === 'node_modules') continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) arquivosJs(p, acc);
        else if (e.name.endsWith('.js')) acc.push(p);
    }
    return acc;
}

test('fora de routes/, so o provedor importa database.js', () => {
    const fora = arquivosJs(RAIZ)
        .map((f) => path.relative(RAIZ, f))
        .filter((rel) => !AINDA_FORA.has(rel))
        .filter((rel) => IMPORTA_DATABASE.test(fs.readFileSync(path.join(RAIZ, rel), 'utf8')));
    assert.deepEqual(fora, [], `ainda importam database.js direto: ${fora.join(', ')}`);
});

test('os 17 arquivos migrados importam o provedor', () => {
    for (const rel of MIGRADOS) {
        const src = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        assert.match(src, /require\((['"])(\.\.?\/)+db\/provedor\1\)/, `${rel} nao usa db/provedor`);
        assert.ok(!IMPORTA_DATABASE.test(src), `${rel} ainda importa database.js`);
    }
});

test('BruteForceProtection.isLocked le o banco definido no provedor (bloqueada, expirada e livre)', async () => {
    const prov = require('../db/provedor');
    const Brute = require('../middleware/bruteForce'); // carregado antes da troca do banco
    const gravacoes = [];
    const futuro = new Date(Date.now() + 10 * 60000).toISOString();
    const passado = new Date(Date.now() - 10 * 60000).toISOString();
    const usuarios = { u_bloqueado: { locked_until: futuro, failed_login_count: 5 }, u_expirado: { locked_until: passado, failed_login_count: 5 }, u_livre: { locked_until: null, failed_login_count: 1 } };
    prov.definirBanco({
        dbGet: async (sql, params) => usuarios[params[0]],
        dbAll: async () => [],
        dbRun: async (sql, params) => { gravacoes.push([sql, params]); return { changes: 1 }; },
    });
    try {
        const bloqueado = await Brute.isLocked('u_bloqueado');
        assert.equal(bloqueado.locked, true);
        assert.ok(bloqueado.remainingMinutes >= 9 && bloqueado.remainingMinutes <= 10, 'faltam cerca de 10 minutos');
        assert.equal(gravacoes.length, 0, 'bloqueio vigente nao grava nada');
        assert.deepEqual(await Brute.isLocked('u_livre'), { locked: false });
        assert.deepEqual(await Brute.isLocked('u_inexistente'), { locked: false });
        assert.deepEqual(await Brute.isLocked('u_expirado'), { locked: false });
        assert.equal(gravacoes.length, 1, 'bloqueio expirado e zerado no banco do provedor');
        assert.match(gravacoes[0][0], /UPDATE usuarios SET locked_until = NULL, failed_login_count = 0/);
        assert.deepEqual(gravacoes[0][1], ['u_expirado']);
    } finally { prov.restaurarBanco(); }
    // restaurado, volta ao database.js (aqui o dublê que acusa uso direto)
    await assert.rejects(Brute.isLocked('u_qualquer'), /database\.js usado direto/);
});
